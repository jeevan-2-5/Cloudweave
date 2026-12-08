import { useEffect, useRef, useState, type DragEvent, type ChangeEvent } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
  Globe,
  Loader2,
  Play,
  Plus,
  SlidersHorizontal,
  Upload,
  AlertCircle,
} from 'lucide-react';
import type {
  DataSourceConfig,
  DatasetSummary,
  PageId,
  SampleDatasetMeta,
  ScoringWeights,
  SourceProvider,
} from '../types/cloudweave';
import { api, formatBytes, formatTimestamp, tierTextClass } from '../services/api';

const CITY_PRESETS = [
  { label: 'San Francisco, US', lat: 37.7749, lon: -122.4194 },
  { label: 'New York, US', lat: 40.7128, lon: -74.006 },
  { label: 'London, UK', lat: 51.5072, lon: -0.1276 },
  { label: 'Tokyo, JP', lat: 35.6762, lon: 139.6503 },
  { label: 'Mumbai, IN', lat: 19.076, lon: 72.8777 },
  { label: 'Sydney, AU', lat: -33.8688, lon: 151.2093 },
];

const DEFAULT_WEIGHTS: ScoringWeights = {
  completeness: 25,
  validity: 30,
  uniqueness: 20,
  schemaCompliance: 15,
  anomalyStability: 10,
};

interface IngestionPageProps {
  onDatasetCreated: (analysisId: string) => Promise<void>;
  onNavigate: (page: PageId, analysisId?: string) => void;
}

export function IngestionPage({ onDatasetCreated, onNavigate }: IngestionPageProps) {
  const [tab, setTab] = useState<'upload' | 'source'>('upload');

  // Upload state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [datasetName, setDatasetName] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadResult, setUploadResult] = useState<{
    summary: DatasetSummary;
    duplicateWarning: string | null;
    deduplicated: boolean;
  } | null>(null);

  // Configurable validation & scoring rules
  const [showRules, setShowRules] = useState(false);
  const [rejectDuplicates, setRejectDuplicates] = useState(true);
  const [allowDuplicateFile, setAllowDuplicateFile] = useState(true);
  const [maxMissingRatio, setMaxMissingRatio] = useState(0.5);
  const [contamination, setContamination] = useState(0.08);
  const [requiredColsInput, setRequiredColsInput] = useState('');
  const [weights, setWeights] = useState<ScoringWeights>(DEFAULT_WEIGHTS);

  // Built-in sample datasets
  const [samples, setSamples] = useState<SampleDatasetMeta[]>([]);
  const [loadingSampleKey, setLoadingSampleKey] = useState<string | null>(null);

  // Public API source state
  const [sources, setSources] = useState<DataSourceConfig[]>([]);
  const [allowedHosts, setAllowedHosts] = useState<string[]>([]);
  const [selectedSourceId, setSelectedSourceId] = useState<string>('');
  const [runningSource, setRunningSource] = useState(false);
  const [sourceFeedback, setSourceFeedback] = useState<{
    outcome: 'ingested' | 'unchanged' | 'error';
    message: string;
    analysisId: string | null;
    responseTimeMs: number;
  } | null>(null);

  // Add new source form
  const [newName, setNewName] = useState('');
  const [newProvider, setNewProvider] = useState<SourceProvider>('open-meteo-forecast');
  const [newLocationLabel, setNewLocationLabel] = useState('Tokyo, JP');
  const [newLat, setNewLat] = useState('35.6762');
  const [newLon, setNewLon] = useState('139.6503');
  const [newDays, setNewDays] = useState('3');
  const [newStartDate, setNewStartDate] = useState('2025-07-01');
  const [newEndDate, setNewEndDate] = useState('2025-07-04');
  const [creatingSource, setCreatingSource] = useState(false);
  const [createSourceErr, setCreateSourceErr] = useState<string | null>(null);

  useEffect(() => {
    api.listSamples().then((r) => setSamples(r.samples)).catch(() => {});
    api
      .listSources()
      .then((r) => {
        setSources(r.sources);
        setAllowedHosts(r.allowedHosts);
        if (r.sources.length > 0) setSelectedSourceId(r.sources[0].id);
      })
      .catch(() => {});
  }, []);

  const validateAndStageFile = (file: File) => {
    setUploadError(null);
    setUploadResult(null);
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.csv') && !lower.endsWith('.json')) {
      setUploadError('Only .csv and .json files are supported.');
      setSelectedFile(null);
      return;
    }
    if (file.size === 0) {
      setUploadError('The selected file is empty (0 bytes).');
      setSelectedFile(null);
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setUploadError('File exceeds the 10 MB upload limit.');
      setSelectedFile(null);
      return;
    }
    setSelectedFile(file);
    setDatasetName(file.name.replace(/\.(csv|json)$/i, ''));
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) validateAndStageFile(file);
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) validateAndStageFile(file);
    e.target.value = '';
  };

  const buildConfig = () => {
    const requiredColumns = requiredColsInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return {
      requiredColumns,
      maxMissingRatioPerRow: maxMissingRatio,
      rejectDuplicates,
      contamination,
      weights,
    };
  };

  const handleAnalyze = async (overrideFile?: File, overrideName?: string) => {
    const targetFile = overrideFile ?? selectedFile;
    if (!targetFile) {
      setUploadError('Select a CSV or JSON file first.');
      return;
    }
    setUploading(true);
    setUploadError(null);
    setUploadResult(null);
    try {
      const res = await api.uploadDataset({
        file: targetFile,
        datasetName: (overrideName ?? datasetName).trim() || undefined,
        config: buildConfig(),
        allowDuplicate: allowDuplicateFile,
      });
      setUploadResult({
        summary: res.summary,
        duplicateWarning: res.duplicateWarning,
        deduplicated: res.deduplicated,
      });
      await onDatasetCreated(res.analysisId);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleRunSample = async (sample: SampleDatasetMeta) => {
    setLoadingSampleKey(sample.key);
    setUploadError(null);
    try {
      const file = await api.fetchSampleFile(sample);
      setSelectedFile(file);
      setDatasetName(sample.filename.replace(/\.(csv|json)$/i, ''));
      await handleAnalyze(file, sample.filename.replace(/\.(csv|json)$/i, ''));
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Failed to run sample dataset.');
    } finally {
      setLoadingSampleKey(null);
    }
  };

  const handleCollectSource = async (forceReprocess = false) => {
    if (!selectedSourceId) return;
    setRunningSource(true);
    setSourceFeedback(null);
    try {
      const res = await api.runSource(selectedSourceId, forceReprocess);
      setSources((prev) => prev.map((s) => (s.id === res.source.id ? res.source : s)));
      setSourceFeedback({
        outcome: res.run.outcome,
        message: res.run.message,
        analysisId: res.analysisId,
        responseTimeMs: res.run.responseTimeMs,
      });
      if (res.analysisId && res.run.outcome === 'ingested') {
        await onDatasetCreated(res.analysisId);
      }
    } catch (err) {
      setSourceFeedback({
        outcome: 'error',
        message: err instanceof Error ? err.message : 'Collection failed.',
        analysisId: null,
        responseTimeMs: 0,
      });
    } finally {
      setRunningSource(false);
    }
  };

  const handleCreateSource = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateSourceErr(null);
    const lat = Number(newLat);
    const lon = Number(newLon);
    if (!newName.trim() || newName.trim().length < 2) {
      setCreateSourceErr('Enter a source name (at least 2 characters).');
      return;
    }
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      setCreateSourceErr('Latitude must be between -90 and 90.');
      return;
    }
    if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
      setCreateSourceErr('Longitude must be between -180 and 180.');
      return;
    }
    setCreatingSource(true);
    try {
      const created = await api.createSource({
        name: newName.trim(),
        provider: newProvider,
        locationLabel: newLocationLabel.trim() || `${lat.toFixed(2)}, ${lon.toFixed(2)}`,
        latitude: lat,
        longitude: lon,
        forecastDays:
          newProvider === 'open-meteo-archive' ? undefined : Number(newDays) || 3,
        startDate: newProvider === 'open-meteo-archive' ? newStartDate : undefined,
        endDate: newProvider === 'open-meteo-archive' ? newEndDate : undefined,
      });
      setSources((prev) => [...prev, created]);
      setSelectedSourceId(created.id);
      setNewName('');
    } catch (err) {
      setCreateSourceErr(err instanceof Error ? err.message : 'Failed to create source.');
    } finally {
      setCreatingSource(false);
    }
  };

  const weightSum =
    weights.completeness +
    weights.validity +
    weights.uniqueness +
    weights.schemaCompliance +
    weights.anomalyStability;

  const activeSource = sources.find((s) => s.id === selectedSourceId) ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#ecf7f0]">
            Dataset Ingestion
          </h1>
          <p className="mt-1 text-sm text-[#9bb8a7]">
            Manual uploads and allowlisted public API feeds both route through the same processing engine.
          </p>
        </div>

        {/* Segmented control */}
        <div
          role="tablist"
          aria-label="Ingestion method"
          className="inline-flex p-1 rounded-xl glass-panel self-start sm:self-auto"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'upload'}
            onClick={() => setTab('upload')}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
              tab === 'upload'
                ? 'bg-emerald-600 text-white'
                : 'text-[#9bb8a7] hover:text-[#ecf7f0]'
            }`}
          >
            Upload Dataset
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'source'}
            onClick={() => setTab('source')}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
              tab === 'source'
                ? 'bg-emerald-600 text-white'
                : 'text-[#9bb8a7] hover:text-[#ecf7f0]'
            }`}
          >
            Connect Data Source
          </button>
        </div>
      </div>

      {tab === 'upload' ? (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
          {/* Primary upload panel */}
          <div className="xl:col-span-2 space-y-6">
            <section className="glass-panel rounded-2xl p-6 space-y-5">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                className={`rounded-xl border border-dashed p-8 sm:p-10 text-center transition-colors ${
                  isDragging
                    ? 'border-emerald-400 bg-emerald-500/10'
                    : 'border-emerald-300/25 hover:border-emerald-400/45 bg-black/25'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,.json,text/csv,application/json"
                  onChange={handleFileChange}
                  className="hidden"
                  aria-label="Choose CSV or JSON dataset file"
                />
                <Upload className="w-8 h-8 text-emerald-400 mx-auto" />
                <h2 className="mt-3 text-base font-semibold text-[#ecf7f0]">
                  Drag and drop a CSV or JSON file
                </h2>
                <p className="mt-1 text-xs text-[#9bb8a7]">
                  Maximum 10 MB · UTF-8 CSV or JSON array of objects · Original file preserved untouched
                </p>
                <div className="mt-5">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="px-4 py-2 rounded-lg border border-emerald-400/30 hover:bg-emerald-500/15 text-sm font-medium text-emerald-200 transition-colors cursor-pointer"
                  >
                    Browse File
                  </button>
                </div>
              </div>

              {selectedFile && (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-2 pb-1 border-b border-emerald-200/[0.08]">
                  <div className="flex items-center gap-3 min-w-0">
                    <FileSpreadsheet className="w-5 h-5 text-emerald-400 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[#ecf7f0] truncate">
                        {selectedFile.name}
                      </p>
                      <p className="text-xs font-mono text-[#6c8777] tabular-nums">
                        {formatBytes(selectedFile.size)} ·{' '}
                        {selectedFile.name.toLowerCase().endsWith('.json') ? 'JSON' : 'CSV'} · Validated
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedFile(null);
                      setDatasetName('');
                    }}
                    className="text-xs text-[#9bb8a7] hover:text-rose-300 self-start sm:self-auto cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="dataset-name-input"
                    className="block text-xs font-medium text-[#9bb8a7] mb-1.5"
                  >
                    Dataset label (optional)
                  </label>
                  <input
                    id="dataset-name-input"
                    type="text"
                    value={datasetName}
                    onChange={(e) => setDatasetName(e.target.value)}
                    placeholder="e.g. weather_july_batch"
                    className="w-full glass-input rounded-lg px-3 py-2 text-sm"
                  />
                </div>
                <div className="flex items-end">
                  <label className="flex items-center gap-2.5 text-xs text-[#9bb8a7] py-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={!allowDuplicateFile}
                      onChange={(e) => setAllowDuplicateFile(!e.target.checked)}
                      className="accent-emerald-500 w-4 h-4 rounded"
                    />
                    <span>Skip re-processing if identical SHA-256 already exists</span>
                  </label>
                </div>
              </div>

              {/* Expandable validation & scoring config */}
              <div className="border-t border-emerald-200/[0.08] pt-4">
                <button
                  type="button"
                  onClick={() => setShowRules((v) => !v)}
                  aria-expanded={showRules}
                  className="flex items-center justify-between w-full text-left text-sm font-medium text-[#c2dacb] hover:text-[#ecf7f0] cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <SlidersHorizontal className="w-4 h-4 text-emerald-400" />
                    <span>Validation rules &amp; Passport scoring weights</span>
                  </span>
                  {showRules ? (
                    <ChevronUp className="w-4 h-4 text-[#6c8777]" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-[#6c8777]" />
                  )}
                </button>

                {showRules && (
                  <div className="mt-5 space-y-5 text-sm">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div>
                        <label
                          htmlFor="req-cols"
                          className="block text-xs text-[#9bb8a7] mb-1.5"
                        >
                          Required columns (comma-separated)
                        </label>
                        <input
                          id="req-cols"
                          type="text"
                          value={requiredColsInput}
                          onChange={(e) => setRequiredColsInput(e.target.value)}
                          placeholder="temperature_c, station"
                          className="w-full glass-input rounded-lg px-3 py-1.5 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="max-missing"
                          className="block text-xs text-[#9bb8a7] mb-1.5"
                        >
                          Max missing ratio / row:{' '}
                          <span className="font-mono text-emerald-300">
                            {Math.round(maxMissingRatio * 100)}%
                          </span>
                        </label>
                        <input
                          id="max-missing"
                          type="range"
                          min={0.1}
                          max={0.9}
                          step={0.05}
                          value={maxMissingRatio}
                          onChange={(e) => setMaxMissingRatio(Number(e.target.value))}
                          className="w-full accent-emerald-500 mt-1"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="contamination-slider"
                          className="block text-xs text-[#9bb8a7] mb-1.5"
                        >
                          Isolation Forest contamination:{' '}
                          <span className="font-mono text-emerald-300">
                            {Math.round(contamination * 100)}%
                          </span>
                        </label>
                        <input
                          id="contamination-slider"
                          type="range"
                          min={0.02}
                          max={0.25}
                          step={0.01}
                          value={contamination}
                          onChange={(e) => setContamination(Number(e.target.value))}
                          className="w-full accent-emerald-500 mt-1"
                        />
                      </div>
                    </div>

                    <label className="inline-flex items-center gap-2 text-xs text-[#9bb8a7] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={rejectDuplicates}
                        onChange={(e) => setRejectDuplicates(e.target.checked)}
                        className="accent-emerald-500 w-4 h-4"
                      />
                      <span>Route exact duplicate rows to Rejected (unchecked marks as Review)</span>
                    </label>

                    <div className="pt-3 border-t border-emerald-200/[0.06]">
                      <div className="flex items-center justify-between text-xs mb-3">
                        <span className="text-[#9bb8a7] font-medium">
                          Passport weight distribution (auto-normalized to 100%)
                        </span>
                        <span className="font-mono tabular-nums text-[#6c8777]">
                          Raw total: {weightSum}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                        {(
                          [
                            ['completeness', 'Completeness'],
                            ['validity', 'Validity'],
                            ['uniqueness', 'Uniqueness'],
                            ['schemaCompliance', 'Schema'],
                            ['anomalyStability', 'Anomaly clean'],
                          ] as const
                        ).map(([key, label]) => (
                          <div key={key}>
                            <label
                              htmlFor={`w-${key}`}
                              className="block text-[11px] text-[#6c8777] mb-1"
                            >
                              {label}
                            </label>
                            <input
                              id={`w-${key}`}
                              type="number"
                              min={0}
                              max={100}
                              value={weights[key]}
                              onChange={(e) =>
                                setWeights((w) => ({
                                  ...w,
                                  [key]: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                                }))
                              }
                              className="w-full glass-input rounded-lg px-2.5 py-1.5 text-xs font-mono tabular-nums"
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {uploadError && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-xl bg-rose-500/10 border border-rose-400/25 px-4 py-3 text-sm text-rose-200"
                >
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <span>{uploadError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-1">
                <button
                  type="button"
                  disabled={!selectedFile || uploading}
                  onClick={() => handleAnalyze()}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 disabled:cursor-not-allowed text-white text-sm font-medium transition-colors cursor-pointer"
                >
                  {uploading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Analyzing…</span>
                    </>
                  ) : (
                    <span>Analyze Dataset</span>
                  )}
                </button>
              </div>
            </section>

            {/* Upload result panel */}
            {uploadResult && (
              <section className="glass-panel rounded-2xl p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                    <h3 className="text-base font-semibold text-[#ecf7f0]">
                      {uploadResult.deduplicated
                        ? 'Existing analysis returned'
                        : `Analyzed ${uploadResult.summary.datasetName}`}
                    </h3>
                  </div>
                  <span
                    className={`font-mono text-sm font-semibold tabular-nums ${tierTextClass(
                      uploadResult.summary.classification,
                    )}`}
                  >
                    {uploadResult.summary.qualityScore.toFixed(1)}/100 ·{' '}
                    {uploadResult.summary.classification}
                  </span>
                </div>

                {uploadResult.duplicateWarning && (
                  <p className="text-xs text-amber-200">{uploadResult.duplicateWarning}</p>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 pt-3 border-t border-emerald-200/[0.08] text-xs">
                  <div>
                    <p className="text-[#6c8777]">Rows × Cols</p>
                    <p className="mt-1 font-mono text-sm text-[#ecf7f0] tabular-nums">
                      {uploadResult.summary.totalRows} × {uploadResult.summary.totalColumns}
                    </p>
                  </div>
                  <div>
                    <p className="text-[#6c8777]">Valid</p>
                    <p className="mt-1 font-mono text-sm text-emerald-400 tabular-nums">
                      {uploadResult.summary.validCount}
                    </p>
                  </div>
                  <div>
                    <p className="text-[#6c8777]">Review (ML)</p>
                    <p className="mt-1 font-mono text-sm text-amber-300 tabular-nums">
                      {uploadResult.summary.reviewCount}
                    </p>
                  </div>
                  <div>
                    <p className="text-[#6c8777]">Rejected</p>
                    <p className="mt-1 font-mono text-sm text-rose-400 tabular-nums">
                      {uploadResult.summary.rejectedCount}
                    </p>
                  </div>
                  <div>
                    <p className="text-[#6c8777]">Duration</p>
                    <p className="mt-1 font-mono text-sm text-[#c2dacb] tabular-nums">
                      {uploadResult.summary.processingDurationMs} ms
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => onNavigate('analysis', uploadResult.summary.analysisId)}
                    className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium cursor-pointer"
                  >
                    Open Analysis
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('passport', uploadResult.summary.analysisId)}
                    className="px-3.5 py-2 rounded-lg border border-emerald-400/25 hover:bg-emerald-400/10 text-[#d8eee1] text-xs font-medium cursor-pointer"
                  >
                    View Passport
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('anomalies', uploadResult.summary.analysisId)}
                    className="px-3.5 py-2 rounded-lg border border-emerald-200/15 hover:bg-emerald-400/10 text-[#c2dacb] text-xs font-medium cursor-pointer"
                  >
                    Anomalies ({uploadResult.summary.anomalyCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('drift', uploadResult.summary.analysisId)}
                    className="px-3.5 py-2 rounded-lg border border-emerald-200/15 hover:bg-emerald-400/10 text-[#c2dacb] text-xs font-medium cursor-pointer"
                  >
                    Check Drift Radar
                  </button>
                </div>
              </section>
            )}
          </div>

          {/* Quick test sample fixtures sidebar */}
          <aside className="glass-panel rounded-2xl p-6 space-y-4 self-start">
            <div>
              <h2 className="text-base font-semibold text-[#ecf7f0]">Sample Test Datasets</h2>
              <p className="mt-1 text-xs text-[#9bb8a7] leading-relaxed">
                Each sample is sent as a real file upload through <span className="font-mono text-emerald-300/90">/api/datasets/upload</span> and persisted locally.
              </p>
            </div>
            <ul className="divide-y divide-emerald-200/[0.08]">
              {samples.map((s) => (
                <li key={s.key} className="py-3.5 first:pt-1 last:pb-0">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[#ecf7f0]">{s.label}</p>
                      <p className="mt-0.5 text-xs text-[#6c8777] leading-relaxed">
                        {s.description}
                      </p>
                    </div>
                  </div>
                  <div className="mt-2.5 flex items-center gap-3">
                    <button
                      type="button"
                      aria-label={`Upload and analyze ${s.label}`}
                      disabled={uploading || loadingSampleKey !== null}
                      onClick={() => handleRunSample(s)}
                      className="text-xs font-medium text-emerald-400 hover:text-emerald-300 disabled:opacity-40 cursor-pointer"
                    >
                      {loadingSampleKey === s.key ? 'Processing…' : 'Upload & Analyze'}
                    </button>
                    <span aria-hidden="true" className="text-[#455e4f] text-xs">·</span>
                    <a
                      href={`/api/samples/${encodeURIComponent(s.key)}`}
                      download={s.filename}
                      className="text-xs text-[#9bb8a7] hover:text-[#ecf7f0]"
                    >
                      Download file
                    </a>
                  </div>
                </li>
              ))}
            </ul>
          </aside>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
          {/* Trigger collection from configured source */}
          <section className="glass-panel rounded-2xl p-6 space-y-5">
            <div>
              <h2 className="text-base font-semibold text-[#ecf7f0]">Run Configured Public API</h2>
              <p className="mt-1 text-xs text-[#9bb8a7]">
                Arbitrary URLs are blocked for security. Outbound requests are restricted to verified hosts:{' '}
                <span className="font-mono text-emerald-300/90">
                  {allowedHosts.join(', ') || 'api.open-meteo.com'}
                </span>
              </p>
            </div>

            <div>
              <label
                htmlFor="source-select"
                className="block text-xs font-medium text-[#9bb8a7] mb-1.5"
              >
                Configured data source
              </label>
              <select
                id="source-select"
                value={selectedSourceId}
                onChange={(e) => {
                  setSelectedSourceId(e.target.value);
                  setSourceFeedback(null);
                }}
                className="w-full glass-input rounded-lg px-3 py-2.5 text-sm cursor-pointer"
              >
                {sources.map((src) => (
                  <option
                    key={src.id}
                    value={src.id}
                    className="bg-[#07110b] text-[#ecf7f0]"
                  >
                    {src.name} — {src.locationLabel} ({src.provider})
                  </option>
                ))}
              </select>
            </div>

            {activeSource && (
              <dl className="grid grid-cols-2 gap-4 pt-3 border-t border-emerald-200/[0.08] text-xs">
                <div>
                  <dt className="text-[#6c8777]">Coordinates</dt>
                  <dd className="mt-1 font-mono text-[#d8eee1] tabular-nums">
                    {activeSource.latitude.toFixed(4)}, {activeSource.longitude.toFixed(4)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#6c8777]">Last attempt</dt>
                  <dd className="mt-1 font-mono text-[#d8eee1] tabular-nums">
                    {formatTimestamp(activeSource.lastAttemptAt)}
                  </dd>
                </div>
                <div className="col-span-2">
                  <dt className="text-[#6c8777]">Variables</dt>
                  <dd className="mt-1 font-mono text-[#9bb8a7] break-words">
                    {activeSource.variables.join(', ')}
                  </dd>
                </div>
              </dl>
            )}

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                disabled={!activeSource || runningSource}
                onClick={() => handleCollectSource(false)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white text-sm font-medium cursor-pointer"
              >
                {runningSource ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Fetching live data…</span>
                  </>
                ) : (
                  <>
                    <Play className="w-4 h-4" />
                    <span>Trigger Collection</span>
                  </>
                )}
              </button>
              <button
                type="button"
                disabled={!activeSource || runningSource}
                onClick={() => handleCollectSource(true)}
                className="px-3.5 py-2.5 rounded-lg border border-emerald-200/15 hover:bg-emerald-400/10 text-xs font-medium text-[#c2dacb] disabled:opacity-45 cursor-pointer"
              >
                Force Re-analyze
              </button>
            </div>

            {sourceFeedback && (
              <div
                role="status"
                className={`rounded-xl px-4 py-3.5 text-sm border ${
                  sourceFeedback.outcome === 'error'
                    ? 'bg-rose-500/10 border-rose-400/25 text-rose-200'
                    : sourceFeedback.outcome === 'unchanged'
                    ? 'bg-emerald-500/8 border-emerald-300/20 text-[#d8eee1]'
                    : 'bg-emerald-500/12 border-emerald-400/30 text-emerald-100'
                }`}
              >
                <p className="font-medium">
                  {sourceFeedback.outcome === 'ingested'
                    ? 'Collection completed & processed'
                    : sourceFeedback.outcome === 'unchanged'
                    ? 'Source checked — dataset unchanged (healthy)'
                    : 'Collection failed — failure recorded'}
                  {sourceFeedback.responseTimeMs > 0 && (
                    <span className="font-mono text-xs ml-2 opacity-80 tabular-nums">
                      {sourceFeedback.responseTimeMs} ms
                    </span>
                  )}
                </p>
                <p className="text-xs mt-1 opacity-90">{sourceFeedback.message}</p>
                {sourceFeedback.analysisId && (
                  <button
                    type="button"
                    onClick={() => onNavigate('analysis', sourceFeedback.analysisId!)}
                    className="mt-2.5 text-xs font-medium text-emerald-300 hover:underline cursor-pointer"
                  >
                    Inspect processed dataset →
                  </button>
                )}
              </div>
            )}
          </section>

          {/* Configure new allowlisted source */}
          <section className="glass-panel rounded-2xl p-6">
            <div className="flex items-center gap-2 mb-1">
              <Globe className="w-4 h-4 text-emerald-400" />
              <h2 className="text-base font-semibold text-[#ecf7f0]">Add Allowlisted API Source</h2>
            </div>
            <p className="text-xs text-[#9bb8a7] mb-5">
              Configure Open-Meteo Forecast, Air Quality, or Historical Archive feeds (two archive date ranges are ideal for real seasonal drift comparisons).
            </p>

            <form onSubmit={handleCreateSource} className="space-y-4">
              <div>
                <label htmlFor="src-name" className="block text-xs text-[#9bb8a7] mb-1.5">
                  Source name
                </label>
                <input
                  id="src-name"
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g. Tokyo Hourly Weather"
                  className="w-full glass-input rounded-lg px-3 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="src-provider" className="block text-xs text-[#9bb8a7] mb-1.5">
                    Approved provider
                  </label>
                  <select
                    id="src-provider"
                    value={newProvider}
                    onChange={(e) => setNewProvider(e.target.value as SourceProvider)}
                    className="w-full glass-input rounded-lg px-3 py-2 text-sm cursor-pointer"
                  >
                    <option value="open-meteo-forecast" className="bg-[#07110b]">
                      Open-Meteo Forecast
                    </option>
                    <option value="open-meteo-air-quality" className="bg-[#07110b]">
                      Open-Meteo Air Quality
                    </option>
                    <option value="open-meteo-archive" className="bg-[#07110b]">
                      Open-Meteo Historical Archive
                    </option>
                    <option value="diagnostic-unavailable" className="bg-[#07110b]">
                      Diagnostic: Unavailable Source
                    </option>
                  </select>
                </div>

                <div>
                  <label htmlFor="src-preset" className="block text-xs text-[#9bb8a7] mb-1.5">
                    City preset
                  </label>
                  <select
                    id="src-preset"
                    value={newLocationLabel}
                    onChange={(e) => {
                      const preset = CITY_PRESETS.find((c) => c.label === e.target.value);
                      if (preset) {
                        setNewLocationLabel(preset.label);
                        setNewLat(String(preset.lat));
                        setNewLon(String(preset.lon));
                      }
                    }}
                    className="w-full glass-input rounded-lg px-3 py-2 text-sm cursor-pointer"
                  >
                    {CITY_PRESETS.map((c) => (
                      <option key={c.label} value={c.label} className="bg-[#07110b]">
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label htmlFor="src-lat" className="block text-xs text-[#9bb8a7] mb-1.5">
                    Latitude
                  </label>
                  <input
                    id="src-lat"
                    type="number"
                    step="0.0001"
                    min={-90}
                    max={90}
                    value={newLat}
                    onChange={(e) => setNewLat(e.target.value)}
                    className="w-full glass-input rounded-lg px-3 py-2 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="src-lon" className="block text-xs text-[#9bb8a7] mb-1.5">
                    Longitude
                  </label>
                  <input
                    id="src-lon"
                    type="number"
                    step="0.0001"
                    min={-180}
                    max={180}
                    value={newLon}
                    onChange={(e) => setNewLon(e.target.value)}
                    className="w-full glass-input rounded-lg px-3 py-2 text-sm font-mono tabular-nums"
                  />
                </div>
              </div>

              {newProvider === 'open-meteo-archive' ? (
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="src-start" className="block text-xs text-[#9bb8a7] mb-1.5">
                      Start date
                    </label>
                    <input
                      id="src-start"
                      type="date"
                      value={newStartDate}
                      onChange={(e) => setNewStartDate(e.target.value)}
                      className="w-full glass-input rounded-lg px-3 py-2 text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="src-end" className="block text-xs text-[#9bb8a7] mb-1.5">
                      End date
                    </label>
                    <input
                      id="src-end"
                      type="date"
                      value={newEndDate}
                      onChange={(e) => setNewEndDate(e.target.value)}
                      className="w-full glass-input rounded-lg px-3 py-2 text-sm font-mono"
                    />
                  </div>
                </div>
              ) : (
                newProvider !== 'diagnostic-unavailable' && (
                  <div>
                    <label htmlFor="src-days" className="block text-xs text-[#9bb8a7] mb-1.5">
                      Forecast days (1–{newProvider === 'open-meteo-air-quality' ? 5 : 14})
                    </label>
                    <input
                      id="src-days"
                      type="number"
                      min={1}
                      max={newProvider === 'open-meteo-air-quality' ? 5 : 14}
                      value={newDays}
                      onChange={(e) => setNewDays(e.target.value)}
                      className="w-full glass-input rounded-lg px-3 py-2 text-sm font-mono tabular-nums"
                    />
                  </div>
                )
              )}

              {createSourceErr && (
                <p role="alert" className="text-xs text-rose-300">
                  {createSourceErr}
                </p>
              )}

              <button
                type="submit"
                disabled={creatingSource}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-emerald-400/30 hover:bg-emerald-500/15 text-emerald-200 text-sm font-medium transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{creatingSource ? 'Saving…' : 'Save Data Source'}</span>
              </button>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
