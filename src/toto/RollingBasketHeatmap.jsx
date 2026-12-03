import React, { useMemo, useState } from 'react';
import { computeRollingBasket } from '../engines/toto/lookback.js';

// 7x7 Rolling Basket heatmap (1-49): repeat counts across the K draws before an anchor draw.
// Typography rule: html font-size is 112.5% (1rem = 18px); every label is >= 12px computed
// (text-xs = 13.5px, text-sm = 15.75px, text-[12px] = 12px). Never use text-[10px]/text-[11px].

const LOOKBACKS = [1, 2, 3, 4, 5];
const MAX_VISIBLE_TAGS = 2; // tags shown on mobile before collapsing into a "+N" badge

const tintFor = (count) => {
  if (count >= 3) return 'bg-amber-500/25 border-amber-400/70';
  if (count === 2) return 'bg-emerald-500/20 border-emerald-500/55';
  if (count === 1) return 'bg-blue-600/20 border-blue-500/50';
  return 'bg-slate-950 border-slate-800';
};

const tagText = (hit) => `L${hit.lag}${hit.isAdd ? '*' : ''}`;

export default function RollingBasketHeatmap({ draws, lookbackK, onChangeLookbackK, includeBonus }) {
  const [anchorDrawNo, setAnchorDrawNo] = useState(null);
  const [selectedNum, setSelectedNum] = useState(null);

  const sortedDraws = useMemo(
    () => (Array.isArray(draws) ? draws.slice().sort((a, b) => b.drawNo - a.drawNo) : []),
    [draws],
  );

  // Stale anchor (e.g. after CSV import/reset) falls back to the newest draw.
  const effectiveAnchorNo = sortedDraws.some((d) => d.drawNo === anchorDrawNo)
    ? anchorDrawNo
    : sortedDraws[0]?.drawNo;

  const basket = useMemo(
    () => (sortedDraws.length ? computeRollingBasket(sortedDraws, effectiveAnchorNo, lookbackK, includeBonus) : null),
    [sortedDraws, effectiveAnchorNo, lookbackK, includeBonus],
  );

  const quickAnchors = useMemo(() => {
    const full = sortedDraws.filter((_, idx) => sortedDraws.length - idx - 1 >= lookbackK);
    return (full.length ? full : sortedDraws).slice(0, 4);
  }, [sortedDraws, lookbackK]);

  if (!basket) {
    return (
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 text-center">
        <h3 className="text-sm font-bold text-slate-200">Rolling Basket (7×7 Board)</h3>
        <p className="text-xs text-slate-400 mt-2">No draws loaded. Import a CSV or load the archive to see the basket.</p>
      </div>
    );
  }

  const { anchor, windowDraws, priorCount, isPartialWindow, cells, activeCount, multiCount } = basket;
  const selectedCell = selectedNum != null ? cells.find((c) => c.num === selectedNum) : null;
  const dateOf = (drawNo) => windowDraws.find((w) => w.draw.drawNo === drawNo)?.draw.date;
  const anchorRole = (cell) => (cell.isAnchorAdd ? 'Additional' : cell.inAnchor ? 'Main' : 'No');

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 sm:p-5 space-y-3">
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0">
          <h3 className="text-sm sm:text-base font-bold text-slate-100">
            Rolling {lookbackK}-Draw Basket (7×7 Board) Before #{anchor.drawNo}
          </h3>
          <p className="text-xs text-slate-400 mt-1">
            <strong className="text-slate-200">{activeCount}</strong> active numbers (
            <strong className="text-slate-200">{multiCount}</strong> repeated 2+×). Gold borders echoed into #{anchor.drawNo}.
          </p>
        </div>
        <div className="flex flex-col gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-semibold text-slate-400 mr-1">Draw lookback:</span>
            {LOOKBACKS.map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={k === lookbackK}
                onClick={() => onChangeLookbackK(k)}
                className={`min-w-[2rem] px-2.5 py-1 rounded-lg border text-xs font-bold transition ${
                  k === lookbackK
                    ? 'bg-amber-500 border-amber-400 text-slate-950'
                    : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'
                }`}
              >
                {k}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-semibold text-slate-400 mr-1">Anchor:</span>
            {quickAnchors.map((d) => (
              <button
                key={d.drawNo}
                type="button"
                aria-pressed={d.drawNo === anchor.drawNo}
                onClick={() => setAnchorDrawNo(d.drawNo)}
                className={`px-2.5 py-1 rounded-lg border text-xs font-bold transition ${
                  d.drawNo === anchor.drawNo
                    ? 'bg-blue-600 border-blue-400 text-white'
                    : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'
                }`}
              >
                #{d.drawNo}
              </button>
            ))}
            <select
              aria-label="Select anchor draw"
              value={anchor.drawNo}
              onChange={(e) => setAnchorDrawNo(Number(e.target.value))}
              className="max-w-[11rem] bg-slate-800 border border-slate-700 text-slate-200 text-xs rounded-lg px-2 py-1"
            >
              {sortedDraws.map((d) => (
                <option key={d.drawNo} value={d.drawNo}>
                  #{d.drawNo} · {d.date}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {isPartialWindow && (
        <div className="inline-block rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-300">
          Partial window: {priorCount} of {lookbackK} prior draws available
        </div>
      )}

      <div className="grid grid-cols-7 gap-1 sm:gap-2">
        {cells.map((cell) => {
          const echoed = cell.inAnchor && cell.count > 0;
          const anchorOnly = cell.inAnchor && cell.count === 0;
          const visible = cell.hits.slice(0, MAX_VISIBLE_TAGS);
          const extra = cell.hits.slice(MAX_VISIBLE_TAGS);
          const selected = selectedNum === cell.num;
          return (
            <button
              key={cell.num}
              type="button"
              aria-pressed={selected}
              aria-label={`Ball ${cell.num}, ${cell.count} appearance${cell.count === 1 ? '' : 's'} in window${cell.inAnchor ? ', in anchor draw' : ''}`}
              onClick={() => setSelectedNum(selected ? null : cell.num)}
              className={`relative min-w-0 flex flex-col items-center gap-0.5 rounded-lg border px-0.5 py-1.5 sm:px-1 sm:py-2 transition hover:border-slate-500 ${tintFor(cell.count)} ${
                echoed ? 'ring-2 ring-amber-400' : ''
              } ${anchorOnly ? 'border-dashed !border-amber-400/70' : ''} ${selected ? 'outline outline-2 outline-white' : ''}`}
            >
              {cell.isAnchorAdd && (
                <span
                  title="Additional ball of the anchor draw"
                  className="absolute top-0.5 right-0.5 h-1.5 w-1.5 rounded-full bg-amber-300"
                />
              )}
              <span
                className={`text-sm sm:text-base font-extrabold tabular-nums leading-tight ${
                  cell.inAnchor ? 'text-amber-300' : cell.count ? 'text-white' : 'text-slate-500'
                }`}
              >
                {cell.num}
              </span>
              <span className="flex flex-col items-center leading-tight min-h-[1rem] font-mono text-[12px] font-semibold text-slate-300">
                {cell.count === 0 ? (
                  <span className="text-slate-600">—</span>
                ) : (
                  <>
                    {visible.map((h) => (
                      <span key={h.lag}>{tagText(h)}</span>
                    ))}
                    {extra.map((h) => (
                      <span key={h.lag} className="hidden sm:inline">{tagText(h)}</span>
                    ))}
                    {extra.length > 0 && <span className="sm:hidden text-slate-400">+{extra.length}</span>}
                  </>
                )}
              </span>
            </button>
          );
        })}
      </div>

      <p className="text-xs text-slate-500">
        Tints: <span className="text-blue-300">1×</span> / <span className="text-emerald-300">2×</span> /{' '}
        <span className="text-amber-300">3×+</span> in the window. Gold ring = echoed into #{anchor.drawNo}; dashed gold = anchor
        ball from outside the basket; dot = anchor Additional. * = Additional in that draw.
      </p>

      {selectedCell && (
        <div className="rounded-lg border border-slate-700 bg-slate-950 p-3 text-xs text-slate-300 space-y-1.5">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-sm font-extrabold text-white">Ball {selectedCell.num}</span>
            <span>
              In anchor #{anchor.drawNo}: <strong className="text-amber-300">{anchorRole(selectedCell)}</strong>
            </span>
          </div>
          {selectedCell.hits.length === 0 ? (
            <p className="text-slate-400">Not drawn in the {priorCount} prior draw{priorCount === 1 ? '' : 's'} of this window.</p>
          ) : (
            <ul className="space-y-0.5">
              {selectedCell.hits.map((h) => (
                <li key={h.lag} className="font-mono">
                  L{h.lag} · #{h.drawNo} ({dateOf(h.drawNo)}) · {h.isAdd ? 'Add' : 'Main'}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
