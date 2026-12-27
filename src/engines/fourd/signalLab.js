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
  for (const [i, b] of (Array.isArray(report.battery) ? report.battery : []).entries()) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) {
      errors.push(`battery[${i}] is not an object`);
      continue;
    }
    const nameOk = typeof b.name === 'string' && b.name.trim().length > 0;
    need(nameOk, `battery[${i}] name missing/invalid`);
    const label = nameOk ? b.name : '?';
    need(b.walkForward === true, `battery[${i}] ${label}: walk-forward is mandatory`);
    need(b.baseline === 'uniform', `battery[${i}] ${label}: uniform baseline is mandatory`);
    need(b.metric && b.metric.metricName === 'log-loss', `battery[${i}] ${label}: metric.metricName must be log-loss`);
    need(b.metric && Number.isFinite(b.metric.model) && b.metric.model >= 0
      && Number.isFinite(b.metric.baseline) && b.metric.baseline >= 0,
      `battery[${i}] ${label}: metric.model/baseline missing`);
    if (b.liftPct !== undefined) {
      const baseline = b.metric?.baseline;
      const expectedLift = Number.isFinite(baseline) && baseline > 0 && Number.isFinite(b.metric?.model)
        ? ((baseline - b.metric.model) / baseline) * 100
        : null;
      need(Number.isFinite(b.liftPct)
        && (expectedLift === null || Math.abs(b.liftPct - expectedLift) <= 0.05),
        `battery[${i}] ${label}: liftPct invalid`);
    }
    need(b.calibration && Number.isFinite(b.calibration.ece) && b.calibration.ece >= 0 && b.calibration.ece <= 1,
      `battery[${i}] ${label}: calibration ECE missing`);
    need(Number.isFinite(b.fdrQ) && b.fdrQ >= 0 && b.fdrQ <= 1, `battery[${i}] ${label}: FDR q-value missing`);
    need(['no-edge', 'inconclusive', 'suspicious'].includes(b.verdict), `battery[${i}] ${label}: invalid verdict`);
  }
  need(report.overall && ['no-edge', 'inconclusive', 'suspicious'].includes(report.overall.verdict),
    'overall.verdict missing/invalid');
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
