import { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Info } from 'lucide-react';
import type {
  AnomalyAnalysisResult,
  DatasetSummary,
  PageId,
} from '../types/cloudweave';
import { api } from '../services/api';
import { DatasetSelector, EmptyDatasetsState } from '../components/DatasetSelector';

interface AnomaliesPageProps {
  datasets: DatasetSummary[];
  selectedId: string | null;
  onSelectDataset: (id: string) => void;
  onNavigate: (page: PageId, analysisId?: string) => void;
}

export function AnomaliesPage({
  datasets,
  selectedId,
  onSelectDataset,
  onNavigate,
}: AnomaliesPageProps) {
  const [data, setData] = useState<{
    datasetName: string;
    totalRows: number;
    anomalies: AnomalyAnalysisResult;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedRowIndex, setSelectedRowIndex] = useState<number | null>(null);

  const activeId = selectedId ?? datasets[0]?.analysisId ?? null;

  useEffect(() => {
    if (!activeId) {
      setData(null);
      return;
    }
    setLoading(true);
    api
      .getAnomalies(activeId)
      .then((res) => {
        setData(res);
        setSelectedRowIndex(res.anomalies.flaggedRecords[0]?.rowIndex ?? null);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [activeId]);

  if (datasets.length === 0) {
    return (
      <EmptyDatasetsState
        title="No anomaly analyses available"
        description="Upload a CSV or JSON dataset with numerical features to run Isolation Forest anomaly detection with transparent feature-level explanations."
        onGoToIngestion={() => onNavigate('ingestion')}
      />
    );
  }

  const ml = data?.anomalies;
  const activeFlag =
    ml?.flaggedRecords.find((f) => f.rowIndex === selectedRowIndex) ??
    ml?.flaggedRecords[0] ??
    null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#ecf7f0]">
          Explainable Anomaly Detection
        </h1>
        <p className="mt-1 text-sm text-[#9bb8a7]">
          Isolation Forest path-length scoring paired with separate statistical distribution comparisons. Flagged rows require human review—never auto-deleted.
        </p>
      </div>

      <DatasetSelector datasets={datasets} selectedId={activeId} onSelect={onSelectDataset} />

      {loading && !ml && <div className="glass-panel rounded-2xl h-72 animate-pulse" />}

      {ml && (
        <>
          {/* Model metadata summary */}
          <section className="glass-panel rounded-2xl p-6 space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4 text-xs">
              <div>
                <p className="text-[#6c8777]">Status</p>
                <p
                  className={`mt-1 text-base font-semibold ${
                    ml.status === 'completed' ? 'text-emerald-400' : 'text-amber-300'
                  }`}
                >
                  {ml.status === 'completed' ? 'Completed' : 'Skipped'}
                </p>
              </div>
              <div>
                <p className="text-[#6c8777]">Rows evaluated</p>
                <p className="mt-1 font-mono text-base font-semibold text-[#ecf7f0] tabular-nums">
                  {ml.rowsEvaluated.toLocaleString()}
                </p>
              </div>
              <div>
                <p className="text-[#6c8777]">Flagged for review</p>
                <p
                  className={`mt-1 font-mono text-base font-semibold tabular-nums ${
                    ml.flaggedCount > 0 ? 'text-amber-300' : 'text-emerald-400'
                  }`}
                >
                  {ml.flaggedCount.toLocaleString()} ({ml.flaggedPct.toFixed(1)}%)
                </p>
              </div>
              <div>
                <p className="text-[#6c8777]">Score threshold</p>
                <p className="mt-1 font-mono text-base font-semibold text-[#d8eee1] tabular-nums">
                  {ml.status === 'completed' ? ml.scoreThreshold.toFixed(3) : '—'}
                </p>
              </div>
              <div>
                <p className="text-[#6c8777]">Contamination</p>
                <p className="mt-1 font-mono text-base font-semibold text-[#d8eee1] tabular-nums">
                  {(ml.contamination * 100).toFixed(0)}%
                </p>
              </div>
            </div>

            <div className="pt-4 border-t border-emerald-200/[0.08] grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div>
                <p className="text-[#6c8777] mb-1">
                  Eligible numerical features ({ml.eligibleFeatures.length})
                </p>
                <p className="font-mono text-emerald-300/90 break-words">
                  {ml.eligibleFeatures.length > 0 ? ml.eligibleFeatures.join(', ') : 'None'}
                </p>
              </div>
              <div>
                <p className="text-[#6c8777] mb-1">
                  Excluded columns ({ml.excludedFeatures.length})
                </p>
                <p className="text-[#9bb8a7] leading-relaxed">
                  {ml.excludedFeatures.length > 0
                    ? ml.excludedFeatures
                        .slice(0, 6)
                        .map((e) => `${e.name} (${e.reason.replace(/\.$/, '')})`)
                        .join(' · ')
                    : 'None'}
                  {ml.excludedFeatures.length > 6
                    ? ` · +${ml.excludedFeatures.length - 6} more`
                    : ''}
                </p>
              </div>
            </div>

            <div className="pt-3 border-t border-emerald-200/[0.06] flex items-start gap-2.5 text-xs text-[#9bb8a7]">
              <Info className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <p className="leading-relaxed">{ml.modelDisclaimer}</p>
            </div>
          </section>

          {ml.status === 'skipped' ? (
            <section className="glass-panel rounded-2xl p-8 text-center">
              <h2 className="text-lg font-semibold text-[#ecf7f0]">
                Anomaly detection skipped for this dataset
              </h2>
              <p className="mt-2 text-sm text-[#9bb8a7] max-w-lg mx-auto">{ml.skipReason}</p>
              <p className="mt-2 text-xs text-[#6c8777]">
                Core schema validation, completeness, uniqueness, and the Data Reliability Passport were still generated normally.
              </p>
            </section>
          ) : (
            <>
              {/* Score histogram */}
              <section className="glass-panel rounded-2xl p-6">
                <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 mb-4">
                  <div>
                    <h2 className="text-base font-semibold text-[#ecf7f0]">
                      Anomaly Score Distribution
                    </h2>
                    <p className="text-xs text-[#6c8777] mt-0.5">
                      Higher Isolation Forest scores indicate records isolated in fewer random splits (threshold {ml.scoreThreshold.toFixed(3)})
                    </p>
                  </div>
                  <span className="text-xs font-mono text-[#9bb8a7]">
                    {ml.algorithm}
                  </span>
                </div>
                <div className="h-52 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={ml.scoreDistribution}
                      margin={{ top: 8, right: 12, left: -18, bottom: 0 }}
                    >
                      <CartesianGrid stroke="rgba(167,243,208,0.07)" strokeDasharray="3 3" vertical={false} />
                      <XAxis
                        dataKey="bucket"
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
                      <Bar dataKey="count" name="All evaluated rows" fill="rgba(52, 211, 153, 0.48)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                      <Bar dataKey="flaggedCount" name="Flagged for review" fill="#fbbf24" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </section>

              {/* Master-detail flagged records & explanation panel */}
              {ml.flaggedRecords.length === 0 ? (
                <section className="glass-panel rounded-2xl p-8 text-center">
                  <h2 className="text-base font-semibold text-emerald-400">
                    No anomalous records flagged
                  </h2>
                  <p className="mt-1.5 text-sm text-[#9bb8a7] max-w-md mx-auto">
                    All {ml.rowsEvaluated.toLocaleString()} evaluated records scored within normal isolation path bounds below {ml.scoreThreshold.toFixed(3)}.
                  </p>
                </section>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                  {/* Left: Flagged list */}
                  <section className="glass-panel rounded-2xl overflow-hidden lg:col-span-5">
                    <div className="px-5 py-4 border-b border-emerald-200/[0.08]">
                      <h2 className="text-base font-semibold text-[#ecf7f0]">
                        Flagged Records ({ml.flaggedRecords.length})
                      </h2>
                      <p className="text-xs text-[#6c8777] mt-0.5">
                        Classified as Review required · Ordered by score
                      </p>
                    </div>
                    <ul className="divide-y divide-emerald-200/[0.06] max-h-[540px] overflow-y-auto">
                      {ml.flaggedRecords.map((item) => {
                        const isSelected = activeFlag?.rowIndex === item.rowIndex;
                        const topDev = item.deviations[0];
                        return (
                          <li key={item.rowIndex}>
                            <button
                              type="button"
                              onClick={() => setSelectedRowIndex(item.rowIndex)}
                              className={`w-full text-left px-5 py-3.5 transition-colors cursor-pointer ${
                                isSelected
                                  ? 'bg-emerald-500/14 text-[#ecf7f0]'
                                  : 'hover:bg-emerald-400/[0.04] text-[#c2dacb]'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-mono text-sm font-semibold text-[#ecf7f0] tabular-nums">
                                  Record #{item.rowIndex}
                                </span>
                                <span className="font-mono text-xs tabular-nums text-amber-300">
                                  Score {item.anomalyScore.toFixed(3)}
                                </span>
                              </div>
                              {topDev && (
                                <p className="mt-1 text-xs text-[#9bb8a7] truncate">
                                  Strongest shift: <span className="font-mono text-[#d8eee1]">{topDev.feature}</span> = {topDev.value} (z = {topDev.zScore >= 0 ? `+${topDev.zScore}` : topDev.zScore})
                                </p>
                              )}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </section>

                  {/* Right: Transparent Explanation Panel */}
                  {activeFlag && (
                    <section className="glass-panel rounded-2xl p-6 lg:col-span-7 space-y-6">
                      <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 pb-4 border-b border-emerald-200/[0.08]">
                        <div>
                          <h2 className="text-lg font-semibold text-[#ecf7f0]">
                            Record #{activeFlag.rowIndex} Explanation
                          </h2>
                          <p className="text-xs text-amber-300 mt-0.5">
                            Status: Review required · Isolation score {activeFlag.anomalyScore.toFixed(4)} (threshold {activeFlag.threshold.toFixed(4)})
                          </p>
                        </div>
                      </div>

                      {/* Natural-language reasons */}
                      <div>
                        <h3 className="text-sm font-medium text-[#d8eee1] mb-2.5">
                          Record #{activeFlag.rowIndex} was flagged because:
                        </h3>
                        <ul className="space-y-2 text-sm text-[#c2dacb] list-disc pl-5">
                          {activeFlag.reasons.map((reason, idx) => (
                            <li key={idx} className="leading-relaxed">
                              {reason}
                            </li>
                          ))}
                        </ul>
                      </div>

                      {/* Feature comparison range bars */}
                      <div className="pt-4 border-t border-emerald-200/[0.08] space-y-4">
                        <div>
                          <h3 className="text-sm font-medium text-[#d8eee1]">
                            Feature Distribution Comparisons
                          </h3>
                          <p className="text-xs text-[#6c8777] mt-0.5">
                            Shaded emerald band marks interquartile range (Q25–Q75); marker shows this record&apos;s actual value between min and max.
                          </p>
                        </div>
                        <div className="space-y-4">
                          {activeFlag.deviations.map((dev) => {
                            const span = Math.max(1e-9, dev.max - dev.min);
                            const q25Pct = ((dev.q25 - dev.min) / span) * 100;
                            const q75Pct = ((dev.q75 - dev.min) / span) * 100;
                            const valPct = Math.max(0, Math.min(100, ((dev.value - dev.min) / span) * 100));
                            const markerColor =
                              dev.severity === 'extreme'
                                ? 'bg-rose-400'
                                : dev.severity === 'elevated'
                                ? 'bg-amber-300'
                                : 'bg-emerald-300';

                            return (
                              <div key={dev.feature} className="space-y-1.5">
                                <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                                  <span className="font-mono font-medium text-[#ecf7f0]">
                                    {dev.feature}
                                  </span>
                                  <span className="font-mono tabular-nums text-[#9bb8a7]">
                                    Value{' '}
                                    <strong
                                      className={
                                        dev.severity === 'extreme'
                                          ? 'text-rose-300'
                                          : dev.severity === 'elevated'
                                          ? 'text-amber-300'
                                          : 'text-emerald-300'
                                      }
                                    >
                                      {dev.value}
                                    </strong>{' '}
                                    · Median {dev.median} · Mean {dev.mean} · z ={' '}
                                    {dev.zScore >= 0 ? `+${dev.zScore}` : dev.zScore} · p
                                    {Math.round(dev.percentile)}
                                  </span>
                                </div>
                                <div className="relative h-2.5 rounded-full bg-emerald-950/90 border border-emerald-200/[0.08]">
                                  <div
                                    className="absolute top-0 bottom-0 bg-emerald-500/35 rounded-full"
                                    style={{
                                      left: `${q25Pct}%`,
                                      width: `${Math.max(2, q75Pct - q25Pct)}%`,
                                    }}
                                  />
                                  <div
                                    className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full ring-2 ring-[#040705] ${markerColor}`}
                                    style={{ left: `${valPct}%` }}
                                    title={`${dev.feature}: ${dev.value}`}
                                  />
                                </div>
                                <div className="flex justify-between font-mono text-[10px] text-[#6c8777] tabular-nums">
                                  <span>min {dev.min}</span>
                                  <span>IQR {dev.q25}–{dev.q75}</span>
                                  <span>max {dev.max}</span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {/* Raw record snapshot */}
                      <div className="pt-4 border-t border-emerald-200/[0.08]">
                        <h3 className="text-xs font-medium text-[#6c8777] mb-2">
                          Original record values
                        </h3>
                        <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2 text-xs">
                          {Object.entries(activeFlag.record).map(([k, v]) => (
                            <div key={k} className="min-w-0">
                              <dt className="font-mono text-[#6c8777] truncate">{k}</dt>
                              <dd className="font-mono text-[#ecf7f0] truncate tabular-nums">
                                {v === null || v === undefined ? 'null' : String(v)}
                              </dd>
                            </div>
                          ))}
                        </dl>
                      </div>
                    </section>
                  )}
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
