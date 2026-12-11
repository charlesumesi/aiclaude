# Reports — feature spec

_Status: built 2026-12-10. Written 2026-12-10._

## Summary

A new **Reports** page shows the signed-in user's expense history across all their groups over time. It has a monthly chart, a few totals, a filterable table of expenses, and a **Download CSV** button that saves exactly what the filters show.

It is a personal view. Every figure is from the current user's point of view ("your share", "you paid"), in line with the product principle _Your position first_.

## Goals and non-goals

**Goals**

- Answer "how much have I been spending through Splitmate, and on what?" across every group at once.
- Show the trend month by month.
- Let the user download that history as a spreadsheet.

**Non-goals (out of scope for this version)**

- Settlements. They are transfers between people, not spending, so they appear in neither the chart, the totals, the table nor the CSV (the same as the existing group history export).
- Balances or who-owes-whom. That stays on the Dashboard and Group Detail pages.
- Other people's spending, and whole-group totals.
- Custom date pickers, multi-currency, PDF export, emailed reports, and server-side aggregation.

## Route and navigation

- Route: `/reports`, inside `RequireAuth` + `AppLayout` in `src/App.jsx`, next to `/dashboard`.
- Page component: `src/pages/Reports.jsx`.
- Navbar: add a **Reports** link before "Move groups", styled the same (`text-ink-3`, `hover:text-ink`). It gets `aria-current="page"` and the active style when on `/reports`. At 375px wide the navbar must still fit. If it doesn't, the "Move groups" link moves out first, not Reports.
- Dashboard: no change required. An optional "View reports" text link under the totals can come later.

## What the page looks like

Page width is the usual `max-w-6xl`. It follows the existing recipes (`.card`, `.btn`, `.input`, `.label`, `.amount`, `.section-title`) and design tokens: cards with borders, no shadows, no gradients, and only the six defined text sizes.

```
┌──────────────────────────────────────────────────────────────────────┐
│ Reports                                           [ Download CSV ]   │  ← h1 (text-xl) + btn-primary
│ Your spending across all your groups                                 │  ← text-sm text-ink-2
├──────────────────────────────────────────────────────────────────────┤
│ Period [Last 12 months ▾]  Group [All groups ▾]  Category [All ▾]    │  ← controls row
├──────────────────────────────────────────────────────────────────────┤
│ ┌────────────────┐ ┌────────────────┐ ┌────────────────┐             │
│ │ Your share     │ │ You paid       │ │ Expenses       │             │  ← 3 summary cards
│ │ £1,240.50      │ │ £1,610         │ │ 37             │             │
│ │ Avg £103/month │ │ across 4 groups│ │                │             │
│ └────────────────┘ └────────────────┘ └────────────────┘             │
├──────────────────────────────────────────────────────────────────────┤
│ Your share by month                                                  │
│  £300 ┤          ▇▇                                                  │
│  £150 ┤    ▇▇    ▇▇    ▇▇          ▇▇                                │  ← SVG bar chart
│    £0 ┼─▁▁─▇▇─▁▁─▇▇─▇▇─▇▇─▁▁─▁▁─▁▁─▇▇─▁▁─▁▁─                          │
│        Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec               │
├──────────────────────────────────────────────────────────────────────┤
│ Expenses                                                             │
│ Date ▾    Group       Description     Category   Amount  Paid by  Your share │
│ 08 Dec    Flat 4B     Electricity     Utilities  £84.00  You      £21.00     │
│ 02 Dec    Lisbon trip Dinner          Food…      £96.40  Alice    £24.10     │
│ …                                                                    │
│                      [ Show 25 more ]   Showing 25 of 37             │
└──────────────────────────────────────────────────────────────────────┘
```

### Header

- A "← Back to dashboard" link above the title (`text-sm text-ink-2`, `hover:text-ink`), the same as on Create Group, Group Detail and Move Groups.
- Title "Reports" (`text-xl`, bold) and the subtitle "Your spending across all your groups" (`text-sm text-ink-2`).
- **Download CSV** (`btn btn-primary`, download icon plus label) sits on the right. This is the page's one primary action, so it may use orange.

### Controls

All three controls are native `<select>`s with a visible `.label`, in one row (they wrap on small screens). Changing one updates the totals, chart and table at once, with no reload. The filters live in the URL query (`?period=12m&group=<id>&category=Transport`) so a refresh or back button keeps them. Invalid values fall back to the defaults.

| Control  | Options                                                                                        | Default        |
| -------- | ---------------------------------------------------------------------------------------------- | -------------- |
| Period   | This month · Last 3 months · Last 6 months · Last 12 months · This year · Last year · All time | Last 12 months |
| Group    | All groups, then each of the user's groups A→Z by name                                         | All groups     |
| Category | All categories, then `CATEGORIES` from `src/utils/categories.js` in their defined order        | All categories |

Period definitions (always whole calendar months, using the user's **local** date, not UTC):

- **This month**: the 1st of the current month to its last day.
- **Last N months**: the current month plus the N−1 months before it. "Last 12 months" in December 2026 is Jan–Dec 2026.
- **This year / Last year**: 1 January to 31 December.
- **All time**: from the month of the user's earliest matching expense to the later of the current month and the month of their latest expense.

If two groups have the same name, the Group dropdown adds the group's creation month to tell them apart: "Flat (Mar 2025)".

### Summary cards

There are three `.card`s in a row, stacking to one column below `sm`. The figures use `.amount` at `text-xl`, with labels in `text-sm text-ink-2`.

1. **Your share**: the sum of the user's split amounts. Secondary line: "Avg £X / month" over the months in the period (all months, including empty ones).
2. **You paid**: the sum of the amounts of expenses the user paid for. Secondary line: "across N groups" (the groups with at least one matching expense).
3. **Expenses**: the count of matching expenses.

These are spending totals, not balances, so they use `text-ink`, **not** the `pos`/`neg`/`settled` money colours. They don't show a sign, and `formatMoney` is used as normal.

### Chart: "Your share by month"

- A vertical bar chart with one bar per calendar month in the period, oldest on the left, and months with no spending shown as an empty slot (zero height, with the label still shown).
- Bar height is the user's share for that month. Bars use a neutral token (`ink-2`, or `ink` when hovered/focused). Not orange (reserved for actions) and not the money colours (reserved for balances).
- Y axis: 3–4 gridlines at round values (£0, £50, £100… chosen from the max), labelled with `formatMoney`, `text-xs text-ink-3`, with gridlines in `line`.
- X axis: short month names ("Jan"). When the period spans more than one calendar year, January is labelled "Jan 26" so the year is clear.
- **More than 24 months** (only possible with All time): the bars become quarters ("Q1 25") so the chart stays readable. Totals and the table are unaffected.
- Hover or keyboard focus on a bar shows a tooltip: "March 2026 · £212.40 · 6 expenses". Each bar is focusable (`tabindex="0"`) with the same text as its `aria-label`. The whole chart is a `role="img"` group with a one-line summary label ("Your share by month, January to December 2026, highest £300 in May").
- **Clicking a bar** filters the table to that month and shows a removable chip above the table: "March 2026 ✕". The chart, cards and CSV keep using the full period. The month filter is for browsing only and is not part of the CSV. _(See open question 2.)_
- **Implementation**: a hand-written SVG component (`src/components/MonthlyBarChart.jsx`). No charting library is added. Its width follows the card (measured with a `ResizeObserver`), and its height is fixed at about 150px so the page fits at 1280×610 with the table starting above the fold.

### Expenses table

- Columns: **Date · Group · Description · Category · Amount · Paid by · Your share**.
  - Date is shown as "08 Dec" within the current year and "08 Dec 2025" otherwise.
  - Group is the group name, linked to `/group/:id`.
  - Description is truncated with an ellipsis, with the full text in `title`. If the expense has notes, a small note icon appears, with the notes in its tooltip.
  - Category uses `categoryOf(expense)`.
  - Amount is the full expense amount (`.amount`, `text-ink-2`, so it doesn't compete with Your share).
  - Paid by shows "You" for the current user, otherwise the member's name, or their email if they are pending with no name.
  - Your share is `.amount`, `text-ink`, and the most prominent figure in the row. It shows "—" when the user paid but wasn't in the split.
- Sorted newest first by `date`, then `createdAt` newest first. Clicking the Date, Amount or Your share header toggles the sort (`aria-sort` set). Other columns are not sortable.
- 25 rows at first, then a **Show 25 more** button (`btn-secondary`) and the line "Showing 25 of 37". There is no numbered pagination.
- Below `md`, the table turns into a list of compact rows (description and group on the first line, date and category on the second, your share right-aligned) so it fits a 375px phone without horizontal scrolling.

### Loading and errors

- Data loads through `useAsyncData` (see below). While loading, the controls are disabled and the cards, chart and table show neutral placeholder blocks (no spinners on every element).
- On error: a `.card` with "Couldn't load your reports." and a **Try again** button that calls `reload()`. The Download CSV button is disabled.

## Data: what it shows and how it's calculated

### Loading

- `const { data, loading, error, reload } = useAsyncData(loader, [user.id])`, where the loader:
  1. `storage.getGroupsForUser(user.id)`: the active, non-deleted groups the user belongs to, with members.
  2. `storage.getBalanceDataForGroups(groups)`: every non-deleted expense for those groups in one batched, paged call (already past Supabase's 1000-row cap). Its settlements are ignored.
- **No new storage function and no database change** are needed. RLS already limits the user to their own groups. Pages never import the Supabase client.
- All filtering and maths happen in the browser on the loaded data, in pure functions in `src/utils/reports.js` (no React and no data fetching; only the pure helpers `normaliseEmail` and `formatSplits` are imported), so they are easy to check by hand:

```js
// me = normalised email of the current user
buildReportRows(groups, expensesByGroup, me) // -> ReportRow[] (all time, unfiltered)
filterReportRows(rows, { from, to, groupId, category })
summarise(rows, { from, to }) // -> { yourShare, youPaid, count, groupCount, monthlyAverage }
bucketRows(rows, { from, to }) // -> [{ key: '2026-03', label, longLabel, from, to, yourShare, count }] (quarters above 24 months)
periodRange(periodKey, today, rows) // -> { from: 'YYYY-MM-DD', to: 'YYYY-MM-DD' }
```

### Which expenses are included

An expense becomes a report row when **all** of these are true:

- It belongs to one of the user's active, non-deleted groups, and is itself not deleted.
- The user is involved: they are `paidBy`, **or** they have an entry in `splits`, compared with `normaliseEmail` on both sides.
- Its `date` is within the period (inclusive string comparison on `YYYY-MM-DD`; no `Date` parsing, so no timezone drift).
- It matches the Group and Category filters. Category uses `categoryOf(expense)`, so old expenses with no category count as "Other".

### Per-row figures (integer pence)

| Field        | Calculation                                                                                  |
| ------------ | -------------------------------------------------------------------------------------------- |
| `amount`     | `expense.amount`                                                                             |
| `yourShare`  | the `amount` of the split whose email is the user's; `0` if they are not in the split        |
| `youPaid`    | `expense.amount` if the user is `paidBy`, else `0`                                           |
| `paidByName` | "You" in the UI; otherwise the member name from _that expense's group_, or the email if none |

Notes:

- A user's share comes from the stored split, so equal splits keep the exact penny distribution `splitEqually` made. Nothing is recalculated or re-divided.
- **Your share** is what the user consumed. **You paid** is what they fronted. They differ, and that's expected. Neither is a balance, and the page never shows "owes"/"owed" wording.
- Totals are plain integer sums of the rows, so the cards, the sum of the chart bars, and the sum of the table's "Your share" column always agree exactly.
- Monthly bucket = the first 7 characters of `date` (`'2026-03'`). Bucketing never uses `createdAt`.
- Monthly average = `yourShare` total ÷ the number of months in the period, rounded to the nearest penny for display only.

## CSV export

### What it contains

The CSV holds the rows that match the **current Period, Group and Category filters**. It ignores the table's sort, its "Show more" limit, and the month-chip filter from a clicked bar. It's built from the already loaded data, with no extra request.

Columns, in this order:

| Column        | Content                                                                   | Example                         |
| ------------- | ------------------------------------------------------------------------- | ------------------------------- |
| Date          | `YYYY-MM-DD`                                                              | `2026-03-14`                    |
| Group         | group name                                                                | `Lisbon trip`                   |
| Description   | as entered                                                                | `Dinner at Ramiro`              |
| Category      | `categoryOf(expense)`                                                     | `Food & Drinks`                 |
| Amount        | full expense amount, `penceToInput`                                       | `96.40`                         |
| Paid By       | member name, or email if pending; the current user by **name**, not "You" | `Alice`                         |
| Your Share    | `penceToInput(yourShare)`; `0.00` if not in the split                     | `24.10`                         |
| You Paid      | `penceToInput(youPaid)`; `0.00` if someone else paid                      | `0.00`                          |
| Split Between | same format as the group export: `formatSplits`                           | `Alice (24.10); Bob (24.10); …` |
| Notes         | notes, or empty                                                           |                                 |

Rows are sorted **oldest first** by `date`, then `createdAt`, matching the group history export.

There is no totals row. Spreadsheets can sum the columns, and a totals row breaks sorting and filtering.

### Format

The format is identical to the existing group history export, and should reuse its code:

- RFC 4180, UTF-8 with BOM, CRLF line endings, via the existing `toCsv` (and therefore `csvCell`'s formula-injection guard: a `'` before cells starting with `= + - @`, except plain numbers).
- Amounts use `penceToInput`, with no `£` and no thousands separators.
- To share code cleanly, move `csvCell`/`toCsv` and the blob-download steps from `src/utils/groupExport.js` into a small `src/utils/csv.js` (`toCsv`, `downloadCsv(filename, columns, rows)`). Group export then imports them, and its behaviour stays unchanged.

### Filename

`splitmate-report-<from>-to-<to>[-<group-slug>][-<category-slug>].csv`

- `<from>`/`<to>` are the period's `YYYY-MM-DD` bounds, for example `splitmate-report-2026-01-01-to-2026-12-31.csv`.
- If a group is selected, its slug is added (the same slug rule as `historyFilename`), for example `…-lisbon-trip.csv`. The same goes for a category: `…-food-drinks.csv`.

### Button states

- Enabled when at least one row matches the filters.
- Otherwise `aria-disabled="true"`, with the tooltip "No expenses to export for these filters", the same pattern as the "Export history" button in Group Detail. It stays focusable so the tooltip can be read.
- While loading or after a load error, it is disabled.

## Empty states and edge cases

### Empty states

| Situation                                               | What the page shows                                                                                                                                                                                                                      |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| User has **no groups**                                  | Controls, cards and chart are hidden. One `.card`: "No reports yet. Create a group and add an expense to see your spending here." with a **Create a group** button (`/group/new`). CSV disabled.                                         |
| Groups, but **no expenses involve the user** (all time) | Same card, worded "Nothing to report yet. Expenses you pay for or share in will appear here." with a link to the Dashboard. CSV disabled.                                                                                                |
| Expenses exist, but **none match the filters**          | Controls stay visible. Cards show £0 / £0 / 0. The chart shows its empty month slots and axis with a centred "No expenses in this period". Table: "No expenses match these filters." with a **Reset filters** text button. CSV disabled. |
| Month chip set but that month is empty                  | Can't happen: empty bars aren't clickable.                                                                                                                                                                                               |

### Edge cases

- **Paid but not in the split**: the row is included, with Your share £0 / "—" and You paid the full amount. It adds nothing to the chart (which plots your share) but counts in "Expenses" and "You paid".
- **In the split but someone else paid**: Your share = the split amount, and You paid = 0.
- **Deleted expenses**: excluded (already filtered by `getBalanceDataForGroups`).
- **Deleted groups**: excluded, because `getGroupsForUser` filters them. Their history disappears from Reports. This is a known limitation, and is the same as the Dashboard.
- **Removed from a group**: once the admin removes the user, RLS hides that group, so its expenses vanish from the report. (In practice, `remove_group_member` refuses members who have expenses, so this only affects groups with nothing to report.)
- **Pending memberships**: the signed-in user is always an active member of the groups they see. Other pending members appear by email in "Paid by" and "Split Between".
- **Email case**: emails are compared with `normaliseEmail` throughout. Stored data is already lowercase, but older imported data might not be.
- **Future-dated expenses**: included if they fall in the period. "All time" extends to the latest expense month so they're never silently dropped. Fixed periods don't extend.
- **Very old expenses**: "All time" can produce many months. Above 24, the chart switches to quarters. Totals, table and CSV are unaffected.
- **Missing fields on old rows**: no category means "Other". No notes means an empty string. A missing `date` (shouldn't exist, but imported data might) means the row is excluded from every period except All time, where it's sorted last and the date shows as "—" (empty in the CSV).
- **Same group name twice**: disambiguated in the Group dropdown (see Controls). In the table and CSV the plain name is shown. _(Open question 3.)_
- **Large histories**: `getBalanceDataForGroups` pages past 1000 rows. Filtering is client-side and runs in O(rows). Expect hundreds to low thousands of rows, which is fine without virtualisation; the table only renders what "Show more" has revealed.
- **Spreadsheet injection**: descriptions, notes and names are user input, and `csvCell` neutralises cells starting with `= + - @`.
- **Group filter in the URL pointing at a group the user no longer sees**: falls back to "All groups", silently.
- **Data changes elsewhere**: no live updates. Coming back to the page reloads (`useAsyncData` runs on mount).
- **Rounding**: there is none. Everything is integer pence until formatted.

## Accessibility

- The controls have `<label for>`, and the chart has a text alternative (see Chart). The table is a real `<table>` with `<th scope="col">`, and it is the accessible data source for the chart.
- When filters change, a polite live region announces "37 expenses, your share £1,240.50".
- Focus styles use the `primary` focus ring like the rest of the app. Every bar, sort header, chip and button is reachable by keyboard.
- Run the `accessibility` skill on the page before marking the feature done.

## Files (when built)

| File                                 | Change                                                               |
| ------------------------------------ | -------------------------------------------------------------------- |
| `src/pages/Reports.jsx`              | new page                                                             |
| `src/components/MonthlyBarChart.jsx` | new SVG chart                                                        |
| `src/utils/reports.js`               | new pure functions: rows, filters, totals, buckets, periods          |
| `src/utils/reportExport.js`          | new: report CSV columns, rows, filename                              |
| `src/utils/csv.js`                   | new: `toCsv`/`downloadCsv` moved out of `groupExport.js`             |
| `src/utils/groupExport.js`           | import from `csv.js` (behaviour unchanged)                           |
| `src/App.jsx`                        | add `/reports` route                                                 |
| `src/components/AppLayout.jsx`       | add navbar link                                                      |
| `CLAUDE.md`                          | document the route, data rules and CSV format (via `/update-claude`) |

There are no Supabase schema, RLS or RPC changes, and no new npm dependencies.

## Acceptance checks

1. With 2+ groups and expenses across several months, the sum of the chart bars = the "Your share" card = the sum of the table's Your share column = the sum of the CSV's Your Share column.
2. An expense the user paid but isn't split into appears in the table and CSV with a share of 0, and isn't added to the chart.
3. Soft-deleting an expense in Group Detail and returning to Reports removes it from every part of the page.
4. A description starting with `=` downloads as `'=…` in the CSV.
5. The CSV opens in Excel with `£`-free amounts, correct accents (BOM), and one row per expense.
6. At 1280×610 the header, controls, cards and chart are visible without scrolling. At 375px nothing scrolls sideways.
7. `npm run build` passes.

## Open questions

1. **Chart measure**: plot "Your share" only (as specified), or offer a toggle between _Your share_ and _You paid_? A category-stacked bar was considered and rejected for colour reasons (there are no category colours in the design system).
2. **Bar click**: should clicking a month also narrow the cards and CSV, or only the table (as specified)?
3. **Duplicate group names** in the table and CSV: add a disambiguator there too?
4. **Settlements**: should a later version show "settled up" payments as a separate series or section?
5. **Custom date range**: are the preset periods enough, or is a from/to picker wanted?
