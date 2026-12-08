import { z } from 'zod';

export type RecordClassification = 'valid' | 'review' | 'rejected';

export type ReliabilityTier = 'Excellent' | 'Good' | 'Needs attention' | 'Poor';

export type InferredColumnType =
  | 'integer'
  | 'float'
  | 'boolean'
  | 'date'
  | 'string'
  | 'mixed'
  | 'empty';

export const ScoringWeightsSchema = z.object({
  completeness: z.number().min(0).max(100).default(25),
  validity: z.number().min(0).max(100).default(30),
  uniqueness: z.number().min(0).max(100).default(20),
  schemaCompliance: z.number().min(0).max(100).default(15),
  anomalyStability: z.number().min(0).max(100).default(10),
});

export type ScoringWeights = z.infer<typeof ScoringWeightsSchema>;

export const NumericRangeRuleSchema = z.object({
  column: z.string().min(1).max(120),
  min: z.number().optional(),
  max: z.number().optional(),
});

export const ProcessingConfigSchema = z.object({
  requiredColumns: z.array(z.string().min(1).max(120)).max(50).default([]),
  numericRanges: z.array(NumericRangeRuleSchema).max(50).default([]),
  maxMissingRatioPerRow: z.number().min(0).max(1).default(0.5),
  rejectDuplicates: z.boolean().default(true),
  contamination: z.number().min(0.01).max(0.35).default(0.08),
  weights: ScoringWeightsSchema.default({
    completeness: 25,
    validity: 30,
    uniqueness: 20,
    schemaCompliance: 15,
    anomalyStability: 10,
  }),
});

export type ProcessingConfig = z.infer<typeof ProcessingConfigSchema>;

export interface ColumnProfile {
  name: string;
  inferredType: InferredColumnType;
  nonNullCount: number;
  missingCount: number;
  missingPct: number;
  uniqueCount: number;
  invalidTypeCount: number;
  sampleValues: string[];
  isIdentifier: boolean;
  identifierReason: string | null;
  eligibleForMl: boolean;
  mlExclusionReason: string | null;
  numericStats: {
    min: number;
    max: number;
    mean: number;
    std: number;
    median: number;
    q25: number;
    q75: number;
    p05: number;
    p95: number;
  } | null;
  topCategories: Array<{ value: string; count: number; pct: number }>;
}

export interface AnnotatedRecord {
  rowIndex: number; // 1-based original row index
  classification: RecordClassification;
  data: Record<string, unknown>;
  issues: string[];
  anomalyScore: number | null;
  isDuplicate: boolean;
  duplicateOfRow: number | null;
}

export interface FeatureDeviation {
  feature: string;
  value: number;
  mean: number;
  std: number;
  median: number;
  q25: number;
  q75: number;
  min: number;
  max: number;
  zScore: number;
  percentile: number;
  direction: 'high' | 'low' | 'typical';
  severity: 'extreme' | 'elevated' | 'mild';
  summary: string;
}

export interface FlaggedAnomaly {
  rowIndex: number;
  anomalyScore: number; // Isolation Forest s(x, n) in [0, 1]
  threshold: number;
  record: Record<string, unknown>;
  reasons: string[];
  deviations: FeatureDeviation[];
}

export interface AnomalyAnalysisResult {
  status: 'completed' | 'skipped';
  algorithm: string;
  skipReason: string | null;
  explanationMethod: string;
  modelDisclaimer: string;
  eligibleFeatures: string[];
  excludedFeatures: Array<{ name: string; reason: string }>;
  rowsEvaluated: number;
  contamination: number;
  scoreThreshold: number;
  flaggedCount: number;
  flaggedPct: number;
  scoreDistribution: Array<{ bucket: string; count: number; flaggedCount: number }>;
  rowScores: Array<{ rowIndex: number; score: number; flagged: boolean }>;
  flaggedRecords: FlaggedAnomaly[];
}

export interface DataReliabilityPassport {
  passportId: string;
  analysisId: string;
  datasetName: string;
  sourceType: 'upload' | 'api';
  sourceLabel: string;
  processedAt: string;
  contentHash: string;
  overallScore: number;
  classification: ReliabilityTier;
  metrics: {
    completenessPct: number;
    validityPct: number;
    uniquenessPct: number;
    schemaCompliancePct: number;
    anomalyPct: number;
    anomalyStabilityPct: number;
  };
  recordCounts: {
    totalRows: number;
    totalColumns: number;
    validRecords: number;
    reviewRequiredRecords: number;
    rejectedRecords: number;
    missingCells: number;
    duplicateRecords: number;
    invalidValueCount: number;
  };
  scoringFormula: {
    rawWeights: ScoringWeights;
    normalizedWeights: ScoringWeights;
    equation: string;
    contributions: {
      completeness: number;
      validity: number;
      uniqueness: number;
      schemaCompliance: number;
      anomalyStability: number;
    };
  };
  thresholds: {
    excellent: number;
    good: number;
    needsAttention: number;
  };
  disclaimer: string;
}

export interface DatasetBaseline {
  analysisId: string;
  datasetName: string;
  sourceType: 'upload' | 'api';
  sourceLabel: string;
  createdAt: string;
  rowCount: number;
  columns: Array<{ name: string; inferredType: InferredColumnType }>;
  schemaSignature: string;
  numericFeatures: Record<
    string,
    {
      count: number;
      mean: number;
      std: number;
      min: number;
      max: number;
      median: number;
      q25: number;
      q75: number;
      binEdges: number[];
      binCounts: number[];
      valuesSample: number[]; // capped sorted sample for KS test
    }
  >;
  categoricalFeatures: Record<
    string,
    {
      total: number;
      counts: Record<string, number>;
    }
  >;
}

export type DriftSeverity = 'stable' | 'moderate' | 'significant';

export interface NumericDriftFeature {
  feature: string;
  kind: 'numeric';
  psi: number;
  ksStatistic: number;
  meanShift: number;
  meanShiftPct: number | null;
  standardizedShift: number;
  severity: DriftSeverity;
  baseline: { mean: number; std: number; median: number; min: number; max: number; count: number };
  current: { mean: number; std: number; median: number; min: number; max: number; count: number };
  histogram: Array<{
    binLabel: string;
    baselinePct: number;
    currentPct: number;
    baselineCount: number;
    currentCount: number;
  }>;
  summary: string;
}

export interface CategoricalDriftFeature {
  feature: string;
  kind: 'categorical';
  psi: number;
  tvd: number;
  severity: DriftSeverity;
  newCategories: string[];
  missingCategories: string[];
  distribution: Array<{
    category: string;
    baselinePct: number;
    currentPct: number;
  }>;
  summary: string;
}

export interface DriftComparisonResult {
  status: 'completed' | 'insufficient_history';
  message: string;
  disclaimer: string;
  currentAnalysisId: string;
  currentDatasetName: string;
  currentCreatedAt: string;
  baselineAnalysisId: string | null;
  baselineDatasetName: string | null;
  baselineCreatedAt: string | null;
  schemaOverlapPct: number;
  sharedColumns: string[];
  addedColumns: string[];
  removedColumns: string[];
  overallSeverity: DriftSeverity | null;
  maxPsi: number | null;
  meanPsi: number | null;
  driftedFeatureCount: number;
  totalComparedFeatures: number;
  numericFeatures: NumericDriftFeature[];
  categoricalFeatures: CategoricalDriftFeature[];
  availableBaselines: Array<{
    analysisId: string;
    datasetName: string;
    createdAt: string;
    rowCount: number;
    schemaOverlapPct: number;
  }>;
}

export interface DatasetSummary {
  analysisId: string;
  datasetName: string;
  originalFilename: string;
  fileFormat: 'csv' | 'json';
  fileSizeBytes: number;
  contentHash: string;
  duplicateOfAnalysisId: string | null;
  sourceType: 'upload' | 'api';
  sourceId: string | null;
  sourceLabel: string;
  processedAt: string;
  processingDurationMs: number;
  totalRows: number;
  totalColumns: number;
  validCount: number;
  reviewCount: number;
  rejectedCount: number;
  missingCells: number;
  duplicateCount: number;
  invalidValueCount: number;
  anomalyCount: number;
  anomalyStatus: 'completed' | 'skipped';
  qualityScore: number;
  classification: ReliabilityTier;
  schemaSignature: string;
  rawStoredFilename: string;
}

export interface FullAnalysisReport {
  summary: DatasetSummary;
  config: ProcessingConfig;
  columns: ColumnProfile[];
  passport: DataReliabilityPassport;
  anomalies: AnomalyAnalysisResult;
  validationNotes: string[];
  storageArtifacts: {
    raw: string;
    validJson: string;
    validCsv: string;
    reviewJson: string;
    reviewCsv: string;
    rejectedJson: string;
    rejectedCsv: string;
    reportJson: string;
    passportJson: string;
    baselineJson: string;
  };
}

export const SourceProviderSchema = z.enum([
  'open-meteo-forecast',
  'open-meteo-air-quality',
  'open-meteo-archive',
  'diagnostic-unavailable',
]);

export type SourceProvider = z.infer<typeof SourceProviderSchema>;

export const CreateSourceSchema = z.object({
  name: z.string().trim().min(2).max(80),
  provider: SourceProviderSchema,
  latitude: z.number().min(-90).max(90).default(37.7749),
  longitude: z.number().min(-180).max(180).default(-122.4194),
  forecastDays: z.number().int().min(1).max(14).optional(),
  startDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  endDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  variables: z.array(z.string().min(1).max(50)).min(1).max(10).optional(),
  locationLabel: z.string().trim().max(80).optional(),
});

export type CreateSourceInput = z.infer<typeof CreateSourceSchema>;

export interface SourceRunRecord {
  runId: string;
  attemptedAt: string;
  outcome: 'ingested' | 'unchanged' | 'error';
  httpStatus: number | null;
  responseTimeMs: number;
  rowsFetched: number;
  analysisId: string | null;
  message: string;
}

export interface DataSourceConfig {
  id: string;
  name: string;
  provider: SourceProvider;
  locationLabel: string;
  latitude: number;
  longitude: number;
  forecastDays?: number;
  startDate?: string;
  endDate?: string;
  variables: string[];
  createdAt: string;
  endpointDisplay: string;
  lastSuccessAt: string | null;
  lastAttemptAt: string | null;
  lastStatus: 'healthy' | 'unchanged' | 'error' | 'never_run';
  lastHttpStatus: number | null;
  lastResponseTimeMs: number | null;
  consecutiveFailures: number;
  latestDatasetUpdatedAt: string | null;
  lastPayloadHash: string | null;
  lastAnalysisId: string | null;
  lastError: string | null;
  totalRuns: number;
  successfulRuns: number;
  recentRuns: SourceRunRecord[];
}

export const SimulationScenarioSchema = z.enum([
  'success',
  'temporary_failure',
  'multiple_failures',
  'dlq_routed',
  'retry_recovery',
]);

export type SimulationScenario = z.infer<typeof SimulationScenarioSchema>;

export const SimulatePipelineRequestSchema = z.object({
  scenario: SimulationScenarioSchema,
  datasetLabel: z.string().trim().min(1).max(100).default('weather_hourly_batch.csv'),
  maxRetries: z.number().int().min(1).max(5).default(3),
  baseBackoffMs: z.number().int().min(100).max(5000).default(500),
  failureReason: z.string().trim().max(180).optional(),
});

export type SimulatePipelineRequest = z.infer<typeof SimulatePipelineRequestSchema>;

export interface PipelineAttempt {
  attemptNumber: number;
  phase: 'initial' | 'retry' | 'dlq_replay';
  timestamp: string;
  status: 'succeeded' | 'failed';
  durationMs: number;
  backoffBeforeMs: number;
  errorCode: string | null;
  errorMessage: string | null;
}

export interface PipelineJobRecord {
  jobId: string;
  isSimulation: boolean;
  executionMode: string;
  scenario: SimulationScenario;
  datasetLabel: string;
  createdAt: string;
  updatedAt: string;
  maxRetries: number;
  baseBackoffMs: number;
  attemptCount: number;
  currentStatus: 'completed' | 'failed' | 'dlq' | 'recovered';
  failureReason: string | null;
  inDeadLetterQueue: boolean;
  recoveryStatus: 'not_needed' | 'auto_recovered' | 'pending_replay' | 'replayed_and_recovered';
  attempts: PipelineAttempt[];
}

export interface ActivityEvent {
  id: string;
  timestamp: string;
  category: 'upload' | 'source' | 'anomaly' | 'drift' | 'pipeline' | 'error';
  title: string;
  detail: string;
  referenceId: string | null;
}

export interface DashboardOverview {
  hasData: boolean;
  runtimeMode: 'local';
  metrics: {
    totalDatasets: number;
    totalRecordsAnalyzed: number;
    avgQualityScore: number | null;
    totalAnomaliesDetected: number;
    failedProcessingJobs: number;
    activeDataSources: number;
    dlqJobsCount: number;
    totalValidRecords: number;
    totalReviewRecords: number;
    totalRejectedRecords: number;
  };
  qualityTrend: Array<{
    analysisId: string;
    label: string;
    datasetName: string;
    processedAt: string;
    qualityScore: number;
    completenessPct: number;
    validityPct: number;
  }>;
  anomalyTrend: Array<{
    analysisId: string;
    label: string;
    datasetName: string;
    processedAt: string;
    anomalies: number;
    rejected: number;
    totalRows: number;
  }>;
  latestAnalyses: DatasetSummary[];
  pipelineStatus: {
    totalJobs: number;
    completed: number;
    recovered: number;
    inDlq: number;
    failed: number;
    lastJobAt: string | null;
  };
  recentActivity: ActivityEvent[];
}
