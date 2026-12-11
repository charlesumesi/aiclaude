# Group budget — feature spec

_Status: built 2026-12-11 (Group Settings editing added the same day). Written 2026-12-11._

## Summary

A group can have an optional **trip budget**: a total amount the whole group plans to spend (e.g. £20,000). The person creating the group sets it in **Create Group** and can change or remove it later in **Group Settings**. Group Detail shows how much of it has been spent, the Dashboard card shows a short summary, and the Add expense modal warns when a new expense would take the group over budget.

The budget is information only. It never stops anyone adding an expense.

## Decisions

| Question               | Decision                                                                                                                                                         |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Where is it set?       | **Create Group**, and changed or removed in **Group Settings** (creator only). Originally Create Group only; Settings was added on request.                      |
| Over budget colour     | **Red** (`neg`). This is a deliberate exception to the rule that money colours are only for balance states. Record it in `CLAUDE.md` under the user's overrides. |
| Warning in Add expense | **Yes.** It warns but doesn't block.                                                                                                                             |
| Currency               | £ (GBP), the same as the rest of the app.                                                                                                                        |

## Goals and non-goals

**Goals**

- Let the group creator record a total budget when making the group, and change or remove it later.
- Show at a glance how much of it is spent and how much is left, or how far over it is.
- Warn before an expense pushes the group over budget.

**Non-goals (this version)**

- Per-person or per-category budgets, and budgets per time period.
- Blocking expenses, or notifications/emails when over budget.
- Showing the budget in Reports or in either CSV export.

## Data

### Database (Supabase migration)

- `alter table public.groups add column budget bigint null`, in integer pence. `null` means no budget.
- `check (budget is null or budget > 0)`.
- Extend the `before update` trigger `private.guard_group_rename` (or add a sibling trigger) so a change to `budget` is rejected unless `auth.uid() = created_by`. Any active member can update a group row through the API, so the guard is what stops a non-creator changing it; the Settings form relies on it letting the creator through.
- The same trigger also rejects any change to `created_by`. Before this, any member could reassign `created_by` to themselves and get round the guard (found while building).
- No new table, so no new grants are needed. `budget` comes under the existing column privileges on `groups`. Check that `authenticated` can insert and select the new column.
- RLS: no change. Every member of the group can see the budget.

### `src/data/storage.js`

- `toGroup` adds `budget: row.budget ?? null`.
- `createGroup({ name, creatorId, memberEmails, budget = null })` writes `budget` in the same insert as the name.
- The `groups` select used by `getGroup`/`getGroupsForUser` must include `budget`.
- `setGroupBudget(groupId, budget)`: `budget` is a positive integer in pence, or `null` to remove it. Returns the updated group.
- `exportGroups`/`importGroups`: include `budget` on each group. Older files without it import as `null`. Import still never overwrites an existing group. No file version change.

### `src/utils/budget.js` (new, pure)

`budgetStatus(budget, expenses)` returns `null` when `budget` is null, otherwise:

```
{ budget, spent, remaining, over, percent }
```

- `spent` = the sum of `amount` over non-deleted expenses: the full amount, whoever paid and whoever is in the split. Every date counts, future-dated expenses included.
- Settlements are **not** counted. They're transfers between members, not spending.
- `remaining` = `max(budget - spent, 0)`, `over` = `max(spent - budget, 0)`.
- `percent` = `spent / budget`, uncapped (the UI caps the bar at 100%).

`budgetAfter(budget, expenses, newAmount)` gives the same result with a not-yet-saved expense added. The Add expense warning uses it.

All figures are integer pence. Format them only with `formatMoney`.

## UI

### Create Group (`src/pages/CreateGroup.jsx`)

- A new optional field below the group name: label **"Trip budget (optional)"**, a `£` prefix, `inputMode="decimal"`, placeholder `e.g. 2000`.
- Helper text: "The total the whole group plans to spend. You can change it later in the group's settings."
- Blank means no budget. Anything else goes through `parseAmount` (no `allowZero`). If it's invalid or 0, show the error "Enter an amount above £0, or leave it blank for no budget." and don't submit.

### Group Detail header (`src/pages/GroupDetail.jsx`)

Shown under the group name only when the group has a budget.

```
Lisbon trip
£12,400 of £20,000 spent · £7,600 left
[██████████████░░░░░░░░░]
```

Over budget:

```
£21,200 of £20,000 spent · £1,200 over budget      ← "over budget" figure in text-neg
[███████████████████████]                          ← full bar in bg-neg
```

- The bar is `bg-line` with a `bg-primary` fill, which turns to `bg-neg` when over. Its width is `min(percent, 100%)`.
- The bar is a `role="progressbar"` with `aria-valuenow` (the spent percentage, rounded), `aria-valuemin=0`, `aria-valuemax=100` and `aria-valuetext` repeating the text line. Colour is never the only signal, because the text says "over budget".
- No budget: nothing is shown.

### Group Settings (`src/pages/GroupSettings.jsx`)

- A **Budget** section between Name and Members, with a `BudgetForm` card laid out like the rename form.
- The input is pre-filled with the current budget (`penceToInput`), or empty with the placeholder "No budget". It has a `£` prefix.
- **Save budget** (`btn-primary`) is disabled while nothing has changed. Saving a blank field removes the budget. Invalid input or 0 shows "Enter an amount above £0, or leave it blank for no budget."
- **Remove budget** (`btn-secondary`) appears only when a budget is set. It clears the budget straight away, with no confirm, because it's easy to set again.
- Success shows "Saved" or "Budget removed" in an `aria-live` line, then calls `reload()`.
- The page is already creator-only, and the database guard enforces the same rule.

### Dashboard card (`src/pages/Dashboard.jsx`)

- One extra `text-xs text-ink-3` line on cards for groups with a budget: "62% of £20,000 budget". When over: "£1,200 over budget" in `text-neg`.
- No bar on the card, so the balance stays the most prominent thing and the page still fits at 1280×610.
- Uses the expenses already loaded by `getBalanceDataForGroups`, so there are no extra requests.

### Add expense modal (inside `GroupDetail.jsx`)

- When the group has a budget and the amount entered is valid, work out `budgetAfter(...)`.
- If that expense would make the group go from not over to over: "This will take the group £300 over budget." (`text-sm text-neg`).
- If the group is already over: "The group is already £1,200 over budget."
- This is a warning only. The Save button stays enabled. Use `aria-live="polite"` so screen readers announce it.

## Edge cases

| Case                                     | Behaviour                                                                                                     |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| No budget (`null`)                       | Nothing on Detail, Dashboard or in the modal.                                                                 |
| Budget of 0                              | Rejected by the form and by the DB check. A zero budget can't exist, so the percentage never divides by zero. |
| All expenses deleted                     | Spent is £0, the bar is empty, and it shows "£20,000 left". It's recalculated from scratch each time.         |
| Spent exactly equals budget              | "£0 left", bar full, **not** shown red. Over means strictly greater than the budget.                          |
| Budget with pence                        | Allowed, and `formatMoney` shows the pence.                                                                   |
| Very large budget                        | Fine as `bigint`. The input has no upper limit beyond what `parseAmount` accepts.                             |
| Expense deleted while over               | Recalculated, so the group may drop back under budget.                                                        |
| Non-creator updates `budget` via the API | Rejected by the trigger.                                                                                      |
| Imported group from an old file          | `budget` is `null`.                                                                                           |

## Files (when built)

- Migration: add the `groups.budget` column and the check, and extend the guard trigger.
- `src/data/storage.js`: `toGroup`, `createGroup`, the selects, export/import.
- `src/utils/budget.js`: new.
- `src/pages/CreateGroup.jsx`, `src/pages/GroupDetail.jsx`, `src/pages/Dashboard.jsx`, `src/pages/GroupSettings.jsx`.
- `CLAUDE.md`: the data model note, and the red-over-budget override.

## Acceptance checks

- Creating a group with a blank budget works as it does today, and no budget UI appears anywhere.
- Creating a group with £2,000 shows "£0 of £2,000 spent · £2,000 left" on Group Detail.
- "0", "-5" and "abc" are rejected with the error message.
- Adding expenses moves the bar. Deleting them moves it back.
- Settling up doesn't change the spent figure.
- An expense that crosses the budget shows the warning in the modal and can still be saved. Detail and Dashboard then show the over amount in red.
- A non-creator `update groups set budget = …` through the API fails.
- `npm run build` passes, and the header and card look right at 375px and 1280×610.

## Open questions

- None. (The earlier question, that a mistyped budget couldn't be fixed, was answered by adding the Group Settings form.)
