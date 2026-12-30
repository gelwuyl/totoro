// Snakes & Ladders Timeline — TOTO Past Records panel (ticket #12 / T2).
// Spec: PLAN.md § User Stories (Past Records) + O3/O4/O5/O6/O7/O14 decisions.
//
// Renders the full-archive lookback model (src/engines/toto/lookback.js) as an
// interactive newest-first timeline: L1 ladders, L2-L5 curved snakes, dashed
// Main<->Add crossovers, sticky click-to-trace inspector, and a Reversed Cards view.
// All filtering state (lookbackK / matchFilter / searchQuery / includeBonus)
// is owned by TotoAnalyzerApp and passed down via props.

import React, { useEffect, useMemo, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { computeLookbackRows, drawPool, MAX_K } from '../engines/toto/lookback.js';
import { timelineInspectorState } from './timelineInspector.js';
import { adjacentMatchedBalls, consumeSelectionRevision, showTimelineBody } from './timelineInspector.js';

const PAGE_STEP = 25;

const LAG_COLORS = { 1: '#34d399', 2: '#fbbf24', 3: '#fb7185', 4: '#c084fc', 5: '#38bdf8' };

// Full literal class strings (Tailwind JIT scans the source text).
const LAG_TAG_CLASS = {
  1: 'text-emerald-300 border-emerald-500/70',
  2: 'text-amber-300 border-amber-500/70',
  3: 'text-rose-300 border-rose-500/70',
  4: 'text-purple-300 border-purple-500/70',
  5: 'text-sky-300 border-sky-500/70',
};

const ballBandClass = (num) => {
  if (num <= 10) return 'bg-rose-500/20 text-rose-300 border-rose-500/40';
  if (num <= 20) return 'bg-amber-500/20 text-amber-300 border-amber-500/40';
  if (num <= 30) return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40';
  if (num <= 40) return 'bg-sky-500/20 text-sky-300 border-sky-500/40';
  return 'bg-purple-500/20 text-purple-300 border-purple-500/40';
};

const clampNum = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const plural = (n, word) => (n === 1 ? word : word === 'echo' ? 'echoes' : `${word}s`);
const nearestLagMap = (links) => {
  const map = {};
  links.forEach((lk) => {
    const cur = map[lk.num];
    if (!cur || lk.lag < cur.lag) map[lk.num] = lk;
  });
  return map;
};

const sepCls = 'w-px h-6 bg-slate-700 mx-0.5 shrink-0';

// ---------------------------------------------------------------------------
// Ball
// ---------------------------------------------------------------------------

function TimelineBall({ num, drawNo, isAdd = false, matched = false, lagInfo = null, focused = false, dimmed = false, size = 'md', onBall = null }) {
  const sizeCls = size === 'md' ? 'w-9 h-9 sm:w-10 sm:h-10 text-sm' : 'w-8 h-8 text-[12px]';
  const appearance = focused
    ? 'bg-sky-400 text-slate-950 border-sky-300 ring-4 ring-sky-400/40 scale-110 z-[6]'
    : matched
      ? 'bg-amber-400 text-slate-950 border-amber-300 ring-2 ring-amber-400/30 shadow-lg shadow-amber-500/20'
      : isAdd
        ? 'bg-slate-800 text-slate-200 border-amber-500/50'
        : ballBandClass(num);
  const cls = [
    'relative z-[4] select-none rounded-full inline-flex items-center justify-center font-extrabold border tabular-nums flex-shrink-0 transition-all duration-150 leading-none',
    sizeCls,
    appearance,
    dimmed && !focused ? 'opacity-25' : '',
    onBall ? 'cursor-pointer hover:-translate-y-0.5 hover:scale-105' : 'cursor-default',
  ].filter(Boolean).join(' ');
  const Tag = onBall ? 'button' : 'span';
  const label = `Ball ${num}${isAdd ? ' (Additional)' : ''}${lagInfo ? `, repeats from #${lagInfo.drawNo} (L${lagInfo.lag})` : ''}`;
  return (
    <Tag
      type={onBall ? 'button' : undefined}
      aria-pressed={onBall ? focused : undefined}
      aria-label={onBall ? label : undefined}
      data-draw={drawNo}
      data-ball={num}
      className={cls}
      title={`Ball ${num}${isAdd ? ' (Additional)' : ''}${lagInfo ? ` — repeats from #${lagInfo.drawNo} (L${lagInfo.lag})` : ''}`}
      onClick={onBall ? (e) => { e.stopPropagation(); onBall(num, drawNo); } : undefined}
    >
      {num}
      {lagInfo ? (
        <span
          className={`absolute -top-2 -right-1.5 px-1 rounded-full bg-slate-950 border text-[12px] font-extrabold leading-[1.5] ${LAG_TAG_CLASS[lagInfo.lag] || LAG_TAG_CLASS[5]} ${lagInfo.cross ? 'border-dashed' : ''}`}
        >
          L{lagInfo.lag}
        </span>
      ) : null}
    </Tag>
  );
}

// ---------------------------------------------------------------------------
// Snakes & Ladders row
// ---------------------------------------------------------------------------

function SnakeRow({ row, selected, inWindowLag, focusedBall, lookbackK, includeBonus, newestNo, drawnNearByBall, onSelectDraw, onBall }) {
  const d = row.draw;
  const dimAll = focusedBall !== null;

  // Only show L1..LK badges for links that actually have a drawn SVG connector (F1).
  const near = drawnNearByBall || {};

  // Echo summary grouped by lag (respecting an active ball focus).
  const byLag = {};
  row.links.forEach((lk) => {
    if (dimAll && lk.num !== focusedBall) return;
    const list = byLag[lk.lag] || (byLag[lk.lag] = []);
    if (!list.includes(lk.num)) list.push(lk.num);
  });
  const echoParts = Object.keys(byLag).map(Number).sort((a, b) => a - b)
    .map((lag) => `L${lag}: ${byLag[lag].sort((a, b) => a - b).join(', ')}`);

  const nPriors = row.priorDraws.length;
  // Under a ball focus the pill counts that ball's echo occurrences (one per
  // lag — exactly the chips listed below, so a multi-lag repeat reads "2
  // echoes" and the 3+ highlight stays reachable); without a focus it counts
  // distinct echoed balls (row.matchCount), the Matches-bucket unit.
  const echoCount = dimAll
    ? row.links.filter((lk) => lk.num === focusedBall).length
    : row.matchCount;
  const pairEchoesShown = dimAll
    ? row.pairEchoes.filter((p) => p.nums.includes(focusedBall))
    : row.pairEchoes;
  const pillText = nPriors === 0
    ? 'Window floor'
    : nPriors < lookbackK
      ? `${echoCount} ${plural(echoCount, 'echo')} (L1-L${nPriors} partial)`
      : `${echoCount} ${plural(echoCount, 'echo')} (L1-L${lookbackK})`;

  const cls = [
    'grid grid-cols-1 lg:grid-cols-[minmax(0,104px)_minmax(0,1fr)_minmax(0,168px)] gap-2 lg:gap-3 items-center rounded-xl border p-2.5 min-w-0 transition-colors',
    selected
      ? 'border-sky-500/70 bg-sky-950/30 cursor-pointer'
      : row.isContext
        ? 'border-slate-800/70 border-dashed bg-slate-900/50 cursor-pointer'
        : inWindowLag != null
          ? 'border-amber-500/40 bg-amber-950/10 cursor-pointer hover:border-amber-500/70'
          : 'border-slate-800 bg-slate-900/80 cursor-pointer hover:border-slate-700',
  ].join(' ');


  return (
    <div
      className={cls}
      onClick={() => onSelectDraw(d.drawNo)}
    >
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); onSelectDraw(d.drawNo); }}
        title={`Draw #${d.drawNo} — click to inspect`}
        className="flex flex-row lg:flex-col justify-between lg:justify-start items-center lg:items-start gap-1.5 min-w-0 text-left rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
      >
        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
          <span className="text-sm font-extrabold text-slate-100 tabular-nums">#{d.drawNo}</span>
          {!row.isContext && d.drawNo === newestNo && (
            <span className="px-1.5 rounded-full text-[12px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/40">New</span>
          )}
          {inWindowLag != null && (
            <span className="px-1.5 rounded-full text-[12px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/40">D-{inWindowLag}</span>
          )}
          {row.isContext && (
            <span className="px-1.5 rounded-full text-[12px] font-bold bg-slate-700/40 text-slate-400 border border-slate-600/60">Context</span>
          )}
        </div>
        <span className="text-[12px] text-slate-400 tabular-nums">{d.date}</span>
      </button>

      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
        {d.numbers.map((n) => (
          <TimelineBall
            key={`m${n}`}
            num={n}
            drawNo={d.drawNo}
            size="md"
            matched={row.matched.includes(n)}
            lagInfo={near[n] || null}
            focused={focusedBall === n}
            dimmed={dimAll && n !== focusedBall}
            onBall={onBall}
          />
        ))}
        {includeBonus && (
          <>
            <span className={sepCls} />
            <TimelineBall
              num={d.additional}
              drawNo={d.drawNo}
              size="md"
              isAdd
              matched={row.matched.includes(d.additional)}
              lagInfo={near[d.additional] || null}
              focused={focusedBall === d.additional}
              dimmed={dimAll && focusedBall !== d.additional}
              onBall={onBall}
            />
          </>
        )}
      </div>

      <div className="flex lg:flex-col flex-wrap lg:flex-nowrap items-start lg:items-end gap-1.5 lg:text-right min-w-0">
        <span className={`px-2 py-0.5 rounded-lg text-[12px] font-bold border whitespace-nowrap ${echoCount >= 3 && nPriors > 0 ? 'bg-amber-500/15 text-amber-300 border-amber-500/40' : 'bg-slate-800/80 text-slate-300 border-slate-700'}`}>
          {pillText}
        </span>
        <span className="text-[12px] text-slate-400 break-words min-w-0">
          {echoParts.length ? echoParts.join(' · ') : (nPriors > 0 ? (focusedBall !== null ? `No repeats for ball ${focusedBall}` : 'No repeats') : '—')}
        </span>
        {pairEchoesShown.length > 0 && (
          <span className="text-[12px] text-amber-300/90 break-words min-w-0">
            Pair: {pairEchoesShown.map((p) => `${(dimAll ? [focusedBall, ...p.nums.filter((n) => n !== focusedBall)] : p.nums).join('+')} (#${p.drawNo})`).join(', ')}
          </span>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Reversed pair card
// ---------------------------------------------------------------------------

function ReversedCard({ row, revMode, lookbackK, includeBonus, selected = false, onSelect }) {
  const d = row.draw;
  const maxLag = revMode === 'adjacent' ? 1 : lookbackK;
  const priors = row.priorDraws.slice(0, maxLag);
  if (priors.length === 0) return null;

  // Adjacent mode compares with the single previous LOADED draw (priorDraws[0]).
  const activeMatched = revMode === 'adjacent' ? adjacentMatchedBalls(row, includeBonus) : row.matched;

  const near = revMode === 'basket' ? nearestLagMap(row.links) : {};

  const headerArrow = revMode === 'adjacent'
    ? `Draw #${d.drawNo} ⬅ Draw #${priors[0].drawNo}`
    : `Draw #${d.drawNo} ⬅ ${priors.map((p) => `#${p.drawNo}`).join(', ')}`;

  const smallMatched = (n, key) => (
    <TimelineBall key={key} num={n} drawNo={d.drawNo} size="sm" matched onBall={null} />
  );

  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      onClick={() => { if (onSelect) onSelect(d.drawNo); }}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (onSelect) onSelect(d.drawNo); } }}
      className={`cursor-pointer rounded-xl border p-3 sm:p-3.5 space-y-3 min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/60 ${selected ? 'border-sky-500/70 bg-sky-950/30' : activeMatched.length >= 3 ? 'border-amber-500/40 bg-amber-950/10' : 'border-slate-800 bg-slate-950/60'}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2.5 min-w-0">
        <div className="flex items-center gap-2 flex-wrap min-w-0">
          <span className={`px-2 py-0.5 rounded-lg text-[12px] font-bold border ${activeMatched.length >= 3 ? 'bg-amber-500/20 text-amber-300 border-amber-500/40' : 'bg-slate-800 text-slate-300 border-slate-700'}`}>
            {activeMatched.length} Repeated {plural(activeMatched.length, 'Ball')}
          </span>
          <span className="font-mono text-[12px] sm:text-xs font-bold text-slate-200 truncate">{headerArrow}</span>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
          <span className="text-[12px] text-slate-500">Matched:</span>
          {activeMatched.length
            ? activeMatched.map((n) => smallMatched(n, `mm${n}`))
            : <span className="text-[12px] text-slate-600">None</span>}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 min-w-0">
        <div className="bg-slate-900/70 border border-slate-800 rounded-lg p-3 min-w-0">
          <div className="flex flex-wrap justify-between gap-2 text-[12px] text-slate-500 font-bold mb-2 min-w-0">
            <span className="text-sky-300">Recent Draw #{d.drawNo}</span>
            <span className="tabular-nums">{d.date}</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            {d.numbers.map((n) => (
              <TimelineBall
                key={`r${n}`}
                num={n}
                drawNo={d.drawNo}
                size="sm"
                matched={activeMatched.includes(n)}
                lagInfo={revMode === 'basket' ? (near[n] || null) : null}
              />
            ))}
            {includeBonus && (
              <>
                <span className={sepCls} />
                <TimelineBall
                  num={d.additional}
                  drawNo={d.drawNo}
                  size="sm"
                  isAdd
                  matched={activeMatched.includes(d.additional)}
                  lagInfo={revMode === 'basket' ? (near[d.additional] || null) : null}
                />
              </>
            )}
          </div>
        </div>

        <div className="bg-slate-900/70 border border-slate-800 rounded-lg p-3 min-w-0">
          <div className="flex flex-wrap justify-between gap-2 text-[12px] text-slate-500 font-bold mb-2 min-w-0">
            <span>{revMode === 'adjacent' ? `Prior loaded draw #${priors[0].drawNo}` : `Prior ${priors.length}-Draw Basket`}</span>
            <span className="tabular-nums">{revMode === 'adjacent' ? priors[0].date : `${priors[priors.length - 1].date} → ${priors[0].date}`}</span>
          </div>
          <div className="space-y-2 min-w-0">
            {priors.map((p, i) => (
              <div key={`pl${p.drawNo}`} className="flex items-center gap-2 flex-wrap min-w-0">
                <span className="font-mono text-[12px] text-slate-500 w-16 shrink-0">L{i + 1} #{p.drawNo}</span>
                <div className="flex flex-wrap items-center gap-1 min-w-0">
                  {p.numbers.map((n) => (
                    <TimelineBall key={`p${n}`} num={n} drawNo={p.drawNo} size="sm" matched={activeMatched.includes(n)} />
                  ))}
                  {includeBonus && (
                    <>
                      <span className="w-px h-5 bg-slate-700 mx-0.5 shrink-0" />
                      <TimelineBall num={p.additional} drawNo={p.drawNo} size="sm" isAdd matched={activeMatched.includes(p.additional)} />
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Footer
// ---------------------------------------------------------------------------

function ShowMoreBar({ shown, total, remaining, onMore }) {
  if (remaining <= 0) return null;
  return (
    <div className="flex flex-wrap justify-center items-center gap-2 pt-1">
      <span className="text-[12px] text-slate-500">Showing {shown} of {total}</span>
      <button onClick={onMore} type="button" className="cursor-pointer px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400">Show 25 more</button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

// Inspector placement: inline beneath its row on <lg via a portal, or the
// sticky rail on >=lg (matchMedia 1024px).
function useIsDesktop() {
  const [isDesktop, setIsDesktop] = useState(() => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia('(min-width: 1024px)').matches : true));
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined;
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e) => setIsDesktop(e.matches);
    setIsDesktop(mq.matches);
    if (mq.addEventListener) { mq.addEventListener('change', onChange); return () => mq.removeEventListener('change', onChange); }
    mq.addListener(onChange);
    return () => mq.removeListener(onChange);
  }, []);
  return isDesktop;
}

export default function SnakesLaddersTimeline({
  draws,
  lookbackK,
  onChangeLookbackK,
  includeBonus,
  selectedMatchFilter,
  onChangeMatchFilter,
  searchQuery,
  onChangeSearchQuery,
  selectionResetRevision = 0,
}) {
  const [viewMode, setViewMode] = useState('snakes'); // 'snakes' | 'reversed'
  const [revMode, setRevMode] = useState('basket'); // 'basket' | 'adjacent'
  const [pageSize, setPageSize] = useState(PAGE_STEP);
  const [selectedDrawNo, setSelectedDrawNo] = useState(null);
  const [focusedBall, setFocusedBall] = useState(null);
  const [svgBox, setSvgBox] = useState({ w: 0, h: 0, paths: [] });
  const stageRef = useRef(null);
  const isDesktop = useIsDesktop();
  const [mobileInspectorSlot, setMobileInspectorSlot] = useState(null);
  const [scrollTarget, setScrollTarget] = useState(null);
  const [focusRowTarget, setFocusRowTarget] = useState(null);
  const [focusInspectorTick, setFocusInspectorTick] = useState(0);

  // Full-archive rows. Never slice `draws` before computing links.
  const rows = useMemo(
    () => computeLookbackRows(Array.isArray(draws) ? draws : [], lookbackK, includeBonus),
    [draws, lookbackK, includeBonus],
  );
  const rowByNo = useMemo(() => new Map(rows.map((r) => [r.draw.drawNo, r])), [rows]);
  const newestNo = rows.length ? rows[0].draw.drawNo : null;
  const effectiveFocusedBall = useMemo(() => {
    if (focusedBall === null) return null;
    return rows.some((r) => drawPool(r.draw, includeBonus).includes(focusedBall)) ? focusedBall : null;
  }, [focusedBall, rows, includeBonus]);

  // --- O3: search semantics ------------------------------------------------
  const passesSearch = (row) => {
    const q = (searchQuery || '').trim();
    if (!q) return true;
    const d = row.draw;
    const digits = q.replace(/#/g, '').trim();
    if (/^\d+$/.test(digits)) { // numeric query only: drawNo substring (with or without #) or exact ball hit
      if (String(d.drawNo).includes(digits)) return true;
      const qi = parseInt(digits, 10);
      if (Number.isInteger(qi) && qi >= 1 && qi <= 49 && drawPool(d, includeBonus).includes(qi)) return true;
    }
    if (q && String(d.date || '').toLowerCase().includes(q.toLowerCase())) return true; // date substring
    return false;
  };

  // Adjacent Reversed Cards compare a draw only with the single previous LOADED
  // draw (priorDraws[0], not drawNo - 1), so their match chips/counts and the
  // inspector use the same 1-draw basis instead of the K-draw matchCount.
  const adjacentMode = viewMode === 'reversed' && revMode === 'adjacent';

  // Rows the current view can render as cards: Reversed Cards only compare a
  // draw that has at least one prior; Snakes also renders the archive floor
  // (no prior draw), but only while a search is active or the floor itself is
  // the selected draw (a Repeat-Chain destination). Counts, pagination and the
  // selection fallback all derive from these same rows.
  const viewRows = useMemo(
    () => (viewMode === 'reversed' ? rows.filter((r) => r.priorDraws.length > 0) : rows),
    [rows, viewMode],
  );
  const searchActive = (searchQuery || '').trim() !== '';
  const floorEligible = (r) => r.priorDraws.length > 0
    || (viewMode === 'snakes' && (searchActive || (selectedDrawNo != null && r.draw.drawNo === selectedDrawNo)));
  // Filter chip counts must match the rows actually filterable.
  const countBasis = useMemo(
    () => viewRows.filter((r) => floorEligible(r) && passesSearch(r)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [viewRows, viewMode, searchQuery, selectedDrawNo, includeBonus],
  );
  const lookbackCounts = useMemo(() => {
    const counts = { all: countBasis.length, 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    countBasis.forEach((r) => {
      if (r.priorDraws.length === 0) return; // Window floor: no comparison, not a 0-match result
      const mc = adjacentMode ? adjacentMatchedBalls(r, includeBonus).length : r.matchCount;
      const bucket = mc >= 5 ? 5 : mc;
      counts[bucket] += 1;
    });
    return counts;
  }, [countBasis, adjacentMode, includeBonus]);

  const filteredRows = useMemo(() => {
    if (selectedMatchFilter === null) return countBasis;
    return countBasis.filter((r) => {
      if (r.priorDraws.length === 0) return false; // floor row has no match count to filter on
      const mc = adjacentMode ? adjacentMatchedBalls(r, includeBonus).length : r.matchCount;
      return selectedMatchFilter === 5 ? mc >= 5 : mc === selectedMatchFilter;
    });
  }, [countBasis, selectedMatchFilter, adjacentMode, includeBonus]);

  // --- Pagination (clamps cleanly if the dataset shrinks) -----------------
  // In reversed mode only rows that actually have priors render as cards,
  // so the paging base matches what the active view displays.
  const baseForView = useMemo(
    () => (viewMode === 'reversed' ? filteredRows.filter((r) => r.priorDraws.length > 0) : filteredRows),
    [filteredRows, viewMode],
  );
  const effectivePageSize = Math.min(pageSize, baseForView.length);
  const visibleRows = useMemo(
    () => baseForView.slice(0, effectivePageSize),
    [baseForView, effectivePageSize],
  );
  const remaining = Math.max(0, baseForView.length - effectivePageSize);

  // --- O7: context rows across page/filter boundaries -----------------------
  const renderedRows = useMemo(() => {
    if (viewMode !== 'snakes') return [];
    const visNos = new Set(visibleRows.map((r) => r.draw.drawNo));
    const ctxNos = new Set();
    visibleRows.forEach((r) => {
      r.links.forEach((lk) => { if (!visNos.has(lk.drawNo)) ctxNos.add(lk.drawNo); });
      r.priorDraws.forEach((p) => { if (!visNos.has(p.drawNo)) ctxNos.add(p.drawNo); });
    });
    const out = visibleRows.map((r) => ({ ...r, isContext: false }));
    ctxNos.forEach((no) => {
      const row = rowByNo.get(no);
      if (row) out.push({ ...row, isContext: true });
    });
    return out.sort((a, b) => b.draw.drawNo - a.draw.drawNo);
  }, [viewMode, visibleRows, rowByNo]);

  // The ball trace stays open across page/filter changes and Repeat-Chain clicks
  // as long as the ball exists in the archive (see effectiveFocusedBall); the
  // inspector notes when the ball is not among the visible page rows.
  const ballOnPage = effectiveFocusedBall !== null
    && visibleRows.some((r) => drawPool(r.draw, includeBonus).includes(effectiveFocusedBall));

  // Selection, jump and Repeat-Chain visibility for the inspector come from
  // one pure helper (tested in the engine harness): explicit selections stay
  // inspectable outside the filter, an empty search selects nothing, and an
  // open trace renders and closes independently of draw selection.
  const {
    explicitRow, selectedRow, selectedVisible, canJumpToSelected, chainActive, mobileTopSlot, closeTraceLabel,
  } = useMemo(
    () => timelineInspectorState({
      selectedDrawNo, rowByNo, filteredRows, renderedRows, visibleRows, viewMode, focusedBall: effectiveFocusedBall,
    }),
    [selectedDrawNo, rowByNo, filteredRows, renderedRows, visibleRows, viewMode, effectiveFocusedBall],
  );

  // Window of the selected draw: drawNo -> lag offset badge.
  const selectedWindow = useMemo(() => {
    const map = new Map();
    if (selectedRow) selectedRow.priorDraws.forEach((p, i) => map.set(p.drawNo, i + 1));
    return map;
  }, [selectedRow]);

  // Nearest-lag links of the selected draw, for inspector chips.
  const selectedNear = useMemo(
    () => (selectedRow ? nearestLagMap(selectedRow.links) : {}),
    [selectedRow],
  );

  // --- O4: quick-trace chips, derived from the visible window ---------------
  const quickBalls = useMemo(() => {
    const freq = new Map();
    visibleRows.forEach((r) => r.links.forEach((lk) => {
      freq.set(lk.num, (freq.get(lk.num) || 0) + 1);
    }));
    return [...freq.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 7).map(([n]) => n);
  }, [visibleRows]);

  // Single source of truth for active SVG links AND ball L1..LK badges (F1):
  // a badge renders iff its exact SVG connector is drawn between two rendered rows.
  const activeLinks = useMemo(() => {
    if (viewMode !== 'snakes') return [];
    const renderedNos = new Set(renderedRows.map((r) => r.draw.drawNo));
    const selNo = selectedRow ? selectedRow.draw.drawNo : null;
    const out = [];
    renderedRows.forEach((row) => {
      const toNo = row.draw.drawNo;
      row.links.forEach((lk) => {
        if (!renderedNos.has(lk.drawNo)) return;
        if (effectiveFocusedBall !== null) {
          if (lk.num !== effectiveFocusedBall) return;
        } else if (toNo !== selNo && (row.isContext || lk.lag !== 1)) {
          return;
        }
        out.push({ to: toNo, ...lk });
      });
    });
    return out;
  }, [viewMode, renderedRows, selectedRow, effectiveFocusedBall]);

  const drawnNearByDraw = useMemo(() => {
    const map = new Map();
    activeLinks.forEach((lk) => {
      let byBall = map.get(lk.to);
      if (!byBall) { byBall = {}; map.set(lk.to, byBall); }
      const cur = byBall[lk.num];
      if (!cur || lk.lag < cur.lag) byBall[lk.num] = lk;
    });
    return map;
  }, [activeLinks]);

  const selectDraw = (no) => { setSelectedDrawNo(no); setFocusedBall(null); };
  // Selecting from the Repeat Chain keeps the chain open and brings the draw into
  // view: an in-filter draw beyond the page extends the page; a draw excluded by
  // the filter/search keeps the filters and the inspector offers a one-click jump.
  const selectChainDraw = (no) => {
    const target = rowByNo.get(no);
    if (target && target.priorDraws.length === 0) {
      // The archive floor has no comparison card, so reveal it as a Snakes row
      // (filters cleared, like the excluded-draw jump) instead of selecting a
      // draw the view cannot show.
      onChangeMatchFilter(null);
      onChangeSearchQuery('');
      setViewMode('snakes');
      setSelectedDrawNo(no);
      setPageSize(rows.length);
      setScrollTarget(no);
      return;
    }
    setSelectedDrawNo(no);
    const idx = baseForView.findIndex((r) => r.draw.drawNo === no);
    if (idx >= 0) {
      setPageSize((prev) => Math.max(prev, idx + 1));
      setScrollTarget(no);
    } else if (!isDesktop) {
      // Target excluded by the current filter/search: the inline inspector
      // (with the chain still open) relocates to the top slot, so bring the
      // viewport and keyboard focus to it instead of stranding focus on BODY.
      setFocusInspectorTick((t) => t + 1);
    }
  };
  const jumpToExcludedDraw = (no) => {
    const target = rowByNo.get(no);
    onChangeMatchFilter(null);
    onChangeSearchQuery('');
    setSelectedDrawNo(no);
    if (target && target.priorDraws.length === 0) {
      setViewMode('snakes');
      setPageSize(rows.length);
      setScrollTarget(no);
      return;
    }
    const idx = viewRows.findIndex((r) => r.draw.drawNo === no);
    if (idx >= 0) {
      setPageSize((prev) => Math.max(prev, idx + 1));
      setScrollTarget(no);
    }
  };
  // Tapping a ball turns its Repeat Chain on/off. The tapped draw also becomes
  // the selected draw when the chain opens, so the mobile inline inspector
  // mounts inside the row the user actually tapped (and Back to Draw matches).
  const toggleBall = (n, drawNo) => {
    const turningOn = effectiveFocusedBall !== n;
    setFocusedBall(turningOn ? n : null);
    if (turningOn && drawNo != null && selectedRow && selectedRow.draw.drawNo !== drawNo) {
      setSelectedDrawNo(drawNo);
    }
  };

  // KPI-only selection reset (TotoAnalyzer's "View log" jump). A monotonic
  // revision consumed before paint resets the explicit selection so the
  // inspector follows the filtered results; repeated clicks on the same match
  // bucket bump it again. Ordinary match-chip/search changes leave it alone
  // ("Clear filter & jump" selections persist) and an open Repeat-Chain
  // (focusedBall) stays open. The timeline is never remounted.
  const selectionRevisionSeenRef = useRef(selectionResetRevision ?? 0);
  useLayoutEffect(() => {
    const next = consumeSelectionRevision({
      selectedDrawNo,
      lastRevision: selectionRevisionSeenRef.current,
      revision: selectionResetRevision ?? 0,
    });
    selectionRevisionSeenRef.current = next.lastRevision;
    if (next.reset) setSelectedDrawNo(next.selectedDrawNo);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectionResetRevision]);

  // Scroll the revealed draw row into view once it is rendered.
  useEffect(() => {
    if (scrollTarget == null) return;
    const el = document.getElementById('sl-draw-' + scrollTarget);
    const target = el && el.firstElementChild ? el.firstElementChild : el;
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ block: 'center', behavior: 'smooth' });
      // On the inline (<1024px) layout the chain panel moves into this row, so
      // the pressed chain entry unmounts: keep focus on the revealed draw.
      if (!isDesktop && el) {
        const focusBtn = el.querySelector('button');
        if (focusBtn && typeof focusBtn.focus === 'function') focusBtn.focus({ preventScroll: true });
      }
      setScrollTarget(null);
    }
  }, [scrollTarget, renderedRows, visibleRows, effectivePageSize, viewMode, isDesktop]);

  // Move keyboard focus back to a row's draw button without scrolling (the
  // inline Repeat Chain closes from a button that unmounts with it).
  useEffect(() => {
    if (focusRowTarget == null) return;
    const el = document.getElementById('sl-draw-' + focusRowTarget);
    const btn = el && el.querySelector('button');
    if (btn && typeof btn.focus === 'function') btn.focus({ preventScroll: true });
    setFocusRowTarget(null);
  }, [focusRowTarget, renderedRows, visibleRows, effectivePageSize, viewMode]);

  // After a chain jump to a draw the current filter hides, the inline chain
  // panel is portalled into the top slot one render later (the slot ref sets
  // state), so wait two frames before scrolling its first control into view
  // and focusing it.
  useEffect(() => {
    if (!focusInspectorTick) return undefined;
    let raf2 = null;
    let cancelled = false;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        if (cancelled) return;
        const panel = document.querySelector('[data-sl-inspector]');
        const btn = panel && panel.querySelector('button');
        if (btn) {
          if (typeof btn.scrollIntoView === 'function') btn.scrollIntoView({ block: 'center', behavior: 'smooth' });
          if (typeof btn.focus === 'function') btn.focus({ preventScroll: true });
        }
        setFocusInspectorTick(0);
      });
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf1);
      if (raf2 != null) cancelAnimationFrame(raf2);
    };
  }, [focusInspectorTick, selectedDrawNo, viewMode]);

  // Filter/search/view changes restart pagination at the default page so a
  // jump-inflated page (floor/chain jump, Clear filter & jump) never sticks.
  // Those jumps set scrollTarget in the same update, which skips this reset.
  useEffect(() => {
    if (scrollTarget != null) return;
    setPageSize((prev) => (prev > PAGE_STEP ? PAGE_STEP : prev));
  }, [searchQuery, selectedMatchFilter, viewMode]); // eslint-disable-line react-hooks/exhaustive-deps

  // --- O14: SVG connectors (measured inside the stage) ----------------------
  useLayoutEffect(() => {
    if (viewMode !== 'snakes') return undefined;
    const stage = stageRef.current;
    if (!stage) return undefined;

    const measure = () => {
      const sRect = stage.getBoundingClientRect();
      if (sRect.width < 2 || sRect.height < 2) return;
      const w = sRect.width;
      const h = sRect.height;

      const positions = {};
      stage.querySelectorAll('[data-draw][data-ball]').forEach((el) => {
        const r = el.getBoundingClientRect();
        positions[`${el.getAttribute('data-draw')}:${el.getAttribute('data-ball')}`] = {
          x: r.left - sRect.left + r.width / 2,
          y: r.top - sRect.top + r.height / 2,
          rad: r.width / 2,
        };
      });

      const selNo = selectedRow ? selectedRow.draw.drawNo : null;
      const paths = [];
      activeLinks.forEach((lk, idx) => {
        const a = positions[`${lk.to}:${lk.num}`]; // newer (target) ball
        const b = positions[`${lk.drawNo}:${lk.num}`]; // older (source) ball
        if (!a || !b) return;
        const startY = b.y - b.rad - 2;
        const endY = a.y + a.rad + 2;
        const color = LAG_COLORS[lk.lag] || LAG_COLORS[5];
        let dPath;
        if (lk.lag === 1) {
          const midY = (startY + endY) / 2;
          dPath = `M ${b.x} ${startY} C ${b.x} ${midY}, ${a.x} ${midY}, ${a.x} ${endY}`;
        } else {
          const bow = 16 + (lk.lag * 12) + ((idx % 2) * 8);
          const dir = (a.x + b.x) / 2 > w * 0.42 ? -1 : 1;
          const cx = clampNum((a.x + b.x) / 2 + bow * dir, 14, w - 14); // never clip
          dPath = `M ${b.x} ${startY} C ${cx} ${startY - 10}, ${cx} ${endY + 10}, ${a.x} ${endY}`;
        }
        paths.push({
          dPath, color, lag: lk.lag, cross: lk.cross,
          anchor: lk.to === selNo || effectiveFocusedBall === lk.num,
        });
      });

      setSvgBox({ w, h, paths });
    };

    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => measure()) : null;
    if (ro) ro.observe(stage);
    window.addEventListener('resize', measure);
    const settleTimer = window.setTimeout(measure, 120);
    return () => {
      window.clearTimeout(settleTimer);
      if (ro) ro.disconnect();
      window.removeEventListener('resize', measure);
    };
    // Re-measure on every state that can move a ball.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeLinks, renderedRows, rows, lookbackK, includeBonus, selectedRow, selectedDrawNo, effectiveFocusedBall, viewMode, effectivePageSize, pageSize]);

  const pairRows = viewMode === 'reversed' ? visibleRows : [];

  // Empty-state guards.
  if (!rows.length) {
    return (
      <section className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 shadow-xl min-w-0">
        <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-10 text-center text-slate-400 text-sm">
          No TOTO draw history loaded yet.
        </div>
      </section>
    );
  }

  const hasAnyWindow = rows.some((r) => r.priorDraws.length > 0);

  const renderInspector = () => {
    const inspector = (
      <aside data-sl-inspector="true" className={`${isDesktop ? 'bg-slate-950/70 lg:sticky lg:top-4' : 'relative z-[4] bg-slate-950'} border border-slate-800 rounded-xl p-3.5 space-y-3 min-w-0`}>
        {explicitRow && !selectedVisible && (
          <div className="text-[12px] text-amber-300 leading-snug">
            Selected draw is outside the current page or filter.
            {canJumpToSelected && (
              <>
                {' '}
                <button
                  type="button"
                  onClick={() => jumpToExcludedDraw(selectedRow.draw.drawNo)}
                  className="cursor-pointer underline underline-offset-2 hover:text-amber-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 rounded"
                >
                  Clear filter &amp; jump to #{selectedRow.draw.drawNo}
                </button>
              </>
            )}
          </div>
        )}

              {chainActive ? (() => {
                const ball = effectiveFocusedBall;
                const hits = rows.filter((r) => drawPool(r.draw, includeBonus).includes(ball));
                const rowPositions = new Map(rows.map((row, index) => [row.draw.drawNo, index]));
                return (
                  <>
                    <div className="text-sm font-extrabold text-slate-100">Ball {ball} — Repeat Chain</div>
                    <div className="bg-slate-900/70 border border-slate-800 rounded-lg p-3 text-xs text-slate-300 min-w-0">
                      <div className="font-bold">{hits.length} {plural(hits.length, 'appearance')} across {rows.length} draws</div>
                      {!ballOnPage && (
                        <div className="text-[12px] text-slate-500 mt-0.5">Not on this page — chain lists all archive appearances</div>
                      )}
                      <div className="mt-2 space-y-1.5 max-h-72 overflow-y-auto pr-1">
                        {hits.length === 0 && <span className="text-slate-500">Ball not present in this dataset.</span>}
                        {hits.map((h, i) => {
                          const older = hits[i + 1];
                          const gap = older ? rowPositions.get(older.draw.drawNo) - rowPositions.get(h.draw.drawNo) : null;
                          const role = includeBonus && h.draw.additional === ball ? 'Add' : 'Main';
                          const chainSelected = selectedRow?.draw.drawNo === h.draw.drawNo;
                          return (
                            <button
                              key={`h${h.draw.drawNo}`}
                              type="button"
                              aria-current={chainSelected ? 'true' : undefined}
                              onClick={() => selectChainDraw(h.draw.drawNo)}
                              className={`block w-full text-left px-2 py-1 rounded-md border transition min-w-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-inset ${
                                chainSelected ? 'border-sky-500/70 bg-sky-950/30' : 'border-transparent hover:bg-slate-800/70'
                              }`}
                            >
                              <span className="font-bold tabular-nums">#{h.draw.drawNo}</span>
                              <span className="text-slate-500"> ({h.draw.date})</span> · {role}
                              {gap != null && (
                                <>
                                  {' '}· <span className={gap <= lookbackK ? 'text-emerald-300 font-bold' : 'text-slate-500'}>L{gap}</span>
                                </>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => { setFocusedBall(null); if (selectedRow) setFocusRowTarget(selectedRow.draw.drawNo); }}
                      className="cursor-pointer w-full px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-200 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                    >
                      {closeTraceLabel}
                    </button>
                  </>
                );
              })() : selectedRow ? (() => {
                const adjMatched = adjacentMode ? adjacentMatchedBalls(selectedRow, includeBonus) : null;
                const matchedList = adjMatched || selectedRow.matched;
                const matchedCount = adjMatched ? adjMatched.length : selectedRow.matchCount;
                const prevDraw = selectedRow.priorDraws[0] || null;
                const pairEchoes = adjacentMode
                  ? selectedRow.pairEchoes.filter((p) => p.lag === 1 && prevDraw && p.drawNo === prevDraw.drawNo)
                  : selectedRow.pairEchoes;
                return (
                <>
                  <div className="text-sm font-extrabold text-slate-100">
                    {selectedRow.priorDraws.length === 0
                      ? `Draw #${selectedRow.draw.drawNo} — oldest loaded draw`
                      : adjacentMode
                        ? `Draw #${selectedRow.draw.drawNo} ⬅ Draw #${prevDraw ? prevDraw.drawNo : '—'}`
                        : `Draw #${selectedRow.draw.drawNo} ⬅ Last ${lookbackK} ${plural(lookbackK, 'Draw')}`}
                  </div>
                  <div className="bg-slate-900/70 border border-slate-800 rounded-lg p-3 text-xs text-slate-300 min-w-0">
                    {selectedRow.priorDraws.length === 0 ? (
                      <div className="font-bold">No earlier draw to compare against — this is the oldest loaded draw.</div>
                    ) : (
                      <>
                    <div className="font-bold">
                      {adjacentMode ? 'Adjacent mode: compared with the single previous loaded draw · ' : ''}
                      {matchedCount} matched {plural(matchedCount, 'ball')} from{' '}
                      {adjacentMode
                        ? (prevDraw ? `#${prevDraw.drawNo}` : '—')
                        : (selectedRow.priorDraws.map((p) => `#${p.drawNo}`).join(', ') || '—')}:
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5 min-w-0">
                      {matchedList.length ? matchedList.map((n) => {
                        const info = selectedNear[n];
                        return (
                          <button
                            key={`sel${n}`}
                            type="button"
                            onClick={() => toggleBall(n)}
                            title="Isolate this ball"
                            className="cursor-pointer px-2 py-0.5 rounded-lg text-[12px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/40 hover:bg-amber-500/25 transition tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                          >
                            {adjacentMode
                              ? `${n} (L1 · #${prevDraw ? prevDraw.drawNo : '—'})`
                              : `${n} (L${info.lag} · #${info.drawNo}${info.cross ? ' · cross' : ''})`}
                          </button>
                        );
                      }) : <span className="text-[12px] text-slate-400">{adjacentMode ? 'No balls matched the previous loaded draw.' : 'None in this window.'}</span>}
                    </div>
                      </>
                    )}
                  </div>
                  <div className="bg-slate-900/70 border border-slate-800 rounded-lg p-3 text-xs text-slate-300 min-w-0">
                    <div className="font-bold">{adjacentMode ? 'Pair Echoes (previous loaded draw):' : 'Pair Echoes:'}</div>
                    <div className="mt-1.5 space-y-1">
                      {pairEchoes.length
                        ? pairEchoes.map((p) => (
                          <div key={`pe${p.lag}-${p.drawNo}`} className="break-words">
                            <span className="font-bold tabular-nums">{p.nums.join(' + ')}</span> in{' '}
                            <span className="font-bold tabular-nums">#{p.drawNo}</span> (L{p.lag})
                          </div>
                        ))
                        : <span className="text-slate-400">{selectedRow.priorDraws.length === 0 ? 'No earlier draw to compare.' : adjacentMode ? 'No 2+ ball pair repeated intact in the previous loaded draw.' : 'No 2+ ball pair repeated intact in this window.'}</span>}
                    </div>
                  </div>
                </>
                );
              })() : (
                <div className="text-xs text-slate-500">Select a draw to inspect it.</div>
              )}

      </aside>
    );
    return isDesktop ? inspector : mobileInspectorSlot ? createPortal(inspector, mobileInspectorSlot) : null;
  };

  return (
    <section className="bg-slate-900/80 border border-slate-800 rounded-2xl p-3 sm:p-4 shadow-xl space-y-3 min-w-0">

        {/* Card head: title / desc / view + window controls */}
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3 min-w-0">
          <div className="min-w-0">
            <h3 className="text-base sm:text-lg font-extrabold text-slate-100 leading-tight">
              {viewMode === 'snakes' ? 'Snakes & Ladders Timeline (Newest at Top)' : 'Reversed Cards (#D ⬅ prior loaded draws)'}
            </h3>
            <p className="text-xs text-slate-400 mt-1 leading-snug">
              {viewMode === 'snakes'
                ? `Each draw once — click a ball to trace L1–L${lookbackK} repeats.`
                : revMode === 'basket'
                  ? `Draw #D shown against its last ${lookbackK} loaded draws.`
                  : 'Shows each draw against the single previous loaded draw.'}
            </p>
          </div>
          <div className="flex flex-col items-start lg:items-end gap-2 shrink-0">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-pressed={viewMode === 'snakes'}
                onClick={() => setViewMode('snakes')}
                className={`cursor-pointer px-3 py-1.5 rounded-lg text-xs font-semibold border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${viewMode === 'snakes' ? 'bg-blue-600 text-white border-blue-500 shadow-lg shadow-blue-600/30' : 'bg-slate-800 text-slate-400 hover:text-slate-200 border-slate-700'}`}
              >
                Snakes & Ladders
              </button>
              <button
                type="button"
                aria-pressed={viewMode === 'reversed'}
                onClick={() => setViewMode('reversed')}
                className={`cursor-pointer px-3 py-1.5 rounded-lg text-xs font-semibold border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${viewMode === 'reversed' ? 'bg-blue-600 text-white border-blue-500 shadow-lg shadow-blue-600/30' : 'bg-slate-800 text-slate-400 hover:text-slate-200 border-slate-700'}`}
              >
                Reversed Cards
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {viewMode === 'reversed' && (
                <>
                  <button
                    type="button"
                    aria-pressed={revMode === 'basket'}
                    onClick={() => setRevMode('basket')}
                    className={`cursor-pointer px-2.5 py-1 rounded-lg text-[12px] font-semibold border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${revMode === 'basket' ? 'bg-sky-600 text-white border-sky-500' : 'bg-slate-800 text-slate-400 hover:text-slate-200 border-slate-700'}`}
                  >
                    #D ⬅ Last {lookbackK}
                  </button>
                  <button
                    type="button"
                    aria-pressed={revMode === 'adjacent'}
                    onClick={() => setRevMode('adjacent')}
                    className={`cursor-pointer px-2.5 py-1 rounded-lg text-[12px] font-semibold border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${revMode === 'adjacent' ? 'bg-sky-600 text-white border-sky-500' : 'bg-slate-800 text-slate-400 hover:text-slate-200 border-slate-700'}`}
                  >
                    #D ⬅ prev loaded
                  </button>
                </>
              )}
              {/* Window K has no effect in adjacent mode (always the single
                  previous loaded draw); historyK stays owned by the analyzer
                  and is retained when switching back to basket mode. */}
              {!adjacentMode && (
                <div className="flex items-center gap-1">
                  <span className="text-[12px] text-slate-500 font-semibold mr-1">Window K:</span>
                  {[1, 2, 3, 4, 5].slice(0, MAX_K).map((k) => (
                    <button
                      key={`k${k}`}
                      type="button"
                      aria-pressed={Number(lookbackK) === k}
                      onClick={() => onChangeLookbackK(k)}
                      className={`cursor-pointer px-2 py-1 rounded-lg text-xs font-bold border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${Number(lookbackK) === k ? 'bg-blue-600 text-white border-blue-500' : 'bg-slate-800 text-slate-400 hover:text-slate-200 border-slate-700'}`}
                    >
                      {k}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Toolbar: match-filter chips + search */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 min-w-0">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <span className="text-[12px] text-slate-500 font-semibold uppercase mr-1 shrink-0">Matches:</span>
            <button
              type="button"
              aria-pressed={selectedMatchFilter === null}
              onClick={() => onChangeMatchFilter(null)}
              className={`cursor-pointer px-2.5 py-1 rounded-lg text-[12px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${selectedMatchFilter === null ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/30' : 'bg-slate-800 text-slate-400 hover:text-slate-200'}`}
            >
              All ({lookbackCounts.all})
            </button>
            {[0, 1, 2, 3, 4].map((n) => (
              <button
                key={`f${n}`}
                type="button"
                aria-pressed={selectedMatchFilter === n}
                onClick={() => onChangeMatchFilter(n)}
                className={`cursor-pointer px-2.5 py-1 rounded-lg text-[12px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${selectedMatchFilter === n ? (n === 3 ? 'bg-amber-500 text-slate-950 font-bold shadow-lg shadow-amber-500/30' : 'bg-blue-600 text-white shadow-lg shadow-blue-600/30') : 'bg-slate-800 text-slate-400 hover:text-slate-200'}`}
              >
                {n} ({lookbackCounts[n]})
              </button>
            ))}
            <button
              type="button"
              aria-pressed={selectedMatchFilter === 5}
              onClick={() => onChangeMatchFilter(5)}
              className={`cursor-pointer px-2.5 py-1 rounded-lg text-[12px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${selectedMatchFilter === 5 ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/30' : 'bg-slate-800 text-slate-400 hover:text-slate-200'}`}
            >
              5+ ({lookbackCounts[5]})
            </button>
          </div>
          <div className="w-full sm:w-56 sm:ml-auto shrink-0">
            <input
              type="text"
              aria-label="Search draws by number, date, or ball"
              value={searchQuery}
              onChange={(e) => onChangeSearchQuery(e.target.value)}
              placeholder="Search #, date, or ball..."
              className="w-full min-w-0 bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
            />
          </div>
        </div>

        {!showTimelineBody({ hasAnyWindow, countBasisLength: countBasis.length, chainActive }) ? (
          <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-10 text-center text-slate-400 text-sm">
            Not enough history for lookback links yet — at least 2 draws are needed.
          </div>
        ) : viewMode === 'snakes' ? (
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_300px] gap-4 items-start min-w-0">
            <div className="min-w-0 space-y-3">
              {mobileTopSlot && !isDesktop ? <div ref={setMobileInspectorSlot} /> : null}
              {/* Legend */}
              <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-[12px] text-slate-500 items-center min-w-0">
                {[1, 2, 3, 4, 5].map((lag) => (
                  <span key={`lg${lag}`} className="inline-flex items-center gap-1.5">
                    <span className="inline-block w-5 h-[3px] rounded-full" style={{ backgroundColor: LAG_COLORS[lag] }} />
                    {lag === 1 ? 'L1 Ladder' : `L${lag} Snake`}
                  </span>
                ))}
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block w-5 border-t-2 border-dashed border-slate-300" />
                  Main ↔ Add
                </span>
              </div>

              {/* Quick-trace chips */}
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                <span className="text-[12px] text-slate-500 font-semibold uppercase mr-1">Trace:</span>
                {quickBalls.map((n) => (
                  <button
                    key={`q${n}`}
                    type="button"
                    aria-pressed={effectiveFocusedBall === n}
                    onClick={() => toggleBall(n)}
                    title={`Isolate ball ${n}`}
                    className={`cursor-pointer w-8 h-8 rounded-full text-xs font-extrabold border transition tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${effectiveFocusedBall === n ? 'bg-sky-400 text-slate-950 border-sky-300 ring-2 ring-sky-400/40' : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'}`}
                  >
                    {n}
                  </button>
                ))}
                {quickBalls.length === 0 && <span className="text-[12px] text-slate-600">No repeats in view</span>}
              </div>

              {/* Stage with SVG connectors */}
              <div ref={stageRef} className="relative bg-slate-950/70 border border-slate-800 rounded-xl px-3 sm:px-4 py-3 overflow-hidden min-w-0">
                <svg
                  className="absolute inset-0 w-full h-full pointer-events-none z-[3]"
                  viewBox={svgBox.w > 0 ? `0 0 ${svgBox.w} ${svgBox.h}` : undefined}
                  aria-hidden="true"
                >
                  <defs>
                    {Object.entries(LAG_COLORS).map(([lag, col]) => (
                      <marker key={`mk${lag}`} id={`sl-arr-${lag}`} viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse">
                        <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill={col} />
                      </marker>
                    ))}
                  </defs>
                  {svgBox.paths.map((p, i) => (
                    <path
                      key={`p${i}`}
                      d={p.dPath}
                      fill="none"
                      stroke={p.color}
                      strokeWidth={p.anchor ? 2.6 : 1.8}
                      strokeOpacity={p.anchor ? 0.95 : 0.38}
                      strokeDasharray={p.cross ? '5 4' : undefined}
                      strokeLinecap="round"
                      markerEnd={`url(#sl-arr-${p.lag})`}
                    />
                  ))}
                </svg>

                <div className="relative flex flex-col gap-3 min-w-0">
                  {renderedRows.length === 0 ? (
                    <div className="p-8 text-center text-slate-400 text-sm">
                      No draws match this overlap filter / search.
                    </div>
                  ) : renderedRows.map((row) => (
                    <div key={`row${row.draw.drawNo}`} id={`sl-draw-${row.draw.drawNo}`}>
                      <SnakeRow
                        row={row}
                        selected={selectedRow != null && row.draw.drawNo === selectedRow.draw.drawNo}
                        inWindowLag={row.isContext ? null : (selectedWindow.get(row.draw.drawNo) ?? null)}
                        focusedBall={effectiveFocusedBall}
                        lookbackK={lookbackK}
                        includeBonus={includeBonus}
                        newestNo={newestNo}
                        drawnNearByBall={drawnNearByDraw.get(row.draw.drawNo) || null}
                        onSelectDraw={selectDraw}
                        onBall={toggleBall}
                      />
                      {selectedRow?.draw.drawNo === row.draw.drawNo && !isDesktop ? <div ref={setMobileInspectorSlot} /> : null}
                    </div>
                  ))}
                </div>
              </div>

              <ShowMoreBar
                shown={effectivePageSize}
                total={baseForView.length}
                remaining={remaining}
                onMore={() => setPageSize((p) => p + PAGE_STEP)}
              />
            </div>

            {renderInspector()}
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_300px] gap-4 items-start min-w-0">
            <div className="min-w-0 space-y-3">
              {mobileTopSlot && !isDesktop ? <div ref={setMobileInspectorSlot} /> : null}
              {pairRows.length === 0 ? (
                <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-8 text-center text-slate-400 text-sm">
                  No draws match this overlap filter / search.
                </div>
              ) : pairRows.map((row) => (
                <div key={`rc${row.draw.drawNo}`} id={`sl-draw-${row.draw.drawNo}`}>
                  <ReversedCard
                    row={row}
                    revMode={revMode}
                    lookbackK={lookbackK}
                    includeBonus={includeBonus}
                    selected={selectedRow?.draw.drawNo === row.draw.drawNo}
                    onSelect={selectDraw}
                  />
                  {selectedRow?.draw.drawNo === row.draw.drawNo && !isDesktop ? <div ref={setMobileInspectorSlot} /> : null}
                </div>
              ))}
              <ShowMoreBar
                shown={effectivePageSize}
                total={baseForView.length}
                remaining={remaining}
                onMore={() => setPageSize((p) => p + PAGE_STEP)}
              />
            </div>
            {renderInspector()}
          </div>
        )}
      </section>
  );
}
