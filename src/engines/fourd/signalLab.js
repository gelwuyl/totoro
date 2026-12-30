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
      const unroundedBaseline = Math.log(10);
      const rawLossHigh = b.metric.model + 0.000005;
      const rawLossLow = Math.max(0, b.metric.model - 0.000005);
      const liftMin = 100 * (1 - rawLossHigh / unroundedBaseline);
      const liftMax = 100 * (1 - rawLossLow / unroundedBaseline);
      liftOk = Number.isFinite(b.liftPct) && Number.isFinite(liftMin) && Number.isFinite(liftMax)
        && b.liftPct + 0.0005 + 1e-9 >= liftMin
        && b.liftPct - 0.0005 - 1e-9 <= liftMax;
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
