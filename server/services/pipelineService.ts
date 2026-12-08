import crypto from 'node:crypto';
import type {
  PipelineAttempt,
  PipelineJobRecord,
  SimulatePipelineRequest,
} from '../models/types.js';
import { SimulatePipelineRequestSchema } from '../models/types.js';
import { DatasetValidationError } from '../processing/engine.js';
import { assertSafeId, type StorageAdapter } from '../storage/localStorage.js';

/**
 * Modular queue/worker contract designed so LocalSimulatedQueueAdapter
 * can later be replaced by Amazon SQS + AWS Lambda + Dead-Letter Queue.
 */
export interface QueueAdapter {
  readonly isLocalSimulation: boolean;
  readonly modeLabel: string;
  simulate(input: SimulatePipelineRequest): PipelineJobRecord;
  replayFromDlq(jobId: string): PipelineJobRecord;
  getHistory(): PipelineJobRecord[];
}

export class LocalSimulatedQueueAdapter implements QueueAdapter {
  readonly isLocalSimulation = true;
  readonly modeLabel = 'Local Simulation (SQS/Lambda-compatible adapter — no live AWS calls)';
  private readonly store: StorageAdapter;

  constructor(store: StorageAdapter) {
    this.store = store;
  }

  getHistory(): PipelineJobRecord[] {
    return this.store.listPipelineHistory();
  }

  simulate(rawInput: SimulatePipelineRequest): PipelineJobRecord {
    const input = SimulatePipelineRequestSchema.parse(rawInput);
    const jobId = `job_${crypto.randomUUID().slice(0, 10)}`;
    const nowMs = Date.now();
    const attempts: PipelineAttempt[] = [];
    let cursorMs = nowMs;

    const addAttempt = (
      attemptNumber: number,
      phase: PipelineAttempt['phase'],
      status: 'succeeded' | 'failed',
      durationMs: number,
      backoffBeforeMs: number,
      errorCode: string | null,
      errorMessage: string | null,
    ) => {
      cursorMs += backoffBeforeMs + durationMs;
      attempts.push({
        attemptNumber,
        phase,
        timestamp: new Date(cursorMs).toISOString(),
        status,
        durationMs,
        backoffBeforeMs,
        errorCode,
        errorMessage,
      });
    };

    const customReason = input.failureReason?.trim();
    let currentStatus: PipelineJobRecord['currentStatus'] = 'completed';
    let failureReason: string | null = null;
    let inDeadLetterQueue = false;
    let recoveryStatus: PipelineJobRecord['recoveryStatus'] = 'not_needed';

    switch (input.scenario) {
      case 'success': {
        addAttempt(1, 'initial', 'succeeded', 142, 0, null, null);
        currentStatus = 'completed';
        recoveryStatus = 'not_needed';
        break;
      }

      case 'temporary_failure': {
        const reason =
          customReason || 'Transient upstream socket timeout while reading payload stream.';
        addAttempt(1, 'initial', 'failed', 310, 0, 'ETIMEDOUT', reason);
        const backoff = input.baseBackoffMs;
        addAttempt(2, 'retry', 'succeeded', 158, backoff, null, null);
        currentStatus = 'recovered';
        failureReason = reason;
        recoveryStatus = 'auto_recovered';
        break;
      }

      case 'multiple_failures': {
        const maxRetries = Math.max(2, input.maxRetries);
        const failCount = maxRetries - 1;
        const reason =
          customReason || 'Temporary worker memory pressure and schema lock contention (HTTP 429).';
        for (let a = 1; a <= failCount; a++) {
          const backoff = a === 1 ? 0 : input.baseBackoffMs * Math.pow(2, a - 2);
          addAttempt(
            a,
            a === 1 ? 'initial' : 'retry',
            'failed',
            220 + a * 65,
            backoff,
            a === 1 ? 'RATE_LIMIT_429' : 'WORKER_LOCK_BUSY',
            a === 1 ? reason : `${reason} (retry ${a - 1} failed)`,
          );
        }
        const finalBackoff = input.baseBackoffMs * Math.pow(2, failCount - 1);
        addAttempt(failCount + 1, 'retry', 'succeeded', 164, finalBackoff, null, null);
        currentStatus = 'recovered';
        failureReason = reason;
        recoveryStatus = 'auto_recovered';
        break;
      }

      case 'dlq_routed': {
        const reason =
          customReason ||
          'Poison-pill record failed schema validation after all exponential backoff retries.';
        for (let a = 1; a <= input.maxRetries; a++) {
          const backoff = a === 1 ? 0 : input.baseBackoffMs * Math.pow(2, a - 2);
          addAttempt(
            a,
            a === 1 ? 'initial' : 'retry',
            'failed',
            195 + a * 55,
            backoff,
            'SCHEMA_CONTRACT_ERROR',
            `${reason} [attempt ${a}/${input.maxRetries}]`,
          );
        }
        currentStatus = 'dlq';
        failureReason = `${reason} Message routed to simulated Dead-Letter Queue.`;
        inDeadLetterQueue = true;
        recoveryStatus = 'pending_replay';
        break;
      }

      case 'retry_recovery': {
        const reason =
          customReason || 'Downstream baseline store unreachable; routed to DLQ then replayed.';
        for (let a = 1; a <= input.maxRetries; a++) {
          const backoff = a === 1 ? 0 : input.baseBackoffMs * Math.pow(2, a - 2);
          addAttempt(
            a,
            a === 1 ? 'initial' : 'retry',
            'failed',
            205 + a * 40,
            backoff,
            'STORE_UNAVAILABLE_503',
            `${reason} [attempt ${a}/${input.maxRetries}]`,
          );
        }
        addAttempt(
          input.maxRetries + 1,
          'dlq_replay',
          'succeeded',
          136,
          input.baseBackoffMs * 2,
          null,
          null,
        );
        currentStatus = 'recovered';
        failureReason = reason;
        inDeadLetterQueue = false;
        recoveryStatus = 'replayed_and_recovered';
        break;
      }
    }

    const record: PipelineJobRecord = {
      jobId,
      isSimulation: true,
      executionMode: this.modeLabel,
      scenario: input.scenario,
      datasetLabel: input.datasetLabel,
      createdAt: new Date(nowMs).toISOString(),
      updatedAt: new Date(cursorMs).toISOString(),
      maxRetries: input.maxRetries,
      baseBackoffMs: input.baseBackoffMs,
      attemptCount: attempts.length,
      currentStatus,
      failureReason,
      inDeadLetterQueue,
      recoveryStatus,
      attempts,
    };

    const history = this.store.listPipelineHistory();
    this.store.savePipelineHistory([record, ...history].slice(0, 100));

    this.store.appendActivity({
      id: crypto.randomUUID(),
      timestamp: record.createdAt,
      category: currentStatus === 'dlq' ? 'error' : 'pipeline',
      title: `Simulated pipeline: ${input.scenario.replace(/_/g, ' ')}`,
      detail: `${jobId} · ${input.datasetLabel} · ${attempts.length} attempt(s) · Status: ${currentStatus.toUpperCase()}`,
      referenceId: jobId,
    });

    return record;
  }

  replayFromDlq(jobId: string): PipelineJobRecord {
    assertSafeId(jobId, 'jobId');
    const history = this.store.listPipelineHistory();
    const idx = history.findIndex((j) => j.jobId === jobId);
    if (idx === -1) {
      throw new DatasetValidationError(`Simulated job "${jobId}" was not found.`, 404);
    }

    const job = history[idx];
    if (!job.inDeadLetterQueue && job.currentStatus !== 'dlq') {
      throw new DatasetValidationError(
        `Job "${jobId}" is not in the Dead-Letter Queue (current status: ${job.currentStatus}).`,
        409,
      );
    }

    const replayedAt = new Date().toISOString();
    const nextAttempt: PipelineAttempt = {
      attemptNumber: job.attempts.length + 1,
      phase: 'dlq_replay',
      timestamp: replayedAt,
      status: 'succeeded',
      durationMs: 129,
      backoffBeforeMs: 0,
      errorCode: null,
      errorMessage: null,
    };

    const updated: PipelineJobRecord = {
      ...job,
      updatedAt: replayedAt,
      attemptCount: job.attempts.length + 1,
      currentStatus: 'recovered',
      inDeadLetterQueue: false,
      recoveryStatus: 'replayed_and_recovered',
      attempts: [...job.attempts, nextAttempt],
    };

    history[idx] = updated;
    this.store.savePipelineHistory(history);

    this.store.appendActivity({
      id: crypto.randomUUID(),
      timestamp: replayedAt,
      category: 'pipeline',
      title: `Replayed ${jobId} from simulated DLQ`,
      detail: `${job.datasetLabel} recovered successfully on attempt #${updated.attemptCount}`,
      referenceId: jobId,
    });

    return updated;
  }
}
