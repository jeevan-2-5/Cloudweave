import { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Info, Upload } from 'lucide-react';
import type {
  DatasetSummary,
  DriftComparisonResult,
  PageId,
} from '../types/cloudweave';
import { api, driftLabel, driftTextClass, formatTimestamp } from '../services/api';
import { DatasetSelector, EmptyDatasetsState } from '../components/DatasetSelector';

interface DriftPageProps {
  datasets: DatasetSummary[];
  selectedId: string | null;
  onSelectDataset: (id: string) => void;
  onNavigate: (page: PageId, analysisId?: string) => void;
}

export function DriftPage({
  datasets,
  selectedId,
  onSelectDataset,
  onNavigate,
}: DriftPageProps) {
  const [baselineId, setBaselineId] = useState<string>('');
  const [drift, setDrift] = useState<DriftComparisonResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedFeature, setSelectedFeature] = useState<string>('');

  const activeId = selectedId ?? datasets[0]?.analysisId ?? null;

  useEffect(() => {
    setBaselineId('');
  }, [activeId]);

  useEffect(() => {
    if (!activeId) {
      setDrift(null);
      return;
    }
    setLoading(true);
    api
      .getDrift(activeId, baselineId || undefined)
      .then((res) => {
        setDrift(res);
        if (res.baselineAnalysisId && !baselineId) {
          setBaselineId(res.baselineAnalysisId);
        }
        const firstFeat =
          res.numericFeatures[0]?.feature ?? res.categoricalFeatures[0]?.feature ?? '';
        setSelectedFeature(firstFeat);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [activeId, baselineId]);

  if (datasets.length === 0) {
    return (
      <EmptyDatasetsState
        title="Insufficient historical data"
        description="Upload at least two datasets with compatible schemas (for example, the Spring Weather Baseline and Summer Shifted sample CSVs) to compare distributions with Population Stability Index (PSI)."
        onGoToIngestion={() => onNavigate('ingestion')}
      />
    );
  }

  const allFeatures = drift
    ? [
        ...drift.numericFeatures.map((f) => ({
          feature: f.feature,
          psi: f.psi,
          severity: f.severity,
          kind: 'numeric' as const,
        })),
        ...drift.categoricalFeatures.map((f) => ({
          feature: f.feature,
          psi: f.psi,
          severity: f.severity,
          kind: 'categorical' as const,
        })),
      ].sort((a, b) => b.psi - a.psi)
    : [];

  const activeNumeric = drift?.numericFeatures.find((f) => f.feature === selectedFeature) ?? null;
  const activeCategorical =
    drift?.categoricalFeatures.find((f) => f.feature === selectedFeature) ?? null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#ecf7f0]">
          Data Drift Radar
        </h1>
        <p className="mt-1 text-sm text-[#9bb8a7]">
          Compares incoming dataset distributions against saved historical baselines using Population Stability Index (PSI) and Kolmogorov-Smirnov distance.
        </p>
      </div>

      <DatasetSelector
        datasets={datasets}
        selectedId={activeId}
        onSelect={onSelectDataset}
        label="Current dataset"
      />

      {loading && !drift && <div className="glass-panel rounded-2xl h-72 animate-pulse" />}

      {drift && drift.status === 'insufficient_history' && (
        <section className="glass-panel rounded-2xl p-10 text-center space-y-3">
          <h2 className="text-xl font-semibold text-[#ecf7f0]">Insufficient historical data</h2>
          <p className="text-sm text-[#9bb8a7] max-w-lg mx-auto leading-relaxed">
            No other processed dataset shares a compatible schema (&ge;50% overlapping columns) with{' '}
            <span className="text-[#ecf7f0] font-medium">{drift.currentDatasetName}</span>. CloudWeave never generates synthetic drift results when a baseline is absent.
          </p>
          <p className="text-xs text-[#6c8777] max-w-md mx-auto">
            Tip: On the Ingestion page, upload both &ldquo;Weather Baseline (CSV)&rdquo; and &ldquo;Weather Drift + Anomalies (CSV)&rdquo;, or collect two date ranges from Open-Meteo Archive.
          </p>
          <div className="pt-3">
            <button
              type="button"
              onClick={() => onNavigate('ingestion')}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-medium cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              <span>Upload Compatible Dataset</span>
            </button>
          </div>
        </section>
      )}

      {drift && drift.status === 'completed' && (
        <>
          {/* Baseline selector & summary metrics */}
          <section className="glass-panel rounded-2xl p-6 space-y-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
                <label htmlFor="baseline-select" className="text-xs text-[#6c8777] whitespace-nowrap">
                  Compare against baseline
                </label>
                <select
                  id="baseline-select"
                  value={baselineId}
                  onChange={(e) => setBaselineId(e.target.value)}
                  className="glass-input rounded-lg px-3 py-1.5 text-sm font-medium cursor-pointer"
                >
                  {drift.availableBaselines.map((b) => (
                    <option key={b.analysisId} value={b.analysisId} className="bg-[#07110b]">
                      {b.datasetName} ({b.rowCount} rows · {b.schemaOverlapPct}% schema overlap ·{' '}
                      {formatTimestamp(b.createdAt)})
                    </option>
                  ))}
                </select>
              </div>
              <p className="text-xs text-[#9bb8a7]">{drift.message}</p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 pt-4 border-t border-emerald-200/[0.08] text-xs">
              <div>
                <p className="text-[#6c8777]">Overall status</p>
                <p className={`mt-1 text-base font-semibold ${driftTextClass(drift.overallSeverity)}`}>
                  {driftLabel(drift.overallSeverity)}
                </p>
              </div>
              <div>
                <p className="text-[#6c8777]">Max PSI</p>
                <p className={`mt-1 font-mono text-base font-semibold tabular-nums ${driftTextClass(drift.overallSeverity)}`}>
                  {drift.maxPsi !== null ? drift.maxPsi.toFixed(3) : '—'}
                </p>
              </div>
              <div>
                <p className="text-[#6c8777]">Mean PSI</p>
                <p className="mt-1 font-mono text-base font-semibold text-[#ecf7f0] tabular-nums">
                  {drift.meanPsi !== null ? drift.meanPsi.toFixed(3) : '—'}
                </p>
              </div>
              <div>
                <p className="text-[#6c8777]">Shifted features</p>
                <p className="mt-1 font-mono text-base font-semibold text-[#ecf7f0] tabular-nums">
                  {drift.driftedFeatureCount} / {drift.totalComparedFeatures}
                </p>
              </div>
              <div>
                <p className="text-[#6c8777]">Schema overlap</p>
                <p className="mt-1 font-mono text-base font-semibold text-emerald-300 tabular-nums">
                  {drift.schemaOverlapPct.toFixed(0)}%
                </p>
              </div>
            </div>

            {(drift.addedColumns.length > 0 || drift.removedColumns.length > 0) && (
              <div className="pt-3 border-t border-emerald-200/[0.06] text-xs font-mono text-[#9bb8a7] flex flex-wrap gap-4">
                {drift.addedColumns.length > 0 && (
                  <span className="text-emerald-300">
                    + Added columns: {drift.addedColumns.join(', ')}
                  </span>
                )}
                {drift.removedColumns.length > 0 && (
                  <span className="text-amber-300">
                    − Missing from current: {drift.removedColumns.join(', ')}
                  </span>
                )}
              </div>
            )}

            <div className="pt-3 border-t border-emerald-200/[0.06] flex items-start gap-2.5 text-xs text-[#9bb8a7]">
              <Info className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <p className="leading-relaxed">{drift.disclaimer}</p>
            </div>
          </section>

          {/* PSI overview bar chart */}
          {allFeatures.length > 0 && (
            <section className="glass-panel rounded-2xl p-6">
              <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 mb-4">
                <div>
                  <h2 className="text-base font-semibold text-[#ecf7f0]">
                    Feature PSI Overview
                  </h2>
                  <p className="text-xs text-[#6c8777] mt-0.5">
                    Thresholds: &lt; 0.10 stable · 0.10–0.25 moderate shift · &ge; 0.25 significant shift
                  </p>
                </div>
              </div>
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={allFeatures}
                    margin={{ top: 10, right: 16, left: -12, bottom: 0 }}
                  >
                    <CartesianGrid stroke="rgba(167,243,208,0.07)" strokeDasharray="3 3" vertical={false} />
                    <XAxis
                      dataKey="feature"
                      tick={{ fill: '#9bb8a7', fontSize: 11 }}
                      axisLine={{ stroke: 'rgba(167,243,208,0.1)' }}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fill: '#6c8777', fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <ReferenceLine
                      y={0.1}
                      stroke="#fbbf24"
                      strokeDasharray="4 4"
                      strokeOpacity={0.7}
                    />
                    <ReferenceLine
                      y={0.25}
                      stroke="#f87171"
                      strokeDasharray="4 4"
                      strokeOpacity={0.7}
                    />
                    <Tooltip
                      formatter={(val: unknown) => [Number(val).toFixed(4), 'PSI']}
                      contentStyle={{
                        backgroundColor: 'rgba(6, 13, 9, 0.94)',
                        border: '1px solid rgba(110, 231, 183, 0.24)',
                        borderRadius: '10px',
                        fontSize: '12px',
                        color: '#ecf7f0',
                      }}
                    />
                    <Bar
                      dataKey="psi"
                      radius={[5, 5, 0, 0]}
                      isAnimationActive={false}
                      onClick={(entry) => {
                        const feat = (entry as { payload?: { feature?: string } })?.payload?.feature;
                        if (feat) setSelectedFeature(String(feat));
                      }}
                      className="cursor-pointer"
                    >
                      {allFeatures.map((f) => (
                        <Cell
                          key={f.feature}
                          fill={
                            f.severity === 'significant'
                              ? '#f87171'
                              : f.severity === 'moderate'
                              ? '#fbbf24'
                              : '#34d399'
                          }
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
          )}

          {/* Detailed feature comparison split view */}
          {allFeatures.length > 0 && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <section className="glass-panel rounded-2xl overflow-hidden lg:col-span-5">
                <div className="px-5 py-4 border-b border-emerald-200/[0.08]">
                  <h2 className="text-base font-semibold text-[#ecf7f0]">Compared Features</h2>
                  <p className="text-xs text-[#6c8777] mt-0.5">
                    Select any column to view overlaid distribution shifts
                  </p>
                </div>
                <ul className="divide-y divide-emerald-200/[0.06]">
                  {allFeatures.map((item) => {
                    const isActive = item.feature === selectedFeature;
                    const numFeat = drift.numericFeatures.find((n) => n.feature === item.feature);
                    return (
                      <li key={item.feature}>
                        <button
                          type="button"
                          onClick={() => setSelectedFeature(item.feature)}
                          className={`w-full text-left px-5 py-3.5 transition-colors cursor-pointer ${
                            isActive ? 'bg-emerald-500/14' : 'hover:bg-emerald-400/[0.04]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-sm font-medium text-[#ecf7f0]">
                              {item.feature}
                            </span>
                            <span className={`font-mono text-xs tabular-nums font-medium ${driftTextClass(item.severity)}`}>
                              PSI {item.psi.toFixed(3)} · {driftLabel(item.severity)}
                            </span>
                          </div>
                          {numFeat ? (
                            <p className="mt-1 text-xs font-mono text-[#9bb8a7] tabular-nums">
                              Mean {numFeat.baseline.mean.toFixed(1)} → {numFeat.current.mean.toFixed(1)}
                              {numFeat.meanShiftPct !== null
                                ? ` (${numFeat.meanShiftPct >= 0 ? '+' : ''}${numFeat.meanShiftPct}%)`
                                : ''}
                              {' · '}KS {numFeat.ksStatistic.toFixed(2)}
                            </p>
                          ) : (
                            <p className="mt-1 text-xs text-[#9bb8a7]">Categorical distribution</p>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>

              <section className="glass-panel rounded-2xl p-6 lg:col-span-7 space-y-5">
                {activeNumeric && (
                  <>
                    <div>
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <h2 className="text-lg font-mono font-semibold text-[#ecf7f0]">
                          {activeNumeric.feature}
                        </h2>
                        <span className={`text-sm font-medium ${driftTextClass(activeNumeric.severity)}`}>
                          {driftLabel(activeNumeric.severity)} · PSI {activeNumeric.psi.toFixed(4)}
                        </span>
                      </div>
                      <p className="mt-1.5 text-sm text-[#c2dacb] leading-relaxed">
                        {activeNumeric.summary}
                      </p>
                      <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-[#9bb8a7]">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-2.5 h-2.5 rounded-xs bg-[#94c4a8]/60 inline-block" aria-hidden="true" />
                          Baseline ({drift.baselineDatasetName})
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span
                            className="w-2.5 h-2.5 rounded-xs inline-block"
                            style={{
                              backgroundColor:
                                activeNumeric.severity === 'significant'
                                  ? '#f87171'
                                  : activeNumeric.severity === 'moderate'
                                  ? '#fbbf24'
                                  : '#34d399',
                            }}
                            aria-hidden="true"
                          />
                          Current ({drift.currentDatasetName})
                        </span>
                      </div>
                    </div>

                    <div className="h-60 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={activeNumeric.histogram}
                          margin={{ top: 8, right: 12, left: -16, bottom: 0 }}
                        >
                          <CartesianGrid stroke="rgba(167,243,208,0.07)" strokeDasharray="3 3" vertical={false} />
                          <XAxis
                            dataKey="binLabel"
                            tick={{ fill: '#6c8777', fontSize: 10 }}
                            axisLine={{ stroke: 'rgba(167,243,208,0.1)' }}
                            tickLine={false}
                          />
                          <YAxis
                            unit="%"
                            tick={{ fill: '#6c8777', fontSize: 11 }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <Tooltip
                            formatter={(val: unknown, name: unknown) => [
                              `${Number(val).toFixed(1)}%`,
                              String(name),
                            ]}
                            contentStyle={{
                              backgroundColor: 'rgba(6, 13, 9, 0.94)',
                              border: '1px solid rgba(110, 231, 183, 0.24)',
                              borderRadius: '10px',
                              fontSize: '12px',
                              color: '#ecf7f0',
                            }}
                          />
                          <Bar
                            dataKey="baselinePct"
                            name={`Baseline (${drift.baselineDatasetName})`}
                            fill="rgba(148, 196, 168, 0.48)"
                            radius={[3, 3, 0, 0]}
                            isAnimationActive={false}
                          />
                          <Bar
                            dataKey="currentPct"
                            name={`Current (${drift.currentDatasetName})`}
                            fill={
                              activeNumeric.severity === 'significant'
                                ? '#f87171'
                                : activeNumeric.severity === 'moderate'
                                ? '#fbbf24'
                                : '#34d399'
                            }
                            radius={[3, 3, 0, 0]}
                            isAnimationActive={false}
                          />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>

                    <div className="overflow-x-auto pt-2 border-t border-emerald-200/[0.08]">
                      <table className="w-full text-xs text-left font-mono tabular-nums">
                        <thead>
                          <tr className="text-[#6c8777] border-b border-emerald-200/[0.08]">
                            <th className="py-2 pr-4 font-sans font-medium">Statistic</th>
                            <th className="py-2 px-3 text-right font-sans font-medium">Baseline</th>
                            <th className="py-2 px-3 text-right font-sans font-medium">Current</th>
                            <th className="py-2 pl-3 text-right font-sans font-medium">Delta</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-emerald-200/[0.06] text-[#d8eee1]">
                          <tr>
                            <td className="py-2 pr-4 font-sans text-[#9bb8a7]">Mean</td>
                            <td className="py-2 px-3 text-right">{activeNumeric.baseline.mean.toFixed(2)}</td>
                            <td className="py-2 px-3 text-right">{activeNumeric.current.mean.toFixed(2)}</td>
                            <td className="py-2 pl-3 text-right">
                              {activeNumeric.meanShift >= 0 ? '+' : ''}
                              {activeNumeric.meanShift.toFixed(2)}
                            </td>
                          </tr>
                          <tr>
                            <td className="py-2 pr-4 font-sans text-[#9bb8a7]">Median</td>
                            <td className="py-2 px-3 text-right">{activeNumeric.baseline.median.toFixed(2)}</td>
                            <td className="py-2 px-3 text-right">{activeNumeric.current.median.toFixed(2)}</td>
                            <td className="py-2 pl-3 text-right">
                              {activeNumeric.current.median - activeNumeric.baseline.median >= 0 ? '+' : ''}
                              {(activeNumeric.current.median - activeNumeric.baseline.median).toFixed(2)}
                            </td>
                          </tr>
                          <tr>
                            <td className="py-2 pr-4 font-sans text-[#9bb8a7]">Std dev</td>
                            <td className="py-2 px-3 text-right">{activeNumeric.baseline.std.toFixed(2)}</td>
                            <td className="py-2 px-3 text-right">{activeNumeric.current.std.toFixed(2)}</td>
                            <td className="py-2 pl-3 text-right">
                              {activeNumeric.current.std - activeNumeric.baseline.std >= 0 ? '+' : ''}
                              {(activeNumeric.current.std - activeNumeric.baseline.std).toFixed(2)}
                            </td>
                          </tr>
                          <tr>
                            <td className="py-2 pr-4 font-sans text-[#9bb8a7]">Range</td>
                            <td className="py-2 px-3 text-right">
                              {activeNumeric.baseline.min.toFixed(1)}–{activeNumeric.baseline.max.toFixed(1)}
                            </td>
                            <td className="py-2 px-3 text-right">
                              {activeNumeric.current.min.toFixed(1)}–{activeNumeric.current.max.toFixed(1)}
                            </td>
                            <td className="py-2 pl-3 text-right text-[#6c8777]">
                              KS {activeNumeric.ksStatistic.toFixed(3)}
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </>
                )}

                {activeCategorical && (
                  <>
                    <div>
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <h2 className="text-lg font-mono font-semibold text-[#ecf7f0]">
                          {activeCategorical.feature}
                        </h2>
                        <span className={`text-sm font-medium ${driftTextClass(activeCategorical.severity)}`}>
                          {driftLabel(activeCategorical.severity)} · PSI {activeCategorical.psi.toFixed(4)}
                        </span>
                      </div>
                      <p className="mt-1.5 text-sm text-[#c2dacb]">
                        {activeCategorical.summary}
                      </p>
                    </div>

                    <div className="h-60 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={activeCategorical.distribution}
                          margin={{ top: 8, right: 12, left: -16, bottom: 0 }}
                        >
                          <CartesianGrid stroke="rgba(167,243,208,0.07)" strokeDasharray="3 3" vertical={false} />
                          <XAxis
                            dataKey="category"
                            tick={{ fill: '#9bb8a7', fontSize: 11 }}
                            axisLine={{ stroke: 'rgba(167,243,208,0.1)' }}
                            tickLine={false}
                          />
                          <YAxis
                            unit="%"
                            tick={{ fill: '#6c8777', fontSize: 11 }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <Tooltip
                            formatter={(val: unknown, name: unknown) => [
                              `${Number(val).toFixed(1)}%`,
                              String(name),
                            ]}
                            contentStyle={{
                              backgroundColor: 'rgba(6, 13, 9, 0.94)',
                              border: '1px solid rgba(110, 231, 183, 0.24)',
                              borderRadius: '10px',
                              fontSize: '12px',
                              color: '#ecf7f0',
                            }}
                          />
                          <Bar dataKey="baselinePct" name="Baseline %" fill="rgba(148, 196, 168, 0.48)" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                          <Bar dataKey="currentPct" name="Current %" fill="#34d399" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>

                    {(activeCategorical.newCategories.length > 0 ||
                      activeCategorical.missingCategories.length > 0) && (
                      <div className="pt-3 border-t border-emerald-200/[0.08] text-xs font-mono space-y-1">
                        {activeCategorical.newCategories.length > 0 && (
                          <p className="text-amber-300">
                            New categories in current: {activeCategorical.newCategories.join(', ')}
                          </p>
                        )}
                        {activeCategorical.missingCategories.length > 0 && (
                          <p className="text-[#9bb8a7]">
                            Absent from current: {activeCategorical.missingCategories.join(', ')}
                          </p>
                        )}
                      </div>
                    )}
                  </>
                )}
              </section>
            </div>
          )}
        </>
      )}
    </div>
  );
}
