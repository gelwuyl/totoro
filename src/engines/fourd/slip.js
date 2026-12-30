// slip — the multi-leg slip model for the v2.1 Bet & Planner tab.
//
// A LEG is one bet type on one number with BOTH pools on the same slip:
//   { type: 'ordinary'|'system'|'ibet'|'roll', big: <$/draw>, small: <$/draw> }
// Each leg lowers onto the existing betMath entries — { pool:'big', stake:big }
// and { pool:'small', stake:small } — so every combined figure (cost, EV, SD,
// union-of-perms coverage, replay) comes straight from the harness-pinned
// functions. This module holds ONLY the lowering, per-leg pricing and the
// pure betGrid state transitions (below); it invents no prize amounts and no
// odds of its own.

import { ORDINARY_PRIZES, IBET_PRIZES, BET_TYPES } from './constants.js';
import {
  ibetGroup, coveredNumbers, portfolioStats, slipCost, permCount,
} from './betMath.js';
import { replay } from './testBench.js';
import { statsDraws } from './drawStats.js';

export const LEG_TYPES = [...BET_TYPES]; // ['ordinary','system','ibet','roll']

// The rolled digit of a 4D Roll leg: the 4th digit (mockup v2.1 simplification;
// betMath keeps full position support underneath).
export const ROLL_POSITION = 3;

// Clause 2.5: iBet and System are not offered on one-permutation numbers
// (0000…9999). Such a leg prices at $0 and renders a warning instead of a
// payout table.
export function legNotOffered(leg, number) {
  return (leg.type === 'ibet' || leg.type === 'system') && ibetGroup(number) === null;
}

// True when the leg carries no money — it shows an "empty" hint and costs $0.
// Floors first so it always agrees with legEntries about what will be bought.
export function legEmpty(leg) {
  return legStakes(leg).big + legStakes(leg).small === 0;
}

// Whole-dollar stake bound shared across UI inputs, lowered legs, and iBet
// conversions ($100,000,000) so rebalanced stakes remain editable without
// truncation and payouts/archive replay totals stay exact safe integers.
export const MAX_STAKE = 100_000_000;
export const MAX_LEG_STAKE = MAX_STAKE; // alias kept for existing callers/tests

export function normalizeStake(raw, max = MAX_STAKE) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(max, Math.floor(n));
}

// Whole-dollar stakes of a leg, floored at 0 and bounded finite.
function legStakes(leg) {
  return {
    big: normalizeStake(leg.big, MAX_LEG_STAKE),
    small: normalizeStake(leg.small, MAX_LEG_STAKE),
  };
}

// Lower one leg to its betMath entries (pool-specific, stake = the pool's $).
// A not-offered, empty, or UNKNOWN-TYPE leg lowers to NO entries (costs and
// wins nothing) — an unknown type must never price as a free Ordinary clone.
export function legEntries(leg, number, position = ROLL_POSITION) {
  if (!LEG_TYPES.includes(leg.type)) return [];
  const { big, small } = legStakes(leg);
  if (legNotOffered(leg, number) || big + small === 0) return [];
  const n = String(number).padStart(4, '0');
  const entries = [];
  if (big > 0) entries.push({ betType: leg.type, number: n, pool: 'big', stake: big, position });
  if (small > 0) entries.push({ betType: leg.type, number: n, pool: 'small', stake: small, position });
  return entries;
}

// Per-draw cost of one leg ($0 for empty or not-offered legs). Never null —
// clause-2.5 legs are real UI objects that simply price at zero.
export function legCostPerDraw(leg, number, position = ROLL_POSITION) {
  return legEntries(leg, number, position).reduce((sum, e) => sum + slipCost(e), 0);
}

// The distinct numbers a leg covers (unioned across pools — pools never
// duplicate coverage).
export function legCoveredNumbers(leg, number, position = ROLL_POSITION) {
  const out = new Set();
  legEntries(leg, number, position).forEach(e => coveredNumbers(e).forEach(x => out.add(x)));
  return [...out];
}

// Up-to payout of one leg, per draw: a covered number placing 1st, summed
// over the leg's active pools (Big and Small are independent slips). Only one
// covered number can take 1st in a draw, so System/Roll/iBet pay their table's
// 1st prize once — never ×perms/×10.
export function legUpTo(leg, number) {
  if (!LEG_TYPES.includes(leg.type)) return 0;
  const { big, small } = legStakes(leg);
  if (legNotOffered(leg, number) || big + small === 0) return 0;
  if (leg.type === 'ibet') {
    const t = IBET_PRIZES[ibetGroup(number)]; // group != null: not-offered filtered above
    return t.big.first * big + t.small.first * small;
  }
  return ORDINARY_PRIZES.big.first * big + ORDINARY_PRIZES.small.first * small;
}

// The published prize table one leg plays, with both pools: rows
// [{ label, big, small }] where null = tier absent (Small has no
// starter/consolation) and amounts are per $1 stake. System legs play the
// Ordinary table (per arrangement); iBet legs the published group table.
export function legPayoutTable(leg, number) {
  const n = String(number).padStart(4, '0');
  const table = leg.type === 'ibet' && ibetGroup(n) !== null
    ? IBET_PRIZES[ibetGroup(n)]
    : ORDINARY_PRIZES;
  return [
    { label: '1st prize', big: table.big.first ?? null, small: table.small.first ?? null },
    { label: '2nd prize', big: table.big.second ?? null, small: table.small.second ?? null },
    { label: '3rd prize', big: table.big.third ?? null, small: table.small.third ?? null },
    { label: 'Starter (per slot)', big: table.big.starter ?? null, small: table.small.starter ?? null },
    { label: 'Consolation (per slot)', big: table.big.consolation ?? null, small: table.small.consolation ?? null },
  ];
}

// Combined slip summary for a list of legs on one number, entered for `days`
// draws. Every figure is engine-derived:
// - cost: sum of per-leg costs × days; costPerDraw stays per draw
// - any-prize chance: distinct-slot mixed-pool estimate from portfolioStats
//   over the UNION of covered numbers (a number with Ordinary + iBet legs
//   covers its perms once, not twice; estimate assumption of the 23-distinct /
//   independent-draw model that the 23 prize slots hold distinct numbers,
//   while repeats across slots are still paid per slot); slips with no Big
//   money can only win on the 3 top prizes, so they get the Small figure
// - bigSpend / smallSpend: dollars spent per draw in each pool
// - upTo: every covered number placing 1st simultaneously at its leg's table
// - rtp: exact expected return per $1 (ev ÷ cost, engine figures — iBet's
//   slightly different table EVs are included, not approximated)
export function slipSummary({ number, legs, days = 1 }) {
  const n = String(number).padStart(4, '0');
  const d = Math.max(1, Math.round(Number(days)) || 1);
  const entries = legs.flatMap(leg => legEntries(leg, n));
  const stats = portfolioStats(entries);

  const costPerDraw = legs.reduce((sum, leg) => sum + legCostPerDraw(leg, n), 0);
  const upTo = legs.reduce((sum, leg) => sum + legUpTo(leg, n), 0);
  const bigSpend = entries.filter(e => e.pool === 'big').reduce((s, e) => s + slipCost(e), 0);
  const smallSpend = entries.filter(e => e.pool === 'small').reduce((s, e) => s + slipCost(e), 0);

  return {
    ...stats,
    cost: stats.cost * d,
    costPerDraw: stats.cost,
    bigSpend,
    smallSpend,
    upTo,
    days: d,
    rtp: stats.cost > 0 ? stats.ev / stats.cost : null,
    // Total expected loss over all `days` draws (per-draw ev × days, minus the
    // total cost), floored at 0 — the honest-price footer's figure.
    expectedLoss: Math.max(0, stats.cost * d - stats.ev * d),
  };
}

// Replay the whole slip against the archive, combined: reuses
// testBench.replay on the lowered entries, then merges per-draw winnings
// across legs (the hit chips show what a draw paid ALL bets together).
export function slipReplay({ number, legs, draws, excludeSweep = false }) {
  const n = String(number).padStart(4, '0');
  const entries = legs.flatMap(leg => legEntries(leg, n));
  const result = replay({ entries, draws, excludeSweep });
  const perDrawMap = new Map();
  for (const e of result.perEntry) {
    // Merge over the UNCAPPED hit list — the display-capped `hits` would
    // silently drop draws once an entry beats the 20-hit cap (system legs on
    // a 24-perm number hit ~5.5% of ~470 archived draws).
    for (const h of (e.allHits || e.hits)) {
      const cur = perDrawMap.get(h.drawNo) || { drawNo: h.drawNo, date: h.date, won: 0 };
      cur.won += h.amount;
      perDrawMap.set(h.drawNo, cur);
    }
  }
  const perDraw = [...perDrawMap.values()].sort((a, b) => b.drawNo - a.drawNo);
  return { ...result, perDraw };
}

// ---------------------------------------------------------------------------
// Deep slip projections — Risk vs Hit-Chance Frontier, combined payouts, and
// replay curve. All three reuse the same leg-lowering core above so every
// figure stays engine-derived (no invented odds, no invented prize amounts).
// ---------------------------------------------------------------------------

// One unit ticket of each bet type for a slip's number (unit costs differ by
// type; SD and return alongside are normalized per $1). The
// reference pool is SMALL only when the slip carries no Big money at all
// (Small-only slips can't win starter/consolation); otherwise Big, since any
// Big exposure participates in all 23 prize slots (23-distinct / independent-
// draw estimate assumption; repeats across slots are still paid per slot).
// Mixed slips get labeled so the UI can flag that Big-inclusive figures ignore
// the Small money.
export function slipFrontier({ number, legs }) {
  const n = String(number).padStart(4, '0');
  const entries = legs.flatMap(leg => legEntries(leg, n));
  const hasBig = entries.some(e => e.pool === 'big');
  const hasSmall = entries.some(e => e.pool === 'small');
  const isEmpty = entries.length === 0;
  const isMixed = hasBig && hasSmall;
  const referencePool = !hasBig && hasSmall ? 'small' : 'big';

  const rows = LEG_TYPES.map(type => {
    const offered = !legNotOffered({ type }, n);
    const activeOnSlip = entries.some(e => e.betType === type);

    if (!offered) {
      return {
        type, offered: false, activeOnSlip, unitCost: null, distinctCovered: 0,
        pAnyPrize: null, maxFirstPrize: null, sdPerDollar: null, rtpPerDollar: null,
      };
    }

    // $1 unit of the reference pool for this type — the apples-to-apples row.
    const unitLeg = {
      type,
      big: referencePool === 'big' ? 1 : 0,
      small: referencePool === 'small' ? 1 : 0,
    };
    const unitEntries = legEntries(unitLeg, n);
    const unitStats = portfolioStats(unitEntries);
    const unitCost = legCostPerDraw(unitLeg, n);
    const coverageUnit = unitEntries.length
      ? coveredNumbers(unitEntries[0]).length
      : 0;

    return {
      type, offered: true, activeOnSlip,
      unitCost,
      distinctCovered: coverageUnit,
      pAnyPrize: unitStats.pAnyPrize,
      maxFirstPrize: legUpTo(unitLeg, n),
      sdPerDollar: unitCost > 0 ? unitStats.sd / unitCost : 0,
      rtpPerDollar: unitCost > 0 ? unitStats.ev / unitCost : 0,
    };
  });

  return { number: n, referencePool, isMixed, isEmpty, rows };
}

// Combined per-winning-slot payout projection across all ACTIVE legs. Sums
// the published per-$1 table amounts weighted by each leg's pool stake — one
// amount per tier for a SINGLE winning slot (never ×perms, ×Roll numbers or
// ×days). Those sums are the per-slot payout when the winning number is the
// slip's exact number n (the maximum — every active leg covers n); each tier's
// `outcomes` / `totalMin` give the other possible per-slot payouts when a
// different covered number fills the slot and only some legs cover it. Starter and Consolation pay for EVERY slot the slip fills: an
// official draw can list one number in several slots, and System/iBet/Roll
// arrangements can each take a slot, so actual wins (and the replay) can
// exceed these single-slot amounts.
// `tiers` rows carry numeric sums (0 when no leg plays that tier/pool) so
// the UI can hide $0 pool columns; per-leg `rows` cells stay null for
// $0/absent cells.
export function slipCombinedPayouts({ number, legs }) {
  const n = String(number).padStart(4, '0');
  // Same validity as the replay lowering: unknown bet types lower to no
  // entries (no coverage, no cost), so they must not enter the projection.
  const activeLegs = legs.filter(l => LEG_TYPES.includes(l?.type) && !legNotOffered(l, n) && !legEmpty(l));

  const tierDefs = [
    { label: '1st prize', key: 'first' },
    { label: '2nd prize', key: 'second' },
    { label: '3rd prize', key: 'third' },
    { label: 'Starter (per slot)', key: 'starter' },
    { label: 'Consolation (per slot)', key: 'consolation' },
  ];

  const bigSums = Object.fromEntries(tierDefs.map(t => [t.key, 0]));
  const smallSums = Object.fromEntries(tierDefs.map(t => [t.key, 0]));
  for (const leg of activeLegs) {
    const { big, small } = legStakes(leg);
    const table = legPayoutTable(leg, n);
    table.forEach((cell, i) => {
      const key = tierDefs[i].key;
      if (cell.big != null) bigSums[key] += cell.big * big;
      if (cell.small != null) smallSums[key] += cell.small * small;
    });
  }

  // A leg pays a slot only when the winning number is one of the numbers it
  // covers (Ordinary: the exact number only; System/iBet: its arrangements;
  // Roll: its 10 numbers). The sums above are the exact-number outcome — the
  // maximum, since every active leg covers the slip's own number n. Each tier
  // also lists every distinct per-slot outcome by coverage with how many
  // covered numbers produce it, so a combined total is never read as what
  // every covered winner pays.
  const legCov = activeLegs.map(leg => ({
    covered: new Set(legCoveredNumbers(leg, n)),
    table: legPayoutTable(leg, n),
    ...legStakes(leg),
  }));
  const unionCovered = [...new Set(legCov.flatMap(l => [...l.covered]))];
  const outcomesFor = (i) => {
    const map = new Map();
    for (const w of unionCovered) {
      let big = 0;
      let small = 0;
      for (const l of legCov) {
        if (!l.covered.has(w)) continue;
        const cell = l.table[i];
        if (cell.big != null) big += cell.big * l.big;
        if (cell.small != null) small += cell.small * l.small;
      }
      const k = `${big}|${small}`;
      const entry = map.get(k) || { big, small, total: big + small, numbers: 0 };
      entry.numbers += 1;
      map.set(k, entry);
    }
    return [...map.values()].sort((a, b) => b.total - a.total || b.big - a.big);
  };

  const tiers = tierDefs.map((t, i) => {
    const outcomes = unionCovered.length ? outcomesFor(i) : [];
    return {
      label: t.label,
      key: t.key,
      big: bigSums[t.key],
      small: smallSums[t.key],
      total: bigSums[t.key] + smallSums[t.key],
      totalMin: outcomes.length ? outcomes[outcomes.length - 1].total : 0,
      outcomes,
    };
  });

  const byLeg = activeLegs.map(leg => {
    const { big, small } = legStakes(leg);
    const table = legPayoutTable(leg, n);
    const rows = table.map(cell => ({
      label: cell.label,
      big: big > 0 && cell.big != null ? cell.big * big : null,
      small: small > 0 && cell.small != null ? cell.small * small : null,
    }));
    return {
      type: leg.type,
      costPerDraw: legCostPerDraw(leg, n),
      perms: leg.type === 'system' || leg.type === 'ibet' ? permCount(n) : leg.type === 'roll' ? 10 : 1,
      hasBig: big > 0,
      hasSmall: small > 0,
      // Per-tier amounts live in rows and in the combined tiers above; a leg
      // total across mutually exclusive tiers would be an impossible payout.
      rows,
    };
  });

  return { tiers, byLeg, maxCombined: tiers[0] ? tiers[0].total : 0, coveredCount: unionCovered.length };
}

// Replay-cumulative projection over the archive. Consumes slipReplay exactly
// once (never replays twice) and derives everything else from that single
// result plus the same statsDraws-eligible draws the replay walked, so points
// and hitRows always match the replay's underlying draw list.
export function slipReplayCurve({ number, legs, draws, excludeSweep = false }) {
  const replayResult = slipReplay({ number, legs, draws, excludeSweep });

  const costPerDraw = replayResult.perEntry.reduce((s, e) => s + e.costPerDraw, 0);

  // Per-draw per-leg winnings from the replay's UNCAPPED hit lists, so the
  // curve stays exact even past the 20-hit display cap.
  const perEntryByDraw = new Map(); // drawNo -> Map(betType -> $won)
  for (const e of replayResult.perEntry) {
    for (const h of (e.allHits || e.hits)) {
      let m = perEntryByDraw.get(h.drawNo);
      if (!m) { m = new Map(); perEntryByDraw.set(h.drawNo, m); }
      m.set(e.betType, (m.get(e.betType) || 0) + h.amount);
    }
  }

  const eligible = statsDraws(draws, { excludeSweep });
  const chronological = [...eligible].sort((a, b) => a.drawNo - b.drawNo);

  let cumulativeNet = 0;
  const points = chronological.map(d => {
    const legMap = perEntryByDraw.get(d.drawNo);
    const won = legMap ? [...legMap.values()].reduce((s, x) => s + x, 0) : 0;
    const netDelta = won - costPerDraw;
    cumulativeNet += netDelta;
    return { drawNo: d.drawNo, date: d.date, won, costPerDraw, netDelta, cumulativeNet };
  });

  // Hit rows mirror replayResult.perDraw (newest-first), tagging each paying
  // leg+pool in that draw with its winnings and hit count.
  const perLegPoolByDraw = new Map(); // drawNo -> Map(`${betType}:${pool}` -> { type, pool, won, hits })
  for (const e of replayResult.perEntry) {
    for (const h of (e.allHits || e.hits)) {
      let m = perLegPoolByDraw.get(h.drawNo);
      if (!m) { m = new Map(); perLegPoolByDraw.set(h.drawNo, m); }
      const k = `${e.betType}:${e.pool}`;
      const prev = m.get(k) || { type: e.betType, pool: e.pool, won: 0, hits: 0 };
      m.set(k, { type: e.betType, pool: e.pool, won: prev.won + h.amount, hits: prev.hits + 1 });
    }
  }
  const hitRows = (replayResult.perDraw || []).map(h => ({
    drawNo: h.drawNo,
    date: h.date,
    won: h.won,
    legs: [...(perLegPoolByDraw.get(h.drawNo)?.values() || [])],
  }));

  const minNet = points.length ? Math.min(...points.map(p => p.cumulativeNet)) : 0;
  const maxNet = points.length ? Math.max(...points.map(p => p.cumulativeNet)) : 0;
  const finalNet = points.length ? points[points.length - 1].cumulativeNet : 0;
  const peak = points.length
    ? points.reduce((best, p) => (p.cumulativeNet > best.cumulativeNet ? p : best), points[0])
    : null;

  return {
    ...replayResult,
    points,
    hitRows,
    minNet,
    maxNet,
    finalNet,
    peakDraw: peak && peak.cumulativeNet > 0
      ? { drawNo: peak.drawNo, date: peak.date, won: peak.won, cumulativeNet: peak.cumulativeNet }
      : null,
  };
}

// ---------------------------------------------------------------------------
// betGrid — the canonical bet-type selection state for the button grid UI.
//
// One entry per LEG_TYPES key (fixed grid order), each row remembering its
// { big, small } stakes while DESELECTED, so a toggle-off/on round trip never
// loses typed money. Every transition below is PURE: it returns a new grid
// and never mutates the one passed in. The canonical lowering is
// selectedLegsFromGrid — the legs array that feeds slipSummary / slipReplay
// / the payout tables unchanged.
// ---------------------------------------------------------------------------

// The initial all-unselected $0 grid (one entry per LEG_TYPES key, in order).
export function createBetGrid() {
  const grid = {};
  for (const t of LEG_TYPES) grid[t] = { selected: false, big: 0, small: 0 };
  return grid;
}

// Flip one bet type's selection, preserving its remembered { big, small }.
// Unknown types return the grid unchanged.
export function toggleBetType(grid, type) {
  if (!LEG_TYPES.includes(type)) return grid;
  const cur = grid?.[type] || { big: 0, small: 0 };
  return { ...grid, [type]: { ...cur, selected: cur.selected !== true } };
}

// Set one pool's stake on one bet type — whole-dollar non-negative and bounded
// finite (matching legStakes/legEmpty normalization). Invalid type or pool
// returns the grid unchanged.
export function setBetStake(grid, type, pool, raw) {
  if (!LEG_TYPES.includes(type) || (pool !== 'big' && pool !== 'small')) return grid;
  const cur = grid?.[type] || { selected: false, big: 0, small: 0 };
  return { ...grid, [type]: { ...cur, [pool]: normalizeStake(raw, MAX_STAKE) } };
}

// Canonical lowering: strictly entries where selected === true, in fixed
// LEG_TYPES order, with floored whole-dollar stakes. Never a duplicate type,
// never a deselected or non-boolean entry — so deselected rows contribute $0
// cost, 0 coverage and 0 replay.
export function selectedLegsFromGrid(grid) {
  return LEG_TYPES
    .filter(t => grid?.[t]?.selected === true)
    .map(t => {
      const s = legStakes(grid[t]);
      return { type: t, big: s.big, small: s.small };
    });
}

// Zero every SELECTED row's money except `keep`, preserving each row's other
// fields (notably selected: true); deselected rows keep their remembered
// stakes. Pure — returns a new grid.
function withOthersZeroed(grid, keep) {
  const nextGrid = { ...grid };
  for (const t of LEG_TYPES) {
    if (t !== keep && nextGrid[t]?.selected === true) nextGrid[t] = { ...nextGrid[t], big: 0, small: 0 };
  }
  return nextGrid;
}

// Reshape every SELECTED, OFFERED row's money to all-Small ('swing'),
// all-Big ('smooth') or a 2:1 Big:Small split ('both'). Never touches
// DESELECTED rows (remembered stakes survive). Returns { ok: false } when a
// resulting destination stake would exceed MAX_LEG_STAKE.
function reshapeSelected(grid, mode, number) {
  const nextGrid = { ...grid };
  for (const t of LEG_TYPES) {
    if (nextGrid[t]?.selected !== true || legNotOffered({ type: t }, number)) continue;
    const s = legStakes(nextGrid[t]);
    const tStake = s.big + s.small;
    let big, small;
    if (mode === 'swing') { big = 0; small = tStake; }
    else if (mode === 'smooth') { big = tStake; small = 0; }
    else {
      big = Math.round(tStake * 2 / 3); // Big two-thirds, Small the rest
      small = tStake - big;
    }
    if (big > MAX_LEG_STAKE || small > MAX_LEG_STAKE) return { ok: false, grid };
    nextGrid[t] = { ...nextGrid[t], big, small };
  }
  return { ok: true, grid: nextGrid };
}

// Rebalance money across the SELECTED, OFFERED, NON-EMPTY rows only — the
// Budget check chip actions. Never touches DESELECTED rows (remembered stakes
// survive untouched) or clause-2.5-not-offered rows. Prices active rows via
// legCostPerDraw so System Entry (×perms) and 4D Roll (×10) conserve actual
// per-draw spend when moving into iBet. For mode 'odds' ("iBet vs all-Big"),
// compares exact any-prize chance (portfolioStats over legEntries) of the
// current slip, an all-in iBet Big at the same total and the same-price
// all-Big reshape: iBet is offered/moved only when it STRICTLY improves the
// chance and is at least as good as all-Big; if all-Big strictly improves and
// beats iBet it returns that reshaped grid ('moved_to_big'); ties keep the
// current slip ('tie_ibet', except 'not_offered' on a one-perm number where
// iBet is unavailable, and 'worse_ibet' when iBet would lower the chance).
// Returns { grid, status, total } plus comparison figures { currentP,
// candidateP, currentDistinct, candidateDistinct, bigP, bigDistinct } on
// 'odds' outcomes (except empty; iBet fields are null when not a candidate).
export function rebalanceBetGrid(grid, mode, number) {
  const activeTypes = LEG_TYPES.filter(t => grid?.[t]?.selected === true
    && !legNotOffered({ type: t }, number)
    && !legEmpty(grid[t]));
  const total = activeTypes.reduce((sum, t) => {
    const s = legStakes(grid[t]);
    return sum + legCostPerDraw({ type: t, ...s }, number);
  }, 0);

  if (mode === 'odds') {
    // "iBet vs all-Big" compares the current slip, an all-in iBet Big leg at
    // the same total and the same-price all-Big reshape. It never offers or
    // moves on a tie — the existing slip stays (iBet's table can pay less).
    // On a one-perm number (clause 2.5), or when the all-in iBet input would
    // exceed the cap, iBet is not a candidate but all-Big is still evaluated.
    const ibetOffered = !legNotOffered({ type: 'ibet' }, number);
    if (total === 0) return { grid, status: 'empty', total: 0 };
    const ibetCan = ibetOffered && total > 0 && total <= MAX_LEG_STAKE;
    const currentStats = portfolioStats(activeTypes.flatMap(
      t => legEntries({ type: t, ...legStakes(grid[t]) }, number),
    ));
    const candidateStats = ibetCan
      ? portfolioStats(legEntries({ type: 'ibet', big: total, small: 0 }, number))
      : null;
    const bigRes = reshapeSelected(grid, 'smooth', number);
    const bigStats = bigRes.ok
      ? portfolioStats(LEG_TYPES.filter(t => bigRes.grid?.[t]?.selected === true
          && !legNotOffered({ type: t }, number) && !legEmpty(bigRes.grid[t]))
        .flatMap(t => legEntries({ type: t, ...legStakes(bigRes.grid[t]) }, number)))
      : null;
    const comparison = {
      currentP: currentStats.pAnyPrize,
      candidateP: candidateStats ? candidateStats.pAnyPrize : null,
      currentDistinct: currentStats.distinctNumbers,
      candidateDistinct: candidateStats ? candidateStats.distinctNumbers : null,
      bigP: bigStats ? bigStats.pAnyPrize : null,
      bigDistinct: bigStats ? bigStats.distinctNumbers : null,
    };
    const TOL = 1e-12;
    const ibetImproves = ibetCan && comparison.candidateP > comparison.currentP + TOL;
    const bigImproves = !!bigStats && comparison.bigP > comparison.currentP + TOL;
    if (ibetImproves && (!bigImproves || comparison.candidateP >= comparison.bigP - TOL)) {
      if (grid?.ibet?.selected !== true) {
        return { grid, status: 'offer_ibet', total, ...comparison };
      }
      // Move ALL active per-draw spend into iBet Big; other SELECTED rows zero
      // out (they stay selected); deselected rows keep their remembered stakes.
      return {
        grid: withOthersZeroed({ ...grid, ibet: { ...grid.ibet, big: total, small: 0 } }, 'ibet'),
        status: 'moved_to_ibet',
        total,
        ...comparison,
      };
    }
    if (bigImproves && (!ibetImproves || comparison.bigP > comparison.candidateP + TOL)) {
      return { grid: bigRes.grid, status: 'moved_to_big', total, ...comparison };
    }
    if (ibetOffered && total > MAX_LEG_STAKE) {
      return { grid, status: 'exceeds_cap', total, ...comparison };
    }
    if (!ibetOffered) return { grid, status: 'not_offered', total, ...comparison };
    if (comparison.candidateP != null && comparison.candidateP >= comparison.currentP - TOL) {
      return { grid, status: 'tie_ibet', total, ...comparison };
    }
    return { grid, status: 'worse_ibet', total, ...comparison };
  }

  if (total === 0) return { grid, status: 'empty', total: 0 };

  // swing / smooth / both: reshape every SELECTED, OFFERED row in place.
  // Pre-check destination pool limits so a cumulative stake > MAX_LEG_STAKE
  // never silently clamps and discards spend.
  const reshaped = reshapeSelected(grid, mode, number);
  if (!reshaped.ok) return { grid, status: 'exceeds_cap', total };
  return { grid: reshaped.grid, status: 'rebalanced', total };
}

// The Budget check's explicit "Select iBet at $X" action: select iBet at $X
// and zero every OTHER selected row, so total spend stays $X (never doubles)
// even when iBet held a stale remembered stake while deselected; deselected
// rows keep their remembered stakes untouched. No-op when iBet is not
// offered on the number or the amount is not a positive finite whole dollar
// within MAX_STAKE.
export function applyAddIbet(grid, number, amount) {
  const raw = Number(amount);
  if (legNotOffered({ type: 'ibet' }, number) || !Number.isFinite(raw) || Math.floor(raw) > MAX_STAKE) {
    return grid;
  }
  const amt = normalizeStake(raw, MAX_STAKE);
  if (amt === 0) return grid;
  return withOthersZeroed({ ...grid, ibet: { selected: true, big: amt, small: 0 } }, 'ibet');
}

// Canonical order-independent key for a betGrid (used for memoization and
// synchronous offer binding).
export function serializeBetGrid(grid) {
  return LEG_TYPES
    .map(t => `${t}:${grid?.[t]?.selected === true}:${normalizeStake(grid?.[t]?.big)}:${normalizeStake(grid?.[t]?.small)}`)
    .join('|');
}

// Synchronous render-time guards for UI state bound to external slip updates:
// - draftForValue clears a focused input draft the instant `value` diverges
//   from the draft's `baseValue` (zero 1-commit stale draft window).
// - offerForSlip hides a pending "Select iBet at $X" offer the instant the
//   number or betGrid changes.
export function draftForValue(draft, value) {
  return draft && draft.baseValue === value ? draft.text : null;
}

export function offerForSlip(offer, number, gridKey) {
  return offer && offer.number === number && offer.gridKey === gridKey ? offer : null;
}
