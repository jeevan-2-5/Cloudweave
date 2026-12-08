import crypto from 'node:crypto';
import type {
  AnnotatedRecord,
  DashboardOverview,
  DatasetSummary,
  DriftComparisonResult,
  FullAnalysisReport,
  ProcessingConfig,
  RecordClassification,
} from '../models/types.js';
import { compareBaselinesForDrift } from '../processing/driftEngine.js';
import { DatasetValidationError, processDataset, recordsToCsv } from '../processing/engine.js';
import { assertSafeId, type StorageAdapter } from '../storage/localStorage.js';

export interface IngestDatasetParams {
  buffer: Buffer;
  originalFilename: string;
  datasetName?: string;
  format: 'csv' | 'json';
  sourceType: 'upload' | 'api';
  sourceId?: string | null;
  sourceLabel: string;
  config?: Partial<ProcessingConfig>;
  allowDuplicateHash?: boolean;
}

export interface IngestDatasetResult {
  report: FullAnalysisReport;
  deduplicated: boolean;
  duplicateWarning: string | null;
}

export class DatasetService {
  private readonly store: StorageAdapter;

  constructor(store: StorageAdapter) {
    this.store = store;
  }

  ingest(params: IngestDatasetParams): IngestDatasetResult {
    const contentHash = crypto.createHash('sha256').update(params.buffer).digest('hex');
    const existingDatasets = this.store.listDatasets();
    const sameHash = existingDatasets.find((d) => d.contentHash === contentHash);

    // Avoid duplicate processing when identical content is uploaded without explicit override
    if (sameHash && params.allowDuplicateHash === false) {
      const existingReport = this.store.getReport(sameHash.analysisId);
      if (existingReport) {
        return {
          report: existingReport,
          deduplicated: true,
          duplicateWarning: `Identical content already processed as "${sameHash.datasetName}" (${sameHash.analysisId.slice(0, 8)}). Returned existing analysis to avoid duplicate processing.`,
        };
      }
    }

    const analysisId = crypto.randomUUID();
    const safeRawFilename = `${analysisId}.${params.format}`;

    const processed = processDataset({
      analysisId,
      buffer: params.buffer,
      originalFilename: params.originalFilename,
      datasetName: params.datasetName,
      format: params.format,
      sourceType: params.sourceType,
      sourceId: params.sourceId ?? null,
      sourceLabel: params.sourceLabel,
      rawStoredFilename: safeRawFilename,
      duplicateOfAnalysisId: sameHash ? sameHash.analysisId : null,
      config: params.config,
    });

    const columnNames = processed.report.columns.map((c) => c.name);

    // Persist original raw file verbatim
    this.store.writeBuffer('raw', safeRawFilename, params.buffer);

    // Persist partitioned record outputs (JSON + CSV) — zero silent deletions
    this.store.writeJson('processed', `${analysisId}_valid.json`, processed.validRecords);
    this.store.writeText(
      'processed',
      `${analysisId}_valid.csv`,
      recordsToCsv(processed.validRecords, columnNames),
    );

    this.store.writeJson('processed', `${analysisId}_review.json`, processed.reviewRecords);
    this.store.writeText(
      'processed',
      `${analysisId}_review.csv`,
      recordsToCsv(processed.reviewRecords, columnNames),
    );

    this.store.writeJson('rejected', `${analysisId}_rejected.json`, processed.rejectedRecords);
    this.store.writeText(
      'rejected',
      `${analysisId}_rejected.csv`,
      recordsToCsv(processed.rejectedRecords, columnNames),
    );

    // Persist structured analysis report, Reliability Passport, and historical drift baseline
    this.store.writeJson('reports', `${analysisId}_report.json`, processed.report);
    this.store.writeJson('reports', `${analysisId}_passport.json`, processed.report.passport);
    this.store.writeJson('baselines', `${analysisId}_baseline.json`, processed.baseline);

    // Update persistent dataset index
    const updatedIndex = [processed.report.summary, ...existingDatasets];
    this.store.saveDatasets(updatedIndex);

    // Append real activity events
    const s = processed.report.summary;
    this.store.appendActivity({
      id: crypto.randomUUID(),
      timestamp: s.processedAt,
      category: params.sourceType === 'api' ? 'source' : 'upload',
      title: `Processed ${s.datasetName}`,
      detail: `${s.totalRows.toLocaleString()} rows · Score ${s.qualityScore}/100 (${s.classification}) · ${s.validCount} valid, ${s.reviewCount} review, ${s.rejectedCount} rejected`,
      referenceId: analysisId,
    });

    if (s.anomalyCount > 0) {
      this.store.appendActivity({
        id: crypto.randomUUID(),
        timestamp: s.processedAt,
        category: 'anomaly',
        title: `Flagged ${s.anomalyCount} anomalous record${s.anomalyCount === 1 ? '' : 's'}`,
        detail: `${s.datasetName} — routed to review queue via Isolation Forest`,
        referenceId: analysisId,
      });
    }

    return {
      report: processed.report,
      deduplicated: false,
      duplicateWarning: sameHash
        ? `Note: Content hash matches earlier dataset "${sameHash.datasetName}". Re-processed as a new analysis record.`
        : null,
    };
  }

  listDatasets(): DatasetSummary[] {
    return this.store.listDatasets();
  }

  getReport(analysisId: string): FullAnalysisReport {
    assertSafeId(analysisId, 'analysisId');
    const report = this.store.getReport(analysisId);
    if (!report) {
      throw new DatasetValidationError(`Analysis "${analysisId}" was not found.`, 404);
    }
    return report;
  }

  queryRecords(
    analysisId: string,
    opts: {
      filter?: 'all' | RecordClassification;
      search?: string;
      page?: number;
      pageSize?: number;
    },
  ): {
    totalFiltered: number;
    page: number;
    pageSize: number;
    totalPages: number;
    counts: { all: number; valid: number; review: number; rejected: number };
    records: AnnotatedRecord[];
  } {
    assertSafeId(analysisId, 'analysisId');
    const report = this.getReport(analysisId);
    const valid = this.store.getRecords(analysisId, 'valid');
    const review = this.store.getRecords(analysisId, 'review');
    const rejected = this.store.getRecords(analysisId, 'rejected');

    const counts = {
      all: valid.length + review.length + rejected.length,
      valid: valid.length,
      review: review.length,
      rejected: rejected.length,
    };

    const filter = opts.filter ?? 'all';
    let pool: AnnotatedRecord[];
    if (filter === 'valid') pool = valid;
    else if (filter === 'review') pool = review;
    else if (filter === 'rejected') pool = rejected;
    else {
      pool = [...valid, ...review, ...rejected].sort((a, b) => a.rowIndex - b.rowIndex);
    }

    const q = (opts.search ?? '').trim().toLowerCase();
    if (q) {
      pool = pool.filter((rec) => {
        if (String(rec.rowIndex).includes(q)) return true;
        if (rec.classification.includes(q)) return true;
        if (rec.issues.some((iss) => iss.toLowerCase().includes(q))) return true;
        for (const val of Object.values(rec.data)) {
          if (val !== null && val !== undefined && String(val).toLowerCase().includes(q)) {
            return true;
          }
        }
        return false;
      });
    }

    const pageSize = Math.min(100, Math.max(5, opts.pageSize ?? 25));
    const totalFiltered = pool.length;
    const totalPages = Math.max(1, Math.ceil(totalFiltered / pageSize));
    const page = Math.min(totalPages, Math.max(1, opts.page ?? 1));
    const start = (page - 1) * pageSize;

    // Ensure report exists for metadata consistency
    void report;

    return {
      totalFiltered,
      page,
      pageSize,
      totalPages,
      counts,
      records: pool.slice(start, start + pageSize),
    };
  }

  getDownloadArtifact(
    analysisId: string,
    type: 'raw' | 'valid' | 'review' | 'rejected' | 'report' | 'passport',
    format: 'csv' | 'json' = 'json',
  ): { buffer: Buffer; filename: string; contentType: string } {
    assertSafeId(analysisId, 'analysisId');
    const report = this.getReport(analysisId);
    const safeSlug = report.summary.datasetName
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || 'dataset';

    if (type === 'raw') {
      const buf = this.store.readBuffer('raw', report.summary.rawStoredFilename);
      if (!buf) throw new DatasetValidationError('Raw dataset artifact is missing.', 404);
      const ext = report.summary.fileFormat;
      return {
        buffer: buf,
        filename: `${safeSlug}_raw.${ext}`,
        contentType: ext === 'csv' ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8',
      };
    }

    if (type === 'report') {
      const buf = this.store.readBuffer('reports', `${analysisId}_report.json`);
      if (!buf) throw new DatasetValidationError('Analysis report artifact is missing.', 404);
      return {
        buffer: buf,
        filename: `${safeSlug}_analysis_report.json`,
        contentType: 'application/json; charset=utf-8',
      };
    }

    if (type === 'passport') {
      const buf = this.store.readBuffer('reports', `${analysisId}_passport.json`);
      if (!buf) throw new DatasetValidationError('Reliability passport artifact is missing.', 404);
      return {
        buffer: buf,
        filename: `${safeSlug}_reliability_passport.json`,
        contentType: 'application/json; charset=utf-8',
      };
    }

    const bucket = type === 'rejected' ? 'rejected' : 'processed';
    const ext = format === 'csv' ? 'csv' : 'json';
    const buf = this.store.readBuffer(bucket, `${analysisId}_${type}.${ext}`);
    if (!buf) {
      throw new DatasetValidationError(`Processed ${type} (${ext}) artifact is missing.`, 404);
    }
    return {
      buffer: buf,
      filename: `${safeSlug}_${type}.${ext}`,
      contentType: ext === 'csv' ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8',
    };
  }

  deleteDataset(analysisId: string): void {
    assertSafeId(analysisId, 'analysisId');
    const datasets = this.store.listDatasets();
    const target = datasets.find((d) => d.analysisId === analysisId);
    if (!target) {
      throw new DatasetValidationError(`Analysis "${analysisId}" was not found.`, 404);
    }
    this.store.deleteFile('raw', target.rawStoredFilename);
    this.store.deleteFile('processed', `${analysisId}_valid.json`);
    this.store.deleteFile('processed', `${analysisId}_valid.csv`);
    this.store.deleteFile('processed', `${analysisId}_review.json`);
    this.store.deleteFile('processed', `${analysisId}_review.csv`);
    this.store.deleteFile('rejected', `${analysisId}_rejected.json`);
    this.store.deleteFile('rejected', `${analysisId}_rejected.csv`);
    this.store.deleteFile('reports', `${analysisId}_report.json`);
    this.store.deleteFile('reports', `${analysisId}_passport.json`);
    this.store.deleteFile('baselines', `${analysisId}_baseline.json`);

    this.store.saveDatasets(datasets.filter((d) => d.analysisId !== analysisId));
  }

  computeDrift(analysisId: string, baselineId?: string): DriftComparisonResult {
    assertSafeId(analysisId, 'analysisId');
    if (baselineId) assertSafeId(baselineId, 'baselineId');
    const current = this.store.getBaseline(analysisId);
    if (!current) {
      throw new DatasetValidationError(`Baseline for analysis "${analysisId}" was not found.`, 404);
    }
    const allBaselines = this.store.listBaselines();
    return compareBaselinesForDrift(current, allBaselines, baselineId);
  }

  getOverview(): DashboardOverview {
    const datasets = this.store.listDatasets();
    const sources = this.store.listSources();
    const jobs = this.store.listPipelineHistory();
    const activity = this.store.listActivity();

    const totalDatasets = datasets.length;
    const totalRecordsAnalyzed = datasets.reduce((acc, d) => acc + d.totalRows, 0);
    const totalAnomaliesDetected = datasets.reduce((acc, d) => acc + d.anomalyCount, 0);
    const totalValidRecords = datasets.reduce((acc, d) => acc + d.validCount, 0);
    const totalReviewRecords = datasets.reduce((acc, d) => acc + d.reviewCount, 0);
    const totalRejectedRecords = datasets.reduce((acc, d) => acc + d.rejectedCount, 0);

    const avgQualityScore =
      totalDatasets > 0
        ? Math.round(
            (datasets.reduce((acc, d) => acc + d.qualityScore, 0) / totalDatasets) * 10,
          ) / 10
        : null;

    const failedSources = sources.reduce((acc, s) => acc + (s.lastStatus === 'error' ? 1 : 0), 0);
    const dlqJobs = jobs.filter((j) => j.currentStatus === 'dlq').length;
    const failedJobs = jobs.filter((j) => j.currentStatus === 'failed').length;
    const failedProcessingJobs = dlqJobs + failedJobs + failedSources;

    // Chronological ascending for trend charts (latest 15 datasets)
    const chronological = [...datasets].reverse().slice(-15);
    const qualityTrend = chronological.map((d, idx) => {
      const report = this.store.getReport(d.analysisId);
      const shortName = d.datasetName.length > 14 ? `${d.datasetName.slice(0, 12)}…` : d.datasetName;
      return {
        analysisId: d.analysisId,
        label: `#${idx + 1} ${shortName}`,
        datasetName: d.datasetName,
        processedAt: d.processedAt,
        qualityScore: d.qualityScore,
        completenessPct: report?.passport.metrics.completenessPct ?? d.qualityScore,
        validityPct: report?.passport.metrics.validityPct ?? d.qualityScore,
      };
    });

    const anomalyTrend = chronological.map((d, idx) => {
      const shortName = d.datasetName.length > 14 ? `${d.datasetName.slice(0, 12)}…` : d.datasetName;
      return {
        analysisId: d.analysisId,
        label: `#${idx + 1} ${shortName}`,
        datasetName: d.datasetName,
        processedAt: d.processedAt,
        anomalies: d.anomalyCount,
        rejected: d.rejectedCount,
        totalRows: d.totalRows,
      };
    });

    return {
      hasData: totalDatasets > 0 || jobs.length > 0,
      runtimeMode: 'local',
      metrics: {
        totalDatasets,
        totalRecordsAnalyzed,
        avgQualityScore,
        totalAnomaliesDetected,
        failedProcessingJobs,
        activeDataSources: sources.length,
        dlqJobsCount: dlqJobs,
        totalValidRecords,
        totalReviewRecords,
        totalRejectedRecords,
      },
      qualityTrend,
      anomalyTrend,
      latestAnalyses: datasets.slice(0, 6),
      pipelineStatus: {
        totalJobs: jobs.length,
        completed: jobs.filter((j) => j.currentStatus === 'completed').length,
        recovered: jobs.filter((j) => j.currentStatus === 'recovered').length,
        inDlq: dlqJobs,
        failed: failedJobs,
        lastJobAt: jobs[0]?.createdAt ?? null,
      },
      recentActivity: activity.slice(0, 12),
    };
  }
}
