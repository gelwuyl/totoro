// Pure presentation helpers for 4D Insights. Kept free of React so the Node
// harness can pin near-share classification, p-value formatting, fairness
// scopes and mobile inline-drawer host selection.

// The recurrence hero opens the displayed exact/family subject, read from the
// linked focus itself so the card's label and its click target cannot disagree.
// Only the overview may fall back to the window leader; a focus without a
// representative exact has no target and is disabled rather than changing
// subjects (the card renders `heroFamily` only for a family focus, never as a
// last-resort target for another focus kind).
export function heroExactCardTarget({ linkedFocus, topExact }) {
  const heroExact = linkedFocus?.exact || null;
  const heroFamily = linkedFocus?.family || null;
  const target = linkedFocus?.focusKind === 'family' && heroFamily
    ? { kind: 'family', key: heroFamily.familyKey }
    : heroExact
      ? { kind: 'exact', key: heroExact.number }
      : !linkedFocus?.isFocused && topExact
        ? { kind: 'exact', key: topExact.number }
        : null;
  return { disabled: target === null, target };
}

// Inclusive near band around the uniform 10% baseline: ±0.2 percentage points.
// The epsilon absorbs binary floating-point noise at the exact 9.8% / 10.2%
// edges (0.098 - 0.1 is -0.0020000000000000088 in JS).
export const NEAR_BASELINE_TOLERANCE = 0.002;
const NEAR_EPSILON = 1e-12;
export function isNearUniform(deviation) {
  return Math.abs(Number(deviation)) <= NEAR_BASELINE_TOLERANCE + NEAR_EPSILON;
}

// Format a p-value without letting rounding cross the 0.05 / 0.01 verdict
// thresholds: compact base decimals first, fixed-decimal precision escalation
// when the display would round to zero or across a threshold, two-decimal
// scientific only for genuinely tiny values (< 0.001), and a round-trippable
// final fallback near thresholds (never a rounded exponential that crosses a
// threshold). Exact zero and missing values have explicit displays.
export function formatPValue(p, digits = 2) {
  if (p === null || p === undefined || p === '') return '—';
  const value = Number(p);
  if (!Number.isFinite(value) || value < 0) return '—';
  if (value === 0) return '0';
  if (value < 0.001) return value.toExponential(2);
  const crosses = (v) => (value < 0.05 && v >= 0.05) || (value < 0.01 && v >= 0.01)
    || (value >= 0.05 && v < 0.05) || (value >= 0.01 && v < 0.01);
  const d0 = Number.isFinite(Number(digits)) ? Math.max(0, Math.floor(Number(digits))) : 2;
  const fmt = value.toFixed(d0);
  const rounded = Number(fmt);
  if (rounded !== 0 && !crosses(rounded)) return fmt;
  // Escalate from the digits+2 display base used by rows/table checks; keep
  // adding decimals until the printed value is nonzero and stays on the same
  // side of both verdict thresholds as the raw p.
  for (let d = d0 + 2; d <= d0 + 16; d++) {
    const precise = value.toFixed(d);
    const r = Number(precise);
    if (r !== 0 && !crosses(r)) return precise;
  }
  // Last resort: toString() round-trips to the exact double, so it can never
  // move a value across a threshold. It stays decimal for >= 0.001 (0.01/0.05
  // fallback range); try higher fixed precision first for readability.
  for (let d = d0 + 17; d <= d0 + 24; d++) {
    const precise = value.toFixed(d);
    const r = Number(precise);
    if (r !== 0 && !crosses(r)) return precise;
  }
  return value.toString();
}

export function summarizeFairness(chi, drawsCounted, scopeText) {
  const pValues = chi.map(c => c.p).filter(p => p !== null);
  if (drawsCounted === 0 || pValues.length === 0) {
    return { kind: 'neutral', label: 'Withheld (0 eligible draws)', shortLabel: 'Withheld', minP: null };
  }
  const scope = scopeText || `all ${drawsCounted} eligible draws`;
  const verdicts = chi.map(c => c.verdict).filter(Boolean);
  const minP = Math.min(...pValues);
  const pShort = formatPValue(minP, 2);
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

// Fairness scope labels: the all-eligible chi-square scope and the selected
// window chi-square scope stay textually distinct even when the window filter
// is All eligible (where both passes cover the same draws).
export function fairnessScopeLabels({ allEligibleCount, windowCount, windowIsAll }) {
  const allCount = Number(allEligibleCount) > 0 ? allEligibleCount : 0;
  const windowTotal = Number(windowCount) > 0 ? windowCount : 0;
  return {
    allPill: allCount > 0 ? {
      text: `All-eligible χ² · ${allCount} draws`,
      title: `Scope: all ${allCount} eligible non-Sweep draws — ignores the window filter`,
    } : null,
    windowPill: windowTotal > 0 ? {
      text: windowIsAll ? `Window χ² · All ${windowTotal} eligible` : `Window χ² · ${windowTotal}-draw window`,
      title: windowIsAll
        ? `Scope: the selected window equals all ${windowTotal} eligible non-Sweep draws`
        : `Scope: the selected ${windowTotal}-draw window`,
    } : null,
    windowChiLabel: windowTotal > 0
      ? (windowIsAll ? `Window χ² · all ${windowTotal} eligible` : `Window χ² · ${windowTotal}-draw window`)
      : 'Window χ² p',
  };
}

// Consolidates the mobile inline-evidence drawer visibility predicates and
// host choice. Behavior mirrors the previous recurrenceInlineMatched /
// rollInlineMatched / structuresInlineMatched / digitsInlineMatched and
// allow*Drawer booleans:
// - recurrence: selection is a visible exact or family row for the list mode
// - roll: selection is a visible Roll prefix or an exact under a visible prefix
// - structures: selected structure exists in the analysis
// - digits: digit and digitPos keep separate dedicated blocks (never the
//   section-top fallback); other selections use the fallback host.
// hosts.<section> is 'attached' / 'fallback' / dedicated digit block name, or
// null when that section has no drawer host for this state.
export function inlineDrawerState({
  selection = null,
  lens = 'recurrence',
  mobileSection = 'combos',
  isExactListMode = false,
  visibleRows = [],
  visibleRolls = [],
  structures = [],
} = {}) {
  const showRecurrence = lens === 'all' || lens === 'recurrence';
  const showRoll = lens === 'all' || lens === 'roll';
  const showStructures = lens === 'all' || lens === 'structures';
  const showDigits = lens === 'all' || lens === 'digits';
  const allowCombosDrawer = lens !== 'all' || mobileSection === 'combos';
  const allowRollDrawer = lens !== 'all' || mobileSection === 'roll';
  const allowStructuresDrawer = lens !== 'all' || mobileSection === 'structures';
  const allowDigitsDrawer = lens !== 'all' || mobileSection === 'digits';

  const rows = Array.isArray(visibleRows) ? visibleRows : [];
  const rolls = Array.isArray(visibleRolls) ? visibleRolls : [];
  const structs = Array.isArray(structures) ? structures : [];
  const rowKind = isExactListMode ? 'exact' : 'family';
  const recurrenceInlineMatched = Boolean(
    selection
    && showRecurrence
    && allowCombosDrawer
    && rows.some(row => {
      const rowKey = typeof row === 'string' ? row : (isExactListMode ? row.number : row.familyKey);
      return selection.kind === rowKind && selection.key === rowKey;
    }),
  );
  const rollInlineMatched = Boolean(
    selection
    && showRoll
    && allowRollDrawer
    && rolls.some(r => (
      (selection.kind === 'rollAnchor' && selection.key === r.rollKey)
      || (selection.kind === 'exact' && String(selection.key).startsWith(r.prefix))
    )),
  );
  const structuresInlineMatched = Boolean(
    selection
    && showStructures
    && allowStructuresDrawer
    && selection.kind === 'structure'
    && structs.some(s => (typeof s === 'string' ? s : s.id) === selection.key),
  );
  const digitsInlineMatched = Boolean(
    selection
    && showDigits
    && allowDigitsDrawer
    && (selection.kind === 'digit' || selection.kind === 'digitPos'),
  );

  const recurrenceHost = !selection
    ? null
    : recurrenceInlineMatched
      ? 'attached'
      : (showRecurrence && allowCombosDrawer ? 'fallback' : null);
  const rollHost = !selection
    ? null
    : rollInlineMatched
      ? 'attached'
      : (showRoll && allowRollDrawer ? 'fallback' : null);
  const structuresHost = !selection
    ? null
    : structuresInlineMatched
      ? 'attached'
      : (showStructures && allowStructuresDrawer ? 'fallback' : null);
  const digitsHost = !selection || !showDigits || !allowDigitsDrawer
    ? null
    : selection.kind === 'digit'
      ? 'digit-block'
      : selection.kind === 'digitPos'
        ? 'digitpos-block'
        : 'fallback';

  return {
    allowCombosDrawer,
    allowRollDrawer,
    allowStructuresDrawer,
    allowDigitsDrawer,
    recurrenceInlineMatched,
    rollInlineMatched,
    structuresInlineMatched,
    digitsInlineMatched,
    hosts: {
      recurrence: recurrenceHost,
      roll: rollHost,
      structures: structuresHost,
      digits: digitsHost,
    },
  };
}

// Bet-fit pills shown on each 4D structure card. A single arrangement (4 alike,
// permCount 1) supports only Ordinary and Roll; System entries / iBet need
// multiple permutations (Rule 2.5), so they show as unavailable. Every
// multi-permutation structure (1 pair, 2 pairs, triple, 4 distinct) supports
// iBet, System N, Ordinary and Roll.
export function betFitPillsForStructure(permCount) {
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
