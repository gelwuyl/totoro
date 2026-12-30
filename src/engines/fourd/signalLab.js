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
const SMOOTHED_MODELS = ['frequency', 'markov'];
// Exact fixed-decimal round-trip: rejects values like 1e-10 or 0.0004 that a
// tolerance-based grid test would treat as 0 while the verdict still reads
// their sign.
const onDecimalGrid = (value, decimals) => Number.isFinite(value) && Math.abs(value) <= 1e9
  && value === Number(value.toFixed(decimals));

// Binomial tail P(X >= k), X ~ Bin(n, p), in log space (Lanczos lgamma). Used
// only as a conservative lower bound on the publisher's BH q-value: a model's
// fdrQ is at least the smallest per-position p-value, which is at least the
// tail for the pooled hit count. A single-term pmf fallback bounds huge n.
const LANCZOS = [0.99999999999980993, 676.5203681218851, -1259.1392167224028,
  771.32342877765313, -176.61502916214059, 12.507343278686905,
  -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
const logGamma = (z) => {
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  const x0 = z - 1;
  let x = LANCZOS[0];
  for (let i = 1; i < LANCZOS.length; i += 1) x += LANCZOS[i] / (x0 + i);
  const t = x0 + LANCZOS.length - 1.5;
  return 0.5 * Math.log(2 * Math.PI) + (x0 + 0.5) * Math.log(t) - t + Math.log(x);
};
const logBinomPmf = (k, n, p) => logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1)
  + k * Math.log(p) + (n - k) * Math.log(1 - p);
const binomialSfAtLeast = (k, n, p) => {
  if (k <= 0) return 1;
  if (k > n) return 0;
  if (n > 200000) return Math.exp(logBinomPmf(k, n, p));
  const mode = Math.min(n, Math.floor((n + 1) * p));
  const logMax = logBinomPmf(mode, n, p);
  if (k > mode) {
    let logT = logBinomPmf(k, n, p);
    let rel = 0;
    for (let i = k; i <= n; i += 1) {
      const t = Math.exp(logT - logMax);
      rel += t;
      if (i === n || t < rel * 1e-17) break;
      logT += Math.log((n - i) / (i + 1)) + Math.log(p / (1 - p));
    }
    return Math.min(1, Math.exp(logMax) * rel);
  }
  let logT = logBinomPmf(k - 1, n, p);
  let tail = 0;
  for (let i = k - 1; i >= 0; i -= 1) {
    const t = Math.exp(logT - logMax);
    tail += t;
    if (i === 0 || t < tail * 1e-17) break;
    logT += Math.log(i / (n - i + 1)) + Math.log((1 - p) / p);
  }
  return Math.max(0, 1 - Math.exp(logMax) * tail);
};

// The publisher always emits these three models (3 models x 4 digit positions).
const REQUIRED_MODELS = ['frequency', 'markov', 'mlp'];

export function validateReport(report) {
  const errors = [];
  if (!report || typeof report !== 'object') return { ok: false, errors: ['report is not an object'] };
  const need = (cond, msg) => { if (!cond) errors.push(msg); };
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
    ? report.testSteps : null;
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
        && (!SMOOTHED_MODELS.includes(label) || b.metric.model >= PUBLISHER_SMOOTHED_MIN_LOSS_5DP),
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
      // The publisher emits accuracy = round(hits / (4 * testSteps), 5) with
      // chanceAccuracy 0.1, and its BH q-value can never fall below the
      // binomial tail P(X >= k | testSteps, 0.1) for the model's pooled hit
      // count k (each position's p >= tail for k <= pooled hits, and BH q
      // >= the model's smallest p). With zero hits that tail is 1, so a
      // zero-hit model cannot claim q < 0.05 / suspicious.
      const accOk = Number.isFinite(b.accuracy) && b.accuracy >= 0 && b.accuracy <= 1
        && b.chanceAccuracy === 0.1;
      need(accOk, `battery[${i}] ${label}: v2 accuracy/chanceAccuracy missing/invalid`);
      let hitsMin = null;
      if (accOk) {
        const totalN = 4 * v2Steps;
        const lo = Math.max(0, Math.ceil((b.accuracy - 0.000005) * totalN - 1e-9));
        for (let h = lo; h <= Math.min(totalN, lo + 2); h += 1) {
          if (Math.abs(b.accuracy - h / totalN) <= 0.000005 + 1e-9) { hitsMin = h; break; }
        }
        need(hitsMin !== null,
          `battery[${i}] ${label}: v2 accuracy must be round(hits / (4 * testSteps), 5) for a whole hit count`);
      }
      if (hitsMin !== null && qOk) {
        const qFloor = binomialSfAtLeast(hitsMin, v2Steps, 0.1);
        need(Number.isFinite(qFloor) && b.fdrQ + 1e-9 >= qFloor,
          `battery[${i}] ${label}: fdrQ below the binomial lower bound implied by its accuracy (${hitsMin} hits in ${v2Steps} steps)`);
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
  // v2 mirrors the publisher's 30-step cutoff: the full battery runs only when
  // the walk-forward has at least 30 test steps; below that the publisher
  // emits the empty-battery low-data report. The publisher always emits
  // testSteps, so v2 requires it for BOTH shapes (omitting it must not bypass
  // the cutoff). Legacy v1 reports keep the tolerant shape check.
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
