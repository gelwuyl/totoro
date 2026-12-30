// signalLab — Edge Tester. The models themselves (frequency/chi-square,
// Markov transitions, MLP) run OFFLINE in Python (scripts/) and publish a
// JSON report into public/. This module is the JS-side contract: it validates
// the report shape and provides display helpers. A report that fails
// validation is never rendered as data.
//
// Report contract (produced by the Python battery):
// {
//   generatedAt,
//   reportVersion,                  // absent = legacy v1 (five-decimal q); 2 = current (raw-float q)
//   drawsAnalyzed, sweepDaysExcluded,
//   battery: [{
//     name,                       // 'frequency' | 'markov' | 'mlp'
//     walkForward: true,          // mandatory
//     baseline: 'uniform',        // mandatory comparison
//     metric: { model: x, baseline: y, metricName },   // log-loss / accuracy
//     liftPct,                    // model vs baseline, negative = worse
//     accuracy, chanceAccuracy,   // v2: round(hits / (4 * testSteps), 5), 0.1
//     positionHits,               // v2: four per-position hit counts (0..testSteps)
//     calibration: { ece, bins: [{ bin, predicted, observed, n }] },
//     fdrQ,                       // Benjamini-Hochberg q-value
//     verdict                     // 'no-edge' | 'inconclusive' | 'suspicious'
//   }],
//   overall: { verdict, note }
// }

// The publisher's uniform baseline log-loss for one 4D position: log(10),
// rounded to 5 decimals (scripts/signal_lab.py base_ll).
export const UNIFORM_4D_LOG_LOSS = Math.log(10);

// Publisher v2 numeric constants (scripts/signal_lab.py): the baseline is
// round(ln 10, 5); scored probabilities are floored at 1e-12 so the raw model
// log-loss is at most -ln(1e-12) = ln(1e12); liftPct is round(lift, 3).
const PUBLISHER_BASELINE_5DP = 2.30259;
const PUBLISHER_MAX_RAW_LOSS = Math.log(1e12);
const PUBLISHER_MAX_MODEL_LOSS_5DP = Number(PUBLISHER_MAX_RAW_LOSS.toFixed(5));
// Laplace smoothing (1 pseudo-count over a 10-digit row, WINDOW = 150 draws)
// caps Frequency/Markov target probability at 151/160, so their model loss
// cannot go below -ln(151/160), rounded to 5 decimals = 0.05789.
const PUBLISHER_SMOOTHED_MIN_LOSS_5DP = 0.05789;
// Laplace smoothing also floors each target probability at 1/160, capping the
// rounded model loss at round(ln 160, 5) = 5.07517 for those two models.
const PUBLISHER_SMOOTHED_MAX_LOSS_5DP = Number(Math.log(160).toFixed(5));
const SMOOTHED_MODELS = ['frequency', 'markov'];
// Exact fixed-decimal round-trip: rejects values like 1e-10 or 0.0004 that a
// tolerance-based grid test would treat as 0 while the verdict still reads
// their sign.
const onDecimalGrid = (value, decimals) => Number.isFinite(value) && Math.abs(value) <= 1e9
  && value === Number(value.toFixed(decimals));

// Binomial tail P(X >= k), X ~ Bin(n, p), in log space. This recomputes the
// publisher's exact 12-test BH statistics from positionHits (no bounds or
// large-n fallback). The log pmf is in KL form around the mean (one shared
// log1p offset plus Stirling corrections), matching signal_lab.py, so large n
// keeps ~1e-11 relative accuracy and Python/V8 agree; Lanczos lgamma supplies
// the correction for small arguments only.
const LOG_2PI = Math.log(2 * Math.PI);
const LANCZOS = [0.99999999999980993, 676.5203681218851, -1259.1392167224028,
  771.32342877765313, -176.61502916214059, 12.507343278686905,
  -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
const logGamma = (z) => {
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  const x0 = z - 1;
  let x = LANCZOS[0];
  for (let i = 1; i < LANCZOS.length; i += 1) x += LANCZOS[i] / (x0 + i);
  const t = x0 + LANCZOS.length - 1.5;
  return 0.5 * LOG_2PI + (x0 + 0.5) * Math.log(t) - t + Math.log(x);
};
const stirlingMain = (m) => (m + 0.5) * Math.log(m) - m + 0.5 * LOG_2PI;
const gammaCorr = (m) => {
  if (m >= 20) {
    const inv = 1 / m;
    const inv2 = inv * inv;
    return inv * (1 / 12 - inv2 * (1 / 360 - inv2 * (1 / 1260 - inv2 * (1 / 1680 - inv2 / 1188))));
  }
  return logGamma(m + 1) - stirlingMain(m);
};
const logBinomPmf = (k, n, p) => {
  if (k === 0) return n * Math.log1p(-p);
  if (k === n) return n * Math.log(p);
  // KL form: k ln(pn/k) + (n-k) ln((1-p)n/(n-k)) around the mean, via log1p
  // on one shared offset so the large entropy terms never cancel and Python
  // and V8 evaluate the same small arguments.
  const d = n * p - k;
  const t1 = k * Math.log1p(d / k);
  const t2 = (n - k) * Math.log1p(-d / (n - k));
  return t1 + t2 - 0.5 * Math.log(2 * Math.PI * k * (n - k) / n)
    + gammaCorr(n) - gammaCorr(k) - gammaCorr(n - k);
};
const binomialSfAtLeast = (k, n, p) => {
  if (k <= 0) return 1;
  if (k > n) return 0;
  const mode = Math.min(n, Math.floor((n + 1) * p));
  const logMax = logBinomPmf(mode, n, p);
  const logRatio = Math.log(p / (1 - p));
  if (k > mode) {
    let logT = logBinomPmf(k, n, p);
    let rel = 0;
    for (let i = k; i <= n; i += 1) {
      const t = Math.exp(logT - logMax);
      rel += t;
      if (i === n || !(t > rel * 1e-17)) break; // also breaks on underflow to 0
      logT += Math.log((n - i) / (i + 1)) + logRatio;
    }
    return Math.min(1, Math.exp(logMax) * rel);
  }
  let logT = logBinomPmf(k - 1, n, p);
  let tail = 0;
  for (let i = k - 1; i >= 0; i -= 1) {
    const t = Math.exp(logT - logMax);
    tail += t;
    if (i === 0 || !(t > tail * 1e-17)) break; // also breaks on underflow to 0
    logT += Math.log(i / (n - i + 1)) - logRatio;
  }
  return Math.max(0, 1 - Math.exp(logMax) * tail);
};

// Exact fifth-decimal units of the binary double x = hits / totalN, rounded
// half-even the way CPython's round(x, 5) does (on the exact IEEE-754 value,
// not the rational): decompose x = mantissa * 2^exp and round
// mantissa * 5^5 * 2^(exp + 5) over a BigInt denominator.
const floatBits = new DataView(new ArrayBuffer(8));
const exactDoubleUnits5 = (x) => {
  if (x === 0) return 0n;
  floatBits.setFloat64(0, x);
  const hi = floatBits.getUint32(0);
  const lo = floatBits.getUint32(4);
  const expBits = (hi >>> 20) & 0x7ff;
  const frac = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  const mant = expBits === 0 ? frac : frac | (1n << 52n);
  const pow2 = (expBits === 0 ? -1074 : expBits - 1075) + 5; // 1e5 = 5^5 * 2^5
  let num = mant * 3125n;
  let den = 1n;
  if (pow2 >= 0) num <<= BigInt(pow2);
  else den = 1n << BigInt(-pow2);
  const q = num / den;
  const rem = num - q * den;
  const twice = rem * 2n;
  if (twice > den) return q + 1n;
  if (twice < den) return q;
  return (q % 2n === 0n) ? q : q + 1n;
};
const matchesPythonRound5 = (accuracy, hits, totalN) => {
  if (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > 1) return false;
  if (!onDecimalGrid(accuracy, 5)) return false;
  return exactDoubleUnits5(hits / totalN) === BigInt(Math.round(accuracy * 1e5));
};

// The publisher always emits these three models (3 models x 4 digit positions).
const REQUIRED_MODELS = ['frequency', 'markov', 'mlp'];
// The 4D archive grows about one draw a day (millions of years to reach 1e9
// test steps), so v2 rejects absurd step counts instead of running unbounded
// synchronous tail loops in the render path.
const MAX_V2_TEST_STEPS = 1_000_000_000;

export function validateReport(report) {
  const errors = [];
  if (!report || typeof report !== 'object') return { ok: false, errors: ['report is not an object'] };
  const need = (cond, msg) => { if (!cond) errors.push(typeof msg === 'function' ? msg() : msg); };
  const legacyReport = report.reportVersion === undefined;
  need(legacyReport || report.reportVersion === 2, 'unsupported reportVersion (expected 2 or absent)');
  need(typeof report.generatedAt === 'string', 'missing generatedAt');
  const drawsOk = Number.isSafeInteger(report.drawsAnalyzed) && report.drawsAnalyzed >= 0;
  need(drawsOk, 'drawsAnalyzed invalid');
  if (report.testSteps !== undefined) {
    const stepsOk = Number.isSafeInteger(report.testSteps) && report.testSteps >= 0;
    need(stepsOk, 'testSteps invalid');
    if (drawsOk && stepsOk) need(report.testSteps <= report.drawsAnalyzed, 'testSteps cannot exceed drawsAnalyzed');
  }
  const VERDICTS = ['no-edge', 'inconclusive', 'suspicious'];
  const batteryIsArray = Array.isArray(report.battery);
  need(batteryIsArray, 'battery missing/empty');
  const battery = batteryIsArray ? report.battery : [];
  const overallVerdict = report.overall?.verdict;
  const overallOk = !!report.overall && VERDICTS.includes(overallVerdict);
  need(overallOk, 'overall.verdict missing/invalid');
  // The publisher emits an empty battery only for its structured low-data
  // report (fewer than TRAIN_MIN + 30 draws): overall 'inconclusive' plus a note.
  const lowData = battery.length === 0 && overallOk && overallVerdict === 'inconclusive';
  if (batteryIsArray && battery.length === 0 && !lowData) {
    errors.push('battery empty (only the low-data report with overall inconclusive may omit battery entries)');
  }
  if (lowData) {
    need(typeof report.overall.note === 'string' && report.overall.note.trim().length > 0,
      'low-data report needs an explanatory overall.note');
  }
  let verdictsAllValid = battery.length > 0;
  const v2Steps = !legacyReport && Number.isSafeInteger(report.testSteps) && report.testSteps > 0
    && report.testSteps <= MAX_V2_TEST_STEPS ? report.testSteps : null;
  const v2Hits = [];
  for (const [i, b] of battery.entries()) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) {
      errors.push(`battery[${i}] is not an object`);
      verdictsAllValid = false;
      continue;
    }
    const nameOk = typeof b.name === 'string' && b.name.trim().length > 0;
    need(nameOk, `battery[${i}] name missing/invalid`);
    const label = nameOk ? b.name : '?';
    need(b.walkForward === true, `battery[${i}] ${label}: walk-forward is mandatory`);
    need(b.baseline === 'uniform', `battery[${i}] ${label}: uniform baseline is mandatory`);
    need(b.metric && b.metric.metricName === 'log-loss', `battery[${i}] ${label}: metric.metricName must be log-loss`);
    const metricOk = !!b.metric && Number.isFinite(b.metric.model) && b.metric.model >= 0
      && Number.isFinite(b.metric.baseline) && b.metric.baseline > 0;
    need(metricOk, `battery[${i}] ${label}: metric.model/baseline missing/invalid (baseline log-loss must be > 0)`);
    if (metricOk) {
      need(Math.abs(b.metric.baseline - UNIFORM_4D_LOG_LOSS) <= 0.001,
        `battery[${i}] ${label}: uniform 4D baseline log-loss must be ln(10) ≈ 2.30259`);
    }
    const liftExpected = metricOk ? (100 - (100 * b.metric.model) / b.metric.baseline) : null;
    // v1 (legacy) keeps the derived tolerance against the rounded baseline.
    // v2 mirrors the publisher exactly: lift = 100·(1 − m/ln10) is computed
    // from the UNROUNDED model log-loss m and the fixed ln(10) baseline, then
    // liftPct is rounded to 3 decimals while only the 5-decimal rounded model
    // loss is published. So liftPct must lie within the 3-decimal rounding
    // range implied by m ∈ [model−5e-6, model+5e-6] against ln(10) — this
    // rejects tuples the publisher could never emit (e.g. model 2.30258 with
    // liftPct 0.001, whose raw lift is at most 0.000438% and rounds to zero).
    let liftOk;
    if (!legacyReport && metricOk) {
      // The publisher can only emit baseline 2.30259, a 5-decimal model loss
      // no larger than the 1e-12 probability floor allows, and a 3-decimal
      // liftPct; reject values off those grids so no impossible tuple slips
      // through via rounding slack. The endpoint check is cushion-free: an
      // on-grid liftPct must sit inside [liftMin, liftMax] expanded by exactly
      // its own 3-decimal rounding half-ulp, never the next decimal value.
      need(b.metric.baseline === PUBLISHER_BASELINE_5DP,
        `battery[${i}] ${label}: v2 baseline must equal the publisher's rounded ln(10) (2.30259)`);
      need(onDecimalGrid(b.metric.model, 5) && b.metric.model <= PUBLISHER_MAX_MODEL_LOSS_5DP
        && (!SMOOTHED_MODELS.includes(label)
          || (b.metric.model >= PUBLISHER_SMOOTHED_MIN_LOSS_5DP && b.metric.model <= PUBLISHER_SMOOTHED_MAX_LOSS_5DP)),
        `battery[${i}] ${label}: v2 model log-loss must be a 5-decimal value within the publisher's probability floor and smoothing bounds`);
      const unroundedBaseline = Math.log(10);
      const rawLossHigh = Math.min(PUBLISHER_MAX_RAW_LOSS, b.metric.model + 0.000005);
      const rawLossLow = Math.max(0, b.metric.model - 0.000005);
      const liftMin = 100 * (1 - rawLossHigh / unroundedBaseline);
      const liftMax = 100 * (1 - rawLossLow / unroundedBaseline);
      liftOk = Number.isFinite(b.liftPct) && onDecimalGrid(b.liftPct, 3)
        && Number.isFinite(liftMin) && Number.isFinite(liftMax)
        && b.liftPct - 0.0005 <= liftMax
        && b.liftPct + 0.0005 >= liftMin;
    } else {
      // Publisher rounding budget for legacy reports: model/baseline are
      // rounded to 5 decimals (half-ulp 5e-6) and liftPct to 3 decimals
      // (half-ulp 5e-4). With lift = 100·(B−M)/B, dLift/dM = −100/B and
      // dLift/dB = 100·M/B². Extreme finite metrics can overflow the tolerance
      // to Infinity (which would accept any lift), so both the expected lift
      // and the tolerance must be finite.
      const liftTolerance = metricOk
        ? 0.0005 + 0.000005 * (100 / b.metric.baseline + (100 * b.metric.model) / (b.metric.baseline ** 2)) + 1e-9
        : 0;
      liftOk = Number.isFinite(b.liftPct) && liftExpected !== null
        && Number.isFinite(liftExpected) && Number.isFinite(liftTolerance)
        && Math.abs(b.liftPct - liftExpected) <= liftTolerance;
    }
    need(liftOk, `battery[${i}] ${label}: liftPct missing/invalid`);
    need(b.calibration && Number.isFinite(b.calibration.ece) && b.calibration.ece >= 0 && b.calibration.ece <= 1,
      `battery[${i}] ${label}: calibration ECE missing`);
    const qOk = Number.isFinite(b.fdrQ) && b.fdrQ >= 0 && b.fdrQ <= 1;
    need(qOk, `battery[${i}] ${label}: FDR q-value missing`);
    const verdictOk = VERDICTS.includes(b.verdict);
    need(verdictOk, `battery[${i}] ${label}: invalid verdict`);
    if (!verdictOk) { verdictsAllValid = false; continue; }
    if (qOk) {
      // Both formats require no-edge when liftPct <= 0. For positive lift,
      // v2 uses the publisher's strict q < 0.05 suspicious threshold; only
      // unversioned v1 allows either verdict at the rounded q = 0.05 boundary.
      const positiveLift = Number.isFinite(b.liftPct) && b.liftPct > 0;
      const allowed = positiveLift
        ? (b.fdrQ < 0.05 ? ['suspicious'] : legacyReport && b.fdrQ === 0.05 ? ['suspicious', 'inconclusive'] : ['inconclusive'])
        : ['no-edge'];
      need(allowed.includes(b.verdict),
        `battery[${i}] ${label}: verdict ${b.verdict} contradicts liftPct/fdrQ (expected ${allowed.join(' or ')})`);
    }
    if (v2Steps !== null) {
      // The publisher emits positionHits (four per-position hit counts) and
      // accuracy = round(sum(positionHits) / (4 * testSteps), 5) with
      // chanceAccuracy 0.1; the BH q-value is recomputed from these counts
      // below so impossible significance claims are rejected.
      const ph = b.positionHits;
      const phOk = Array.isArray(ph) && ph.length === 4
        && ph.every((h) => Number.isSafeInteger(h) && h >= 0 && h <= v2Steps);
      need(phOk, `battery[${i}] ${label}: v2 positionHits must be four integers in 0..testSteps`);
      const accOk = Number.isFinite(b.accuracy) && b.accuracy >= 0 && b.accuracy <= 1
        && b.chanceAccuracy === 0.1;
      need(accOk, `battery[${i}] ${label}: v2 accuracy/chanceAccuracy missing/invalid`);
      if (accOk && phOk) {
        const hits = ph.reduce((a, h) => a + h, 0);
        need(matchesPythonRound5(b.accuracy, hits, 4 * v2Steps),
          `battery[${i}] ${label}: v2 accuracy must equal round(hits / (4 * testSteps), 5)`);
      }
      v2Hits[i] = phOk ? [...ph] : null;
    }
  }
  // Array.from fills holes (entries left unset by a non-object or invalid
  // verdict) with undefined, so a sparse v2Hits never passes this check.
  if (v2Steps !== null && battery.length > 0 && v2Hits.length === battery.length
    && Array.from(v2Hits).every((h) => Array.isArray(h))) {
    // Recompute the publisher's exact statistics from positionHits: per-
    // position binomial tail p vs chance (p = 0.1), BH across the 12
    // model x position tests, and best (min) q per model.
    const tests = [];
    const pCache = new Map();
    v2Hits.forEach((hits, mi) => hits.forEach((k) => {
      if (!pCache.has(k)) pCache.set(k, binomialSfAtLeast(k, v2Steps, 0.1));
      tests.push({ mi, p: pCache.get(k) });
    }));
    const m = tests.length;
    const order = tests.map((_, idx) => idx).sort((a, b) => tests[a].p - tests[b].p || a - b);
    const bestQ = new Array(battery.length).fill(1);
    let prevQ = 1;
    for (let rank = 1; rank <= m; rank += 1) {
      const idx = order[m - rank];
      const r = m - rank + 1;
      const q = Math.min(prevQ, tests[idx].p * m / r);
      prevQ = q;
      bestQ[tests[idx].mi] = Math.min(bestQ[tests[idx].mi], q);
    }
    for (const [i, b] of battery.entries()) {
      if (!b || typeof b !== 'object' || Array.isArray(b)) continue;
      const bhLabel = typeof b.name === 'string' && b.name.trim().length > 0 ? b.name : '?';
      const qOk = Number.isFinite(b.fdrQ) && b.fdrQ >= 0 && b.fdrQ <= 1;
      const expected = bestQ[i];
      if (qOk && Number.isFinite(expected)) {
        const tol = 1e-12 + 1e-10 * Math.abs(expected);
        need(Math.abs(b.fdrQ - expected) <= tol,
          () => `battery[${i}] ${bhLabel}: fdrQ does not match the BH q-value recomputed from positionHits (expected ${expected})`);
        // Verdict must follow the recomputed q, not just the claimed fdrQ:
        // except within the tolerance band around 0.05, the publisher's
        // strict rule fixes which verdict is allowed for positive lift.
        const positiveLift = Number.isFinite(b.liftPct) && b.liftPct > 0;
        if (positiveLift && VERDICTS.includes(b.verdict)) {
          const boundaryTol = tol;
          const allowedByExpected = expected < 0.05 - boundaryTol ? ['suspicious']
            : expected > 0.05 + boundaryTol ? ['inconclusive']
              : ['suspicious', 'inconclusive'];
          need(allowedByExpected.includes(b.verdict),
            () => `battery[${i}] ${bhLabel}: verdict ${b.verdict} contradicts recomputed fdrQ ${expected} (expected ${allowedByExpected.join(' or ')})`);
        }
      }
    }
  }
  if (battery.length > 0) {
    const names = battery.map((b) => (b && typeof b === 'object' && !Array.isArray(b) ? b.name : null));
    const modelsOk = names.length === REQUIRED_MODELS.length
      && REQUIRED_MODELS.every((m) => names.filter((n) => n === m).length === 1);
    need(modelsOk, `battery must contain each model exactly once (${REQUIRED_MODELS.join(', ')}; the audit copy assumes 3 models x 4 digit positions)`);
    need(Number.isSafeInteger(report.testSteps) && report.testSteps > 0,
      'testSteps must be a positive integer when battery results are present');
  }
  // v2 mirrors the publisher's 30-step cutoff: testSteps is
  // max(0, drawsAnalyzed - 60) (TRAIN_MIN = 60 in signal_lab.py); the full
  // battery runs only when that is at least 30, below which the publisher
  // emits the empty-battery low-data report. The publisher always emits
  // testSteps, so v2 requires it for BOTH shapes, and the cutoff follows from
  // the draws/steps relation rather than step count alone. Legacy v1 reports
  // keep the tolerant shape check.
  if (!legacyReport) {
    const stepsOk = Number.isSafeInteger(report.testSteps) && report.testSteps >= 0;
    need(stepsOk, 'v2 reports must include a nonnegative integer testSteps');
    if (stepsOk && report.testSteps > MAX_V2_TEST_STEPS) {
      errors.push(`v2 testSteps exceeds the supported maximum (${MAX_V2_TEST_STEPS})`);
    }
    if (stepsOk && drawsOk) {
      need(report.testSteps === Math.max(0, report.drawsAnalyzed - 60),
        `v2 testSteps must equal max(0, drawsAnalyzed - 60) (publisher walk-forward cutoff); got ${report.testSteps} for ${report.drawsAnalyzed} draws`);
      if (battery.length === 0) need(report.testSteps < 30, 'v2 low-data report (empty battery) must have fewer than 30 testSteps');
      else need(report.testSteps >= 30, 'v2 battery results require at least 30 testSteps');
    } else if (stepsOk) {
      if (battery.length === 0) need(report.testSteps < 30, 'v2 low-data report (empty battery) must have fewer than 30 testSteps');
      else need(report.testSteps >= 30, 'v2 battery results require at least 30 testSteps');
    }
  }
  if (overallOk && verdictsAllValid) {
    let expectedOverall = 'no-edge';
    if (battery.some(b => b.verdict === 'suspicious')) expectedOverall = 'suspicious';
    else if (battery.every(b => b.verdict === 'inconclusive')) expectedOverall = 'inconclusive';
    need(overallVerdict === expectedOverall,
      `overall.verdict ${overallVerdict} contradicts battery verdicts (expected ${expectedOverall})`);
  }
  return { ok: errors.length === 0, errors };
}

const VERDICT_COPY = {
  'no-edge': 'No tested model demonstrated an advantage over the uniform baseline.',
  'inconclusive': 'Result inconclusive — not enough evidence either way.',
  'suspicious': 'Anomaly flagged — treat with heavy scepticism; single backtests mislead.',
};

export function verdictCopy(v) { return VERDICT_COPY[v] || v; }

// Formatted lift for display: "−0.02% vs uniform baseline".
export function liftCopy(liftPct) {
  if (!Number.isFinite(liftPct)) return 'n/a';
  const sign = liftPct > 0 ? '+' : liftPct < 0 ? '−' : '';
  return `${sign}${Math.abs(liftPct).toFixed(2)}% vs uniform baseline`;
}
