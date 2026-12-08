import { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download, Info, RotateCcw } from 'lucide-react';
import type {
  DatasetSummary,
  FullAnalysisReport,
  PageId,
  ScoringWeights,
} from '../types/cloudweave';
import { api, formatFullTimestamp, tierTextClass } from '../services/api';
import { DatasetSelector, EmptyDatasetsState } from '../components/DatasetSelector';

interface PassportPageProps {
  datasets: DatasetSummary[];
  selectedId: string | null;
  onSelectDataset: (id: string) => void;
  onNavigate: (page: PageId, analysisId?: string) => void;
}

function classifyScore(score: number): string {
  if (score >= 90) return 'Excellent';
  if (score >= 75) return 'Good';
  if (score >= 55) return 'Needs attention';
  return 'Poor';
}

export function PassportPage({
  datasets,
  selectedId,
  onSelectDataset,
  onNavigate,
}: PassportPageProps) {
  const [report, setReport] = useState<FullAnalysisReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [simWeights, setSimWeights] = useState<ScoringWeights | null>(null);

  const activeId = selectedId ?? datasets[0]?.analysisId ?? null;

  useEffect(() => {
    if (!activeId) {
      setReport(null);
      return;
    }
    setLoading(true);
    api
      .getDataset(activeId)
      .then((r) => {
        setReport(r);
        setSimWeights({ ...r.passport.scoringFormula.rawWeights });
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [activeId]);

  const passport = report?.passport;

  const simulated = useMemo(() => {
    if (!passport || !simWeights) return null;
    const sum =
      simWeights.completeness +
      simWeights.validity +
      simWeights.uniqueness +
      simWeights.schemaCompliance +
      simWeights.anomalyStability;
    const safeSum = sum > 0 ? sum : 100;
    const nw =
      sum > 0
        ? {
            completeness: simWeights.completeness / safeSum,
            validity: simWeights.validity / safeSum,
            uniqueness: simWeights.uniqueness / safeSum,
            schemaCompliance: simWeights.schemaCompliance / safeSum,
            anomalyStability: simWeights.anomalyStability / safeSum,
          }
        : {
            completeness: 0.25,
            validity: 0.3,
            uniqueness: 0.2,
            schemaCompliance: 0.15,
            anomalyStability: 0.1,
          };

    const m = passport.metrics;
    const score =
      Math.round(
        (nw.completeness * m.completenessPct +
          nw.validity * m.validityPct +
          nw.uniqueness * m.uniquenessPct +
          nw.schemaCompliance * m.schemaCompliancePct +
          nw.anomalyStability * m.anomalyStabilityPct) *
          10,
      ) / 10;

    return {
      score,
      tier: classifyScore(score),
      nw,
      changed: Math.abs(score - passport.overallScore) >= 0.05,
    };
  }, [passport, simWeights]);

  if (datasets.length === 0) {
    return (
      <EmptyDatasetsState
        title="No Data Reliability Passports yet"
        description="Every processed dataset automatically receives a structured, downloadable Data Reliability Passport detailing completeness, validity, uniqueness, schema compliance, and anomaly rate."
        onGoToIngestion={() => onNavigate('ingestion')}
      />
    );
  }

  const gaugeRadius = 66;
  const gaugeCirc = 2 * Math.PI * gaugeRadius;
  const scorePct = passport ? Math.max(0, Math.min(100, passport.overallScore)) / 100 : 0;
  const strokeDashoffset = gaugeCirc * (1 - scorePct);
  const gaugeColor = !passport
    ? '#34d399'
    : passport.overallScore >= 90
    ? '#34d399'
    : passport.overallScore >= 75
    ? '#86efac'
    : passport.overallScore >= 55
    ? '#fbbf24'
    : '#f87171';

  const breakdownData = passport
    ? [
        { name: 'Completeness', value: passport.metrics.completenessPct, weight: passport.scoringFormula.normalizedWeights.completeness },
        { name: 'Validity', value: passport.metrics.validityPct, weight: passport.scoringFormula.normalizedWeights.validity },
        { name: 'Uniqueness', value: passport.metrics.uniquenessPct, weight: passport.scoringFormula.normalizedWeights.uniqueness },
        { name: 'Schema', value: passport.metrics.schemaCompliancePct, weight: passport.scoringFormula.normalizedWeights.schemaCompliance },
        { name: 'Stability', value: passport.metrics.anomalyStabilityPct, weight: passport.scoringFormula.normalizedWeights.anomalyStability },
      ]
    : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#ecf7f0]">
            Data Reliability Passport
          </h1>
          <p className="mt-1 text-sm text-[#9bb8a7]">
            Transparent, structured quality report generated for every ingested dataset.
          </p>
        </div>
        {passport && (
          <a
            href={api.getDownloadUrl(passport.analysisId, 'passport', 'json')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-medium transition-colors self-start sm:self-auto whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            <span>Download Passport JSON</span>
          </a>
        )}
      </div>

      <DatasetSelector datasets={datasets} selectedId={activeId} onSelect={onSelectDataset} />

      {loading && !passport && <div className="glass-panel rounded-2xl h-80 animate-pulse" />}

      {passport && (
        <>
          {/* Hero Passport Certificate */}
          <section className="glass-panel rounded-2xl p-6 sm:p-8">
            <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-8">
              {/* Gauge + Score */}
              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-6">
                <div className="relative w-40 h-40 shrink-0">
                  <svg viewBox="0 0 160 160" className="w-full h-full -rotate-90" aria-hidden="true">
                    <circle
                      cx="80"
                      cy="80"
                      r={gaugeRadius}
                      fill="none"
                      stroke="rgba(167, 243, 208, 0.1)"
                      strokeWidth="10"
                    />
                    <circle
                      cx="80"
                      cy="80"
                      r={gaugeRadius}
                      fill="none"
                      stroke={gaugeColor}
                      strokeWidth="10"
                      strokeLinecap="round"
                      strokeDasharray={gaugeCirc}
                      strokeDashoffset={strokeDashoffset}
                    />
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center">
                    <span className="font-mono text-3xl font-semibold tabular-nums text-[#ecf7f0]">
                      {passport.overallScore.toFixed(1)}
                    </span>
                    <span className="text-xs text-[#6c8777] font-mono">/ 100</span>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <p className="text-xs font-mono text-[#6c8777]">
                    Passport {passport.passportId} · {passport.sourceType === 'api' ? 'Public API' : 'Manual upload'}
                  </p>
                  <h2 className="text-2xl font-semibold text-[#ecf7f0]">
                    {passport.datasetName}
                  </h2>
                  <p className={`text-base font-semibold ${tierTextClass(passport.classification)}`}>
                    {passport.classification} reliability indicator
                  </p>
                  <p className="text-xs text-[#9bb8a7] font-mono pt-1">
                    Processed {formatFullTimestamp(passport.processedAt)} · SHA-256{' '}
                    {passport.contentHash.slice(0, 14)}
                  </p>
                </div>
              </div>

              {/* Classification scale reference */}
              <div className="w-full lg:w-64 space-y-2 text-xs border-t lg:border-t-0 lg:border-l border-emerald-200/[0.08] pt-4 lg:pt-0 lg:pl-6">
                <p className="font-medium text-[#c2dacb] mb-2">Classification scale</p>
                {[
                  { label: 'Excellent', range: '90 – 100', cls: 'text-emerald-400' },
                  { label: 'Good', range: '75 – 89.9', cls: 'text-green-300' },
                  { label: 'Needs attention', range: '55 – 74.9', cls: 'text-amber-300' },
                  { label: 'Poor', range: '0 – 54.9', cls: 'text-rose-400' },
                ].map((row) => (
                  <div
                    key={row.label}
                    className={`flex items-center justify-between py-0.5 ${
                      passport.classification === row.label ? 'font-semibold' : 'opacity-65'
                    }`}
                  >
                    <span className={row.cls}>
                      {passport.classification === row.label ? `→ ${row.label}` : row.label}
                    </span>
                    <span className="font-mono tabular-nums text-[#9bb8a7]">{row.range}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Record counts strip */}
            <div className="mt-8 pt-6 border-t border-emerald-200/[0.08] grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 text-xs">
              <div>
                <p className="text-[#6c8777]">Total records</p>
                <p className="mt-1 font-mono text-base font-semibold text-[#ecf7f0] tabular-nums">
                  {passport.recordCounts.totalRows.toLocaleString()}
                </p>
              </div>
              <div>
                <p className="text-[#6c8777]">Valid records</p>
                <p className="mt-1 font-mono text-base font-semibold text-emerald-400 tabular-nums">
                  {passport.recordCounts.validRecords.toLocaleString()}
                </p>
              </div>
              <div>
                <p className="text-[#6c8777]">Review required</p>
                <p className="mt-1 font-mono text-base font-semibold text-amber-300 tabular-nums">
                  {passport.recordCounts.reviewRequiredRecords.toLocaleString()}
                </p>
              </div>
              <div>
                <p className="text-[#6c8777]">Rejected records</p>
                <p className="mt-1 font-mono text-base font-semibold text-rose-400 tabular-nums">
                  {passport.recordCounts.rejectedRecords.toLocaleString()}
                </p>
              </div>
              <div>
                <p className="text-[#6c8777]">Anomaly rate</p>
                <p className="mt-1 font-mono text-base font-semibold text-amber-200 tabular-nums">
                  {passport.metrics.anomalyPct.toFixed(2)}%
                </p>
              </div>
              <div>
                <p className="text-[#6c8777]">Duplicate rows</p>
                <p className="mt-1 font-mono text-base font-semibold text-[#d8eee1] tabular-nums">
                  {passport.recordCounts.duplicateRecords.toLocaleString()}
                </p>
              </div>
            </div>
          </section>

          {/* Visual breakdown + bar chart */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <section className="glass-panel rounded-2xl p-6 space-y-5">
              <div>
                <h2 className="text-base font-semibold text-[#ecf7f0]">Dimension Breakdown</h2>
                <p className="text-xs text-[#6c8777] mt-0.5">
                  Each quality dimension measured directly from the ingested records
                </p>
              </div>

              <div className="space-y-4">
                {[
                  {
                    label: 'Completeness',
                    value: passport.metrics.completenessPct,
                    weight: passport.scoringFormula.normalizedWeights.completeness,
                    detail: `${passport.recordCounts.missingCells.toLocaleString()} missing cells out of ${(
                      passport.recordCounts.totalRows * passport.recordCounts.totalColumns
                    ).toLocaleString()}`,
                  },
                  {
                    label: 'Validity',
                    value: passport.metrics.validityPct,
                    weight: passport.scoringFormula.normalizedWeights.validity,
                    detail: `${passport.recordCounts.invalidValueCount.toLocaleString()} rule or type violations`,
                  },
                  {
                    label: 'Uniqueness',
                    value: passport.metrics.uniquenessPct,
                    weight: passport.scoringFormula.normalizedWeights.uniqueness,
                    detail: `${passport.recordCounts.duplicateRecords.toLocaleString()} exact duplicate rows`,
                  },
                  {
                    label: 'Schema compliance',
                    value: passport.metrics.schemaCompliancePct,
                    weight: passport.scoringFormula.normalizedWeights.schemaCompliance,
                    detail: 'Non-null cell type conformance & required column presence',
                  },
                  {
                    label: 'Anomaly stability',
                    value: passport.metrics.anomalyStabilityPct,
                    weight: passport.scoringFormula.normalizedWeights.anomalyStability,
                    detail: `100 − (1.5 × ${passport.metrics.anomalyPct.toFixed(2)}% flagged anomaly rate)`,
                  },
                ].map((dim) => (
                  <div key={dim.label}>
                    <div className="flex items-baseline justify-between gap-2 text-sm">
                      <span className="font-medium text-[#ecf7f0]">
                        {dim.label}{' '}
                        <span className="text-xs font-mono text-[#6c8777]">
                          ({dim.weight.toFixed(0)}% weight)
                        </span>
                      </span>
                      <span className="font-mono tabular-nums font-semibold text-[#ecf7f0]">
                        {dim.value.toFixed(1)}%
                      </span>
                    </div>
                    <div className="mt-1.5 h-2 rounded-full bg-emerald-950/90 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-transform duration-300"
                        style={{
                          width: `${Math.max(2, Math.min(100, dim.value))}%`,
                          backgroundColor:
                            dim.value >= 90
                              ? '#34d399'
                              : dim.value >= 75
                              ? '#86efac'
                              : dim.value >= 55
                              ? '#fbbf24'
                              : '#f87171',
                        }}
                      />
                    </div>
                    <p className="mt-1 text-xs text-[#6c8777]">{dim.detail}</p>
                  </div>
                ))}
              </div>
            </section>

            <section className="glass-panel rounded-2xl p-6 flex flex-col">
              <div className="mb-4">
                <h2 className="text-base font-semibold text-[#ecf7f0]">Visual Score Profile</h2>
                <p className="text-xs text-[#6c8777] mt-0.5">
                  Percentage achievement across all five Passport dimensions
                </p>
              </div>
              <div className="h-64 w-full flex-1">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={breakdownData}
                    margin={{ top: 10, right: 12, left: -16, bottom: 0 }}
                  >
                    <CartesianGrid stroke="rgba(167,243,208,0.07)" strokeDasharray="3 3" vertical={false} />
                    <XAxis
                      dataKey="name"
                      tick={{ fill: '#9bb8a7', fontSize: 11 }}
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
                      formatter={(val: unknown) => [`${Number(val).toFixed(1)}%`, 'Score']}
                      contentStyle={{
                        backgroundColor: 'rgba(6, 13, 9, 0.94)',
                        border: '1px solid rgba(110, 231, 183, 0.24)',
                        borderRadius: '10px',
                        fontSize: '12px',
                        color: '#ecf7f0',
                      }}
                    />
                    <Bar dataKey="value" radius={[6, 6, 0, 0]} isAnimationActive={false}>
                      {breakdownData.map((entry) => (
                        <Cell
                          key={entry.name}
                          fill={
                            entry.value >= 90
                              ? '#34d399'
                              : entry.value >= 75
                              ? '#4ade80'
                              : entry.value >= 55
                              ? '#fbbf24'
                              : '#f87171'
                          }
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
          </div>

          {/* Transparent Scoring Formula + Interactive What-If Preview */}
          <section className="glass-panel rounded-2xl p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[#ecf7f0]">
                  Transparent Scoring Formula
                </h2>
                <p className="text-xs text-[#9bb8a7] mt-0.5">
                  Exact arithmetic applied at ingestion time. Weights are configurable per upload or previewed interactively below.
                </p>
              </div>
              {simWeights && (
                <button
                  type="button"
                  onClick={() => setSimWeights({ ...passport.scoringFormula.rawWeights })}
                  className="inline-flex items-center gap-1.5 text-xs text-[#9bb8a7] hover:text-[#ecf7f0] self-start cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset to recorded weights</span>
                </button>
              )}
            </div>

            <div className="rounded-xl bg-black/45 border border-emerald-200/[0.08] px-4 py-3 font-mono text-xs text-emerald-200/95 overflow-x-auto">
              {passport.scoringFormula.equation}
            </div>

            {simWeights && simulated && (
              <div className="pt-3 border-t border-emerald-200/[0.08] space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2">
                  <p className="text-xs font-medium text-[#c2dacb]">
                    What-if weight explorer (read-only preview — does not mutate saved passport)
                  </p>
                  <p className="font-mono text-sm tabular-nums">
                    Preview score:{' '}
                    <span className={`font-semibold ${tierTextClass(simulated.tier)}`}>
                      {simulated.score.toFixed(1)}/100 ({simulated.tier})
                    </span>
                    {simulated.changed && (
                      <span className="text-xs text-[#6c8777] ml-2">
                        Δ {(simulated.score - passport.overallScore >= 0 ? '+' : '')}
                        {(simulated.score - passport.overallScore).toFixed(1)}
                      </span>
                    )}
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                  {(
                    [
                      ['completeness', 'Completeness'],
                      ['validity', 'Validity'],
                      ['uniqueness', 'Uniqueness'],
                      ['schemaCompliance', 'Schema'],
                      ['anomalyStability', 'Anomaly stability'],
                    ] as const
                  ).map(([key, label]) => (
                    <div key={key}>
                      <div className="flex justify-between text-xs mb-1">
                        <label htmlFor={`sim-${key}`} className="text-[#9bb8a7]">
                          {label}
                        </label>
                        <span className="font-mono tabular-nums text-emerald-300">
                          {(simulated.nw[key] * 100).toFixed(0)}%
                        </span>
                      </div>
                      <input
                        id={`sim-${key}`}
                        type="range"
                        min={0}
                        max={60}
                        value={simWeights[key]}
                        onChange={(e) =>
                          setSimWeights((w) =>
                            w ? { ...w, [key]: Number(e.target.value) } : w,
                          )
                        }
                        className="w-full accent-emerald-500"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Mandatory honest disclaimer */}
            <div className="pt-4 border-t border-emerald-200/[0.08] flex items-start gap-2.5 text-xs text-[#9bb8a7]">
              <Info className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <p className="leading-relaxed">{passport.disclaimer}</p>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
