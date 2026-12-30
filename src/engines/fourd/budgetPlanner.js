// budgetPlanner — splits a per-draw budget across numbers × bet types under
// one of four objective modes. Every mode is honest: in a fixed-odds lottery
// no allocation changes the house edge built into the odds — the Big pool
// returns 65.9¢ per $1 and the Small pool 58.0¢ per $1 (every bet type within
// the SAME pool lands within ±0.7% of its pool rate — whole-dollar rounding in
// the published tables). What the modes legitimately change is the SHAPE of
// the outcome distribution — how often you win something, and how big the
// swings are. max_hit, min_variance and spread are bounded heuristics (greedy
// + local improvement) on truthful objective proxies, not proven global
// optima. max_ev runs a bounded whole-unit EV DP (exact within
// MAX_DP_BUDGET) and falls back to rate-first greedy above the cap.
// Engine-only API: consumed by scripts/test-engines.mjs; no UI component
// mounts plan() yet — accepted deferral (wiring the planner into a UI would be
// a new feature, out of scope for the deferred-minors sweep).

import { slipCost, portfolioStats, expectedValue, ibetGroup, permCount, coveredNumbers } from './betMath.js';

// max_ev budgets above this fall back to rate-first greedy (the DP's O(budget
// × candidates) table would otherwise be unbounded).
const MAX_DP_BUDGET = 100000;

// Pool precedence when two candidates tie on score, cost and number: Big first.
const POOL_RANK = { big: 0, small: 1 };

export const MODES = {
  max_ev: {
    id: 'max_ev',
    label: 'Max expected value',
    blurb: 'Solves a bounded whole-unit knapsack over the ranked candidates: each whole stake unit is a ticket at its own EV per $1, and the DP may allocate across numbers and entries (any whole units of any candidate) to maximise total expected value within the budget. In 4D every bet type within the same pool lands within ±0.7% of that pool\'s EV per $1 (whole-dollar rounding in the published tables), so the choice mostly reduces to the Big pool\'s 65.9¢ vs the Small pool\'s 58.0¢ per $1 — though whole-unit fitting can still prefer a larger ticket at the same rate (e.g. a $12 system alone over a $10 roll plus small units). Exact within a 100,000-unit budget; above that a rate-first greedy fallback runs (reported as optimal false, fallback rate-first-greedy).',
  },
  max_hit: {
    id: 'max_hit',
    label: 'Max chance of any prize (heuristic)',
    blurb: 'Heuristic search for P(≥1 prize): cover as many DISTINCT numbers as possible — iBet entries cover their permutations cheaply; never repeat Big coverage, and only add a Small ticket for numbers Big does not already cover — then improve with bounded single-add, swap and multi-drop moves. A heuristic, not a proven maximum: a different ticket mix can occasionally beat it. Budget that cannot be spent without repeating coverage stays unspent.',
  },
  min_variance: {
    id: 'min_variance',
    label: 'Min variance (smoother ride)',
    blurb: 'Prefers entries whose payouts are small-but-frequent (iBet on 24-permutation numbers) over longshot-style single-number Ordinary entries, trimming the swing of the outcome distribution.',
  },
  spread: {
    id: 'spread',
    label: 'Max spread',
    blurb: 'Prefers the cheapest unit tickets first so the budget buys the most separate entries across distinct numbers — same pool EV, broader coverage, softer dependence on any single draw.',
  },
};

// Candidate entries: [{ number, betType, pool, stake? }]. The planner never
// invents numbers — it allocates the given pool (user picks, or UI passes its
// generated set). `budget` is per draw, whole dollars.
export function plan({ budget, candidates, mode = 'max_hit' }) {
  // Unknown objective modes fall back to the default instead of crashing on
  // MODES[mode].blurb after scoring every candidate zero. Own-key string
  // lookup only: prototype keys ('constructor', 'toString', '__proto__', …)
  // and non-strings are not modes.
  const safeMode = typeof mode === 'string' && Object.hasOwn(MODES, mode) ? mode : 'max_hit';
  const rawBudget = Number(budget);
  const b = Number.isFinite(rawBudget) ? Math.max(0, Math.round(rawBudget)) : 0;
  const scored = candidates
    .map(c => ({ ...c, stake: 1, cost: slipCost({ ...c, stake: 1, drawDays: 1 }) }))
    .filter(c => c.cost !== null && portfolioStats([{ ...c, stake: 1 }]).cost > 0) // drops iBet on one-perm numbers (clause 2.5) and anything portfolioStats ignores (e.g. Roll position outside 0-3)
    .map(c => ({ ...c, score: scoreEntry(c, safeMode) }));

  // Rank: best first. Ties broken by cheaper cost, then bet type, pool (Big
  // before Small), number and roll position — a deterministic order independent
  // of candidate input order even when two pools tie on score. max_ev's DP
  // iterates this ranked list at each spend level and keeps the first candidate
  // that strictly beats (beyond EPS) the incumbent, reconstructing from the
  // stored pick chain; equal-EV allocations are not tie-broken beyond that
  // ranked iteration. The over-cap greedy fallback consumes candidates in this
  // same ranked order.
  scored.sort((a, b2) => b2.score - a.score || a.cost - b2.cost
    || String(a.betType).localeCompare(String(b2.betType))
    || (POOL_RANK[a.pool] ?? 2) - (POOL_RANK[b2.pool] ?? 2)
    || String(a.number).localeCompare(String(b2.number))
    || (a.position ?? 0) - (b2.position ?? 0));

  // Carry `position` through: downstream consumers (portfolioStats coverage,
  // the UI label, testBench replay) all key off it — dropping it would replay
  // a position-3 roll as a position-0 roll and score the wrong 10 numbers.
  const toAlloc = (c) => ({
    number: c.number, betType: c.betType, pool: c.pool, stake: 1, cost: c.cost,
    ...(c.betType === 'roll' ? { position: c.position ?? 0 } : {}),
  });
  // Coverage is a pure function of (betType, number, position); cache it so
  // the greedy pass and the improvement search never regenerate permutations
  // per evaluation.
  const covCache = new Map();
  const covOf = (e) => {
    const key = `${e.betType}|${e.number}|${e.position ?? 0}`;
    let cov = covCache.get(key);
    if (!cov) { cov = coveredNumbers(e); covCache.set(key, cov); }
    return cov;
  };
  const allocation = [];
  const taken = [];
  let left = b;
  // optimal is true only when the bounded whole-unit EV DP actually ran
  // (max_ev within MAX_DP_BUDGET); heuristic modes and the over-cap max_ev
  // greedy fallback report false. Over-cap max_ev also discloses the fallback.
  let optimal = false;
  let fallback = null;
  if (safeMode === 'max_ev') {
    // EV is linear in stake at each entry's own rate, so the maximal allocation
    // is an unbounded knapsack over whole stake units: choose non-negative
    // integer units per ranked candidate to maximise total EV within the
    // budget. Rate-first greedy misses better whole-unit fits (e.g. $12: a
    // $12 Big System at 65.9¢/$1 alone beats a $10 Big Roll at the same rate
    // plus two $1 Small units at 58.0¢/$1). DP over whole-dollar spend keeps
    // ranked-candidate order for ties; budgets beyond MAX_DP_BUDGET fall back
    // to the rate-first unit greedy.
    if (b <= MAX_DP_BUDGET) {
      const dp = new Array(b + 1).fill(-1);
      const pick = new Array(b + 1).fill(-1);
      dp[0] = 0;
      const EPS = 1e-12;
      for (let x = 1; x <= b; x++) {
        for (let i = 0; i < scored.length; i++) {
          const c = scored[i];
          const unit = c.cost;
          if (!(unit > 0) || unit > x || dp[x - unit] < 0) continue;
          const cand = dp[x - unit] + c.score * unit;
          if (cand > dp[x] + EPS) { dp[x] = cand; pick[x] = i; }
        }
      }
      let bestX = 0;
      for (let x = 1; x <= b; x++) if (dp[x] > dp[bestX] + EPS) bestX = x;
      if (bestX > 0) {
        const counts = new Array(scored.length).fill(0);
        for (let x = bestX; x > 0; x -= scored[pick[x]].cost) counts[pick[x]]++;
        for (let i = 0; i < scored.length; i++) {
          if (!counts[i]) continue;
          const a = toAlloc(scored[i]);
          a.stake = counts[i];
          a.cost = counts[i] * scored[i].cost;
          allocation.push(a);
          taken.push(scored[i]);
        }
        left = b - bestX;
      }
      optimal = true;
    } else {
      fallback = 'rate-first-greedy';
      for (const c of scored) {
        if (c.cost <= 0 || left < c.cost) continue;
        const take = Math.floor(left / c.cost);
        const a = toAlloc(c);
        a.stake = take;
        a.cost = take * c.cost;
        allocation.push(a);
        taken.push(c);
        left -= a.cost;
        if (left === 0) break;
      }
    }
  } else {
    // Big covers all 23 prize slots for its numbers; Small covers only the top 3.
    // So a Small ticket on a number Big already covers adds no any-prize chance,
    // while a Big ticket after Small still adds the 20 starter/consolation slots.
    // Buy an entry only when some covered number lacks at least that coverage.
    const seenBig = new Set();
    const seenSmall = new Set();
    for (const c of scored) {
      if (left < c.cost) continue;
      const covered = covOf(c);
      const isSmall = c.pool === 'small';
      const addsCoverage = covered.some(n => (isSmall ? !seenBig.has(n) && !seenSmall.has(n) : !seenBig.has(n)));
      if (!addsCoverage) continue;
      if (isSmall) covered.forEach(n => seenSmall.add(n));
      else covered.forEach(n => seenBig.add(n));
      allocation.push(toAlloc(c));
      taken.push(c);
      left -= c.cost;
      if (left === 0) break;
    }
  }

  // max_hit budget fit: density-greedy can strand budget on a cheap entry
  // while a higher-value entry fits only if that entry is dropped (e.g. a $10
  // budget with a $1 Ordinary and a $10 Roll at equal density). Improve by
  // single adds and 1-for-1 swaps while the covered prize-slot total rises.
  if (safeMode === 'max_hit') {
    // Prize-slot split of a coverage list: Big covers 23 slots per number,
    // Small only the top 3, and a Small number Big already covers adds nothing.
    const toBase = (list) => {
      const big = new Set();
      const small = new Set();
      for (const e of list) {
        const cov = covOf(e);
        if (e.pool === 'small') cov.forEach((n) => { if (!big.has(n)) small.add(n); });
        else cov.forEach((n) => { big.add(n); small.delete(n); });
      }
      let smallOnly = 0;
      for (const n of small) if (!big.has(n)) smallOnly++;
      return { big, small, smallOnly };
    };
    const slotsOf = (base) => base.big.size * 23 + base.smallOnly * 3;
    const slotCount = (list) => slotsOf(toBase(list));
    // Slot total after adding entry c to an existing split — O(covered(c)).
    const slotsAfterAdd = (base, c) => {
      const cov = covOf(c);
      const cBig = c.pool !== 'small';
      let bigCount = base.big.size;
      let smallCount = base.smallOnly;
      for (const n of cov) {
        if (base.big.has(n)) continue;
        if (cBig) {
          bigCount++;
          if (base.small.has(n)) smallCount--;
        } else if (!base.small.has(n)) {
          smallCount++;
        }
      }
      return bigCount * 23 + smallCount * 3;
    };
    const spare = scored.filter((c) => !taken.includes(c));
    let slots = slotCount(allocation);
    let improved = true;
    while (improved) {
      improved = false;
      const baseFull = toBase(allocation);
      for (let si = 0; si < spare.length; si++) {
        const c = spare[si];
        if (c.cost > left) continue;
        const nextSlots = slotsAfterAdd(baseFull, c);
        if (nextSlots > slots) {
          allocation.push(toAlloc(c));
          taken.push(c);
          spare.splice(si, 1);
          left -= c.cost;
          slots = nextSlots;
          improved = true;
          break;
        }
      }
      if (improved) continue;
      if (spare.length && allocation.length) {
        // 1-for-1 swaps: each allocated entry's removal split is built once per
        // state, so evaluating a swap is an O(covered(c)) delta.
        const without = allocation.map((_, ai) => toBase(allocation.filter((__, j) => j !== ai)));
        for (let si = 0; si < spare.length && !improved; si++) {
          const c = spare[si];
          for (let ai = 0; ai < allocation.length; ai++) {
            if (left + taken[ai].cost < c.cost) continue;
            const nextSlots = slotsAfterAdd(without[ai], c);
            if (nextSlots > slots) {
              const dropped = taken[ai];
              left += dropped.cost - c.cost;
              allocation[ai] = toAlloc(c);
              taken[ai] = c;
              spare[si] = dropped;
              slots = nextSlots;
              improved = true;
              break;
            }
          }
        }
      }
      if (improved) continue;
      // Multi-drop: replace several allocated entries with one spare when the
      // freed budget lets a larger ticket in (e.g. two $1 Ordinaries → $10 Roll).
      // Victim subsets are scored via per-state splits (overlap between jointly
      // dropped entries is evaluated on the real remaining coverage, not a nested
      // prefix) for allocations of at most EXACT_MULTI_DROP entries; larger
      // allocations fall back to cumulative removal ordered by ascending lost
      // slots per dollar freed.
      const EXACT_MULTI_DROP = 12;
      const nAlloc = allocation.length;
      const freeable = taken.reduce((s, t) => s + t.cost, 0);
      const needsMulti = nAlloc > 0 && spare.some((c) => c.cost > left && left + freeable >= c.cost);
      if (needsMulti) {
        const subsets = [];
        if (nAlloc <= EXACT_MULTI_DROP) {
          const total = 1 << nAlloc;
          for (let mask = 1; mask < total; mask++) {
            const indices = [];
            let freed = 0;
            for (let i = 0; i < nAlloc; i++) {
              if (mask & (1 << i)) { indices.push(i); freed += taken[i].cost; }
            }
            const kept = allocation.filter((_, i) => !(mask & (1 << i)));
            subsets.push({ indices, freed, base: toBase(kept) });
          }
        } else {
          const singleOut = allocation.map((_, ai) => toBase(allocation.filter((__, j) => j !== ai)));
          const ranked = allocation.map((_, ai) => ({
            ai,
            cost: taken[ai].cost,
            loss: slots - slotsOf(singleOut[ai]),
          })).sort((x, y) => (x.loss / x.cost) - (y.loss / y.cost) || x.cost - y.cost || x.ai - y.ai);
          const drop = [];
          let freed = 0;
          for (const r of ranked) {
            drop.push(r.ai);
            freed += r.cost;
            const dropSet = new Set(drop);
            subsets.push({ indices: drop.slice(), freed, base: toBase(allocation.filter((_, ai) => !dropSet.has(ai))) });
          }
        }
        for (let si = 0; si < spare.length && !improved; si++) {
          const c = spare[si];
          if (c.cost <= left) continue;
          const need = c.cost - left;
          if (left + freeable < c.cost) continue;
          let best = null; // { chosen, nextSlots, freed }
          for (const cand of subsets) {
            if (cand.freed < need) continue;
            const nextSlots = slotsAfterAdd(cand.base, c);
            if (nextSlots <= slots) continue;
            if (!best || nextSlots > best.nextSlots
              || (nextSlots === best.nextSlots && cand.freed < best.freed)
              || (nextSlots === best.nextSlots && cand.freed === best.freed && cand.indices.length < best.chosen.indices.length)) {
              best = { chosen: cand, nextSlots, freed: cand.freed };
            }
          }
          if (!best) continue;
          const dropSet = new Set(best.chosen.indices);
          const nextAlloc = [];
          const nextTaken = [];
          for (let ai = 0; ai < allocation.length; ai++) {
            if (dropSet.has(ai)) spare.push(taken[ai]);
            else { nextAlloc.push(allocation[ai]); nextTaken.push(taken[ai]); }
          }
          nextAlloc.push(toAlloc(c));
          nextTaken.push(c);
          spare.splice(si, 1);
          left += best.freed - c.cost;
          allocation.length = 0;
          allocation.push(...nextAlloc);
          taken.length = 0;
          taken.push(...nextTaken);
          slots = best.nextSlots;
          improved = true;
          break;
        }
      }
    }
  }

  const stats = portfolioStats(allocation);
  // Report the blend this allocation actually buys: mixing Big and Small pools
  // moves the expected return per $1 between the two pool rates (65.9¢ / 58.0¢),
  // so parity holds within a pool, not across pools.
  const rtpCents = stats.cost > 0 ? (stats.ev / stats.cost) * 100 : null;
  return {
    mode: safeMode,
    budget: b,
    unspent: left,
    allocation,
    ...stats,
    optimal, // true only when the bounded whole-unit EV DP actually ran
    fallback, // 'rate-first-greedy' when over-cap max_ev used the fallback, else null
    note: MODES[safeMode].blurb,
    honestLine: `${rtpCents === null ? 'Nothing is staked yet' : `This allocation returns ${rtpCents.toFixed(1)}¢ per $1 on average`} — Big-pool tickets return 65.9¢/$1 and Small-pool 58.0¢/$1 (every bet type within a pool stays within ±0.7% of its pool rate from published-table rounding). Modes only change the shape of the outcomes, never the odds.`,
  };
}

function scoreEntry(entry, mode) {
  const group = entry.betType === 'ibet' ? ibetGroup(entry.number) : null;
  const ev = expectedValue(entry.betType === 'ibet' ? 'ibet' : 'ordinary', entry.pool, group);
  const perDollarCost = entry.cost; // stake 1, drawDays 1
  switch (mode) {
    case 'max_ev': {
      // EV per dollar spent; iBet group EVs vary by at most ±0.7% from
      // rounding in the published table.
      const evTotal = entry.betType === 'ibet' ? ev
        : ev * (entry.betType === 'system' ? permCount(entry.number)
          : entry.betType === 'roll' ? 10 : 1);
      return evTotal / perDollarCost;
    }
    case 'max_hit': {
      // Marginal P(≥1 prize) added per dollar: each covered number brings 23
      // prize slots with Big (1st–3rd, Starter, Consolation — 0.23%) but only
      // the top 3 with Small (0.03%), so rank covered prize slots per dollar.
      // Big and Small on the same number never tie, and the allocation no
      // longer depends on candidate order.
      const k = entry.betType === 'ibet' ? group
        : entry.betType === 'system' ? permCount(entry.number)
        : entry.betType === 'roll' ? 10 : 1;
      const slotsPerNumber = entry.pool === 'small' ? 3 : 23;
      return (k * slotsPerNumber) / perDollarCost;
    }
    case 'min_variance': {
      // Reward smoothness PER DOLLAR using the exact single-entry payout SD.
      // Covered numbers share each draw, so whole-entry variance is not a
      // simple √units scaling. Normalising SD by cost keeps the per-dollar
      // comparison: a $24 System ticket (exact SD ≈ 118.83, ≈ 4.95/$) beats
      // a $1 Ordinary entry (SD 24.28/$).
      const sd = portfolioStats([{ ...entry, stake: 1 }]).sd;
      const evTotal = entry.betType === 'ibet' ? ev
        : ev * (entry.betType === 'system' ? permCount(entry.number)
          : entry.betType === 'roll' ? 10 : 1);
      const sdPerDollar = sd / perDollarCost;
      return evTotal / perDollarCost / (1 + sdPerDollar / 10);
    }
    case 'spread': {
      // Cheapest unit tickets first so the budget buys the most separate entries
      // (distinct-number breadth), with covered numbers as the tiebreak — a
      // deliberately different ranking from max_hit's density score.
      const k = entry.betType === 'ibet' ? group
        : entry.betType === 'system' ? permCount(entry.number)
        : entry.betType === 'roll' ? 10 : 1;
      return 1 / perDollarCost + k / (perDollarCost * 1000);
    }
    default:
      return 0;
  }
}
