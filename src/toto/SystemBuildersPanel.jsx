import React, { useMemo, useState } from 'react';
import {
  buildSystemSuggestions,
  computeWalkForwardBaseline,
  drawPool,
} from '../engines/toto/lookback.js';

// Uniform-random expected main hits for a System 7 / System 8 ticket: 6 mains * size / 49.
const RANDOM_S7 = (6 * 7) / 49;
const RANDOM_S8 = (6 * 8) / 49;
const K_OPTIONS = [3, 4, 5, 6];

const sameNums = (a, b) => {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  const sa = a.slice().sort((x, y) => x - y);
  const sb = b.slice().sort((x, y) => x - y);
  return sa.every((n, i) => n === sb[i]);
};

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Small numbered ball. Every text node is >= text-xs (13.5px at the 112.5% root).
function Ball({ num, tone = 'default', dimmed = false, dashed = false, tag = null, tagTone = 'lag' }) {
  const toneCls = {
    default: 'bg-slate-800 border-slate-600 text-slate-100',
    match: 'bg-sky-900/70 border-sky-400 text-sky-100',
    add: 'bg-amber-900/60 border-amber-500 text-amber-100',
    addMatch: 'bg-amber-700/70 border-amber-300 text-amber-50',
  }[tone];
  const tagCls = tagTone === 'archive'
    ? 'bg-fuchsia-900/50 border border-fuchsia-500/50 text-fuchsia-200'
    : 'bg-slate-800 border border-slate-700 text-slate-300';
  return (
    <div className={`flex flex-col items-center gap-1 min-w-0 ${dimmed ? 'opacity-35' : ''}`}>
      <span
        className={`w-9 h-9 rounded-full flex items-center justify-center text-sm font-bold tabular-nums border-2 ${toneCls} ${dashed ? 'border-dashed' : ''}`}
      >
        {num}
      </span>
      {tag ? (
        <span className={`text-xs font-semibold leading-none px-1.5 py-0.5 rounded ${tagCls}`}>{tag}</span>
      ) : null}
    </div>
  );
}

export default function SystemBuildersPanel({
  draws,
  lookbackK,
  onChangeLookbackK,
  includeBonus,
  onLoadIntoPlanner,
  loadedBetNumbers,
}) {
  const [selectedSuggestionId, setSelectedSuggestionId] = useState('s7-recency');
  const [systemFilter, setSystemFilter] = useState(7); // default: System 7 suggestions only

  const suggestions = useMemo(
    () => buildSystemSuggestions(draws || [], lookbackK, includeBonus),
    [draws, lookbackK, includeBonus],
  );
  const baseline = useMemo(
    () => computeWalkForwardBaseline(draws || [], includeBonus),
    [draws, includeBonus],
  );

  const { win, stats, activeCount, sys7, sys8 } = suggestions;
  const allSuggestions = useMemo(() => [...sys7, ...sys8], [sys7, sys8]);
  const visibleSuggestions = useMemo(
    () => allSuggestions.filter((s) => s.sys === systemFilter),
    [allSuggestions, systemFilter],
  );
  const activeSuggestion = visibleSuggestions.find((s) => s.id === selectedSuggestionId) || visibleSuggestions[0] || null;
  const activeSet = useMemo(() => new Set(activeSuggestion ? activeSuggestion.nums : []), [activeSuggestion]);
  const ballWord = includeBonus ? '7 Balls' : '6 Balls';
  const kRow = baseline.byK[lookbackK - 1] || null;
  const shownWin = Math.min(lookbackK, win.length);
  const winPools = useMemo(() => win.map((d) => new Set(drawPool(d, includeBonus))), [win, includeBonus]);

  const changeSystemFilter = (next) => {
    if (next === systemFilter) return; // re-clicking the active switch keeps the current highlight
    setSystemFilter(next);
    const first = next === 7 ? sys7[0] : sys8[0];
    if (first) setSelectedSuggestionId(first.id);
  };

  const nearestLag = (n) => {
    const idx = winPools.findIndex((pool) => pool.has(n));
    return idx >= 0 ? idx + 1 : null;
  };

  const renderCard = (s) => {
    const isSel = activeSuggestion && s.id === activeSuggestion.id;
    const archiveSet = new Set(s.archiveSupportedNums || []);
    const repeats = s.nums.filter((n) => (stats[n - 1]?.hits || 0) >= 2).length;
    const loaded = sameNums(loadedBetNumbers, s.nums);
    const badgeCls = s.sys === 7
      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
      : 'bg-purple-500/15 text-purple-300 border-purple-500/40';
    return (
      <div
        key={s.id}
        className={`min-w-0 rounded-xl border p-3 flex flex-col gap-3 transition-colors ${isSel ? 'border-sky-400 bg-cyan-900/15' : 'border-slate-800 bg-slate-950/70'}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className={`text-xs font-extrabold px-2 py-0.5 rounded-full border ${badgeCls}`}>
              System {s.sys} · S${s.cost}
            </span>
            <strong className="text-sm text-white">{s.label}</strong>
          </div>
          <span className="text-xs text-slate-400">{plural(repeats, 'repeat')} (2+×)</span>
        </div>

        <div className="flex flex-wrap gap-x-2 gap-y-2">
          {s.nums.map((n) => {
            const isArchive = archiveSet.has(n);
            const lag = nearestLag(n);
            const hits = stats[n - 1]?.hits || 0;
            return (
              <Ball
                key={n}
                num={n}
                tone={hits >= 2 ? 'match' : 'default'}
                dashed={isArchive}
                tag={isArchive ? 'Archive' : lag ? `L${lag}` : null}
                tagTone={isArchive ? 'archive' : 'lag'}
              />
            );
          })}
        </div>

        <p className="text-xs text-slate-400 leading-snug">{s.note}</p>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setSelectedSuggestionId(s.id)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${isSel ? 'bg-sky-600/30 border-sky-400 text-sky-100' : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'}`}
          >
            {isSel ? 'Inspecting Source ➔' : 'Highlight Source'}
          </button>
          <button
            type="button"
            onClick={() => onLoadIntoPlanner && onLoadIntoPlanner(s.nums.slice(), { id: s.id, label: s.label, sourceDrawNos: (Array.isArray(s.sourceDrawNos) && s.sourceDrawNos.length ? s.sourceDrawNos : win.map((d) => d.drawNo)).slice() })}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${loaded ? 'bg-emerald-600/30 border-emerald-400 text-emerald-100' : 'bg-blue-600 hover:bg-blue-500 border-blue-500 text-white'}`}
          >
            {loaded ? 'Loaded ✓' : 'Load into Planner'}
          </button>
        </div>
      </div>
    );
  };

  const fmt = (v, d = 3) => (Number.isFinite(v) ? v.toFixed(d) : '—');

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 md:p-6 shadow-xl space-y-4 min-w-0">
      <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-lg font-bold text-white">
            Suggested System {systemFilter} ⬅ Last {plural(shownWin, 'Draw')}{win.length < lookbackK ? ` of ${lookbackK} requested` : ''}
          </h3>
          <p className="text-xs text-slate-400 mt-1">
            Suggested combinations on the left; the {plural(shownWin, 'recent source draw')} driving them on the right — Band and Cluster also weigh archive-wide co-occurrence.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <span className="text-xs font-semibold text-slate-400">Draw lookback</span>
          <div className="flex gap-1">
            {K_OPTIONS.map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => onChangeLookbackK && onChangeLookbackK(k)}
                aria-pressed={k === lookbackK}
                className={`w-9 h-9 rounded-lg text-xs font-bold border transition ${k === lookbackK ? 'bg-blue-600 border-blue-400 text-white' : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'}`}
              >
                {k}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="bg-slate-950/80 border border-slate-700 rounded-lg px-3 py-2.5 text-xs text-slate-400 leading-relaxed space-y-1.5">
        <p>
          <strong className="text-slate-200">Honest framing:</strong> builders rank numbers by recency, decade-band
          balance, or archive co-occurrence over the last {plural(shownWin, 'draw')} ({activeCount} active balls). Every
          System 7 (<code className="text-emerald-300">S$7</code>, 7 lines) or System 8 (<code className="text-purple-300">S$28</code>,
          28 lines) line carries identical <code className="text-slate-200">1 in 13,983,816</code> odds.{' '}
          <span className="text-slate-300">{ballWord}</span> changes the lookback pool only, not prize odds.
        </p>
        {kRow ? (
          <p>
            Walk-forward backtest ({kRow.intervals} intervals at K={kRow.k}, {ballWord}): System 7 averages{' '}
            <code className="text-emerald-300">{fmt(kRow.sys7AvgHits)}</code> main hits (vs{' '}
            <code className="text-slate-200">{RANDOM_S7.toFixed(3)}</code> random); System 8 averages{' '}
            <code className="text-purple-300">{fmt(kRow.sys8AvgHits)}</code> (vs{' '}
            <code className="text-slate-200">{RANDOM_S8.toFixed(3)}</code> random).
          </p>
        ) : (
          <p className="text-amber-300">Need at least K+1 draws for walk-forward baseline.</p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Suggested system">
        <span className="text-xs font-semibold text-slate-400">Show suggestions</span>
        {[7, 8].map((sys) => {
          const empty = (sys === 7 ? sys7 : sys8).length === 0;
          return (
            <button
              key={sys}
              type="button"
              aria-pressed={systemFilter === sys}
              disabled={empty}
              onClick={() => changeSystemFilter(sys)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/60 disabled:opacity-40 ${systemFilter === sys ? 'bg-blue-600 border-blue-400 text-white' : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'}`}
            >
              System {sys}
            </button>
          );
        })}
      </div>

      {allSuggestions.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-6 text-center text-sm text-slate-400">
          No draws available to build System 7 or System 8 suggestions.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] gap-4 items-start">
          <div className="flex flex-col gap-3 min-w-0">
            <div className={`text-xs font-extrabold uppercase tracking-wide ${systemFilter === 7 ? 'text-emerald-300' : 'text-purple-300'}`}>
              System {systemFilter} Suggestions ({systemFilter === 7 ? '7 lines · S$7' : '28 lines · S$28'})
            </div>
            {visibleSuggestions.map(renderCard)}
            {visibleSuggestions.length === 0 ? (
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-6 text-center text-sm text-slate-400">
                No suggestions match this filter.
              </div>
            ) : null}
          </div>

          <div className="flex flex-col gap-3 min-w-0">
            <div className="text-xs font-extrabold uppercase tracking-wide text-blue-300">
              ⬅ Source Draws (Last {shownWin}{win.length < lookbackK ? ` of ${lookbackK} requested` : ''}){activeSuggestion ? ` · Highlighting ${activeSuggestion.label}` : ''}
            </div>
            {win.map((d, idx) => {
              const lag = idx + 1;
              const pool = drawPool(d, includeBonus);
              const hitCount = pool.filter((n) => activeSet.has(n)).length;
              return (
                <div
                  key={d.drawNo}
                  className={`min-w-0 rounded-xl border p-3 flex flex-col gap-2 bg-slate-950/70 ${hitCount >= 2 ? 'border-sky-500/50' : 'border-slate-800'}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs">
                    <span className="font-semibold text-white">L{lag} · Draw #{d.drawNo}</span>
                    <span className="text-slate-400">
                      {d.date} · <strong className="text-amber-300">{hitCount} in combo</strong>
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {d.numbers.map((n) => (
                      <Ball key={n} num={n} tone={activeSet.has(n) ? 'match' : 'default'} dimmed={!activeSet.has(n)} />
                    ))}
                    {includeBonus ? (
                      <>
                        <span className="text-xs font-bold text-slate-500">+</span>
                        <Ball
                          num={d.additional}
                          tone={activeSet.has(d.additional) ? 'addMatch' : 'add'}
                          dimmed={!activeSet.has(d.additional)}
                        />
                      </>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="min-w-0">
        <div className="text-xs font-extrabold uppercase tracking-wide text-slate-300 mb-2">
          Reality Check · Live Walk-Forward Baseline ({baseline.totalDraws} draws, {ballWord})
        </div>
        <div className="overflow-x-auto rounded-lg border border-slate-800">
          <table className="w-full text-xs tabular-nums border-collapse">
            <thead>
              <tr className="text-slate-400 uppercase tracking-wide">
                <th className="text-left font-bold px-2 py-2">Lookback</th>
                <th className="text-right font-bold px-2 py-2">Intervals</th>
                <th className="text-right font-bold px-2 py-2">Avg Basket</th>
                <th className="text-right font-bold px-2 py-2">Actual Overlap</th>
                <th className="text-right font-bold px-2 py-2">Random Exp.</th>
                <th className="text-right font-bold px-2 py-2">Sys 7 Hits</th>
                <th className="text-right font-bold px-2 py-2">Sys 8 Hits</th>
              </tr>
            </thead>
            <tbody>
              {K_OPTIONS.map((k) => {
                const row = baseline.byK[k - 1];
                const active = k === lookbackK;
                const rowCls = `border-t border-slate-800 ${active ? 'bg-blue-600/20 text-white font-bold' : 'text-slate-300'}`;
                const label = `Last ${plural(k, 'draw')}`;
                if (!row) {
                  return (
                    <tr key={k} className={rowCls}>
                      <td className="text-left px-2 py-2 whitespace-nowrap">{label}</td>
                      <td className="text-right px-2 py-2 text-slate-500" colSpan={6}>
                        — insufficient history (need {k + 1}+ draws)
                      </td>
                    </tr>
                  );
                }
                return (
                  <tr key={k} className={rowCls}>
                    <td className="text-left px-2 py-2 whitespace-nowrap">{label}</td>
                    <td className="text-right px-2 py-2">{row.intervals}</td>
                    <td className="text-right px-2 py-2 whitespace-nowrap">{fmt(row.avgBasket, 2)} / 49</td>
                    <td className="text-right px-2 py-2">{fmt(row.actualAvg)}</td>
                    <td className="text-right px-2 py-2">{fmt(row.expectedAvg)}</td>
                    <td className="text-right px-2 py-2">{fmt(row.sys7AvgHits)}</td>
                    <td className="text-right px-2 py-2">{fmt(row.sys8AvgHits)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
