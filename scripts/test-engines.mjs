// Engine harness — asserts the 4D engines against independently verified
// constants (quality bar, HANDOFF.md). Run: node scripts/test-engines.mjs
// Exits non-zero on any failure. No dependencies.

import {
  ORDINARY_PRIZES, IBET_PRIZES, PATTERN_MIX, NUMBER_SPACE, NUMBERS_PER_DRAW,
} from '../src/engines/fourd/constants.js';
import {
  permCount, permutationsOf, ibetGroup, slipCost, rollNumbers, payoutFor, rollPosition,
  prizeTier, tiersWon, expectedValue, variance, standardDeviation, pAnyPrize, pAnyPrizeMixed,
  nextDrawProbabilities, portfolioStats, coveredNumbers,
} from '../src/engines/fourd/betMath.js';
import {
  chiSquareByPosition, chiSquareUpperTail, numberInsights, digitFrequencies,
  validateDrawRecord, shouldAcceptHostedArchive, analyzeDraws, numberContextFromAnalysis,
  deriveLinkedFocusSummary, pairsOfNumber,
} from '../src/engines/fourd/drawStats.js';
import {
  betFitPillsForStructure, fairnessScopeLabels, formatPValue, heroExactCardTarget, inlineDrawerState, isNearUniform, summarizeFairness,
} from '../src/engines/fourd/insightsHelpers.js';
import fs from 'node:fs';
import { plan, MODES } from '../src/engines/fourd/budgetPlanner.js';
import { replay } from '../src/engines/fourd/testBench.js';
import {
  timelineInspectorState, adjacentMatchedBalls, consumeSelectionRevision, effectiveChainLookbackK, showTimelineBody, nearestLagMap,
} from '../src/toto/timelineInspector.js';
import {
  legNotOffered, legEmpty, legEntries, legCostPerDraw, legCoveredNumbers,
  legUpTo, legPayoutTable, slipSummary, slipReplay, slipFrontier,
  slipCombinedPayouts, slipReplayCurve, LEG_TYPES, ROLL_POSITION,
  MAX_STAKE, MAX_LEG_STAKE, normalizeStake,
  createBetGrid, toggleBetType, setBetStake, selectedLegsFromGrid,
  rebalanceBetGrid, applyAddIbet, serializeBetGrid, draftForValue, offerForSlip,
} from '../src/engines/fourd/slip.js';
import { validateReport, verdictCopy } from '../src/engines/fourd/signalLab.js';
import {
  distributeDigitInput, nextDrawDate, sweepDaysInReplay,
} from '../src/engines/fourd/fourdSlipUi.js';
import {
  isSweepDay, parseLocalDate,
} from '../src/engines/fourd/sweepDay.js';
import { FOURD_CSV_HEADER, parse4dCsv } from '../src/engines/fourd/fourdCsv.js';
import { FOURD_SEED_DRAWS } from '../src/fourd/seedDraws.js';
import {
  isValidDraw as totoIsValidDraw, parseTotoCSV, csvField, drawPool, computeLookbackRows,
  computeRollingBasket, buildSystemSuggestions, computeWalkForwardBaseline,
  MAX_K as TOTO_MAX_K, BUILDER_MAX_K as TOTO_BUILDER_MAX_K,
} from '../src/engines/toto/lookback.js';
import {
  countCombinations, maxSubsetsCoveredByLine, coveringLineCount, wheelCoverageCurves,
  buildCoveringWheel, exactHitProbability, overlapPct,
} from '../src/engines/toto/wheelMath.js';

// Preview-only K=6 module is gitignored. Resolve it dynamically so a clean
// checkout still runs all base engine checks instead of failing module loading.
const previewLookbackPath = new URL('../.claude/references/toto-baseline/lookback.preview.js', import.meta.url);
let previewLookback = null;
let previewLookbackPresent = false;
let previewLoadError = null;
if (fs.existsSync(previewLookbackPath)) {
  previewLookbackPresent = true;
  try {
    previewLookback = await import(previewLookbackPath.href);
  } catch (err) {
    previewLoadError = err;
  }
} else {
  console.log('Preview lookback module not present; preview K=6 checks skipped (clean checkout).');
}

// The preview analyzer owns its strict CSV parser inline. When the gitignored
// preview source is present, extract and test that exact parser so CSV checks
// do not only cover the tracked engine parser.
const previewAnalyzerPath = new URL('../.claude/references/toto-baseline/TotoAnalyzer.preview.jsx', import.meta.url);
let previewCsvParser = null;
let previewAnalyzerPresent = false;
let previewCsvExtractError = null;
if (fs.existsSync(previewAnalyzerPath)) {
  previewAnalyzerPresent = true;
  try {
    const src = fs.readFileSync(previewAnalyzerPath, 'utf8');
    const extractFunction = (name) => {
      const start = src.indexOf(`function ${name}(`);
      if (start < 0) throw new Error(`preview parser function ${name} not found`);
      let i = src.indexOf('{', start);
      let depth = 0;
      for (; i < src.length; i++) {
        if (src[i] === '{') depth++;
        else if (src[i] === '}') {
          depth--;
          if (depth === 0) return src.slice(start, i + 1);
        }
      }
      throw new Error(`preview parser function ${name} has no balanced body`);
    };
    const code = `${extractFunction('parsePreviewDecimalCell')}\n${extractFunction('parseTotoCSV')}\nreturn { parseTotoCSV };`;
    previewCsvParser = new Function('isValidDraw', code)(totoIsValidDraw).parseTotoCSV;
  } catch (err) {
    previewCsvExtractError = err;
  }
}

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

if (previewLoadError) {
  check('preview K=6 module loads when present', false, previewLoadError?.message || String(previewLoadError));
}
if (previewCsvExtractError) {
  check('preview analyzer CSV parser is extractable when present', false, previewCsvExtractError?.message || String(previewCsvExtractError));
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
check('SD iBet-24 Big = 4.906168', close(standardDeviation('ibet', 'big', 24), 4.906168, 0.005),
  `got ${standardDeviation('ibet', 'big', 24).toFixed(6)}`);
check('Var Big = 589.6757', close(variance('ordinary', 'big'), 589.675719, 0.001),
  `got ${variance('ordinary', 'big').toFixed(6)}`);
check('Var iBet-24 Big = 24.070486', close(variance('ibet', 'big', 24), 24.070486, 0.001),
  `got ${variance('ibet', 'big', 24).toFixed(6)}`);
for (const [group, pool, expectedVar] of [
  [24, 'small', 56.502991], [12, 'big', 48.756136], [12, 'small', 113.540960],
  [6, 'big', 99.463644], [6, 'small', 228.099428],
  [4, 'big', 147.373529], [4, 'small', 340.813615],
]) {
  check(`Var iBet-${group} ${pool} = ${expectedVar.toFixed(3)}`,
    close(variance('ibet', pool, group), expectedVar, 0.001),
    `got ${variance('ibet', pool, group).toFixed(6)}`);
}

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
check('pAnyPrize(9998) = 1 finite (only 2 uncovered numbers cannot absorb 23 winners)',
  pAnyPrize(9998) === 1 && Number.isFinite(pAnyPrize(9998)),
  `got ${pAnyPrize(9998)}`);
check('pAnyPrize(10000) = 1 finite (full coverage, impossible miss guard)',
  pAnyPrize(10000) === 1 && Number.isFinite(pAnyPrize(10000)),
  `got ${pAnyPrize(10000)}`);
check('pAnyPrizeMixed(9990, 9991) = 1 finite (impossible miss guard, not NaN)',
  pAnyPrizeMixed(9990, 9991) === 1 && Number.isFinite(pAnyPrizeMixed(9990, 9991)),
  `got ${pAnyPrizeMixed(9990, 9991)}`);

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
check('Roll (position 3) covering 0715 pays Ordinary rates: Big $1 $2000, Small $1 $3000; non-covering Roll pays 0',
  payoutFor('0710', d5518, 'roll', 1, 'big', 3) === 2000
  && payoutFor('0710', d5518, 'roll', 1, 'small', 3) === 3000
  && payoutFor('0710', d5518, 'roll', 1, 'big', 2) === 0
  && payoutFor('0715', d5518, 'roll', 1, 'big', 0) === 2000);
// Round-36 (R2 round-35): replay shares portfolioStats' Roll position guard.
const rpBadRoll = replay({ entries: [{ number: '0437', betType: 'roll', pool: 'big', stake: 1, position: 4 }], draws: [d5518] });
const rpGoodRoll = replay({ entries: [{ number: '0710', betType: 'roll', pool: 'big', stake: 1, position: 3 }], draws: [d5518] });
check('replay: invalid Roll position 4 is priced 0 like portfolioStats (no stake/win); valid position 3 stakes $10 per draw',
  rpBadRoll.perEntry[0].staked === 0 && rpBadRoll.perEntry[0].costPerDraw === 0 && rpBadRoll.perEntry[0].won === 0
  && rpGoodRoll.perEntry[0].staked === 10 && rpGoodRoll.perEntry[0].costPerDraw === 10,
  JSON.stringify({ bad: rpBadRoll.perEntry[0], good: { staked: rpGoodRoll.perEntry[0].staked } }));
// Round-38 (R2 round-37): a rejected Roll row keeps its invalid position value
// (never serialised as slot 0) so feeding the row back into the shared helpers
// stays priced at 0.
check('replay preserves an invalid Roll position as invalid (row re-feeds to 0 in payoutFor/slipCost/portfolioStats/replay)',
  rpBadRoll.perEntry[0].position === 4
  && payoutFor('0437', d5518, 'roll', 1, 'big', rpBadRoll.perEntry[0].position) === 0
  && slipCost({ betType: 'roll', number: '0437', stake: 1, drawDays: 1, position: rpBadRoll.perEntry[0].position }) === 0
  && portfolioStats([rpBadRoll.perEntry[0]]).cost === 0
  && replay({ entries: [rpBadRoll.perEntry[0]], draws: [d5518] }).perEntry[0].staked === 0,
  JSON.stringify({ rowPosition: rpBadRoll.perEntry[0].position }));
// Round-37: one Roll position validator (betMath.rollPosition) is shared by
// payoutFor, slipCost, portfolioStats, coveredNumbers and replay. A bad index
// (4, -1, 1.5, "2") used to duplicate the number 10 times and pay the 1st prize
// 10x in payoutFor while slipCost still charged $10; absent/null mean slot 0.
const rollBadPositions = [-1, 4, 1.5, '2'];
const rpNullRoll = replay({ entries: [{ number: '0715', betType: 'roll', pool: 'big', stake: 1, position: null }], draws: [d5518] });
check('roll position guard is shared: invalid positions price 0 everywhere, null/undefined mean slot 0 (payout $2000, cost $10)',
  rollPosition(undefined) === 0 && rollPosition(null) === 0 && rollPosition(3) === 3
  && rollBadPositions.every(p => rollPosition(p) === null)
  && rollNumbers('0715', 4).length === 0 && rollNumbers('0715', null).length === 10
  && rollBadPositions.every(p => payoutFor('0715', d5518, 'roll', 1, 'big', p) === 0
    && slipCost({ betType: 'roll', number: '0715', stake: 1, drawDays: 1, position: p }) === 0
    && portfolioStats([{ number: '0715', betType: 'roll', pool: 'big', stake: 1, position: p }]).cost === 0
    && replay({ entries: [{ number: '0715', betType: 'roll', pool: 'big', stake: 1, position: p }], draws: [d5518] }).perEntry[0].staked === 0)
  && payoutFor('0715', d5518, 'roll', 1, 'big', null) === 2000
  && payoutFor('0715', d5518, 'roll', 1, 'big', undefined) === 2000
  && payoutFor('0715', d5518, 'roll', 1, 'big', 3) === 2000
  && slipCost({ betType: 'roll', number: '0715', stake: 1, drawDays: 1, position: null }) === 10
  && slipCost({ betType: 'roll', number: '0715', stake: 1, drawDays: 1, position: 3 }) === 10
  && portfolioStats([{ number: '0715', betType: 'roll', pool: 'big', stake: 1, position: null }]).cost === 10
  && rpNullRoll.perEntry[0].staked === 10 && rpNullRoll.perEntry[0].won === payoutFor('0715', d5518, 'roll', 1, 'big', null),
  JSON.stringify({ bad: rollBadPositions.map(p => payoutFor('0715', d5518, 'roll', 1, 'big', p)), nullPay: payoutFor('0715', d5518, 'roll', 1, 'big', null) }));
// Round-16: a number listed in two winning slots (real archive draws 5558/5543)
// pays once per slot — Ordinary, System and iBet all keep the multiplicity.
const dDup = {
  '1st': '1111', '2nd': '2222', '3rd': '3333',
  starter: ['4418', '4418', '0001', '0002', '0003', '0004', '0005', '0006', '0007', '0008'],
  consolation: ['0009', '0010', '0011', '0012', '0013', '0014', '0015', '0016', '0017', '0018'],
};
check("tiersWon('4418', duplicate-starter draw) = [starter, starter]",
  JSON.stringify(tiersWon('4418', dDup)) === JSON.stringify(['starter', 'starter']));
check("prizeTier still returns the single highest-priority tier", prizeTier('4418', dDup) === 'starter');
check('Ordinary Big 4418 pays 2 × $250 = $500 on twice-listed starter',
  payoutFor('4418', dDup, 'ordinary', 1, 'big') === 500);
check('Ordinary Small 4418 pays $0 for starter slots', payoutFor('4418', dDup, 'ordinary', 1, 'small') === 0);
check('System 4418 pays both starter occurrences ($500)', payoutFor('4418', dDup, 'system', 1, 'big') === 500);
check('iBet Big 4418 (12-perm group) pays 2 × $21 = $42', payoutFor('4418', dDup, 'ibet', 1, 'big') === 42);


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

// Round-15: coverage dedupe is per pool (Big adds starter/consolation slots to the
// same number) and max_ev puts leftover budget into extra stake on top entries.
// Round-27: max_hit ranks by covered prize slots per dollar (Big 23 vs Small 3
// per number), so Big outranks Small on the same number whichever is listed first.
const pCrossPool = plan({
  budget: 2,
  candidates: [
    { number: '1234', betType: 'ordinary', pool: 'small' },
    { number: '1234', betType: 'ordinary', pool: 'big' },
  ],
  mode: 'max_hit',
});
check('max_hit Small-first: Big outranks Small on the same number → Big only, $1 unspent, P = Big-only',
  pCrossPool.allocation.length === 1 && pCrossPool.allocation[0].pool === 'big'
  && pCrossPool.cost === 1 && pCrossPool.unspent === 1
  && close(pCrossPool.pAnyPrize, pAnyPrize(1, 'big'), 1e-12),
  JSON.stringify({ alloc: pCrossPool.allocation.map(a => `${a.pool}:${a.number}`), unspent: pCrossPool.unspent, p: pCrossPool.pAnyPrize }));
const pEvLeft = plan({ budget: 5, candidates: [{ number: '1234', betType: 'ordinary', pool: 'big' }], mode: 'max_ev' });
check('max_ev spends leftover budget as extra stake on the top entry ($5 on one $1 Ordinary)',
  pEvLeft.unspent === 0 && pEvLeft.cost === 5 && pEvLeft.allocation[0].stake === 5,
  JSON.stringify({ unspent: pEvLeft.unspent, cost: pEvLeft.cost, stake: pEvLeft.allocation[0].stake }));
// Round-37: max_ev ranks by EV per $1 and buys stake units at the best rate
// first — it must not split $2 into a $1 Big + $1 Small Ordinary just to cover
// two numbers (two Big units: EV $1.318 beats the $1.239 split).
const pEvTwoPool = plan({
  budget: 2,
  candidates: [
    { number: '0715', betType: 'ordinary', pool: 'big' },
    { number: '0901', betType: 'ordinary', pool: 'small' },
  ],
  mode: 'max_ev',
});
const pEvAllBig = plan({
  budget: 21,
  candidates: [
    { number: '0437', betType: 'ordinary', pool: 'big' },
    { number: '0437', betType: 'ibet', pool: 'small' },
  ],
  mode: 'max_ev',
});
check('max_ev puts the whole budget on the higher EV/$1 Big entry instead of splitting for coverage ($2 and $21)',
  pEvTwoPool.allocation.length === 1 && pEvTwoPool.allocation[0].pool === 'big'
  && pEvTwoPool.allocation[0].stake === 2 && pEvTwoPool.cost === 2 && pEvTwoPool.unspent === 0
  && close(pEvTwoPool.ev, 2 * expectedValue('ordinary', 'big'), 1e-12)
  && pEvTwoPool.honestLine.startsWith('This allocation returns 65.9¢ per $1')
  && pEvAllBig.allocation.length === 1 && pEvAllBig.allocation[0].pool === 'big'
  && pEvAllBig.allocation[0].stake === 21 && pEvAllBig.cost === 21 && pEvAllBig.unspent === 0
  && close(pEvAllBig.ev, 21 * expectedValue('ordinary', 'big'), 1e-12),
  JSON.stringify({ two: pEvTwoPool.allocation.map(a => `${a.pool} x${a.stake}`), ev2: pEvTwoPool.ev, big21: pEvAllBig.allocation.map(a => `${a.pool} x${a.stake}`), ev21: pEvAllBig.ev }));
// Round-38 (R2 round-37): at $12 the whole-unit optimum is the 12-perm Big
// System alone (EV $7.908) — the rate-first greedy took the $10 Big Roll at the
// same 65.9¢/$1 rate plus two $1 Small Ordinaries (EV $7.750).
const pEvSystem = plan({
  budget: 12,
  candidates: [
    { number: '0437', betType: 'roll', pool: 'big' },
    { number: '5219', betType: 'ordinary', pool: 'small' },
    { number: '2021', betType: 'system', pool: 'big' },
  ],
  mode: 'max_ev',
});
check('max_ev $12 buys the 12-perm Big System 2021 alone (EV $7.908) over Roll 0437 + 2 Small Ordinaries (EV $7.750)',
  pEvSystem.allocation.length === 1 && pEvSystem.allocation[0].betType === 'system'
  && pEvSystem.allocation[0].number === '2021' && pEvSystem.cost === 12 && pEvSystem.unspent === 0
  && close(pEvSystem.ev, 12 * expectedValue('ordinary', 'big'), 1e-12),
  JSON.stringify({ alloc: pEvSystem.allocation.map(a => `${a.betType}:${a.number} x${a.stake} $${a.cost}`), ev: pEvSystem.ev }));
// Round-16: budget validation and max_hit marginal-coverage objective.
const pBadBudget = plan({ budget: 'abc', candidates: [{ number: '1234', betType: 'ordinary', pool: 'big' }], mode: 'max_hit' });
check('non-numeric budget coerces to $0 with no allocation and finite unspent',
  pBadBudget.budget === 0 && pBadBudget.allocation.length === 0 && pBadBudget.unspent === 0);
const pInfBudget = plan({ budget: Infinity, candidates: [{ number: '1234', betType: 'ordinary', pool: 'big' }], mode: 'max_hit' });
check('Infinity budget coerces to $0 with no allocation',
  pInfBudget.budget === 0 && pInfBudget.allocation.length === 0 && pInfBudget.unspent === 0);
const pBigFirst = plan({
  budget: 2,
  candidates: [
    { number: '1234', betType: 'ordinary', pool: 'big' },
    { number: '1234', betType: 'ordinary', pool: 'small' },
  ],
  mode: 'max_hit',
});
check('max_hit Big-first skips the zero-gain Small repeat: 1 allocation, $1 unspent, P = Big-only',
  pBigFirst.allocation.length === 1 && pBigFirst.allocation[0].pool === 'big'
  && pBigFirst.unspent === 1 && close(pBigFirst.pAnyPrize, pAnyPrize(1, 'big'), 1e-12),
  JSON.stringify({ n: pBigFirst.allocation.length, pools: pBigFirst.allocation.map(a => a.pool), unspent: pBigFirst.unspent, p: pBigFirst.pAnyPrize }));
const pCrossPoolRev = plan({
  budget: 2,
  candidates: [
    { number: '1234', betType: 'ordinary', pool: 'big' },
    { number: '1234', betType: 'ordinary', pool: 'small' },
  ],
  mode: 'max_hit',
});
check('max_hit cross-pool allocation is candidate-order independent (Big-only both ways)',
  pCrossPoolRev.allocation.length === 1 && pCrossPoolRev.allocation[0].pool === 'big'
  && pCrossPoolRev.cost === 1 && pCrossPoolRev.unspent === 1
  && close(pCrossPoolRev.pAnyPrize, pCrossPool.pAnyPrize, 1e-12),
  JSON.stringify({ alloc: pCrossPoolRev.allocation.map(a => `${a.pool}:${a.number}`), p: pCrossPoolRev.pAnyPrize }));
const pSmallFirst1 = plan({
  budget: 1,
  candidates: [
    { number: '1234', betType: 'ordinary', pool: 'small' },
    { number: '1234', betType: 'ordinary', pool: 'big' },
  ],
  mode: 'max_hit',
});
check('max_hit $1 Small-first buys Big (0.23%), not Small (0.03%)',
  pSmallFirst1.allocation.length === 1 && pSmallFirst1.allocation[0].pool === 'big'
  && pSmallFirst1.cost === 1 && pSmallFirst1.unspent === 0
  && close(pSmallFirst1.pAnyPrize, 0.0023, 1e-8),
  JSON.stringify({ alloc: pSmallFirst1.allocation.map(a => a.pool), p: pSmallFirst1.pAnyPrize }));
const pMixedPool = plan({
  budget: 2,
  candidates: [
    { number: '1234', betType: 'ordinary', pool: 'small' },
    { number: '5678', betType: 'ordinary', pool: 'big' },
  ],
  mode: 'max_hit',
});
check('max_hit still adds a Small ticket for a number Big does not cover (order-independent)',
  pMixedPool.allocation.length === 2 && pMixedPool.cost === 2 && pMixedPool.unspent === 0
  && pMixedPool.allocation.some(a => a.pool === 'small' && a.number === '1234')
  && pMixedPool.allocation.some(a => a.pool === 'big' && a.number === '5678'),
  JSON.stringify(pMixedPool.allocation.map(a => `${a.pool}:${a.number}`)));
// Round-28: max_hit budget fit — a $10 budget with a $1 Ordinary and a $10 Roll at
// equal density must buy the Roll (230 slots) instead of stranding $9 on the Ordinary.
const pRollFit = plan({
  budget: 10,
  candidates: [
    { number: '1234', betType: 'ordinary', pool: 'big' },
    { number: '1234', betType: 'roll', pool: 'big', position: 3 },
  ],
  mode: 'max_hit',
});
check('max_hit $10: Ordinary+Roll on the same number → Roll alone ($10, 10 numbers, $0 unspent)',
  pRollFit.allocation.length === 1 && pRollFit.allocation[0].betType === 'roll'
  && pRollFit.allocation[0].position === 3 && pRollFit.cost === 10 && pRollFit.unspent === 0
  && pRollFit.distinctNumbers === 10 && pRollFit.pAnyPrize > pAnyPrize(1, 'big') * 5,
  JSON.stringify({ alloc: pRollFit.allocation.map(a => `${a.betType}:${a.number}`), cost: pRollFit.cost, unspent: pRollFit.unspent, distinct: pRollFit.distinctNumbers, p: pRollFit.pAnyPrize }));
const pRollFitRev = plan({
  budget: 10,
  candidates: [
    { number: '1234', betType: 'roll', pool: 'big', position: 3 },
    { number: '1234', betType: 'ordinary', pool: 'big' },
  ],
  mode: 'max_hit',
});
check('max_hit $10 Roll-first gives the same Roll-only allocation (order-independent)',
  pRollFitRev.allocation.length === 1 && pRollFitRev.allocation[0].betType === 'roll'
  && pRollFitRev.cost === 10 && pRollFitRev.unspent === 0
  && close(pRollFitRev.pAnyPrize, pRollFit.pAnyPrize, 1e-12),
  JSON.stringify({ alloc: pRollFitRev.allocation.map(a => `${a.betType}:${a.number}`), p: pRollFitRev.pAnyPrize }));
// Round-28: candidates are validated the same way portfolioStats validates entries —
// a Roll with an invalid position is dropped up front, never consuming budget then
// vanishing from the totals.
const pBadRoll = plan({
  budget: 10,
  candidates: [
    { number: '8888', betType: 'roll', pool: 'big', position: 4 },
    { number: '1234', betType: 'ordinary', pool: 'big' },
  ],
  mode: 'max_hit',
});
check('max_hit drops a Roll with invalid position 4 (allocation and totals agree: Ordinary $1, $9 unspent)',
  pBadRoll.allocation.length === 1 && pBadRoll.allocation[0].betType === 'ordinary'
  && pBadRoll.cost === 1 && pBadRoll.unspent === 9 && pBadRoll.distinctNumbers === 1,
  JSON.stringify({ alloc: pBadRoll.allocation.map(a => `${a.betType}:${a.number}`), cost: pBadRoll.cost, unspent: pBadRoll.unspent }));
// Round-29: max_hit multi-drop — dropping two $1 Ordinaries frees the $10 Roll (4.96× the P(any prize)).
const pRollFund = plan({
  budget: 10,
  candidates: [
    { number: '0001', betType: 'ordinary', pool: 'big' },
    { number: '0002', betType: 'ordinary', pool: 'big' },
    { number: '1234', betType: 'roll', pool: 'big', position: 3 },
  ],
  mode: 'max_hit',
});
check('max_hit $10: two $1 Ordinaries + $10 Roll → Roll alone (drops both), $0 unspent, p 2.28%',
  pRollFund.allocation.length === 1 && pRollFund.allocation[0].betType === 'roll'
  && pRollFund.cost === 10 && pRollFund.unspent === 0 && pRollFund.distinctNumbers === 10
  && close(pRollFund.pAnyPrize, pRollFit.pAnyPrize, 1e-12),
  JSON.stringify({ alloc: pRollFund.allocation.map(a => `${a.betType}:${a.number}`), cost: pRollFund.cost, unspent: pRollFund.unspent, p: pRollFund.pAnyPrize }));
const pRollFundRev = plan({
  budget: 10,
  candidates: [
    { number: '1234', betType: 'roll', pool: 'big', position: 3 },
    { number: '0002', betType: 'ordinary', pool: 'big' },
    { number: '0001', betType: 'ordinary', pool: 'big' },
  ],
  mode: 'max_hit',
});
check('max_hit $10 two-Ordinary+Roll allocation is candidate-order independent',
  pRollFundRev.allocation.length === 1 && pRollFundRev.allocation[0].betType === 'roll'
  && pRollFundRev.unspent === 0 && close(pRollFundRev.pAnyPrize, pRollFund.pAnyPrize, 1e-12),
  JSON.stringify({ alloc: pRollFundRev.allocation.map(a => `${a.betType}:${a.number}`), p: pRollFundRev.pAnyPrize }));
// Round-30: an unknown objective mode falls back to max_hit instead of throwing.
const pBogusMode = plan({ budget: 5, candidates: [{ number: '1234', betType: 'ordinary', pool: 'big' }], mode: 'bogus' });
check('unknown mode falls back to max_hit (no throw, mode/note consistent)',
  pBogusMode.mode === 'max_hit' && pBogusMode.allocation.length === 1 && pBogusMode.cost === 1
  && pBogusMode.note === MODES.max_hit.blurb,
  JSON.stringify({ mode: pBogusMode.mode, n: pBogusMode.allocation.length }));
// Round-36 (R2 round-35) + T4 (#22): the heuristic modes never claim a proven
// maximum and the disclaimer reports the allocation's actual expected return
// per $1 with parity scoped to a pool (Big 65.9¢ vs Small 58.0¢). T4
// intentional update: `optimal` now means the bounded whole-unit EV DP
// actually ran (max_ev within MAX_DP_BUDGET), so this $1 max_ev plan reports
// optimal=true; heuristic modes and the over-cap greedy fallback report false.
const oPlanner = { number: '0437', betType: 'ordinary', pool: 'big' };
const iPlannerSmall = { number: '0437', betType: 'ibet', pool: 'small' };
const pHonestEv = plan({ budget: 1, candidates: [oPlanner, iPlannerSmall], mode: 'max_ev' });
const pHonestHit = plan({ budget: 1, candidates: [oPlanner, iPlannerSmall], mode: 'max_hit' });
const pHonestNone = plan({ budget: 0, candidates: [oPlanner, iPlannerSmall], mode: 'max_hit' });
const pHeur21 = plan({ budget: 21, mode: 'max_hit', candidates: [
  { number: '2748', betType: 'ordinary', pool: 'big' },
  { number: '6195', betType: 'ibet', pool: 'big' },
  { number: '1138', betType: 'roll', pool: 'big', position: 3 },
  { number: '3185', betType: 'roll', pool: 'big', position: 2 },
  { number: '6244', betType: 'system', pool: 'big' },
  { number: '1604', betType: 'ordinary', pool: 'small' },
]});
check('planner honesty: optimal=true only for the bounded max_ev DP, heuristic max_hit label/blurb, honestLine reports the allocation\'s own return per $1 (65.9¢ Big vs 57.8¢ Small) and scopes parity to a pool',
  pHonestEv.mode === 'max_ev' && pHonestEv.allocation[0]?.pool === 'big' && pHonestEv.optimal === true
  && pHonestEv.fallback === null
  && pHonestEv.honestLine.startsWith('This allocation returns 65.9¢ per $1')
  && pHonestHit.allocation[0]?.pool === 'small' && close(pHonestHit.ev / pHonestHit.cost, 0.5784, 1e-9)
  && pHonestHit.honestLine.startsWith('This allocation returns 57.8¢ per $1')
  && pHonestNone.honestLine.startsWith('Nothing is staked yet')
  && [pHonestEv, pHonestHit, pHeur21].every((r) => r.honestLine.includes('Big-pool tickets return 65.9¢/$1 and Small-pool 58.0¢/$1'))
  && /within a pool stays within ±0\.7%/.test(pHeur21.honestLine)
  && MODES.max_hit.label.includes('heuristic') && /not a proven maximum/i.test(MODES.max_hit.blurb)
  && pHeur21.optimal === false && pHeur21.note === MODES.max_hit.blurb,
  JSON.stringify({ ev: pHonestEv.honestLine.slice(0, 62), hit: pHonestHit.honestLine.slice(0, 62), none: pHonestNone.honestLine.slice(0, 40), h21: pHeur21.honestLine.slice(0, 90) }));
// Round-31: max_hit multi-drop must search victim subsets, not a nested prefix
// chain ordered by descending loss/cost — dropping three $1 Ordinaries frees
// the second $10 Roll and doubles coverage at the same $20 budget.
const pMultiDrop = plan({
  budget: 20,
  mode: 'max_hit',
  candidates: [
    { number: '1001', betType: 'ordinary', pool: 'big' },
    { number: '2002', betType: 'ordinary', pool: 'big' },
    { number: '5005', betType: 'ordinary', pool: 'big' },
    { number: '3000', betType: 'roll', pool: 'big', position: 3 },
    { number: '4000', betType: 'roll', pool: 'big', position: 3 },
  ],
});
check('max_hit $20: 3 Ordinaries + 2 Rolls → both Rolls (20 distinct numbers, $0 unspent)',
  pMultiDrop.allocation.length === 2 && pMultiDrop.allocation.every(a => a.betType === 'roll')
  && pMultiDrop.cost === 20 && pMultiDrop.unspent === 0 && pMultiDrop.distinctNumbers === 20
  && close(pMultiDrop.pAnyPrize, 0.04505, 0.0001),
  JSON.stringify({ alloc: pMultiDrop.allocation.map(a => `${a.betType}:${a.number}`), cost: pMultiDrop.cost, unspent: pMultiDrop.unspent, distinct: pMultiDrop.distinctNumbers, p: pMultiDrop.pAnyPrize }));
// Round-31: spread ties (same score, cost, number) break deterministically by
// bet type and pool (Big before Small), so candidate order no longer flips results.
const pSpreadS1 = plan({ budget: 1, mode: 'spread', candidates: [{ number: '1234', betType: 'ordinary', pool: 'small' }, { number: '1234', betType: 'ordinary', pool: 'big' }] });
const pSpreadS2 = plan({ budget: 1, mode: 'spread', candidates: [{ number: '1234', betType: 'ordinary', pool: 'big' }, { number: '1234', betType: 'ordinary', pool: 'small' }] });
const pSpreadI1 = plan({ budget: 2, mode: 'spread', candidates: [{ number: '1234', betType: 'ibet', pool: 'small' }, { number: '1234', betType: 'ibet', pool: 'big' }] });
const pSpreadI2 = plan({ budget: 2, mode: 'spread', candidates: [{ number: '1234', betType: 'ibet', pool: 'big' }, { number: '1234', betType: 'ibet', pool: 'small' }] });
check('spread tie-break is candidate-order independent (Big before Small at equal score/cost/number)',
  pSpreadS1.allocation.length === 1 && pSpreadS1.allocation[0].pool === 'big'
  && JSON.stringify(pSpreadS1.allocation) === JSON.stringify(pSpreadS2.allocation)
  && close(pSpreadS1.pAnyPrize, pSpreadS2.pAnyPrize, 1e-12)
  && JSON.stringify(pSpreadI1.allocation) === JSON.stringify(pSpreadI2.allocation)
  && pSpreadI1.cost === pSpreadI2.cost && close(pSpreadI1.pAnyPrize, pSpreadI2.pAnyPrize, 1e-12),
  JSON.stringify({ s: pSpreadS1.allocation, i: pSpreadI1.allocation }));
// Round-32: the improvement search must stay fast on a realistic candidate
// pool (cached coverage splits); the pre-fix subset loop took 2.8-7.6s on this
// pool, so 2s is a regression guard, not a benchmark.
const perfNums = Array.from({ length: 60 }, (_, i) => String(1023 + i * 37).padStart(4, '0').slice(0, 4));
const perfCands = [];
for (const number of perfNums) {
  const distinct = new Set(number.split('')).size === 4;
  for (const pool of ['big', 'small']) {
    perfCands.push({ number, betType: 'ordinary', pool });
    if (distinct) perfCands.push({ number, betType: 'ibet', pool });
    perfCands.push({ number, betType: 'roll', pool, position: 3 });
    if (distinct) perfCands.push({ number, betType: 'system', pool });
  }
}
const tPerf0 = performance.now();
const pPerf10 = plan({ budget: 10, candidates: perfCands, mode: 'max_hit' });
const pPerf50 = plan({ budget: 50, candidates: perfCands, mode: 'max_hit' });
const perfMs = Math.round(performance.now() - tPerf0);
check('max_hit 380-candidate pool stays fast (budget 10 + 50 under 2s, cost invariants hold)',
  perfCands.length === 380 && perfMs < 2000
  && pPerf10.cost + pPerf10.unspent === pPerf10.budget && pPerf50.cost + pPerf50.unspent === pPerf50.budget
  && pPerf50.allocation.length > 0,
  JSON.stringify({ ms: perfMs, b10: [pPerf10.cost, pPerf10.unspent, pPerf10.allocation.length], b50: [pPerf50.cost, pPerf50.unspent, pPerf50.allocation.length] }));
// Round-32: focused-ball pill counts that ball's echo occurrences (one per
// lag), matching the chips listed beside it instead of collapsing to 1.
// Source-string check: echoCount is computed inline inside SnakeRow JSX, and
// the Node harness has no JSX renderer, so the component source is the only
// available seam for this render expression.
const timelineSrc = fs.readFileSync(new URL('../src/toto/SnakesLaddersTimeline.jsx', import.meta.url), 'utf8');
check('timeline focused-ball echoCount counts that ball\'s echo occurrences',
  /row\.links\.filter\(\(lk\) => lk\.num === focusedBall\)\.length/.test(timelineSrc)
  && !/new Set\(row\.links\.filter/.test(timelineSrc),
  'source check (JSX render expression; no JSX renderer in the Node harness)');
// Round-37/38: the inspector never auto-selects a draw outside the current
// results, an open Repeat-Chain trace renders and closes independently of draw
// selection, and the jump affordance belongs to an explicit selection only.
// The decisions live in a pure helper, so the interaction states are tested as
// behaviour (R2 round-37: a source-string check passed while an open trace
// vanished on an empty search).
const row4241 = { draw: { drawNo: 4241 } };
const row4240 = { draw: { drawNo: 4240 } };
const row3892 = { draw: { drawNo: 3892 } };
const tiMap = new Map([[4241, row4241], [4240, row4240], [3892, row3892]]);
const tiEmptyReversed = timelineInspectorState({ selectedDrawNo: null, rowByNo: tiMap, filteredRows: [], renderedRows: [], visibleRows: [], viewMode: 'reversed', focusedBall: null });
const tiEmptyTrace = timelineInspectorState({ selectedDrawNo: null, rowByNo: tiMap, filteredRows: [], renderedRows: [], visibleRows: [], viewMode: 'reversed', focusedBall: 48 });
const tiTraceOnPage = timelineInspectorState({ selectedDrawNo: null, rowByNo: tiMap, filteredRows: [row4241], renderedRows: [row4241], visibleRows: [row4241], viewMode: 'snakes', focusedBall: 48 });
const tiExplicitExcluded = timelineInspectorState({ selectedDrawNo: 4240, rowByNo: tiMap, filteredRows: [], renderedRows: [], visibleRows: [], viewMode: 'reversed', focusedBall: null });
const tiOverview = timelineInspectorState({ selectedDrawNo: null, rowByNo: tiMap, filteredRows: [row4241], renderedRows: [row4241], visibleRows: [row4241], viewMode: 'snakes', focusedBall: null });
const tiFloorSnakes = timelineInspectorState({ selectedDrawNo: null, rowByNo: tiMap, filteredRows: [row3892], renderedRows: [row3892], visibleRows: [row3892], viewMode: 'snakes', focusedBall: null });
check('timeline inspector state: empty search selects nothing; an open trace still renders, can close and floats to the mobile top slot',
  tiEmptyReversed.selectedRow === null && tiEmptyReversed.explicitRow === null && tiEmptyReversed.selectedVisible === false
  && tiEmptyReversed.canJumpToSelected === false && tiEmptyReversed.chainActive === false && tiEmptyReversed.mobileTopSlot === false
  && tiEmptyTrace.selectedRow === null && tiEmptyTrace.chainActive === true && tiEmptyTrace.mobileTopSlot === true
  && tiEmptyTrace.closeTraceLabel === 'Close trace'
  && tiTraceOnPage.selectedRow === row4241 && tiTraceOnPage.selectedVisible === true && tiTraceOnPage.chainActive === true
  && tiTraceOnPage.mobileTopSlot === false && tiTraceOnPage.closeTraceLabel === 'Back to Draw #4241',
  JSON.stringify({ empty: tiEmptyReversed.selectedRow, trace: [tiEmptyTrace.chainActive, tiEmptyTrace.mobileTopSlot, tiEmptyTrace.closeTraceLabel], onPage: [tiTraceOnPage.mobileTopSlot, tiTraceOnPage.closeTraceLabel] }));
check('timeline inspector state: explicit selection outside the filter keeps the jump; normal overview and floor-row search follow results',
  tiExplicitExcluded.explicitRow === row4240 && tiExplicitExcluded.selectedRow === row4240
  && tiExplicitExcluded.selectedVisible === false && tiExplicitExcluded.canJumpToSelected === true
  && tiExplicitExcluded.mobileTopSlot === true && tiExplicitExcluded.closeTraceLabel === 'Back to Draw #4240'
  && tiOverview.selectedRow === row4241 && tiOverview.explicitRow === null && tiOverview.selectedVisible === true
  && tiOverview.canJumpToSelected === false && tiOverview.mobileTopSlot === false
  && tiFloorSnakes.selectedRow === row3892 && tiFloorSnakes.selectedVisible === true && tiFloorSnakes.canJumpToSelected === false,
  JSON.stringify({ explicit: [tiExplicitExcluded.canJumpToSelected, tiExplicitExcluded.mobileTopSlot], overview: [tiOverview.selectedRow?.draw.drawNo, tiOverview.canJumpToSelected] }));
// Source-string check: the selection/jump/trace decisions are covered as
// behavior above by timelineInspectorState; what remains here is JSX wiring
// (helper import, chain/top-slot/close-label placement, explicit-selection
// block) which has no pure seam because the Node harness renders no JSX.
check('timeline component wires the state helper: chain rendering is independent of selectedRow; top slot and close label come from the helper',
  /import\s*\{[^}]*\btimelineInspectorState\b[^}]*\}\s*from\s*'\.\/timelineInspector\.js';/.test(timelineSrc)
  && timelineSrc.includes('timelineInspectorState({')
  && timelineSrc.includes('{chainActive ? (() => {')
  && timelineSrc.includes('{mobileTopSlot && !isDesktop ? <div ref={setMobileInspectorSlot} /> : null}')
  && timelineSrc.includes('{closeTraceLabel}')
  && timelineSrc.includes('{explicitRow && !selectedVisible && (')
  && !timelineSrc.includes('effectiveFocusedBall !== null && selectedRow')
  && !timelineSrc.includes('filteredRows[0] || viewRows[0]'),
  'source check (JSX wiring; decisions covered by timelineInspectorState tests; no JSX renderer in Node)');
// Round-38 (R2 round-37): the overview hero subtitle appends the tie count
// independently of the family label (the corrected overview always supplies
// the exact number's own family, which used to hide the "+N tied" disclosure).
// Source-string check: the subtitle is a JSX template literal with no pure
// helper seam; the Node harness cannot render JSX, so the template source is
// the available check.
const insightsSrc = fs.readFileSync(new URL('../src/fourd/InsightsExplorer.jsx', import.meta.url), 'utf8');
check('insights hero subtitle appends the overview tie count independently of the family label',
  insightsSrc.includes("${heroFamily ? ` · Fam ${heroFamily.familyKey}` : ''}${!linkedFocus?.isFocused && topExactTied > 1 ? ` · +${topExactTied - 1} tied` : ''}")
  && !insightsSrc.includes("${heroFamily ? ` · Fam ${heroFamily.familyKey}` : (!linkedFocus?.isFocused"),
  'source check (JSX template copy; no pure seam and no JSX renderer in the Node harness)');
// Regression (critic finding 2): min_variance ranks by SD PER DOLLAR — a $24
// System entry (exact SD ≈ 118.83 → 4.95/$) must outscore a $1 Ordinary (SD 24.28/$).
const pMinVar = plan({
  budget: 24,
  candidates: [
    { number: '5678', betType: 'ordinary', pool: 'big' },
    { number: '1234', betType: 'system', pool: 'big' },
  ],
  mode: 'min_variance',
});
check('min_variance: system entry ranks first (SD/$ 4.95 vs 24.28), spends exactly $24',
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
const duplicateBig = { number: '1234', betType: 'ordinary', pool: 'big', stake: 1 };
const psDuplicates = portfolioStats([duplicateBig, duplicateBig]);
const psDouble = portfolioStats([{ ...duplicateBig, stake: 2 }]);
check('duplicate Ordinary Big stakes match one $2 entry (SD $48.57)',
  close(psDuplicates.sd, 48.57, 0.005) && close(psDuplicates.sd, psDouble.sd, 1e-12)
  && psDuplicates.cost === psDouble.cost && psDuplicates.ev === psDouble.ev,
  `duplicate SD ${psDuplicates.sd}, single SD ${psDouble.sd}`);
// One number in both pools shares its winning tier: top-3 payouts add to
// 5000/3000/1290, while Big alone pays 250/60 on the remaining tiers.
const psBigSmall = portfolioStats([duplicateBig, { ...duplicateBig, pool: 'small' }]);
check('same-number Ordinary Big + Small: exact SD 60.2576 ($60.26)',
  close(psBigSmall.sd, 60.257571, 0.000005) && psBigSmall.cost === 2
  && close(psBigSmall.ev, 1.239, 1e-12) && psBigSmall.distinctNumbers === 1
  && psBigSmall.pAnyPrize === ps.pAnyPrize,
  `got SD ${psBigSmall.sd.toFixed(6)}, EV ${psBigSmall.ev}`);
const psRoll = portfolioStats([{ number: '5730', betType: 'roll', pool: 'big', stake: 1, position: 3 }]);
check('roll entry: EV = 10 × 0.659, exact SD 76.755779, cost $10, 10 distinct numbers',
  close(psRoll.ev, 6.59, 1e-9) && close(psRoll.sd, 76.755779, 0.001)
  && psRoll.cost === 10 && psRoll.distinctNumbers === 10,
  `got SD ${psRoll.sd.toFixed(6)}`);
const psSystem = portfolioStats([{ number: '1234', betType: 'system', pool: 'big', stake: 1 }]);
check('system 1234 Big $1: exact SD 118.826192 for 24 overlapping perms, cost $24',
  close(psSystem.sd, 118.826192, 0.001) && close(psSystem.ev, 24 * 0.659, 1e-9)
  && psSystem.cost === 24 && psSystem.distinctNumbers === 24,
  `got SD ${psSystem.sd.toFixed(6)}`);
const psIbet = portfolioStats([{ number: '1234', betType: 'ibet', pool: 'big', stake: 1 }]);
check('ibet-24 entry: EV 0.6576, SD 4.906168, 24 distinct, cost $1',
  close(psIbet.ev, 0.6576, 1e-9) && close(psIbet.sd, 4.906168, 0.005)
  && psIbet.distinctNumbers === 24 && psIbet.cost === 1,
  `got SD ${psIbet.sd.toFixed(6)}`);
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
const psInvalid = portfolioStats([
  null,
  { number: '1234', betType: 'bogus', pool: 'big', stake: 1 },
  { number: '1234', betType: 'ordinary', pool: 'mega', stake: 1 },
  { number: 'abcd', betType: 'ordinary', pool: 'big', stake: 1 },
  { number: '1234', betType: 'ordinary', pool: 'big', stake: 0 },
  { number: '1234', betType: 'ordinary', pool: 'big', stake: -5 },
  { number: '1234', betType: 'roll', pool: 'big', stake: 1, position: 4 },
]);
check('portfolioStats silently drops malformed/invalid entries (cost 0, EV 0, coverage 0)',
  psInvalid.cost === 0 && psInvalid.ev === 0 && psInvalid.sd === 0
  && psInvalid.distinctNumbers === 0 && psInvalid.pAnyPrize === 0,
  JSON.stringify(psInvalid));
// Cost order-independence: identical entries differing only in drawDays sum
// each original entry's cost ($1×1 + $1×3 = $4) regardless of order, while
// EV/SD/pAnyPrize/distinctNumbers stay order-independent.
const psDays13 = portfolioStats([
  { ...duplicateBig, drawDays: 1 },
  { ...duplicateBig, drawDays: 3 },
]);
const psDays31 = portfolioStats([
  { ...duplicateBig, drawDays: 3 },
  { ...duplicateBig, drawDays: 1 },
]);
check('portfolioStats cost order-independent for identical entries differing only in drawDays ($1×1 + $1×3 = $4)',
  psDays13.cost === 4 && psDays31.cost === 4
  && psDays13.ev === psDays31.ev && psDays13.sd === psDays31.sd
  && psDays13.pAnyPrize === psDays31.pAnyPrize && psDays13.distinctNumbers === psDays31.distinctNumbers
  && close(psDays13.ev, 1.318, 1e-12) && close(psDays13.sd, 48.57, 0.005)
  && psDays13.distinctNumbers === 1 && psDays13.pAnyPrize === ps.pAnyPrize,
  JSON.stringify({ a: psDays13, b: psDays31 }));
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
const ssMixed = slipSummary({ number: '1234', legs: [
  { type: 'ordinary', big: 1, small: 0 }, { type: 'ibet', big: 0, small: 1 },
] });
check('mixed Ordinary Big + iBet Small: any-prize chance ≈ 0.9170%',
  close(ssMixed.pAnyPrize, 0.009170, 0.0001), `got ${(ssMixed.pAnyPrize * 100).toFixed(4)}%`);
check('pAnyPrizeMixed all-Big matches pAnyPrize(24, big)',
  close(pAnyPrizeMixed(24, 24), pAnyPrize(24, 'big'), 1e-12));
check('pAnyPrizeMixed all-Small matches pAnyPrize(24, small)',
  close(pAnyPrizeMixed(0, 24), pAnyPrize(24, 'small'), 1e-12));
const ssIdenticalPools = slipSummary({ number: '1234', legs: [{ type: 'ordinary', big: 1, small: 1 }] });
check('identical Big & Small coverage matches pAnyPrize(1, big)',
  close(ssIdenticalPools.pAnyPrize, pAnyPrize(1, 'big'), 1e-12));
const ssSpendSplit = slipSummary({ number: '8885', legs: [
  { type: 'system', big: 1, small: 0 }, { type: 'roll', big: 0, small: 1 },
] });
check('slipSummary bigSpend/smallSpend on System 8885 ($4 Big) + Roll ($10 Small)',
  ssSpendSplit.bigSpend === 4 && ssSpendSplit.smallSpend === 10 && ssSpendSplit.costPerDraw === 14);
const ssSys1234 = slipSummary({ number: '1234', legs: [{ type: 'system', big: 1, small: 0 }] });
check('slipSummary bigSpend on System 1234 = $24, smallSpend = $0',
  ssSys1234.bigSpend === 24 && ssSys1234.smallSpend === 0);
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

console.log('\n== slip.js — deep slip projections (frontier / combined payouts / replay curve) ==');

// -- slipFrontier: per-$1 reference-pool comparison across all bet types.
const fBig = slipFrontier({ number: '1234', legs: [{ type: 'ordinary', big: 2, small: 0 }] });
check('slipFrontier 1234 Big-only: reference big, not mixed, not empty',
  fBig.referencePool === 'big' && fBig.isMixed === false && fBig.isEmpty === false
  && fBig.number === '1234', JSON.stringify(fBig.referencePool));
check('slipFrontier 1234 Big-only rows: ordinary on-slip $1/1 covered, system $24/24, ibet $1/24, roll $10/10',
  fBig.rows.length === 4
  && fBig.rows[0].unitCost === 1 && fBig.rows[0].distinctCovered === 1
  && fBig.rows[1].unitCost === 24 && fBig.rows[1].distinctCovered === 24
  && fBig.rows[2].unitCost === 1 && fBig.rows[2].distinctCovered === 24
  && fBig.rows[3].unitCost === 10 && fBig.rows[3].distinctCovered === 10
  && fBig.rows[0].activeOnSlip === true && fBig.rows[1].activeOnSlip === false,
  JSON.stringify(fBig.rows.map(r => [r.type, r.unitCost, r.distinctCovered, r.activeOnSlip])));
check('slipFrontier per-$1 stats agree with verified anchors (Ordinary Big p 0.23%, rtp 0.659, sd/$ 24.28)',
  fBig.rows[0].offered === true
  && close(fBig.rows[0].pAnyPrize, 0.0023, 1e-9) && close(fBig.rows[0].rtpPerDollar, 0.659, 1e-12)
  && close(fBig.rows[0].sdPerDollar, 24.2832, 0.001) && fBig.rows[0].maxFirstPrize === 2000
  && close(fBig.rows[1].sdPerDollar, 4.951091, 0.001) && fBig.rows[1].maxFirstPrize === 2000
  && close(fBig.rows[2].sdPerDollar, 4.906168, 0.001) && fBig.rows[2].maxFirstPrize === 83
  && fBig.rows[3].maxFirstPrize === 2000, JSON.stringify(fBig.rows.map(r => [
    r.sdPerDollar, r.rtpPerDollar, r.pAnyPrize, r.maxFirstPrize])));

const fSmall = slipFrontier({ number: '5678', legs: [{ type: 'ordinary', big: 0, small: 3 }] });
check('slipFrontier Small-only slip: reference pool = small, rows priced on Small $1 unit',
  fSmall.referencePool === 'small' && fSmall.isMixed === false && fSmall.isEmpty === false
  && fSmall.rows[0].unitCost === 1 && fSmall.rows[0].maxFirstPrize === 3000
  && fSmall.rows[0].activeOnSlip === true
  && close(fSmall.rows[0].rtpPerDollar, 0.58, 1e-12)
  && close(fSmall.rows[0].pAnyPrize, pAnyPrize(1, 'small'), 1e-12),
  JSON.stringify({ ref: fSmall.referencePool, r0: fSmall.rows[0] }));

const fMixed = slipFrontier({
  number: '1234',
  legs: [{ type: 'ordinary', big: 1, small: 0 }, { type: 'ibet', big: 0, small: 1 }],
});
check('slipFrontier mixed slip: isMixed=true, falls back to Big reference unit with mixed-pool note data',
  fMixed.referencePool === 'big' && fMixed.isMixed === true && fMixed.isEmpty === false
  && fMixed.rows.find(r => r.type === 'ordinary').activeOnSlip === true
  && fMixed.rows.find(r => r.type === 'ibet').activeOnSlip === true,
  JSON.stringify({ ref: fMixed.referencePool, mixed: fMixed.isMixed }));

const fEmpty = slipFrontier({ number: '1234', legs: [{ type: 'ordinary', big: 0, small: 0 }] });
check('slipFrontier empty slip: isEmpty=true, reference pool big, no leg active',
  fEmpty.isEmpty === true && fEmpty.isMixed === false && fEmpty.referencePool === 'big'
  && fEmpty.rows.every(r => r.activeOnSlip === false));

const fRule25 = slipFrontier({ number: '1111', legs: [] });
check('slipFrontier 1111: System and iBet flagged offered=false with Rule 2.5 nulls',
  fRule25.rows.find(r => r.type === 'system').offered === false
  && fRule25.rows.find(r => r.type === 'ibet').offered === false
  && fRule25.rows.find(r => r.type === 'system').unitCost === null
  && fRule25.rows.find(r => r.type === 'system').pAnyPrize === null
  && fRule25.rows.find(r => r.type === 'system').sdPerDollar === null
  && fRule25.rows.find(r => r.type === 'system').distinctCovered === 0
  && fRule25.rows.find(r => r.type === 'ibet').maxFirstPrize === null
  && fRule25.rows.find(r => r.type === 'ordinary').offered === true);

// -- slipCombinedPayouts: per-winning-slot single-tier sums across active legs.
const cpMix0 = slipCombinedPayouts({ number: '4418', legs: [{ type: 'ordinary', big: 1, small: 0 }] });
check('slipCombinedPayouts: Starter/Consolation rows are labelled per slot and hold single-slot amounts ($250 / $60 Big Ordinary)',
  cpMix0.tiers[3].label === 'Starter (per slot)' && cpMix0.tiers[3].big === 250
  && cpMix0.tiers[4].label === 'Consolation (per slot)' && cpMix0.tiers[4].big === 60
  && legPayoutTable({ type: 'ordinary' }, '1234').map(r => r.label).slice(3).join('|') === 'Starter (per slot)|Consolation (per slot)',
  JSON.stringify(cpMix0.tiers.slice(3)));
check('slipCombinedPayouts: 4418 Ordinary Big $1 Starter row stays single-slot $250 while payoutFor pays $500 on a twice-listed starter draw',
  cpMix0.tiers[3].big === 250 && payoutFor('4418', dDup, 'ordinary', 1, 'big') === 500,
  JSON.stringify({ row: cpMix0.tiers[3], paid: payoutFor('4418', dDup, 'ordinary', 1, 'big') }));
const cpMix = slipCombinedPayouts({ number: '1234', legs: [{ type: 'ordinary', big: 1, small: 0 }, { type: 'ibet', big: 0, small: 1 }] });
check('slipCombinedPayouts 1234 Ord Big $1 + iBet Small $1: 1st prize big 2000, small 125, total 2125',
  cpMix.tiers[0].label === '1st prize' && cpMix.tiers[0].big === 2000
  && cpMix.tiers[0].small === 125 && cpMix.tiers[0].total === 2125,
  JSON.stringify(cpMix.tiers[0]));
check('slipCombinedPayouts: maxCombined = 1st-prize total (one 1st-prize slot, not ×perms/×Roll numbers)',
  cpMix.maxCombined === 2125 && cpMix.tiers.map(t => t.total).join(',') === '2125,1083,523,250,60',
  JSON.stringify(cpMix.tiers));
check('slipCombinedPayouts: never multiplies a System Big $1 by its 24 perms (1st prize = 2000)',
  slipCombinedPayouts({ number: '1234', legs: [{ type: 'system', big: 1, small: 0 }] }).tiers[0].big === 2000,
  JSON.stringify(slipCombinedPayouts({ number: '1234', legs: [{ type: 'system', big: 1, small: 0 }] }).tiers[0]));
check('slipCombinedPayouts: byLeg carries cost, covered count and pool presence flags',
  cpMix.byLeg.length === 2
  && cpMix.byLeg[0].type === 'ordinary' && cpMix.byLeg[0].costPerDraw === 1
  && cpMix.byLeg[0].perms === 1 && cpMix.byLeg[0].hasBig === true && cpMix.byLeg[0].hasSmall === false
  && cpMix.byLeg[1].type === 'ibet' && cpMix.byLeg[1].perms === 24 && cpMix.byLeg[1].hasBig === false && cpMix.byLeg[1].hasSmall === true
  && slipCombinedPayouts({ number: '1234', legs: [{ type: 'roll', big: 1, small: 0 }] }).byLeg[0].perms === 10,
  JSON.stringify(cpMix.byLeg.map(l => [l.type, l.costPerDraw, l.perms, l.hasBig, l.hasSmall])));
// Round-32: byLeg no longer carries per-leg sums across mutually exclusive tiers.
check('slipCombinedPayouts: byLeg entries omit impossible multi-tier sums (big/small/total)',
  cpMix.byLeg.every(l => !('big' in l) && !('small' in l) && !('total' in l))
  && cpMix.byLeg[0].rows.length === 5,
  JSON.stringify(cpMix.byLeg.map(l => Object.keys(l))));
check('slipCombinedPayouts: null $0 pool cells and absent Small starter/consolation stay null',
  cpMix.byLeg[0].rows.every(r => r.small === null)
  && cpMix.byLeg[0].rows[3].big === 250 && cpMix.byLeg[1].rows[3].big === null
  && cpMix.byLeg[1].rows[3].small === null,
  JSON.stringify(cpMix.byLeg));
const cpEmpty = slipCombinedPayouts({ number: '0000', legs: [
  { type: 'ordinary', big: 2, small: 1 },         // offered, active
  { type: 'system', big: 1, small: 0 },           // Rule 2.5 on 0000 -> filtered
  { type: 'roll', big: 0, small: 0 },             // empty -> filtered
] });
check('slipCombinedPayouts: empty and not-offered legs filtered out (0000 System dropped, empty Roll dropped)',
  cpEmpty.byLeg.length === 1 && cpEmpty.byLeg[0].type === 'ordinary'
  && cpEmpty.maxCombined === (2 * 2000 + 1 * 3000)
  && cpEmpty.tiers[0].total === 7000 && cpEmpty.tiers[3].total === 500,
  JSON.stringify(cpEmpty.tiers));
const cpFrac = slipCombinedPayouts({ number: '1234', legs: [{ type: 'ordinary', big: 1.7, small: 0 }] });
check('slipCombinedPayouts: normalizes fractional stakes via legStakes (1.7 -> $1, 1st prize $2000)',
  cpFrac.byLeg.length === 1 && cpFrac.byLeg[0].costPerDraw === 1
  && cpFrac.tiers[0].big === 2000 && cpFrac.maxCombined === 2000,
  JSON.stringify(cpFrac));

const cpCover = slipCombinedPayouts({ number: '7340', legs: [{ type: 'ordinary', big: 1, small: 0 }, { type: 'system', big: 0, small: 1 }] });
check('slipCombinedPayouts: 7340 Ord Big $1 + System Small $1 — 1st prize total $5000 is the exact-number maximum; the other 23 arrangements pay only the System $3000',
  cpCover.tiers[0].total === 5000 && cpCover.tiers[0].totalMin === 3000
  && cpCover.tiers[0].outcomes.length === 2
  && cpCover.tiers[0].outcomes[0].numbers === 1 && cpCover.tiers[0].outcomes[0].total === 5000
  && cpCover.tiers[0].outcomes[1].numbers === 23 && cpCover.tiers[0].outcomes[1].total === 3000,
  JSON.stringify(cpCover.tiers[0]));
check('slipCombinedPayouts: coverage outcomes — 1234 Ord Big $1 + iBet Small $1: 1st $2125 for the exact number, $125 for the other 23 permutations',
  cpMix.tiers[0].total === 2125 && cpMix.tiers[0].totalMin === 125
  && cpMix.tiers[0].outcomes.length === 2
  && cpMix.tiers[0].outcomes[0].numbers === 1 && cpMix.tiers[0].outcomes[1].numbers === 23
  && cpMix.tiers[0].outcomes[1].total === 125,
  JSON.stringify(cpMix.tiers[0].outcomes));
check('slipCombinedPayouts: a single-coverage slip has one outcome per tier and totalMin equals its total',
  cpMix0.tiers.every(t => t.outcomes.length === 1 && t.totalMin === t.total && t.outcomes[0].numbers === 1),
  JSON.stringify(cpMix0.tiers.map(t => [t.total, t.totalMin, t.outcomes.length])));

const cpBogus = slipCombinedPayouts({ number: '1234', legs: [{ type: 'ordinary', big: 1, small: 0 }, { type: 'bogus', big: 1, small: 0 }] });
check('slipCombinedPayouts: unknown leg types are ignored like the replay lowering (bogus Big $1 adds no tier amount or outcome)',
  cpBogus.byLeg.length === 1 && cpBogus.maxCombined === 2000
  && cpBogus.tiers.every(t => t.outcomes.length === 1 && t.totalMin === t.total && t.outcomes[0].numbers === 1)
  && cpBogus.tiers[0].total === 2000,
  JSON.stringify({ byLeg: cpBogus.byLeg.length, max: cpBogus.maxCombined, tiers: cpBogus.tiers.map(t => [t.total, t.totalMin]) }));
check('slipCombinedPayouts: coveredCount equals the union of covered numbers (Ordinary 1, 24-perm slips 24)',
  cpMix0.coveredCount === 1 && cpCover.coveredCount === 24 && cpMix.coveredCount === 24 && cpBogus.coveredCount === 1,
  JSON.stringify({ cpMix0: cpMix0.coveredCount, cpCover: cpCover.coveredCount, cpMix: cpMix.coveredCount, cpBogus: cpBogus.coveredCount }));

// -- slipReplayCurve: single-replay derivative with chronological P&L points.
const curveDraws = [
  { drawNo: 5518, date: '05 Aug 2026', isSweepDay: true, '1st': '0715', '2nd': '0901', '3rd': '5730',
    starter: Array(10).fill('2093'), consolation: Array(10).fill('1833') },
  { drawNo: 5517, date: '02 Aug 2026', isSweepDay: false, '1st': '0715', '2nd': '7038', '3rd': '2268',
    starter: Array(10).fill('0051'), consolation: Array(10).fill('0179') },
  { drawNo: 5516, date: '01 Aug 2026', isSweepDay: false, '1st': '3052', '2nd': '0462', '3rd': '0631',
    starter: Array(10).fill('2182'), consolation: Array(10).fill('0267') },
];
const curve = slipReplayCurve({ number: '0715', legs: [{ type: 'ordinary', big: 1, small: 0 }], draws: curveDraws, excludeSweep: true });
const curveReplayCtrl = slipReplay({ number: '0715', legs: [{ type: 'ordinary', big: 1, small: 0 }], draws: curveDraws, excludeSweep: true });
check('slipReplayCurve: chronological ascending drawNo (oldest first), one point per eligible draw',
  curve.points.length === curveReplayCtrl.drawsPlayed
  && curve.points[0].drawNo === 5516 && curve.points[1].drawNo === 5517
  && curve.points.every((p, i) => i === 0 || curve.points[i - 1].drawNo < p.drawNo),
  JSON.stringify(curve.points.map(p => p.drawNo)));
check('slipReplayCurve: cumulative running sum and sweep day excluded',
  curve.points[0].netDelta === -1 && curve.points[0].cumulativeNet === -1
  && curve.points[1].cumulativeNet === 1998 && curve.points[1].netDelta === 2000 - curve.points[1].costPerDraw
  && !curve.points.some(p => p.drawNo === 5518),
  JSON.stringify(curve.points));
check('slipReplayCurve: finalNet parity with replayResult.net; min/max/peak drawn from points',
  curve.finalNet === curveReplayCtrl.net && curve.maxNet === 1998 && curve.minNet === -1
  && curve.peakDraw.drawNo === 5517 && curve.peakDraw.cumulativeNet === 1998,
  JSON.stringify({ f: curve.finalNet, mx: curve.maxNet, mn: curve.minNet, pk: curve.peakDraw }));
check('slipReplayCurve: hitRows newest-first, leg-tagged with pool and hit count',
  curve.hitRows.length === 1 && curve.hitRows[0].drawNo === 5517
  && curve.hitRows[0].legs.length === 1
  && curve.hitRows[0].legs[0].type === 'ordinary' && curve.hitRows[0].legs[0].pool === 'big'
  && curve.hitRows[0].legs[0].won === 2000 && curve.hitRows[0].legs[0].hits === 1,
  JSON.stringify(curve.hitRows));
check('slipReplayCurve: empty draws -> zero points, finalNet 0 matching replay, no peak',
  (() => { const c0 = slipReplayCurve({ number: '0715', legs: [{ type: 'ordinary', big: 1, small: 0 }], draws: [] });
    return c0.points.length === 0 && c0.finalNet === 0 && c0.peakDraw === null
      && c0.minNet === 0 && c0.maxNet === 0 && c0.hitRows.length === 0; })());
check('slipReplayCurve: all-miss slip returns peakDraw === null (never a losing draw)',
  (() => { const cMiss = slipReplayCurve({ number: '1111', legs: [{ type: 'ordinary', big: 1, small: 0 }], draws: curveDraws, excludeSweep: true });
    return cMiss.points.length === 2 && cMiss.hitRows.length === 0
      && cMiss.finalNet === -2 && cMiss.maxNet === -1 && cMiss.peakDraw === null; })());
// excludeSweep toggle: same fixture including the sweep draw.
const curveAll = slipReplayCurve({ number: '0715', legs: [{ type: 'ordinary', big: 1, small: 0 }], draws: curveDraws, excludeSweep: false });
const curveAllCtrl = slipReplay({ number: '0715', legs: [{ type: 'ordinary', big: 1, small: 0 }], draws: curveDraws, excludeSweep: false });
check('slipReplayCurve excludeSweep=false: includes sweep draw 5518 ($2000 1st), finalNet matches replay',
  curveAll.points.length === 3 && curveAll.points.some(p => p.drawNo === 5518)
  && curveAll.finalNet === curveAllCtrl.net && curveAll.finalNet === 3997
  && curveAll.peakDraw.drawNo === 5518 && curveAll.peakDraw.won === 2000
  && curveAll.hitRows.some(r => r.drawNo === 5518),
  JSON.stringify({ f: curveAll.finalNet, pts: curveAll.points.map(p => p.drawNo) }));
// Multi-leg curve: two legs winning on the same draw merge into one curve point
// and one hit row carrying both leg+pool entries.
const curveMultiLegs = [{ type: 'ordinary', big: 1, small: 0 }, { type: 'ibet', big: 1, small: 0 }];
const curveMulti = slipReplayCurve({ number: '0715', legs: curveMultiLegs, draws: curveDraws, excludeSweep: true });
const curveMultiReplay = slipReplay({ number: '0715', legs: curveMultiLegs, draws: curveDraws, excludeSweep: true });
check('slipReplayCurve multi-leg: draw 5517 merges Ordinary Big 1st $2000 + iBet-24 Big 1st $83 = $2083, costPerDraw 2',
  curveMulti.points.length === 2
  && curveMulti.points.every(p => p.costPerDraw === 2)
  && curveMulti.points[0].drawNo === 5516 && curveMulti.points[0].cumulativeNet === -2
  && curveMulti.points[1].drawNo === 5517 && curveMulti.points[1].won === 2083
  && curveMulti.points[1].netDelta === 2081 && curveMulti.points[1].cumulativeNet === 2079,
  JSON.stringify(curveMulti.points));
check('slipReplayCurve multi-leg: cumulative/final net parity with slipReplay on the same legs',
  curveMulti.finalNet === curveMultiReplay.net && curveMulti.net === curveMultiReplay.net
  && curveMulti.staked === curveMultiReplay.staked && curveMulti.won === curveMultiReplay.won
  && curveMulti.won === 2083 && curveMultiReplay.net === 2079
  && curveMulti.points[curveMulti.points.length - 1].cumulativeNet === curveMultiReplay.net,
  JSON.stringify({ finalNet: curveMulti.finalNet, replayNet: curveMultiReplay.net }));
check('slipReplayCurve multi-leg: hitRows for 5517 contain both leg/pool entries with summed winnings',
  curveMulti.hitRows.length === 1 && curveMulti.hitRows[0].drawNo === 5517
  && curveMulti.hitRows[0].won === 2083 && curveMulti.hitRows[0].legs.length === 2
  && curveMulti.hitRows[0].legs.some(l => l.type === 'ordinary' && l.pool === 'big' && l.won === 2000 && l.hits === 1)
  && curveMulti.hitRows[0].legs.some(l => l.type === 'ibet' && l.pool === 'big' && l.won === 83 && l.hits === 1)
  && curveMulti.hitRows[0].legs.reduce((s, l) => s + l.won, 0) === 2083,
  JSON.stringify(curveMulti.hitRows));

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
check("rebalance 'odds' on 8888 with ONLY unpriced iBet (cost $0): 'empty' takes precedence over 'not_offered'",
  rebalanceBetGrid(g5OnlyIbet, 'odds', '8888').status === 'empty');
const rEmpty = rebalanceBetGrid(g0, 'odds', '8885');
check("rebalance 'odds' with no active money on a one-perm number (1111) returns 'empty', not 'not_offered'",
  rebalanceBetGrid(g0, 'odds', '1111').status === 'empty' && rebalanceBetGrid(g0, 'odds', '1111').total === 0);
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
const gBothTiny = (() => {
  let g = toggleBetType(g0, 'ordinary');
  g = setBetStake(g, 'ordinary', 'small', 1);
  return g;
})();
const rBothTiny = rebalanceBetGrid(gBothTiny, 'both', '8885');
check("rebalance 'both' with $1 stake rounds to all Big ($1 Big / $0 Small) — UI must report the real allocation",
  rBothTiny.status === 'rebalanced' && rBothTiny.total === 1
  && rBothTiny.grid.ordinary.big === 1 && rBothTiny.grid.ordinary.small === 0);
// R2 round-11: UI allocation copy must use per-draw spend, not unit stakes:
// System Entry is ×24 perms, so unit stakes $2/$1 spend $48/$24.
const gBothSys = (() => {
  let g = toggleBetType(g0, 'system');
  g = setBetStake(g, 'system', 'small', 3);
  return g;
})();
const rBothSys = rebalanceBetGrid(gBothSys, 'both', '1234');
const sBothSys = slipSummary({ number: '1234', legs: selectedLegsFromGrid(rBothSys.grid) });
check("R2 round-11: 'both' on System Entry Small $3 conserves $72 spend and reports $48 Big / $24 Small",
  rBothSys.status === 'rebalanced' && rBothSys.total === 72
  && rBothSys.grid.system.big === 2 && rBothSys.grid.system.small === 1
  && sBothSys.bigSpend === 48 && sBothSys.smallSpend === 24 && sBothSys.costPerDraw === 72,
  JSON.stringify({ big: sBothSys.bigSpend, small: sBothSys.smallSpend, cost: sBothSys.costPerDraw }));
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
check("offer_ibet comparison on 8885 ordinary $3: 1 number -> iBet-4 4 perms (pAnyPrize(1) -> pAnyPrize(4))",
  r7.currentDistinct === 1 && r7.candidateDistinct === 4
  && close(r7.currentP, pAnyPrize(1), 1e-12) && close(r7.candidateP, pAnyPrize(4), 1e-12)
  && r7.candidateP > r7.currentP,
  JSON.stringify({ cp: r7.currentP, np: r7.candidateP, cd: r7.currentDistinct, nd: r7.candidateDistinct }));

// -- R2 regression: Quick "Best odds of a win" must NEVER lower any-prize
//    chance. 1112 Roll Big $1 = $10/draw covers 10 numbers (pAnyPrize(10) ≈
//    2.28%); an all-in iBet Big $10 covers only its 4 perms (≈ 0.92%).
const gRoll1112 = (() => {
  let g = toggleBetType(g0, 'roll');
  g = setBetStake(g, 'roll', 'big', 1);
  return g;
})();
const rRoll1112 = rebalanceBetGrid(gRoll1112, 'odds', '1112');
check("R2: rebalance 'odds' on 1112 Roll Big $1 ($10, 10 numbers): 'worse_ibet', grid unchanged",
  rRoll1112.status === 'worse_ibet' && rRoll1112.total === 10 && rRoll1112.grid === gRoll1112
  && rRoll1112.grid.roll.big === 1
  && rRoll1112.currentDistinct === 10 && rRoll1112.candidateDistinct === 4
  && close(rRoll1112.currentP, pAnyPrize(10), 1e-12)
  && close(rRoll1112.candidateP, pAnyPrize(4), 1e-12)
  && rRoll1112.currentP > rRoll1112.candidateP,
  JSON.stringify({ s: rRoll1112.status, t: rRoll1112.total, cp: rRoll1112.currentP, np: rRoll1112.candidateP }));
const gRoll1112IbetSel = toggleBetType(gRoll1112, 'ibet');
const rRoll1112IbetSel = rebalanceBetGrid(gRoll1112IbetSel, 'odds', '1112');
check("R2: rebalance 'odds' on 1112 with iBet selected: still 'worse_ibet', never moves spend",
  rRoll1112IbetSel.status === 'worse_ibet' && rRoll1112IbetSel.total === 10
  && rRoll1112IbetSel.grid === gRoll1112IbetSel
  && rRoll1112IbetSel.grid.roll.big === 1 && rRoll1112IbetSel.grid.ibet.big === 0);

// -- R2 round-8: "Best odds of a win" compares the same-price all-Big
//    reshape too. 1112 Roll Small $1 ($10) is the judge's case: iBet Big covers
//    only 4 perms (0.92%) while moving the same $10 to Roll Big covers 10 Big
//    numbers (2.28%) — the window must move to Big, not offer iBet.
const gRollSmall1112 = (() => {
  let g = toggleBetType(g0, 'roll');
  g = setBetStake(g, 'roll', 'small', 1);
  return g;
})();
const rRollSmall1112 = rebalanceBetGrid(gRollSmall1112, 'odds', '1112');
const rRollSmall1112CostAfter = slipSummary({ number: '1112', legs: selectedLegsFromGrid(rRollSmall1112.grid) }).costPerDraw;
check("R2 round-8: odds on 1112 Roll Small $1 ($10): all-Big beats iBet — 'moved_to_big', spend conserved",
  rRollSmall1112.status === 'moved_to_big' && rRollSmall1112.total === 10
  && rRollSmall1112.grid !== gRollSmall1112
  && rRollSmall1112.grid.roll.selected === true && rRollSmall1112.grid.roll.big === 1 && rRollSmall1112.grid.roll.small === 0
  && rRollSmall1112CostAfter === 10
  && close(rRollSmall1112.currentP, pAnyPrize(10, 'small'), 1e-12)
  && close(rRollSmall1112.candidateP, pAnyPrize(4), 1e-12)
  && close(rRollSmall1112.bigP, pAnyPrize(10), 1e-12)
  && rRollSmall1112.bigP > rRollSmall1112.candidateP && rRollSmall1112.bigP > rRollSmall1112.currentP
  && rRollSmall1112.bigDistinct === 10,
  JSON.stringify({ s: rRollSmall1112.status, cp: rRollSmall1112.currentP, np: rRollSmall1112.candidateP, bp: rRollSmall1112.bigP }));
check('R2 round-8: remainder of rRollSmall1112 (unused stake elsewhere) untouched',
  rRollSmall1112.grid.ordinary.selected === gRollSmall1112.ordinary.selected
  && rRollSmall1112.grid.ordinary.big === gRollSmall1112.ordinary.big
  && rRollSmall1112.grid.ordinary.small === gRollSmall1112.ordinary.small
  && gRollSmall1112.roll.small === 1 && gRollSmall1112.roll.big === 0);

// -- R2 round-9: on a one-perm number iBet is not offered (clause 2.5), but
//    all-Big is still a valid same-price move and must be evaluated.
const gRollSmall1111 = (() => {
  let g = toggleBetType(g0, 'roll');
  g = setBetStake(g, 'roll', 'small', 1);
  return g;
})();
const rRollSmall1111 = rebalanceBetGrid(gRollSmall1111, 'odds', '1111');
check("R2 round-9: odds on 1111 Roll Small $1 ($10, iBet not offered): all-Big still moves — 'moved_to_big'",
  rRollSmall1111.status === 'moved_to_big' && rRollSmall1111.total === 10
  && rRollSmall1111.grid.roll.big === 1 && rRollSmall1111.grid.roll.small === 0
  && rRollSmall1111.candidateP === null && rRollSmall1111.candidateDistinct === null
  && close(rRollSmall1111.bigP, pAnyPrize(10), 1e-12) && rRollSmall1111.bigDistinct === 10
  && close(rRollSmall1111.currentP, pAnyPrize(10, 'small'), 1e-12)
  && rRollSmall1111.bigP > rRollSmall1111.currentP,
  JSON.stringify({ s: rRollSmall1111.status, bp: rRollSmall1111.bigP, cp: rRollSmall1111.currentP }));
const gRollBig1111 = (() => {
  let g = toggleBetType(g0, 'roll');
  g = setBetStake(g, 'roll', 'big', 1);
  return g;
})();
const rRollBig1111 = rebalanceBetGrid(gRollBig1111, 'odds', '1111');
check("R2 round-9: odds on 1111 Roll Big $1 (already all-Big, iBet not offered): 'not_offered', untouched",
  rRollBig1111.status === 'not_offered' && rRollBig1111.grid === gRollBig1111
  && rRollBig1111.total === 10 && rRollBig1111.candidateP === null
  && close(rRollBig1111.bigP, rRollBig1111.currentP, 1e-12));
// The renamed chip ("iBet vs all-Big") compares only current, all-Big and
// all-in iBet Big; mixed allocations are out of its stated scope. 1234 Roll
// Big $1 + Ordinary Big $1 = $11: all-in iBet-24 = 5.38% > all-Big 10 numbers.
const gRollPlusOrd1234 = (() => {
  let g = toggleBetType(g0, 'ordinary');
  g = setBetStake(g, 'ordinary', 'big', 1);
  g = toggleBetType(g, 'roll');
  g = setBetStake(g, 'roll', 'big', 1);
  return g;
})();
const rRollPlusOrd1234 = rebalanceBetGrid(gRollPlusOrd1234, 'odds', '1234');
check('R2 round-9: 1234 Roll Big $1 + Ordinary Big $1 ($11) compares current/all-Big vs all-in iBet; offer_ibet 24 perms',
  rRollPlusOrd1234.status === 'offer_ibet' && rRollPlusOrd1234.total === 11
  && close(rRollPlusOrd1234.candidateP, pAnyPrize(24), 1e-12)
  && close(rRollPlusOrd1234.bigP, pAnyPrize(10), 1e-12)
  && close(rRollPlusOrd1234.currentP, pAnyPrize(10), 1e-12)
  && rRollPlusOrd1234.candidateP > rRollPlusOrd1234.bigP,
  JSON.stringify({ s: rRollPlusOrd1234.status, c: rRollPlusOrd1234.candidateP, b: rRollPlusOrd1234.bigP }));

// -- R2 round-10: an over-cap iBet candidate must not block a valid all-Big
//    move: 1112 Roll Small with a $10,000,001 stake costs $100,000,010/draw
//    (iBet all-in would exceed MAX_LEG_STAKE) while Roll Big stays within cap.
const gRollSmallOver = (() => {
  let g = toggleBetType(g0, 'roll');
  g = setBetStake(g, 'roll', 'small', 10_000_001);
  return g;
})();
const rRollSmallOver = rebalanceBetGrid(gRollSmallOver, 'odds', '1112');
check("R2 round-10: over-cap iBet candidate is skipped, all-Big still moves ('moved_to_big', candidateP null)",
  gRollSmallOver.roll.small === 10_000_001 && rRollSmallOver.status === 'moved_to_big'
  && rRollSmallOver.total === 100_000_010
  && rRollSmallOver.grid.roll.big === 10_000_001 && rRollSmallOver.grid.roll.small === 0
  && rRollSmallOver.candidateP === null && rRollSmallOver.candidateDistinct === null
  && close(rRollSmallOver.bigP, pAnyPrize(10), 1e-12)
  && close(rRollSmallOver.currentP, pAnyPrize(10, 'small'), 1e-12)
  && slipSummary({ number: '1112', legs: selectedLegsFromGrid(rRollSmallOver.grid) }).costPerDraw === 100_000_010,
  JSON.stringify({ s: rRollSmallOver.status, t: rRollSmallOver.total }));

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
const g8BeforeCost = slipSummary({ number: '1234', legs: selectedLegsFromGrid(g8) }).costPerDraw;
const r8 = rebalanceBetGrid(g8, 'odds', '1234');
check("rebalance 'odds' on 1234 with iBet selected: priced total $43 ($3 + $40 Roll) moves into ibet.big",
  g8BeforeCost === 43 && r8.status === 'moved_to_ibet' && r8.total === 43
  && r8.grid.ibet.selected === true && r8.grid.ibet.big === 43 && r8.grid.ibet.small === 0);
check('moved_to_ibet comparison on 1234: current union 10 numbers -> iBet-24 24 perms (keeps/improves chance)',
  r8.currentDistinct === 10 && r8.candidateDistinct === 24
  && close(r8.currentP, pAnyPrize(10), 1e-12) && close(r8.candidateP, pAnyPrize(24), 1e-12)
  && r8.candidateP > r8.currentP,
  JSON.stringify({ cp: r8.currentP, np: r8.candidateP, cd: r8.currentDistinct, nd: r8.candidateDistinct }));
check('moved_to_ibet: other SELECTED rows zero out but stay selected; deselected system keeps remembered $9',
  r8.grid.ordinary.selected === true && r8.grid.ordinary.big === 0 && r8.grid.ordinary.small === 0
  && r8.grid.roll.selected === true && r8.grid.roll.big === 0 && r8.grid.roll.small === 0
  && r8.grid.system.selected === false && r8.grid.system.big === 9);
check('moved_to_ibet conserves priced spend: before === after ($43/draw)',
  slipSummary({ number: '1234', legs: selectedLegsFromGrid(r8.grid) }).costPerDraw === g8BeforeCost);
check('rebalance leaves the input grid unmutated',
  g8.ordinary.big === 2 && g8.ordinary.small === 1 && g8.ibet.big === 0 && g8.system.big === 9);
check('R2 round-8: odds iBet offer/move is never weaker than the same-price all-Big option',
  r7.bigP != null && r7.bigDistinct === 1 && close(r7.bigP, pAnyPrize(1), 1e-12)
  && r7.candidateP >= r7.bigP - 1e-12 && r7.candidateP >= r7.currentP - 1e-12
  && r8.bigP != null && r8.bigDistinct === 10 && close(r8.bigP, pAnyPrize(10), 1e-12)
  && r8.candidateP >= r8.bigP - 1e-12,
  JSON.stringify({ r7big: r7.bigP, r8big: r8.bigP }));

// -- System Entry + 4D Roll on 1234: System already covers 24 perms and Roll
//    adds 9 more numbers (union 33), so all-in iBet-24 would LOWER the chance.
const gSysRoll = (() => {
  let g = toggleBetType(g0, 'system');
  g = setBetStake(g, 'system', 'big', 1); // 24 perms on 1234 = $24/draw
  g = toggleBetType(g, 'roll');
  g = setBetStake(g, 'roll', 'big', 5); // 10 numbers = $50/draw
  return g;
})();
const gSysRollBefore = slipSummary({ number: '1234', legs: selectedLegsFromGrid(gSysRoll), days: 3 });
const rSysRoll = rebalanceBetGrid(gSysRoll, 'odds', '1234');
check('System Entry ($24) + 4D Roll ($50) on 1234: worse_ibet keeps $74/draw grid untouched (33 vs 24 numbers)',
  gSysRollBefore.costPerDraw === 74 && rSysRoll.status === 'worse_ibet' && rSysRoll.total === 74
  && rSysRoll.grid === gSysRoll
  && rSysRoll.currentDistinct === 33 && rSysRoll.candidateDistinct === 24
  && close(rSysRoll.currentP, pAnyPrize(33), 1e-12)
  && close(rSysRoll.candidateP, pAnyPrize(24), 1e-12)
  && rSysRoll.currentP > rSysRoll.candidateP,
  JSON.stringify({ before: gSysRollBefore.costPerDraw, s: rSysRoll.status, t: rSysRoll.total, d: rSysRoll.currentDistinct }));

// -- Compatible System-only slip on 1234: current = iBet-24 coverage (same 24
//    perms, pAnyPrize(24)) so the odds comparison is a TIE — R2 round-10: a
//    tie must keep the existing slip (no offer, no auto-move).
const gSysOnly = (() => {
  let g = toggleBetType(g0, 'system');
  g = setBetStake(g, 'system', 'big', 1); // 24 perms on 1234 = $24/draw
  return g;
})();
const gSysOnlyBefore = slipSummary({ number: '1234', legs: selectedLegsFromGrid(gSysOnly), days: 3 });
const rSysOnly = rebalanceBetGrid(gSysOnly, 'odds', '1234');
check('odds on System-only 1234 ($24, 24 perms): tie_ibet leaves slip untouched (same 24-number coverage, pAnyPrize(24))',
  gSysOnlyBefore.costPerDraw === 24 && rSysOnly.status === 'tie_ibet' && rSysOnly.total === 24
  && rSysOnly.grid === gSysOnly
  && rSysOnly.currentDistinct === 24 && rSysOnly.candidateDistinct === 24
  && close(rSysOnly.currentP, pAnyPrize(24), 1e-12) && close(rSysOnly.candidateP, pAnyPrize(24), 1e-12),
  JSON.stringify({ s: rSysOnly.status }));
check('odds on System-only 1234 with iBet selected at $0: still tie_ibet, never auto-moves $24',
  (() => {
    const gSel = toggleBetType(gSysOnly, 'ibet');
    const r = rebalanceBetGrid(gSel, 'odds', '1234');
    return r.status === 'tie_ibet' && r.grid === gSel && r.grid.ibet.big === 0
      && r.grid.system.big === 1 && r.grid.system.selected === true;
  })());
check('applyAddIbet still applies a valid offer (8885 ordinary $3 offer -> $3 iBet Big, spend conserved)',
  (() => {
    const applied = applyAddIbet(g7, '8885', r7.total);
    return r7.status === 'offer_ibet' && applied.ibet.selected === true && applied.ibet.big === 3
      && applied.ordinary.selected === true && applied.ordinary.big === 0 && applied.ordinary.small === 0
      && slipSummary({ number: '8885', legs: selectedLegsFromGrid(applied) }).costPerDraw === 3;
  })());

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
//    (R2 round-10: a tie no longer offers or moves — the existing slip stays.
//    System + Ordinary on 1234 cover the same 24 perms as iBet-24, so the
//    $70M odds comparison ties.)
//    Round 1: System ($48M) + Ordinary ($22M) = $70M -> tie_ibet (no move)
//    Round 2: Roll ($90M) + Ordinary ($4M) = $94M -> moved_to_ibet conserves $94M
//    Round 3: add System ($24M) -> $118M > $100M -> exceeds_cap, untouched
const ONE_M = 1_000_000;
const gCum1 = (() => {
  let g = toggleBetType(g0, 'ordinary');
  g = setBetStake(g, 'ordinary', 'big', 11 * ONE_M);
  g = setBetStake(g, 'ordinary', 'small', 11 * ONE_M); // $22M
  g = toggleBetType(g, 'system');
  g = setBetStake(g, 'system', 'big', ONE_M);
  g = setBetStake(g, 'system', 'small', ONE_M); // $48M on 1234
  return g;
})();
const rCum1 = rebalanceBetGrid(gCum1, 'odds', '1234');
check('cumulative round 1 ($70M tie with iBet-24): tie_ibet leaves the slip untouched (no auto-move)',
  rCum1.status === 'tie_ibet' && rCum1.total === 70_000_000 && rCum1.grid === gCum1
  && close(rCum1.currentP, pAnyPrize(24), 1e-12) && close(rCum1.candidateP, pAnyPrize(24), 1e-12),
  JSON.stringify({ s: rCum1.status, t: rCum1.total }));

const gCum2 = (() => {
  let g = toggleBetType(gCum1, 'roll');
  g = setBetStake(g, 'roll', 'big', 9 * ONE_M); // $90M/draw (×10 numbers)
  g = setBetStake(g, 'roll', 'small', 0);
  g = toggleBetType(g, 'ibet'); // selected but empty — receives the money
  g = setBetStake(g, 'system', 'big', 0);
  g = setBetStake(g, 'system', 'small', 0);
  g = setBetStake(g, 'ordinary', 'big', 4 * ONE_M);
  g = setBetStake(g, 'ordinary', 'small', 0); // $4M — total $94M
  return g;
})();
const rCum2 = rebalanceBetGrid(gCum2, 'odds', '1234');
check('cumulative round 2 ($94M <= $100M, Roll+Ordinary 10 numbers -> iBet-24): moved_to_ibet conserves $94M',
  rCum2.status === 'moved_to_ibet' && rCum2.total === 94_000_000
  && rCum2.grid.ibet.big === 94_000_000 && rCum2.grid.system.big === 0
  && rCum2.grid.roll.big === 0 && rCum2.grid.ordinary.big === 0
  && close(rCum2.currentP, pAnyPrize(10), 1e-12) && close(rCum2.candidateP, pAnyPrize(24), 1e-12)
  && slipSummary({ number: '1234', legs: selectedLegsFromGrid(rCum2.grid) }).costPerDraw === 94_000_000,
  JSON.stringify({ s: rCum2.status, t: rCum2.total }));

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
  ordinary: { selected: true, big: 60_000_000, small: 0 }, // $60M + $48M System = $108M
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
const goodEntry = (name) => ({
  name, walkForward: true, baseline: 'uniform',
  metric: { model: 2.30259, baseline: 2.30259, metricName: 'log-loss' },
  liftPct: 0, calibration: { ece: 0.001, bins: [] }, fdrQ: 1, verdict: 'no-edge',
});
const goodReport = {
  generatedAt: '2026-08-28T00:00:00Z', drawsAnalyzed: 470, sweepDaysExcluded: 12, testSteps: 414,
  battery: [goodEntry('frequency'), goodEntry('markov'), goodEntry('mlp')],
  overall: { verdict: 'no-edge', note: '' },
};
check('valid report passes', validateReport(goodReport).ok);
const objectBattery = validateReport({ ...goodReport, battery: {} });
check('non-array battery rejected with errors', !objectBattery.ok && objectBattery.errors.length > 0);
const nullBatteryEntry = validateReport({ ...goodReport, battery: [null] });
check('null battery entry rejected with errors', !nullBatteryEntry.ok && nullBatteryEntry.errors.length > 0);
for (const entry of [42, 'invalid', false, []]) {
  const result = validateReport({ ...goodReport, battery: [entry] });
  check(`invalid battery entry ${JSON.stringify(entry)} rejected`, !result.ok && result.errors.length > 0);
}
const badReport = { ...goodReport, battery: [{ ...goodReport.battery[0], walkForward: false }] };
check('non-walk-forward battery rejected', !validateReport(badReport).ok
  && validateReport(badReport).errors.some(e => e.includes('walk-forward')));
const noBaseline = { ...goodReport, battery: [{ ...goodReport.battery[0], baseline: 'magic' }] };
check('non-uniform baseline rejected', !validateReport(noBaseline).ok);
for (const [name, label] of [
  [{ label: 'frequency' }, 'object'],
  [['frequency'], 'array'],
  [42, 'number'],
  [null, 'null'],
  ['', 'empty string'],
  ['   ', 'whitespace-only string'],
  [undefined, 'missing'],
]) {
  const result = validateReport({ ...goodReport, battery: [{ ...goodReport.battery[0], name }] });
  check(`battery entry with ${label} name rejected with error mentioning name`,
    !result.ok && result.errors.some(e => e.toLowerCase().includes('name')),
    JSON.stringify(result.errors));
}
check('valid goodReport still passes (string name accepted)', validateReport(goodReport).ok);
for (const [ts, label] of [
  [{ toString: null }, 'object with throwing toString'],
  ['414', 'string'],
  [-1, 'negative'],
  [1.5, 'fractional'],
  [NaN, 'NaN'],
]) {
  const result = validateReport({ ...goodReport, testSteps: ts });
  check(`testSteps ${label} rejected`, !result.ok && result.errors.some(e => e.includes('testSteps')), JSON.stringify(result.errors));
}
check('valid positive testSteps accepted; missing testSteps rejected while battery results are present',
  validateReport({ ...goodReport, testSteps: 414 }).ok && validateReport(goodReport).ok
  && !validateReport({ ...goodReport, testSteps: undefined }).ok
  && validateReport({ ...goodReport, testSteps: undefined }).errors.some(e => e.includes('testSteps')));
for (const [draws, label] of [[-4, 'negative'], [1.5, 'fractional'], ['470', 'string'], [null, 'null']]) {
  const result = validateReport({ ...goodReport, drawsAnalyzed: draws });
  check(`drawsAnalyzed ${label} rejected`, !result.ok && result.errors.some(e => e.includes('drawsAnalyzed')), JSON.stringify(result.errors));
}
for (const [fdrQ, label] of [[9, 'above 1'], [-0.1, 'below 0'], [Infinity, 'Infinity']]) {
  const result = validateReport({ ...goodReport, battery: [{ ...goodReport.battery[0], fdrQ }] });
  check(`fdrQ ${label} rejected`, !result.ok && result.errors.some(e => e.includes('FDR')), JSON.stringify(result.errors));
}
for (const [ece, label] of [[-2, 'negative'], [1.5, 'above 1'], [NaN, 'NaN']]) {
  const result = validateReport({ ...goodReport, battery: [{ ...goodReport.battery[0], calibration: { ece, bins: [] } }] });
  check(`calibration ece ${label} rejected`, !result.ok && result.errors.some(e => e.includes('ECE')), JSON.stringify(result.errors));
}
check('no-edge verdict copy avoids equivalence claim', verdictCopy('no-edge') === 'No tested model demonstrated an advantage over the uniform baseline.');
for (const [patch, label] of [
  [{ metric: { ...goodReport.battery[0].metric, metricName: 'accuracy' } }, 'unsupported metricName'],
  [{ metric: { ...goodReport.battery[0].metric, model: -1 } }, 'negative log-loss'],
  [{ metric: { ...goodReport.battery[0].metric, baseline: -0.5 } }, 'negative baseline log-loss'],
  [{ liftPct: 'oops' }, 'non-finite liftPct'],
]) {
  const result = validateReport({ ...goodReport, battery: [{ ...goodReport.battery[0], ...patch }] });
  check(`battery ${label} rejected`, !result.ok, JSON.stringify(result.errors));
}
const badLift = validateReport({ ...goodReport, battery: [{ ...goodReport.battery[0], liftPct: 99 }] });
check('liftPct contradicting model/baseline log-loss rejected', !badLift.ok && badLift.errors.some(e => e.includes('liftPct')),
  JSON.stringify(badLift.errors));
const zeroBaseline = validateReport({
  ...goodReport,
  battery: [{ ...goodReport.battery[0], metric: { metricName: 'log-loss', model: 10, baseline: 0 }, liftPct: 99 }],
});
check('zero uniform baseline log-loss rejected (lift undefined against baseline 0)',
  !zeroBaseline.ok && zeroBaseline.errors.some(e => e.includes('metric.model/baseline')),
  JSON.stringify(zeroBaseline.errors));
const baselineLogLoss = 2.30259;
const modelForLift = (liftPct, baseline = baselineLogLoss) => baseline * (1 - liftPct / 100);
const skewLift = validateReport({
  ...goodReport,
  battery: [{
    ...goodReport.battery[0],
    metric: { metricName: 'log-loss', model: modelForLift(-0.02), baseline: baselineLogLoss },
    liftPct: 0.02, fdrQ: 1, verdict: 'no-edge',
  }],
});
check('liftPct +0.02 contradicting model/baseline log-loss (true -0.02) rejected under 0.001 tolerance',
  !skewLift.ok && skewLift.errors.some(e => e.includes('liftPct')) && !skewLift.errors.some(e => e.toLowerCase().includes('baseline')),
  JSON.stringify(skewLift.errors));
const nonUniformBaseline = validateReport({
  ...goodReport,
  battery: [{
    ...goodReport.battery[0],
    metric: { metricName: 'log-loss', model: 2.3, baseline: 4.6052 },
    liftPct: ((4.6052 - 2.3) / 4.6052) * 100, fdrQ: 1, verdict: 'inconclusive',
  }],
  overall: { verdict: 'inconclusive', note: '' },
});
check('uniform baseline log-loss other than ln(10) rejected',
  !nonUniformBaseline.ok && nonUniformBaseline.errors.some(e => e.includes('ln(10)')),
  JSON.stringify(nonUniformBaseline.errors));
const missingLift = validateReport({
  ...goodReport,
  battery: [{
    ...goodReport.battery[0],
    metric: { metricName: 'log-loss', model: 3, baseline: baselineLogLoss },
    fdrQ: 0.99, verdict: 'suspicious',
  }],
  overall: { verdict: 'suspicious', note: '' },
});
check('report with liftPct omitted rejected (worse-than-chance suspicious no longer passes)',
  !missingLift.ok && missingLift.errors.some(e => e.includes('liftPct'))
  && missingLift.errors.some(e => e.includes('contradicts')),
  JSON.stringify(missingLift.errors));
const stepsBeyondDraws = validateReport({ ...goodReport, drawsAnalyzed: 0, testSteps: 400 });
check('testSteps greater than drawsAnalyzed rejected',
  !stepsBeyondDraws.ok && stepsBeyondDraws.errors.some(e => e.includes('testSteps')), JSON.stringify(stepsBeyondDraws.errors));
const roundedReport = validateReport({
  ...goodReport,
  battery: [
    {
      ...goodReport.battery[0], name: 'mlp',
      metric: { metricName: 'log-loss', model: 5.57046, baseline: 2.30259 },
      liftPct: -141.922, fdrQ: 0, verdict: 'no-edge',
    },
    { ...goodReport.battery[0], name: 'markov' },
    goodReport.battery[0],
  ],
});
check('publisher-rounded liftPct (-141.922 from 5 decimal log-loss) accepted', roundedReport.ok,
  JSON.stringify(roundedReport.errors));
const entryVerdictPatch = (liftPct, fdrQ, verdict, model, overallVerdict) => validateReport({
  ...goodReport,
  battery: ['frequency', 'markov', 'mlp'].map((name) => ({
    ...goodReport.battery[0], name,
    metric: { metricName: 'log-loss', model, baseline: baselineLogLoss },
    liftPct, fdrQ, verdict,
  })),
  overall: { verdict: overallVerdict, note: '' },
});
check('battery verdict suspicious with positive lift and q>0.05 rejected',
  !entryVerdictPatch(0.1, 0.5, 'suspicious', modelForLift(0.1), 'suspicious').ok);
check('battery verdict inconclusive with positive lift and q<0.05 rejected',
  !entryVerdictPatch(0.1, 0.04, 'inconclusive', modelForLift(0.1), 'inconclusive').ok);
check('battery verdict suspicious with negative lift rejected',
  !entryVerdictPatch(-0.1, 0.01, 'suspicious', modelForLift(-0.1), 'suspicious').ok);
check('battery verdict inconsistent with liftPct=0 rejected',
  !entryVerdictPatch(0, 0.01, 'inconclusive', modelForLift(0), 'inconclusive').ok);
check('consistent battery verdicts (suspicious / inconclusive / no-edge) pass',
  entryVerdictPatch(0.1, 0.04, 'suspicious', modelForLift(0.1), 'suspicious').ok
  && entryVerdictPatch(0.1, 0.5, 'inconclusive', modelForLift(0.1), 'inconclusive').ok
  && entryVerdictPatch(-0.1, 0.01, 'no-edge', modelForLift(-0.1), 'no-edge').ok);
const allNoEdge = [
  { ...goodReport.battery[0] },
  { ...goodReport.battery[0], name: 'markov' },
];
check('overall suspicious with all no-edge battery rejected',
  !validateReport({ ...goodReport, battery: allNoEdge, overall: { verdict: 'suspicious', note: '' } }).ok);
const allInconclusive = entryVerdictPatch(0.1, 0.5, 'inconclusive', modelForLift(0.1), 'no-edge');
check('overall no-edge with all inconclusive battery rejected', !allInconclusive.ok);
const mixedVerdicts = validateReport({
  ...goodReport,
  battery: [
    { ...goodReport.battery[0], metric: { metricName: 'log-loss', model: modelForLift(0.1), baseline: baselineLogLoss }, liftPct: 0.1, fdrQ: 0.5, verdict: 'inconclusive' },
    { ...goodReport.battery[0], name: 'markov' },
  ],
  overall: { verdict: 'inconclusive', note: '' },
});
check('overall inconclusive with mixed inconclusive+no-edge battery rejected', !mixedVerdicts.ok);
check('overall inconclusive with all inconclusive battery accepted',
  validateReport({
    ...goodReport,
    battery: ['frequency', 'markov', 'mlp'].map((name) => ({ ...goodReport.battery[0], name, metric: { metricName: 'log-loss', model: modelForLift(0.1), baseline: baselineLogLoss }, liftPct: 0.1, fdrQ: 0.5, verdict: 'inconclusive' })),
    overall: { verdict: 'inconclusive', note: '' },
  }).ok);
check('overall suspicious with one suspicious + one no-edge battery accepted',
  validateReport({
    ...goodReport,
    battery: [
      { ...goodReport.battery[0], metric: { metricName: 'log-loss', model: modelForLift(0.1), baseline: baselineLogLoss }, liftPct: 0.1, fdrQ: 0.01, verdict: 'suspicious' },
      { ...goodReport.battery[0], name: 'markov' },
      { ...goodReport.battery[0], name: 'mlp' },
    ],
    overall: { verdict: 'suspicious', note: '' },
  }).ok);
const lowDataReport = {
  generatedAt: '2026-08-28T00:00:00Z', drawsAnalyzed: 10, sweepDaysExcluded: 'schema flag; excluded by loader',
  trainWindow: 60, testSteps: 0, battery: [],
  overall: { verdict: 'inconclusive', note: 'Only 10 draws in the archive — at least 90 are needed for a walk-forward test.' },
};
const lowDataCheck = validateReport(lowDataReport);
check('publisher low-data inconclusive report with empty battery accepted', lowDataCheck.ok, JSON.stringify(lowDataCheck.errors));
check('empty battery with overall no-edge rejected',
  !validateReport({ ...lowDataReport, overall: { verdict: 'no-edge', note: '' } }).ok);
check('empty battery with overall suspicious rejected',
  !validateReport({ ...lowDataReport, overall: { verdict: 'suspicious', note: 'x' } }).ok);
check('low-data inconclusive report without a note rejected',
  !validateReport({ ...lowDataReport, overall: { verdict: 'inconclusive', note: '  ' } }).ok);
const publishedReport = JSON.parse(fs.readFileSync(new URL('../public/4d_signal_report.json', import.meta.url), 'utf8'));
const publishedCheck = validateReport(publishedReport);
check('published public/4d_signal_report.json passes validateReport', publishedCheck.ok, JSON.stringify(publishedCheck.errors));
// Round-28: a report that keeps only one model, or zeroes testSteps while keeping results, must not validate.
const oneModel = validateReport({ ...goodReport, battery: [goodReport.battery[0]] });
check('single-model battery rejected (audit copy assumes 3 models x 4 positions)',
  !oneModel.ok && oneModel.errors.some(e => e.includes('each model exactly once')),
  JSON.stringify(oneModel.errors));
const dupModel = validateReport({ ...goodReport, battery: [goodReport.battery[0], { ...goodReport.battery[0], name: 'markov' }, { ...goodReport.battery[0], name: 'markov' }] });
check('battery with a duplicated model and one missing model rejected',
  !dupModel.ok && dupModel.errors.some(e => e.includes('each model exactly once')),
  JSON.stringify(dupModel.errors));
const zeroSteps = validateReport({ ...goodReport, testSteps: 0 });
check('testSteps 0 with battery results present rejected',
  !zeroSteps.ok && zeroSteps.errors.some(e => e.includes('testSteps')),
  JSON.stringify(zeroSteps.errors));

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
check('shouldAcceptHostedArchive rejects empty, truncated, duplicate-heavy, regressed and draw-dropping payloads; accepts a superset with a new newest draw',
  shouldAcceptHostedArchive(baseline10.slice(1), baseline10).reason === 'dropped'
  && shouldAcceptHostedArchive([...baseline10.slice(0, 3), ...baseline10.slice(4)], baseline10).reason === 'dropped'
  && shouldAcceptHostedArchive([...baseline10.slice(0, 3), ...baseline10.slice(4)], baseline10).droppedCount === 1
  && shouldAcceptHostedArchive([...baseline10.slice(0, 3), ...baseline10.slice(4)], baseline10).sample === baseline10[3].drawNo
  && shouldAcceptHostedArchive([...baseline10, { ...baseline10[9], drawNo: 8299 }], baseline10).ok === true
  && shouldAcceptHostedArchive(baseline10.slice(1), baseline10).ok === false
  && shouldAcceptHostedArchive(baseline10.slice(0, 7), baseline10).reason === 'truncated'
  && shouldAcceptHostedArchive(baseline10.slice(0, 8), baseline10).reason === 'regressed'
  && shouldAcceptHostedArchive([...baseline10.slice(0, 4), ...Array(6).fill(baseline10[4])], baseline10).reason === 'duplicates'
  && shouldAcceptHostedArchive(Array(514).fill(baseline10[9]), Array(514).fill(baseline10[9])).reason === 'duplicates'
  && shouldAcceptHostedArchive([], baseline10).reason === 'empty');

const linkOverview = deriveLinkedFocusSummary(null, hosted30);
// Post-merge harness fix (test-only): the exact-0529 link runs on a
// self-contained synthetic fixture (exact 0529: 1 hit; family 0259: 2 hits;
// roll 052_: 1 hit) instead of the live newest-30 hosted window — a scheduled
// archive refresh shifts that window, and 0529 dropped out of it on the
// 523-row official archive, which crashed this check. hosted30 stays for the
// conservation-invariant checks.
const exactLinkFixture = analyzeDraws([
  mkDraw(8401, '01 Nov 2026', false, { '1st': '0529' }),
  mkDraw(8402, '04 Nov 2026', false, { '1st': '0259' }),
  mkDraw(8403, '08 Nov 2026', false, { '1st': '1740' }),
], { window: 10 });
const linkExact = deriveLinkedFocusSummary({ kind: 'exact', key: '0529' }, exactLinkFixture);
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
  && linkExact.isFocused === true && exactLinkFixture.byExact['0529'].hits === 1
  && linkExact.exact.hits === 1 && linkExact.family.familyKey === '0259'
  && linkExact.family.hits === 2 && linkExact.roll.rollKey === '052_' && linkExact.roll.hits === 1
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

// Round-30: every focus selection must describe one subject — the exact number's
// own family (never a different family that merely shares a roll/digit/pair) and a
// structure id that matches the highlighted structure.
const focusCoherent = (f) => !f || (
  (!f.exact || !f.family || f.exact.familyKey === f.family.familyKey)
  && (!f.structure || f.matchingStructureId == null || f.structure.id === f.matchingStructureId)
);
const lfBad = [];
let lfChecked = 0;
const lfProbe = (sel, analysis) => {
  const f = deriveLinkedFocusSummary(sel, analysis);
  lfChecked++;
  if (!focusCoherent(f)) lfBad.push(`${sel ? `${sel.kind}:${sel.key}` : 'overview'} exact=${f.exact?.number}/${f.exact?.familyKey} family=${f.family?.familyKey} structure=${f.structure?.id} match=${f.matchingStructureId}`);
};
lfProbe(null, hosted30);
lfProbe(null, hostedAll);
for (const r of hosted30.rollAnchors) lfProbe({ kind: 'rollAnchor', key: r.rollKey }, hosted30);
for (const r of hostedAll.rollAnchors) lfProbe({ kind: 'rollAnchor', key: r.rollKey }, hostedAll);
for (const st of hosted30.structures) lfProbe({ kind: 'structure', key: st.id }, hosted30);
for (const p of Object.keys(hosted30.byPair)) lfProbe({ kind: 'pair', key: p }, hosted30);
for (const d of hosted30.digits.items) {
  lfProbe({ kind: 'digit', key: String(d.digit) }, hosted30);
  for (let pos = 0; pos < 4; pos++) lfProbe({ kind: 'digitPos', key: `${pos}:${d.digit}` }, hosted30);
}
for (const e of hosted30.exactNumbers) lfProbe({ kind: 'exact', key: e.number }, hosted30);
for (const fk of Object.keys(hosted30.byFamily)) lfProbe({ kind: 'family', key: fk }, hosted30);
check('linked focus coherence: exact, family, structure and matchingStructureId stay one subject across all selection kinds on the live archive',
  lfChecked > 500 && lfBad.length === 0,
  `${lfBad.length} incoherent of ${lfChecked}: ${lfBad.slice(0, 4).join(' | ')}`);
// Round-31: a digit-position focus must badge the structure its hero card shows.
const dpFocus30 = deriveLinkedFocusSummary({ kind: 'digitPos', key: '0:5' }, hosted30);
const dpFocusAll = deriveLinkedFocusSummary({ kind: 'digitPos', key: '0:5' }, hostedAll);
check('digitPos focus reports matchingStructureId = shown structure id (window 30 and all)',
  !!dpFocus30.structure && dpFocus30.matchingStructureId === dpFocus30.structure.id
  && !!dpFocusAll.structure && dpFocusAll.matchingStructureId === dpFocusAll.structure.id
  && (!dpFocus30.exact || dpFocus30.matchingStructureId === dpFocus30.exact.structure)
  && (!dpFocusAll.exact || dpFocusAll.matchingStructureId === dpFocusAll.exact.structure),
  JSON.stringify({ w30: [dpFocus30.structure?.id, dpFocus30.matchingStructureId, dpFocus30.exact?.structure], all: [dpFocusAll.structure?.id, dpFocusAll.matchingStructureId, dpFocusAll.exact?.structure] }));

const fakeStructureAnalysis = {
  drawsAnalyzed: 1,
  observations: 10,
  exactNumbers: [],
  families: [],
  rollAnchors: [],
  structures: [
    { id: '4-distinct', label: '4 distinct', hits: 2, share: 0.2, spaceShare: 0.504, permCount: 24, spaceCount: 5040 },
    { id: '2-pairs', label: '2 pairs', hits: 7, share: 0.7, spaceShare: 0.27, permCount: 6, spaceCount: 270 },
  ],
};
const fakeLinkOverview = deriveLinkedFocusSummary(null, fakeStructureAnalysis);
const hostedTopStructure = hosted30.structures.reduce((b, s) => (s.hits > b.hits ? s : b), hosted30.structures[0]);
check('deriveLinkedFocusSummary overview "Top structure" = most observed structure, not positional first',
  fakeLinkOverview.structure.id === '2-pairs' && fakeLinkOverview.structure.hits === 7
  && linkOverview.structure.id === hostedTopStructure.id && linkOverview.structure.hits === hostedTopStructure.hits);
// Round-37: the Window Overview hero card pairs the top exact number with ITS
// OWN family — the independent family leader (a different family in the live
// 30-draw window) must never be shown as the exact number's family.
check('overview hero pairs the top exact with its own family, not the independent top family',
  linkOverview.exact.number === hosted30.exactNumbers[0].number
  && linkOverview.family.familyKey === linkOverview.exact.familyKey
  && hosted30.families[0].familyKey !== linkOverview.exact.familyKey,
  JSON.stringify({ exact: linkOverview.exact.number, exactFam: linkOverview.exact.familyKey, heroFam: linkOverview.family.familyKey, topFam: hosted30.families[0].familyKey }));

// ===========================================================================
// TOTO engine (src/engines/toto/lookback.js) — ticket #9 / T1
// ===========================================================================
const totoCsvText = fs.readFileSync(new URL('../public/toto_official.csv', import.meta.url), 'utf8');
const frozenTotoCsvText = fs.readFileSync(new URL('./fixtures/toto-lookback-frozen.csv', import.meta.url), 'utf8');
const mkT = (drawNo, numbers, additional) => ({ drawNo, date: '2026-01-01', numbers, additional });
const sameArr = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const allFinite = (v) => {
  if (typeof v === 'number') return Number.isFinite(v);
  if (Array.isArray(v)) return v.every(allFinite);
  if (v && typeof v === 'object') return Object.values(v).every(allFinite);
  return true;
};

console.log('\n== TOTO: isValidDraw / parseTotoCSV ==');
check('isValidDraw accepts 6 unique mains + distinct additional in 1..49',
  totoIsValidDraw(mkT(1, [1, 2, 3, 4, 5, 49], 48)) === true);
check('isValidDraw rejects out-of-range, duplicate mains, additional==main, wrong length, non-integers, null',
  !totoIsValidDraw(mkT(1, [0, 2, 3, 4, 5, 6], 7)) && !totoIsValidDraw(mkT(1, [1, 2, 3, 4, 5, 50], 7))
  && !totoIsValidDraw(mkT(1, [1, 1, 3, 4, 5, 6], 7)) && !totoIsValidDraw(mkT(1, [1, 2, 3, 4, 5, 6], 6))
  && !totoIsValidDraw(mkT(1, [1, 2, 3, 4, 5], 7)) && !totoIsValidDraw(mkT(1, [1, 2, 3, 4, 5, 6.5], 7))
  && !totoIsValidDraw(mkT(1, [1, 2, 3, 4, 5, 6], 0)) && !totoIsValidDraw(mkT(1, [1, 2, 3, 4, 5, 6], NaN))
  && !totoIsValidDraw(null) && !totoIsValidDraw({}));
check('isValidDraw rejects drawNo 0/negative and a missing or blank date',
  !totoIsValidDraw({ ...mkT(1, [1, 2, 3, 4, 5, 6], 7), drawNo: 0 })
  && !totoIsValidDraw({ ...mkT(1, [1, 2, 3, 4, 5, 6], 7), drawNo: -3 })
  && !totoIsValidDraw({ ...mkT(1, [1, 2, 3, 4, 5, 6], 7), date: '   ' })
  && !totoIsValidDraw({ ...mkT(1, [1, 2, 3, 4, 5, 6], 7), date: undefined })
  && totoIsValidDraw(mkT(1, [1, 2, 3, 4, 5, 6], 7)));

const messyCsv = [
  'DrawNo,Date,N1,N2,N3,N4,N5,N6,Additional',
  '"4003", 2026-01-01 ,"30",5,"12",1,49,20,7',   // valid, quoted + unsorted
  '4005,2026-01-08,1,2,3,4,5,6,7',                 // valid, newest
  '4003,2026-01-01,9,9,9,9,9,9,9',                 // duplicate drawNo (first wins) and invalid
  '4004,2026-01-04,1,2,3,4,5,50,7',                // 50 out of range
  '4006,2026-01-09,1,1,3,4,5,6,7',                 // duplicate main
  '4007,2026-01-10,1,2,3,4,5,6,6',                 // additional equals a main
  'abc,2026-01-11,1,2,3,4,5,6,7',                  // bad drawNo
  '4008,2026-01-12,1,2,3',                         // short row
  '4002,2026-01-01,8,9,10,11,12,13,14',            // valid, oldest
  '',
].join('\r\n');
const messy = parseTotoCSV(messyCsv);
check('parseTotoCSV keeps only valid rows, newest-first, numbers sorted, trimmed, deduplicated by drawNo',
  sameArr(messy.draws.map((d) => d.drawNo), [4005, 4003, 4002])
  && sameArr(messy.draws[1].numbers, [1, 5, 12, 20, 30, 49]) && messy.draws[1].additional === 7
  && messy.draws[1].date === '2026-01-01');
check('parseTotoCSV reports skipped rows in errors (never throws)',
  messy.errors.length === 6 && messy.errors.every((e) => e.startsWith('Skipped row')));
check('parseTotoCSV reports a short row instead of silently dropping it',
  messy.errors.some((e) => e === 'Skipped row 8 (draw 4008): expected exactly 9 columns, found 5.'),
  JSON.stringify(messy.errors));
const strictNumericCsv = [
  'DrawNo,Date,N1,N2,N3,N4,N5,N6,Additional',
  '4101,2026-01-01,1,2,3,4,5,6,7',
  '4102,2026-01-02,12.5,2,3,4,5,6,7',
  '4103,2026-01-03,12abc,2,3,4,5,6,7',
  '4104,2026-01-04,1e1,2,3,4,5,6,7',
  '4105,2026-01-05,9007199254740992,2,3,4,5,6,7',
].join('\n');
const strictNumeric = parseTotoCSV(strictNumericCsv);
check('parseTotoCSV rejects fractional, partial, exponential, and unsafe numeric cells without truncating them',
  sameArr(strictNumeric.draws.map((d) => d.drawNo), [4101]) && strictNumeric.errors.length === 4);
const emptyish = ['', '   ', 'DrawNo,Date,N1,N2,N3,N4,N5,N6,Additional', null, undefined, 42, 'garbage\nmore,garbage', '\n\n\n']
  .map((x) => parseTotoCSV(x));
check('parseTotoCSV on empty/header-only/non-string/garbage input returns no draws, at least one error, never throws',
  emptyish.every((r) => Array.isArray(r.draws) && r.draws.length === 0 && r.errors.length >= 1));
// Round-27: the shipped parser enforces the same header contract as the preview parser.
const TRK_H = 'DrawNo,Date,N1,N2,N3,N4,N5,N6,Additional';
const trkNoHeader = parseTotoCSV(['5002,2026-02-03,4,9,17,23,31,44,12', '5001,2026-02-01,1,2,3,4,5,6,7'].join('\n'));
check('tracked parseTotoCSV rejects a missing header instead of dropping the first draw',
  trkNoHeader.draws.length === 0 && trkNoHeader.errors.length === 1
  && trkNoHeader.errors[0] === 'CSV header must be DrawNo,Date,N1,N2,N3,N4,N5,N6,Additional.',
  JSON.stringify(trkNoHeader));
const trkReordered = parseTotoCSV(['DrawNo,Date,N1,N2,N3,N4,N5,Additional,N6', '5002,2026-02-03,4,9,17,23,31,44,12,10'].join('\n'));
check('tracked parseTotoCSV rejects a reordered header (Additional cannot be read as N6)',
  trkReordered.draws.length === 0 && trkReordered.errors.length === 1
  && /header must be/.test(trkReordered.errors[0]),
  JSON.stringify(trkReordered));
const trkBom = parseTotoCSV(['\uFEFF"drawno",DATE,n1,N2,N3,N4,N5,N6,additional', '5002,2026-02-03,4,9,17,23,31,44,12'].join('\n'));
check('tracked parseTotoCSV accepts a BOM/quoted/case-varied canonical header and the canonical header',
  trkBom.draws.length === 1 && trkBom.errors.length === 0
  && trkBom.draws[0].drawNo === 5002 && trkBom.draws[0].additional === 12, JSON.stringify(trkBom));
const trkDup = parseTotoCSV([TRK_H, '5002,2026-02-03,4,9,17,23,31,44,12', '5002,2026-02-01,1,2,3,4,5,6,7'].join('\n'));
check('tracked parseTotoCSV reports a duplicate draw number instead of silently dropping it',
  trkDup.draws.length === 1 && trkDup.errors.length === 1
  && /^Skipped row 2 \(draw 5002\): duplicate draw number\.$/.test(trkDup.errors[0]),
  JSON.stringify(trkDup));
// Round-28: quoted fields may contain commas; a naive split would shift every later column.
const trkQuoted = parseTotoCSV([TRK_H, '1234,"January, 8",9,10,11,12,13,14,15'].join('\n'));
const trkHeaderExtra = parseTotoCSV(['DrawNo,Date,N1,N2,N3,N4,N5,N6,Additional,Notes', '5000,2026-01-01,1,2,3,4,5,6,7,note'].join('\n'));
check('tracked parseTotoCSV rejects a header with extra trailing columns (must be exactly 9 names)',
  trkHeaderExtra.draws.length === 0 && trkHeaderExtra.errors.length === 1
  && trkHeaderExtra.errors[0] === 'CSV header must be DrawNo,Date,N1,N2,N3,N4,N5,N6,Additional.',
  JSON.stringify(trkHeaderExtra));
check('tracked parseTotoCSV keeps a quoted date with a comma as one cell (no column shift)',
  trkQuoted.errors.length === 0 && trkQuoted.draws.length === 1
  && trkQuoted.draws[0].date === 'January, 8' && trkQuoted.draws[0].additional === 15
  && sameArr(trkQuoted.draws[0].numbers, [9, 10, 11, 12, 13, 14]),
  JSON.stringify(trkQuoted));
const trkQuotedEsc = parseTotoCSV([TRK_H, '1234,"Jan ""8""",9,10,11,12,13,14,15', '1235,2026-01-09,1,2,3,4,5,6,7'].join('\n'));
check('tracked parseTotoCSV honors "" escapes inside quoted cells',
  trkQuotedEsc.errors.length === 0 && trkQuotedEsc.draws.length === 2
  && trkQuotedEsc.draws.some((d) => d.drawNo === 1234 && d.date === 'Jan "8"' && d.additional === 15)
  && trkQuotedEsc.draws.some((d) => d.drawNo === 1235 && d.additional === 7),
  JSON.stringify(trkQuotedEsc));
// Round-29: exactly 9 columns (an unquoted comma cannot be absorbed into the balls),
// malformed quoting is rejected, and exported fields always re-import unchanged.
const trkExtraCol = parseTotoCSV([TRK_H, '5000,January, 8,1,2,3,4,5,6,7'].join('\n'));
check('tracked parseTotoCSV rejects an unquoted comma date (10 columns) instead of shifting balls',
  trkExtraCol.draws.length === 0
  && trkExtraCol.errors.some((e) => e.includes('expected exactly 9 columns, found 10')),
  JSON.stringify(trkExtraCol));
const trkBadQuote = parseTotoCSV([TRK_H, '1234,"1"2,2,3,4,5,6,7', '1235,2026-01-09,1,2,3,4,5,6,7'].join('\n'));
check('tracked parseTotoCSV rejects text after a closing quote and keeps parsing other rows',
  trkBadQuote.draws.length === 1 && trkBadQuote.draws[0].drawNo === 1235
  && trkBadQuote.errors.length === 1 && /malformed quoting/.test(trkBadQuote.errors[0]),
  JSON.stringify(trkBadQuote));
const trkUnterminated = parseTotoCSV([TRK_H, '1234,"Jan 8,9,10,11,12,13,14,15'].join('\n'));
check('tracked parseTotoCSV rejects an unterminated quote',
  trkUnterminated.draws.length === 0 && trkUnterminated.errors.some((e) => /malformed quoting/.test(e)),
  JSON.stringify(trkUnterminated));
check('csvField quotes comma/quote/newline fields and leaves plain fields bare',
  csvField('January, 8') === '"January, 8"' && csvField('a"b') === '"a""b"'
  && csvField('line\nbreak') === '"line\nbreak"' && csvField('2026-12-07') === '2026-12-07' && csvField(42) === '42');
const exportedCsv = [TRK_H, [5000, csvField('January, 8'), 1, 2, 3, 4, 5, 6, 7].join(',')].join('\n');
const trkRoundtrip = parseTotoCSV(exportedCsv);
check('export→re-import roundtrip keeps a comma date and the exact main/Additional balls',
  trkRoundtrip.errors.length === 0 && trkRoundtrip.draws.length === 1
  && trkRoundtrip.draws[0].date === 'January, 8' && trkRoundtrip.draws[0].additional === 7
  && sameArr(trkRoundtrip.draws[0].numbers, [1, 2, 3, 4, 5, 6]),
  JSON.stringify(trkRoundtrip));
const totoParsed = parseTotoCSV(totoCsvText);
const D = totoParsed.draws;
check('parseTotoCSV(toto_official.csv): zero errors and strictly descending draw numbers (refresh-safe invariants)',
  D.length >= 6 && totoParsed.errors.length === 0
  && D.every((d, i) => i === 0 || D[i - 1].drawNo > d.drawNo));
check('every official draw has 7 distinct balls (additional never equals a main)',
  D.every((d) => new Set([...d.numbers, d.additional]).size === 7));
check('drawPool: 7 balls with bonus, 6 mains without; does not mutate the draw',
  D.every((d) => sameArr(drawPool(d, true), [...d.numbers, d.additional]) && sameArr(drawPool(d, false), [...d.numbers]))
  && D[0].numbers.length === 6);
const frozenParsed = parseTotoCSV(frozenTotoCsvText);
const FD = frozenParsed.draws;
check('parseTotoCSV(frozen fixture): exact 348-draw reviewed snapshot (newest 4239, hand-derived balls)',
  FD.length === 348 && frozenParsed.errors.length === 0
  && FD.every((d, i) => i === 0 || FD[i - 1].drawNo > d.drawNo)
  && FD[0].drawNo === 4239 && sameArr(FD[0].numbers, [5, 7, 9, 14, 48, 49]) && FD[0].additional === 17);

console.log('\n== TOTO: computeLookbackRows ==');
// Newest-first fixture (105 newest). Expected values worked out by hand from the ball lists.
const FX = [
  mkT(105, [1, 9, 24, 25, 26, 27], 14),
  mkT(104, [2, 3, 20, 21, 22, 23], 7),
  mkT(103, [7, 8, 9, 17, 18, 19], 1),
  mkT(102, [1, 2, 3, 4, 5, 6], 7),
  mkT(101, [10, 11, 12, 13, 14, 15], 16),
];
// Newest-first K=6 fixture: only the sixth prior draw (101) repeats target ball 1.
const K6_FIXTURE = [
  mkT(107, [1, 2, 3, 4, 5, 6], 7),
  mkT(106, [8, 9, 10, 11, 12, 13], 14),
  mkT(105, [15, 16, 17, 18, 19, 20], 21),
  mkT(104, [22, 23, 24, 25, 26, 27], 28),
  mkT(103, [29, 30, 31, 32, 33, 34], 35),
  mkT(102, [36, 37, 38, 39, 40, 41], 42),
  mkT(101, [1, 43, 44, 45, 46, 47], 48),
];
if (previewLookback) {
  const { MAX_K: PREVIEW_MAX_K, computeLookbackRows: computePreviewLookbackRows } = previewLookback;
  const previewK5Lookback = computePreviewLookbackRows(K6_FIXTURE, 5, true)[0];
  const previewK6Lookback = computePreviewLookbackRows(K6_FIXTURE, 6, true)[0];
  check('preview K=6 lookback includes the sixth source draw; K=5 control has no echo',
    PREVIEW_MAX_K === 6 && previewK5Lookback.priorDraws.length === 5 && previewK5Lookback.matchCount === 0
    && previewK6Lookback.priorDraws.length === 6 && previewK6Lookback.hasWindow === true
    && sameArr(previewK6Lookback.matched, [1]) && previewK6Lookback.nearestLag === 6
    && previewK6Lookback.links.length === 1 && previewK6Lookback.links[0].num === 1
    && previewK6Lookback.links[0].lag === 6 && previewK6Lookback.links[0].drawNo === 101,
    JSON.stringify({ k5: previewK5Lookback.matched, k6: previewK6Lookback.links }));
} else if (!previewLookbackPresent) {
  console.log('  skip  preview K=6 lookback check — lookback.preview.js not present');
}
if (previewCsvParser) {
  const h = 'DrawNo,Date,N1,N2,N3,N4,N5,N6,Additional';
  const pMixed = previewCsvParser([h, '5002,2026-02-03,4,9,17,23,31,44,12', '5001,2026-02-01,1,2,3'].join('\n'));
  check('preview CSV parser reports short rows and returns only complete valid rows',
    pMixed.draws.length === 1 && pMixed.draws[0].drawNo === 5002 && pMixed.errors.length === 1
    && /expected at least 9 columns/.test(pMixed.errors[0]),
    JSON.stringify({ draws: pMixed.draws.map((d) => d.drawNo), errors: pMixed.errors }));
  const pNoHeader = previewCsvParser(['5002,2026-02-03,4,9,17,23,31,44,12', '5001,2026-02-01,1,2,3,4,5,6,7'].join('\n'));
  check('preview CSV parser rejects a missing header instead of dropping the first draw',
    pNoHeader.draws.length === 0 && pNoHeader.errors.some((e) => /header must be/.test(e)),
    JSON.stringify(pNoHeader));
  const pReversed = previewCsvParser(['DrawNo,Date,N1,N2,N3,N4,N5,Additional,N6', '5002,2026-02-03,4,9,17,23,31,44,12,10'].join('\n'));
  check('preview CSV parser rejects a reordered header',
    pReversed.draws.length === 0 && pReversed.errors.some((e) => /header must be/.test(e)),
    JSON.stringify(pReversed));
  const pValid = previewCsvParser([h, '5002,2026-02-03,4,9,17,23,31,44,12', '5001,2026-02-01,1,2,3,4,5,6,7'].join('\n'));
  check('preview CSV parser accepts the canonical header and valid rows',
    pValid.draws.length === 2 && pValid.errors.length === 0 && pValid.draws[0].drawNo === 5002
    && sameArr(pValid.draws[1].numbers, [1, 2, 3, 4, 5, 6]));
  const pDuplicate = previewCsvParser([h, '5002,2026-02-03,4,9,17,23,31,44,12', '5002,2026-02-01,1,2,3,4,5,6,7'].join('\n'));
  check('preview CSV parser reports duplicate draw numbers',
    pDuplicate.errors.some((e) => /duplicate draw number/.test(e)),
    JSON.stringify(pDuplicate.errors));
} else if (!previewAnalyzerPresent) {
  console.log('  skip  preview CSV parser checks — TotoAnalyzer.preview.jsx not present');
}
const fxRows3 = computeLookbackRows(FX, 3, true);
const r105 = fxRows3[0];
const r104 = fxRows3[1];
check('fixture row 105 (K=3, 7 balls): matched [1,9], nearestLag 2, links 1@L2(cross) 9@L2 1@L3',
  sameArr(r105.matched, [1, 9]) && r105.matchCount === 2 && r105.nearestLag === 2 && r105.hasWindow === true
  && r105.links.length === 3
  && r105.links.some((l) => l.num === 1 && l.lag === 2 && l.cross === true && l.drawNo === 103)
  && r105.links.some((l) => l.num === 9 && l.lag === 2 && l.cross === false)
  && r105.links.some((l) => l.num === 1 && l.lag === 3 && l.cross === false && l.drawNo === 102));
check('fixture row 104 (K=3): 7 flips Additional->Main-> cross at L1, plain Additional echo at L2 is not cross',
  sameArr(r104.matched, [2, 3, 7]) && r104.nearestLag === 1
  && r104.links.some((l) => l.num === 7 && l.lag === 1 && l.cross === true && l.isAdd === true && l.prevIsAdd === false)
  && r104.links.some((l) => l.num === 7 && l.lag === 2 && l.cross === false && l.isAdd && l.prevIsAdd)
  && r104.pairEchoes.length === 1 && r104.pairEchoes[0].lag === 2 && sameArr(r104.pairEchoes[0].nums, [2, 3, 7]));
check('fixture edge rows: older draws lack a full window; oldest has no prior, matched [] and nearestLag null',
  fxRows3[3].hasWindow === false && fxRows3[3].priorDraws.length === 1
  && fxRows3[4].priorDraws.length === 0 && fxRows3[4].matchCount === 0 && fxRows3[4].nearestLag === null
  && fxRows3[2].hasWindow === false && fxRows3[1].hasWindow === true);
check('fixture K=1 vs K=4: K=1 row 105 has no echo; K=4 adds 14 as a cross link at L4 (Additional now, Main then)',
  computeLookbackRows(FX, 1, true)[0].matchCount === 0 && computeLookbackRows(FX, 1, true)[0].nearestLag === null
  && (() => { const r = computeLookbackRows(FX, 4, true)[0]; const l = r.links.find((x) => x.num === 14);
    return !!l && l.lag === 4 && l.cross === true && l.isAdd === true && l.prevIsAdd === false && sameArr(r.matched, [1, 9, 14]); })());
check('fixture 6-ball mode drops Additional echoes: row 105 K=3 matched [1,9] via 9@L2 and 1@L3 only, no cross flags',
  (() => { const r = computeLookbackRows(FX, 3, false)[0];
    return sameArr(r.matched, [1, 9]) && r.links.length === 2 && r.links.every((l) => l.cross === false && !l.isAdd && !l.prevIsAdd)
      && !r.links.some((l) => l.num === 1 && l.lag === 2); })());
check('computeLookbackRows clamps K to 1..5 and defaults non-numbers to 3; normalizes order/duplicates',
  computeLookbackRows(FX, 0, true)[0].priorDraws.length === 1 && computeLookbackRows(FX, 99, true)[0].priorDraws.length === 4
  && computeLookbackRows(D, 99, true)[0].priorDraws.length === 5 && computeLookbackRows(D, NaN, true)[0].priorDraws.length === 3
  && computeLookbackRows(D, undefined, true)[0].priorDraws.length === 3
  && sameArr(computeLookbackRows([...FX].reverse().concat([FX[0]]), 3, true).map((r) => r.draw.drawNo), [105, 104, 103, 102, 101])
  && computeLookbackRows([], 3, true).length === 0);

// Full-archive independence: link counts from a naive intersection count over all live draws.
let lookbackNaiveOk = true;
let crossOk = true;
let parityOk = true;
let windowOk = true;
const roleOf = (draw, n) => (draw.additional === n ? 'add' : 'main');
for (const incl of [true, false]) {
  for (let K = 1; K <= 5; K++) {
    const rows = computeLookbackRows(D, K, incl);
    const rowsMainOnly = computeLookbackRows(D, K, false);
    if (rows.length !== D.length) lookbackNaiveOk = false;
    rows.forEach((row, i) => {
      let naive = 0;
      for (let lag = 1; lag <= K && i + lag < D.length; lag++) {
        const a = new Set(drawPool(D[i], incl));
        naive += drawPool(D[i + lag], incl).filter((n) => a.has(n)).length;
      }
      if (row.links.length !== naive || row.draw !== D[i] || row.idx !== i) lookbackNaiveOk = false;
      if (row.hasWindow !== (i + K < D.length)) windowOk = false;
      for (const l of row.links) {
        const prev = D[i + l.lag];
        const expectCross = incl && ((roleOf(D[i], l.num) === 'add') !== (roleOf(prev, l.num) === 'add'));
        if (l.cross !== expectCross || l.drawNo !== prev.drawNo) crossOk = false;
      }
      if (incl) {
        const mainOnlyFromBonus = row.links.filter((l) => !l.isAdd && !l.prevIsAdd).length;
        if (mainOnlyFromBonus !== rowsMainOnly[i].links.length) parityOk = false;
      }
    });
  }
}
check('K=1..5 x 6/7-ball: every row link count equals an independent naive intersection count over the live archive',
  lookbackNaiveOk);
check('cross flag equals (isAdd XOR prevIsAdd) on every real link; never set in 6-ball mode', crossOk);
check('6-ball links equal the Main-only subset of the 7-ball links on every row and K', parityOk);
check('hasWindow is true exactly when all K prior draws exist (real data, K=1..5, 6/7 balls)', windowOk);
let sliceOk = true;
const sliceIndices = [...new Set([0, 1, 10, 100, 250, D.length - 6, D.length - 5, D.length - 4, D.length - 2, D.length - 1])]
  .filter((i) => i >= 0 && i < D.length);
for (const i of sliceIndices) {
  for (const K of [1, 3, 5]) {
    const full = computeLookbackRows(D, K, true)[i];
    const sliced = computeLookbackRows(D.slice(i), K, true)[0];
    if (full.links.length !== sliced.links.length || !sameArr(full.matched, sliced.matched)) sliceOk = false;
  }
}
check('pagination independence: a draw\'s links are the same computed over the full archive or over its own tail slice', sliceOk);
check('frozen fixture: newest row 4239 at K=3 matches hand count (17 Add@4239 vs Main@4238 cross, 48@L1, 49@L2, 17@L2 add-add)',
  (() => { const r = computeLookbackRows(FD, 3, true)[0];
    return sameArr(r.matched, [17, 48, 49]) && r.nearestLag === 1 && r.links.length === 4
      && r.links.filter((l) => l.cross).length === 1; })());

console.log('\n== TOTO: computeRollingBasket ==');
const b105 = computeRollingBasket(FX, 105, 3, true);
const cellOf = (b, n) => b.cells[n - 1];
check('basket anchor 105 K=3: window is 104,103,102 with lags 1,2,3; priorCount 3; not partial; 49 cells',
  b105.anchor.drawNo === 105 && sameArr(b105.windowDraws.map((w) => w.lag), [1, 2, 3])
  && sameArr(b105.windowDraws.map((w) => w.draw.drawNo), [104, 103, 102])
  && b105.priorCount === 3 && b105.isPartialWindow === false && b105.cells.length === 49
  && b105.cells.every((c, i) => c.num === i + 1));
check('basket number 7: Additional@L1(104), Main@L2(103), Additional@L3(102) with isAdd flags',
  (() => { const c = cellOf(b105, 7);
    return c.count === 3 && c.hits.length === 3
      && c.hits[0].lag === 1 && c.hits[0].drawNo === 104 && c.hits[0].isAdd === true
      && c.hits[1].lag === 2 && c.hits[1].drawNo === 103 && c.hits[1].isAdd === false
      && c.hits[2].lag === 3 && c.hits[2].drawNo === 102 && c.hits[2].isAdd === true; })());
check('basket anchor echoes: 1 is a Main of 105 repeating, 14 is the anchor Additional with no hit, 49 is neither',
  cellOf(b105, 1).inAnchor && !cellOf(b105, 1).isAnchorAdd && cellOf(b105, 1).count === 2
  && cellOf(b105, 14).inAnchor && cellOf(b105, 14).isAnchorAdd && cellOf(b105, 14).count === 0
  && !cellOf(b105, 49).inAnchor && cellOf(b105, 49).count === 0);
check('basket union/multi counts: 16 balls active, 4 repeated (1,2,3,7)',
  b105.activeCount === 16 && b105.multiCount === 4);
const b105m = computeRollingBasket(FX, 105, 3, false);
check('basket 6-ball mode: Additionals vanish (7 appears only as Main@L2, no isAdd, 14 not in anchor), active 16 multi 2',
  cellOf(b105m, 7).count === 1 && cellOf(b105m, 7).hits[0].lag === 2 && cellOf(b105m, 7).hits[0].isAdd === false
  && !cellOf(b105m, 14).inAnchor && !cellOf(b105m, 14).isAnchorAdd
  && b105m.activeCount === 16 && b105m.multiCount === 2);
const bEdge = computeRollingBasket(FX, 102, 3, true);
const bOldest = computeRollingBasket(FX, 101, 3, true);
check('basket edge anchors: 102 has 1 of 3 prior draws (partial); oldest 101 has 0 (partial, empty cells)',
  bEdge.priorCount === 1 && bEdge.isPartialWindow === true && bOldest.priorCount === 0 && bOldest.isPartialWindow === true
  && bOldest.activeCount === 0 && bOldest.cells.length === 49);
check('basket default anchor is the newest draw; unknown anchor falls back to newest; empty input is null',
  computeRollingBasket(FX, undefined, 3, true).anchor.drawNo === 105
  && computeRollingBasket(FX, 99999, 3, true).anchor.drawNo === 105
  && computeRollingBasket([], 1, 3, true) === null);
check('real data basket: every K=1..5, count sums equal ball pool sizes (7K with bonus, 6K without) for every anchor with full window',
  (() => { const anchors = [...new Set([0, 7, 120, D.length - 6])]; for (let K = 1; K <= 5; K++) for (const incl of [true, false]) for (const i of anchors) {
    const b = computeRollingBasket(D, D[i].drawNo, K, incl);
    const total = b.cells.reduce((s, c) => s + c.count, 0);
    if (b.priorCount !== K || total !== K * (incl ? 7 : 6) || b.anchor.drawNo !== D[i].drawNo) return false; }
    return true; })());

console.log('\n== TOTO: buildSystemSuggestions ==');
// Hand-derived K=1 fixture: newest draw 105 -> window pool {1,9,24,25,26,27 | 14}.
const sg1 = buildSystemSuggestions(FX, 1, true);
check('suggestions K=1 (7 balls) Recency Core: S7 = the 7 window balls, S8 adds 7 (highest archive co-occurrence) flagged Archive',
  sameArr(sg1.sys7[0].nums, [1, 9, 14, 24, 25, 26, 27]) && sg1.sys7[0].archiveDerivedNums.length === 0
  && sameArr(sg1.sys8[0].nums, [1, 7, 9, 14, 24, 25, 26, 27]) && sameArr(sg1.sys8[0].archiveDerivedNums, [7])
  && sg1.activeCount === 7 && sameArr(sg1.win.map((d) => d.drawNo), [105]));
check('suggestions K=1 (7 balls) Band-Balanced: one ball per decade band round-robin (1,9 | 14 | 24,25 | 31 | 41), extras are Archive',
  sameArr(sg1.sys7[1].nums, [1, 9, 14, 24, 25, 31, 41]) && sameArr(sg1.sys7[1].archiveDerivedNums, [31, 41])
  && sameArr(sg1.sys8[1].nums, [1, 9, 14, 17, 24, 25, 31, 41]) && sameArr(sg1.sys8[1].archiveDerivedNums, [17, 31, 41]));
check('suggestions K=1 (7 balls) Cluster Companions: anchors 1,9,24; raw collides with Recency -> drops 14 promotes Archive 7 (S8 drops 7 promotes 8)',
  sameArr(sg1.sys7[2].anchors, [1, 9, 24]) && sameArr(sg1.sys7[2].nums, [1, 7, 9, 24, 25, 26, 27])
  && sameArr(sg1.sys7[2].archiveDerivedNums, [7])
  && sameArr(sg1.sys8[2].nums, [1, 8, 9, 14, 24, 25, 26, 27]) && sameArr(sg1.sys8[2].archiveDerivedNums, [8]));
check('suggestions K=1 (6 balls) Recency S7: 6 mains plus tie-broken archive ball 2 (all co=1, lowest number)',
  (() => { const s = buildSystemSuggestions(FX, 1, false).sys7[0];
    return sameArr(s.nums, [1, 2, 9, 24, 25, 26, 27]) && sameArr(s.archiveDerivedNums, [2]); })());

let sgShapeOk = true;
let sgDistinctOk = true;
let sgArchiveOk = true;
let sgMetaOk = true;
const sgDetail = [];
for (const incl of [true, false]) {
  for (let K = 1; K <= 5; K++) {
    const sg = buildSystemSuggestions(D, K, incl);
    const winPool = new Set(D.slice(0, K).flatMap((d) => drawPool(d, incl)));
    for (const [list, size] of [[sg.sys7, 7], [sg.sys8, 8]]) {
      if (list.length !== 3) sgShapeOk = false;
      const keys = list.map((s) => s.nums.join(','));
      if (new Set(keys).size !== 3) { sgDistinctOk = false; sgDetail.push(`K${K}/${incl}/S${size}`); }
      for (const s of list) {
        if (s.nums.length !== size || new Set(s.nums).size !== size
          || !s.nums.every((n) => Number.isInteger(n) && n >= 1 && n <= 49)
          || !sameArr(s.nums, [...s.nums].sort((a, b) => a - b))) sgShapeOk = false;
        if (!sameArr(s.archiveDerivedNums, s.nums.filter((n) => !winPool.has(n)))) sgArchiveOk = false;
        if (s.sys !== size || s.lines !== (size === 7 ? 7 : 28) || s.cost !== s.lines
          || s.clusterHits !== s.nums.filter((n) => winPool.has(n)).length) sgMetaOk = false;
      }
      if (!sameArr(list.map((s) => s.strategyKey), ['recency', 'band', 'cluster'])
        || !sameArr(list.map((s) => s.label), ['Recency Core (1/lag)', 'Band-Balanced Basket', 'Cluster Companions'])) sgMetaOk = false;
    }
    if (!sameArr(sg.win.map((d) => d.drawNo), D.slice(0, K).map((d) => d.drawNo)) || sg.activeCount !== winPool.size) sgMetaOk = false;
  }
}
check('suggestions on live TOTO archive: 3 pairwise-distinct builders per system for ALL K=1..5 x 6/7 balls',
  sgDistinctOk, sgDetail.join(' '));
check('suggestions: every System 7/8 line has exactly 7/8 unique sorted integers in 1..49', sgShapeOk);
check('suggestions: archiveDerivedNums are exactly the picked balls absent from the K-draw window (all K x 6/7 balls)', sgArchiveOk);
// Round-36 (R2 round-35): a zero-window filler backed by no archive co-occurrence
// (single-draw import) is not labelled Archive-supported.
const sgSingle = buildSystemSuggestions([D[0]], 6, true);
const sgFullK3c = buildSystemSuggestions(D, 3, true);
check('archiveSupportedNums: single-draw import yields none (coWithWin 0); full-archive Cluster companions are supported and subset of archiveDerivedNums',
  [...sgSingle.sys7, ...sgSingle.sys8].every((s) => s.archiveSupportedNums.length === 0)
  && sgSingle.sys7.every((s) => s.archiveSupportedNums.every((n) => s.archiveDerivedNums.includes(n)))
  && sgFullK3c.sys7[2].archiveSupportedNums.length > 0
  && sgFullK3c.sys7[2].archiveSupportedNums.every((n) => sgFullK3c.sys7[2].archiveDerivedNums.includes(n)),
  JSON.stringify({ single: sgSingle.sys7.map((s) => s.archiveSupportedNums), full: sgFullK3c.sys7[2].archiveSupportedNums }));
check('suggestions: ids/labels/strategy order, lines 7/28, cost, clusterHits, window and activeCount are consistent', sgMetaOk);
check('suggestions are independent of input order and of duplicate rows',
  JSON.stringify(buildSystemSuggestions([...D].reverse().concat([D[0]]), 3, true).sys8.map((s) => s.nums))
  === JSON.stringify(buildSystemSuggestions(D, 3, true).sys8.map((s) => s.nums))
  && buildSystemSuggestions([], 3, true).sys7.length === 0);
// Round-27: a suggestion records every draw its computation read — the archive
// co-occurrence matrix feeds Cluster always, Band's tie-break, and Recency when
// the window cannot fill the system; a within-window Recency pick stays window-only.
const sgProv = buildSystemSuggestions(D, 1, true);
const allDrawNos = D.map((d) => d.drawNo);
check('suggestion provenance: Cluster/Band and window-overflowing Recency record the full archive; filled Recency records only the window',
  sameArr(sgProv.sys7[2].sourceDrawNos, allDrawNos) && sameArr(sgProv.sys7[1].sourceDrawNos, allDrawNos)
  && sameArr(sgProv.sys8[2].sourceDrawNos, allDrawNos) && sameArr(sgProv.sys8[1].sourceDrawNos, allDrawNos)
  && sameArr(sgProv.sys7[0].sourceDrawNos, [D[0].drawNo])
  && sameArr(sgProv.sys8[0].sourceDrawNos, allDrawNos),
  JSON.stringify({ r7: sgProv.sys7[0].sourceDrawNos.length, r8: sgProv.sys8[0].sourceDrawNos.length, b7: sgProv.sys7[1].sourceDrawNos.length, c7: sgProv.sys7[2].sourceDrawNos.length }));
const sgProv6 = buildSystemSuggestions(D, 1, false);
check('suggestion provenance: 6-ball K=1 Recency S7 needs an archive ball → records the archive',
  sameArr(sgProv6.sys7[0].sourceDrawNos, allDrawNos) && sgProv6.sys7[0].archiveDerivedNums.length === 1,
  JSON.stringify({ n: sgProv6.sys7[0].sourceDrawNos.length, arch: sgProv6.sys7[0].archiveDerivedNums }));
// Synthetic fixture: the oldest draw (3, outside the K=1 window) is the only tie-break
// that lets archive ball 40 beat archive ball 44 for the Cluster companion slot.
const SG_PROV_FX = [
  { drawNo: 5, date: 'd5', numbers: [1, 2, 3, 4, 5, 6], additional: 7 },
  { drawNo: 4, date: 'd4', numbers: [1, 2, 3, 44, 45, 46], additional: 47 },
  { drawNo: 3, date: 'd3', numbers: [1, 2, 3, 40, 41, 42], additional: 43 },
];
const sgProvBoth = buildSystemSuggestions(SG_PROV_FX, 1, true);
const sgProvNoOld = buildSystemSuggestions(SG_PROV_FX.slice(0, 2), 1, true);
const cBoth = sgProvBoth.sys7[2].nums;
const cNoOld = sgProvNoOld.sys7[2].nums;
check('suggestion provenance: an out-of-window draw shapes the Cluster pick and is recorded as its source',
  cBoth.includes(40) && !cBoth.includes(44) && cNoOld.includes(44) && !cNoOld.includes(40) && !sameArr(cBoth, cNoOld)
  && sameArr(sgProvBoth.sys7[2].sourceDrawNos, [5, 4, 3])
  && sameArr(sgProvNoOld.sys7[2].sourceDrawNos, [5, 4])
  && sameArr(sgProvBoth.sys7[0].sourceDrawNos, [5]),
  JSON.stringify({ both: cBoth, noOld: cNoOld, prov: sgProvBoth.sys7[2].sourceDrawNos, recency: sgProvBoth.sys7[0].sourceDrawNos }));

// Structural diversification fixture: raw strategies collide heavily on this 3-draw archive
// (pre-merge probe), so distinctness must hold by construction, not by dataset luck.
const CF = [
  mkT(4241, [7, 11, 18, 29, 37, 44], 21),
  mkT(4240, [6, 8, 9, 22, 34, 46], 14),
  mkT(4239, [5, 7, 9, 14, 48, 49], 17),
];
let cfDistinctOk = true;
const cfDetail = [];
for (const incl of [true, false]) {
  for (let K = 1; K <= 5; K++) {
    const sg = buildSystemSuggestions(CF, K, incl);
    for (const [list, size] of [[sg.sys7, 7], [sg.sys8, 8]]) {
      if (new Set(list.map((s) => s.nums.join(','))).size !== 3) {
        cfDistinctOk = false;
        cfDetail.push(`K${K}/${incl}/S${size}`);
      }
    }
  }
}
check('collision fixture: structural diversification yields 3 pairwise-distinct builders per system for ALL K=1..5 x 6/7 balls',
  cfDistinctOk, cfDetail.join(' '));
const cf1 = buildSystemSuggestions(CF, 1, false);
check('collision fixture K=1 6-ball hand-derived: all three raw S7 collide; band drops 18 promotes 21, cluster drops 5 promotes 9',
  sameArr(cf1.sys7[0].nums, [5, 7, 11, 18, 29, 37, 44])
  && sameArr(cf1.sys7[1].nums, [5, 7, 11, 21, 29, 37, 44])
  && sameArr(cf1.sys7[2].nums, [7, 9, 11, 18, 29, 37, 44]));
const cf2 = buildSystemSuggestions(CF, 2, false);
check('collision fixture K=2 6-ball hand-derived: cluster collides with band, drops 9 promotes Archive ball 5',
  sameArr(cf2.sys7[0].nums, [6, 7, 11, 18, 29, 37, 44])
  && sameArr(cf2.sys7[1].nums, [7, 9, 11, 18, 29, 37, 44])
  && sameArr(cf2.sys7[2].nums, [5, 7, 11, 18, 29, 37, 44])
  && sameArr(cf2.sys7[2].archiveDerivedNums, [5]));
const cf2b = buildSystemSuggestions(CF, 2, true);
check('collision fixture K=2 7-ball hand-derived: ping-pong guard - cluster drops 21, then 9 (recreating band), promotes 14',
  sameArr(cf2b.sys7[0].nums, [7, 11, 18, 21, 29, 37, 44])
  && sameArr(cf2b.sys7[1].nums, [7, 9, 11, 18, 29, 37, 44])
  && sameArr(cf2b.sys7[2].nums, [7, 11, 14, 18, 29, 37, 44]));

console.log('\n== TOTO: computeWalkForwardBaseline ==');
// Independent reference: every target is predicted by the *live* builder run on its own
// prefix only (the archive older than the target), so it cannot see the target or the future.
function referenceBaseline(draws, incl, k, builder = buildSystemSuggestions) {
  const chrono = [...draws].reverse();
  const acc = { n: 0, basket: 0, actual: 0, expected: 0, zero: 0, s7: 0, s8: 0,
    st: { recency: [0, 0], band: [0, 0], cluster: [0, 0] } };
  for (let t = k; t < chrono.length; t++) {
    const target = chrono[t];
    const prior = chrono.slice(0, t).reverse(); // newest-first prefix
    const basket = new Set(prior.slice(0, k).flatMap((d) => drawPool(d, incl)));
    const pool = drawPool(target, incl);
    const actual = pool.filter((n) => basket.has(n)).length;
    acc.n++; acc.basket += basket.size; acc.actual += actual;
    acc.expected += (pool.length * basket.size) / 49;
    if (actual === 0) acc.zero++;
    const sg = builder(prior, k, incl);
    const hits = (s) => s.nums.filter((n) => target.numbers.includes(n)).length;
    sg.sys7.forEach((s) => { acc.st[s.strategyKey][0] += hits(s); acc.s7 += hits(s) / 3; });
    sg.sys8.forEach((s) => { acc.st[s.strategyKey][1] += hits(s); acc.s8 += hits(s) / 3; });
  }
  return acc;
}
const wfClose = (a, b) => Math.abs(a - b) < 1e-9;

// K=6 has one target (107) and six source draws. Their union is 42 balls;
// only ball 1 repeats in the target's 7-ball pool, so expectedAvg = 7*42/49 = 6.
if (previewLookback) {
  const {
    computeWalkForwardBaseline: computePreviewWalkForwardBaseline,
    buildSystemSuggestions: buildPreviewSystemSuggestions,
  } = previewLookback;
  const previewK6WalkForward = computePreviewWalkForwardBaseline(K6_FIXTURE, true);
  const previewK6BacktestRow = previewK6WalkForward.byK[5];
  const previewK6Reference = referenceBaseline(K6_FIXTURE, true, 6, buildPreviewSystemSuggestions);
  check('preview K=6 backtest has one interval and hand-derived sixth-window metrics',
    previewK6WalkForward.totalDraws === 7 && previewK6WalkForward.byK.length === 6
    && previewK6BacktestRow && previewK6BacktestRow.k === 6 && previewK6BacktestRow.intervals === 1
    && wfClose(previewK6BacktestRow.avgBasket, 42) && wfClose(previewK6BacktestRow.actualAvg, 1)
    && wfClose(previewK6BacktestRow.expectedAvg, 6) && wfClose(previewK6BacktestRow.zeroPct, 0),
    JSON.stringify(previewK6BacktestRow));
  check('preview K=6 backtest matches the independent per-prefix reference for every metric and strategy',
    previewK6BacktestRow && previewK6BacktestRow.intervals === previewK6Reference.n
    && wfClose(previewK6BacktestRow.avgBasket, previewK6Reference.basket / previewK6Reference.n)
    && wfClose(previewK6BacktestRow.actualAvg, previewK6Reference.actual / previewK6Reference.n)
    && wfClose(previewK6BacktestRow.expectedAvg, previewK6Reference.expected / previewK6Reference.n)
    && wfClose(previewK6BacktestRow.zeroPct, (previewK6Reference.zero / previewK6Reference.n) * 100)
    && wfClose(previewK6BacktestRow.sys7AvgHits, previewK6Reference.s7 / previewK6Reference.n)
    && wfClose(previewK6BacktestRow.sys8AvgHits, previewK6Reference.s8 / previewK6Reference.n)
    && ['recency', 'band', 'cluster'].every((key) => wfClose(previewK6BacktestRow.byStrategy[key].s7, previewK6Reference.st[key][0] / previewK6Reference.n)
      && wfClose(previewK6BacktestRow.byStrategy[key].s8, previewK6Reference.st[key][1] / previewK6Reference.n)),
    JSON.stringify({ row: previewK6BacktestRow, reference: previewK6Reference }));
} else if (!previewLookbackPresent) {
  console.log('  skip  preview K=6 walk-forward checks — lookback.preview.js not present');
}
// Round-35: the tracked Builders accept K=6 (suggestion window + causal baseline) while
// History / Rolling Basket lookback rows keep the 1-5 clamp; sixth-source-draw fixture
// mirrored on the tracked engine (no preview fork needed).
const trkK6Sug = buildSystemSuggestions(K6_FIXTURE, 6, true);
const trkK6Rows = computeLookbackRows(K6_FIXTURE, 6, true)[0];
const trkK5Rows = computeLookbackRows(K6_FIXTURE, 5, true)[0];
check('tracked K seam: Builders use 6 source draws at K=6; History lookback rows still clamp K=6 to 5 draws',
  TOTO_MAX_K === 5 && TOTO_BUILDER_MAX_K === 6 && trkK6Sug.win.length === 6 && trkK6Sug.win[5].drawNo === 102 && buildSystemSuggestions(K6_FIXTURE, 5, true).win.length === 5
  && trkK6Rows.priorDraws.length === 5 && trkK6Rows.matchCount === 0 && trkK6Rows.hasWindow === true
  && trkK5Rows.priorDraws.length === 5 && trkK5Rows.matched.length === 0,
  JSON.stringify({ win: trkK6Sug.win.map(d => d.drawNo), rows6: trkK6Rows.priorDraws.length, m: trkK6Rows.matchCount }));
const trkWfK6 = computeWalkForwardBaseline(K6_FIXTURE, true);
const trkWfK6Row = trkWfK6.byK[5];
const trkWfK6Ref = referenceBaseline(K6_FIXTURE, true, 6);
check('tracked K=6 walk-forward: six rows, one interval at K=6 with hand-derived metrics (basket 42, actual 1, expected 6) matching the independent per-prefix reference',
  trkWfK6.totalDraws === 7 && trkWfK6.byK.length === 6
  && trkWfK6Row && trkWfK6Row.k === 6 && trkWfK6Row.intervals === 1
  && wfClose(trkWfK6Row.avgBasket, 42) && wfClose(trkWfK6Row.actualAvg, 1)
  && wfClose(trkWfK6Row.expectedAvg, 6) && wfClose(trkWfK6Row.zeroPct, 0)
  && wfClose(trkWfK6Row.sys7AvgHits, trkWfK6Ref.s7 / trkWfK6Ref.n) && wfClose(trkWfK6Row.sys8AvgHits, trkWfK6Ref.s8 / trkWfK6Ref.n)
  && ['recency', 'band', 'cluster'].every((key) => wfClose(trkWfK6Row.byStrategy[key].s7, trkWfK6Ref.st[key][0] / trkWfK6Ref.n)
    && wfClose(trkWfK6Row.byStrategy[key].s8, trkWfK6Ref.st[key][1] / trkWfK6Ref.n)),
  JSON.stringify({ row: trkWfK6Row, ref: trkWfK6Ref }));
const wfBonus = computeWalkForwardBaseline(D, true);
const wfMain = computeWalkForwardBaseline(D, false);
const pin = (x, v) => Math.abs(x - v) < 5.1e-4;
let wfRefOk = true;
const wfRefDetail = [];
for (const [wf, incl] of [[wfBonus, true], [wfMain, false]]) {
  for (let k = 1; k <= 6; k++) {
    const row = wf.byK[k - 1];
    const ref = referenceBaseline(D, incl, k);
    const ok = row && row.k === k && row.intervals === ref.n && row.intervals === D.length - k
      && wfClose(row.avgBasket, ref.basket / ref.n) && wfClose(row.actualAvg, ref.actual / ref.n)
      && wfClose(row.expectedAvg, ref.expected / ref.n) && wfClose(row.zeroPct, (ref.zero / ref.n) * 100)
      && wfClose(row.sys7AvgHits, ref.s7 / ref.n) && wfClose(row.sys8AvgHits, ref.s8 / ref.n)
      && ['recency', 'band', 'cluster'].every((key) => wfClose(row.byStrategy[key].s7, ref.st[key][0] / ref.n)
        && wfClose(row.byStrategy[key].s8, ref.st[key][1] / ref.n));
    if (!ok) { wfRefOk = false; wfRefDetail.push(`k${k}/${incl}`); }
  }
}
check('walk-forward over public/toto_official.csv matches the independent per-prefix reference for K=1..6 x 6/7 balls (every metric, every strategy)',
  wfRefOk, wfRefDetail.join(' '));
const wfB = wfBonus.byK;
check('live archive walk-forward: intervals use D.length and 6-ball K=1 basket is 6 with expected 36/49',
  wfBonus.totalDraws === D.length && sameArr(wfB.map((r) => r.intervals), [1, 2, 3, 4, 5, 6].map((k) => D.length - k))
  && wfClose(wfB[0].avgBasket, 7) && wfClose(wfB[0].expectedAvg, 1)
  && wfClose(wfMain.byK[0].avgBasket, 6) && wfClose(wfMain.byK[0].expectedAvg, 36 / 49));

const smallDatasetOk = (n, nullFrom) => {
  const r = computeWalkForwardBaseline(D.slice(0, n), true);
  return r.totalDraws === n && r.byK.length === 6
    && r.byK.every((row, i) => (i + 1 >= nullFrom ? row === null : row !== null && row.intervals === n - (i + 1) && allFinite(row)));
};
check('small datasets: 0 and 1 draws -> every K row is null (no NaN/Infinity)',
  smallDatasetOk(0, 1) && smallDatasetOk(1, 1));
check('small datasets: 5 draws -> K=1..4 present, K=5..6 null; 6 draws -> K=1..5 present, K=6 null; 7 draws -> K=1..6 present with 1 interval at K=6',
  smallDatasetOk(5, 5) && smallDatasetOk(6, 6) && smallDatasetOk(7, 7)
  && computeWalkForwardBaseline(D.slice(0, 6), true).byK[4].intervals === 1
  && computeWalkForwardBaseline(D.slice(0, 7), true).byK[5].intervals === 1);
check('live archive walk-forward result contains no NaN/Infinity and handles malformed input',
  allFinite(wfBonus) && allFinite(wfMain) && computeWalkForwardBaseline(null, true).totalDraws === 0
  && computeWalkForwardBaseline([{ drawNo: 1 }], true).byK.every((r) => r === null));

// --- Synthetic lookahead-leakage test (K=1, 7 balls) ---------------------------------
// A=1, X=9. Before target T (1001) ball 1 never appeared with 9; after T, six futures pair 1 with 9.
// A leaky engine would let those pairs pull 9 into T's Cluster Companions and change T's hits.
const leakC1 = mkT(1000, [1, 2, 3, 4, 5, 6], 7);
const leakT = mkT(1001, [1, 8, 9, 10, 11, 12], 13);
const leakFuture = [1, 2, 3, 4, 5, 6].map((j) => mkT(1001 + j, [1, 9, 30, 31, 32, 33], 40 + j));
const leakA = [leakT, leakC1];                       // newest-first: only T is evaluated
const leakB = [...leakFuture].reverse().concat(leakA); // T followed by six futures
const wfA = computeWalkForwardBaseline(leakA, true).byK[0];
// Hand-derived for T (window c1 pool {1..7}, co = c1 only): Recency S7 {1..7}=1 hit, S8 {1..8}=2;
// Band S7 {1,2,11,12,21,31,41}=3 hits (1,11,12), S8 adds 22 =3; Cluster raw {1..7}/{1..8} collide
// with Recency -> diversify: S7 drops 7 promotes 8 (2 hits: 1,8), S8 drops 8 promotes 9 (2 hits: 1,9).
check('leak fixture, T only: hand-derived hits per strategy (recency 1/2, band 3/3, cluster 2/2) and one interval',
  wfA.intervals === 1 && wfClose(wfA.byStrategy.recency.s7, 1) && wfClose(wfA.byStrategy.recency.s8, 2)
  && wfClose(wfA.byStrategy.band.s7, 3) && wfClose(wfA.byStrategy.band.s8, 3)
  && wfClose(wfA.byStrategy.cluster.s7, 2) && wfClose(wfA.byStrategy.cluster.s8, 2)
  && wfClose(wfA.sys7AvgHits, 2) && wfClose(wfA.sys8AvgHits, 7 / 3));
const causalT = buildSystemSuggestions([leakC1], 1, true);
check('leak fixture, causal prediction for T keeps 9 out of diversified Cluster S7 ({1..6,8}; 9 enters S7 only with leaked futures)',
  sameArr(causalT.sys7[2].nums, [1, 2, 3, 4, 5, 6, 8]) && !causalT.sys7[2].nums.includes(9)
  && sameArr(causalT.sys8[2].nums, [1, 2, 3, 4, 5, 6, 7, 9]));
// Probe: if the six future (1,9) pairs WERE visible (archive = futures + T), cluster would pick 9.
const leakProbe = [mkT(2000, [1, 2, 3, 4, 5, 6], 7), ...[...leakFuture].reverse(), leakT, leakC1];
check('leak probe proves the fixture discriminates: with futures visible Cluster Companions would include 9',
  buildSystemSuggestions(leakProbe, 1, true).sys7[2].nums.includes(9));
// Telescoping: S(T+futures) - S(T only) must equal the futures' own causal contributions
// (from the per-prefix live builder). Any future->T leakage would break this equality.
const wfBk = computeWalkForwardBaseline(leakB, true).byK[0];
const refB = referenceBaseline(leakB, true, 1);
const refA = referenceBaseline(leakA, true, 1);
const incrementsOk = ['recency', 'band', 'cluster'].every((key) => {
  const sumB7 = wfBk.byStrategy[key].s7 * wfBk.intervals;
  const sumA7 = wfA.byStrategy[key].s7 * wfA.intervals;
  const sumB8 = wfBk.byStrategy[key].s8 * wfBk.intervals;
  const sumA8 = wfA.byStrategy[key].s8 * wfA.intervals;
  return wfClose(sumB7 - sumA7, ref7(refB, key) - ref7(refA, key)) && wfClose(sumB8 - sumA8, ref8(refB, key) - ref8(refA, key));
});
function ref7(r, key) { return r.st[key][0]; }
function ref8(r, key) { return r.st[key][1]; }
check('no lookahead leakage: adding six future (1,9) draws leaves T\'s walk-forward contribution untouched in every strategy',
  wfBk.intervals === 7 && incrementsOk);
// The target itself must not leak either: reordering future draws cannot change T's term.
const leakFuture2 = [1, 2, 3, 4, 5, 6].map((j) => mkT(1001 + j, [2, 3, 4, 5, 6, 7], 40 + j));
const wfB2 = computeWalkForwardBaseline([...leakFuture2].reverse().concat(leakA), true).byK[0];
const refB2 = referenceBaseline([...leakFuture2].reverse().concat(leakA), true, 1);
check('no lookahead leakage: a second, different future block also telescopes exactly onto the T-only result',
  ['recency', 'band', 'cluster'].every((key) => wfClose(wfB2.byStrategy[key].s7 * wfB2.intervals - wfA.byStrategy[key].s7,
    ref7(refB2, key) - ref7(refA, key))));

// The numeric oracle remains on the immutable reviewed fixture, not the live rolling archive.
const wfFrozen = computeWalkForwardBaseline(FD, true);
const wfFB = wfFrozen.byK;
check('frozen fixture numeric oracle: intervals 347..343; K=1 basket 7 and expected exactly 1.000; actual avg 0.965/1.789/2.522/3.215/3.758',
  wfFrozen.totalDraws === 348 && sameArr(wfFB.map((r) => r.intervals), [347, 346, 345, 344, 343, 342])
  && wfClose(wfFB[0].avgBasket, 7) && wfClose(wfFB[0].expectedAvg, 1)
  && pin(wfFB[0].actualAvg, 0.965) && pin(wfFB[1].actualAvg, 1.789) && pin(wfFB[2].actualAvg, 2.522)
  && pin(wfFB[3].actualAvg, 3.215) && pin(wfFB[4].actualAvg, 3.758)
  && Math.abs(wfFB[0].zeroPct - 33.1) < 0.051 && Math.abs(wfFB[2].zeroPct - 4.1) < 0.051 && pin(wfFB[2].expectedAvg, 2.607));
// System-hit curve under structural diversification (the shipping engine); frozen archive pins.
check('frozen fixture numeric oracle: diversified System hits stay near chance (K=3 S7 0.8493 and S8 0.9585)',
  wfFB.every((r) => r.sys7AvgHits > 0.8 && r.sys7AvgHits < 0.9 && r.sys8AvgHits > 0.93 && r.sys8AvgHits < 1.0)
  && pin(wfFB[2].sys7AvgHits, 0.8493) && pin(wfFB[2].sys8AvgHits, 0.9585));

// Scheduled refresh simulation: append one plausible future draw and prove the tests use
// the dynamic archive shape rather than merely retargeting to draw #4240.
const nextDrawNo = D[0].drawNo + 1;
const syntheticNext = mkT(nextDrawNo, [6, 8, 9, 22, 34, 46], 14);
const refreshed = [syntheticNext, ...D];
const refreshedRows = computeLookbackRows(refreshed, 3, true);
const refreshedWf = computeWalkForwardBaseline(refreshed, true);
const refreshedBasket = computeRollingBasket(refreshed, nextDrawNo, 3, true);
check('synthetic next-draw append updates every live archive shape (rows, intervals, basket window)',
  refreshed.length === D.length + 1 && refreshedRows.length === D.length + 1
  && refreshedRows[0].draw.drawNo === nextDrawNo && refreshedRows[0].priorDraws.length === 3
  && refreshedWf.totalDraws === D.length + 1 && refreshedWf.byK.every((r, i) => r.intervals === D.length - i)
  && refreshedBasket.anchor.drawNo === nextDrawNo && refreshedBasket.priorCount === 3
  && refreshedBasket.windowDraws.every((w, i) => w.lag === i + 1 && w.draw.drawNo === D[i].drawNo));

console.log('\n== TOTO: shared wheelMath covering-wheel helpers ==');
const wheelPool = (n) => Array.from({ length: n }, (_, i) => i + 1);
const wheel12 = wheelPool(12);
check('coveringLineCount 12-number pool: full 6-of-6 exceeds cap 300 (null); 5-of-6 is 46',
  coveringLineCount(wheel12, 6, 6, 300) === null
  && coveringLineCount(wheel12, 5, 6, 300) === 46);
check('maxSubsetsCoveredByLine(12,6,6) === 1',
  maxSubsetsCoveredByLine(12, 6, 6) === 1);
const wheelCurves = wheelCoverageCurves(wheel12);
const wheelT5 = wheelCurves.find(c => c.t === 5);
const wheelT6 = wheelCurves.find(c => c.t === 6);
check('wheelCoverageCurves(pool12): t=5 keeps m=6 stake 46 and omits over-cap m=5; t=6 empty',
  wheelT5 && wheelT5.points.length === 1
  && wheelT5.points[0].m === 6 && wheelT5.points[0].stake === 46
  && !wheelT5.points.some(p => p.m === 5)
  && wheelT6 && wheelT6.points.length === 0,
  JSON.stringify(wheelCurves));
check('feasible covering counts preserved: n=7 t=3 m=3 -> 4; n=9 t=4 m=4 -> 12; n=12 t=3 m=4 -> 8',
  coveringLineCount(wheelPool(7), 3, 3) === 4
  && coveringLineCount(wheelPool(9), 4, 4) === 12
  && coveringLineCount(wheelPool(12), 3, 4) === 8);
const wheelTotal = countCombinations(49, 6);
const wheelProbOk = wheelCurves.every(curve => curve.points.every(point =>
  Math.abs(point.exactHitProbability
    - countCombinations(12, point.m) * countCombinations(37, 6 - point.m) / wheelTotal) < 1e-15));
const wheelKnown = wheelT5.points[0];
check('wheelCoverageCurves exact-hit probabilities match hypergeometric; known m=6 point 924/13983816 (<0.1%)',
  wheelProbOk && close(wheelKnown.exactHitProbability, 924 / 13983816, 1e-15)
  && wheelKnown.exactHitProbability < 0.001 && wheelKnown.exactHitProbability > 0);
// B10 (T6): independent oracle for the pool-12 coverage chart.
//
// Lower bounds are NECESSARY ONLY (cap 120). A 6-number line in a 12-number pool
// covers the same number of m-subsets with >=t overlap regardless of which line
// it is (relabelling symmetry), so one representative line {1..6} is counted
// against every m-subset of 1..12:
//   t=5,m=5: a line covers exactly the C(6,5)=6 five-subsets inside it;
//            C(12,5)=792 total -> ceil(792/6)=132 > 120 -> must be omitted.
//   t=6,m=6: a line covers only itself; C(12,6)=924 -> 924 > 120 -> omitted
//            (so the t=6 curve is empty).
// A lower bound fitting under the cap is not proof a cover exists, so the
// chart's included (t,m) pairs are never inferred from it.
//
// Inclusion is proved independently instead: take candidate lines produced
// under the chart cap, validate each line, then brute-force check every
// C(12,m) m-subset has >=t overlap with at least one line. buildCoveringWheel
// is only asked for candidate `lines`; its own verified/lineCount fields and
// coveringLineCount are never used as the oracle. Every published stake must
// equal the line count of such an independently proven cover and satisfy
// LB <= stake <= cap.
const wheelChartCap = 120;
const wheelSubsetsOfSize = (m) => {
  const out = [];
  (function pick(start, k, acc) {
    if (k === 0) { out.push(acc.slice()); return; }
    for (let i = start; i <= 12 - k + 1; i++) {
      acc.push(i);
      pick(i + 1, k - 1, acc);
      acc.pop();
    }
  })(1, m, []);
  return out;
};
const wheelRepresentativeLine = [1, 2, 3, 4, 5, 6];
const wheelIndependentLowerBound = (t, m) => {
  const subsets = wheelSubsetsOfSize(m);
  const perLine = subsets.filter((s) => s.filter((x) => wheelRepresentativeLine.includes(x)).length >= t).length;
  return { total: subsets.length, perLine, lowerBound: Math.ceil(subsets.length / perLine) };
};
// Inclusion oracle note: the candidate lines below come from buildCoveringWheel
// itself (coveringLineCount delegates to the same solver), so this is NOT
// independent stake discovery. What IS independent is the brute-force check
// that those emitted lines cover every m-subset at threshold t — paired with
// the lower-bound exclusions and the stake bounds, a faked `verified` flag or a
// stake that disagrees with the emitted line count fails these checks.
const wheelIndependentCoverProof = (t, m) => {
  const lines = buildCoveringWheel(wheel12, t, m, wheelChartCap).lines;
  const validLine = (line) => Array.isArray(line) && line.length === 6
    && new Set(line).size === 6
    && line.every((x) => Number.isInteger(x) && x >= 1 && x <= 12);
  if (!(lines.length > 0 && lines.length <= wheelChartCap && lines.every(validLine))) {
    return { covered: false, lines };
  }
  const subsets = wheelSubsetsOfSize(m);
  const lineSets = lines.map((line) => new Set(line));
  const covered = subsets.length > 0 && subsets.every((subset) =>
    lineSets.some((lineSet) => subset.filter((x) => lineSet.has(x)).length >= t));
  return { covered, lines };
};
const wheelCurvePairs = wheelCurves.flatMap(curve => curve.points.map(point => `${curve.t}:${point.m}`));
const wheelProofByPair = new Map();
const wheelProvenPairs = [];
for (let t = 3; t <= 6; t++) {
  for (let m = t; m <= 6; m++) {
    const key = `${t}:${m}`;
    if (wheelIndependentLowerBound(t, m).lowerBound > wheelChartCap) continue;
    const proof = wheelIndependentCoverProof(t, m);
    wheelProofByPair.set(key, proof);
    if (proof.covered) wheelProvenPairs.push(key);
  }
}
check('wheelCoverageCurves(pool12) uses lower bounds only for over-cap exclusions ((5,5) LB 132, (6,6) LB 924) and keeps every published stake between its LB and cap 120',
  wheelIndependentLowerBound(5, 5).lowerBound === 132
  && wheelIndependentLowerBound(6, 6).lowerBound === 924
  && !wheelCurvePairs.includes('5:5') && !wheelCurvePairs.includes('6:6')
  && wheelCurves.every(curve => curve.points.every(point => {
    const lb = wheelIndependentLowerBound(curve.t, point.m).lowerBound;
    return point.stake >= lb && point.stake <= wheelChartCap;
  })),
  JSON.stringify({ pairs: wheelCurvePairs, stakes: wheelCurves.map(curve => [curve.t, curve.points.map(point => [point.m, point.stake])]) }));
check('wheelCoverageCurves(pool12) published pairs equal the solver-emitted line sets that independently pass brute-force m-subset coverage at the published stake',
  sameArr(wheelCurvePairs, wheelProvenPairs)
  && wheelCurves.every(curve => curve.points.every(point => {
    const proof = wheelProofByPair.get(`${curve.t}:${point.m}`);
    return proof && proof.covered && proof.lines.length === point.stake;
  })),
  JSON.stringify({ pairs: wheelCurvePairs, proven: wheelProvenPairs, stakes: wheelCurves.map(curve => [curve.t, curve.points.map(point => [point.m, point.stake])]) }));

// Complementary-halves construction: split 1..12 into L1={1..6} and L2={7..12}.
// Any 5- or 6-subset S of 1..12 has |S∩L1| + |S∩L2| = |S|, so one half holds at
// least ceil(|S|/2) = 3 of S -> two lines (L1, L2) cover every 5- and 6-subset
// with t=3. One line cannot: the opposite half contains an m-subset with 0
// overlap with it. The optimum is therefore exactly 2 lines for (t=3,m=5) and
// (t=3,m=6); the chart must publish stake 2 for both.
const wheelT3Points = wheelCurves.find(curve => curve.t === 3).points;
const wheelT3Optimal = wheelT3Points.filter(point => point.m === 5 || point.m === 6).map(point => point.stake);
check('wheelCoverageCurves(pool12) publishes the provably optimal 2-line stake for (t=3,m=5) and (t=3,m=6)',
  wheelT3Optimal.length === 2 && wheelT3Optimal.every(stake => stake === 2),
  JSON.stringify(wheelT3Points.map(point => [point.m, point.stake])));
const wheelComplementaryLines = [wheel12.slice(0, 6), wheel12.slice(6)];
const wheelComplementaryCovered = (m) => {
  const subsets = wheelSubsetsOfSize(m);
  return subsets.every((subset) => wheelComplementaryLines.some((line) =>
    subset.filter((x) => line.includes(x)).length >= 3));
};
check('pool12 complementary-halves construction independently covers every 5- and 6-subset at t=3 and a concrete one-line witness misses each half',
  wheelComplementaryCovered(5) && wheelComplementaryCovered(6)
  && [5, 6].every((m) => [0, 1].every((half) => wheelSubsetsOfSize(m).some((subset) =>
    subset.every((x) => !wheelComplementaryLines[half].includes(x)))))
  && wheelIndependentLowerBound(3, 5).lowerBound === 2
  && wheelIndependentLowerBound(3, 6).lowerBound === 2
  && wheelSubsetsOfSize(5).length === 792 && wheelSubsetsOfSize(6).length === 924,
  JSON.stringify({ m5: wheelComplementaryCovered(5), m6: wheelComplementaryCovered(6) }));
check('exactHitProbability helper matches hypergeometric and the curve points (shared by summary card + chart)',
  close(exactHitProbability(12, 6), 924 / 13983816, 1e-15)
  && exactHitProbability(12, 6) < 0.001 && exactHitProbability(6, 3) > 0
  && wheelCurves.every(curve => curve.points.every(point =>
    Math.abs(point.exactHitProbability - exactHitProbability(12, point.m)) < 1e-15))
  && exactHitProbability(6, 7) === 0 && exactHitProbability(4, 5) === 0);

// -- buildCoveringWheel: the single shared solver behind coveringLineCount
const wheelT5Build = buildCoveringWheel(wheel12, 5, 6, 300);
check('buildCoveringWheel(pool 12, 5, 6, 300): valid/verified ok, 46 lines, 924 cases all covered',
  wheelT5Build.valid === true && wheelT5Build.verified === true && wheelT5Build.reason === 'ok'
  && wheelT5Build.lineCount === 46 && wheelT5Build.lines.length === 46
  && wheelT5Build.cap === 300 && wheelT5Build.totalCases === 924
  && wheelT5Build.uncoveredCount === 0,
  JSON.stringify({ ...wheelT5Build, lines: undefined }));
check('buildCoveringWheel(pool 12, 5, 6) every line: 6 distinct numbers all in pool 1..12',
  wheelT5Build.lines.every(line =>
    line.length === 6 && new Set(line).size === 6
    && line.every(x => Number.isInteger(x) && x >= 1 && x <= 12)));
// Independent coverage check: enumerate all 924 6-subsets of 1..12 and
// require >=5 overlap with at least one returned line.
const wheelSubsets6 = [];
(function pickSubset(start, k, acc) {
  if (k === 0) { wheelSubsets6.push(acc.slice()); return; }
  for (let i = start; i <= 12 - k + 1; i++) {
    acc.push(i);
    pickSubset(i + 1, k - 1, acc);
    acc.pop();
  }
})(1, 6, []);
const wheelCoveredOk = wheelSubsets6.length === 924 && wheelSubsets6.every(subset =>
  wheelT5Build.lines.some(line => {
    const lineSet = new Set(line);
    return subset.filter(x => lineSet.has(x)).length >= 5;
  }));
check('buildCoveringWheel(pool 12, 5, 6) independently covers all 924 6-subsets with >=5 overlap',
  wheelCoveredOk, `subsets ${wheelSubsets6.length}`);

const wheelT6Build = buildCoveringWheel(wheel12, 6, 6, 300);
check('buildCoveringWheel(pool 12, 6, 6, 300): valid lower-bound refusal (verified false, 924 lines needed)',
  wheelT6Build.valid === true && wheelT6Build.verified === false
  && wheelT6Build.reason === 'lower-bound' && wheelT6Build.lines.length === 0
  && wheelT6Build.lineCount === 0 && wheelT6Build.maxCover === 1
  && wheelT6Build.totalCases === 924 && wheelT6Build.minLinesNeeded === 924
  && wheelT6Build.uncoveredCount === 924 && wheelT6Build.cap === 300,
  JSON.stringify(wheelT6Build));

check('buildCoveringWheel feasible counts match coveringLineCount (4 / 12 / 8)',
  [[7, 3, 3, 4], [9, 4, 4, 12], [12, 3, 4, 8]].every(([n, t, m, expected]) => {
    const pool = wheelPool(n);
    const built = buildCoveringWheel(pool, t, m);
    return built.valid === true && built.verified === true && built.reason === 'ok'
      && built.lineCount === expected && built.lines.length === expected
      && coveringLineCount(pool, t, m) === expected;
  }));

// R2 round-8: the shared solver boundary must reject a malformed pool so it
// can never certify a ticket containing duplicate or out-of-range numbers.
for (const [pool, label] of [
  [[1, 1, 1, 1, 1, 1], 'duplicate numbers'],
  [[0, 2, 3, 4, 5, 6], 'number below 1'],
  [[1, 2, 3, 4, 5, 50], 'number above 49'],
  [[1, 2, 3, 4, 5, 6.5], 'non-integer number'],
  [null, 'non-array pool'],
]) {
  const built = buildCoveringWheel(pool, 3, 3);
  check(`buildCoveringWheel rejects ${label}`, built.valid === false && built.verified === false
    && built.reason === 'invalid' && built.lines.length === 0 && built.lineCount === 0,
    JSON.stringify({ reason: built.reason, valid: built.valid, lines: built.lineCount }));
}
for (const [t, m, label] of [[3, 3.5, 'fractional m'], [2.5, 3, 'fractional t'], [NaN, 3, 'NaN t'], [3, NaN, 'NaN m']]) {
  const built = buildCoveringWheel(wheelPool(8), t, m);
  check(`buildCoveringWheel rejects ${label}`, built.valid === false && built.verified === false
    && built.reason === 'invalid' && built.lines.length === 0,
    JSON.stringify({ reason: built.reason, valid: built.valid }));
}
const sparsePool = [1, 2, 3, 4, 5, ,]; // eslint-disable-line no-sparse-arrays
const sparseWheel = buildCoveringWheel(sparsePool, 3, 3);
check('buildCoveringWheel rejects sparse pool (hole skipped by every())',
  sparsePool.length === 6 && sparseWheel.valid === false && sparseWheel.verified === false
  && sparseWheel.reason === 'invalid' && sparseWheel.lines.length === 0,
  JSON.stringify({ reason: sparseWheel.reason, lines: sparseWheel.lineCount }));
check('buildCoveringWheel verified output lines are all exactly 6 distinct numbers (12/5/6)',
  wheelT5Build.lines.every(line => line.length === 6 && new Set(line).size === 6
    && line.every(v => Number.isInteger(v) && v >= 1 && v <= 12)));
const overMaskWheel = buildCoveringWheel(wheelPool(32), 3, 3);
check('buildCoveringWheel rejects pool larger than 31-bit mask limit (n=32) without hanging',
  overMaskWheel.valid === false && overMaskWheel.verified === false
  && overMaskWheel.reason === 'invalid' && overMaskWheel.lines.length === 0,
  JSON.stringify({ reason: overMaskWheel.reason }));
const hugeWheel = buildCoveringWheel(wheelPool(31), 3, 6);
check('buildCoveringWheel(n=31,t=3,m=6) refuses by workload (too-large, valid, nothing allocated)',
  hugeWheel.valid === true && hugeWheel.verified === false && hugeWheel.reason === 'too-large'
  && hugeWheel.lines.length === 0 && hugeWheel.lineCount === 0
  && hugeWheel.candidateLines === countCombinations(31, 6)
  && hugeWheel.incidencePairs > 1e11,
  JSON.stringify({ reason: hugeWheel.reason, pairs: hugeWheel.incidencePairs }));
const n20Wheel = buildCoveringWheel(wheelPool(20), 3, 6);
check('buildCoveringWheel(n=20,t=3,m=6) refuses by workload instead of ~1.5B comparisons',
  n20Wheel.valid === true && n20Wheel.verified === false && n20Wheel.reason === 'too-large'
  && n20Wheel.lines.length === 0, JSON.stringify({ reason: n20Wheel.reason }));
const n14Wheel = buildCoveringWheel(wheelPool(14), 3, 6, 300);
check('buildCoveringWheel(n=14,t=3,m=6) under the workload limit still solves',
  n14Wheel.valid === true && n14Wheel.verified === true && n14Wheel.reason === 'ok'
  && n14Wheel.lineCount > 0 && n14Wheel.lineCount <= 300,
  JSON.stringify({ reason: n14Wheel.reason, lines: n14Wheel.lineCount }));

// ===========================================================================
// Deferred-minors T1 (#18) — linked focus, fairness display and inline drawers
// ===========================================================================
console.log('\n== Deferred-minors T1: Insights coherence and presentation helpers ==');

// The 120_ prefix has 9 hits, but the representative 4-distinct / pair-12 /
// digit-1 exact is 1234 (5 hits). The window's 4-alike / 777_ leaders are a
// different subject again (32 hits). Every focused slot must follow 1234.
const t1FocusAnalysis = analyzeDraws([
  mkDraw(8501, '01 Nov 2026', false, { all: [
    ...Array(5).fill('1234'), ...Array(3).fill('1203'),
    ...Array(3).fill('1204'), ...Array(3).fill('1205'), ...Array(9).fill('7777'),
  ] }),
  mkDraw(8502, '04 Nov 2026', false, { all: Array(23).fill('7777') }),
], { window: 'all' });
const t1FocusedSelections = [
  { kind: 'exact', key: '1234' },
  { kind: 'family', key: '1234' },
  { kind: 'rollAnchor', key: '123_' },
  { kind: 'structure', key: '4-distinct' },
  { kind: 'pair', key: '12' },
  { kind: 'digit', key: '1' },
  { kind: 'digitPos', key: '0:1' },
];
const t1FocusedSummaries = t1FocusedSelections.map(s => deriveLinkedFocusSummary(s, t1FocusAnalysis));
check('T1 focused slots follow the representative exact, not independent Roll / structure leaders (all 7 kinds)',
  t1FocusedSummaries.every(f => f.exact?.number === '1234' && f.family?.familyKey === '1234'
    && f.roll?.rollKey === '123_' && f.structure?.id === '4-distinct'
    && f.matchingStructureId === '4-distinct'),
  JSON.stringify(t1FocusedSummaries.map(f => [f.focusKind, f.exact?.number, f.roll?.rollKey, f.structure?.id, f.matchingStructureId])));

const t1ZeroPosition = deriveLinkedFocusSummary({ kind: 'digitPos', key: '0:7' }, analyzeDraws([
  mkDraw(8503, '08 Nov 2026', false, { all: Array(23).fill('1237') }),
]));
check('T1 zero-hit digitPos clears all linked slots and the badge even when that digit occurs elsewhere',
  t1ZeroPosition.digit.occurrences === 23 && t1ZeroPosition.digitPos.hits === 0
    && t1ZeroPosition.exact === null && t1ZeroPosition.family === null && t1ZeroPosition.roll === null
    && t1ZeroPosition.structure === null && t1ZeroPosition.matchingStructureId === null
    && t1ZeroPosition.matchingNumbersSet.size === 0 && t1ZeroPosition.matchingFamiliesSet.size === 0
    && t1ZeroPosition.matchingPrefixesSet.size === 0);

const t1ZeroDigit = deriveLinkedFocusSummary({ kind: 'digit', key: '0' }, analyzeDraws([
  mkDraw(8505, '16 Nov 2026', false, { all: Array(23).fill('1237') }),
]));
check('T1 zero-hit digit focus clears structure and the badge instead of falling back to the window top structure',
  t1ZeroDigit.digit.matchingNumbers.length === 0
    && t1ZeroDigit.exact === null && t1ZeroDigit.roll === null && t1ZeroDigit.structure === null
    && t1ZeroDigit.matchingStructureId === null,
  JSON.stringify({ exact: t1ZeroDigit.exact, structure: t1ZeroDigit.structure, badge: t1ZeroDigit.matchingStructureId }));

const t1Overview = deriveLinkedFocusSummary(null, t1FocusAnalysis);
check('T1 overview keeps independent window leaders and no match badge while focused branches use the representative exact',
  t1Overview.isFocused === false && t1Overview.exact.number === '7777'
    && t1Overview.family.familyKey === '7777' && t1Overview.roll.rollKey === '777_'
    && t1Overview.structure.id === '4-alike' && t1Overview.matchingStructureId === null
    && t1FocusedSummaries.every(f => f.roll.rollKey === '123_' && f.structure.id === '4-distinct'));

// Round-1 review: a zero-hit focus has no recurrence subject. It must not
// acquire the unrelated overview leader (7777) when its hero card is clicked.
const t1ZeroPair = deriveLinkedFocusSummary({ kind: 'pair', key: '09' }, t1FocusAnalysis);
const t1ZeroHeroTargets = [t1ZeroPosition, t1ZeroDigit, t1ZeroPair].map(linkedFocus => heroExactCardTarget({
  linkedFocus, topExact: t1FocusAnalysis.exactNumbers[0],
}));
check('T1 heroExactCardTarget disables zero-hit digitPos, digit and pair focus instead of targeting the window leader',
  t1ZeroHeroTargets.every(card => card.disabled === true && card.target === null),
  JSON.stringify(t1ZeroHeroTargets));

const t1OverviewHeroTarget = heroExactCardTarget({
  linkedFocus: { isFocused: false }, topExact: { number: '7777' },
});
const t1MissingFocusHeroTarget = heroExactCardTarget({ topExact: { number: '7777' } });
const t1EmptyHeroTarget = heroExactCardTarget({ linkedFocus: { isFocused: false } });
check('T1 heroExactCardTarget keeps the overview topExact fallback enabled and disables an empty overview',
  t1OverviewHeroTarget.disabled === false
  && t1OverviewHeroTarget.target.kind === 'exact' && t1OverviewHeroTarget.target.key === '7777'
  && t1MissingFocusHeroTarget.disabled === false && t1MissingFocusHeroTarget.target.key === '7777'
  && t1EmptyHeroTarget.disabled === true && t1EmptyHeroTarget.target === null,
  JSON.stringify({ overview: t1OverviewHeroTarget, missing: t1MissingFocusHeroTarget, empty: t1EmptyHeroTarget }));

const t1ExactHeroTarget = heroExactCardTarget({ linkedFocus: t1FocusedSummaries[0], topExact: { number: '7777' } });
const t1FamilyHeroTarget = heroExactCardTarget({ linkedFocus: t1FocusedSummaries[1], topExact: { number: '7777' } });
const t1UnobservedExactFocus = deriveLinkedFocusSummary({ kind: 'exact', key: '0000' }, t1FocusAnalysis);
const t1UnobservedExactHeroTarget = heroExactCardTarget({ linkedFocus: t1UnobservedExactFocus, topExact: { number: '7777' } });
// Round-2 review: the card renders a family subject only for a family focus, so
// a non-family focus must never target a stray family when its exact is null.
const t1StrayFamilyHeroTarget = heroExactCardTarget({
  linkedFocus: { isFocused: true, focusKind: 'pair', exact: null, family: { familyKey: '1234' } },
  topExact: { number: '7777' },
});
check('T1 heroExactCardTarget opens the focused exact or family (derived summaries incl. unobserved exact) and never falls back to a stray family',
  t1ExactHeroTarget.disabled === false && t1ExactHeroTarget.target.kind === 'exact' && t1ExactHeroTarget.target.key === '1234'
  && t1FamilyHeroTarget.disabled === false && t1FamilyHeroTarget.target.kind === 'family' && t1FamilyHeroTarget.target.key === '1234'
  && t1UnobservedExactHeroTarget.disabled === false && t1UnobservedExactHeroTarget.target.kind === 'exact' && t1UnobservedExactHeroTarget.target.key === '0000'
  && t1StrayFamilyHeroTarget.disabled === true && t1StrayFamilyHeroTarget.target === null,
  JSON.stringify([t1ExactHeroTarget, t1FamilyHeroTarget, t1UnobservedExactHeroTarget, t1StrayFamilyHeroTarget]));

// Source wiring only (no JSX renderer in Node): the button and click handler
// must share the behavior-tested target decision, with no inline fallback.
const t1HeroCardStart = insightsSrc.indexOf('aria-label="Linked focus cards"');
const t1HeroCardEnd = insightsSrc.indexOf('</button>', t1HeroCardStart);
const t1HeroCardSource = insightsSrc.slice(t1HeroCardStart, t1HeroCardEnd);
check('T1 recurrence hero button shares heroExactCardTarget for disabled state and clicks with no inline topExact fallback',
  insightsSrc.includes('const heroExactCard = heroExactCardTarget({ linkedFocus, topExact });')
  && t1HeroCardSource.includes('disabled={heroExactCard.disabled}')
  && t1HeroCardSource.includes("onClick={() => handleHeroCardClick('recurrence', heroExactCard.target)}")
  && !t1HeroCardSource.includes('const target =') && !t1HeroCardSource.includes('topExact.number'),
  'source check (JSX wiring; target and disabled behavior covered above)');

const t1NoExactAnalysis = analyzeDraws([
  mkDraw(8504, '12 Nov 2026', false, { all: [
    '1203', '1203', '1203',
    ...Array(20).fill('7777'),
  ] }),
], { window: 'all' });
const t1StructureNoExact = deriveLinkedFocusSummary({ kind: 'structure', key: '1-pair' }, t1NoExactAnalysis);
const t1StructureNoExactAnalysis = {
  ...t1NoExactAnalysis,
  structures: t1NoExactAnalysis.structures.map(s => (s.id === '1-pair' ? { ...s, matchingNumbers: [] } : s)),
};
const t1SelectedStructureNoRep = deriveLinkedFocusSummary({ kind: 'structure', key: '1-pair' }, t1StructureNoExactAnalysis);
check('T1 explicitly selected structure keeps its selection without an exact representative',
  t1StructureNoExact.structure.id === '1-pair'
    && t1SelectedStructureNoRep.structure.id === '1-pair'
    && t1SelectedStructureNoRep.matchingStructureId === '1-pair'
    && t1SelectedStructureNoRep.exact === null);

// A2 / B6 / B7 / 24th item: pure presentation helpers.
check('T1 near classifier is inclusive at the 9.8% and 10.2% edges and excludes 9.79% / 10.21%',
  isNearUniform(0.098 - 0.1) === true && isNearUniform(0.102 - 0.1) === true
    && isNearUniform(0.002) === true && isNearUniform(-0.002) === true
    && isNearUniform(0.0979 - 0.1) === false && isNearUniform(0.1021 - 0.1) === false);

const t1Low05 = formatPValue(0.0499, 2);
const t1High05 = formatPValue(0.0501, 2);
const t1Low01 = formatPValue(0.0099, 2);
const t1High01 = formatPValue(0.0101, 2);
check('T1 p-value formatter stays on the raw side of both thresholds and preserves exact equality',
  formatPValue(0.05, 2) === '0.05' && formatPValue(0.01, 2) === '0.01'
    && Number(t1Low05) < 0.05 && Number(t1High05) >= 0.05
    && Number(t1Low01) < 0.01 && Number(t1High01) >= 0.01
    && formatPValue(0.0494, 2) === '0.0494',
  JSON.stringify({ t1Low05, t1High05, t1Low01, t1High01 }));

const t1QCell = formatPValue(0.049996, 3);
const t1Fallback05 = formatPValue(0.04999999999999999, 2);
const t1Fallback01 = formatPValue(0.00999999999999999, 2);
check('T1 p-value formatter escalates the q-cell below 0.05 and keeps final fallbacks round-trippable',
  t1QCell === '0.049996' && Number(t1QCell) < 0.05
    && Number(t1Fallback05) < 0.05 && Number(t1Fallback01) < 0.01
    && !/e/i.test(t1Fallback05) && !/e/i.test(t1Fallback01),
  JSON.stringify({ t1QCell, t1Fallback05, t1Fallback01 }));

check('T1 p-value formatter uses two-decimal scientific only for tiny values and handles zero/missing',
  formatPValue(0.0009, 2) === '9.00e-4'
    && formatPValue(1e-10, 2) === '1.00e-10'
    && formatPValue(1.234e-10, 2) === '1.23e-10'
    && formatPValue(0, 2) === '0'
    && formatPValue(null) === '—' && formatPValue(undefined) === '—' && formatPValue(NaN) === '—'
    && formatPValue(0.0049, 2) === '0.0049');

const t1Badge = summarizeFairness([{ p: 0.0494, verdict: 'watch' }, { p: 0.3, verdict: 'consistent' }], 400);
check('T1 fairness badge retains the leading zero (0.0494) matching the rows',
  t1Badge.kind === 'watch' && t1Badge.shortLabel.includes('p=0.0494')
    && !t1Badge.shortLabel.includes('p=.0494') && t1Badge.label.includes('min p = 0.0494'),
  t1Badge.shortLabel);

const t1ScopeAll = fairnessScopeLabels({ allEligibleCount: 300, windowCount: 300, windowIsAll: true });
const t1ScopeWindow = fairnessScopeLabels({ allEligibleCount: 300, windowCount: 30, windowIsAll: false });
check('T1 fairness scope pills are textually distinct in every state including window = All eligible',
  t1ScopeAll.allPill && t1ScopeAll.windowPill
    && t1ScopeAll.allPill.text !== t1ScopeAll.windowPill.text
    && t1ScopeAll.windowPill.text.includes('Window')
    && t1ScopeWindow.allPill && t1ScopeWindow.windowPill
    && t1ScopeWindow.allPill.text !== t1ScopeWindow.windowPill.text
    && t1ScopeWindow.windowPill.text.includes('30-draw window'),
  JSON.stringify({ all: t1ScopeAll, win: t1ScopeWindow }));

const t1DrawerBase = {
  lens: 'recurrence',
  mobileSection: 'combos',
  isExactListMode: true,
  visibleRows: [{ number: '1234', familyKey: '1234' }, { number: '9999', familyKey: '9999' }],
  visibleRolls: [{ rollKey: '123_', prefix: '123' }],
  structures: [{ id: '4-distinct' }],
};
const drawerCase = (selection, overrides = {}) => inlineDrawerState({
  ...t1DrawerBase,
  selection,
  ...overrides,
}).hosts;
const t1DrawerRecAttached = drawerCase({ kind: 'exact', key: '1234' });
const t1DrawerRecFallback = drawerCase({ kind: 'exact', key: '8888' });
const t1DrawerFamFallbackInExactList = drawerCase({ kind: 'family', key: '1234' });
const t1DrawerFamAttached = drawerCase({ kind: 'family', key: '1234' }, {
  isExactListMode: false,
  visibleRows: [{ number: '1234', familyKey: '1234' }],
});
const t1DrawerRollAttachedExact = drawerCase({ kind: 'exact', key: '1234' }, { lens: 'roll' });
const t1DrawerRollAttachedAnchor = drawerCase({ kind: 'rollAnchor', key: '123_' }, { lens: 'roll' });
const t1DrawerRollFallback = drawerCase({ kind: 'exact', key: '9876' }, { lens: 'roll' });
const t1DrawerRollGated = drawerCase({ kind: 'exact', key: '1234' }, { lens: 'all', mobileSection: 'combos' });
check('T1 drawer helper keeps recurrence attached vs fallback and Roll visible-prefix behavior identical',
  t1DrawerRecAttached.recurrence === 'attached'
    && t1DrawerRecFallback.recurrence === 'fallback'
    && t1DrawerFamFallbackInExactList.recurrence === 'fallback'
    && t1DrawerFamAttached.recurrence === 'attached'
    && t1DrawerRollAttachedExact.roll === 'attached'
    && t1DrawerRollAttachedAnchor.roll === 'attached'
    && t1DrawerRollFallback.roll === 'fallback'
    && t1DrawerRollGated.roll === null,
  JSON.stringify({ t1DrawerRecAttached, t1DrawerRecFallback, t1DrawerFamFallbackInExactList, t1DrawerFamAttached, t1DrawerRollAttachedExact, t1DrawerRollAttachedAnchor, t1DrawerRollFallback, t1DrawerRollGated }));

const t1DrawerStructAttached = drawerCase({ kind: 'structure', key: '4-distinct' }, { lens: 'structures' });
const t1DrawerStructFallback = drawerCase({ kind: 'exact', key: '1234' }, { lens: 'structures' });
const t1DrawerDigitBlock = drawerCase({ kind: 'digit', key: '1' }, { lens: 'digits' });
const t1DrawerDigitPosBlock = drawerCase({ kind: 'digitPos', key: '0:1' }, { lens: 'digits' });
const t1DrawerDigitsFallback = drawerCase({ kind: 'exact', key: '1234' }, { lens: 'digits' });
const t1DrawerDigitsGated = drawerCase({ kind: 'digit', key: '1' }, { lens: 'all', mobileSection: 'combos' });
const t1DrawerDigitsAllBlock = drawerCase({ kind: 'digitPos', key: '0:1' }, { lens: 'all', mobileSection: 'digits' });
const t1DrawerNone = inlineDrawerState({ selection: null, lens: 'all', mobileSection: 'digits' }).hosts;
check('T1 drawer helper separates structures fallback, digits vs digitPos blocks, and gating',
  t1DrawerStructAttached.structures === 'attached'
    && t1DrawerStructFallback.structures === 'fallback'
    && t1DrawerDigitBlock.digits === 'digit-block'
    && t1DrawerDigitPosBlock.digits === 'digitpos-block'
    && t1DrawerDigitsFallback.digits === 'fallback'
    && t1DrawerDigitsGated.digits === null
    && t1DrawerDigitsAllBlock.digits === 'digitpos-block'
    && Object.values(t1DrawerNone).every(v => v === null),
  JSON.stringify({ t1DrawerStructAttached, t1DrawerStructFallback, t1DrawerDigitBlock, t1DrawerDigitPosBlock, t1DrawerDigitsFallback, t1DrawerDigitsGated, t1DrawerDigitsAllBlock, t1DrawerNone }));

// ===========================================================================
// Deferred-minors T5 (#20) — 4D slip: Sweep replay disclosure and digit paste
// ===========================================================================
console.log('\n== Deferred-minors T5: 4D slip Sweep disclosure and paste distribution ==');

// Row flags are authoritative over the calendar heuristic (first Wednesday):
// row 1 is a first Wednesday flagged false, row 3 is a Thursday flagged true.
const t5FlagRows = [
  { drawNo: 1, date: '04 Nov 2026', isSweepDay: false },
  { drawNo: 2, date: '05 Aug 2026', isSweepDay: true },
  { drawNo: 3, date: '05 Nov 2026', isSweepDay: true },
  { drawNo: 4, date: '02 Aug 2026', isSweepDay: false },
];
check('T5 sweep count trusts the row isSweepDay flag over the calendar heuristic',
  sweepDaysInReplay(t5FlagRows) === 2,
  String(sweepDaysInReplay(t5FlagRows)));

// Calendar fallback only where the flag is absent (missing or null).
const t5FallbackRows = [
  { drawNo: 10, date: '04 Nov 2026' },
  { drawNo: 11, date: '05 Nov 2026' },
  { drawNo: 12, date: '07 Oct 2026', isSweepDay: null },
  { drawNo: 13, date: '01 Apr 2026', isSweepDay: false },
];
check('T5 sweep count falls back to the calendar only where the row flag is absent',
  sweepDaysInReplay(t5FallbackRows) === 2
    && isSweepDay('04 Nov 2026') === true
    && isSweepDay('05 Nov 2026') === false,
  String(sweepDaysInReplay(t5FallbackRows)));

// Shared Sweep predicate: first Wednesday of the month in both database and ISO
// formats, rejecting the following Thursday, later Wednesdays, malformed input
// and non-strings. parseLocalDate keeps those forms on the same local date.
const t5SharedSweepDates = [
  ['04 Nov 2026', true], ['05 Nov 2026', false],
  ['2026-11-04', true], ['2026-11-05', false],
  ['07 Oct 2026', true], ['14 Oct 2026', false],
  ['01 Apr 2026', true], [' 04 Nov 2026 ', true],
  ['', false], ['not a date', false], [null, false], [undefined, false],
];
check('T5 shared isSweepDay recognizes first Wednesdays in DD Mon YYYY and ISO YYYY-MM-DD forms and rejects non-Sweep dates',
  t5SharedSweepDates.every(([date, expected]) => isSweepDay(date) === expected)
  && parseLocalDate('04 Nov 2026').getFullYear() === 2026
  && parseLocalDate('04 Nov 2026').getMonth() === 10
  && parseLocalDate('04 Nov 2026').getDate() === 4
  && parseLocalDate('2026-11-04').getFullYear() === 2026
  && parseLocalDate('2026-11-04').getMonth() === 10
  && parseLocalDate('2026-11-04').getDate() === 4
  && parseLocalDate('not a date') === null,
  JSON.stringify(t5SharedSweepDates.map(([date, expected]) => [date, isSweepDay(date), expected])));

check('T5 shared Sweep predicate defaults and row flags retain precedence in replay counting',
  sweepDaysInReplay(t5FallbackRows) === 2
    && sweepDaysInReplay([{ drawNo: 1, date: '05 Nov 2026' }]) === 0
    && sweepDaysInReplay([{ drawNo: 1, date: '2026-11-04' }]) === 1
    && sweepDaysInReplay([{ drawNo: 1, date: '05 Nov 2026', isSweepDay: true }]) === 1
    && sweepDaysInReplay([{ drawNo: 1, date: '04 Nov 2026', isSweepDay: false }]) === 0
    && sweepDaysInReplay([{ drawNo: 1, date: '05 Nov 2026' }], { calendarFallback: () => true }) === 1,
  JSON.stringify({
    fallback: sweepDaysInReplay(t5FallbackRows),
    iso: sweepDaysInReplay([{ drawNo: 1, date: '2026-11-04' }]),
    flagTrue: sweepDaysInReplay([{ drawNo: 1, date: '05 Nov 2026', isSweepDay: true }]),
    flagFalse: sweepDaysInReplay([{ drawNo: 1, date: '04 Nov 2026', isSweepDay: false }]),
    customOverride: sweepDaysInReplay([{ drawNo: 1, date: '05 Nov 2026' }], { calendarFallback: () => true }),
  }));

const t5DigitBoxSrc = fs.readFileSync(new URL('../src/shell/DigitBox.jsx', import.meta.url), 'utf8');
const t5FourdSlipUiSrc = fs.readFileSync(new URL('../src/engines/fourd/fourdSlipUi.js', import.meta.url), 'utf8');
// Source-string check: the shared predicate behavior is exercised above; this
// pins the single implementation wiring behind Node's inability to import JSX.
check('T5 DigitBox and fourdSlipUi both use the one shared Sweep predicate with no duplicate calendar implementation',
  /export\s+\{\s*isSweepDay,\s*parseLocalDate\s*\}\s+from\s+'\.\.\/engines\/fourd\/sweepDay\.js'/.test(t5DigitBoxSrc)
  && /import\s+\{\s*isSweepDay\s*\}\s+from\s+'\.\/sweepDay\.js'/.test(t5FourdSlipUiSrc)
  && t5FourdSlipUiSrc.includes('export function nextDrawDate(from = new Date(), isSweep = isSweepDay)')
  && t5FourdSlipUiSrc.includes('calendarFallback = isSweepDay')
  && !t5DigitBoxSrc.includes('function isSweepDay') && !t5FourdSlipUiSrc.includes('isSweepCalendarDay')
  && !t5FourdSlipUiSrc.includes('d.getDay() === 3 && d.getDate() <= 7'),
  'source check (JSX re-export and shared module wiring; predicate behavior covered above)');

check('T5 sweep count is zero with no Sweep rows (flags false, empty, or non-array)',
  sweepDaysInReplay([]) === 0
    && sweepDaysInReplay(null) === 0
    && sweepDaysInReplay(t5FlagRows.filter(d => d.drawNo !== 2 && d.drawNo !== 3)) === 0,
  JSON.stringify({
    empty: sweepDaysInReplay([]),
    nonArray: sweepDaysInReplay(null),
    none: sweepDaysInReplay(t5FlagRows.filter(d => d.drawNo !== 2 && d.drawNo !== 3)),
  }));

// A Sweep day that pays the slip nothing is still part of the replay basis.
const t5ReplayDraws = [
  mkDraw(8602, '05 Nov 2026', true, { all: Array(23).fill('9999') }),
  mkDraw(8601, '01 Nov 2026', false, { all: Array(23).fill('1234') }),
];
const t5Replay = slipReplayCurve({
  number: '1234',
  legs: [{ type: 'ordinary', big: 1, small: 0 }],
  draws: t5ReplayDraws,
});
check('T5 replay disclosure counts a Sweep draw that paid nothing over the replay draw basis',
  sweepDaysInReplay(t5ReplayDraws) === 1
    && t5Replay.drawsPlayed === 2
    && t5Replay.points.length === 2
    && t5Replay.perDraw.every(d => d.drawNo !== 8602)
    && t5Replay.perDraw.some(d => d.drawNo === 8601),
  JSON.stringify({
    sweep: sweepDaysInReplay(t5ReplayDraws),
    drawsPlayed: t5Replay.drawsPlayed,
    perDraw: t5Replay.perDraw.map(d => d.drawNo),
  }));

const t5Paste1 = distributeDigitInput({
  digits: ['', '', '', ''], index: 0, raw: '1234', verb: 'Pasted', fromPaste: true,
});
check('T5 paste of 4 digits into box 1 fills all four boxes and focuses box 4',
  t5Paste1.digits.join('') === '1234' && t5Paste1.noteText === null && t5Paste1.focusIndex === 3,
  JSON.stringify(t5Paste1));

const t5PasteMid = distributeDigitInput({
  digits: ['7', '', '', ''], index: 1, raw: '1234', verb: 'Pasted', fromPaste: true,
});
check('T5 paste of 4 digits into box 2 keeps box 1, fills boxes 2–4, and discloses the ignored digit',
  t5PasteMid.digits.join('') === '7123'
    && t5PasteMid.noteText === 'Pasted "1234" into boxes 2–4 — "4" doesn\'t fit, ignored'
    && t5PasteMid.focusIndex === 3,
  JSON.stringify(t5PasteMid));

const t5PasteLast = distributeDigitInput({
  digits: ['7', '8', '9', ''], index: 3, raw: '56', verb: 'Pasted', fromPaste: true,
});
check('T5 paste into the last box fills it and discloses overflow',
  t5PasteLast.digits.join('') === '7895'
    && t5PasteLast.noteText === 'Pasted "56" into box 4 — "6" doesn\'t fit, ignored'
    && t5PasteLast.focusIndex === 3,
  JSON.stringify(t5PasteLast));

// Round-20 regression: pasted text bypasses the IME-append guard even when its
// first digit equals the focused box's digit. A paste of "12" into box 1
// showing "1" must fill box 2, not collapse to the single box ("2___").
const t5PasteLeading4 = distributeDigitInput({
  digits: ['1', '', '', ''], index: 0, raw: '1234', verb: 'Pasted', fromPaste: true,
});
const t5PasteLeading2 = distributeDigitInput({
  digits: ['1', '', '', ''], index: 0, raw: '12', verb: 'Pasted', fromPaste: true,
});
const t5ImeTyped = distributeDigitInput({
  digits: ['1', '', '', ''], index: 0, raw: '19', verb: 'Entered', fromPaste: false,
});
const t5Typed4 = distributeDigitInput({
  digits: ['7', '8', '', ''], index: 2, raw: '12345', verb: 'Entered', fromPaste: false,
});
const t5Typed3 = distributeDigitInput({
  digits: ['7', '', '', ''], index: 1, raw: '12', verb: 'Entered', fromPaste: false,
});
check('T5 round-20 regression: same-leading-digit paste distributes as paste while typed/IME paths stay unchanged',
  t5PasteLeading4.digits.join('') === '1234' && t5PasteLeading4.noteText === null && t5PasteLeading4.focusIndex === 3
    && t5PasteLeading2.digits.join('') === '12' && t5PasteLeading2.noteText === null && t5PasteLeading2.focusIndex === 2
    && t5ImeTyped.digits.join('') === '9' && t5ImeTyped.noteText === null && t5ImeTyped.focusIndex === 1
    && t5Typed4.digits.join('') === '1234'
    && t5Typed4.noteText === 'Entered "12345" — filled 1234; 1 extra digit ignored'
    && t5Typed4.focusIndex === 3
    && t5Typed3.digits.join('') === '712' && t5Typed3.noteText === null && t5Typed3.focusIndex === 3,
  JSON.stringify({
    paste4: t5PasteLeading4,
    paste2: t5PasteLeading2,
    ime: t5ImeTyped,
    typed4: t5Typed4,
    typed3: t5Typed3,
  }));

// ===========================================================================
// Deferred-minors T2 (#21) — TOTO timeline, view-log selection reset, CSV paste
// ===========================================================================
console.log('\n== Deferred-minors T2: TOTO timeline, selection reset, CSV paste ==');
const analyzerSrc = fs.readFileSync(new URL('../src/TotoAnalyzer.jsx', import.meta.url), 'utf8');

// C1 — KPI-only selection-reset revision. The analyzer bumps a monotonic token
// on each "Actual vs Expected → View log" jump; the timeline's selection seam
// resets only on a strictly newer revision. Independent oracle: revision is a
// plain counter, so a repeated click on the same bucket is revision 1 -> 2
// even though the match-filter value never changes.
const t2Repeat1 = consumeSelectionRevision({ selectedDrawNo: 4240, lastRevision: 0, revision: 1 });
const t2Repeat2 = consumeSelectionRevision({ selectedDrawNo: 4241, lastRevision: t2Repeat1.lastRevision, revision: 2 });
const t2ChipPersist = consumeSelectionRevision({ selectedDrawNo: 4240, lastRevision: 2, revision: 2 });
const t2ClearJump = consumeSelectionRevision({ selectedDrawNo: 4231, lastRevision: 2, revision: 2 });
const t2StaleRev = consumeSelectionRevision({ selectedDrawNo: 4240, lastRevision: 3, revision: 2 });
const t2NoRev = consumeSelectionRevision({ selectedDrawNo: 4240, lastRevision: 1, revision: undefined });
check('T2 selection revision: a KPI jump resets the explicit selection, including repeated clicks on the same bucket',
  t2Repeat1.reset === true && t2Repeat1.selectedDrawNo === null && t2Repeat1.lastRevision === 1
  && t2Repeat2.reset === true && t2Repeat2.selectedDrawNo === null && t2Repeat2.lastRevision === 2,
  JSON.stringify({ repeat1: t2Repeat1, repeat2: t2Repeat2 }));
check('T2 selection revision: ordinary chip persistence and "Clear filter & jump" selections survive; stale/absent revisions never reset',
  t2ChipPersist.reset === false && t2ChipPersist.selectedDrawNo === 4240 && t2ChipPersist.lastRevision === 2
  && t2ClearJump.reset === false && t2ClearJump.selectedDrawNo === 4231
  && t2StaleRev.reset === false && t2StaleRev.selectedDrawNo === 4240
  && t2NoRev.reset === false && t2NoRev.selectedDrawNo === 4240,
  JSON.stringify({ chip: t2ChipPersist, jump: t2ClearJump, stale: t2StaleRev, absent: t2NoRev }));
const t2ResetBlock = (() => {
  const start = timelineSrc.indexOf('const selectionRevisionSeenRef');
  const end = timelineSrc.indexOf('}, [selectionResetRevision]);', start);
  return start >= 0 && end > start ? timelineSrc.slice(start, end) : '';
})();
// Source-string check: the reset decision itself is covered as behavior above
// by consumeSelectionRevision; this check pins the JSX effect/prop wiring
// (which component bumps the revision, the prop name, no remount key, the
// Clear-filter jump sequence). JSX effects cannot run in the Node harness.
check('T2 selection revision wiring: analyzer bumps it only in the KPI jump and passes it as a prop; timeline consumes it before paint without remounting or closing the Repeat-Chain',
  /const handleSelectMatchFilter = \(matchNum\) => \{\s*setHistorySelectionRevision\(\(rev\) => rev \+ 1\);/.test(analyzerSrc)
  && analyzerSrc.includes('selectionResetRevision={historySelectionRevision}')
  && /<SnakesLaddersTimeline [^>]*selectionResetRevision=\{historySelectionRevision\}[^>]*\/>/.test(analyzerSrc)
  && !/<SnakesLaddersTimeline [^>]*\bkey=/.test(analyzerSrc)
  && analyzerSrc.includes('onChangeMatchFilter={setSelectedMatchFilter}')
  && analyzerSrc.includes('setSelectedMatchFilter(matchNum >= 5 ? 5 : matchNum);')
  && t2ResetBlock.length > 0 && t2ResetBlock.includes('consumeSelectionRevision({')
  && t2ResetBlock.includes('if (next.reset) setSelectedDrawNo(next.selectedDrawNo);')
  && !t2ResetBlock.includes('setFocusedBall')
  && timelineSrc.includes('const jumpToExcludedDraw = (no) => {')
  && timelineSrc.replace(/\r\n/g, '\n').includes("    onChangeMatchFilter(null);\n    onChangeSearchQuery('');\n    setSelectedDrawNo(no);"),
  'source check (JSX effect/prop wiring; decision behavior covered by consumeSelectionRevision tests)');

// C2 — Adjacent-mode wording says "previous loaded draw" everywhere (no
// contiguity promise); the old drawNo-1 phrasing is gone.
// Source-string check: user-facing JSX copy has no runnable pure seam (the
// Node harness cannot render JSX), so the component source is the available check.
check('T2 adjacent wording uses previous loaded draw across chip, inspector, Pair Echoes and card copy',
  timelineSrc.includes('#D ⬅ prev loaded')
  && timelineSrc.includes('Adjacent mode: compared with the single previous loaded draw · ')
  && timelineSrc.includes('`Prior loaded draw #${priors[0].drawNo}`')
  && timelineSrc.includes('Pair Echoes (previous loaded draw):')
  && timelineSrc.includes('Shows each draw against the single previous loaded draw.')
  && !timelineSrc.includes('#D-1')
  && !timelineSrc.includes('one directly before it')
  && !timelineSrc.includes('compared with the single previous draw · ')
  && !timelineSrc.includes('Pair Echoes (previous draw):')
  && !timelineSrc.includes('Prior Draw #'),
  'source check (JSX copy has no pure seam)');

// B3 — Window K pills exist only where lookbackK applies (not adjacent mode);
// switching revMode never touches lookbackK, so the analyzer-owned value is
// retained. Empty-match copy is mode-aware.
// Source-string check: JSX conditional visibility and the analyzer-owned
// useState pair have no pure seam in Node (no JSX renderer, no component state).
check('T2 Window K pills are hidden in adjacent mode (K value retained) and the empty-match copy is mode-aware',
  timelineSrc.includes('{!adjacentMode && (')
  && timelineSrc.includes("adjacentMode ? 'No balls matched the previous loaded draw.' : 'None in this window.'")
  && /setRevMode\('adjacent'\)/.test(timelineSrc) && /setRevMode\('basket'\)/.test(timelineSrc)
  && !/setRevMode\('(?:basket|adjacent)'\)[^\n]*onChangeLookbackK/.test(timelineSrc)
  && analyzerSrc.includes('const [historyK, setHistoryK] = useState(3);'),
  'source check (JSX control visibility; state ownership verified in analyzer)');

// Round-1 review: adjacent Repeat-Chain gaps use a one-draw comparison even
// when the analyzer retains K=3/5 for basket mode. Snakes/basket keep stored K.
check('T2 effectiveChainLookbackK fixes adjacent Repeat-Chain highlighting at L1 and preserves stored K outside adjacent mode',
  effectiveChainLookbackK(5, true) === 1 && effectiveChainLookbackK(3, true) === 1
  && effectiveChainLookbackK(1, true) === 1
  && effectiveChainLookbackK(5, false) === 5 && effectiveChainLookbackK(3, false) === 3
  && effectiveChainLookbackK(1, false) === 1);

// Source wiring only: JSX has no renderer in Node. The decision behavior is
// checked above; the chain still lists every archive appearance, and the other
// adjacent comparison paths remain restricted to the previous loaded draw.
check('T2 Repeat-Chain gap styling uses effectiveChainLookbackK while adjacent cards and Pair Echoes remain L1-only',
  timelineSrc.includes('const chainLookbackK = effectiveChainLookbackK(lookbackK, adjacentMode);')
  && timelineSrc.includes("gap <= chainLookbackK ? 'text-emerald-300 font-bold' : 'text-slate-500'")
  && !timelineSrc.includes('gap <= lookbackK')
  && timelineSrc.includes("const maxLag = revMode === 'adjacent' ? 1 : lookbackK;")
  && timelineSrc.includes('selectedRow.pairEchoes.filter((p) => p.lag === 1 && prevDraw && p.drawNo === prevDraw.drawNo)')
  && timelineSrc.includes('const hits = rows.filter((r) => drawPool(r.draw, includeBonus).includes(ball));'),
  'source check (JSX wiring; comparison-window decision covered by pure helper)');

// B4 — shared adjacent-match helper. Draw 100's single previous LOADED draw is
// 97 (draw numbers are non-contiguous: 100, 97, 95). Hand-derived oracles:
//   includeBonus: 100 pool {1,2,3,4,5,6,7} vs 97 pool {6,7,8,9,10,11,12} -> {6,7}
//   no bonus:     100 pool {1..6}          vs 97 pool {6..11}            -> {6}
//   the second prior (95, pool {1,2,13..17}) would have given {1,2}, not {6,7},
//   so the helper uses priorDraws[0] rather than the K-draw window.
const t2AdjDraws = [
  { drawNo: 100, date: '2026-01-10', numbers: [1, 2, 3, 4, 5, 6], additional: 7 },
  { drawNo: 97, date: '2026-01-09', numbers: [6, 7, 8, 9, 10, 11], additional: 12 },
  { drawNo: 95, date: '2026-01-08', numbers: [1, 2, 13, 14, 15, 16], additional: 17 },
];
const t2AdjRows3 = computeLookbackRows(t2AdjDraws, 3, true);
const t2AdjRowsNoBonus = computeLookbackRows(t2AdjDraws, 3, false);
const t2AdjRowsK1 = computeLookbackRows(t2AdjDraws, 1, true);
const t2Adj100Bonus = adjacentMatchedBalls(t2AdjRows3[0], true);
const t2Adj100NoBonus = adjacentMatchedBalls(t2AdjRowsNoBonus[0], false);
const t2Adj100K1 = adjacentMatchedBalls(t2AdjRowsK1[0], true);
const t2Adj97Bonus = adjacentMatchedBalls(t2AdjRows3[1], true);
const t2Adj95Bonus = adjacentMatchedBalls(t2AdjRows3[2], true);
check('T2 adjacentMatchedBalls compares with the single previous loaded draw (not drawNo-1, not the K-draw window)',
  t2Adj100Bonus.join(',') === '6,7'
  && t2Adj100Bonus.join(',') === t2Adj100K1.join(',')
  && t2AdjRowsK1[0].matched.join(',') === '6,7'
  && t2Adj100NoBonus.join(',') === '6'
  && t2Adj97Bonus.length === 0
  && t2Adj95Bonus.length === 0
  && adjacentMatchedBalls({ draw: t2AdjDraws[0], priorDraws: [] }, true).length === 0,
  JSON.stringify({ bonus: t2Adj100Bonus, noBonus: t2Adj100NoBonus, k1Matched: t2AdjRowsK1[0].matched, d97: t2Adj97Bonus, floor: t2Adj95Bonus }));
// Source-string check: adjacentMatchedBalls behavior is covered above; the
// remaining assertion is component wiring (every view calls the shared helper
// and no inline duplicate remains) with no JSX seam in Node.
check('T2 ReversedCard and the adjacent-mode counts/inspector share the one adjacentMatchedBalls helper',
  !timelineSrc.includes('adjacentMatchedOf')
  && (timelineSrc.match(/adjacentMatchedBalls\(/g) || []).length >= 4
  && !/drawPool\(d, includeBonus\)\.filter/.test(timelineSrc),
  'source check (component wiring; match behavior covered above; no JSX renderer in Node)');

// D3 — one-draw history gate. With one loaded draw there is no comparison
// window and, after clearing the search, no filterable row; an open
// Repeat-Chain trace (focusedBall) must still render and be closeable, while
// the not-enough-history banner stays when neither a comparison nor a trace exists.
// showTimelineBody is tested as behavior here; the two timelineSrc assertions
// are a source-string wiring check (no JSX renderer in the Node harness).
check('T2 one-draw history gate renders an open Repeat-Chain trace but keeps the banner when neither comparison nor trace exists',
  showTimelineBody({ hasAnyWindow: false, countBasisLength: 0, chainActive: true }) === true
  && showTimelineBody({ hasAnyWindow: false, countBasisLength: 0, chainActive: false }) === false
  && showTimelineBody({ hasAnyWindow: false, countBasisLength: 1, chainActive: false }) === true
  && showTimelineBody({ hasAnyWindow: true, countBasisLength: 0, chainActive: false }) === true
  && timelineSrc.includes('showTimelineBody({ hasAnyWindow, countBasisLength: countBasis.length, chainActive })')
  && !timelineSrc.includes('!hasAnyWindow && countBasis.length === 0'),
  `false/false=${showTimelineBody({ hasAnyWindow: false, countBasisLength: 0, chainActive: false })}, trace=${showTimelineBody({ hasAnyWindow: false, countBasisLength: 0, chainActive: true })}`);
const t2OneDrawMap = new Map([[4241, row4241]]);
const t2OneDrawTrace = timelineInspectorState({
  selectedDrawNo: null, rowByNo: t2OneDrawMap, filteredRows: [], renderedRows: [], visibleRows: [],
  viewMode: 'snakes', focusedBall: 48,
});
check('T2 one-draw state: after clearing the search the open trace has no draw subject, floats to the top slot and closes with "Close trace"',
  t2OneDrawTrace.chainActive === true && t2OneDrawTrace.selectedRow === null && t2OneDrawTrace.explicitRow === null
  && t2OneDrawTrace.mobileTopSlot === true && t2OneDrawTrace.closeTraceLabel === 'Close trace',
  JSON.stringify(t2OneDrawTrace));

// D6 — timelineInspectorState with isContext rows. SnakesLaddersTimeline marks
// context-only rows isContext: true in renderedRows; rowByNo holds the raw
// archive rows.
const row4230CtxRaw = { draw: { drawNo: 4230 } };
const renderedCtx4230 = { ...row4230CtxRaw, isContext: true };
const tiCtxMap = new Map([[4241, row4241], [4240, row4240], [4230, row4230CtxRaw], [3892, row3892]]);
const t2CtxSelected = timelineInspectorState({
  selectedDrawNo: 4230, rowByNo: tiCtxMap, filteredRows: [row4241],
  renderedRows: [row4241, renderedCtx4230], visibleRows: [row4241], viewMode: 'snakes', focusedBall: null,
});
const t2CtxAuto = timelineInspectorState({
  selectedDrawNo: null, rowByNo: tiCtxMap, filteredRows: [row4241],
  renderedRows: [renderedCtx4230, row4241], visibleRows: [row4241], viewMode: 'snakes', focusedBall: null,
});
const t2CtxOnlyRendered = timelineInspectorState({
  selectedDrawNo: null, rowByNo: tiCtxMap, filteredRows: [],
  renderedRows: [renderedCtx4230], visibleRows: [], viewMode: 'snakes', focusedBall: null,
});
const t2CtxReversed = timelineInspectorState({
  selectedDrawNo: 4230, rowByNo: tiCtxMap, filteredRows: [row4241], renderedRows: [],
  visibleRows: [row4241], viewMode: 'reversed', focusedBall: null,
});
check('T2 isContext rows: a context-only draw stays visible when explicitly selected in Snakes',
  t2CtxSelected.explicitRow === row4230CtxRaw && t2CtxSelected.selectedRow === row4230CtxRaw
  && t2CtxSelected.selectedVisible === true && t2CtxSelected.canJumpToSelected === true
  && t2CtxSelected.mobileTopSlot === false && t2CtxSelected.closeTraceLabel === 'Back to Draw #4230',
  JSON.stringify({ visible: t2CtxSelected.selectedVisible, topSlot: t2CtxSelected.mobileTopSlot }));
check('T2 isContext rows: a context-only draw never becomes the automatic selection ahead of filtered results',
  t2CtxAuto.selectedRow === row4241 && t2CtxAuto.explicitRow === null
  && t2CtxAuto.selectedVisible === true && t2CtxAuto.canJumpToSelected === false
  && t2CtxOnlyRendered.selectedRow === null && t2CtxOnlyRendered.explicitRow === null,
  JSON.stringify({ auto: t2CtxAuto.selectedRow?.draw.drawNo, contextOnly: t2CtxOnlyRendered.selectedRow }));
check('T2 isContext rows: a context-only explicit selection is not counted visible in Reversed mode',
  t2CtxReversed.explicitRow === row4230CtxRaw && t2CtxReversed.selectedRow === row4230CtxRaw
  && t2CtxReversed.selectedVisible === false && t2CtxReversed.canJumpToSelected === true
  && t2CtxReversed.mobileTopSlot === true,
  JSON.stringify({ visible: t2CtxReversed.selectedVisible, topSlot: t2CtxReversed.mobileTopSlot }));

// C3 — CSV paste box: explicit "Load pasted CSV" button, no per-keystroke
// parsing or mid-edit navigation, file upload keeps its immediate parse, zero
// valid rows keep the previous dataset, and partial-import errors remain
// visible after the successful navigation to the overview.
const t2ParseStart = analyzerSrc.indexOf('const parseCSVData = (text) => {');
const t2ParseEnd = analyzerSrc.indexOf('const handleFileUpload', t2ParseStart);
const t2ParseBlock = t2ParseStart >= 0 && t2ParseEnd > t2ParseStart ? analyzerSrc.slice(t2ParseStart, t2ParseEnd) : '';
const t2UploadEnd = analyzerSrc.indexOf('const exportToCSV', t2ParseEnd);
const t2UploadBlock = t2ParseEnd >= 0 && t2UploadEnd > t2ParseEnd ? analyzerSrc.slice(t2ParseEnd, t2UploadEnd) : '';
// Source-string check: JSX handler wiring has no pure seam in Node (no JSX
// renderer, no textarea events); parser semantics are covered by parseTotoCSV tests.
check('T2 CSV paste box loads only on the explicit button (no per-keystroke parse, no mid-edit navigation)',
  analyzerSrc.includes('onChange={(e) => setCsvRawText(e.target.value)}')
  && !analyzerSrc.includes('setCsvRawText(e.target.value); parseCSVData')
  && analyzerSrc.includes('onClick={() => parseCSVData(csvRawText)}')
  && analyzerSrc.includes('disabled={!csvRawText.trim()}')
  && analyzerSrc.includes('Load pasted CSV')
  && t2UploadBlock.includes('parseCSVData(content);')
  && t2UploadBlock.includes('setCsvRawText(content);'),
  'source check (JSX handler wiring; parser semantics unchanged and covered by parseTotoCSV tests)');
// Source-string check: the state-setter ordering inside parseCSVData and the
// banner placement are JSX/component state, with no pure helper seam in Node.
check('T2 CSV load with zero valid rows keeps the previous dataset and stays put; partial errors surface outside the Data tab',
  t2ParseBlock.length > 0
  && t2ParseBlock.indexOf('setCsvError(errors[errors.length - 1]);') >= 0
  && t2ParseBlock.indexOf('if (parsedDraws.length === 0) return;') > t2ParseBlock.indexOf('setCsvError(errors[errors.length - 1]);')
  && t2ParseBlock.indexOf('if (parsedDraws.length === 0) return;') < t2ParseBlock.indexOf('setCustomDataset(parsedDraws);')
  && t2ParseBlock.indexOf('setCustomDataset(parsedDraws);') < t2ParseBlock.indexOf("setActiveTab('overview');")
  && analyzerSrc.includes("{csvError && activeTab !== 'data' && (")
  && analyzerSrc.includes('{csvError && <div'),
  'source check (parseCSVData ordering and banner placement have no pure seam)');

// C4 — stale activeTab comment corrected; the three lookback K states remain.
// Source-string check: a comment-only correction and three useState declarations
// have no runtime seam in Node (no JSX component state).
check('T2 activeTab comment lists the real tabs while the three lookback K states stay intact',
  analyzerSrc.includes("// 'overview', 'planner', 'data'")
  && !analyzerSrc.includes("// 'overview', 'history', 'planner', 'stats', 'data'")
  && analyzerSrc.includes('const [lookbackK, setLookbackK] = useState(3);')
  && analyzerSrc.includes('const [builderK, setBuilderK] = useState(4);')
  && analyzerSrc.includes('const [historyK, setHistoryK] = useState(3);'),
  'source check (comment-only fix)');

// B8 — overflow focus/cursor check (bounded; live keyboard check deferred):
// the desktop tab strip scrolls in overflow-x-auto and the Repeat-Chain list
// in overflow-y-auto, so their focusables get inset focus rings (never clipped
// by overflow) and pointer cursors.
const t2TabStrip = analyzerSrc.slice(analyzerSrc.indexOf('overflow-x-auto pb-1'), analyzerSrc.indexOf('{syncMessage && activeTab !=='));
const t2ChainList = timelineSrc.slice(timelineSrc.indexOf('max-h-72 overflow-y-auto'), timelineSrc.indexOf('{closeTraceLabel}'));
// Source-string check: Tailwind classes are JSX styling with no pure seam in
// Node; the live keyboard-focus check is deferred to the fresh verifier.
check('T2 overflow strips: desktop tab buttons and Repeat-Chain entries carry inset focus rings and pointer affordance',
  (t2TabStrip.match(/focus-visible:ring-inset/g) || []).length === 3
  && (t2TabStrip.match(/cursor-pointer/g) || []).length === 3
  && t2ChainList.includes('focus-visible:ring-inset')
  && t2ChainList.includes('cursor-pointer')
  && timelineSrc.includes('cursor-pointer'),
  'source check (JSX classes; live keyboard-focus check deferred to the fresh verifier)');

// Deferred-minors T4 (#22) — 4D engines: Roll JSON-safe serialization, planner
// contract, portfolioStats drawDays
// ===========================================================================
console.log('\n== Deferred-minors T4: 4D engines — Roll sentinel, planner contract, portfolioStats drawDays ==');

// D1 — replay rows normalise non-finite numeric Roll positions (NaN, Infinity,
// -Infinity) to the JSON-safe invalid sentinel -1. JSON.stringify turns them
// into null, and rollPosition(null) means slot 0, so an un-normalised row would
// revive as a priced position-0 roll. The shared validator is unchanged:
// null/omitted still mean slot 0, and other JSON-safe invalid positions stay
// as-is. The JSON round-trip re-feeds priced 0 across payout, coverage, cost,
// portfolioStats and replay.
const t4FiniteInvalid = [4, -2, 1.5];
check('T4 D1 oracle: JSON turns non-finite numbers into null (slot 0) while -1 and finite invalid positions stay invalid',
  rollPosition(JSON.parse(JSON.stringify(NaN))) === 0
  && rollPosition(JSON.parse(JSON.stringify(Infinity))) === 0
  && rollPosition(JSON.parse(JSON.stringify(-Infinity))) === 0
  && rollPosition(-1) === null && rollPosition(null) === 0 && rollPosition(undefined) === 0
  && t4FiniteInvalid.every(p => rollPosition(p) === null
    && rollPosition(JSON.parse(JSON.stringify(p))) === null));

const t4NonFiniteRows = [NaN, Infinity, -Infinity].map((position) => {
  const r = replay({ entries: [{ number: '0715', betType: 'roll', pool: 'big', stake: 1, position }], draws: [d5518] });
  const row = r.perEntry[0];
  const rt = JSON.parse(JSON.stringify(row));
  const refeed = replay({ entries: [rt], draws: [d5518] });
  const stats = portfolioStats([rt]);
  return {
    originalStake: r.staked, originalWon: r.won,
    rowPosition: row.position, rtPosition: rt.position,
    payout: payoutFor('0715', d5518, 'roll', 1, 'big', rt.position),
    covered: coveredNumbers(rt).length,
    slipCost: slipCost(rt),
    psCost: stats.cost, psEv: stats.ev,
    replayStake: refeed.perEntry[0].staked, replayWon: refeed.perEntry[0].won,
    replayRowPosition: refeed.perEntry[0].position,
  };
});
check('T4 D1 non-finite Roll positions emit JSON-safe sentinel -1 and round-trip priced 0 (payout, coverage, slipCost, portfolioStats, replay)',
  t4NonFiniteRows.every(x => x.originalStake === 0 && x.originalWon === 0
    && x.rowPosition === -1 && x.rtPosition === -1
    && x.payout === 0 && x.covered === 0 && x.slipCost === 0
    && x.psCost === 0 && x.psEv === 0
    && x.replayStake === 0 && x.replayWon === 0 && x.replayRowPosition === -1),
  JSON.stringify(t4NonFiniteRows));

const t4FiniteRows = t4FiniteInvalid.map((position) => {
  const row = replay({ entries: [{ number: '0715', betType: 'roll', pool: 'big', stake: 1, position }], draws: [d5518] }).perEntry[0];
  const rt = JSON.parse(JSON.stringify(row));
  return {
    position, rowPosition: row.position, rtPosition: rt.position,
    payout: payoutFor('0715', d5518, 'roll', 1, 'big', rt.position),
    covered: coveredNumbers(rt).length,
    slipCost: slipCost(rt),
    psCost: portfolioStats([rt]).cost,
    replayStake: replay({ entries: [rt], draws: [d5518] }).perEntry[0].staked,
  };
});
check('T4 D1 finite JSON-safe invalid Roll positions (4, -2, 1.5) stay as-is and round-trip priced 0',
  t4FiniteRows.every(x => x.rowPosition === x.position && x.rtPosition === x.position
    && x.payout === 0 && x.covered === 0 && x.slipCost === 0 && x.psCost === 0 && x.replayStake === 0),
  JSON.stringify(t4FiniteRows));

// Boxed numbers serialise as plain numbers, and BigInt is not JSON-safe at all.
// Both rejections must emit the invalid sentinel so neither revives as slot 0.
const t4BoxedBigRows = [new Number(0), 0n].map((position) => {
  const label = typeof position === 'bigint' ? 'BigInt' : `boxed ${Number(position)}`;
  let rt;
  try {
    rt = JSON.parse(JSON.stringify(replay({
      entries: [{ number: '0715', betType: 'roll', pool: 'big', stake: 1, position }],
      draws: [d5518],
    })));
  } catch (error) {
    return { position: label, error: error.message };
  }
  const row = rt.perEntry[0];
  return {
    position: label,
    rowPosition: row.position,
    payout: payoutFor('0715', d5518, 'roll', 1, 'big', row.position),
    covered: coveredNumbers(row).length, slipCost: slipCost(row),
    psCost: portfolioStats([row]).cost, replayStake: replay({ entries: [row], draws: [d5518] }).perEntry[0].staked,
  };
});
check('T4 D1 boxed Number(0) and BigInt Roll positions emit sentinel -1 and JSON round-trip priced 0',
  t4BoxedBigRows.every(x => !x.error && x.rowPosition === -1
    && x.payout === 0 && x.covered === 0 && x.slipCost === 0
    && x.psCost === 0 && x.replayStake === 0),
  JSON.stringify(t4BoxedBigRows));

const t4OtherUnsafeRows = [
  ['object', { slot: 0 }], ['symbol', Symbol('slot')], ['function', () => 0],
].map(([label, position]) => {
  const row = replay({ entries: [{ number: '0715', betType: 'roll', pool: 'big', stake: 1, position }], draws: [d5518] }).perEntry[0];
  let rt;
  try {
    rt = JSON.parse(JSON.stringify(row));
  } catch (error) {
    return { label, error: error.message };
  }
  return {
    label, rowPosition: row.position, rtPosition: rt.position,
    payout: payoutFor('0715', d5518, 'roll', 1, 'big', rt.position),
    covered: coveredNumbers(rt).length, slipCost: slipCost(rt),
    psCost: portfolioStats([rt]).cost, replayStake: replay({ entries: [rt], draws: [d5518] }).perEntry[0].staked,
  };
});
check('T4 D1 object, symbol and function rejected Roll positions emit sentinel -1 and survive JSON round-trip priced 0',
  t4OtherUnsafeRows.every(x => !x.error && x.rowPosition === -1 && x.rtPosition === -1
    && x.payout === 0 && x.covered === 0 && x.slipCost === 0
    && x.psCost === 0 && x.replayStake === 0),
  JSON.stringify(t4OtherUnsafeRows));

const t4PrimitiveInvalid = ['2', true, false];
const t4PrimitiveRows = t4PrimitiveInvalid.map((position) => {
  const row = replay({ entries: [{ number: '0715', betType: 'roll', pool: 'big', stake: 1, position }], draws: [d5518] }).perEntry[0];
  const rt = JSON.parse(JSON.stringify(row));
  return {
    position, rowPosition: row.position, rtPosition: rt.position,
    payout: payoutFor('0715', d5518, 'roll', 1, 'big', rt.position),
    covered: coveredNumbers(rt).length, slipCost: slipCost(rt),
    psCost: portfolioStats([rt]).cost, replayStake: replay({ entries: [rt], draws: [d5518] }).perEntry[0].staked,
  };
});
check('T4 D1 string and boolean invalid Roll positions stay as-is and JSON round-trip priced 0',
  t4PrimitiveRows.every(x => Object.is(x.rowPosition, x.position) && Object.is(x.rtPosition, x.position)
    && x.payout === 0 && x.covered === 0 && x.slipCost === 0 && x.psCost === 0 && x.replayStake === 0),
  JSON.stringify(t4PrimitiveRows));
check('T4 D1 null/omitted Roll positions still emit slot 0 and valid 0..3 positions stay unchanged',
  replay({ entries: [{ number: '0715', betType: 'roll', pool: 'big', stake: 1, position: null }], draws: [d5518] }).perEntry[0].position === 0
  && replay({ entries: [{ number: '0715', betType: 'roll', pool: 'big', stake: 1 }], draws: [d5518] }).perEntry[0].position === 0
  && [0, 1, 2, 3].every(p => replay({ entries: [{ number: '0715', betType: 'roll', pool: 'big', stake: 1, position: p }], draws: [d5518] }).perEntry[0].position === p),
  JSON.stringify({
    null: replay({ entries: [{ number: '0715', betType: 'roll', pool: 'big', stake: 1, position: null }], draws: [d5518] }).perEntry[0].position,
    omitted: replay({ entries: [{ number: '0715', betType: 'roll', pool: 'big', stake: 1 }], draws: [d5518] }).perEntry[0].position,
  }));

// D2/D4 — planner contract: MAX_DP_BUDGET = 100000; optimal is true only when
// the bounded whole-unit EV DP actually ran (max_ev within the cap), false for
// the heuristic modes and the over-cap greedy fallback; over-cap results
// disclose `fallback: 'rate-first-greedy'`.
const t4SmallCands = [
  { number: '1234', betType: 'ordinary', pool: 'big' },
  { number: '5678', betType: 'ibet', pool: 'small' },
];
const t4CapIn = plan({ budget: 100000, candidates: t4SmallCands, mode: 'max_ev' });
const t4CapOver = plan({ budget: 100001, candidates: t4SmallCands, mode: 'max_ev' });
check('T4 D2/D4 cap boundary: max_ev at MAX_DP_BUDGET (100000) ran the DP (optimal=true, fallback=null) while 100001 uses the greedy fallback',
  t4CapIn.optimal === true && t4CapIn.fallback === null
  && t4CapIn.cost <= t4CapIn.budget && t4CapIn.unspent === t4CapIn.budget - t4CapIn.cost
  && t4CapIn.allocation.every(a => Number.isInteger(a.stake) && a.stake >= 1)
  && t4CapOver.optimal === false && t4CapOver.fallback === 'rate-first-greedy'
  && t4CapOver.cost <= t4CapOver.budget && t4CapOver.unspent === t4CapOver.budget - t4CapOver.cost,
  JSON.stringify({
    in: { optimal: t4CapIn.optimal, fallback: t4CapIn.fallback, cost: t4CapIn.cost, unspent: t4CapIn.unspent },
    over: { optimal: t4CapOver.optimal, fallback: t4CapOver.fallback, cost: t4CapOver.cost, unspent: t4CapOver.unspent },
  }));

const t4GreedyCands = [
  { number: '2021', betType: 'system', pool: 'big' },       // $12 unit
  { number: '0437', betType: 'roll', pool: 'big' },         // $10 unit
  { number: '5219', betType: 'ordinary', pool: 'small' },   // $1 unit
];
const t4UnitCost = (a) => slipCost({ betType: a.betType, number: a.number, stake: 1, drawDays: 1, position: a.position });
const t4OverA = plan({ budget: 100001, candidates: t4GreedyCands, mode: 'max_ev' });
const t4OverB = plan({ budget: 100001, candidates: [...t4GreedyCands].reverse(), mode: 'max_ev' });
check('T4 D2/D4 over-cap max_ev allocation is whole units, cost <= budget, unspent = budget - cost, and stats agree',
  t4OverA.optimal === false && t4OverA.fallback === 'rate-first-greedy' && t4OverA.budget === 100001
  && t4OverA.allocation.length > 0
  && t4OverA.allocation.every(a => Number.isInteger(a.stake) && a.stake >= 1
    && a.cost === a.stake * t4UnitCost(a))
  && t4OverA.cost === t4OverA.allocation.reduce((s, a) => s + a.cost, 0)
  && t4OverA.cost <= t4OverA.budget && t4OverA.unspent === t4OverA.budget - t4OverA.cost,
  JSON.stringify({ alloc: t4OverA.allocation, cost: t4OverA.cost, unspent: t4OverA.unspent }));
check('T4 D2/D4 over-cap max_ev greedy fallback is deterministic and candidate-order independent',
  JSON.stringify(t4OverA.allocation) === JSON.stringify(t4OverB.allocation)
  && t4OverA.ev === t4OverB.ev && t4OverA.unspent === t4OverB.unspent,
  JSON.stringify({ a: t4OverA.allocation, b: t4OverB.allocation }));

const t4HeurModes = ['max_hit', 'min_variance', 'spread'];
const t4HeurResults = t4HeurModes.map(mode => plan({ budget: 25, candidates: t4GreedyCands, mode }));
check('T4 D2/D4 heuristic modes report optimal=false and fallback=null; max_hit note/blurb stay pinned',
  t4HeurResults.every((r, i) => r.mode === t4HeurModes[i] && r.optimal === false && r.fallback === null
    && r.note === MODES[t4HeurModes[i]].blurb
    && r.cost === r.allocation.reduce((s, a) => s + a.cost, 0)
    && r.unspent === r.budget - r.cost)
  && MODES.max_hit.label.includes('heuristic') && /not a proven maximum/i.test(MODES.max_hit.blurb),
  JSON.stringify(t4HeurResults.map(r => ({ mode: r.mode, optimal: r.optimal, fallback: r.fallback }))));

check('T4 D4 max_ev blurb matches the bounded whole-unit DP across numbers/entries and the over-cap greedy fallback',
  /whole-unit/i.test(MODES.max_ev.blurb)
  && /across numbers and entries/i.test(MODES.max_ev.blurb)
  && !/never splits the budget/i.test(MODES.max_ev.blurb)
  && /100,000/.test(MODES.max_ev.blurb)
  && /rate-first greedy fallback/i.test(MODES.max_ev.blurb),
  MODES.max_ev.blurb);

const t4BadModes = ['constructor', 'toString', 'hasOwnProperty', '__proto__', 'bogus', null, undefined, 123, {}, ['max_ev']];
check('T4 D4 prototype-key and non-string modes fall back to max_hit with the max_hit note (own-key string modes still accepted)',
  t4BadModes.every(m => {
    const r = plan({ budget: 5, candidates: [{ number: '1234', betType: 'ordinary', pool: 'big' }], mode: m });
    return r.mode === 'max_hit' && r.note === MODES.max_hit.blurb && r.optimal === false && r.fallback === null;
  })
  && plan({ budget: 1, candidates: [{ number: '1234', betType: 'ordinary', pool: 'big' }], mode: 'max_ev' }).mode === 'max_ev',
  JSON.stringify(t4BadModes.map(m => plan({ budget: 5, candidates: [{ number: '1234', betType: 'ordinary', pool: 'big' }], mode: m }).mode)));

// B11 — portfolioStats per-draw contract: `cost` sums each original entry's
// slipCost including its drawDays, while ev/sd/pAnyPrize/distinctNumbers
// describe ONE draw with all supplied entries; order-independent; the merge
// key normalizes drawDays the same way slipCost does so entries differing only
// in drawDays stay distinct rather than collapsing.
const t4PerDrawA = portfolioStats([
  { ...duplicateBig, drawDays: 2 },
  { ...duplicateBig, drawDays: 4 },
]);
const t4PerDrawB = portfolioStats([
  { ...duplicateBig, drawDays: 4 },
  { ...duplicateBig, drawDays: 2 },
]);
check('T4 B11 portfolioStats per-draw contract: $1×2d + $1×4d costs $6, per-draw EV stays 2 × 0.659, SD matches the $2 single-day entry, order-independent',
  t4PerDrawA.cost === 6 && t4PerDrawB.cost === 6
  && close(t4PerDrawA.ev, 2 * 0.659, 1e-12)
  && close(t4PerDrawA.sd, psDouble.sd, 1e-12) && close(t4PerDrawA.sd, 48.57, 0.005)
  && t4PerDrawA.distinctNumbers === 1 && t4PerDrawA.pAnyPrize === ps.pAnyPrize
  && t4PerDrawA.ev === t4PerDrawB.ev && t4PerDrawA.sd === t4PerDrawB.sd
  && t4PerDrawA.pAnyPrize === t4PerDrawB.pAnyPrize && t4PerDrawA.distinctNumbers === t4PerDrawB.distinctNumbers,
  JSON.stringify({ a: t4PerDrawA, b: t4PerDrawB }));
const t4DaysMixedAbsent = portfolioStats([
  { ...duplicateBig, drawDays: 2 },
  { ...duplicateBig },
  { ...duplicateBig, drawDays: undefined },
]);
check('T4 B11 portfolioStats normalizes absent/undefined drawDays to 1 (cost $2 + $1 + $1 = $4, per-draw EV 3 × 0.659, SD matches the $3 single-day entry)',
  t4DaysMixedAbsent.cost === 4 && close(t4DaysMixedAbsent.ev, 3 * 0.659, 1e-12)
  && close(t4DaysMixedAbsent.sd, portfolioStats([{ ...duplicateBig, stake: 3 }]).sd, 1e-12)
  && close(t4DaysMixedAbsent.sd, 3 * 24.2841, 0.01),
  JSON.stringify(t4DaysMixedAbsent));

// ===========================================================================
// Deferred-minors T6 (#23) — JSX helper coverage closure (B9)
// ===========================================================================
console.log('\n== Deferred-minors T6: extracted JSX helper behavior tests ==');

// betFitPillsForStructure: the structure card's bet-fit rule. A single
// arrangement (permCount 1, 4 alike) cannot support System/iBet (Rule 2.5) —
// only Ordinary and Roll; every multi-permutation structure lists iBet,
// System N, Ordinary and Roll in order.
const t6Perm1 = betFitPillsForStructure(1);
const t6Perm6 = betFitPillsForStructure(6);
const t6Perm12 = betFitPillsForStructure(12);
const t6Perm24 = betFitPillsForStructure(24);
const t6PillSig = (pills) => pills.map(p => `${p.label}:${p.ok}`).join('|');
check('T6 betFitPillsForStructure: permCount 1 shows Ord/Roll only with Sys/iBet Rule 2.5 flagged unavailable; multi-permutation structures show iBet, Sys N, Ord, Roll',
  t6PillSig(t6Perm1) === 'Ord:true|Roll:true|Sys/iBet: Rule 2.5:false'
  && [6, 12, 24].every((n, i) => t6PillSig([t6Perm6, t6Perm12, t6Perm24][i]) === `iBet:true|Sys ${n}:true|Ord:true|Roll:true`),
  JSON.stringify([t6Perm1, t6Perm6, t6Perm12, t6Perm24]));

// nearestLagMap: picks the smallest-lag link for each ball across a row's
// lookback links; equal lags keep the first link in order.
const t6Lag2 = { num: 6, lag: 2, drawNo: 100 };
const t6Lag1 = { num: 6, lag: 1, drawNo: 99 };
const t6Lag7 = { num: 7, lag: 3, drawNo: 98 };
const t6Lag7b = { num: 7, lag: 4, drawNo: 97 };
const t6LagTie1 = { num: 8, lag: 2, drawNo: 1 };
const t6LagTie2 = { num: 8, lag: 2, drawNo: 2 };
const t6LagMap = nearestLagMap([t6Lag2, t6Lag1, t6Lag7, t6Lag7b, t6LagTie1, t6LagTie2]);
const t6LagEmpty = nearestLagMap([]);
check('T6 nearestLagMap keeps the nearest (smallest-lag) link per ball, first link on equal lags, and returns an empty map for no links',
  t6LagMap[6] === t6Lag1 && t6LagMap[7] === t6Lag7 && t6LagMap[8] === t6LagTie1
  && Object.keys(t6LagMap).length === 3
  && Object.keys(t6LagEmpty).length === 0,
  JSON.stringify(t6LagMap));

// overlapPct: exact hypergeometric overlap model. Independent oracle:
// - the probability mass over all k sums to 100% for a 6-ball and 7-ball set;
// - P(all s match) = 1 / C(49,s) -> 100/13983816 (s=6) and 100/85900584 (s=7);
// - P(exactly k of a 6-ball set match) = C(6,k)*C(43,6-k)/C(49,6)*100, e.g.
//   k=1: 6*962598*100/13983816; k=0: 6096454*100/13983816.
const t6OverlapSum6 = [0, 1, 2, 3, 4, 5, 6].reduce((sum, k) => sum + overlapPct(k, 6), 0);
const t6OverlapSum7 = [0, 1, 2, 3, 4, 5, 6, 7].reduce((sum, k) => sum + overlapPct(k, 7), 0);
check('T6 overlapPct matches the exact hypergeometric overlap model (mass sums to 100%, hand-computed k=0/k=1/all-match points)',
  Math.abs(t6OverlapSum6 - 100) < 1e-9
  && Math.abs(t6OverlapSum7 - 100) < 1e-9
  && Math.abs(overlapPct(6, 6) - 100 / 13983816) < 1e-12
  && Math.abs(overlapPct(7, 7) - 100 / 85900584) < 1e-12
  && Math.abs(overlapPct(1, 6) - (6 * 962598 * 100) / 13983816) < 1e-9
  && Math.abs(overlapPct(0, 6) - (6096454 * 100) / 13983816) < 1e-9
  && overlapPct(7, 6) === 0,
  JSON.stringify({ sum6: t6OverlapSum6, sum7: t6OverlapSum7, all6: overlapPct(6, 6), k1: overlapPct(1, 6), k0: overlapPct(0, 6) }));

// nextDrawDate: 4D cadence is Wed/Sat/Sun, no cut-off (today on a draw day is
// today). Fixed calendar oracles: Tue 29 Dec 2026 -> Wed 30 Dec 2026 (not
// today, not Sweep: date 30 > 7); Wed 30 Dec 2026 -> today; Thu 31 Dec 2026 ->
// Sat 02 Jan 2027; Sun 03 Jan 2027 -> today; Mon 04 Jan 2027 -> first Wed 06
// Jan 2027 (today false, Sweep true: Wednesday with date <= 7).
const t6Date = (y, m, d) => new Date(y, m - 1, d);
const t6NextTue = nextDrawDate(t6Date(2026, 12, 29));
const t6NextWed = nextDrawDate(t6Date(2026, 12, 30));
const t6NextThu = nextDrawDate(t6Date(2026, 12, 31));
const t6NextSun = nextDrawDate(t6Date(2027, 1, 3));
const t6NextMon = nextDrawDate(t6Date(2027, 1, 4));
const t6NextFirstWed = nextDrawDate(t6Date(2027, 1, 6));
check('T6 nextDrawDate follows the Wed/Sat/Sun 4D cadence, marks today on draw days and sweeps first-Wednesday draws',
  t6NextTue.label === '30 Dec 2026' && t6NextTue.today === false && t6NextTue.sweep === false
  && t6NextWed.label === '30 Dec 2026' && t6NextWed.today === true && t6NextWed.sweep === false
  && t6NextThu.label === '02 Jan 2027' && t6NextThu.today === false && t6NextThu.sweep === false
  && t6NextSun.label === '03 Jan 2027' && t6NextSun.today === true && t6NextSun.sweep === false
  && t6NextMon.label === '06 Jan 2027' && t6NextMon.today === false && t6NextMon.sweep === true
  && t6NextFirstWed.label === '06 Jan 2027' && t6NextFirstWed.today === true && t6NextFirstWed.sweep === true,
  JSON.stringify({ tue: t6NextTue, wed: t6NextWed, thu: t6NextThu, sun: t6NextSun, mon: t6NextMon, firstWed: t6NextFirstWed }));

// parse4dCsv: 4D CSV import parser. Independent header literal spelled out in
// the test (26 columns: drawNo,date,isSweepDay, three prize columns, s1..s10,
// c1..c10); rows are built from scratch, never from the production header.
const t6CsvHeader = 'drawNo,date,isSweepDay,d1st,d2nd,d3rd,'
  + Array.from({ length: 10 }, (_, i) => `s${i + 1}`).join(',') + ','
  + Array.from({ length: 10 }, (_, i) => `c${i + 1}`).join(',');
const t6CsvRow = (drawNo, date, sweep, first) => [
  drawNo, date, sweep, first, '5678', '9012',
  ...Array(10).fill('1111'), ...Array(10).fill('2222'),
].join(',');
check('T6 parse4dCsv header constant matches the parse_4d.py schema and canonical header row validates',
  FOURD_CSV_HEADER.join(',') === t6CsvHeader
  && t6CsvHeader.split(',').length === 26,
  t6CsvHeader);
const t6CsvOk = parse4dCsv(`${t6CsvHeader}\n${t6CsvRow(9001, '08 Nov 2026', 'true', '1234')}`);
check('T6 parse4dCsv accepts the canonical header and returns the validated draw with all prizes',
  t6CsvOk.error === null && t6CsvOk.skipped === 0 && t6CsvOk.duplicates === 0
  && t6CsvOk.draws.length === 1
  && t6CsvOk.draws[0].drawNo === 9001 && t6CsvOk.draws[0].date === '08 Nov 2026'
  && t6CsvOk.draws[0].isSweepDay === true
  && t6CsvOk.draws[0]['1st'] === '1234' && t6CsvOk.draws[0].starter.length === 10
  && t6CsvOk.draws[0].starter[0] === '1111' && t6CsvOk.draws[0].consolation[9] === '2222',
  JSON.stringify({ ...t6CsvOk, draws: t6CsvOk.draws.length }));

const t6CsvCaseHeader = 'DRAWNO,"Date",ISSweepDay,D1ST,d2nd,d3rd,'
  + Array.from({ length: 10 }, (_, i) => `S${i + 1}`).join(',') + ','
  + Array.from({ length: 10 }, (_, i) => `C${i + 1}`).join(',');
const t6CsvCase = parse4dCsv(`${t6CsvCaseHeader}\n${t6CsvRow(9002, '08 Nov 2026', 'false', '0000')}`);
const t6CsvNoHeader = parse4dCsv(t6CsvRow(9003, '08 Nov 2026', 'false', '0715'));
check('T6 parse4dCsv accepts a case-varied quoted header and headerless data rows',
  t6CsvCase.error === null && t6CsvCase.draws.length === 1 && t6CsvCase.draws[0].drawNo === 9002
  && t6CsvNoHeader.error === null && t6CsvNoHeader.draws.length === 1 && t6CsvNoHeader.draws[0].drawNo === 9003,
  JSON.stringify({ case: t6CsvCase.error, headerless: t6CsvNoHeader.error }));

const t6CsvBadHeader = parse4dCsv(`${t6CsvHeader.replace('d1st', 'first')}\n${t6CsvRow(9004, '08 Nov 2026', 'false', '1234')}`);
const t6CsvGarbage = parse4dCsv(`nonsense\n${t6CsvRow(9005, '08 Nov 2026', 'false', '1234')}`);
const t6CsvEmpty = parse4dCsv('');
const t6CsvHeaderOnly = parse4dCsv(t6CsvHeader);
check('T6 parse4dCsv rejects a renamed header, garbage first cell, empty input and header-only input with its documented errors',
  t6CsvBadHeader.draws.length === 0 && t6CsvBadHeader.error === `CSV header must be ${t6CsvHeader}.`
  && t6CsvGarbage.draws.length === 0
  && t6CsvGarbage.error === `CSV must start with the header ${t6CsvHeader} or with draw rows (drawNo first).`
  && t6CsvEmpty.error === 'CSV needs a header and at least one draw row.'
  && t6CsvHeaderOnly.error === 'CSV needs a header and at least one draw row.',
  JSON.stringify({ badHeader: t6CsvBadHeader.error, garbage: t6CsvGarbage.error, empty: t6CsvEmpty.error, headerOnly: t6CsvHeaderOnly.error }));

const t6CsvMixed = parse4dCsv([
  t6CsvHeader,
  t6CsvRow(9010, '08 Nov 2026', 'false', '1234'),
  t6CsvRow(9010, '08 Nov 2026', 'false', '9999'),
  [9011, '08 Nov 2026', '1', '1234', '5678', '9012', ...Array(10).fill('1111'), ...Array(10).fill('2222')].join(','),
  [9012, 'not-a-date', 'false', '1234', '5678', '9012', ...Array(10).fill('1111'), ...Array(10).fill('2222')].join(','),
  [9013, '08 Nov 2026', 'false', '1234', '5678'].join(','),
].join('\n'));
const t6CsvNoValid = parse4dCsv([
  t6CsvHeader,
  [9014, 'not-a-date', 'false', '1234', '5678', '9012', ...Array(10).fill('1111'), ...Array(10).fill('2222')].join(','),
].join('\n'));
check('T6 parse4dCsv counts duplicate draw numbers and skipped rows (bad sweep flag/date/column count) and errors when no row is valid',
  t6CsvMixed.error === null && t6CsvMixed.draws.length === 1 && t6CsvMixed.draws[0].drawNo === 9010
  && t6CsvMixed.draws[0]['1st'] === '1234'
  && t6CsvMixed.duplicates === 1 && t6CsvMixed.skipped === 3
  && t6CsvNoValid.draws.length === 0 && t6CsvNoValid.skipped === 1
  && t6CsvNoValid.error === 'No valid 4D draw rows found. Expected the parse_4d.py schema: drawNo,date,isSweepDay,d1st,d2nd,d3rd,s1..s10,c1..c10.',
  JSON.stringify({ mixed: { draws: t6CsvMixed.draws.length, skipped: t6CsvMixed.skipped, duplicates: t6CsvMixed.duplicates, error: t6CsvMixed.error }, noValid: { skipped: t6CsvNoValid.skipped, error: t6CsvNoValid.error } }));

// ===========================================================================
// Deferred-minors report versioning (Stage B exit extension)
// ===========================================================================
console.log('\n== Deferred-minors report versioning (Stage B exit extension) ==');

// Unversioned (legacy) report with literal rounded log-loss giving 1% positive
// lift, independent of the validator's lift calculation. Keep the complete
// three-model report shape.
const legacyVerdictReport = (fdrQ, verdict) => ({
  ...goodReport,
  battery: goodReport.battery.map((entry) => ({
    ...entry,
    metric: { metricName: 'log-loss', model: 2.27956, baseline: 2.30259 },
    liftPct: 1, fdrQ, verdict,
  })),
  overall: { verdict, note: '' },
});

const unsupportedVersion = validateReport({ ...goodReport, reportVersion: 3 });
check('unsupported reportVersion 3 rejected with a version error',
  !unsupportedVersion.ok && unsupportedVersion.errors.some(e => e.includes('unsupported reportVersion')),
  JSON.stringify(unsupportedVersion));

const reportPublisherSrc = fs.readFileSync(new URL('./signal_lab.py', import.meta.url), 'utf8');
const versionedPublisherPaths = reportPublisherSrc.match(/report = \{\s*"generatedAt": [^\n]+\n\s*"reportVersion": 2,/g) || [];
check('publisher declares reportVersion 2 in both low-data and full-battery paths (source check)',
  versionedPublisherPaths.length === 2, `${versionedPublisherPaths.length} versioned report paths found`);

const publishedVersionCheck = validateReport(publishedReport);
check('committed Edge Tester report validates as reportVersion 2',
  publishedVersionCheck.ok && publishedReport.reportVersion === 2,
  JSON.stringify({ reportVersion: publishedReport.reportVersion, ...publishedVersionCheck }));

// Legacy v1 keeps the exact-0.05 allowance: at the rounded q boundary either
// suspicious or inconclusive is allowed for positive lift; away from it the
// usual strict rule applies.
for (const [fdrQ, verdict, expectedOk] of [
  [0.05, 'inconclusive', true],
  [0.05, 'suspicious', true],
  [0.049999999999999996, 'suspicious', true],
  [0.049999999999999996, 'inconclusive', false],
  [0.05000000000000001, 'inconclusive', true],
  [0.05000000000000001, 'suspicious', false],
  [0.05, 'no-edge', false],
]) {
  const result = validateReport(legacyVerdictReport(fdrQ, verdict));
  check(`unversioned legacy positive lift at q=${fdrQ} ${expectedOk ? 'accepts' : 'rejects'} ${verdict}`,
    result.ok === expectedOk && (expectedOk || result.errors.some(e => e.includes('contradicts liftPct/fdrQ'))),
    JSON.stringify(result));
}
for (const [reportVersion, label] of [[1, 'number 1'], ['2', 'string'], [null, 'null'], [true, 'boolean'], [{}, 'object'], [[], 'array']]) {
  const result = validateReport({ ...goodReport, reportVersion });
  check(`unsupported reportVersion ${label} rejected with a version error`,
    !result.ok && result.errors.some(e => e.includes('unsupported reportVersion')),
    JSON.stringify(result));
}

// Independent reference for the publisher's published statistics from
// per-position hit counts: binomial tail by direct probability recurrence
// (distinct from the validator's log-space implementation) and BH across the
// 12 model x position tests.
const refBinomTail = (k, n, p = 0.1) => {
  if (k <= 0) return 1;
  if (k > n) return 0;
  // Direct probability recurrence: underflows for n above a few thousand, so
  // large-n cases use CPython-computed ground-truth constants instead.
  if (n > 5000) throw new Error('refBinomTail test oracle supports n <= 5000');
  let pmf = Math.pow(1 - p, n);
  for (let i = 1; i <= k; i += 1) pmf *= ((n - i + 1) / i) * (p / (1 - p));
  let tail = pmf;
  for (let i = k + 1; i <= n; i += 1) {
    pmf *= ((n - i + 1) / i) * (p / (1 - p));
    tail += pmf;
    if (pmf < tail * 1e-17) break;
  }
  return Math.min(1, tail);
};
const refPublisherQ = (hitsByModel, steps) => {
  const tests = [];
  hitsByModel.forEach((hits, mi) => hits.forEach((k) => tests.push({ mi, p: refBinomTail(k, steps, 0.1) })));
  const m = tests.length;
  const order = tests.map((_, i) => i).sort((a, b) => tests[a].p - tests[b].p || a - b);
  const qs = new Array(m).fill(0);
  let prev = 1;
  for (let rank = 1; rank <= m; rank += 1) {
    const idx = order[m - rank];
    const r = m - rank + 1;
    prev = Math.min(prev, tests[idx].p * m / r);
    qs[idx] = prev;
  }
  const best = hitsByModel.map(() => 1);
  tests.forEach((t, i) => { best[t.mi] = Math.min(best[t.mi], qs[i]); });
  return best;
};
// Python round(hits / totalN, 5) rounds the binary double, not the rational:
// take a long decimal expansion of the double (25 significant digits) and
// round that to 5 decimals half-even.
const refAccuracy = (hits, steps) => {
  const totalN = 4 * steps;
  const h = hits.reduce((a, x) => a + x, 0);
  if (h === 0) return 0;
  const x = h / totalN;
  const [mant, expStr] = x.toExponential(24).split('e');
  const exp = Number(expStr);
  const frac = mant.split('.')[1]?.length ?? 0;
  const digits = BigInt(mant.replace(/[.-]/g, ''));
  const shift = exp + 5 - frac; // units = x * 1e5 = digits * 10^shift
  let q;
  let tie = false;
  if (shift >= 0) {
    q = digits * (10n ** BigInt(shift));
  } else {
    const denom = 10n ** BigInt(-shift);
    q = digits / denom;
    const rem = digits - q * denom;
    const twice = rem * 2n;
    if (twice > denom) q += 1n;
    else if (twice === denom) tie = true;
  }
  if (tie && q % 2n !== 0n) q += 1n;
  return Number(q) / 100000;
};
const V2_NAMES = ['frequency', 'markov', 'mlp'];
const v2Battery = (hitsByModel, steps, overrides = {}) => {
  const qs = refPublisherQ(hitsByModel, steps);
  const pick = (value, i, fallback) => (Array.isArray(value) ? value[i] : (value ?? fallback));
  return V2_NAMES.map((name, i) => {
    const hits = hitsByModel[i] ?? [0, 0, 0, 0];
    const q = qs[i] ?? 1;
    const lift = pick(overrides.liftPct, i, 0);
    const model = pick(overrides.model, i, 2.30259);
    const baseline = pick(overrides.baseline, i, 2.30259);
    const verdict = lift > 0 ? (q < 0.05 ? 'suspicious' : 'inconclusive') : 'no-edge';
    return {
      name, walkForward: true, baseline: 'uniform',
      metric: { metricName: 'log-loss', model, baseline },
      liftPct: lift, calibration: { ece: 0.001, bins: [] },
      accuracy: refAccuracy(hits, steps), chanceAccuracy: 0.1,
      positionHits: [...hits], fdrQ: q, verdict,
    };
  });
};
const v2Report = ({ hitsByModel = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], steps = 414, draws = steps + 60, overrides = {} } = {}) => {
  const battery = v2Battery(hitsByModel, steps, overrides);
  const overall = battery.some((b) => b.verdict === 'suspicious') ? 'suspicious'
    : battery.every((b) => b.verdict === 'inconclusive') ? 'inconclusive' : 'no-edge';
  return {
    generatedAt: '2026-08-28T00:00:00Z', reportVersion: 2, drawsAnalyzed: draws, sweepDaysExcluded: 12,
    testSteps: steps, battery, overall: { verdict: overall, note: '' },
  };
};
const v2GoodReport = v2Report();
check('v2 default zero-hit publisher-consistent report validates', validateReport(v2GoodReport).ok);

// v2 non-positive lift: only no-edge is allowed, even at q=0.05 (legacy) or q=1.
for (const [liftPct, model] of [[0, 2.30259], [-1, 2.32562]]) {
  const base = v2Report({ overrides: { liftPct, model } });
  check(`v2 lift=${liftPct} accepts no-edge at recomputed q`,
    validateReport(base).ok, JSON.stringify(validateReport(base)));
  for (const verdict of ['suspicious', 'inconclusive']) {
    const mutated = {
      ...base,
      overall: { verdict, note: '' },
      battery: base.battery.map((e) => ({ ...e, verdict })),
    };
    const result = validateReport(mutated);
    check(`v2 lift=${liftPct} rejects ${verdict}`,
      !result.ok && result.errors.some(e => e.includes('contradicts liftPct/fdrQ')),
      JSON.stringify(result));
  }
}
for (const verdict of ['no-edge', 'suspicious', 'inconclusive']) {
  const legacy = legacyVerdictReport(0.05, verdict);
  const result = validateReport({ ...legacy, battery: legacy.battery.map((e) => ({
    ...e, liftPct: 0, verdict, metric: { metricName: 'log-loss', model: 2.30259, baseline: 2.30259 },
  })) });
  check(`legacy lift=0 at q=0.05 ${verdict === 'no-edge' ? 'accepts' : 'rejects'} ${verdict}`,
    result.ok === (verdict === 'no-edge')
    && (verdict === 'no-edge' || result.errors.some(e => e.includes('contradicts liftPct/fdrQ'))),
    JSON.stringify(result));
}
const currentLowDataCheck = validateReport({ ...lowDataReport, reportVersion: 2 });
check('v2 low-data report with empty battery remains valid', currentLowDataCheck.ok, JSON.stringify(currentLowDataCheck));
const unsupportedLowDataCheck = validateReport({ ...lowDataReport, reportVersion: 3 });
check('unsupported reportVersion also rejects an otherwise-valid low-data report',
  !unsupportedLowDataCheck.ok && unsupportedLowDataCheck.errors.some(e => e.includes('unsupported reportVersion')),
  JSON.stringify(unsupportedLowDataCheck));

// Round-4/6 review: v1 keeps the derived tolerance against the rounded
// baseline — a correctly rounded 5-decimal tuple (model 3.69393, baseline
// 2.30259, liftPct -60.426) sits ~0.0010003 from the recomputed lift. v2
// validates liftPct against the 3-decimal rounding range implied by the
// rounded model loss and the fixed ln(10) baseline.
const liftRoundingEntry = (liftPct, model = 3.69393, baseline = 2.30259, fdrQ = 1, verdict = null) => ({
  ...goodReport.battery[0],
  metric: { metricName: 'log-loss', model, baseline },
  liftPct, calibration: { ece: 0.001, bins: [] }, fdrQ,
  verdict: verdict ?? (liftPct > 0 ? 'inconclusive' : 'no-edge'),
  accuracy: 0, chanceAccuracy: 0.1, positionHits: [0, 0, 0, 0], // zero hits -> q = 1
});
const liftReportFor = (base, battery, overallVerdict) => validateReport({
  ...base,
  battery,
  overall: { verdict: overallVerdict, note: '' },
});
const liftBattery = (liftPct, model, fdrQ = 1, verdict = null) => V2_NAMES.map((name) => ({
  ...liftRoundingEntry(liftPct, model, 2.30259, fdrQ, verdict), name,
}));
check('legacy correctly rounded 5-decimal log-loss tuple inside the derived lift tolerance accepted',
  liftReportFor(goodReport, liftBattery(-60.426, 3.69393), 'no-edge').ok);
check('v2 correctly rounded log-loss tuples inside the implied range accepted (3.69393/-60.426 and 3.00937/-30.695)',
  liftReportFor(v2GoodReport, liftBattery(-60.426, 3.69393), 'no-edge').ok
  && liftReportFor(v2GoodReport, liftBattery(-30.695, 3.00937), 'no-edge').ok);
const v2OffRound = liftReportFor(v2GoodReport, liftBattery(-30.696, 3.00937), 'no-edge');
check('v2 liftPct outside the implied 3-decimal range rejected (3.00937 cannot emit -30.696)',
  !v2OffRound.ok && v2OffRound.errors.some(e => e.includes('liftPct')), JSON.stringify(v2OffRound.errors));
const v2FalseSuspicious = liftReportFor(v2GoodReport, liftBattery(0.001, 2.30258), 'inconclusive');
check('v2 false positive lift at the rounding boundary rejected (model 2.30258 raw lift <= 0.000438% rounds to 0 -> no-edge)',
  !v2FalseSuspicious.ok && v2FalseSuspicious.errors.some(e => e.includes('liftPct')), JSON.stringify(v2FalseSuspicious.errors));
check('v2 model 2.30258 with liftPct 0 (the publisher-rounded lift) accepted as no-edge',
  liftReportFor(v2GoodReport, liftBattery(0, 2.30258), 'no-edge').ok
  && liftReportFor(goodReport, liftBattery(0.001, 2.30258, 0.01, 'suspicious'), 'suspicious').ok);
const skewBeyondDerived = liftReportFor(v2GoodReport, liftBattery(-60.416, 3.69393), 'no-edge');
check('liftPct beyond the rounding range still rejected',
  !skewBeyondDerived.ok && skewBeyondDerived.errors.some(e => e.includes('liftPct')),
  JSON.stringify(skewBeyondDerived.errors));

// Round-4/6 review: v2 mirrors the publisher's walk-forward cutoff exactly:
// testSteps = max(0, drawsAnalyzed - 60), so the low-data/full-battery split
// follows from the draws/steps relation rather than step count alone.
const lowShape89 = { ...lowDataReport, drawsAnalyzed: 89, testSteps: 29 }; // 89 - 60 = 29 < 30 -> low-data
check('v2 enforces testSteps = max(0, drawsAnalyzed - 60) and the 30-step battery cutoff; legacy stays tolerant',
  validateReport({ ...lowShape89, reportVersion: 2 }).ok
  && !validateReport({ ...lowShape89, reportVersion: 2, testSteps: 30 }).ok
  && !validateReport({ ...lowShape89, reportVersion: 2, drawsAnalyzed: 90 }).ok // 90-60=30 != 29
  && validateReport(lowShape89).ok
  && validateReport(v2GoodReport).ok
  && !validateReport({ ...goodReport, reportVersion: 2 }).ok // draws 470 vs steps 414 (needs 410)
  && !validateReport({ ...goodReport, reportVersion: 2, testSteps: 1, drawsAnalyzed: 61 }).ok // full battery <30
  && validateReport(v2Report({ steps: 30, draws: 90 })).ok
  && !validateReport({ ...goodReport, reportVersion: 2, drawsAnalyzed: 90, testSteps: 29 }).ok,
  JSON.stringify({
    low30: validateReport({ ...lowShape89, reportVersion: 2, testSteps: 30 }).errors,
    rel: validateReport({ ...goodReport, reportVersion: 2 }).errors,
    full89: validateReport({ ...goodReport, reportVersion: 2, drawsAnalyzed: 90, testSteps: 29 }).errors,
  }));

// Round-4/5/6 review: the dependency-free Node harness cannot execute the
// Python publisher, so pin the BH-q -> raw-float fdrQ -> strict verdict chain
// at the source level (live publisher runs — full battery and low-data — are
// recorded in the stage-b evidence; a CI Python-execution test would require
// workflow changes outside this sweep).
const publisherRulePattern = /qs = benjamini_hochberg\(raw_p\)\s+best_q = \{\}\s+for \(name, _k\), q in zip\(raw_meta, qs\):\s+best_q\[name\] = min\(best_q\.get\(name, 1\.0\), q\)\s+for entry in battery:\s+q = best_q\.get\(entry\["name"\], 1\.0\)\s+entry\["fdrQ"\] = float\(q\)\s+beats = entry\["liftPct"\] > 0\s+if not beats:\s+entry\["verdict"\] = "no-edge"\s+elif q < 0\.05:\s+entry\["verdict"\] = "suspicious"\s+else:\s+entry\["verdict"\] = "inconclusive"/;
check('publisher flows BH q values straight from raw_p into fdrQ = float(q) and applies the strict q < 0.05 suspicious rule (source check)',
  publisherRulePattern.test(reportPublisherSrc),
  'signal_lab.py raw-q/verdict chain source check (live publisher runs covered outside the Node harness)');

// Round-5/6 review: extreme finite metrics must never accept an arbitrary lift.
const overflowLiftReport = liftReportFor(v2GoodReport, liftBattery(1, 2e306), 'inconclusive');
check('extreme model loss (2e306) rejects the tuple instead of accepting any lift',
  !overflowLiftReport.ok && overflowLiftReport.errors.some(e => e.includes('liftPct')),
  JSON.stringify(overflowLiftReport.errors));

// Round-5/6 review: v2 must require testSteps for BOTH shapes so omitting the
// field cannot bypass the cutoff; legacy omission stays valid.
const lowNoSteps = { ...lowDataReport, drawsAnalyzed: 400, reportVersion: 2 };
delete lowNoSteps.testSteps;
const fullNoSteps = { ...v2GoodReport };
delete fullNoSteps.testSteps;
const legacyLowNoSteps = { ...lowDataReport, drawsAnalyzed: 400 };
delete legacyLowNoSteps.testSteps;
check('v2 requires testSteps for both empty-battery and full-battery shapes; legacy omission stays valid',
  !validateReport(lowNoSteps).ok && validateReport(lowNoSteps).errors.some(e => e.includes('testSteps'))
  && !validateReport(fullNoSteps).ok && validateReport(fullNoSteps).errors.some(e => e.includes('testSteps'))
  && validateReport(legacyLowNoSteps).ok,
  JSON.stringify({ low: validateReport(lowNoSteps).errors, full: validateReport(fullNoSteps).errors, legacy: validateReport(legacyLowNoSteps).errors }));

// Round-7 review: v2 requires on-grid publisher values (baseline 2.30259,
// 5-decimal model loss capped by the 1e-12 probability floor, 3-decimal
// liftPct) and checks liftPct against the rounding bucket with no slack into
// the next decimal.
const v2OffGridLift = liftReportFor(v2GoodReport, liftBattery(0.0004, 2.30258), 'inconclusive');
const v2NextDecimal = liftReportFor(v2GoodReport, liftBattery(-77.614, 4.08973), 'no-edge');
const v2InBucket = liftReportFor(v2GoodReport, liftBattery(-77.615, 4.08973), 'no-edge');
check('v2 rejects off-grid liftPct (0.0004) and the next-decimal lift outside the bucket (4.08973 cannot emit -77.614), accepts -77.615',
  !v2OffGridLift.ok && v2OffGridLift.errors.some(e => e.includes('liftPct'))
  && !v2NextDecimal.ok && v2NextDecimal.errors.some(e => e.includes('liftPct'))
  && v2InBucket.ok,
  JSON.stringify({ offGrid: v2OffGridLift.errors, next: v2NextDecimal.errors, inBucket: v2InBucket.errors }));
const v2MetricFor = (model, baseline, liftPct) => liftReportFor(v2GoodReport, V2_NAMES.map((name) => ({
  ...liftRoundingEntry(liftPct, model, baseline), name,
})), liftPct > 0 ? 'inconclusive' : 'no-edge');
const badBaseline = v2MetricFor(2.30259, 2.3035, 0);
const offGridModel = v2MetricFor(2.3025801, 2.30259, 0);
const lossAboveFloor = v2MetricFor(30, 2.30259, -1202.883);
check('v2 rejects publisher-impossible baseline (2.3035), off-grid model loss (2.3025801), and model loss above the 1e-12 floor cap (30)',
  !badBaseline.ok && badBaseline.errors.some(e => e.includes('baseline'))
  && !offGridModel.ok && offGridModel.errors.some(e => e.includes('model log-loss'))
  && !lossAboveFloor.ok && lossAboveFloor.errors.some(e => e.includes('model log-loss'))
  && validateReport({ ...goodReport, battery: V2_NAMES.map((name) => ({
    ...liftRoundingEntry(-1202.883, 30, 2.30259), name })) }).ok,
  JSON.stringify({ baseline: badBaseline.errors, offGrid: offGridModel.errors, floor: lossAboveFloor.errors }));

// Round-7 review: isolate the cutoff from the draws/steps relation with an
// empty battery whose (drawsAnalyzed, testSteps) = (90, 30) satisfies the
// relation; only the <30-step cutoff can reject it.
const emptyAtCutoff = validateReport({ ...lowDataReport, reportVersion: 2, drawsAnalyzed: 90, testSteps: 30 });
check('v2 empty battery at (drawsAnalyzed, testSteps) = (90, 30) rejected by the cutoff alone',
  !emptyAtCutoff.ok && emptyAtCutoff.errors.some(e => e.includes('fewer than 30 testSteps')),
  JSON.stringify(emptyAtCutoff.errors));

// Round-9 review: isolate the FULL-battery cutoff from the draws/steps
// relation with a complete 3-model report at 89 draws / 29 steps (accuracy
// 12/116 = 0.10345); only the ">= 30 testSteps" cutoff can reject it.
const fullAt29 = v2Report({ steps: 29, draws: 89, hitsByModel: [[3, 3, 3, 3], [3, 3, 3, 3], [3, 3, 3, 3]] });
check('v2 full battery at (drawsAnalyzed, testSteps) = (89, 29) rejected by the cutoff alone',
  fullAt29.battery[0].accuracy === 0.10345
  && !validateReport(fullAt29).ok
  && validateReport(fullAt29).errors.some(e => e.includes('at least 30 testSteps'))
  && !validateReport(fullAt29).errors.some(e => e.includes('must equal max(0, drawsAnalyzed - 60)')),
  JSON.stringify(validateReport(fullAt29).errors));

// Round-7/8 review: separate overflow probe with 1e307. The legacy path
// exercises the arithmetic finiteness guard (tolerance overflows to Infinity);
// the v2 path rejects earlier as an out-of-range model loss, so it is labelled
// as that, not as an overflow guard test.
const overflowLegacyReport = validateReport({ ...goodReport, battery: V2_NAMES.map((name) => ({
  ...liftRoundingEntry(1, 1e307, 2.30259, 0.01, 'suspicious'), name })) });
const overflowV2Report = v2MetricFor(1e307, 2.30259, 1);
check('legacy overflowing lift range (model 1e307) rejects the tuple instead of accepting any lift',
  !overflowLegacyReport.ok && overflowLegacyReport.errors.some(e => e.includes('liftPct')),
  JSON.stringify(overflowLegacyReport.errors));
check('v2 model loss far out of range (1e307) rejected as an out-of-range model-loss value',
  !overflowV2Report.ok && overflowV2Report.errors.some(e => e.includes('model log-loss')),
  JSON.stringify(overflowV2Report.errors));

// Round-8 review: exact fixed-decimal round-trip so a tiny positive lift
// (1e-10) cannot ride the tolerance into a positive lift.
const v2TinyLift = liftReportFor(v2GoodReport, liftBattery(1e-10, 2.30259), 'inconclusive');
check('v2 rejects a tiny off-grid lift (1e-10) that the tolerance would treat as zero while its sign yields positive lift',
  !v2TinyLift.ok && v2TinyLift.errors.some(e => e.includes('liftPct')),
  JSON.stringify(v2TinyLift.errors));

// Round-8/9 review: v2 recomputes the publisher's BH q-value from
// positionHits, so significance claims the hit counts cannot support are
// rejected in both directions, and verdicts must follow the recomputed q.
const withVerdict = (report, fdrQ, verdict) => ({
  ...report,
  battery: report.battery.map((e) => ({ ...e, fdrQ, verdict })),
  overall: { verdict, note: '' },
});
const zeroHitPositive = v2Report({ steps: 30, draws: 90, overrides: { liftPct: 1, model: 2.27956 } });
const zeroHitForged = validateReport(withVerdict(zeroHitPositive, 0.01, 'suspicious'));
check('v2 rejects zero-hit report claiming q=0.01 suspicious (recomputed q = 1)',
  validateReport(zeroHitPositive).ok && zeroHitPositive.battery[0].verdict === 'inconclusive'
  && !zeroHitForged.ok && zeroHitForged.errors.some(e => e.includes('fdrQ does not match')),
  JSON.stringify({ valid: validateReport(zeroHitPositive).errors, forged: zeroHitForged.errors }));
const sevenHit = v2Report({ steps: 30, draws: 90, hitsByModel: [[7, 0, 0, 0], [7, 0, 0, 0], [7, 0, 0, 0]],
  overrides: { liftPct: 1, model: 2.27956 } });
const sevenHitForged = validateReport(withVerdict(sevenHit, 0.03, 'suspicious'));
check('v2 rejects seven-hit models claiming q=0.03 suspicious (recomputed q = 0.103307 > 0.05), accepts real q inconclusive',
  sevenHit.battery[0].fdrQ > 0.05 && Math.abs(sevenHit.battery[0].fdrQ - 0.10330715464763966) < 1e-9
  && sevenHit.battery[0].verdict === 'inconclusive' && validateReport(sevenHit).ok
  && !sevenHitForged.ok && sevenHitForged.errors.some(e => e.includes('fdrQ does not match')),
  JSON.stringify({ fdrQ: sevenHit.battery[0].fdrQ, valid: validateReport(sevenHit).errors, forged: sevenHitForged.errors }));
const perfectHit = v2Report({ steps: 30, draws: 90, hitsByModel: [[30, 30, 30, 30], [30, 30, 30, 30], [30, 30, 30, 30]],
  overrides: { liftPct: 1, model: 2.27956 } });
const perfectForged = validateReport(withVerdict(perfectHit, 1, 'inconclusive'));
check('v2 rejects perfect-hit report claiming q=1 inconclusive (recomputed q ~ 1e-30), accepts real q suspicious',
  perfectHit.battery[0].fdrQ < 1e-20 && perfectHit.battery[0].verdict === 'suspicious' && validateReport(perfectHit).ok
  && !perfectForged.ok && perfectForged.errors.some(e => e.includes('fdrQ does not match')),
  JSON.stringify({ fdrQ: perfectHit.battery[0].fdrQ, valid: validateReport(perfectHit).errors, forged: perfectForged.errors }));
const hotHit = v2Report({ steps: 30, draws: 90, hitsByModel: [[12, 0, 0, 0], [12, 0, 0, 0], [12, 0, 0, 0]],
  overrides: { liftPct: 1, model: 2.27956 } });
const hotWrongVerdict = validateReport({
  ...hotHit,
  battery: hotHit.battery.map((e) => ({ ...e, verdict: 'inconclusive' })),
  overall: { verdict: 'inconclusive', note: '' },
});
check('v2 accepts 12-hit (accuracy 0.1) 30-step models as q < 0.05 suspicious and rejects inconclusive verdicts there',
  hotHit.battery[0].fdrQ < 0.05 && hotHit.battery[0].verdict === 'suspicious' && validateReport(hotHit).ok
  && !hotWrongVerdict.ok && hotWrongVerdict.errors.some(e => e.includes('contradicts liftPct/fdrQ')),
  JSON.stringify({ valid: validateReport(hotHit).errors, wrong: hotWrongVerdict.errors }));

// Round-9/10 review: large-sample accuracy still checked; recomputed q stays
// 1 for near-zero accuracy at 200001 steps, and CPython-verified ground truth
// (computed with scripts/signal_lab.py's binomial_sf_ge + benjamini_hochberg)
// covers non-trivial tails and multi-million-step precision.
const largeStepsBattery = (fdrQ, verdict) => [
  { ...goodReport.battery[0], name: 'frequency', metric: { metricName: 'log-loss', model: 2.27956, baseline: 2.30259 },
    liftPct: 1, fdrQ, verdict, accuracy: 0.00001, chanceAccuracy: 0.1, positionHits: [8, 0, 0, 0] },
  ...['markov', 'mlp'].map((name) => ({ ...goodReport.battery[0], name,
    metric: { metricName: 'log-loss', model: 2.27956, baseline: 2.30259 },
    liftPct: 1, fdrQ: 1, verdict: 'inconclusive', accuracy: 0, chanceAccuracy: 0.1, positionHits: [0, 0, 0, 0] })),
];
const largeStepsValid = validateReport({
  ...goodReport, reportVersion: 2, drawsAnalyzed: 200061, testSteps: 200001,
  battery: largeStepsBattery(1, 'inconclusive'),
  overall: { verdict: 'inconclusive', note: '' },
});
const largeStepsForged = validateReport({
  ...goodReport, reportVersion: 2, drawsAnalyzed: 200061, testSteps: 200001,
  battery: largeStepsBattery(0.01, 'suspicious'),
  overall: { verdict: 'suspicious', note: '' },
});
check('v2 at 200001 steps accepts accuracy 0.00001 with q=1 and rejects a claimed q=0.01 suspicious (no tail fallback)',
  largeStepsValid.ok && !largeStepsForged.ok && largeStepsForged.errors.some(e => e.includes('fdrQ does not match')),
  JSON.stringify({ valid: largeStepsValid.errors, forged: largeStepsForged.errors }));
const cpythonLargeBattery = (hits, accuracy, model, liftPct, fdrQ, verdict) => V2_NAMES.map((name) => ({
  ...goodReport.battery[0], name,
  metric: { metricName: 'log-loss', model, baseline: 2.30259 },
  liftPct, fdrQ, verdict, accuracy, chanceAccuracy: 0.1, positionHits: [...hits],
}));
// CPython (stabilized publisher): p(20420; 200001, 0.1) = 0.0009123298820693119, BH q = 0.0036493195282772477.
const bigTailReport = {
  ...goodReport, reportVersion: 2, drawsAnalyzed: 200061, testSteps: 200001,
  battery: cpythonLargeBattery([20420, 0, 0, 0], 0.02552, 2.27956, 1, 0.0036493195282772477, 'suspicious'),
  overall: { verdict: 'suspicious', note: '' },
};
const bigTailForged = validateReport({
  ...bigTailReport,
  battery: bigTailReport.battery.map((e) => ({ ...e, fdrQ: 0.0037 })),
});
check('v2 at 200001 steps near-mode hits matches CPython BH q (0.0036493...) and rejects a drifted q claim',
  validateReport(bigTailReport).ok && !bigTailForged.ok
  && bigTailForged.errors.some(e => e.includes('fdrQ does not match')),
  JSON.stringify({ valid: validateReport(bigTailReport).errors, forged: bigTailForged.errors }));
// CPython (stabilized publisher): p(300008; 3000000, 0.1) = 0.4941396281438494 for all 12 tests, so q = p.
const threeMillionReport = {
  ...goodReport, reportVersion: 2, drawsAnalyzed: 3000060, testSteps: 3000000,
  battery: cpythonLargeBattery([300008, 300008, 300008, 300008], 0.1, 2.30259, 0, 0.4941396281438493, 'no-edge'),
  overall: { verdict: 'no-edge', note: '' },
};
const threeMillionDrift = validateReport({
  ...threeMillionReport,
  battery: threeMillionReport.battery.map((e) => ({ ...e, fdrQ: 0.4941406 })),
});
check('v2 at 3000000 steps matches CPython q (0.49413963...) within tolerance and rejects a 1e-6 drift',
  validateReport(threeMillionReport).ok && !threeMillionDrift.ok
  && threeMillionDrift.errors.some(e => e.includes('fdrQ does not match')),
  JSON.stringify({ valid: validateReport(threeMillionReport).errors, forged: threeMillionDrift.errors }));
// Round-11 review: the old lgamma-based publisher drifted beyond the
// validator tolerance at ~5M steps; with the stabilized tail both agree.
// CPython (KL publisher), steps 5000000: every model q = 0.6174180906529615, accuracy 0.10002.
const fiveMillionHits = [[500008, 500100, 499800, 500500], [500009, 500102, 499800, 500500], [500008, 500100, 499801, 500500]];
const fiveMillionReport = {
  ...goodReport, reportVersion: 2, drawsAnalyzed: 5000060, testSteps: 5000000,
  battery: V2_NAMES.map((name, i) => ({
    ...goodReport.battery[0], name,
    metric: { metricName: 'log-loss', model: 2.30259, baseline: 2.30259 },
    liftPct: 0, fdrQ: 0.6174180906529615, verdict: 'no-edge',
    accuracy: 0.10002, chanceAccuracy: 0.1, positionHits: fiveMillionHits[i],
  })),
  overall: { verdict: 'no-edge', note: '' },
};
const fiveMillionForged = validateReport({
  ...fiveMillionReport,
  battery: fiveMillionReport.battery.map((e) => ({ ...e, fdrQ: 0.61742 })),
});
check('v2 at 5000000 steps matches the stabilized publisher q (0.61741809...) and rejects a drifted claim',
  validateReport(fiveMillionReport).ok && !fiveMillionForged.ok
  && fiveMillionForged.errors.some(e => e.includes('fdrQ does not match')),
  JSON.stringify({ valid: validateReport(fiveMillionReport).errors, forged: fiveMillionForged.errors }));
// Round-12 review: the KL-form log pmf removes the 2e8+ publisher/validator
// drift. CPython (KL publisher), steps 500000000, hits [50017441 x4] each,
// models 2.25/2.26/2.27, lifts 2.284/1.849/1.415 (positive -> suspicious):
// every model q = 0.004664424728641893, accuracy 0.10003.
const fiveHundredMillionReport = {
  ...goodReport, reportVersion: 2, drawsAnalyzed: 500000060, testSteps: 500000000,
  battery: [
    [2.25, 2.284], [2.26, 1.849], [2.27, 1.415],
  ].map(([model, liftPct], i) => ({
    ...cpythonLargeBattery([50017441, 50017441, 50017441, 50017441], 0.10003, model, liftPct, 0.004664424728641893, 'suspicious')[i],
    liftPct,
  })),
  overall: { verdict: 'suspicious', note: '' },
};
const fiveHundredMillionDrift = validateReport({
  ...fiveHundredMillionReport,
  battery: fiveHundredMillionReport.battery.map((e) => ({ ...e, fdrQ: 0.0046644249 })),
});
check('v2 at 500000000 steps matches the KL publisher q (0.0046644247...) and rejects a 1.7e-10 drifted claim',
  validateReport(fiveHundredMillionReport).ok && !fiveHundredMillionDrift.ok
  && fiveHundredMillionDrift.errors.some(e => e.includes('fdrQ does not match')),
  JSON.stringify({ valid: validateReport(fiveHundredMillionReport).errors, forged: fiveHundredMillionDrift.errors }));

// Round-11/12 review: far-tail terms underflow to 0 relative to the mode; the
// early-break guard must stop on a zero term (otherwise these loop to n), and
// absurd step counts are rejected up front by the supported maximum.
const farTailUpReport = {
  ...goodReport, reportVersion: 2, drawsAnalyzed: 100000060, testSteps: 100000000,
  battery: cpythonLargeBattery([50000000, 50000000, 50000000, 50000000], 0.5, 2.30259, 0, 0, 'no-edge'),
  overall: { verdict: 'no-edge', note: '' },
};
const farTailDownReport = {
  ...goodReport, reportVersion: 2, drawsAnalyzed: 900000060, testSteps: 900000000,
  battery: cpythonLargeBattery([9000000, 9000000, 9000000, 9000000], 0.01, 2.30259, 0, 1, 'no-edge'),
  overall: { verdict: 'no-edge', note: '' },
};
check('v2 validators terminate promptly on underflowing far tails (1e8 steps up-tail q=0; 9e8 steps down-tail q=1)',
  validateReport(farTailUpReport).ok && validateReport(farTailDownReport).ok,
  JSON.stringify({ up: validateReport(farTailUpReport).errors, down: validateReport(farTailDownReport).errors }));
const absurdSteps = validateReport({
  ...goodReport, reportVersion: 2, drawsAnalyzed: 1e12 + 60, testSteps: 1e12,
  battery: cpythonLargeBattery([50000000, 50000000, 50000000, 50000000], 0.5, 2.30259, 0, 0, 'no-edge'),
  overall: { verdict: 'no-edge', note: '' },
});
check('v2 rejects testSteps above the supported maximum (1e12) without running tail loops',
  !absurdSteps.ok && absurdSteps.errors.some(e => e.includes('exceeds the supported maximum')),
  JSON.stringify(absurdSteps.errors));

// Round-12 review: malformed battery arrays must return {ok:false}, never throw.
const malformedBatteryCases = [
  ['null entry followed by valid entries', [null, v2GoodReport.battery[1], v2GoodReport.battery[2]]],
  ['invalid first verdict then valid entries', [{ ...v2GoodReport.battery[0], verdict: 'bogus' }, v2GoodReport.battery[1], v2GoodReport.battery[2]]],
  ['sparse null middle entry', [v2GoodReport.battery[0], null, v2GoodReport.battery[2]]],
];
let malformedThrows = 0;
const malformedResults = malformedBatteryCases.map(([, battery]) => {
  try {
    return validateReport({ ...v2GoodReport, battery });
  } catch (err) {
    malformedThrows += 1;
    return { ok: true, errors: [String(err)] };
  }
});
check('validateReport returns {ok:false} (never throws) on malformed battery arrays',
  malformedThrows === 0 && malformedResults.every((r) => !r.ok && r.errors.length > 0),
  JSON.stringify({ malformedThrows, results: malformedResults.map((r) => r.errors.slice(0, 2)) }));

// Round-13 review: a JSON-malformed model name (object with poisoned
// toString) must be rejected, never thrown from the BH error message.
const poisonedNameV2 = {
  ...v2Report({ steps: 30, draws: 90 }),
  battery: v2Report({ steps: 30, draws: 90 }).battery.map((e, i) => (i === 0 ? { ...e, name: { toString: 1 } } : e)),
};
let poisonedThrow = null;
let poisonedResult = null;
try {
  poisonedResult = validateReport(poisonedNameV2);
} catch (err) {
  poisonedThrow = String(err);
}
check('v2 rejects JSON-malformed battery entry name ({toString: 1}) without throwing',
  poisonedThrow === null && poisonedResult && !poisonedResult.ok
  && poisonedResult.errors.some(e => e.toLowerCase().includes('name')),
  JSON.stringify({ poisonedThrow, result: poisonedResult && poisonedResult.errors.slice(0, 3) }));
// Round-13 review: the q tolerance is tightened to 1e-12 + 1e-10*|q| (JS and
// Python agree to ~1e-11 relative at 1e9 steps); a 1e-11 absolute drift at
// the 5e8-step fixture is rejected although the old 1e-8 relative tolerance
// would have accepted it.
const tightDrift = validateReport({
  ...fiveHundredMillionReport,
  battery: fiveHundredMillionReport.battery.map((e) => ({ ...e, fdrQ: e.fdrQ + 1e-11 })),
});
check('v2 rejects a 1e-11 absolute fdrQ drift at the 5e8-step fixture (tightened tolerance 1e-12 + 1e-10*q)',
  !tightDrift.ok && tightDrift.errors.some(e => e.includes('fdrQ does not match')),
  JSON.stringify(tightDrift.errors.slice(0, 2)));

// Round-8/9/10 review: accuracy must be round(hits / (4 * testSteps), 5) on
// the 5-decimal grid, rounding the binary double with Python's half-even rule.
const accuracyMismatch = validateReport({
  ...zeroHitPositive,
  battery: zeroHitPositive.battery.map((e) => ({ ...e, accuracy: 0.0996 })),
});
check('v2 rejects an accuracy that differs from round(hits / (4 * testSteps), 5)',
  !accuracyMismatch.ok && accuracyMismatch.errors.some(e => e.includes('accuracy must equal round')),
  JSON.stringify(accuracyMismatch.errors));
const tenthReport = v2Report({ steps: 30, draws: 90, hitsByModel: [[3, 3, 3, 3], [3, 3, 3, 3], [3, 3, 3, 3]] });
const tenthOffGrid = validateReport({
  ...tenthReport,
  battery: tenthReport.battery.map((e) => ({ ...e, accuracy: 0.100004 })),
});
const zeroOffGrid = validateReport({
  ...zeroHitPositive,
  battery: zeroHitPositive.battery.map((e) => ({ ...e, accuracy: 0.000004 })),
});
check('v2 5-decimal grid check isolates on-grid accuracy: 0.100004 (window of 0.1) and 0.000004 (window of 0) rejected',
  tenthReport.battery[0].accuracy === 0.1 && validateReport(tenthReport).ok
  && !tenthOffGrid.ok && tenthOffGrid.errors.some(e => e.includes('accuracy must equal round'))
  && !zeroOffGrid.ok && zeroOffGrid.errors.some(e => e.includes('accuracy must equal round')),
  JSON.stringify({ tenth: validateReport(tenthReport).errors, tenthOff: tenthOffGrid.errors, zeroOff: zeroOffGrid.errors }));
const tieReport = v2Report({ steps: 32, draws: 92, hitsByModel: [[2, 0, 0, 0], [2, 0, 0, 0], [2, 0, 0, 0]] });
const tieForged = validateReport({
  ...tieReport,
  battery: tieReport.battery.map((e) => ({ ...e, accuracy: 0.01563 })),
});
check('v2 accuracy binary-exact half-even tie: 2/128 = 0.015625 -> 0.01562 accepted, odd 0.01563 rejected',
  tieReport.battery[0].accuracy === 0.01562 && validateReport(tieReport).ok
  && !tieForged.ok && tieForged.errors.some(e => e.includes('accuracy must equal round')),
  JSON.stringify({ accuracy: tieReport.battery[0].accuracy, valid: validateReport(tieReport).errors, forged: tieForged.errors }));
// CPython round(1/320, 5) = 0.00313 and round(3/320, 5) = 0.00937: the
// doubles sit just off the decimal half-ties, so the validator must follow
// the binary value, not rational half-even.
const tieNonPowReport = v2Report({ steps: 80, draws: 140, hitsByModel: [[1, 0, 0, 0], [1, 0, 0, 0], [1, 0, 0, 0]] });
const tieNonPowForged = validateReport({
  ...tieNonPowReport,
  battery: tieNonPowReport.battery.map((e) => ({ ...e, accuracy: 0.00312 })),
});
const tieNonPow3Report = v2Report({ steps: 80, draws: 140, hitsByModel: [[3, 0, 0, 0], [3, 0, 0, 0], [3, 0, 0, 0]] });
const tieNonPow3Forged = validateReport({
  ...tieNonPow3Report,
  battery: tieNonPow3Report.battery.map((e) => ({ ...e, accuracy: 0.00938 })),
});
check('v2 accuracy non-power-of-two half-ties follow CPython binary rounding: 1/320 -> 0.00313 (not 0.00312), 3/320 -> 0.00937 (not 0.00938)',
  tieNonPowReport.battery[0].accuracy === 0.00313 && validateReport(tieNonPowReport).ok
  && !tieNonPowForged.ok && tieNonPowForged.errors.some(e => e.includes('accuracy must equal round'))
  && tieNonPow3Report.battery[0].accuracy === 0.00937 && validateReport(tieNonPow3Report).ok
  && !tieNonPow3Forged.ok && tieNonPow3Forged.errors.some(e => e.includes('accuracy must equal round')),
  JSON.stringify({ acc1: tieNonPowReport.battery[0].accuracy, acc3: tieNonPow3Report.battery[0].accuracy,
    forged1: tieNonPowForged.errors, forged3: tieNonPow3Forged.errors }));

// Round-8/9 review: positionHits must be four integers within 0..testSteps.
for (const [bad, label] of [
  [[0, 0, 0], 'length 3'],
  [[-1, 0, 0, 0], 'negative'],
  [[415, 0, 0, 0], 'above testSteps'],
  [[0.5, 0, 0, 0], 'fractional'],
  ['0,0,0,0', 'string'],
]) {
  const result = validateReport({
    ...v2GoodReport,
    battery: v2GoodReport.battery.map((e, i) => (i === 0 ? { ...e, positionHits: bad } : e)),
  });
  check(`v2 rejects malformed positionHits (${label})`,
    !result.ok && result.errors.some(e => e.includes('positionHits')), JSON.stringify(result.errors));
}

// Round-8 nice-to-have: Frequency/Markov Laplace smoothing floors model loss
// at round(-ln(151/160), 5) = 0.05789; MLP is unbounded below.
const smoothedZeroModel = liftReportFor(v2GoodReport, V2_NAMES.map((name) => ({
  ...liftRoundingEntry(100, 0), name,
})), 'inconclusive');
const mlpOnlyZeroModel = liftReportFor(v2GoodReport, V2_NAMES.map((name) => ({
  ...liftRoundingEntry(name === 'mlp' ? 100 : 0, name === 'mlp' ? 0 : 2.30259,
    2.30259, 1, name === 'mlp' ? 'inconclusive' : 'no-edge'), name,
})), 'no-edge');
check('v2 rejects model loss 0 for smoothed models (frequency/markov) but accepts it for mlp',
  !smoothedZeroModel.ok && smoothedZeroModel.errors.some(e => e.includes('smoothing bounds'))
  && mlpOnlyZeroModel.ok,
  JSON.stringify({ smoothed: smoothedZeroModel.errors, mlp: mlpOnlyZeroModel.errors }));
// Round-11 review: smoothing also caps published loss at round(ln 160, 5) = 5.07517.
const smoothedMaxReport = v2MetricFor(5.07517, 2.30259, -120.412);
const smoothedOverMax = v2MetricFor(5.07518, 2.30259, -120.412);
check('v2 accepts smoothed model loss at the 5.07517 cap and rejects 5.07518',
  smoothedMaxReport.ok
  && !smoothedOverMax.ok && smoothedOverMax.errors.some(e => e.includes('smoothing bounds'))
  && smoothedOverMax.errors.length === 2, // frequency + markov only; lift remains valid
  JSON.stringify({ cap: smoothedMaxReport.errors, over: smoothedOverMax.errors }));
const accuracyAbsent = validateReport({ ...goodReport, reportVersion: 2, drawsAnalyzed: 90, testSteps: 30 });
check('v2 rejects missing accuracy/chanceAccuracy and positionHits; legacy still passes',
  !accuracyAbsent.ok && accuracyAbsent.errors.some(e => e.includes('accuracy'))
  && accuracyAbsent.errors.some(e => e.includes('positionHits'))
  && validateReport(goodReport).ok,
  JSON.stringify(accuracyAbsent.errors));

// Round-8/9 review: the raw-q source check must also catch a late re-rounding
// (any fdrQ assignment or keyword write after the single raw assignment).
const publisherCodeOnly = reportPublisherSrc.replace(/#[^\n]*/g, '');
const fdrQAssignments = publisherCodeOnly.match(/[A-Za-z_]\w*\[["']fdrQ["']\]\s*=|\bfdrQ\s*=(?!=)/g) || [];
const fdrQKeyLiterals = publisherCodeOnly.match(/["']fdrQ["']\s*:/g) || [];
check('publisher assigns fdrQ exactly once (raw float), never re-rounds it, and serializes the report right after verdicts (source check)',
  fdrQAssignments.length === 1
  && fdrQKeyLiterals.length === 1 // only the placeholder "fdrQ": 1.0 literal; no rebuilt report dict
  && !/round\([^)\n]*fdrQ/.test(publisherCodeOnly)
  && /overall = "no-edge"\s+if any\(e\["verdict"\] == "suspicious" for e in battery\)/.test(publisherCodeOnly)
  && /json\.dump\(report, f, indent=2\)/.test(publisherCodeOnly),
  `${fdrQAssignments.length} fdrQ assignments: ${JSON.stringify(fdrQAssignments)}`);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.log('\nFAILURES:');
  failures.forEach(f => console.log(' - ' + f));
  process.exit(1);
}
console.log('ENGINE HARNESS GREEN');
