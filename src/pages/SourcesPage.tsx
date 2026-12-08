import { useEffect, useState } from 'react';
import {
  Info,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type { DataSourceConfig, PageId } from '../types/cloudweave';
import { api, formatFullTimestamp, formatTimestamp } from '../services/api';

interface SourcesPageProps {
  onDatasetCreated: (analysisId: string) => Promise<void>;
  onNavigate: (page: PageId, analysisId?: string) => void;
}

export function SourcesPage({ onDatasetCreated, onNavigate }: SourcesPageProps) {
  const [sources, setSources] = useState<DataSourceConfig[]>([]);
  const [loading, setLoading] = useState(true);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    sourceName: string;
    outcome: 'ingested' | 'unchanged' | 'error';
    message: string;
  } | null>(null);
  const [addingDiag, setAddingDiag] = useState(false);

  const loadSources = async () => {
    setLoading(true);
    try {
      const res = await api.listSources();
      setSources(res.sources);
      if (!selectedId && res.sources.length > 0) {
        setSelectedId(res.sources[0].id);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSources();
  }, []);

  const handleRun = async (source: DataSourceConfig) => {
    setRunningId(source.id);
    setFeedback(null);
    setSelectedId(source.id);
    try {
      const res = await api.runSource(source.id, false);
      setSources((prev) => prev.map((s) => (s.id === res.source.id ? res.source : s)));
      setFeedback({
        sourceName: source.name,
        outcome: res.run.outcome,
        message: res.run.message,
      });
      if (res.analysisId && res.run.outcome === 'ingested') {
        await onDatasetCreated(res.analysisId);
      }
    } catch (err) {
      setFeedback({
        sourceName: source.name,
        outcome: 'error',
        message: err instanceof Error ? err.message : 'Request failed.',
      });
    } finally {
      setRunningId(null);
    }
  };

  const handleAddUnavailableTest = async () => {
    setAddingDiag(true);
    try {
      const created = await api.createSource({
        name: 'Unavailable Endpoint Diagnostic',
        provider: 'diagnostic-unavailable',
        locationLabel: 'Fault-injection test',
        latitude: 0,
        longitude: 0,
      });
      setSources((prev) => [...prev, created]);
      setSelectedId(created.id);
    } finally {
      setAddingDiag(false);
    }
  };

  const handleDelete = async (id: string) => {
    await api.deleteSource(id);
    const next = sources.filter((s) => s.id !== id);
    setSources(next);
    if (selectedId === id) {
      setSelectedId(next[0]?.id ?? null);
    }
  };

  const statusLabel = (st: DataSourceConfig['lastStatus']) => {
    switch (st) {
      case 'healthy':
        return { text: 'Healthy (updated)', cls: 'text-emerald-400' };
      case 'unchanged':
        return { text: 'Healthy (unchanged)', cls: 'text-green-300' };
      case 'error':
        return { text: 'Error', cls: 'text-rose-400' };
      default:
        return { text: 'Not collected yet', cls: 'text-[#6c8777]' };
    }
  };

  const activeSource = sources.find((s) => s.id === selectedId) ?? sources[0] ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#ecf7f0]">
            Data Source Health Monitor
          </h1>
          <p className="mt-1 text-sm text-[#9bb8a7]">
            Live response status, latency, failure streaks, and update freshness across configured public API connectors.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 self-start sm:self-auto">
          <button
            type="button"
            disabled={addingDiag}
            onClick={handleAddUnavailableTest}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-emerald-200/15 hover:bg-emerald-400/10 text-xs font-medium text-[#c2dacb] cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Fault-Test Source</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('ingestion')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Configure API Source</span>
          </button>
          <button
            type="button"
            onClick={loadSources}
            aria-label="Refresh source health"
            className="p-2 rounded-lg glass-panel hover:border-emerald-400/30 text-[#c2dacb] cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Policy note */}
      <div className="glass-panel rounded-xl px-5 py-3.5 flex items-start gap-2.5 text-xs text-[#9bb8a7]">
        <Info className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          An unchanged dataset (matching SHA-256 checksum) is recorded as <strong className="text-green-300 font-medium">Healthy (unchanged)</strong> rather than a failure, because public telemetry APIs often refresh hourly or daily.
        </p>
      </div>

      {feedback && (
        <div
          role="status"
          className={`rounded-xl px-5 py-3.5 text-sm border ${
            feedback.outcome === 'error'
              ? 'bg-rose-500/10 border-rose-400/25 text-rose-200'
              : 'bg-emerald-500/10 border-emerald-400/25 text-emerald-100'
          }`}
        >
          <span className="font-medium">{feedback.sourceName}:</span> {feedback.message}
        </div>
      )}

      {/* Sources table */}
      <section className="glass-panel rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-emerald-200/[0.08] text-[#6c8777]">
                <th className="py-3.5 px-5 font-medium">Source</th>
                <th className="py-3.5 px-4 font-medium">Status</th>
                <th className="py-3.5 px-4 font-medium text-right">HTTP</th>
                <th className="py-3.5 px-4 font-medium text-right">Latency</th>
                <th className="py-3.5 px-4 font-medium text-right">Consec. Failures</th>
                <th className="py-3.5 px-4 font-medium">Last Attempt</th>
                <th className="py-3.5 px-4 font-medium">Last Success</th>
                <th className="py-3.5 px-4 font-medium">Dataset Updated</th>
                <th className="py-3.5 px-5 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-emerald-200/[0.06]">
              {sources.map((src) => {
                const st = statusLabel(src.lastStatus);
                const isRunning = runningId === src.id;
                const isSelected = activeSource?.id === src.id;
                return (
                  <tr
                    key={src.id}
                    className={`transition-colors ${
                      isSelected ? 'bg-emerald-500/[0.08]' : 'hover:bg-emerald-400/[0.04]'
                    }`}
                  >
                    <td className="py-3.5 px-5">
                      <button
                        type="button"
                        onClick={() => setSelectedId(src.id)}
                        className="text-left cursor-pointer"
                      >
                        <p className="text-sm font-medium text-[#ecf7f0] hover:text-emerald-300">
                          {src.name}
                        </p>
                        <p className="text-[11px] font-mono text-[#6c8777] mt-0.5">
                          {src.provider} · {src.locationLabel}
                        </p>
                      </button>
                    </td>
                    <td className={`py-3.5 px-4 font-medium whitespace-nowrap ${st.cls}`}>
                      {st.text}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-[#d8eee1]">
                      {src.lastHttpStatus ?? '—'}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-[#d8eee1] whitespace-nowrap">
                      {src.lastResponseTimeMs !== null ? `${src.lastResponseTimeMs} ms` : '—'}
                    </td>
                    <td
                      className={`py-3.5 px-4 text-right font-mono tabular-nums ${
                        src.consecutiveFailures > 0 ? 'text-rose-400 font-semibold' : 'text-[#9bb8a7]'
                      }`}
                    >
                      {src.consecutiveFailures}
                    </td>
                    <td className="py-3.5 px-4 font-mono tabular-nums text-[#9bb8a7] whitespace-nowrap">
                      {formatTimestamp(src.lastAttemptAt)}
                    </td>
                    <td className="py-3.5 px-4 font-mono tabular-nums text-[#9bb8a7] whitespace-nowrap">
                      {formatTimestamp(src.lastSuccessAt)}
                    </td>
                    <td className="py-3.5 px-4 font-mono tabular-nums text-[#9bb8a7] whitespace-nowrap">
                      {formatTimestamp(src.latestDatasetUpdatedAt)}
                    </td>
                    <td className="py-3.5 px-5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        aria-label={`Collect data from ${src.name}`}
                        disabled={runningId !== null}
                        onClick={() => handleRun(src)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-400/30 hover:bg-emerald-500/15 text-emerald-200 font-medium disabled:opacity-40 cursor-pointer mr-2"
                      >
                        {isRunning ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Play className="w-3.5 h-3.5" />
                        )}
                        <span>{isRunning ? 'Running' : 'Collect'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(src.id)}
                        aria-label={`Delete source ${src.name}`}
                        className="p-1.5 rounded-lg text-[#6c8777] hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer align-middle"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Selected source run history */}
      {activeSource && (
        <section className="glass-panel rounded-2xl p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 pb-4 border-b border-emerald-200/[0.08]">
            <div>
              <h2 className="text-base font-semibold text-[#ecf7f0]">
                {activeSource.name} — Collection History
              </h2>
              <p className="text-xs font-mono text-[#6c8777] mt-0.5 break-all">
                {activeSource.endpointDisplay} · {activeSource.totalRuns} total attempt
                {activeSource.totalRuns === 1 ? '' : 's'} · {activeSource.successfulRuns} succeeded
              </p>
            </div>
            {activeSource.lastAnalysisId && (
              <button
                type="button"
                onClick={() => onNavigate('analysis', activeSource.lastAnalysisId!)}
                className="text-xs font-medium text-emerald-400 hover:text-emerald-300 cursor-pointer whitespace-nowrap"
              >
                Open latest dataset →
              </button>
            )}
          </div>

          {activeSource.lastError && (
            <p className="text-xs text-rose-300">
              Latest recorded error: {activeSource.lastError}
            </p>
          )}

          {activeSource.recentRuns.length === 0 ? (
            <p className="text-sm text-[#6c8777] py-4">
              No collection requests executed for this source yet. Click &ldquo;Collect&rdquo; to trigger a live request.
            </p>
          ) : (
            <ul className="divide-y divide-emerald-200/[0.06]">
              {activeSource.recentRuns.map((run) => (
                <li
                  key={run.runId}
                  className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <span
                      className={`font-medium mr-2 ${
                        run.outcome === 'ingested'
                          ? 'text-emerald-400'
                          : run.outcome === 'unchanged'
                          ? 'text-green-300'
                          : 'text-rose-400'
                      }`}
                    >
                      {run.outcome === 'ingested'
                        ? 'Ingested'
                        : run.outcome === 'unchanged'
                        ? 'Unchanged'
                        : 'Error'}
                    </span>
                    <span className="text-[#c2dacb]">{run.message}</span>
                  </div>
                  <span className="font-mono tabular-nums text-[#6c8777] whitespace-nowrap shrink-0">
                    {run.httpStatus ? `HTTP ${run.httpStatus} · ` : ''}
                    {run.responseTimeMs} ms · {formatFullTimestamp(run.attemptedAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
