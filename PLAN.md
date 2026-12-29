# PLAN — Mobile UX & OpenUI-Inspired Visual Rework

## Problem / Objective

Rework mobile framing, visual hierarchy, and interactive analytical flow across `Home`, `TOTO`, and `4D` (`Bet & Planner` and `Insights & Fairness`) while preserving every existing TOTO and 4D calculation, guardrail, and desktop workflow:

1. **Global Mobile Framing — Tight Cards (`Home`, `TOTO`, `4D`):** Eliminate the nested mobile padding (`75px` on 4D/Home and `102px` double-wrapped padding on TOTO at `375px`), remove TOTO's duplicate outer shell wrapper, replace 2-tap mobile `<select>` tab dropdowns on both TOTO and 4D with 1-tap tab pills, enforce a `>= 12px` computed label typography floor across 4D and Shell, and upgrade Home's 3 bottom cards into live hosted-archive status tiles with quick-jump links.
2. **4D `Bet & Planner` — Option B (Tight Cards + Sticky Slip Dock + Light Context + Live Engine Frontier):** Streamline the mobile and desktop flow (`Your number` with Light expandable `Number context` pill → `Bet Types` with inline `Quick rebalance` chips → live `Risk vs Hit-Chance Frontier` → `This slip` with Return/House-Edge and Big/Small split bars → `What each bet pays` with `Combined | By bet` toggle → `How this slip has done` with `Curve | Hits` toggle), fix the mixed-pool `pAnyPrize` and duplicate-entry `portfolioStats` bugs at the engine seam, and pin a mobile-only (`< sm`) Sticky Slip Dock while keeping desktop (`>= sm`) as the centered 1-column layout.
3. **4D `Insights & Fairness` — Option B (Sticky FilterBar + Inline Accordion Drawer):** Replace the 3 stacked header/scope/focus bars with a compact sticky `FilterBar` (`<= 120px` collapsed on `375px`) and collapsible `EmpiricalProofStrip`, add a 2×2 KPI strip, render `4D Roll` as a zero-horizontal-scroll 2×5 mobile grid, add an OpenUI `Intervals`-style 4-position fairness strip and `Count | ±pp | %` heatmap toggle in `Digits & positions`, and render an Inline Accordion Drawer directly under tapped items on `< lg` (with a fallback top-of-lens anchor when no trigger is visible) while preserving the sticky right-hand `EvidenceInspector` and `All 4` lens on desktop (`>= lg`).

---

## Approach & Implementation Decisions

### Domain Glossary

- **Tight Cards framing:** Mobile outer padding `px-1.5 py-2` (`sm:p-6 md:p-8`), card padding `p-3` (`sm:p-5`), `rounded-xl` (`sm:rounded-2xl`), and `space-y-3` (`sm:space-y-6`), reclaiming `37px` on 4D/Home and `64px` on TOTO at `375px`.
- **Mixed-pool coverage (`B`, `S`, `U`):** Distinct numbers covered by Big entries (`B`, eligible for all 23 prize slots), Small entries (`S`, eligible for top-3 slots only), and their union (`U = B ∪ S`).
- **Sticky Slip Dock:** Mobile-only (`sm:hidden`) fixed bottom bar displaying total slip cost, 1st-prize payout (`up to $X`), exact any-prize chance, expected return (`¢/$1`), and a smooth scroll jump to `#slip-summary`.
- **Light `Number context` drawer:** Collapsed summary pill under `Your number` expanding to structure, exact/family hits, digits, pairs, observed arrangements, and dated exact hits (with actual draw dates), omitting `BetTradeoffTable` because `Risk vs Hit-Chance Frontier` compares bet types directly below.
- **Live Engine Frontier:** Per-`$1` unit comparison across `Ordinary`, `iBet`, `4D Roll`, and `System` under an explicit reference pool (`Small` when active legs are Small-only, `Big` otherwise with mixed-slip labelling), highlighting active slip legs and marking `iBet` / `System` `N/A · Rule 2.5` on one-permutation numbers (`0000`…`9999`).
- **Inline Accordion Drawer & Fallback Anchor:** On `< lg`, tapping a family/exact row, `ABC_` prefix or `ABCD` ending cell, structure row, or digit/position cell expands evidence directly underneath that trigger (tapping the same trigger collapses it). When an active selection has no visible trigger in the current lens/page/filter (e.g., inspector-to-inspector drill-down into a `Pair`), a fallback inline drawer renders at the top of the active lens.

### Pure Engine Contracts & Seams

1. **Mixed-Pool & Portfolio Aggregation (`betMath`):**
   ```js
   // Exact distinct-slot hypergeometric probability when Big covers B numbers (23 slots)
   // and Small covers S numbers (top-3 slots only), with U = B ∪ S:
   // P(miss all 23) = C(10000 - |U|, 3)/C(10000, 3) * C(9997 - |B|, 20)/C(9997, 20)
   pAnyPrizeMixed(bigCount, unionCount) -> number
   ```
   - `portfolioStats(entries)` aggregates identical `(number, betType, pool, position)` entries before summing variance (so two `$1` entries match one `$2` entry) and computes `pAnyPrize` via `pAnyPrizeMixed(bigNumbers.size, unionNumbers.size)`.
   - `slipSummary({ number, legs, days })` exposes `bigSpend` and `smallSpend` in dollars spent per draw (accounting for `System ×perms` and `Roll ×10`) and inherits the exact mixed-pool `pAnyPrize` from `portfolioStats`.

2. **Deep Slip Projections (`slip`):**
   Reuse a single internal leg-lowering core (`legEntries`, `legNotOffered`, `legCostPerDraw`, `legPayoutTable`) across three pure projections:
   ```js
   slipFrontier({ number, legs }) -> {
     referencePool: 'big' | 'small',
     isMixed: boolean,
     isEmpty: boolean,
     rows: [{
       type, offered, activeOnSlip, unitCost, distinctCovered,
       pAnyPrize, maxFirstPrize, sdPerDollar, rtpPerDollar
     }]
   }

   slipCombinedPayouts({ number, legs }) -> {
     tiers: [{ label, key, big, small, total }], // exact-number single-tier sum across active offered legs
     byLeg: [{ type, costPerDraw, perms, hasBig, hasSmall, rows }], // hides $0 pool columns
     maxCombined: number
   }

   slipReplayCurve({ number, legs, draws, excludeSweep = false }) -> {
     ...replayResult, // consumes slipReplay once; never replays twice
     points: [{ drawNo, date, won, costPerDraw, netDelta, cumulativeNet }], // oldest -> newest, all eligible draws
     hitRows: [{ drawNo, date, won, legs: [{ type, pool, won, hits }] }],
     minNet: number,
     maxNet: number,
     finalNet: number, // === replayResult.net
     peakDraw: { drawNo, date, won, cumulativeNet } | null
   }
   ```

3. **Edge Report Validation Hardening (`signalLab`):**
   - `validateReport(report)` guards `Array.isArray(report.battery)` and non-null object entries before iterating so malformed payloads (`battery: {}`, `battery: [null]`) return `{ ok: false, errors }` cleanly without throwing.

### Responsive & Layout Contracts

- **Desktop (`>= sm` / `>= lg`) — Option 1:**
  - `Bet & Planner`: Sticky Slip Dock is `sm:hidden`; `>= sm` keeps the centered `max-w-[30rem]` column with inline `This slip` card.
  - `Insights & Fairness`: `< lg` uses the Inline Accordion Drawer (with fallback top-of-lens anchor); `>= lg` preserves the 2-column `lg:grid-cols-[1.15fr_0.85fr]` layout with sticky right-hand `EvidenceInspector` and `All 4` lens.
- **Home Live Status Tiles:**
  - Fetches `toto_official.json`, `4d_official.json`, and `4d_signal_report.json` with graceful fallback on partial outages or malformed payloads.
  - Labels counts honestly as **"Hosted archive"** (never claiming local CSV import state) and renders the validated Edge Tester verdict via `validateReport`.
- **Typography & Overflow Guardrails:**
  - Every label in `AppShell`, `HomePage`, `FourDAnalyzer`, and `InsightsExplorer` uses `>= 12px` computed font size (`text-[12px]` or `text-xs` under `html { font-size: 112.5% }`).
  - Zero document horizontal overflow across `375`, `639`, `640`, `1023`, `1024`, and `1440` widths; mobile `4D Roll` 2×5 grid has zero horizontal scroll.
  - Allowed intentional inner scrollers: TOTO `SystemBuildersPanel` source-draw strip, `SnakesLaddersTimeline` container, `InsightsExplorer` `DrawEvidenceList` / `MatchingNumbersChips` vertical `max-h-*` lists, and `TotoAnalyzer` generated wheel lines vertical `max-h-96` list.

---

## Testing Decisions

- **Seams chosen:** Pure engine functions in `betMath`, `slip`, and `signalLab` tested via the dependency-free Node harness (`scripts/test-engines.mjs`), paired with live Vite browser verification across desktop (`1440×900`), breakpoint boundaries (`639`, `640`, `1023`, `1024`), and mobile (`375×812`).
- **What makes a good test:**
  - Independent mathematical oracles for `pAnyPrizeMixed` (all-Big, all-Small, identical Big/Small, and mixed `1234` Ord Big + iBet Small = `0.9170%`), duplicate-entry `portfolioStats` SD invariance (`2×$1 === 1×$2`), `slipFrontier` Rule 2.5 `1111` and Big/Small/mixed pool switching, `slipCombinedPayouts` exact-number summation without multiplying by perms/Roll/days/Starter slots, and `slipReplayCurve` chronological endpoint parity (`finalNet === replayResult.net`), Sweep-day exclusion, and empty-archive safety.
  - Malformed `validateReport` inputs (`battery: {}`, `battery: [null]`).
  - Live browser interaction checks: TOTO 3-tab regression (Stats / Next Bet & ROI / Data & Sync; Draw history timeline folded into Stats — `Snakes & Ladders`, `Reversed Cards` adjacent mode, `Rolling Basket 7×7`, `System 7/8` → `Load into Planner` → ROI scroll, wheeling after tab re-entry, `includeBonus`, CSV import/export) and 4D flows (Rule 2.5 `1111`, `MAX_STAKE` `$100M`, `offerForSlip` / `draftForValue` synchronous invalidation, `Use in Planner` handoff, sticky `FilterBar` collapsed height `<= 120px` on `375px`, Sticky Slip Dock clearance at last replay row).
- **Prior art:** `scripts/test-engines.mjs` (`306` existing checks covering 4D constants, `slip.js` spend conservation, `drawStats.js` analysis/context, `signalLab.js`, and TOTO lookback/walk-forward).

---

## User Stories / Scope

1. **Ticket 1 — Global Tight Cards Shell, TOTO 1-Tap Pills & Live Home Status Tiles** *(no blockers)* — TOTO adopts the 3-tab layout from the design preview (Stats / Next Bet & ROI / Data & Sync) with the Snakes & Ladders timeline folded into Stats as `Draw history`; the Stats top row shows `Hot–Cold Frequency Gap`, `Most Common Splits` and `Actual vs Expected` cards computed from the exact hypergeometric overlap shared with the match chart (user scope decision 2026-12-28).
2. **Ticket 2 — 4D Shell Framing, 1-Tap Tabs, Mixed-Pool Engine Fix & Live Slip Dock** *(blocked by Ticket 1)*
3. **Ticket 3 — 4D Bet & Planner Live Frontier, Light Context Drawer, Combined Payouts & Replay Curve** *(blocked by Ticket 2)*
4. **Ticket 4 — 4D Insights Sticky FilterBar, 2×2 KPI Strip & Timeline Inline Accordion** *(blocked by Ticket 1; parallel with Tickets 2–3)*
5. **Ticket 5 — 4D Insights 2×5 Mobile Roll Grid, Structures & Digits Intervals/Heatmap Toggle** *(blocked by Ticket 4)*

---

## Out of Scope

- Adopting `@openuidev/dashboard-library` or `@openuidev/intelligent-ui-library` runtime packages or LLM streaming dependencies.
- Changing TOTO mathematical engines (`src/engines/toto/lookback.js`), wheeling algorithms, or Python scrapers (`parse_4d.py`, `parse_toto.py`, `scripts/signal_lab.py`).
- Adding sub-tab hash routing (`#/4d/insights`) or sharing local CSV import state into `HomePage`.
- Personal bet logging / ROI tracker or multi-number 4D slips (post-v1 backlog).
