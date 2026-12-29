// Pure TOTO engine: CSV parsing, multi-draw lookback, 7x7 Rolling Basket,
// System 7/8 suggestions and the strictly causal walk-forward baseline.
// Zero React / DOM dependencies. Spec: PLAN.md § Pure Engine Seam.
//
// Draw shape: { drawNo, date, numbers: [6 ints, 1..49], additional: int 1..49 }
// Arrays of draws are NEWEST-FIRST everywhere unless noted otherwise.

export const MIN_K = 1;
export const MAX_K = 5; // Draw history / Rolling Basket lookback rows stay clamped 1-5
export const BUILDER_MAX_K = 6; // System Builders suggestions + walk-forward baseline accept K up to 6
export const DEFAULT_K = 3;
export const POOL_MAX = 49;

// TOTO decade bands used by the Band-Balanced Basket strategy.
export const BANDS = [[1, 10], [11, 20], [21, 30], [31, 40], [41, 49]];

export const STRATEGIES = [
  { key: 'recency', label: 'Recency Core (1/lag)', note: 'Top balls from the window, weighted 1/lag (Main over Additional).' },
  { key: 'band', label: 'Band-Balanced Basket', note: 'Best recent ball from each decade band, round-robin.' },
  { key: 'cluster', label: 'Cluster Companions', note: 'Top 3 recent anchors plus their strongest archive companions.' },
];

const EPS = 1e-9;

// Validate a draw; 1..49 integers, 6 unique main + 1 additional (distinct from the mains),
// with a positive integer draw number and a non-empty date.
export const isValidDraw = (d) => {
  if (!d || !Array.isArray(d.numbers) || d.numbers.length !== 6) return false;
  if (!Number.isSafeInteger(d.drawNo) || d.drawNo <= 0) return false;
  if (typeof d.date !== 'string' || d.date.trim() === '') return false;
  const all = [...d.numbers, d.additional];
  if (all.some((n) => !Number.isInteger(n) || n < 1 || n > POOL_MAX)) return false;
  if (new Set(d.numbers).size !== 6) return false;
  if (d.numbers.includes(d.additional)) return false;
  return true;
};

// Parse only complete decimal-digit cells so malformed numbers are never truncated.
function parseDecimalCell(cell) {
  const normalized = cell.trim().replace(/^["']|["']$/g, '').trim();
  if (!/^[0-9]+$/.test(normalized)) return null;
  const value = Number(normalized);
  return Number.isSafeInteger(value) ? value : null;
}

// Split one CSV line into cells, honoring double-quoted fields (a quoted date
// like "January, 8" must stay one cell) and "" escapes; a quote only opens a
// field at the start of a cell. Returns null for malformed quoting (an
// unterminated quote, or text after a closing quote such as "1"2).
function splitCsvRow(line) {
  const cells = [];
  let cur = '';
  let inQuotes = false;
  let closed = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; }
        else { inQuotes = false; closed = true; }
      } else cur += ch;
    } else if (closed) {
      if (ch === ',') { cells.push(cur); cur = ''; closed = false; }
      else if (ch !== ' ' && ch !== '\t') return null;
    } else if (ch === '"' && cur.trim() === '') {
      cur = '';
      inQuotes = true;
    } else if (ch === ',') {
      cells.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (inQuotes) return null;
  cells.push(cur);
  return cells;
}

// RFC-4180-style CSV field quoting for export: fields containing a comma,
// quote or line break are wrapped in double quotes with "" escapes, so an
// exported file always re-imports to the same values.
export function csvField(value) {
  const s = String(value ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// Pure CSV parser: DrawNo,Date,N1,N2,N3,N4,N5,N6,Additional (first line is the header).
// The header names are validated so a reordered file cannot silently swap
// main and Additional balls.
export function parseTotoCSV(text) {
  const draws = [];
  const errors = [];
  try {
    const src = typeof text === 'string' ? text : '';
    const lines = src.split(/\r?\n/).filter((line) => line.trim() !== '');
    if (lines.length < 2) {
      errors.push('CSV file must contain at least a header and draw rows.');
      return { draws, errors };
    }
    const expectedHeader = ['drawno', 'date', 'n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'additional'];
    // splitCsvRow already removed CSV double quotes; only stray single-quote wrapping is trimmed here.
    const headerRow = splitCsvRow(lines[0].replace(/^\uFEFF/, ''));
    if (!headerRow) {
      errors.push('CSV header is malformed (unterminated quote or text after a closing quote).');
      return { draws, errors };
    }
    const header = headerRow.map((c) => c.trim().replace(/^'|'$/g, '').trim().toLowerCase());
    if (header.length !== expectedHeader.length || !expectedHeader.every((label, idx) => header[idx] === label)) {
      errors.push('CSV header must be DrawNo,Date,N1,N2,N3,N4,N5,N6,Additional.');
      return { draws, errors };
    }
    const seen = new Set();
    for (let i = 1; i < lines.length; i++) {
      const cells = splitCsvRow(lines[i]);
      if (!cells) {
        errors.push(`Skipped row ${i}: malformed quoting (unterminated quote or text after a closing quote).`);
        continue;
      }
      const cols = cells.map((c) => c.trim().replace(/^'|'$/g, ''));
      // Rows must be exactly 9 columns: an extra comma-separated cell would otherwise
      // be silently absorbed into the ball columns (e.g. an unquoted comma in a date).
      if (cols.length !== 9) {
        errors.push(`Skipped row ${i} (draw ${cols[0] || '?'}): expected exactly 9 columns, found ${cols.length}.`);
        continue;
      }
      const parsedCells = [cols[0], ...cols.slice(2, 9)].map(parseDecimalCell);
      const draw = {
        drawNo: parsedCells[0],
        date: cols[1],
        numbers: parsedCells.slice(1, 7),
        additional: parsedCells[7],
      };
      if (parsedCells.some((value) => value === null) || !isValidDraw(draw)) {
        errors.push(`Skipped row ${i} (draw ${draw.drawNo || '?'}): numbers must be 7 unique integers from 1-49 (6 main + distinct additional).`);
        continue;
      }
      draw.numbers.sort((a, b) => a - b);
      if (seen.has(draw.drawNo)) {
        errors.push(`Skipped row ${i} (draw ${draw.drawNo}): duplicate draw number.`);
        continue;
      }
      seen.add(draw.drawNo);
      draws.push(draw);
    }
    draws.sort((a, b) => b.drawNo - a.drawNo);
    if (draws.length === 0) {
      errors.push('Could not find valid TOTO draw rows. Ensure your CSV matches the python script output and uses numbers 1-49.');
    }
  } catch (err) {
    errors.push('Failed to parse CSV file. Please verify column formatting.');
    return { draws: [], errors };
  }
  return { draws, errors };
}

// Active ball set for a draw: 7 balls with the bonus, 6 mains without.
export const drawPool = (draw, includeBonus) => (
  includeBonus ? [...draw.numbers, draw.additional] : [...draw.numbers]
);

export const clampK = (k) => {
  const n = Math.round(Number(k));
  if (!Number.isFinite(n)) return DEFAULT_K;
  return Math.min(MAX_K, Math.max(MIN_K, n));
};

export const clampBuilderK = (k) => {
  const n = Math.round(Number(k));
  if (!Number.isFinite(n)) return DEFAULT_K;
  return Math.min(BUILDER_MAX_K, Math.max(MIN_K, n));
};

// Valid draws only, deduplicated by drawNo (first wins), newest-first.
function normalizeDraws(draws) {
  if (!Array.isArray(draws)) return [];
  const seen = new Set();
  const out = [];
  for (const d of draws) {
    if (!isValidDraw(d) || !Number.isFinite(d.drawNo) || seen.has(d.drawNo)) continue;
    seen.add(d.drawNo);
    out.push(d);
  }
  return out.sort((a, b) => b.drawNo - a.drawNo);
}

const newCoMatrix = () => Array.from({ length: POOL_MAX + 1 }, () => new Int32Array(POOL_MAX + 1));

function addToCoMatrix(co, pool) {
  for (let i = 0; i < pool.length; i++) {
    for (let j = i + 1; j < pool.length; j++) {
      co[pool[i]][pool[j]]++;
      co[pool[j]][pool[i]]++;
    }
  }
}

// Pairwise co-occurrence over a newest-first (or any order) draw list.
function buildCoMatrix(draws, includeBonus) {
  const co = newCoMatrix();
  for (const d of draws) addToCoMatrix(co, drawPool(d, includeBonus));
  return co;
}

// ---------------------------------------------------------------------------
// Full-archive lookback model
// ---------------------------------------------------------------------------

// For every draw (newest-first) find which pool balls repeat from the K draws behind it.
// links:       [{ num, lag, drawNo, isAdd, prevIsAdd, cross }] one per (ball, lag) repeat
// pairEchoes:  [{ lag, drawNo, nums }] prior draws that share >= 2 balls with this draw
// hasWindow:   true when all K prior draws exist
export function computeLookbackRows(draws, lookbackK = DEFAULT_K, includeBonus = true) {
  const sorted = normalizeDraws(draws);
  const K = clampK(lookbackK);
  return sorted.map((d, idx) => {
    const priorDraws = sorted.slice(idx + 1, idx + 1 + K);
    const pool = drawPool(d, includeBonus);
    const links = [];
    const pairEchoes = [];
    priorDraws.forEach((prev, j) => {
      const lag = j + 1;
      const prevPool = new Set(drawPool(prev, includeBonus));
      const shared = [];
      for (const n of pool) {
        if (!prevPool.has(n)) continue;
        shared.push(n);
        const isAdd = includeBonus && n === d.additional;
        const prevIsAdd = includeBonus && n === prev.additional;
        links.push({ num: n, lag, drawNo: prev.drawNo, isAdd, prevIsAdd, cross: includeBonus && isAdd !== prevIsAdd });
      }
      if (shared.length >= 2) pairEchoes.push({ lag, drawNo: prev.drawNo, nums: shared.slice().sort((a, b) => a - b) });
    });
    const matched = [...new Set(links.map((l) => l.num))].sort((a, b) => a - b);
    return {
      draw: d,
      idx,
      matched,
      matchCount: matched.length,
      nearestLag: links.length ? Math.min(...links.map((l) => l.lag)) : null,
      links,
      pairEchoes,
      priorDraws,
      hasWindow: priorDraws.length === K,
    };
  });
}

// ---------------------------------------------------------------------------
// 7x7 Rolling Basket
// ---------------------------------------------------------------------------

export function computeRollingBasket(draws, anchorDrawNo, lookbackK = DEFAULT_K, includeBonus = true) {
  const sorted = normalizeDraws(draws);
  if (sorted.length === 0) return null;
  const K = clampK(lookbackK);
  let anchorIdx = anchorDrawNo == null ? 0 : sorted.findIndex((d) => d.drawNo === anchorDrawNo);
  if (anchorIdx < 0) anchorIdx = 0;
  const anchor = sorted[anchorIdx];
  const windowDraws = sorted.slice(anchorIdx + 1, anchorIdx + 1 + K).map((draw, j) => ({ lag: j + 1, draw }));
  const anchorPool = new Set(drawPool(anchor, includeBonus));
  const cells = [];
  for (let n = 1; n <= POOL_MAX; n++) {
    const hits = [];
    for (const { lag, draw } of windowDraws) {
      if (draw.numbers.includes(n)) hits.push({ lag, drawNo: draw.drawNo, isAdd: false });
      else if (includeBonus && draw.additional === n) hits.push({ lag, drawNo: draw.drawNo, isAdd: true });
    }
    cells.push({
      num: n,
      hits,
      count: hits.length,
      inAnchor: anchorPool.has(n),
      isAnchorAdd: includeBonus && anchor.additional === n,
    });
  }
  return {
    anchor,
    windowDraws,
    priorCount: windowDraws.length,
    isPartialWindow: windowDraws.length < K,
    cells,
    activeCount: cells.filter((c) => c.count > 0).length,
    multiCount: cells.filter((c) => c.count > 1).length,
  };
}

// ---------------------------------------------------------------------------
// System 7 / System 8 suggestions (shared by live panel and walk-forward)
// ---------------------------------------------------------------------------

// win: newest-first window draws (win[0] is lag 1). co: 50x50 co-occurrence matrix.
function windowStats(win, co, includeBonus) {
  const stats = [];
  const unique = new Set();
  win.forEach((d) => drawPool(d, includeBonus).forEach((n) => unique.add(n)));
  for (let n = 1; n <= POOL_MAX; n++) {
    let hits = 0;
    let recency = 0;
    win.forEach((d, j) => {
      const isMain = d.numbers.includes(n);
      if (isMain || (includeBonus && d.additional === n)) {
        hits++;
        recency += 1 / (j + 1) + (isMain ? 0.15 : 0.05);
      }
    });
    let coWithWin = 0;
    for (const w of unique) if (w !== n) coWithWin += co[w][n];
    stats.push({ num: n, hits, recency, coWithWin });
  }
  return { stats, uniqueCount: unique.size };
}

const byNum = (a, b) => a.num - b.num;
// Build a comparator from [key, direction] pairs, finishing with ascending num.
const ranker = (...keys) => (a, b) => {
  for (const [k, dir] of keys) {
    const diff = a[k] - b[k];
    if (Math.abs(diff) > EPS) return dir === 'desc' ? -diff : diff;
  }
  return byNum(a, b);
};

const bandOf = (n) => BANDS.findIndex(([lo, hi]) => n >= lo && n <= hi);

// --- Strategy rankings ------------------------------------------------------------
// Each strategy exposes its full preference order over 1..49. The top `size` entries are the
// strategy's raw pick; deeper entries feed structural collision diversification below.

function rankingRecency(stats, uniqueCount, size) {
  // coWithWin only breaks ties when the window cannot fill the system on its own.
  const cmp = uniqueCount < size
    ? ranker(['recency', 'desc'], ['hits', 'desc'], ['coWithWin', 'desc'])
    : ranker(['recency', 'desc'], ['hits', 'desc']);
  return stats.slice().sort(cmp).map((s) => s.num);
}

function rankingBand(stats) {
  const cmp = ranker(['hits', 'desc'], ['recency', 'desc'], ['coWithWin', 'desc']);
  const bands = BANDS.map(() => []);
  stats.forEach((s) => bands[bandOf(s.num)].push(s));
  bands.forEach((b) => b.sort(cmp));
  // Bands holding window balls are visited first (strongest first); empty bands follow.
  const order = bands
    .map((list, bi) => ({ bi, active: list[0].hits > 0, strength: list[0].recency }))
    .sort((a, b) => (Number(b.active) - Number(a.active)) || (b.strength - a.strength) || (a.bi - b.bi))
    .map((o) => o.bi);
  const out = [];
  for (let round = 0; out.length < stats.length; round++) {
    let progressed = false;
    for (const bi of order) {
      if (round < bands[bi].length) { out.push(bands[bi][round].num); progressed = true; }
    }
    if (!progressed) break;
  }
  return out;
}

function rankingCluster(stats, co) {
  const anchors = stats
    .filter((s) => s.hits > 0)
    .sort(ranker(['hits', 'desc'], ['recency', 'desc']))
    .slice(0, 3)
    .map((s) => s.num);
  const anchorSet = new Set(anchors);
  const companions = stats
    .filter((s) => !anchorSet.has(s.num))
    .map((s) => ({ ...s, cluster: anchors.reduce((sum, a) => sum + co[a][s.num], 0) }))
    .sort(ranker(['cluster', 'desc'], ['hits', 'desc'], ['recency', 'desc']))
    .map((s) => s.num);
  return { ranking: [...anchors, ...companions], anchors };
}

// --- Structural collision diversification -----------------------------------------
// Spec: PLAN.md § Structural Strategy Diversification. A colliding strategy substitutes its
// lowest-ranked pick for its next-ranked candidate outside the collided set; a substituted-out
// ball is never re-added (that would recreate the collision), which also guarantees termination.
const setsEqual = (a, b) => {
  if (a.size !== b.size) return false;
  for (const n of a) if (!b.has(n)) return false;
  return true;
};

function diversify(ranking, size, acceptedSets) {
  const picked = new Set(ranking.slice(0, size));
  const banned = new Set();
  for (let guard = 0; guard <= size; guard++) {
    const collide = acceptedSets.find((s) => setsEqual(picked, s));
    if (!collide) break;
    let drop = null;
    for (let i = ranking.length - 1; i >= 0; i--) {
      if (picked.has(ranking[i])) { drop = ranking[i]; break; }
    }
    const add = ranking.find((n) => !picked.has(n) && !collide.has(n) && !banned.has(n));
    if (drop === null || add === undefined) break;
    picked.delete(drop);
    banned.add(drop);
    picked.add(add);
  }
  return [...picked];
}

function buildSuggestionsFromWindow(win, co, includeBonus, archiveDrawNos = null) {
  const { stats, uniqueCount } = windowStats(win, co, includeBonus);
  const hitsOf = (n) => stats[n - 1].hits;
  const windowDrawNos = win.map((d) => d.drawNo);
  const make = (sys, strat, rawNums, anchors, sourceDrawNos) => {
    const nums = rawNums.slice().sort((a, b) => a - b);
    return {
      id: `s${sys}-${strat.key}`,
      sys,
      strategyKey: strat.key,
      label: strat.label,
      note: strat.note,
      nums,
      cost: sys === 7 ? 7 : 28,
      lines: sys === 7 ? 7 : 28,
      anchors: anchors || [],
      // Every draw the pick was computed from (window-only when the strategy
      // provably ignored the archive co-occurrence matrix).
      sourceDrawNos: Array.isArray(sourceDrawNos) && sourceDrawNos.length ? sourceDrawNos.slice() : windowDrawNos.slice(),
      clusterHits: nums.filter((n) => hitsOf(n) > 0).length,
      archiveDerivedNums: nums.filter((n) => hitsOf(n) === 0),
      // Zero-window picks count as Archive-supported only when archive
      // co-occurrence actually backed them; a tie-break filler has coWithWin 0.
      archiveSupportedNums: nums.filter((n) => hitsOf(n) === 0 && stats[n - 1].coWithWin > 0),
    };
  };
  const build = (sys) => {
    const { ranking: clusterRanking, anchors } = rankingCluster(stats, co);
    const accepted = [];
    const pickOf = (ranking) => {
      const nums = diversify(ranking, sys, accepted);
      accepted.push(new Set(nums));
      return nums;
    };
    // The archive co-occurrence matrix (built over every loaded draw) feeds the
    // Cluster companions, the Band tie-break and the Recency filler when the
    // window cannot fill the system; only a within-window Recency pick is
    // window-only, so provenance must name the archive for the other picks.
    const archiveNos = Array.isArray(archiveDrawNos) && archiveDrawNos.length ? archiveDrawNos.slice() : windowDrawNos;
    return [
      make(sys, STRATEGIES[0], pickOf(rankingRecency(stats, uniqueCount, sys)), null, uniqueCount < sys ? archiveNos : windowDrawNos),
      make(sys, STRATEGIES[1], pickOf(rankingBand(stats)), null, archiveNos),
      make(sys, STRATEGIES[2], pickOf(clusterRanking), anchors, archiveNos),
    ];
  };
  return { stats, sys7: build(7), sys8: build(8) };
}

// Live suggestions over the newest K draws + full-archive co-occurrence. The
// Builders window accepts K up to BUILDER_MAX_K (6) without widening History or
// Rolling Basket, which keep the 1-5 clampK.
export function buildSystemSuggestions(draws, lookbackK = DEFAULT_K, includeBonus = true) {
  const sorted = normalizeDraws(draws);
  const K = clampBuilderK(lookbackK);
  if (sorted.length === 0) return { win: [], stats: [], activeCount: 0, sys7: [], sys8: [] };
  const win = sorted.slice(0, K);
  const co = buildCoMatrix(sorted, includeBonus);
  const { stats, sys7, sys8 } = buildSuggestionsFromWindow(win, co, includeBonus, sorted.map((d) => d.drawNo));
  return { win, stats, activeCount: stats.filter((s) => s.hits > 0).length, sys7, sys8 };
}

// ---------------------------------------------------------------------------
// Strictly causal walk-forward baseline
// ---------------------------------------------------------------------------

// For each K = 1..6 (Builders window) walk oldest -> newest. Target t is predicted from the K
// draws before it and the co-occurrence matrix of draws strictly before t; the matrix
// absorbs t only afterwards.
export function computeWalkForwardBaseline(draws, includeBonus = true) {
  const sorted = normalizeDraws(draws);
  const chrono = sorted.slice().reverse();
  const n = chrono.length;
  const byK = [];
  for (let k = MIN_K; k <= BUILDER_MAX_K; k++) {
    if (n <= k) { byK.push(null); continue; }
    const co = newCoMatrix();
    for (let t = 0; t < k; t++) addToCoMatrix(co, drawPool(chrono[t], includeBonus));
    const acc = {
      basket: 0, actual: 0, expected: 0, zero: 0,
      s7: 0, s8: 0,
      strat: { recency: [0, 0], band: [0, 0], cluster: [0, 0] },
    };
    let intervals = 0;
    for (let t = k; t < n; t++) {
      const target = chrono[t];
      const win = chrono.slice(t - k, t).reverse(); // newest-first
      const basket = new Set();
      win.forEach((d) => drawPool(d, includeBonus).forEach((x) => basket.add(x)));
      const targetPool = drawPool(target, includeBonus);
      const actual = targetPool.filter((x) => basket.has(x)).length;
      acc.basket += basket.size;
      acc.actual += actual;
      acc.expected += (targetPool.length * basket.size) / POOL_MAX;
      if (actual === 0) acc.zero++;
      const { sys7, sys8 } = buildSuggestionsFromWindow(win, co, includeBonus);
      const mainHits = (s) => s.nums.filter((x) => target.numbers.includes(x)).length;
      sys7.forEach((s) => { const h = mainHits(s); acc.strat[s.strategyKey][0] += h; acc.s7 += h / sys7.length; });
      sys8.forEach((s) => { const h = mainHits(s); acc.strat[s.strategyKey][1] += h; acc.s8 += h / sys8.length; });
      intervals++;
      addToCoMatrix(co, targetPool); // absorb the target only after predicting it
    }
    const mean = (x) => x / intervals;
    byK.push({
      k,
      intervals,
      avgBasket: mean(acc.basket),
      actualAvg: mean(acc.actual),
      expectedAvg: mean(acc.expected),
      zeroPct: (acc.zero / intervals) * 100,
      sys7AvgHits: mean(acc.s7),
      sys8AvgHits: mean(acc.s8),
      byStrategy: {
        recency: { s7: mean(acc.strat.recency[0]), s8: mean(acc.strat.recency[1]) },
        band: { s7: mean(acc.strat.band[0]), s8: mean(acc.strat.band[1]) },
        cluster: { s7: mean(acc.strat.cluster[0]), s8: mean(acc.strat.cluster[1]) },
      },
    });
  }
  return { totalDraws: n, byK };
}
