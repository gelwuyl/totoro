import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FourDigitNumber, isSweepDay } from '../shell/DigitBox.jsx';
import { FOURD_SEED_DRAWS } from './seedDraws.js';
import { permCount } from '../engines/fourd/betMath.js';
import { NUMBER_SPACE } from '../engines/fourd/constants.js';
import {
  slipSummary, slipFrontier, slipCombinedPayouts, slipReplayCurve,
  legNotOffered, legEmpty, LEG_TYPES, MAX_STAKE, normalizeStake,
  createBetGrid, toggleBetType, setBetStake, selectedLegsFromGrid,
  rebalanceBetGrid, applyAddIbet, serializeBetGrid, draftForValue, offerForSlip,
} from '../engines/fourd/slip.js';
import {
  validateDrawRecord,
  shouldAcceptHostedArchive,
  analyzeDraws,
  numberContextFromAnalysis,
  pct,
} from '../engines/fourd/drawStats.js';
import InsightsExplorer from './InsightsExplorer.jsx';

// 4D analyzer — full UI over the verified engines. Every displayed number is
// read straight out of an engine function (the quality bar: UI matches engines
// to the cent). House rules shown everywhere: fixed odds per $1 (Big 65.9¢ /
// Small 58.0¢), draws are independent, nothing here predicts the next draw.

const TABS = [
  { id: 'planner', label: '🎯 Bet & Planner', shortLabel: 'Bet & Plan' },
  { id: 'insights', label: '💠 Insights & Fairness', shortLabel: 'Insights' },
  { id: 'records', label: '📜 Records', shortLabel: 'Records' },
  { id: 'data', label: '📂 Data & Sync', shortLabel: 'Data' },
];

const BET_TYPE_LABELS = {
  ordinary: 'Ordinary',
  system: 'System Entry',
  ibet: 'iBet',
  roll: '4D Roll',
};

// ---------- formatting helpers (display only — values come from engines) ----

const money = (n) => '$' + (Number.isInteger(n) ? String(n) : n.toFixed(2));
const chancePct = (p) => `${(p * 100).toFixed(2).replace(/\.?0+$/, '')}%`;

function Stat({ label, value, sub, accent = 'text-white' }) {
  return (
    <div className="bg-slate-950/60 border border-slate-800 rounded-lg p-3">
      <div className="text-[12px] uppercase tracking-wider text-slate-400 font-semibold">{label}</div>
      <div className={`text-lg font-bold ${accent} mt-0.5 font-mono`}>{value}</div>
      {sub && <div className="text-[12px] text-slate-400 mt-0.5">{sub}</div>}
    </div>
  );
}

// ---------- Draw card (Records + reused in Insights examples) ---------------

function DrawCard({ draw }) {
  return (
    <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 sm:p-4 shadow-lg">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-sm font-bold text-white">Draw {draw.drawNo}</span>
        <span className="text-xs text-slate-500">{draw.date}</span>
        {(draw.isSweepDay ?? isSweepDay(draw.date)) && (
          <span
            className="text-[12px] bg-amber-500/15 text-amber-300 border border-amber-500/40 px-2 py-0.5 rounded-full font-semibold"
            title="Singapore Sweep day: these results are the last 4 digits of Sweep prizes, not machine draws — excluded from fairness statistics."
          >
            Sweep day
          </span>
        )}
      </div>
      <div className="mt-3 space-y-2">
        {[['1st', draw['1st'], 'emerald'], ['2nd', draw['2nd'], 'slate'], ['3rd', draw['3rd'], 'slate']].map(([label, val, accent]) => (
          <div key={label} className="flex items-center gap-3">
            <span className="text-xs text-slate-400 w-8 font-semibold">{label}</span>
            <FourDigitNumber value={val} accent={accent} />
          </div>
        ))}
      </div>
      <details className="mt-3 group">
        <summary className="text-xs text-slate-400 hover:text-slate-200 cursor-pointer select-none font-semibold">
          Starter &amp; Consolation
        </summary>
        <div className="mt-2">
          <div className="text-[12px] uppercase tracking-wider text-slate-400 font-semibold">Starter</div>
          <div className="flex flex-wrap gap-1.5 mt-1">
            {draw.starter.map((n, i) => (
              <span key={`${n}-${i}`} className="font-mono text-xs bg-slate-800 text-slate-300 border border-slate-700 rounded px-1.5 py-0.5">{n}</span>
            ))}
          </div>
          <div className="text-[12px] uppercase tracking-wider text-slate-400 font-semibold mt-2">Consolation</div>
          <div className="flex flex-wrap gap-1.5 mt-1">
            {draw.consolation.map((n, i) => (
              <span key={`${n}-${i}`} className="font-mono text-xs bg-slate-800/60 text-slate-400 border border-slate-700/70 rounded px-1.5 py-0.5">{n}</span>
            ))}
          </div>
        </div>
      </details>
    </div>
  );
}

// ---------- TAB 1: Bet & Planner (v2.1) --------------------------------------

// Ratified v2.1 shape: ONE number at a time; every bet on it is a "leg" with
// Big + Small amounts on the same slip; ONE combined summary card (cost +
// up-to + next draw + chances + honest-price line); per-leg payout tables; a
// combined archive replay; and a budget card that mirrors the bets live and
// rebalances money WITHOUT ever changing bet types. Every displayed figure is
// read from the engines (src/engines/fourd/slip.js → betMath/testBench) — the
// component performs no bet math of its own.

const STYLE_CHIPS = [
  { id: 'odds', label: 'iBet vs all-Big', title: 'Compares your current slip, all-in iBet Big and all-Big at the same price; offers or moves only when any-prize chance rises.' },
  { id: 'swing', label: 'Biggest swing' },
  { id: 'smooth', label: 'Smoother ride' },
  { id: 'both', label: 'Both pools 2:1' },
];

function Chip({ on = false, add = false, onClick, title, children }) {
  const styles = on
    ? 'border-emerald-500 bg-emerald-500/10 text-emerald-300'
    : add
      ? 'border-dashed border-emerald-800 bg-slate-950/60 text-emerald-300 hover:bg-emerald-900/30'
      : 'border-slate-700 bg-slate-950/60 text-slate-400 hover:text-slate-200 hover:border-slate-500';
  return (
    <button type="button" onClick={onClick} title={title} aria-pressed={on || undefined}
      className={`text-xs font-bold px-3 py-1.5 rounded-full border transition ${styles}`}>
      {children}
    </button>
  );
}

function DigitInputs({ digits, setDigits }) {
  // Partial-acceptance note for pastes/autofill, shown only while the boxes
  // still hold the digits it describes (key = the digits string it produced).
  const [pasteNote, setPasteNote] = useState(null); // { text, key } | null

  const focusBox = (idx) => {
    const el = document.getElementById(`planner-digit-${idx}`);
    if (el) { el.focus(); el.select(); }
  };

  const handle = (i, raw, verb, fromPaste = false) => {
    const clean = raw.replace(/\D/g, '');
    if (!clean) {
      setDigits(ds => { const next = ds.slice(); next[i] = ''; return next; });
      setPasteNote(null);
      return;
    }
    // A single typed digit — or an IME/append that leaves the box's old digit in
    // front (raw "88" from old "8" + typed "8") — touches only this box, so one
    // keystroke can never clobber the next box. Pasted text always distributes,
    // even when its first digit happens to equal the focused box's digit.
    if (!fromPaste && (clean.length === 1 || (clean.length === 2 && clean[0] === digits[i]))) {
      const d = clean.slice(-1);
      setDigits(ds => { const next = ds.slice(); next[i] = d; return next; });
      setPasteNote(null);
      if (i < 3) focusBox(i + 1);
      return;
    }
    if (clean.length >= 4) {
      // Any 4+ digit string is a whole 4D number: fill all four boxes, ignore extras.
      const next = clean.slice(0, 4).split('');
      const extra = clean.length - 4;
      setDigits(next);
      setPasteNote(extra > 0
        ? { text: `${verb} "${clean}" — filled ${next.join('')}; ${extra} extra digit${extra === 1 ? '' : 's'} ignored`, key: next.join('') }
        : null);
      focusBox(3);
      return;
    }
    // 1–3 digits: fill from the focused box forward; anything past box 4 is ignored.
    const take = Math.min(clean.length, 4 - i);
    const next = digits.slice();
    for (let k = 0; k < take; k += 1) next[i + k] = clean[k];
    const overflow = clean.slice(take);
    setDigits(next);
    setPasteNote(overflow.length > 0
      ? { text: `${verb} "${clean}" into ${take === 1 ? 'box' : 'boxes'} ${i + 1}${take > 1 ? `–${i + take}` : ''} — "${overflow}" doesn't fit, ignored`, key: next.join('') }
      : null);
    // Continue at the next empty box so the next typed digit appends rather
    // than overwriting the digit just filled; if the fill reached box 4, stay there.
    focusBox(i + take < 4 ? i + take : i + take - 1);
  };

  const onPaste = (i, e) => {
    e.preventDefault();
    const text = e.clipboardData?.getData('text') || '';
    if (text.replace(/\D/g, '')) handle(i, text, 'Pasted', true);
  };

  return (
    <>
      <div className="flex gap-2 mt-3">
        {digits.map((d, i) => (
          <input
            key={i}
            id={`planner-digit-${i}`}
            value={d}
            inputMode="numeric"
            autoComplete="off"
            aria-label={`Digit ${i + 1}`}
            onChange={(e) => handle(i, e.target.value, 'Entered')}
            onPaste={(e) => onPaste(i, e)}
            onFocus={(e) => e.target.select()}
            className={`w-14 h-16 text-center text-3xl font-extrabold bg-slate-950 border-[1.5px] rounded-xl text-slate-100 outline-none transition focus:border-emerald-500 focus:ring-[3px] focus:ring-emerald-500/20 ${d ? 'border-emerald-600' : 'border-slate-700'}`}
          />
        ))}
      </div>
      {pasteNote && pasteNote.key === digits.join('') && (
        <p className="text-[12px] text-amber-300/90 mt-2">{pasteNote.text}</p>
      )}
    </>
  );
}

// One Big/Small stake input for a revealed bet-type row. Holding a focus-only
// draft bound to its baseValue lets $0 clear to placeholder "0" on focus/
// backspace so typing 5 never produces "05", while external updates (e.g.
// Budget check) invalidate the draft synchronously during render.
function StakeInput({ type, pool, value, onChange }) {
  const [draft, setDraft] = useState(null);
  const activeDraft = draftForValue(draft, value);
  useEffect(() => {
    if (draft && draft.baseValue !== value) setDraft(null);
  }, [draft, value]);
  const cap = pool === 'big' ? 'Big' : 'Small';
  const accent = pool === 'big' ? 'border-l-sky-400' : 'border-l-pink-400';
  const labelCls = pool === 'big' ? 'text-sky-300' : 'text-pink-300';
  const shown = activeDraft !== null ? activeDraft : String(value);
  return (
    <label className={`block border border-slate-800 border-l-[3px] ${accent} rounded-lg px-1.5 sm:px-2 py-1 sm:py-1.5 bg-slate-950 min-w-0 transition focus-within:border-emerald-500 focus-within:ring-2 focus-within:ring-emerald-500/70`}>
      <span className={`block text-[12px] font-extrabold tracking-wider uppercase ${labelCls}`}>{cap} $</span>
      <input
        type="number"
        min="0"
        max={MAX_STAKE}
        step="1"
        inputMode="numeric"
        autoComplete="off"
        placeholder="0"
        value={shown}
        aria-label={`${BET_TYPE_LABELS[type]} ${cap} amount`}
        onFocus={(e) => {
          setDraft({ text: value === 0 ? '' : String(value), baseValue: value });
          if (value > 0) e.target.select();
        }}
        onChange={(e) => {
          const raw = e.target.value;
          const nextVal = normalizeStake(raw);
          setDraft({ text: raw === '' ? '' : String(nextVal), baseValue: nextVal });
          onChange(raw);
        }}
        onBlur={() => setDraft(null)}
        className={`w-full bg-transparent outline-none text-[13px] sm:text-base font-extrabold tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none placeholder:text-slate-400 ${value > 0 ? 'text-slate-100' : 'text-slate-400'}`}
      />
    </label>
  );
}

// Next draw-day from the 4D cadence (Wed/Sat/Sun — matches the archive's
// dates). Deliberately NO cut-off time: the exact sales cut-off is not
// hardcoded anywhere in this app, so "today on a draw day" simply says today.
function nextDrawDate(from = new Date()) {
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const DAY = 24 * 60 * 60 * 1000;
  const start = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  for (let i = 0; i < 7; i++) {
    const d = new Date(start.getTime() + i * DAY);
    const wd = d.getDay(); // 0 Sun · 3 Wed · 6 Sat
    if (wd === 0 || wd === 3 || wd === 6) {
      const label = `${String(d.getDate()).padStart(2, '0')} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
      return { label, today: i === 0, sweep: isSweepDay(label) };
    }
  }
  return null;
}

function PlannerNumberContext({ number, missingDigits, analysis, insightsWindow }) {
  const [open, setOpen] = useState(false);
  const ctx = useMemo(
    () => (missingDigits === 0 ? numberContextFromAnalysis(number, analysis) : null),
    [missingDigits, number, analysis],
  );
  const windowLabel = insightsWindow === 'all'
    ? `All ${analysis.drawsAnalyzed} eligible draws`
    : `Last ${analysis.drawsAnalyzed} eligible draws`;

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-xl sm:rounded-2xl p-3 sm:p-4 shadow-xl space-y-2.5">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-sm sm:text-base font-bold text-white">Number context</h2>
            {missingDigits === 0 && ctx && analysis.drawsAnalyzed > 0 && (
              <span className="text-[12px] text-slate-300 tabular-nums">
                {ctx.structure.label} · <strong className="text-emerald-300">{ctx.exactHits}</strong> exact / <strong className="text-emerald-300">{ctx.familyHits}</strong> family
              </span>
            )}
          </div>
        </div>
        {missingDigits === 0 && ctx && analysis.drawsAnalyzed > 0 && (
          <button
            type="button"
            aria-expanded={open}
            aria-controls="planner-number-context-body"
            onClick={() => setOpen(v => !v)}
            className={`shrink-0 px-2.5 py-1 rounded-lg text-[12px] font-semibold border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
              open
                ? 'border-emerald-500 bg-emerald-500/15 text-emerald-200'
                : 'border-slate-700 bg-slate-950/60 text-slate-200 hover:border-slate-500 hover:text-white'
            }`}
          >
            {open ? 'Hide ▴' : 'Details ▾'}
          </button>
        )}
      </div>

      {missingDigits > 0 ? (
        <p className="text-xs text-slate-300 leading-relaxed">
          Enter all 4 digits to inspect historical context for your number (partial pricing above uses{' '}
          <span className="font-mono font-bold text-white">{number}</span>).
        </p>
      ) : !ctx || analysis.drawsAnalyzed === 0 ? (
        <p className="text-xs text-slate-300 leading-relaxed">
          No eligible non-Sweep draws are loaded to evaluate <span className="font-mono font-bold text-white">{number}</span>.
        </p>
      ) : open && (
        <div id="planner-number-context-body" className="space-y-3 pt-1 border-t border-slate-800/80">
          <div className="flex items-center justify-between gap-2 flex-wrap text-xs text-slate-200">
            <span>
              <span className="font-bold text-white">{ctx.structure.label}</span> · {ctx.permCount} arrangement{ctx.permCount === 1 ? '' : 's'} · family{' '}
              <span className="font-mono font-bold text-white">{ctx.familyKey}</span>
            </span>
            <span className="text-[12px] text-slate-200 bg-slate-950 border border-slate-700 rounded-full px-2.5 py-0.5 font-semibold">
              {windowLabel}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 tabular-nums">
            <div className="bg-slate-950/60 border border-slate-800 rounded-xl px-3 py-2.5">
              <div className="text-xs font-medium text-slate-300">Exact {ctx.number}</div>
              <div className="text-lg font-extrabold text-emerald-300 font-mono mt-0.5">
                {ctx.exactHits} / {ctx.observations}
              </div>
              <div className="text-xs text-slate-300 mt-0.5">
                {ctx.exactHits === 0
                  ? 'Not observed in this window'
                  : `${ctx.exactDrawCount} draw${ctx.exactDrawCount === 1 ? '' : 's'} · last #${ctx.lastSeenDrawNo}`}
              </div>
            </div>
            <div className="bg-slate-950/60 border border-slate-800 rounded-xl px-3 py-2.5">
              <div className="text-xs font-medium text-slate-300">Family {ctx.familyKey}</div>
              <div className="text-lg font-extrabold text-emerald-300 font-mono mt-0.5">
                {ctx.familyHits} / {ctx.observations}
              </div>
              <div className="text-xs text-slate-300 mt-0.5">
                {ctx.familyDrawCount} draw{ctx.familyDrawCount === 1 ? '' : 's'} · {ctx.observedArrangements.length}/{ctx.permCount} seen
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs tabular-nums bg-slate-950/50 border border-slate-800 rounded-xl p-3">
            <div className="space-y-1">
              <div className="font-semibold text-white">Digits in {ctx.number}</div>
              {ctx.digits.map(d => (
                <div key={d.digit} className="flex justify-between text-slate-200">
                  <span className="font-mono font-bold text-white">Digit {d.digit}</span>
                  <span className="font-mono">{d.occurrences} ({pct(d.share, 1)})</span>
                </div>
              ))}
            </div>
            <div className="space-y-1">
              <div className="font-semibold text-white">Pairs in {ctx.number}</div>
              {ctx.pairs.map(p => (
                <div key={p.pair} className="flex justify-between text-slate-200">
                  <span className="font-mono font-bold text-white">{p.pair}</span>
                  <span className="font-mono">{p.hits} / {ctx.observations} ({pct(p.rate, 1)})</span>
                </div>
              ))}
            </div>
          </div>

          {ctx.observedArrangements.length > 0 && (
            <div className="space-y-1 text-xs">
              <div className="font-semibold text-white">Observed arrangements in family {ctx.familyKey}</div>
              <div className="flex flex-wrap gap-1.5">
                {ctx.observedArrangements.map(a => (
                  <span key={a.number} className="font-mono text-xs font-semibold bg-slate-950 border border-slate-700 text-slate-100 px-2 py-0.5 rounded">
                    {a.number} <span className="text-emerald-300">({a.hits}×)</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {ctx.exactDraws.length > 0 && (
            <div className="space-y-1 text-xs">
              <div className="font-semibold text-white">Dated exact hits</div>
              <div className="flex flex-wrap gap-1.5">
                {ctx.exactDraws.map(d => (
                  <span key={d.drawNo} className="font-mono text-xs font-semibold bg-slate-950 border border-slate-700 text-slate-100 px-2 py-0.5 rounded">
                    #{d.drawNo} · {d.date} ({d.items.map(i => i.tierLabel).join(', ')})
                  </span>
                ))}
              </div>
            </div>
          )}

          <p className="text-xs text-slate-300 leading-relaxed">
            Descriptive context only — never changes your bets, stakes, or next-draw odds.
          </p>
        </div>
      )}
    </div>
  );
}

function PlannerTab({
  draws,
  analysis,
  insightsWindow,
  digits,
  setDigits,
  days,
  setDays,
  betGrid,
  setBetGrid,
}) {
  const [budgetNote, setBudgetNote] = useState(null); // { text, number, gridKey } | null
  const [addIbetOffer, setAddIbetOffer] = useState(null); // { amt, number, gridKey } | null
  const [payoutView, setPayoutView] = useState('combined'); // 'combined' | 'byBet'
  const [replayView, setReplayView] = useState('curve'); // 'curve' | 'hits'

  // Blank boxes price as 0 in place (8 _ _ _ prices 8000; 8 _ 8 5 prices 8085;
  // typing 8, 8, 8 into boxes 1–3 prices 8880); a hint counts missing digits.
  const n = digits.map(d => d || '0').join('');
  const missingDigits = digits.filter(d => d === '').length;

  // Canonical lowering: the SELECTED rows only, fixed LEG_TYPES order — the
  // legs array that feeds slipSummary / slipReplayCurve / the payout tables.
  const gridKey = serializeBetGrid(betGrid);
  const legs = useMemo(
    () => selectedLegsFromGrid(betGrid),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [gridKey],
  );
  const selectedTypes = LEG_TYPES.filter(t => betGrid[t]?.selected === true);
  const summary = useMemo(
    () => slipSummary({ number: n, legs, days }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [n, days, gridKey],
  );
  const frontier = useMemo(
    () => slipFrontier({ number: n, legs }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [n, gridKey],
  );
  const combinedPayouts = useMemo(
    () => slipCombinedPayouts({ number: n, legs }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [n, gridKey],
  );
  const activeLegs = legs.filter(l => !legNotOffered(l, n) && !legEmpty(l));
  const replayResult = useMemo(
    () => slipReplayCurve({ number: n, legs, draws }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [n, gridKey, draws],
  );
  const next = nextDrawDate();

  // Bind any raised "Select iBet at $X" offer to the exact (number, gridKey)
  // it was priced for so mismatches hide synchronously during render (zero
  // stale-action window) and clean up after commit.
  const activeOffer = offerForSlip(addIbetOffer, n, gridKey);
  useEffect(() => { setAddIbetOffer(null); }, [n, gridKey]);
  // Budget messages describe the exact slip state they were computed for;
  // hide them synchronously once the number or grid changes so an edited slip
  // never sits under a stale percentage or spend figure.
  const activeNote = budgetNote && budgetNote.number === n && budgetNote.gridKey === gridKey ? budgetNote.text : '';
  const setNote = (text, grid = betGrid) => setBudgetNote(text ? {
    text,
    number: n,
    gridKey: grid === betGrid ? gridKey : serializeBetGrid(grid),
  } : null);

  const plannerTopRef = useRef(null);
  const slipSummaryRef = useRef(null);
  const [summaryBelow, setSummaryBelow] = useState(true);
  const [nearBottom, setNearBottom] = useState(false);
  useEffect(() => {
    const el = slipSummaryRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(
      ([entry]) => {
        setSummaryBelow(!entry.isIntersecting && entry.boundingClientRect.top > 0);
      },
      { threshold: 0.15 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onScroll = () => {
      const doc = document.documentElement;
      const atBottom = window.scrollY > 200
        && window.scrollY + window.innerHeight >= doc.scrollHeight - 180;
      setNearBottom(atBottom);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, []);

  const setStake = (type, pool, raw) => setBetGrid(g => setBetStake(g, type, pool, raw));

  // Budget rebalance — the money movement itself is the pure grid adapter
  // (rebalanceBetGrid); the UI only routes its status to copy. Rows are
  // reshaped/zeroed in place; bet types are never switched for you and
  // deselected rows keep their remembered stakes (ratified points 4 + 7).
  const rebalance = (mode) => {
    const {
      grid, status, total, currentP, candidateP, currentDistinct, candidateDistinct,
      bigP, bigDistinct,
    } = rebalanceBetGrid(betGrid, mode, n);
    if (status === 'offer_ibet') {
      setAddIbetOffer({
        amt: total, number: n, gridKey,
        currentP, candidateP, currentDistinct, candidateDistinct,
      });
      setBudgetNote(null);
      return;
    }
    if (status === 'tie_ibet') {
      setAddIbetOffer(null);
      setNote(`Keeping your current bets — iBet Big at ${money(total)} would give the same any-prize chance (${chancePct(candidateP)} from ${candidateDistinct} numbers), not a higher one.`);
      return;
    }
    if (status === 'worse_ibet') {
      setAddIbetOffer(null);
      setNote(`Keeping your current bets — moving ${money(total)} to iBet Big would lower any-prize chance from ${chancePct(currentP)} (${currentDistinct} numbers) to ${chancePct(candidateP)} (${candidateDistinct} numbers).`);
      return;
    }
    setAddIbetOffer(null);
    if (status === 'empty') {
      setNote('No money to rebalance — set an amount on a bet first.');
      return;
    }
    if (status === 'not_offered') {
      setNote(`iBet isn't offered on ${n} (rule 2.5 — one arrangement). Your bets stay as they are.`);
      return;
    }
    if (status === 'exceeds_cap') {
      setNote(mode === 'odds'
        ? `Moving ${money(total)} into iBet exceeds the ${money(MAX_STAKE)} per-input cap. Your bets stay as they are.`
        : `Combining a bet's pools exceeds the ${money(MAX_STAKE)} per-input cap. Your bets stay as they are.`);
      return;
    }
    setBetGrid(grid);
    if (status === 'moved_to_big') {
      setNote(candidateP == null || candidateDistinct == null
        ? `Moved all ${money(total)} to Big at the same cost — higher any-prize chance (${chancePct(bigP)} from ${bigDistinct} numbers, was ${chancePct(currentP)} from ${currentDistinct} numbers).`
        : `Moved all ${money(total)} to Big at the same cost — higher any-prize chance than iBet Big (${chancePct(bigP)} from ${bigDistinct} numbers vs ${chancePct(candidateP)} from ${candidateDistinct} numbers).`, grid);
    } else if (status === 'moved_to_ibet') {
      setNote(`Moved all ${money(total)} into the iBet bet — it improves your any-prize chance (${chancePct(currentP)} → ${chancePct(candidateP)}, ${currentDistinct} → ${candidateDistinct} numbers). Other bets zeroed (still selected).`, grid);
    } else if (mode === 'swing') {
      setNote(`All ${money(total)} moved to Small — top-3 only, biggest prizes, highest swing.`, grid);
    } else if (mode === 'smooth') {
      setNote(`All ${money(total)} moved to Big — 23 prize places, small wins land more often.`, grid);
    } else {
      const alloc = slipSummary({ number: n, legs: selectedLegsFromGrid(grid) });
      setNote(alloc.smallSpend === 0
        ? `Rounded 2:1 Big:Small — your stake is too small to fund both pools, so all ${money(alloc.bigSpend)} moved to Big.`
        : `Split 2:1 Big:Small within each bet — rounded to ${money(alloc.bigSpend)} Big / ${money(alloc.smallSpend)} Small.`, grid);
    }
  };

  const hasActive = activeLegs.length > 0;
  const costLabel = summary.cost === 0
    ? '$0'
    : money(summary.cost) + (days > 1 ? ` (${days} draws)` : '');
  const upToLabel = summary.costPerDraw === 0 ? '—' : `up to ${money(summary.upTo)}`;
  const anyPct = summary.distinctNumbers > 0 && summary.costPerDraw > 0
    ? `${(summary.pAnyPrize * 100).toFixed(2).replace(/\.?0+$/, '')}%`
    : '—';
  const firstChance = summary.distinctNumbers > 0 && summary.costPerDraw > 0
    ? `1-in-${Math.round(NUMBER_SPACE / summary.distinctNumbers).toLocaleString('en-SG')}`
    : '—';

  const rtpPct = summary.costPerDraw > 0 && summary.rtp !== null
    ? Math.min(100, Math.max(0, summary.rtp * 100))
    : null;
  const edgePct = rtpPct !== null ? Math.max(0, 100 - rtpPct) : null;
  const bigPct = summary.costPerDraw > 0 ? Math.min(100, Math.max(0, (summary.bigSpend / summary.costPerDraw) * 100)) : 0;
  const smallPct = summary.costPerDraw > 0 ? Math.max(0, 100 - bigPct) : 0;
  const dockCostLabel = summary.cost === 0
    ? '$0'
    : money(summary.cost) + (days > 1 ? ` (${days}d)` : '');

  return (
    <div ref={plannerTopRef} className="max-w-[30rem] mx-auto space-y-3 sm:space-y-5 animate-in fade-in duration-300 scroll-mt-4">

      {/* concise subtitle */}
      <p className="text-xs text-slate-300 leading-snug px-0.5">
        One number, any mix of bets — combined slip math &amp; live rebalance.
      </p>

      {/* THE NUMBER */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl sm:rounded-2xl p-3 sm:p-4 shadow-xl">
        <h2 className="text-base font-bold text-white">Your number</h2>
        <DigitInputs digits={digits} setDigits={setDigits} />
        {missingDigits > 0 && (
          <p className="text-[12px] text-amber-300/90 mt-2">
            Pricing <span className="font-mono font-bold">{n}</span> — add {missingDigits} more digit{missingDigits === 1 ? '' : 's'}
          </p>
        )}
        <div className="flex items-center gap-1.5 flex-wrap mt-3">
          <span className="text-[12px] text-slate-400 font-bold tracking-wider uppercase">Enter for</span>
          {[1, 3, 5].map(d => (
            <Chip key={d} on={days === d} onClick={() => setDays(d)}>{d} draw{d > 1 ? 's' : ''}</Chip>
          ))}
        </div>
      </div>

      <PlannerNumberContext
        number={n}
        missingDigits={missingDigits}
        analysis={analysis}
        insightsWindow={insightsWindow}
      />

      {/* BET TYPES (2x2 multi-select grid + inline Quick rebalance) */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl sm:rounded-2xl p-3 sm:p-4 shadow-xl">
        <h2 className="text-base font-bold text-white">Bet Types</h2>
        <p className="text-slate-400 text-xs leading-relaxed mt-0.5">
          Select any mix — every selected type gets its own <b className="text-sky-300">Big</b> and{' '}
          <b className="text-pink-300">Small</b> amount below. Costs add up; the chances combine without double-counting.
        </p>

        <div className="grid grid-cols-2 gap-2 sm:gap-2.5 mt-3">
          {LEG_TYPES.map(type => {
            const isSelected = betGrid[type]?.selected === true;
            return (
              <button key={type} type="button" aria-pressed={isSelected}
                onClick={() => setBetGrid(g => toggleBetType(g, type))}
                className={`relative rounded-xl border-[1.5px] px-3 py-2.5 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${isSelected
                  ? 'border-emerald-500 bg-emerald-500/15 text-emerald-200'
                  : 'border-slate-700 bg-slate-950/60 text-slate-300 hover:border-slate-500 hover:text-white'}`}>
                <span className="block text-sm font-extrabold">{BET_TYPE_LABELS[type]}</span>
                {legNotOffered({ type }, n) && (
                  <span title={`Rule 2.5 — ${n} has one arrangement, so this bet type isn't sold on it`}
                    className="mt-1.5 inline-block text-[12px] font-bold uppercase tracking-wider text-amber-300 bg-amber-500/10 border border-amber-700/50 rounded-full px-2 py-0.5">
                    not offered
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {selectedTypes.length === 0 ? (
          <p className="text-xs text-slate-400 mt-3">Select one or more bet types above to enter Big and Small amounts.</p>
        ) : (
          <div className="space-y-2.5 mt-3">
            {selectedTypes.map(type => {
              const stake = betGrid[type];
              const notOffered = legNotOffered({ type }, n);
              const empty = legEmpty(stake);
              const perms = permCount(n);
              let note;
              if (notOffered) {
                note = <span>Not offered on <b className="text-slate-200">{n}</b> (rule 2.5) — $0 cost; amounts saved.</span>;
              } else if (empty) {
                note = <span>Empty — set a Big or Small amount.</span>;
              } else if (type === 'system') {
                note = <span>All <b className="text-slate-200">{perms} perms</b> at Ordinary table · cost ×{perms}.</span>;
              } else if (type === 'ibet') {
                note = <span>All <b className="text-slate-200">{perms} perms</b> in 1 bet · {perms}-perm group prizes.</span>;
              } else if (type === 'roll') {
                note = <span><b className="text-slate-200">10 numbers</b> (4th digit rolls) · Ordinary table.</span>;
              } else {
                note = <span>Straight bet on <b className="text-slate-200">{n}</b> · Big 23 places, Small top 3.</span>;
              }
              return (
                <div key={type}
                  className={`border rounded-xl p-2 sm:p-3 bg-slate-950/50 ${notOffered ? 'border-amber-700' : 'border-slate-800'}`}>
                  <div className="flex items-center justify-between gap-1.5 sm:gap-2">
                    <span className="text-xs font-extrabold text-slate-200 w-[4.25rem] sm:w-28 shrink-0 leading-tight">{BET_TYPE_LABELS[type]}</span>
                    <div className="grid grid-cols-2 gap-1 sm:gap-2 flex-1 min-w-0 sm:max-w-[16rem]">
                      <StakeInput type={type} pool="big" value={stake.big}
                        onChange={(raw) => setStake(type, 'big', raw)} />
                      <StakeInput type={type} pool="small" value={stake.small}
                        onChange={(raw) => setStake(type, 'small', raw)} />
                    </div>
                  </div>
                  <p className={`text-[12px] leading-snug mt-1.5 ${notOffered ? 'text-amber-300' : empty ? 'text-slate-400' : 'text-slate-300'}`}>
                    {note}
                  </p>
                </div>
              );
            })}
          </div>
        )}

        {/* Inline Quick rebalance (replaces stranded bottom Budget check card) */}
        <div className="border-t border-slate-800 pt-3 mt-3 space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-xs font-bold text-white">Quick rebalance</span>
            <span className="text-[12px] text-slate-300 tabular-nums">
              Mirrors <b className="text-emerald-300">{money(summary.costPerDraw)}/draw</b>
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {STYLE_CHIPS.map(c => (
              <Chip key={c.id} onClick={() => rebalance(c.id)} title={c.title}>{c.label}</Chip>
            ))}
          </div>
          {activeOffer != null ? (
            <div className="space-y-2 pt-1">
              <p className="text-xs text-slate-300 leading-relaxed">
                Your {money(activeOffer.amt)} in iBet Big improves your any-prize chance — it sweeps every arrangement of {n} in one bet
                {Number.isFinite(activeOffer.currentP) && Number.isFinite(activeOffer.candidateP)
                  ? ` (${chancePct(activeOffer.currentP)} → ${chancePct(activeOffer.candidateP)}${activeOffer.currentDistinct != null && activeOffer.candidateDistinct != null ? `, ${activeOffer.currentDistinct} → ${activeOffer.candidateDistinct} numbers` : ''})`
                  : ''}
                . Select it below, or keep your current bets.
              </p>
              <button
                type="button"
                onClick={() => {
                  if (!addIbetOffer || addIbetOffer.number !== n || addIbetOffer.gridKey !== gridKey) return;
                  const movedGrid = applyAddIbet(betGrid, n, activeOffer.amt);
                  setBetGrid(movedGrid);
                  setAddIbetOffer(null);
                  setNote(`iBet selected at ${money(activeOffer.amt)} — other bets zeroed (still selected), total spend unchanged.`, movedGrid);
                }}
                className="text-xs font-bold text-emerald-300 border border-dashed border-emerald-800 bg-slate-950/60 hover:bg-emerald-900/30 px-3 py-1.5 rounded-full transition">
                Select iBet at ${activeOffer.amt}
              </button>
            </div>
          ) : (
            activeNote && <p className="text-xs text-slate-300 leading-relaxed">{activeNote}</p>
          )}
        </div>
      </div>

      {/* RISK VS HIT-CHANCE FRONTIER */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl sm:rounded-2xl p-3 sm:p-4 shadow-xl space-y-2.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 className="text-base font-bold text-white">Risk vs Hit-Chance Frontier</h2>
          <span className={`text-[12px] font-semibold px-2.5 py-0.5 rounded-full border ${
            frontier.referencePool === 'small'
              ? 'border-pink-500/40 bg-pink-500/10 text-pink-200'
              : 'border-sky-500/40 bg-sky-500/10 text-sky-200'
          }`}>
            Unit ticket · {frontier.referencePool === 'small' ? 'Small pool' : 'Big pool'}
          </span>
        </div>
        <p className="text-xs text-slate-300 leading-snug">
          {frontier.isMixed
            ? `Mixed slip — comparing one Big unit ticket of each bet type on ${n} (Small-only bets excluded from Big unit). Hit chance is per ticket; SD and return are per $1. Hit and SD assume the 23 prize slots hold distinct numbers.`
            : `One unit ticket of each of the 4 bet types on ${n}. Hit chance is per ticket and unit costs differ (Unit $ in each row); SD and return are per $1. Hit and SD assume the 23 prize slots hold distinct numbers.`}
          {days > 1 && ` Multi-day (${days}d) scaling is in This slip.`}
        </p>
        {(() => {
          const maxHit = Math.max(0.001, ...frontier.rows.map(r => r.pAnyPrize || 0));
          return (
            <div className="space-y-2">
              {frontier.rows.map(row => {
                const hitPct = row.pAnyPrize != null ? `${(row.pAnyPrize * 100).toFixed(2).replace(/\.?0+$/, '')}%` : null;
                const barPct = row.pAnyPrize != null ? Math.max(4, Math.round((row.pAnyPrize / maxHit) * 100)) : 0;
                return (
                  <div
                    key={row.type}
                    className={`rounded-xl border px-3 py-2.5 transition ${
                      !row.offered
                        ? 'border-amber-700/50 bg-amber-950/20'
                        : row.activeOnSlip
                          ? 'border-emerald-500/70 bg-emerald-500/10'
                          : 'border-slate-800 bg-slate-950/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-extrabold text-white">{BET_TYPE_LABELS[row.type]}</span>
                        {row.activeOnSlip && (
                          <span className="text-[12px] font-bold px-2 py-0.5 rounded-full border border-emerald-500/50 bg-emerald-500/15 text-emerald-200">
                            On slip
                          </span>
                        )}
                        {!row.offered && (
                          <span className="text-[12px] font-bold px-2 py-0.5 rounded-full border border-amber-500/40 bg-amber-500/10 text-amber-300">
                            N/A · Rule 2.5
                          </span>
                        )}
                      </div>
                      {row.offered && (
                        <span className="text-[12px] font-mono font-bold text-emerald-300 tabular-nums">
                          Hit {hitPct}
                        </span>
                      )}
                    </div>
                    {row.offered ? (
                      <>
                        <div className="mt-1.5 h-1.5 rounded-full bg-slate-800 overflow-hidden" aria-hidden="true">
                          <div className="h-full rounded-full bg-emerald-500" style={{ width: `${barPct}%` }} />
                        </div>
                        <div className="mt-1.5 flex items-center justify-between gap-2 flex-wrap text-[12px] text-slate-300 font-mono tabular-nums">
                          <span>Covers {row.distinctCovered} · Unit ${row.unitCost}</span>
                          <span>1st {money(row.maxFirstPrize)} · SD/$1 ${row.sdPerDollar.toFixed(2)} · {(row.rtpPerDollar * 100).toFixed(1)}¢/$1</span>
                        </div>
                      </>
                    ) : (
                      <p className="text-[12px] text-amber-300/90 mt-1">
                        Not offered on {n} (one arrangement only).
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          );
        })()}
      </div>

      {/* COMBINED SUMMARY (merged: price + up-to + next draw + split bars + honest line) */}
      <div ref={slipSummaryRef} id="slip-summary" className="bg-gradient-to-br from-emerald-950 to-slate-900 border border-emerald-800 rounded-xl sm:rounded-2xl p-3 sm:p-4 shadow-xl scroll-mt-4">
        <div className="flex justify-between items-baseline gap-2 flex-wrap">
          <span className="text-[12px] font-extrabold tracking-wider uppercase text-emerald-300">This slip</span>
          <span className="text-2xl font-extrabold text-emerald-300 text-right font-mono tabular-nums break-all">{costLabel}</span>
        </div>
        <div className="flex justify-between items-baseline gap-2 mt-1 flex-wrap">
          <span className="text-[12px] text-slate-300">
            next draw · <b className="text-emerald-300">{next ? next.label : '—'}</b>
            {next?.sweep && <span className="text-amber-300 font-semibold"> · sweep day</span>}
          </span>
          <span className="text-sm sm:text-base font-extrabold text-emerald-200 text-right font-mono tabular-nums break-all">
            {summary.costPerDraw === 0 ? '—' : `${upToLabel} (1st prize)`}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2 mt-3">
          <div className="bg-slate-950/50 border border-emerald-800/30 rounded-xl px-3 py-2">
            <div className="text-base font-extrabold text-slate-100 font-mono tabular-nums">{anyPct}</div>
            <div className="text-[12px] font-bold tracking-wider uppercase text-slate-400 mt-0.5">any-prize chance</div>
            <div className="text-[12px] text-slate-400">
              covers {summary.distinctNumbers} number{summary.distinctNumbers === 1 ? '' : 's'} · per draw
            </div>
          </div>
          <div className="bg-slate-950/50 border border-emerald-800/30 rounded-xl px-3 py-2">
            <div className="text-base font-extrabold text-slate-100 font-mono tabular-nums">{firstChance}</div>
            <div className="text-[12px] font-bold tracking-wider uppercase text-slate-400 mt-0.5">1st-prize chance</div>
            <div className="text-[12px] text-slate-400">same every draw</div>
          </div>
        </div>

        {summary.costPerDraw > 0 && rtpPct !== null && (
          <div className="mt-3 space-y-2.5 border-t border-emerald-800/30 pt-3">
            <div className="space-y-1">
              <div className="flex justify-between items-center gap-2 text-[12px] tabular-nums">
                <span className="text-emerald-300 font-semibold">Expected return {rtpPct.toFixed(1)}%</span>
                <span className="text-slate-400 font-semibold">House edge {edgePct.toFixed(1)}%</span>
              </div>
              <div className="h-2 rounded-full overflow-hidden bg-slate-800 flex" aria-hidden="true">
                <div className="bg-emerald-500 h-full" style={{ width: `${rtpPct}%` }} />
                <div className="bg-slate-600 h-full" style={{ width: `${edgePct}%` }} />
              </div>
            </div>
            <div className="space-y-1">
              <div className="flex justify-between items-center gap-2 text-[12px] tabular-nums flex-wrap">
                <span className="text-sky-300 font-semibold">Big {money(summary.bigSpend)}</span>
                <span className="text-pink-300 font-semibold">Small {money(summary.smallSpend)}</span>
              </div>
              <div className="h-2 rounded-full overflow-hidden bg-slate-800 flex" aria-hidden="true">
                <div className="bg-sky-400 h-full" style={{ width: `${bigPct}%` }} />
                <div className="bg-pink-400 h-full" style={{ width: `${smallPct}%` }} />
              </div>
            </div>
          </div>
        )}

        <div className="mt-3 border-t border-emerald-800/30 pt-3 text-xs leading-relaxed text-slate-300">
          {summary.costPerDraw === 0 || summary.rtp === null
            ? <>Fixed odds: <b className="text-slate-100">Big returns 65.9¢ per $1 · Small 58.0¢</b> — no bet has a positive expected return.</>
            : <>Honest price: every $1 here returns about <b className="text-slate-100">{(summary.rtp * 100).toFixed(1)}¢</b> on
              average (Big 65.9¢ / Small 58.0¢). Expected loss ≈ <b className="text-slate-100">{money(summary.expectedLoss)}</b> on
              this slip — <b className="text-slate-100">no bet has a positive expected return</b>.</>}
        </div>
        {summary.costPerDraw > 0 && (
          <div className="mt-2 text-[12px] text-slate-400 leading-snug">
            Chances and SD assume each draw's 23 prize slots hold distinct numbers. If a draw lists one number in several slots, every slot it fills pays (the replay pays per slot), so treat the chance and risk figures as estimates.
          </div>
        )}
      </div>

      {/* WHAT EACH BET PAYS */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl sm:rounded-2xl p-3 sm:p-4 shadow-xl">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 className="text-base font-bold text-white">
            What each bet pays <span className="text-slate-400 font-semibold text-xs">— per draw</span>
          </h2>
          <div className="inline-flex bg-slate-950 border border-slate-700 rounded-lg p-0.5" role="group" aria-label="Payout view">
            {[
              { id: 'combined', label: 'Combined' },
              { id: 'byBet', label: 'By bet' },
            ].map(v => {
              const active = payoutView === v.id;
              return (
                <button
                  key={v.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setPayoutView(v.id)}
                  className={`px-2.5 py-1 rounded-md text-[12px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                    active ? 'bg-emerald-500 text-slate-950' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {v.label}
                </button>
              );
            })}
          </div>
        </div>
        {activeLegs.length === 0 ? (
          <p className="text-xs text-slate-400 mt-3">No active bets — select a bet type and enter an amount above.</p>
        ) : payoutView === 'combined' ? (
          (() => {
            const showBigCol = combinedPayouts.tiers.some(t => t.big > 0);
            const showSmallCol = combinedPayouts.tiers.some(t => t.small > 0);
            const showTotalCol = showBigCol && showSmallCol;
            const varyingTiers = combinedPayouts.tiers.filter(t => t.outcomes.length > 1);
            const outcomeRanges = varyingTiers
              .map(t => `${t.label.replace(' (per slot)', '')} ${money(t.totalMin)}–${money(t.total)}`)
              .join(', ');
            const coveredCount = combinedPayouts.coveredCount;
            return (
              <div className="mt-2 space-y-2">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400">
                      <th className="text-left py-1.5 font-extrabold tracking-wider uppercase text-[12px]">Prize</th>
                      {showBigCol && (
                        <th className="text-right py-1.5 font-extrabold tracking-wider uppercase text-[12px] text-sky-300">Big win</th>
                      )}
                      {showSmallCol && (
                        <th className="text-right py-1.5 font-extrabold tracking-wider uppercase text-[12px] text-pink-300">Small win</th>
                      )}
                      {showTotalCol && (
                        <th className="text-right py-1.5 font-extrabold tracking-wider uppercase text-[12px] text-emerald-300">Total</th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {combinedPayouts.tiers.map(t => (
                      <tr key={t.key} className="border-b border-slate-800/50 last:border-0">
                        <td className="py-1.5 text-slate-300 text-[12px] font-semibold">{t.label}</td>
                        {showBigCol && (
                          <td className={`py-1.5 text-right font-mono font-bold ${t.big > 0 ? 'text-sky-300' : 'text-slate-600'}`}>
                            {t.big > 0 ? money(t.big) : '—'}
                          </td>
                        )}
                        {showSmallCol && (
                          <td className={`py-1.5 text-right font-mono font-bold ${t.small > 0 ? 'text-pink-300' : 'text-slate-600'}`}>
                            {t.small > 0 ? money(t.small) : '—'}
                          </td>
                        )}
                        {showTotalCol && (
                          <td className={`py-1.5 text-right font-mono font-bold ${t.total > 0 ? 'text-emerald-300' : 'text-slate-600'}`}>
                            {t.total > 0 ? money(t.total) : '—'}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="text-[12px] text-slate-400 leading-relaxed">
                  Per winning slot across active bets: each row is what one slot in that tier pays when the winning number is your exact number {n} — every active bet covers it, so that is the most one slot can pay.{' '}
                  {varyingTiers.length > 0 && <>Across all {coveredCount} covered number{coveredCount === 1 ? '' : 's'} the per-slot payout ranges {outcomeRanges} — any winner other than your exact number is paid only by the bets that cover it. </>}
                  Starter and Consolation pay for every slot your bets fill — a draw has 10 slots of each, can list your number more than once, and several System/iBet/Roll arrangements can each take a slot — so a draw's payout (and the replay below) can exceed one row amount; a Starter or Consolation row can pay nothing for a covered winner when no Big bet covers it (Small bets carry no Starter/Consolation prizes).
                </p>
              </div>
            );
          })()
        ) : (
          <div className="mt-1">
            {combinedPayouts.byLeg.map(leg => {
              const suffix = leg.type === 'system' ? ` · ×${leg.perms} arrangements`
                : leg.type === 'roll' ? ' · ×10 numbers' : '';
              return (
                <div key={leg.type} className="mt-4 first:mt-2">
                  <h3 className="text-sm font-bold text-slate-200">
                    {BET_TYPE_LABELS[leg.type]}{' '}
                    <span className="text-slate-400 font-semibold">· {money(leg.costPerDraw)} per draw{suffix}</span>
                  </h3>
                  <table className="w-full text-xs mt-1.5">
                    <thead>
                      <tr className="border-b border-slate-800 text-slate-400">
                        <th className="text-left py-1.5 font-extrabold tracking-wider uppercase text-[12px]">Prize</th>
                        {leg.hasBig && (
                          <th className="text-right py-1.5 font-extrabold tracking-wider uppercase text-[12px] text-sky-300">Big win</th>
                        )}
                        {leg.hasSmall && (
                          <th className="text-right py-1.5 font-extrabold tracking-wider uppercase text-[12px] text-pink-300">Small win</th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {leg.rows.map(r => (
                        <tr key={r.label} className="border-b border-slate-800/50 last:border-0">
                          <td className="py-1.5 text-slate-300 text-[12px] font-semibold">{r.label}</td>
                          {leg.hasBig && (
                            <td className={`py-1.5 text-right font-mono font-bold ${r.big != null ? 'text-sky-300' : 'text-slate-600'}`}>
                              {r.big != null ? money(r.big) : '—'}
                            </td>
                          )}
                          {leg.hasSmall && (
                            <td className={`py-1.5 text-right font-mono font-bold ${r.small != null ? 'text-pink-300' : 'text-slate-600'}`}>
                              {r.small != null ? money(r.small) : '—'}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="text-[12px] text-slate-400 leading-relaxed mt-1">
                    {leg.type === 'ordinary'
                      ? 'Amounts shown per winning slot. Starter and Consolation pay for every slot your number fills, and an official draw can list the same number more than once.'
                      : leg.type === 'system'
                        ? 'Amounts shown per arrangement per winning slot (Ordinary table). Several of your arrangements can place in Starter or Consolation in the same draw; 1st, 2nd and 3rd can each be won by at most one arrangement.'
                        : leg.type === 'ibet'
                          ? 'Amounts shown per winning arrangement per winning slot (iBet group table). Several of your arrangements can place in Starter or Consolation in the same draw; 1st, 2nd and 3rd can each be won by at most one arrangement.'
                          : 'Amounts shown per rolled number per winning slot (Ordinary table). Several of your 10 rolled numbers can place in Starter or Consolation in the same draw; 1st, 2nd and 3rd can each be won by at most one rolled number.'}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* REPLAY */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl sm:rounded-2xl p-3 sm:p-4 shadow-xl">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 className="text-base font-bold text-white">How this slip has done</h2>
          <div className="inline-flex bg-slate-950 border border-slate-700 rounded-lg p-0.5" role="group" aria-label="Replay view">
            {[
              { id: 'curve', label: 'Curve' },
              { id: 'hits', label: `Hits (${replayResult.hitRows.length})` },
            ].map(v => {
              const active = replayView === v.id;
              return (
                <button
                  key={v.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setReplayView(v.id)}
                  className={`px-2.5 py-1 rounded-md text-[12px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                    active ? 'bg-emerald-500 text-slate-950' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {v.label}
                </button>
              );
            })}
          </div>
        </div>
        <p className="text-slate-400 text-xs leading-relaxed mt-0.5">
          All bets combined, replayed automatically against our archive{days > 1 ? ' — per-draw stakes' : ''}.
        </p>
        <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3.5 mt-3">
          <div className="flex justify-between items-baseline gap-2">
            <span className="text-[12px] font-extrabold tracking-wider uppercase text-slate-400">
              {replayResult.drawsPlayed} archived draws
            </span>
            <span className={`text-lg font-extrabold font-mono tabular-nums ${!hasActive ? 'text-slate-700' : replayResult.net < 0 ? 'text-rose-400' : 'text-emerald-300'}`}>
              {!hasActive ? '—' : (replayResult.net < 0 ? '–' : '+') + money(Math.abs(replayResult.net))}
            </span>
          </div>
          <div className="text-xs text-slate-400 leading-relaxed mt-1 border-t border-slate-800/60 pt-2">
            {hasActive
              ? <>staked <b className="text-slate-200">{money(replayResult.staked)}</b>{' '}
                ({money(replayResult.staked / replayResult.drawsPlayed)} × {replayResult.drawsPlayed}), would have
                won <b className="text-slate-200">{money(replayResult.won)}</b>.</>
              : 'Add an active bet to see the replay.'}
          </div>
        </div>
        {hasActive && replayView === 'curve' && (replayResult.points.length > 0 ? (() => {
          const pts = replayResult.points;
          const lo = Math.min(0, replayResult.minNet);
          const hi = Math.max(0, replayResult.maxNet);
          const span = Math.max(1, hi - lo);
          const W = 320;
          const H = 88;
          const padY = 8;
          const yFor = (val) => padY + ((hi - val) / span) * (H - padY * 2);
          const xFor = (idx) => (pts.length === 1 ? W / 2 : (idx / (pts.length - 1)) * W);
          const poly = pts.map((p, i) => `${xFor(i).toFixed(1)},${yFor(p.cumulativeNet).toFixed(1)}`).join(' ');
          const zeroY = yFor(0);
          const stroke = replayResult.finalNet >= 0 ? '#34d399' : '#fb7185';
          const peakIdx = replayResult.peakDraw
            ? pts.findIndex(p => p.drawNo === replayResult.peakDraw.drawNo)
            : -1;
          return (
            <div className="mt-3 bg-slate-950/60 border border-slate-800 rounded-xl p-3 space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap text-[12px] text-slate-300 tabular-nums">
                <span>Cumulative P&amp;L (#{pts[0].drawNo} → #{pts[pts.length - 1].drawNo})</span>
                {replayResult.peakDraw && (
                  <span className="font-mono text-emerald-300">
                    Peak #{replayResult.peakDraw.drawNo} ({(replayResult.peakDraw.cumulativeNet < 0 ? '–' : '+') + money(Math.abs(replayResult.peakDraw.cumulativeNet))})
                  </span>
                )}
              </div>
              <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-24 block" role="img" aria-label="Cumulative replay profit and loss curve">
                <line x1="0" y1={zeroY} x2={W} y2={zeroY} stroke="#475569" strokeDasharray="4 3" strokeWidth="1" />
                {pts.length > 1 && (
                  <polyline fill="none" stroke={stroke} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" points={poly} />
                )}
                {pts.length === 1 && (
                  <circle cx={xFor(0)} cy={yFor(pts[0].cumulativeNet)} r="3.5" fill={stroke} />
                )}
                {pts.length > 1 && peakIdx >= 0 && (
                  <circle cx={xFor(peakIdx)} cy={yFor(pts[peakIdx].cumulativeNet)} r="3" fill="#34d399" />
                )}
              </svg>
              <div className="flex items-center justify-between gap-2 flex-wrap text-[12px] font-mono text-slate-400 tabular-nums">
                <span>Low {(replayResult.minNet < 0 ? '–' : '+') + money(Math.abs(replayResult.minNet))}</span>
                <span>High {(replayResult.maxNet < 0 ? '–' : '+') + money(Math.abs(replayResult.maxNet))}</span>
                <span className={replayResult.finalNet >= 0 ? 'text-emerald-300 font-bold' : 'text-rose-300 font-bold'}>
                  End {(replayResult.finalNet < 0 ? '–' : '+') + money(Math.abs(replayResult.finalNet))}
                </span>
              </div>
            </div>
          );
        })() : (
          <p className="text-xs text-slate-400 mt-3">No eligible draws in the archive to plot.</p>
        ))}
        {hasActive && replayView === 'hits' && (
          replayResult.hitRows.length ? (
            <div className="space-y-1.5 mt-3">
              {replayResult.hitRows.slice(0, 12).map(h => (
                <div key={h.drawNo} className="flex items-center justify-between gap-2 flex-wrap rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[12px] tabular-nums">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono font-bold text-emerald-200">#{h.drawNo}</span>
                    <span className="text-slate-300">{h.date}</span>
                    <div className="flex flex-wrap gap-1">
                      {h.legs.map((l, idx) => (
                        <span key={`${l.type}-${l.pool}-${idx}`} className="px-1.5 py-0.5 rounded bg-slate-950/80 border border-slate-700 text-slate-200 font-mono">
                          {BET_TYPE_LABELS[l.type]} {l.pool === 'big' ? 'Big' : 'Small'} {money(l.won)}
                        </span>
                      ))}
                    </div>
                  </div>
                  <span className="font-mono font-extrabold text-emerald-300">{money(h.won)}</span>
                </div>
              ))}
              {replayResult.hitRows.length > 12 && (
                <div className="text-[12px] text-slate-400 pt-1">+{replayResult.hitRows.length - 12} more winning draws</div>
              )}
            </div>
          ) : (
            <p className="text-xs text-slate-400 mt-3">
              No wins in the archive — typical: most slips don't hit. The archive replays all {replayResult.drawsPlayed} draws automatically.
            </p>
          )
        )}
        <p className="text-[12px] text-slate-400 leading-relaxed mt-3">{replayResult.honestLine}</p>
      </div>

      {/* Mobile-only Sticky Slip Dock */}
      <div
        role="region"
        aria-label="Live slip summary dock"
        className="fixed bottom-0 inset-x-0 z-40 sm:hidden bg-slate-950/95 backdrop-blur-md border-t border-emerald-700/60 px-3 py-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] shadow-2xl"
      >
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-2 flex-wrap tabular-nums">
              <span className="text-base font-extrabold text-emerald-300 font-mono truncate max-w-full">{dockCostLabel}</span>
              <span className="text-[12px] font-bold text-emerald-200 font-mono truncate max-w-full">
                {summary.costPerDraw === 0 ? 'No active bet' : `up to ${money(summary.upTo)} (1st prize)`}
              </span>
            </div>
            <div className="text-[12px] text-slate-300 tabular-nums truncate">
              {summary.costPerDraw === 0 || summary.rtp === null
                ? 'Big 65.9¢ · Small 58.0¢ per $1'
                : `${anyPct} any-prize · ${(summary.rtp * 100).toFixed(1)}¢/$1`}
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              if (nearBottom) {
                window.scrollTo({ top: 0, behavior: 'smooth' });
              } else if (summaryBelow) {
                slipSummaryRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              } else {
                plannerTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }
            }}
            className="shrink-0 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[12px] font-bold shadow transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            {nearBottom ? 'Back to top ↑' : summaryBelow ? 'View slip ↓' : 'Edit bets ↑'}
          </button>
        </div>
      </div>

    </div>
  );
}

// ---------- TAB 2: Insights & Fairness (InsightsExplorer.jsx) ---------------

// ---------- TAB 4: Data & Sync ----------------------------------------------

const FOURD_CSV_HEADER = ['drawNo', 'date', 'isSweepDay', 'd1st', 'd2nd', 'd3rd',
  ...Array.from({ length: 10 }, (_, i) => `s${i + 1}`),
  ...Array.from({ length: 10 }, (_, i) => `c${i + 1}`)];

// Parse + validate rows in the parse_4d.py CSV schema via validateDrawRecord.
// Returns { draws, skipped, error } — malformed rows are never silently accepted.
function parse4dCsv(text) {
  const lines = text.split(/\r?\n/).filter(l => l.trim() !== '');
  if (lines.length === 0) return { draws: [], skipped: 0, duplicates: 0, error: 'CSV needs a header and at least one draw row.' };
  const firstCells = lines[0].split(',').map(c => c.trim().replace(/^["']|["']$/g, ''));
  let start = 0;
  if (firstCells[0].toLowerCase() === 'drawno') {
    const headerOk = firstCells.length === FOURD_CSV_HEADER.length
      && FOURD_CSV_HEADER.every((name, idx) => firstCells[idx].toLowerCase() === name.toLowerCase());
    if (!headerOk) {
      return { draws: [], skipped: 0, duplicates: 0, error: `CSV header must be ${FOURD_CSV_HEADER.join(',')}.` };
    }
    start = 1;
  } else if (!/^\d+$/.test(firstCells[0])) {
    return { draws: [], skipped: 0, duplicates: 0, error: `CSV must start with the header ${FOURD_CSV_HEADER.join(',')} or with draw rows (drawNo first).` };
  }
  if (lines.length <= start) return { draws: [], skipped: 0, duplicates: 0, error: 'CSV needs a header and at least one draw row.' };
  const draws = [];
  const seen = new Set();
  let skipped = 0;
  let duplicates = 0;
  for (let i = start; i < lines.length; i++) {
    const cols = lines[i].split(',').map(c => c.trim().replace(/^["']|["']$/g, ''));
    if (cols.length !== FOURD_CSV_HEADER.length) { skipped++; continue; }
    if (!/^\d+$/.test(cols[0])) { skipped++; continue; }
    if (cols[2] !== 'true' && cols[2] !== 'false') { skipped++; continue; }
    const nums = cols.slice(3);
    const res = validateDrawRecord({
      drawNo: Number(cols[0]),
      date: cols[1],
      isSweepDay: cols[2] === 'true',
      '1st': nums[0],
      '2nd': nums[1],
      '3rd': nums[2],
      starter: nums.slice(3, 13),
      consolation: nums.slice(13, 23),
    });
    if (!res.ok) { skipped++; continue; }
    if (seen.has(res.draw.drawNo)) { duplicates++; continue; }
    seen.add(res.draw.drawNo);
    draws.push(res.draw);
  }
  if (draws.length === 0) return { draws, skipped, duplicates, error: 'No valid 4D draw rows found. Expected the parse_4d.py schema: drawNo,date,isSweepDay,d1st,d2nd,d3rd,s1..s10,c1..c10.' };
  return { draws, skipped, duplicates, error: null };
}

function DataTab({
  activeDraws,
  onImport,
  source = 'seed',
  importCount = 0,
  refreshState,
  onRefresh,
}) {
  const fileRef = React.useRef(null);
  const [raw, setRaw] = useState('');
  const [message, setMessage] = useState(null); // { kind: 'ok'|'err', text }

  const active = activeDraws;
  const newest = [...active].sort((a, b) => b.drawNo - a.drawNo)[0];
  const sourceTitle = source === 'mixed'
    ? `Hosted + import (${importCount})`
    : source === 'hosted'
      ? 'Hosted archive'
      : source === 'imported'
        ? `Imported (${importCount})`
        : 'Seed snapshot';

  const importText = (text) => {
    const { draws, skipped, duplicates = 0, error } = parse4dCsv(text);
    if (error) { setMessage({ kind: 'err', text: error }); return; }
    onImport(draws);
    setMessage({
      kind: 'ok',
      text: `Merged ${draws.length} validated draw${draws.length === 1 ? '' : 's'} into session overlay${duplicates ? ` · ${duplicates} duplicate draw number${duplicates === 1 ? '' : 's'} dropped` : '' }${skipped ? ` · ${skipped} invalid row${skipped === 1 ? '' : 's'} skipped` : ''}. Local overrides keep precedence across hosted refreshes.`,
    });
  };

  const handleFile = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => { setRaw(ev.target.result); importText(ev.target.result); };
    reader.readAsText(file);
    e.target.value = '';
  };

  const exportCsv = () => {
    const rows = [...active].sort((a, b) => b.drawNo - a.drawNo).map(d => [
      d.drawNo, d.date, (d.isSweepDay ?? isSweepDay(d.date)) ? 'true' : 'false',
      d['1st'], d['2nd'], d['3rd'],
      ...(d.starter || []), ...(d.consolation || []),
    ].join(','));
    const blob = new Blob([[FOURD_CSV_HEADER.join(','), ...rows].join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = '4d_official.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-3 sm:space-y-6 animate-in fade-in duration-300">

      {message && (
        <div className={`p-3 rounded-lg text-xs border ${message.kind === 'err'
          ? 'bg-rose-950/40 border-rose-800 text-rose-300'
          : 'bg-emerald-950/40 border-emerald-800 text-emerald-300'}`}>
          {message.text}
        </div>
      )}

      <div className="bg-slate-900 border border-slate-800 rounded-xl sm:rounded-2xl p-3 sm:p-6 shadow-xl">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h2 className="text-xl font-bold text-white">Database status</h2>
            <p className="text-xs text-slate-400 mt-1">The 4D archive this analyzer is currently running on.</p>
          </div>
          {onRefresh && (
            <button
              type="button"
              disabled={refreshState?.status === 'checking'}
              onClick={onRefresh}
              className="px-3.5 py-2 rounded-lg text-xs font-semibold border border-slate-600 bg-slate-950 text-slate-100 hover:border-emerald-500 hover:text-emerald-200 disabled:opacity-50 transition"
            >
              {refreshState?.status === 'checking' ? 'Checking…' : 'Refresh hosted archive'}
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-4">
          <Stat label="Draws loaded" value={String(active.length)} accent="text-emerald-300" />
          <Stat label="Newest draw" value={newest ? `#${newest.drawNo}` : '—'} sub={newest?.date} />
          <Stat label="Source" value={sourceTitle} sub={source === 'seed' ? 'build-time embed' : importCount > 0 ? 'local import overlay active' : 'merged over embed'} />
          <Stat label="Sweep days" value={String(active.filter(d => d.isSweepDay ?? isSweepDay(d.date)).length)} sub="flagged in schema" />
        </div>
        {(refreshState?.status !== 'idle' && refreshState?.message) ? (
          <div className="mt-3 text-xs text-slate-300 bg-slate-950/60 border border-slate-800 rounded-lg p-3">
            {refreshState.message}
            {refreshState.lastCheckedAt && <span className="text-slate-400"> · Last checked {refreshState.lastCheckedAt}</span>}
          </div>
        ) : refreshState?.lastCheckedAt ? (
          <div className="mt-3 text-xs text-slate-400">
            Last checked {refreshState.lastCheckedAt}
          </div>
        ) : null}
        <div className="mt-4 bg-slate-950/60 border border-slate-800 rounded-lg p-3 text-xs text-slate-400 leading-relaxed">
          The seeded snapshot holds the {FOURD_SEED_DRAWS.length} most recent draws at build time. On open, this page
          fetches the full official archive hosted by the scheduled pipeline below and merges it over the embed; CSV
          imports stay in a session overlay keyed by draw number so local overrides survive hosted refreshes.
        </div>
      </div>

      <div className="bg-slate-900 border border-slate-800 rounded-xl sm:rounded-2xl p-3 sm:p-6 shadow-xl space-y-4 sm:space-y-5">
        <div>
          <h3 className="text-lg font-bold text-white">Import 4D data</h3>
          <p className="text-xs text-slate-400 mt-1">
            Load the <code className="bg-slate-800 px-1 py-0.5 rounded border border-slate-700 text-emerald-300 font-mono">4d_official.csv</code>{' '}
            produced by <code className="bg-slate-800 px-1 py-0.5 rounded border border-slate-700 text-emerald-300 font-mono">parse_4d.py</code>, or paste rows below.
            Every row is validated (draw number, calendar date, Sweep flag, and 23 four-digit numbers).
          </p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <input type="file" ref={fileRef} onChange={handleFile} accept=".csv,.txt" className="hidden" />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="border-2 border-dashed border-slate-700 hover:border-emerald-500/80 rounded-xl p-8 text-center bg-slate-950/40 cursor-pointer transition flex flex-col items-center justify-center space-y-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            <div className="w-12 h-12 bg-emerald-500/10 text-emerald-400 rounded-full flex items-center justify-center text-xl font-bold">📂</div>
            <div className="text-sm font-semibold text-slate-200">Click to select CSV file</div>
            <span className="text-xs text-slate-500">Schema: drawNo, date, isSweepDay, d1st, d2nd, d3rd, s1–s10, c1–c10</span>
          </button>
          <div className="space-y-2">
            <label className="text-xs text-slate-400 font-semibold uppercase">Or paste raw CSV data:</label>
            <textarea rows={6} value={raw} onChange={(e) => setRaw(e.target.value)}
              placeholder={`${FOURD_CSV_HEADER.join(',')}&#10;5519,12 Aug 2026,false,1234,5678,9012,…`}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-xs font-mono text-slate-300 focus:outline-none focus:border-emerald-500" />
            <button onClick={() => importText(raw)} disabled={!raw.trim()}
              className="w-full py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white rounded-lg text-sm font-semibold transition">
              Validate &amp; merge pasted rows
            </button>
          </div>
        </div>
      </div>

      <div className="bg-slate-900 border border-slate-800 rounded-xl sm:rounded-2xl p-3 sm:p-6 shadow-xl space-y-4 sm:space-y-5">
        <div>
          <h3 className="text-lg font-bold text-white">Auto-refresh pipeline</h3>
          <p className="text-xs text-slate-400 mt-1">How this archive grows without anyone touching it.</p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6">
          <div className="bg-slate-950/50 border border-slate-800/80 p-3.5 sm:p-5 rounded-xl flex flex-col items-start justify-between gap-4 h-full">
            <div>
              <h4 className="text-sm font-bold text-slate-200 flex items-center gap-2">🗓️ Scheduled fetch (CI)</h4>
              <p className="text-xs text-slate-400 mt-2 leading-relaxed">
                GitHub Actions runs <code className="bg-slate-800 px-1 rounded text-emerald-300">parse_4d.py</code> on
                Wed/Sat/Sun evenings (Singapore time) after each draw, appending only new draws — old records are never
                rewritten. Sweep-day detection is built into the schema, and the Edge Tester battery re-runs on the
                grown archive automatically.
              </p>
            </div>
            <div className="text-[12px] text-slate-400 leading-relaxed">
              Draws live at one URL each on the official site; the browser cannot fetch them directly (CORS), so the
              pipeline runs server-side and commits the refreshed CSV/JSON.
            </div>
          </div>
          <div className="bg-slate-950/50 border border-slate-800/80 p-3.5 sm:p-5 rounded-xl flex flex-col items-start justify-between gap-4 h-full">
            <div>
              <h4 className="text-sm font-bold text-slate-200 flex items-center gap-2">💾 Export dataset</h4>
              <p className="text-xs text-slate-500 mt-2 leading-relaxed">
                Download the currently loaded database (seed + anything you imported) in the exact pipeline schema.
              </p>
            </div>
            <button onClick={exportCsv}
              className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-sm font-semibold shadow-lg shadow-emerald-600/30 transition flex justify-center items-center gap-2">
              <span>📥</span> Export to CSV
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------- shell -----------------------------------------------------------

function formatCheckTime(date = new Date()) {
  return date.toLocaleTimeString('en-SG', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export default function FourDAnalyzer() {
  const [activeTab, setActiveTab] = useState('planner');
  const [insightsWindow, setInsightsWindow] = useState(30);
  const [plannerDigits, setPlannerDigits] = useState(['8', '8', '8', '5']);
  const [plannerDays, setPlannerDays] = useState(1);
  const [plannerBetGrid, setPlannerBetGrid] = useState(createBetGrid);
  const [recordsLimit, setRecordsLimit] = useState(10);

  const [hostedDraws, setHostedDraws] = useState(null); // null = seed snapshot underneath
  const [importedOverlay, setImportedOverlay] = useState({}); // { [drawNo]: validatedDraw }
  const [invalidHostedCount, setInvalidHostedCount] = useState(0);
  const [refreshState, setRefreshState] = useState({ status: 'idle', lastCheckedAt: null, message: null });
  const hostedRef = React.useRef(null);
  const explicitRefreshStartedRef = React.useRef(false);
  useEffect(() => { hostedRef.current = hostedDraws; }, [hostedDraws]);

  const mergeImportedDraws = (incoming) => {
    setImportedOverlay(prev => {
      const next = { ...prev };
      for (const d of incoming) next[d.drawNo] = d;
      return next;
    });
  };

  const applyHostedPayload = (rows, { explicit = false } = {}) => {
    if (!explicit && explicitRefreshStartedRef.current) return;
    if (!Array.isArray(rows)) {
      if (explicit) {
        setRefreshState({
          status: 'error',
          lastCheckedAt: formatCheckTime(),
          message: 'Refresh failed (invalid archive format) — keeping currently loaded draws and local imports.',
        });
      }
      return;
    }
    const valid = [];
    let invalid = 0;
    for (const row of rows) {
      const res = validateDrawRecord(row);
      if (res.ok) valid.push(res.draw);
      else invalid++;
    }
    if (valid.length === 0) {
      if (explicit) {
        setRefreshState({
          status: 'error',
          lastCheckedAt: formatCheckTime(),
          message: 'Refresh rejected (no valid draw rows) — keeping currently loaded draws and local imports.',
        });
      } else {
        setInvalidHostedCount(invalid);
      }
      return;
    }

    const prevBase = hostedRef.current ?? FOURD_SEED_DRAWS;
    const sizeCheck = shouldAcceptHostedArchive(valid, prevBase);
    if (!sizeCheck.ok) {
      if (sizeCheck.reason === 'duplicates') {
        setRefreshState({
          status: 'error',
          lastCheckedAt: formatCheckTime(),
          message: `Hosted archive has duplicate draw numbers (${valid.length} rows, ${sizeCheck.nextLen} unique) — kept existing archive.`,
        });
      } else if (sizeCheck.reason === 'regressed') {
        setRefreshState({
          status: 'error',
          lastCheckedAt: formatCheckTime(),
          message: `Hosted archive is older than the loaded archive (newest #${sizeCheck.nextMax} vs #${sizeCheck.prevMax}) — kept existing archive.`,
        });
      } else if (sizeCheck.reason === 'dropped') {
        setRefreshState({
          status: 'error',
          lastCheckedAt: formatCheckTime(),
          message: `Hosted archive is missing ${sizeCheck.droppedCount} previously loaded draw(s) (e.g. #${sizeCheck.sample}) — kept existing archive.`,
        });
      } else if (explicit || sizeCheck.reason === 'truncated') {
        setRefreshState({
          status: 'error',
          lastCheckedAt: formatCheckTime(),
          message: `Hosted archive returned fewer draws (${valid.length} vs ${prevBase.length}) — kept existing archive.`,
        });
      }
      return;
    }
    const prevByNo = new Map(prevBase.map(d => [d.drawNo, d]));
    const prevMax = Math.max(0, ...prevByNo.keys());
    const nextMax = Math.max(0, ...valid.map(d => d.drawNo));
    const changedCount = valid.filter(d => {
      const old = prevByNo.get(d.drawNo);
      return !old || JSON.stringify(old) !== JSON.stringify(d);
    }).length;
    const nextNosSet = new Set(valid.map(d => d.drawNo));
    const removedCount = [...prevByNo.keys()].filter(no => !nextNosSet.has(no)).length;

    setHostedDraws(valid);
    setInvalidHostedCount(invalid);

    const checkedAt = formatCheckTime();
    if (!explicit) {
      setRefreshState(prev => (prev.status === 'idle'
        ? { status: 'idle', lastCheckedAt: checkedAt, message: null }
        : prev));
      return;
    }
    if (nextMax > prevMax || changedCount > 0 || removedCount > 0) {
      setRefreshState({
        status: 'advanced',
        lastCheckedAt: checkedAt,
        message: `Hosted archive updated (newest hosted #${nextMax}${invalid ? ` · ${invalid} invalid skipped` : ''}).`,
      });
    } else {
      setRefreshState({
        status: 'unchanged',
        lastCheckedAt: checkedAt,
        message: `No newer draw in hosted archive (checks the deployed archive file, not Singapore Pools directly).${invalid ? ` ${invalid} invalid row(s) skipped.` : ''}`,
      });
    }
  };

  const refreshHostedArchive = () => {
    explicitRefreshStartedRef.current = true;
    setRefreshState(prev => ({ ...prev, status: 'checking', message: 'Checking hosted archive…' }));
    fetch('4d_official.json', { cache: 'no-store' })
      .then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then(rows => applyHostedPayload(rows, { explicit: true }))
      .catch(() => {
        setRefreshState({
          status: 'error',
          lastCheckedAt: formatCheckTime(),
          message: 'Refresh failed — keeping currently loaded draws and local imports.',
        });
      });
  };

  // Phase D: fetch-merge the CI-hosted official archive over the embed on
  // open (TOTO pattern; the embed stays as the offline/blocked fallback).
  // Validate every row before merge; local CSV imports stay in importedOverlay.
  useEffect(() => {
    let cancelled = false;
    fetch('4d_official.json')
      .then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then(rows => { if (!cancelled && !explicitRefreshStartedRef.current) applyHostedPayload(rows, { explicit: false }); })
      .catch(() => {}); // embed remains; Data & Sync explains manual import
    return () => { cancelled = true; };
  }, []);

  const importCount = Object.keys(importedOverlay).length;
  const source = hostedDraws && importCount > 0
    ? 'mixed'
    : hostedDraws
      ? 'hosted'
      : importCount > 0
        ? 'imported'
        : 'seed';

  const activeDraws = useMemo(() => {
    const byNo = new Map(FOURD_SEED_DRAWS.map(d => [d.drawNo, d]));
    if (hostedDraws) {
      for (const d of hostedDraws) byNo.set(d.drawNo, d);
    }
    for (const d of Object.values(importedOverlay)) {
      byNo.set(d.drawNo, d);
    }
    return [...byNo.values()].sort((a, b) => b.drawNo - a.drawNo);
  }, [hostedDraws, importedOverlay]);

  const sweepCount = activeDraws.filter(d => d.isSweepDay ?? isSweepDay(d.date)).length;
  const analysis = useMemo(
    () => analyzeDraws(activeDraws, { window: insightsWindow }),
    [activeDraws, insightsWindow],
  );
  const analysisForInsights = useMemo(
    () => ({ ...analysis, drawsExcludedInvalid: analysis.drawsExcludedInvalid + invalidHostedCount }),
    [analysis, invalidHostedCount],
  );
  const sourceLabel = source === 'mixed'
    ? `Hosted + local import (${importCount})`
    : source === 'hosted'
      ? 'Hosted archive'
      : source === 'imported'
        ? `Imported (${importCount})`
        : 'Seed snapshot';

  const handleUseInPlanner = (exactNumber, opts = null) => {
    if (!/^\d{4}$/.test(String(exactNumber))) return;
    setPlannerDigits(String(exactNumber).split(''));
    // Every CTA lands on a deterministic default leg: the roll CTA promises a
    // 4D Roll bet covering {prefix}0..{prefix}9 (position 3); any other CTA lands
    // on an Ordinary Big $1 ticket on the chosen number — never whichever grid
    // an earlier Roll CTA left behind.
    const betType = opts && opts.betType === 'roll' ? 'roll' : 'ordinary';
    setPlannerBetGrid(setBetStake(toggleBetType(createBetGrid(), betType), betType, 'big', 1));
    setActiveTab('planner');
  };

  return (
    <div className={`space-y-3 sm:space-y-6 ${activeTab === 'planner' ? 'pb-28 sm:pb-0' : ''}`}>

      {/* Section header */}
      <header className="bg-slate-900/90 border border-slate-800 rounded-xl sm:rounded-2xl p-3 sm:p-6 shadow-2xl">
        <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
          <h1 className="text-xl sm:text-2xl md:text-3xl font-extrabold bg-clip-text text-transparent bg-gradient-to-r from-emerald-400 to-teal-300">
            Singapore Pools 4D Analyzer
          </h1>
          <span className="bg-slate-800 text-slate-300 border border-slate-700 text-xs px-2.5 py-1 rounded-full font-semibold">
            {activeDraws.length} draws{sweepCount ? ` · ${sweepCount} sweep` : ''} · {sourceLabel.toLowerCase()}
          </span>
        </div>
        <p className="mt-1.5 text-slate-400 text-xs sm:hidden">
          Fixed odds (Big 65.9¢ / Small 58.0¢) — true slip math, no predictions.
        </p>
        <p className="hidden sm:block mt-2 text-slate-400 text-sm max-w-3xl leading-relaxed">
          Exact bet math for every 4D bet type, fair-statistic insights, and a rigorously tested
          edge lab. Odds are fixed per $1 (Big 65.9¢ / Small 58.0¢ expected) and no draw
          remembers the last one. Nothing here predicts outcomes; the tools show you the true price of a bet.
        </p>
      </header>

      {/* Tab navigation: 1-tap pills on mobile, tab row on >=sm */}
      <div className="grid grid-cols-4 gap-1 sm:hidden bg-slate-900/80 border border-slate-700 rounded-xl p-1" role="group" aria-label="4D section">
        {TABS.map(t => {
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              aria-pressed={active}
              onClick={() => setActiveTab(t.id)}
              className={`py-2 px-1 rounded-lg text-[12px] font-bold text-center transition ${
                active
                  ? 'bg-emerald-600/25 text-emerald-300 border border-emerald-500/50 shadow'
                  : 'text-slate-300 hover:text-white border border-transparent'
              }`}
            >
              {t.shortLabel}
            </button>
          );
        })}
      </div>
      <div className="hidden sm:flex border-b border-slate-800 gap-2 overflow-x-auto pb-1">
        {TABS.map(t => (
          <button
            key={t.id}
            onClick={() => setActiveTab(t.id)}
            className={`px-5 py-3 font-semibold text-base rounded-t-xl transition-all border-b-2 flex items-center gap-2 whitespace-nowrap ${
              activeTab === t.id
                ? 'border-emerald-500 text-emerald-400 bg-slate-900/80'
                : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-900/40'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {activeTab === 'planner' && (
        <PlannerTab
          draws={activeDraws}
          analysis={analysis}
          insightsWindow={insightsWindow}
          digits={plannerDigits}
          setDigits={setPlannerDigits}
          days={plannerDays}
          setDays={setPlannerDays}
          betGrid={plannerBetGrid}
          setBetGrid={setPlannerBetGrid}
        />
      )}
      {activeTab === 'insights' && (
        <InsightsExplorer
          analysis={analysisForInsights}
          insightsWindow={insightsWindow}
          onWindowChange={setInsightsWindow}
          sourceLabel={sourceLabel}
          refreshState={refreshState}
          onRefresh={refreshHostedArchive}
          onUseInPlanner={handleUseInPlanner}
        />
      )}
      {activeTab === 'records' && (() => {
        const sortedRecords = [...activeDraws].sort((a, b) => b.drawNo - a.drawNo);
        const shownRecords = sortedRecords.slice(0, recordsLimit);
        const remainingRecords = Math.max(0, sortedRecords.length - shownRecords.length);
        return (
          <div className="space-y-3 sm:space-y-4 animate-in fade-in duration-300">
            <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-3 sm:p-4 text-xs text-slate-400">
              Showing {shownRecords.length} of {sortedRecords.length} loaded draws (newest first){importCount > 0 ? `, including ${importCount} local import override${importCount === 1 ? '' : 's'}` : ''}. Amber badges mark
              Singapore Sweep days, whose results are Sweep-prize endings rather than machine draws; the
              official public archive (rolling 3 years, no gaps) is fetched automatically on open from the
              pipeline-hosted database.
            </div>
            {shownRecords.map(d => <DrawCard key={d.drawNo} draw={d} />)}
            {(remainingRecords > 0 || recordsLimit > 10) && (
              <div className="flex flex-wrap justify-center items-center gap-2 pt-1">
                {remainingRecords > 0 && (
                  <>
                    <span className="text-[12px] text-slate-500">Showing {shownRecords.length} of {sortedRecords.length}</span>
                    <button
                      type="button"
                      onClick={() => setRecordsLimit(n => n + 25)}
                      className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                    >
                      Show {Math.min(25, remainingRecords)} more
                    </button>
                  </>
                )}
                {recordsLimit > 10 && (
                  <button
                    type="button"
                    onClick={() => setRecordsLimit(10)}
                    className="text-xs font-semibold text-slate-300 hover:text-white underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded"
                  >
                    Collapse to top 10
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })()}
      {activeTab === 'data' && (
        <DataTab
          activeDraws={activeDraws}
          onImport={mergeImportedDraws}
          source={source}
          importCount={importCount}
          refreshState={refreshState}
          onRefresh={refreshHostedArchive}
        />
      )}

    </div>
  );
}
