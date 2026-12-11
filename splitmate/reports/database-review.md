# Database Review: Settle Up

Date: 2026-11-30
Reviewer: database-reviewer (read-only; Read/Grep/Glob only)

## Scope

Uncommitted working-tree changes, reviewed as they currently stand:

- `src/data/storage.js` (focus: `toSettlement`, `getSettlements`, `getBalanceDataForGroups`, `recordSettlement`, plus the other settlement-related code)
- `src/utils/balances.js` (`computeNetBalances` with settlements, `settleDebts`)
- `src/pages/GroupDetail.jsx` (settlement loading and recording, `reload()`)
- `src/pages/Dashboard.jsx` (batched balance data)
- `src/hooks/useAsyncData.js` (read for context on `reload()`)

The schema, triggers and RLS live in Supabase and are not visible here. Findings that depend on the live database are marked **[ASSUMPTION]**.

## Checks that passed

- **Soft delete:** `getSettlements` (`storage.js:365-375`) and `getBalanceDataForGroups` (`storage.js:411-419`) both filter `is_deleted = false`. `computeNetBalances` skips deleted expenses and settlements (`balances.js:18,25`). There is no `.delete()` on settlements, expenses or groups. The half-made group and expense cleanups soft-delete.
- **Member IDs:** `recordSettlement` normalises both emails (`storage.js:434-435`). `GroupDetail` and `Dashboard` compare `s.from`/`s.to` with `normaliseEmail(user.email)`. No `userId` is used where an email is needed. The `user.id === group.createdBy` admin check is correct.
- **Supabase client imports:** nothing outside `storage.js` and `AuthContext.jsx` was found in the reviewed files.
- **N+1:** none for settlements. The Dashboard makes one batched call (`getBalanceDataForGroups`) with two queries, each paged with a stable `created_at, id` order (`storage.js:383-390, 401-420`). `insertMembers` stays sequential, as intended.
- **Error handling and mapping:** every settlement query goes through `check()`. Rows are mapped through `toSettlement`, and `recordSettlement` returns `toSettlement(row)`. All storage functions are `async`. Money stays integer pence, validated at `storage.js:436`.
- **Reload and double-click guard:** `useAsyncData.reload()` keeps the old data until fresh data lands, and sets `data` to null on failure. The `useEffect` on `[data]` (`GroupDetail.jsx:61-64`) therefore clears the guard on both success and failure, so the buttons cannot stay disabled forever.

## Findings

### Critical

None.

### High

None.

### Medium

**M1. Settlements can be recorded twice, and there is no undo. `GroupDetail.jsx:117-144`, `storage.js:433-457`**

- **Problem:** `settlingRef` and the `settling` state only stop duplicate clicks within a single tab. Nothing stops two people, or two tabs, recording the same suggested payment. `recordSettlement` computes nothing from fresh data. It inserts whatever amount the possibly stale page suggested.
- **Scenario:** Alice owes Bob £10, and both have the group page open. Alice clicks "Settle up" ("I paid Bob") and Bob clicks "Settle up" ("Alice paid me"). Two £10 settlements are inserted. Alice's balance is now +£10 and Bob's is -£10, so the app suggests that Bob owes Alice £10. The Settle Up feature has no undo and no history list, and the app has no UI to soft-delete a settlement. The error cannot be fixed in the app, and the `remove_group_member` RPC will also refuse to remove either person because of the settlements.
- **Fix:** Reload balances immediately before confirming and compare the suggestion with the fresh one. Better, enforce this in the database, for example an RPC `record_settlement` that recomputes the pairwise balance and rejects a payment larger than the current debt. At minimum, add a "Delete / undo" action that uses the existing soft-delete columns (`softDeleteSettlement`), restricted by RLS or a trigger to the settlement's creator or the group admin.

**M2. Settlement validity is enforced only in the client. `storage.js:436-441`. [ASSUMPTION]**

- **Problem:** The positive-amount check and the `from !== to` check exist only in `recordSettlement`. CLAUDE.md documents the RLS insert rule and the `guard_settlement_members` trigger, but not a `CHECK (amount > 0)` or `CHECK (from_email <> to_email)` constraint, nor a check that `from_email` and `to_email` are lowercased.
- **Scenario:** Anyone with the publishable key and a session can call `supabase.from('settlements').insert({... amount: -5000 ...})` directly. A negative amount reverses a debt, and a self-settlement does nothing. This is a permissions and validity rule hidden in the UI layer, though it only corrupts that user's own groups. Mixed-case emails would also break the `computeNetBalances` map keys, since it does not normalise (`balances.js:26-27`).
- **Fix:** Confirm in the live database that CHECK constraints exist: `amount > 0`, `from_email <> to_email`, and `from_email = lower(from_email)` plus the same for `to_email`. Add them in a migration if they are missing.

**M3. Settlement RLS and grants are unverified from this repo. `storage.js:365-375, 433-457`. [ASSUMPTION]**

- **Problem:** The code relies on the `settlements` table having SELECT and INSERT grants for `authenticated`, an RLS SELECT policy, an RLS INSERT policy (`created_by = auth.uid()` and the user's email is `from_email` or `to_email`), and `revoke all ... from anon`. The Dashboard was previously broken by missing grants on this table, so this is worth re-confirming. `recordSettlement` also uses `.insert().select()`, which needs the SELECT policy to return the row. No UPDATE grant exists for soft-delete, which is fine until undo is added.
- **Fix:** Check the grants and policies in the Supabase dashboard or advisors. When adding undo, add `grant update` plus a policy or trigger limiting who can soft-delete.

### Low

**L1. `computeNetBalances` does not normalise emails. `balances.js:15-28`**

- It trusts that `paidBy`, `splits[].email`, `s.from` and `s.to` are already lowercase. This holds today, because they are written through `normaliseEmail`. A legacy row, or a direct insert as in M2, with a different case would silently create a separate map entry. **Fix:** apply a lowercase in `add()`, or rely on the database CHECK from M2.

**L2. `GroupDetail` reloads group members twice. `GroupDetail.jsx:17-25`, `storage.js:256-270`**

- `loadGroup` calls `getGroup`, which already returns members, and `getExpenses` then re-queries `group_members` for the split order. This is one wasted query per page load, not an N+1. **Fix:** let `getExpenses` accept an optional member order.

**L3. `exportGroups` does not filter deleted expenses. `storage.js:472-476`**

- This is probably intentional, because the file keeps `isDeleted` and `importGroups` handles it. It is noted for completeness, along with the documented fact that settlements are not exported. No action is needed unless the move-groups feature is meant to carry settle-ups.

**L4. `getBalanceDataForGroups` silently drops rows. `storage.js:424,427`**

- `result.get(row.group_id)?.…` skips rows for groups not in `groups`. This is harmless, since the query is scoped by `.in('group_id', ids)`.

## Overall verdict

The settlement data path is sound on soft delete, member identification, batching and error handling. The main risk is M1, where concurrent or duplicate settlements cannot be undone, plus M2 and M3 to confirm on the live database, with no Critical or High issues.
