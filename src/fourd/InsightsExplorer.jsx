import React, { useEffect, useMemo, useRef, useState } from 'react';
import { validateReport, verdictCopy, liftCopy } from '../engines/fourd/signalLab.js';
import { NUMBER_SPACE } from '../engines/fourd/constants.js';
import {
  betTradeoffsFor,
  chiSquareByPosition,
  deriveLinkedFocusSummary,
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
const POSITION_SHORT = ['1st', '2nd', '3rd', '4th'];

// Validated dark-mode palette against #0f172a:
// - Graphical marks (>= 3:1 vs #0f172a, all-pairs CVD ΔE >= 9.4): COLOR_PRIMARY, COLOR_ACCENT, COLOR_BASELINE
// - Text-bearing cell fills (>= 4.5:1 vs #ffffff white text AND >= 3:1 vs #0f172a): CELL_PRIMARY (5.48:1), CELL_ACCENT (5.77:1), CELL_BASELINE (5.17:1)
const COLOR_PRIMARY = '#199e70';
const COLOR_ACCENT = '#d95926';
const COLOR_BASELINE = '#3987e5';
const CELL_PRIMARY = '#047857';
const CELL_ACCENT = '#b93815';
const CELL_BASELINE = '#2563eb';
const MAX_VISIBLE_ROWS = 500;
const NO_HIGHLIGHTS = [];

function VerdictBadge({ kind, children, title, compact = false }) {
  const styles = {
    good: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
    watch: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
    bad: 'bg-rose-500/15 text-rose-300 border-rose-500/40',
    neutral: 'bg-slate-500/15 text-slate-200 border-slate-500/40',
  };
  return (
    <span title={title} className={`${compact ? 'text-[12px] px-2 py-0.5 whitespace-nowrap' : 'text-xs px-2.5 py-0.5'} border rounded-full font-semibold ${styles[kind] || styles.neutral}`}>
      {children}
    </span>
  );
}

function FairnessScopePill({ count }) {
  if (!(count > 0)) return null;
  const scope = `Scope: all ${count} eligible non-Sweep draws — ignores the window filter`;
  return (
    <span
      title={scope}
      aria-label={scope}
      className="text-[12px] px-2 py-0.5 whitespace-nowrap rounded-full border border-slate-700 bg-slate-950 text-slate-300 font-semibold"
    >
      All {count} eligible
    </span>
  );
}

function WindowScopePill({ draws, allEligible = false }) {
  if (!(draws > 0)) return null;
  const text = allEligible ? `All ${draws} eligible` : `${draws}-draw window`;
  const scope = allEligible
    ? `Scope: all ${draws} eligible non-Sweep draws (window filter = All eligible)`
    : `Scope: the selected ${draws}-draw window`;
  return (
    <span
      title={scope}
      aria-label={scope}
      className="text-[12px] px-2 py-0.5 whitespace-nowrap rounded-full border border-slate-700 bg-slate-950 text-slate-300 font-semibold"
    >
      {text}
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

// Format a p-value without letting rounding cross the 0.05 / 0.01 verdict
// thresholds: if a 2-decimal (or 4-decimal) display would round across a
// threshold or to 0.00, show extra decimals instead.
function formatPValue(p, digits = 2) {
  if (p === null || p === undefined) return '—';
  if (p < 0.001) return p.toExponential(1);
  const crosses = (v) => (p < 0.05 && v >= 0.05) || (p < 0.01 && v >= 0.01)
    || (p >= 0.05 && v < 0.05) || (p >= 0.01 && v < 0.01);
  const fmt = p.toFixed(digits);
  const rounded = Number(fmt);
  if (rounded !== 0 && !crosses(rounded)) return fmt;
  // First fallback keeps the 4-decimal display; if that still rounds to 0 or
  // across a threshold, keep adding decimals until the printed value agrees.
  for (let d = digits + 2; d <= digits + 8; d += 1) {
    const precise = p.toFixed(d);
    const r = Number(precise);
    if (r !== 0 && !crosses(r)) return precise;
  }
  return p.toExponential(1);
}

function summarizeFairness(chi, drawsCounted, scopeText) {
  const pValues = chi.map(c => c.p).filter(p => p !== null);
  if (drawsCounted === 0 || pValues.length === 0) {
    return { kind: 'neutral', label: 'Withheld (0 eligible draws)', shortLabel: 'Withheld', minP: null };
  }
  const scope = scopeText || `all ${drawsCounted} eligible draws`;
  const verdicts = chi.map(c => c.verdict).filter(Boolean);
  const minP = Math.min(...pValues);
  const pShort = formatPValue(minP, 2).replace(/^0\./, '.');
  if (verdicts.includes('outlier')) {
    return {
      kind: 'bad',
      label: `Outlier position (${scope} · min p = ${formatPValue(minP, 2)})`,
      shortLabel: `Outlier · p=${pShort}`,
      minP,
    };
  }
  if (verdicts.includes('watch')) {
    return {
      kind: 'watch',
      label: `Watch position (${scope} · min p = ${formatPValue(minP, 2)})`,
      shortLabel: `Watch · p=${pShort}`,
      minP,
    };
  }
  return {
    kind: 'good',
    label: `No position flagged (${scope} · min p = ${formatPValue(minP, 2)})`,
    shortLabel: `Consistent · p=${pShort}`,
    minP,
  };
}

// ---------- Mini Visual Illustrations ----------

function ArrangementWaffle({ total, filled, compact = false }) {
  const cols = total >= 12 ? 6 : total >= 6 ? 3 : total;
  const size = compact ? 6 : 8;
  const gap = 2;
  const rows = Math.ceil(total / cols);
  const w = cols * size + (cols - 1) * gap;
  const h = rows * size + (rows - 1) * gap;
  return (
    <svg
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      aria-hidden="true"
      className="shrink-0"
    >
      {Array.from({ length: total }, (_, i) => {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const isFilled = i < filled;
        return (
          <rect
            key={i}
            x={col * (size + gap)}
            y={row * (size + gap)}
            width={size}
            height={size}
            rx={1.5}
            fill={isFilled ? COLOR_PRIMARY : '#1e293b'}
          />
        );
      })}
    </svg>
  );
}

function DrawTimelineStrip({ windowDraws, hitDraws, exactRepeatSet, height = 18 }) {
  const total = windowDraws.length;
  if (total === 0) return null;
  const chronological = [...windowDraws].reverse(); // oldest -> newest
  const hitByDraw = new Map(hitDraws.map(d => [d.drawNo, d]));

  // Bin into <= 36 slots when window is large (100 / all) so marks stay crisp
  const bucketCount = total <= 36 ? total : 30;
  const slots = Array.from({ length: bucketCount }, (_, bIdx) => {
    const start = Math.floor((bIdx * total) / bucketCount);
    const end = Math.max(start + 1, Math.floor(((bIdx + 1) * total) / bucketCount));
    let hits = 0;
    let hasAccent = false;
    const labels = [];
    for (let i = start; i < end; i++) {
      const draw = chronological[i];
      const hit = hitByDraw.get(draw.drawNo);
      if (hit) {
        hits += hit.items.length;
        if (hit.items.length > 1 || hit.items.some(it => exactRepeatSet?.has(it.number))) {
          hasAccent = true;
        }
        labels.push(`#${draw.drawNo} (${draw.date}): ${hit.items.map(it => `${it.number} ${it.tierLabel}`).join(', ')}`);
      }
    }
    return { hits, hasAccent, title: labels.join(' | ') };
  });

  const slotW = 8;
  const gap = 2;
  const width = bucketCount * slotW + (bucketCount - 1) * gap;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="w-full h-5 block"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {slots.map((s, idx) => {
        const x = idx * (slotW + gap);
        if (s.hits === 0) {
          return (
            <rect
              key={idx}
              x={x}
              y={height - 4}
              width={slotW}
              height={4}
              rx={1}
              fill="#1e293b"
            />
          );
        }
        const barH = s.hits > 1 ? height : Math.round(height * 0.78);
        return (
          <rect
            key={idx}
            x={x}
            y={height - barH}
            width={slotW}
            height={barH}
            rx={2}
            fill={s.hasAccent ? COLOR_ACCENT : COLOR_PRIMARY}
          >
            {s.title && <title>{s.title}</title>}
          </rect>
        );
      })}
    </svg>
  );
}

function RollMiniStrip({ matchingNumbers, highlightEnding = null }) {
  const counts = new Map();
  for (const m of matchingNumbers || []) {
    counts.set(m.number[3], m.hits);
  }
  return (
    <div className="grid grid-cols-5 sm:grid-cols-10 gap-1 mt-2" aria-hidden="true">
      {Array.from({ length: 10 }, (_, d) => {
        const key = String(d);
        const hits = counts.get(key) || 0;
        const isTarget = highlightEnding === key;
        return (
          <div
            key={d}
            className={`h-5 rounded flex items-center justify-center font-mono text-xs font-bold ${
              isTarget ? 'ring-2 ring-white ' : ''
            }${
              hits >= 2
                ? 'text-white'
                : hits === 1
                  ? 'text-white'
                  : 'bg-slate-800/80 text-slate-500'
            }`}
            style={hits >= 2 ? { backgroundColor: CELL_ACCENT } : hits === 1 ? { backgroundColor: CELL_PRIMARY } : undefined}
          >
            {d}
          </div>
        );
      })}
    </div>
  );
}

function DigitMiniSparkline({ digitItems, highlightDigits = [] }) {
  if (!digitItems?.length) return null;
  const maxShare = Math.max(...digitItems.map(d => d.share), 0.12);
  const minShare = Math.min(...digitItems.map(d => d.share), 0.08);
  const span = Math.max(0.02, maxShare - minShare);
  const hasHighlight = highlightDigits.length > 0;
  const highlightSet = hasHighlight ? new Set(highlightDigits) : null;
  return (
    <div className="relative flex items-end gap-1 h-6 mt-2" aria-hidden="true">
      <div
        className="absolute inset-x-0 border-t border-slate-600/80 pointer-events-none"
        style={{ bottom: `${Math.round(((0.1 - minShare) / span) * 18 + 4)}px` }}
      />
      {digitItems.map(d => {
        const h = Math.max(4, Math.round(((d.share - minShare) / span) * 18 + 4));
        const above = d.share >= 0.1;
        const active = !hasHighlight || highlightSet.has(d.digit);
        return (
          <div key={d.digit} className={`flex-1 flex flex-col items-center justify-end h-full transition-opacity ${active ? 'opacity-100' : 'opacity-25'}`}>
            <div
              className="w-full rounded-t"
              style={{ height: `${h}px`, backgroundColor: above ? COLOR_PRIMARY : COLOR_ACCENT }}
            />
          </div>
        );
      })}
    </div>
  );
}

function StructureGlyph({ id }) {
  const patterns = {
    '4-distinct': [
      { ch: 'A', bg: '#1e293b', fg: '#e2e8f0' },
      { ch: 'B', bg: '#1e293b', fg: '#e2e8f0' },
      { ch: 'C', bg: '#1e293b', fg: '#e2e8f0' },
      { ch: 'D', bg: '#1e293b', fg: '#e2e8f0' },
    ],
    '1-pair': [
      { ch: 'A', bg: CELL_PRIMARY, fg: '#ffffff' },
      { ch: 'A', bg: CELL_PRIMARY, fg: '#ffffff' },
      { ch: 'B', bg: '#1e293b', fg: '#e2e8f0' },
      { ch: 'C', bg: '#1e293b', fg: '#e2e8f0' },
    ],
    '2-pairs': [
      { ch: 'A', bg: CELL_PRIMARY, fg: '#ffffff' },
      { ch: 'A', bg: CELL_PRIMARY, fg: '#ffffff' },
      { ch: 'B', bg: CELL_BASELINE, fg: '#ffffff' },
      { ch: 'B', bg: CELL_BASELINE, fg: '#ffffff' },
    ],
    triple: [
      { ch: 'A', bg: CELL_PRIMARY, fg: '#ffffff' },
      { ch: 'A', bg: CELL_PRIMARY, fg: '#ffffff' },
      { ch: 'A', bg: CELL_PRIMARY, fg: '#ffffff' },
      { ch: 'B', bg: '#1e293b', fg: '#e2e8f0' },
    ],
    '4-alike': [
      { ch: 'A', bg: CELL_ACCENT, fg: '#ffffff' },
      { ch: 'A', bg: CELL_ACCENT, fg: '#ffffff' },
      { ch: 'A', bg: CELL_ACCENT, fg: '#ffffff' },
      { ch: 'A', bg: CELL_ACCENT, fg: '#ffffff' },
    ],
  };
  const tiles = patterns[id] || patterns['4-distinct'];
  return (
    <div className="inline-flex items-center gap-0.5 shrink-0" aria-hidden="true">
      {tiles.map((t, idx) => (
        <span
          key={idx}
          className="w-5 h-5 rounded text-xs font-mono font-bold flex items-center justify-center"
          style={{ backgroundColor: t.bg, color: t.fg }}
        >
          {t.ch}
        </span>
      ))}
    </div>
  );
}

// ---------- Integrated Empirical Proof Strip ----------

function EmpiricalProofStrip({ chi, drawsCounted, edgeState, open, analysis, sourceLabel, refreshState }) {
  const verdictKind = { 'no-edge': 'good', inconclusive: 'watch', suspicious: 'bad' };
  const reportCheck = edgeState.status === 'loaded' ? validateReport(edgeState.report) : null;
  const validReport = reportCheck?.ok ? edgeState.report : null;

  const edgeSummary = edgeState.status === 'loading'
    ? 'Checking Edge Tester…'
    : edgeState.status === 'missing'
      ? `Edge report unavailable (seed ${FOURD_SEED_DRAWS.length} draws)`
      : !reportCheck?.ok
        ? `Edge report withheld (${reportCheck?.errors?.join('; ')})`
        : validReport.battery.length === 0
          ? `Low-data report: ${validReport.overall.note || verdictCopy(validReport.overall.verdict)}`
          : `Models (${validReport.battery.map(b => `${b.name} ${liftCopy(b.liftPct).replace(' vs uniform baseline', '')}`).join(', ')}): ${validReport.overall.verdict}`;

  return (
    <div id="insights-audit-details" hidden={!open} className={open ? 'grid grid-cols-1 lg:grid-cols-2 gap-3' : 'hidden'}>
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-3.5 space-y-2 text-xs text-slate-300 lg:col-span-2">
            <h3 className="text-sm font-bold text-white">Selected-window stats</h3>
            <p>{analysis.drawsAnalyzed} eligible draws · {analysis.observations.toLocaleString('en-SG')} numbers{analysis.dateRange && ` · #${analysis.dateRange.oldestDrawNo}–#${analysis.dateRange.newestDrawNo}`}</p>
            <p>{analysis.drawsExcludedSweep} Sweep excluded · {analysis.drawsExcludedInvalid} invalid skipped</p>
            <p>Source: {sourceLabel}{refreshState.lastCheckedAt && ` · checked ${refreshState.lastCheckedAt}`}</p>
            {analysis.newestLoaded && <p>Newest loaded: #{analysis.newestLoaded.drawNo} ({analysis.newestLoaded.date}{analysis.newestLoaded.isSweepDay ? ', Sweep' : ''})</p>}
            {analysis.newestEligible && <p>Newest eligible: #{analysis.newestEligible.drawNo} ({analysis.newestEligible.date})</p>}
            <p>Independent draws (past counts never raise odds) · Big 65.9¢ / Small 58.0¢ EV · No ball-set or rotation metadata</p>
          </div>
          <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3.5 space-y-2">
            <div>
              <h3 className="text-sm font-bold text-white">All-eligible positional fairness</h3>
              <p className="text-xs text-slate-300 mt-0.5">
                Scope: all {drawsCounted} validated non-Sweep draws (includes local CSV imports; ignores window filter).
              </p>
            </div>
            {drawsCounted === 0 ? (
              <div className="text-xs text-slate-300">No eligible non-Sweep draws are loaded — fairness verdict withheld.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs tabular-nums">
                  <thead>
                    <tr className="text-left text-slate-300 border-b border-slate-800">
                      <th className="py-1 pr-2 font-semibold">Position</th>
                      <th className="py-1 pr-2 font-semibold text-right">Digits</th>
                      <th className="py-1 pr-2 font-semibold text-right">χ²</th>
                      <th className="py-1 pr-2 font-semibold text-right">p-value</th>
                      <th className="py-1 font-semibold">Verdict</th>
                    </tr>
                  </thead>
                  <tbody>
                    {chi.map(c => (
                      <tr key={c.position} className="border-b border-slate-800/50 text-slate-200">
                        <td className="py-1 pr-2 font-semibold text-white">{POSITION_LABELS[c.position]}</td>
                        <td className="py-1 pr-2 text-right font-mono">{c.digitCount}</td>
                        <td className="py-1 pr-2 text-right font-mono">{c.chi2 === null ? '—' : c.chi2.toFixed(2)}</td>
                        <td className="py-1 pr-2 text-right font-mono">
                          {formatPValue(c.p, 4)}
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

          <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h3 className="text-sm font-bold text-white">Edge Tester (offline CI audit)</h3>
              {validReport && (
                <VerdictBadge kind={verdictKind[validReport.overall.verdict]}>Overall: {validReport.overall.verdict}</VerdictBadge>
              )}
            </div>
            <p className="text-xs text-slate-300">
              Scope: <code className="bg-slate-800 px-1 rounded text-emerald-300">4d_signal_report.json</code> at generation time (ignores window filter &amp; local CSV imports).
            </p>
            {validReport ? (
              <>
                <div className="text-xs text-slate-300">
                  {validReport.drawsAnalyzed} draws · {Number.isSafeInteger(validReport.testSteps) && validReport.testSteps >= 0 ? `${validReport.testSteps} walk-forward steps` : 'walk-forward'} · generated {validReport.generatedAt || 'n/a'}
                </div>
                {validReport.battery.length === 0 ? (
                  <p className="text-xs text-slate-300">{validReport.overall.note || verdictCopy(validReport.overall.verdict)}</p>
                ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs tabular-nums">
                    <thead>
                      <tr className="text-left text-slate-300 border-b border-slate-800">
                        <th className="py-1 pr-2 font-semibold">Model</th>
                        <th className="py-1 pr-2 font-semibold text-right">Log-loss</th>
                        <th className="py-1 pr-2 font-semibold text-right">Lift</th>
                        <th className="py-1 pr-2 font-semibold text-right">FDR q</th>
                        <th className="py-1 font-semibold">Verdict</th>
                      </tr>
                    </thead>
                    <tbody>
                      {validReport.battery.map((b, i) => (
                        <tr key={i} className="border-b border-slate-800/50 text-slate-200">
                          <td className="py-1 pr-2 font-semibold text-white capitalize">{b.name}</td>
                          <td className="py-1 pr-2 text-right font-mono">{Number(b.metric.model).toFixed(4)}</td>
                          <td className="py-1 pr-2 text-right font-mono">{liftCopy(b.liftPct).replace(' vs uniform baseline', '')}</td>
                          <td className="py-1 pr-2 text-right font-mono">{formatPValue(Number(b.fdrQ), 3)}</td>
                          <td className="py-1"><VerdictBadge kind={verdictKind[b.verdict]} title={verdictCopy(b.verdict)}>{b.verdict}</VerdictBadge></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                )}
                <p className="text-[11px] text-slate-400 leading-snug pt-1 border-t border-slate-800/60">
                  {"Lift compares log-loss with the uniform baseline on the 1st-prize number's four digit positions. FDR q tests top-1 hit counts per 1st-prize position against the 10% chance level (one-sided binomial, Benjamini–Hochberg across all 12 model×position tests: 3 models × 4 positions; each model shows its smallest q), which is a different statistic — a model with negative lift can still show q near 1. Verdicts follow the lift: no-edge when lift ≤ 0, inconclusive when lift > 0 and q ≥ 0.05, suspicious when lift > 0 and q < 0.05."}</p>
              </>
            ) : (
              <div className="text-xs text-slate-300">{edgeSummary}</div>
            )}
          </div>
    </div>
  );
}

// ---------- Compact Bet-Type Tradeoff Matrix ----------

function BetTradeoffTable({ tradeoffs }) {
  if (!tradeoffs) return null;
  const rows = [
    { label: 'Ordinary', data: tradeoffs.ordinary },
    { label: 'System', data: tradeoffs.system },
    { label: 'iBet', data: tradeoffs.ibet },
    { label: '4D Roll', data: tradeoffs.roll },
  ];
  return (
    <div className="space-y-1.5">
      <div className="overflow-x-auto">
        <table className="w-full text-xs tabular-nums">
          <thead>
            <tr className="text-left text-slate-300 border-b border-slate-800">
              <th className="py-1 pr-2 font-semibold">Bet</th>
              <th className="py-1 pr-2 font-semibold text-right">Cost/$1</th>
              <th className="py-1 pr-2 font-semibold text-right">Covers</th>
              <th className="py-1 pr-2 font-semibold text-right">Big 1st</th>
              <th className="py-1 pr-2 font-semibold text-right">Small 1st</th>
              <th className="py-1 font-semibold">Tradeoff</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.label} className="border-b border-slate-800/50 last:border-0 text-slate-200">
                <td className="py-1.5 pr-2 font-bold text-white whitespace-nowrap">{r.label}</td>
                <td className="py-1.5 pr-2 text-right font-mono whitespace-nowrap">
                  {r.data.offered ? `$${r.data.costPerDollar}` : '—'}
                </td>
                <td className="py-1.5 pr-2 text-right font-mono whitespace-nowrap">
                  {r.data.offered ? `${r.data.coveredCount}` : '—'}
                </td>
                <td className="py-1.5 pr-2 text-right font-mono whitespace-nowrap">
                  {r.data.offered && r.data.bigFirst != null ? `$${r.data.bigFirst.toLocaleString('en-SG')}` : '—'}
                </td>
                <td className="py-1.5 pr-2 text-right font-mono whitespace-nowrap">
                  {r.data.offered && r.data.smallFirst != null ? `$${r.data.smallFirst.toLocaleString('en-SG')}` : '—'}
                </td>
                <td className={`py-1.5 ${r.data.offered ? 'text-slate-300' : 'text-amber-300 font-medium'}`}>
                  {r.data.shortNote}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-slate-300">
        EV per $1 is 65.9¢ Big / 58.0¢ Small for Ordinary, System &amp; Roll (the published iBet table rounds each cell, so per-$1 EV stays within ±0.5¢).
      </p>
    </div>
  );
}

function BetTradeoffsBlock({ sampleNumber }) {
  const tradeoffs = useMemo(() => betTradeoffsFor(sampleNumber), [sampleNumber]);
  if (!tradeoffs) return null;
  return (
    <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3.5 space-y-2">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="text-xs font-bold text-white">
          Bet tradeoffs for <span className="font-mono text-emerald-300">{tradeoffs.number}</span>
        </span>
        <span className="text-xs font-medium text-slate-300">
          {tradeoffs.structure.label} · {tradeoffs.permCount} perm{tradeoffs.permCount === 1 ? '' : 's'}
        </span>
      </div>
      <BetTradeoffTable tradeoffs={tradeoffs} />
    </div>
  );
}

function MatchingNumbersChips({ numbers, onSelectExact, emptyText }) {
  if (!numbers || numbers.length === 0) {
    return <p className="text-xs text-slate-300">{emptyText}</p>;
  }
  return (
    <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto pr-1">
      {numbers.slice(0, 36).map(item => (
        <button
          key={item.number}
          type="button"
          onClick={() => onSelectExact(item.number)}
          className="px-2.5 py-1 rounded-lg border border-slate-700 bg-slate-900 hover:border-emerald-500 text-xs font-mono font-semibold text-slate-100 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
        >
          {item.number} <span className="text-emerald-300">({item.hits}×)</span>
        </button>
      ))}
      {numbers.length > 36 && (
        <span className="text-xs text-slate-300 self-center">+{numbers.length - 36} more</span>
      )}
    </div>
  );
}

function DrawEvidenceList({ draws, onSelectExact, maxHeightClass = 'max-h-52' }) {
  if (!draws || draws.length === 0) return null;
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-bold text-white">Dated draw evidence</span>
        <span className="text-xs text-slate-300 tabular-nums">{draws.length} distinct draw{draws.length === 1 ? '' : 's'}</span>
      </div>
      <div className={`${maxHeightClass} overflow-y-auto space-y-1.5 pr-1`}>
        {draws.map(d => (
          <div key={d.drawNo} className="bg-slate-950/60 border border-slate-800/80 rounded-lg px-3 py-2 flex items-center justify-between gap-2 flex-wrap text-xs">
            <div className="tabular-nums">
              <span className="font-bold text-white">#{d.drawNo}</span>{' '}
              <span className="text-slate-300">{d.date}</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {d.items.map((it, idx) => (
                onSelectExact ? (
                  <button
                    key={`${it.number}-${it.tier}-${idx}`}
                    type="button"
                    onClick={() => onSelectExact(it.number)}
                    className="font-mono bg-slate-900 hover:border-emerald-500 border border-slate-700 text-slate-100 px-2 py-0.5 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                  >
                    {it.number} · {it.tierLabel}
                  </button>
                ) : (
                  <span key={`${it.number}-${it.tier}-${idx}`} className="font-mono bg-slate-900 border border-slate-700 text-slate-100 px-2 py-0.5 rounded">
                    {it.number} · {it.tierLabel}
                  </span>
                )
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------- Evidence Inspector ----------

function EvidenceInspector({
  selection,
  analysis,
  exactContext,
  onSelectExact,
  onSelectFamily,
  onSelectRoll,
  onSelectDigit,
  onSelectDigitPos,
  onSelectPair,
  onResetFocus,
  onUseInPlanner,
  inline = false,
}) {
  const cardClass = inline
    ? 'p-3 space-y-3'
    : 'bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl space-y-4';

  if (!analysis || analysis.drawsAnalyzed === 0) {
    return (
      <div className={inline ? 'p-3' : 'bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl'}>
        <h3 className="text-base font-bold text-white">Evidence inspector</h3>
        <p className="text-xs text-slate-300 mt-2 leading-relaxed">
          No eligible non-Sweep draws are available in this dataset.
        </p>
      </div>
    );
  }

  const resetButton = onResetFocus ? (
    <button
      type="button"
      onClick={onResetFocus}
      className="text-xs font-semibold text-slate-300 hover:text-white border border-slate-700 hover:border-slate-500 rounded-lg px-2 py-0.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
    >
      {inline ? 'Close' : 'Reset focus'}
    </button>
  ) : null;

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
      <div className={cardClass}>
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-300 font-semibold">4D Roll anchor (4th digit rolls)</span>
              {resetButton}
            </div>
            <h3 className="text-3xl font-extrabold text-white font-mono tracking-tight mt-0.5">{rollKey}</h3>
            <div className="text-xs text-slate-200 mt-1">
              Covers {prefix}0–{prefix}9 (10 numbers · 0.1% of space)
            </div>
          </div>
          <div className="text-right tabular-nums">
            <div className="text-xl font-extrabold text-emerald-300 font-mono">
              {hits} / {analysis.observations}
            </div>
            <div className="text-xs font-medium text-slate-300">
              {pct(rate)} · {drawCount} draw{drawCount === 1 ? '' : 's'} · exp {expected.toFixed(2)}
            </div>
          </div>
        </div>

        {!inline && onUseInPlanner && (
          <button
            type="button"
            onClick={() => onUseInPlanner(sampleNum, { betType: 'roll' })}
            className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-lg shadow-emerald-900/30 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            Use {sampleNum} in Planner (4D Roll covers {prefix}0–{prefix}9)
          </button>
        )}

        <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-xs font-bold text-white">All 10 numbers in {rollKey}</span>
            <span className="text-xs font-medium text-slate-300 tabular-nums">
              {rec ? rec.distinctEndingsSeen : 0} of 10 endings seen
            </span>
          </div>
          <div className="grid grid-cols-5 gap-2">
            {Array.from({ length: 10 }, (_, d) => {
              const num = `${prefix}${d}`;
              const hit = observedByNum[num];
              return (
                <button
                  key={num}
                  type="button"
                  onClick={() => onSelectExact(num)}
                  className={`rounded-lg border px-2 py-2 text-center font-mono transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                    hit
                      ? 'border-emerald-500/70 bg-emerald-500/15 text-white hover:border-emerald-400'
                      : 'border-slate-700/80 bg-slate-900/80 text-slate-200 hover:border-slate-500 hover:text-white'
                  }`}
                >
                  <div className="text-sm font-bold tracking-wide">{num}</div>
                  <div className={`text-xs font-semibold tabular-nums mt-0.5 ${hit ? 'text-emerald-300' : 'text-slate-400'}`}>
                    {hit ? `${hit.hits}×` : '0×'}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <DrawEvidenceList draws={draws} onSelectExact={onSelectExact} />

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
        <div className={cardClass}>
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-300 font-semibold">Number structure class</span>
                {resetButton}
              </div>
              <div className="flex items-center gap-2.5 mt-1">
                <StructureGlyph id={structRec.id} />
                <h3 className="text-2xl font-extrabold text-white tracking-tight">{structRec.label}</h3>
              </div>
              <div className="text-xs text-slate-200 mt-1">
                {structRec.permCount} arrangement{structRec.permCount === 1 ? '' : 's'} · {structRec.spaceCount.toLocaleString('en-SG')} of 10,000 ({pct(structRec.spaceShare, 1)})
              </div>
            </div>
            <div className="text-right tabular-nums">
              <div className="text-xl font-extrabold text-emerald-300 font-mono">
                {structRec.hits} / {analysis.observations}
              </div>
              <div className="text-xs font-medium text-slate-300">
                {pct(structRec.share, 1)} · exp {structRec.expectedInWindow.toFixed(1)}
              </div>
            </div>
          </div>

          <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-white">Observed winning numbers ({structRec.label})</span>
              <span className="text-xs text-slate-300 tabular-nums">{structRec.matchingNumbers.length} distinct</span>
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
        <div className={cardClass}>
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-300 font-semibold">Individual digit drill-down</span>
                {resetButton}
              </div>
              <h3 className="text-3xl font-extrabold text-white font-mono tracking-tight mt-0.5">Digit {digitRec.digit}</h3>
              <div className="text-xs text-slate-200 mt-1 tabular-nums">
                In {digitRec.numbersContaining} / {analysis.observations} winning numbers ({pct(digitRec.numberRate, 1)})
              </div>
            </div>
            <div className="text-right tabular-nums">
              <div className="text-xl font-extrabold text-emerald-300 font-mono">
                {digitRec.occurrences} / {analysis.digitObservations}
              </div>
              <div className="text-xs font-medium text-slate-300">
                {pct(digitRec.share, 1)} of digit slots (10.0% exp)
              </div>
            </div>
          </div>

          <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs font-bold text-white">Positional breakdown (each out of {analysis.observations})</span>
              <span className="text-xs text-slate-400">Click a position to filter</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 tabular-nums">
              {digitRec.positionCounts.map((cnt, pos) => (
                <button
                  key={pos}
                  type="button"
                  onClick={() => onSelectDigitPos?.(pos, digitRec.digit)}
                  className="text-left bg-slate-900 border border-slate-800 hover:border-emerald-500 rounded-lg p-2.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                >
                  <div className="text-xs font-medium text-slate-300">{POSITION_LABELS[pos]}</div>
                  <div className="text-base font-extrabold text-white font-mono mt-0.5">{cnt}</div>
                  <div className="text-xs font-medium text-slate-300">{pct(digitRec.positionShares[pos], 1)}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-white">Winning numbers containing {digitRec.digit}</span>
              <span className="text-xs text-slate-300 tabular-nums">{digitRec.matchingNumbers.length} distinct</span>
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

  if (selection?.kind === 'digitPos') {
    const posMatch = /^([0-3]):([0-9])$/.exec(String(selection.key || ''));
    const pos = posMatch ? Number(posMatch[1]) : -1;
    const digit = posMatch ? posMatch[2] : null;
    const digitRec = digit !== null ? analysis.digits?.items?.[Number(digit)] : null;
    if (digitRec && pos >= 0) {
      const pattern = [0, 1, 2, 3].map(i => (i === pos ? digit : '_')).join('');
      const hits = digitRec.positionCounts[pos];
      const share = digitRec.positionShares[pos];
      const expected = analysis.observations * 0.1;
      const expectedLabel = Number.isInteger(expected) ? String(expected) : expected.toFixed(1);
      const devPp = (share - 0.1) * 100;
      const matchingNumbers = analysis.exactNumbers.filter(e => e.number[pos] === digit);
      return (
        <div className={cardClass}>
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-300 font-semibold">Positional digit drill-down</span>
                {resetButton}
              </div>
              <div className="flex items-center gap-2.5 mt-0.5 flex-wrap">
                <h3 className="text-3xl font-extrabold text-white font-mono tracking-tight">
                  {POSITION_SHORT[pos]} digit {digit}
                </h3>
                <span className="text-sm font-mono font-bold px-2 py-0.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 text-emerald-200">
                  {pattern}
                </span>
              </div>
              <div className="text-xs text-slate-200 mt-1 tabular-nums">
                Expected 10.0% ({expectedLabel} / {analysis.observations}) ·{' '}
                <span className={devPp >= 0 ? 'text-emerald-300 font-semibold' : 'text-amber-300 font-semibold'}>
                  {devPp >= 0 ? '+' : ''}{devPp.toFixed(1)}pp
                </span>
              </div>
            </div>
            <div className="text-right tabular-nums">
              <div className="text-xl font-extrabold text-emerald-300 font-mono">
                {hits} / {analysis.observations}
              </div>
              <div className="text-xs font-medium text-slate-300">
                {pct(share, 1)} in {POSITION_SHORT[pos]} pos
              </div>
            </div>
          </div>

          <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs font-bold text-white">Switch position for Digit {digit}</span>
              <button
                type="button"
                onClick={() => onSelectDigit?.(digit)}
                className="text-xs font-semibold text-emerald-300 hover:text-emerald-200 underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded"
              >
                All positions for Digit {digit}
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 tabular-nums">
              {digitRec.positionCounts.map((cnt, pIdx) => {
                const activePos = pIdx === pos;
                return (
                  <button
                    key={pIdx}
                    type="button"
                    aria-pressed={activePos}
                    onClick={() => onSelectDigitPos?.(pIdx, digit)}
                    className={`text-left rounded-lg p-2.5 border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                      activePos
                        ? 'border-emerald-500 bg-emerald-500/15'
                        : 'bg-slate-900 border-slate-800 hover:border-emerald-500/60'
                    }`}
                  >
                    <div className="text-xs font-medium text-slate-300">{POSITION_LABELS[pIdx]}</div>
                    <div className="text-base font-extrabold text-white font-mono mt-0.5">{cnt}</div>
                    <div className="text-xs font-medium text-slate-300">{pct(digitRec.positionShares[pIdx], 1)}</div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-white">Winning numbers matching {pattern}</span>
              <span className="text-xs text-slate-300 tabular-nums">{matchingNumbers.length} distinct</span>
            </div>
            <MatchingNumbersChips
              numbers={matchingNumbers}
              onSelectExact={onSelectExact}
              emptyText={`No winning numbers had ${digit} in the ${POSITION_LABELS[pos]} across these ${analysis.drawsAnalyzed} eligible draws.`}
            />
          </div>
        </div>
      );
    }
  }

  if (selection?.kind === 'pair' && analysis.byPair?.[selection.key]) {
    const pairRec = analysis.byPair[selection.key];
    const sampleNum = pairRec.matchingNumbers[0]?.number || `${pairRec.pair}00`;
    return (
      <div className={cardClass}>
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-300 font-semibold">Unordered digit pair</span>
              {resetButton}
            </div>
            <h3 className="text-3xl font-extrabold text-white font-mono tracking-tight mt-0.5">Pair {pairRec.pair}</h3>
            <div className="text-xs text-slate-200 mt-1">
              {pairRec.isDouble ? 'Double-digit pair (5.23% baseline)' : 'Mixed-digit pair (9.74% baseline)'}
            </div>
          </div>
          <div className="text-right tabular-nums">
            <div className="text-xl font-extrabold text-emerald-300 font-mono">
              {pairRec.hits} / {analysis.observations}
            </div>
            <div className="text-xs font-medium text-slate-300">
              {pct(pairRec.rate, 1)} · {pairRec.drawCount} draw{pairRec.drawCount === 1 ? '' : 's'}
            </div>
          </div>
        </div>

        <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-white">Winning numbers containing pair {pairRec.pair}</span>
            <span className="text-xs text-slate-300 tabular-nums">{pairRec.matchingNumbers.length} distinct</span>
          </div>
          <MatchingNumbersChips
            numbers={pairRec.matchingNumbers}
            onSelectExact={onSelectExact}
            emptyText={`Pair ${pairRec.pair} did not appear in these ${analysis.drawsAnalyzed} eligible draws.`}
          />
        </div>

        <BetTradeoffsBlock sampleNumber={sampleNum} />
      </div>
    );
  }

  if (selection?.kind === 'exact' && isValidFourDigit(selection.key)) {
    const ctx = exactContext || numberContextFromAnalysis(selection.key, analysis);
    const family = analysis.byFamily?.[ctx.familyKey] || null;
    const rollKey = `${ctx.number.slice(0, 3)}_`;
    return (
      <div className={cardClass}>
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-300 font-semibold">Exact four-digit number</span>
              {resetButton}
            </div>
            <h3 className="text-3xl font-extrabold text-white font-mono tracking-tight mt-0.5">Number {ctx.number}</h3>
            <div className="text-xs text-slate-200 mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1">
              <span>{ctx.structure.label} · {ctx.permCount} arrangement{ctx.permCount === 1 ? '' : 's'}</span>
              {family ? (
                <button
                  type="button"
                  onClick={() => onSelectFamily(family.familyKey)}
                  className="text-emerald-300 hover:text-emerald-200 font-semibold underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded"
                >
                  Family {family.familyKey}
                </button>
              ) : (
                <span>· family <span className="font-mono">{ctx.familyKey}</span></span>
              )}
              {onSelectRoll && (
                <button
                  type="button"
                  onClick={() => onSelectRoll(rollKey)}
                  className="text-emerald-300 hover:text-emerald-200 font-semibold underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded"
                >
                  Roll {rollKey}
                </button>
              )}
            </div>
          </div>
          <div className="text-right tabular-nums">
            <div className="text-xl font-extrabold text-emerald-300 font-mono">
              {ctx.exactHits} / {ctx.observations}
            </div>
            <div className="text-xs font-medium text-slate-300">
              {ctx.exactHits === 0
                ? 'Not observed in this window'
                : `${pct(ctx.exactRate)} · ${ctx.exactDrawCount} draw${ctx.exactDrawCount === 1 ? '' : 's'}`}
            </div>
          </div>
        </div>

        {!inline && onUseInPlanner && (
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

        <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3.5 space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-xs font-bold text-white">
              Family {ctx.familyKey} coverage
            </span>
            <span className="text-xs text-slate-300 tabular-nums flex items-center gap-2">
              <ArrangementWaffle total={ctx.permCount} filled={ctx.observedArrangements.length} compact />
              {ctx.observedArrangements.length} / {ctx.permCount} seen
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
                        : 'border-slate-700 bg-slate-900 text-slate-100 hover:border-slate-500'
                    }`}
                  >
                    {arr.number} <span className="text-emerald-300">({arr.hits}×)</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-slate-300">No arrangements of family {ctx.familyKey} appeared in these {ctx.drawsAnalyzed} eligible draws.</p>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3 space-y-1.5">
            <div className="text-xs font-bold text-white">Digits in {ctx.number}</div>
            {ctx.digits.map(d => (
              <button
                key={d.digit}
                type="button"
                onClick={() => onSelectDigit?.(d.digit)}
                className="w-full flex items-center justify-between text-xs tabular-nums rounded px-1.5 py-0.5 hover:bg-slate-900 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                <span className="font-mono font-bold text-emerald-300">Digit {d.digit}</span>
                <span className="font-mono text-slate-200">{d.occurrences} ({pct(d.share, 1)})</span>
              </button>
            ))}
          </div>
          <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3 space-y-1.5">
            <div className="text-xs font-bold text-white">Pairs in {ctx.number}</div>
            {ctx.pairs.map(p => (
              <button
                key={p.pair}
                type="button"
                onClick={() => onSelectPair?.(p.pair)}
                className="w-full flex items-center justify-between text-xs tabular-nums rounded px-1.5 py-0.5 hover:bg-slate-900 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                <span className="font-mono font-bold text-emerald-300">{p.pair}</span>
                <span className="font-mono text-slate-200">{p.hits} / {ctx.observations} ({pct(p.rate, 1)})</span>
              </button>
            ))}
          </div>
        </div>

        <DrawEvidenceList draws={ctx.exactDraws} maxHeightClass="max-h-48" />

        <BetTradeoffsBlock sampleNumber={ctx.number} />
      </div>
    );
  }

  const family = selection?.kind === 'family' ? analysis.byFamily[selection.key] : null;
  if (!family) {
    const topExact = analysis.exactNumbers[0] || null;
    const topFamily = analysis.families[0] || null;
    const topRoll = analysis.rollAnchors[0] || null;
    const topDigit = analysis.digits?.mostObserved?.[0] || null;
    return (
      <div className={cardClass}>
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <div className="text-xs text-slate-300 font-semibold">Window overview</div>
            <h3 className="text-2xl font-extrabold text-white tracking-tight mt-0.5">
              {analysis.drawsAnalyzed} eligible draws
            </h3>
            <p className="text-xs text-slate-300 mt-1">
              Click any card, row, cell, or bar to lock all 4 cards and visuals onto that focus.
            </p>
          </div>
          <div className="text-right tabular-nums">
            <div className="text-xl font-extrabold text-emerald-300 font-mono">
              {analysis.observations.toLocaleString('en-SG')}
            </div>
            <div className="text-xs font-medium text-slate-300">winning numbers</div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {topExact && (
            <button
              type="button"
              onClick={() => onSelectExact(topExact.number)}
              className="text-left bg-slate-950/60 border border-slate-800 hover:border-emerald-500 rounded-xl p-3 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              <div className="text-xs text-slate-300">Top exact</div>
              <div className="text-lg font-extrabold font-mono text-white mt-0.5">{topExact.number}</div>
              <div className="text-xs text-emerald-300 tabular-nums">{topExact.hits} / {analysis.observations}</div>
            </button>
          )}
          {topFamily && (
            <button
              type="button"
              onClick={() => onSelectFamily(topFamily.familyKey)}
              className="text-left bg-slate-950/60 border border-slate-800 hover:border-emerald-500 rounded-xl p-3 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              <div className="text-xs text-slate-300">Most active family</div>
              <div className="text-lg font-extrabold font-mono text-white mt-0.5">{topFamily.familyKey}</div>
              <div className="text-xs text-emerald-300 tabular-nums">{topFamily.hits} hits · {topFamily.drawCount} draws</div>
            </button>
          )}
          {topRoll && onSelectRoll && (
            <button
              type="button"
              onClick={() => onSelectRoll(topRoll.rollKey)}
              className="text-left bg-slate-950/60 border border-slate-800 hover:border-emerald-500 rounded-xl p-3 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              <div className="text-xs text-slate-300">Top 4D Roll</div>
              <div className="text-lg font-extrabold font-mono text-white mt-0.5">{topRoll.rollKey}</div>
              <div className="text-xs text-emerald-300 tabular-nums">{topRoll.distinctEndingsSeen}/10 endings</div>
            </button>
          )}
          {topDigit && onSelectDigit && (
            <button
              type="button"
              onClick={() => onSelectDigit(topDigit.digit)}
              className="text-left bg-slate-950/60 border border-slate-800 hover:border-emerald-500 rounded-xl p-3 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              <div className="text-xs text-slate-300">Most frequent digit</div>
              <div className="text-lg font-extrabold font-mono text-white mt-0.5">Digit {topDigit.digit}</div>
              <div className="text-xs text-emerald-300 tabular-nums">{pct(topDigit.share, 1)} (10% exp)</div>
            </button>
          )}
        </div>

        {topExact && onUseInPlanner && (
          <button
            type="button"
            onClick={() => onUseInPlanner(topExact.number)}
            className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-lg shadow-emerald-900/30 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            Use {topExact.number} in Planner
          </button>
        )}

        {topExact && <BetTradeoffsBlock sampleNumber={topExact.number} />}
      </div>
    );
  }

  const tradeoffSample = family.observedArrangements[0]?.number || family.familyKey;
  const unseenCount = Math.max(0, family.permCount - family.distinctArrangementsSeen);

  return (
    <div className={cardClass}>
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-300 font-semibold">Permutation family (sorted digits)</span>
            {resetButton}
          </div>
          <h3 className="text-3xl font-extrabold text-white font-mono tracking-tight mt-0.5">Family {family.familyKey}</h3>
          <div className="text-xs text-slate-200 mt-1">
            {family.structureLabel} · {family.permCount} arrangement{family.permCount === 1 ? '' : 's'}
          </div>
        </div>
        <div className="text-right tabular-nums">
          <div className="text-xl font-extrabold text-emerald-300 font-mono">
            {family.hits} / {analysis.observations}
          </div>
          <div className="text-xs font-medium text-slate-300">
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

      <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="text-xs font-bold text-white">
            Arrangement coverage ({family.distinctArrangementsSeen} of {family.permCount} seen)
          </span>
          <ArrangementWaffle total={family.permCount} filled={family.distinctArrangementsSeen} />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {family.observedArrangements.map(arr => (
            <button
              key={arr.number}
              type="button"
              onClick={() => onSelectExact(arr.number)}
              className="px-2.5 py-1 rounded-lg border border-slate-700 bg-slate-900 hover:border-emerald-500 text-xs font-mono font-semibold text-slate-100 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              {arr.number} <span className="text-emerald-300">({arr.hits}×)</span>
            </button>
          ))}
          {unseenCount > 0 && (
            <span className="px-2.5 py-1 rounded-lg border border-dashed border-slate-700 text-xs font-mono text-slate-400">
              +{unseenCount} unseen
            </span>
          )}
        </div>
        <p className="text-xs text-slate-300">
          Sorted family ID only — click an exact arrangement above to inspect or send to Planner.
        </p>
      </div>

      <DrawEvidenceList draws={family.draws} onSelectExact={onSelectExact} />

      <BetTradeoffsBlock sampleNumber={tradeoffSample} />
    </div>
  );
}

function betFitPillsForStructure(permCount) {
  if (permCount === 1) {
    return [
      { label: 'Ord', ok: true },
      { label: 'Roll', ok: true },
      { label: 'Sys/iBet: Rule 2.5', ok: false },
    ];
  }
  return [
    { label: 'iBet', ok: true },
    { label: `Sys ${permCount}`, ok: true },
    { label: 'Ord', ok: true },
    { label: 'Roll', ok: true },
  ];
}

// ---------- Main Explorer ----------

export default function InsightsExplorer({
  analysis,
  insightsWindow,
  onWindowChange,
  sourceLabel = 'Seed snapshot',
  refreshState = { status: 'idle', lastCheckedAt: null, message: null },
  onRefresh,
  onUseInPlanner,
  initialLens = 'recurrence',
}) {
  const [activeLens, setActiveLens] = useState(initialLens); // 'recurrence' | 'roll' | 'structures' | 'digits' | 'all'
  const [lastSingleLens, setLastSingleLens] = useState(initialLens === 'all' ? 'recurrence' : initialLens);
  const [comboMode, setComboMode] = useState('families'); // 'families' | 'changed' | 'exactRepeats' | 'exact'
  const [query, setQuery] = useState('');
  const [rowLimit, setRowLimit] = useState(8);
  const [rollQuery, setRollQuery] = useState('');
  const [rollLimit, setRollLimit] = useState(8);
  const [selection, setSelection] = useState(null); // { kind, key } | null (Window overview)
  const [filterToFocus, setFilterToFocus] = useState(false);
  const [mobileSection, setMobileSection] = useState('combos'); // 'combos' | 'roll' | 'structures' | 'digits'
  const [hoveredKey, setHoveredKey] = useState(null);
  const [auditOpen, setAuditOpen] = useState(false);
  const [heatmapMode, setHeatmapMode] = useState('count'); // 'count' | 'pp' | 'pct'
  const [scrolledPastKpis, setScrolledPastKpis] = useState(false);
  const kpiRef = useRef(null);

  useEffect(() => {
    const el = kpiRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(
      ([entry]) => {
        setScrolledPastKpis(!entry.isIntersecting && entry.boundingClientRect.top < 80);
      },
      { threshold: 0, rootMargin: '-64px 0px 0px 0px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const edgeState = useEdgeReport();
  const eligChi = useMemo(
    () => chiSquareByPosition(analysis?.eligibleDraws || [], { excludeSweep: true }),
    [analysis?.eligibleDraws],
  );
  const windowChi = useMemo(
    () => chiSquareByPosition(analysis?.windowDraws || [], { excludeSweep: true }),
    [analysis?.windowDraws],
  );
  const fairnessDrawsCounted = analysis?.eligibleDraws?.length || 0;
  const windowDrawsCounted = analysis?.drawsAnalyzed || 0;
  const windowIsAll = insightsWindow === 'all';
  const windowScopeLabel = windowIsAll ? `All ${windowDrawsCounted} eligible` : `${windowDrawsCounted}-draw window`;
  const fairnessSummary = summarizeFairness(eligChi, fairnessDrawsCounted);
  const windowFairnessSummary = summarizeFairness(
    windowChi,
    windowDrawsCounted,
    windowIsAll ? `all ${windowDrawsCounted} eligible draws` : `selected ${windowDrawsCounted}-draw window`,
  );

  const cleanQuery = query.replace(/\D/g, '').slice(0, 4);
  const cleanRollQuery = rollQuery.replace(/\D/g, '').slice(0, 3);
  const isExactListMode = comboMode === 'exact' || comboMode === 'exactRepeats';

  const exactRepeatSet = useMemo(
    () => new Set((analysis?.repeats?.exactRepeats || []).map(e => e.number)),
    [analysis?.repeats?.exactRepeats],
  );

  // Keep selection valid across window/mode changes; null represents Window Overview.
  const activeSelection = useMemo(() => {
    if (!analysis || analysis.drawsAnalyzed === 0 || !selection) return null;
    if (selection.kind === 'exact' && isValidFourDigit(selection.key)) return selection;
    if (selection.kind === 'rollAnchor' && /^\d{3}_$/.test(String(selection.key))) return selection;
    if (selection.kind === 'family' && analysis.byFamily[selection.key]) return selection;
    if (selection.kind === 'structure' && analysis.structures.some(s => s.id === selection.key)) return selection;
    if (selection.kind === 'digit' && analysis.digits?.items?.[Number(selection.key)]) return selection;
    if (selection.kind === 'digitPos') {
      const m = /^([0-3]):([0-9])$/.exec(String(selection.key || ''));
      if (m && analysis.digits?.items?.[Number(m[2])]) return selection;
    }
    if (selection.kind === 'pair' && analysis.byPair?.[selection.key]) return selection;
    return null;
  }, [analysis, selection]);

  const linkedFocus = useMemo(
    () => deriveLinkedFocusSummary(activeSelection, analysis),
    [activeSelection, analysis],
  );

  useEffect(() => {
    if (!activeSelection && filterToFocus) {
      setFilterToFocus(false);
    }
  }, [activeSelection, filterToFocus]);

  const exactContext = useMemo(() => {
    if (!analysis || activeSelection?.kind !== 'exact' || !isValidFourDigit(activeSelection.key)) return null;
    return numberContextFromAnalysis(activeSelection.key, analysis);
  }, [analysis, activeSelection]);

  const listItems = useMemo(() => {
    if (!analysis || analysis.drawsAnalyzed === 0) return [];
    if (isExactListMode) {
      let base = comboMode === 'exactRepeats' ? analysis.repeats.exactRepeats : analysis.exactNumbers;
      if (filterToFocus && linkedFocus?.isFocused && linkedFocus.matchingNumbersSet) {
        base = base.filter(e => linkedFocus.matchingNumbersSet.has(e.number));
        if (base.length === 0 && linkedFocus.focusKind === 'exact' && linkedFocus.exact && comboMode === 'exact') {
          base = [linkedFocus.exact];
        }
      }
      if (!cleanQuery) return base;
      return base.filter(e => e.number.includes(cleanQuery) || e.familyKey.includes(cleanQuery));
    }
    let base = comboMode === 'changed' ? analysis.repeats.changedOrderRepeats : analysis.families;
    if (filterToFocus && linkedFocus?.isFocused && linkedFocus.matchingFamiliesSet) {
      base = base.filter(f => linkedFocus.matchingFamiliesSet.has(f.familyKey));
      if (base.length === 0 && linkedFocus.family && comboMode === 'families') {
        base = [linkedFocus.family];
      }
    }
    if (!cleanQuery) return base;
    const sortedQ = cleanQuery.split('').sort().join('');
    return base.filter(f =>
      f.familyKey.includes(cleanQuery)
      || (cleanQuery.length === 4 && f.familyKey === sortedQ)
      || f.observedArrangements.some(a => a.number.includes(cleanQuery)),
    );
  }, [analysis, comboMode, isExactListMode, cleanQuery, filterToFocus, linkedFocus]);

  const filteredRolls = useMemo(() => {
    if (!analysis?.rollAnchors) return [];
    let base = analysis.rollAnchors;
    if (filterToFocus && linkedFocus?.isFocused && linkedFocus.matchingPrefixesSet) {
      base = base.filter(r => linkedFocus.matchingPrefixesSet.has(r.rollKey));
      if (base.length === 0 && linkedFocus.roll) {
        base = [linkedFocus.roll];
      }
    } else if (linkedFocus?.isFocused && linkedFocus.roll && !cleanRollQuery) {
      // Pin the focused prefix at the top so switching to 4D Roll always surfaces it immediately.
      const rest = base.filter(r => r.rollKey !== linkedFocus.roll.rollKey);
      base = [linkedFocus.roll, ...rest];
    }
    if (!cleanRollQuery) return base;
    return base.filter(r => r.prefix.includes(cleanRollQuery));
  }, [analysis, cleanRollQuery, filterToFocus, linkedFocus]);

  const switchLens = (lensId) => {
    if (lensId !== 'all') setLastSingleLens(lensId);
    setActiveLens(lensId);
    const sectionByLens = {
      recurrence: 'combos',
      roll: 'roll',
      structures: 'structures',
      digits: 'digits',
    };
    if (sectionByLens[lensId]) {
      setMobileSection(sectionByLens[lensId]);
    }
  };

  const selectItem = (nextSelection, section, targetLens) => {
    setSelection(nextSelection);
    if (!nextSelection) setFilterToFocus(false);
    if (section) setMobileSection(section);
    if (targetLens && activeLens !== 'all' && activeLens !== targetLens) {
      setLastSingleLens(targetLens);
      setActiveLens(targetLens);
    }
  };

  const resetFocus = () => {
    setSelection(null);
    setFilterToFocus(false);
  };

  const switchComboMode = (nextMode) => {
    setComboMode(nextMode);
    setRowLimit(8);
  };

  const handleHeroCardClick = (cardLens, fallbackSelection) => {
    if (!fallbackSelection) return;
    selectItem(fallbackSelection, cardLens === 'recurrence' ? 'combos' : cardLens, cardLens);
  };

  const visibleRows = listItems.slice(0, rowLimit);
  const visibleRolls = filteredRolls.slice(0, rollLimit);
  const digitItems = analysis?.digits?.items || [];
  const maxPosDev = Math.max(
    0.015,
    ...digitItems.flatMap(d => d.positionShares.map(s => Math.abs(s - 0.1))),
  );
  const expectedPerPos = analysis ? analysis.observations * 0.1 : 0;
  const expectedPerPosLabel = Number.isInteger(expectedPerPos) ? String(expectedPerPos) : expectedPerPos.toFixed(1);

  const maxDigitDev = Math.max(
    0.015,
    ...digitItems.map(d => Math.abs(d.share - 0.1)),
  );

  const topExact = analysis?.exactNumbers?.[0] || null;
  const topExactTied = topExact
    ? analysis.exactNumbers.filter(e => e.hits === topExact.hits).length
    : 0;
  const mostDigits = analysis?.digits?.mostObserved || [];
  const leastDigits = analysis?.digits?.leastObserved || [];

  const heroExact = linkedFocus?.exact || null;
  const heroFamily = linkedFocus?.family || null;
  const heroRoll = linkedFocus?.roll || null;
  const heroStructure = linkedFocus?.structure || null;
  const highlightDigits = linkedFocus?.highlightDigits || NO_HIGHLIGHTS;
  const highlightDigitSet = useMemo(() => new Set(highlightDigits), [highlightDigits]);
  const focusedDigitItems = useMemo(
    () => (highlightDigits.length > 0 ? digitItems.filter(d => highlightDigitSet.has(d.digit)) : digitItems),
    [digitItems, highlightDigits.length, highlightDigitSet],
  );
  const focusedDigitMin = focusedDigitItems.length ? Math.min(...focusedDigitItems.map(d => d.share)) : null;
  const focusedDigitMax = focusedDigitItems.length ? Math.max(...focusedDigitItems.map(d => d.share)) : null;

  const inspectorHandlers = {
    onSelectExact: (num) => {
      const nextLens = activeLens === 'roll' ? 'roll' : 'recurrence';
      selectItem({ kind: 'exact', key: num }, nextLens === 'roll' ? 'roll' : 'combos', nextLens);
    },
    onSelectFamily: (fk) => selectItem({ kind: 'family', key: fk }, 'combos', 'recurrence'),
    onSelectRoll: (rk) => selectItem({ kind: 'rollAnchor', key: rk }, 'roll', 'roll'),
    onSelectDigit: (d) => selectItem({ kind: 'digit', key: d }, 'digits', 'digits'),
    onSelectDigitPos: (pos, d) => selectItem({ kind: 'digitPos', key: `${pos}:${d}` }, 'digits', 'digits'),
    onSelectPair: (p) => selectItem({ kind: 'pair', key: p }, mobileSection),
  };

  const renderInlineDrawer = (extraClass = '') => {
    if (!activeSelection) return null;
    return (
      <div className={`lg:hidden rounded-xl border border-emerald-500/60 bg-slate-900/95 shadow-xl ${extraClass}`}>
        <EvidenceInspector
          selection={activeSelection}
          analysis={analysis}
          exactContext={exactContext}
          {...inspectorHandlers}
          onResetFocus={resetFocus}
          onUseInPlanner={onUseInPlanner}
          inline
        />
      </div>
    );
  };

  const isChecking = refreshState.status === 'checking';
  const showRecurrence = activeLens === 'all' || activeLens === 'recurrence';
  const showRoll = activeLens === 'all' || activeLens === 'roll';
  const showStructures = activeLens === 'all' || activeLens === 'structures';
  const showDigits = activeLens === 'all' || activeLens === 'digits';
  const allowCombosDrawer = activeLens !== 'all' || mobileSection === 'combos';
  const allowRollDrawer = activeLens !== 'all' || mobileSection === 'roll';
  const allowStructuresDrawer = activeLens !== 'all' || mobileSection === 'structures';
  const allowDigitsDrawer = activeLens !== 'all' || mobileSection === 'digits';
  const recurrenceInlineMatched = Boolean(
    activeSelection
    && showRecurrence
    && allowCombosDrawer
    && visibleRows.some(row => {
      const rowKey = isExactListMode ? row.number : row.familyKey;
      return activeSelection.kind === (isExactListMode ? 'exact' : 'family') && activeSelection.key === rowKey;
    }),
  );
  const rollInlineMatched = Boolean(
    activeSelection
    && showRoll
    && allowRollDrawer
    && visibleRolls.some(r => (
      (activeSelection.kind === 'rollAnchor' && activeSelection.key === r.rollKey)
      || (activeSelection.kind === 'exact' && activeSelection.key.startsWith(r.prefix))
    )),
  );
  const structuresInlineMatched = Boolean(
    activeSelection
    && showStructures
    && allowStructuresDrawer
    && activeSelection.kind === 'structure'
    && analysis.structures.some(s => s.id === activeSelection.key),
  );
  const digitsInlineMatched = Boolean(
    activeSelection
    && showDigits
    && allowDigitsDrawer
    && (activeSelection.kind === 'digit' || activeSelection.kind === 'digitPos'),
  );

  const mobilePlannerDock = useMemo(() => {
    if (!onUseInPlanner || !activeSelection || !analysis || analysis.drawsAnalyzed === 0) return null;
    if (activeSelection.kind === 'exact' && exactContext) {
      return {
        number: exactContext.number,
        title: `Number ${exactContext.number}`,
        meta: `${exactContext.exactHits} / ${exactContext.observations} · ${exactContext.structure?.label || ''}`,
        cta: `Use ${exactContext.number} in Planner →`,
      };
    }
    if (activeSelection.kind === 'rollAnchor' && /^\d{3}_$/.test(String(activeSelection.key))) {
      const rollKey = activeSelection.key;
      const prefix = rollKey.slice(0, 3);
      const rec = analysis.byRollAnchor?.[rollKey] || null;
      const sampleNum = rec?.matchingNumbers?.[0]?.number || `${prefix}0`;
      return {
        number: sampleNum,
        title: `Roll ${rollKey}`,
        meta: `Covers ${prefix}0–${prefix}9 · ${rec ? `${rec.hits} hits` : '0 hits'}`,
        cta: `Use ${sampleNum} in Planner (4D Roll) →`,
        options: { betType: 'roll' },
      };
    }
    return null;
  }, [onUseInPlanner, activeSelection, analysis, exactContext]);

  return (
    <div className={`space-y-3 sm:space-y-4 animate-in fade-in duration-300 transition-opacity ${mobilePlannerDock ? 'pb-24 lg:pb-0' : ''} ${isChecking ? 'opacity-85' : 'opacity-100'}`}>

      {/* Compact Sticky FilterBar (<= 120px collapsed on 375px) */}
      <section
        aria-label="Insights filter bar"
        className="sticky top-0 z-30 bg-slate-900/95 backdrop-blur-md border border-slate-800 rounded-xl sm:rounded-2xl px-2.5 py-2 sm:px-4 sm:py-3 shadow-xl space-y-1.5 sm:space-y-2"
      >
        <div className="flex items-center justify-between gap-1 sm:gap-2 flex-wrap sm:flex-nowrap">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <FairnessScopePill count={fairnessDrawsCounted} />
            <VerdictBadge kind={fairnessSummary.kind} title={fairnessSummary.label} compact>
              {fairnessSummary.shortLabel}
            </VerdictBadge>
            <span className="hidden md:inline text-xs text-slate-300 tabular-nums truncate">
              {analysis.drawsAnalyzed} draws · {sourceLabel}
              {analysis.newestLoaded ? ` · #${analysis.newestLoaded.drawNo}` : ''}
            </span>
            {scrolledPastKpis && (
              <button
                type="button"
                onClick={() => kpiRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                className="px-2 py-0.5 rounded-md text-[12px] font-semibold border border-emerald-500/50 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20 transition shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                ↑ Lenses
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            <label htmlFor="insights-window-select" className="sr-only">Eligible draw window</label>
            <select
              id="insights-window-select"
              value={String(insightsWindow)}
              onChange={(e) => {
                const raw = e.target.value;
                onWindowChange(raw === 'all' ? 'all' : Number(raw));
                setRowLimit(8);
                setRollLimit(8);
              }}
              className="sm:hidden bg-slate-950 border border-slate-700 rounded-lg px-1.5 py-1 text-[12px] font-semibold text-slate-100 focus:outline-none focus:border-emerald-500"
            >
              {WINDOWS.map(w => (
                <option key={String(w.id)} value={String(w.id)}>
                  {w.id === 'all' ? 'All' : `${w.id}d`}
                </option>
              ))}
            </select>

            <div className="hidden sm:flex items-center gap-1" role="group" aria-label="Eligible draw window">
              {WINDOWS.map(w => {
                const active = insightsWindow === w.id;
                return (
                  <button
                    key={String(w.id)}
                    type="button"
                    aria-pressed={active}
                    onClick={() => { onWindowChange(w.id); setRowLimit(8); setRollLimit(8); }}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                      active
                        ? 'border-emerald-500 bg-emerald-500/15 text-emerald-200'
                        : 'border-slate-700 bg-slate-950/60 text-slate-300 hover:border-slate-500 hover:text-white'
                    }`}
                  >
                    {w.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              aria-pressed={activeLens === 'all'}
              onClick={() => switchLens(activeLens === 'all' ? lastSingleLens : 'all')}
              className={`inline-flex px-2.5 py-1 rounded-lg text-[12px] sm:text-xs font-semibold border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                activeLens === 'all'
                  ? 'border-emerald-500 bg-emerald-500/15 text-emerald-200'
                  : 'border-slate-700 bg-slate-950/60 text-slate-300 hover:border-slate-500 hover:text-white'
              }`}
            >
              All 4
            </button>

            {onRefresh && (
              <button
                type="button"
                disabled={isChecking}
                onClick={onRefresh}
                className="px-2 sm:px-2.5 py-1 rounded-lg text-[12px] sm:text-xs font-semibold border border-slate-600 bg-slate-950 text-slate-100 hover:border-emerald-500 hover:text-emerald-200 disabled:opacity-50 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                {isChecking ? 'Checking…' : (
                  <>
                    <span className="sm:hidden">Refresh</span>
                    <span className="hidden sm:inline">Refresh archive</span>
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              aria-expanded={auditOpen}
              aria-controls="insights-audit-details"
              onClick={() => setAuditOpen(v => !v)}
              className={`px-2 sm:px-2.5 py-1 rounded-lg text-[12px] sm:text-xs font-semibold border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                auditOpen
                  ? 'border-emerald-500 bg-emerald-500/15 text-emerald-200'
                  : 'border-slate-700 bg-slate-950/60 text-slate-200 hover:border-slate-500 hover:text-white'
              }`}
            >
              Audit {auditOpen ? '▴' : '▾'}
            </button>
          </div>
        </div>

        {linkedFocus?.isFocused && (
          <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 border-t border-slate-800/80 text-[12px]">
            <span className="font-semibold text-slate-300 truncate">
              Linked: <strong className="text-emerald-300 font-mono">{linkedFocus.focusLabel}</strong>
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              {(activeLens === 'recurrence' || activeLens === 'roll' || activeLens === 'all') && (
                <button
                  type="button"
                  aria-pressed={filterToFocus}
                  onClick={() => { setFilterToFocus(v => !v); setRowLimit(8); setRollLimit(8); }}
                  className={`px-2 py-0.5 rounded-md text-[12px] font-semibold border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                    filterToFocus
                      ? 'border-emerald-500 bg-emerald-500/15 text-emerald-200'
                      : 'border-slate-700 bg-slate-950/60 text-slate-300 hover:border-slate-500 hover:text-white'
                  }`}
                >
                  {filterToFocus ? 'Filtered' : 'Filter'}
                </button>
              )}
              <button
                type="button"
                onClick={resetFocus}
                className="px-2 py-0.5 rounded-md text-[12px] font-semibold border border-slate-700 bg-slate-950/60 text-slate-300 hover:border-slate-500 hover:text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                Reset
              </button>
            </div>
          </div>
        )}
      </section>

      {refreshState.status !== 'idle' && refreshState.message && (
        <div className={`text-xs rounded-xl px-3 py-2 border ${
          refreshState.status === 'error'
            ? 'bg-rose-950/30 border-rose-800/60 text-rose-200'
            : refreshState.status === 'advanced'
              ? 'bg-emerald-950/30 border-emerald-800/60 text-emerald-200'
              : 'bg-slate-950/60 border-slate-800 text-slate-200'
        }`}>
          {refreshState.message}
        </div>
      )}

      <EmpiricalProofStrip
        chi={eligChi}
        drawsCounted={fairnessDrawsCounted}
        edgeState={edgeState}
        open={auditOpen}
        analysis={analysis}
        sourceLabel={sourceLabel}
        refreshState={refreshState}
      />

      {analysis.drawsAnalyzed > 0 && analysis.drawsAnalyzed < 10 && (
        <div className="text-xs text-amber-300 bg-amber-950/30 border border-amber-800/50 rounded-xl p-2.5">
          Only {analysis.drawsAnalyzed} eligible draw{analysis.drawsAnalyzed === 1 ? '' : 's'} loaded — short-window counts fluctuate widely.
        </div>
      )}

      {/* 4 Linked Focus Cards (1-to-1 with the 4 visual lenses: Timeline, 4D Roll, Structures, Digits) */}
      <section ref={kpiRef} aria-label="Linked focus cards" className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3 scroll-mt-20">
        <button
          type="button"
          disabled={!heroExact && !topExact && !heroFamily}
          aria-current={activeLens === 'recurrence' ? 'true' : undefined}
          onClick={() => {
            const target = linkedFocus?.focusKind === 'family' && heroFamily
              ? { kind: 'family', key: heroFamily.familyKey }
              : heroExact
                ? { kind: 'exact', key: heroExact.number }
                : topExact
                  ? { kind: 'exact', key: topExact.number }
                  : heroFamily
                    ? { kind: 'family', key: heroFamily.familyKey }
                    : null;
            handleHeroCardClick('recurrence', target);
          }}
          className={`text-left rounded-xl p-3 sm:p-3.5 border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:opacity-60 ${
            activeLens === 'recurrence'
              ? 'border-emerald-500 bg-emerald-500/10'
              : 'bg-slate-900 border-slate-800 hover:border-emerald-500/60'
          }`}
        >
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-xs text-slate-300 font-semibold">
              {linkedFocus?.isFocused
                ? (linkedFocus.focusKind === 'family'
                  ? 'Focused family'
                  : linkedFocus.focusKind === 'exact'
                    ? 'Focused exact'
                    : 'Top exact in focus')
                : 'Top exact & family'}
            </span>
            {activeLens === 'recurrence' && (
              <span className="text-xs font-semibold text-emerald-300">Viewing</span>
            )}
          </div>
          <div className="text-3xl font-extrabold text-white mt-1 font-mono tracking-tight">
            {linkedFocus?.focusKind === 'family' && heroFamily
              ? heroFamily.familyKey
              : (heroExact ? heroExact.number : '—')}
          </div>
          <div className="text-xs text-slate-300 mt-0.5 tabular-nums">
            {linkedFocus?.focusKind === 'family' && heroFamily
              ? `${heroFamily.hits} hits · ${heroFamily.distinctArrangementsSeen}/${heroFamily.permCount} seen`
              : heroExact
                ? heroExact.hits === 0
                  ? `Not observed${heroFamily ? ` · Fam ${heroFamily.familyKey}` : ''}`
                  : `${heroExact.hits} / ${analysis.observations} (${heroExact.drawCount}d)${heroFamily ? ` · Fam ${heroFamily.familyKey}` : ''}${!linkedFocus?.isFocused && topExactTied > 1 ? ` · +${topExactTied - 1} tied` : ''}`
                : 'No hits in focus'}
          </div>
          {linkedFocus?.focusKind === 'family' && heroFamily ? (
            <div className="mt-2">
              <ArrangementWaffle total={heroFamily.permCount} filled={heroFamily.distinctArrangementsSeen} compact />
            </div>
          ) : heroExact && (
            <div className="mt-2">
              <DrawTimelineStrip
                windowDraws={analysis.windowDraws}
                hitDraws={heroExact.draws}
                exactRepeatSet={exactRepeatSet}
                height={14}
              />
            </div>
          )}
        </button>

        <button
          type="button"
          disabled={!heroRoll}
          aria-current={activeLens === 'roll' ? 'true' : undefined}
          onClick={() => {
            if (!heroRoll) return;
            handleHeroCardClick('roll', { kind: 'rollAnchor', key: heroRoll.rollKey });
          }}
          className={`text-left rounded-xl p-3 sm:p-3.5 border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:opacity-60 ${
            activeLens === 'roll'
              ? 'border-emerald-500 bg-emerald-500/10'
              : 'bg-slate-900 border-slate-800 hover:border-emerald-500/60'
          }`}
        >
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-xs text-slate-300 font-semibold">
              {linkedFocus?.isFocused ? '4D Roll prefix' : 'Top 4D Roll prefix'}
            </span>
            {activeLens === 'roll' && (
              <span className="text-xs font-semibold text-emerald-300">Viewing</span>
            )}
          </div>
          <div className="text-3xl font-extrabold text-white mt-1 font-mono tracking-tight">
            {heroRoll ? heroRoll.rollKey : '—'}
          </div>
          <div className="text-xs text-slate-300 mt-0.5 tabular-nums">
            {heroRoll
              ? `${heroRoll.distinctEndingsSeen}/10 endings · ${heroRoll.hits} hits`
              : 'No prefix in focus'}
          </div>
          {heroRoll && (
            <RollMiniStrip
              matchingNumbers={heroRoll.matchingNumbers}
              highlightEnding={linkedFocus?.focusKind === 'exact' ? linkedFocus.focusKey[3] : null}
            />
          )}
        </button>

        <button
          type="button"
          disabled={!heroStructure}
          aria-current={activeLens === 'structures' ? 'true' : undefined}
          onClick={() => {
            if (!heroStructure) return;
            handleHeroCardClick('structures', { kind: 'structure', key: heroStructure.id });
          }}
          className={`text-left rounded-xl p-3 sm:p-3.5 border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:opacity-60 ${
            activeLens === 'structures'
              ? 'border-emerald-500 bg-emerald-500/10'
              : 'bg-slate-900 border-slate-800 hover:border-emerald-500/60'
          }`}
        >
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-xs text-slate-300 font-semibold">
              {linkedFocus?.isFocused ? 'Structure in focus' : 'Top structure'}
            </span>
            {activeLens === 'structures' && (
              <span className="text-xs font-semibold text-emerald-300">Viewing</span>
            )}
          </div>
          <div className="text-2xl sm:text-3xl font-extrabold text-white mt-1 tracking-tight">
            {heroStructure ? heroStructure.label : '—'}
          </div>
          <div className="text-xs text-slate-300 mt-0.5 tabular-nums">
            {heroStructure
              ? (() => {
                  const deltaPp = (heroStructure.share - heroStructure.spaceShare) * 100;
                  return `${pct(heroStructure.share, 1)} vs ${pct(heroStructure.spaceShare, 1)} exp (${deltaPp >= 0 ? '+' : ''}${deltaPp.toFixed(1)}pp)`;
                })()
              : 'No eligible draws'}
          </div>
          {heroStructure && (
            <div className="mt-2 flex items-center justify-between gap-2 flex-wrap">
              <StructureGlyph id={heroStructure.id} />
              <span className="text-[12px] font-mono text-slate-300">
                {heroStructure.permCount}p · {heroStructure.permCount === 1 ? 'Ord/Roll only' : 'iBet/Sys ok'}
              </span>
            </div>
          )}
        </button>

        <button
          type="button"
          disabled={!mostDigits.length}
          aria-current={activeLens === 'digits' ? 'true' : undefined}
          onClick={() => {
            if (linkedFocus?.digitPos) {
              handleHeroCardClick('digits', { kind: 'digitPos', key: linkedFocus.focusKey });
              return;
            }
            const targetDigit = linkedFocus?.digit?.digit || highlightDigits[0] || mostDigits[0]?.digit;
            if (!targetDigit) return;
            handleHeroCardClick('digits', { kind: 'digit', key: targetDigit });
          }}
          className={`text-left rounded-xl p-3 sm:p-3.5 border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:opacity-60 ${
            activeLens === 'digits'
              ? 'border-emerald-500 bg-emerald-500/10'
              : 'bg-slate-900 border-slate-800 hover:border-emerald-500/60'
          }`}
        >
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-xs text-slate-300 font-semibold">
              {linkedFocus?.digitPos
                ? `${POSITION_SHORT[linkedFocus.digitPos.pos]} digit ${linkedFocus.digitPos.digit} (10% exp)`
                : linkedFocus?.focusKind === 'digit'
                  ? `Digit ${linkedFocus.focusKey} (10% exp)`
                  : linkedFocus?.focusKind === 'pair'
                    ? `Pair ${linkedFocus.focusKey} digits`
                    : highlightDigits.length > 0
                      ? `Digits ${highlightDigits.join(',')} (10% exp)`
                      : 'Digit spread (10% exp)'}
            </span>
            {activeLens === 'digits' && (
              <span className="text-xs font-semibold text-emerald-300">Viewing</span>
            )}
          </div>
          <div className="text-xl sm:text-2xl xl:text-3xl font-extrabold text-white mt-1 font-mono tracking-tight whitespace-nowrap">
            {linkedFocus?.digitPos
              ? pct(linkedFocus.digitPos.share, 1)
              : linkedFocus?.digit
                ? pct(linkedFocus.digit.share, 1)
                : focusedDigitMin !== null && focusedDigitMax !== null
                  ? (focusedDigitMin === focusedDigitMax ? pct(focusedDigitMin, 1) : `${pct(focusedDigitMin, 1)}–${pct(focusedDigitMax, 1)}`)
                  : '—'}
          </div>
          <div className="text-xs text-slate-300 mt-0.5 tabular-nums">
            {linkedFocus?.digitPos
              ? `${linkedFocus.digitPos.hits} / ${analysis.observations} in ${POSITION_SHORT[linkedFocus.digitPos.pos]} pos`
              : linkedFocus?.digit
                ? `${linkedFocus.digit.occurrences} / ${analysis.digitObservations} slots`
                : highlightDigits.length > 0
                  ? ((activeLens === 'digits' || activeLens === 'all') && highlightDigits.length > 1
                    ? 'Click a bar below to drill into 1 digit'
                    : 'Highlighted on 0–9 baseline')
                  : mostDigits.length && leastDigits.length
                    ? `High ${mostDigits.map(d => d.digit).join(',')} · Low ${leastDigits.map(d => d.digit).join(',')}`
                    : 'No eligible draws'}
          </div>
          <DigitMiniSparkline digitItems={digitItems} highlightDigits={highlightDigits} />
        </button>
      </section>

      {/* Main Visual Workspace + Sticky Evidence Inspector */}
      {analysis.drawsAnalyzed === 0 ? (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 text-sm text-slate-300">
          No eligible non-Sweep draws are loaded in this dataset. Import valid 4D draws in Data &amp; Sync or refresh the hosted archive.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[1.15fr_0.85fr] gap-4 sm:gap-5">
          <div className="space-y-3 sm:space-y-4 min-w-0">

            {/* 1. Recurrence Timeline Matrix */}
            {showRecurrence && (
              <section className="bg-slate-900 border border-slate-800 rounded-xl sm:rounded-2xl p-3 sm:p-5 shadow-xl space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                  <div>
                    <h3 className="text-lg font-bold text-white">Combinations &amp; recurrence</h3>
                    <p className="text-xs text-slate-300 mt-0.5">
                      Which digit sets repeated verbatim or shuffled across draws? 24-perm families cover 24× more numbers than 4-alike — counts reflect coverage, not next-draw odds.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-xs text-slate-300 shrink-0">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-sm inline-block" style={{ backgroundColor: COLOR_PRIMARY }} />
                      Hit
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-sm inline-block" style={{ backgroundColor: COLOR_ACCENT }} />
                      Exact repeat / multi-hit
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <ArrangementWaffle total={4} filled={2} compact />
                      Coverage
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Combination and recurrence view">
                  {[
                    { id: 'families', label: `All families (${analysis.families.length})` },
                    { id: 'changed', label: `Changed-order (${analysis.repeats.changedOrderRepeats.length})` },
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

                <p className="text-xs text-slate-300">
                  Cross-draw = ≥2 distinct draws (same-draw duplicates count as hits only) · Changed-order = ≥2 arrangements across ≥2 draws.
                </p>

                <div className="flex flex-wrap items-center gap-2">
                  <label htmlFor="insights-combo-filter" className="sr-only">Filter by digits</label>
                  <input
                    id="insights-combo-filter"
                    type="text"
                    inputMode="numeric"
                    value={query}
                    onChange={(e) => { setQuery(e.target.value); setRowLimit(8); }}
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
                      onClick={() => { setQuery(''); setRowLimit(8); }}
                      className="text-xs text-slate-300 hover:text-white px-2 py-1 rounded border border-slate-700"
                    >
                      Clear
                    </button>
                  )}
                </div>

                {activeSelection && !recurrenceInlineMatched && (activeLens === 'recurrence' || (activeLens === 'all' && mobileSection === 'combos')) && renderInlineDrawer()}

                {visibleRows.length === 0 ? (
                  <div className="text-xs text-slate-300 py-3 flex flex-wrap items-center gap-2">
                    <span>
                      {cleanQuery
                        ? `No ${isExactListMode ? 'exact numbers' : 'permutation families'} matching “${cleanQuery}” appeared in this view.`
                        : filterToFocus && linkedFocus?.isFocused
                          ? (() => {
                              const unfilteredCount = comboMode === 'exactRepeats'
                                ? analysis.repeats.exactRepeats.length
                                : comboMode === 'changed'
                                  ? analysis.repeats.changedOrderRepeats.length
                                  : comboMode === 'exact'
                                    ? analysis.exactNumbers.length
                                    : analysis.families.length;
                              const modeLabel = comboMode === 'exactRepeats'
                                ? 'exact repeats'
                                : comboMode === 'changed'
                                  ? 'changed-order repeats'
                                  : comboMode === 'exact'
                                    ? 'exact numbers'
                                    : 'permutation families';
                              return `No ${modeLabel} match focus ${linkedFocus.focusLabel} — ${unfilteredCount} exist in these ${analysis.drawsAnalyzed} eligible draws.`;
                            })()
                          : `No ${comboMode === 'exactRepeats' ? 'exact repeats' : comboMode === 'changed' ? 'changed-order repeats' : 'entries'} occurred in these ${analysis.drawsAnalyzed} eligible draws.`}
                    </span>
                    {filterToFocus && linkedFocus?.isFocused && !cleanQuery && (
                      <button
                        type="button"
                        onClick={() => setFilterToFocus(false)}
                        className="text-emerald-300 hover:text-emerald-200 font-semibold underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded"
                      >
                        Show all in window
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="flex sm:hidden items-center justify-between px-1 text-xs font-medium text-slate-300 tabular-nums">
                      <span>Oldest (#{analysis.dateRange?.oldestDrawNo})</span>
                      <span>Draw timeline →</span>
                      <span>Newest (#{analysis.dateRange?.newestDrawNo})</span>
                    </div>
                    <div className="hidden sm:grid grid-cols-[110px_1fr_96px] gap-3 px-3 text-xs font-semibold text-slate-300">
                      <span>{isExactListMode ? 'Number' : 'Family'}</span>
                      <span className="flex justify-between">
                        <span>Oldest (#{analysis.dateRange?.oldestDrawNo})</span>
                        <span>Draw timeline</span>
                        <span>Newest (#{analysis.dateRange?.newestDrawNo})</span>
                      </span>
                      <span className="text-right">{isExactListMode ? 'Hits' : 'Coverage'}</span>
                    </div>

                    {visibleRows.map(row => {
                      const key = isExactListMode ? row.number : row.familyKey;
                      const isSelected = activeSelection?.kind === (isExactListMode ? 'exact' : 'family') && activeSelection?.key === key;
                      const isMatch = Boolean(
                        linkedFocus?.isFocused
                        && (isExactListMode ? linkedFocus.matchingNumbersSet?.has(key) : linkedFocus.matchingFamiliesSet?.has(key)),
                      );
                      const isHovered = hoveredKey === `${comboMode}:${key}`;
                      return (
                        <div key={key}>
                          <button
                            type="button"
                            aria-pressed={isSelected}
                            aria-expanded={isSelected}
                            onClick={() => (isSelected ? resetFocus() : selectItem({ kind: isExactListMode ? 'exact' : 'family', key }, 'combos'))}
                            onMouseEnter={() => setHoveredKey(`${comboMode}:${key}`)}
                            onMouseLeave={() => setHoveredKey(null)}
                            onFocus={() => setHoveredKey(`${comboMode}:${key}`)}
                            onBlur={() => setHoveredKey(null)}
                            className={`w-full text-left rounded-xl border px-3 py-2.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                              isSelected
                                ? 'border-emerald-500 bg-emerald-500/10'
                                : isMatch
                                  ? 'border-emerald-500/50 bg-emerald-500/5 hover:border-emerald-400'
                                  : 'border-slate-800 bg-slate-950/50 hover:border-slate-600'
                            }`}
                          >
                            <div className="grid grid-cols-1 sm:grid-cols-[110px_1fr_96px] gap-2 sm:gap-3 items-center">
                              <div className="flex sm:block items-center justify-between gap-2">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-mono text-base font-extrabold text-white">{key}</span>
                                  <span className="text-xs font-medium text-slate-300 bg-slate-800 rounded px-1.5 py-0.5">
                                    {row.permCount}p
                                  </span>
                                </div>
                                <div className="text-xs text-slate-300 tabular-nums sm:mt-0.5">
                                  {row.hits}× · {row.drawCount}d
                                  {!isExactListMode && row.hasExactRepeat && (
                                    <span className="ml-1 text-amber-300 font-semibold">· exact</span>
                                  )}
                                </div>
                              </div>

                              <div className="min-w-0 space-y-1">
                                <DrawTimelineStrip
                                  windowDraws={analysis.windowDraws}
                                  hitDraws={row.draws}
                                  exactRepeatSet={exactRepeatSet}
                                />
                                <div className="text-xs font-mono text-slate-200 truncate">
                                  {!isExactListMode
                                    ? (row.observedArrangements.length > 0
                                      ? row.observedArrangements.slice(0, 5).map(a => `${a.number}${a.hits > 1 ? `(${a.hits}×)` : ''}`).join(' · ')
                                        + (row.observedArrangements.length > 5 ? ` +${row.observedArrangements.length - 5}` : '')
                                      : '0 arrangements observed in this window')
                                    : `Family ${row.familyKey} · ${row.draws.length > 0
                                      ? `${row.draws.slice(0, 4).map(d => `#${d.drawNo}`).join(' · ')}${row.draws.length > 4 ? ` +${row.draws.length - 4}` : ''}`
                                      : '0 hits in this window'}`}
                                </div>
                              </div>

                              <div className="flex sm:flex-col items-center sm:items-end justify-between gap-1.5 tabular-nums">
                                {!isExactListMode ? (
                                  <>
                                    <ArrangementWaffle total={row.permCount} filled={row.distinctArrangementsSeen} compact />
                                    <span className="text-xs font-mono font-semibold text-slate-200">
                                      {row.distinctArrangementsSeen}/{row.permCount}
                                    </span>
                                  </>
                                ) : (
                                  <span className="text-sm font-bold font-mono text-emerald-300">
                                    {row.hits} / {analysis.observations}
                                  </span>
                                )}
                              </div>
                            </div>

                            {isHovered && (
                              <div className="mt-1.5 text-xs text-emerald-200 tabular-nums">
                                {row.lastSeenDrawNo != null
                                  ? `Last seen #${row.lastSeenDrawNo} (${row.lastSeenDate}) · click to inspect draw proof & bet tradeoffs`
                                  : 'Not observed in this window · click to inspect draw proof & bet tradeoffs'}
                              </div>
                            )}
                          </button>
                          {isSelected && allowCombosDrawer && renderInlineDrawer()}
                        </div>
                      );
                    })}
                  </div>
                )}

                {listItems.length > 8 && (
                  <div className="flex flex-wrap items-center gap-3">
                    {rowLimit < Math.min(MAX_VISIBLE_ROWS, listItems.length) && (
                      <button
                        type="button"
                        onClick={() => setRowLimit(n => Math.min(MAX_VISIBLE_ROWS, listItems.length, n + 50))}
                        className="text-xs font-semibold text-emerald-300 hover:text-emerald-200 underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded"
                      >
                        Show {Math.min(50, Math.min(MAX_VISIBLE_ROWS, listItems.length) - rowLimit)} more (showing {visibleRows.length} of {listItems.length})
                      </button>
                    )}
                    {rowLimit >= MAX_VISIBLE_ROWS && listItems.length > MAX_VISIBLE_ROWS && (
                      <span className="text-xs text-slate-300">
                        Showing top {MAX_VISIBLE_ROWS} of {listItems.length} — use the filter above to narrow
                      </span>
                    )}
                    {rowLimit > 8 && (
                      <button
                        type="button"
                        onClick={() => setRowLimit(8)}
                        className="text-xs font-semibold text-slate-300 hover:text-white underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded"
                      >
                        Collapse to top 8
                      </button>
                    )}
                  </div>
                )}
              </section>
            )}

            {/* 2. 4D Roll 10-Ending Heatmap Matrix */}
            {showRoll && (
              <section className="bg-slate-900 border border-slate-800 rounded-xl sm:rounded-2xl p-3 sm:p-5 shadow-xl space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                  <div>
                    <h3 className="text-lg font-bold text-white">4D Roll anchors (ABC_)</h3>
                    <p className="text-xs text-slate-300 mt-0.5">
                      Which 3-digit prefixes opened across multiple 4th digits?
                    </p>
                  </div>
                  <span className="text-xs text-slate-300 bg-slate-950/70 border border-slate-800 rounded-lg px-2.5 py-1 tabular-nums shrink-0">
                    10 nums/prefix · exp {(analysis.observations * (10 / NUMBER_SPACE)).toFixed(2)} hits (clusters don&apos;t raise odds)
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <label htmlFor="insights-roll-filter" className="sr-only">Filter 3-digit Roll prefix</label>
                  <input
                    id="insights-roll-filter"
                    type="text"
                    inputMode="numeric"
                    value={rollQuery}
                    onChange={(e) => { setRollQuery(e.target.value); setRollLimit(8); }}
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
                      onClick={() => { setRollQuery(''); setRollLimit(8); }}
                      className="text-xs text-slate-300 hover:text-white px-2 py-1 rounded border border-slate-700"
                    >
                      Clear
                    </button>
                  )}
                </div>

                {activeSelection && !rollInlineMatched && (activeLens === 'roll' || (activeLens === 'all' && mobileSection === 'roll')) && renderInlineDrawer()}

                {visibleRolls.length === 0 ? (
                  <div className="text-xs text-slate-300 py-2 flex flex-wrap items-center gap-2">
                    <span>
                      {cleanRollQuery
                        ? `No 3-digit prefixes matching “${cleanRollQuery}” appeared in these ${analysis.drawsAnalyzed} eligible draws.`
                        : filterToFocus && linkedFocus?.isFocused
                          ? `No 3-digit prefixes match focus ${linkedFocus.focusLabel} — ${analysis.rollAnchors.length} exist in these ${analysis.drawsAnalyzed} eligible draws.`
                          : `No 3-digit prefixes appeared in these ${analysis.drawsAnalyzed} eligible draws.`}
                    </span>
                    {filterToFocus && linkedFocus?.isFocused && !cleanRollQuery && (
                      <button
                        type="button"
                        onClick={() => setFilterToFocus(false)}
                        className="text-emerald-300 hover:text-emerald-200 font-semibold underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded"
                      >
                        Show all in window
                      </button>
                    )}
                  </div>
                ) : (
                  <>
                    {/* Mobile 2x5 grid cards (zero horizontal scroll) */}
                    <div className="sm:hidden space-y-2">
                      {visibleRolls.map(r => {
                        const isSelected = activeSelection?.kind === 'rollAnchor' && activeSelection?.key === r.rollKey;
                        const cardHasSelectedExact = activeSelection?.kind === 'exact' && activeSelection?.key.startsWith(r.prefix);
                        const isMatch = Boolean(linkedFocus?.isFocused && linkedFocus.matchingPrefixesSet?.has(r.rollKey));
                        const hitByEnding = new Map(r.matchingNumbers.map(m => [m.number[3], m.hits]));
                        return (
                          <div key={r.rollKey}>
                            <div className={`rounded-xl border p-2.5 space-y-2 transition ${
                              isSelected || cardHasSelectedExact
                                ? 'border-emerald-500 bg-emerald-500/10'
                                : isMatch
                                  ? 'border-emerald-500/50 bg-emerald-500/5'
                                  : 'border-slate-800 bg-slate-950/50'
                            }`}>
                              <div className="flex items-center justify-between gap-2">
                                <button
                                  type="button"
                                  aria-pressed={isSelected}
                                  aria-expanded={isSelected}
                                  onClick={() => (isSelected ? resetFocus() : selectItem({ kind: 'rollAnchor', key: r.rollKey }, 'roll'))}
                                  className={`px-2.5 py-1 rounded-lg border font-mono text-sm font-extrabold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                                    isSelected
                                      ? 'border-emerald-500 bg-emerald-500/20 text-white'
                                      : 'border-slate-700 bg-slate-900 text-white hover:border-slate-500'
                                  }`}
                                >
                                  {r.rollKey}
                                </button>
                                <span className="text-[12px] font-mono text-slate-200 tabular-nums">
                                  {r.distinctEndingsSeen}/10 seen · <strong className="text-emerald-300">{r.hits} hits</strong>
                                </span>
                              </div>
                              <div className="grid grid-cols-5 gap-1.5">
                                {Array.from({ length: 10 }, (_, d) => {
                                  const num = `${r.prefix}${d}`;
                                  const hits = hitByEnding.get(String(d)) || 0;
                                  const cellSelected = activeSelection?.kind === 'exact' && activeSelection?.key === num;
                                  return (
                                    <button
                                      key={d}
                                      type="button"
                                      aria-pressed={cellSelected}
                                      aria-expanded={cellSelected}
                                      title={`${num}: ${hits} hit${hits === 1 ? '' : 's'}`}
                                      onClick={() => (cellSelected ? resetFocus() : selectItem({ kind: 'exact', key: num }, 'roll'))}
                                      className={`min-h-[36px] rounded-md border font-mono text-[12px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                                        cellSelected
                                          ? 'ring-2 ring-white border-white text-white'
                                          : hits >= 2
                                            ? 'border-transparent text-white hover:opacity-90'
                                            : hits === 1
                                              ? 'border-transparent text-white hover:opacity-90'
                                              : 'border-slate-800/80 bg-slate-900/70 text-slate-400 hover:border-slate-600 hover:text-slate-200'
                                      }`}
                                      style={
                                        hits >= 2
                                          ? { backgroundColor: CELL_ACCENT }
                                          : hits === 1
                                            ? { backgroundColor: CELL_PRIMARY }
                                            : undefined
                                      }
                                    >
                                      {hits >= 2 ? `${d}·${hits}×` : d}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                            {(isSelected || cardHasSelectedExact) && allowRollDrawer && renderInlineDrawer('mt-2')}
                          </div>
                        );
                      })}
                    </div>

                    {/* Desktop / >=sm 10-column table */}
                    <div className="hidden sm:block overflow-x-auto">
                      <table className="w-full min-w-[460px] text-xs tabular-nums border-separate border-spacing-y-1.5">
                        <thead>
                          <tr className="text-slate-300">
                            <th className="text-left font-semibold pb-1 pr-2">Prefix</th>
                            {Array.from({ length: 10 }, (_, d) => (
                              <th key={d} className="text-center font-mono font-semibold pb-1 px-0.5">_{d}</th>
                            ))}
                            <th className="text-right font-semibold pb-1 pl-2">Seen</th>
                            <th className="text-right font-semibold pb-1 pl-2">Hits</th>
                          </tr>
                        </thead>
                        <tbody>
                          {visibleRolls.map(r => {
                            const isSelected = activeSelection?.kind === 'rollAnchor' && activeSelection?.key === r.rollKey;
                            const cardHasSelectedExact = activeSelection?.kind === 'exact' && activeSelection?.key.startsWith(r.prefix);
                            const isMatch = Boolean(linkedFocus?.isFocused && linkedFocus.matchingPrefixesSet?.has(r.rollKey));
                            const hitByEnding = new Map(r.matchingNumbers.map(m => [m.number[3], m.hits]));
                            return (
                              <React.Fragment key={r.rollKey}>
                                <tr>
                                  <td className="pr-2">
                                    <button
                                      type="button"
                                      aria-pressed={isSelected}
                                      onClick={() => (isSelected ? resetFocus() : selectItem({ kind: 'rollAnchor', key: r.rollKey }, 'roll'))}
                                      className={`px-2.5 py-1.5 rounded-lg border font-mono text-sm font-extrabold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                                        isSelected
                                          ? 'border-emerald-500 bg-emerald-500/15 text-white'
                                          : isMatch
                                            ? 'border-emerald-500/60 bg-emerald-500/10 text-emerald-200 hover:border-emerald-400'
                                            : 'border-slate-800 bg-slate-950/60 text-white hover:border-slate-600'
                                      }`}
                                    >
                                      {r.rollKey}
                                    </button>
                                  </td>
                                  {Array.from({ length: 10 }, (_, d) => {
                                    const num = `${r.prefix}${d}`;
                                    const hits = hitByEnding.get(String(d)) || 0;
                                    const cellSelected = activeSelection?.kind === 'exact' && activeSelection?.key === num;
                                    return (
                                      <td key={d} className="px-0.5 text-center">
                                        <button
                                          type="button"
                                          aria-pressed={cellSelected}
                                          title={`${num}: ${hits} hit${hits === 1 ? '' : 's'}`}
                                          onClick={() => (cellSelected ? resetFocus() : selectItem({ kind: 'exact', key: num }, 'roll'))}
                                          className={`w-full h-8 rounded-md border font-mono text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                                            cellSelected
                                              ? 'ring-2 ring-white border-white text-white'
                                              : hits >= 2
                                                ? 'border-transparent text-white hover:opacity-90'
                                                : hits === 1
                                                  ? 'border-transparent text-white hover:opacity-90'
                                                  : 'border-slate-800/80 bg-slate-950/50 text-slate-500 hover:border-slate-600 hover:text-slate-200'
                                          }`}
                                          style={
                                            hits >= 2
                                              ? { backgroundColor: CELL_ACCENT }
                                              : hits === 1
                                                ? { backgroundColor: CELL_PRIMARY }
                                                : undefined
                                          }
                                        >
                                          {hits >= 2 ? `${d}·${hits}×` : hits === 1 ? d : '·'}
                                        </button>
                                      </td>
                                    );
                                  })}
                                  <td className="pl-2 text-right font-mono font-semibold text-slate-200 whitespace-nowrap">
                                    {r.distinctEndingsSeen}/10
                                  </td>
                                  <td className="pl-2 text-right font-mono font-bold text-emerald-300 whitespace-nowrap">
                                    {r.hits}
                                  </td>
                                </tr>
                                {(isSelected || cardHasSelectedExact) && allowRollDrawer && (
                                  <tr className="lg:hidden">
                                    <td colSpan={13} className="pt-1 pb-2">
                                      {renderInlineDrawer()}
                                    </td>
                                  </tr>
                                )}
                              </React.Fragment>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}

                {filteredRolls.length > 8 && (
                  <div className="flex flex-wrap items-center gap-3">
                    {rollLimit < Math.min(MAX_VISIBLE_ROWS, filteredRolls.length) && (
                      <button
                        type="button"
                        onClick={() => setRollLimit(n => Math.min(MAX_VISIBLE_ROWS, filteredRolls.length, n + 50))}
                        className="text-xs font-semibold text-emerald-300 hover:text-emerald-200 underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded"
                      >
                        Show {Math.min(50, Math.min(MAX_VISIBLE_ROWS, filteredRolls.length) - rollLimit)} more (showing {visibleRolls.length} of {filteredRolls.length})
                      </button>
                    )}
                    {rollLimit >= MAX_VISIBLE_ROWS && filteredRolls.length > MAX_VISIBLE_ROWS && (
                      <span className="text-xs text-slate-300">
                        Showing top {MAX_VISIBLE_ROWS} of {filteredRolls.length} — use the filter above to narrow
                      </span>
                    )}
                    {rollLimit > 8 && (
                      <button
                        type="button"
                        onClick={() => setRollLimit(8)}
                        className="text-xs font-semibold text-slate-300 hover:text-white underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded"
                      >
                        Collapse to top 8
                      </button>
                    )}
                  </div>
                )}
              </section>
            )}

            {/* 3. Number Structures — Pattern Diagrams + Observed vs Expected Dumbbell */}
            {showStructures && (
              <section className="bg-slate-900 border border-slate-800 rounded-xl sm:rounded-2xl p-3 sm:p-5 shadow-xl space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                  <div>
                    <h3 className="text-lg font-bold text-white">Number structures &amp; bet-type fit</h3>
                    <p className="text-xs text-slate-300 mt-0.5">
                      Do recent draws match the 10,000-number mix—and which bets apply?
                    </p>
                  </div>
                  <div className="flex items-center gap-3 text-xs text-slate-300 shrink-0">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full border-2 inline-block" style={{ borderColor: COLOR_BASELINE }} />
                      Expected
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ backgroundColor: COLOR_PRIMARY }} />
                      Observed
                    </span>
                  </div>
                </div>

                {activeSelection && !structuresInlineMatched && (activeLens === 'structures' || (activeLens === 'all' && mobileSection === 'structures')) && renderInlineDrawer()}

                <div className="space-y-2">
                  {analysis.structures.map(s => {
                    const isSelected = activeSelection?.kind === 'structure' && activeSelection?.key === s.id;
                    const isMatch = Boolean(linkedFocus?.isFocused && linkedFocus.matchingStructureId === s.id);
                    const scaleMax = 0.6; // 60% axis covers 50.4% max share cleanly
                    const expPct = Math.min(100, (s.spaceShare / scaleMax) * 100);
                    const obsPct = Math.min(100, (s.share / scaleMax) * 100);
                    const leftPct = Math.min(expPct, obsPct);
                    const spanPct = Math.max(1, Math.abs(obsPct - expPct));
                    const deltaPp = (s.share - s.spaceShare) * 100;
                    const pills = betFitPillsForStructure(s.permCount);

                    return (
                      <div key={s.id}>
                        <button
                          type="button"
                          aria-pressed={isSelected}
                          aria-expanded={isSelected}
                          onClick={() => (isSelected ? resetFocus() : selectItem({ kind: 'structure', key: s.id }, 'structures'))}
                          className={`w-full text-left rounded-xl border px-3 sm:px-3.5 py-2.5 sm:py-3 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                            isSelected
                              ? 'border-emerald-500 bg-emerald-500/10'
                              : isMatch
                                ? 'border-emerald-500/60 bg-emerald-500/5 hover:border-emerald-400'
                                : 'border-slate-800 bg-slate-950/50 hover:border-slate-600'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="flex items-center gap-2.5 flex-wrap">
                              <StructureGlyph id={s.id} />
                              <span className="text-sm font-bold text-white">{s.label}</span>
                              <span className="text-xs text-slate-300 font-mono">{s.permCount}p</span>
                              {isMatch && !isSelected && (
                                <span className="text-xs font-semibold text-emerald-300 bg-emerald-500/15 border border-emerald-500/40 rounded px-1.5 py-0.5">
                                  Focus
                                </span>
                              )}
                              <div className="flex flex-wrap gap-1">
                                {pills.map(p => (
                                  <span
                                    key={p.label}
                                    className={`text-xs font-semibold px-1.5 py-0.5 rounded border ${
                                      p.ok
                                        ? 'border-slate-700 bg-slate-900 text-slate-200'
                                        : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                                    }`}
                                  >
                                    {p.label}
                                  </span>
                                ))}
                              </div>
                            </div>
                            <div className="font-mono tabular-nums text-xs">
                              <span className="text-sm font-bold text-white">{pct(s.share, 1)}</span>
                              <span className="text-slate-300"> vs {pct(s.spaceShare, 1)} exp</span>
                              <span className={`ml-1.5 font-semibold ${deltaPp >= 0 ? 'text-emerald-300' : 'text-amber-300'}`}>
                                ({deltaPp >= 0 ? '+' : ''}{deltaPp.toFixed(1)}pp)
                              </span>
                            </div>
                          </div>

                          {/* Dumbbell track: Expected ring vs Observed dot */}
                          <div className="mt-2.5 relative h-4 flex items-center">
                            <div className="w-full h-0.5 bg-slate-800 rounded" />
                            <div
                              className="absolute h-1.5 rounded"
                              style={{
                                left: `${leftPct}%`,
                                width: `${spanPct}%`,
                                backgroundColor: deltaPp >= 0 ? COLOR_PRIMARY : COLOR_ACCENT,
                                opacity: 0.75,
                              }}
                            />
                            <div
                              title={`Expected: ${pct(s.spaceShare, 1)}`}
                              className="absolute w-3 h-3 rounded-full border-2 bg-slate-950 -translate-x-1/2"
                              style={{ left: `${expPct}%`, borderColor: COLOR_BASELINE }}
                            />
                            <div
                              title={`Observed: ${pct(s.share, 1)} (${s.hits}/${analysis.observations})`}
                              className="absolute w-3 h-3 rounded-full ring-2 ring-slate-950 -translate-x-1/2"
                              style={{ left: `${obsPct}%`, backgroundColor: COLOR_PRIMARY }}
                            />
                          </div>
                        </button>
                        {isSelected && allowStructuresDrawer && renderInlineDrawer('mt-2')}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* 4. Digits & Positions — Intervals Fairness Strip + 10% Deviation Chart + 10x4 Positional Heatmap */}
            {showDigits && (
              <section className="bg-slate-900 border border-slate-800 rounded-xl sm:rounded-2xl p-3 sm:p-5 shadow-xl space-y-3 sm:space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-lg font-bold text-white">Digits &amp; positions</h3>
                      <WindowScopePill draws={windowDrawsCounted} allEligible={windowIsAll} />
                      <VerdictBadge kind={windowFairnessSummary.kind} title={windowFairnessSummary.label} compact>{windowFairnessSummary.shortLabel}</VerdictBadge>
                    </div>
                    <p className="text-xs text-slate-300 mt-0.5">
                      How close are digits 0–9 to an even 10% split across positions?
                    </p>
                  </div>
                  <div className="flex items-center gap-3 text-xs text-slate-300 shrink-0 flex-wrap">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-sm inline-block" style={{ backgroundColor: COLOR_PRIMARY }} />
                      Above 10%
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-sm inline-block bg-slate-600" />
                      Near 10%
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-sm inline-block" style={{ backgroundColor: COLOR_ACCENT }} />
                      Below 10%
                    </span>
                  </div>
                </div>

                {activeSelection && !digitsInlineMatched && (activeLens === 'digits' || (activeLens === 'all' && mobileSection === 'digits')) && renderInlineDrawer()}

                {/* OpenUI Intervals 4-position fairness strip */}
                {digitItems.length > 0 && (
                  <div className="bg-slate-950/50 border border-slate-800 rounded-xl p-3 space-y-1.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap text-xs">
                      <span className="font-semibold text-slate-200">Positional spread intervals (10.0% baseline)</span>
                      <span className="text-[12px] text-slate-400">
                        {windowDrawsCounted > 0 ? `${windowScopeLabel} χ² p` : 'Window χ² p'}
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      {[0, 1, 2, 3].map(pos => {
                        const shares = digitItems.map(d => d.positionShares[pos]);
                        const minS = Math.min(...shares);
                        const maxS = Math.max(...shares);
                        const leftPct = Math.max(0, Math.min(100, (minS / 0.2) * 100));
                        const rightPct = Math.max(0, Math.min(100, (maxS / 0.2) * 100));
                        const widthPct = Math.max(2, rightPct - leftPct);
                        const chiRow = windowChi[pos];
                        const pLabel = formatPValue(chiRow?.p, 2);
                        const pColor = chiRow?.verdict === 'outlier'
                          ? 'text-rose-300'
                          : chiRow?.verdict === 'watch'
                            ? 'text-amber-300'
                            : 'text-emerald-300';
                        return (
                          <div key={pos} className="grid grid-cols-[36px_1fr_auto] items-center gap-2 text-[12px] tabular-nums">
                            <span className="font-semibold text-slate-200">{POSITION_SHORT[pos]}</span>
                            <div className="relative h-4 bg-slate-900 border border-slate-800 rounded-md overflow-hidden">
                              <div className="absolute inset-y-0 left-1/2 border-l border-dashed border-sky-400/80" />
                              <div
                                className="absolute top-1.5 h-1 rounded-full bg-emerald-500/70"
                                style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                              />
                              <div
                                className="absolute top-1 w-2 h-2 rounded-full bg-amber-400 -translate-x-1/2"
                                style={{ left: `${leftPct}%` }}
                                title={`Min ${(minS * 100).toFixed(1)}%`}
                              />
                              <div
                                className="absolute top-1 w-2 h-2 rounded-full bg-emerald-400 -translate-x-1/2"
                                style={{ left: `${rightPct}%` }}
                                title={`Max ${(maxS * 100).toFixed(1)}%`}
                              />
                            </div>
                            <span className="font-mono text-slate-300 whitespace-nowrap">
                              {(minS * 100).toFixed(1)}–{(maxS * 100).toFixed(1)}% · <strong className={pColor}>p={pLabel}</strong>
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Diverging Deviation from 10.0% Baseline */}
                <div className="bg-slate-950/50 border border-slate-800 rounded-xl p-3">
                  <div className="text-xs font-semibold text-slate-300 mb-2">
                    Deviation from 10.0% uniform baseline ({analysis.digitObservations.toLocaleString('en-SG')} digit slots)
                  </div>
                  <div className="grid grid-cols-5 gap-1.5">
                    {digitItems.map(d => {
                      const isSelected = activeSelection?.kind === 'digit' && activeSelection?.key === d.digit;
                      const isHighlighted = highlightDigits.length > 0 && highlightDigitSet.has(d.digit);
                      const isDimmed = highlightDigits.length > 0 && !isHighlighted;
                      const dev = d.share - 0.1;
                      const devPp = dev * 100;
                      const barPx = Math.max(3, Math.round((Math.abs(dev) / maxDigitDev) * 26));
                      const above = dev >= 0;
                      return (
                        <button
                          key={d.digit}
                          type="button"
                          aria-pressed={isSelected}
                          aria-expanded={isSelected}
                          onClick={() => (isSelected ? resetFocus() : selectItem({ kind: 'digit', key: d.digit }, 'digits'))}
                          title={`Digit ${d.digit}: ${d.occurrences} (${pct(d.share, 1)}, ${devPp >= 0 ? '+' : ''}${devPp.toFixed(1)}pp)`}
                          className={`flex flex-col items-center rounded-lg border p-1.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                            isSelected
                              ? 'border-emerald-500 bg-emerald-500/15'
                              : isHighlighted
                                ? 'border-emerald-500/60 bg-emerald-500/10 hover:border-emerald-400'
                                : isDimmed
                                  ? 'border-slate-800/70 bg-slate-900/40 hover:border-slate-600'
                                  : 'border-slate-800 bg-slate-900/60 hover:border-slate-600'
                          }`}
                        >
                          <span className="text-xs font-mono font-semibold text-slate-200 tabular-nums">
                            {devPp >= 0 ? '+' : ''}{devPp.toFixed(1)}pp
                          </span>
                          <div className={`w-full h-14 flex flex-col justify-center items-center my-1 transition-opacity ${isDimmed ? 'opacity-35' : 'opacity-100'}`}>
                            <div className="h-7 w-full flex items-end justify-center">
                              {above && (
                                <div
                                  className="w-4 rounded-t"
                                  style={{ height: `${barPx}px`, backgroundColor: COLOR_PRIMARY }}
                                />
                              )}
                            </div>
                            <div className="w-full h-px bg-slate-600" />
                            <div className="h-7 w-full flex items-start justify-center">
                              {!above && (
                                <div
                                  className="w-4 rounded-b"
                                  style={{ height: `${barPx}px`, backgroundColor: COLOR_ACCENT }}
                                />
                              )}
                            </div>
                          </div>
                          <span className="text-sm font-extrabold font-mono text-white">{d.digit}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {activeSelection?.kind === 'digit' && allowDigitsDrawer && renderInlineDrawer()}

                {/* 10x4 Diverging Positional Heatmap (digits 0-9 as rows, 1st-4th as columns) */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap text-xs text-slate-300">
                    <span className="font-semibold tabular-nums">
                      Positional matrix (10.0% = {expectedPerPosLabel}/pos)
                    </span>
                    <div className="inline-flex bg-slate-950 border border-slate-700 rounded-lg p-0.5" role="group" aria-label="Heatmap display mode">
                      {[
                        { id: 'count', label: 'Count' },
                        { id: 'pp', label: '±pp' },
                        { id: 'pct', label: '%' },
                      ].map(m => {
                        const active = heatmapMode === m.id;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setHeatmapMode(m.id)}
                            className={`px-2 py-0.5 rounded-md text-[12px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                              active ? 'bg-emerald-500 text-slate-950' : 'text-slate-300 hover:text-white'
                            }`}
                          >
                            {m.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-[12px] sm:text-xs tabular-nums border-separate border-spacing-1">
                      <thead>
                        <tr className="text-slate-300">
                          <th scope="col" className="text-left font-semibold pr-1">Digit</th>
                          {[0, 1, 2, 3].map(pos => (
                            <th key={pos} scope="col" className="text-center font-semibold">
                              {POSITION_SHORT[pos]}
                            </th>
                          ))}
                          <th scope="col" className="text-right font-semibold pl-1">Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {digitItems.map(d => {
                          const isRowSelected = activeSelection?.kind === 'digit' && activeSelection?.key === d.digit;
                          const isHighlighted = highlightDigits.length > 0 && highlightDigitSet.has(d.digit);
                          return (
                            <tr key={d.digit}>
                              <th scope="row" className="p-0 text-left font-mono">
                                <button
                                  type="button"
                                  aria-pressed={isRowSelected}
                                  onClick={() => (isRowSelected ? resetFocus() : selectItem({ kind: 'digit', key: d.digit }, 'digits'))}
                                  className={`w-full py-1.5 px-1.5 sm:px-2 rounded font-bold text-center transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                                    isRowSelected || isHighlighted ? 'bg-emerald-500/20 text-emerald-200' : 'text-white hover:bg-slate-800'
                                  }`}
                                >
                                  {d.digit}
                                </button>
                              </th>
                              {[0, 1, 2, 3].map(pos => {
                                const cnt = d.positionCounts[pos];
                                const share = d.positionShares[pos];
                                const dev = share - 0.1;
                                const devPp = dev * 100;
                                const strength = Math.min(1, Math.abs(dev) / maxPosDev);
                                const alpha = (0.22 + strength * 0.63).toFixed(2);
                                const cellBg = Math.abs(dev) <= 0.002
                                  ? 'rgba(51, 65, 85, 0.45)'
                                  : dev > 0
                                    ? `rgba(4, 120, 87, ${alpha})`
                                    : `rgba(185, 56, 21, ${alpha})`;
                                const pattern = [0, 1, 2, 3].map(i => (i === pos ? d.digit : '_')).join('');
                                const isCellSelected = activeSelection?.kind === 'digitPos' && activeSelection?.key === `${pos}:${d.digit}`;
                                const isPosMatch = linkedFocus?.highlightPositions?.[pos] === d.digit;
                                const cellText = heatmapMode === 'pp'
                                  ? `${devPp >= 0 ? '+' : ''}${devPp.toFixed(1)}`
                                  : heatmapMode === 'pct'
                                    ? `${(share * 100).toFixed(1)}%`
                                    : cnt;
                                return (
                                  <td key={pos} className="p-0">
                                    <button
                                      type="button"
                                      aria-pressed={isCellSelected}
                                      aria-expanded={isCellSelected}
                                      aria-label={`${POSITION_LABELS[pos]} digit ${d.digit}: ${cnt} of ${analysis.observations} (${pct(share, 1)}, ${devPp >= 0 ? '+' : ''}${devPp.toFixed(1)}pp vs 10%)`}
                                      onClick={() => (isCellSelected ? resetFocus() : selectItem({ kind: 'digitPos', key: `${pos}:${d.digit}` }, 'digits'))}
                                      title={`${POSITION_LABELS[pos]} digit ${d.digit}: ${cnt} / ${analysis.observations} (${pct(share, 1)}, ${devPp >= 0 ? '+' : ''}${devPp.toFixed(1)}pp vs 10.0%) — click to inspect ${pattern}`}
                                      className={`w-full py-1.5 px-0.5 rounded font-mono font-semibold text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                                        isCellSelected || isPosMatch
                                          ? 'ring-2 ring-white'
                                          : isRowSelected || isHighlighted
                                            ? 'ring-1 ring-emerald-400'
                                            : ''
                                      }`}
                                      style={{ backgroundColor: cellBg }}
                                    >
                                      {cellText}
                                    </button>
                                  </td>
                                );
                              })}
                              <td className="pl-1 text-right font-mono text-slate-200 whitespace-nowrap">
                                {d.occurrences} <span className="text-slate-300">({pct(d.share, 1)})</span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot>
                        <tr className="text-slate-300">
                          <th
                            scope="row"
                            title={windowIsAll ? 'Chi-square p-value across all eligible loaded draws' : `Chi-square p-value across the selected ${windowDrawsCounted}-draw window`}
                            className="border-t border-slate-800 pt-2 pr-1 text-left font-semibold whitespace-nowrap"
                          >
                            {windowScopeLabel} p
                          </th>
                          {[0, 1, 2, 3].map(pos => {
                            const chiRow = windowChi[pos];
                            return (
                              <td key={pos} className="border-t border-slate-800 pt-2 text-center font-mono text-slate-200 whitespace-nowrap">
                                {formatPValue(chiRow?.p, 2)}
                              </td>
                            );
                          })}
                          <td className="border-t border-slate-800 pt-2 pl-1" />
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>

                {activeSelection?.kind === 'digitPos' && allowDigitsDrawer && renderInlineDrawer()}
              </section>
            )}
          </div>

          <div className="hidden lg:block">
            <div className="sticky top-24 max-h-[calc(100vh-7rem)] overflow-y-auto pr-1">
              <EvidenceInspector
                selection={activeSelection}
                analysis={analysis}
                exactContext={exactContext}
                {...inspectorHandlers}
                onResetFocus={activeSelection ? resetFocus : null}
                onUseInPlanner={onUseInPlanner}
              />
            </div>
          </div>
        </div>
      )}

      {mobilePlannerDock && (
        <div
          role="region"
          aria-label="Send focused number to Planner"
          className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-slate-950/95 backdrop-blur-md border-t border-emerald-700/60 px-3 py-2.5 shadow-2xl"
        >
          <div className="max-w-7xl mx-auto flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-extrabold font-mono text-white truncate">{mobilePlannerDock.title}</div>
              <div className="text-[12px] text-slate-300 truncate tabular-nums">{mobilePlannerDock.meta}</div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={resetFocus}
                aria-label="Close focused number"
                className="px-2.5 py-2 rounded-xl border border-slate-700 bg-slate-900 text-slate-300 hover:text-white text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                ×
              </button>
              <button
                type="button"
                onClick={() => onUseInPlanner(mobilePlannerDock.number, mobilePlannerDock.options || null)}
                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-lg shadow-emerald-900/30 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
              >
                {mobilePlannerDock.cta}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
