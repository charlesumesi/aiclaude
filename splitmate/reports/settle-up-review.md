# Settle Up Feature Review

## Database

No Critical or High issues found. The database couldn't be queried, so items marked "assumption" depend on the live schema.

**1. `getSettlements` is not paged, so it can silently under-count past 1000 rows (Medium)**

- File: `src/data/storage.js:365-375`
- `getBalanceDataForGroups` pages with `selectAllPages` because of Supabase's 1000-row cap. `getSettlements` is a plain `.select()` with no `.range()`, so the cap applies.
- Rows are ordered oldest first, so the newest settlements would be the ones dropped. GroupDetail would then show wrong balances and re-suggest payments already made, while the Dashboard (which pages) would be correct.
- Unlikely today, but it is the silent truncation the paging helper exists to prevent.
- Fix: wrap it in `selectAllPages` and add an `.order('id')` tiebreak, as `getBalanceDataForGroups` does.

**2. No database-side protection against duplicate settlements across devices (Medium, assumption)**

- Files: `src/data/storage.js:433-457`, `src/pages/GroupDetail.jsx:117-144`
- The same-tab double-click guard is sound: `settlingRef` is set synchronously and cleared in the `[data]` effect once the reload lands.
- Two members can still record the same suggested payment from different devices, or retry after a network timeout. Both inserts pass RLS and the members trigger. The debt is then over-settled and flips direction.
- No unique constraint or duplicate check could be confirmed in the database.
- Fix: add a client-generated idempotency key (UUID) with a unique constraint, or provide a soft-delete undo. At minimum, accept the risk knowingly.

**3. Server-side rules the code relies on but cannot confirm (Medium, assumption)**

- File: `src/data/storage.js:436-441`
- The client validates well: positive integer amount, non-empty and different emails, both normalised. These checks run before any request.
- Confirm the live database also enforces:
  - `check (amount > 0)` and an integer type wide enough for pence.
  - `check (from_email <> to_email)`.
  - Lowercase emails (a constraint or normalising trigger). The balance code compares with `===`, so a mixed-case row would never match a member.
  - The RLS insert check: `created_by = auth.uid()` and the user's email being `from_email` or `to_email`, as CLAUDE.md describes. `createdBy` is passed in from the page.

**4. `getSettlements` ordering has no tiebreak (Low)**

- File: `src/data/storage.js:372`
- It orders by `created_at` only, whereas `getBalanceDataForGroups` also orders by `id`. Balances are unaffected, but a future history list would show unstable order for rows created in the same instant.
- Fix: add `.order('id', { ascending: true })`.

**5. `recordSettlement` does not check `groupId` (Low)**

- File: `src/data/storage.js:433`
- An undefined `groupId` would reach the database and fail with an unclear message. The page always supplies it, so this is minor.
- Fix: add a guard next to the existing validation.

**Areas verified as fine**

- **Error handling:** both functions go through `check()`, with a message on the write, and `check()` keeps `error.code`. GroupDetail shows `err.message` and clears the guard on failure.
- **Soft delete:** `getSettlements` and `getBalanceDataForGroups` filter `is_deleted = false`, and `computeNetBalances` also skips deleted settlements. There is no `.delete()` on settlements.
- **Mapping and money:** `toSettlement` covers every selected column with no snake_case leaking, and amounts stay as integer pence.
- **Balances:** the sign convention is correct (`from` += amount, `to` -= amount). Both GroupDetail and the Dashboard pass the group's settlements.
- **Batched read:** `getBalanceDataForGroups` does two parallel, paged queries with stable ordering. There is no N+1 pattern.
- **Reload flow:** `reload()` replaces `data`, which clears the guard. A failed reload shows the load error rather than leaving a stuck button.
- **Client import:** GroupDetail does not import the Supabase client.

Verdict: the settlements database layer is correct and consistent with CLAUDE.md. The only real gaps are the unpaged `getSettlements` (#1) and the lack of cross-device duplicate protection (#2).

## Security

No Critical or High issues found. Items marked **(assumption)** depend on the live RLS, grants or triggers, which couldn't be checked. Issues already in the Database section are left out: the `created_by = auth.uid()` RLS check, the amount and email constraints, duplicate settlements, and paging.

**1. Either person can record a payment on their own, for any amount, with no acknowledgement (Medium, assumption)**

- Files: `src/data/storage.js:433-457`, `src/pages/GroupDetail.jsx:117-144`
- **What's wrong:**
  - The UI only offers the suggested amounts. But `recordSettlement` accepts any positive integer, and the database (as CLAUDE.md describes it) only checks two things: the creator is `from` or `to`, and both emails are group members.
  - So a debtor can call the API directly with their session (publishable key + JWT, e.g. from devtools) and insert `{ from: me, to: alice, amount: 999999 }`. That wipes out their debt, or flips it so Alice owes them.
  - The other person never confirms it. There is no history list and no undo, so they can't easily spot it or reverse it.
  - Pending members (no account) can't see the group at all. That makes "I paid <pending member>" impossible for them to dispute.
- **Fix (pick one):**
  - Only allow the receiver (`to_email`) to record a settlement outright. Recording "X paid me" can only hurt the person doing it.
  - Or add a `status` (pending/confirmed) that the other person has to confirm before balances count it.
  - At minimum, add a settlement history with a soft-delete undo open to either person, and consider refusing settlements with pending members.

**2. The UPDATE path on `settlements` may let members edit or delete other people's settlements (Medium, assumption)**

- File: `src/data/storage.js:339-457` (the code never updates settlements)
- **What's wrong:**
  - CLAUDE.md says `guard_settlement_members` runs `before insert or update`, and settlements have `is_deleted`/`deleted_at`/`deleted_by`. That suggests an UPDATE grant or policy may exist, or be planned, for soft delete.
  - If it works like `groups` ("other updates still open to any active member"), any member could call PostgREST directly. They could change `amount`, `from_email`, `to_email` or `created_by` on someone else's settlement, or soft-delete it. The members trigger would still pass.
- **Fix:**
  - Confirm that `authenticated` has no UPDATE on `settlements` while the app doesn't use it.
  - When undo is added, grant UPDATE only on `is_deleted, deleted_at, deleted_by`. Add a policy that limits it to the two people involved, and require `deleted_by = auth.uid()`.

**3. The insert may accept columns the server should own, and may allow soft-deleted groups (Low, assumption)**

- File: `src/data/storage.js:445-451`
- **What's wrong:**
  - The client sends only five columns. But a table-wide INSERT grant lets someone calling the API directly also set `id`, `created_at` (backdating), `is_deleted`, or `deleted_by` (pointing at another user's id).
  - The documented checks also don't mention `groups.is_deleted`. Settlements may still be insertable into a group that has been soft-deleted.
- **Fix:**
  - Grant INSERT only on the columns the client needs: `group_id, from_email, to_email, amount, created_by`.
  - Give `created_by` the default `auth.uid()`, and drop it from the client payload.
  - Make the policy or trigger reject groups where `is_deleted = true`.

**4. Raw Postgres or RLS error text is shown to users (Low)**

- Files: `src/data/storage.js:25-32` (`check()` adds `error.message` to the friendly text), `src/pages/GroupDetail.jsx:137`, `:340-343`, `:70`
- **What's wrong:**
  - A rejected insert shows something like "Couldn't settle up: Couldn't record the settlement: new row violates row-level security policy for table "settlements"", or the trigger's own message.
  - That reveals table and policy names and how the database works inside. It isn't personal data, but it helps someone probing the API.
- **Fix:**
  - Map known codes to plain wording: `42501` (RLS), hint `settlement_not_members`, `23514` (check constraint).
  - Show a generic message for anything else, and keep the raw text for development only.

**5. Display names in the Settle Up prompt aren't unique and can be used to impersonate (Low)**

- Files: `src/pages/GroupDetail.jsx:119-122`, `:333`, `:352-353`, `src/utils/members.js:6-15`
- **What's wrong:**
  - Labels show only the display name, which the user picks freely at sign-up. The email is shown only for pending members.
  - A member who signs up with the same name as another member (e.g. "Alice") is indistinguishable in "Record that you paid Alice £50?". The user could then pay real money to the wrong person, or confirm the wrong row.
- **Fix:** show the email (or a disambiguating suffix) in the confirm text and the settle-up rows when two members share a name, or always show the email in the confirmation.

**6. `.gitignore` covers `.env` but not `.env.*` (Low)**

- File: `.gitignore:6`
- **What's wrong:**
  - `.env` and `*.local` are ignored, but `.env.production` or `.env.development` would be committed.
  - The repo root is `aiclaude/`, so a stray file would land in the shared history.
- **Fix:** add `.env.*` (with `!.env.example` if you want a template).

**Areas verified as fine**

- **Secrets:** `.env` holds only `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`, and it is gitignored. No `service_role`, `sb_secret`, JWT or `postgres://` strings are in source or config. `.mcp.json` has only the project ref, no token.
- **Client import:** only `storage.js` and `AuthContext.jsx` import `src/lib/supabase.js`.
- **XSS:** names and emails in the settle-up UI are rendered as React text (escaped), and `window.confirm` shows plain text. There is no `dangerouslySetInnerHTML`, `innerHTML` or `eval` in `src/`, and no `console.log` of personal data.
- **Auth:** `onAuthStateChange` defers its work with `setTimeout`. GroupDetail gets identity from `useAuth()`, and `createdBy` comes from `user.id`, not page input.
- **Authorisation in the UI:** the Settle Up button only appears on suggested payments involving the current user. `loadGroup` hides groups the user isn't an active member of. The real enforcement is RLS plus `guard_settlement_members` (assumption, as documented).
- **Balances:** `src/utils/balances.js` is pure and trusts only rows RLS returns. Batched reads in `getBalanceDataForGroups` are limited by RLS and by the group ids from `getGroupsForUser`.
- **Input:** emails are normalised and the amount is checked as a positive integer before the insert. There are no string-built `.or()` or `.filter()` calls in the settlements code.

## Frontend

One High issue (keyboard focus) and four Medium. Issues already in the Database and Security sections are left out.

**1. Focus is lost after clicking Settle up (High)**

- Files: `src/pages/GroupDetail.jsx:345-357` (button), `:143` (`reload()`)
- **What's wrong:** once a payment starts, `settling !== null` disables every Settle up button, including the one that has focus. Browsers drop focus from a button that becomes disabled. When the reload lands, that row is removed, so focus goes to the top of the page. A keyboard or screen-reader user has to tab from the start again after every payment.
- **Fix:** after a successful save, move focus to a stable target, such as the new success message (give it `tabIndex={-1}` and focus it) or the "Balances" heading. Alternatively use `aria-disabled` plus the `settlingRef` guard, so the focused button keeps focus while the save runs.

**2. No announcement of the saving state or the result (Medium)**

- Files: `src/pages/GroupDetail.jsx:356` (`Saving…`), `:143`
- **What's wrong:** "Saving…" changes visibly but is not in a live region, and a successful payment just makes the row disappear with no message. Screen-reader users get no confirmation that money was recorded.
- **Fix:** add a `role="status"` region in the Balances section, for example "Recorded: you paid Alice £50.00", and set it after `reload()` resolves. Optionally add `aria-busy` to the balances list while saving.

**3. A failed reload after a successful save makes the page look like the payment failed (Medium)**

- Files: `src/pages/GroupDetail.jsx:70`, `:143`; `src/hooks/useAsyncData.js:27`
- **What's wrong:** the payment is saved, then `reload()` fails. `useAsyncData` sets `data` to null, so the whole page shows "Couldn’t load this group". The user has no sign that the payment went through and may try again or pay through another route.
- **Fix:** keep the last good data on a reload error in `useAsyncData` (only show the full error when there is no data yet), or show "Payment recorded, but this page couldn’t refresh" with a Retry button that calls `reload()`.

**4. Contrast fails for muted `ink-3` text, and `ink-2` is borderline on the page background (Medium)**

- Files: `src/pages/GroupDetail.jsx:366` ("Between others", text-xs), `:287` (expense date line), `:230-231` (created/expense count), `:240` (member count), `:191` ("← Back to dashboard", `text-ink-2` on the page background)
- **What's wrong:** `#a8a29e` (`ink-3`) on white is about 2.5:1, and lower on the page background, so it fails WCAG AA at these sizes. `#78716c` (`ink-2`) on the page background is about 4.5:1, right at the AA threshold for small text.
- **Fix:** use `text-ink-2` for any text that carries information (the "Between others" label, the date, the counts), and keep `ink-3` for decoration or placeholders. Check the back link's contrast against the page background.

**5. Money colours used on a non-balance element (Medium)**

- File: `src/pages/GroupDetail.jsx:278` (category badge)
- **What's wrong:** the category badge uses `bg-settled-bg text-settled`. `settled` is a money state, and CLAUDE.md says money colours are only for balance states.
- **Fix:** use a neutral pair for the category badge, such as the `.badge` recipe with `bg-page text-ink-2`.

**6. Settle-up error text can linger after a success (Low)**

- File: `src/pages/GroupDetail.jsx:65`, `:127`, `:137`, `:323`
- **What's wrong:** `settleError` is only cleared when the next payment starts. If a payment fails and the same suggestion (same `from-to` key) appears again after a later reload, the old error shows again on that row.
- **Fix:** clear it where `settling` is cleared, in the `[data]` effect at lines 61-64, or call `setSettleError(null)` before `reload()` on success.

**7. Long names overflow the Settle up row at 375px (Low)**

- File: `src/pages/GroupDetail.jsx:331-337`
- **What's wrong:** the label `<span>` has no `min-w-0` or `break-words`. A pending member's long email has no spaces to wrap at, so it pushes the `text-2xl` amount out of the card on a 375px phone.
- **Fix:** put `min-w-0 break-words` on the label span and `shrink-0` on the amount span.

**8. Settle-up rendering and copy are inline in a 413-line page (Low)**

- File: `src/pages/GroupDetail.jsx:117-144` (confirm text and handler), `:317-381` (rows), `:350-354` (aria-label)
- **What's wrong:** the settle-up wording is repeated in three places (confirm text, visible text, aria-label), and the row markup is nested inside the page. This makes the feature hard to read and change.
- **Fix:** move the balances card into a `BalancesSection` (or `SettlementRow`) component in `src/components/`. Put the wording in one helper such as `settlementText(s, me, label)` that returns `{ confirm, title, actionLabel }`.

**9. Reset effect copies state from `data` (Low)**

- File: `src/pages/GroupDetail.jsx:61-64`
- **What's wrong:** `settling` is reset by an effect on `[data]`. This adds a render where the old `settling` value is still shown.
- **Fix:** make `reload` return its promise in `useAsyncData` and clear `settling` after `await reload()` in `handleSettleUp`. Keep `settlingRef` in sync with it.

**10. Dashboard loader deps are incomplete (Low)**

- File: `src/pages/Dashboard.jsx:68`, `:9-15`
- **What's wrong:** `loadDashboard(user)` reads `user.email`, but `useAsyncData` depends only on `[user.id]`. If the email changes without the id changing, balances are computed against the old email.
- **Fix:** `useAsyncData(() => loadDashboard(user), [user.id, user.email])`.

**11. Dashboard heading does not truncate at 375px (Low)**

- File: `src/pages/Dashboard.jsx:81`
- **What's wrong:** `Hi, {user.name}` has no `min-w-0 truncate`, so a long name pushes against the "Create group" button in the flex row on phones.
- **Fix:** `<h1 className="min-w-0 truncate text-xl text-ink">` (GroupDetail already does this for the group name).

**Areas verified as fine**

- **Tokens:** only design tokens and recipes are used in the settle-up code (`card`, `btn btn-secondary`, `pill`, `amount`, `section-title`). There are no raw colours, hex values or arbitrary sizes, and text sizes stay within xs to 2xl.
- **Colour rules:** orange is not used in the settle-up section. Money colours appear only on balance rows, balance pills and summary figures.
- **Ordering:** "mine" rows come first in full colour and "Between others" is muted. Figures use `.amount`, and words ("You owe", "owes you") carry the meaning as well as colour.
- **React:** keys are stable (`from-to`). `formatMoney` gives a positive figure and the caller adds the wording.
- **Button:** it is a real `<button type="button">`, and its `aria-label` starts with the visible text "Settle up" (label-in-name). Disabling it while saving prevents double submits, and `settlingRef` also blocks a second click before React re-renders.
- **Confirm:** `window.confirm` is checked before the guard is set. It is a native dialog, so it works with a keyboard and screen readers, and it matches the existing Delete pattern.
- **Errors and headings:** the error is shown with `role="alert"` next to the row that failed. Heading order is h1, then h2 sections.
- **Clean code:** no `console.log`, commented-out code or unused imports in the changed sections.
