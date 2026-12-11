# Security Review: Settle Up

**Date:** 2026-11-30
**Reviewer:** security-reviewer agent (read-only: Read, Grep, Glob)
**Basis:** uncommitted working-tree changes (the feature is not in the last commit)

## Scope

- `src/data/storage.js`: `toSettlement`, `getSettlements`, `selectAllPages`, `getBalanceDataForGroups`, `recordSettlement`, `check`
- `src/pages/GroupDetail.jsx`: `loadGroup`, `handleSettleUp`, the Settle Up button and how errors are shown
- `src/pages/Dashboard.jsx`: `loadDashboard`
- `src/utils/balances.js`: `computeNetBalances`, `settleDebts`
- `src/lib/supabase.js`, `.gitignore`, `.env`: only where they touch this feature

The schema, RLS policies and triggers live in the Supabase project, not in this repo. I judged database-side protection against `splitmate/CLAUDE.md`. Findings marked **[DB assumption]** depend on how the live database behaves, and someone should confirm them there.

## Checks that passed

- **Secrets:** `.env` holds only `VITE_SUPABASE_URL` and a `sb_publishable_` key. It is listed in `.gitignore` and does not appear as untracked in git status. No `service_role`, `sb_secret`, JWT or `postgres://` strings appear in source or config. `src/lib/supabase.js` reads only the two allowed `VITE_` variables.
- **Client import boundary:** only `storage.js` and `AuthContext.jsx` import `src/lib/supabase.js`.
- **Read scoping:** `getSettlements` and `getBalanceDataForGroups` filter by group id and `is_deleted = false`, and select only settlement columns (no profile fields). `GroupDetail.loadGroup` checks active membership before it loads settlements. RLS (as documented) limits rows to groups the user is an active member of.
- **Balances:** `computeNetBalances` skips deleted settlements, and both callers (`GroupDetail`, `Dashboard`) pass settlements in.
- **Input handling:** no `dangerouslySetInnerHTML`, `eval` or string-built `.or()`/`.filter()` in the reviewed code. `recordSettlement` normalises both emails, rejects identical people and rejects non-integer or non-positive amounts.
- **Logging:** no `console.*` calls in `src/`.

## Findings

### 1. High: A member can record a settlement of any size and create a fake debt against another member [DB assumption]

- **File and line:** `src/data/storage.js:433-457` (`recordSettlement`); `src/pages/GroupDetail.jsx:117-144` (`handleSettleUp`)
- **What's wrong:** The rule "you can only settle the amount actually suggested between you and that person" exists only in the UI. `GroupDetail` passes `s.amount` from `settleDebts`. The database, as documented, checks only three things: `created_by` is the caller, the caller's email is `from_email` or `to_email`, and both emails are group members (`guard_settlement_members`). CLAUDE.md documents no check that the amount matches, or stays within, the debt between the two people. The client check (`Number.isInteger(amount) && amount > 0`) runs in the browser and is skipped by anyone calling the REST API directly.
- **Scenario:** Mallory owes Bob £5 in a group. Using her session token and the public publishable key, she sends `POST /rest/v1/settlements` with `{ group_id, from_email: mallory, to_email: bob, amount: 5000000, created_by: <her uid> }`. RLS accepts it, because she is `from_email` and both are members. On reload, `computeNetBalances` adds £50,000 to Mallory and subtracts it from Bob, so Bob's Dashboard and Group Detail now say he owes Mallory £49,995. No expense explains this, the app has no settlement history list, and there is no undo, so Bob cannot see or reverse it. This works against pending members too (`guard_settlement_members` accepts pending). If the table has no `CHECK (amount > 0)`, a negative amount with `to_email = mallory` does the same thing. Expenses can also be forged, but a forged expense is visible and deletable. A forged settlement is neither.
- **Fix:** In the database, add `CHECK (amount > 0)` and a sensible upper bound. Then either:
  - record settlements through a `security definer` RPC (with `grant execute ... to authenticated`) that recomputes the pair's outstanding balance server-side and rejects amounts above it, or
  - at minimum, until a history and undo exist, allow inserts only where `to_email` is the caller (the receiver confirms the payment), so a payer cannot inflate a payment on their own word.

  Also add a visible settlement history so members can spot bad entries. Confirm the live table's constraints and insert policy.

### 2. Medium: Update and delete rights on `settlements` are undocumented, so members may be able to alter or soft-delete settlements [DB assumption]

- **File and line:** `src/data/storage.js:345-362` (`SETTLEMENT_FIELDS` / `toSettlement` read `is_deleted`, `deleted_at`, `deleted_by`); `src/data/storage.js:364-375` (`getSettlements` trusts `is_deleted`)
- **What's wrong:** CLAUDE.md documents the insert rule for settlements and a `before insert or update` trigger, which implies updates may be allowed, but it documents no update policy. For `groups`, CLAUDE.md says soft-delete updates are open to any active member. If `settlements` copied that pattern, any active member could set `is_deleted = true` on someone else's settlement, or change `amount`, `from_email` or `to_email`. The trigger only re-checks that both emails are members. `deleted_by` would be whatever the client sends.
- **Scenario:** Bob records that he paid Alice £200. Carol, another member, sends `PATCH /rest/v1/settlements?id=eq.<id>` with `{ is_deleted: true, deleted_by: <alice's uid> }`. `getSettlements` drops the row, and Bob's £200 debt to Alice reappears, apparently deleted by Alice. Or Mallory PATCHes the amount of her own earlier settlement upwards.
- **Fix:** Confirm the live policies. Until there is an undo feature, grant `authenticated` only `select, insert` on `settlements` and add no update policy. When undo is added, restrict updates to `is_deleted`/`deleted_at`/`deleted_by`, allow them only for the settlement's `created_by` (or its two parties), and set `deleted_by = auth.uid()` and `deleted_at = now()` in a trigger instead of trusting the client. Also confirm `anon` has all privileges revoked and `authenticated` has no `TRUNCATE`.

### 3. Medium: The same payment can be recorded twice, with no history or undo to fix it

- **File and line:** `src/pages/GroupDetail.jsx:56-64, 117-144` (`settlingRef` guard); `src/data/storage.js:442-455` (plain insert, no idempotency)
- **What's wrong:** The double-click guard (`settlingRef`) only protects one browser tab. Both parties see the same suggested payment ("You owe Bob £20" for Alice, "Alice owes you £20" for Bob), and both can press Settle Up. The insert has no idempotency key, and nothing in the database rejects a settlement that is no longer owed.
- **Scenario:** Alice pays Bob £20 in cash. Both open the group and press Settle Up at about the same time, or one presses it in two tabs. Two £20 settlements are stored, the balance flips, and Bob now owes Alice £20. There is no settlement list or undo in the UI, so neither of them can correct it. This is an integrity issue rather than an attack, but its effect is the same as finding 1.
- **Fix:** Have the database reject settlements that exceed the outstanding balance (this is the same fix as finding 1 and stops duplicates as a side effect), or accept a client-generated idempotency key with a unique constraint. Add a settlement history with undo (soft delete) so mistakes can be fixed.

### 4. Low: `created_by` is set by the client and relies on RLS to check it [DB assumption]

- **File and line:** `src/data/storage.js:450` (`created_by: createdBy`); `src/pages/GroupDetail.jsx:134` (`createdBy: user.id`)
- **What's wrong:** The settlement's author comes from a value the client controls. CLAUDE.md says RLS requires `created_by` to equal the current user, so a forged value should be rejected. However, that check is the only thing stopping a member recording a "payment" in someone else's name, and the code cannot show it exists.
- **Scenario:** If the insert policy's `with check` were ever loosened, or doesn't compare `created_by = auth.uid()`, Mallory could insert `{ from_email: bob, to_email: alice, created_by: <bob's uid> }` and make it look as if Bob recorded paying Alice.
- **Fix:** Confirm the live insert policy includes `created_by = auth.uid()`. As defence in depth, give the column `default auth.uid()`, add a trigger that overwrites it with `auth.uid()`, and stop sending `created_by` from `recordSettlement`.

### 5. Low: Raw database error text is shown to users

- **File and line:** `src/data/storage.js:25-32, 454` (`check` adds `error.message` to the message); `src/pages/GroupDetail.jsx:137, 340-343` (`Couldn't settle up: {failed}`)
- **What's wrong:** Errors from Postgres and PostgREST, such as RLS violations, trigger exceptions or constraint names, are shown to the user word for word. Nothing maps the `settlement_not_members` hint (or RLS denials) to a friendly message, the way `removeGroupMember` handles `member_has_expenses`.
- **Scenario:** A member is removed while another member has the page open, and that member then presses Settle Up. They see "Couldn't settle up: Couldn't record the settlement: new row violates row-level security policy for table \"settlements\"" or the trigger's internal message, which reveals table, policy and trigger details.
- **Fix:** In `recordSettlement`, map known codes and hints (`settlement_not_members`, `42501` RLS denial, check violations) to plain messages with `err.code` set, and show a generic message for anything else.

### 6. Low: An outdated comment in the Supabase client misstates who uses it

- **File and line:** `src/lib/supabase.js:3-4`
- **What's wrong:** The comment says "Only AuthContext uses it for now; group and expense data still live in src/data/storage.js until that moves too." In fact `storage.js` imports the client and reads and writes every table, including `settlements`. It is the main data path that RLS has to protect. A misleading comment at the client's definition makes it easier to miss that boundary in future reviews.
- **Fix:** Update the comment to say that only `storage.js` and `AuthContext.jsx` may import the client, and that all table access, settlements included, is protected only by RLS.

Security review complete. 6 issues found.
