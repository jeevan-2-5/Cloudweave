import type {
  AnomalyAnalysisResult,
  ColumnProfile,
  FeatureDeviation,
  FlaggedAnomaly,
} from '../models/types.js';

/**
 * Deterministic seeded PRNG (Mulberry32) so Isolation Forest splits are reproducible
 * across identical dataset uploads.
 */
function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Average path length of unsuccessful search in a Binary Search Tree of size n
 * (Liu, Ting & Zhou, 2008 — Isolation Forest paper eq. 1).
 */
function harmonicC(n: number): number {
  if (n <= 1) return 0;
  if (n === 2) return 1;
  const eulerMascheroni = 0.5772156649;
  return 2 * (Math.log(n - 1) + eulerMascheroni) - (2 * (n - 1)) / n;
}

interface IsolationNode {
  isLeaf: boolean;
  size: number;
  featureIndex?: number;
  splitValue?: number;
  left?: IsolationNode;
  right?: IsolationNode;
}

function buildIsolationTree(
  rows: number[][],
  indices: number[],
  depth: number,
  heightLimit: number,
  numFeatures: number,
  rng: () => number,
): IsolationNode {
  const n = indices.length;
  if (depth >= heightLimit || n <= 1) {
    return { isLeaf: true, size: n };
  }

  // Try random features up to numFeatures * 2 to find one with non-zero variance in this subset
  let chosenFeature = -1;
  let minVal = Infinity;
  let maxVal = -Infinity;

  const featureOrder = Array.from({ length: numFeatures }, (_, i) => i);
  for (let i = featureOrder.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [featureOrder[i], featureOrder[j]] = [featureOrder[j], featureOrder[i]];
  }

  for (const f of featureOrder) {
    let fMin = Infinity;
    let fMax = -Infinity;
    for (const idx of indices) {
      const v = rows[idx][f];
      if (v < fMin) fMin = v;
      if (v > fMax) fMax = v;
    }
    if (fMax > fMin) {
      chosenFeature = f;
      minVal = fMin;
      maxVal = fMax;
      break;
    }
  }

  if (chosenFeature === -1) {
    return { isLeaf: true, size: n };
  }

  const splitValue = minVal + rng() * (maxVal - minVal);
  const leftIdx: number[] = [];
  const rightIdx: number[] = [];

  for (const idx of indices) {
    if (rows[idx][chosenFeature] < splitValue) {
      leftIdx.push(idx);
    } else {
      rightIdx.push(idx);
    }
  }

  if (leftIdx.length === 0 || rightIdx.length === 0) {
    return { isLeaf: true, size: n };
  }

  return {
    isLeaf: false,
    size: n,
    featureIndex: chosenFeature,
    splitValue,
    left: buildIsolationTree(rows, leftIdx, depth + 1, heightLimit, numFeatures, rng),
    right: buildIsolationTree(rows, rightIdx, depth + 1, heightLimit, numFeatures, rng),
  };
}

function pathLength(point: number[], node: IsolationNode, currentDepth: number): number {
  if (node.isLeaf || node.featureIndex === undefined || node.splitValue === undefined) {
    return currentDepth + harmonicC(node.size);
  }
  if (point[node.featureIndex] < node.splitValue) {
    return node.left ? pathLength(point, node.left, currentDepth + 1) : currentDepth;
  }
  return node.right ? pathLength(point, node.right, currentDepth + 1) : currentDepth;
}

function roundTo(val: number, decimals = 4): number {
  const factor = Math.pow(10, decimals);
  return Math.round(val * factor) / factor;
}

function formatNum(val: number): string {
  if (Math.abs(val) >= 1000) return val.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (Number.isInteger(val)) return String(val);
  return val.toFixed(2);
}

function computePercentile(sortedValues: number[], target: number): number {
  if (sortedValues.length === 0) return 50;
  let lessOrEq = 0;
  for (const v of sortedValues) {
    if (v <= target) lessOrEq++;
    else break;
  }
  return roundTo((lessOrEq / sortedValues.length) * 100, 1);
}

export interface EvaluableRow {
  rowIndex: number;
  rawData: Record<string, unknown>;
}

const MIN_ROWS_FOR_ML = 12;

export function runExplainableIsolationForest(
  rows: EvaluableRow[],
  columnProfiles: ColumnProfile[],
  contamination: number,
  options?: { nEstimators?: number; seed?: number },
): AnomalyAnalysisResult {
  const eligibleColumns = columnProfiles.filter((c) => c.eligibleForMl && c.numericStats !== null);
  const excludedFeatures = columnProfiles
    .filter((c) => !c.eligibleForMl)
    .map((c) => ({
      name: c.name,
      reason: c.mlExclusionReason || 'Non-numeric column',
    }));

  const baseMeta = {
    algorithm: 'Isolation Forest (100 trees, path-length scoring)',
    explanationMethod:
      'Independent univariate distribution comparisons (z-score, IQR fences, median, and empirical percentile)',
    modelDisclaimer:
      'Isolation Forest assigns anomaly scores from random partition depth and does not natively output feature-level causes. The explanations below are computed separately using transparent statistical comparisons. Flagged rows require human review and are not automatically rejected.',
    eligibleFeatures: eligibleColumns.map((c) => c.name),
    excludedFeatures,
    rowsEvaluated: rows.length,
    contamination,
  };

  if (eligibleColumns.length === 0) {
    return {
      ...baseMeta,
      status: 'skipped',
      skipReason:
        'No eligible non-identifier numeric columns with variance were found for Isolation Forest.',
      scoreThreshold: 0,
      flaggedCount: 0,
      flaggedPct: 0,
      scoreDistribution: [],
      rowScores: [],
      flaggedRecords: [],
    };
  }

  if (rows.length < MIN_ROWS_FOR_ML) {
    return {
      ...baseMeta,
      status: 'skipped',
      skipReason: `At least ${MIN_ROWS_FOR_ML} non-rejected records are required for reliable Isolation Forest scoring (received ${rows.length}).`,
      scoreThreshold: 0,
      flaggedCount: 0,
      flaggedPct: 0,
      scoreDistribution: [],
      rowScores: [],
      flaggedRecords: [],
    };
  }

  // Extract raw numeric matrix & compute medians for missing-value imputation (without mutating source data)
  const numFeatures = eligibleColumns.length;
  const featureSorted: number[][] = Array.from({ length: numFeatures }, () => []);
  const rawMatrix: Array<Array<number | null>> = [];

  for (const row of rows) {
    const vec: Array<number | null> = [];
    for (let f = 0; f < numFeatures; f++) {
      const colName = eligibleColumns[f].name;
      const parsed = toFiniteNumber(row.rawData[colName]);
      vec.push(parsed);
      if (parsed !== null) {
        featureSorted[f].push(parsed);
      }
    }
    rawMatrix.push(vec);
  }

  const featureStats = eligibleColumns.map((col, f) => {
    const sorted = featureSorted[f].sort((a, b) => a - b);
    const n = sorted.length;
    if (n === 0) {
      return {
        name: col.name,
        sorted: [0],
        median: 0,
        mean: 0,
        std: 0,
        q25: 0,
        q75: 0,
        min: 0,
        max: 0,
      };
    }
    const mean = sorted.reduce((acc, v) => acc + v, 0) / n;
    const variance = sorted.reduce((acc, v) => acc + (v - mean) ** 2, 0) / n;
    const std = Math.sqrt(variance);
    const quantile = (p: number) => {
      const idx = (n - 1) * p;
      const lo = Math.floor(idx);
      const hi = Math.ceil(idx);
      return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
    };
    return {
      name: col.name,
      sorted,
      median: quantile(0.5),
      mean,
      std,
      q25: quantile(0.25),
      q75: quantile(0.75),
      min: sorted[0],
      max: sorted[n - 1],
    };
  });

  // Check if all features became constant among evaluated (non-rejected) rows
  const hasVariance = featureStats.some((s) => s.max > s.min);
  if (!hasVariance) {
    return {
      ...baseMeta,
      status: 'skipped',
      skipReason: 'All eligible numerical features are constant across non-rejected records.',
      scoreThreshold: 0,
      flaggedCount: 0,
      flaggedPct: 0,
      scoreDistribution: [],
      rowScores: [],
      flaggedRecords: [],
    };
  }

  // Median-impute + standardize only for tree stability (note: IF is scale-invariant per feature)
  const matrix: number[][] = rawMatrix.map((vec) =>
    vec.map((val, f) => (val === null ? featureStats[f].median : val)),
  );

  const nRows = matrix.length;
  const nEstimators = options?.nEstimators ?? 100;
  const maxSamples = Math.min(256, nRows);
  const heightLimit = Math.ceil(Math.log2(Math.max(2, maxSamples)));
  const rng = createRng(options?.seed ?? 42);

  const allIndices = Array.from({ length: nRows }, (_, i) => i);
  const trees: IsolationNode[] = [];

  for (let t = 0; t < nEstimators; t++) {
    let sampleIndices: number[];
    if (nRows <= maxSamples) {
      sampleIndices = [...allIndices];
    } else {
      // Partial Fisher-Yates sample without replacement
      const pool = [...allIndices];
      sampleIndices = [];
      for (let k = 0; k < maxSamples; k++) {
        const j = k + Math.floor(rng() * (pool.length - k));
        [pool[k], pool[j]] = [pool[j], pool[k]];
        sampleIndices.push(pool[k]);
      }
    }
    trees.push(buildIsolationTree(matrix, sampleIndices, 0, heightLimit, numFeatures, rng));
  }

  const cFactor = harmonicC(maxSamples);
  const scores: number[] = matrix.map((point) => {
    let totalDepth = 0;
    for (const tree of trees) {
      totalDepth += pathLength(point, tree, 0);
    }
    const avgDepth = totalDepth / nEstimators;
    const rawScore = cFactor > 0 ? Math.pow(2, -avgDepth / cFactor) : 0.5;
    return roundTo(rawScore, 4);
  });

  // Determine anomaly threshold via contamination quantile with a minimum sanity floor (0.58)
  // so completely uniform clean datasets don't get noisy false positives.
  const sortedScoresDesc = [...scores].sort((a, b) => b - a);
  const targetCount = Math.max(1, Math.floor(nRows * contamination));
  const quantileCutoff = sortedScoresDesc[Math.min(targetCount - 1, nRows - 1)];
  const threshold = roundTo(Math.max(0.58, quantileCutoff), 4);

  const rowScores: Array<{ rowIndex: number; score: number; flagged: boolean }> = [];
  const flaggedRecords: FlaggedAnomaly[] = [];

  for (let i = 0; i < nRows; i++) {
    const score = scores[i];
    // Flag when score meets threshold AND either exceeds strong IF score (0.62) or has notable univariate deviation
    const deviations: FeatureDeviation[] = [];
    for (let f = 0; f < numFeatures; f++) {
      const actual = rawMatrix[i][f];
      if (actual === null) continue;
      const st = featureStats[f];
      const z = st.std > 1e-9 ? (actual - st.mean) / st.std : 0;
      const iqr = st.q75 - st.q25;
      const upperFence = st.q75 + 1.5 * iqr;
      const lowerFence = st.q25 - 1.5 * iqr;
      const pct = computePercentile(st.sorted, actual);

      const absZ = Math.abs(z);
      const outsideIqr = iqr > 0 && (actual > upperFence || actual < lowerFence);

      let direction: 'high' | 'low' | 'typical' = 'typical';
      if (z > 0.75 || (iqr > 0 && actual > upperFence)) direction = 'high';
      else if (z < -0.75 || (iqr > 0 && actual < lowerFence)) direction = 'low';

      let severity: 'extreme' | 'elevated' | 'mild' = 'mild';
      if (absZ >= 2.8 || (iqr > 0 && (actual > st.q75 + 3 * iqr || actual < st.q25 - 3 * iqr))) {
        severity = 'extreme';
      } else if (absZ >= 1.8 || outsideIqr) {
        severity = 'elevated';
      }

      const summary = buildFeatureSummary(st.name, actual, st, z, pct, direction, severity);
      deviations.push({
        feature: st.name,
        value: roundTo(actual, 4),
        mean: roundTo(st.mean, 4),
        std: roundTo(st.std, 4),
        median: roundTo(st.median, 4),
        q25: roundTo(st.q25, 4),
        q75: roundTo(st.q75, 4),
        min: roundTo(st.min, 4),
        max: roundTo(st.max, 4),
        zScore: roundTo(z, 2),
        percentile: pct,
        direction,
        severity,
        summary,
      });
    }

    deviations.sort((a, b) => Math.abs(b.zScore) - Math.abs(a.zScore));
    const maxAbsZ = deviations.length > 0 ? Math.abs(deviations[0].zScore) : 0;
    const isFlagged = score >= threshold && (score >= 0.62 || maxAbsZ >= 1.9);

    rowScores.push({
      rowIndex: rows[i].rowIndex,
      score,
      flagged: isFlagged,
    });

    if (isFlagged) {
      const notable = deviations.filter((d) => d.severity === 'extreme' || d.severity === 'elevated');
      const reasons =
        notable.length > 0
          ? notable.slice(0, 4).map((d) => d.summary)
          : [
              `Multivariate combination across ${eligibleColumns
                .slice(0, 3)
                .map((c) => c.name)
                .join(', ')} was isolated faster than typical records (score ${score.toFixed(
                3,
              )} vs threshold ${threshold.toFixed(3)}), even though individual features remain near typical univariate ranges.`,
              ...deviations.slice(0, 2).map((d) => d.summary),
            ];

      flaggedRecords.push({
        rowIndex: rows[i].rowIndex,
        anomalyScore: score,
        threshold,
        record: rows[i].rawData,
        reasons,
        deviations,
      });
    }
  }

  flaggedRecords.sort((a, b) => b.anomalyScore - a.anomalyScore);

  // Build 10-bucket score distribution histogram from 0.25 to 0.95 (or observed range)
  const bucketEdges = [0.3, 0.37, 0.44, 0.51, 0.58, 0.65, 0.72, 0.79, 0.86, 1.01];
  const scoreDistribution = bucketEdges.slice(0, -1).map((start, idx) => {
    const end = bucketEdges[idx + 1];
    let count = 0;
    let flaggedCount = 0;
    for (const rs of rowScores) {
      const inBin = idx === 0 ? rs.score < end : rs.score >= start && rs.score < end;
      if (inBin) {
        count++;
        if (rs.flagged) flaggedCount++;
      }
    }
    return {
      bucket: `${start.toFixed(2)}–${Math.min(1, end).toFixed(2)}`,
      count,
      flaggedCount,
    };
  });

  return {
    ...baseMeta,
    status: 'completed',
    skipReason: null,
    scoreThreshold: threshold,
    flaggedCount: flaggedRecords.length,
    flaggedPct: roundTo((flaggedRecords.length / nRows) * 100, 2),
    scoreDistribution,
    rowScores,
    flaggedRecords,
  };
}

function buildFeatureSummary(
  feature: string,
  actual: number,
  st: { mean: number; std: number; median: number; q25: number; q75: number },
  z: number,
  pct: number,
  direction: 'high' | 'low' | 'typical',
  severity: 'extreme' | 'elevated' | 'mild',
): string {
  const zSign = z >= 0 ? `+${z.toFixed(2)}` : z.toFixed(2);
  const rangeStr = `${formatNum(st.q25)}–${formatNum(st.q75)}`;
  if (direction === 'high') {
    const intensity = severity === 'extreme' ? 'significantly higher' : 'higher';
    return `${feature} is ${formatNum(actual)}, ${intensity} than the typical interquartile range (${rangeStr}, mean ${formatNum(st.mean)}, z = ${zSign}, p${Math.round(pct)}).`;
  }
  if (direction === 'low') {
    const intensity = severity === 'extreme' ? 'significantly lower' : 'lower';
    return `${feature} is ${formatNum(actual)}, ${intensity} than the typical interquartile range (${rangeStr}, mean ${formatNum(st.mean)}, z = ${zSign}, p${Math.round(pct)}).`;
  }
  return `${feature} is ${formatNum(actual)}, near the dataset median (${formatNum(st.median)}, z = ${zSign}).`;
}

export function toFiniteNumber(val: unknown): number | null {
  if (val === null || val === undefined || typeof val === 'boolean') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (trimmed === '' || /^(na|n\/a|null|nan|none|undefined|-)$/i.test(trimmed)) return null;
    const cleaned = trimmed.replace(/,/g, '');
    const num = Number(cleaned);
    return Number.isFinite(num) ? num : null;
  }
  return null;
}
