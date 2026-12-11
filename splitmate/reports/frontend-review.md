# Frontend Review: Settle Up

Date: 2026-11-30

Scope:

- `src/pages/GroupDetail.jsx`: suggested payments and Settle Up section (lines 55-70, 99-144, 309-384), with the shared page state it depends on.
- `src/pages/Dashboard.jsx`: balances now including settlements (lines 9-24, 66-76).
- `src/index.css`: tokens and recipes, used for contrast and recipe checks.
- Read for context: `src/hooks/useAsyncData.js`, `src/utils/money.js` (`formatMoney` returns the absolute value), `src/data/storage.js` (`getBalanceDataForGroups` returns an entry for every group, so the Dashboard lookup at line 15 cannot be undefined).

Contrast figures below are WCAG ratios calculated from the token hex values in `src/index.css`.

## Findings

### 1. High: muted `ink-3` text fails contrast in the "Between others" label

- **File:** `src/pages/GroupDetail.jsx:366`
- **Problem:** `<p className="mb-1 text-xs text-ink-3">Between others</p>` is 12px text in `#a8a29e` on a white `.card`. The ratio is about 2.5:1, far below the 4.5:1 AA minimum. Users with low vision will struggle to read the heading that separates the two groups of payments.
- **Why it matters:** This is a clear WCAG 2.1 AA text contrast failure. The same token is also used for other small captions on this page, such as the "Loading…" text and expense meta, so the fix belongs in the design system too.
- **Fix:** Use `text-ink-2` (`#78716c`, about 4.8:1 on white) for this label. Also consider changing small `text-ink-3` captions across the app to `text-ink-2`, and keep `ink-3` for decorative or disabled content only.

### 2. Medium: error message inside the "You owe" card is below AA contrast

- **File:** `src/pages/GroupDetail.jsx:341-343`
- **Problem:** `<p role="alert" className="mr-auto text-xs text-danger">` sits inside a `bg-neg-bg` (`#fef2f2`) card. `text-danger` (`#dc2626`) on that background is about 4.4:1, just under the 4.5:1 needed for 12px text. The error is announced, but it is hard to read.
- **Why it matters:** The failure message is the one thing a user needs to read after a failed payment. It is small and falls just short of AA.
- **Fix:** Use `text-neg` (`#991b1b`, about 7.6:1 on `neg-bg`) for the message, and keep `role="alert"`. Alternatively, move the message below the card with the `text-danger` on the page background used at lines 224-228.

### 3. Medium: keyboard focus is lost after clicking Settle up

- **File:** `src/pages/GroupDetail.jsx:345-357` (`disabled={settling !== null}`), with the reload at line 143
- **Problem:** The clicked button becomes `disabled` while saving. A disabled button drops focus, so focus falls back to `<body>`. When the reload removes that suggestion, the focused element no longer exists. A keyboard or screen-reader user is returned to the top of the page and must tab through the whole page again to reach the next payment.
- **Why it matters:** Keyboard and screen-reader users cannot easily continue settling several payments in a row. This is a focus management failure.
- **Fix:** Use `aria-disabled` plus the early return already in `handleSettleUp` (instead of `disabled`) so focus stays on the button while saving. After a successful save, move focus to a stable target, such as the "Balances" `h2` (give it `tabIndex={-1}`), or to the next Settle up button in the list.

### 4. Medium: no status is announced while saving or after a payment is recorded

- **File:** `src/pages/GroupDetail.jsx:356` (the "Saving…" label), `:350-354` (the aria-label), and the reload at line 143
- **Problem:** The "Saving…" text is not in a live region, so screen-reader users hear nothing while a payment saves. After the reload the row disappears with no confirmation. The button's `aria-label` also still reads "Settle up: you pay …" while the visible text says "Saving…", so the accessible name and the visible label disagree during saving.
- **Why it matters:** A sighted user sees the row vanish, but a screen-reader user has no way to know the payment was recorded.
- **Fix:** Add a polite status region (for example `<p role="status" className="sr-only">`) that says "Payment recorded" after success, and set `aria-busy` on the list while saving. Build the `aria-label` only when not saving, or drop it in favour of the visible text plus a `aria-describedby` that points to the amount.

### 5. Low: Settle up button rebuilds sizing with utility overrides

- **File:** `src/pages/GroupDetail.jsx:349`
- **Problem:** `className="btn btn-secondary px-3 py-1.5 text-sm"` overrides the `.btn` recipe's padding and font size. Every other button on the page uses the recipe's default size, so this one is visibly smaller and inconsistent.
- **Why it matters:** This is a small design-system drift, and it makes the primary action in the section look less important than the other buttons on the page.
- **Fix:** Use `className="btn btn-secondary"` and keep the default size. If the card needs a smaller button, use one consistent size token across the app rather than per-page utilities.

### 6. Low: Dashboard `useAsyncData` dependencies are incomplete

- **File:** `src/pages/Dashboard.jsx:68`
- **Problem:** `useAsyncData(() => loadDashboard(user), [user.id])`. The loader reads `user.email` (line 13), which is not in the dependency array. If the email changes while the id stays the same, the page shows balances for the old address.
- **Why it matters:** This is a stale-data bug in an edge case. It is rare, but the rule for this codebase is that `deps` must be complete.
- **Fix:** Use `[user.id, user.email]`, or pass only the needed values into the loader.

### 7. Low: suggestion keys can collide and are built from raw emails

- **File:** `src/pages/GroupDetail.jsx:118`, `:321`, `:370`
- **Problem:** `` `${s.from}-${s.to}` `` is used as the React key, as the Settle Up in-flight key (`settling`), and as the error key (`settleError.key`). Email addresses can contain hyphens, so two different pairs could produce the same string (for example `a-b@x` paying `c@x`, and `a@x` paying `b-c@x`).
- **Why it matters:** A collision would make two rows share one key, which can show the wrong "Saving…" state or the wrong error on the wrong payment. The chance is low, but the fix is cheap.
- **Fix:** Build the key from a separator that cannot appear in an email, such as `JSON.stringify([s.from, s.to])`, or use a helper such as `settlementKey(s)` and use it in all three places.

Frontend review complete. 7 issues found.

---

> **Note added when saving:** The contrast ratios in findings 1 and 2 were checked against the token values in `src/index.css` (`ink-3` #a8a29e, `ink-2` #78716c, `danger` #dc2626, `neg` #991b1b, `neg-bg` #fef2f2), and they are correct. The example pair in finding 7 doesn't actually collide: it gives `a-b@x-c@x` and `a@x-b-c@x`. A collision is still possible when the hyphen falls in a domain, for example `a@x` paying `y-b@z` and `a@x-y` paying `b@z`, which both give `a@x-y-b@z`. The finding stands.
