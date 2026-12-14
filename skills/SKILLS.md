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

---

## Where git history lives (and why a worktree folder is safe to delete)

_2026-12-14 · splitmate · splitmate/.claude/worktrees/lucid-hodgkin-334624_

**Analogy**

The history is a library's archive in the basement (the hidden `.git` folder). Your `splitmate` folder is one reading desk upstairs with the current edition laid out on it. A worktree is a second reading desk in another room, borrowing from the same archive. Clearing away the second desk doesn't touch the archive. Every edition is still in the basement.

**Diagram**

```
 C:\Users\Temp\aiclaude\
 ├── .git\                 ◀── THE history: every commit, every branch
 │                              (also copied to GitHub when you push)
 ├── splitmate\            ◀── desk 1: main checkout, on branch main
 └── splitmate\.claude\worktrees\lucid-hodgkin-334624\
                            ◀── desk 2: a worktree, borrows from .git above
                                (only has a small .git FILE pointing back)

 delete desk 2  →  .git\ untouched  →  all commits still in `git log`
 delete a branch →  only the NAME goes; merged commits stay in main
```

**Walkthrough**

1. Every commit lives in `aiclaude\.git`, plus GitHub once it's pushed. Folders of files are only _views_ of one commit.
2. A worktree is a second view, so two sessions can work on different branches at once without disturbing each other. It shares the same `.git`.
3. Merging a branch into `main` puts its commits into `main`'s history. `git log` on main shows them, with the merge commit tying them together.
4. A branch is just a name tag pointing at a commit. Once merged, deleting the tag loses nothing: the commits are reachable from `main`.
5. So the worktree folder can be deleted (`git worktree remove <path>`, or archiving the session in the Claude app). Only files that were never committed are lost, such as logs, a copied `.env` or a `launch.json`.

**Gotcha**

Don't delete a worktree folder by hand while it has uncommitted or unpushed work; that work exists nowhere else. And deleting the folder with Explorer instead of `git worktree remove` leaves a stale entry behind; `git worktree prune` cleans it up.

---

## What a GitHub pull request shows (and what it doesn't)

_2026-12-14 · aiclaude · GitHub PR #3 (Profile page, member photos and account menu)_

**Analogy**

A pull request is like handing in a marked-up copy of a document with a cover note. The marked-up copy, showing what was crossed out and what was added, is produced for you automatically. The cover note explaining _why_ you made the changes is something a person (or Claude) has to write.

**Diagram**

```
 branch: claude/lucid-hodgkin-334624        branch: main
        │                                        │
        └────────── Pull Request #3 ─────────────┘
                         │
   ┌─────────────────────┼─────────────────────────────┐
   │ AUTOMATIC           │                             │ WRITTEN BY SOMEONE
   │ • Files changed: red/green diff, line by line     │ • Title + description
   │ • Commits list                                    │ • Review comments
   │ • +/- line counts per file                        │ • AI review summaries
   │ • Checks (CI), merge conflicts                    │   (only if an app such as
   │                                                   │    Claude or Copilot is set up)
   └───────────────────────────────────────────────────┘
                         │  merge
                         ▼
        PR page stays forever as the record of that change
```

**Walkthrough**

1. You push a branch and open a PR asking to merge it into `main`.
2. GitHub compares the two branches and builds the **Files changed** tab: every changed line, red for removed and green for added. Nobody writes this; it's computed.
3. The **Commits** tab lists each commit with its message, and **Checks** shows any automated tests.
4. The **Conversation** tab holds the description. GitHub doesn't write it: the author does. When Claude opens a PR it writes a summary there.
5. Reviewers can comment on individual lines. An AI reviewer adds a written review only if one is installed on the repo.
6. After merging, the PR page stays as a permanent record, linked from the merge commit. From the terminal: `gh pr view 3` for the description, `gh pr diff 3` for the changes.
7. Your own comments go on the same PR page, no matter who opened it (Claude, the terminal or the website). It's one shared page. On the website: type in the box at the bottom of **Conversation** for a general note, or hover over a line in **Files changed** and click the blue **+** to comment on that line. From the terminal: `gh pr comment 3 --body "..."` for a general note, `gh pr review 3 --comment --body "..."` (or `--approve` / `--request-changes`) for a review, and `gh pr edit 3 --body "..."` to rewrite the description. `gh` can't comment on individual lines; use the website for that. Merged PRs still accept comments.

**Gotcha**

The diff says _what_ changed, never _why_. A PR with an empty description is just a wall of red and green. Also, pushing straight to `main` (as with the skills log commit) creates no PR at all: there is only the commit and its diff, with no page to discuss or review it.

---

## Why saved answers lose their terminal colours (and which formats keep colour)

_2026-12-14 · aiclaude · splitmate/zfolder/commenting_on_pull_requests.md_

**Analogy**

Markdown is sheet music: it says "loud here" (`**bold**`) and "this is code" (backticks), but not which instrument plays it. The terminal is the band that performs it, choosing the actual colours. Saving the Markdown saves the sheet music, not the recording.

**Diagram**

```
 Claude writes Markdown ──▶ Claude Code renders it ──▶ ANSI colour codes ──▶ terminal theme
   **bold**, `code`          (decides: code = colour X,    \e[1m ... \e[0m     picks the real
                              headings = bold, ...)                            RGB colours

 Save as .md    → keeps the structure only; each viewer picks its own colours
 Save as .html  → colours fixed with CSS; opens the same in any browser   ◀ best fit
 Save as .ans   → raw ANSI codes; colours only when `cat`-ed in a terminal
 .pdf / .docx   → fixed colours, but harder to edit or produce
```

**Walkthrough**

1. Claude's answer is plain Markdown text. It contains no colour information at all.
2. Claude Code turns the Markdown into ANSI escape codes ("bold on", "colour 6") as it prints.
3. The terminal maps those codes to real colours using its theme. The same answer looks different in another theme or terminal.
4. So no file can capture "the colours" except by fixing specific ones. HTML with CSS does this best: set a dark background, monospace font and a colour per element (headings, code, bold).
5. Viewers of the `.md` file (VS Code preview, GitHub) apply their own styling, which is why it looks different there.

**Gotcha**

Raw ANSI codes saved to a file look like gibberish (`[1m`, `[36m`) in Notepad or VS Code. They only show colour when printed back in a terminal. And "the same colours" can only be approximated: they come from your terminal theme, not from Claude.
