import React, { useEffect, useMemo, useState } from 'react';
import { validateReport, verdictCopy, liftCopy } from '../engines/fourd/signalLab.js';
import { NUMBER_SPACE } from '../engines/fourd/constants.js';
import {
  betTradeoffsFor,
  chiSquareByPosition,
  isValidFourDigit,
  numberContextFromAnalysis,
  pct,
} from '../engines/fourd/drawStats.js';
import { FOURD_SEED_DRAWS } from './seedDraws.js';

const WINDOWS = [
  { id: 10, label: '10 draws' },
  { id: 30, label: '30 draws' },
  { id: 100, label: '100 draws' },
  { id: 'all', label: 'All eligible' },
];

const POSITION_LABELS = ['1st digit', '2nd digit', '3rd digit', '4th digit'];
const BAR_COLOR = '#059669'; // validated emerald mark on #0f172a surface

function VerdictBadge({ kind, children, title }) {
  const styles = {
    good: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
    watch: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
    bad: 'bg-rose-500/15 text-rose-300 border-rose-500/40',
    neutral: 'bg-slate-500/15 text-slate-300 border-slate-500/40',
  };
  return (
    <span title={title} className={`text-[11px] border px-2 py-0.5 rounded-full font-semibold ${styles[kind] || styles.neutral}`}>
      {children}
    </span>
  );
}

function useEdgeReport() {
  const [state, setState] = useState({ status: 'loading', report: null });
  useEffect(() => {
    let cancelled = false;
    fetch('4d_signal_report.json')
      .then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then(report => { if (!cancelled) setState({ status: 'loaded', report }); })
      .catch(() => { if (!cancelled) setState({ status: 'missing', report: null }); });
    return () => { cancelled = true; };
  }, []);
  return state;
}

function summarizeFairness(chi, drawsCounted) {
  const pValues = chi.map(c => c.p).filter(p => p !== null);
  if (drawsCounted === 0 || pValues.length === 0) {
    return { kind: 'neutral', label: 'Withheld (0 eligible draws)', minP: null };
  }
  const verdicts = chi.map(c => c.verdict).filter(Boolean);
  const minP = Math.min(...pValues);
  if (verdicts.includes('outlier')) {
    return { kind: 'bad', label: `Outlier position (${drawsCounted} draws · min p = ${minP < 0.001 ? minP.toExponential(2) : minP.toFixed(2)})`, minP };
  }
  if (verdicts.includes('watch')) {
    return { kind: 'watch', label: `Watch position (${drawsCounted} draws · min p = ${minP.toFixed(2)})`, minP };
  }
  return { kind: 'good', label: `All 4 positions uniform (${drawsCounted} draws · min p = ${minP.toFixed(2)})`, minP };
}

function EmpiricalProofStrip({ chi, drawsCounted, edgeState }) {
  const [open, setOpen] = useState(false);
  const fairness = summarizeFairness(chi, drawsCounted);
  const verdictKind = { 'no-edge': 'good', inconclusive: 'watch', suspicious: 'bad' };
  const reportCheck = edgeState.status === 'loaded' ? validateReport(edgeState.report) : null;
  const validReport = reportCheck?.ok ? edgeState.report : null;

  const edgeSummary = edgeState.status === 'loading'
    ? 'Checking offline Edge Tester report…'
    : edgeState.status === 'missing'
      ? `Offline Edge Tester report unavailable (seed snapshot has ${FOURD_SEED_DRAWS.length} draws)`
      : !reportCheck?.ok
        ? `Offline Edge Tester report withheld (${reportCheck?.errors?.join('; ')})`
        : `Walk-forward models (${validReport.battery.map(b => `${b.name} ${liftCopy(b.liftPct).replace(' vs uniform baseline', '')}`).join(', ')}): ${validReport.overall.verdict}`;

  return (
    <div className="border-t border-slate-800/80 pt-3 space-y-2.5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2 text-slate-300">
          <span className="font-semibold text-slate-200">Do draws or models show any edge?</span>
          <VerdictBadge kind={fairness.kind}>{fairness.label}</VerdictBadge>
          <span className="text-slate-400">{edgeSummary}</span>
        </div>
        <button
          type="button"
          aria-expanded={open}
          aria-controls="insights-audit-details"
          onClick={() => setOpen(v => !v)}
          className="self-start sm:self-auto shrink-0 px-2.5 py-1 rounded-lg text-xs font-semibold border border-slate-700 bg-slate-950/60 text-slate-300 hover:border-slate-500 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
        >
          {open ? 'Hide audit details' : 'Audit details'}
        </button>
      </div>

      {open && (
        <div id="insights-audit-details" className="grid grid-cols-1 lg:grid-cols-2 gap-3 pt-1">
          <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3.5 space-y-2.5">
            <div>
              <h3 className="text-sm font-bold text-white">Fairness check (chi-square by digit position)</h3>
              <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                Do all {drawsCounted} validated eligible loaded draws look uniform across 1st–4th digit positions (0–9, 9 df)? Independent of the explorer window above; local CSV imports are included; Sweep-derived draws excluded.
              </p>
            </div>
            {drawsCounted === 0 ? (
              <div className="text-xs text-slate-300">No eligible non-Sweep draws are loaded — fairness verdict withheld.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs tabular-nums">
                  <thead>
                    <tr className="text-left text-slate-400 border-b border-slate-800">
                      <th className="py-1 pr-2 font-semibold">Position</th>
                      <th className="py-1 pr-2 font-semibold text-right">Digits</th>
                      <th className="py-1 pr-2 font-semibold text-right">χ²</th>
                      <th className="py-1 pr-2 font-semibold text-right">p-value</th>
                      <th className="py-1 font-semibold">Verdict</th>
                    </tr>
                  </thead>
                  <tbody>
                    {chi.map(c => (
                      <tr key={c.position} className="border-b border-slate-800/50 text-slate-300">
                        <td className="py-1 pr-2 font-semibold text-white">{POSITION_LABELS[c.position]}</td>
                        <td className="py-1 pr-2 text-right font-mono">{c.digitCount}</td>
                        <td className="py-1 pr-2 text-right font-mono">{c.chi2 === null ? '—' : c.chi2.toFixed(2)}</td>
                        <td className="py-1 pr-2 text-right font-mono">
                          {c.p === null ? '—' : c.p >= 0.001 ? c.p.toFixed(4) : c.p.toExponential(2)}
                        </td>
                        <td className="py-1">
                          {c.verdict ? (
                            <VerdictBadge kind={{ consistent: 'good', watch: 'watch', outlier: 'bad' }[c.verdict]} title="p >= 0.05 consistent · p >= 0.01 watch · p < 0.01 outlier">
                              {c.verdict}
                            </VerdictBadge>
                          ) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h3 className="text-sm font-bold text-white">Edge Tester (offline CI audit)</h3>
              {validReport && (
                <VerdictBadge kind={verdictKind[validReport.overall.verdict]}>Overall: {validReport.overall.verdict}</VerdictBadge>
              )}
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              Did walk-forward models beat uniform random chance in the offline CI battery? Reflects <code className="bg-slate-800 px-1 rounded text-emerald-300">4d_signal_report.json</code> at generation time — not your selected window or local CSV imports.
            </p>
            {validReport ? (
              <>
                <div className="text-[11px] text-slate-400">
                  {validReport.drawsAnalyzed} draws · {Number.isFinite(Number(validReport.testSteps)) ? `${validReport.testSteps} walk-forward steps` : 'walk-forward'} · generated {validReport.generatedAt || 'n/a'}
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs tabular-nums">
                    <thead>
                      <tr className="text-left text-slate-400 border-b border-slate-800">
                        <th className="py-1 pr-2 font-semibold">Model</th>
                        <th className="py-1 pr-2 font-semibold text-right">Log-loss</th>
                        <th className="py-1 pr-2 font-semibold text-right">Lift</th>
                        <th className="py-1 pr-2 font-semibold text-right">FDR q</th>
                        <th className="py-1 font-semibold">Verdict</th>
                      </tr>
                    </thead>
                    <tbody>
                      {validReport.battery.map((b, i) => (
                        <tr key={i} className="border-b border-slate-800/50 text-slate-300">
                          <td className="py-1 pr-2 font-semibold text-white capitalize">{b.name}</td>
                          <td className="py-1 pr-2 text-right font-mono">{Number(b.metric.model).toFixed(4)}</td>
                          <td className="py-1 pr-2 text-right font-mono">{liftCopy(b.liftPct).replace(' vs uniform baseline', '')}</td>
                          <td className="py-1 pr-2 text-right font-mono">{Number(b.fdrQ).toFixed(3)}</td>
                          <td className="py-1"><VerdictBadge kind={verdictKind[b.verdict]} title={verdictCopy(b.verdict)}>{b.verdict}</VerdictBadge></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <div className="text-xs text-slate-400">{edgeSummary}</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function BetTradeoffsBlock({ sampleNumber }) {
  const tradeoffs = useMemo(() => betTradeoffsFor(sampleNumber), [sampleNumber]);
  if (!tradeoffs) return null;
  const rows = [
    { label: 'Ordinary', data: tradeoffs.ordinary },
    { label: 'System Entry', data: tradeoffs.system },
    { label: 'iBet', data: tradeoffs.ibet },
    { label: '4D Roll', data: tradeoffs.roll },
  ];
  return (
    <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3 space-y-2">
      <div>
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="text-xs font-semibold text-slate-200">
            Bet-type tradeoffs for <span className="font-mono text-white">{tradeoffs.number}</span>
          </span>
          <span className="text-[11px] text-slate-400">
            {tradeoffs.structure.label} · {tradeoffs.permCount} perm{tradeoffs.permCount === 1 ? '' : 's'}
          </span>
        </div>
        <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
          How do Ordinary, System Entry, iBet, and 4D Roll compare in cost, coverage, and payout for {tradeoffs.number}?
        </p>
      </div>
      <div className="space-y-1.5">
        {rows.map(r => (
          <div key={r.label} className="text-xs border-b border-slate-800/60 last:border-0 pb-1.5 last:pb-0">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-200">{r.label}</span>
              <span className={`font-mono text-[11px] ${r.data.offered ? 'text-emerald-300' : 'text-amber-300'}`}>
                {r.data.offered ? `$${r.data.costPerDollar}/draw · ${r.data.coveredCount} num${r.data.coveredCount === 1 ? '' : 's'}` : 'Not offered (Rule 2.5)'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed mt-0.5">{r.data.summary}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

function MatchingNumbersChips({ numbers, onSelectExact, emptyText }) {
  if (!numbers || numbers.length === 0) {
    return <p className="text-xs text-slate-400">{emptyText}</p>;
  }
  return (
    <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto pr-1">
      {numbers.slice(0, 36).map(item => (
        <button
          key={item.number}
          type="button"
          onClick={() => onSelectExact(item.number)}
          className="px-2.5 py-1 rounded-lg border border-slate-700 bg-slate-900 hover:border-emerald-500 text-xs font-mono font-semibold text-slate-200 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
        >
          {item.number} <span className="text-slate-400">({item.hits}×)</span>
        </button>
      ))}
      {numbers.length > 36 && (
        <span className="text-xs text-slate-400 self-center">+{numbers.length - 36} more</span>
      )}
    </div>
  );
}

function EvidenceInspector({ selection, analysis, onSelectExact, onSelectFamily, onUseInPlanner }) {
  if (!analysis || analysis.drawsAnalyzed === 0) {
    return (
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl">
        <h3 className="text-base font-bold text-white">Evidence inspector</h3>
        <p className="text-xs text-slate-400 mt-2 leading-relaxed">
          No eligible non-Sweep draws are available in this dataset, so there are no winning-number observations to inspect.
        </p>
      </div>
    );
  }

  if (selection?.kind === 'rollAnchor' && /^\d{3}_$/.test(String(selection.key))) {
    const rollKey = selection.key;
    const prefix = rollKey.slice(0, 3);
    const rec = analysis.byRollAnchor?.[rollKey] || null;
    const hits = rec ? rec.hits : 0;
    const drawCount = rec ? rec.drawCount : 0;
    const rate = rec ? rec.rate : 0;
    const expected = rec ? rec.expectedInWindow : analysis.observations * (10 / NUMBER_SPACE);
    const matchingNumbers = rec ? rec.matchingNumbers : [];
    const draws = rec ? rec.draws : [];
    const observedByNum = Object.fromEntries(matchingNumbers.map(m => [m.number, m]));
    const sampleNum = matchingNumbers[0]?.number || `${prefix}0`;

    return (
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl space-y-4">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <div className="text-xs text-slate-400 font-semibold">4D Roll anchor (4th digit rolls)</div>
            <h3 className="text-2xl font-extrabold text-white font-mono tracking-wide mt-0.5">{rollKey}</h3>
            <div className="text-xs text-slate-300 mt-1">
              Covers {prefix}0–{prefix}9 (10 numbers · 0.1% of space)
            </div>
          </div>
          <div className="text-right tabular-nums">
            <div className="text-lg font-bold text-emerald-300 font-mono">
              {hits} / {analysis.observations}
            </div>
            <div className="text-xs text-slate-400">
              {pct(rate)} · {drawCount} draw{drawCount === 1 ? '' : 's'} · exp {expected.toFixed(2)}
            </div>
          </div>
        </div>

        {onUseInPlanner && (
          <button
            type="button"
            onClick={() => onUseInPlanner(sampleNum)}
            className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-lg shadow-emerald-900/30 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            Use {sampleNum} in Planner (4D Roll covers {prefix}0–{prefix}9)
          </button>
        )}

        <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3 space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-xs font-semibold text-slate-200">All 10 numbers in {rollKey}</span>
            <span className="text-xs text-slate-400 tabular-nums">
              {rec ? rec.distinctEndingsSeen : 0} of 10 endings seen
            </span>
          </div>
          <div className="grid grid-cols-5 gap-1.5">
            {Array.from({ length: 10 }, (_, d) => {
              const num = `${prefix}${d}`;
              const hit = observedByNum[num];
              return (
                <button
                  key={num}
                  type="button"
                  onClick={() => onSelectExact(num)}
                  className={`rounded-lg border px-2 py-1.5 text-center font-mono text-xs transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                    hit
                      ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-200 font-bold hover:border-emerald-400'
                      : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:border-slate-600 hover:text-slate-200'
                  }`}
                >
                  <div>{num}</div>
                  <div className="text-[10px] tabular-nums">{hit ? `${hit.hits}×` : '0×'}</div>
                </button>
              );
            })}
          </div>
        </div>

        {draws.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-200">Dated draw evidence</span>
              <span className="text-xs text-slate-400 tabular-nums">{draws.length} distinct draw{draws.length === 1 ? '' : 's'}</span>
            </div>
            <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
              {draws.map(d => (
                <div key={d.drawNo} className="bg-slate-950/60 border border-slate-800/80 rounded-lg px-3 py-2 flex items-center justify-between gap-2 flex-wrap text-xs">
                  <div className="tabular-nums">
                    <span className="font-bold text-white">#{d.drawNo}</span>{' '}
                    <span className="text-slate-400">{d.date}</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {d.items.map((it, idx) => (
                      <button
                        key={`${it.number}-${it.tier}-${idx}`}
                        type="button"
                        onClick={() => onSelectExact(it.number)}
                        className="font-mono bg-slate-900 hover:border-emerald-500 border border-slate-700 text-slate-200 px-2 py-0.5 rounded"
                      >
                        {it.number} · {it.tierLabel}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <BetTradeoffsBlock sampleNumber={sampleNum} />
      </div>
    );
  }

  if (selection?.kind === 'structure') {
    const structRec = analysis.structures.find(s => s.id === selection.key);
    if (structRec) {
      const sampleNum = structRec.matchingNumbers[0]?.number
        || (structRec.id === '4-alike' ? '0000' : structRec.id === 'triple' ? '0001' : structRec.id === '2-pairs' ? '0011' : structRec.id === '1-pair' ? '0012' : '0123');
      return (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl space-y-4">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div>
              <div className="text-xs text-slate-400 font-semibold">Number structure class</div>
              <h3 className="text-2xl font-extrabold text-white mt-0.5">{structRec.label}</h3>
              <div className="text-xs text-slate-300 mt-1">
                {structRec.permCount} arrangement{structRec.permCount === 1 ? '' : 's'} · {structRec.spaceCount.toLocaleString('en-SG')} of 10,000 numbers ({pct(structRec.spaceShare, 1)})
              </div>
            </div>
            <div className="text-right tabular-nums">
              <div className="text-lg font-bold text-emerald-300 font-mono">
                {structRec.hits} / {analysis.observations}
              </div>
              <div className="text-xs text-slate-400">
                {pct(structRec.share, 1)} · expected {structRec.expectedInWindow.toFixed(1)}
              </div>
            </div>
          </div>

          <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-200">Observed winning numbers ({structRec.label})</span>
              <span className="text-xs text-slate-400 tabular-nums">{structRec.matchingNumbers.length} distinct</span>
            </div>
            <MatchingNumbersChips
              numbers={structRec.matchingNumbers}
              onSelectExact={onSelectExact}
              emptyText={`No ${structRec.label} numbers appeared in these ${analysis.drawsAnalyzed} eligible draws.`}
            />
          </div>

          <BetTradeoffsBlock sampleNumber={sampleNum} />
        </div>
      );
    }
  }

  if (selection?.kind === 'digit') {
    const digitRec = analysis.digits?.items?.[Number(selection.key)];
    if (digitRec) {
      return (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl space-y-4">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div>
              <div className="text-xs text-slate-400 font-semibold">Individual digit drill-down</div>
              <h3 className="text-2xl font-extrabold text-white font-mono mt-0.5">Digit {digitRec.digit}</h3>
              <div className="text-xs text-slate-300 mt-1 tabular-nums">
                Present in {digitRec.numbersContaining} / {analysis.observations} winning numbers ({pct(digitRec.numberRate, 1)})
              </div>
            </div>
            <div className="text-right tabular-nums">
              <div className="text-lg font-bold text-emerald-300 font-mono">
                {digitRec.occurrences} / {analysis.digitObservations}
              </div>
              <div className="text-xs text-slate-400">
                {pct(digitRec.share, 1)} of all digit slots
              </div>
            </div>
          </div>

          <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3 space-y-2">
            <div className="text-xs font-semibold text-slate-200">Positional breakdown (each out of {analysis.observations})</div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 tabular-nums">
              {digitRec.positionCounts.map((cnt, pos) => (
                <div key={pos} className="bg-slate-900 border border-slate-800 rounded-lg p-2">
                  <div className="text-[11px] text-slate-400">{POSITION_LABELS[pos]}</div>
                  <div className="text-sm font-bold text-white font-mono mt-0.5">{cnt}</div>
                  <div className="text-[11px] text-slate-400">{pct(digitRec.positionShares[pos], 1)}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-200">Winning numbers containing {digitRec.digit}</span>
              <span className="text-xs text-slate-400 tabular-nums">{digitRec.matchingNumbers.length} distinct</span>
            </div>
            <MatchingNumbersChips
              numbers={digitRec.matchingNumbers}
              onSelectExact={onSelectExact}
              emptyText={`Digit ${digitRec.digit} did not appear in these ${analysis.drawsAnalyzed} eligible draws.`}
            />
          </div>
        </div>
      );
    }
  }

  if (selection?.kind === 'exact' && isValidFourDigit(selection.key)) {
    const ctx = numberContextFromAnalysis(selection.key, analysis);
    const family = analysis.byFamily?.[ctx.familyKey] || null;
    return (
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl space-y-4">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <div className="text-xs text-slate-400 font-semibold">Exact four-digit number</div>
            <h3 className="text-2xl font-extrabold text-white font-mono tracking-wide mt-0.5">Number {ctx.number}</h3>
            <div className="text-xs text-slate-300 mt-1">
              {ctx.structure.label} · {ctx.permCount} arrangement{ctx.permCount === 1 ? '' : 's'}
              {family ? (
                <>
                  {' · '}
                  <button
                    type="button"
                    onClick={() => onSelectFamily(family.familyKey)}
                    className="text-emerald-300 hover:text-emerald-200 underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded"
                  >
                    View family {family.familyKey}
                  </button>
                </>
              ) : (
                <> · family <span className="font-mono">{ctx.familyKey}</span></>
              )}
            </div>
          </div>
          <div className="text-right tabular-nums">
            <div className="text-lg font-bold text-emerald-300 font-mono">
              {ctx.exactHits} / {ctx.observations}
            </div>
            <div className="text-xs text-slate-400">
              {ctx.exactHits === 0
                ? 'Not observed in this window'
                : `${pct(ctx.exactRate)} · ${ctx.exactDrawCount} draw${ctx.exactDrawCount === 1 ? '' : 's'}`}
            </div>
          </div>
        </div>

        {onUseInPlanner && (
          <button
            type="button"
            onClick={() => onUseInPlanner(ctx.number)}
            className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-lg shadow-emerald-900/30 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            Use {ctx.number} in Planner
          </button>
        )}

        <div className="flex flex-wrap gap-1.5">
          {ctx.hasCrossDrawRecurrence && (
            <VerdictBadge kind="good">Family in {ctx.familyDrawCount} draws</VerdictBadge>
          )}
          {ctx.hasExactRepeat && <VerdictBadge kind="neutral">Exact repeat</VerdictBadge>}
          {ctx.hasChangedOrderRepeat && <VerdictBadge kind="neutral">Changed-order repeat</VerdictBadge>}
          {ctx.exactHits === 0 && <VerdictBadge kind="neutral">0 exact hits in window</VerdictBadge>}
        </div>

        <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3 space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-xs font-semibold text-slate-200">
              Family {ctx.familyKey} in this window
            </span>
            <span className="text-xs text-slate-400 tabular-nums">
              {ctx.familyHits} / {ctx.observations} ({ctx.observedArrangements.length} of {ctx.permCount} arrangements seen)
            </span>
          </div>
          {ctx.observedArrangements.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {ctx.observedArrangements.map(arr => {
                const active = arr.number === ctx.number;
                return (
                  <button
                    key={arr.number}
                    type="button"
                    onClick={() => onSelectExact(arr.number)}
                    aria-pressed={active}
                    className={`px-2.5 py-1 rounded-lg border text-xs font-mono font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                      active
                        ? 'border-emerald-500 bg-emerald-500/15 text-emerald-200'
                        : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-slate-500'
                    }`}
                  >
                    {arr.number} <span className="text-slate-400">({arr.hits}×)</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-slate-400">No arrangements of family {ctx.familyKey} appeared in these {ctx.drawsAnalyzed} eligible draws.</p>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3 space-y-1.5">
            <div className="text-xs font-semibold text-slate-200">Digits in {ctx.number}</div>
            {ctx.digits.map(d => (
              <div key={d.digit} className="flex items-center justify-between text-xs tabular-nums">
                <span className="font-mono font-bold text-white">Digit {d.digit}</span>
                <span className="font-mono text-slate-300">{d.occurrences} ({pct(d.share, 1)})</span>
              </div>
            ))}
          </div>
          <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3 space-y-1.5">
            <div className="text-xs font-semibold text-slate-200">Pairs in {ctx.number}</div>
            {ctx.pairs.map(p => (
              <div key={p.pair} className="flex items-center justify-between text-xs tabular-nums">
                <span className="font-mono font-bold text-white">{p.pair}</span>
                <span className="font-mono text-slate-300">{p.hits} / {ctx.observations} ({pct(p.rate, 1)})</span>
              </div>
            ))}
          </div>
        </div>

        {ctx.exactDraws.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-200">Dated draw evidence</span>
              <span className="text-xs text-slate-400 tabular-nums">{ctx.exactDraws.length} distinct draw{ctx.exactDraws.length === 1 ? '' : 's'}</span>
            </div>
            <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
              {ctx.exactDraws.map(d => (
                <div key={d.drawNo} className="bg-slate-950/60 border border-slate-800/80 rounded-lg px-3 py-2 flex items-center justify-between gap-2 flex-wrap text-xs">
                  <div className="tabular-nums">
                    <span className="font-bold text-white">#{d.drawNo}</span>{' '}
                    <span className="text-slate-400">{d.date}</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {d.items.map((it, idx) => (
                      <span key={`${it.number}-${it.tier}-${idx}`} className="font-mono bg-slate-900 border border-slate-700 text-slate-200 px-2 py-0.5 rounded">
                        {it.number} · {it.tierLabel}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <BetTradeoffsBlock sampleNumber={ctx.number} />
      </div>
    );
  }

  const family = selection?.kind === 'family' ? analysis.byFamily[selection.key] : null;
  if (!family) {
    return (
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl">
        <h3 className="text-base font-bold text-white">Evidence inspector</h3>
        <p className="text-xs text-slate-400 mt-2 leading-relaxed">
          Which draws produced a selection, and how do the 4D bet types compare for it? Select any family, exact number, structure, or digit on the left.
        </p>
      </div>
    );
  }

  const tradeoffSample = family.observedArrangements[0]?.number || family.familyKey;

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl space-y-4">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <div className="text-xs text-slate-400 font-semibold">Permutation family (sorted digits)</div>
          <h3 className="text-2xl font-extrabold text-white font-mono tracking-wide mt-0.5">Family {family.familyKey}</h3>
          <div className="text-xs text-slate-300 mt-1">
            {family.structureLabel} · {family.permCount} arrangement{family.permCount === 1 ? '' : 's'}
          </div>
        </div>
        <div className="text-right tabular-nums">
          <div className="text-lg font-bold text-emerald-300 font-mono">
            {family.hits} / {analysis.observations}
          </div>
          <div className="text-xs text-slate-400">
            {pct(family.rate)} · {family.drawCount} draw{family.drawCount === 1 ? '' : 's'}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {family.hasCrossDrawRecurrence && (
          <VerdictBadge kind="good">Cross-draw recurrence ({family.drawCount} draws)</VerdictBadge>
        )}
        {family.hasExactRepeat && <VerdictBadge kind="neutral">Exact repeat</VerdictBadge>}
        {family.hasChangedOrderRepeat && <VerdictBadge kind="neutral">Changed-order repeat</VerdictBadge>}
        {!family.hasCrossDrawRecurrence && <VerdictBadge kind="neutral">Single-draw observation only</VerdictBadge>}
      </div>

      <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3 space-y-2">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="text-xs font-semibold text-slate-200">
            Observed arrangements in family {family.familyKey}
          </span>
          <span className="text-xs text-slate-400 tabular-nums">
            {family.distinctArrangementsSeen} of {family.permCount} seen
          </span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {family.observedArrangements.map(arr => (
            <button
              key={arr.number}
              type="button"
              onClick={() => onSelectExact(arr.number)}
              className="px-2.5 py-1 rounded-lg border border-slate-700 bg-slate-900 hover:border-emerald-500 text-xs font-mono font-semibold text-slate-200 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              {arr.number} <span className="text-slate-400">({arr.hits}×)</span>
            </button>
          ))}
        </div>
        <p className="text-[11px] text-slate-400 leading-relaxed">
          {family.familyKey} is the sorted family identifier, not a recommended bet. Select an exact arrangement above to inspect it or send it to Planner.
        </p>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-200">Dated draw evidence</span>
          <span className="text-xs text-slate-400 tabular-nums">{family.draws.length} distinct draw{family.draws.length === 1 ? '' : 's'}</span>
        </div>
        <div className="max-h-64 overflow-y-auto space-y-1.5 pr-1">
          {family.draws.map(d => (
            <div key={d.drawNo} className="bg-slate-950/60 border border-slate-800/80 rounded-lg px-3 py-2 flex items-center justify-between gap-2 flex-wrap text-xs">
              <div className="tabular-nums">
                <span className="font-bold text-white">#{d.drawNo}</span>{' '}
                <span className="text-slate-400">{d.date}</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {d.items.map((it, idx) => (
                  <button
                    key={`${it.number}-${it.tier}-${idx}`}
                    type="button"
                    onClick={() => onSelectExact(it.number)}
                    className="font-mono bg-slate-900 hover:border-emerald-500 border border-slate-700 text-slate-200 px-2 py-0.5 rounded"
                  >
                    {it.number} · {it.tierLabel}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      <BetTradeoffsBlock sampleNumber={tradeoffSample} />
    </div>
  );
}

function betFitForStructure(permCount) {
  return permCount > 1
    ? `iBet / System ${permCount} / Ordinary / Roll`
    : 'Ordinary / Roll only (Rule 2.5)';
}

export default function InsightsExplorer({
  analysis,
  insightsWindow,
  onWindowChange,
  sourceLabel = 'Seed snapshot',
  refreshState = { status: 'idle', lastCheckedAt: null, message: null },
  onRefresh,
  onUseInPlanner,
}) {
  const [comboMode, setComboMode] = useState('families'); // 'families' | 'changed' | 'exactRepeats' | 'exact'
  const [query, setQuery] = useState('');
  const [showAllRows, setShowAllRows] = useState(false);
  const [rollQuery, setRollQuery] = useState('');
  const [showAllRolls, setShowAllRolls] = useState(false);
  const [showDigitTable, setShowDigitTable] = useState(false);
  const [selection, setSelection] = useState(null); // { kind, key }
  const [mobileSection, setMobileSection] = useState('combos'); // 'combos' | 'roll' | 'structures' | 'digits'
  const [hoveredKey, setHoveredKey] = useState(null);

  const edgeState = useEdgeReport();
  const chi = useMemo(
    () => chiSquareByPosition(analysis?.eligibleDraws || [], { excludeSweep: true }),
    [analysis?.eligibleDraws],
  );
  const fairnessSummary = summarizeFairness(chi, analysis?.eligibleDraws?.length || 0);

  const cleanQuery = query.replace(/\D/g, '').slice(0, 4);
  const cleanRollQuery = rollQuery.replace(/\D/g, '').slice(0, 3);
  const isExactListMode = comboMode === 'exact' || comboMode === 'exactRepeats';

  const listItems = useMemo(() => {
    if (!analysis || analysis.drawsAnalyzed === 0) return [];
    if (isExactListMode) {
      const base = comboMode === 'exactRepeats' ? analysis.repeats.exactRepeats : analysis.exactNumbers;
      if (!cleanQuery) return base;
      return base.filter(e => e.number.includes(cleanQuery) || e.familyKey.includes(cleanQuery));
    }
    const base = comboMode === 'changed' ? analysis.repeats.changedOrderRepeats : analysis.families;
    if (!cleanQuery) return base;
    const sortedQ = cleanQuery.split('').sort().join('');
    return base.filter(f =>
      f.familyKey.includes(cleanQuery)
      || (cleanQuery.length === 4 && f.familyKey === sortedQ)
      || f.observedArrangements.some(a => a.number.includes(cleanQuery)),
    );
  }, [analysis, comboMode, isExactListMode, cleanQuery]);

  const filteredRolls = useMemo(() => {
    if (!analysis?.rollAnchors) return [];
    if (!cleanRollQuery) return analysis.rollAnchors;
    return analysis.rollAnchors.filter(r => r.prefix.includes(cleanRollQuery));
  }, [analysis, cleanRollQuery]);

  // Keep selection valid across window/mode changes; allow zero-hit exact 4-digit and 3-digit Roll inspection.
  const activeSelection = useMemo(() => {
    if (!analysis || analysis.drawsAnalyzed === 0) return null;
    if (selection?.kind === 'exact' && isValidFourDigit(selection.key)) return selection;
    if (selection?.kind === 'rollAnchor' && /^\d{3}_$/.test(String(selection.key))) return selection;
    if (selection?.kind === 'family' && analysis.byFamily[selection.key]) return selection;
    if (selection?.kind === 'structure' && analysis.structures.some(s => s.id === selection.key)) return selection;
    if (selection?.kind === 'digit' && analysis.digits?.items?.[Number(selection.key)]) return selection;
    if (isExactListMode) {
      const firstExact = listItems[0] || (!cleanQuery ? analysis.exactNumbers[0] : null);
      if (firstExact) return { kind: 'exact', key: firstExact.number };
    }
    const firstFam = (!isExactListMode && listItems[0]) || (!cleanQuery ? analysis.families[0] : null);
    if (firstFam) {
      return { kind: 'family', key: firstFam.familyKey };
    }
    return null;
  }, [analysis, selection, isExactListMode, listItems, cleanQuery]);

  const selectItem = (nextSelection, section) => {
    setSelection(nextSelection);
    if (section) setMobileSection(section);
  };

  const switchComboMode = (nextMode) => {
    setComboMode(nextMode);
    setShowAllRows(false);
    setSelection(prev => {
      if (!prev || prev.kind === 'family' || prev.kind === 'exact') return null;
      return prev;
    });
  };

  const visibleRows = showAllRows ? listItems : listItems.slice(0, 10);
  const maxHits = Math.max(...visibleRows.map(r => r.hits), 1);
  const visibleRolls = showAllRolls ? filteredRolls : filteredRolls.slice(0, 8);
  const maxRollHits = Math.max(...visibleRolls.map(r => r.hits), 1);
  const maxStructHits = Math.max(...(analysis?.structures || []).map(s => s.hits), 1);
  const digitItems = analysis?.digits?.items || [];
  const maxDigitOcc = Math.max(...digitItems.map(d => d.occurrences), 1);

  const topExact = analysis?.exactNumbers?.[0] || null;
  const topExactTied = topExact
    ? analysis.exactNumbers.filter(e => e.hits === topExact.hits).length
    : 0;
  const topFamily = analysis?.families?.[0] || null;
  const topFamilyTied = topFamily
    ? analysis.families.filter(f => f.hits === topFamily.hits).length
    : 0;
  const mostDigits = analysis?.digits?.mostObserved || [];
  const leastDigits = analysis?.digits?.leastObserved || [];

  const formatDigitSummary = (arr) => {
    if (!arr.length) return { value: '—', sub: 'No eligible draws' };
    const occ = arr[0].occurrences;
    const label = arr.map(d => d.digit).join(', ');
    return {
      value: label,
      sub: `${occ} / ${analysis.digitObservations} (${pct(arr[0].share, 1)})${arr.length > 1 ? ' · tied' : ''}`,
    };
  };

  const mostDigitTile = formatDigitSummary(mostDigits);
  const leastDigitTile = formatDigitSummary(leastDigits);

  const mobileInspector = (
    <div className="lg:hidden">
      <EvidenceInspector
        selection={activeSelection}
        analysis={analysis}
        onSelectExact={(num) => selectItem({ kind: 'exact', key: num }, mobileSection)}
        onSelectFamily={(fk) => selectItem({ kind: 'family', key: fk }, mobileSection)}
        onUseInPlanner={onUseInPlanner}
      />
    </div>
  );

  const isChecking = refreshState.status === 'checking';

  return (
    <div className={`space-y-5 animate-in fade-in duration-300 transition-opacity ${isChecking ? 'opacity-85' : 'opacity-100'}`}>

      {/* Unified Scope & Freshness Bar */}
      <section className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xl space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold text-white">Draw Insights</h2>
            <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
              What opened in recent non-Sweep draws, which digit sets repeated verbatim or in shuffled order, and how do those patterns map to 4D bet types?
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Eligible draw window">
            {WINDOWS.map(w => {
              const active = insightsWindow === w.id;
              return (
                <button
                  key={String(w.id)}
                  type="button"
                  aria-pressed={active}
                  onClick={() => { onWindowChange(w.id); setShowAllRows(false); }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                    active
                      ? 'border-emerald-500 bg-emerald-500/15 text-emerald-200'
                      : 'border-slate-700 bg-slate-950/60 text-slate-300 hover:border-slate-500 hover:text-white'
                  }`}
                >
                  {w.label}
                </button>
              );
            })}
            {onRefresh && (
              <button
                type="button"
                disabled={isChecking}
                onClick={onRefresh}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-600 bg-slate-950 text-slate-100 hover:border-emerald-500 hover:text-emerald-200 disabled:opacity-50 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                {isChecking ? 'Checking…' : 'Refresh archive'}
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-300 border-t border-slate-800/80 pt-3 tabular-nums">
          <span>
            <strong className="text-white">{analysis.drawsAnalyzed}</strong> eligible draw{analysis.drawsAnalyzed === 1 ? '' : 's'}
            {' '}({analysis.observations.toLocaleString('en-SG')} winning numbers)
          </span>
          {analysis.dateRange && (
            <span className="text-slate-400">
              #{analysis.dateRange.oldestDrawNo} ({analysis.dateRange.oldestDate}) – #{analysis.dateRange.newestDrawNo} ({analysis.dateRange.newestDate})
            </span>
          )}
          <span className="text-slate-400">Source: <strong className="text-slate-200">{sourceLabel}</strong></span>
          {analysis.newestLoaded && (
            <span className="text-slate-400">
              Newest loaded: <strong className="text-slate-200">#{analysis.newestLoaded.drawNo}</strong> ({analysis.newestLoaded.date}{analysis.newestLoaded.isSweepDay ? ', Sweep' : ''})
            </span>
          )}
          {analysis.newestEligible && analysis.newestLoaded && analysis.newestEligible.drawNo !== analysis.newestLoaded.drawNo && (
            <span className="text-slate-400">
              Newest eligible: <strong className="text-slate-200">#{analysis.newestEligible.drawNo}</strong> ({analysis.newestEligible.date})
            </span>
          )}
          {analysis.drawsExcludedSweep > 0 && (
            <span className="text-amber-300">{analysis.drawsExcludedSweep} Sweep excluded</span>
          )}
          {analysis.drawsExcludedInvalid > 0 && (
            <span className="text-rose-300">{analysis.drawsExcludedInvalid} invalid skipped</span>
          )}
          {refreshState.lastCheckedAt && (
            <span className="text-slate-400">Last checked: {refreshState.lastCheckedAt}</span>
          )}
        </div>

        {refreshState.status !== 'idle' && refreshState.message && (
          <div className={`text-xs rounded-lg px-3 py-2 border ${
            refreshState.status === 'error'
              ? 'bg-rose-950/30 border-rose-800/60 text-rose-200'
              : refreshState.status === 'advanced'
                ? 'bg-emerald-950/30 border-emerald-800/60 text-emerald-200'
                : 'bg-slate-950/60 border-slate-800 text-slate-300'
          }`}>
            {refreshState.message}
          </div>
        )}

        <p className="text-xs text-slate-400 leading-relaxed">
          Every draw is independent with fixed expected return per $1 (Big 65.9¢ / Small 58.0¢). Past counts describe what opened; they do not raise next-draw odds, and the archive contains no ball-set or rotation metadata.
        </p>

        <EmpiricalProofStrip
          chi={chi}
          drawsCounted={analysis?.eligibleDraws?.length || 0}
          edgeState={edgeState}
        />

        {analysis.drawsAnalyzed > 0 && analysis.drawsAnalyzed < 10 && (
          <div className="text-xs text-amber-300 bg-amber-950/30 border border-amber-800/50 rounded-lg p-3">
            Only {analysis.drawsAnalyzed} eligible draw{analysis.drawsAnalyzed === 1 ? '' : 's'} loaded — short-window counts fluctuate widely.
          </div>
        )}
      </section>

      {/* Merged Number Outlook Strip */}
      <section aria-label="Window highlights" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          disabled={!topExact}
          onClick={() => topExact && selectItem({ kind: 'exact', key: topExact.number }, 'combos')}
          className="text-left bg-slate-900 border border-slate-800 hover:border-emerald-500/60 disabled:opacity-60 rounded-xl p-3.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
        >
          <div className="text-xs text-slate-400 font-medium">Most-observed number</div>
          <div className="text-2xl font-bold text-white mt-1 font-mono">
            {topExact ? topExact.number : '—'}
          </div>
          <div className="text-xs text-slate-400 mt-0.5 tabular-nums">
            {topExact
              ? `${topExact.hits} / ${analysis.observations} (${topExact.drawCount} draw${topExact.drawCount === 1 ? '' : 's'})${topExactTied > 1 ? ` · +${topExactTied - 1} tied` : ''}`
              : 'No eligible draws'}
          </div>
        </button>

        <button
          type="button"
          disabled={!topFamily}
          onClick={() => topFamily && selectItem({ kind: 'family', key: topFamily.familyKey }, 'combos')}
          className="text-left bg-slate-900 border border-slate-800 hover:border-emerald-500/60 disabled:opacity-60 rounded-xl p-3.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
        >
          <div className="text-xs text-slate-400 font-medium">Most-observed family</div>
          <div className="text-2xl font-bold text-white mt-1 font-mono">
            {topFamily ? topFamily.familyKey : '—'}
          </div>
          <div className="text-xs text-slate-400 mt-0.5 tabular-nums">
            {topFamily
              ? `${topFamily.hits} hits · ${topFamily.permCount} perms${topFamilyTied > 1 ? ` · +${topFamilyTied - 1} tied` : ''}`
              : 'No eligible draws'}
          </div>
        </button>

        <button
          type="button"
          disabled={!mostDigits.length}
          onClick={() => mostDigits[0] && selectItem({ kind: 'digit', key: mostDigits[0].digit }, 'digits')}
          className="text-left bg-slate-900 border border-slate-800 hover:border-emerald-500/60 disabled:opacity-60 rounded-xl p-3.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
        >
          <div className="text-xs text-slate-400 font-medium">Most-observed digit</div>
          <div className="text-2xl font-bold text-white mt-1 font-mono">{mostDigitTile.value}</div>
          <div className="text-xs text-slate-400 mt-0.5 tabular-nums">{mostDigitTile.sub}</div>
        </button>

        <button
          type="button"
          disabled={!leastDigits.length}
          onClick={() => leastDigits[0] && selectItem({ kind: 'digit', key: leastDigits[0].digit }, 'digits')}
          className="text-left bg-slate-900 border border-slate-800 hover:border-emerald-500/60 disabled:opacity-60 rounded-xl p-3.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
        >
          <div className="text-xs text-slate-400 font-medium">Least-observed digit</div>
          <div className="text-2xl font-bold text-white mt-1 font-mono">{leastDigitTile.value}</div>
          <div className="text-xs text-slate-400 mt-0.5 tabular-nums">{leastDigitTile.sub}</div>
        </button>
      </section>

      {/* Main Explorer + Sticky Evidence Inspector */}
      {analysis.drawsAnalyzed === 0 ? (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 text-sm text-slate-300">
          No eligible non-Sweep draws are loaded in this dataset. Import valid 4D draws in Data &amp; Sync or refresh the hosted archive.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[1.15fr_0.85fr] gap-5">
          <div className="space-y-5 min-w-0">

            {/* 1. Unified Combinations & Recurrence */}
            <section className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xl space-y-4">
              <div className="space-y-3">
                <div>
                  <h3 className="text-lg font-bold text-white">Combinations &amp; recurrence</h3>
                  <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                    Which 4-digit numbers or permutation families opened most often—and did they repeat verbatim (Ordinary) or return in shuffled orders across draws (iBet / System Entry)? Cross-draw recurrence requires ≥2 distinct draws (multiple arrangements in one draw count as hits, not recurrence); changed-order repeats require ≥2 distinct arrangements across ≥2 distinct draws (and can coexist with an exact repeat); 4-distinct families cover 24 numbers vs 1 for 4-alike, so family counts scale with arrangement count, not next-draw odds.
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Combination and recurrence view">
                  {[
                    { id: 'families', label: `All families (${analysis.families.length})` },
                    { id: 'changed', label: `Changed-order repeats (${analysis.repeats.changedOrderRepeats.length})` },
                    { id: 'exactRepeats', label: `Exact repeats (${analysis.repeats.exactRepeats.length})` },
                    { id: 'exact', label: `Exact numbers (${analysis.exactNumbers.length})` },
                  ].map(tab => {
                    const active = comboMode === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => switchComboMode(tab.id)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                          active
                            ? 'border-emerald-500 bg-emerald-500/15 text-emerald-200'
                            : 'border-slate-700 bg-slate-950/60 text-slate-300 hover:border-slate-500'
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor="insights-combo-filter" className="sr-only">Filter by digits</label>
                <input
                  id="insights-combo-filter"
                  type="text"
                  inputMode="numeric"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filter digits (e.g. 0012 or 88)"
                  className="w-full sm:max-w-xs bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                />
                {cleanQuery.length === 4 && (
                  <button
                    type="button"
                    onClick={() => selectItem({ kind: 'exact', key: cleanQuery }, 'combos')}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-emerald-600/60 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                  >
                    Inspect exact {cleanQuery}
                  </button>
                )}
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    className="text-xs text-slate-400 hover:text-white px-2 py-1 rounded border border-slate-700"
                  >
                    Clear
                  </button>
                )}
              </div>

              {visibleRows.length === 0 ? (
                <p className="text-xs text-slate-400 py-3">
                  {cleanQuery
                    ? `No ${isExactListMode ? 'exact numbers' : 'permutation families'} matching “${cleanQuery}” appeared in this view.`
                    : `No ${comboMode === 'exactRepeats' ? 'exact repeats' : comboMode === 'changed' ? 'changed-order repeats' : 'entries'} occurred in these ${analysis.drawsAnalyzed} eligible draws.`}
                </p>
              ) : (
                <div className="space-y-2">
                  {visibleRows.map(row => {
                    const key = isExactListMode ? row.number : row.familyKey;
                    const isSelected = activeSelection?.kind === (isExactListMode ? 'exact' : 'family') && activeSelection?.key === key;
                    const isHovered = hoveredKey === `${comboMode}:${key}`;
                    const widthPct = Math.max(4, (row.hits / maxHits) * 100);
                    return (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => selectItem({ kind: isExactListMode ? 'exact' : 'family', key }, 'combos')}
                        onMouseEnter={() => setHoveredKey(`${comboMode}:${key}`)}
                        onMouseLeave={() => setHoveredKey(null)}
                        onFocus={() => setHoveredKey(`${comboMode}:${key}`)}
                        onBlur={() => setHoveredKey(null)}
                        className={`w-full text-left rounded-xl border px-3 py-2.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                          isSelected
                            ? 'border-emerald-500 bg-emerald-500/10'
                            : 'border-slate-800 bg-slate-950/50 hover:border-slate-600'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-2 min-w-0 flex-wrap">
                            <span className="font-mono text-sm font-bold text-white">{key}</span>
                            <span className="text-[11px] text-slate-300 bg-slate-800 border border-slate-700 rounded px-1.5 py-0.5">
                              {row.permCount} perm{row.permCount === 1 ? '' : 's'} · {row.structureLabel}
                            </span>
                            {!isExactListMode && row.hasCrossDrawRecurrence && (
                              <span className="text-[11px] text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded px-1.5 py-0.5">
                                {row.drawCount} draws
                              </span>
                            )}
                            {!isExactListMode && row.hasExactRepeat && (
                              <span className="text-[11px] text-slate-200 bg-slate-800 border border-slate-600 rounded px-1.5 py-0.5">
                                + exact repeat
                              </span>
                            )}
                            {isExactListMode && row.isExactRepeat && (
                              <span className="text-[11px] text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded px-1.5 py-0.5">
                                {row.drawCount} draws
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-200 font-mono tabular-nums">
                            {row.hits} / {analysis.observations} <span className="text-slate-400">({pct(row.rate)})</span>
                          </div>
                        </div>
                        <div className="mt-2 h-2 w-full bg-slate-900 rounded-r overflow-hidden">
                          <div
                            className="h-full rounded-r transition-all"
                            style={{ width: `${widthPct}%`, backgroundColor: BAR_COLOR }}
                          />
                        </div>
                        <div className="mt-1.5 text-[11px] text-slate-400 font-mono truncate">
                          {!isExactListMode
                            ? `Observed (${row.distinctArrangementsSeen}/${row.permCount}): ${row.observedArrangements.map(a => `${a.number} (${a.hits}×)`).join(', ')}`
                            : `Family ${row.familyKey} · ${row.draws.map(d => `#${d.drawNo}`).join(', ')}`}
                        </div>
                        {isHovered && (
                          <div className="mt-1 text-[11px] text-slate-300 tabular-nums">
                            {!isExactListMode
                              ? `Last seen #${row.lastSeenDrawNo} (${row.lastSeenDate}) · click to inspect draw proof & bet tradeoffs`
                              : `Last seen #${row.lastSeenDrawNo} (${row.lastSeenDate}) · click to inspect or send to Planner`}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}

              {listItems.length > 10 && (
                <button
                  type="button"
                  onClick={() => setShowAllRows(v => !v)}
                  className="text-xs font-semibold text-emerald-300 hover:text-emerald-200 underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded"
                >
                  {showAllRows ? 'Show top 10' : `Show all ${listItems.length} entries`}
                </button>
              )}
            </section>

            {mobileSection === 'combos' && mobileInspector}

            {/* 2. 4D Roll Anchors (Option B — 3 fixed + 4th digit rolls) */}
            <section className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xl space-y-4">
              <div>
                <h3 className="text-lg font-bold text-white">4D Roll anchors (3 fixed + 4th digit rolls)</h3>
                <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                  Which 3-digit prefixes (<span className="font-mono text-slate-300">ABC_</span>) opened across multiple 4th digits—matching the 10 numbers covered by a 4D Roll bet? Each prefix covers 10 of {NUMBER_SPACE.toLocaleString('en-SG')} numbers (0.1% of space; expected {(analysis.observations * (10 / NUMBER_SPACE)).toFixed(2)} hits in {analysis.observations} numbers), so past clusters do not raise next-draw odds.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor="insights-roll-filter" className="sr-only">Filter 3-digit Roll prefix</label>
                <input
                  id="insights-roll-filter"
                  type="text"
                  inputMode="numeric"
                  value={rollQuery}
                  onChange={(e) => setRollQuery(e.target.value)}
                  placeholder="Filter 3-digit prefix (e.g. 806 or 334)"
                  className="w-full sm:max-w-xs bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                />
                {cleanRollQuery.length === 3 && (
                  <button
                    type="button"
                    onClick={() => selectItem({ kind: 'rollAnchor', key: `${cleanRollQuery}_` }, 'roll')}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-emerald-600/60 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                  >
                    Inspect {cleanRollQuery}_
                  </button>
                )}
                {rollQuery && (
                  <button
                    type="button"
                    onClick={() => setRollQuery('')}
                    className="text-xs text-slate-400 hover:text-white px-2 py-1 rounded border border-slate-700"
                  >
                    Clear
                  </button>
                )}
              </div>

              {visibleRolls.length === 0 ? (
                <p className="text-xs text-slate-400 py-2">
                  No 3-digit prefixes matching “{cleanRollQuery}” appeared in these {analysis.drawsAnalyzed} eligible draws.
                </p>
              ) : (
                <div className="space-y-2">
                  {visibleRolls.map(r => {
                    const isSelected = activeSelection?.kind === 'rollAnchor' && activeSelection?.key === r.rollKey;
                    const widthPct = Math.max(4, (r.hits / maxRollHits) * 100);
                    return (
                      <button
                        key={r.rollKey}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => selectItem({ kind: 'rollAnchor', key: r.rollKey }, 'roll')}
                        className={`w-full text-left rounded-xl border px-3 py-2.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                          isSelected
                            ? 'border-emerald-500 bg-emerald-500/10'
                            : 'border-slate-800 bg-slate-950/50 hover:border-slate-600'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono text-sm font-bold text-white">{r.rollKey}</span>
                            <span className="text-[11px] text-slate-300 bg-slate-800 border border-slate-700 rounded px-1.5 py-0.5">
                              10 nums · 4th digit rolls
                            </span>
                            <span className="text-[11px] text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded px-1.5 py-0.5">
                              {r.distinctEndingsSeen}/10 endings · {r.drawCount} draw{r.drawCount === 1 ? '' : 's'}
                            </span>
                          </div>
                          <span className="text-xs font-mono text-slate-200 tabular-nums">
                            {r.hits} / {analysis.observations} <span className="text-slate-400">({pct(r.rate)})</span>
                          </span>
                        </div>
                        <div className="mt-2 h-2 w-full bg-slate-900 rounded-r overflow-hidden">
                          <div
                            className="h-full rounded-r transition-all"
                            style={{ width: `${widthPct}%`, backgroundColor: BAR_COLOR }}
                          />
                        </div>
                        <div className="mt-1.5 text-[11px] text-slate-400 font-mono truncate">
                          Opened: {r.matchingNumbers.map(m => `${m.number} (${m.hits}×)`).join(', ')}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {filteredRolls.length > 8 && (
                <button
                  type="button"
                  onClick={() => setShowAllRolls(v => !v)}
                  className="text-xs font-semibold text-emerald-300 hover:text-emerald-200 underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded"
                >
                  {showAllRolls ? 'Show top 8' : `Show all ${filteredRolls.length} prefixes`}
                </button>
              )}
            </section>

            {mobileSection === 'roll' && mobileInspector}

            {/* 3. Number Structures & Bet-Type Fit */}
            <section className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xl space-y-3">
              <div>
                <h3 className="text-lg font-bold text-white">Number structures &amp; bet-type fit</h3>
                <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                  How often did each of the 5 number structures open compared with its share of all 10,000 numbers—and which bet types fit each structure? Select any row to inspect matching numbers and exact bet tradeoffs.
                </p>
              </div>
              <div className="space-y-2">
                {analysis.structures.map(s => {
                  const isSelected = activeSelection?.kind === 'structure' && activeSelection?.key === s.id;
                  const widthPct = s.hits === 0 ? 0 : Math.max(4, (s.hits / maxStructHits) * 100);
                  return (
                    <button
                      key={s.id}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => selectItem({ kind: 'structure', key: s.id }, 'structures')}
                      className={`w-full text-left rounded-xl border px-3 py-2 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                        isSelected
                          ? 'border-emerald-500 bg-emerald-500/10'
                          : 'border-slate-800 bg-slate-950/50 hover:border-slate-600'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap text-xs">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-white">{s.label}</span>
                          <span className="text-[11px] text-slate-400">
                            {s.permCount} perm{s.permCount === 1 ? '' : 's'} · {pct(s.spaceShare, 1)} of space
                          </span>
                          <span className="text-[11px] text-slate-300 bg-slate-800/80 border border-slate-700 rounded px-1.5 py-0.5">
                            {betFitForStructure(s.permCount)}
                          </span>
                        </div>
                        <span className="font-mono text-slate-200 tabular-nums">
                          {s.hits} / {analysis.observations} ({pct(s.share, 1)})
                        </span>
                      </div>
                      <div className="mt-1.5 h-2 w-full bg-slate-900 rounded-r overflow-hidden">
                        <div
                          className="h-full rounded-r"
                          style={{ width: `${widthPct}%`, backgroundColor: BAR_COLOR }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {mobileSection === 'structures' && mobileInspector}

            {/* 4. Individual Digits, Positions & Fairness */}
            <section className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xl space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-lg font-bold text-white">Individual digits &amp; positions</h3>
                    <VerdictBadge kind={fairnessSummary.kind}>{fairnessSummary.label}</VerdictBadge>
                  </div>
                  <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                    Which digits (0–9) appeared most or least across all {analysis.digitObservations.toLocaleString('en-SG')} digit slots (4 × {analysis.observations}), and do all {analysis.eligibleDraws.length} eligible draws look uniform across 1st–4th positions?
                  </p>
                </div>
                <button
                  type="button"
                  aria-pressed={showDigitTable}
                  onClick={() => setShowDigitTable(v => !v)}
                  className="self-start sm:self-auto shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-700 bg-slate-950/60 text-slate-300 hover:border-slate-500 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                >
                  {showDigitTable ? 'Hide position & fairness table' : 'Show position & fairness table'}
                </button>
              </div>

              <div className="grid grid-cols-5 sm:grid-cols-10 gap-2 items-end pt-2">
                {digitItems.map(d => {
                  const isSelected = activeSelection?.kind === 'digit' && activeSelection?.key === d.digit;
                  const barHeight = d.occurrences === 0 ? 2 : Math.max(8, Math.round((d.occurrences / maxDigitOcc) * 72));
                  return (
                    <button
                      key={d.digit}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => selectItem({ kind: 'digit', key: d.digit }, 'digits')}
                      title={`Digit ${d.digit}: ${d.occurrences} / ${analysis.digitObservations} (${pct(d.share, 1)})`}
                      className={`flex flex-col items-center justify-end rounded-xl border p-2 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                        isSelected
                          ? 'border-emerald-500 bg-emerald-500/10'
                          : 'border-slate-800 bg-slate-950/50 hover:border-slate-600'
                      }`}
                    >
                      <span className="text-[11px] font-mono text-slate-300 tabular-nums mb-1">{d.occurrences}</span>
                      <div className="w-full max-w-[22px] h-[76px] flex items-end justify-center">
                        <div
                          className="w-full rounded-t"
                          style={{ height: `${barHeight}px`, backgroundColor: BAR_COLOR }}
                        />
                      </div>
                      <span className="text-xs font-mono font-bold text-white mt-1.5">{d.digit}</span>
                    </button>
                  );
                })}
              </div>

              {showDigitTable && (
                <div className="space-y-4 border-t border-slate-800 pt-3">
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs tabular-nums">
                      <thead>
                        <tr className="text-left text-slate-400 border-b border-slate-800">
                          <th className="py-1.5 pr-3 font-semibold">Digit</th>
                          <th className="py-1.5 pr-3 font-semibold text-right">Total (4N)</th>
                          <th className="py-1.5 pr-3 font-semibold text-right">1st pos</th>
                          <th className="py-1.5 pr-3 font-semibold text-right">2nd pos</th>
                          <th className="py-1.5 pr-3 font-semibold text-right">3rd pos</th>
                          <th className="py-1.5 font-semibold text-right">4th pos</th>
                        </tr>
                      </thead>
                      <tbody>
                        {digitItems.map(d => (
                          <tr key={d.digit} className="border-b border-slate-800/50 text-slate-300">
                            <td className="py-1.5 pr-3 font-mono font-bold text-white">{d.digit}</td>
                            <td className="py-1.5 pr-3 text-right font-mono">{d.occurrences} ({pct(d.share, 1)})</td>
                            {d.positionCounts.map((c, idx) => (
                              <td key={idx} className="py-1.5 pr-3 last:pr-0 text-right font-mono">{c}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3 space-y-2">
                    <div className="text-xs font-semibold text-slate-200">
                      Positional uniformity check across all {analysis.eligibleDraws.length} eligible loaded draws (local CSV imports included; Sweep excluded)
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs tabular-nums">
                        <thead>
                          <tr className="text-left text-slate-400 border-b border-slate-800">
                            <th className="py-1 pr-3 font-semibold">Position</th>
                            <th className="py-1 pr-3 font-semibold text-right">Digits counted</th>
                            <th className="py-1 pr-3 font-semibold text-right">χ²</th>
                            <th className="py-1 pr-3 font-semibold text-right">df</th>
                            <th className="py-1 pr-3 font-semibold text-right">p-value</th>
                            <th className="py-1 font-semibold">Verdict</th>
                          </tr>
                        </thead>
                        <tbody>
                          {chi.map(c => (
                            <tr key={c.position} className="border-b border-slate-800/50 text-slate-300">
                              <td className="py-1 pr-3 font-semibold text-white">{POSITION_LABELS[c.position]}</td>
                              <td className="py-1 pr-3 text-right font-mono">{c.digitCount}</td>
                              <td className="py-1 pr-3 text-right font-mono">{c.chi2 === null ? '—' : c.chi2.toFixed(2)}</td>
                              <td className="py-1 pr-3 text-right font-mono">{c.df}</td>
                              <td className="py-1 pr-3 text-right font-mono">
                                {c.p === null ? '—' : c.p >= 0.001 ? c.p.toFixed(4) : c.p.toExponential(2)}
                              </td>
                              <td className="py-1">
                                {c.verdict ? (
                                  <VerdictBadge kind={{ consistent: 'good', watch: 'watch', outlier: 'bad' }[c.verdict]} title="p >= 0.05 consistent · p >= 0.01 watch · p < 0.01 outlier">
                                    {c.verdict}
                                  </VerdictBadge>
                                ) : '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}
            </section>

            {mobileSection === 'digits' && mobileInspector}
          </div>

          <div className="hidden lg:block">
            <div className="sticky top-4 max-h-[calc(100vh-2rem)] overflow-y-auto pr-1">
              <EvidenceInspector
                selection={activeSelection}
                analysis={analysis}
                onSelectExact={(num) => selectItem({ kind: 'exact', key: num }, mobileSection)}
                onSelectFamily={(fk) => selectItem({ kind: 'family', key: fk }, mobileSection)}
                onUseInPlanner={onUseInPlanner}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
