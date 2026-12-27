// signalLab — Edge Tester. The models themselves (frequency/chi-square,
// Markov transitions, MLP) run OFFLINE in Python (scripts/) and publish a
// JSON report into public/. This module is the JS-side contract: it validates
// the report shape and provides display helpers. A report that fails
// validation is never rendered as data.
//
// Report contract (produced by the Python battery):
// {
//   generatedAt, drawsAnalyzed, sweepDaysExcluded,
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

export function validateReport(report) {
  const errors = [];
  if (!report || typeof report !== 'object') return { ok: false, errors: ['report is not an object'] };
  const need = (cond, msg) => { if (!cond) errors.push(msg); };
  need(typeof report.generatedAt === 'string', 'missing generatedAt');
  need(Number.isSafeInteger(report.drawsAnalyzed) && report.drawsAnalyzed >= 0, 'drawsAnalyzed invalid');
  if (report.testSteps !== undefined) {
    need(Number.isSafeInteger(report.testSteps) && report.testSteps >= 0, 'testSteps invalid');
  }
  need(Array.isArray(report.battery) && report.battery.length > 0, 'battery missing/empty');
  const VERDICTS = ['no-edge', 'inconclusive', 'suspicious'];
  const battery = Array.isArray(report.battery) ? report.battery : [];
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
    need(b.metric && Number.isFinite(b.metric.model) && b.metric.model >= 0
      && Number.isFinite(b.metric.baseline) && b.metric.baseline > 0,
      `battery[${i}] ${label}: metric.model/baseline missing/invalid (baseline log-loss must be > 0)`);
    const liftExpected = Number.isFinite(b.metric?.baseline) && b.metric.baseline > 0 && Number.isFinite(b.metric?.model)
      ? ((b.metric.baseline - b.metric.model) / b.metric.baseline) * 100
      : null;
    if (b.liftPct !== undefined) {
      // Publisher rounds log-loss to 5 decimals and liftPct to 3, so allow 0.001.
      need(Number.isFinite(b.liftPct)
        && (liftExpected === null || Math.abs(b.liftPct - liftExpected) <= 0.001),
        `battery[${i}] ${label}: liftPct invalid`);
    }
    need(b.calibration && Number.isFinite(b.calibration.ece) && b.calibration.ece >= 0 && b.calibration.ece <= 1,
      `battery[${i}] ${label}: calibration ECE missing`);
    const qOk = Number.isFinite(b.fdrQ) && b.fdrQ >= 0 && b.fdrQ <= 1;
    need(qOk, `battery[${i}] ${label}: FDR q-value missing`);
    const verdictOk = VERDICTS.includes(b.verdict);
    need(verdictOk, `battery[${i}] ${label}: invalid verdict`);
    if (!verdictOk) { verdictsAllValid = false; continue; }
    if (Number.isFinite(b.liftPct) && qOk) {
      // Publisher rule: no-edge when liftPct <= 0; suspicious when liftPct > 0
      // and q < 0.05; otherwise inconclusive. fdrQ is rounded to 5 decimals, so
      // exactly 0.05 may legitimately sit on either side of the threshold.
      const allowed = b.liftPct > 0
        ? (b.fdrQ < 0.05 ? ['suspicious'] : b.fdrQ > 0.05 ? ['inconclusive'] : ['suspicious', 'inconclusive'])
        : ['no-edge'];
      need(allowed.includes(b.verdict),
        `battery[${i}] ${label}: verdict ${b.verdict} contradicts liftPct/fdrQ (expected ${allowed.join(' or ')})`);
    }
  }
  const overallVerdict = report.overall?.verdict;
  need(report.overall && VERDICTS.includes(overallVerdict), 'overall.verdict missing/invalid');
  if (verdictsAllValid && VERDICTS.includes(overallVerdict)) {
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
