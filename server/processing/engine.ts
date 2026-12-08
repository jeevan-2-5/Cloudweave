import crypto from 'node:crypto';
import { parse as parseCsv } from 'csv-parse/sync';
import type {
  AnnotatedRecord,
  ColumnProfile,
  DataReliabilityPassport,
  DatasetBaseline,
  DatasetSummary,
  FullAnalysisReport,
  InferredColumnType,
  ProcessingConfig,
  ReliabilityTier,
  ScoringWeights,
} from '../models/types.js';
import { ProcessingConfigSchema } from '../models/types.js';
import { runExplainableIsolationForest, toFiniteNumber } from './isolationForest.js';
import { buildDatasetBaseline, computeSchemaSignature } from './driftEngine.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MISSING_STRING_RE = /^(na|n\/a|null|nan|none|undefined|-)$/i;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const BOOLEAN_RE = /^(true|false|yes|no)$/i;
const IDENTIFIER_NAME_RE =
  /^(id|uuid|guid|pk|sk|key|index|row_id|record_id|seq|sequence|serial|code|hash|token|phone|zip|postal|ssn|email)$/i;
const IDENTIFIER_SUFFIX_RE = /(_id|_uuid|_guid|_key|_hash|_code|Id|Uuid|Key)$/;

export class DatasetValidationError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'DatasetValidationError';
    this.statusCode = statusCode;
  }
}

function roundTo(val: number, decimals = 2): number {
  const factor = Math.pow(10, decimals);
  return Math.round(val * factor) / factor;
}

export function isMissingValue(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === 'number') return !Number.isFinite(value);
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' || MISSING_STRING_RE.test(trimmed);
  }
  return false;
}

function sanitizeRecord(raw: Record<string, unknown>, columns: string[]): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const col of columns) {
    if (FORBIDDEN_KEYS.has(col)) continue;
    const val = raw[col];
    if (val === undefined) {
      clean[col] = null;
    } else if (typeof val === 'string') {
      const trimmed = val.trim();
      clean[col] = trimmed === '' ? null : trimmed;
    } else if (typeof val === 'object' && val !== null) {
      clean[col] = JSON.stringify(val);
    } else {
      clean[col] = val;
    }
  }
  return clean;
}

export function parseDatasetBuffer(
  buffer: Buffer,
  format: 'csv' | 'json',
): { rows: Array<Record<string, unknown>>; columns: string[]; notes: string[] } {
  if (!buffer || buffer.length === 0) {
    throw new DatasetValidationError('The uploaded file is empty.');
  }

  // Guard against binary files disguised as CSV/JSON
  const sampleLen = Math.min(buffer.length, 4096);
  for (let i = 0; i < sampleLen; i++) {
    if (buffer[i] === 0) {
      throw new DatasetValidationError(
        'Binary content detected. Please upload a valid UTF-8 CSV or JSON text dataset.',
      );
    }
  }

  const text = buffer.toString('utf8').replace(/^\uFEFF/, '').trim();
  if (!text) {
    throw new DatasetValidationError('The uploaded file contains only whitespace.');
  }

  const notes: string[] = [];

  if (format === 'csv') {
    let parsed: Array<Record<string, unknown>>;
    try {
      parsed = parseCsv(text, {
        columns: (headers: string[]) => {
          const seen = new Map<string, number>();
          return headers.map((rawHeader, idx) => {
            const base = rawHeader.trim() || `column_${idx + 1}`;
            const safeBase = FORBIDDEN_KEYS.has(base) ? `col_${base}` : base;
            const count = seen.get(safeBase) || 0;
            seen.set(safeBase, count + 1);
            if (count > 0) {
              notes.push(`Renamed duplicate CSV column header "${safeBase}" to "${safeBase}_${count + 1}".`);
              return `${safeBase}_${count + 1}`;
            }
            return safeBase;
          });
        },
        skip_empty_lines: true,
        relax_column_count: true,
        trim: true,
      }) as Array<Record<string, unknown>>;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to parse CSV structure.';
      throw new DatasetValidationError(`Malformed CSV file: ${message}`);
    }

    if (!Array.isArray(parsed) || parsed.length === 0) {
      throw new DatasetValidationError(
        'The CSV file contains no data records (empty or header-only).',
      );
    }

    const colSet = new Set<string>();
    for (const row of parsed) {
      for (const k of Object.keys(row)) {
        if (!FORBIDDEN_KEYS.has(k)) colSet.add(k);
      }
    }
    const columns = Array.from(colSet);
    if (columns.length === 0) {
      throw new DatasetValidationError('The CSV file has no readable columns.');
    }

    const rows = parsed.map((row) => sanitizeRecord(row, columns));
    return { rows, columns, notes };
  }

  // JSON parsing
  let jsonValue: unknown;
  try {
    jsonValue = JSON.parse(text);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid JSON syntax.';
    throw new DatasetValidationError(`Malformed JSON file: ${message}`);
  }

  let arrayRecords: unknown[] | null = null;
  if (Array.isArray(jsonValue)) {
    arrayRecords = jsonValue;
  } else if (jsonValue && typeof jsonValue === 'object') {
    const obj = jsonValue as Record<string, unknown>;
    const candidateKeys = ['data', 'records', 'rows', 'items', 'results', 'entries'];
    for (const key of candidateKeys) {
      if (Array.isArray(obj[key])) {
        arrayRecords = obj[key] as unknown[];
        notes.push(`Extracted record array from top-level "${key}" property.`);
        break;
      }
    }
    if (!arrayRecords) {
      // Fallback: first array-of-objects property
      for (const [k, v] of Object.entries(obj)) {
        if (Array.isArray(v) && v.length > 0 && typeof v[0] === 'object' && v[0] !== null) {
          arrayRecords = v;
          notes.push(`Extracted record array from top-level "${k}" property.`);
          break;
        }
      }
    }
  }

  if (!arrayRecords || arrayRecords.length === 0) {
    throw new DatasetValidationError(
      'JSON dataset must be a non-empty array of objects (or wrap one under data/records/items).',
    );
  }

  const objectRecords: Array<Record<string, unknown>> = [];
  let nonObjectCount = 0;
  for (const item of arrayRecords) {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      objectRecords.push(item as Record<string, unknown>);
    } else {
      nonObjectCount++;
    }
  }

  if (objectRecords.length === 0) {
    throw new DatasetValidationError('JSON array must contain object records, not primitives.');
  }
  if (nonObjectCount > 0) {
    notes.push(`Skipped ${nonObjectCount} non-object JSON elements while normalizing input.`);
  }

  const colSet = new Set<string>();
  for (const rec of objectRecords) {
    for (const k of Object.keys(rec)) {
      const trimmed = k.trim();
      if (trimmed && !FORBIDDEN_KEYS.has(trimmed)) colSet.add(trimmed);
    }
  }
  const columns = Array.from(colSet);
  if (columns.length === 0) {
    throw new DatasetValidationError('JSON objects contain no readable properties.');
  }

  const rows = objectRecords.map((rec) => {
    const normalized: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rec)) {
      const tk = k.trim();
      if (!FORBIDDEN_KEYS.has(tk)) normalized[tk] = v;
    }
    return sanitizeRecord(normalized, columns);
  });

  return { rows, columns, notes };
}

function classifySingleValue(val: unknown): 'integer' | 'float' | 'boolean' | 'date' | 'string' {
  if (typeof val === 'boolean') return 'boolean';
  if (typeof val === 'number') {
    return Number.isInteger(val) ? 'integer' : 'float';
  }
  const str = String(val).trim();
  if (BOOLEAN_RE.test(str)) return 'boolean';
  if (ISO_DATE_RE.test(str) && !Number.isNaN(Date.parse(str))) return 'date';
  const cleaned = str.replace(/,/g, '');
  if (/^[+-]?\d+$/.test(cleaned)) {
    const num = Number(cleaned);
    if (Number.isSafeInteger(num)) return 'integer';
  }
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(cleaned)) {
    const num = Number(cleaned);
    if (Number.isFinite(num)) return 'float';
  }
  return 'string';
}

function profileColumns(rows: Array<Record<string, unknown>>, columns: string[]): ColumnProfile[] {
  const totalRows = rows.length;

  return columns.map((name) => {
    let missingCount = 0;
    const typeCounts = { integer: 0, float: 0, boolean: 0, date: 0, string: 0 };
    const valueCounts = new Map<string, number>();
    const numericVals: number[] = [];
    const sampleValues: string[] = [];

    for (const row of rows) {
      const raw = row[name];
      if (isMissingValue(raw)) {
        missingCount++;
        continue;
      }
      const str = String(raw).trim();
      if (sampleValues.length < 4 && !sampleValues.includes(str)) {
        sampleValues.push(str.length > 40 ? `${str.slice(0, 37)}...` : str);
      }
      valueCounts.set(str, (valueCounts.get(str) || 0) + 1);

      const vt = classifySingleValue(raw);
      typeCounts[vt]++;
      if (vt === 'integer' || vt === 'float') {
        const num = toFiniteNumber(raw);
        if (num !== null) numericVals.push(num);
      }
    }

    const nonNullCount = totalRows - missingCount;
    const missingPct = totalRows > 0 ? roundTo((missingCount / totalRows) * 100, 2) : 0;
    const uniqueCount = valueCounts.size;

    let inferredType: InferredColumnType = 'empty';
    let invalidTypeCount = 0;

    if (nonNullCount > 0) {
      const numericTotal = typeCounts.integer + typeCounts.float;
      if (numericTotal / nonNullCount >= 0.85) {
        inferredType = typeCounts.float > 0 ? 'float' : 'integer';
        invalidTypeCount = nonNullCount - numericTotal;
      } else if (typeCounts.boolean / nonNullCount >= 0.85) {
        inferredType = 'boolean';
        invalidTypeCount = nonNullCount - typeCounts.boolean;
      } else if (typeCounts.date / nonNullCount >= 0.85) {
        inferredType = 'date';
        invalidTypeCount = nonNullCount - typeCounts.date;
      } else if (typeCounts.string / nonNullCount >= 0.7) {
        inferredType = 'string';
        invalidTypeCount = 0;
      } else {
        inferredType = 'mixed';
        const dominant = Math.max(
          numericTotal,
          typeCounts.boolean,
          typeCounts.date,
          typeCounts.string,
        );
        invalidTypeCount = nonNullCount - dominant;
      }
    }

    // Compute numeric summary stats
    let numericStats: ColumnProfile['numericStats'] = null;
    if ((inferredType === 'integer' || inferredType === 'float') && numericVals.length > 0) {
      const sorted = [...numericVals].sort((a, b) => a - b);
      const n = sorted.length;
      const mean = sorted.reduce((acc, v) => acc + v, 0) / n;
      const variance = sorted.reduce((acc, v) => acc + (v - mean) ** 2, 0) / n;
      const std = Math.sqrt(variance);
      const q = (p: number) => {
        const idx = (n - 1) * p;
        const lo = Math.floor(idx);
        const hi = Math.ceil(idx);
        return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
      };
      numericStats = {
        min: roundTo(sorted[0], 4),
        max: roundTo(sorted[n - 1], 4),
        mean: roundTo(mean, 4),
        std: roundTo(std, 4),
        median: roundTo(q(0.5), 4),
        q25: roundTo(q(0.25), 4),
        q75: roundTo(q(0.75), 4),
        p05: roundTo(q(0.05), 4),
        p95: roundTo(q(0.95), 4),
      };
    }

    // Identifier detection heuristic
    let isIdentifier = false;
    let identifierReason: string | null = null;
    const trimmedName = name.trim();

    if (IDENTIFIER_NAME_RE.test(trimmedName) || IDENTIFIER_SUFFIX_RE.test(trimmedName)) {
      isIdentifier = true;
      identifierReason = `Column name "${name}" matches identifier naming pattern.`;
    } else if (
      inferredType === 'integer' &&
      nonNullCount >= 8 &&
      uniqueCount === nonNullCount &&
      numericVals.length === nonNullCount
    ) {
      // Check if strictly monotonic sequential (+1 step)
      let sequential = true;
      for (let i = 1; i < numericVals.length; i++) {
        if (numericVals[i] - numericVals[i - 1] !== 1) {
          sequential = false;
          break;
        }
      }
      if (sequential) {
        isIdentifier = true;
        identifierReason = '100% unique sequential integer series (auto-increment identifier).';
      }
    }

    // ML eligibility
    let eligibleForMl = false;
    let mlExclusionReason: string | null = null;
    if (isIdentifier) {
      mlExclusionReason = identifierReason || 'Excluded identifier column.';
    } else if (inferredType !== 'integer' && inferredType !== 'float') {
      mlExclusionReason = `Non-numeric column (${inferredType}).`;
    } else if (!numericStats || numericStats.max === numericStats.min) {
      mlExclusionReason = 'Zero variance (all observed numeric values are identical).';
    } else if (missingPct > 50) {
      mlExclusionReason = `Excessive missingness (${missingPct}% missing).`;
    } else {
      eligibleForMl = true;
    }

    const topCategories = Array.from(valueCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([value, count]) => ({
        value: value.length > 36 ? `${value.slice(0, 33)}...` : value,
        count,
        pct: nonNullCount > 0 ? roundTo((count / nonNullCount) * 100, 1) : 0,
      }));

    return {
      name,
      inferredType,
      nonNullCount,
      missingCount,
      missingPct,
      uniqueCount,
      invalidTypeCount,
      sampleValues,
      isIdentifier,
      identifierReason,
      eligibleForMl,
      mlExclusionReason,
      numericStats,
      topCategories,
    };
  });
}

function normalizeWeights(weights: ScoringWeights): ScoringWeights {
  const sum =
    weights.completeness +
    weights.validity +
    weights.uniqueness +
    weights.schemaCompliance +
    weights.anomalyStability;

  if (sum <= 0) {
    return {
      completeness: 0.25,
      validity: 0.3,
      uniqueness: 0.2,
      schemaCompliance: 0.15,
      anomalyStability: 0.1,
    };
  }
  return {
    completeness: weights.completeness / sum,
    validity: weights.validity / sum,
    uniqueness: weights.uniqueness / sum,
    schemaCompliance: weights.schemaCompliance / sum,
    anomalyStability: weights.anomalyStability / sum,
  };
}

export function classifyReliability(score: number): ReliabilityTier {
  if (score >= 90) return 'Excellent';
  if (score >= 75) return 'Good';
  if (score >= 55) return 'Needs attention';
  return 'Poor';
}

export function computePassportScore(
  metrics: {
    completenessPct: number;
    validityPct: number;
    uniquenessPct: number;
    schemaCompliancePct: number;
    anomalyStabilityPct: number;
  },
  rawWeights: ScoringWeights,
): {
  overallScore: number;
  classification: ReliabilityTier;
  normalizedWeights: ScoringWeights;
  contributions: ScoringWeights;
  equation: string;
} {
  const nw = normalizeWeights(rawWeights);
  const contributions: ScoringWeights = {
    completeness: roundTo(nw.completeness * metrics.completenessPct, 2),
    validity: roundTo(nw.validity * metrics.validityPct, 2),
    uniqueness: roundTo(nw.uniqueness * metrics.uniquenessPct, 2),
    schemaCompliance: roundTo(nw.schemaCompliance * metrics.schemaCompliancePct, 2),
    anomalyStability: roundTo(nw.anomalyStability * metrics.anomalyStabilityPct, 2),
  };

  const rawTotal =
    nw.completeness * metrics.completenessPct +
    nw.validity * metrics.validityPct +
    nw.uniqueness * metrics.uniquenessPct +
    nw.schemaCompliance * metrics.schemaCompliancePct +
    nw.anomalyStability * metrics.anomalyStabilityPct;

  const overallScore = roundTo(Math.max(0, Math.min(100, rawTotal)), 1);
  const classification = classifyReliability(overallScore);

  const equation = `(${nw.completeness.toFixed(2)} × ${metrics.completenessPct.toFixed(1)}%) + (${nw.validity.toFixed(2)} × ${metrics.validityPct.toFixed(1)}%) + (${nw.uniqueness.toFixed(2)} × ${metrics.uniquenessPct.toFixed(1)}%) + (${nw.schemaCompliance.toFixed(2)} × ${metrics.schemaCompliancePct.toFixed(1)}%) + (${nw.anomalyStability.toFixed(2)} × ${metrics.anomalyStabilityPct.toFixed(1)}%) = ${overallScore.toFixed(1)}`;

  return {
    overallScore,
    classification,
    normalizedWeights: {
      completeness: roundTo(nw.completeness * 100, 1),
      validity: roundTo(nw.validity * 100, 1),
      uniqueness: roundTo(nw.uniqueness * 100, 1),
      schemaCompliance: roundTo(nw.schemaCompliance * 100, 1),
      anomalyStability: roundTo(nw.anomalyStability * 100, 1),
    },
    contributions,
    equation,
  };
}

export interface EngineProcessInput {
  analysisId?: string;
  buffer: Buffer;
  originalFilename: string;
  datasetName?: string;
  format: 'csv' | 'json';
  sourceType: 'upload' | 'api';
  sourceId?: string | null;
  sourceLabel: string;
  rawStoredFilename: string;
  duplicateOfAnalysisId?: string | null;
  config?: Partial<ProcessingConfig>;
}

export interface EngineProcessOutput {
  report: FullAnalysisReport;
  baseline: DatasetBaseline;
  validRecords: AnnotatedRecord[];
  reviewRecords: AnnotatedRecord[];
  rejectedRecords: AnnotatedRecord[];
  allRecords: AnnotatedRecord[];
}

export function processDataset(input: EngineProcessInput): EngineProcessOutput {
  const startTime = Date.now();
  const analysisId = input.analysisId ?? crypto.randomUUID();
  const config = ProcessingConfigSchema.parse(input.config ?? {});
  const contentHash = crypto.createHash('sha256').update(input.buffer).digest('hex');

  const { rows, columns, notes } = parseDatasetBuffer(input.buffer, input.format);
  const totalRows = rows.length;
  const totalColumns = columns.length;

  const profiles = profileColumns(rows, columns);
  const profileMap = new Map(profiles.map((p) => [p.name, p]));

  // Verify required columns exist in schema
  const missingSchemaCols = config.requiredColumns.filter((req) => !profileMap.has(req));
  if (missingSchemaCols.length > 0) {
    notes.push(`Configured required column(s) absent from dataset: ${missingSchemaCols.join(', ')}.`);
  }

  // Row-level validation & duplicate tracking (never silently drop any row!)
  const seenHashes = new Map<string, number>();
  let duplicateCount = 0;
  let invalidValueCount = 0;
  let missingCells = 0;
  let schemaViolatingCells = 0;

  const annotated: AnnotatedRecord[] = [];
  const candidateForMl: Array<{ rowIndex: number; rawData: Record<string, unknown>; arrayPos: number }> = [];

  for (let i = 0; i < totalRows; i++) {
    const rowIndex = i + 1;
    const row = rows[i];
    const issues: string[] = [];
    let rowMissing = 0;

    // Canonical hash for exact duplicate detection
    const canonical = JSON.stringify(
      columns.map((c) => {
        const v = row[c];
        return isMissingValue(v) ? null : String(v).trim();
      }),
    );
    const firstSeenRow = seenHashes.get(canonical);
    let isDuplicate = false;
    let duplicateOfRow: number | null = null;
    if (firstSeenRow !== undefined) {
      isDuplicate = true;
      duplicateOfRow = firstSeenRow;
      duplicateCount++;
      issues.push(`Exact duplicate of row #${firstSeenRow}.`);
    } else {
      seenHashes.set(canonical, rowIndex);
    }

    // Per-column checks
    for (const col of columns) {
      const profile = profileMap.get(col)!;
      const val = row[col];

      if (isMissingValue(val)) {
        rowMissing++;
        missingCells++;
        if (config.requiredColumns.includes(col)) {
          invalidValueCount++;
          issues.push(`Missing required column "${col}".`);
        }
        continue;
      }

      // Data type conformity check for strongly typed columns
      const vt = classifySingleValue(val);
      if (
        (profile.inferredType === 'integer' || profile.inferredType === 'float') &&
        vt !== 'integer' &&
        vt !== 'float'
      ) {
        invalidValueCount++;
        schemaViolatingCells++;
        issues.push(`Invalid numeric value "${String(val)}" in column "${col}".`);
      } else if (profile.inferredType === 'boolean' && vt !== 'boolean') {
        invalidValueCount++;
        schemaViolatingCells++;
        issues.push(`Invalid boolean value "${String(val)}" in column "${col}".`);
      } else if (profile.inferredType === 'date' && vt !== 'date') {
        invalidValueCount++;
        schemaViolatingCells++;
        issues.push(`Invalid date value "${String(val)}" in column "${col}".`);
      }
    }

    // Configurable numeric range checks
    for (const rule of config.numericRanges) {
      if (!profileMap.has(rule.column)) continue;
      const val = row[rule.column];
      if (isMissingValue(val)) continue;
      const num = toFiniteNumber(val);
      if (num === null) continue;
      if (rule.min !== undefined && num < rule.min) {
        invalidValueCount++;
        issues.push(`"${rule.column}" (${num}) is below configured minimum (${rule.min}).`);
      }
      if (rule.max !== undefined && num > rule.max) {
        invalidValueCount++;
        issues.push(`"${rule.column}" (${num}) exceeds configured maximum (${rule.max}).`);
      }
    }

    // Excessive row missingness check
    const rowMissingRatio = totalColumns > 0 ? rowMissing / totalColumns : 0;
    if (rowMissingRatio > config.maxMissingRatioPerRow) {
      issues.push(
        `Row has ${rowMissing}/${totalColumns} missing fields (${roundTo(rowMissingRatio * 100, 0)}% exceeds ${roundTo(config.maxMissingRatioPerRow * 100, 0)}% threshold).`,
      );
    }

    // Decide preliminary classification before ML
    const hasHardRejection =
      (isDuplicate && config.rejectDuplicates) ||
      rowMissingRatio > config.maxMissingRatioPerRow ||
      issues.some(
        (msg) =>
          msg.startsWith('Missing required') ||
          msg.startsWith('Invalid ') ||
          msg.includes('configured minimum') ||
          msg.includes('configured maximum'),
      );

    // Note missing schema columns (report-level)
    const record: AnnotatedRecord = {
      rowIndex,
      classification: hasHardRejection ? 'rejected' : 'valid',
      data: row,
      issues,
      anomalyScore: null,
      isDuplicate,
      duplicateOfRow,
    };

    const arrayPos = annotated.length;
    annotated.push(record);

    if (!hasHardRejection) {
      candidateForMl.push({ rowIndex, rawData: row, arrayPos });
    }
  }

  // Run Isolation Forest anomaly detection gracefully (engine never crashes if ML is skipped)
  let anomalies;
  try {
    anomalies = runExplainableIsolationForest(
      candidateForMl.map((c) => ({ rowIndex: c.rowIndex, rawData: c.rawData })),
      profiles,
      config.contamination,
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unexpected ML error';
    notes.push(`Anomaly detection skipped due to runtime error: ${msg}`);
    anomalies = {
      status: 'skipped' as const,
      algorithm: 'Isolation Forest (100 trees, path-length scoring)',
      skipReason: `Anomaly engine error: ${msg}`,
      explanationMethod: 'Independent univariate statistical comparisons',
      modelDisclaimer: 'Processing completed without ML scoring.',
      eligibleFeatures: [],
      excludedFeatures: [],
      rowsEvaluated: 0,
      contamination: config.contamination,
      scoreThreshold: 0,
      flaggedCount: 0,
      flaggedPct: 0,
      scoreDistribution: [],
      rowScores: [],
      flaggedRecords: [],
    };
  }

  // Attach anomaly scores & classify flagged records strictly as REVIEW REQUIRED (never rejected!)
  if (anomalies.status === 'completed') {
    const scoreByRow = new Map(anomalies.rowScores.map((s) => [s.rowIndex, s]));
    const flaggedByRow = new Map(anomalies.flaggedRecords.map((f) => [f.rowIndex, f]));
    for (const c of candidateForMl) {
      const rec = annotated[c.arrayPos];
      const rs = scoreByRow.get(c.rowIndex);
      if (rs) {
        rec.anomalyScore = rs.score;
        if (rs.flagged) {
          rec.classification = 'review';
          const detail = flaggedByRow.get(c.rowIndex);
          rec.issues.push(
            `Flagged for review by Isolation Forest (anomaly score ${rs.score.toFixed(3)} ≥ ${anomalies.scoreThreshold.toFixed(3)}).`,
          );
          if (detail && detail.reasons.length > 0) {
            rec.issues.push(detail.reasons[0]);
          }
        }
      }
    }
  }

  // Also flag non-rejected duplicate rows (if rejectDuplicates === false) as review
  if (!config.rejectDuplicates) {
    for (const rec of annotated) {
      if (rec.isDuplicate && rec.classification === 'valid') {
        rec.classification = 'review';
      }
    }
  }

  const validRecords = annotated.filter((r) => r.classification === 'valid');
  const reviewRecords = annotated.filter((r) => r.classification === 'review');
  const rejectedRecords = annotated.filter((r) => r.classification === 'rejected');

  // Quality Metrics (all genuinely calculated from actual data)
  const totalCells = Math.max(1, totalRows * totalColumns);
  const completenessPct = roundTo(((totalCells - missingCells) / totalCells) * 100, 2);
  const validityPct = roundTo(
    ((totalRows - rejectedRecords.filter((r) => !r.isDuplicate || r.issues.length > 1).length) /
      Math.max(1, totalRows)) *
      100,
    2,
  );
  const uniquenessPct = roundTo(((totalRows - duplicateCount) / Math.max(1, totalRows)) * 100, 2);

  // Schema compliance considers missing required columns + type-mismatch cells across non-null cells
  const nonNullTotal = Math.max(1, totalCells - missingCells);
  const cellTypeCompliance = (nonNullTotal - schemaViolatingCells) / nonNullTotal;
  const reqColCompliance =
    config.requiredColumns.length > 0
      ? (config.requiredColumns.length - missingSchemaCols.length) / config.requiredColumns.length
      : 1;
  const schemaCompliancePct = roundTo(cellTypeCompliance * reqColCompliance * 100, 2);

  const anomalyPct =
    anomalies.status === 'completed'
      ? roundTo((anomalies.flaggedCount / Math.max(1, totalRows)) * 100, 2)
      : 0;
  // Anomaly stability score penalizes extreme anomaly prevalence proportionally (never drops below 0)
  const anomalyStabilityPct = roundTo(Math.max(0, 100 - anomalyPct * 1.5), 2);

  const scoreBreakdown = computePassportScore(
    {
      completenessPct,
      validityPct,
      uniquenessPct,
      schemaCompliancePct,
      anomalyStabilityPct,
    },
    config.weights,
  );

  const processedAt = new Date().toISOString();
  const processingDurationMs = Math.max(1, Date.now() - startTime);
  const datasetName =
    input.datasetName?.trim() || input.originalFilename.replace(/\.(csv|json)$/i, '');

  const summary: DatasetSummary = {
    analysisId,
    datasetName,
    originalFilename: input.originalFilename,
    fileFormat: input.format,
    fileSizeBytes: input.buffer.length,
    contentHash,
    duplicateOfAnalysisId: input.duplicateOfAnalysisId ?? null,
    sourceType: input.sourceType,
    sourceId: input.sourceId ?? null,
    sourceLabel: input.sourceLabel,
    processedAt,
    processingDurationMs,
    totalRows,
    totalColumns,
    validCount: validRecords.length,
    reviewCount: reviewRecords.length,
    rejectedCount: rejectedRecords.length,
    missingCells,
    duplicateCount,
    invalidValueCount,
    anomalyCount: anomalies.flaggedCount,
    anomalyStatus: anomalies.status,
    qualityScore: scoreBreakdown.overallScore,
    classification: scoreBreakdown.classification,
    schemaSignature: computeSchemaSignature(profiles),
    rawStoredFilename: input.rawStoredFilename,
  };

  const passport: DataReliabilityPassport = {
    passportId: `CW-${analysisId.slice(0, 8).toUpperCase()}`,
    analysisId,
    datasetName,
    sourceType: input.sourceType,
    sourceLabel: input.sourceLabel,
    processedAt,
    contentHash,
    overallScore: scoreBreakdown.overallScore,
    classification: scoreBreakdown.classification,
    metrics: {
      completenessPct,
      validityPct,
      uniquenessPct,
      schemaCompliancePct,
      anomalyPct,
      anomalyStabilityPct,
    },
    recordCounts: {
      totalRows,
      totalColumns,
      validRecords: validRecords.length,
      reviewRequiredRecords: reviewRecords.length,
      rejectedRecords: rejectedRecords.length,
      missingCells,
      duplicateRecords: duplicateCount,
      invalidValueCount,
    },
    scoringFormula: {
      rawWeights: config.weights,
      normalizedWeights: scoreBreakdown.normalizedWeights,
      equation: scoreBreakdown.equation,
      contributions: scoreBreakdown.contributions,
    },
    thresholds: {
      excellent: 90,
      good: 75,
      needsAttention: 55,
    },
    disclaimer:
      'This Data Reliability Passport is a statistical indicator derived from the configured validation checks and Isolation Forest scoring rules. It does not guarantee that underlying real-world facts are accurate or free from upstream measurement bias.',
  };

  // Build baseline strictly from non-rejected rows (or all rows if all rejected)
  const baselineRows =
    candidateForMl.length > 0 ? candidateForMl.map((c) => c.rawData) : rows;
  const baseline = buildDatasetBaseline(
    analysisId,
    datasetName,
    input.sourceType,
    input.sourceLabel,
    processedAt,
    baselineRows,
    profiles,
  );

  const report: FullAnalysisReport = {
    summary,
    config,
    columns: profiles,
    passport,
    anomalies,
    validationNotes: notes,
    storageArtifacts: {
      raw: `raw/${input.rawStoredFilename}`,
      validJson: `processed/${analysisId}_valid.json`,
      validCsv: `processed/${analysisId}_valid.csv`,
      reviewJson: `processed/${analysisId}_review.json`,
      reviewCsv: `processed/${analysisId}_review.csv`,
      rejectedJson: `rejected/${analysisId}_rejected.json`,
      rejectedCsv: `rejected/${analysisId}_rejected.csv`,
      reportJson: `reports/${analysisId}_report.json`,
      passportJson: `reports/${analysisId}_passport.json`,
      baselineJson: `baselines/${analysisId}_baseline.json`,
    },
  };

  return {
    report,
    baseline,
    validRecords,
    reviewRecords,
    rejectedRecords,
    allRecords: annotated,
  };
}

/**
 * RFC-4180 CSV serializer preserving rowIndex, classification, anomalyScore, and issues.
 */
export function recordsToCsv(
  records: AnnotatedRecord[],
  columns: string[],
  includeMetadata = true,
): string {
  const escapeCell = (val: unknown): string => {
    if (val === null || val === undefined) return '';
    const str = String(val);
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const metaCols = includeMetadata
    ? ['_row_index', '_classification', '_anomaly_score', '_issues']
    : [];
  const header = [...metaCols, ...columns].map(escapeCell).join(',');

  const lines = records.map((rec) => {
    const metaVals = includeMetadata
      ? [
          rec.rowIndex,
          rec.classification,
          rec.anomalyScore !== null ? rec.anomalyScore.toFixed(4) : '',
          rec.issues.join(' | '),
        ]
      : [];
    const dataVals = columns.map((c) => rec.data[c]);
    return [...metaVals, ...dataVals].map(escapeCell).join(',');
  });

  return [header, ...lines].join('\r\n');
}
