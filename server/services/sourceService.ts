import crypto from 'node:crypto';
import type {
  CreateSourceInput,
  DataSourceConfig,
  SourceProvider,
  SourceRunRecord,
} from '../models/types.js';
import { CreateSourceSchema } from '../models/types.js';
import { DatasetValidationError } from '../processing/engine.js';
import { assertSafeId, type StorageAdapter } from '../storage/localStorage.js';
import type { DatasetService } from './datasetService.js';

/**
 * Strict outbound host allowlist (SSRF protection).
 * Arbitrary user-supplied URLs are never accepted or fetched.
 */
export const ALLOWED_EXTERNAL_HOSTS: ReadonlySet<string> = new Set([
  'api.open-meteo.com',
  'air-quality-api.open-meteo.com',
  'archive-api.open-meteo.com',
]);

const FORECAST_VARIABLES: ReadonlySet<string> = new Set([
  'temperature_2m',
  'relative_humidity_2m',
  'apparent_temperature',
  'precipitation',
  'surface_pressure',
  'cloud_cover',
  'wind_speed_10m',
  'dew_point_2m',
]);

const AIR_QUALITY_VARIABLES: ReadonlySet<string> = new Set([
  'pm10',
  'pm2_5',
  'carbon_monoxide',
  'nitrogen_dioxide',
  'sulphur_dioxide',
  'ozone',
  'european_aqi',
]);

const PRIVATE_OR_LOCAL_IP_RE =
  /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.|::1$|fc00:|fe80:|172\.(1[6-9]|2\d|3[01])\.)/i;

export function validateSafeExternalUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new DatasetValidationError('Invalid external API URL.', 400);
  }

  if (parsed.protocol !== 'https:') {
    throw new DatasetValidationError('Only HTTPS external API destinations are permitted.', 400);
  }

  const host = parsed.hostname.toLowerCase();
  if (PRIVATE_OR_LOCAL_IP_RE.test(host)) {
    throw new DatasetValidationError(
      'Outbound requests to loopback, private, or link-local addresses are blocked.',
      400,
    );
  }

  if (!ALLOWED_EXTERNAL_HOSTS.has(host)) {
    throw new DatasetValidationError(
      `External host "${host}" is not on the approved public API allowlist.`,
      400,
    );
  }

  return parsed;
}

function sanitizeVariables(provider: SourceProvider, requested?: string[]): string[] {
  if (provider === 'open-meteo-air-quality') {
    const valid = (requested ?? []).filter((v) => AIR_QUALITY_VARIABLES.has(v));
    return valid.length > 0
      ? valid
      : ['pm10', 'pm2_5', 'carbon_monoxide', 'nitrogen_dioxide', 'ozone', 'european_aqi'];
  }
  const valid = (requested ?? []).filter((v) => FORECAST_VARIABLES.has(v));
  return valid.length > 0
    ? valid
    : [
        'temperature_2m',
        'relative_humidity_2m',
        'wind_speed_10m',
        'surface_pressure',
        'precipitation',
        'cloud_cover',
      ];
}

function buildProviderUrl(source: DataSourceConfig): string | null {
  if (source.provider === 'diagnostic-unavailable') {
    return null;
  }

  if (source.provider === 'open-meteo-forecast') {
    const url = new URL('https://api.open-meteo.com/v1/forecast');
    url.searchParams.set('latitude', String(source.latitude));
    url.searchParams.set('longitude', String(source.longitude));
    url.searchParams.set('hourly', source.variables.join(','));
    url.searchParams.set('forecast_days', String(source.forecastDays ?? 3));
    url.searchParams.set('timezone', 'UTC');
    return validateSafeExternalUrl(url.toString()).toString();
  }

  if (source.provider === 'open-meteo-air-quality') {
    const url = new URL('https://air-quality-api.open-meteo.com/v1/air-quality');
    url.searchParams.set('latitude', String(source.latitude));
    url.searchParams.set('longitude', String(source.longitude));
    url.searchParams.set('hourly', source.variables.join(','));
    url.searchParams.set('forecast_days', String(Math.min(5, source.forecastDays ?? 3)));
    url.searchParams.set('timezone', 'UTC');
    return validateSafeExternalUrl(url.toString()).toString();
  }

  // open-meteo-archive
  const url = new URL('https://archive-api.open-meteo.com/v1/archive');
  url.searchParams.set('latitude', String(source.latitude));
  url.searchParams.set('longitude', String(source.longitude));
  url.searchParams.set('start_date', source.startDate ?? '2025-07-01');
  url.searchParams.set('end_date', source.endDate ?? '2025-07-03');
  url.searchParams.set('hourly', source.variables.join(','));
  url.searchParams.set('timezone', 'UTC');
  return validateSafeExternalUrl(url.toString()).toString();
}

function endpointDisplayFor(provider: SourceProvider): string {
  switch (provider) {
    case 'open-meteo-forecast':
      return 'https://api.open-meteo.com/v1/forecast';
    case 'open-meteo-air-quality':
      return 'https://air-quality-api.open-meteo.com/v1/air-quality';
    case 'open-meteo-archive':
      return 'https://archive-api.open-meteo.com/v1/archive';
    case 'diagnostic-unavailable':
      return 'diagnostic://unavailable-endpoint-test';
  }
}

const DEFAULT_SOURCES: Array<Omit<DataSourceConfig, 'createdAt'>> = [
  {
    id: 'src_openmeteo_sf',
    name: 'San Francisco Hourly Weather',
    provider: 'open-meteo-forecast',
    locationLabel: 'San Francisco, US',
    latitude: 37.7749,
    longitude: -122.4194,
    forecastDays: 3,
    variables: [
      'temperature_2m',
      'relative_humidity_2m',
      'wind_speed_10m',
      'surface_pressure',
      'precipitation',
      'cloud_cover',
    ],
    endpointDisplay: 'https://api.open-meteo.com/v1/forecast',
    lastSuccessAt: null,
    lastAttemptAt: null,
    lastStatus: 'never_run',
    lastHttpStatus: null,
    lastResponseTimeMs: null,
    consecutiveFailures: 0,
    latestDatasetUpdatedAt: null,
    lastPayloadHash: null,
    lastAnalysisId: null,
    lastError: null,
    totalRuns: 0,
    successfulRuns: 0,
    recentRuns: [],
  },
  {
    id: 'src_openmeteo_london_aq',
    name: 'London Air Quality Feed',
    provider: 'open-meteo-air-quality',
    locationLabel: 'London, UK',
    latitude: 51.5072,
    longitude: -0.1276,
    forecastDays: 3,
    variables: ['pm10', 'pm2_5', 'carbon_monoxide', 'nitrogen_dioxide', 'ozone', 'european_aqi'],
    endpointDisplay: 'https://air-quality-api.open-meteo.com/v1/air-quality',
    lastSuccessAt: null,
    lastAttemptAt: null,
    lastStatus: 'never_run',
    lastHttpStatus: null,
    lastResponseTimeMs: null,
    consecutiveFailures: 0,
    latestDatasetUpdatedAt: null,
    lastPayloadHash: null,
    lastAnalysisId: null,
    lastError: null,
    totalRuns: 0,
    successfulRuns: 0,
    recentRuns: [],
  },
];

const MAX_API_RESPONSE_BYTES = 5 * 1024 * 1024;
const API_TIMEOUT_MS = 10_000;

export class SourceService {
  private readonly store: StorageAdapter;
  private readonly datasetService: DatasetService;

  constructor(store: StorageAdapter, datasetService: DatasetService) {
    this.store = store;
    this.datasetService = datasetService;
    this.ensureDefaultSources();
  }

  private ensureDefaultSources(): void {
    const existing = this.store.listSources();
    if (existing.length === 0) {
      const now = new Date().toISOString();
      this.store.saveSources(DEFAULT_SOURCES.map((s) => ({ ...s, createdAt: now })));
    }
  }

  listSources(): DataSourceConfig[] {
    this.ensureDefaultSources();
    return this.store.listSources();
  }

  getSource(sourceId: string): DataSourceConfig {
    assertSafeId(sourceId, 'sourceId');
    const source = this.listSources().find((s) => s.id === sourceId);
    if (!source) {
      throw new DatasetValidationError(`Data source "${sourceId}" was not found.`, 404);
    }
    return source;
  }

  createSource(input: CreateSourceInput): DataSourceConfig {
    const parsed = CreateSourceSchema.parse(input);
    const variables = sanitizeVariables(parsed.provider, parsed.variables);

    if (parsed.provider === 'open-meteo-archive' && parsed.startDate && parsed.endDate) {
      if (parsed.startDate > parsed.endDate) {
        throw new DatasetValidationError('startDate must be on or before endDate.', 400);
      }
      const diffDays =
        (Date.parse(parsed.endDate) - Date.parse(parsed.startDate)) / (1000 * 60 * 60 * 24);
      if (diffDays > 31) {
        throw new DatasetValidationError(
          'Archive range is capped at 31 days per collection request.',
          400,
        );
      }
    }

    const newSource: DataSourceConfig = {
      id: `src_${crypto.randomUUID().slice(0, 8)}`,
      name: parsed.name,
      provider: parsed.provider,
      locationLabel:
        parsed.locationLabel?.trim() ||
        `${parsed.latitude.toFixed(2)}, ${parsed.longitude.toFixed(2)}`,
      latitude: parsed.latitude,
      longitude: parsed.longitude,
      forecastDays:
        parsed.provider === 'open-meteo-archive' ? undefined : parsed.forecastDays ?? 3,
      startDate: parsed.provider === 'open-meteo-archive' ? parsed.startDate ?? '2025-07-01' : undefined,
      endDate: parsed.provider === 'open-meteo-archive' ? parsed.endDate ?? '2025-07-03' : undefined,
      variables,
      createdAt: new Date().toISOString(),
      endpointDisplay: endpointDisplayFor(parsed.provider),
      lastSuccessAt: null,
      lastAttemptAt: null,
      lastStatus: 'never_run',
      lastHttpStatus: null,
      lastResponseTimeMs: null,
      consecutiveFailures: 0,
      latestDatasetUpdatedAt: null,
      lastPayloadHash: null,
      lastAnalysisId: null,
      lastError: null,
      totalRuns: 0,
      successfulRuns: 0,
      recentRuns: [],
    };

    const sources = this.listSources();
    this.store.saveSources([...sources, newSource]);

    this.store.appendActivity({
      id: crypto.randomUUID(),
      timestamp: newSource.createdAt,
      category: 'source',
      title: `Configured source: ${newSource.name}`,
      detail: `${newSource.provider} · ${newSource.locationLabel}`,
      referenceId: newSource.id,
    });

    return newSource;
  }

  deleteSource(sourceId: string): void {
    assertSafeId(sourceId, 'sourceId');
    const sources = this.listSources();
    if (!sources.some((s) => s.id === sourceId)) {
      throw new DatasetValidationError(`Data source "${sourceId}" was not found.`, 404);
    }
    this.store.saveSources(sources.filter((s) => s.id !== sourceId));
  }

  async runCollection(
    sourceId: string,
    opts?: { forceReprocess?: boolean },
  ): Promise<{
    source: DataSourceConfig;
    run: SourceRunRecord;
    analysisId: string | null;
    unchanged: boolean;
  }> {
    assertSafeId(sourceId, 'sourceId');
    const sources = this.listSources();
    const idx = sources.findIndex((s) => s.id === sourceId);
    if (idx === -1) {
      throw new DatasetValidationError(`Data source "${sourceId}" was not found.`, 404);
    }

    const source = { ...sources[idx], recentRuns: [...sources[idx].recentRuns] };
    const attemptedAt = new Date().toISOString();
    const started = Date.now();
    source.lastAttemptAt = attemptedAt;
    source.totalRuns += 1;

    const recordFailure = (message: string, httpStatus: number | null) => {
      const elapsed = Math.max(1, Date.now() - started);
      source.lastStatus = 'error';
      source.lastHttpStatus = httpStatus;
      source.lastResponseTimeMs = elapsed;
      source.consecutiveFailures += 1;
      source.lastError = message;

      const run: SourceRunRecord = {
        runId: crypto.randomUUID().slice(0, 8),
        attemptedAt,
        outcome: 'error',
        httpStatus,
        responseTimeMs: elapsed,
        rowsFetched: 0,
        analysisId: null,
        message,
      };
      source.recentRuns = [run, ...source.recentRuns].slice(0, 12);
      sources[idx] = source;
      this.store.saveSources(sources);

      this.store.appendActivity({
        id: crypto.randomUUID(),
        timestamp: attemptedAt,
        category: 'error',
        title: `Collection failed: ${source.name}`,
        detail: `${message} (${elapsed} ms · streak ${source.consecutiveFailures})`,
        referenceId: source.id,
      });

      return { source, run, analysisId: null, unchanged: false };
    };

    const targetUrl = buildProviderUrl(source);
    if (!targetUrl) {
      // Explicit diagnostic unavailable source for Section 14 testing
      await new Promise((r) => setTimeout(r, 120));
      return recordFailure(
        'Upstream diagnostic source returned HTTP 503 Service Unavailable (timeout / host unreachable test).',
        503,
      );
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);

    try {
      const response = await fetch(targetUrl, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'CloudWeave-Reliability-Platform/1.0',
        },
        redirect: 'error', // Block open-redirect SSRF pivots
        signal: controller.signal,
      });

      const elapsed = Math.max(1, Date.now() - started);

      if (!response.ok) {
        return recordFailure(
          `Open-Meteo returned HTTP ${response.status} ${response.statusText}.`,
          response.status,
        );
      }

      const rawText = await response.text();
      if (Buffer.byteLength(rawText, 'utf8') > MAX_API_RESPONSE_BYTES) {
        return recordFailure('Upstream response exceeded 5 MB safety limit.', response.status);
      }

      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        return recordFailure('Upstream API returned malformed JSON.', response.status);
      }

      const hourly = payload.hourly as Record<string, unknown[]> | undefined;
      if (!hourly || !Array.isArray(hourly.time) || hourly.time.length === 0) {
        return recordFailure(
          'Upstream response did not contain hourly time-series arrays.',
          response.status,
        );
      }

      const timestamps = hourly.time;
      const metricKeys = Object.keys(hourly).filter((k) => k !== 'time' && Array.isArray(hourly[k]));
      const rows: Array<Record<string, unknown>> = timestamps.map((ts, i) => {
        const rec: Record<string, unknown> = {
          timestamp: String(ts),
          location: source.locationLabel,
        };
        for (const key of metricKeys) {
          rec[key] = hourly[key][i] ?? null;
        }
        return rec;
      });

      const normalizedBuffer = Buffer.from(JSON.stringify(rows, null, 2), 'utf8');
      const payloadHash = crypto.createHash('sha256').update(normalizedBuffer).digest('hex');

      source.lastSuccessAt = attemptedAt;
      source.lastHttpStatus = response.status;
      source.lastResponseTimeMs = elapsed;
      source.consecutiveFailures = 0;
      source.lastError = null;
      source.successfulRuns += 1;

      // IMPORTANT (Req #9): An unchanged dataset is NOT treated as a failure!
      if (source.lastPayloadHash === payloadHash && !opts?.forceReprocess) {
        source.lastStatus = 'unchanged';
        const run: SourceRunRecord = {
          runId: crypto.randomUUID().slice(0, 8),
          attemptedAt,
          outcome: 'unchanged',
          httpStatus: response.status,
          responseTimeMs: elapsed,
          rowsFetched: rows.length,
          analysisId: source.lastAnalysisId,
          message: `Dataset unchanged since last collection (${rows.length} hourly records, identical SHA-256). Not counted as a failure.`,
        };
        source.recentRuns = [run, ...source.recentRuns].slice(0, 12);
        sources[idx] = source;
        this.store.saveSources(sources);

        this.store.appendActivity({
          id: crypto.randomUUID(),
          timestamp: attemptedAt,
          category: 'source',
          title: `Checked ${source.name} (unchanged)`,
          detail: `HTTP ${response.status} in ${elapsed} ms · ${rows.length} records match previous snapshot`,
          referenceId: source.lastAnalysisId,
        });

        return { source, run, analysisId: source.lastAnalysisId, unchanged: true };
      }

      // Process via the exact same unified processing engine used for manual uploads
      const slug = source.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');
      const dateStamp = attemptedAt.slice(0, 10);
      const result = this.datasetService.ingest({
        buffer: normalizedBuffer,
        originalFilename: `${slug}_${dateStamp}.json`,
        datasetName: `${source.name} (${dateStamp})`,
        format: 'json',
        sourceType: 'api',
        sourceId: source.id,
        sourceLabel: `${source.provider} · ${source.locationLabel}`,
        allowDuplicateHash: Boolean(opts?.forceReprocess),
      });

      source.lastStatus = 'healthy';
      source.lastPayloadHash = payloadHash;
      source.latestDatasetUpdatedAt = attemptedAt;
      source.lastAnalysisId = result.report.summary.analysisId;

      const run: SourceRunRecord = {
        runId: crypto.randomUUID().slice(0, 8),
        attemptedAt,
        outcome: 'ingested',
        httpStatus: response.status,
        responseTimeMs: elapsed,
        rowsFetched: rows.length,
        analysisId: result.report.summary.analysisId,
        message: `Ingested ${rows.length} hourly records · Quality score ${result.report.summary.qualityScore}/100.`,
      };
      source.recentRuns = [run, ...source.recentRuns].slice(0, 12);
      sources[idx] = source;
      this.store.saveSources(sources);

      return {
        source,
        run,
        analysisId: result.report.summary.analysisId,
        unchanged: false,
      };
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return recordFailure(`Request timed out after ${API_TIMEOUT_MS / 1000}s.`, null);
      }
      const msg = err instanceof Error ? err.message : 'Network error fetching external API.';
      return recordFailure(`Unable to reach upstream API: ${msg}`, null);
    } finally {
      clearTimeout(timer);
    }
  }
}
