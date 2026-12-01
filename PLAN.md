# PLAN — 4D Draw Insights & Planner Context Rework

## Problem / Objective

Replace the 4D `Insights & Fairness` tab's dense per-prize digit tables, prominent chi-square table, duplicate entertainment card, and prominent Edge Tester panel with an interactive, descriptive draw explorer aligned with Singapore Pools 4D bet structures (`Ordinary`, `System Entry`, `iBet`, `4D Roll`), and bring the same descriptive historical context into the `Bet & Planner` tab for any complete four-digit number.

All historical views remain strictly descriptive: draws are independent, fixed expected returns per $1 stay Big 65.9¢ / Small 58.0¢, the archive contains no physical ball-set or rotation metadata, and no historical count or pattern implies improved next-draw odds.

## Approach & Implementation Decisions

### Domain Glossary

- **Eligible draw:** a validated draw record whose authoritative `isSweepDay` flag is `false` (Singapore Sweep-derived draws are excluded from descriptive statistics and live fairness checks, while remaining valid for `Records` and `slipReplay`).
- **Window (`10` | `30` | `100` | `all`):** the newest `D` eligible draws after deduplication, validation, and Sweep exclusion (default `30`). `N = 23 × D` is the total winning-number observation count in the window.
- **Exact number:** a four-character decimal string (`0000`–`9999`), preserving leading zeroes and digit multiplicity.
- **Permutation family:** the canonical digit-sorted four-character multiset key (e.g. `0012` for `0102` and `2010`), preserving repeated digits and leading zeroes, paired with its exact arrangement count (`24`, `12`, `6`, `4`, or `1`) from the existing permutation engine.
- **Unordered pair:** a sorted two-digit multiset (`00`–`99`) tested for presence within a single winning number (`00` requires at least two zeroes; `0001` contains `00` once and `01` once).
- **Number structure:** one of five mutually exclusive classes determined by arrangement count: `4 distinct` (`24`), `1 pair` (`12`), `2 pairs` (`6`), `triple` (`4`), and `4 alike` (`1`).
- **Cross-draw family recurrence:** a permutation family observed in at least two distinct eligible draws in the window. Multiple arrangements of the same family within one draw count as multiple family hits, not cross-draw recurrence.
- **Exact repeat:** the same ordered four-digit number observed in at least two distinct eligible draws in the window.
- **Changed-order repeat:** at least two distinct ordered arrangements of the same permutation family observed across at least two distinct eligible draws in the window (can coexist with an exact repeat).

### Shared Validation & Analysis Seam

Extend the existing pure draw-statistics module with one shared validation rule and three pure analysis interfaces, keeping existing exports backward-compatible and leaving payout, stake, budget, and replay engines untouched:

```js
// Minimum draw-record contract enforced before hosted merge and inside analysis
// - drawNo: positive integer
// - date: valid "DD Mon YYYY" or "YYYY-MM-DD" calendar date
// - isSweepDay: explicit boolean (authoritative; fallback only when absent in legacy callers)
// - 1st, 2nd, 3rd: 4-digit strings; starter[10], consolation[10]: 4-digit strings
// - real non-Sweep draws can occasionally repeat a winning number across the 23 prize slots
//   (e.g. official draws 5558 and 5543 in public/4d_official.json), so shape/date/flag/4-digit
//   validation accepts all 23-slot official draws while distinct-draw recurrence still counts
//   distinct draws rather than within-draw prize-slot duplicates
validateDrawRecord(draw) -> { ok, draw?, reason? }

// Single descriptive snapshot shared by Insights Explorer and Planner Context
analyzeDraws(draws, { window = 30, excludeSweep = true } = {}) -> {
  windowRequested,          // 10 | 30 | 100 | 'all'
  drawsLoaded,              // valid draws in dataset
  drawsExcludedInvalid,     // malformed rows rejected
  drawsExcludedSweep,       // valid Sweep draws excluded from stats
  drawsEligibleTotal,       // total eligible draws available
  drawsAnalyzed,            // D (<= windowRequested when numeric)
  observations,             // N = 23 * D
  digitObservations,        // 4 * N
  dateRange,                // { newestDrawNo, newestDate, oldestDrawNo, oldestDate } | null
  newestLoaded,             // { drawNo, date, isSweepDay } | null
  newestEligible,           // { drawNo, date } | null
  eligibleDraws,            // all validated eligible draws (pre-window, used by Fairness audit)
  windowDraws,              // newest D eligible draws in the active window
  exactNumbers,             // ranked exact-number summaries + dated tier evidence
  families,                 // ranked permutation-family summaries + distinct-draw/repeat flags
  rollAnchors,              // ranked 3-digit 4D Roll prefixes (ABC_, 4th digit rolls) + observed endings
  pairs,                    // all 55 unordered pairs (00..99) with presence counts & matching numbers
  digits,                   // overall 0..9 counts (out of 4N) + positional 4x10 counts (out of N) + matching numbers
  structures,               // all 5 structure classes with observed counts/shares & space sizes
  repeats,                  // cross-draw family recurrences, exact repeats, changed-order repeats
  byExact,                  // lookup index for exact numbers
  byFamily,                 // lookup index for permutation families
  byRollAnchor,             // lookup index for 3-digit 4D Roll anchors
  byPair,                   // lookup index for unordered pairs
}

// Exact-number context derived strictly from the shared snapshot
numberContextFromAnalysis(number, analysis) -> {
  number,                   // validated 4-digit string
  familyKey,                // sorted 4-digit multiset key
  permCount,                // 24 | 12 | 6 | 4 | 1 (from betMath.permCount)
  structure,                // '4-distinct' | '1-pair' | '2-pairs' | 'triple' | '4-alike'
  exactHits,                // hits out of analysis.observations
  exactDraws,               // dated draw/tier evidence
  lastSeenGap,              // eligible draws since last exact hit in window, or null
  familyHits,               // total family hits out of analysis.observations
  familyDrawCount,          // distinct eligible draws containing the family
  observedArrangements,     // distinct exact numbers seen in this family
  hasExactRepeat,
  hasChangedOrderRepeat,
  digits,                   // unique digits in number with window counts & shares
  pairs,                    // unique unordered pairs in number with window presence counts
  betTradeoffs,             // rule-based coverage/cost/payout tradeoffs (Ordinary, System, iBet, Roll)
}

// Synchronized 4-card + cross-filter focus summary derived from active selection
deriveLinkedFocusSummary(selection, analysis) -> {
  isFocused, focusKind, focusKey, focusLabel,
  exact, family, roll, structure, digit, digitPos, pair,
  highlightDigits, highlightPositions,
  matchingNumbersSet, matchingFamiliesSet, matchingPrefixesSet, matchingStructureId,
}
```

- **Counting invariants:**
  - Exclusions (invalid rows, then Sweep rows) happen **before** slicing the newest `D` eligible draws.
  - Exact hits, pair presence, family hits, and structure counts sum/measure against `N = 23 × D`; digit occurrences sum to `4N` overall and `N` per digit position (`0..3`).
  - Deterministic tie-breaking: descending count, then ascending canonical key (`number`, `familyKey`, `pair`, or `digit`).
  - Zero-hit numbers report `0` observed hits honestly ("not observed in this window"), never dividing by zero or labeling a number "overdue."
  - `betMath.permCount` is reused only after validating four decimal digits; legacy `betAdviceFor` copy is not reused where it flattens rounded iBet payouts or implies historical advantage.

### State, Refresh, and Audit Boundaries

- **Durable Planner state:** Lift only `digits`, `days`, and `betGrid` to the 4D analyzer owner so switching between `Bet & Planner` and `Insights & Fairness` preserves selected bet types, remembered deselected stakes, and draw count without keeping a hidden mounted Planner running background replay. Transient focus drafts and pending `Select iBet at $X` offers reset naturally on remount.
- **Exact-number handoff:** Insights exposes "Use this number in Planner" only on explicitly displayed exact four-digit numbers (never on a sorted family key). Triggering it updates only `digits` and switches to `Bet & Planner`; `days` and `betGrid` stay intact while eligibility (Rule 2.5 on `0000`–`9999`), costs, payout tables, and replay recompute normally.
- **Partial Planner input:** Existing zero-padded pricing behavior stays unchanged; inline historical context suppresses analysis and displays an "enter all four digits" prompt until all four digit cells are filled.
- **Replay isolation:** `slipReplay` continues to run over the full loaded archive including Sweep draws by default; the Insights window never filters replay.
- **Hosted validation & session import overlay:** Hosted JSON rows pass `validateDrawRecord` before entering shared state; invalid rows cannot displace valid rows or reach `Records`, and payloads shrinking below 80% of the active baseline (`shouldAcceptHostedArchive`) are rejected with an error status while keeping the existing archive. Local CSV imports live in an in-session overlay keyed by `drawNo`. Hosted refreshes update the underlying hosted layer while local overrides retain precedence for matching `drawNo` values (including when a delayed initial fetch resolves after an import). Refresh failures preserve existing data and update only check status.
- **Separate status timestamps:** Track and display `lastCheckedAt` / refresh outcome (`advanced` | `unchanged` | `error` | `checking`), `newestLoaded`, `newestEligible`, and dataset source (`seed` | `hosted` | `imported` | `mixed`) separately. Never claim a successful hosted check proves Singapore Pools has published no newer draw.
- **Audit separation:** Fairness Check (live chi-square over all validated eligible loaded draws, withholding verdicts when `D === 0`) and Edge Tester (`4d_signal_report.json`, offline walk-forward audit with its own generation timestamp and draw count) are integrated directly where they substantiate the UI—Fairness status inside `Digits & positions` and the combined Fairness & Edge proof strip inside the top `Draw Insights` card—with explicit scope labels separating them from the selected explorer window and local CSV imports.

### UI & Interaction Architecture

- **Single connected workspace:** One compact scope bar (`10` / `30` / `100` / `all` eligible draws, structured window/newest/source pills, explicit `Refresh` button, and inline Fairness & Edge proof strip) governs every view below it, paired with 4 linked focus cards (exact number, family & structure, 4D Roll prefix, and digit spread/focus) driven by `deriveLinkedFocusSummary` and mapped 1-to-1 to the unified explorer's view tabs (`Timeline` | `4D Roll` | `Structures` | `Digits` | `All 4`) with a `Filter to focus` / `Reset` bar.
- **Visual-first explorer flow:** `Combinations & recurrence` pairs a draw-by-draw SVG timeline strip and arrangement waffle (`All families`, `Changed-order`, `Exact repeats`, `Exact numbers`) alongside a sticky `EvidenceInspector` (`AppShell` uses `overflow-x-clip` so `position: sticky` stays pinned beside every section on desktop, stacked cleanly under the active section at `375px`), followed by `4D Roll anchors (ABC_)` (10-ending `_0`–`_9` heatmap matrix aligned 1-to-1 with `ROLL_POSITION = 3`), `Number structures & bet-type fit` (4-tile pattern glyphs + observed-vs-expected dumbbell chart + bet-type pills), and `Digits & positions` (10% baseline deviation chart + 10×4 diverging baseline-centered positional heatmap with `(digit, position)` cell drill-down and live Fairness status). Clicking any exact number, family, Roll prefix, structure, digit, `(digit, position)` cell, or pair (including clickable digits/pairs inside `EvidenceInspector`) synchronizes all 4 focus cards, cross-filters/highlights the visual canvas, and updates the inspector together.
- **Visual & accessibility discipline:** Retain the dark slate surface (`#0f172a`) with a CVD-validated dark-mode palette (`#199e70` / `#d95926` / `#3987e5` for graphical marks >= 3:1; `#047857` / `#b93815` / `#2563eb` for text-bearing cell fills >= 4.5:1 vs white), system typography, proportional display figures with `tabular-nums` in aligned tables, keyboard-operable controls, hover/focus parity, and full numeric equivalents without relying on color alone.

## Testing Decisions

- **Primary engine seam:** Extend the existing Node engine harness (`scripts/test-engines.mjs`) directly against `validateDrawRecord`, `shouldAcceptHostedArchive`, `analyzeDraws`, `numberContextFromAnalysis`, and `deriveLinkedFocusSummary` rather than introducing a new test runner or testing private UI helpers. Prior art in the codebase already pins `betMath`, `drawStats`, `budgetPlanner`, `testBench`, and `slip` in one deterministic script.
- **What makes a good test:**
  - Preserve all 228 existing baseline checks unchanged (251 engine checks total: 228 baseline + 23 new).
  - Assert exact conservation laws (`4N` digits, `N` per position, `N` structures, `<= N` pair presence), exclusions-before-window slicing, malformed-row rejection (including same-ID non-displacement), leading-zero preservation, repeated-digit pair presence (`00` in `0001` vs `0123`), and the `0012` / `0102` single-draw vs multi-draw recurrence fixture.
  - Assert zero-hit custom numbers, all five structure classes, and Rule 2.5 tradeoff behavior without division-by-zero or NaN.
- **Browser verification seam:** Pure engine checks cannot verify tab-switch state preservation, refresh race/failure handling, responsive `375px` layout, keyboard focus parity, or audit scope separation. Verify those directly in the running Vite app with desktop and `375 × 812` screenshots, console/network inspection, and controlled browser fixtures where the live 30-draw window lacks edge cases (such as `4 alike`).

## User Stories / Scope

- As a 4D player, I can inspect recent draws starting from permutation families and exact winning numbers, switch between `10`, `30`, `100`, and `all` eligible draws, and click or focus any entry to inspect its dated draw and prize-tier evidence.
- As a 4D player, I can explore unordered digit pairs, all five number structures, and individual digit/position counts connected directly to matching winning numbers.
- As a 4D player, I can distinguish exact repeats from changed-order permutation repeats across distinct draws and read clear mathematical tradeoffs for `Ordinary`, `System Entry`, `iBet`, and `4D Roll`.
- As a 4D player, I can evaluate any complete four-digit number inline inside `Bet & Planner` and send an exact number from `Insights & Fairness` to `Bet & Planner` without losing my selected bet types, remembered stakes, or draw count.
- As a 4D player, I can trigger an explicit archive refresh, see truthful source and freshness status, and keep local CSV overrides intact across refreshes.
- As a skeptical user, I can still expand optional Fairness Check and Edge Tester audits with clear scope labels.

## Out of Scope

- Changes to `TotoAnalyzer.jsx`, TOTO engines, or Home dashboard behavior beyond keeping TOTO smoke-verified.
- Changes to prize tables, odds math, `betMath`, `budgetPlanner`, `testBench`, `slip` pricing/rebalance rules, or `ROLL_POSITION = 3`.
- Changes to `parse_4d.py`, `.github/workflows/*`, `public/4d_official.*` schema, `scripts/signal_lab.py`, `4d_signal_report.json` contract, or `package-lock.json`.
- Full phone-number input fields, LLM commentary, causal ball-set attribution, or invented predictive/heat scores.
- Merging, rebasing, pushing, or creating worktrees from this feature branch.
