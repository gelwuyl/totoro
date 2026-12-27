import React, { useEffect, useState } from 'react';
import { FourDigitNumber, isSweepDay } from './DigitBox.jsx';
import { expectedValue } from '../engines/fourd/betMath.js';
import { validateReport, verdictCopy } from '../engines/fourd/signalLab.js';
import { isValidDraw as isValidTotoDraw } from '../engines/toto/lookback.js';
import { validateDrawRecord } from '../engines/fourd/drawStats.js';

// Home dashboard: latest draw from each game + entry cards.
// Reads the hosted JSON databases (same pattern as the analyzers: relative
// fetch, graceful fallback) — deliberately NO imports from TotoAnalyzer.jsx.

function useLatestDraws() {
  const [state, setState] = useState({ toto: null, fourd: null, report: null, totoLoading: true, fourdLoading: true, reportLoading: true });
  useEffect(() => {
    let cancelled = false;
    const get = (url) =>
      fetch(url)
        .then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
        .catch(() => null);
    const newest = (arr, validDraw) => {
      if (!Array.isArray(arr)) return null;
      const valid = arr.filter(validDraw);
      return valid.length ? valid.sort((a, b) => b.drawNo - a.drawNo) : null;
    };
    const common = d => d && typeof d === 'object' && !Array.isArray(d) && Number.isInteger(d.drawNo) && d.drawNo > 0
      && typeof d.date === 'string';
    const validTotoDraw = d => common(d) && isValidTotoDraw(d);
    const validFourdDraw = d => common(d) && validateDrawRecord(d).ok;

    // Each archive and the signal report settle independently: a slow or hung
    // source must never keep the other cards on their loading skeleton.
    get('toto_official.json').then((t) => {
      if (cancelled) return;
      setState(prev => ({ ...prev, toto: newest(t, validTotoDraw), totoLoading: false }));
    });
    get('4d_official.json').then((f) => {
      if (cancelled) return;
      setState(prev => ({ ...prev, fourd: newest(f, validFourdDraw), fourdLoading: false }));
    });
    get('4d_signal_report.json').then((report) => {
      if (cancelled) return;
      setState(prev => ({ ...prev, report: report && validateReport(report).ok ? report : null, reportLoading: false }));
    });
    return () => { cancelled = true; };
  }, []);
  return state;
}

function SkeletonCard() {
  return (
    <div className="bg-slate-900/90 border border-slate-800 rounded-xl sm:rounded-2xl p-3 sm:p-6 shadow-xl animate-pulse">
      <div className="h-4 w-32 bg-slate-800 rounded" />
      <div className="h-10 w-48 bg-slate-800 rounded mt-4" />
      <div className="h-16 bg-slate-800/70 rounded mt-4" />
      <div className="h-10 bg-slate-800/70 rounded mt-4" />
    </div>
  );
}

function TotoBalls({ draw }) {
  return (
    <div className="flex items-center gap-2 flex-wrap mt-3">
      {draw.numbers.map(n => (
        <span key={n} className="w-9 h-9 rounded-full bg-gradient-to-br from-blue-500 to-indigo-600 text-white font-bold flex items-center justify-center text-sm shadow-lg shadow-blue-900/40">
          {n}
        </span>
      ))}
      <span className="w-9 h-9 rounded-full bg-slate-800 border-2 border-amber-400/80 text-amber-300 font-bold flex items-center justify-center text-sm" title="Additional number">
        {draw.additional}
      </span>
    </div>
  );
}

function GameCard({ game }) {
  const isToto = game.id === 'toto';
  const accentText = isToto ? 'text-blue-300' : 'text-emerald-300';
  const accentBorder = isToto ? 'hover:border-blue-500/60' : 'hover:border-emerald-500/60';
  const ctaClass = isToto
    ? 'bg-blue-600 hover:bg-blue-500 shadow-blue-600/30'
    : 'bg-emerald-600 hover:bg-emerald-500 shadow-emerald-600/30';
  const d = game.latest;
  return (
    <div className={`bg-slate-900/90 border border-slate-800 rounded-xl sm:rounded-2xl p-3 sm:p-6 shadow-xl transition ${accentBorder}`}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h2 className={`text-lg font-bold ${accentText}`}>{isToto ? '🎱 TOTO Analyzer' : '🔢 4D Analyzer'}</h2>
        {game.count > 0 && (
          <span className="text-xs bg-slate-800 text-slate-300 px-2.5 py-1 rounded-full border border-slate-700">
            {game.count} draws
          </span>
        )}
      </div>

      {d ? (
        <div className="mt-4">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs text-slate-400 uppercase tracking-wider font-semibold">Latest</span>
            <span className="text-sm font-bold text-white">Draw {d.drawNo}</span>
            <span className="text-xs text-slate-500">{d.date}</span>
            {!isToto && (d.isSweepDay ?? isSweepDay(d.date)) && (
              <span
                className="text-[12px] bg-amber-500/15 text-amber-300 border border-amber-500/40 px-2 py-0.5 rounded-full font-semibold"
                title="Singapore Sweep day: these results are the last 4 digits of Sweep prizes, not machine draws — excluded from fairness statistics."
              >
                Sweep day
              </span>
            )}
          </div>
          {isToto ? (
            <TotoBalls draw={d} />
          ) : (
            <div className="mt-3 space-y-2">
              {[['1st', d['1st'], 'emerald'], ['2nd', d['2nd'], 'slate'], ['3rd', d['3rd'], 'slate']].map(([label, val, accent]) => (
                <div key={label} className="flex items-center gap-3">
                  <span className="text-xs text-slate-400 w-8 font-semibold">{label}</span>
                  <FourDigitNumber value={val} accent={accent} />
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <p className="mt-4 text-sm text-slate-500">Hosted database unavailable (offline or fetch blocked).</p>
      )}

      <button
        onClick={() => game.onOpen()}
        className={`mt-5 w-full py-2.5 text-white rounded-xl text-sm font-semibold shadow-lg transition ${ctaClass}`}
      >
        Open {isToto ? 'TOTO' : '4D'} Analyzer →
      </button>
    </div>
  );
}

export default function HomePage({ onNavigate }) {
  const { toto, fourd, report, totoLoading, fourdLoading, reportLoading } = useLatestDraws();

  const totoLatest = toto ? toto[0] : null;
  const fourdLatest = fourd ? fourd[0] : null;
  const offline = !totoLoading && !fourdLoading && !totoLatest && !fourdLatest;

  return (
    <div className="space-y-3 sm:space-y-6 animate-in fade-in duration-300">

      {offline && (
        <div className="p-3 rounded-xl text-xs border bg-rose-950/40 border-rose-800 text-rose-300">
          Could not load the hosted databases. The analyzers still work from their embedded snapshots.
        </div>
      )}

      <div className="bg-slate-900/90 border border-slate-800 rounded-xl sm:rounded-2xl p-3 sm:p-6 shadow-xl">
        <h1 className="text-2xl md:text-3xl font-extrabold bg-clip-text text-transparent bg-gradient-to-r from-blue-400 via-indigo-400 to-emerald-400">
          Singapore Pools Analyzer
        </h1>
        <p className="mt-2 text-slate-400 text-sm sm:hidden">Bet math and records, not predictions.</p>
        <p className="hidden sm:block mt-2 text-slate-400 text-sm max-w-3xl leading-relaxed">
          One analyzer, two games. Exact bet math, historical records, and honest statistics —
          no prediction, no tips: draws are independent and the odds never change.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {totoLoading
          ? <SkeletonCard />
          : <GameCard game={{ id: 'toto', latest: totoLatest, count: toto ? toto.length : 0, onOpen: () => onNavigate('toto') }} />}
        {fourdLoading
          ? <SkeletonCard />
          : <GameCard game={{ id: '4d', latest: fourdLatest, count: fourd ? fourd.length : 0, onOpen: () => onNavigate('4d') }} />}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
        <div className="bg-slate-900/90 border border-slate-800 rounded-xl sm:rounded-2xl p-3 sm:p-4 shadow-lg">
          <h2 className="text-xs text-slate-400 uppercase tracking-wider font-semibold">Bet Calculator</h2>
          <p className="text-sm text-slate-200 mt-2">4D Ordinary return per $1: Big {(expectedValue('ordinary', 'big') * 100).toFixed(1)}¢ / Small {(expectedValue('ordinary', 'small') * 100).toFixed(1)}¢</p>
          <p className="text-xs text-slate-400 mt-1">Ordinary · System · iBet · 4D Roll</p>
          <button onClick={() => onNavigate('4d')} className="mt-3 text-sm font-semibold text-emerald-300 hover:text-emerald-200">Open 4D →</button>
        </div>
        <div className="bg-slate-900/90 border border-slate-800 rounded-xl sm:rounded-2xl p-3 sm:p-4 shadow-lg">
          <h2 className="text-xs text-slate-400 uppercase tracking-wider font-semibold">Honest statistics</h2>
          <p className="text-xs text-slate-500 mt-2">Hosted archive · Edge report</p>
          <p className="text-sm text-slate-200 mt-1">
            {reportLoading ? 'Loading report…' : report ? (report.battery.length === 0 && report.overall.note ? report.overall.note : `${verdictCopy(report.overall.verdict)} (${report.drawsAnalyzed} draws analyzed)`) : 'Report unavailable or invalid; verdict withheld.'}
          </p>
          <button onClick={() => onNavigate('4d')} className="mt-3 text-sm font-semibold text-emerald-300 hover:text-emerald-200">Open 4D →</button>
        </div>
        <div className="bg-slate-900/90 border border-slate-800 rounded-xl sm:rounded-2xl p-3 sm:p-4 shadow-lg">
          <h2 className="text-xs text-slate-400 uppercase tracking-wider font-semibold">Real records</h2>
          <p className="text-xs text-slate-500 mt-2">Hosted archive</p>
          <p className="text-sm text-slate-200 mt-1">{totoLoading ? 'TOTO: loading…' : totoLatest ? `TOTO #${totoLatest.drawNo} · ${toto.length} draws` : 'TOTO archive unavailable'}</p>
          <p className="text-sm text-slate-200 mt-1">{fourdLoading ? '4D: loading…' : fourdLatest ? `4D #${fourdLatest.drawNo} · ${fourd.length} draws` : '4D archive unavailable'}</p>
          <div className="flex flex-wrap gap-x-4 gap-y-1 mt-3">
            <button onClick={() => onNavigate('toto')} className="text-sm font-semibold text-blue-300 hover:text-blue-200">Open TOTO →</button>
            <button onClick={() => onNavigate('4d')} className="text-sm font-semibold text-emerald-300 hover:text-emerald-200">Open 4D →</button>
          </div>
        </div>
      </div>

    </div>
  );
}
