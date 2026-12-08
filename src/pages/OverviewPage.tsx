import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, RefreshCw, Upload, Activity, Workflow } from 'lucide-react';
import type { DashboardOverview, PageId } from '../types/cloudweave';
import { formatTimestamp, tierTextClass } from '../services/api';

interface OverviewPageProps {
  overview: DashboardOverview | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onNavigate: (page: PageId, analysisId?: string) => void;
}

export function OverviewPage({
  overview,
  loading,
  error,
  onRefresh,
  onNavigate,
}: OverviewPageProps) {
  if (loading && !overview) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="glass-panel rounded-xl h-24 animate-pulse" />
          ))}
        </div>
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
          <div className="glass-panel rounded-2xl h-72 animate-pulse" />
          <div className="glass-panel rounded-2xl h-72 animate-pulse" />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="glass-panel rounded-2xl p-8 text-center">
        <p className="text-rose-400 font-medium">{error}</p>
        <button
          type="button"
          onClick={onRefresh}
          className="mt-4 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-medium cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  const m = overview?.metrics;
  const hasDatasets = (m?.totalDatasets ?? 0) > 0;

  const kpis = [
    {
      label: 'Datasets processed',
      value: m ? m.totalDatasets.toLocaleString() : '0',
      sub: hasDatasets ? 'Stored locally' : 'No uploads yet',
      tone: 'text-[#ecf7f0]',
    },
    {
      label: 'Records analyzed',
      value: m ? m.totalRecordsAnalyzed.toLocaleString() : '0',
      sub: hasDatasets
        ? `${m!.totalValidRecords.toLocaleString()} valid`
        : 'Awaiting ingestion',
      tone: 'text-[#ecf7f0]',
    },
    {
      label: 'Avg quality score',
      value: m && m.avgQualityScore !== null ? `${m.avgQualityScore.toFixed(1)}` : '—',
      sub: m && m.avgQualityScore !== null ? 'Out of 100' : 'Requires 1+ dataset',
      tone:
        m && m.avgQualityScore !== null
          ? m.avgQualityScore >= 90
            ? 'text-emerald-400'
            : m.avgQualityScore >= 75
            ? 'text-green-300'
            : m.avgQualityScore >= 55
            ? 'text-amber-300'
            : 'text-rose-400'
          : 'text-[#6c8777]',
    },
    {
      label: 'Anomalies flagged',
      value: m ? m.totalAnomaliesDetected.toLocaleString() : '0',
      sub: hasDatasets ? 'Marked for review' : 'Isolation Forest',
      tone: (m?.totalAnomaliesDetected ?? 0) > 0 ? 'text-amber-300' : 'text-[#ecf7f0]',
    },
    {
      label: 'Failed / DLQ jobs',
      value: m ? m.failedProcessingJobs.toLocaleString() : '0',
      sub:
        (m?.dlqJobsCount ?? 0) > 0
          ? `${m!.dlqJobsCount} in simulated DLQ`
          : 'No active failures',
      tone: (m?.failedProcessingJobs ?? 0) > 0 ? 'text-rose-400' : 'text-emerald-400',
    },
    {
      label: 'Active sources',
      value: m ? m.activeDataSources.toLocaleString() : '0',
      sub: 'Allowlisted APIs',
      tone: 'text-emerald-300',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Page header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#ecf7f0]">
            Data Reliability Overview
          </h1>
          <p className="mt-1 text-sm text-[#9bb8a7]">
            Real-time statistics calculated directly from processed datasets, monitored sources, and local pipeline logs.
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg glass-panel hover:border-emerald-400/30 text-xs font-medium text-[#c2dacb] transition-colors self-start sm:self-auto cursor-pointer whitespace-nowrap"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* 6 KPI Grid */}
      <section aria-label="Key reliability metrics" className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
        {kpis.map((kpi) => (
          <div key={kpi.label} className="glass-panel rounded-xl px-4 py-4">
            <p className="text-xs text-[#9bb8a7] truncate">{kpi.label}</p>
            <p className={`mt-2 text-2xl font-mono font-semibold tabular-nums ${kpi.tone}`}>
              {kpi.value}
            </p>
            <p className="mt-1 text-xs text-[#6c8777] truncate">{kpi.sub}</p>
          </div>
        ))}
      </section>

      {/* Honest Empty State when zero datasets have been processed */}
      {!hasDatasets ? (
        <section className="glass-panel rounded-2xl p-8 sm:p-12">
          <div className="max-w-2xl">
            <h2 className="text-xl font-semibold text-[#ecf7f0]">
              No datasets processed yet
            </h2>
            <p className="mt-2 text-sm text-[#9bb8a7] leading-relaxed">
              CloudWeave displays only genuine metrics computed from backend analyses—no synthetic placeholder charts. Upload a CSV or JSON file, pull live hourly data from Open-Meteo, or test retry behavior in the failure simulator.
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onNavigate('ingestion')}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-medium transition-colors cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                <span>Upload CSV / JSON</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('sources')}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-emerald-400/25 hover:bg-emerald-400/10 text-[#d8eee1] text-sm font-medium transition-colors cursor-pointer"
              >
                <Activity className="w-4 h-4 text-emerald-400" />
                <span>Collect from Open-Meteo</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('simulator')}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-emerald-200/15 hover:bg-emerald-400/5 text-[#9bb8a7] hover:text-[#ecf7f0] text-sm font-medium transition-colors cursor-pointer"
              >
                <Workflow className="w-4 h-4" />
                <span>Open Failure Simulator</span>
              </button>
            </div>
          </div>

          <div className="mt-8 pt-6 border-t border-emerald-200/[0.08] grid grid-cols-1 md:grid-cols-3 gap-6 text-sm">
            <div>
              <p className="font-medium text-[#ecf7f0]">1. Unified Processing Engine</p>
              <p className="mt-1 text-xs text-[#9bb8a7] leading-relaxed">
                Manual uploads and API feeds pass through the same type inference, duplicate detection, and rule validator without silently dropping rows.
              </p>
            </div>
            <div>
              <p className="font-medium text-[#ecf7f0]">2. Explainable Anomalies</p>
              <p className="mt-1 text-xs text-[#9bb8a7] leading-relaxed">
                Isolation Forest isolates unusual numerical records for review, paired with separate transparent z-score and interquartile comparisons.
              </p>
            </div>
            <div>
              <p className="font-medium text-[#ecf7f0]">3. Data Drift Radar</p>
              <p className="mt-1 text-xs text-[#9bb8a7] leading-relaxed">
                Statistical baselines are saved automatically so subsequent compatible uploads are checked via Population Stability Index (PSI).
              </p>
            </div>
          </div>
        </section>
      ) : (
        <>
          {/* Trend charts */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <section className="glass-panel rounded-2xl p-6">
              <div className="flex items-baseline justify-between gap-4 mb-5">
                <div>
                  <h2 className="text-base font-semibold text-[#ecf7f0]">Data Quality Trend</h2>
                  <p className="text-xs text-[#6c8777] mt-0.5">
                    Overall passport score, completeness, and validity across runs
                  </p>
                </div>
                <span className="text-xs font-mono text-[#9bb8a7] tabular-nums whitespace-nowrap shrink-0">
                  {overview!.qualityTrend.length} run{overview!.qualityTrend.length === 1 ? '' : 's'}
                </span>
              </div>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart
                    data={overview!.qualityTrend}
                    margin={{ top: 8, right: 12, left: -16, bottom: 0 }}
                  >
                    <defs>
                      <linearGradient id="cwQualityGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#34d399" stopOpacity={0.32} />
                        <stop offset="95%" stopColor="#34d399" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid stroke="rgba(167,243,208,0.07)" strokeDasharray="3 3" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fill: '#6c8777', fontSize: 11 }}
                      axisLine={{ stroke: 'rgba(167,243,208,0.1)' }}
                      tickLine={false}
                    />
                    <YAxis
                      domain={[0, 100]}
                      tick={{ fill: '#6c8777', fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'rgba(6, 13, 9, 0.94)',
                        border: '1px solid rgba(110, 231, 183, 0.24)',
                        borderRadius: '10px',
                        fontSize: '12px',
                        color: '#ecf7f0',
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="qualityScore"
                      name="Quality score"
                      stroke="#34d399"
                      strokeWidth={2}
                      dot={{ r: 3, fill: '#34d399', strokeWidth: 0 }}
                      fill="url(#cwQualityGrad)"
                      isAnimationActive={false}
                    />
                    <Area
                      type="monotone"
                      dataKey="completenessPct"
                      name="Completeness %"
                      stroke="#86efac"
                      strokeWidth={1.5}
                      strokeDasharray="4 4"
                      fill="none"
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </section>

            <section className="glass-panel rounded-2xl p-6">
              <div className="flex items-baseline justify-between gap-4 mb-5">
                <div>
                  <h2 className="text-base font-semibold text-[#ecf7f0]">
                    Anomalies &amp; Rejected Records
                  </h2>
                  <p className="text-xs text-[#6c8777] mt-0.5">
                    Review-required ML flags versus hard validation rejections
                  </p>
                </div>
                <span className="text-xs font-mono text-[#9bb8a7] tabular-nums">
                  {m!.totalReviewRecords} review · {m!.totalRejectedRecords} rejected
                </span>
              </div>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={overview!.anomalyTrend}
                    margin={{ top: 8, right: 12, left: -16, bottom: 0 }}
                  >
                    <CartesianGrid stroke="rgba(167,243,208,0.07)" strokeDasharray="3 3" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fill: '#6c8777', fontSize: 11 }}
                      axisLine={{ stroke: 'rgba(167,243,208,0.1)' }}
                      tickLine={false}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fill: '#6c8777', fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'rgba(6, 13, 9, 0.94)',
                        border: '1px solid rgba(110, 231, 183, 0.24)',
                        borderRadius: '10px',
                        fontSize: '12px',
                        color: '#ecf7f0',
                      }}
                    />
                    <Bar dataKey="anomalies" name="Anomalies (review)" fill="#fbbf24" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                    <Bar dataKey="rejected" name="Rejected rows" fill="#f87171" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
          </div>

          {/* Latest dataset analyses */}
          <section className="glass-panel rounded-2xl overflow-hidden">
            <div className="px-6 py-4 flex items-center justify-between gap-4 border-b border-emerald-200/[0.08]">
              <div>
                <h2 className="text-base font-semibold text-[#ecf7f0]">Latest Dataset Analyses</h2>
                <p className="text-xs text-[#6c8777] mt-0.5">
                  Select a dataset to inspect its records, Reliability Passport, or Drift Radar
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('analysis')}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 hover:text-emerald-300 cursor-pointer whitespace-nowrap"
              >
                <span>Open Analysis</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead>
                  <tr className="border-b border-emerald-200/[0.08] text-xs text-[#6c8777]">
                    <th className="py-3 px-6 font-medium">Dataset</th>
                    <th className="py-3 px-4 font-medium">Source</th>
                    <th className="py-3 px-4 font-medium text-right">Rows</th>
                    <th className="py-3 px-4 font-medium text-right">Score</th>
                    <th className="py-3 px-4 font-medium">Rating</th>
                    <th className="py-3 px-4 font-medium text-right">Anomalies</th>
                    <th className="py-3 px-4 font-medium text-right">Rejected</th>
                    <th className="py-3 px-6 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-emerald-200/[0.06]">
                  {overview!.latestAnalyses.map((ds) => (
                    <tr
                      key={ds.analysisId}
                      className="hover:bg-emerald-400/[0.04] transition-colors"
                    >
                      <td className="py-3 px-6">
                        <p className="font-medium text-[#ecf7f0] truncate max-w-[220px]">
                          {ds.datasetName}
                        </p>
                        <p className="text-xs text-[#6c8777] font-mono">
                          {ds.fileFormat.toUpperCase()} · {formatTimestamp(ds.processedAt)}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-xs text-[#9bb8a7]">
                        {ds.sourceType === 'api' ? 'Public API' : 'File upload'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-[#d8eee1]">
                        {ds.totalRows.toLocaleString()}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-[#ecf7f0]">
                        {ds.qualityScore.toFixed(1)}
                      </td>
                      <td className={`py-3 px-4 text-xs font-medium ${tierTextClass(ds.classification)}`}>
                        {ds.classification}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-300">
                        {ds.anomalyStatus === 'skipped' ? '—' : ds.anomalyCount}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-rose-400">
                        {ds.rejectedCount}
                      </td>
                      <td className="py-3 px-6 text-right whitespace-nowrap">
                        <button
                          type="button"
                          aria-label={`Inspect ${ds.datasetName}`}
                          onClick={() => onNavigate('analysis', ds.analysisId)}
                          className="text-xs font-medium text-emerald-400 hover:text-emerald-300 mr-3 cursor-pointer"
                        >
                          Inspect
                        </button>
                        <button
                          type="button"
                          aria-label={`View passport for ${ds.datasetName}`}
                          onClick={() => onNavigate('passport', ds.analysisId)}
                          className="text-xs font-medium text-[#9bb8a7] hover:text-[#ecf7f0] cursor-pointer"
                        >
                          Passport
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {/* Pipeline Status & Recent Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="glass-panel rounded-2xl p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-semibold text-[#ecf7f0]">Pipeline Status</h2>
            <button
              type="button"
              onClick={() => onNavigate('simulator')}
              className="text-xs font-medium text-emerald-400 hover:text-emerald-300 cursor-pointer"
            >
              Simulator
            </button>
          </div>
          <p className="text-xs text-[#6c8777] mb-5">
            Local simulated queue history (mirrors SQS/Lambda retry states)
          </p>
          <dl className="space-y-3 text-sm divide-y divide-emerald-200/[0.06]">
            <div className="flex justify-between pt-1">
              <dt className="text-[#9bb8a7]">Total simulated jobs</dt>
              <dd className="font-mono tabular-nums text-[#ecf7f0]">
                {overview?.pipelineStatus.totalJobs ?? 0}
              </dd>
            </div>
            <div className="flex justify-between pt-3">
              <dt className="text-[#9bb8a7]">Completed cleanly</dt>
              <dd className="font-mono tabular-nums text-emerald-400">
                {overview?.pipelineStatus.completed ?? 0}
              </dd>
            </div>
            <div className="flex justify-between pt-3">
              <dt className="text-[#9bb8a7]">Recovered via retry</dt>
              <dd className="font-mono tabular-nums text-green-300">
                {overview?.pipelineStatus.recovered ?? 0}
              </dd>
            </div>
            <div className="flex justify-between pt-3">
              <dt className="text-[#9bb8a7]">In Dead-Letter Queue</dt>
              <dd className="font-mono tabular-nums text-rose-400">
                {overview?.pipelineStatus.inDlq ?? 0}
              </dd>
            </div>
          </dl>
        </section>

        <section className="glass-panel rounded-2xl p-6 lg:col-span-2">
          <h2 className="text-base font-semibold text-[#ecf7f0] mb-4">Recent Activity</h2>
          {!overview?.recentActivity || overview.recentActivity.length === 0 ? (
            <p className="text-sm text-[#6c8777] py-6">
              Activity events will appear here after your first dataset upload, API collection, or pipeline simulation.
            </p>
          ) : (
            <ul className="divide-y divide-emerald-200/[0.06]">
              {overview.recentActivity.slice(0, 7).map((ev) => (
                <li key={ev.id} className="py-3 flex flex-col sm:flex-row sm:items-baseline justify-between gap-1">
                  <div className="min-w-0">
                    <p
                      className={`text-sm font-medium truncate ${
                        ev.category === 'error'
                          ? 'text-rose-300'
                          : ev.category === 'anomaly'
                          ? 'text-amber-200'
                          : 'text-[#ecf7f0]'
                      }`}
                    >
                      {ev.title}
                    </p>
                    <p className="text-xs text-[#9bb8a7] truncate mt-0.5">{ev.detail}</p>
                  </div>
                  <span className="text-xs font-mono tabular-nums text-[#6c8777] whitespace-nowrap shrink-0">
                    {formatTimestamp(ev.timestamp)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
