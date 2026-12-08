import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { processDataset, DatasetValidationError, recordsToCsv } from './engine.js';
import { compareBaselinesForDrift } from './driftEngine.js';
import { LocalStorageAdapter, resolveDefaultStorageRoot } from '../storage/localStorage.js';
import { DatasetService } from '../services/datasetService.js';
import { validateSafeExternalUrl } from '../services/sourceService.js';
import { LocalSimulatedQueueAdapter } from '../services/pipelineService.js';
import { SAMPLE_DATASETS } from '../services/samples.js';

function getSampleBuffer(key: string): { buffer: Buffer; filename: string; format: 'csv' | 'json' } {
  const spec = SAMPLE_DATASETS.find((s) => s.key === key);
  assert.ok(spec, `Missing sample ${key}`);
  return {
    buffer: Buffer.from(spec.buildContent(), 'utf8'),
    filename: spec.filename,
    format: spec.format,
  };
}

test('1. Processes normal CSV dataset with high quality score and valid records', () => {
  const sample = getSampleBuffer('weather-spring-baseline');
  const out = processDataset({
    buffer: sample.buffer,
    originalFilename: sample.filename,
    format: 'csv',
    sourceType: 'upload',
    sourceLabel: 'unit-test',
    rawStoredFilename: 'test.csv',
  });

  assert.equal(out.report.summary.totalRows, 60);
  assert.equal(out.report.summary.totalColumns, 8);
  assert.equal(out.report.summary.rejectedCount, 0);
  assert.equal(out.report.summary.duplicateCount, 0);
  assert.equal(out.report.passport.metrics.completenessPct, 100);
  assert.equal(out.report.passport.metrics.uniquenessPct, 100);
  assert.ok(out.report.summary.qualityScore >= 85);

  // record_id must be excluded as identifier from ML
  assert.ok(!out.report.anomalies.eligibleFeatures.includes('record_id'));
  assert.ok(out.report.anomalies.eligibleFeatures.includes('temperature_c'));
  assert.equal(
    out.validRecords.length + out.reviewRecords.length + out.rejectedRecords.length,
    60,
  );
});

test('2. Detects missing values, exact duplicates, and invalid numeric strings without silent deletion', () => {
  const sample = getSampleBuffer('sensors-noisy');
  const out = processDataset({
    buffer: sample.buffer,
    originalFilename: sample.filename,
    format: 'csv',
    sourceType: 'upload',
    sourceLabel: 'unit-test',
    rawStoredFilename: 'noisy.csv',
  });

  assert.equal(out.report.summary.totalRows, 45); // 42 + 3 exact duplicates
  assert.equal(out.report.summary.duplicateCount, 3);
  assert.ok(out.report.summary.missingCells > 0);
  assert.ok(out.report.summary.invalidValueCount >= 2);
  // 3 duplicates + 1 >50% missing row + 2 invalid numeric rows = 6 rejected
  assert.equal(out.rejectedRecords.length, 6);
  // Zero silent deletions
  assert.equal(
    out.validRecords.length + out.reviewRecords.length + out.rejectedRecords.length,
    out.report.summary.totalRows,
  );
  // Duplicates are labeled with origin row
  const dupRejected = out.rejectedRecords.filter((r) => r.isDuplicate);
  assert.equal(dupRejected.length, 3);
  assert.ok(dupRejected.every((r) => r.duplicateOfRow !== null));
});

test('3. Isolation Forest flags extreme numerical outliers as review-required (not rejected) with explanations', () => {
  const sample = getSampleBuffer('weather-summer-drift');
  const out = processDataset({
    buffer: sample.buffer,
    originalFilename: sample.filename,
    format: 'csv',
    sourceType: 'upload',
    sourceLabel: 'unit-test',
    rawStoredFilename: 'summer.csv',
    config: { contamination: 0.08 },
  });

  assert.equal(out.report.anomalies.status, 'completed');
  assert.ok(out.report.anomalies.flaggedCount >= 2, 'Expected anomalous rows to be flagged');
  assert.equal(out.reviewRecords.length, out.report.anomalies.flaggedCount);

  // Verify the injected spike row #15 (index 14: +26.5C) or #30 (958.4 hPa) is flagged
  const flaggedRowNums = out.report.anomalies.flaggedRecords.map((f) => f.rowIndex);
  assert.ok(
    flaggedRowNums.includes(15) || flaggedRowNums.includes(30) || flaggedRowNums.includes(53),
    `Expected injected spikes among flagged rows, got ${flaggedRowNums.join(', ')}`,
  );

  // Verify explanations contain real numeric comparisons
  for (const flag of out.report.anomalies.flaggedRecords) {
    assert.ok(flag.reasons.length > 0);
    assert.ok(flag.deviations.length > 0);
  }
});

test('4. Parses valid wrapped JSON dataset cleanly', () => {
  const sample = getSampleBuffer('energy-grid-json');
  const out = processDataset({
    buffer: sample.buffer,
    originalFilename: sample.filename,
    format: 'json',
    sourceType: 'upload',
    sourceLabel: 'unit-test',
    rawStoredFilename: 'grid.json',
  });

  assert.equal(out.report.summary.totalRows, 45);
  assert.ok(out.report.validationNotes.some((n) => n.includes('records')));
  assert.equal(out.report.anomalies.status, 'completed');
  assert.ok(out.report.anomalies.flaggedCount >= 1);
});

test('5. Rejects malformed JSON and empty/header-only CSV gracefully', () => {
  assert.throws(
    () =>
      processDataset({
        buffer: Buffer.from('{ "broken": [1, 2,', 'utf8'),
        originalFilename: 'bad.json',
        format: 'json',
        sourceType: 'upload',
        sourceLabel: 'unit-test',
        rawStoredFilename: 'bad.json',
      }),
    DatasetValidationError,
  );

  assert.throws(
    () =>
      processDataset({
        buffer: Buffer.from('', 'utf8'),
        originalFilename: 'empty.csv',
        format: 'csv',
        sourceType: 'upload',
        sourceLabel: 'unit-test',
        rawStoredFilename: 'empty.csv',
      }),
    DatasetValidationError,
  );

  assert.throws(
    () =>
      processDataset({
        buffer: Buffer.from('col_a,col_b,col_c\n', 'utf8'),
        originalFilename: 'header_only.csv',
        format: 'csv',
        sourceType: 'upload',
        sourceLabel: 'unit-test',
        rawStoredFilename: 'header_only.csv',
      }),
    DatasetValidationError,
  );
});

test('6. Gracefully skips ML when dataset has no eligible numerical columns', () => {
  const sample = getSampleBuffer('support-notes-text');
  const out = processDataset({
    buffer: sample.buffer,
    originalFilename: sample.filename,
    format: 'csv',
    sourceType: 'upload',
    sourceLabel: 'unit-test',
    rawStoredFilename: 'text.csv',
  });

  assert.equal(out.report.anomalies.status, 'skipped');
  assert.ok(out.report.anomalies.skipReason && out.report.anomalies.skipReason.length > 10);
  assert.equal(out.report.summary.totalRows, 14);
  assert.ok(out.report.summary.qualityScore > 0);
});

test('7. Detects genuine PSI data drift between spring and summer compatible datasets', () => {
  const spring = getSampleBuffer('weather-spring-baseline');
  const summer = getSampleBuffer('weather-summer-drift');
  const textOnly = getSampleBuffer('support-notes-text');

  const outSpring = processDataset({
    analysisId: 'base-spring-0001',
    buffer: spring.buffer,
    originalFilename: spring.filename,
    format: 'csv',
    sourceType: 'upload',
    sourceLabel: 'unit-test',
    rawStoredFilename: 'spring.csv',
  });

  const outSummer = processDataset({
    analysisId: 'curr-summer-0002',
    buffer: summer.buffer,
    originalFilename: summer.filename,
    format: 'csv',
    sourceType: 'upload',
    sourceLabel: 'unit-test',
    rawStoredFilename: 'summer.csv',
  });

  const outText = processDataset({
    analysisId: 'text-only-0003',
    buffer: textOnly.buffer,
    originalFilename: textOnly.filename,
    format: 'csv',
    sourceType: 'upload',
    sourceLabel: 'unit-test',
    rawStoredFilename: 'text.csv',
  });

  // Make timestamps ordered
  outSpring.baseline.createdAt = '2026-04-12T10:00:00.000Z';
  outSummer.baseline.createdAt = '2026-07-18T10:00:00.000Z';

  const drift = compareBaselinesForDrift(outSummer.baseline, [outSpring.baseline, outText.baseline]);
  assert.equal(drift.status, 'completed');
  assert.equal(drift.overallSeverity, 'significant');
  assert.ok((drift.maxPsi ?? 0) >= 0.25);

  const tempDrift = drift.numericFeatures.find((f) => f.feature === 'temperature_c');
  assert.ok(tempDrift);
  assert.ok(tempDrift.psi >= 0.25);
  assert.ok(tempDrift.current.mean > tempDrift.baseline.mean + 10);

  // Incompatible dataset reports Insufficient historical data
  const noDrift = compareBaselinesForDrift(outText.baseline, [outSpring.baseline]);
  assert.equal(noDrift.status, 'insufficient_history');
  assert.equal(noDrift.message, 'Insufficient historical data');
});

test('8. Enforces path traversal protection, SSRF allowlist, persistence across restarts, and DLQ replay', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cloudweave-test-'));
  try {
    const store = new LocalStorageAdapter(tmpDir);
    assert.throws(() => store.resolveSafePath('raw', '../etc/passwd'));
    assert.throws(() => store.resolveSafePath('reports', '..\\secret.json'));
    assert.throws(() => store.resolveSafePath('raw', 'nested/file.csv'));

    // SSRF allowlist
    assert.ok(validateSafeExternalUrl('https://api.open-meteo.com/v1/forecast?latitude=1&longitude=2'));
    assert.throws(() => validateSafeExternalUrl('http://127.0.0.1:8000/admin'));
    assert.throws(() => validateSafeExternalUrl('https://169.254.169.254/latest/meta-data/'));
    assert.throws(() => validateSafeExternalUrl('https://evil.example.com/data.json'));
    assert.throws(() => validateSafeExternalUrl('http://api.open-meteo.com/v1/forecast'));

    // Persistence across fresh adapter instance
    const svc1 = new DatasetService(store);
    const sample = getSampleBuffer('weather-spring-baseline');
    const ingested = svc1.ingest({
      buffer: sample.buffer,
      originalFilename: sample.filename,
      format: 'csv',
      sourceType: 'upload',
      sourceLabel: 'test',
    });

    const storeReloaded = new LocalStorageAdapter(tmpDir);
    const svc2 = new DatasetService(storeReloaded);
    assert.equal(svc2.listDatasets().length, 1);
    assert.equal(svc2.listDatasets()[0].analysisId, ingested.report.summary.analysisId);

    // CSV serializer sanity
    const csv = recordsToCsv(storeReloaded.getRecords(ingested.report.summary.analysisId, 'valid'), [
      'record_id',
      'temperature_c',
    ]);
    assert.ok(csv.includes('_row_index,_classification'));

    // Pipeline simulator DLQ + replay recovery
    const queue = new LocalSimulatedQueueAdapter(storeReloaded);
    const dlqJob = queue.simulate({
      scenario: 'dlq_routed',
      datasetLabel: 'batch.csv',
      maxRetries: 3,
      baseBackoffMs: 250,
    });
    assert.equal(dlqJob.currentStatus, 'dlq');
    assert.equal(dlqJob.inDeadLetterQueue, true);
    assert.equal(dlqJob.attemptCount, 3);

    const recovered = queue.replayFromDlq(dlqJob.jobId);
    assert.equal(recovered.currentStatus, 'recovered');
    assert.equal(recovered.inDeadLetterQueue, false);
    assert.equal(recovered.attemptCount, 4);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('9. Resolves ephemeral /tmp storage automatically on Vercel serverless runtime', () => {
  const prevVercel = process.env.VERCEL;
  const prevLambda = process.env.AWS_LAMBDA_FUNCTION_NAME;
  const prevCustom = process.env.CLOUDWEAVE_STORAGE_DIR;
  try {
    delete process.env.CLOUDWEAVE_STORAGE_DIR;
    delete process.env.AWS_LAMBDA_FUNCTION_NAME;
    process.env.VERCEL = '1';
    const serverless = resolveDefaultStorageRoot();
    assert.equal(serverless.isEphemeral, true);
    assert.equal(serverless.rootDir, path.resolve(os.tmpdir(), 'cloudweave-storage'));

    delete process.env.VERCEL;
    const local = resolveDefaultStorageRoot();
    assert.equal(local.isEphemeral, false);
    assert.equal(local.rootDir, path.resolve(process.cwd(), 'storage'));
  } finally {
    if (prevVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevVercel;
    if (prevLambda === undefined) delete process.env.AWS_LAMBDA_FUNCTION_NAME;
    else process.env.AWS_LAMBDA_FUNCTION_NAME = prevLambda;
    if (prevCustom === undefined) delete process.env.CLOUDWEAVE_STORAGE_DIR;
    else process.env.CLOUDWEAVE_STORAGE_DIR = prevCustom;
  }
});
