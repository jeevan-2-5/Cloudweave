import { Upload } from 'lucide-react';
import type { DatasetSummary } from '../types/cloudweave';
import { formatTimestamp, tierTextClass } from '../services/api';

interface DatasetSelectorProps {
  datasets: DatasetSummary[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  label?: string;
}

export function DatasetSelector({
  datasets,
  selectedId,
  onSelect,
  label = 'Selected dataset',
}: DatasetSelectorProps) {
  const active = datasets.find((d) => d.analysisId === selectedId) ?? datasets[0];
  if (!active) return null;

  return (
    <div className="glass-panel rounded-xl px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 min-w-0">
        <label
          htmlFor="dataset-selector"
          className="text-xs font-medium text-[#6c8777] whitespace-nowrap shrink-0"
        >
          {label}
        </label>
        <select
          id="dataset-selector"
          value={active.analysisId}
          onChange={(e) => onSelect(e.target.value)}
          className="glass-input rounded-lg px-3 py-1.5 text-sm font-medium min-w-[220px] max-w-full sm:max-w-[360px] truncate cursor-pointer"
        >
          {datasets.map((d) => (
            <option key={d.analysisId} value={d.analysisId} className="bg-[#07110b] text-[#ecf7f0]">
              {d.datasetName} — {d.totalRows.toLocaleString()} rows ({d.qualityScore}/100)
            </option>
          ))}
        </select>
      </div>

      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#9bb8a7] font-mono tabular-nums">
        <span className={tierTextClass(active.classification)}>
          {active.qualityScore.toFixed(1)}/100 {active.classification}
        </span>
        <span aria-hidden="true" className="text-[#455e4f]">·</span>
        <span>{active.fileFormat.toUpperCase()}</span>
        <span aria-hidden="true" className="text-[#455e4f]">·</span>
        <span>{active.totalRows.toLocaleString()} × {active.totalColumns}</span>
        <span aria-hidden="true" className="text-[#455e4f]">·</span>
        <span>{formatTimestamp(active.processedAt)}</span>
      </div>
    </div>
  );
}

interface EmptyDatasetsStateProps {
  title: string;
  description: string;
  onGoToIngestion: () => void;
}

export function EmptyDatasetsState({
  title,
  description,
  onGoToIngestion,
}: EmptyDatasetsStateProps) {
  return (
    <div className="glass-panel rounded-2xl p-10 sm:p-14 text-center max-w-2xl mx-auto mt-8">
      <h2 className="text-xl font-semibold text-[#ecf7f0]">{title}</h2>
      <p className="mt-2.5 text-sm text-[#9bb8a7] leading-relaxed max-w-md mx-auto">
        {description}
      </p>
      <div className="mt-6">
        <button
          type="button"
          onClick={onGoToIngestion}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-medium transition-colors cursor-pointer"
        >
          <Upload className="w-4 h-4" />
          <span>Upload or Collect Dataset</span>
        </button>
      </div>
    </div>
  );
}
