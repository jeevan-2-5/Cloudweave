import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Info,
  Play,
  RotateCcw,
} from 'lucide-react';
import type { PipelineJobRecord, SimulationScenario } from '../types/cloudweave';
import { api, formatFullTimestamp, formatTimestamp } from '../services/api';

const SCENARIOS: Array<{
  id: SimulationScenario;
  label: string;
  summary: string;
}> = [
  {
    id: 'success',
    label: 'Successful processing',
    summary: 'Message dequeued and processed cleanly on the initial attempt.',
  },
  {
    id: 'temporary_failure',
    label: 'Temporary processing failure',
    summary: 'Attempt 1 fails with transient timeout; automatic backoff retry succeeds on attempt 2.',
  },
  {
    id: 'multiple_failures',
    label: 'Multiple failed attempts',
    summary: 'Fails repeatedly with exponential backoff before recovering on the final retry attempt.',
  },
  {
    id: 'dlq_routed',
    label: 'Move to simulated Dead-Letter Queue',
    summary: 'Exhausts all configured retries and routes message into the local DLQ pending manual replay.',
  },
  {
    id: 'retry_recovery',
    label: 'DLQ retry and recovery',
    summary: 'Simulates full cycle: retry exhaustion, DLQ quarantine, and successful replay recovery.',
  },
];

const ARCHITECTURE_MAP = [
  { layer: 'Object & Artifact Storage', local: 'LocalStorageAdapter (storage/*)', cloud: 'Amazon S3 (raw/processed/rejected prefixes)' },
  { layer: 'Metadata & Baselines', local: 'JSON metadata files on disk', cloud: 'Amazon S3 + DynamoDB / RDS' },
  { layer: 'Processing Engine', local: 'server/processing/engine.ts', cloud: 'AWS Lambda containerized worker' },
  { layer: 'Queue & Dead-Letter Queue', local: 'LocalSimulatedQueueAdapter', cloud: 'Amazon SQS + Redrive Policy DLQ' },
  { layer: 'Scheduled API Ingestion', local: 'Manual trigger via /api/sources/:id/run', cloud: 'Amazon EventBridge cron rules' },
  { layer: 'Observability & Security', local: 'Express structured logs & allowlist', cloud: 'Amazon CloudWatch + AWS IAM least privilege' },
];

interface SimulatorPageProps {
  onHistoryUpdated: () => Promise<void>;
}

export function SimulatorPage({ onHistoryUpdated }: SimulatorPageProps) {
  const [scenario, setScenario] = useState<SimulationScenario>('temporary_failure');
  const [datasetLabel, setDatasetLabel] = useState('weather_hourly_batch.csv');
  const [maxRetries, setMaxRetries] = useState(3);
  const [baseBackoffMs, setBaseBackoffMs] = useState(500);
  const [failureReason, setFailureReason] = useState('');
  const [running, setRunning] = useState(false);
  const [replayingId, setReplayingId] = useState<string | null>(null);
  const [jobs, setJobs] = useState<PipelineJobRecord[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadHistory = async () => {
    try {
      const res = await api.getPipelineHistory();
      setJobs(res.jobs);
      if (!selectedJobId && res.jobs.length > 0) {
        setSelectedJobId(res.jobs[0].jobId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load pipeline history.');
    }
  };

  useEffect(() => {
    loadHistory();
  }, []);

  const handleSimulate = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunning(true);
    setError(null);
    try {
      const created = await api.simulatePipeline({
        scenario,
        datasetLabel: datasetLabel.trim() || 'dataset_batch.csv',
        maxRetries,
        baseBackoffMs,
        failureReason: failureReason.trim() || undefined,
      });
      setJobs((prev) => [created, ...prev]);
      setSelectedJobId(created.jobId);
      await onHistoryUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Simulation failed.');
    } finally {
      setRunning(false);
    }
  };

  const handleReplay = async (jobId: string) => {
    setReplayingId(jobId);
    setError(null);
    try {
      const updated = await api.replayPipelineJob(jobId);
      setJobs((prev) => prev.map((j) => (j.jobId === jobId ? updated : j)));
      setSelectedJobId(jobId);
      await onHistoryUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Replay failed.');
    } finally {
      setReplayingId(null);
    }
  };

  const selectedJob = jobs.find((j) => j.jobId === selectedJobId) ?? jobs[0] ?? null;

  const statusMeta = (st: PipelineJobRecord['currentStatus']) => {
    switch (st) {
      case 'completed':
        return { text: 'Completed', cls: 'text-emerald-400' };
      case 'recovered':
        return { text: 'Recovered', cls: 'text-green-300' };
      case 'dlq':
        return { text: 'In simulated DLQ', cls: 'text-rose-400' };
      default:
        return { text: 'Failed', cls: 'text-rose-400' };
    }
  };

  const recoveryLabel = (r: PipelineJobRecord['recoveryStatus']) => {
    switch (r) {
      case 'not_needed':
        return 'Not needed';
      case 'auto_recovered':
        return 'Auto-recovered via retry';
      case 'pending_replay':
        return 'Pending DLQ replay';
      case 'replayed_and_recovered':
        return 'Replayed from DLQ & recovered';
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#ecf7f0]">
          Pipeline Failure Simulator
        </h1>
        <p className="mt-1 text-sm text-[#9bb8a7]">
          Demonstrate exponential backoff retries, Dead-Letter Queue routing, and manual replay recovery locally.
        </p>
      </div>

      {/* Explicit Local Simulation Notice */}
      <div className="glass-panel rounded-xl px-5 py-3.5 flex items-start gap-2.5 text-xs text-[#c2dacb]">
        <Info className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          <strong className="text-[#ecf7f0] font-semibold">Local simulation only:</strong> Jobs run against{' '}
          <span className="font-mono text-emerald-300">LocalSimulatedQueueAdapter</span> and persist to{' '}
          <span className="font-mono text-emerald-300">storage/metadata/pipeline_history.json</span>. This does not execute real Amazon SQS or AWS Lambda calls, though the adapter interface is structured for direct cloud replacement.
        </p>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Scenario configuration */}
        <section className="glass-panel rounded-2xl p-6 xl:col-span-5">
          <h2 className="text-base font-semibold text-[#ecf7f0] mb-4">Run Failure Scenario</h2>
          <form onSubmit={handleSimulate} className="space-y-4">
            <fieldset className="space-y-2">
              <legend className="text-xs font-medium text-[#9bb8a7] mb-1.5">
                Select behavior to simulate
              </legend>
              {SCENARIOS.map((sc) => {
                const checked = scenario === sc.id;
                return (
                  <label
                    key={sc.id}
                    className={`block rounded-xl p-3 border cursor-pointer transition-colors ${
                      checked
                        ? 'bg-emerald-500/12 border-emerald-400/35'
                        : 'bg-black/25 border-emerald-200/[0.08] hover:border-emerald-300/20'
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      <input
                        type="radio"
                        name="scenario"
                        value={sc.id}
                        checked={checked}
                        onChange={() => setScenario(sc.id)}
                        className="mt-1 accent-emerald-500"
                      />
                      <div>
                        <p className="text-sm font-medium text-[#ecf7f0]">{sc.label}</p>
                        <p className="text-xs text-[#9bb8a7] mt-0.5 leading-relaxed">
                          {sc.summary}
                        </p>
                      </div>
                    </div>
                  </label>
                );
              })}
            </fieldset>

            <div>
              <label htmlFor="sim-dataset" className="block text-xs text-[#9bb8a7] mb-1.5">
                Simulated payload label
              </label>
              <input
                id="sim-dataset"
                type="text"
                value={datasetLabel}
                onChange={(e) => setDatasetLabel(e.target.value)}
                className="w-full glass-input rounded-lg px-3 py-2 text-sm font-mono"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="sim-retries" className="block text-xs text-[#9bb8a7] mb-1.5">
                  Max attempts (1–5)
                </label>
                <input
                  id="sim-retries"
                  type="number"
                  min={1}
                  max={5}
                  value={maxRetries}
                  onChange={(e) =>
                    setMaxRetries(Math.max(1, Math.min(5, Number(e.target.value) || 3)))
                  }
                  className="w-full glass-input rounded-lg px-3 py-2 text-sm font-mono tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="sim-backoff" className="block text-xs text-[#9bb8a7] mb-1.5">
                  Base backoff (ms)
                </label>
                <input
                  id="sim-backoff"
                  type="number"
                  min={100}
                  max={5000}
                  step={100}
                  value={baseBackoffMs}
                  onChange={(e) =>
                    setBaseBackoffMs(Math.max(100, Math.min(5000, Number(e.target.value) || 500)))
                  }
                  className="w-full glass-input rounded-lg px-3 py-2 text-sm font-mono tabular-nums"
                />
              </div>
            </div>

            {scenario !== 'success' && (
              <div>
                <label htmlFor="sim-reason" className="block text-xs text-[#9bb8a7] mb-1.5">
                  Custom failure reason (optional)
                </label>
                <input
                  id="sim-reason"
                  type="text"
                  value={failureReason}
                  onChange={(e) => setFailureReason(e.target.value)}
                  placeholder="Leave blank for scenario default"
                  className="w-full glass-input rounded-lg px-3 py-2 text-xs"
                />
              </div>
            )}

            {error && (
              <p role="alert" className="text-xs text-rose-300">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={running}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white text-sm font-medium transition-colors cursor-pointer"
            >
              <Play className="w-4 h-4" />
              <span>{running ? 'Running simulation…' : 'Run Local Simulation'}</span>
            </button>
          </form>
        </section>

        {/* Active job inspector & timeline */}
        <section className="glass-panel rounded-2xl p-6 xl:col-span-7 space-y-6">
          {!selectedJob ? (
            <div className="py-16 text-center">
              <h2 className="text-base font-semibold text-[#ecf7f0]">No simulated jobs yet</h2>
              <p className="mt-1.5 text-sm text-[#9bb8a7] max-w-sm mx-auto">
                Choose a scenario on the left and click &ldquo;Run Local Simulation&rdquo; to inspect retry attempts, exponential backoff, and DLQ replay recovery.
              </p>
            </div>
          ) : (
            <>
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-emerald-200/[0.08]">
                <div>
                  <p className="text-xs font-mono text-[#6c8777]">
                    {selectedJob.jobId} · Local simulation
                  </p>
                  <h2 className="text-lg font-semibold text-[#ecf7f0] mt-0.5">
                    {selectedJob.datasetLabel}
                  </h2>
                  <p className={`text-sm font-medium mt-1 ${statusMeta(selectedJob.currentStatus).cls}`}>
                    {statusMeta(selectedJob.currentStatus).text} · {recoveryLabel(selectedJob.recoveryStatus)}
                  </p>
                </div>

                {selectedJob.inDeadLetterQueue && (
                  <button
                    type="button"
                    disabled={replayingId === selectedJob.jobId}
                    onClick={() => handleReplay(selectedJob.jobId)}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>
                      {replayingId === selectedJob.jobId ? 'Replaying…' : 'Replay from DLQ'}
                    </span>
                  </button>
                )}
              </div>

              {/* Clean horizontal state flow */}
              <div className="flex flex-wrap items-center gap-2 text-xs font-mono py-2">
                {[
                  { label: 'Ingest', active: true, tone: 'text-emerald-300' },
                  { label: 'Local Queue', active: true, tone: 'text-emerald-300' },
                  {
                    label: `Worker (${selectedJob.attemptCount}x)`,
                    active: true,
                    tone: selectedJob.attemptCount > 1 ? 'text-amber-300' : 'text-emerald-300',
                  },
                  ...(selectedJob.inDeadLetterQueue ||
                  selectedJob.recoveryStatus === 'replayed_and_recovered'
                    ? [
                        {
                          label: 'Simulated DLQ',
                          active: true,
                          tone: selectedJob.inDeadLetterQueue ? 'text-rose-400' : 'text-amber-300',
                        },
                      ]
                    : []),
                  {
                    label:
                      selectedJob.currentStatus === 'dlq'
                        ? 'Awaiting Replay'
                        : selectedJob.currentStatus === 'recovered'
                        ? 'Recovered'
                        : 'Processed',
                    active: true,
                    tone: statusMeta(selectedJob.currentStatus).cls,
                  },
                ].map((stage, i, arr) => (
                  <span key={`${stage.label}-${i}`} className="inline-flex items-center gap-2">
                    <span className={`font-medium ${stage.tone}`}>{stage.label}</span>
                    {i < arr.length - 1 && (
                      <ArrowRight className="w-3.5 h-3.5 text-[#455e4f]" aria-hidden="true" />
                    )}
                  </span>
                ))}
              </div>

              {selectedJob.failureReason && (
                <div className="rounded-xl bg-black/40 border border-emerald-200/[0.08] px-4 py-3 text-xs text-[#c2dacb]">
                  <span className="text-[#6c8777]">Failure reason: </span>
                  {selectedJob.failureReason}
                </div>
              )}

              {/* Retry attempt history */}
              <div>
                <h3 className="text-sm font-medium text-[#d8eee1] mb-3">
                  Retry Attempt Timeline ({selectedJob.attempts.length})
                </h3>
                <ol className="divide-y divide-emerald-200/[0.06]">
                  {selectedJob.attempts.map((att) => (
                    <li
                      key={att.attemptNumber}
                      className="py-3 flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 text-xs"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <p className="font-mono text-[#ecf7f0]">
                          Attempt #{att.attemptNumber}{' '}
                          <span className="text-[#6c8777]">({att.phase.replace('_', ' ')})</span>{' '}
                          <span
                            className={
                              att.status === 'succeeded'
                                ? 'text-emerald-400 font-medium'
                                : 'text-rose-400 font-medium'
                            }
                          >
                            {att.status === 'succeeded' ? 'Succeeded' : `Failed · ${att.errorCode}`}
                          </span>
                        </p>
                        {att.errorMessage && (
                          <p className="text-[#9bb8a7]">{att.errorMessage}</p>
                        )}
                      </div>
                      <span className="font-mono tabular-nums text-[#6c8777] whitespace-nowrap shrink-0">
                        {att.backoffBeforeMs > 0 ? `backoff ${att.backoffBeforeMs} ms · ` : ''}
                        {att.durationMs} ms · {formatFullTimestamp(att.timestamp)}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            </>
          )}
        </section>
      </div>

      {/* Persisted Simulation History Table */}
      <section className="glass-panel rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-emerald-200/[0.08]">
          <h2 className="text-base font-semibold text-[#ecf7f0]">
            Persisted Simulation History ({jobs.length})
          </h2>
          <p className="text-xs text-[#6c8777] mt-0.5">
            Survives backend restarts · Select any job to inspect its timeline or replay from DLQ
          </p>
        </div>
        {jobs.length === 0 ? (
          <p className="px-6 py-8 text-sm text-[#6c8777]">No simulations recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-emerald-200/[0.08] text-[#6c8777]">
                  <th className="py-3 px-6 font-medium">Job ID</th>
                  <th className="py-3 px-4 font-medium">Dataset</th>
                  <th className="py-3 px-4 font-medium">Scenario</th>
                  <th className="py-3 px-4 font-medium text-right">Attempts</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                  <th className="py-3 px-4 font-medium">Recovery</th>
                  <th className="py-3 px-4 font-medium">Created</th>
                  <th className="py-3 px-6 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-emerald-200/[0.06]">
                {jobs.map((job) => {
                  const st = statusMeta(job.currentStatus);
                  return (
                    <tr
                      key={job.jobId}
                      className={`transition-colors ${
                        selectedJob?.jobId === job.jobId
                          ? 'bg-emerald-500/[0.08]'
                          : 'hover:bg-emerald-400/[0.04]'
                      }`}
                    >
                      <td className="py-3 px-6 font-mono text-[#ecf7f0]">
                        <button
                          type="button"
                          onClick={() => setSelectedJobId(job.jobId)}
                          className="hover:text-emerald-300 cursor-pointer"
                        >
                          {job.jobId}
                        </button>
                      </td>
                      <td className="py-3 px-4 font-mono text-[#c2dacb] truncate max-w-[180px]">
                        {job.datasetLabel}
                      </td>
                      <td className="py-3 px-4 text-[#9bb8a7] whitespace-nowrap">
                        {job.scenario.replace(/_/g, ' ')}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-[#d8eee1]">
                        {job.attemptCount}
                      </td>
                      <td className={`py-3 px-4 font-medium whitespace-nowrap ${st.cls}`}>
                        {st.text}
                      </td>
                      <td className="py-3 px-4 text-[#9bb8a7] whitespace-nowrap">
                        {recoveryLabel(job.recoveryStatus)}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-[#6c8777] whitespace-nowrap">
                        {formatTimestamp(job.createdAt)}
                      </td>
                      <td className="py-3 px-6 text-right whitespace-nowrap">
                        {job.inDeadLetterQueue ? (
                          <button
                            type="button"
                            aria-label={`Replay ${job.jobId} from DLQ`}
                            disabled={replayingId === job.jobId}
                            onClick={() => handleReplay(job.jobId)}
                            className="text-emerald-400 hover:text-emerald-300 font-medium cursor-pointer"
                          >
                            {replayingId === job.jobId ? 'Replaying…' : 'Replay DLQ'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            aria-label={`Inspect job ${job.jobId}`}
                            onClick={() => setSelectedJobId(job.jobId)}
                            className="text-[#9bb8a7] hover:text-[#ecf7f0] cursor-pointer"
                          >
                            Inspect
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Honest Local vs Future AWS Architecture Map */}
      <section className="glass-panel rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-emerald-200/[0.08]">
          <h2 className="text-base font-semibold text-[#ecf7f0]">
            Local Execution vs. Future AWS Integration
          </h2>
          <p className="text-xs text-[#6c8777] mt-0.5">
            Clean adapter boundaries allow swapping local components for managed AWS services without rewriting business logic.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-emerald-200/[0.08] text-[#6c8777]">
                <th className="py-3 px-6 font-medium">Architecture Layer</th>
                <th className="py-3 px-4 font-medium">Active Local Implementation</th>
                <th className="py-3 px-6 font-medium">Planned AWS Target (Not Connected)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-emerald-200/[0.06]">
              {ARCHITECTURE_MAP.map((row) => (
                <tr key={row.layer}>
                  <td className="py-3 px-6 font-medium text-[#ecf7f0]">{row.layer}</td>
                  <td className="py-3 px-4 font-mono text-emerald-300/90">{row.local}</td>
                  <td className="py-3 px-6 text-[#9bb8a7]">{row.cloud}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
