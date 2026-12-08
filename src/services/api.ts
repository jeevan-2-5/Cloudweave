import type {
  AnomalyAnalysisResult,
  DashboardOverview,
  DataSourceConfig,
  DatasetSummary,
  DriftComparisonResult,
  FullAnalysisReport,
  PipelineJobRecord,
  ProcessingConfig,
  RecordClassification,
  RecordsQueryResponse,
  SampleDatasetMeta,
  SimulationScenario,
  SourceProvider,
  SourceRunRecord,
} from '../types/cloudweave';

async function handleJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      if (res.ok) {
        throw new Error('Invalid JSON received from server.');
      }
      if (res.status === 413) {
        throw new Error('Uploaded file exceeds the host request size limit.');
      }
      if (res.status === 404) {
        throw new Error(
          'API endpoint returned 404 (not found). Ensure the backend server or serverless /api function is deployed.',
        );
      }
      throw new Error(text.slice(0, 200));
    }
  }
  if (!res.ok) {
    const errMsg =
      data && typeof data === 'object' && 'error' in data && typeof (data as { error: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `Request failed with status ${res.status}`;
    throw new Error(errMsg);
  }
  return data as T;
}

export const api = {
  getOverview: async (): Promise<DashboardOverview> => {
    const res = await fetch('/api/dashboard/overview');
    return handleJson<DashboardOverview>(res);
  },

  listDatasets: async (): Promise<{ count: number; datasets: DatasetSummary[] }> => {
    const res = await fetch('/api/datasets');
    return handleJson(res);
  },

  getDataset: async (analysisId: string): Promise<FullAnalysisReport> => {
    const res = await fetch(`/api/datasets/${encodeURIComponent(analysisId)}`);
    return handleJson(res);
  },

  getDatasetRecords: async (
    analysisId: string,
    params: {
      filter: 'all' | RecordClassification;
      search: string;
      page: number;
      pageSize: number;
    },
  ): Promise<RecordsQueryResponse> => {
    const qs = new URLSearchParams({
      filter: params.filter,
      search: params.search,
      page: String(params.page),
      pageSize: String(params.pageSize),
    });
    const res = await fetch(`/api/datasets/${encodeURIComponent(analysisId)}/records?${qs}`);
    return handleJson(res);
  },

  uploadDataset: async (opts: {
    file: File;
    datasetName?: string;
    config?: Partial<ProcessingConfig>;
    allowDuplicate?: boolean;
  }): Promise<{
    analysisId: string;
    deduplicated: boolean;
    duplicateWarning: string | null;
    summary: DatasetSummary;
    report: FullAnalysisReport;
  }> => {
    const form = new FormData();
    form.append('file', opts.file);
    if (opts.datasetName) form.append('datasetName', opts.datasetName);
    if (opts.config) form.append('config', JSON.stringify(opts.config));
    if (opts.allowDuplicate === false) form.append('allowDuplicate', 'false');

    const res = await fetch('/api/datasets/upload', {
      method: 'POST',
      body: form,
    });
    return handleJson(res);
  },

  deleteDataset: async (analysisId: string): Promise<{ deleted: boolean }> => {
    const res = await fetch(`/api/datasets/${encodeURIComponent(analysisId)}`, {
      method: 'DELETE',
    });
    return handleJson(res);
  },

  getDownloadUrl: (
    analysisId: string,
    type: 'raw' | 'valid' | 'review' | 'rejected' | 'report' | 'passport',
    format: 'csv' | 'json' = 'json',
  ): string => {
    const qs = new URLSearchParams({ type, format });
    return `/api/datasets/${encodeURIComponent(analysisId)}/download?${qs}`;
  },

  getAnomalies: async (
    analysisId: string,
  ): Promise<{
    analysisId: string;
    datasetName: string;
    totalRows: number;
    processedAt: string;
    anomalies: AnomalyAnalysisResult;
  }> => {
    const res = await fetch(`/api/anomalies/${encodeURIComponent(analysisId)}`);
    return handleJson(res);
  },

  getDrift: async (
    analysisId: string,
    baselineId?: string,
  ): Promise<DriftComparisonResult> => {
    const qs = baselineId ? `?baselineId=${encodeURIComponent(baselineId)}` : '';
    const res = await fetch(`/api/drift/${encodeURIComponent(analysisId)}${qs}`);
    return handleJson(res);
  },

  listSamples: async (): Promise<{ samples: SampleDatasetMeta[] }> => {
    const res = await fetch('/api/samples');
    return handleJson(res);
  },

  fetchSampleFile: async (sample: SampleDatasetMeta): Promise<File> => {
    const res = await fetch(`/api/samples/${encodeURIComponent(sample.key)}`);
    if (!res.ok) throw new Error('Unable to load sample dataset.');
    const blob = await res.blob();
    return new File([blob], sample.filename, {
      type: sample.format === 'csv' ? 'text/csv' : 'application/json',
    });
  },

  listSources: async (): Promise<{
    count: number;
    allowedHosts: string[];
    sources: DataSourceConfig[];
  }> => {
    const res = await fetch('/api/sources');
    return handleJson(res);
  },

  createSource: async (payload: {
    name: string;
    provider: SourceProvider;
    locationLabel?: string;
    latitude: number;
    longitude: number;
    forecastDays?: number;
    startDate?: string;
    endDate?: string;
    variables?: string[];
  }): Promise<DataSourceConfig> => {
    const res = await fetch('/api/sources', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return handleJson(res);
  },

  deleteSource: async (sourceId: string): Promise<{ deleted: boolean }> => {
    const res = await fetch(`/api/sources/${encodeURIComponent(sourceId)}`, {
      method: 'DELETE',
    });
    return handleJson(res);
  },

  runSource: async (
    sourceId: string,
    forceReprocess = false,
  ): Promise<{
    source: DataSourceConfig;
    run: SourceRunRecord;
    analysisId: string | null;
    unchanged: boolean;
  }> => {
    const res = await fetch(`/api/sources/${encodeURIComponent(sourceId)}/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ forceReprocess }),
    });
    const text = await res.text();
    let parsed: {
      source?: DataSourceConfig;
      run?: SourceRunRecord;
      analysisId?: string | null;
      unchanged?: boolean;
      error?: string;
    } | null = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new Error(
          res.ok
            ? 'Invalid JSON received from server.'
            : `Source collection failed (${res.status}): ${text.slice(0, 160)}`,
        );
      }
    }
    if (res.status === 502 && parsed && parsed.source && parsed.run) {
      return parsed as {
        source: DataSourceConfig;
        run: SourceRunRecord;
        analysisId: string | null;
        unchanged: boolean;
      };
    }
    if (!res.ok) {
      throw new Error(parsed?.error || `Source collection failed (${res.status})`);
    }
    return parsed as {
      source: DataSourceConfig;
      run: SourceRunRecord;
      analysisId: string | null;
      unchanged: boolean;
    };
  },

  getPipelineHistory: async (): Promise<{
    isLocalSimulation: boolean;
    modeLabel: string;
    count: number;
    jobs: PipelineJobRecord[];
  }> => {
    const res = await fetch('/api/pipeline/history');
    return handleJson(res);
  },

  simulatePipeline: async (payload: {
    scenario: SimulationScenario;
    datasetLabel: string;
    maxRetries: number;
    baseBackoffMs: number;
    failureReason?: string;
  }): Promise<PipelineJobRecord> => {
    const res = await fetch('/api/pipeline/simulate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return handleJson(res);
  },

  replayPipelineJob: async (jobId: string): Promise<PipelineJobRecord> => {
    const res = await fetch(`/api/pipeline/${encodeURIComponent(jobId)}/replay`, {
      method: 'POST',
    });
    return handleJson(res);
  },
};

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatTimestamp(iso: string | null): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function formatFullTimestamp(iso: string | null): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function tierTextClass(tier: string): string {
  switch (tier) {
    case 'Excellent':
      return 'text-emerald-400';
    case 'Good':
      return 'text-green-300';
    case 'Needs attention':
      return 'text-amber-300';
    default:
      return 'text-rose-400';
  }
}

export function driftTextClass(severity: string | null): string {
  switch (severity) {
    case 'significant':
      return 'text-rose-400';
    case 'moderate':
      return 'text-amber-300';
    case 'stable':
      return 'text-emerald-400';
    default:
      return 'text-[#9bb8a7]';
  }
}

export function driftLabel(severity: string | null): string {
  switch (severity) {
    case 'significant':
      return 'Significant shift';
    case 'moderate':
      return 'Moderate shift';
    case 'stable':
      return 'Stable';
    default:
      return 'Unavailable';
  }
}
