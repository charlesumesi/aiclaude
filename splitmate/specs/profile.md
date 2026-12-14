# Profile page — feature spec

_Status: built 2026-12-13 (migration applied the same day). Members-list photos added 2026-12-14. Written 2026-12-12._

## Summary

A new **Profile** page at `/profile` where the signed-in user sees their own account details and can change three things: their **name**, their **password** and their **profile photo**. Their **email** and **join date** are shown but can never be edited. The navbar gets a link to the page (the user's photo or the default picture, plus their name), and it updates as soon as the name or photo changes.

## Decisions

| Question                         | Decision                                                                                                                                       |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Can the email be changed?        | **No, never.** Members are identified by email across every group, so it is display-only. The database also rejects changes to it.            |
| Where is the name stored?        | `profiles.name`, the same column group member lists already read. No new column.                                                              |
| How is the current password checked? | By signing in again with it (`signInWithPassword`) before calling `updateUser`. Wrong password = "Current password is incorrect".          |
| Password rules                   | 6–72 characters, the same minimum as Register (72 is the bcrypt limit Supabase uses). Must differ from the current one. Must be typed twice.  |
| Other devices after a password change | Signed out (`signOut({ scope: 'others' })`). This device stays signed in.                                                                |
| Photo file types                 | JPEG, PNG, WebP. Max 2 MB. No GIF, SVG or HEIC.                                                                                                |
| Where photos are stored          | Supabase Storage, public bucket `avatars`, at `<userId>/<random uuid>.<ext>`. The path is saved in a new column `profiles.avatar_path`.       |
| Cropping / resizing              | None. The image is shown in a circle with `object-cover`, so any shape works.                                                                 |
| Fallback with no photo           | `public/default-avatar.png` (a plain head-and-shoulders outline), served at `/default-avatar.png`, in the same circle. Other members' avatars keep their initials. |
| Who sees the photo               | The user themself (Profile page, navbar), and every member of their groups in the Group Detail **Members** list (added 2026-12-14 on request). Members without a photo, pending ones included, show the default picture there. Other avatars (Dashboard cards, balances, Group Settings, expense details) keep initials. |

## Goals and non-goals

**Goals**

- Show the user their name, email, join date and photo in one place.
- Let them change their name, password and photo, each saved separately.
- Keep the navbar in step with the name and photo without a page reload.

**Non-goals (this version)**

- Changing the email, deleting the account, or password reset by email ("forgot password").
- Photos in expense cards, balances, Dashboard cards, Group Settings or exports. (The Group Detail Members list does show them: `GROUP_FIELDS` reads `profiles(name, avatar_path)`, `toGroup` gives each member `avatarUrl`, and `exportGroups` strips it so the Move groups file is unchanged.)
- Cropping, rotating or resizing photos in the browser.
- Warning about unsaved changes when leaving the page.
- Updating the navbar in *other* open tabs straight away (they catch up on reload or on the next token refresh, when `onAuthStateChange` re-reads the profile).

## Data

### Database (Supabase migration)

One migration, applied through the Supabase MCP server:

1. **Column:** `alter table public.profiles add column avatar_path text null`. `null` means no photo.
2. **Privileges:** `authenticated` may update only `name` and `avatar_path`:
   - `revoke update on public.profiles from authenticated;`
   - `grant update (name, avatar_path) on public.profiles to authenticated;`
   - Keep `revoke all on public.profiles from anon`.
3. **RLS:** an update policy for the user's own row only (create it if there isn't one; check first):
   `create policy "profiles: update own" on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());`
4. **Guard trigger** `private.guard_profile_update`, `before update on public.profiles`, `security definer`, `set search_path = ''`. It raises an exception (with the hint in brackets) when:
   - `new.id`, `new.email` or `new.created_at` differs from `old` (`profile_readonly`). This is the database-level guarantee that the email can't change, even if column grants are later loosened.
   - the name changed and `btrim(new.name)` is empty or longer than 50 characters (`profile_name_invalid`). It does **not** reject existing over-long names that aren't being changed.
   - `new.avatar_path` is not null and doesn't start with `new.id::text || '/'` (`avatar_path_invalid`), so nobody can point their profile at someone else's file.
   - It also sets `new.name = btrim(new.name)`.
5. **Storage bucket** `avatars`:
   - `public = true` (read by URL, no signed URLs), `file_size_limit = 2097152` (2 MB), `allowed_mime_types = '{image/jpeg,image/png,image/webp}'`.
   - Policies on `storage.objects` for `bucket_id = 'avatars'`, all `to authenticated`: `insert` and `delete` only where `(storage.foldername(name))[1] = auth.uid()::text`. A `select` policy limited to the same own-folder rule, because Storage's `remove()` must be able to select the rows it deletes (added while building). No `update` policy (every upload is a new file). Public URLs need no `select` policy; don't add a broad one, or anyone could list every user's files.

No change to how other tables read `profiles`. Group members still get `name` through `group_members → profiles(name)`, so a renamed user shows the new name everywhere on the next load.

### `src/data/storage.js`

- `toUser(row)` adds `avatarUrl`: `row.avatar_path ? supabase.storage.from('avatars').getPublicUrl(row.avatar_path).data.publicUrl : null`.
- The `profiles` selects in `getUserById` and `findUserByEmail` add `avatar_path`.
- `syncAuthUser`'s fallback object (no profile row) adds `avatarUrl: null`.
- **`updateProfileName(userId, name)`**: trims; throws `Error('Please enter your name')` if empty, `Error('Name must be 50 characters or fewer')` if longer. Updates `profiles.name`, selects the row back, returns `toUser(row)`.
- **`uploadAvatar(userId, file)`**:
  1. Validate before uploading: type in `AVATAR_TYPES` (`image/jpeg` → `jpg`, `image/png` → `png`, `image/webp` → `webp`), else throw with `code = 'avatar_type'`; `file.size <= AVATAR_MAX_BYTES` (2 MB), else throw with `code = 'avatar_size'`. Export both constants for the page.
  2. Read the current `avatar_path`.
  3. Upload to `` `${userId}/${crypto.randomUUID()}.${ext}` `` with `contentType: file.type`, `upsert: false`, `cacheControl: '31536000'` (safe because every upload has a new name).
  4. Update `profiles.avatar_path` to the new path. If this fails, delete the file just uploaded, then rethrow.
  5. If there was an old path, delete that file. Ignore errors here (a stray file is harmless).
  6. Return the updated user (`toUser`).
- **`removeAvatar(userId)`**: read the current path, set `avatar_path = null`, then delete the old file (ignore delete errors). Return the updated user.
- All three keep the module's `async` + `check()` contract.

### `src/context/AuthContext.jsx`

New values on `useAuth()`. Pages never call Supabase Auth themselves.

- **`updateName(name)`**: `const updated = await storage.updateProfileName(user.id, name)`, then `setUser(updated)`. Also call `supabase.auth.updateUser({ data: { name: updated.name } })` without awaiting failure (best effort), so the metadata fallback in `syncAuthUser` agrees. Returns `updated`.
- **`updatePhoto(file)`** / **`removePhoto()`**: call `storage.uploadAvatar` / `storage.removeAvatar`, then `setUser(updated)`.
- **`changePassword(current, next)`**:
  1. `signInWithPassword({ email: user.email, password: current })`. On `invalid_credentials`, throw an error with `field = 'current'` and message "Current password is incorrect". (Re-signing in also gives a fresh session, which Supabase's "secure password change" setting needs if it is ever turned on.)
  2. `supabase.auth.updateUser({ password: next })`. Map errors: `same_password` → `field = 'next'`, "Your new password must be different from your current one"; `weak_password` → `field = 'next'`, "This password is too easy to guess. Choose another"; rate limits → the existing `friendlyError` message, no field; anything else → `friendlyError`, no field.
  3. `await supabase.auth.signOut({ scope: 'others' })`. If this fails, still report success (the password did change).
- The `onAuthStateChange` handler's "same user" check compares `id`, `name` **and `avatarUrl`**, so a re-read with a new photo isn't swallowed.

## The page: `src/pages/Profile.jsx`

- Route `/profile` inside `RequireAuth` + `AppLayout` in `App.jsx`.
- `useDocumentTitle('Profile')` at the top, before any early return.
- Data comes from `useAuth().user` (`{ id, name, email, createdAt, avatarUrl }`); there's no `useAsyncData` load. Show the page content only once `user` is set (it always is inside `RequireAuth`).
- Heading: `h1` "Your profile", then the three cards below. Each card saves on its own; one card's error never clears another's.

### Card 1 — Photo

- The current photo, 112px circle (`h-28 w-28 rounded-full object-cover`, border `border-line`). If `avatarUrl` is null, or the image fails to load (`onError`), show `/default-avatar.png` in the same circle (`bg-surface`, `object-cover`). The file is 128×100, so `object-cover` trims a little from each side; the figure stays centred.
- `alt` is empty and the image `aria-hidden`, because the user's name is right next to it.
- **"Upload photo"** (`btn-secondary`; reads "Change photo" when a photo is set): a visually hidden `<input type="file" accept="image/jpeg,image/png,image/webp">` behind a `<label>` styled as the button, so it works with keyboard and screen readers.
- Choosing a file uploads it straight away (no separate Save). While uploading, the button reads "Uploading…" and is disabled, and the circle shows a local preview (`URL.createObjectURL`, revoked afterwards) at 50% opacity.
- **"Remove photo"** (`btn-secondary`, text in `text-danger`): shown only when a photo is set. Removes straight away, no confirm (easy to undo by uploading again).
- Hint under the buttons, `text-xs text-ink-3`: "JPG, PNG or WebP, up to 2 MB."
- Status line (`aria-live="polite"`, `text-sm`): "Photo updated" / "Photo removed" in `text-ink-3`, or the error in `text-danger`. The input's value is reset after each attempt so choosing the same file again re-triggers it.

### Card 2 — Details

Three rows, each with a `.label`:

1. **Name** — an editable form, laid out like `RenameForm` in `GroupSettings.jsx`:
   - `input#profile-name`, `autoComplete="name"`, `maxLength={50}`, pre-filled with `user.name`.
   - **"Save name"** (`btn-primary`), disabled while saving, while the trimmed value is empty, or while it equals the current name.
   - Enter submits. On success: the input shows the trimmed name, the status line says "Saved", and the navbar already shows the new name (see below). Typing again clears "Saved".
   - If the saved name is longer than 50 (an old account), the input shows it as is; it can't be saved again until shortened, and the error says so on submit.
2. **Email** — plain text (`text-ink`), **not** an input, followed by `text-xs text-ink-3` "Your email can't be changed." A disabled input is avoided on purpose: it suggests the field could become editable and is skipped by some screen readers.
3. **Joined** — plain text, `createdAt` formatted in the user's local time zone with `toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })`, e.g. "12 December 2026". If `createdAt` is missing (fallback user with no profile row), show "—".

### Card 3 — Password

A form with three `type="password"` inputs, each with a visible label:

| Field                | id                      | autoComplete        |
| -------------------- | ----------------------- | ------------------- |
| Current password     | `current-password`      | `current-password`  |
| New password         | `new-password`          | `new-password`      |
| Confirm new password | `confirm-password`      | `new-password`      |

- Hint under New password, `text-xs text-ink-3`: "At least 6 characters."
- **"Change password"** (`btn-primary`), disabled while saving or while any field is empty.
- Passwords are **not** trimmed. Spaces count as characters.
- On submit, check in this order and stop at the first failure (client-side, no request):
  1. New password shorter than 6 → "Password must be at least 6 characters" (on New).
  2. New password longer than 72 → "Password must be 72 characters or fewer" (on New).
  3. New equals Current → "Your new password must be different from your current one" (on New).
  4. Confirm doesn't equal New → "Passwords don't match" (on Confirm).
- Then `changePassword(current, next)`. Server errors go on the field named by `err.field`, or in the form status line if there's none.
- On success: clear all three fields, show "Password changed. You've been signed out on other devices." in the status line, and keep the user on the page, signed in.
- On a "Current password is incorrect" error, clear only the Current field and move focus to it.

## Error states

Every field error: the input gets `aria-invalid="true"` and `border-danger`, its message is in a `text-sm text-danger` line under it linked with `aria-describedby`, and the first invalid field is focused on submit. Errors clear when that field is edited.

| Field / action   | Trigger                                      | Message                                                              | Where shown            |
| ---------------- | -------------------------------------------- | -------------------------------------------------------------------- | ---------------------- |
| Name             | Empty after trimming                         | Please enter your name                                               | Under Name             |
| Name             | Over 50 characters                           | Name must be 50 characters or fewer                                  | Under Name             |
| Name             | Network / server error                       | Couldn't save your name. Please try again.                           | Under Name             |
| Current password | Empty                                        | (button disabled, no message)                                        | —                      |
| Current password | Wrong                                        | Current password is incorrect                                        | Under Current          |
| New password     | Under 6 characters                           | Password must be at least 6 characters                               | Under New              |
| New password     | Over 72 characters                           | Password must be 72 characters or fewer                              | Under New              |
| New password     | Same as current (client or `same_password`)  | Your new password must be different from your current one            | Under New              |
| New password     | `weak_password` from Supabase                | This password is too easy to guess. Choose another                   | Under New              |
| Confirm password | Doesn't match New                            | Passwords don't match                                                | Under Confirm          |
| Password form    | Rate limited                                 | Too many attempts, please wait a moment and try again                | Form status line       |
| Password form    | Other server / network error                 | Something went wrong, please try again (or Supabase's message)       | Form status line       |
| Photo            | Wrong type (`avatar_type`)                   | Please choose a JPG, PNG or WebP image                               | Photo status line      |
| Photo            | Over 2 MB (`avatar_size`)                    | That image is over 2 MB. Please choose a smaller one                 | Photo status line      |
| Photo            | Upload or save failed                        | Couldn't upload your photo. Please try again.                        | Photo status line      |
| Photo            | Remove failed                                | Couldn't remove your photo. Please try again.                        | Photo status line      |
| Photo            | Saved image URL fails to load                | No message; falls back to the default picture                        | —                      |

On any photo error the previous photo (or the default picture) is shown again, not the failed preview.

## Navbar (`src/components/AppLayout.jsx`)

> **Superseded 2026-12-14:** the navbar was redesigned around an account menu (`src/components/AccountMenu.jsx`): avatar + name + chevron opening Profile, Reports and Sign out; Move groups was removed from navigation. See `CLAUDE.md` (Routing) and `DESIGN.md` (Navigation). The text below describes the original profile link and is kept for history; the "How it updates" point still holds.

- Replace the plain `<span>{user?.name}</span>` with a `NavLink to="/profile"` holding:
  - `Avatar` at 28px (`h-7 w-7 text-xs`), showing the photo when `user.avatarUrl` is set, else `/default-avatar.png` (see the `Avatar` change below).
  - The name, `hidden truncate sm:inline`, `max-w-40`, as today.
- Accessible name: `aria-label="Your profile"` is **not** used above `sm`, where the visible name is the label; below `sm` add `<span className="sr-only sm:hidden">Your profile</span>` instead so the icon-only link still has a name.
- Active state (on `/profile`): name in `text-primary font-medium` as `navLinkClass` does, and a 2px `primary` ring round the avatar.
- Order (left to right): Reports, Move groups (hidden below `sm`), profile link, Sign out. It must still fit a 375px phone: logo + Reports + 28px avatar + icon-only Sign out.
- **How it updates:** the navbar reads `user` from `useAuth()`. `updateName`, `updatePhoto` and `removePhoto` call `setUser` with the new user object, so the navbar re-renders with the new name/photo in the same render as the "Saved" message. No reload, no event bus.

### `Avatar` component change

`Avatar({ name, email, src, fallbackSrc, className })`: when `src` is set, render `<img src={src} alt="" aria-hidden className="avatar object-cover …">`. If `src` is missing or fires `onError` (keep a `failed` state, reset when `src` changes), render `fallbackSrc` as the same kind of `<img>` when given, else the initials span as today. The navbar and Profile page pass `fallbackSrc={DEFAULT_AVATAR}`, where `DEFAULT_AVATAR = '/default-avatar.png'` is exported from `Avatar.jsx` so the path is written once. Existing callers pass neither and keep their initials.

## Layout

The page uses the normal `max-w-6xl` main column.

**Desktop (`md` and up, ≥768px)**

```
Your profile
┌──────────────┐  ┌──────────────────────────────────────────┐
│   ( photo )  │  │ Name                                     │
│              │  │ [ Alex Morgan            ] [Save name]   │
│ [Change photo]│  │ Email   alex@example.com                 │
│ [Remove photo]│  │         Your email can't be changed.     │
│ JPG, PNG…2 MB│  │ Joined  12 December 2026                 │
└──────────────┘  └──────────────────────────────────────────┘
                  ┌──────────────────────────────────────────┐
                  │ Password                                 │
                  │ Current [            ]                   │
                  │ New     [            ]  Confirm [      ] │
                  │                       [Change password]  │
                  └──────────────────────────────────────────┘
```

- Grid `md:grid-cols-[260px_minmax(0,1fr)]`, `gap-6`. Left column: the Photo card, content centred. Right column: Details card above Password card, `max-w-2xl`.
- In the Password card, New and Confirm sit side by side from `lg` (`lg:grid-cols-2`); Current is full width above them, capped at the same width as one of them.
- Email and Joined are label/value rows (`grid-cols-[6rem_minmax(0,1fr)]`); the email value is `truncate` with a `title` holding the full address.
- At 1280×610 (the user's browser at 150% zoom) the photo and details cards should be visible without scrolling; the password card may need a short scroll.

**Mobile (below `md`)**

- One column, `grid-cols-[minmax(0,1fr)]` (not the implicit `auto` column, or the truncated email widens the page at 375px). Order in the DOM, and so on screen and for keyboard: Photo, Details, Password.
- Photo card: photo 96px, centred, with the buttons stacked full width under it.
- Name: input full width, Save name full width below it (`flex-col`, as `RenameForm` does below `sm`).
- Email and Joined: label above value instead of side by side.
- Password: all three fields full width, one per row; Change password full width.
- Cards use the same `px-5 py-5 sm:px-8 sm:py-7` padding as Group Settings.

## Edge cases

| Case                                                | Behaviour                                                                                                     |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Name with leading/trailing spaces                   | Trimmed before saving (client, storage and trigger).                                                          |
| Name unchanged except spaces                        | Save button disabled (trimmed value equals current).                                                          |
| Renaming                                            | The new name shows in every group, balance and CSV export for all members on their next load.                |
| Two tabs open, rename in one                        | The other tab's navbar updates on reload or token refresh. Accepted (non-goal).                               |
| Uploading the same file twice                       | Works (input value is reset); it gets a new path, and the old file is deleted.                               |
| File renamed to `.jpg` but really something else    | `file.type` comes from the browser and the bucket checks the MIME type; if it slips through and won't render, `onError` shows the default picture. |
| Upload succeeds but saving the path fails           | The new file is deleted; the old photo stays.                                                                |
| Old file delete fails                               | Ignored; an orphan file is harmless.                                                                          |
| Password change while "secure password change" is on | Works, because step 1 signs in fresh.                                                                        |
| `signOut({ scope: 'others' })` fails                | Success message still shown; the password did change.                                                        |
| A user calls the API to change their email          | Rejected by the column grant and the trigger.                                                                |
| A user sets `avatar_path` to another user's file     | Rejected by the trigger.                                                                                     |
| A user uploads into another user's folder           | Rejected by the storage insert policy.                                                                       |

## Files (when built)

- Migration: `profiles.avatar_path`, column grants, update policy, `private.guard_profile_update`, `avatars` bucket and its storage policies.
- `src/data/storage.js`: `toUser`, profile selects, `syncAuthUser` fallback, `updateProfileName`, `uploadAvatar`, `removeAvatar`, `AVATAR_TYPES`, `AVATAR_MAX_BYTES`.
- `src/context/AuthContext.jsx`: `updateName`, `updatePhoto`, `removePhoto`, `changePassword`; same-user check includes `avatarUrl`.
- `src/components/Avatar.jsx`: optional `src` and `fallbackSrc`, `DEFAULT_AVATAR`.
- `public/default-avatar.png`: the default picture (already added).
- `src/components/AppLayout.jsx`: profile link.
- `src/pages/Profile.jsx`: new. `src/App.jsx`: the route.
- `CLAUDE.md`: the route list, the page title, the `useAuth()` values, `profiles.avatar_path` and the `avatars` bucket, and the profile guard trigger.

## Acceptance checks

- `/profile` signed out redirects to sign in; signed in shows name, email, join date and the default picture (no photo yet). Tab title is "Profile | Splitmate".
- The email is not editable anywhere on the page, and `update profiles set email = …` through the API fails.
- Saving a new name shows "Saved" and the navbar name changes at once. A group's member list shows the new name after reload.
- Empty and 51-character names are rejected with the messages above.
- Changing the password with a wrong current password shows "Current password is incorrect" on that field. With the right one it succeeds, and signing out and back in works with the new password only. Another signed-in browser is signed out.
- `12345`, a 73-character password, a new password equal to the current one, and a mismatched confirm are each rejected with their message, without a request.
- Uploading a 1 MB PNG shows it on the page and in the navbar. A 3 MB JPEG and a GIF are rejected. Remove photo brings the default picture back, and the file is gone from the bucket.
- The page looks right and doesn't overflow at 375px, and fits as described at 1280×610. The navbar still fits at 375px.
- `npm run build` passes.

## Open questions

- None.
