// Shared covering-wheel and hypergeometric math for the TOTO analyzer and its design preview.
// Zero React / DOM dependencies.

export function countCombinations(a, b) {
  if (b < 0 || b > a) return 0;
  let r = 1;
  for (let i = 0; i < b; i++) r = r * (a - i) / (i + 1);
  return Math.round(r);
}

// A 6-number line covers this many m-subsets with at least t matches.
export function maxSubsetsCoveredByLine(n, t, m) {
  if (n < 6) return 0;
  let maxCover = 0;
  for (let j = t; j <= Math.min(6, m); j++) maxCover += countCombinations(6, j) * countCombinations(n - 6, m - j);
  return maxCover;
}

// Single shared covering-wheel solver: greedy minimum line set so that if m of
// the n pool numbers are drawn, at least one line contains >= t of them.
// Preserves the generator's exact line/subset order, strict > tie-breaking,
// cap and lower-bound fast-fail behaviour.
// reason: 'invalid' | 'no-cover' | 'lower-bound' | 'too-large' | 'incomplete' | 'ok'.
// 'too-large' means the candidate-line x case incidence table would exceed the
// solver's workload budget, so nothing is searched instead of hanging the UI.
export const MAX_INCIDENCE_PAIRS = 10000000;
// `lines` are actual pool numbers mapped from the chosen masks (pool order
// preserved); on 'incomplete' they are the partial selection, and callers must
// only use them when `verified` is true.
export function buildCoveringWheel(pool, t, m, cap = 300) {
  const n = Array.isArray(pool) ? pool.length : 0;
  const MAX_LINES = cap;
  let poolOk = Array.isArray(pool);
  if (poolOk) {
    const seen = new Set();
    for (let i = 0; i < pool.length; i++) {
      const v = pool[i];
      if (!(i in pool) || !Number.isInteger(v) || v < 1 || v > 49 || seen.has(v)) {
        poolOk = false;
        break;
      }
      seen.add(v);
    }
  }
  if (!poolOk || !Number.isInteger(t) || !Number.isInteger(m) || n > 31
    || t > m || t > 6 || t < 1 || m < t || m > n) {
    return { valid: false, verified: false, reason: 'invalid', lines: [], lineCount: 0, uncoveredCount: 0, totalCases: 0, maxCover: 0, minLinesNeeded: null, cap: MAX_LINES };
  }
  const totalCases = countCombinations(n, m);
  const maxCover = maxSubsetsCoveredByLine(n, t, m);
  if (maxCover <= 0) {
    return { valid: true, verified: false, reason: 'no-cover', lines: [], lineCount: 0, uncoveredCount: totalCases, totalCases, maxCover, minLinesNeeded: Infinity, cap: MAX_LINES };
  }
  const minLinesNeeded = Math.ceil(totalCases / maxCover);
  if (minLinesNeeded > MAX_LINES) {
    return { valid: true, verified: false, reason: 'lower-bound', lines: [], lineCount: 0, uncoveredCount: totalCases, totalCases, maxCover, minLinesNeeded, cap: MAX_LINES };
  }
  const candidateLines = countCombinations(n, 6);
  const incidencePairs = candidateLines * totalCases;
  if (!(incidencePairs <= MAX_INCIDENCE_PAIRS)) {
    return { valid: true, verified: false, reason: 'too-large', lines: [], lineCount: 0, uncoveredCount: totalCases, totalCases, maxCover, minLinesNeeded, cap: MAX_LINES, candidateLines, incidencePairs };
  }
  const popcount = (x) => { let c = 0; while (x) { c += x & 1; x >>= 1; } return c; };
  const lineMasks = [];
  const pick = (start, k, mask) => {
    if (k === 0) { lineMasks.push(mask); return; }
    for (let i = start; i < n; i++) pick(i + 1, k - 1, mask | (1 << i));
  };
  pick(0, 6, 0);
  const subs = [];
  const pickS = (start, k, mask) => {
    if (k === 0) { subs.push(mask); return; }
    for (let i = start; i < n; i++) pickS(i + 1, k - 1, mask | (1 << i));
  };
  pickS(0, m, 0);

  // Compatibility constraint: preserve line/subset order and strict > tie-breaking.
  // Incidence and reverse incidence let each line/subset pair be counted once.
  const lineSubsets = lineMasks.map(() => []);
  const subsetLines = subs.map(() => []);
  for (let lineIndex = 0; lineIndex < lineMasks.length; lineIndex++) {
    for (let subsetIndex = 0; subsetIndex < subs.length; subsetIndex++) {
      if (popcount(subs[subsetIndex] & lineMasks[lineIndex]) >= t) {
        lineSubsets[lineIndex].push(subsetIndex);
        subsetLines[subsetIndex].push(lineIndex);
      }
    }
  }
  const uncovered = new Set(subs.map((_, index) => index));
  const remainingCounts = lineSubsets.map((covered) => covered.length);
  const chosenIndexes = [];
  while (uncovered.size > 0 && chosenIndexes.length < MAX_LINES) {
    if (chosenIndexes.length + Math.ceil(uncovered.size / maxCover) > MAX_LINES) break;
    let bestIndex = -1, bestCov = -1;
    for (let lineIndex = 0; lineIndex < lineMasks.length; lineIndex++) {
      const cov = remainingCounts[lineIndex];
      if (cov > bestCov) { bestCov = cov; bestIndex = lineIndex; }
    }
    if (bestIndex < 0 || bestCov === 0) break;
    chosenIndexes.push(bestIndex);
    for (const subsetIndex of lineSubsets[bestIndex]) {
      if (!uncovered.has(subsetIndex)) continue;
      uncovered.delete(subsetIndex);
      for (const lineIndex of subsetLines[subsetIndex]) remainingCounts[lineIndex]--;
    }
  }
  const chosenMasks = chosenIndexes.map((lineIndex) => lineMasks[lineIndex]);
  const verified = subs.length > 0 && subs.every((s) => chosenMasks.some((l) => popcount(s & l) >= t));
  const lines = chosenMasks.map((mask) => pool.filter((_, i) => (mask >> i) & 1));
  const result = {
    valid: true,
    verified,
    reason: verified ? 'ok' : 'incomplete',
    lines,
    lineCount: lines.length,
    uncoveredCount: uncovered.size,
    totalCases,
    maxCover,
    minLinesNeeded,
    cap: MAX_LINES,
  };
  return result;
}

// Greedy covering-wheel line count: minimum lines so that if m of the n pool
// numbers are drawn, at least one line contains >= t of them. Returns line count
// or null if it cannot cover within MAX_LINES. Delegates to buildCoveringWheel.
export function coveringLineCount(pool, t, m, cap = 300) {
  const wheel = buildCoveringWheel(pool, t, m, cap);
  return wheel.verified ? wheel.lineCount : null;
}

// Exact-hit coverage probability: hypergeometric P(exactly m of your n pool
// numbers are among the 6 drawn). Shared by the charts and the summary card.
export function exactHitProbability(n, m) {
  if (m < 0 || m > 6 || m > n) return 0;
  return (countCombinations(n, m) * countCombinations(49 - n, 6 - m)) / countCombinations(49, 6);
}

// Exact overlap probability (%) between two independent draws from the 49-ball
// pool for an s-ball set (6 main, or 7 with the bonus ball — both mechanisms
// are hypergeometric(s, k)). Shared by the overview cards and the match chart.
export function overlapPct(k, s) {
  return (countCombinations(s, k) * countCombinations(49 - s, s - k) / countCombinations(49, s)) * 100;
}

// Coverage curves for the chart: for each t in 3..6, sweep m from t..min(6, n)
// and compute (stake, exact-hit probability). Over-cap m values are skipped
// with `continue` so feasible later points are still kept.
export function wheelCoverageCurves(pool, cap = 120) {
  const n = pool.length;
  return [3, 4, 5, 6].map((ct) => {
    const points = [];
    for (let cm = ct; cm <= Math.min(6, n); cm++) {
      const lc = coveringLineCount(pool, ct, cm, cap);
      if (lc == null) continue;
      points.push({ m: cm, stake: lc, exactHitProbability: exactHitProbability(n, cm) });
    }
    return { t: ct, points };
  });
}
