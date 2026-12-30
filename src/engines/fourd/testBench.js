// testBench — "Test My Numbers": replays a slip against real historical
// draws. Answers "what WOULD this have returned" — a description of the past,
// not a prediction of the next draw (draws are independent; the replayed net
// has no bearing on future odds).

import { payoutFor, slipCost, ibetGroup, rollPosition } from './betMath.js';
import { statsDraws } from './drawStats.js';

// Replay entries [{ number, betType, pool, stake, position? }] over draws
// (newest-first per app convention; order only affects per-draw listing).
// Sweep-day draws are INCLUDED by default here (they are real draws you could
// have bet on) but can be excluded to match the stats engine's default view.
export function replay({ entries, draws, excludeSweep = false }) {
  const rows = statsDraws(draws, { excludeSweep });
  const perEntry = entries.map(e => {
    const costPerDraw = entryCostPerDraw(e);
    // Clause 2.5: iBet and System are not offered on one-permutation numbers —
    // the slip cannot be placed, so it stakes and wins nothing. Flagged so the
    // UI can say so instead of silently showing $0.
    const notOffered = (e.betType === 'ibet' || e.betType === 'system')
      && ibetGroup(e.number) === null;
    // Shared betMath Roll position validator: an invalid position (outside
    // integer 0..3) is not priced, paid or staked here either.
    const invalidRoll = e.betType === 'roll' && rollPosition(e.position) === null;
    const dead = notOffered || invalidRoll;
    let won = 0;
    const hits = [];
    for (const d of rows) {
      const drawWin = dead ? 0 : drawPayout(e, d);
      if (drawWin > 0) hits.push({ drawNo: d.drawNo, date: d.date, amount: drawWin });
      won += drawWin;
    }
    const staked = dead ? 0 : costPerDraw * rows.length;
    return {
      number: e.number,
      betType: e.betType,
      pool: e.pool,
      stake: e.stake,
      // Carry the roll's position so consumers label/re-derive the covered
      // numbers from the row itself (same contract as plan() allocations).
      // A rejected invalid position is preserved as-is (never normalised to
      // slot 0), so re-feeding this row keeps it priced at 0 everywhere —
      // except non-finite numbers (NaN, ±Infinity), which JSON.stringify turns
      // into null and rollPosition(null) reads as slot 0. Emit the JSON-safe
      // invalid sentinel -1 for those so a JSON round-trip cannot revive the
      // roll as priced position 0; -1 is still invalid to rollPosition.
      ...(e.betType === 'roll'
        ? { position: invalidRoll ? jsonSafeRollPosition(e.position) : rollPosition(e.position) }
        : {}),
      notOffered,
      drawsPlayed: rows.length,
      costPerDraw: dead ? 0 : costPerDraw,
      staked,
      won,
      net: won - staked,
      hitCount: hits.length,
      hitRate: rows.length ? hits.length / rows.length : 0,
      hits: hits.slice(0, 20), // cap for display; counts above stay exact
      // Uncapped list for engine consumers that aggregate per-draw winnings
      // (slipReplay merges legs); the display cap above must not truncate them.
      allHits: hits,
    };
  });

  const staked = perEntry.reduce((a, e) => a + e.staked, 0);
  const won = perEntry.reduce((a, e) => a + e.won, 0);
  const hitCount = perEntry.reduce((a, e) => a + e.hitCount, 0);
  return {
    drawsPlayed: rows.length,
    staked,
    won,
    net: won - staked,
    rtp: staked ? won / staked : 0,
    hitCount,
    perEntry,
    honestLine: 'A replay of past draws. It describes what would have happened — it does not change what happens next.',
  };
}

// One entry's winnings in one draw, via betMath.payoutFor semantics:
// ordinary pays the exact number; system pays every permutation at the
// Ordinary table; ibet pays the published group table across permutations;
// roll pays its 10 covered numbers as Ordinary entries (position passed).
function drawPayout(entry, draw) {
  return payoutFor(entry.number, draw, entry.betType, entry.stake, entry.pool, entry.position);
}

function entryCostPerDraw(entry) {
  const cost = slipCost({ betType: entry.betType, number: entry.number, stake: entry.stake, drawDays: 1, position: entry.position });
  return cost === null ? 0 : cost;
}

// Replay rows must survive JSON serialisation without an invalid Roll turning
// into slot 0: JSON.stringify(NaN/Infinity/-Infinity) gives null, boxed
// Number(0) serialises as 0, and BigInt makes JSON.stringify throw. Every
// non-JSON-safe invalid position becomes the invalid sentinel -1; finite
// numbers and strings/booleans already round-trip to invalid values and are
// preserved as-is. The shared rollPosition validator is unchanged
// (null/omitted still mean slot 0).
function jsonSafeRollPosition(position) {
  if (typeof position === 'number' && Number.isFinite(position)) return position;
  if (typeof position === 'string' || typeof position === 'boolean') return position;
  return -1;
}
