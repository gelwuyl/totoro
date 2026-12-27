// Shared covering-wheel math for the TOTO analyzer and its design preview.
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

// Greedy covering-wheel line count: minimum lines so that if m of the n pool
// numbers are drawn, at least one line contains >= t of them. Returns line count
// or null if it cannot cover within MAX_LINES. Mirrors the generator's algorithm.
export function coveringLineCount(pool, t, m, cap = 300) {
  const n = pool.length;
  if (t > m || t > 6 || t < 1 || m < t || m > n) return null;
  const MAX_LINES = cap;
  const maxCover = maxSubsetsCoveredByLine(n, t, m);
  if (maxCover <= 0 || Math.ceil(countCombinations(n, m) / maxCover) > MAX_LINES) return null;
  const popcount = (x) => { let c = 0; while (x) { c += x & 1; x >>= 1; } return c; };
  const lines = [];
  const pick = (start, k, mask) => {
    if (k === 0) { lines.push(mask); return; }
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
  const lineSubsets = lines.map(() => []);
  const subsetLines = subs.map(() => []);
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    for (let subsetIndex = 0; subsetIndex < subs.length; subsetIndex++) {
      if (popcount(subs[subsetIndex] & lines[lineIndex]) >= t) {
        lineSubsets[lineIndex].push(subsetIndex);
        subsetLines[subsetIndex].push(lineIndex);
      }
    }
  }
  const uncovered = new Set(subs.map((_, index) => index));
  const remainingCounts = lineSubsets.map((covered) => covered.length);
  const chosen = [];
  while (uncovered.size > 0 && chosen.length < MAX_LINES) {
    if (chosen.length + Math.ceil(uncovered.size / maxCover) > MAX_LINES) break;
    let bestIndex = -1, bestCov = -1;
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
      const cov = remainingCounts[lineIndex];
      if (cov > bestCov) { bestCov = cov; bestIndex = lineIndex; }
    }
    if (bestIndex < 0 || bestCov === 0) break;
    chosen.push(lines[bestIndex]);
    for (const subsetIndex of lineSubsets[bestIndex]) {
      if (!uncovered.has(subsetIndex)) continue;
      uncovered.delete(subsetIndex);
      for (const lineIndex of subsetLines[subsetIndex]) remainingCounts[lineIndex]--;
    }
  }
  if (uncovered.size > 0) return null;
  return chosen.length;
}

// Coverage curves for the chart: for each t in 3..6, sweep m from t..min(6, n)
// and compute (stake, exact-hit probability). Over-cap m values are skipped
// with `continue` so feasible later points are still kept.
export function wheelCoverageCurves(pool, cap = 120) {
  const n = pool.length;
  // Exact-hit coverage probability: hypergeometric P(exactly m of your n numbers are among the 6 drawn).
  const C = (a, b) => { if (b < 0 || b > a) return 0; let r = 1; for (let i = 0; i < b; i++) r = r * (a - i) / (i + 1); return r; };
  const total49c6 = C(49, 6);
  return [3, 4, 5, 6].map((ct) => {
    const points = [];
    for (let cm = ct; cm <= Math.min(6, n); cm++) {
      const lc = coveringLineCount(pool, ct, cm, cap);
      if (lc == null) continue;
      const exactHitProbability = C(n, cm) * C(49 - n, 6 - cm) / total49c6;
      points.push({ m: cm, stake: lc, exactHitProbability });
    }
    return { t: ct, points };
  });
}
