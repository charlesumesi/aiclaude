# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Splitmate is an expense-sharing app for groups (React 19, Vite 8, Tailwind CSS 4, React Router 7). The backend is Supabase (`@supabase/supabase-js`): Postgres for data and Supabase Auth for accounts. The app was originally browser-only (localStorage), which is why the data layer keeps its old async, camelCase shape (see below).

The git repository root is the parent folder (`aiclaude/`); this app lives in `splitmate/`. Run git commands accordingly (paths in `git status` are relative to `aiclaude/`).

## Commands

```bash
npm run dev       # dev server on http://localhost:5173 (port is pinned, see below)
npm run build     # production build to dist/
npm run preview   # serve the build, also on 5173
```

The app needs a `.env` (gitignored) with `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`; `src/lib/supabase.js` throws on startup if either is missing.

There is no test suite and no linter. Verify changes with `npm run build`; for UI changes, check the page in a browser.

The port is pinned with `strictPort` in `vite.config.js` on purpose: the Supabase session is kept in localStorage, which is per origin, so running on 5174 would start signed out. If `npm run dev` fails with "Port 5173 is already in use", a Splitmate dev server is usually already running; reuse it rather than changing the port.

## Architecture

**Data layer: `src/data/storage.js` is the only module that reads or writes app data.** It queries the Supabase tables `profiles`, `groups`, `group_members`, `expenses`, `expense_splits` and `settlements` and maps snake_case rows to the camelCase shapes the app has always used (`toUser`/`toGroup`/`toExpense`). Supabase `{ data, error }` results go through `check()`, which throws. Every function is `async`; keep that contract when adding functions. The shared client is `src/lib/supabase.js`; only `storage.js` and `AuthContext.jsx` import it.

The schema, triggers and Row Level Security live in the Supabase project (managed through the Supabase MCP server in `.mcp.json`), not in this repo. Things the database does that the code relies on:

- RLS: a user only sees groups they are an active member of, plus those groups' members, expenses, splits and settlements. A settlement can only be inserted by one of its two people (`created_by` = the current user, whose email must be `from_email` or `to_email`). So `findUserByEmail` only finds the current user and people they already share a group with.
- A trigger creates a `profiles` row when an auth account is made.
- A trigger on `group_members` insert sets `user_id` and `status` (`active`/`pending`) from whether the email has an account.
- Member order is `created_at` (email as tiebreak), so `insertMembers` adds members one request at a time. Don't batch-insert members: it would scramble who gets leftover pennies in equal splits.
- A `before update` trigger on `groups` (`private.guard_group_rename`) rejects a name or `budget` change unless `auth.uid()` is the group's `created_by`, rejects empty names, and rejects any change to `created_by` (so nobody can make themselves admin). Other updates (soft delete) are still open to any active member. `groups.budget` (bigint pence, nullable) has a check constraint `budget > 0`.
- `public.remove_group_member(p_group_id, p_email)` (security definer, called with `rpc`) is the only way to remove a member. It requires the caller to be the group creator, refuses the creator's own email, and refuses (message "Cannot remove — member has existing expenses.", hint `member_has_expenses`) if the email is `paid_by` on any expense, in any `expense_splits` row, or in any settlement of the group, deleted expenses included. Otherwise it deletes the `group_members` row (there is no RLS delete policy).
- A `before insert or update` trigger on `settlements` (`private.guard_settlement_members`) rejects a settlement unless both `from_email` and `to_email` are in `group_members` for that group (active or pending); hint `settlement_not_members`.
- `authenticated` has no `TRUNCATE` on any table (revoked, since it bypasses RLS); don't grant it to new tables.
- Writes that fail half-way are cleaned up by soft-deleting the half-made group or expense, never by removing rows.
- New tables get no table-level privileges by default in this project, and RLS policies alone are not enough. In the same migration that creates a table, `grant` the needed privileges to `authenticated` (e.g. `grant select, insert on public.<table> to authenticated`) and `revoke all ... from anon`, matching the existing tables. Without it, every query fails with "permission denied for table …", which breaks any page that reads the table (this took down the Dashboard when `settlements` was added). New functions called with `rpc` need `grant execute ... to authenticated` too.

**Auth: all auth logic lives in `src/context/AuthContext.jsx`.** Pages call `useAuth()` (`user`, `loading`, `login`, `register`, `logout`) and never touch sessions or passwords. It uses Supabase Auth (`signInWithPassword`, `signUp` with `name` in user metadata, `signOut`); the session persists in localStorage. State comes from `onAuthStateChange`, whose callback must not await Supabase calls directly (it defers the work with `setTimeout`, or the client can deadlock). After sign-in, `storage.syncAuthUser` turns the auth user into the app's `{ id, name, email, createdAt }` from `profiles`. Supabase error codes are mapped to friendly messages in `friendlyError`. `register` handles email confirmation being on (no session returned, or a user with no identities for an existing email). The old localStorage test-account seeding (`ensureSeeded`) is gone. Don't display test credentials in the UI.

**Routing (`src/App.jsx`):** `PublicOnly` wraps `/`, `/login`, `/register` (signed-in users are redirected to `/dashboard`); `RequireAuth` + `AppLayout` (navbar + error boundary) wrap `/dashboard`, `/group/new`, `/group/:id`, `/group/:id/settings`, `/move-groups`, `/reports`. The navbar links to Reports and Move groups; below `sm`, Move groups is hidden so the navbar still fits a 375px phone. Adding an expense is a modal inside `GroupDetail`, not a route. `/group/:id/settings` (`GroupSettings.jsx`) is admin-only: non-creators are redirected to `/group/:id`, and `GroupDetail` shows its Settings link only when `user.id === group.createdBy`. It has exactly three actions: rename (`storage.renameGroup`), set or remove the budget (`storage.setGroupBudget`, `BudgetForm`), and remove member (`storage.removeGroupMember`, which rethrows the `member_has_expenses` error with `err.code = 'member_has_expenses'`); don't add delete-group or other settings there.

**Browser tab titles** come from `useDocumentTitle(page, { full })` (`src/hooks/useDocumentTitle.js`), called once at the top of every page component (before any early return). It sets `"<page> | Splitmate"`, or plain `"Splitmate"` when `page` is empty; `full: true` uses the text as given. Titles: `/` "Splitmate - Split expenses, not friendships" (full), Sign In, Create Account, Dashboard, New Group, Group Settings, Reports, Move Groups; `/group/:id` uses the group's name (`data?.group?.name`, so "Splitmate" while loading or not found). New pages must call it, or they keep the previous page's title. `index.html` still has `<title>Splitmate</title>` as the pre-render fallback.

**Pages load data with `useAsyncData(loader, deps)`** (`src/hooks/useAsyncData.js`), which returns `{ data, loading, error, reload }`. After a write, call `reload()` rather than patching local state.

### Data model rules that span files

- **Money is integer pence everywhere** (storage, balances, splits). Convert only at the edges with `parseAmount` / `formatMoney` / `penceToInput` in `src/utils/money.js`. `formatMoney` always returns a positive figure; callers add the wording ("You owe", "+", "−").
- **Group members are identified by lowercased email, not user id**, because pending members (invited before registering) have `userId: null`. Expense `paidBy` and `splits[].email` are emails. When someone registers, the database marks their pending memberships active. Use `normaliseEmail` before comparing.
- **Expenses**: `{ groupId, description, notes (string, '' if none), amount, date ('YYYY-MM-DD'), paidBy, category, splitType ('equal'|'manual'), splits: [{ email, amount }], createdBy }`. Splits are stored in `expense_splits` and returned in member order. `addExpense` rejects splits that don't sum exactly to `amount`. Equal splits come from `splitEqually`, which gives leftover pennies to the first people in member order.
- **The group creator (`group.createdBy`) is the group's admin**, with elevated permissions (rename, remove members). Enforce admin rules in the database (trigger/RPC), not only in the UI.
- **Settlements** (recorded settle-up payments, table `settlements`): `{ id, groupId, from, to, amount, createdBy, createdAt, isDeleted, deletedAt, deletedBy }`, where `from` paid `to` (emails). `getSettlements(groupId)` returns non-deleted ones oldest first; `recordSettlement({ groupId, from, to, amount, createdBy })` saves one. In `GroupDetail` the Settle Up button appears only on suggested payments involving the current user; clicking records the payment and calls `reload()`. In that page the loaded rows are named `recorded`, because `settlements` already means the suggested payments from `settleDebts`. There is no undo and no history list yet.
- **Group budget** (spec: `specs/budget.md`): `group.budget` is an optional total in pence, or `null` for none. It's set in Create Group and changed or removed in Group Settings (creator only), through `storage.setGroupBudget(groupId, budget | null)`. Blank means none, and 0 is rejected. Figures come from `budgetStatus(budget, expenses)` in `src/utils/budget.js` (`null` when no budget, else `{ budget, spent, remaining, over, percent }`). Spent is the full amount of every non-deleted expense, any date; settlements don't count. "Over" means strictly more than the budget. It's shown as a progress bar under the Group Detail header (`BudgetProgress`), a one-line summary on Dashboard cards, and a warning in `AddExpenseModal` (`budgetAfter`) that never blocks saving. Groups without a budget show nothing. Move groups carries `budget` in the file; older files import as `null`.
- **Categories** are defined once in `src/utils/categories.js`; use `categoryOf(expense)` to display, since older expenses have no `category` (shown as "Other").
- **Soft delete only** (the one exception is removing a group member, which deletes the `group_members` row via the RPC above): expenses, groups and settlements get `isDeleted`/`deletedAt`/`deletedBy` and are never removed. Readers filter them out; `computeNetBalances` skips deleted expenses.
- **Balances are always recalculated from scratch** (`src/utils/balances.js`): `computeNetBalances(memberEmails, expenses, settlements = [])` gives net pence per email (positive = owed money); each recorded settlement adds its amount to `from` and subtracts it from `to`, skipping deleted ones. Every caller that shows real balances (`GroupDetail`, `Dashboard`) must pass the group's settlements, or settled debts reappear. The Dashboard loads every group's expenses and settlements in one batched call, `storage.getBalanceDataForGroups(groups)` (returns `Map(groupId -> { expenses, settlements })`, non-deleted, paged past Supabase's 1000-row response cap); don't go back to per-group `getExpenses`/`getSettlements` calls there. `settleDebts` turns that into the minimum number of payments. It's exact (bitmask DP over zero-sum subgroups) for up to 15 people with non-zero balances, and greedy above that.
- **Move groups** (`exportGroups`/`importGroups`) originally existed because each origin had its own localStorage; it now loads files from older browser-only copies into Supabase, and can still save groups to a file (format unchanged: `{ app, version, users, groups, expenses }`). Import only adds missing records, never overwrites, and matches people by email. It never creates accounts (members without one join as pending), and skips groups the current user isn't a member of. Settlements are not included in the file, so exporting a group loses its recorded settle-ups.
- **Group history export (CSV)** is separate from Move groups and lives in `src/utils/groupExport.js`. It reads through `storage.getGroup`/`getExpenses`, never the Supabase client. `exportGroupHistory(groupId)` returns `{ columns, rows }` (all strings) with columns Date | Description | Category | Amount | Paid By | Split Between | Notes. It skips deleted expenses and sorts by date, then `createdAt`. Amounts use `penceToInput` (`12.50`, no £). People are shown by member name, or by email if they have none (pending). Split Between looks like `Alice (6.25); Bob (6.25)`. `downloadGroupHistory(groupId, groupName)` writes CSV through `src/utils/csv.js` to `splitmate-<slug>-history.csv`; the filename comes from `historyFilename`. The export holds expenses only, no settlements. In `GroupDetail`, the "Export history" button (`btn-secondary`, next to Add expense) is `aria-disabled` with a "No expenses to export yet" tooltip when there are no non-deleted expenses.
- **CSV writing** is shared by both exports in `src/utils/csv.js`: `toCsv(columns, rows)` (RFC 4180 quoting, CRLF, and a `'` before cells starting with `= + - @`, tab or CR, except plain numbers), `downloadCsv(filename, columns, rows)` (adds a UTF-8 BOM) and `slugify`. New CSV exports should go through it.
- **Reports** (`/reports`, `src/pages/Reports.jsx`; spec in `specs/reports.md`) shows the current user's spending across all their groups. It loads `getGroupsForUser` plus one batched `getBalanceDataForGroups` call (settlements are ignored: they aren't spending). All logic is pure functions in `src/utils/reports.js`, with no React or storage calls:
  - `buildReportRows(groups, expensesByGroup, me)` makes one row per non-deleted expense the user paid for or is in the split of: `{ id, groupId, groupName, date, createdAt, description, notes, category, amount, paidByMe, paidByName, inSplit, yourShare, youPaid, splitBetween }`. `splitBetween` uses `formatSplits` from `groupExport.js`.
  - Periods (`PERIODS`, default `DEFAULT_PERIOD` = `'12m'`) are whole calendar months, from `periodRange(key, today, rows)`. "All time" runs from the earliest row to the later of this month and the latest row, so future-dated expenses are kept. Undated rows (old imports only) show only under All time and sort last. "Today" is `localToday()` (local time zone, not UTC).
  - Filters (period, group, category) live in the URL query (`?period=&group=&category=`); unknown values fall back to the defaults.
  - `summarise` gives your share, you paid, count, group count and monthly average. `bucketRows` gives one chart bucket per month (empty months included), or per quarter past `MAX_MONTH_BARS` (24) months.
  - `src/components/MonthlyBarChart.jsx` is a plain SVG bar chart (no chart library) sized with a `ResizeObserver`. Clicking a bar narrows the table to that bucket; clicking it again clears it. Bars are `fill-primary` (orange) by default and `fill-ink` when hovered, focused or selected.
  - The table sorts by date, amount or your share (`sortReportRows`) and shows 25 rows at a time. Below `md` it becomes a compact list.
  - "Download CSV" (`src/utils/reportExport.js`, `downloadReport`) exports the filtered rows oldest first, with columns Date | Group | Description | Category | Amount | Paid By | Your Share | You Paid | Split Between | Notes, to `splitmate-report-<from>-to-<to>[-<group>][-<category>].csv`.

## Styling

Design tokens and reusable component classes are in `src/index.css`. Tokens are in Tailwind v4 `@theme` (colors such as `page`, `surface`, `line`, `primary`, `ink`/`ink-2`/`ink-3`, `pos`/`neg`/`settled`, `logo-red`). Recipes such as `.card`, `.btn`, `.btn-primary`/`-secondary`/`-danger`, `.input`, `.label`, `.badge`, `.pill`, `.amount`, `.navbar` and `.section-title` live in `@layer components`, so Tailwind utilities override them. Use the tokens and recipes rather than raw Tailwind colors.

The original visual spec is in `zfolder/zsplitmate_combo2` (feature spec: `zfolder/zsplitmate_combo`). Key rules still in force:

- Only the six text sizes defined in `@theme` exist (`xs` 12, `sm` 14, `base` 16, `lg` 18, `xl` 24, `2xl` 30); the default scale is cleared.
- Orange (`primary`) is for primary buttons, links, focus and active states only. Money colors (`pos`/`neg`/`settled`) are only for balance states.
- Money figures use `.amount` (tabular numbers, bold) and should be the most prominent thing in their card. In Group Detail, settlements involving the current user come first in full color, and others are muted.
- Cards have borders, not shadows; no gradients.

The user later deliberately overrode parts of that spec, so keep these:

- Page width is `max-w-6xl` (~1150px), not 680px.
- The navbar has a stronger border and a soft shadow (`.navbar`).
- The logo is a banknote mascot SVG plus a red/black 30px wordmark (`src/components/Logo.jsx`).
- Sign in / Sign out are outlined buttons with icons. Below `sm`, the navbar's Sign out is icon-only (with `aria-label`) and the user's name is hidden, so it fits a 375px phone.
- At roughly 1280×610 (the user's browser at 150% zoom), pages are meant to fit without scrolling where the content allows.
- The Reports chart bars are orange (`primary`) when not hovered, an exception to the orange-for-actions-only rule (the bars are clickable filters).
- Over budget is shown in red (`neg`): the over figure and the full bar on Group Detail, the "over budget" line on Dashboard cards, and the Add expense warning. This is an exception to the money-colours-for-balances-only rule. Below budget the bar is `primary`.
- Group Detail (`GroupDetail.jsx`) is two columns from `lg`: expenses on the left (`minmax(0,1fr)`), and a 360px right column with Balances above Members. Below `lg` it stacks in DOM order: expenses, balances, members; keep that DOM order so keyboard order matches. Expense cards show description (`text-lg`) and amount (`.amount text-xl`) on the first line, then "<payer> paid · <split summary>" (`splitSummary`, e.g. "Split equally between all 3", "Split unevenly between 2 of 4", "Just for you") with "Your share" on the right, then category, date and notes, with Delete in the bottom-right corner. Balances: payments involving you are tinted blocks ("You owe X" red / "X owes you" green, avatar, large amount, Settle up); others are a muted "Between others" card; with nothing involving you it says so with an "All settled" pill. Members is a compact list with the status badge on each row, pending members dimmed with "Invited, hasn't signed up yet", the creator marked "Created the group", and an "N active · N pending" count when anyone is pending.

Layout gotcha: a single-column CSS grid must be `grid-cols-[minmax(0,1fr)]` (not the implicit `auto` column) when it holds `truncate`d text, or the unwrapped text widens the column and the page overflows on a phone (this happened on Group Detail at 375px).

## Other files

`src/lib/supabase.js` creates the shared Supabase client. `.mcp.json` configures the Supabase MCP server for this project.

`zfolder/` holds the user's prompt notes and reference screenshots; it is not part of the app.

`specs/` holds feature specs written before building (e.g. `specs/reports.md`). `reports/` holds review write-ups (e.g. the Settle Up database, frontend and security reviews); it has nothing to do with the Reports page.

`.claude/agents/` holds project subagents: `database-reviewer`, `frontend-reviewer` and `security-reviewer` (read-only reviewers to run after features that touch their area), and `fix-implementer` (applies only the fixes listed from a review).

`.claude/skills/` holds project skills: `accessibility`, `code-review`, `explain-code`, `impeccable`, `update-readme`, and `update-claude` (patches this file with what changed in a session; never rewrites it).
