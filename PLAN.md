# PLAN — 4D Bet Types Button Grid

## Problem / Objective

Replace the 4D Bet & Planner tab's dropdown and add-row leg builder ("Bets on this number") with a Singapore Pools app-style 2×2 multi-select **Bet Types** button grid (`Ordinary`, `System Entry`, `iBet`, `4D Roll`). Pressing a bet type reveals its Big and Small stake row; multiple bet types can be active simultaneously on the same 4-digit number while preserving all verified slip math, payout tables, archive replay, and budget rebalancing behavior.

## Approach & Implementation Decisions

### Domain State Model (`betGrid`)

Instead of storing an arbitrary array of legs that can duplicate bet types or drift out of order, the Planner models the slip's bet-type selection and remembered stakes as a canonical map keyed by `LEG_TYPES` (`ordinary`, `system`, `ibet`, `roll`):

```js
// Canonical betGrid shape (one entry per bet type, fixed grid order)
{
  ordinary: { selected: false, big: 0, small: 0 },
  system:   { selected: false, big: 0, small: 0 },
  ibet:     { selected: false, big: 0, small: 0 },
  roll:     { selected: false, big: 0, small: 0 },
}
```

- **Initial state:** On load, the number defaults to `8885` (`1` draw) with all four bet types unselected (`selected: false`, `big: 0`, `small: 0`).
- **Toggle & stake memory:** Toggling a bet type on sets `selected: true` and restores its remembered `{ big, small }` amounts (starting at `$0 / $0` on first selection). Toggling a bet type off sets `selected: false`, hides its row, and preserves its `{ big, small }` amounts in `betGrid` without contributing cost, coverage, payout tables, replay, or budget totals.
- **Canonical lowering (`selectedLegsFromGrid`):** Derives the ordered `legs` array (`{ type, big, small }`) strictly from entries where `selected === true`, in fixed `LEG_TYPES` order (`Ordinary`, `System Entry`, `iBet`, `4D Roll`). This guarantees at most one row per bet type and feeds `slipSummary`, `slipReplay`, and per-type payout tables unchanged.
- **Stake normalization (`setBetStake` / `normalizeStake`):** Whole-dollar non-negative integers bounded finite at `MAX_STAKE` (`$100,000,000`), rejecting `NaN`/`Infinity` to `0` and matching `legEntries` and `legEmpty` flooring semantics.

### Pure State-Transition Seam

Pure grid-state transitions live in the existing slip adapter module alongside `slipSummary` and `slipReplay`:

- `createBetGrid()` — returns the initial all-unselected `$0` `betGrid`.
- `toggleBetType(grid, type)` — flips `selected` for a valid `LEG_TYPES` key while preserving `{ big, small }`; ignores unknown types.
- `setBetStake(grid, type, pool, raw)` — updates `big` or `small` for a valid `LEG_TYPES` key with whole-dollar non-negative bounded normalization (`MAX_STAKE`).
- `selectedLegsFromGrid(grid)` — returns canonical-order `{ type, big, small }` legs strictly for entries where `selected === true`.
- `rebalanceBetGrid(grid, mode, number)` — rebalances money across currently selected, offered, non-empty rows only (never mutating deselected or Rule-2.5-not-offered rows), refusing atomically with `{ grid, status: 'exceeds_cap', total }` if any destination pool would exceed `MAX_STAKE`:
  - `'odds'`: checks `legNotOffered({ type: 'ibet' }, number)` first; if not offered, returns `{ grid, status: 'not_offered', total }` without mutating stakes. Computes priced per-draw `total` via `legCostPerDraw` (so `System Entry` ×perms and `4D Roll` ×10 conserve actual spend); if `total > MAX_STAKE`, returns `exceeds_cap`. If `grid.ibet.selected === true`, moves `total` into `ibet.big` (`small: 0`) and zeroes all other selected rows (`selected` stays true). If `grid.ibet.selected !== true`, returns `{ grid, status: 'offer_ibet', total }` without mutating stakes.
  - `'swing'`: moves each selected offered row's `big + small` into `small` (`big: 0`).
  - `'smooth'`: moves each selected offered row's `big + small` into `big` (`small: 0`).
  - `'both'`: splits each selected offered row's `big + small` 2:1 (`Math.round(t * 2 / 3)` Big, remainder Small).
- `applyAddIbet(grid, number, amount)` — explicit action for the Budget check `Select iBet at $X` button: if `iBet` is offered on `number` and `0 < Math.floor(amount) <= MAX_STAKE`, selects `ibet` with `{ big: normalizedAmount, small: 0 }` and zeroes all other selected rows so total spend stays `$X` rather than doubling.
- `serializeBetGrid(grid)`, `draftForValue(draft, value)`, and `offerForSlip(offer, number, gridKey)` — canonical order-independent grid key and synchronous render-time guards for focused input drafts and pending `Select iBet at $X` offers.

### UI & Interaction Contract

- **Theme & layout:** Retains the app's dark slate/emerald palette (`bg-slate-900`, emerald active buttons, sky Big / pink Small accents).
- **2×2 Bet Types grid:** Heading `Bet Types` with a 2×2 grid (`Ordinary` | `System Entry` / `iBet` | `4D Roll`) of native `<button type="button" aria-pressed={selected}>` controls.
- **Revealed stake rows:** Rendered below the grid in fixed canonical order (`Ordinary`, `System Entry`, `iBet`, `4D Roll`) for selected types only. Each row uses a compact SP-style layout (bet type label on the left, Big and Small `$` inputs on the right, responsive at `375px` with zero horizontal overflow) plus a 1-line rule/cost hint underneath. Inputs select on focus and style `$0` in muted slate.
- **Rule 2.5 (`0000`–`9999`):** `System Entry` and `iBet` buttons remain toggleable with a subtle "not offered" indicator when the current number has one arrangement. If selected, their row displays the amber Rule 2.5 warning and prices at `$0` while keeping typed stakes editable and preserved across digit edits (e.g. `8888` → `8885`).
- **Payout tables & Budget check:** `What each bet pays` headings drop `Bet N ·` numbering and display `{Bet Type} · $X per draw`. `Budget check` clears any pending `Select iBet at $X` offer whenever either the 4-digit number or `betGrid` changes.

## Testing Decisions

- **Primary seam:** Extending the existing slip adapter module (`slip.js`) with pure `betGrid` state transitions rather than keeping state logic inline in React or creating a second adapter module. Prior art in the codebase (`test-engines.mjs`) already tests `slip.js` directly in Node without a DOM harness, and critic round 1 (`fc4b544`) demonstrated that inline UI rebalance logic (`rebalance('odds')`) is where money-doubling and stale-offer bugs hide.
- **What makes a good test:** Deterministic state-transition assertions covering initial all-off `$0` state, toggle memory across deselect/re-select, strict exclusion of deselected types from `slipSummary` and `slipReplay`, canonical ordering regardless of toggle sequence, Rule 2.5 preservation and `'odds'` guard on `0000`–`9999`, `applyAddIbet` spend conservation (no doubling), and fractional/negative/NaN stake sanitization.
- **Live verification:** Interactive browser verification on desktop and `375px` mobile against the running Vite app (screenshots, console error check, keyboard navigation, `aria-pressed`, overflow check), followed by production build and fresh-context `judge` audit.

## User Stories / Scope

- As a 4D player, I can tap any combination of `Ordinary`, `System Entry`, `iBet`, and `4D Roll` in a 2×2 grid to reveal their Big and Small stake rows in a predictable order.
- As a 4D player, I can toggle a bet type off to exclude it from my slip cost, coverage, payout tables, and replay without losing the amounts I typed if I toggle it back on.
- As a 4D player, I can type through one-arrangement numbers (`0000`–`9999`) without losing my `System Entry` or `iBet` selection or stakes, while seeing a clear Rule 2.5 warning and `$0` charge.
- As a 4D player, I can use `Budget check` style chips and the explicit `Select iBet at $X` action to rebalance my active spend without hidden charges or doubled totals.

## Out of Scope

- Changes to TOTO (`TotoAnalyzer.jsx`), Home dashboard, Insights & Fairness, Records, or Data & Sync tabs.
- Changes to prize tables, odds math, `betMath`, `testBench`, `budgetPlanner`, `drawStats`, `signalLab`, or `4D Roll` position (`ROLL_POSITION = 3`).
- Multi-number slips ("add another number"), scraper/pipeline changes, lockfile/dependency commits, or deployment/merge/push actions.
