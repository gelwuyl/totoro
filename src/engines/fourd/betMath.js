// betMath — exact slip math for Singapore Pools 4D. History-free by design:
// every function answers "what does THIS slip cost, win, and risk", using only
// the official prize tables in constants.js. Historical data lives in
// drawStats/testBench; this module must never import it.

import { ORDINARY_PRIZES, IBET_PRIZES, NUMBERS_PER_DRAW, NUMBER_SPACE } from './constants.js';

// ---------- permutation structure ----------

// Digit multiset of a 4-digit string, e.g. "1231" -> {1: 2, 2: 1, 3: 1}.
function digitCounts(digits) {
  const counts = {};
  for (const d of digits) counts[d] = (counts[d] || 0) + 1;
  return counts;
}

// Number of distinct permutations of a 4-digit number: 24/12/6/4/1.
// 4! / (product of each repeated digit's factorial).
export function permCount(number) {
  const digits = String(number).padStart(4, '0').split('');
  const counts = digitCounts(digits);
  let divisor = 1;
  for (const c of Object.values(counts)) divisor *= factorial(c);
  return 24 / divisor;
}

function factorial(n) {
  let f = 1;
  for (let i = 2; i <= n; i++) f *= i;
  return f;
}

// Which iBet permutation group a number falls into (24/12/6/4), or null for
// one-permutation numbers (0000…9999): iBet/System are not offered on those
// (game rules clause 2.5).
export function ibetGroup(number) {
  const p = permCount(number);
  return p === 1 ? null : p;
}

// All distinct permutations of a 4-digit number, ascending (used for the
// System-entry breakdown and iBet explanations).
export function permutationsOf(number) {
  const digits = String(number).padStart(4, '0').split('');
  const seen = new Set();
  const build = (remaining, prefix) => {
    if (remaining.length === 0) {
      seen.add(prefix);
      return;
    }
    for (let i = 0; i < remaining.length; i++) {
      build(remaining.slice(0, i).concat(remaining.slice(i + 1)), prefix + remaining[i]);
    }
  };
  build(digits, '');
  return [...seen].sort();
}

// ---------- draw outcome (per draw, 23 distinct numbers) ----------

// Every winning slot a single number occupies in a draw, in priority order.
// `draw` uses the app schema: { '1st', '2nd', '3rd', starter[10],
// consolation[10] } with zero-padded strings. Real official draws can list the
// same number in several slots (e.g. draw 5558 has 4418 twice in starter), and
// a ticket pays once per slot it matches — so this returns one entry per
// occurrence (duplicates kept), [] when the number did not place. Priority
// order remains first, second, third, starter, consolation.
export function tiersWon(number, draw) {
  const n = String(number).padStart(4, '0');
  const norm = (v) => String(v).padStart(4, '0');
  const tiers = [];
  if (n === norm(draw['1st'])) tiers.push('first');
  if (n === norm(draw['2nd'])) tiers.push('second');
  if (n === norm(draw['3rd'])) tiers.push('third');
  for (const s of draw.starter || []) if (norm(s) === n) tiers.push('starter');
  for (const c of draw.consolation || []) if (norm(c) === n) tiers.push('consolation');
  return tiers;
}

// Highest-priority prize tier (if any) a single number won in a draw:
// 'first'|'second'|'third'|'starter'|'consolation'|null.
export function prizeTier(number, draw) {
  const tiers = tiersWon(number, draw);
  return tiers.length ? tiers[0] : null;
}

// All prize occurrences a number's permutations won in a draw (for iBet/System
// payouts): one entry per winning slot placement, so a repeated starter number
// counts twice.
export function tiersForNumber(number, draw) {
  return permutationsOf(number).flatMap(p => tiersWon(p, draw));
}

// Normalise a 4D Roll digit position: absent/null mean the default slot 0;
// anything else must be an integer 0..3, otherwise the Roll is not priced
// (null). Payout, cost, coverage, portfolio stats and replay all share this
// one validator so they can never disagree.
export function rollPosition(position) {
  if (position === undefined || position === null) return 0;
  return Number.isInteger(position) && position >= 0 && position <= 3 ? position : null;
}

// Total winnings of one number in one draw (one payment per winning slot).
// - ordinary: the number itself, at the Ordinary table
// - system: every permutation, each at the Ordinary table
// - ibet: published iBet table for the number's perm group
// - roll: its 10 covered numbers (the digit slot `position` varies) as Ordinary entries
export function payoutFor(number, draw, betType, stake, pool, position = 0) {
  const s = Number(stake);
  if (betType === 'ordinary') {
    return tiersWon(number, draw).reduce((sum, t) => sum + tierPayout(t, pool, s), 0);
  }
  if (betType === 'system') {
    if (ibetGroup(number) === null) return 0; // clause 2.5: System not offered on one-perm numbers
    return permutationsOf(number)
      .reduce((sum, p) => sum + tiersWon(p, draw).reduce((acc, t) => acc + tierPayout(t, pool, s), 0), 0);
  }
  if (betType === 'ibet') {
    const group = ibetGroup(number);
    if (group === null) return 0; // iBet not offered on one-perm numbers
    const table = IBET_PRIZES[group][pool];
    return tiersForNumber(number, draw).reduce((sum, t) => sum + (table[t] || 0) * s, 0);
  }
  if (betType === 'roll') {
    const pos = rollPosition(position);
    if (pos === null) return 0;
    return rollNumbers(String(number).padStart(4, '0'), pos)
      .reduce((sum, n) => sum + tiersWon(n, draw).reduce((acc, t) => acc + tierPayout(t, pool, s), 0), 0);
  }
  return 0;
}

function tierPayout(tier, pool, stake) {
  if (!tier) return 0;
  const table = ORDINARY_PRIZES[pool];
  return (table[tier] || 0) * stake;
}

// ---------- cost ----------

// Total cost of a slip. `drawDays` counts the draws the slip enters (System
// and Roll repeat the stake per draw; Ordinary/iBet stakes repeat per draw too).
export function slipCost({ betType, number, stake = 1, drawDays = 1, position }) {
  const s = Number(stake);
  const days = Math.max(1, Math.round(drawDays));
  switch (betType) {
    case 'ordinary': return s * days;
    case 'system':
      if (ibetGroup(number) === null) return null; // clause 2.5: System not offered on one-perm numbers
      return permCount(number) * s * days;
    case 'ibet':
      if (ibetGroup(number) === null) return null; // not offered
      return s * days;
    case 'roll': return rollPosition(position) === null ? 0 : 10 * s * days; // 10 numbers at the chosen position; invalid position prices 0
    default: return null;
  }
}

// The 10 concrete numbers a 4D Roll covers: any digit at `position` (0-3),
// the rest fixed.
export function rollNumbers(number, position = 0) {
  const pos = rollPosition(position);
  if (pos === null) return [];
  const digits = String(number).padStart(4, '0').split('');
  const out = [];
  for (let d = 0; d <= 9; d++) {
    const copy = digits.slice();
    copy[pos] = String(d);
    out.push(copy.join(''));
  }
  return out;
}

// ---------- exact per-draw probabilities (memoryless — same every draw) ----------

// Probability the exact number opens 1st / top-3 / any prize. These do not
// depend on history — draws are independent.
export function nextDrawProbabilities() {
  return {
    first: 1 / NUMBER_SPACE,
    top3: 3 / NUMBER_SPACE,
    anyBig: NUMBERS_PER_DRAW / NUMBER_SPACE,  // 23/10,000
    anySmall: 3 / NUMBER_SPACE,
  };
}

// P(a set of k DISTINCT numbers hits at least once among the 23 winning
// slots, next draw). Estimate assumption: the 23-distinct / independent-draw
// model assumes the 23 slots hold distinct numbers (machine draws nearly
// always do; repeats across slots are still paid per slot in payoutFor/replay). P(miss) = C(10000-k, 23) / C(10000, 23),
// computed in log space. Verified anchors: k=10 -> 2.2800%, k=24 -> 5.3822%,
// k=100 -> 20.65%.
export function pAnyPrize(distinctCount, pool = 'big') {
  const k = Math.floor(Number(distinctCount));
  if (k <= 0) return 0;
  if (pool === 'small') {
    const winners = 3;
    return 1 - Math.exp(logChooseMiss(k, winners));
  }
  return 1 - Math.exp(logChooseMiss(k, NUMBERS_PER_DRAW));
}

// ln( C(N-k, w) / C(N, w) ) = sum_{i=0}^{w-1} ln((N-k-i)/(N-i))
// Impossible-miss guard: when fewer than w numbers remain uncovered, a miss
// has probability 0 -> -Infinity (Math.exp(-Infinity) = 0, so P = 1) instead
// of a NaN from log(negative). Zero uncovered numbers (or zero winners) means
// the miss is certain -> 0.
function logChooseMiss(k, w, total = NUMBER_SPACE) {
  if (w <= 0) return 0;
  if (k <= 0) return 0;
  if (k >= total || total - k < w) return -Infinity;
  let logP = 0;
  for (let i = 0; i < w; i++) logP += Math.log((total - k - i) / (total - i));
  return logP;
}

// Distinct-slot P(any prize) over one draw when Big entries cover `bigCount`
// distinct numbers (eligible for all 23 slots) and the union of all entries
// covers `unionCount` distinct numbers, with U = B ∪ S. Estimate assumption:
// the 23-distinct / independent-draw model assumes the 23 slots hold distinct
// numbers (repeats across slots are still paid per slot in the payout layer):
// miss all = C(10000-|U|,3)/C(10000,3) [top-3 slots miss every entry's
// numbers] × C(9997-|B|,20)/C(9997,20) [remaining 20 slots miss the Big-covered
// numbers, which alone can pay starter/consolation].
export function pAnyPrizeMixed(bigCount, unionCount) {
  const b = Math.floor(Number(bigCount));
  const u = Math.floor(Number(unionCount));
  if (u <= 0) return 0;
  if (b <= 0) return pAnyPrize(u, 'small');
  if (b >= u) return pAnyPrize(b, 'big');
  return 1 - Math.exp(logChooseMiss(u, 3, NUMBER_SPACE) + logChooseMiss(b, NUMBERS_PER_DRAW - 3, NUMBER_SPACE - 3));
}

// ---------- expected value & variance (per $1, per draw) ----------

// EV per $1 staked. Ordinary/System/Roll share the Ordinary table (System
// just spreads $1-per-permutation; Roll is 10 Ordinary entries); iBet comes
// from the published table per perm group. Starter/Consolation table values
// are per winner — a Big draw has 10 of each, so they count ×10.
// Verified anchors: Big $0.659, Small $0.580, iBet-24 Big $0.6576.
export function expectedValue(betType, pool = 'big', permGroup = null) {
  if (betType === 'ibet') {
    const perms = permGroup || 24;
    const table = IBET_PRIZES[perms][pool];
    const sum = pool === 'big'
      ? table.first + table.second + table.third + 10 * table.starter + 10 * table.consolation
      : table.first + table.second + table.third;
    return (perms * sum) / NUMBER_SPACE;
  }
  const table = ORDINARY_PRIZES[pool];
  return pool === 'big'
    ? (table.first + table.second + table.third + 10 * table.starter + 10 * table.consolation) / NUMBER_SPACE
    : (table.first + table.second + table.third) / NUMBER_SPACE;
}

// Payout vectors follow the five prize categories, with 23 distinct-slot
// winners sampled without replacement from NUMBER_SPACE — the 23-distinct /
// independent-draw estimate assumption used for variance; a repeated number
// is still paid per slot it fills in payoutFor/replay.
const PRIZE_SLOTS = [['first', 1], ['second', 1], ['third', 1], ['starter', 10], ['consolation', 10]];

function payoutVector(table, stake = 1) {
  return PRIZE_SLOTS.map(([tier]) => (table[tier] || 0) * stake);
}

// Exact payout variance from one combined payout vector per covered number.
// S_c = sum_n g_c(n), Q_cd = sum_n g_c(n)*g_d(n). For two distinct slots,
// E[g_c(n)*g_d(n')] = (S_c*S_d - Q_cd) / (N*(N-1)); this accounts for both
// shared-number payouts and multiple covered numbers winning in one draw.
function drawVariance(payouts) {
  const sums = PRIZE_SLOTS.map(() => 0);
  const products = PRIZE_SLOTS.map(() => PRIZE_SLOTS.map(() => 0));
  for (const payout of payouts) {
    for (let c = 0; c < PRIZE_SLOTS.length; c++) {
      sums[c] += payout[c];
      for (let d = c; d < PRIZE_SLOTS.length; d++) {
        products[c][d] += payout[c] * payout[d];
      }
    }
  }
  const slotPairs = NUMBER_SPACE * (NUMBER_SPACE - 1);
  let mean = 0;
  let secondMoment = 0;
  for (let c = 0; c < PRIZE_SLOTS.length; c++) {
    const slots = PRIZE_SLOTS[c][1];
    mean += slots * sums[c] / NUMBER_SPACE;
    secondMoment += slots * products[c][c] / NUMBER_SPACE
      + slots * (slots - 1) * (sums[c] ** 2 - products[c][c]) / slotPairs;
    for (let d = c + 1; d < PRIZE_SLOTS.length; d++) {
      secondMoment += 2 * slots * PRIZE_SLOTS[d][1]
        * (sums[c] * sums[d] - products[c][d]) / slotPairs;
    }
  }
  // A deterministic payout can round slightly below zero when subtracting.
  return Math.max(0, secondMoment - mean * mean);
}

// Variance and SD of a single $1 entry's payout (per draw). Ordinary is one
// number; iBet covers every permutation of its number, and its group variance
// comes from the exact slot-sampling model (not group × single-number
// variance). System/Roll callers with no permutation group keep the per-unit
// Ordinary variance; portfolioStats computes their whole-entry covariance.
// Verified anchors: Big 589.675719 (SD 24.2841), Small 1363.6636 (SD 36.9279),
// iBet-24 Big 24.070486 (SD 4.906168).
export function variance(betType, pool = 'big', permGroup = null) {
  if (betType === 'ibet') {
    const perms = permGroup || 24;
    const payout = payoutVector(IBET_PRIZES[perms][pool]);
    return drawVariance(Array.from({ length: perms }, () => payout));
  }
  return drawVariance([payoutVector(ORDINARY_PRIZES[pool])]);
}

export function standardDeviation(betType, pool = 'big', permGroup = null) {
  return Math.sqrt(variance(betType, pool, permGroup));
}

// ---------- portfolio summary ----------

// The distinct numbers one entry actually covers (drives P(any prize) and the
// replay/plan never-duplicate guards): ordinary covers its single number;
// system and iBet cover every permutation; roll covers its 10 positional
// numbers. Shared by portfolioStats, budgetPlanner.plan and slip.js so the
// coverage definition exists in exactly one place.
export function coveredNumbers(entry) {
  const n = String(entry.number).padStart(4, '0');
  if (entry.betType === 'roll') return rollNumbers(n, entry.position);
  if (entry.betType === 'ordinary') return [n];
  return permutationsOf(n);
}

// Aggregate stats for a list of entries:
// [{ betType, number, stake, pool, position?, drawDays? }].
//
// Contract — ONE draw with ALL supplied entries:
// - `cost` sums each ORIGINAL entry's slipCost, so it includes that entry's
//   `drawDays` (e.g. $1×2d + $1×4d = $6). `ev`, `sd`, `pAnyPrize` and
//   `distinctNumbers` are PER-DRAW figures for the combined entries (the
//   $1×2d + $1×4d example stays 2 × 0.659 EV, SD of the $2 single-day entry).
// - Callers whose entries span multiple days (e.g. slipSummary) scale cost and
//   EV by their own day count; do NOT use this `ev` against a multi-day `cost`
//   as an RTP.
// - Cost is summed per validated original entry, not per merged entry, so
//   order does not matter; entries are merged by normalized key (number,
//   betType, pool, position, normalized drawDays), so entries differing only
//   in drawDays are kept distinct rather than silently collapsed.
//
// P(any prize) uses distinct coverage. Variance combines every entry's payout
// by number and category before applying the distinct-slot without-replacement
// moments (estimate assumption for the 23-distinct / independent-draw model;
// a repeated slot number is still paid per slot).
export function portfolioStats(entries) {
  let ev = 0;
  let cost = 0;
  const bigNumbers = new Set();
  const unionNumbers = new Set();
  const payoutsByNumber = new Map();
  const aggregated = new Map();
  for (const e of entries) {
    if (!e || !['ordinary', 'system', 'ibet', 'roll'].includes(e.betType)
      || !['big', 'small'].includes(e.pool) || !/^\d{1,4}$/.test(String(e.number))) continue;
    const stake = Number(e.stake);
    if (!Number.isFinite(stake) || stake <= 0) continue;
    const number = String(e.number).padStart(4, '0');
    if ((e.betType === 'ibet' || e.betType === 'system') && ibetGroup(number) === null) continue;
    const rollPos = e.betType === 'roll' ? rollPosition(e.position) : null;
    if (e.betType === 'roll' && rollPos === null) continue;
    const position = e.betType === 'roll' ? rollPos : (e.position ?? 0);
    // Same normalization slipCost uses: Math.max(1, Math.round(drawDays)),
    // default 1 when absent. Included in the merge key so entries differing
    // only in drawDays stay distinct instead of collapsing into one stake.
    const drawDays = e.drawDays === undefined ? 1 : Math.max(1, Math.round(e.drawDays));
    // Cost is summed per validated original entry (not per merged entry) so
    // entries differing only in drawDays combine order-independently.
    cost += slipCost(e) ?? 0;
    const key = JSON.stringify([number, e.betType, e.pool, position, drawDays]);
    const previous = aggregated.get(key);
    aggregated.set(key, { ...e, number, position, stake: stake + (previous?.stake || 0) });
  }
  for (const e of aggregated.values()) {
    const stake = e.stake;
    const group = e.betType === 'ibet' ? ibetGroup(e.number) : null;
    // How many $1 units of the reference table this entry contributes:
    // ordinary = 1, system = one per permutation, ibet = its group EV already
    // includes the permutations, roll = 10 Ordinary entries.
    const units = e.betType === 'system' ? permCount(e.number)
      : e.betType === 'roll' ? 10
      : 1;
    ev += expectedValue(e.betType === 'ibet' ? 'ibet' : 'ordinary', e.pool, group)
      * stake * (e.betType === 'ibet' ? 1 : units);
    const table = e.betType === 'ibet'
      ? IBET_PRIZES[group][e.pool]
      : ORDINARY_PRIZES[e.pool];
    const contribution = payoutVector(table, stake);
    coveredNumbers(e).forEach(n => {
      unionNumbers.add(n);
      if (e.pool === 'big') bigNumbers.add(n);
      let combined = payoutsByNumber.get(n);
      if (!combined) {
        combined = PRIZE_SLOTS.map(() => 0);
        payoutsByNumber.set(n, combined);
      }
      for (let c = 0; c < PRIZE_SLOTS.length; c++) combined[c] += contribution[c];
    });
  }
  return {
    cost,
    ev,
    sd: Math.sqrt(drawVariance([...payoutsByNumber.values()])),
    pAnyPrize: pAnyPrizeMixed(bigNumbers.size, unionNumbers.size),
    distinctNumbers: unionNumbers.size,
  };
}
