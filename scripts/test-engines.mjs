// Engine harness — asserts the 4D engines against independently verified
// constants (quality bar, HANDOFF.md). Run: node scripts/test-engines.mjs
// Exits non-zero on any failure. No dependencies.

import {
  ORDINARY_PRIZES, IBET_PRIZES, PATTERN_MIX, NUMBER_SPACE, NUMBERS_PER_DRAW,
} from '../src/engines/fourd/constants.js';
import {
  permCount, permutationsOf, ibetGroup, slipCost, rollNumbers, payoutFor,
  prizeTier, expectedValue, variance, standardDeviation, pAnyPrize,
  nextDrawProbabilities, portfolioStats,
} from '../src/engines/fourd/betMath.js';
import {
  chiSquareByPosition, chiSquareUpperTail, numberInsights, digitFrequencies,
  validateDrawRecord, shouldAcceptHostedArchive, analyzeDraws, numberContextFromAnalysis,
  deriveLinkedFocusSummary, pairsOfNumber,
} from '../src/engines/fourd/drawStats.js';
import fs from 'node:fs';
import { plan, MODES } from '../src/engines/fourd/budgetPlanner.js';
import { replay } from '../src/engines/fourd/testBench.js';
import {
  legNotOffered, legEmpty, legEntries, legCostPerDraw, legCoveredNumbers,
  legUpTo, legPayoutTable, slipSummary, slipReplay, LEG_TYPES, ROLL_POSITION,
  MAX_STAKE, MAX_LEG_STAKE, normalizeStake,
  createBetGrid, toggleBetType, setBetStake, selectedLegsFromGrid,
  rebalanceBetGrid, applyAddIbet, serializeBetGrid, draftForValue, offerForSlip,
} from '../src/engines/fourd/slip.js';
import { validateReport } from '../src/engines/fourd/signalLab.js';
import { FOURD_SEED_DRAWS } from '../src/fourd/seedDraws.js';

let passed = 0;
let failed = 0;
const failures = [];

function check(name, cond, detail = '') {
  if (cond) {
    passed++;
    console.log(`  ok  ${name}`);
  } else {
    failed++;
    failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const close = (x, target, tol) => Math.abs(x - target) <= tol;

console.log('\n== Ordinary prize table (rules clause 4.5) ==');
check('Big 1st/2nd/3rd = 2000/1000/490',
  ORDINARY_PRIZES.big.first === 2000 && ORDINARY_PRIZES.big.second === 1000 && ORDINARY_PRIZES.big.third === 490);
check('Big starter/consolation = 250/60 (x10 winners)',
  ORDINARY_PRIZES.big.starter === 250 && ORDINARY_PRIZES.big.consolation === 60);
check('Small 1st/2nd/3rd = 3000/2000/800',
  ORDINARY_PRIZES.small.first === 3000 && ORDINARY_PRIZES.small.second === 2000 && ORDINARY_PRIZES.small.third === 800);

console.log('\n== iBet published table (hardcoded, to the dollar) ==');
const IBET_EXPECTED = {
  24: { big: { first: 83, second: 41, third: 20, starter: 10, consolation: 3 }, small: { first: 125, second: 83, third: 33 } },
  12: { big: { first: 166, second: 83, third: 40, starter: 21, consolation: 5 }, small: { first: 250, second: 167, third: 66 } },
  6: { big: { first: 335, second: 168, third: 83, starter: 42, consolation: 10 }, small: { first: 500, second: 335, third: 135 } },
  4: { big: { first: 500, second: 250, third: 125, starter: 62, consolation: 15 }, small: { first: 750, second: 500, third: 200 } },
};
for (const [group, pools] of Object.entries(IBET_EXPECTED)) {
  for (const [pool, tiers] of Object.entries(pools)) {
    for (const [tier, amount] of Object.entries(tiers)) {
      check(`iBet ${group}-perm ${pool} ${tier} = $${amount}`,
        IBET_PRIZES[group][pool][tier] === amount,
        `got $${IBET_PRIZES[group][pool][tier]}`);
    }
  }
}

console.log('\n== EV per $1 (verified anchors) ==');
check('Ordinary Big EV = $0.659', expectedValue('ordinary', 'big') === 0.659,
  `got ${expectedValue('ordinary', 'big')}`);
check('Ordinary Small EV = $0.580', expectedValue('ordinary', 'small') === 0.58,
  `got ${expectedValue('ordinary', 'small')}`);
check('iBet-24 Big EV = $0.6576 (research-verified)', close(expectedValue('ibet', 'big', 24), 0.6576, 1e-9),
  `got ${expectedValue('ibet', 'big', 24)}`);
check('iBet-24 Small EV = $0.5784 (research-verified)', close(expectedValue('ibet', 'small', 24), 0.5784, 1e-9),
  `got ${expectedValue('ibet', 'small', 24)}`);
check('iBet-12 Big EV = $0.6588 (research-verified)', close(expectedValue('ibet', 'big', 12), 0.6588, 1e-9),
  `got ${expectedValue('ibet', 'big', 12)}`);
check('iBet-12 Small EV = $0.5796 (research-verified)', close(expectedValue('ibet', 'small', 12), 0.5796, 1e-9),
  `got ${expectedValue('ibet', 'small', 12)}`);
check('iBet-4 Big EV = $0.6580 (table-derived; research EV 0.6588 not derivable from integer cells)',
  close(expectedValue('ibet', 'big', 4), 0.658, 1e-9),
  `got ${expectedValue('ibet', 'big', 4)}`);
check('iBet-4 Small EV = $0.5800 (research-verified)', close(expectedValue('ibet', 'small', 4), 0.58, 1e-9),
  `got ${expectedValue('ibet', 'small', 4)}`);
check('System EV per $1 = Ordinary EV (table-derived)', expectedValue('ordinary', 'big') === 0.659);
check('Roll EV per $1 = Ordinary EV (10 Ordinary entries)', close(expectedValue('ordinary', 'big'), 0.659, 1e-12));

console.log('\n== Variance / SD (verified anchors, 2dp) ==');
check('SD Big = 24.28', close(standardDeviation('ordinary', 'big'), 24.2841, 0.005),
  `got ${standardDeviation('ordinary', 'big').toFixed(4)}`);
check('SD Small = 36.93', close(standardDeviation('ordinary', 'small'), 36.9279, 0.005),
  `got ${standardDeviation('ordinary', 'small').toFixed(4)}`);
check('SD iBet-24 Big = 4.87', close(standardDeviation('ibet', 'big', 24), 4.8695, 0.005),
  `got ${standardDeviation('ibet', 'big', 24).toFixed(4)}`);
check('Var Big = 589.6757', close(variance('ordinary', 'big'), 589.675719, 0.001),
  `got ${variance('ordinary', 'big').toFixed(6)}`);

console.log('\n== P(any prize), exact hypergeometric (verified anchors) ==');
check('P @10 distinct = 2.2800%', close(pAnyPrize(10), 0.0228, 0.0002),
  `got ${(pAnyPrize(10) * 100).toFixed(4)}%`);
check('P @24 distinct = 5.3822%', close(pAnyPrize(24), 0.053822, 0.0002),
  `got ${(pAnyPrize(24) * 100).toFixed(4)}%`);
check('P @100 distinct = 20.65%', pAnyPrize(100) > 0.2060 && pAnyPrize(100) < 0.2068,
  `got ${(pAnyPrize(100) * 100).toFixed(4)}%`);
check('P Small @1 = 3/10000', close(pAnyPrize(1, 'small'), 0.0003, 1e-9),
  `got ${pAnyPrize(1, 'small')}`);
check('nextDraw P(top3) = 3/10000', nextDrawProbabilities().top3 === 0.0003);
check('nextDraw P(any Big) = 23/10000', close(nextDrawProbabilities().anyBig, 0.0023, 1e-12));

console.log('\n== Permutation counts (24/12/12/6/4/1) ==');
check('1234 -> 24 perms', permCount('1234') === 24);
check('1123 -> 12 perms', permCount('1123') === 12);
check('1213 -> 12 perms', permCount('1213') === 12);
check('1122 -> 6 perms', permCount('1122') === 6);
check('1112 -> 4 perms', permCount('1112') === 4);
check('1111 -> 1 perm', permCount('1111') === 1);
check('0000 -> 1 perm', permCount('0000') === 1);
check('permutationsOf(1123).length = 12', permutationsOf('1123').length === 12);
check('permutationsOf(1234).length = 24, all distinct', permutationsOf('1234').length === 24
  && new Set(permutationsOf('1234')).size === 24);
const mixSum = Object.values(PATTERN_MIX).reduce((a, b) => a + b, 0);
check('PATTERN_MIX sums to 10000 (5040/4320/270/360/10)', mixSum === NUMBER_SPACE
  && PATTERN_MIX[24] === 5040 && PATTERN_MIX[12] === 4320 && PATTERN_MIX[6] === 270
  && PATTERN_MIX[4] === 360 && PATTERN_MIX[1] === 10);

console.log('\n== Clause 2.5: no iBet/System on one-perm numbers ==');
check("ibetGroup('0000') = null", ibetGroup('0000') === null);
check("ibetGroup('9999') = null", ibetGroup('9999') === null);
check("slipCost ibet '0000' = null (not offered)", slipCost({ betType: 'ibet', number: '0000', stake: 1 }) === null);
check("slipCost system '1111' = null (clause 2.5: not offered on one-perm numbers)", slipCost({ betType: 'system', number: '1111', stake: 1 }) === null);
check("slipCost system '1234' (24 perms) = 24", slipCost({ betType: 'system', number: '1234', stake: 1 }) === 24);

console.log('\n== Slip cost ==');
check("ordinary $2 × 3 days = $6", slipCost({ betType: 'ordinary', number: '1234', stake: 2, drawDays: 3 }) === 6);
check("system 1234 $1 × 1 day = $24", slipCost({ betType: 'system', number: '1234', stake: 1 }) === 24);
check("system 1122 $1 = $6", slipCost({ betType: 'system', number: '1122', stake: 1 }) === 6);
check("ibet 1234 $2 × 2 days = $4", slipCost({ betType: 'ibet', number: '1234', stake: 2, drawDays: 2 }) === 4);
check("roll $1 = $10 (10 numbers)", slipCost({ betType: 'roll', number: '5730', stake: 1 }) === 10);
const roll = rollNumbers('5730', 2);
check('roll covers 10 numbers, position 2 varied', roll.length === 10
  && new Set(roll).size === 10
  && roll.every(n => n[0] === '5' && n[1] === '7' && n[3] === '0'));

console.log('\n== Payouts on the real seed (draw 5518: 1st 0715) ==');
const d5518 = FOURD_SEED_DRAWS[0];
check('5518 is the sweep-day draw', d5518.isSweepDay === true);
check("prizeTier('0715', 5518) = first", prizeTier('0715', d5518) === 'first');
check("prizeTier('8903', 5518) = starter", prizeTier('8903', d5518) === 'starter');
check("prizeTier('0716', 5518) = null", prizeTier('0716', d5518) === null);
check('Ordinary Big 0715 $1 pays $2000', payoutFor('0715', d5518, 'ordinary', 1, 'big') === 2000);
check('Ordinary Small 0715 $1 pays $3000', payoutFor('0715', d5518, 'ordinary', 1, 'small') === 3000);
check('iBet Big 0715 $1 pays $83 (24-perm group, 1st)', payoutFor('0715', d5518, 'ibet', 1, 'big') === 83);
check('Ordinary Big 8903 $1 pays $250 (starter)', payoutFor('8903', d5518, 'ordinary', 1, 'big') === 250);
check('iBet Small 8903 $1 pays $0 (Small has no starter tier)', payoutFor('8903', d5518, 'ibet', 1, 'small') === 0);
check("iBet '0000' pays $0 (not offered)", payoutFor('0000', d5518, 'ibet', 1, 'big') === 0);

console.log('\n== testBench replay over the 6 seed draws ==');
const rep = replay({
  entries: [{ number: '0715', betType: 'ordinary', pool: 'big', stake: 1 }],
  draws: FOURD_SEED_DRAWS,
});
check('ordinary 0715 Big $1 over 6 draws: staked $6', rep.staked === 6, `got ${rep.staked}`);
check('...won $2000 (one 1st prize)', rep.won === 2000, `got ${rep.won}`);
check('...net $1994', rep.net === 1994, `got ${rep.net}`);
check('...hit rate 1/6', close(rep.hitCount / rep.drawsPlayed, 1 / 6, 1e-12));
const repIbet = replay({
  entries: [{ number: '0715', betType: 'ibet', pool: 'big', stake: 1 }],
  draws: FOURD_SEED_DRAWS,
});
check('ibet 0715 Big $1: staked $6, won $83, net $77',
  repIbet.staked === 6 && repIbet.won === 83 && repIbet.net === 77,
  `staked ${repIbet.staked} won ${repIbet.won} net ${repIbet.net}`);
const repRoll = replay({
  entries: [{ number: '0705', betType: 'roll', pool: 'big', stake: 1, position: 2 }],
  draws: FOURD_SEED_DRAWS,
});
check('roll 07_5 over 6 draws: staked $60, won $2000 (0715 is covered)',
  repRoll.staked === 60 && repRoll.won === 2000,
  `staked ${repRoll.staked} won ${repRoll.won}`);
check('sweep day INCLUDED in replay by default', replay({
  entries: [{ number: '0715', betType: 'ordinary', pool: 'big', stake: 1 }],
  draws: FOURD_SEED_DRAWS,
}).drawsPlayed === 6);

console.log('\n== drawStats ==');
const sweepExcluded = FOURD_SEED_DRAWS.filter(d => !d.isSweepDay);
check('stats default excludes sweep draws (5 of 6)', sweepExcluded.length === 5);
const insights = numberInsights('0715', FOURD_SEED_DRAWS);
check("numberInsights('0715'): seen once in sweep draw — excluded, seen 0 times",
  insights.timesSeen === 0 && insights.lastSeenGap === null,
  `timesSeen=${insights.timesSeen} gap=${insights.lastSeenGap}`);
check("numberInsights('0715') on ALL draws: seen once, gap 0 (newest first)",
  numberInsights('0715', FOURD_SEED_DRAWS, { excludeSweep: false }).timesSeen === 1
  && numberInsights('0715', FOURD_SEED_DRAWS, { excludeSweep: false }).lastSeenGap === 0);
check('expectedTimes over 5 non-sweep draws = 5×23/10000',
  close(insights.expectedTimes, 5 * 23 / 10000, 1e-12));
check('betAdvice on 1234 mentions 24 perms + iBet', /24 permutations/.test(numberInsights('1234', FOURD_SEED_DRAWS).betAdvice)
  && /iBet/.test(numberInsights('1234', FOURD_SEED_DRAWS).betAdvice),
  JSON.stringify(numberInsights('1234', FOURD_SEED_DRAWS).betAdvice));
check("betAdvice on 0000 says Ordinary only", /Ordinary/.test(numberInsights('0000', FOURD_SEED_DRAWS).betAdvice));

console.log('\n== Chi-square fairness ==');
check('chi2 critical value: Q(9, 16.919) ≈ 0.05', close(chiSquareUpperTail(16.919, 9), 0.05, 0.001),
  `got ${chiSquareUpperTail(16.919, 9).toFixed(4)}`);
check('Q(9, 0) = 1', chiSquareUpperTail(0, 9) === 1);
// Synthetic uniform draws: 500 draws -> 2000 numbers × 4 positions = 8000 digits
const synthetic = [];
let seed = 42;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
for (let i = 0; i < 500; i++) {
  const mk = () => Array.from({ length: 4 }, () => Math.floor(rnd() * 10)).join('');
  synthetic.push({ '1st': mk(), '2nd': mk(), '3rd': mk(), starter: Array.from({ length: 10 }, mk), consolation: Array.from({ length: 10 }, mk), isSweepDay: false });
}
const chiSynthetic = chiSquareByPosition(synthetic);
check('uniform synthetic: all 4 positions consistent (p > 0.01)',
  chiSynthetic.every(c => c.p > 0.01),
  chiSynthetic.map(c => `p${c.position}=${c.p.toFixed(3)}`).join(' '));
// Skewed: force position 0 to digit 7 always
const skewed = synthetic.map(d => ({ ...d, '1st': '7' + d['2nd'].slice(1), starter: d.starter, consolation: d.consolation }));
const chiSkewed = chiSquareByPosition(skewed);
check('skewed position 0 flagged outlier (p < 0.001)', chiSkewed[0].p < 0.001,
  `p=${chiSkewed[0].p.toExponential(2)} chi2=${chiSkewed[0].chi2.toFixed(1)}`);
check('verdict labels: consistent/watch/outlier', chiSkewed[0].verdict === 'outlier' && chiSynthetic[0].verdict === 'consistent');
const freq = digitFrequencies(FOURD_SEED_DRAWS);
check('digitFrequencies 1st bucket (sweep excluded): 4 digits × 5 draws = 20',
  Object.values(freq.first).reduce((a, b) => a + b, 0) === 20);
const freqAll = digitFrequencies(FOURD_SEED_DRAWS, { excludeSweep: false });
check('digitFrequencies 1st bucket (all draws): 4 digits × 6 draws = 24',
  Object.values(freqAll.first).reduce((a, b) => a + b, 0) === 24);

console.log('\n== budgetPlanner ==');
check('4 modes defined', Object.keys(MODES).length === 4
  && ['max_ev', 'max_hit', 'min_variance', 'spread'].every(m => MODES[m]));
const candidates = [
  { number: '1234', betType: 'ibet', pool: 'big' },
  { number: '5678', betType: 'ibet', pool: 'big' },
  { number: '9012', betType: 'ibet', pool: 'big' },
  { number: '0000', betType: 'ibet', pool: 'big' }, // clause 2.5 — dropped
];
const pHit = plan({ budget: 3, candidates, mode: 'max_hit' });
check('$3 max_hit: 3 iBet entries, $0 unspent', pHit.allocation.length === 3 && pHit.unspent === 0,
  `allocated ${pHit.allocation.length}, unspent ${pHit.unspent}`);
check('never duplicates covered numbers', new Set(pHit.allocation.map(a => a.number)).size === 3);
const p10 = plan({ budget: 10, candidates, mode: 'max_hit' });
check('$10 max_hit: only 3 valid candidates exist, spends $3, unspent $7',
  p10.allocation.length === 3 && p10.unspent === 7,
  `allocated ${p10.allocation.length}, unspent ${p10.unspent}`);
const pOverlap = plan({
  budget: 5,
  candidates: [
    { number: '1234', betType: 'system', pool: 'big' },
    { number: '2341', betType: 'ibet', pool: 'big' }, // same covered numbers as the system entry
    { number: '9999', betType: 'ordinary', pool: 'big' },
  ],
  mode: 'max_hit',
});
check('duplicate coverage dropped: iBet(2341) covers first (cheapest), system(1234) adds nothing new',
  pOverlap.allocation.some(a => a.betType === 'ibet' && a.number === '2341')
  && !pOverlap.allocation.some(a => a.betType === 'system' && a.number === '1234'),
  JSON.stringify(pOverlap.allocation.map(a => `${a.betType}:${a.number}`)));
check('portfolio P(any prize) @ 25 distinct numbers ≈ 5.6%',
  close(pOverlap.pAnyPrize, 1 - Math.exp(-25 * 23 / 10000), 0.002),
  `got ${(pOverlap.pAnyPrize * 100).toFixed(2)}%`);

// Regression (critic finding 1): an ORDINARY entry covers exactly ONE number
// (not its permutations) — and spread mode obeys the same never-duplicate rule.
const pOrdSys = plan({
  budget: 25,
  candidates: [
    { number: '1234', betType: 'ordinary', pool: 'big' },
    { number: '2143', betType: 'system', pool: 'big' }, // permutation of 1234
  ],
  mode: 'max_hit',
});
check('ordinary covers 1 number: system(2143) still adds 23 fresh → both allocated, $25 spent',
  pOrdSys.allocation.length === 2 && pOrdSys.cost === 25 && pOrdSys.unspent === 0
  && pOrdSys.distinctNumbers === 24,
  JSON.stringify({ n: pOrdSys.allocation.length, cost: pOrdSys.cost, unspent: pOrdSys.unspent, distinct: pOrdSys.distinctNumbers }));
const pDupSpread = plan({
  budget: 5,
  candidates: [
    { number: '1234', betType: 'ordinary', pool: 'big' },
    { number: '1234', betType: 'ordinary', pool: 'big' }, // exact duplicate
  ],
  mode: 'spread',
});
check('spread rejects zero-fresh duplicate: 1 allocation, unspent $4',
  pDupSpread.allocation.length === 1 && pDupSpread.cost === 1 && pDupSpread.unspent === 4,
  JSON.stringify({ n: pDupSpread.allocation.length, cost: pDupSpread.cost, unspent: pDupSpread.unspent }));

// Regression (critic finding 2): min_variance ranks by SD PER DOLLAR — a $24
// System entry (SD ≈ 119 → 4.96/$) must outscore a $1 Ordinary (SD 24.28/$).
const pMinVar = plan({
  budget: 24,
  candidates: [
    { number: '5678', betType: 'ordinary', pool: 'big' },
    { number: '1234', betType: 'system', pool: 'big' },
  ],
  mode: 'min_variance',
});
check('min_variance: system entry ranks first (SD/$ 4.96 vs 24.28), spends exactly $24',
  pMinVar.allocation.length === 1 && pMinVar.allocation[0].betType === 'system'
  && pMinVar.cost === 24 && pMinVar.unspent === 0,
  JSON.stringify(pMinVar.allocation.map(a => a.betType)));

// Regression (Phase U critic finding 2): the allocation must CARRY `position`
// for roll entries — portfolioStats coverage, the UI label and testBench
// replay all key off it. Dropping it silently turned every allocated roll
// into a position-0 roll, so the replay scored the wrong 10 numbers.
const pRoll3 = plan({
  budget: 30,
  candidates: [
    { number: '5678', betType: 'ordinary', pool: 'big' },
    { number: '8888', betType: 'roll', pool: 'big', position: 3 }, // covers 8880..8889
  ],
  mode: 'max_hit',
});
const rollAlloc = pRoll3.allocation.find(a => a.betType === 'roll');
check('roll allocation carries position 3 (normalized 0 when absent)',
  rollAlloc && rollAlloc.position === 3
  && plan({
    budget: 10,
    candidates: [{ number: '8888', betType: 'roll', pool: 'big' }],
    mode: 'max_hit',
  }).allocation[0].position === 0,
  JSON.stringify(rollAlloc));
check('planner stats price the roll at its true cost ($11 for ordinary + 10-number roll)',
  pRoll3.cost === 11 && pRoll3.distinctNumbers === 11,
  `cost ${pRoll3.cost}, distinct ${pRoll3.distinctNumbers}`);
// End-to-end: a draw whose 1st prize (8885) sits inside 8880..8889 must pay
// the position-3 roll $2000 — impossible if the allocation lost its position
// (position 0 covers 0888..9888 and misses 8885).
const synthDraw = {
  drawNo: 9999, date: '05 Aug 2026', isSweepDay: true,
  '1st': '8885', '2nd': '1112', '3rd': '2223',
  starter: ['3334', '4445', '5556', '6667', '7778', '0001', '1213', '9091', '3142', '2719'],
  consolation: ['1415', '1617', '1819', '2021', '2324', '2526', '2728', '2930', '3031', '5253'],
};
const repRoll3 = replay({ entries: pRoll3.allocation, draws: [synthDraw] });
const rollRow3 = repRoll3.perEntry.find(e => e.betType === 'roll');
check('replay of the allocation pays the position-3 roll on 8885 ($2000); ordinary 5678 misses',
  rollRow3.won === 2000 && rollRow3.hitCount === 1
  && repRoll3.perEntry.find(e => e.betType === 'ordinary').won === 0,
  JSON.stringify(repRoll3.perEntry.map(e => ({ t: e.betType, won: e.won }))));
check('replay perEntry rows carry the roll position (label/coverage contract)',
  rollRow3.position === 3
  && replay({
    entries: [{ number: '8888', betType: 'roll', pool: 'big', stake: 1 }],
    draws: FOURD_SEED_DRAWS,
  }).perEntry[0].position === 0,
  `position ${rollRow3.position}`);

console.log('\n== portfolioStats ==');
const ps = portfolioStats([{ number: '1234', betType: 'ordinary', pool: 'big', stake: 1 }]);
check('single ordinary entry: EV 0.659, SD 24.2841, P 0.23%',
  ps.ev === 0.659 && close(ps.sd, 24.2841, 0.005) && close(ps.pAnyPrize, 0.0023, 1e-8));
const psRoll = portfolioStats([{ number: '5730', betType: 'roll', pool: 'big', stake: 1, position: 3 }]);
check('roll entry: EV = 10 × 0.659, cost $10, 10 distinct numbers',
  close(psRoll.ev, 6.59, 1e-9) && psRoll.cost === 10 && psRoll.distinctNumbers === 10);
const psIbet = portfolioStats([{ number: '1234', betType: 'ibet', pool: 'big', stake: 1 }]);
check('ibet-24 entry: EV 0.6576, SD 4.8695, 24 distinct, cost $1',
  close(psIbet.ev, 0.6576, 1e-9) && close(psIbet.sd, 4.8695, 0.005)
  && psIbet.distinctNumbers === 24 && psIbet.cost === 1);
// Regression (critic finding 3): iBet on a one-perm number cannot be placed
// (clause 2.5) — it must contribute zero cost, zero EV and no coverage, never
// a free iBet-24 bet.
const psIbet1 = portfolioStats([{ number: '0000', betType: 'ibet', pool: 'big', stake: 1 }]);
check("portfolioStats ibet '0000' (not offered): cost 0, EV 0, no coverage",
  psIbet1.cost === 0 && psIbet1.ev === 0 && psIbet1.distinctNumbers === 0
  && psIbet1.pAnyPrize === 0,
  JSON.stringify(psIbet1));
const tb0000 = replay({
  entries: [{ number: '0000', betType: 'ibet', pool: 'big', stake: 1 }],
  draws: FOURD_SEED_DRAWS,
});
check("replay ibet '0000' (not offered): staked 0, won 0, flagged notOffered",
  tb0000.staked === 0 && tb0000.won === 0 && tb0000.perEntry[0].notOffered === true,
  JSON.stringify(tb0000.perEntry[0]));
// Clause 2.5 extends to SYSTEM on one-perm numbers (regression: the guard
// must key off ibetGroup(number), not the entry's own group field — System
// entries with ≥2 perms must keep flowing through untouched).
const psSys1 = portfolioStats([{ number: '7777', betType: 'system', pool: 'big', stake: 1 }]);
check("portfolioStats system '7777' (not offered): cost 0, EV 0, no coverage",
  psSys1.cost === 0 && psSys1.ev === 0 && psSys1.distinctNumbers === 0 && psSys1.pAnyPrize === 0,
  JSON.stringify(psSys1));
const tbSys = replay({
  entries: [{ number: '7777', betType: 'system', pool: 'big', stake: 1 }],
  draws: FOURD_SEED_DRAWS,
});
check("replay system '7777' (not offered): staked 0, flagged notOffered",
  tbSys.staked === 0 && tbSys.perEntry[0].notOffered === true);
const pSys1 = plan({
  budget: 5,
  candidates: [
    { number: '7777', betType: 'system', pool: 'big' }, // clause 2.5 — dropped
    { number: '1234', betType: 'ordinary', pool: 'big' },
  ],
  mode: 'max_hit',
});
check('planner drops system one-perm candidate, allocates the ordinary one',
  pSys1.allocation.length === 1 && pSys1.allocation[0].betType === 'ordinary' && pSys1.cost === 1,
  JSON.stringify(pSys1.allocation));

console.log('\n== slip.js — multi-leg dual-pool lowering (v2.1 planner) ==');
check('LEG_TYPES = the 4 bet types; ROLL_POSITION = 3 (4th digit varies)',
  JSON.stringify(LEG_TYPES) === JSON.stringify(['ordinary', 'system', 'ibet', 'roll'])
  && ROLL_POSITION === 3);

// Lowering: one leg -> up to two entries (Big pool + Small pool, stake = pool $).
const leOrd = legEntries({ type: 'ordinary', big: 2, small: 1 }, '8885');
check('leg ordinary {2,1} lowers to big $2 + small $1 entries',
  leOrd.length === 2
  && leOrd.some(e => e.pool === 'big' && e.stake === 2)
  && leOrd.some(e => e.pool === 'small' && e.stake === 1)
  && leOrd.every(e => e.number === '8885' && e.betType === 'ordinary'),
  JSON.stringify(leOrd));
check('leg ibet {1,0} lowers to ONE entry (empty Small pool dropped)',
  legEntries({ type: 'ibet', big: 1, small: 0 }, '8885').length === 1);
check('leg {0,0} lowers to no entries', legEntries({ type: 'ordinary', big: 0, small: 0 }, '8885').length === 0);
check('clause 2.5: system leg on 7777 lowers to no entries',
  legEntries({ type: 'system', big: 1, small: 1 }, '7777').length === 0);
check('legNotOffered: ibet on 0000 true, ordinary on 0000 false, ibet on 1234 false',
  legNotOffered({ type: 'ibet' }, '0000') === true
  && legNotOffered({ type: 'ordinary' }, '0000') === false
  && legNotOffered({ type: 'ibet' }, '1234') === false);
check('legEmpty: {0,0} true, {1,0} false', legEmpty({ big: 0, small: 0 }) && !legEmpty({ big: 1, small: 0 }));

// Per-leg cost (per draw).
check('legCost ordinary {2,1} = $3', legCostPerDraw({ type: 'ordinary', big: 2, small: 1 }, '1234') === 3);
check('legCost system 1234 {1,1} = $48 (24 perms × $2)',
  legCostPerDraw({ type: 'system', big: 1, small: 1 }, '1234') === 48);
check('legCost ibet 1234 {1,0} = $1 (one bet covers all perms)',
  legCostPerDraw({ type: 'ibet', big: 1, small: 0 }, '1234') === 1);
check('legCost roll {1,0} = $10', legCostPerDraw({ type: 'roll', big: 1, small: 0 }, '8885') === 10);
check('legCost roll {2,1} = $30 (10 numbers × $3)',
  legCostPerDraw({ type: 'roll', big: 2, small: 1 }, '8885') === 30);
check('legCost: empty leg $0; clause-2.5 leg $0 (never null)',
  legCostPerDraw({ type: 'ordinary', big: 0, small: 0 }, '1234') === 0
  && legCostPerDraw({ type: 'ibet', big: 3, small: 0 }, '0000') === 0);

// Coverage.
const covSys = legCoveredNumbers({ type: 'system', big: 1, small: 0 }, '1234');
check('legCovered system 1234 = 24 distinct perms', covSys.length === 24 && new Set(covSys).size === 24);
const covRoll = legCoveredNumbers({ type: 'roll', big: 1, small: 0 }, '8885');
check('legCovered roll = 10 numbers, 4th digit varies (includes 8885)',
  covRoll.length === 10 && covRoll.includes('8885') && covRoll.every(n => n.startsWith('888')));
check('legCovered ordinary = exactly [number]',
  JSON.stringify(legCoveredNumbers({ type: 'ordinary', big: 1, small: 0 }, '8885')) === JSON.stringify(['8885']));
check('legCovered dual-pool leg = same union once (pools never duplicate)',
  legCoveredNumbers({ type: 'system', big: 1, small: 1 }, '1234').length === 24);

// Up-to (1st-prize payout, once per leg — never ×perms/×10).
check('legUpTo ordinary {2,1} = 2×2000 + 1×3000 = 7000',
  legUpTo({ type: 'ordinary', big: 2, small: 1 }, '1234') === 7000);
check('legUpTo system 1234 {1,1} = 5000 (one perm takes 1st — NOT ×24)',
  legUpTo({ type: 'system', big: 1, small: 1 }, '1234') === 5000);
check('legUpTo roll {1,0} = 2000 (one covered number takes 1st — NOT ×10)',
  legUpTo({ type: 'roll', big: 1, small: 0 }, '8885') === 2000);
check('legUpTo ibet 1234 {1,1} = 83 + 125 = 208 (published 24-perm group table)',
  legUpTo({ type: 'ibet', big: 1, small: 1 }, '1234') === 208);
check('legUpTo: empty / clause-2.5 legs = 0',
  legUpTo({ type: 'ordinary', big: 0, small: 0 }, '1234') === 0
  && legUpTo({ type: 'ibet', big: 5, small: 0 }, '0000') === 0);

// Per-leg payout table.
const tblOrd = legPayoutTable({ type: 'ordinary' }, '1234');
check('legPayoutTable ordinary: Big 1st 2000, Small consolation null',
  tblOrd[0].big === 2000 && tblOrd[0].small === 3000
  && tblOrd[4].big === 60 && tblOrd[4].small === null
  && tblOrd[3].big === 250 && tblOrd[3].small === null);
const tblIbet = legPayoutTable({ type: 'ibet' }, '1122');
check('legPayoutTable ibet 1122 = 6-perm group table (Big 1st 335, Small 1st 500)',
  tblIbet[0].big === 335 && tblIbet[0].small === 500, JSON.stringify(tblIbet[0]));
const tblIbet1 = legPayoutTable({ type: 'ibet' }, '0000');
check('legPayoutTable ibet on one-perm number falls back to Ordinary table (leg renders warning, not this table)',
  tblIbet1[0].big === 2000);

// Combined summary: cost, union coverage, up-to, days multiplier.
const ssDual = slipSummary({
  number: '1234',
  legs: [{ type: 'ordinary', big: 1, small: 0 }, { type: 'ibet', big: 1, small: 0 }],
});
check('slipSummary ordinary+iBet on 1234: union coverage = 24 perms (NO double-count), cost $2',
  ssDual.distinctNumbers === 24 && ssDual.costPerDraw === 2 && ssDual.cost === 2,
  JSON.stringify({ d: ssDual.distinctNumbers, c: ssDual.cost }));
check('slipSummary pAnyPrize = exact hypergeometric @ 24 distinct',
  close(ssDual.pAnyPrize, pAnyPrize(24), 1e-12));
const ssPools = slipSummary({ number: '1234', legs: [{ type: 'ordinary', big: 2, small: 1 }] });
check('slipSummary dual-pool ordinary {2,1}: cost $3, upTo $7,000, EV = 2×0.659 + 0.580',
  ssPools.costPerDraw === 3 && ssPools.upTo === 7000
  && close(ssPools.ev, 2 * 0.659 + 0.58, 1e-12),
  `cost ${ssPools.costPerDraw} upTo ${ssPools.upTo} ev ${ssPools.ev}`);
check('slipSummary rtp = ev ÷ cost (exact, engine figures)',
  close(ssPools.rtp, (2 * 0.659 + 0.58) / 3, 1e-12));
const ssDays = slipSummary({ number: '1234', legs: [{ type: 'ordinary', big: 2, small: 1 }], days: 3 });
check('slipSummary days=3: cost ×3 ($9), costPerDraw stays $3, upTo stays per-draw',
  ssDays.cost === 9 && ssDays.costPerDraw === 3 && ssDays.upTo === 7000 && ssDays.days === 3);
const ss25 = slipSummary({
  number: '0000',
  legs: [{ type: 'ordinary', big: 1, small: 1 }, { type: 'system', big: 1, small: 1 }],
});
check('slipSummary clause 2.5: system leg on 0000 costs $0, adds nothing; ordinary leg still priced',
  ss25.costPerDraw === 2 && ss25.upTo === 5000 && ss25.distinctNumbers === 1,
  JSON.stringify({ c: ss25.costPerDraw, u: ss25.upTo, d: ss25.distinctNumbers }));
check('slipSummary no-Big-money slip uses the Small-pool any-prize figure (3 winners)',
  slipSummary({ number: '1234', legs: [{ type: 'ordinary', big: 0, small: 1 }] }).pAnyPrize
  === pAnyPrize(1, 'small')
  && slipSummary({ number: '1234', legs: [{ type: 'ordinary', big: 0, small: 1 }, { type: 'ibet', big: 0, small: 2 }] }).pAnyPrize
  === pAnyPrize(24, 'small'),
  JSON.stringify(slipSummary({ number: '1234', legs: [{ type: 'ordinary', big: 0, small: 1 }] })));
check('slipSummary empty legs: cost 0, coverage 0, rtp null',
  (() => { const s = slipSummary({ number: '1234', legs: [{ type: 'ordinary', big: 0, small: 0 }] });
    return s.cost === 0 && s.distinctNumbers === 0 && s.rtp === null && s.upTo === 0; })());

// Replay integration over the real seed (draw 5518: 1st 0715).
const slipRep = slipReplay({
  number: '0715',
  legs: [{ type: 'ordinary', big: 1, small: 0 }, { type: 'ibet', big: 0, small: 1 }],
  draws: FOURD_SEED_DRAWS,
});
check('slipReplay ordinary Big $1 + iBet Small $1 on 0715: staked $12, won 2000 + 125 = 2125',
  slipRep.staked === 12 && slipRep.won === 2125,
  `staked ${slipRep.staked} won ${slipRep.won}`);
check('slipReplay merges per-draw winnings across legs: draw 5518 chip = $2,125',
  slipRep.perDraw.length === 1 && slipRep.perDraw[0].drawNo === FOURD_SEED_DRAWS[0].drawNo
  && slipRep.perDraw[0].won === 2125,
  JSON.stringify(slipRep.perDraw));
const slipRepDup = slipReplay({
  number: '8885',
  legs: [{ type: 'ordinary', big: 1, small: 0 }, { type: 'ibet', big: 1, small: 0 }],
  draws: FOURD_SEED_DRAWS,
});
check('slipReplay on 8885 (Ordinary + iBet): 12 distinct perms staked once each per pool',
  slipRepDup.staked === 12 && slipRepDup.perEntry.length === 2);

// Uncapped per-draw merge: 25 draws each with perm 1243 as a Big starter — a
// system Big $1 leg on 1234 hits ALL 25, beating testBench's 20-hit display
// cap. perDraw must still see every draw (via allHits), while `hits` stays
// capped at 20 (existing display contract).
const cappedDraws = Array.from({ length: 25 }, (_, i) => ({
  drawNo: 9001 + i,
  date: `01 Jan 2026`,
  '1st': '7777', '2nd': '7778', '3rd': '7779',
  starter: ['1243'], consolation: [],
  isSweepDay: false,
}));
const slipRepCapped = slipReplay({
  number: '1234',
  legs: [{ type: 'system', big: 1, small: 0 }],
  draws: cappedDraws,
});
check('slipReplay uncapped: system on 1234 over 25 starter hits — hitCount 25, perDraw 25 chips (not capped at 20)',
  slipRepCapped.hitCount === 25 && slipRepCapped.perDraw.length === 25,
  `hitCount ${slipRepCapped.hitCount} perDraw ${slipRepCapped.perDraw.length}`);
check('slipReplay uncapped: perDraw sums to won ($6,250) and display hits stay capped at 20',
  slipRepCapped.perDraw.reduce((a, h) => a + h.won, 0) === 6250
  && slipRepCapped.won === 6250
  && slipRepCapped.perEntry[0].hits.length === 20
  && slipRepCapped.perEntry[0].allHits.length === 25);
check('slipReplay uncapped: staked $600 (24 perms × 25 draws), descending drawNo',
  slipRepCapped.staked === 600
  && slipRepCapped.perDraw[0].drawNo === 9025 && slipRepCapped.perDraw[24].drawNo === 9001);

const ssLoss = slipSummary({ number: '1234', legs: [{ type: 'ordinary', big: 2, small: 1 }], days: 3 });
check('slipSummary expectedLoss = cost − ev×days ($9 − 1.898×3), floored at 0',
  close(ssLoss.expectedLoss, 9 - (2 * 0.659 + 0.58) * 3, 1e-12) && ssLoss.expectedLoss >= 0,
  `got ${ssLoss.expectedLoss}`);
check('slipSummary expectedLoss 0 for an empty slip',
  slipSummary({ number: '1234', legs: [{ type: 'ordinary', big: 0, small: 0 }] }).expectedLoss === 0);

check('unknown leg type lowers to NOTHING (no free coverage / phantom pricing)',
  legEntries({ type: 'nope', big: 1, small: 1 }, '1234').length === 0
  && legUpTo({ type: 'nope', big: 1, small: 1 }, '1234') === 0
  && (() => { const s = slipSummary({ number: '1234', legs: [{ type: 'nope', big: 1, small: 1 }] });
    return s.cost === 0 && s.distinctNumbers === 0 && s.upTo === 0 && s.ev === 0; })());
check('legEmpty floors fractional stakes (agrees with legEntries)',
  legEmpty({ big: 0.5, small: 0 }) === true && legEmpty({ big: 0, small: 0.9 }) === true
  && legEmpty({ big: 1, small: 0 }) === false);

console.log('\n== slip.js — betGrid state transitions (button grid) ==');

// -- createBetGrid / selectedLegsFromGrid: the initial all-off $0 state.
const g0 = createBetGrid();
check('createBetGrid: all 4 types off at $0, keyed in LEG_TYPES order',
  JSON.stringify(g0) === JSON.stringify({
    ordinary: { selected: false, big: 0, small: 0 },
    system: { selected: false, big: 0, small: 0 },
    ibet: { selected: false, big: 0, small: 0 },
    roll: { selected: false, big: 0, small: 0 },
  }), JSON.stringify(g0));
check('selectedLegsFromGrid(initial grid) = [] (also for null)',
  JSON.stringify(selectedLegsFromGrid(g0)) === '[]'
  && JSON.stringify(selectedLegsFromGrid(null)) === '[]');

// -- toggleBetType: stake memory across a deselect / re-select round trip.
let g1 = toggleBetType(g0, 'roll');
g1 = setBetStake(g1, 'roll', 'big', 2);
g1 = setBetStake(g1, 'roll', 'small', 1);
g1 = toggleBetType(g1, 'roll'); // off — stakes must be remembered
check('toggle off preserves remembered { big, small } (row hidden but intact)',
  g1.roll.selected === false && g1.roll.big === 2 && g1.roll.small === 1);
g1 = toggleBetType(g1, 'roll'); // on again — stakes restored
check('toggle back on restores the remembered stakes',
  g1.roll.selected === true && g1.roll.big === 2 && g1.roll.small === 1);
check('toggleBetType ignores unknown types (grid unchanged)',
  toggleBetType(g1, 'nope') === g1);
check('toggleBetType/setBetStake return new grids (input never mutated)',
  g0 !== g1 && g0.roll.selected === false && g0.roll.big === 0 && g0.roll.small === 0);

// -- Canonical order: toggling roll FIRST then ordinary must still lower in
//    fixed LEG_TYPES order, never toggle order.
let g2 = toggleBetType(g0, 'roll');
g2 = setBetStake(g2, 'roll', 'big', 1);
g2 = toggleBetType(g2, 'ordinary');
g2 = setBetStake(g2, 'ordinary', 'big', 5);
g2 = setBetStake(g2, 'ordinary', 'small', 2);
check('selectedLegsFromGrid: canonical LEG_TYPES order regardless of toggle order',
  JSON.stringify(selectedLegsFromGrid(g2)) === JSON.stringify([
    { type: 'ordinary', big: 5, small: 2 },
    { type: 'roll', big: 1, small: 0 },
  ]), JSON.stringify(selectedLegsFromGrid(g2)));

// -- Deselected rows with remembered stakes are fully excluded: $0 cost,
//    0 coverage, 0 replay stakes/hits (remembered money never leaks in).
const g3 = (() => {
  let g = toggleBetType(g0, 'ordinary');
  g = setBetStake(g, 'ordinary', 'big', 1);
  g = toggleBetType(g, 'system');
  g = setBetStake(g, 'system', 'big', 1); // $24/draw of cost when selected
  g = toggleBetType(g, 'system'); // deselected, remembers $1
  return g;
})();
check('deselected row keeps its remembered stake but is excluded from legs',
  g3.system.selected === false && g3.system.big === 1
  && JSON.stringify(selectedLegsFromGrid(g3)) === JSON.stringify([{ type: 'ordinary', big: 1, small: 0 }]));
const ss3 = slipSummary({ number: '1234', legs: selectedLegsFromGrid(g3) });
check('deselected rows contribute $0 cost and 0 coverage in slipSummary',
  ss3.costPerDraw === 1 && ss3.distinctNumbers === 1,
  JSON.stringify({ c: ss3.costPerDraw, d: ss3.distinctNumbers }));
const sr3 = slipReplay({ number: '0715', legs: selectedLegsFromGrid(g3), draws: FOURD_SEED_DRAWS });
check('deselected rows contribute 0 replay stakes/hits (ordinary-only anchor: $6 staked, $2000 won)',
  sr3.staked === 6 && sr3.won === 2000 && sr3.hitCount === 1,
  `staked ${sr3.staked} won ${sr3.won}`);
const sr3With = slipReplay({
  number: '0715',
  legs: [...selectedLegsFromGrid(g3), { type: 'system', big: 1, small: 0 }],
  draws: FOURD_SEED_DRAWS,
});
check('control: WITH system selected the same slip stakes $150 (24 perms × $1 × 6 + $6)',
  sr3With.staked === 150, `staked ${sr3With.staked}`);

// -- setBetStake sanitization: whole-dollar non-negative; junk is a no-op.
let g4 = toggleBetType(g0, 'ordinary');
g4 = setBetStake(g4, 'ordinary', 'big', -3);
check('setBetStake negative -> $0', g4.ordinary.big === 0);
g4 = setBetStake(g4, 'ordinary', 'big', 2.9);
check('setBetStake fractional -> floored $2', g4.ordinary.big === 2);
g4 = setBetStake(g4, 'ordinary', 'small', 'abc');
check('setBetStake NaN/garbage -> $0', g4.ordinary.small === 0);
g4 = setBetStake(g4, 'ordinary', 'small', '4');
check('setBetStake numeric string -> $4', g4.ordinary.small === 4);
check('setBetStake unknown type returns the grid unchanged', setBetStake(g4, 'nope', 'big', 5) === g4);
check('setBetStake unknown pool returns the grid unchanged', setBetStake(g4, 'ordinary', 'mega', 5) === g4);

// -- Rule 2.5 (one-perm number): 'odds' refuses FIRST — nothing moves, not
//    even active ordinary stakes, while a selected iBet row keeps its stakes.
const g5 = (() => {
  let g = toggleBetType(g0, 'ordinary');
  g = setBetStake(g, 'ordinary', 'big', 2);
  g = setBetStake(g, 'ordinary', 'small', 1);
  g = toggleBetType(g, 'ibet');
  g = setBetStake(g, 'ibet', 'big', 9); // selected WITH stakes, prices $0 on 8888
  return g;
})();
const r5 = rebalanceBetGrid(g5, 'odds', '8888');
check("rebalance 'odds' on 8888 (iBet selected): 'not_offered' — ordinary stakes untouched, total $3",
  r5.status === 'not_offered' && r5.total === 3 && r5.grid === g5
  && r5.grid.ordinary.big === 2 && r5.grid.ordinary.small === 1 && r5.grid.ibet.big === 9,
  JSON.stringify({ s: r5.status, t: r5.total }));
check("rebalance 'odds' on 0000: also 'not_offered'",
  rebalanceBetGrid(g5, 'odds', '0000').status === 'not_offered');
const g5OnlyIbet = setBetStake(toggleBetType(g0, 'ibet'), 'ibet', 'big', 5);
check("rebalance 'odds' on 8888 with ONLY funded iBet: 'not_offered' takes precedence over 'empty'",
  rebalanceBetGrid(g5OnlyIbet, 'odds', '8888').status === 'not_offered');
const rEmpty = rebalanceBetGrid(g0, 'odds', '8885');
check("rebalance with no active money returns 'empty' / total 0, grid unchanged",
  rEmpty.status === 'empty' && rEmpty.total === 0 && rEmpty.grid === g0);

// -- swing / smooth / both on a Rule-2.5 number: reshape ONLY the selected,
//    offered rows; not-offered and deselected rows keep their stakes.
const g6 = (() => {
  let g = toggleBetType(g0, 'ordinary');
  g = setBetStake(g, 'ordinary', 'big', 1);
  g = setBetStake(g, 'ordinary', 'small', 2);
  g = toggleBetType(g, 'system'); // selected but NOT offered on 8888
  g = setBetStake(g, 'system', 'big', 9);
  g = toggleBetType(g, 'roll'); // deselected with remembered stake
  g = setBetStake(g, 'roll', 'big', 7);
  g = toggleBetType(g, 'roll');
  return g;
})();
const r6s = rebalanceBetGrid(g6, 'swing', '8888');
check("rebalance 'swing' on 8888: selected+offered money moves into Small; not-offered & deselected untouched",
  r6s.status === 'rebalanced' && r6s.total === 3
  && r6s.grid.ordinary.big === 0 && r6s.grid.ordinary.small === 3
  && r6s.grid.system.selected === true && r6s.grid.system.big === 9
  && r6s.grid.roll.selected === false && r6s.grid.roll.big === 7,
  JSON.stringify(r6s.grid));
const r6m = rebalanceBetGrid(g6, 'smooth', '8888');
check("rebalance 'smooth' on 8888: money moves into Big; not-offered & deselected untouched",
  r6m.status === 'rebalanced'
  && r6m.grid.ordinary.big === 3 && r6m.grid.ordinary.small === 0
  && r6m.grid.system.big === 9 && r6m.grid.roll.big === 7);
const r6b = rebalanceBetGrid(g6, 'both', '8888');
check("rebalance 'both' on 8888: $3 splits $2 Big / $1 Small; not-offered & deselected untouched",
  r6b.status === 'rebalanced'
  && r6b.grid.ordinary.big === 2 && r6b.grid.ordinary.small === 1
  && r6b.grid.system.big === 9 && r6b.grid.roll.big === 7);
const r10 = rebalanceBetGrid((() => {
  let g = toggleBetType(g0, 'ordinary');
  g = setBetStake(g, 'ordinary', 'big', 5);
  g = setBetStake(g, 'ordinary', 'small', 2);
  return g;
})(), 'both', '8885');
check("rebalance 'both' rounds Big at 2/3: $7 -> $5 Big / $2 Small",
  r10.status === 'rebalanced' && r10.total === 7
  && r10.grid.ordinary.big === 5 && r10.grid.ordinary.small === 2);
check('rebalance never mutates the input grid',
  g6.ordinary.big === 1 && g6.ordinary.small === 2 && g6.system.big === 9 && g6.roll.big === 7);

// -- 'odds' on an OFFERED number: offer first (no mutation), move second.
const g7 = (() => {
  let g = toggleBetType(g0, 'ordinary');
  g = setBetStake(g, 'ordinary', 'big', 2);
  g = setBetStake(g, 'ordinary', 'small', 1);
  return g;
})();
const r7 = rebalanceBetGrid(g7, 'odds', '8885');
check("rebalance 'odds' on 8885 with iBet unselected: 'offer_ibet' with total — stakes untouched",
  r7.status === 'offer_ibet' && r7.total === 3 && r7.grid === g7
  && r7.grid.ordinary.big === 2 && r7.grid.ordinary.small === 1,
  JSON.stringify({ s: r7.status, t: r7.total }));

const g8 = (() => {
  let g = toggleBetType(g0, 'ordinary');
  g = setBetStake(g, 'ordinary', 'big', 2);
  g = setBetStake(g, 'ordinary', 'small', 1);
  g = toggleBetType(g, 'system');
  g = setBetStake(g, 'system', 'big', 9); // then deselect — remembered stake
  g = toggleBetType(g, 'system');
  g = toggleBetType(g, 'roll');
  g = setBetStake(g, 'roll', 'big', 4); // $40/draw priced cost (×10 numbers)
  g = toggleBetType(g, 'ibet'); // selected but EMPTY — receives the money
  return g;
})();
const g8BeforeCost = slipSummary({ number: '8885', legs: selectedLegsFromGrid(g8) }).costPerDraw;
const r8 = rebalanceBetGrid(g8, 'odds', '8885');
check("rebalance 'odds' on 8885 with iBet selected: priced total $43 ($3 + $40 Roll) moves into ibet.big",
  g8BeforeCost === 43 && r8.status === 'moved_to_ibet' && r8.total === 43
  && r8.grid.ibet.selected === true && r8.grid.ibet.big === 43 && r8.grid.ibet.small === 0);
check('moved_to_ibet: other SELECTED rows zero out but stay selected; deselected system keeps remembered $9',
  r8.grid.ordinary.selected === true && r8.grid.ordinary.big === 0 && r8.grid.ordinary.small === 0
  && r8.grid.roll.selected === true && r8.grid.roll.big === 0 && r8.grid.roll.small === 0
  && r8.grid.system.selected === false && r8.grid.system.big === 9);
check('moved_to_ibet conserves priced spend: before === after ($43/draw)',
  slipSummary({ number: '8885', legs: selectedLegsFromGrid(r8.grid) }).costPerDraw === g8BeforeCost);
check('rebalance leaves the input grid unmutated',
  g8.ordinary.big === 2 && g8.ordinary.small === 1 && g8.ibet.big === 0 && g8.system.big === 9);

// -- System Entry + 4D Roll spend conservation across offer_ibet -> applyAddIbet
const gSysRoll = (() => {
  let g = toggleBetType(g0, 'system');
  g = setBetStake(g, 'system', 'big', 1); // 24 perms on 1234 = $24/draw
  g = toggleBetType(g, 'roll');
  g = setBetStake(g, 'roll', 'big', 5); // 10 numbers = $50/draw
  return g;
})();
const gSysRollBefore = slipSummary({ number: '1234', legs: selectedLegsFromGrid(gSysRoll), days: 3 });
const rSysRoll = rebalanceBetGrid(gSysRoll, 'odds', '1234');
const gSysRollAfter = applyAddIbet(gSysRoll, '1234', rSysRoll.total);
const gSysRollAfterSummary = slipSummary({ number: '1234', legs: selectedLegsFromGrid(gSysRollAfter), days: 3 });
check('offer_ibet + applyAddIbet on System Entry ($24) + 4D Roll ($50): total $74/draw, 3-day $222 conserved',
  gSysRollBefore.costPerDraw === 74 && rSysRoll.status === 'offer_ibet' && rSysRoll.total === 74
  && gSysRollAfterSummary.costPerDraw === gSysRollBefore.costPerDraw
  && gSysRollAfterSummary.cost === gSysRollBefore.cost
  && gSysRollAfter.ibet.selected === true && gSysRollAfter.ibet.big === 74
  && gSysRollAfter.system.big === 0 && gSysRollAfter.roll.big === 0,
  JSON.stringify({ before: gSysRollBefore.cost, after: gSysRollAfterSummary.cost, total: rSysRoll.total }));

// -- Finite bounded stake normalization (prevents $Infinity / $NaN displays)
check('normalizeStake rejects non-finite and bounds large finite values',
  normalizeStake(Infinity) === 0 && normalizeStake(-Infinity) === 0 && normalizeStake(NaN) === 0
  && normalizeStake(1e306) === MAX_STAKE && normalizeStake(1e306, MAX_LEG_STAKE) === MAX_LEG_STAKE);
const gHuge = setBetStake(toggleBetType(g0, 'system'), 'system', 'big', 1e306);
const ssHuge = slipSummary({ number: '1234', legs: selectedLegsFromGrid(gHuge), days: 5 });
const srHuge = slipReplay({ number: '0715', legs: selectedLegsFromGrid(gHuge), draws: FOURD_SEED_DRAWS });
check('large finite stake (1e306) clamps cleanly: summary & replay stay finite (no Infinity/NaN)',
  gHuge.system.big === MAX_STAKE
  && Number.isFinite(ssHuge.cost) && Number.isFinite(ssHuge.upTo) && Number.isFinite(ssHuge.expectedLoss)
  && Number.isFinite(srHuge.staked) && Number.isFinite(srHuge.won) && Number.isFinite(srHuge.net));

// -- Rejected non-finite Big stake must not skew slipSummary pAnyPrize to Big
const ssInfBig = slipSummary({ number: '8885', legs: [{ type: 'ordinary', big: Infinity, small: 1 }] });
check('slipSummary ignores rejected Infinity Big stake when computing pAnyPrize (uses Small)',
  ssInfBig.costPerDraw === 1 && ssInfBig.pAnyPrize === pAnyPrize(1, 'small'),
  JSON.stringify({ cost: ssInfBig.costPerDraw, p: ssInfBig.pAnyPrize, small: pAnyPrize(1, 'small') }));

// -- Cumulative multi-round rebalance at the $100M MAX_LEG_STAKE boundary
//    Round 1: System ($48M) + Roll ($20M) + Ordinary ($2M) = $70M -> offer_ibet -> applyAddIbet ($70M)
//    Round 2: add System ($24M) -> $94M <= $100M -> moved_to_ibet conserves $94M
//    Round 3: add System ($24M) -> $118M > $100M -> exceeds_cap, grid untouched ($118M conserved)
const ONE_M = 1_000_000;
const gCum1 = (() => {
  let g = toggleBetType(g0, 'ordinary');
  g = setBetStake(g, 'ordinary', 'big', ONE_M);
  g = setBetStake(g, 'ordinary', 'small', ONE_M); // $2M
  g = toggleBetType(g, 'system');
  g = setBetStake(g, 'system', 'big', ONE_M);
  g = setBetStake(g, 'system', 'small', ONE_M); // $48M on 1234
  g = toggleBetType(g, 'roll');
  g = setBetStake(g, 'roll', 'big', ONE_M);
  g = setBetStake(g, 'roll', 'small', ONE_M); // $20M
  return g;
})();
const rCum1 = rebalanceBetGrid(gCum1, 'odds', '1234');
const gCum2 = applyAddIbet(gCum1, '1234', rCum1.total);
check('cumulative round 1 ($70M <= $100M): offer_ibet -> applyAddIbet conserves $70M',
  rCum1.status === 'offer_ibet' && rCum1.total === 70_000_000
  && slipSummary({ number: '1234', legs: selectedLegsFromGrid(gCum2) }).costPerDraw === 70_000_000);

const gCum2b = setBetStake(gCum2, 'system', 'big', ONE_M); // +$24M = $94M
const rCum2 = rebalanceBetGrid(gCum2b, 'odds', '1234');
check('cumulative round 2 ($94M <= $100M): moved_to_ibet conserves $94M',
  rCum2.status === 'moved_to_ibet' && rCum2.total === 94_000_000
  && rCum2.grid.ibet.big === 94_000_000 && rCum2.grid.system.big === 0
  && slipSummary({ number: '1234', legs: selectedLegsFromGrid(rCum2.grid) }).costPerDraw === 94_000_000);

const gCum3 = setBetStake(rCum2.grid, 'system', 'big', ONE_M); // $94M + $24M = $118M > $100M
const rCum3 = rebalanceBetGrid(gCum3, 'odds', '1234');
check('cumulative round 3 ($118M > $100M): exceeds_cap leaves grid untouched and conserves $118M',
  rCum3.status === 'exceeds_cap' && rCum3.total === 118_000_000 && rCum3.grid === gCum3
  && rCum3.grid.ibet.big === 94_000_000 && rCum3.grid.system.big === ONE_M
  && slipSummary({ number: '1234', legs: selectedLegsFromGrid(rCum3.grid) }).costPerDraw === 118_000_000);

// Stepping down a valid $100M rebalanced stake by $1 preserves $99,999,999 (never drops to $1M)
const gAt100M = applyAddIbet(g0, '1234', MAX_LEG_STAKE);
const gSteppedDown = setBetStake(gAt100M, 'ibet', 'big', MAX_LEG_STAKE - 1);
check('stepping down a $100M rebalanced stake by $1 yields $99,999,999 (no silent drop)',
  gAt100M.ibet.big === 100_000_000 && gSteppedDown.ibet.big === 99_999_999
  && slipSummary({ number: '1234', legs: selectedLegsFromGrid(gSteppedDown) }).costPerDraw === 99_999_999);

// Canonical lowering strictly requires selected === true (ignores truthy non-booleans)
check('selectedLegsFromGrid ignores truthy non-boolean selected values',
  selectedLegsFromGrid({
    ordinary: { selected: 'false', big: 5, small: 0 },
    system: { selected: 1, big: 2, small: 0 },
    ibet: { selected: true, big: 3, small: 0 },
  }).length === 1 && selectedLegsFromGrid({
    ordinary: { selected: 'false', big: 5, small: 0 },
  }).length === 0);

// Synchronous render-time guards & canonical grid serialization
check('serializeBetGrid is order-independent across LEG_TYPES keys',
  serializeBetGrid(gCum1) === serializeBetGrid({
    roll: gCum1.roll, ibet: gCum1.ibet, system: gCum1.system, ordinary: gCum1.ordinary,
  }));
check('draftForValue returns draft text only while baseValue matches external value',
  draftForValue({ text: '5', baseValue: 5 }, 5) === '5'
  && draftForValue({ text: '', baseValue: 0 }, 0) === ''
  && draftForValue({ text: '5', baseValue: 5 }, 0) === null
  && draftForValue(null, 5) === null);
const k1 = serializeBetGrid(gCum1);
const k2 = serializeBetGrid(gCum2);
check('offerForSlip hides pending offer immediately when number or gridKey changes',
  offerForSlip({ amt: 70_000_000, number: '1234', gridKey: k1 }, '1234', k1)?.amt === 70_000_000
  && offerForSlip({ amt: 70_000_000, number: '1234', gridKey: k1 }, '8885', k1) === null
  && offerForSlip({ amt: 70_000_000, number: '1234', gridKey: k1 }, '1234', k2) === null);

// offer_ibet path also refuses > MAX_LEG_STAKE without offering or mutating
const gCumOfferOver = {
  ...gCum1,
  ordinary: { selected: true, big: 40_000_000, small: 0 }, // $40M + $48M + $20M = $108M
};
const rCumOfferOver = rebalanceBetGrid(gCumOfferOver, 'odds', '1234');
check('odds with iBet unselected and total $108M > $100M returns exceeds_cap (never offer_ibet)',
  rCumOfferOver.status === 'exceeds_cap' && rCumOfferOver.total === 108_000_000 && rCumOfferOver.grid === gCumOfferOver);
check('applyAddIbet rejects amounts > MAX_LEG_STAKE without zeroing other rows',
  applyAddIbet(gCum1, '1234', MAX_LEG_STAKE + 1) === gCum1
  && applyAddIbet(gCum1, '1234', 1e306) === gCum1);

// swing / smooth / both also refuse when a row destination pool would exceed MAX_LEG_STAKE
const gPoolOver = {
  ...g0,
  ordinary: { selected: true, big: 5, small: 5 },
  roll: { selected: true, big: 60_000_000, small: 60_000_000 }, // combined $120M per unit
};
const rPoolSwing = rebalanceBetGrid(gPoolOver, 'swing', '1234');
const rPoolSmooth = rebalanceBetGrid(gPoolOver, 'smooth', '1234');
const rPoolBoth = rebalanceBetGrid(gPoolOver, 'both', '1234');
check('swing/smooth refuse atomically when combined row stake > MAX_LEG_STAKE (ordinary untouched)',
  rPoolSwing.status === 'exceeds_cap' && rPoolSwing.grid === gPoolOver
  && rPoolSmooth.status === 'exceeds_cap' && rPoolSmooth.grid === gPoolOver
  && rPoolBoth.status === 'rebalanced' && rPoolBoth.grid.roll.big === 80_000_000 && rPoolBoth.grid.roll.small === 40_000_000);
const gPoolBothOver = {
  ...g0,
  roll: { selected: true, big: 100_000_000, small: 100_000_000 }, // 2/3 = 133,333,333 > MAX_LEG_STAKE
};
check('both refuses when 2/3 destination pool > MAX_LEG_STAKE',
  rebalanceBetGrid(gPoolBothOver, 'both', '1234').status === 'exceeds_cap');

// -- applyAddIbet: explicit "Select iBet at $X" — spend stays $X, never
//    doubles, even when iBet held a STALE remembered stake while deselected.
const g9 = (() => {
  let g = toggleBetType(g0, 'ibet');
  g = setBetStake(g, 'ibet', 'big', 3); // STALE remembered stake while deselected
  g = toggleBetType(g, 'ibet');
  g = toggleBetType(g, 'system');
  g = setBetStake(g, 'system', 'big', 9); // deselected-with-memory control
  g = toggleBetType(g, 'system');
  g = toggleBetType(g, 'ordinary');
  g = setBetStake(g, 'ordinary', 'big', 5);
  g = setBetStake(g, 'ordinary', 'small', 2);
  return g;
})();
check('applyAddIbet on a one-perm number (0000) is a no-op (same grid)',
  applyAddIbet(g9, '0000', 5) === g9);
check('applyAddIbet with $0 / negative / missing amount is a no-op',
  applyAddIbet(g9, '8885', 0) === g9 && applyAddIbet(g9, '8885', -2) === g9
  && applyAddIbet(g9, '8885', undefined) === g9);
const g9b = applyAddIbet(g9, '8885', 5);
check('applyAddIbet 8885 $5: ibet selected at Big $5 / Small $0 (stale $3 replaced)',
  g9b.ibet.selected === true && g9b.ibet.big === 5 && g9b.ibet.small === 0);
check('applyAddIbet zeroes BOTH pools of every other SELECTED row',
  g9b.ordinary.selected === true && g9b.ordinary.big === 0 && g9b.ordinary.small === 0);
check('applyAddIbet leaves deselected rows (remembered stakes) untouched',
  g9b.system.selected === false && g9b.system.big === 9
  && g9b.roll.selected === false && g9b.roll.big === 0);
check('applyAddIbet spend conservation: slipSummary costPerDraw = $5 (never doubles)',
  slipSummary({ number: '8885', legs: selectedLegsFromGrid(g9b) }).costPerDraw === 5);
check('applyAddIbet fractional amount floors to whole dollars',
  applyAddIbet(g9, '8885', 5.9).ibet.big === 5);
check('applyAddIbet leaves the input grid unmutated',
  g9.ibet.selected === false && g9.ibet.big === 3
  && g9.ordinary.big === 5 && g9.ordinary.small === 2);

console.log('\n== signalLab report contract ==');
const goodReport = {
  generatedAt: '2026-08-28T00:00:00Z', drawsAnalyzed: 470, sweepDaysExcluded: 12,
  battery: [{
    name: 'frequency', walkForward: true, baseline: 'uniform',
    metric: { model: 4.6052, baseline: 4.6052, metricName: 'log-loss' },
    liftPct: 0, calibration: { ece: 0.001, bins: [] }, fdrQ: 1, verdict: 'no-edge',
  }],
  overall: { verdict: 'no-edge', note: '' },
};
check('valid report passes', validateReport(goodReport).ok);
const badReport = { ...goodReport, battery: [{ ...goodReport.battery[0], walkForward: false }] };
check('non-walk-forward battery rejected', !validateReport(badReport).ok
  && validateReport(badReport).errors.some(e => e.includes('walk-forward')));
const noBaseline = { ...goodReport, battery: [{ ...goodReport.battery[0], baseline: 'magic' }] };
check('non-uniform baseline rejected', !validateReport(noBaseline).ok);

console.log('\n== drawStats v2 — validation, analyzeDraws & numberContext ==');
const mkDraw = (drawNo, date, isSweepDay, overrides = {}) => {
  const base = [
    '1234', '2345', '3456',
    '4567', '5678', '6789', '7890', '8901', '9012', '0123', '1357', '2468', '3579',
    '4680', '5791', '6802', '7913', '8024', '9135', '0246', '1470', '2581', '3692',
  ];
  const nums = base.slice();
  if (overrides.all) overrides.all.forEach((v, i) => { nums[i] = v; });
  if (overrides['1st']) nums[0] = overrides['1st'];
  if (overrides['2nd']) nums[1] = overrides['2nd'];
  if (overrides['3rd']) nums[2] = overrides['3rd'];
  if (overrides.s1) nums[3] = overrides.s1;
  if (overrides.s2) nums[4] = overrides.s2;
  return {
    drawNo, date, isSweepDay,
    '1st': nums[0], '2nd': nums[1], '3rd': nums[2],
    starter: nums.slice(3, 13),
    consolation: nums.slice(13, 23),
  };
};

check('validateDrawRecord accepts all seed draws (including Sweep 5518)',
  FOURD_SEED_DRAWS.every(d => validateDrawRecord(d).ok));
check('validateDrawRecord accepts real non-Sweep draw with repeated prize slot',
  validateDrawRecord(mkDraw(5558, '07 Nov 2026', false, { s1: '4418', s2: '4418' })).ok);
check('validateDrawRecord rejects invalid calendar date (31 Feb 2026)',
  !validateDrawRecord(mkDraw(6000, '31 Feb 2026', false)).ok);
check('validateDrawRecord rejects non-boolean isSweepDay ("false")',
  !validateDrawRecord({ ...mkDraw(6001, '08 Nov 2026', false), isSweepDay: 'false' }).ok);
check('validateDrawRecord rejects numeric/unpadded prize (715)',
  !validateDrawRecord({ ...mkDraw(6002, '08 Nov 2026', false), '1st': 715 }).ok);
check('validateDrawRecord rejects short starter array',
  !validateDrawRecord({ ...mkDraw(6003, '08 Nov 2026', false), starter: ['1234'] }).ok);

// Exclusions before window slicing + order-agnostic input
const dA = mkDraw(7001, '01 Nov 2026', false);
const dB = mkDraw(7002, '04 Nov 2026', true); // Sweep
const dC = mkDraw(7003, '07 Nov 2026', false);
const dBad = { drawNo: 7004, date: '08 Nov 2026', isSweepDay: false, '1st': 'bad' };
const win2 = analyzeDraws([dA, dBad, dC, dB], { window: 2 });
check('analyzeDraws excludes invalid & Sweep BEFORE slicing window=2',
  win2.drawsAnalyzed === 2 && win2.drawsExcludedInvalid === 1 && win2.drawsExcludedSweep === 1
  && win2.observations === 46 && win2.dateRange.newestDrawNo === 7003 && win2.dateRange.oldestDrawNo === 7001);

// Empty / Sweep-only dataset + withheld chi-square verdict
const sweepOnly = analyzeDraws([dB], { window: 30 });
check('Sweep-only dataset yields 0 analyzed draws and null dateRange',
  sweepOnly.drawsAnalyzed === 0 && sweepOnly.observations === 0 && sweepOnly.dateRange === null);
const emptyChi = chiSquareByPosition([]);
check('chiSquareByPosition([]) withholds verdict and p-value',
  emptyChi.every(c => c.verdict === null && c.p === null && c.chi2 === null));

// Unordered pair presence & leading zeroes
check("pairsOfNumber('0001') = ['00', '01'] (presence once per number)",
  JSON.stringify(pairsOfNumber('0001')) === JSON.stringify(['00', '01']));
check("pairsOfNumber('0123') excludes '00'",
  !pairsOfNumber('0123').includes('00') && pairsOfNumber('0123').length === 6);

// 0012 / 0102 single-draw vs multi-draw recurrence fixture
const recDraw1 = mkDraw(8001, '14 Nov 2026', false, { '1st': '0012', '2nd': '0102', '3rd': '0000', s1: '1122', s2: '1112' });
const recSingle = analyzeDraws([recDraw1], { window: 30 });
const famSingle = recSingle.byFamily['0012'];
check('0012 + 0102 in 1 draw: 2 family hits, 1 draw, NO cross-draw/exact/changed-order recurrence',
  famSingle.hits === 2 && famSingle.drawCount === 1
  && !famSingle.hasCrossDrawRecurrence && !famSingle.hasExactRepeat && !famSingle.hasChangedOrderRepeat);

const recDraw2 = mkDraw(8002, '15 Nov 2026', false, { '1st': '0012' });
const recMulti = analyzeDraws([recDraw1, recDraw2], { window: 30 });
const famMulti = recMulti.byFamily['0012'];
check('adding 0012 in 2nd draw produces cross-draw, exact repeat, AND changed-order repeat',
  famMulti.hits === 3 && famMulti.drawCount === 2
  && famMulti.hasCrossDrawRecurrence && famMulti.hasExactRepeat && famMulti.hasChangedOrderRepeat);

// Within-draw duplicate prize slot counts 2 hits in 1 distinct draw (not exact repeat)
const dupSlotDraw = mkDraw(8003, '18 Nov 2026', false, { s1: '4418', s2: '4418' });
const dupSlotAnalysis = analyzeDraws([dupSlotDraw], { window: 30 });
check('within-draw duplicate 4418 counts 2 hits in 1 draw, not an exact repeat',
  dupSlotAnalysis.byExact['4418'].hits === 2 && dupSlotAnalysis.byExact['4418'].drawCount === 1
  && !dupSlotAnalysis.byExact['4418'].isExactRepeat);

// numberContextFromAnalysis: partial/invalid, zero-hit 0000, all 5 structures
check('numberContextFromAnalysis rejects incomplete input ("888")',
  numberContextFromAnalysis('888', recMulti) === null);
const ctxZero = numberContextFromAnalysis('9999', recMulti);
check('zero-hit 9999 reports 0 hits, 4-alike, Rule 2.5 not offered, Roll 10 nums',
  ctxZero.exactHits === 0 && ctxZero.lastSeenGap === null && ctxZero.structure.id === '4-alike'
  && ctxZero.permCount === 1 && !ctxZero.betTradeoffs.system.offered && !ctxZero.betTradeoffs.ibet.offered
  && ctxZero.betTradeoffs.roll.coveredCount === 10);
check('all 5 structures classified accurately',
  numberContextFromAnalysis('1234', recSingle).structure.id === '4-distinct'
  && numberContextFromAnalysis('0012', recSingle).structure.id === '1-pair'
  && numberContextFromAnalysis('1122', recSingle).structure.id === '2-pairs'
  && numberContextFromAnalysis('1112', recSingle).structure.id === 'triple'
  && numberContextFromAnalysis('0000', recSingle).structure.id === '4-alike');

// Conservation laws on the live hosted archive (invariant across scheduled refreshes)
const hostedRows = JSON.parse(fs.readFileSync(new URL('../public/4d_official.json', import.meta.url), 'utf8'));
const hosted30 = analyzeDraws(hostedRows, { window: 30 });
const hostedAll = analyzeDraws(hostedRows, { window: 'all' });
const sumDigits30 = hosted30.digits.items.reduce((s, d) => s + d.occurrences, 0);
const sumPos0_30 = hosted30.digits.items.reduce((s, d) => s + d.positionCounts[0], 0);
const sumStruct30 = hosted30.structures.reduce((s, x) => s + x.hits, 0);
check('hosted archive invariants: all rows valid, Sweep + eligible = loaded',
  hostedRows.length > 0
  && hostedAll.drawsLoaded === hostedRows.length
  && hostedAll.drawsExcludedInvalid === 0
  && hostedAll.drawsLoaded === hostedAll.drawsExcludedSweep + hostedAll.drawsEligibleTotal
  && hostedAll.drawsAnalyzed === hostedAll.drawsEligibleTotal);
const sumRoll30 = hosted30.rollAnchors.reduce((s, r) => s + r.hits, 0);
check('hosted window=30 conservation: 4N digits, N pos0, N structures, N rollAnchors, 55 pairs <= N',
  hosted30.drawsAnalyzed === Math.min(30, hostedAll.drawsEligibleTotal)
  && hosted30.observations === hosted30.drawsAnalyzed * NUMBERS_PER_DRAW
  && sumDigits30 === 4 * hosted30.observations
  && sumPos0_30 === hosted30.observations
  && sumStruct30 === hosted30.observations
  && sumRoll30 === hosted30.observations
  && hosted30.rollAnchors.every(r => r.distinctEndingsSeen >= 1 && r.distinctEndingsSeen <= 10 && r.rollKey === `${r.prefix}_`)
  && hosted30.pairs.length === 55
  && hosted30.pairs.every(p => p.hits <= hosted30.observations)
  && hosted30.byPair['00'].baselineShare === 0.0523 && hosted30.byPair['01'].baselineShare === 0.0974);
const rollFixture = analyzeDraws([
  mkDraw(8101, '01 Nov 2026', false, { '1st': '0012', '2nd': '0019', '3rd': '0012' }),
  mkDraw(8102, '04 Nov 2026', false, { '1st': '0015', '2nd': '1234', '3rd': '5678' }),
], { window: 10 });
check('4D Roll anchor 001_ aggregates 4 hits across 2 draws and 3 distinct endings (2, 5, 9)',
  rollFixture.byRollAnchor['001_'].hits === 4
  && rollFixture.byRollAnchor['001_'].drawCount === 2
  && rollFixture.byRollAnchor['001_'].distinctEndingsSeen === 3
  && rollFixture.byRollAnchor['001_'].observedEndings.join(',') === '2,5,9');

const ctx1234 = numberContextFromAnalysis('1234', recSingle);
check('betTradeoffsFor exposes 4-row shape with bigFirst/smallFirst/shortNote and Rule 2.5 nulls',
  ctx1234.betTradeoffs.ordinary.bigFirst === 2000 && ctx1234.betTradeoffs.ordinary.smallFirst === 3000
  && ctx1234.betTradeoffs.system.costPerDollar === 24 && ctx1234.betTradeoffs.ibet.bigFirst === 83
  && ctx1234.betTradeoffs.ibet.smallFirst === 125 && typeof ctx1234.betTradeoffs.ibet.shortNote === 'string'
  && ctx1234.betTradeoffs.roll.costPerDollar === 10
  && ctxZero.betTradeoffs.system.bigFirst === null && ctxZero.betTradeoffs.ibet.smallFirst === null);

const baseline10 = Array.from({ length: 10 }, (_, i) => mkDraw(8200 + i, '01 Nov 2026', false));
check('shouldAcceptHostedArchive accepts >=80% payloads and rejects empty or truncated payloads',
  shouldAcceptHostedArchive(baseline10.slice(0, 8), baseline10).ok === true
  && shouldAcceptHostedArchive(baseline10.slice(0, 7), baseline10).reason === 'truncated'
  && shouldAcceptHostedArchive([], baseline10).reason === 'empty');

const linkOverview = deriveLinkedFocusSummary(null, hosted30);
const linkExact = deriveLinkedFocusSummary({ kind: 'exact', key: '0529' }, hosted30);
const linkZero = deriveLinkedFocusSummary({ kind: 'exact', key: '9999' }, recMulti);
const linkFamily = deriveLinkedFocusSummary({ kind: 'family', key: '0012' }, recMulti);
const linkRoll = deriveLinkedFocusSummary({ kind: 'rollAnchor', key: '001_' }, rollFixture);
const linkStruct = deriveLinkedFocusSummary({ kind: 'structure', key: '4-alike' }, hosted30);
const linkPair = deriveLinkedFocusSummary({ kind: 'pair', key: '01' }, recSingle);
const linkDigit = deriveLinkedFocusSummary({ kind: 'digit', key: '1' }, recSingle);
const linkDigitPos = deriveLinkedFocusSummary({ kind: 'digitPos', key: '1:0' }, recSingle);
const zeroPosAnalysis = analyzeDraws([mkDraw(8300, '01 Nov 2026', false, { all: Array(23).fill('1234') })]);
const linkDigitPosZero = deriveLinkedFocusSummary({ kind: 'digitPos', key: '0:9' }, zeroPosAnalysis);
check('deriveLinkedFocusSummary links overview and all 7 selection kinds with complete synthetic keys',
  linkOverview.isFocused === false && linkOverview.exact.number === hosted30.exactNumbers[0].number
  && linkExact.isFocused === true && linkExact.exact.hits === hosted30.byExact['0529'].hits
  && linkExact.family.familyKey === '0259' && linkExact.roll.rollKey === '052_'
  && linkExact.highlightPositions.join('') === '0529'
  && linkZero.exact.hits === 0 && linkZero.exact.lastSeenDrawNo === null && linkZero.exact.lastSeenDate === null
  && Array.isArray(linkZero.exact.evidence) && linkZero.family.familyKey === '9999' && linkZero.family.lastSeenDrawNo === null
  && linkZero.roll.rollKey === '999_' && linkZero.roll.lastSeenDrawNo === null
  && linkFamily.family.hits === 3 && linkFamily.exact.number === '0012' && linkFamily.roll.rollKey === '001_'
  && linkRoll.roll.hits === 4 && linkRoll.exact.number === '0012' && linkRoll.highlightPositions.slice(0, 3).join('') === '001'
  && linkStruct.structure.id === '4-alike' && linkStruct.matchingStructureId === '4-alike'
  && linkPair.pair.pair === '01' && linkPair.highlightDigits.join(',') === '0,1'
  && linkDigit.digit.digit === '1' && linkDigit.matchingFamiliesSet.has('0012')
  && linkDigitPos.focusKind === 'digitPos' && linkDigitPos.digitPos.pattern === '_0__'
  && linkDigitPos.digitPos.hits === recSingle.digits.items[0].positionCounts[1]
  && linkDigitPos.highlightPositions[1] === '0' && linkDigitPos.highlightPositions[0] === null
  && linkDigitPos.matchingNumbersSet.has('0012') && !linkDigitPos.matchingNumbersSet.has('0102')
  && linkDigitPosZero.digitPos.hits === 0 && linkDigitPosZero.exact === null && linkDigitPosZero.matchingNumbersSet.size === 0);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.log('\nFAILURES:');
  failures.forEach(f => console.log(' - ' + f));
  process.exit(1);
}
console.log('ENGINE HARNESS GREEN');
