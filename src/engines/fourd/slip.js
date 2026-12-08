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
  ibetGroup, coveredNumbers, portfolioStats, slipCost,
} from './betMath.js';
import { replay } from './testBench.js';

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
    { label: 'Starter (×10)', big: table.big.starter ?? null, small: table.small.starter ?? null },
    { label: 'Consolation (×10)', big: table.big.consolation ?? null, small: table.small.consolation ?? null },
  ];
}

// Combined slip summary for a list of legs on one number, entered for `days`
// draws. Every figure is engine-derived:
// - cost: sum of per-leg costs × days; costPerDraw stays per draw
// - any-prize chance: exact mixed-pool figure from portfolioStats over the
//   UNION of covered numbers (a number with Ordinary + iBet legs covers its
//   perms once, not twice); slips with no Big money can only win on the 3
//   top prizes, so they get the Small figure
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

// Rebalance money across the SELECTED, OFFERED, NON-EMPTY rows only — the
// Budget check chip actions. Never touches DESELECTED rows (remembered stakes
// survive untouched) or clause-2.5-not-offered rows. Prices active rows via
// legCostPerDraw so System Entry (×perms) and 4D Roll (×10) conserve actual
// per-draw spend when moving into iBet. Returns { grid, status, total }.
export function rebalanceBetGrid(grid, mode, number) {
  const activeTypes = LEG_TYPES.filter(t => grid?.[t]?.selected === true
    && !legNotOffered({ type: t }, number)
    && !legEmpty(grid[t]));
  const total = activeTypes.reduce((sum, t) => {
    const s = legStakes(grid[t]);
    return sum + legCostPerDraw({ type: t, ...s }, number);
  }, 0);

  if (mode === 'odds') {
    // Guard iBet FIRST: on a one-perm number (clause 2.5) the offer must
    // never fire and no stake may move, even when only iBet/System had stakes.
    if (legNotOffered({ type: 'ibet' }, number)) {
      return { grid, status: 'not_offered', total };
    }
    if (total === 0) return { grid, status: 'empty', total: 0 };
    if (total > MAX_LEG_STAKE) {
      return { grid, status: 'exceeds_cap', total };
    }
    if (grid?.ibet?.selected !== true) {
      return { grid, status: 'offer_ibet', total };
    }
    // Move ALL active per-draw spend into iBet Big; other SELECTED rows zero
    // out (they stay selected); deselected rows keep their remembered stakes.
    return {
      grid: withOthersZeroed({ ...grid, ibet: { ...grid.ibet, big: total, small: 0 } }, 'ibet'),
      status: 'moved_to_ibet',
      total,
    };
  }

  if (total === 0) return { grid, status: 'empty', total: 0 };

  // swing / smooth / both: reshape every SELECTED, OFFERED row in place.
  // Pre-check destination pool limits so a cumulative stake > MAX_LEG_STAKE
  // never silently clamps and discards spend.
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
    if (big > MAX_LEG_STAKE || small > MAX_LEG_STAKE) {
      return { grid, status: 'exceeds_cap', total };
    }
    nextGrid[t] = { ...nextGrid[t], big, small };
  }
  return { grid: nextGrid, status: 'rebalanced', total };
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
