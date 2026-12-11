# Skills log

Explanations of how things work, collected while building projects in `aiclaude/`.

---

## How .gitignore works

_2026-11-19 · splitmate · splitmate/.gitignore_

**Analogy**

`.gitignore` is a "do not pack" list stuck to the moving boxes. When the movers (Git) pack up the house, they skip anything on the list. But it only stops things from being packed. If something is already in a box, adding it to the list doesn't take it back out. And if you hand the movers an item and insist ("pack this anyway"), they'll pack it.

**Diagram**

```
 your folder (working tree)
 ├── src/App.jsx            ── git add ──▶ staged ── commit ──▶ local repo ── push ──▶ GitHub
 ├── package.json           ── git add ──▶ staged ── commit ──▶ local repo ── push ──▶ GitHub
 ├── node_modules/   ✗  matched by .gitignore → git add skips it (stays only on your PC)
 └── .claude/bash-history.log  ✗  same

 Ways around the list:
   git add -f <file>       → forces an ignored file in
   file committed BEFORE   → still tracked; .gitignore has no effect on it
   GitHub web "Upload"     → doesn't use your .gitignore at all
```

**Walkthrough**

1. `.gitignore` holds patterns, one per line (`node_modules`, `*.local`, `.claude/bash-history.log`).
2. When Git looks for new files (`git status`, `git add .`, `git add -A`), it skips any **untracked** file that matches a pattern. It won't list the file and won't stage it.
3. Nothing ignored gets staged, so nothing ignored gets committed, so `git push` never sends it to GitHub. Pushing only sends commits.
4. Any tool that uses Git follows the same rules: Git commands in Bash or PowerShell, VS Code, GitHub Desktop. It depends on Git, not on the shell.
5. `.gitignore` itself is normally committed, so everyone who clones the repo ignores the same files.

**Gotcha**

`.gitignore` only affects files Git isn't tracking yet. If a file was committed before it was added to `.gitignore`, Git keeps tracking it and keeps pushing its changes. To stop that, run `git rm --cached <file>`, which untracks it but leaves your copy on disk, then commit. Any copy already pushed stays in the repo's history on GitHub. If it held a secret, treat the secret as exposed and change it.

---

## How pasting images into a terminal works

_2026-11-23 · splitmate · (Claude Code CLI, no source file)_

**Analogy**

A terminal is like a telephone line between you and the program. It carries words fine, but you can't hold a photo up to the receiver. To get a photo across, the program on the other end has to fetch it from the clipboard (the shared "noticeboard" on your PC) itself. Ctrl + V asks the phone line to carry it, which fails. Alt + V tells Claude Code to go and fetch it.

**Diagram**

```
 Win+Shift+S ──▶ Windows clipboard  (holds: image)
                       │
   Ctrl+V              │                Alt+V
     │                 │                  │
     ▼                 │                  ▼
 terminal app ── reads text only ──▶   Claude Code ── asks Windows for the
 (Windows Terminal,    │  → nothing       clipboard image ──▶ [Image #1]
  VS Code, Git Bash)   │    to send
                       │
 Breaks when:  terminal grabs Alt+V first · clipboard holds a file, not an image ·
               Claude Code runs in WSL/SSH (can't see the Windows clipboard)
```

**Walkthrough**

1. Win + Shift + S puts the snip on the Windows clipboard as image data.
2. A terminal only sends keystrokes and text to the program inside it. On Ctrl + V it pastes the clipboard's text, and if there isn't any, it pastes nothing.
3. On Windows, Claude Code listens for Alt + V. When it gets the key, it reads the clipboard directly, saves the image, and puts `[Image #1]` in the prompt.
4. That only works if the keypress actually reaches Claude Code and the clipboard really holds an image.

**Gotcha**

If you copy an image file in File Explorer (Ctrl + C on the file), the clipboard holds a reference to the file, not the image itself, so image paste finds nothing. Copy the picture (snip it, or open it and copy), or drag the file into the terminal to paste its path.

---

## Why new group members show as "pending" before the group is saved

_2026-11-26 · splitmate · splitmate/src/data/storage.js (findUserByEmail) + resolve_group_member trigger_

**Analogy**

It's like a building receptionist who will only look up residents you already know. Ask about a stranger and they say "no one by that name here", even if that person lives on the 5th floor. But when you actually post a letter, the post room (which can see the whole directory) delivers it to the right flat anyway.

**Diagram**

```
 Create group form                         Supabase
 ─────────────────                         ────────
 type eva@test.com ── findUserByEmail ──▶ profiles (RLS: only you + people
                                            you already share a group with)
                   ◀── no row ──────────  → form shows "pending"

 click Create ───── insert group_members ─▶ trigger resolve_group_member
                                            (SECURITY DEFINER, sees all profiles)
                                            → finds eva → user_id set, status 'active'
```

**Walkthrough**

1. As you add an email, `CreateGroup.jsx` calls `findUserByEmail` to show a preview badge.
2. That query runs as the signed-in user, so Row Level Security on `profiles` only returns yourself and people you already share a group with. This stops any user from checking which emails have accounts.
3. A brand-new account shares no groups, so every other email comes back empty and is shown as "pending".
4. On Create, each member row is inserted into `group_members`. The `resolve_group_member` trigger runs with elevated rights, looks the email up in all profiles, and sets `user_id` and `status = 'active'` if the account exists.
5. So the saved group is correct; only the preview badge was wrong.

**Gotcha**

The badge on the form is a guess limited by what you're allowed to see, not the truth. Making it accurate means letting any signed-in user ask "is this email registered?", which leaks who has an account (account enumeration). That's a deliberate trade-off, not a simple bug fix.
