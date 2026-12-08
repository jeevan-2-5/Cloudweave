import { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Search,
  Trash2,
  ShieldCheck,
  AlertTriangle,
  GitCompareArrows,
} from 'lucide-react';
import type {
  DatasetSummary,
  FullAnalysisReport,
  PageId,
  RecordClassification,
  RecordsQueryResponse,
} from '../types/cloudweave';
import { api, formatBytes, formatFullTimestamp, tierTextClass } from '../services/api';
import { DatasetSelector, EmptyDatasetsState } from '../components/DatasetSelector';

interface AnalysisPageProps {
  datasets: DatasetSummary[];
  selectedId: string | null;
  onSelectDataset: (id: string) => void;
  onDatasetDeleted: (id: string) => Promise<void>;
  onNavigate: (page: PageId, analysisId?: string) => void;
}

export function AnalysisPage({
  datasets,
  selectedId,
  onSelectDataset,
  onDatasetDeleted,
  onNavigate,
}: AnalysisPageProps) {
  const [report, setReport] = useState<FullAnalysisReport | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Records table state
  const [filter, setFilter] = useState<'all' | RecordClassification>('all');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [recordsResp, setRecordsResp] = useState<RecordsQueryResponse | null>(null);
  const [loadingRecords, setLoadingRecords] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const activeId = selectedId ?? datasets[0]?.analysisId ?? null;

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 180);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    setConfirmDelete(false);
    setFilter('all');
    setSearch('');
    setDebouncedSearch('');
    setPage(1);
    if (!activeId) {
      setReport(null);
      return;
    }
    setLoadingReport(true);
    setError(null);
    api
      .getDataset(activeId)
      .then((r) => setReport(r))
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load analysis.'))
      .finally(() => setLoadingReport(false));
  }, [activeId]);

  useEffect(() => {
    if (!activeId) return;
    setLoadingRecords(true);
    api
      .getDatasetRecords(activeId, {
        filter,
        search: debouncedSearch,
        page,
        pageSize: 20,
      })
      .then((res) => setRecordsResp(res))
      .catch(() => {})
      .finally(() => setLoadingRecords(false));
  }, [activeId, filter, debouncedSearch, page]);

  if (datasets.length === 0) {
    return (
      <EmptyDatasetsState
        title="No dataset analyses available"
        description="Upload a CSV or JSON file or collect live data from Open-Meteo to inspect column profiles, missing values, duplicates, and record classifications."
        onGoToIngestion={() => onNavigate('ingestion')}
      />
    );
  }

  const handleDelete = async () => {
    if (!activeId) return;
    try {
      await api.deleteDataset(activeId);
      setConfirmDelete(false);
      await onDatasetDeleted(activeId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete dataset.');
    }
  };

  const s = report?.summary;
  const colNames = report?.columns.map((c) => c.name) ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#ecf7f0]">
            Dataset Analysis
          </h1>
          <p className="mt-1 text-sm text-[#9bb8a7]">
            Schema profiling, quality metrics, searchable record table, and processed output downloads.
          </p>
        </div>
        {s && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('passport', s.analysisId)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-400/25 hover:bg-emerald-400/10 text-xs font-medium text-emerald-200 cursor-pointer whitespace-nowrap"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Passport</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('anomalies', s.analysisId)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-200/15 hover:bg-emerald-400/10 text-xs font-medium text-[#c2dacb] cursor-pointer whitespace-nowrap"
            >
              <AlertTriangle className="w-3.5 h-3.5 text-amber-300" />
              <span>Anomalies ({s.anomalyCount})</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('drift', s.analysisId)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-200/15 hover:bg-emerald-400/10 text-xs font-medium text-[#c2dacb] cursor-pointer whitespace-nowrap"
            >
              <GitCompareArrows className="w-3.5 h-3.5 text-emerald-400" />
              <span>Drift</span>
            </button>
          </div>
        )}
      </div>

      <DatasetSelector
        datasets={datasets}
        selectedId={activeId}
        onSelect={onSelectDataset}
      />

      {error && (
        <div role="alert" className="glass-panel rounded-xl p-4 text-sm text-rose-300">
          {error}
        </div>
      )}

      {loadingReport && !report && (
        <div className="glass-panel rounded-2xl h-64 animate-pulse" />
      )}

      {report && s && (
        <>
          {/* Dataset metadata & KPI bar */}
          <section className="glass-panel rounded-2xl p-6 space-y-5">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="min-w-0">
                <h2 className="text-lg font-semibold text-[#ecf7f0] truncate">{s.datasetName}</h2>
                <p className="mt-1 text-xs text-[#9bb8a7] font-mono break-all">
                  {s.originalFilename} · {formatBytes(s.fileSizeBytes)} · {s.sourceLabel} · SHA-256{' '}
                  {s.contentHash.slice(0, 12)} · {formatFullTimestamp(s.processedAt)}
                </p>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                {!confirmDelete ? (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-400/20 hover:bg-rose-500/10 text-xs text-rose-300 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete</span>
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleDelete}
                      className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-medium cursor-pointer"
                    >
                      Confirm delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="px-2.5 py-1.5 text-xs text-[#9bb8a7] hover:text-[#ecf7f0] cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-4 pt-4 border-t border-emerald-200/[0.08]">
              {[
                { label: 'Quality score', value: `${s.qualityScore.toFixed(1)}`, tone: tierTextClass(s.classification) },
                { label: 'Total rows', value: s.totalRows.toLocaleString(), tone: 'text-[#ecf7f0]' },
                { label: 'Columns', value: s.totalColumns.toLocaleString(), tone: 'text-[#ecf7f0]' },
                { label: 'Valid', value: s.validCount.toLocaleString(), tone: 'text-emerald-400' },
                { label: 'Review', value: s.reviewCount.toLocaleString(), tone: 'text-amber-300' },
                { label: 'Rejected', value: s.rejectedCount.toLocaleString(), tone: 'text-rose-400' },
                { label: 'Missing cells', value: s.missingCells.toLocaleString(), tone: s.missingCells > 0 ? 'text-amber-200' : 'text-[#c2dacb]' },
                { label: 'Duplicates', value: s.duplicateCount.toLocaleString(), tone: s.duplicateCount > 0 ? 'text-rose-300' : 'text-[#c2dacb]' },
              ].map((stat) => (
                <div key={stat.label}>
                  <p className="text-xs text-[#6c8777]">{stat.label}</p>
                  <p className={`mt-1 text-lg font-mono font-semibold tabular-nums ${stat.tone}`}>
                    {stat.value}
                  </p>
                </div>
              ))}
            </div>

            {report.validationNotes.length > 0 && (
              <div className="pt-3 border-t border-emerald-200/[0.06] text-xs text-[#9bb8a7] space-y-1">
                {report.validationNotes.map((note, idx) => (
                  <p key={idx}>Note: {note}</p>
                ))}
              </div>
            )}

            {/* Download artifacts row */}
            <div className="pt-4 border-t border-emerald-200/[0.08] flex flex-wrap items-center gap-2.5">
              <span className="text-xs text-[#6c8777] mr-1">Download outputs:</span>
              <a
                href={api.getDownloadUrl(s.analysisId, 'valid', 'csv')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-400/25 hover:bg-emerald-500/12 text-xs text-emerald-200 transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Valid CSV</span>
              </a>
              <a
                href={api.getDownloadUrl(s.analysisId, 'review', 'csv')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-200/15 hover:bg-emerald-400/10 text-xs text-[#c2dacb] transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Review CSV</span>
              </a>
              <a
                href={api.getDownloadUrl(s.analysisId, 'rejected', 'csv')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-200/15 hover:bg-emerald-400/10 text-xs text-[#c2dacb] transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Rejected CSV</span>
              </a>
              <a
                href={api.getDownloadUrl(s.analysisId, 'raw', s.fileFormat)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-200/15 hover:bg-emerald-400/10 text-xs text-[#c2dacb] transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Original Raw</span>
              </a>
              <a
                href={api.getDownloadUrl(s.analysisId, 'report', 'json')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-200/15 hover:bg-emerald-400/10 text-xs text-[#c2dacb] transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Full Report JSON</span>
              </a>
              <a
                href={api.getDownloadUrl(s.analysisId, 'passport', 'json')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-200/15 hover:bg-emerald-400/10 text-xs text-[#c2dacb] transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Passport JSON</span>
              </a>
            </div>
          </section>

          {/* Column schema profiling table */}
          <section className="glass-panel rounded-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-emerald-200/[0.08]">
              <h2 className="text-base font-semibold text-[#ecf7f0]">Column Schema &amp; Profiling</h2>
              <p className="text-xs text-[#6c8777] mt-0.5">
                Inferred data types, null rates, unique counts, summary statistics, and Isolation Forest eligibility
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-emerald-200/[0.08] text-[#6c8777]">
                    <th className="py-3 px-6 font-medium">Column</th>
                    <th className="py-3 px-4 font-medium">Type</th>
                    <th className="py-3 px-4 font-medium text-right">Missing</th>
                    <th className="py-3 px-4 font-medium text-right">Invalid</th>
                    <th className="py-3 px-4 font-medium text-right">Unique</th>
                    <th className="py-3 px-4 font-medium text-right">Min / Mean / Max</th>
                    <th className="py-3 px-6 font-medium">ML Feature Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-emerald-200/[0.06]">
                  {report.columns.map((col) => (
                    <tr key={col.name} className="hover:bg-emerald-400/[0.03]">
                      <td className="py-3 px-6 font-mono font-medium text-[#ecf7f0]">
                        {col.name}
                      </td>
                      <td className="py-3 px-4 font-mono text-[#9bb8a7]">{col.inferredType}</td>
                      <td
                        className={`py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap ${
                          col.missingCount > 0 ? 'text-amber-300' : 'text-[#9bb8a7]'
                        }`}
                      >
                        {col.missingCount} ({col.missingPct}%)
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono tabular-nums ${
                          col.invalidTypeCount > 0 ? 'text-rose-400' : 'text-[#9bb8a7]'
                        }`}
                      >
                        {col.invalidTypeCount}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-[#d8eee1]">
                        {col.uniqueCount.toLocaleString()}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-[#9bb8a7]">
                        {col.numericStats
                          ? `${col.numericStats.min.toFixed(1)} / ${col.numericStats.mean.toFixed(1)} / ${col.numericStats.max.toFixed(1)}`
                          : col.sampleValues.slice(0, 2).join(', ') || '—'}
                      </td>
                      <td className="py-3 px-6">
                        {col.eligibleForMl ? (
                          <span className="text-emerald-400">Included in model</span>
                        ) : (
                          <span className="text-[#6c8777]">
                            Excluded · {col.mlExclusionReason}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Searchable, filterable records table */}
          <section className="glass-panel rounded-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-emerald-200/[0.08] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              {/* Segmented filter tabs */}
              <div
                role="tablist"
                aria-label="Filter records by classification"
                className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-black/40 border border-emerald-200/[0.1]"
              >
                {(
                  [
                    ['all', 'All', recordsResp?.counts.all ?? s.totalRows],
                    ['valid', 'Valid', recordsResp?.counts.valid ?? s.validCount],
                    ['review', 'Review required', recordsResp?.counts.review ?? s.reviewCount],
                    ['rejected', 'Rejected', recordsResp?.counts.rejected ?? s.rejectedCount],
                  ] as const
                ).map(([key, label, count]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={filter === key}
                    onClick={() => {
                      setFilter(key);
                      setPage(1);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      filter === key
                        ? 'bg-emerald-600 text-white'
                        : 'text-[#9bb8a7] hover:text-[#ecf7f0]'
                    }`}
                  >
                    {label}{' '}
                    <span className="font-mono tabular-nums opacity-80 ml-1">{count}</span>
                  </button>
                ))}
              </div>

              {/* Live search */}
              <div className="relative w-full lg:w-72">
                <Search className="w-4 h-4 text-[#6c8777] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search rows, values, or issues…"
                  aria-label="Search dataset records"
                  className="w-full glass-input rounded-lg pl-9 pr-3 py-2 text-xs"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-emerald-200/[0.08] text-[#6c8777]">
                    <th className="py-3 px-4 font-medium text-right whitespace-nowrap">Row #</th>
                    <th className="py-3 px-4 font-medium whitespace-nowrap">Status</th>
                    <th className="py-3 px-4 font-medium text-right whitespace-nowrap">ML Score</th>
                    {colNames.map((c) => (
                      <th key={c} className="py-3 px-3 font-medium font-mono whitespace-nowrap">
                        {c}
                      </th>
                    ))}
                    <th className="py-3 px-4 font-medium whitespace-nowrap">Notes / Issues</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-emerald-200/[0.06]">
                  {loadingRecords && !recordsResp ? (
                    <tr>
                      <td colSpan={colNames.length + 4} className="py-10 text-center text-[#6c8777]">
                        Loading records…
                      </td>
                    </tr>
                  ) : !recordsResp || recordsResp.records.length === 0 ? (
                    <tr>
                      <td colSpan={colNames.length + 4} className="py-10 text-center text-[#6c8777]">
                        No records match this filter and search query.
                      </td>
                    </tr>
                  ) : (
                    recordsResp.records.map((rec) => (
                      <tr
                        key={rec.rowIndex}
                        className="hover:bg-emerald-400/[0.04] transition-colors align-top"
                      >
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#6c8777]">
                          {rec.rowIndex}
                        </td>
                        <td
                          className={`py-2.5 px-4 font-medium whitespace-nowrap ${
                            rec.classification === 'valid'
                              ? 'text-emerald-400'
                              : rec.classification === 'review'
                              ? 'text-amber-300'
                              : 'text-rose-400'
                          }`}
                        >
                          {rec.classification === 'valid'
                            ? 'Valid'
                            : rec.classification === 'review'
                            ? 'Review'
                            : 'Rejected'}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#9bb8a7]">
                          {rec.anomalyScore !== null ? rec.anomalyScore.toFixed(3) : '—'}
                        </td>
                        {colNames.map((c) => {
                          const raw = rec.data[c];
                          const isEmpty = raw === null || raw === undefined || raw === '';
                          return (
                            <td
                              key={c}
                              className={`py-2.5 px-3 font-mono tabular-nums max-w-[180px] truncate ${
                                isEmpty ? 'text-amber-300/70 italic' : 'text-[#d8eee1]'
                              }`}
                              title={isEmpty ? 'missing' : String(raw)}
                            >
                              {isEmpty ? 'null' : String(raw)}
                            </td>
                          );
                        })}
                        <td className="py-2.5 px-4 text-[#9bb8a7] max-w-[280px]">
                          {rec.issues.length > 0 ? rec.issues.join(' · ') : 'Passed checks'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {recordsResp && recordsResp.totalPages > 1 && (
              <div className="px-6 py-3.5 border-t border-emerald-200/[0.08] flex items-center justify-between text-xs text-[#9bb8a7]">
                <span className="font-mono tabular-nums">
                  Showing {recordsResp.records.length} of {recordsResp.totalFiltered.toLocaleString()} matching rows · Page {recordsResp.page} / {recordsResp.totalPages}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={recordsResp.page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    aria-label="Previous page"
                    className="p-1.5 rounded-lg border border-emerald-200/15 hover:bg-emerald-400/10 disabled:opacity-35 cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={recordsResp.page >= recordsResp.totalPages}
                    onClick={() => setPage((p) => Math.min(recordsResp.totalPages, p + 1))}
                    aria-label="Next page"
                    className="p-1.5 rounded-lg border border-emerald-200/15 hover:bg-emerald-400/10 disabled:opacity-35 cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
