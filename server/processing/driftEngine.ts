import type {
  CategoricalDriftFeature,
  ColumnProfile,
  DatasetBaseline,
  DriftComparisonResult,
  DriftSeverity,
  NumericDriftFeature,
} from '../models/types.js';
import { toFiniteNumber } from './isolationForest.js';

const EPSILON = 0.005;
const MAX_SAMPLE_FOR_KS = 500;
const NUM_BINS = 8;

function roundTo(val: number, decimals = 4): number {
  const factor = Math.pow(10, decimals);
  return Math.round(val * factor) / factor;
}

function formatEdge(val: number): string {
  if (Math.abs(val) >= 1000) return `${(val / 1000).toFixed(1)}k`;
  if (Math.abs(val) < 1 && val !== 0) return val.toFixed(2);
  return val.toFixed(1);
}

function classifyPsi(psi: number): DriftSeverity {
  if (psi >= 0.25) return 'significant';
  if (psi >= 0.1) return 'moderate';
  return 'stable';
}

export function computeSchemaSignature(columns: Array<{ name: string }>): string {
  return columns
    .map((c) => c.name.trim().toLowerCase())
    .sort()
    .join('|');
}

export function buildDatasetBaseline(
  analysisId: string,
  datasetName: string,
  sourceType: 'upload' | 'api',
  sourceLabel: string,
  createdAt: string,
  rows: Array<Record<string, unknown>>,
  profiles: ColumnProfile[],
): DatasetBaseline {
  const numericFeatures: DatasetBaseline['numericFeatures'] = {};
  const categoricalFeatures: DatasetBaseline['categoricalFeatures'] = {};

  for (const col of profiles) {
    if (col.isIdentifier) continue;

    if ((col.inferredType === 'integer' || col.inferredType === 'float') && col.numericStats) {
      const values: number[] = [];
      for (const r of rows) {
        const n = toFiniteNumber(r[col.name]);
        if (n !== null) values.push(n);
      }
      if (values.length < 3) continue;
      values.sort((a, b) => a - b);

      const min = values[0];
      const max = values[values.length - 1];
      const binEdges: number[] = [];
      const binCounts: number[] = Array(NUM_BINS).fill(0);

      if (max > min) {
        const step = (max - min) / NUM_BINS;
        for (let b = 0; b <= NUM_BINS; b++) {
          binEdges.push(roundTo(min + b * step, 6));
        }
        for (const v of values) {
          let bin = Math.floor((v - min) / step);
          if (bin >= NUM_BINS) bin = NUM_BINS - 1;
          if (bin < 0) bin = 0;
          binCounts[bin]++;
        }
      } else {
        binEdges.push(min, max + 1);
        binCounts.length = 1;
        binCounts[0] = values.length;
      }

      // Deterministic downsampling for KS computation
      let valuesSample: number[];
      if (values.length <= MAX_SAMPLE_FOR_KS) {
        valuesSample = values;
      } else {
        valuesSample = [];
        const stride = (values.length - 1) / (MAX_SAMPLE_FOR_KS - 1);
        for (let i = 0; i < MAX_SAMPLE_FOR_KS; i++) {
          valuesSample.push(values[Math.round(i * stride)]);
        }
      }

      numericFeatures[col.name] = {
        count: values.length,
        mean: col.numericStats.mean,
        std: col.numericStats.std,
        min: col.numericStats.min,
        max: col.numericStats.max,
        median: col.numericStats.median,
        q25: col.numericStats.q25,
        q75: col.numericStats.q75,
        binEdges,
        binCounts,
        valuesSample,
      };
    } else if (col.inferredType === 'string' || col.inferredType === 'boolean') {
      // Only track low-to-medium cardinality categorical features (<= 30 distinct or <= 35% unique)
      if (col.uniqueCount >= 2 && col.uniqueCount <= 30 && col.nonNullCount > 0) {
        const counts: Record<string, number> = {};
        let total = 0;
        for (const r of rows) {
          const raw = r[col.name];
          if (raw === null || raw === undefined) continue;
          const str = String(raw).trim();
          if (str === '' || /^(na|n\/a|null|nan|none)$/i.test(str)) continue;
          if (str === '__proto__' || str === 'constructor' || str === 'prototype') continue;
          counts[str] = (counts[str] || 0) + 1;
          total++;
        }
        if (total > 0) {
          categoricalFeatures[col.name] = { total, counts };
        }
      }
    }
  }

  return {
    analysisId,
    datasetName,
    sourceType,
    sourceLabel,
    createdAt,
    rowCount: rows.length,
    columns: profiles.map((p) => ({ name: p.name, inferredType: p.inferredType })),
    schemaSignature: computeSchemaSignature(profiles),
    numericFeatures,
    categoricalFeatures,
  };
}

export function computeSchemaOverlapPct(a: DatasetBaseline, b: DatasetBaseline): number {
  const setA = new Set(a.columns.map((c) => c.name));
  const setB = new Set(b.columns.map((c) => c.name));
  if (setA.size === 0 && setB.size === 0) return 0;
  let shared = 0;
  for (const col of setA) {
    if (setB.has(col)) shared++;
  }
  const union = new Set([...setA, ...setB]).size;
  return roundTo((shared / union) * 100, 1);
}

/**
 * Two-sample Kolmogorov-Smirnov statistic between two sorted numerical arrays.
 */
function computeKsStatistic(sampleA: number[], sampleB: number[]): number {
  const nA = sampleA.length;
  const nB = sampleB.length;
  if (nA === 0 || nB === 0) return 0;

  let i = 0;
  let j = 0;
  let maxDiff = 0;

  while (i < nA && j < nB) {
    const val = Math.min(sampleA[i], sampleB[j]);
    while (i < nA && sampleA[i] <= val) i++;
    while (j < nB && sampleB[j] <= val) j++;
    const diff = Math.abs(i / nA - j / nB);
    if (diff > maxDiff) maxDiff = diff;
  }

  return roundTo(maxDiff, 4);
}

export function compareBaselinesForDrift(
  current: DatasetBaseline,
  historicalCandidates: DatasetBaseline[],
  requestedBaselineId?: string,
): DriftComparisonResult {
  const disclaimer =
    'Statistical drift measures how feature distributions differ from an earlier baseline. Drift does not necessarily indicate corrupted or invalid data—legitimate seasonal shifts, geographic changes, or product launches can produce real distribution shifts.';

  // Compatible baselines are other datasets with >= 50% schema overlap
  const compatible = historicalCandidates
    .filter((b) => b.analysisId !== current.analysisId)
    .map((b) => ({
      baseline: b,
      overlap: computeSchemaOverlapPct(current, b),
    }))
    .filter((entry) => entry.overlap >= 50)
    .sort(
      (a, b) =>
        new Date(b.baseline.createdAt).getTime() - new Date(a.baseline.createdAt).getTime(),
    );

  const availableBaselines = compatible.map((entry) => ({
    analysisId: entry.baseline.analysisId,
    datasetName: entry.baseline.datasetName,
    createdAt: entry.baseline.createdAt,
    rowCount: entry.baseline.rowCount,
    schemaOverlapPct: entry.overlap,
  }));

  if (compatible.length === 0) {
    return {
      status: 'insufficient_history',
      message: 'Insufficient historical data',
      disclaimer,
      currentAnalysisId: current.analysisId,
      currentDatasetName: current.datasetName,
      currentCreatedAt: current.createdAt,
      baselineAnalysisId: null,
      baselineDatasetName: null,
      baselineCreatedAt: null,
      schemaOverlapPct: 0,
      sharedColumns: [],
      addedColumns: [],
      removedColumns: [],
      overallSeverity: null,
      maxPsi: null,
      meanPsi: null,
      driftedFeatureCount: 0,
      totalComparedFeatures: 0,
      numericFeatures: [],
      categoricalFeatures: [],
      availableBaselines: [],
    };
  }

  let selectedEntry = requestedBaselineId
    ? compatible.find((c) => c.baseline.analysisId === requestedBaselineId)
    : undefined;

  if (!selectedEntry) {
    // Prefer the most recent baseline created strictly BEFORE current
    const currentTs = new Date(current.createdAt).getTime();
    selectedEntry =
      compatible.find((c) => new Date(c.baseline.createdAt).getTime() < currentTs) ||
      compatible[0];
  }

  const base = selectedEntry.baseline;
  const baseColSet = new Set(base.columns.map((c) => c.name));
  const currColSet = new Set(current.columns.map((c) => c.name));

  const sharedColumns = [...currColSet].filter((c) => baseColSet.has(c));
  const addedColumns = [...currColSet].filter((c) => !baseColSet.has(c));
  const removedColumns = [...baseColSet].filter((c) => !currColSet.has(c));

  const numericFeatures: NumericDriftFeature[] = [];
  const categoricalFeatures: CategoricalDriftFeature[] = [];

  for (const colName of sharedColumns) {
    const bNum = base.numericFeatures[colName];
    const cNum = current.numericFeatures[colName];

    if (bNum && cNum) {
      // Build common unified bins covering both baseline and current ranges for fair PSI & visual comparison
      const combinedMin = Math.min(bNum.min, cNum.min);
      const combinedMax = Math.max(bNum.max, cNum.max);
      const binCount = combinedMax > combinedMin ? NUM_BINS : 1;
      const baseCounts = Array(binCount).fill(0);
      const currCounts = Array(binCount).fill(0);
      const step = combinedMax > combinedMin ? (combinedMax - combinedMin) / binCount : 1;

      for (const v of bNum.valuesSample) {
        let idx = combinedMax > combinedMin ? Math.floor((v - combinedMin) / step) : 0;
        if (idx >= binCount) idx = binCount - 1;
        if (idx < 0) idx = 0;
        baseCounts[idx]++;
      }
      for (const v of cNum.valuesSample) {
        let idx = combinedMax > combinedMin ? Math.floor((v - combinedMin) / step) : 0;
        if (idx >= binCount) idx = binCount - 1;
        if (idx < 0) idx = 0;
        currCounts[idx]++;
      }

      const totalB = Math.max(1, bNum.valuesSample.length);
      const totalC = Math.max(1, cNum.valuesSample.length);

      let psi = 0;
      const histogram = [];
      for (let i = 0; i < binCount; i++) {
        const expected = baseCounts[i] / totalB;
        const actual = currCounts[i] / totalC;
        const eSafe = Math.max(expected, EPSILON);
        const aSafe = Math.max(actual, EPSILON);
        psi += (aSafe - eSafe) * Math.log(aSafe / eSafe);

        const lo = combinedMin + i * step;
        const hi = combinedMin + (i + 1) * step;
        histogram.push({
          binLabel: binCount === 1 ? `${formatEdge(lo)}` : `${formatEdge(lo)}–${formatEdge(hi)}`,
          baselinePct: roundTo(expected * 100, 2),
          currentPct: roundTo(actual * 100, 2),
          baselineCount: baseCounts[i],
          currentCount: currCounts[i],
        });
      }

      psi = roundTo(Math.max(0, psi), 4);
      const ksStatistic = computeKsStatistic(bNum.valuesSample, cNum.valuesSample);
      const meanShift = roundTo(cNum.mean - bNum.mean, 4);
      const meanShiftPct =
        Math.abs(bNum.mean) > 1e-6 ? roundTo(((cNum.mean - bNum.mean) / Math.abs(bNum.mean)) * 100, 2) : null;
      const pooledStd = Math.sqrt((bNum.std ** 2 + cNum.std ** 2) / 2);
      const standardizedShift = pooledStd > 1e-6 ? roundTo(meanShift / pooledStd, 2) : 0;
      const severity = classifyPsi(psi);

      const dirWord = meanShift > 0 ? 'increased' : meanShift < 0 ? 'decreased' : 'remained unchanged';
      const pctText = meanShiftPct !== null ? ` (${meanShiftPct >= 0 ? '+' : ''}${meanShiftPct}%)` : '';
      const summary =
        severity === 'significant'
          ? `Significant distribution shift detected: average ${colName} ${dirWord} from ${roundTo(bNum.mean, 2)} to ${roundTo(cNum.mean, 2)}${pctText} (PSI ${psi.toFixed(3)}).`
          : severity === 'moderate'
          ? `Moderate distribution shift: average ${colName} ${dirWord} from ${roundTo(bNum.mean, 2)} to ${roundTo(cNum.mean, 2)}${pctText} (PSI ${psi.toFixed(3)}).`
          : `Distribution remains stable: average ${colName} moved from ${roundTo(bNum.mean, 2)} to ${roundTo(cNum.mean, 2)}${pctText} (PSI ${psi.toFixed(3)}).`;

      numericFeatures.push({
        feature: colName,
        kind: 'numeric',
        psi,
        ksStatistic,
        meanShift,
        meanShiftPct,
        standardizedShift,
        severity,
        baseline: {
          mean: roundTo(bNum.mean, 3),
          std: roundTo(bNum.std, 3),
          median: roundTo(bNum.median, 3),
          min: roundTo(bNum.min, 3),
          max: roundTo(bNum.max, 3),
          count: bNum.count,
        },
        current: {
          mean: roundTo(cNum.mean, 3),
          std: roundTo(cNum.std, 3),
          median: roundTo(cNum.median, 3),
          min: roundTo(cNum.min, 3),
          max: roundTo(cNum.max, 3),
          count: cNum.count,
        },
        histogram,
        summary,
      });
    } else if (base.categoricalFeatures[colName] && current.categoricalFeatures[colName]) {
      const bCat = base.categoricalFeatures[colName];
      const cCat = current.categoricalFeatures[colName];
      const allKeys = Array.from(new Set([...Object.keys(bCat.counts), ...Object.keys(cCat.counts)]));

      let psi = 0;
      let tvdSum = 0;
      const newCategories: string[] = [];
      const missingCategories: string[] = [];
      const distribution: CategoricalDriftFeature['distribution'] = [];

      for (const k of allKeys) {
        const bCount = bCat.counts[k] || 0;
        const cCount = cCat.counts[k] || 0;
        if (bCount === 0 && cCount > 0) newCategories.push(k);
        if (bCount > 0 && cCount === 0) missingCategories.push(k);
        const expected = bCount / Math.max(1, bCat.total);
        const actual = cCount / Math.max(1, cCat.total);
        const eSafe = Math.max(expected, EPSILON);
        const aSafe = Math.max(actual, EPSILON);
        psi += (aSafe - eSafe) * Math.log(aSafe / eSafe);
        tvdSum += Math.abs(actual - expected);

        distribution.push({
          category: k,
          baselinePct: roundTo(expected * 100, 2),
          currentPct: roundTo(actual * 100, 2),
        });
      }

      distribution.sort((a, b) => Math.max(b.currentPct, b.baselinePct) - Math.max(a.currentPct, a.baselinePct));

      psi = roundTo(Math.max(0, psi), 4);
      const tvd = roundTo(0.5 * tvdSum, 4);
      const severity = classifyPsi(psi);

      const summary =
        severity === 'significant'
          ? `Significant category mix shift in ${colName} (PSI ${psi.toFixed(3)}, TVD ${(tvd * 100).toFixed(1)}%).`
          : severity === 'moderate'
          ? `Moderate category mix shift in ${colName} (PSI ${psi.toFixed(3)}, TVD ${(tvd * 100).toFixed(1)}%).`
          : `Category proportions in ${colName} remain stable (PSI ${psi.toFixed(3)}).`;

      categoricalFeatures.push({
        feature: colName,
        kind: 'categorical',
        psi,
        tvd,
        severity,
        newCategories,
        missingCategories,
        distribution: distribution.slice(0, 12),
        summary,
      });
    }
  }

  numericFeatures.sort((a, b) => b.psi - a.psi);
  categoricalFeatures.sort((a, b) => b.psi - a.psi);

  const allPsis = [...numericFeatures.map((f) => f.psi), ...categoricalFeatures.map((f) => f.psi)];
  const totalComparedFeatures = allPsis.length;
  const maxPsi = totalComparedFeatures > 0 ? roundTo(Math.max(...allPsis), 4) : 0;
  const meanPsi =
    totalComparedFeatures > 0
      ? roundTo(allPsis.reduce((acc, v) => acc + v, 0) / totalComparedFeatures, 4)
      : 0;
  const driftedFeatureCount = allPsis.filter((p) => p >= 0.1).length;
  const overallSeverity: DriftSeverity = classifyPsi(maxPsi);

  return {
    status: 'completed',
    message:
      driftedFeatureCount > 0
        ? `${driftedFeatureCount} of ${totalComparedFeatures} compared features show moderate or significant shift against "${base.datasetName}".`
        : totalComparedFeatures > 0
        ? `All ${totalComparedFeatures} compared features remain within stable PSI bounds (< 0.10).`
        : 'Schemas overlap, but no comparable non-identifier features were present.',
    disclaimer,
    currentAnalysisId: current.analysisId,
    currentDatasetName: current.datasetName,
    currentCreatedAt: current.createdAt,
    baselineAnalysisId: base.analysisId,
    baselineDatasetName: base.datasetName,
    baselineCreatedAt: base.createdAt,
    schemaOverlapPct: selectedEntry.overlap,
    sharedColumns,
    addedColumns,
    removedColumns,
    overallSeverity,
    maxPsi,
    meanPsi,
    driftedFeatureCount,
    totalComparedFeatures,
    numericFeatures,
    categoricalFeatures,
    availableBaselines,
  };
}
