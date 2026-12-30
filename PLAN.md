# PLAN — Deferred-Minors Sweep

Branch `fix/deferred-minors`, worktree `.claude/worktrees/deferred-minors`, cut from `main` at `d29cdb8`.

## Problem / Objective

Clear the 33 open deferred non-blocking findings accepted when `feat/mobile-ux-rework` was integrated at `d29cdb8`: the 32 enumerated items in the main HANDOFF deferred register plus the 24th carried-over unique item ("two scope pills / two chi passes note", round-20), included by user decision after Phase 1 validation showed the seed's count did not match its own enumeration. Scope covers UI minors, small engine/publisher fixes, and small test/code-quality items, with regression verification (`node scripts/test-engines.mjs`, `npm run build`) and live browser demonstration.

Excluded: the mixed-lag System 7/8 ranking redesign (KIV), Option B one-global-window across History/Basket/System Builders (KIV), genuine second-browser verification coverage, new features (so `budgetPlanner` stays unwired), and any merge/rebase/push from the worktree.

## Approach & Implementation Decisions

### Domain glossary (sweep terms)

- **Deferred item / finding:** a non-blocking issue recorded during the integrated mobile-UX rounds (see main HANDOFF deferred register and preserved `.claude/references/toto-baseline/worktree-HANDOFF-at-integration-1a7209b.md`).
- **Verify-only item:** an item found already resolved by prior work; closed with evidence and no code change.
- **Hero exact / representative exact:** the exact-number record a focus subject describes; linked-focus card slots (family, Roll, structure) derive from it when one exists.
- **Window leader:** an independent overview aggregation (top exact, top family, top Roll prefix, top structure, top digits) shown as a clickable overview card; a leader is not a match and carries no match badge.
- **Inline drawer / predicate helper:** the mobile inline evidence accordion and its consolidated visibility helper (attached host vs fallback host).
- **Selection revision (KPI-only):** a monotonically increasing token passed from the TOTO analyzer's KPI jump to the timeline's selection seam so a KPI jump resets the explicit draw selection without remounting or changing general filter behavior.
- **Replay draw basis:** the same draw list `slipReplayCurve` walks (`statsDraws(draws, { excludeSweep })`); Sweep-day counting must use this basis and the row `isSweepDay` flag (calendar heuristic only as fallback).
- **Per-draw contract (`portfolioStats`):** `ev`, `sd`, `pAnyPrize`, `distinctNumbers` describe one draw with all supplied entries; `cost` sums each original entry's `drawDays`; callers (e.g. `slipSummary`) own day scaling.
- **RAW FDR q:** the unrounded, finite Benjamini-Hochberg q published in `fdrQ`; verdicts are computed from the same raw q and the display formatter handles threshold-safe rendering.
- **JSON-safe invalid Roll sentinel:** `-1` emitted in replay rows for non-finite numeric Roll positions so JSON round-trips cannot revive them as slot 0; null/omitted stay slot 0; the shared `rollPosition` validator is unchanged.

### Validation outcome (all 33 items checked against code at `d29cdb8`)

- **Verify-only, already resolved (3):** A1 Window overview Bet tradeoffs at 1024×768 (table wrapped in `overflow-x-auto`; sticky inspector column scrolls with `max-h` + `overflow-y-auto`); A5 `InsightsExplorer` drawer/roll-matrix duplication (one shared `renderInlineDrawer` and one `EvidenceInspector` serve inline and desktop); B1 `ReversedCard` selection wired (`role=button`, `aria-pressed`, Enter/Space, `onSelect`; cross marker has no concrete defect — reported as no reproduction).
- **Record corrections:** the CSV paste box switches to `overview`, not `stats`; the three lookback K states are intentional (collapse previously rejected) — only the stale `activeTab` comment is fixed.
- **Confirmed open (30):** covered by tickets T1–T6 below. B8 "overflow focus/cursor nuance" has lost historical detail; it becomes a bounded keyboard-focus check reported honestly ("no reproduction in the approved cases" if nothing reproduces).

### Settled user decisions (2026-12-30, pre-plan batch)

1. **24th item included:** clarify the two fairness scopes in the Insights UI and keep the two scope pills distinct.
2. **Sweep replay:** keep replay including Sweep days (`excludeSweep` default unchanged); disclose the included count in the replay UI.
3. **KPI jump:** a KPI jump resets the explicit draw selection so the inspector follows filtered results; the reset is KPI-only so "Clear filter & jump" and ordinary chip persistence keep working.
4. **`portfolioStats` drawDays:** keep option A now (document per-draw contract, include `drawDays` in the merge key, pin tests); scaling (option B) is a possible later follow-up, not this sweep.
5. **`budgetPlanner`:** stays unwired (documented accepted deferral; wiring would be a new feature).
6. **Plan approval:** user approved this plan on 2026-12-30 (worktree session), including publishing tickets as GitHub issues labeled `ready-for-agent`.

### Advisor review incorporated

A fresh read-only advisor reviewed the draft and returned REVISE; the following survived and were adopted: keep window-leader overview cards (existing pinned test) and relabel them; derive focused Roll/Structure from the representative exact (structure/pair/digit branches); zero-hit `digitPos` nulls exact/family/Roll/structure and the structure badge; publish raw finite q (not 8-decimal rounding) and pair it with the shared formatter seam; KPI-only selection revision; Sweep count from replay basis flags; paste-forward applies to clipboard paste at all lengths with typed/IME unchanged; formatter/drawer/selection/paste tests move into owning tickets with one harness writer at a time; `optimal: true` only when the bounded whole-unit EV DP ran (pinned test updated intentionally); bounded keyboard-focus evidence for B8; inclusive near classifier tested at 9.8%/10.2%. Rejected/deferred: exact large-budget knapsack solver (kept documented cap + greedy fallback for an unwired engine), extracting trivial formatters solely to grow test counts, reopening B1's cross marker without a concrete failure, and rewording the A4 caveat beyond an estimate assumption (repeats are still paid per slot).

### Ticket graph (tracer bullets)

Waves are driven by single-writer ownership of `scripts/test-engines.mjs`; source-only tickets may run in parallel when files are disjoint.

1. **T1 — 4D Insights: coherence, legend, formatter, scope note** *(no blockers; owns harness for wave 1)* — items D5, D7, A2, A3, A4 (engine comments), A6, B6, B7, 24th item. Files: `src/engines/fourd/drawStats.js`, `src/fourd/InsightsExplorer.jsx`, a new pure formatting helper module, comment-only edits in `betMath.js`/`slip.js`, `scripts/test-engines.mjs`.
   - Focused branches derive Roll and Structure from the same representative exact (structure and pair branches anchor their Roll to the exact; digit branch keeps exact-derived structure; zero-hit `digitPos` returns null exact/family/Roll/structure with `matchingStructureId: null` and UI copy "No matching numbers in this window").
   - Overview keeps independent window leaders (pinned "Top structure" test preserved) and relabels the Roll/structure cards "Window leader: Roll prefix" / "Window leader: structure"; `matchingStructureId` stays null in overview; an explicitly selected Structure keeps its selection even without an exact representative.
   - Shared inclusive near classifier `|share − 10%| ≤ 0.2pp` for bars and heatmap; legend "Near 10% (±0.2pp)"; 9.8%/10.2% edges classified consistently; sign/value visible without color.
   - "sorted-digit family" visible caption on the Window overview family card.
   - A4 engine comments (betMath/drawStats/slip) caveat the 23-distinct/independence model as an estimate assumption.
   - A6: inline-drawer predicates consolidated into one pure helper taking enough context to choose attached vs fallback host (recurrence visible-row check, Roll visible-prefix exact, digits vs digitPos); behavior-identical JSX placement.
   - Badge shows `0.0494` (leading zero retained). `formatPValue` extracted into the pure module: compact decimals, threshold-safe escalation, two-decimal scientific only for genuinely tiny values, round-trippable final fallback near thresholds (never a rounded exponential that crosses 0.01/0.05), exact zero/missing handled.
   - Fairness scope pills get distinct labels in every state (including window = All eligible) plus a short note explaining the all-eligible χ² table vs the window χ² pass and why they can agree in All eligible.
   - Acceptance tests: synthetic leaders-differ-from-representative coherence case; zero-hit position where the digit exists elsewhere; overview leader pins; inclusive near edges; formatter both sides of both thresholds, exact equality, tiny values, and the q-cell (0.049996 at 3 digits); drawer helper cases.
2. **T3 — Publisher FDR precision end-to-end** *(no blockers; disjoint files; final q-cell display check after T1)* — item D10. Files: `scripts/signal_lab.py`, `src/engines/fourd/signalLab.js`, `public/4d_signal_report.json` (committed shared data — approved in scope).
   - Publisher stores the raw finite `q` (`float(q)`); verdicts unchanged. Validator keeps its legacy exact-0.05 allowance for older reports, with updated rationale.
   - **User-approved scope extension at the Stage B exit gate (2026-12-31, from the round-1 blind judge's nice-to-have):** version the report schema — publisher emits `reportVersion: 2` in both report paths; the validator applies the legacy exact-0.05 allowance only when `reportVersion` is absent (v1 five-decimal reports), enforces the strict rule at exactly 0.05 for v2 (`suspicious` requires `fdrQ < 0.05`; `0.05` with positive lift is `inconclusive` only), and rejects unsupported version values; the committed report is regenerated (scratch diff limited to the added field + `generatedAt`) and the harness pins both formats around 0.05.
   - **User-approved v2 schema completion (2026-12-31, round-9 blind review):** the v2 report additionally publishes each model's four per-position hit counts (`positionHits`), and the validator recomputes the publisher's exact statistics from them — per-position binomial tail p-values vs chance (0.1), Benjamini-Hochberg across the 12 model x position tests, best (min) q per model, `accuracy = round(hits / (4 * testSteps), 5)` with Python's half-even rule, and the strict verdict rule — so q-values and verdicts the hit counts cannot support are rejected exactly in both directions, on top of the deterministic numeric checks (exact 5-decimal model loss within the probability-floor/smoothing bounds, exact 3-decimal lift within its rounding bucket, `testSteps = max(0, drawsAnalyzed - 60)`).
   - Regenerate the committed report from tracked `public/4d_official.csv` with `uv run --with numpy --python 3.11 scripts/signal_lab.py`; first regenerate to a scratch output and confirm only `fdrQ` precision and `generatedAt` differ (483 draws / 423 testSteps / `no-edge` unchanged); final artifact uses the actual UTC generation time as CI does; record Python/NumPy versions.
   - Publisher numerical stability (round-11/12 review): `binomial_sf_ge` sums the binomial tail relative to the mode in log space, with `_log_binom_pmf` in KL form around the mean (`log1p` on one shared offset, Stirling corrections) so the large entropy terms never cancel, and early breaks that stop on underflowed zero terms; the validator mirrors the same formula with a shared p-cache and hoisted log-ratio. v2 validation rejects `testSteps` above a supported maximum of 1e9 (millions of years of 4D draws) instead of looping synchronously on absurd step counts, and malformed battery arrays always return `{ok:false}` rather than throwing. The committed report is regenerated (last-digit change in `fdrQ`: `0.9447715283105445` → `0.9447715283105288`; nothing else besides the already-recorded `positionHits`/`generatedAt`).
3. **T5 — 4D slip / FourDAnalyzer** *(blocked by T1 — harness writer)* — items B2, B5, D8, D9, A4 (FourDAnalyzer copy). Files: `src/fourd/FourDAnalyzer.jsx`, a new pure paste-distribution helper, `scripts/test-engines.mjs`.
   - Replay disclosure computes the Sweep-day count from the replay draw basis using the row `isSweepDay` flag (calendar fallback only), shown in the replay section; `excludeSweep` default unchanged.
   - Clipboard paste at any focused box and length fills forward from the focused box keeping earlier boxes, discloses and ignores overflow, preserves focus progression; typed/IME paths unchanged; pure helper tests include whole-number paste into box 1, four digits into a middle box, overflow from the last box, and the round-20 same-leading-digit paste regression.
   - Archive copy reworded without the "no gaps" continuity promise; dead `removedCount` condition removed after the dropped-draw gate (plus a check that a dropped payload never reaches the advance branch).
   - FourDAnalyzer 23-distinct caveat aligned with its estimate wording elsewhere.
4. **T2 — TOTO timeline, view-log, CSV, wording** *(blocked by T5 — harness writer)* — items C1, C2, B3, B4, D3, C3, C4, B8, D6. Files: `src/toto/SnakesLaddersTimeline.jsx`, `src/TotoAnalyzer.jsx`, `src/toto/timelineInspector.js`, `scripts/test-engines.mjs`.
   - KPI-only selection-reset revision consumed at the timeline's selection seam (repeated clicks on the same bucket reset; "Clear filter & jump" selection contract preserved; timeline not remounted; Repeat-Chain stays open). Behavior tests: same-bucket repeat, ordinary chip persistence, clear-filter-jump.
   - "previous loaded draw" wording across the mode chip, inspector, Pair Echoes, and comments. Window K pills hidden/disabled in adjacent mode with K retained on return; mode-aware empty copy ("No balls matched the previous loaded draw."). `ReversedCard` reuses the shared adjacent-match helper.
   - One-draw open Repeat-Chain renders despite the not-enough-history guard (banner preserved when neither comparison nor trace exists).
   - CSV paste box: no per-keystroke parsing and no mid-edit tab switch; explicit "Load pasted CSV" button; zero valid rows keep the previous dataset and stay put; partial-import error notice visible after successful navigation; file upload keeps immediate load; no parser changes.
   - Stale `activeTab` comment corrected; three lookback K states kept.
   - B8: named keyboard-focus targets (timeline draw rows/`ReversedCard`, horizontal tab/chip strips, inline drawer) verified for visible focus ring, focus scrolled into view, and pointer affordance; report "no reproduction in the approved cases" if none found.
   - D6: `timelineInspectorState` behavior tests modeling `isContext` rows (context-only draw stays visible when explicitly selected in Snakes, never becomes automatic selection ahead of filtered results, not counted visible in Reversed); source-string checks kept only where no pure seam exists, documented.
5. **T4 — 4D engines: roll serialization, planner contract, portfolioStats** *(blocked by T2 — harness writer; also follows T1's `betMath.js` comments)* — items D1, D2, D4, D11, B11. Files: `src/engines/fourd/testBench.js`, `src/engines/fourd/budgetPlanner.js`, `src/engines/fourd/betMath.js`, `scripts/test-engines.mjs`.
   - Replay rows normalize non-finite numeric Roll positions to `-1` (JSON-safe sentinel, not in the shared validator); already JSON-safe invalid values (e.g. 4) preserved; null/omitted still slot 0; round-trip `NaN`, `Infinity`, `-Infinity` rows re-feed priced 0 across payout, coverage, cost, and replay.
   - Keep `MAX_DP_BUDGET = 100000` and the greedy fallback. `optimal` is true only when the bounded whole-unit EV DP ran (`max_ev` within cap) and false otherwise (heuristic modes and over-cap fallback); over-cap results disclose the fallback; max_ev blurb and tie-order comment match the DP (ranked iteration + reconstruction; no stronger tie promise); mode lookup requires a string own key (`Object.hasOwn`) so prototype keys fall back to `max_hit`.
   - Tests: cap boundary, over-cap allocation validity/cost/unspent/candidate-order stability, prototype keys, intentional update of the pinned `optimal === false` max_ev test.
   - `budgetPlanner` stays unwired; header comment notes the accepted deferral.
   - `portfolioStats`: include normalized `drawDays` in the merge key (mathematical outputs unchanged); JSDoc documents the "one draw with all supplied entries" per-draw contract (cost sums per-entry drawDays; do not use this EV over multi-day cost as RTP); tests pin mixed drawDays order-independence and per-draw semantics.
6. **T6 — Test-quality cleanup** *(blocked by T1, T2, T4, T5 — harness writer)* — items B10, D6-remaining, B9 closure. File: `scripts/test-engines.mjs`.
   - Replace/remove the two same-solver `wheelCoverageCurves` stake assertions; keep the independent covering enumeration and pin an independently known chart point or omission.
   - Audit remaining source-string JSX checks: convert where a pure seam exists (behavior tests already land in T1/T2/T5), otherwise document why the source check remains.
   - B9 closure: confirm decision-rich JSX helpers are extracted and tested (p-value formatter/summarizer, paste distributor, adjacent/nearest helpers) without extracting trivial formatters solely to grow the test count.

### Quality bar & stopping condition

- **Completeness:** every one of the 33 items is fixed with evidence, verified-resolved with evidence, or documented per the settled user decisions; no item silently dropped.
- **Regression floor:** `node scripts/test-engines.mjs` green in both modes — with the preserved preview modules present (baseline 533 passed / 0 failed) and clean-archive mode without them (baseline 525 / 0); counts are baselines, not fixed final numbers. `npm run build` exit 0. Harness is run at each harness-owner checkpoint and at Stage A and Stage B exits.
- **Live demonstration:** fresh-verifier browser evidence under the strict matching-frame/no-click gate — `375×812` and desktop `1280×800` for every UI change, `1024×768` for the Bet tradeoffs/legend checks, and an intermediate `sm–lg` point for the A6 drawer/roll-table path; 0 console errors; the feature must be visibly working end-to-end.
- **Data integrity:** committed report passes `validateReport`; diff limited to `fdrQ` precision plus timestamp; `package-lock.json`, workflows, parsers, and manifests unchanged; `git diff --check` clean.
- **Code quality:** engine contracts documented (`portfolioStats` per-draw, max_ev cap/fallback, JSON-safe Roll sentinel); decision-rich helpers tested; no behavioral regressions in existing pinned contracts except the named intentional updates.
- **Stopping condition:** Stage A exits when the approved demo is shown and acknowledged by the user (UI/design work requires explicit Stage A demo approval before any Stage B audit). Stage B exits when the fresh blind judge reports no must-have findings and the orchestrator's separate acceptance checklist passes with concrete evidence. An item that turns out to need a product/architecture/shared-file/acceptance-criteria decision beyond recorded intent stops and is escalated rather than invented.

## Testing Decisions

- **Seams:** the dependency-free Node harness `scripts/test-engines.mjs` for pure engines and newly extracted pure helpers (p-value formatting/summary, inline-drawer predicate, paste distribution, adjacent/nearest timeline helpers, selection-revision helper); `src/toto/timelineInspector.js` as the existing pure timeline-state seam extended for `isContext` rows; live Vite browser checks for JSX-only behavior via a fresh verifier.
- **What makes a good test:** independent oracles (hardcoded known wheel line counts, hand-derived threshold cases 0.049996 / exact equality / tiny values, synthetic analysis fixtures where leaders differ from the representative exact and where a zero-hit digit exists elsewhere); behavior checks that fail if the production branch regresses; round-trip tests (`JSON.parse(JSON.stringify(row))`) for the Roll serialization contract; contract pinning tests for `portfolioStats` and the planner's `optimal` semantics.
- **Harness discipline:** one writer at a time (ticket blocking edges); each ticket appends tests in its own named section; combined harness run at every checkpoint; existing 533 checks preserved except the named intentional updates (`optimal` for bounded max_ev; overview top-structure pin preserved).
- **Prior art:** existing `deriveLinkedFocusSummary` coherence probes (test-engines ~2321–2402), `portfolioStats` mixed-days test (~915–932), Roll position guard tests (~264–292), planner honesty tests (~645–671), wheel tests (~3088–3165), review instrumentation (`git diff --check`), and the prior worktree's verification procedure and evidence layout.

## User Stories / Scope

- As a 4D Insights user, every hero card and structure badge describes the same subject (or an explicitly labeled window leader), the Digits & positions legend matches the bars and heatmap including the ±0.2pp near band, the family card explains what a sorted-digit family is, the p-value badge and rows format consistently near thresholds, and the two fairness scopes (all-eligible χ² vs window χ²) are clearly labeled and explained.
- As a 4D slip user, the replay discloses how many Sweep days it includes, pasting a number into a middle digit box no longer clobbers earlier digits, and the archive copy no longer promises "no gaps".
- As a TOTO user, a KPI jump lands on the filtered log without a stale outside-filter selection, adjacent-mode wording says "previous loaded draw", Window K controls disappear where they have no effect, a one-draw archive still shows an open Repeat-Chain, and pasting CSV loads on an explicit action instead of every keystroke.
- As a maintainer, the Edge Tester report stores raw q-values, planner and Roll contracts are honest and documented, `portfolioStats`'s per-draw contract is pinned, and the harness carries behavior tests instead of tautological or source-string-only checks.

## Out of Scope

- Mixed-lag System 7/8 ranking redesign (KIV); Option B one-global-window across History/Basket/System Builders (KIV).
- Genuine second-browser verification coverage (R4 deferral); browser-profile independence.
- Wiring `budgetPlanner` into any UI; new features or UI surfaces.
- Scaling `portfolioStats` EV/SD by `drawDays` (option B) — noted as a possible future follow-up.
- Exact knapsack solving above `MAX_DP_BUDGET` (cap + documented greedy fallback retained).
- Merging, rebasing, pushing, or creating worktrees from this worktree; `package-lock.json`, workflows, parsers, and manifests.
