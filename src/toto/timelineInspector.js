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
