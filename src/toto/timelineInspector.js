// Timeline inspector state — one pure decision point for the TOTO Draw-history
// timeline's draw selection, jump affordance and Repeat-Chain rendering.
//
// - explicitRow: the draw the user explicitly selected (row click, Repeat-Chain
//   entry); null in the Window Overview. It stays inspectable even while the
//   active search/filter hides it.
// - selectedRow: the draw the inspector describes — the explicit selection
//   first, else the first row of the current results. An empty result set has
//   no draw subject; a row outside the results is never auto-selected.
// - chainActive: an open Repeat-Chain trace is independent of draw selection —
//   it renders (and can be closed) even when no draw is selected.
// - mobileTopSlot: on the inline layout the inspector portals into the selected
//   row when that row is rendered; otherwise it floats to the top slot — for an
//   out-of-filter explicit selection, or for an active chain with no selected
//   draw.
import { drawPool } from '../engines/toto/lookback.js';

export function timelineInspectorState({
  selectedDrawNo,
  rowByNo,
  filteredRows = [],
  renderedRows = [],
  visibleRows = [],
  viewMode,
  focusedBall = null,
}) {
  const explicitRow = selectedDrawNo == null ? null : (rowByNo?.get(selectedDrawNo) || null);
  const selectedRow = explicitRow || filteredRows[0] || null;
  const shown = viewMode === 'snakes' ? renderedRows : viewMode === 'reversed' ? visibleRows : [];
  const selectedVisible = !!selectedRow && shown.some((r) => r.draw.drawNo === selectedRow.draw.drawNo);
  const chainActive = focusedBall != null;
  return {
    explicitRow,
    selectedRow,
    selectedVisible,
    canJumpToSelected: explicitRow != null,
    chainActive,
    mobileTopSlot: selectedRow ? !selectedVisible : chainActive,
    closeTraceLabel: selectedRow ? `Back to Draw #${selectedRow.draw.drawNo}` : 'Close trace',
  };
}

// Balls a draw shares with the single previous LOADED draw (priorDraws[0],
// which is the draw loaded immediately after the newest-first sort — not
// drawNo - 1). Shared by ReversedCard and the adjacent-mode counts/inspector.
export function adjacentMatchedBalls(row, includeBonus) {
  const prev = row?.priorDraws?.[0];
  if (!prev) return [];
  const prevPool = drawPool(prev, includeBonus);
  return drawPool(row.draw, includeBonus).filter((n) => prevPool.includes(n));
}

// Repeat-Chain gap highlighting follows the active comparison basis, not the
// analyzer's stored basket K when adjacent mode compares one previous draw.
export function effectiveChainLookbackK(lookbackK, adjacentMode) {
  return adjacentMode ? 1 : lookbackK;
}

// Selection-reset revision seam (KPI-only). The analyzer's KPI jump bumps a
// monotonic token; a strictly newer revision resets the explicit draw
// selection, even when the filter value itself did not change (repeated clicks
// on the same match bucket). Ordinary match-chip or search changes leave the
// revision alone, so chip persistence and the "Clear filter & jump" selection
// survive. An open Repeat-Chain trace is separate state and stays open.
export function consumeSelectionRevision({ selectedDrawNo, lastRevision, revision }) {
  const seen = Number.isFinite(lastRevision) ? lastRevision : 0;
  const incoming = Number.isFinite(revision) ? revision : 0;
  if (incoming > seen) {
    return { lastRevision: incoming, selectedDrawNo: null, reset: true };
  }
  return { lastRevision: Math.max(seen, incoming), selectedDrawNo, reset: false };
}

// History-body render gate. One loaded draw has no comparison window and
// (without a search or selected floor row) no filterable rows, but an open
// Repeat-Chain trace must still render and be closeable; the "Not enough
// history" banner stays for a dataset with neither a comparison window nor an
// open trace.
export function showTimelineBody({ hasAnyWindow, countBasisLength, chainActive }) {
  return !!hasAnyWindow || countBasisLength > 0 || !!chainActive;
}

// Nearest (smallest-lag) link per ball across a draw's lookback links, used by
// the Reversed Cards basket view and the inspector chips. On equal lags the
// first link in `links` order wins (strict < comparison).
export function nearestLagMap(links) {
  const map = {};
  links.forEach((lk) => {
    const cur = map[lk.num];
    if (!cur || lk.lag < cur.lag) map[lk.num] = lk;
  });
  return map;
}
