// drawStats — descriptive statistics, validation, and fairness tests over the
// historical 4D draw database. Descriptive, never predictive: nothing here
// changes the odds of the next draw, and every function says so where it matters.
//
// Sweep-day draws (results derived from Singapore Sweep prize endings) are
// excluded from descriptive statistics by default — flagged `isSweepDay: true`
// in the schema, while remaining valid for Records and slipReplay.

import {
  NUMBERS_PER_DRAW,
  NUMBER_SPACE,
  PATTERN_MIX,
  ORDINARY_PRIZES,
  IBET_PRIZES,
} from './constants.js';
import { permCount, ibetGroup } from './betMath.js';

export const pct = (p, dp = 2) => `${(p * 100).toFixed(dp)}%`;

const MONTHS = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

const STRUCTURE_META = [
  { id: '4-distinct', label: '4 distinct', permCount: 24 },
  { id: '1-pair', label: '1 pair', permCount: 12 },
  { id: '2-pairs', label: '2 pairs', permCount: 6 },
  { id: 'triple', label: 'Triple', permCount: 4 },
  { id: '4-alike', label: '4 alike', permCount: 1 },
];

const STRUCTURE_BY_PERM = Object.fromEntries(
  STRUCTURE_META.map(s => [
    s.permCount,
    {
      ...s,
      spaceCount: PATTERN_MIX[s.permCount],
      spaceShare: PATTERN_MIX[s.permCount] / NUMBER_SPACE,
    },
  ]),
);

const ALL_CANONICAL_PAIRS = (() => {
  const out = [];
  for (let a = 0; a <= 9; a++) {
    for (let b = a; b <= 9; b++) {
      out.push(`${a}${b}`);
    }
  }
  return out;
})();

const TIER_ORDER = [
  { key: '1st', tier: 'first', label: '1st' },
  { key: '2nd', tier: 'second', label: '2nd' },
  { key: '3rd', tier: 'third', label: '3rd' },
];

export function isValidFourDigit(value) {
  return typeof value === 'string' && /^\d{4}$/.test(value);
}

export function isValidDrawDate(dateStr) {
  if (typeof dateStr !== 'string') return false;
  const s = dateStr.trim();
  let y;
  let mo;
  let d;
  let m = s.match(/^(\d{1,2}) ([A-Za-z]{3}) (\d{4})$/);
  if (m) {
    mo = MONTHS[m[2].toLowerCase()];
    if (mo === undefined) return false;
    d = Number(m[1]);
    y = Number(m[3]);
  } else {
    m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return false;
    y = Number(m[1]);
    mo = Number(m[2]) - 1;
    d = Number(m[3]);
  }
  if (mo < 0 || mo > 11 || d < 1 || d > 31) return false;
  const dt = new Date(y, mo, d);
  return dt.getFullYear() === y && dt.getMonth() === mo && dt.getDate() === d;
}

function validatePrizeArrays(draw) {
  if (!draw || typeof draw !== 'object' || Array.isArray(draw)) {
    return 'draw is not an object';
  }
  if (typeof draw.isSweepDay !== 'boolean') {
    return 'isSweepDay must be boolean';
  }
  for (const k of ['1st', '2nd', '3rd']) {
    if (!isValidFourDigit(draw[k])) {
      return `invalid ${k} prize`;
    }
  }
  if (!Array.isArray(draw.starter) || draw.starter.length !== 10 || !draw.starter.every(isValidFourDigit)) {
    return 'starter must contain 10 four-digit strings';
  }
  if (!Array.isArray(draw.consolation) || draw.consolation.length !== 10 || !draw.consolation.every(isValidFourDigit)) {
    return 'consolation must contain 10 four-digit strings';
  }
  return null;
}

// Minimum draw-record contract enforced before hosted merge, CSV import, and
// inside analyzeDraws. Real non-Sweep official draws can occasionally repeat a
// winning number across the 23 prize slots (e.g. draws 5558 and 5543), so
// shape/date/flag/4-digit validation accepts all 23-slot official draws while
// distinct-draw recurrence counts distinct draws rather than slot duplicates.
export function validateDrawRecord(draw) {
  if (!draw || typeof draw !== 'object' || Array.isArray(draw)) {
    return { ok: false, reason: 'draw is not an object' };
  }
  if (!Number.isInteger(draw.drawNo) || draw.drawNo <= 0) {
    return { ok: false, reason: 'invalid drawNo' };
  }
  if (!isValidDrawDate(draw.date)) {
    return { ok: false, reason: 'invalid date' };
  }
  const prizeErr = validatePrizeArrays(draw);
  if (prizeErr) {
    return { ok: false, reason: prizeErr };
  }
  return {
    ok: true,
    draw: {
      drawNo: draw.drawNo,
      date: draw.date.trim(),
      isSweepDay: draw.isSweepDay,
      '1st': draw['1st'],
      '2nd': draw['2nd'],
      '3rd': draw['3rd'],
      starter: [...draw.starter],
      consolation: [...draw.consolation],
    },
  };
}

export function shouldAcceptHostedArchive(validDraws, prevBase) {
  const prevLen = Array.isArray(prevBase) ? prevBase.length : 0;
  if (!Array.isArray(validDraws) || validDraws.length === 0) {
    return { ok: false, reason: 'empty', prevLen, nextLen: 0 };
  }
  // A payload is applied wholesale (hostedDraws = valid) and later deduped by
  // drawNo, so repeated rows would silently collapse the archive.
  const uniqueNos = new Set(validDraws.map((d) => d && d.drawNo));
  if (uniqueNos.size !== validDraws.length) {
    return { ok: false, reason: 'duplicates', prevLen, nextLen: uniqueNos.size };
  }
  if (prevLen > 0 && validDraws.length < Math.floor(prevLen * 0.8)) {
    return { ok: false, reason: 'truncated', prevLen, nextLen: validDraws.length };
  }
  // Never let a scraper regression roll the archive back to older draws.
  const prevMax = prevLen > 0 ? Math.max(0, ...prevBase.map((d) => (d && d.drawNo) || 0)) : 0;
  const nextMax = Math.max(0, ...validDraws.map((d) => (d && d.drawNo) || 0));
  if (prevMax > 0 && nextMax < prevMax) {
    return { ok: false, reason: 'regressed', prevLen, nextLen: validDraws.length, prevMax, nextMax };
  }
  // A payload is applied wholesale, so it must keep every draw the session
  // already loaded: a partial payload missing a middle draw (while keeping the
  // newest) would otherwise pass the size check and silently drop draws.
  if (prevLen > 0) {
    const nextNos = new Set(validDraws.map((d) => d && d.drawNo));
    const missing = prevBase.filter((d) => d && d.drawNo != null && !nextNos.has(d.drawNo));
    if (missing.length > 0) {
      return {
        ok: false, reason: 'dropped', prevLen, nextLen: validDraws.length,
        droppedCount: missing.length, sample: missing[0].drawNo,
      };
    }
  }
  return { ok: true, prevLen, nextLen: validDraws.length };
}

function hasValidPrizeShape(draw) {
  return validatePrizeArrays(draw) === null;
}

// All 23 numbers of a draw as an array (zero-padded strings).
export function drawNumbers(draw) {
  return [
    draw['1st'], draw['2nd'], draw['3rd'],
    ...(draw.starter || []), ...(draw.consolation || []),
  ].map(n => String(n).padStart(4, '0'));
}

// Non-sweep draws, newest-first input expected but order-agnostic.
export function statsDraws(draws, { excludeSweep = true } = {}) {
  if (!Array.isArray(draws)) return [];
  return excludeSweep ? draws.filter(d => !d.isSweepDay) : draws;
}

// Per-position digit frequency: counts[digit] per bucket across draws.
// Top-3 buckets count the 4 positional digits of that prize; starter and
// consolation aggregate all 10 numbers × 4 positions.
export function digitFrequencies(draws, { excludeSweep = true } = {}) {
  const rows = statsDraws(draws, { excludeSweep });
  const freq = {
    first: zeros(10), second: zeros(10), third: zeros(10),
    starter: zeros(10), consolation: zeros(10),
  };
  const add = (bucket, number) => {
    String(number).padStart(4, '0').split('').forEach(dig => freq[bucket][Number(dig)]++);
  };
  for (const d of rows) {
    add('first', d['1st']);
    add('second', d['2nd']);
    add('third', d['3rd']);
    for (const n of d.starter || []) add('starter', n);
    for (const n of d.consolation || []) add('consolation', n);
  }
  return freq;
}

function zeros(n) { return Array.from({ length: n }, () => 0); }

// Chi-square test per digit position (0..3) across ALL 23 numbers (clause
// 4.1(a): digits are drawn positionally, so positional uniformity is the
// right fairness question). Sweep days excluded by default.
// Returns [{ position, drawsCounted, digitCount, chi2, df: 9, p, verdict }].
// Withholds verdict/p/chi2 (null) when no eligible draws are present.
export function chiSquareByPosition(draws, { excludeSweep = true } = {}) {
  const shaped = Array.isArray(draws) ? draws.filter(hasValidPrizeShape) : [];
  const rows = statsDraws(shaped, { excludeSweep });
  const counts = [zeros(10), zeros(10), zeros(10), zeros(10)];
  for (const d of rows) {
    for (const n of drawNumbers(d)) {
      n.split('').forEach((dig, idx) => counts[idx][Number(dig)]++);
    }
  }
  return counts.map((obs, position) => {
    const total = obs.reduce((a, b) => a + b, 0);
    if (total === 0) {
      return {
        position,
        drawsCounted: 0,
        digitCount: 0,
        chi2: null,
        df: 9,
        p: null,
        verdict: null,
      };
    }
    const expected = total / 10;
    const chi2 = obs.reduce((sum, o) => sum + (o - expected) ** 2 / expected, 0);
    const p = chiSquareUpperTail(chi2, 9);
    return {
      position,
      drawsCounted: rows.length,
      digitCount: total,
      chi2,
      df: 9,
      p,
      verdict: verdictFor(p),
    };
  });
}

// Plain-language verdict: p >= 0.05 means "consistent with a fair draw".
export function verdictFor(p) {
  if (p >= 0.05) return 'consistent';
  if (p >= 0.01) return 'watch';
  return 'outlier';
}

// Upper-tail p-value of chi-square: Q(df/2, x/2) via the regularized upper
// incomplete gamma (continued fraction for the upper region, series for the
// lower — the standard Numerical Recipes split).
export function chiSquareUpperTail(x, df) {
  if (x <= 0) return 1;
  const a = df / 2;
  const xx = x / 2;
  if (xx < a + 1) return 1 - lowerGammaSeries(a, xx);
  return upperGammaCF(a, xx);
}

function lowerGammaSeries(a, x) {
  let ap = a;
  let sum = 1 / a;
  let del = sum;
  for (let n = 1; n < 200; n++) {
    ap += 1;
    del *= x / ap;
    sum += del;
    if (Math.abs(del) < Math.abs(sum) * 1e-14) break;
  }
  return sum * Math.exp(-x + a * Math.log(x) - logGamma(a));
}

function upperGammaCF(a, x) {
  const FPMIN = 1e-300;
  let b = x + 1 - a;
  let c = 1 / FPMIN;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 200; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = b + an / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-14) break;
  }
  return Math.exp(-x + a * Math.log(x) - logGamma(a)) * h;
}

function logGamma(x) {
  const cof = [76.18009172947146, -86.50532032941677, 24.01409824083091,
    -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x;
  const tmp0 = x + 5.5;
  const tmp = tmp0 - (x + 0.5) * Math.log(tmp0);
  let ser = 1.000000000190015;
  for (let j = 0; j < 6; j++) ser += cof[j] / ++y;
  return -tmp + Math.log(2.5066282746310005 * ser / x);
}

// ---------- canonical combination, pair, and structure helpers --------------

export function familyKeyOf(number) {
  if (!isValidFourDigit(number)) return null;
  return number.split('').sort().join('');
}

export function structureOf(number) {
  if (!isValidFourDigit(number)) return null;
  return STRUCTURE_BY_PERM[permCount(number)] || null;
}

// Unordered pairs present in a 4-digit number, counted at most once per
// winning number (`00` requires at least two zeroes; `0001` -> ['00', '01']).
export function pairsOfNumber(number) {
  if (!isValidFourDigit(number)) return [];
  const d = number.split('');
  const seen = new Set();
  for (let i = 0; i < 4; i++) {
    for (let j = i + 1; j < 4; j++) {
      seen.add(d[i] <= d[j] ? `${d[i]}${d[j]}` : `${d[j]}${d[i]}`);
    }
  }
  return [...seen].sort();
}

function drawPrizeEntries(draw) {
  const out = [];
  for (const t of TIER_ORDER) {
    out.push({ number: draw[t.key], tier: t.tier, tierLabel: t.label });
  }
  for (const n of draw.starter) {
    out.push({ number: n, tier: 'starter', tierLabel: 'Starter' });
  }
  for (const n of draw.consolation) {
    out.push({ number: n, tier: 'consolation', tierLabel: 'Consolation' });
  }
  return out;
}

function normalizeWindow(window) {
  if (window === 'all') return 'all';
  const n = Number(window);
  if (Number.isInteger(n) && n > 0) return n;
  return 30;
}

function groupEvidenceByDraw(evidence) {
  const byDraw = new Map();
  for (const ev of evidence) {
    let entry = byDraw.get(ev.drawNo);
    if (!entry) {
      entry = { drawNo: ev.drawNo, date: ev.date, items: [] };
      byDraw.set(ev.drawNo, entry);
    }
    entry.items.push({ number: ev.number, tier: ev.tier, tierLabel: ev.tierLabel });
  }
  return [...byDraw.values()];
}

// ---------- shared descriptive analysis snapshot ----------------------------

export function analyzeDraws(draws, { window = 30, excludeSweep = true } = {}) {
  const windowRequested = normalizeWindow(window);
  const rawList = Array.isArray(draws) ? draws : [];

  let drawsExcludedInvalid = 0;
  const byDrawNo = new Map();
  for (const raw of rawList) {
    const res = validateDrawRecord(raw);
    if (!res.ok) {
      drawsExcludedInvalid++;
      continue;
    }
    byDrawNo.set(res.draw.drawNo, res.draw);
  }

  const validSorted = [...byDrawNo.values()].sort((a, b) => b.drawNo - a.drawNo);
  const drawsLoaded = validSorted.length;
  const newestLoaded = validSorted[0]
    ? { drawNo: validSorted[0].drawNo, date: validSorted[0].date, isSweepDay: validSorted[0].isSweepDay }
    : null;

  const drawsExcludedSweep = excludeSweep ? validSorted.filter(d => d.isSweepDay).length : 0;
  const eligibleAll = excludeSweep ? validSorted.filter(d => !d.isSweepDay) : validSorted;
  const drawsEligibleTotal = eligibleAll.length;
  const newestEligible = eligibleAll[0]
    ? { drawNo: eligibleAll[0].drawNo, date: eligibleAll[0].date }
    : null;

  const windowDraws = windowRequested === 'all'
    ? eligibleAll
    : eligibleAll.slice(0, windowRequested);
  const drawsAnalyzed = windowDraws.length;
  const observations = drawsAnalyzed * NUMBERS_PER_DRAW;
  const digitObservations = observations * 4;
  const dateRange = drawsAnalyzed > 0
    ? {
        newestDrawNo: windowDraws[0].drawNo,
        newestDate: windowDraws[0].date,
        oldestDrawNo: windowDraws[drawsAnalyzed - 1].drawNo,
        oldestDate: windowDraws[drawsAnalyzed - 1].date,
      }
    : null;

  const exactMap = new Map();
  const familyMap = new Map();
  const rollAnchorMap = new Map();
  const pairMap = new Map(
    ALL_CANONICAL_PAIRS.map(pair => {
      const isDouble = pair[0] === pair[1];
      return [
        pair,
        {
          pair,
          isDouble,
          baselineShare: isDouble ? 0.0523 : 0.0974,
          hits: 0,
          drawSet: new Set(),
          matchingMap: new Map(),
          evidence: [],
        },
      ];
    }),
  );
  const digitBuckets = Array.from({ length: 10 }, (_, idx) => ({
    digit: String(idx),
    occurrences: 0,
    numbersContaining: 0,
    positionCounts: [0, 0, 0, 0],
    matchingMap: new Map(),
  }));
  const structureMap = new Map(
    STRUCTURE_META.map(s => [
      s.id,
      {
        ...STRUCTURE_BY_PERM[s.permCount],
        hits: 0,
        drawSet: new Set(),
        matchingMap: new Map(),
      },
    ]),
  );

  windowDraws.forEach((draw, drawIdx) => {
    const entries = drawPrizeEntries(draw);
    for (const item of entries) {
      const num = item.number;
      const fk = familyKeyOf(num);
      const perms = permCount(num);
      const struct = STRUCTURE_BY_PERM[perms];

      // Exact number aggregation
      let ex = exactMap.get(num);
      if (!ex) {
        ex = {
          number: num,
          familyKey: fk,
          permCount: perms,
          structure: struct.id,
          structureLabel: struct.label,
          hits: 0,
          drawSet: new Set(),
          lastSeenIndex: drawIdx,
          lastSeenDrawNo: draw.drawNo,
          lastSeenDate: draw.date,
          evidence: [],
        };
        exactMap.set(num, ex);
      }
      ex.hits++;
      ex.drawSet.add(draw.drawNo);
      ex.evidence.push({
        drawNo: draw.drawNo,
        date: draw.date,
        number: num,
        tier: item.tier,
        tierLabel: item.tierLabel,
      });

      // Permutation family aggregation
      let fam = familyMap.get(fk);
      if (!fam) {
        fam = {
          familyKey: fk,
          permCount: perms,
          structure: struct.id,
          structureLabel: struct.label,
          hits: 0,
          drawSet: new Set(),
          arrangements: new Map(),
          lastSeenIndex: drawIdx,
          lastSeenDrawNo: draw.drawNo,
          lastSeenDate: draw.date,
          evidence: [],
        };
        familyMap.set(fk, fam);
      }
      fam.hits++;
      fam.drawSet.add(draw.drawNo);
      fam.arrangements.set(num, (fam.arrangements.get(num) || 0) + 1);
      fam.evidence.push({
        drawNo: draw.drawNo,
        date: draw.date,
        number: num,
        tier: item.tier,
        tierLabel: item.tierLabel,
      });

      // 4D Roll anchor aggregation (3 fixed digits + 4th digit rolls, matching ROLL_POSITION = 3)
      const prefix = num.slice(0, 3);
      const rollKey = `${prefix}_`;
      let ra = rollAnchorMap.get(rollKey);
      if (!ra) {
        ra = {
          rollKey,
          prefix,
          hits: 0,
          drawSet: new Set(),
          endings: new Set(),
          matchingMap: new Map(),
          lastSeenIndex: drawIdx,
          lastSeenDrawNo: draw.drawNo,
          lastSeenDate: draw.date,
          evidence: [],
        };
        rollAnchorMap.set(rollKey, ra);
      }
      ra.hits++;
      ra.drawSet.add(draw.drawNo);
      ra.endings.add(num[3]);
      ra.matchingMap.set(num, (ra.matchingMap.get(num) || 0) + 1);
      ra.evidence.push({
        drawNo: draw.drawNo,
        date: draw.date,
        number: num,
        tier: item.tier,
        tierLabel: item.tierLabel,
      });

      // Unordered pair presence (at most once per winning number)
      for (const pair of pairsOfNumber(num)) {
        const pRec = pairMap.get(pair);
        pRec.hits++;
        pRec.drawSet.add(draw.drawNo);
        pRec.matchingMap.set(num, (pRec.matchingMap.get(num) || 0) + 1);
        pRec.evidence.push({
          drawNo: draw.drawNo,
          date: draw.date,
          number: num,
          tier: item.tier,
          tierLabel: item.tierLabel,
        });
      }

      // Digit occurrences (4N total) + numbersContaining (<= N per digit)
      const seenDigitsInNum = new Set();
      for (let pos = 0; pos < 4; pos++) {
        const dIdx = Number(num[pos]);
        const dRec = digitBuckets[dIdx];
        dRec.occurrences++;
        dRec.positionCounts[pos]++;
        if (!seenDigitsInNum.has(dIdx)) {
          seenDigitsInNum.add(dIdx);
          dRec.numbersContaining++;
          dRec.matchingMap.set(num, (dRec.matchingMap.get(num) || 0) + 1);
        }
      }

      // Structure counts (N total)
      const sRec = structureMap.get(struct.id);
      sRec.hits++;
      sRec.drawSet.add(draw.drawNo);
      sRec.matchingMap.set(num, (sRec.matchingMap.get(num) || 0) + 1);
    }
  });

  const exactNumbers = [...exactMap.values()]
    .map(ex => ({
      number: ex.number,
      familyKey: ex.familyKey,
      permCount: ex.permCount,
      structure: ex.structure,
      structureLabel: ex.structureLabel,
      hits: ex.hits,
      drawCount: ex.drawSet.size,
      rate: observations > 0 ? ex.hits / observations : 0,
      lastSeenGap: ex.lastSeenIndex,
      lastSeenDrawNo: ex.lastSeenDrawNo,
      lastSeenDate: ex.lastSeenDate,
      isExactRepeat: ex.drawSet.size >= 2,
      evidence: ex.evidence,
      draws: groupEvidenceByDraw(ex.evidence),
    }))
    .sort((a, b) => b.hits - a.hits || a.number.localeCompare(b.number));

  const byExact = Object.fromEntries(exactNumbers.map(e => [e.number, e]));

  const families = [...familyMap.values()]
    .map(fam => {
      const observedArrangements = [...fam.arrangements.keys()]
        .map(num => byExact[num])
        .sort((a, b) => b.hits - a.hits || a.number.localeCompare(b.number));
      const drawCount = fam.drawSet.size;
      const distinctArrangementsSeen = observedArrangements.length;
      const hasCrossDrawRecurrence = drawCount >= 2;
      const hasExactRepeat = observedArrangements.some(a => a.drawCount >= 2);
      // Implements PLAN changed-order repeat (two distinct arrangements seen across >=2 distinct draws):
      // if draw 1 has A != B and draw 2 has any C, C differs from at least one of A or B.
      const hasChangedOrderRepeat = drawCount >= 2 && distinctArrangementsSeen >= 2;
      return {
        familyKey: fam.familyKey,
        permCount: fam.permCount,
        structure: fam.structure,
        structureLabel: fam.structureLabel,
        hits: fam.hits,
        drawCount,
        rate: observations > 0 ? fam.hits / observations : 0,
        observedArrangements,
        distinctArrangementsSeen,
        hasCrossDrawRecurrence,
        hasExactRepeat,
        hasChangedOrderRepeat,
        lastSeenGap: fam.lastSeenIndex,
        lastSeenDrawNo: fam.lastSeenDrawNo,
        lastSeenDate: fam.lastSeenDate,
        evidence: fam.evidence,
        draws: groupEvidenceByDraw(fam.evidence),
      };
    })
    .sort((a, b) => b.hits - a.hits || a.familyKey.localeCompare(b.familyKey));

  const byFamily = Object.fromEntries(families.map(f => [f.familyKey, f]));

  const toMatchingList = (matchingMap) => [...matchingMap.keys()]
    .map(num => byExact[num])
    .sort((a, b) => b.hits - a.hits || a.number.localeCompare(b.number));

  const pairs = [...pairMap.values()]
    .map(p => ({
      pair: p.pair,
      isDouble: p.isDouble,
      baselineShare: p.baselineShare,
      hits: p.hits,
      rate: observations > 0 ? p.hits / observations : 0,
      drawCount: p.drawSet.size,
      matchingNumbers: toMatchingList(p.matchingMap),
      evidence: p.evidence,
      draws: groupEvidenceByDraw(p.evidence),
    }))
    .sort((a, b) => b.hits - a.hits || a.pair.localeCompare(b.pair));

  const byPair = Object.fromEntries(pairs.map(p => [p.pair, p]));

  const digitItems = digitBuckets.map(d => ({
    digit: d.digit,
    occurrences: d.occurrences,
    share: digitObservations > 0 ? d.occurrences / digitObservations : 0,
    numbersContaining: d.numbersContaining,
    numberRate: observations > 0 ? d.numbersContaining / observations : 0,
    positionCounts: d.positionCounts,
    positionShares: d.positionCounts.map(c => (observations > 0 ? c / observations : 0)),
    matchingNumbers: toMatchingList(d.matchingMap),
  }));

  const digitsRanked = [...digitItems].sort(
    (a, b) => b.occurrences - a.occurrences || a.digit.localeCompare(b.digit),
  );
  const maxDigitOcc = digitObservations > 0 ? Math.max(...digitItems.map(d => d.occurrences)) : null;
  const minDigitOcc = digitObservations > 0 ? Math.min(...digitItems.map(d => d.occurrences)) : null;
  const mostObservedDigits = maxDigitOcc === null
    ? []
    : digitItems.filter(d => d.occurrences === maxDigitOcc);
  const leastObservedDigits = minDigitOcc === null
    ? []
    : digitItems.filter(d => d.occurrences === minDigitOcc);

  const digits = {
    items: digitItems,
    ranked: digitsRanked,
    mostObserved: mostObservedDigits,
    leastObserved: leastObservedDigits,
    positionTotals: [observations, observations, observations, observations],
  };

  const structures = STRUCTURE_META.map(meta => {
    const s = structureMap.get(meta.id);
    return {
      id: s.id,
      label: s.label,
      permCount: s.permCount,
      spaceCount: s.spaceCount,
      spaceShare: s.spaceShare,
      hits: s.hits,
      share: observations > 0 ? s.hits / observations : 0,
      expectedInWindow: observations * s.spaceShare,
      drawCount: s.drawSet.size,
      matchingNumbers: toMatchingList(s.matchingMap),
    };
  });

  const rollAnchors = [...rollAnchorMap.values()]
    .map(ra => ({
      rollKey: ra.rollKey,
      prefix: ra.prefix,
      hits: ra.hits,
      drawCount: ra.drawSet.size,
      distinctEndingsSeen: ra.endings.size,
      observedEndings: [...ra.endings].sort(),
      rate: observations > 0 ? ra.hits / observations : 0,
      expectedInWindow: observations * (10 / NUMBER_SPACE),
      lastSeenGap: ra.lastSeenIndex,
      lastSeenDrawNo: ra.lastSeenDrawNo,
      lastSeenDate: ra.lastSeenDate,
      matchingNumbers: toMatchingList(ra.matchingMap),
      evidence: ra.evidence,
      draws: groupEvidenceByDraw(ra.evidence),
    }))
    .sort((a, b) => b.hits - a.hits || b.distinctEndingsSeen - a.distinctEndingsSeen || a.rollKey.localeCompare(b.rollKey));

  const byRollAnchor = Object.fromEntries(rollAnchors.map(r => [r.rollKey, r]));

  const repeats = {
    crossDrawFamilies: families
      .filter(f => f.hasCrossDrawRecurrence)
      .sort((a, b) => b.drawCount - a.drawCount || b.hits - a.hits || a.familyKey.localeCompare(b.familyKey)),
    exactRepeats: exactNumbers
      .filter(e => e.isExactRepeat)
      .sort((a, b) => b.drawCount - a.drawCount || b.hits - a.hits || a.number.localeCompare(b.number)),
    changedOrderRepeats: families
      .filter(f => f.hasChangedOrderRepeat)
      .sort((a, b) => b.drawCount - a.drawCount || b.distinctArrangementsSeen - a.distinctArrangementsSeen || a.familyKey.localeCompare(b.familyKey)),
  };

  return {
    windowRequested,
    drawsLoaded,
    drawsExcludedInvalid,
    drawsExcludedSweep,
    drawsEligibleTotal,
    drawsAnalyzed,
    observations,
    digitObservations,
    dateRange,
    newestLoaded,
    newestEligible,
    eligibleDraws: eligibleAll,
    windowDraws,
    exactNumbers,
    families,
    rollAnchors,
    pairs,
    digits,
    structures,
    repeats,
    byExact,
    byFamily,
    byRollAnchor,
    byPair,
  };
}

// ---------- exact-number context derived from shared snapshot ---------------

export function betTradeoffsFor(number) {
  if (!isValidFourDigit(number)) return null;
  const perms = permCount(number);
  const group = ibetGroup(number);
  const struct = structureOf(number);
  const rollPrefix = number.slice(0, 3);
  const ibetTable = group !== null ? IBET_PRIZES[group] : null;

  return {
    number,
    permCount: perms,
    structure: struct,
    ordinary: {
      offered: true,
      costPerDollar: 1,
      coveredCount: 1,
      bigFirst: ORDINARY_PRIZES.big.first,
      smallFirst: ORDINARY_PRIZES.small.first,
      shortNote: `Exact ${number} only (23 Big / 3 Small prizes)`,
    },
    system: {
      offered: perms > 1,
      costPerDollar: perms > 1 ? perms : null,
      coveredCount: perms,
      bigFirst: perms > 1 ? ORDINARY_PRIZES.big.first : null,
      smallFirst: perms > 1 ? ORDINARY_PRIZES.small.first : null,
      shortNote: perms === 1
        ? 'Not offered (Rule 2.5 — 1 arrangement)'
        : `${perms}× stake, Ordinary prizes`,
    },
    ibet: {
      offered: group !== null,
      costPerDollar: group !== null ? 1 : null,
      coveredCount: perms,
      bigFirst: ibetTable ? ibetTable.big.first : null,
      smallFirst: ibetTable ? ibetTable.small.first : null,
      shortNote: group === null
        ? 'Not offered (Rule 2.5 — 1 arrangement)'
        : `${group}-perm table · lower variance per $1 than Ordinary`,
    },
    roll: {
      offered: true,
      costPerDollar: 10,
      coveredCount: 10,
      rollPattern: `${rollPrefix}_`,
      bigFirst: ORDINARY_PRIZES.big.first,
      smallFirst: ORDINARY_PRIZES.small.first,
      shortNote: `4th digit rolls (${rollPrefix}0–${rollPrefix}9)`,
    },
  };
}

export function numberContextFromAnalysis(number, analysis) {
  if (!isValidFourDigit(number) || !analysis) return null;
  const familyKey = familyKeyOf(number);
  const perms = permCount(number);
  const struct = structureOf(number);
  const exact = analysis.byExact?.[number] || null;
  const family = analysis.byFamily?.[familyKey] || null;

  const digitCountsInNumber = {};
  const uniqueDigits = [];
  for (const ch of number) {
    digitCountsInNumber[ch] = (digitCountsInNumber[ch] || 0) + 1;
    if (digitCountsInNumber[ch] === 1) uniqueDigits.push(ch);
  }

  const digits = uniqueDigits.map(ch => {
    const item = analysis.digits?.items?.[Number(ch)];
    return {
      digit: ch,
      countInNumber: digitCountsInNumber[ch],
      occurrences: item ? item.occurrences : 0,
      share: item ? item.share : 0,
      numbersContaining: item ? item.numbersContaining : 0,
      positionCounts: item ? item.positionCounts : [0, 0, 0, 0],
    };
  });

  const pairs = pairsOfNumber(number).map(pair => {
    const p = analysis.byPair?.[pair];
    return {
      pair,
      isDouble: pair[0] === pair[1],
      baselineShare: p ? p.baselineShare : (pair[0] === pair[1] ? 0.0523 : 0.0974),
      hits: p ? p.hits : 0,
      rate: p ? p.rate : 0,
      drawCount: p ? p.drawCount : 0,
    };
  });

  return {
    number,
    familyKey,
    permCount: perms,
    structure: struct,
    drawsAnalyzed: analysis.drawsAnalyzed,
    observations: analysis.observations,
    exactHits: exact ? exact.hits : 0,
    exactDrawCount: exact ? exact.drawCount : 0,
    exactRate: exact ? exact.rate : 0,
    exactDraws: exact ? exact.draws : [],
    exactEvidence: exact ? exact.evidence : [],
    lastSeenGap: exact ? exact.lastSeenGap : null,
    lastSeenDrawNo: exact ? exact.lastSeenDrawNo : null,
    lastSeenDate: exact ? exact.lastSeenDate : null,
    familyHits: family ? family.hits : 0,
    familyDrawCount: family ? family.drawCount : 0,
    familyRate: family ? family.rate : 0,
    observedArrangements: family ? family.observedArrangements : [],
    hasCrossDrawRecurrence: family ? family.hasCrossDrawRecurrence : false,
    hasExactRepeat: exact ? exact.isExactRepeat : false,
    hasChangedOrderRepeat: family ? family.hasChangedOrderRepeat : false,
    digits,
    pairs,
    betTradeoffs: betTradeoffsFor(number),
  };
}

function emptyExactRecord(num) {
  const fk = familyKeyOf(num);
  const perms = permCount(num);
  const struct = structureOf(num);
  return {
    number: num,
    familyKey: fk,
    permCount: perms,
    structure: struct.id,
    structureLabel: struct.label,
    hits: 0,
    drawCount: 0,
    rate: 0,
    lastSeenGap: null,
    lastSeenDrawNo: null,
    lastSeenDate: null,
    isExactRepeat: false,
    evidence: [],
    draws: [],
  };
}

function emptyFamilyRecord(fk) {
  const perms = permCount(fk);
  const struct = structureOf(fk);
  return {
    familyKey: fk,
    permCount: perms,
    structure: struct.id,
    structureLabel: struct.label,
    hits: 0,
    drawCount: 0,
    rate: 0,
    observedArrangements: [],
    distinctArrangementsSeen: 0,
    hasCrossDrawRecurrence: false,
    hasExactRepeat: false,
    hasChangedOrderRepeat: false,
    lastSeenGap: null,
    lastSeenDrawNo: null,
    lastSeenDate: null,
    evidence: [],
    draws: [],
  };
}

function emptyRollRecord(rollKey, observations = 0) {
  return {
    rollKey,
    prefix: rollKey.slice(0, 3),
    hits: 0,
    drawCount: 0,
    distinctEndingsSeen: 0,
    observedEndings: [],
    rate: 0,
    expectedInWindow: observations * (10 / NUMBER_SPACE),
    lastSeenGap: null,
    lastSeenDrawNo: null,
    lastSeenDate: null,
    matchingNumbers: [],
    evidence: [],
    draws: [],
  };
}

export function deriveLinkedFocusSummary(selection, analysis) {
  if (!analysis || analysis.drawsAnalyzed === 0) return null;

  const topExact = analysis.exactNumbers[0] || null;
  const topFamily = analysis.families[0] || null;
  const topRoll = analysis.rollAnchors[0] || null;
  // "Top structure" is the most observed structure in the window (ties keep
  // STRUCTURE_META order), not the positional first entry.
  const topStructure = analysis.structures.reduce(
    (best, s) => (best == null || s.hits > best.hits ? s : best),
    null,
  );

  const makeFocus = (overrides) => ({
    isFocused: true,
    focusKind: 'overview',
    focusKey: null,
    focusLabel: 'Window leaders',
    exact: null,
    family: null,
    roll: null,
    structure: topStructure,
    digit: null,
    digitPos: null,
    pair: null,
    highlightDigits: [],
    highlightPositions: null,
    matchingNumbersSet: null,
    matchingFamiliesSet: null,
    matchingPrefixesSet: null,
    matchingStructureId: null,
    ...overrides,
  });

  const resolveSlots = ({ exactKey = null, familyKey = null, rollKey = null, structureId = null } = {}) => {
    const exact = exactKey ? (analysis.byExact?.[exactKey] || emptyExactRecord(exactKey)) : null;
    const fk = familyKey || exact?.familyKey || null;
    const family = fk ? (analysis.byFamily?.[fk] || emptyFamilyRecord(fk)) : null;
    const rk = rollKey || (exactKey ? `${exactKey.slice(0, 3)}_` : null);
    const roll = rk ? (analysis.byRollAnchor?.[rk] || emptyRollRecord(rk, analysis.observations)) : null;
    const sid = structureId || exact?.structure || family?.structure || null;
    const structure = (sid && analysis.structures.find(s => s.id === sid)) || topStructure;
    return { exact, family, roll, structure };
  };

  if (!selection) {
    // Window Overview: the hero card still describes one subject — the top
    // exact number together with ITS OWN family (the independent family leader
    // is a different card's subject, never a label on this exact number).
    const overviewFamily = topExact?.familyKey
      ? (analysis.byFamily?.[topExact.familyKey] || emptyFamilyRecord(topExact.familyKey))
      : topFamily;
    return makeFocus({
      isFocused: false,
      exact: topExact,
      family: overviewFamily,
      roll: topRoll,
      structure: topStructure,
    });
  }

  if (selection.kind === 'exact' && isValidFourDigit(selection.key)) {
    const num = selection.key;
    const { exact, family, roll, structure } = resolveSlots({ exactKey: num });
    return makeFocus({
      focusKind: 'exact',
      focusKey: num,
      focusLabel: `Number ${num}`,
      exact,
      family,
      roll,
      structure,
      highlightDigits: [...new Set(num.split(''))],
      highlightPositions: num.split(''),
      matchingNumbersSet: new Set([num, ...family.observedArrangements.map(a => a.number)]),
      matchingFamiliesSet: new Set([family.familyKey]),
      matchingPrefixesSet: new Set([roll.rollKey, ...family.observedArrangements.map(a => `${a.number.slice(0, 3)}_`)]),
      matchingStructureId: exact.structure,
    });
  }

  if (selection.kind === 'family' && analysis.byFamily?.[selection.key]) {
    const fam = analysis.byFamily[selection.key];
    const topArrNum = fam.observedArrangements[0]?.number || fam.familyKey;
    const prefixCounts = new Map();
    for (const arr of fam.observedArrangements) {
      const rk = `${arr.number.slice(0, 3)}_`;
      prefixCounts.set(rk, (prefixCounts.get(rk) || 0) + arr.hits);
    }
    const bestRollKey = [...prefixCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] || `${topArrNum.slice(0, 3)}_`;
    const { exact, family, roll, structure } = resolveSlots({
      exactKey: topArrNum,
      familyKey: fam.familyKey,
      rollKey: bestRollKey,
      structureId: fam.structure,
    });
    return makeFocus({
      focusKind: 'family',
      focusKey: family.familyKey,
      focusLabel: `Family ${family.familyKey}`,
      exact,
      family,
      roll,
      structure,
      highlightDigits: [...new Set(family.familyKey.split(''))],
      matchingNumbersSet: new Set(family.observedArrangements.map(a => a.number)),
      matchingFamiliesSet: new Set([family.familyKey]),
      matchingPrefixesSet: new Set(family.observedArrangements.map(a => `${a.number.slice(0, 3)}_`)),
      matchingStructureId: family.structure,
    });
  }

  if (selection.kind === 'rollAnchor' && /^\d{3}_$/.test(String(selection.key))) {
    const rollKey = selection.key;
    const existingRoll = analysis.byRollAnchor?.[rollKey] || emptyRollRecord(rollKey, analysis.observations);
    const topMatchNum = existingRoll.matchingNumbers[0]?.number || `${existingRoll.prefix}0`;
    const famKeys = new Set(existingRoll.matchingNumbers.map(m => familyKeyOf(m.number)));
    // Every card slot describes one subject: the roll's top matching number.
    const { exact, family, roll, structure } = resolveSlots({
      exactKey: topMatchNum,
      rollKey,
    });
    return makeFocus({
      focusKind: 'rollAnchor',
      focusKey: rollKey,
      focusLabel: `4D Roll ${rollKey}`,
      exact,
      family,
      roll,
      structure,
      highlightDigits: [...new Set(roll.prefix.split(''))],
      highlightPositions: [roll.prefix[0], roll.prefix[1], roll.prefix[2], null],
      matchingNumbersSet: new Set(roll.matchingNumbers.map(m => m.number)),
      matchingFamiliesSet: famKeys.size > 0 ? famKeys : new Set([family.familyKey]),
      matchingPrefixesSet: new Set([rollKey]),
      matchingStructureId: exact.structure,
    });
  }

  if (selection.kind === 'structure') {
    const structure = analysis.structures.find(s => s.id === selection.key);
    if (structure) {
      const matchingNums = new Set(structure.matchingNumbers.map(m => m.number));
      const exact = structure.matchingNumbers[0] ? analysis.byExact?.[structure.matchingNumbers[0].number] : null;
      // Keep exact and family one subject: prefer the exact number's own family.
      const family = (exact?.familyKey ? analysis.byFamily?.[exact.familyKey] : null)
        || analysis.families.find(f => f.structure === structure.id) || null;
      const roll = analysis.rollAnchors.find(r => r.matchingNumbers.some(m => matchingNums.has(m.number))) || null;
      return makeFocus({
        focusKind: 'structure',
        focusKey: structure.id,
        focusLabel: structure.label,
        exact,
        family,
        roll,
        structure,
        matchingNumbersSet: matchingNums,
        matchingFamiliesSet: new Set(analysis.families.filter(f => f.structure === structure.id).map(f => f.familyKey)),
        matchingPrefixesSet: new Set(structure.matchingNumbers.map(m => `${m.number.slice(0, 3)}_`)),
        matchingStructureId: structure.id,
      });
    }
  }

  if (selection.kind === 'digit') {
    const digitRec = analysis.digits?.items?.[Number(selection.key)];
    if (digitRec) {
      const d = digitRec.digit;
      const matchingNums = new Set(digitRec.matchingNumbers.map(m => m.number));
      const exact = digitRec.matchingNumbers[0] ? analysis.byExact?.[digitRec.matchingNumbers[0].number] : null;
      const family = (exact?.familyKey ? analysis.byFamily?.[exact.familyKey] : null)
        || analysis.families.find(f => f.familyKey.includes(d)) || null;
      const roll = analysis.rollAnchors.find(r => r.prefix.includes(d) || r.matchingNumbers.some(m => m.number.includes(d))) || null;
      const structure = exact ? analysis.structures.find(s => s.id === exact.structure) : topStructure;
      return makeFocus({
        focusKind: 'digit',
        focusKey: d,
        focusLabel: `Digit ${d}`,
        exact,
        family,
        roll,
        structure,
        digit: digitRec,
        highlightDigits: [d],
        matchingNumbersSet: matchingNums,
        matchingFamiliesSet: new Set(analysis.families.filter(f => f.familyKey.includes(d)).map(f => f.familyKey)),
        matchingPrefixesSet: new Set(
          analysis.rollAnchors
            .filter(r => r.prefix.includes(d) || r.matchingNumbers.some(m => m.number.includes(d)))
            .map(r => r.rollKey),
        ),
        matchingStructureId: exact?.structure || family?.structure || null,
      });
    }
  }

  if (selection.kind === 'digitPos') {
    const m = /^([0-3]):([0-9])$/.exec(String(selection.key || ''));
    if (m) {
      const pos = Number(m[1]);
      const d = m[2];
      const digitRec = analysis.digits?.items?.[Number(d)];
      if (digitRec) {
        const pattern = [0, 1, 2, 3].map(i => (i === pos ? d : '_')).join('');
        const posLabel = ['1st', '2nd', '3rd', '4th'][pos];
        const hits = digitRec.positionCounts[pos];
        const share = digitRec.positionShares[pos];
        const expected = analysis.observations * 0.1;
        const dev = share - 0.1;
        const matchingExact = analysis.exactNumbers.filter(e => e.number[pos] === d);
        const matchingNums = new Set(matchingExact.map(e => e.number));
        const matchingFams = new Set(matchingExact.map(e => e.familyKey));
        const matchingPrefixes = new Set(matchingExact.map(e => `${e.number.slice(0, 3)}_`));
        const topMatch = matchingExact[0] || null;
        const { exact, family, roll, structure } = topMatch
          ? resolveSlots({ exactKey: topMatch.number })
          : { exact: null, family: null, roll: null, structure: topStructure };
        return makeFocus({
          focusKind: 'digitPos',
          focusKey: `${pos}:${d}`,
          focusLabel: `${posLabel} digit ${d} (${pattern})`,
          exact,
          family,
          roll,
          structure,
          matchingStructureId: structure?.id || null,
          digit: digitRec,
          digitPos: {
            pos,
            digit: d,
            pattern,
            hits,
            share,
            expected,
            dev,
            matchingNumbers: matchingExact,
          },
          highlightDigits: [d],
          highlightPositions: [0, 1, 2, 3].map(i => (i === pos ? d : null)),
          matchingNumbersSet: matchingNums,
          matchingFamiliesSet: matchingFams,
          matchingPrefixesSet: matchingPrefixes,
        });
      }
    }
  }

  if (selection.kind === 'pair' && analysis.byPair?.[selection.key]) {
    const pairRec = analysis.byPair[selection.key];
    const matchingNums = new Set(pairRec.matchingNumbers.map(m => m.number));
    const exact = pairRec.matchingNumbers[0] ? analysis.byExact?.[pairRec.matchingNumbers[0].number] : null;
    const family = (exact?.familyKey ? analysis.byFamily?.[exact.familyKey] : null)
      || analysis.families.find(f => f.observedArrangements.some(a => matchingNums.has(a.number))) || null;
    const roll = analysis.rollAnchors.find(r => r.matchingNumbers.some(m => matchingNums.has(m.number))) || null;
    const structure = exact ? analysis.structures.find(s => s.id === exact.structure) : topStructure;
    const uniqueDigits = pairRec.pair[0] === pairRec.pair[1] ? [pairRec.pair[0]] : [pairRec.pair[0], pairRec.pair[1]];
    return makeFocus({
      focusKind: 'pair',
      focusKey: pairRec.pair,
      focusLabel: `Pair ${pairRec.pair}`,
      exact,
      family,
      roll,
      structure,
      pair: pairRec,
      highlightDigits: uniqueDigits,
      matchingNumbersSet: matchingNums,
      matchingFamiliesSet: new Set(
        analysis.families
          .filter(f => f.observedArrangements.some(a => matchingNums.has(a.number)))
          .map(f => f.familyKey),
      ),
      matchingPrefixesSet: new Set(
        analysis.rollAnchors
          .filter(r => r.matchingNumbers.some(m => matchingNums.has(m.number)))
          .map(r => r.rollKey),
      ),
      matchingStructureId: exact?.structure || null,
    });
  }

  return null;
}

// ---------- archive context for legacy callers (descriptive only) -----------

// Times a number appeared in the archive vs expected (draws × 23/10000 on
// non-sweep days), the last-seen gap, and its perm/bet-type profile.
export function numberInsights(number, draws, { excludeSweep = true } = {}) {
  const n = String(number).padStart(4, '0');
  const rows = statsDraws(draws, { excludeSweep });
  // rows are newest-first per app convention.
  let lastSeenIndex = -1;
  let timesSeen = 0;
  let lastSeenDrawNo = null;
  rows.forEach((d, idx) => {
    if (drawNumbers(d).includes(n)) {
      timesSeen++;
      if (lastSeenIndex === -1) {
        lastSeenIndex = idx;
        lastSeenDrawNo = d.drawNo;
      }
    }
  });
  return {
    number: n,
    drawsAnalyzed: rows.length,
    timesSeen,
    expectedTimes: rows.length * NUMBERS_PER_DRAW / NUMBER_SPACE,
    lastSeenDrawNo,
    lastSeenGap: lastSeenIndex === -1 ? null : lastSeenIndex,
    permCount: permCountOf(n),
    betAdvice: betAdviceFor(n),
  };
}

function permCountOf(n) {
  const counts = {};
  for (const d of n) counts[d] = (counts[d] || 0) + 1;
  let divisor = 1;
  for (const c of Object.values(counts)) divisor *= factorialOf(c);
  return 24 / divisor;
}

function factorialOf(x) { let f = 1; for (let i = 2; i <= x; i++) f *= i; return f; }

// Honest, rule-based (not predictive) bet-type notes.
export function betAdviceFor(number) {
  const n = String(number).padStart(4, '0');
  if (/^(\d)\1{3}$/.test(n)) {
    return `${n} has a single permutation — iBet and System entries are not offered on it. Bet it Ordinary.`;
  }
  const perms = permCountOf(n);
  if (perms === 24) return `${n} has all four digits different — 24 permutations. An iBet covers all 24 for one stake's cost, at the same expected return per $1.`;
  if (perms === 12) return `${n} has one repeated pair — 12 permutations. iBet prices it in the 12-permutation group.`;
  if (perms === 6) return `${n} has two pairs — 6 permutations, the most favourable published iBet pricing.`;
  return `${n} has three of a kind — 4 permutations, iBet group 4.`;
}
