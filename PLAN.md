# PLAN — TOTO Multi-Draw Lookback, 7×7 Basket & System 7/8 Builders

## Problem / Objective

Upgrade three surfaces inside `src/TotoAnalyzer.jsx` while keeping all existing manual planning, ROI simulation, covering-wheel generation, CSV import/export, `Home`, and `4D` behavior intact:

1. **Past Records (`history` tab):** Reverse the draw orientation (`#D ⬅ #D-1..K`, newest on top/left) and default to an interactive **Snakes & Ladders Timeline** (each draw shown once, `L1` ladders, `L2–L5` curved snakes, dashed Main↔Additional crossovers, click-to-trace ball/draw sticky inspector, `25` draws/page pagination) with a toggle to **Reversed Cards (`#D ⬅ #D-1..K`)**.
2. **Analytics & Stats (`overview` tab):** Replace the `49×49` **Co-Occurrence Matrix** (`2,401` cells) with the **Rolling Basket 7×7 Heatmap** (`1–49` board showing repeat counts, `L1..LK` lag tags with `*` for Additional, anchor-echo gold borders, and anchor draw selection).
3. **Next Bet & ROI (`planner` tab):** Add **Recent-Cluster / Momentum System 7 & 8 Builders** (`3` System 7 + `3` System 8 combinations on the left ⬅ `1–5` source recent draws on the right, one-click `"Load into Planner"`, and a live causal walk-forward baseline) without altering the existing manual `betNumbers` selector, `roiSimulation`, or `Full System` / `Abbreviated (Covering)` wheeling generator.

All historical and builder views remain strictly honest: every System 7 (`S$7`, 7 lines) and System 8 (`S$28`, 28 lines) line carries identical `1 in 13,983,816` odds, and the live walk-forward baseline is displayed alongside the builders.

---

## Approach & Implementation Decisions

### Domain Glossary

- **Lookback window (`K`):** Shared integer `1..5` (default `3`) governing how many prior draws (`L1..LK`) are inspected behind each draw or anchor.
- **Draw pool (`drawPool`):** The active ball set for a draw driven by the header `includeBonus` toggle — `7` balls (`6` main + `1` additional) when `7 Balls (Main + Bonus)` is active, or `6` main balls when `6 Balls (Main Only)` is active.
- **Ladder (`L1`) vs Snake (`L2–L5`):** A repeat from the immediately preceding draw (`lag = 1`) vs a curved repeat across `2..5` draws back (`lag = 2..5`).
- **Main ↔ Additional crossover (`cross`):** A repeat where a ball's role flips between Main and Additional across the two draws (only possible when `includeBonus` is `true`).
- **Rolling Basket:** The union and per-number lag list (`L1..LK`) of balls appearing in the `K` draws immediately preceding a chosen anchor draw.
- **Archive-derived ball:** A ball included in a System 7/8 suggestion (e.g., via `Cluster Companions` or `K=1` slot fill) that had `0` appearances inside the active `K`-draw window; explicitly badged `Archive` in the UI.
- **Context row:** A dimmed draw row rendered in `Snakes & Ladders` solely to anchor `L1..LK` SVG connectors across a `25`-draw page boundary or active overlap/search filter.

### Pure Engine Seam (`src/engines/toto/lookback.js`)

Extract all pure TOTO parsing, lookback, basket, suggestion, and walk-forward baseline logic into `src/engines/toto/lookback.js` with zero React/DOM dependencies:

```js
// Shared draw validator (1..49 integers, 6 unique main + 1 additional)
isValidDraw(draw) -> boolean

// Pure CSV parser (replaces side-effectful parseCSVData on mount)
parseTotoCSV(text) -> { draws: Draw[], errors: string[] }

// Active ball pool for a draw under includeBonus (6 or 7 balls)
drawPool(draw, includeBonus) -> number[]

// Full-archive lookback model (newest-first, deduplicated by drawNo)
computeLookbackRows(draws, lookbackK, includeBonus) -> LookbackRow[]
// LookbackRow: { draw, idx, matched, matchCount, nearestLag, links, pairEchoes, priorDraws, hasWindow }

// 7x7 Rolling Basket before anchorDrawNo (defaults to newest draw)
computeRollingBasket(draws, anchorDrawNo, lookbackK, includeBonus) -> {
  anchor, windowDraws, priorCount, isPartialWindow,
  cells, // 1..49: { num, hits: [{ lag, drawNo, isAdd }], count, inAnchor, isAnchorAdd }
  activeCount, multiCount,
}

// Three distinct System 7 & System 8 builders over newest K draws + archive co-occurrence
buildSystemSuggestions(draws, lookbackK, includeBonus) -> {
  win, stats, activeCount,
  sys7: Suggestion[], // 3 strategies
  sys8: Suggestion[], // 3 strategies
}

// Strictly causal walk-forward baseline computed live from activeDraws (no lookahead)
computeWalkForwardBaseline(draws, includeBonus) -> {
  totalDraws,
  byK: [{ k, intervals, avgBasket, actualAvg, expectedAvg, zeroPct, sys7AvgHits, sys8AvgHits } | null],
}
```

### Normative System 7 & 8 Strategy Algorithms

All three strategies operate on `win = sortedDraws.slice(0, K)` (newest `K` draws) and `coAll` (pairwise co-occurrence across `sortedDraws` under `includeBonus`):

1. **Recency Core (`1/lag`):**
   - Score each `n ∈ 1..49` across `win` by `recency = sum(1 / lag + (isMain ? 0.15 : 0.05))`.
   - Rank descending by `recency`, then `hits` in `win`, then `coWithWin` (sum of `coAll[w][n]` over unique balls in `win`, used only when `win` has fewer than `7` or `8` unique balls at `K=1`), then ascending `num`.
2. **Band-Balanced Basket:**
   - Partition `1..49` into the 5 TOTO decade bands (`1–10`, `11–20`, `21–30`, `31–40`, `41–49`).
   - Within each band, rank candidates by `hits` in `win` desc, `recency` desc, `coWithWin` desc, `num` asc.
   - Round-robin pick 1 top candidate per band (visiting bands with active `win` balls first, then remaining bands via `coWithWin` if `K=1` leaves a band empty) until `7` (System 7) or `8` (System 8) numbers are selected, then sort ascending.
3. **Cluster Companions:**
   - Select up to `3` anchors from `win` ranked by `hits` desc, `recency` desc, `num` asc (at `K=1`, top `3` main balls by `recency`).
   - Score all remaining `n ∈ 1..49` by `sum(coAll[anchor][n])` across the full archive, breaking ties by `hits` desc, `recency` desc, `num` asc. Take top `size - anchors.length` companions and sort ascending.
   - Any selected ball with `hits === 0` in `win` is listed in `archiveDerivedNums` on the suggestion object and rendered with an `Archive` indicator.

### Structural Strategy Diversification

Pairwise distinctness of the three builders per system size is **structural, not data-dependent**. Each strategy exposes its full preference ranking over `1..49` (its raw pick is the top `size` entries; deeper entries feed substitutions). Strategies are built in `STRATEGIES` order (`recency`, `band`, `cluster`) per system size:

- If a strategy's raw set equals an already-built strategy's set for the same system size, it is diversified deterministically: the colliding strategy's **lowest-ranked selected ball is substituted for its next-ranked candidate outside the collided set** (each strategy's own ranking is the only substitution source; never random).
- A ball substituted out of a pick is never re-added (it would recreate the collision), which also guarantees termination; if a substitution recreates another accepted set, the rule re-applies against that set.
- `archiveDerivedNums` semantics are preserved: a substituted ball with zero `win` hits is flagged `Archive`.
- `computeWalkForwardBaseline` reuses this same builder, so the walk-forward baseline evaluates exactly the diversified sets that ship in the UI.

### Causal Walk-Forward Baseline & Small-Dataset Rules

- **Zero lookahead leakage:** `computeWalkForwardBaseline` iterates chronologically from oldest draw to newest draw, accumulating the co-occurrence matrix incrementally *after* evaluating each target draw `i` against its preceding `K` draws and prefix co-matrix. Never reuse the full-archive `coAll` inside the walk-forward loop.
- **Live computation & small datasets:** The UI computes the baseline live via `useMemo` over `activeDraws` (zero hardcoded 349-draw constants in copy). When `activeDraws.length <= k`, that `k` row returns `null` (never `NaN` or `Infinity`) and the UI displays an explicit insufficient-history notice.

### State, Filter, Layout & Mount Boundaries

- **Silent CSV mount merge:** `useEffect` on mount calls pure `parseTotoCSV(text)` and merges with `BASE_HISTORICAL_DRAWS` via `setCustomDataset(merged)` only — never calling `setActiveTab('overview')` or setting `syncMessage`. Explicit CSV upload/paste retains existing tab-switch and status behavior.
- **Shared `K` & `includeBonus`:** `lookbackK` (`1..5`, default `3`) lives in `TotoAnalyzerApp` alongside `includeBonus` and drives `Past Records`, `Rolling Basket 7×7`, and `System 7 & 8 Builders` consistently.
- **Filter & search alignment:** Split `pairStats` (`K=1` consecutive pairs for `Overview` KPI cards and `Observed vs Expected Matches` against `THEORETICAL_6` / `THEORETICAL_7`) from `lookbackCounts` (`K`-window echo counts for `Past Records` filter chips). Clicking an `Overview` consecutive-pair card/row (`handleSelectMatchFilter`) sets `lookbackK = 1` alongside `selectedMatchFilter` so `Overview` counts match `Past Records` 1-to-1. `searchQuery` matches draw number, date, or any ball in `drawPool(draw, includeBonus)`.
- **Sticky inspector & SVG connector integrity:** Switch `TotoAnalyzer.jsx` root container from `overflow-x-hidden` to `overflow-x-clip` (matching `AppShell.jsx`) so `position: sticky` works for the desktop `Snakes & Ladders` inspector. Compute `computeLookbackRows` over the full ordered `activeDraws` list; paginate `Past Records` at `25` primary draws/page (`"Show 25 more"`), and render dimmed `Context` rows for any `L1..LK` source draws crossing a page boundary or active filter so every `L1..LK` tag has a real SVG connector. Measure SVG paths in `useLayoutEffect` + `ResizeObserver` with bow control points clamped inside the stage width.
- **Anchor guard in `Rolling Basket 7×7`:** Quick-anchor buttons target newest draws with full `K`-draw history; selecting an older edge draw with `< K` prior draws displays an explicit partial-window notice (`M of K prior draws`).
- **Planner placement & `"Load into Planner"`:** Mount `SystemBuildersPanel` in `planner` right below `Next Bet Planner & Simulator` (and its conditional `ROI & Prize Simulator` / `Most Recent 10 Draws Overlap`) and above `Wheeling System Generator`. Clicking `"Load into Planner"` sets `betNumbers` to the 7 or 8 numbers, clears both `generatedWheel` (`[]`) and `wheelMeta` (`null`) without changing `wheelMode`, and triggers a `pendingScrollRef` checked in `useEffect([betNumbers])` so `ROI & Prize Simulator` is guaranteed mounted before `scrollIntoView`.
- **Panel isolation & typography:** Wrap each new panel (`SnakesLaddersTimeline`, `RollingBasketHeatmap`, `SystemBuildersPanel`) in a local `PanelErrorBoundary`. Enforce `>= 12px` computed font size across all new/modified TOTO components (stacking `7×7` lag tags cleanly at `375px` mobile) and concise single-line `card-desc` subtitles.

---

## Testing Decisions

- **Primary engine seam:** Extend `scripts/test-engines.mjs` directly against `src/engines/toto/lookback.js` (preserving all 251 existing 4D checks unchanged).
- **What makes a good test:**
  - `parseTotoCSV` valid/invalid row handling and `isValidDraw` bounds (`1..49`, 6 unique mains + 1 additional).
  - `computeLookbackRows` `K=1..5` and `6`- vs `7`-ball parity, `cross` flag accuracy, and pagination-independence (link counts for a draw do not change when slicing).
  - `computeRollingBasket` lag tags, `isAdd` flags, anchor-echo flags, and partial-window handling.
  - `buildSystemSuggestions` pairwise distinctness across all `K ∈ {1..5} × includeBonus ∈ {true, false}` on the live `public/toto_official.csv`, valid lengths (`7`/`8`), unique `1..49` integers, and `archiveDerivedNums` flagging.
  - **Structural diversification seam:** a 3-draw collision fixture (whose raw `recency`/`band`/`cluster` sets collide at `K=1..2` and beyond) pins 3 pairwise-distinct sets at every `K ∈ {1..5} × includeBonus`, plus hand-derived substitution expectations (which ball each colliding strategy drops and promotes, including the re-collision/ping-pong guard case).
  - `computeWalkForwardBaseline` exact match against an independent per-prefix reference for the live archive, `0/1/5/6`-draw small-dataset guards (no `NaN`), and a synthetic lookahead-leakage test where future co-occurrences must not affect earlier walk-forward predictions.
  - **Archive-refresh seam:** Numeric oracle expectations (the reviewed 348-draw snapshot and pinned walk-forward values) live in immutable `scripts/fixtures/toto-lookback-frozen.csv`, while live-archive assertions use structural invariants, dynamic `D.length` arithmetic, and an appended synthetic next draw so scheduled data refreshes never require retargeting the tests to a specific draw number.
- **Browser verification seam:** Live Vite preview on desktop (`1440×900`) and mobile (`375×812`) across `#/toto` (all 4 tabs), `#/home`, and `#/4d`, verifying zero console errors, geometric zero horizontal overflow (`scrollWidth <= clientWidth` and `rect.right <= innerWidth + 1` with `overflow-x: visible` check), `>= 12px` computed font sizes on new components, aligned SVG connectors across resize/pagination/filter/click, silent mount CSV merge, and regression-free manual planner/wheeling/CSV import/export.

---

## User Stories / Scope

- As a TOTO player, I can inspect `Past Records` newest-first (`#D ⬅ #D-1..K`) in an interactive `Snakes & Ladders` timeline (with click-to-trace ball/draw isolation, `25/page` pagination, and a `Reversed Cards` toggle) without losing connectors across filters or page boundaries.
- As a TOTO player, I can inspect a `7×7` `Rolling Basket` heatmap (`1–49`) on `Analytics & Stats` for any anchor draw and `K=1..5` lookback window, seeing repeat counts, `L1..LK` lag tags (`*` for Additional), and anchor echoes.
- As a TOTO player, I can compare three genuinely distinct System 7 (`S$7`) and System 8 (`S$28`) recent-cluster / momentum builders (`Recency Core`, `Band-Balanced Basket`, `Cluster Companions`) alongside their `K` source draws and live causal walk-forward baseline, and load any suggestion into the manual planner & ROI simulator in one click.

---

## Out of Scope

- Modifying `parse_toto.py`, `public/toto_official.csv`, `public/toto_official.json`, or scraping jackpot/cascade metadata.
- Altering existing manual `betNumbers` selection rules, `roiSimulation` prize math, `Full System` / `Abbreviated (Covering)` wheeling generator, or CSV export format.
- Modifying `src/shell/AppShell.jsx`, `src/shell/HomePage.jsx`, `src/fourd/*`, or `src/engines/fourd/*`.
- Merging, rebasing, pushing, or creating worktrees from `feat/toto-lookback`.
