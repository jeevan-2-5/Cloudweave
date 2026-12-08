export type PageId =
  | 'overview'
  | 'ingestion'
  | 'analysis'
  | 'passport'
  | 'anomalies'
  | 'drift'
  | 'sources'
  | 'simulator';

export type RecordClassification = 'valid' | 'review' | 'rejected';
export type ReliabilityTier = 'Excellent' | 'Good' | 'Needs attention' | 'Poor';
export type DriftSeverity = 'stable' | 'moderate' | 'significant';

export interface ScoringWeights {
  completeness: number;
  validity: number;
  uniqueness: number;
  schemaCompliance: number;
  anomalyStability: number;
}

export interface NumericRangeRule {
  column: string;
  min?: number;
  max?: number;
}

export interface ProcessingConfig {
  requiredColumns: string[];
  numericRanges: NumericRangeRule[];
  maxMissingRatioPerRow: number;
  rejectDuplicates: boolean;
  contamination: number;
  weights: ScoringWeights;
}

export interface ColumnProfile {
  name: string;
  inferredType: 'integer' | 'float' | 'boolean' | 'date' | 'string' | 'mixed' | 'empty';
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
  rowIndex: number;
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
  anomalyScore: number;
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
    contributions: ScoringWeights;
  };
  thresholds: {
    excellent: number;
    good: number;
    needsAttention: number;
  };
  disclaimer: string;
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
  storageArtifacts: Record<string, string>;
}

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

export type SourceProvider =
  | 'open-meteo-forecast'
  | 'open-meteo-air-quality'
  | 'open-meteo-archive'
  | 'diagnostic-unavailable';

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

export type SimulationScenario =
  | 'success'
  | 'temporary_failure'
  | 'multiple_failures'
  | 'dlq_routed'
  | 'retry_recovery';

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

export interface SampleDatasetMeta {
  key: string;
  label: string;
  description: string;
  filename: string;
  format: 'csv' | 'json';
}

export interface RecordsQueryResponse {
  totalFiltered: number;
  page: number;
  pageSize: number;
  totalPages: number;
  counts: { all: number; valid: number; review: number; rejected: number };
  records: AnnotatedRecord[];
}
