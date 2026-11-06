---
name: workspaces-mr
description:
  Use when asked to cut, implement, finish or review one of the Workspaces
  MRs ("MR 2" to "MR 8", "MR 3b", "MR 7a") from
  https://git.drupalcode.org/project/canvas/-/work_items/3592187, when one of
  them has merged and its fixes must be cherry-picked onto the reference
  branch, or any work on the `1.x-workspaces` feature branch that moves code
  from the Workspaces reference branch into it.
---

<!--
  HUMANS: before deleting this skill (when `1.x-workspaces` merges into
  `1.x`), search the whole repository for todos addressed to a Workspaces MR:

      grep -rn "@todo Workspaces MR" --exclude-dir=node_modules --exclude-dir=vendor .

  Every hit is work a MR promised to a later MR (format in "Todos between
  MRs" below). There must be none left by the time the series is complete:
  if the search finds any, they still need doing before this file goes.
-->

<!-- cspell:disable -->

# Landing a Workspaces MR on `1.x-workspaces`

The Workspaces integration already exists as one finished branch. It lands on
the `1.x-workspaces` feature branch as a series of small merge requests, one
concern each, in a fixed order. Your job for "MR N" is to copy that concern
out of the reference branch, make it a coherent reviewable unit, verify it,
and open the MR. The plan is the issue; this skill is the mechanics, from the first checkout
to a green-as-expected MR pipeline.

MR 2 to MR 8 copy from the reference branch and stay as close to it as they
can: each fixes only small things (see "Small fixes and major problems"), so
no MR drifts from the reference the later MRs are cut from. A major problem
found while landing or reviewing one of them is not fixed in that MR. It
becomes a follow-up MR, numbered 9 onward: an ordinary MR against
`1.x-workspaces`, made without this skill, that lands after MR 8 and before
the feature branch merges into `1.x`.

This skill exists only on `1.x-workspaces`. It is removed when the feature
branch merges into `1.x`, and only once no `@todo Workspaces MR` comment is
left in the repository (see "Todos between MRs").

## Where things are

| What | Where |
|---|---|
| The plan: MR order, per-MR file lists, "partial" files, reviewer checks, open items | https://git.drupalcode.org/project/canvas/-/work_items/3592187 (`glab issue view 3592187 -R project/canvas` prints its Markdown) |
| Feature branch every MR targets | `origin/1.x-workspaces` on `project/canvas` |
| Reference branch the files come from | `3592187-optional-wsc` on the issue fork `git@git.drupal.org:issue/canvas-3592187.git`, MR !1845 (never merged). Frozen: the only commits it takes are cherry-picks of small fixes from merged MRs (see "Small fixes and major problems") |
| Design to read before MR 3 onward | `docs/adr/0022-stage-canvas-drafts-in-workspaces-the-workspace-is-the-unit-of-publish.md` and [the Workspaces auto-save diagram](../../../docs/diagrams/workspace-autosave.md) in `docs/diagrams/`, both on the reference branch |
| Pre-strip reference (Phase 2 `workspace_config` and Phase 3 `canvas_workflows` only) | tag `workspaces-full-reference` on the issue fork. Do not copy from it for MR 1 to MR 8. |

Add the fork once: `git remote add canvas-3592187 git@git.drupal.org:issue/canvas-3592187.git`.

## 1. Set up

1. `git fetch origin 1.x-workspaces && git fetch canvas-3592187 3592187-optional-wsc`.
2. Confirm the previous MR has merged into `1.x-workspaces` (the checklist on the
   issue). MRs are cut in order; if the previous one is open, stop and say so.
3. Confirm the reference branch has the fixes of every merged MR. A human
   merges a MR, usually after the session that wrote it has ended, so nothing
   prompts the cherry-picks in section 8: check them here. For each merged
   MR on the issue's checklist, read "Cherry-pick to the reference" in its
   description. Every full SHA listed there must be named by a commit on the
   reference:
   `git log --oneline --grep=<full-sha> canvas-3592187/3592187-optional-wsc`
   prints that commit, and nothing when the fix is missing. If a fix is
   missing, or a merged MR's list has an entry without a SHA, stop and say
   so: section 8 must be done for that MR before this one is cut. Otherwise
   a file this MR copies from the reference overwrites the fix on
   `1.x-workspaces`.
4. Find the GitLab **task** for MR N. Each MR is a child task of the meta
   issue, and its link sits in the MR's own section of the meta issue
   description, so read the section for the task's number. If the section
   has no task yet, create it: `glab api --method POST
   "projects/project%2Fcanvas/issues" -f "issue_type=task"`, titled
   `Workspaces MR N: <purpose>`, with the section's text (from the raw
   description, `glab api "projects/project%2Fcanvas/issues/3592187" | jq -r
   .description`) as its description, passed with `-F "description=@file"`.
   The API cannot make it a child of the meta issue, so then ask a human to
   add it as a child item of #3592187 in the GitLab UI and link it from the
   MR's section. Carry on with the branch while they do; check it is a child
   before opening the MR.
5. `git checkout -b <task-nid>-ws-NN-<slug> origin/1.x-workspaces`, then
   `git branch --unset-upstream`: the new branch tracks
   `origin/1.x-workspaces`, so a bare `git push` would push to the feature
   branch.

## 2. Read before copying

- The MR N section on the issue: purpose, file list, "partial" notes,
  reviewer checks, "known state after this MR".
- "The model each MR builds toward" and "Design points reviewers will ask
  about" on the issue, so you can tell deliberate complexity from leftovers.
- The open items on the issue that name MR N.
- The todos earlier MRs left for MR N on `1.x-workspaces`:
  `grep -rn "@todo Workspaces MR N:" --exclude-dir=node_modules --exclude-dir=vendor .`
  (see "Todos between MRs"). Each is part of MR N's scope.
- For MR 3 and later, ADR 0022 and the diagram.

## 3. Copy the concern out of the reference branch

```bash
git ls-tree --name-only -r canvas-3592187/3592187-optional-wsc -- <path>   # exists?
git checkout canvas-3592187/3592187-optional-wsc -- <paths listed for MR N>
```

Rules:

- **Whole files** listed without a note: take the reference version as is.
  When the file is already on `1.x-workspaces`, first read
  `git diff canvas-3592187/3592187-optional-wsc origin/1.x-workspaces -- <path>`.
  A line that only `1.x-workspaces` has must be 1.x code the reference
  replaces or a `@todo Workspaces MR` stand-in. A line that the review of an
  earlier MR added (`git log origin/1.x-workspaces -- <path>` names the MR)
  is a fix that never reached the reference: do not overwrite it, stop and
  say so ("Set up", step 3).
- **Partial files** (the issue says "partial: … belongs to MR M"): take the
  reference version, then remove the hunks that belong to a later MR. Keep
  what earlier MRs already landed. Read the diff against `origin/1.x-workspaces`
  hunk by hunk; the issue names what to strip.
- **Verify the list.** The per-MR lists predate the final shape of the
  reference, so a path may be gone or renamed. Known removals: everything
  under `modules/canvas_workflows/`, `docs/adr/0023-*`, `openspec/`,
  `docs/workspace-simplification-*.md`, the `WorkspaceConfigOptionalTestTrait`
  (now `tests/src/Traits/WorkspacesSchemaTestTrait.php`), the two
  `AutoSaveConflict*WithoutWorkspaceConfigTest` classes, and the review and
  schedule parts of the publish UI. If a listed path is missing, look for the
  renamed file on the reference, and note the difference in the MR description.
- **Nothing from `workspaces-full-reference`.** `workspace_config` and
  `canvas_workflows` are later phases with their own issues.
- **Do not improve along the way.** Fix only what "Small fixes and major
  problems" below calls small. Everything else is a follow-up task or a
  finding to report (see "When the plan and the code disagree"), not a
  change to make in the MR.

### Small fixes and major problems

MR 2 to MR 8 must stay close to the reference branch, because every later MR
is cut from it. A problem found while landing or reviewing one of them is
handled by its size, never by reworking the MR.

A fix is **small** when all of these hold:

- it is confined to files the MR already owns (listed in its section, or
  carrying only earlier MRs' hunks);
- it changes no public method signature, no service definition and nothing
  the model in ADR 0022 describes;
- nothing a later MR's files depend on changes;
- it cherry-picks cleanly onto the reference branch.

New test coverage is small when the test passes against the code the MR
already contains and this MR or an earlier one owns the behavior it covers.
A test that needs a production change inherits that change's size. A failing
test that documents a gap is not coverage; it is evidence for a follow-up
task.

A small fix goes in the MR as its own commit, and the MR description lists
it under "Cherry-pick to the reference". After the MR merges, the commit is
cherry-picked onto `3592187-optional-wsc` (section 8), so the next MR cut
sees it. A fix that does not cherry-pick cleanly is not small.

A fix that is not small only because of its reach (a namespace rename, a
file move, files a later MR owns) is **minor cleanup** when the MR's
reviewers agree on it in the thread and the edit is mechanical. It gets no
task of its own: add a checklist item (thread, files, exact change) to
https://git.drupalcode.org/project/canvas/-/work_items/3592246 (MR 14),
leave a `@todo Workspaces MR 14:` where the change goes, and list it under
"Left for later MRs". Anything that needs discussion is major.

Everything else is **major**, including anything that would move a hunk
forward from a later MR. Do not fix it in the MR:

1. Create a follow-up task, type Task, titled `Workspaces MR <N>: <purpose>`,
   where `<N>` is the next free number after 8 on the meta issue's "Follow-up
   MRs" checklist. Use the same `glab api` call as in "Set up"; the
   description states the problem, the files involved and the MR that found
   it. Ask a human to add it as a child item of #3592187 and to the
   checklist.
2. Leave a todo where the problem lives, in the "Todos between MRs" format,
   with the task's URL.
3. List the task under "Left for later MRs" in the MR description.

A follow-up MR is an ordinary MR against `1.x-workspaces`, made without this
skill: its scope is the task plus every `@todo Workspaces MR N:` addressed
to it, which it deletes. Follow-up MRs, MR 14 included, land after MR 8 and
block the merge into `1.x`. An improvement that is truly optional (the
branch is correct without it) is not a follow-up MR: it is a regular Canvas
issue, noted on the meta issue as out of scope, and it blocks nothing.

## 4. Make it a coherent unit

The feature branch does not have to work as a product at the end of every
MR, but the MR must compile, carry its own tests and docs, and meet the test
bar for its position in the order:

- **MR 1 and MR 2: PHPUnit fully green.** MR 2's reviewer check, "every
  existing test still passes", is a hard gate. If it lands red, every later MR
  inherits a red suite and reviewers cannot tell new breakage from old.
- **MR 3 onward: green except the failures the section names** under "known
  state after this MR" (for example `ApiAutoSaveControllerTest` fails after
  MR 3 until MR 7a replaces per-item publish). Nothing else may fail.
- **The final `1.x-workspaces` → `1.x` MR: fully green**, E2E included. Every
  "fails until MR M" exception must have been closed and every follow-up MR
  merged by then, and `grep -rn "@todo Workspaces MR"` must find nothing.

- Check every copied file compiles against what is on `1.x-workspaces`, not
  against the reference: `php -l`, then `composer run lint` and `npm run lint`.
  A class, service or constant a copied file needs but a later MR introduces
  means the hunk belongs to that later MR, or the dependency must move
  forward. The issue's "straddling tests" note says which to prefer.
- `composer run fix` after PHP edits, `npm run fix` after JS edits.
- Config, services and OpenAPI: `canvas.services.yml`, `canvas.routing.yml`,
  `openapi.yml`, `canvas.install` and `canvas.post_update.php` are shared by
  several MRs. Copy only the entries the section names; strip blank-line churn.
- Docs: when the section lists `docs/` files, land them with the code; when it
  says "collapse the amendment history", the ADR describes the end state only.

### Todos between MRs

When a MR must leave something only a later MR can fix (a PHPStan ignore for
a property nothing reads yet, a nullable argument, a stub), mark it in the
code, on one line, in exactly this form:

```
@todo Workspaces MR <N>: <what to do>. <URL>
```

- `<N>` is the MR as the issue names it (`5`, `3b`, `7a`), the one whose
  section owns the change, the number of a follow-up task (`9` onward)
  created for a major problem, or `14` for minor cleanup (see "Small fixes
  and major problems").
- `<URL>` is https://git.drupalcode.org/project/canvas/-/work_items/3592187
  for MR 2 to MR 8, and the follow-up task's own URL for MR 9 onward.
- No section owns it and it is not a major problem: that is a finding, not a
  todo.
- Never leave a todo for what the current MR can do itself.
- List every todo the MR adds under "Left for later MRs" in the MR description.
- Todos addressed to MR N (found in "Read before copying") are MR N's scope:
  do the work and delete the comment in the same commit. One MR N cannot
  close is a finding; with approval, re-address it instead of leaving it.
- Before asking for review, `grep -rn "@todo Workspaces MR N:"` must find
  nothing for the current MR.

## 5. Verify

- Run the tests the section names, and every test file the MR copies, one
  file at a time: `composer run phpunit -- <file>` runs a single file (several
  paths silently run only the first). On a shared sqlite test database, run one
  PHPUnit process at a time. Never run a full suite.
- UI: `npm run --workspace=@drupal-canvas/ui test -- <spec>` for touched unit
  tests; Cypress and Playwright specs only when the section lists them.
- A test the section says "fails until MR M" may fail; list it under "known
  state" in the MR description. Anything else that fails is yours to fix
  before asking for review (next section).

### Fixing a test that is not expected to fail

1. Diagnose the root cause before touching anything. A failure observed in
   the UI or in a controller test often has a back end cause; find where the
   behavior diverges from `1.x-workspaces`, then from the reference branch.
2. Prefer fixing the copied code over editing the assertion. Usual causes: a
   hunk that belongs to this MR was left in a partial file or stripped from
   one; a service, constant or hook the file needs lands in a later MR; a
   test base on `1.x-workspaces` differs from the reference's.
3. Change an assertion only when the behavior changed on purpose, and say
   which ADR 0022 decision or issue section makes it deliberate in the commit
   body. Never widen an assertion, add a skip, or mark a test incomplete to
   get green.
4. Stop and report it (next section) when the fix would need code from a
   later MR, would change the model the issue describes, or two attempts have
   not fixed it. Such a fix is not small (see "Small fixes and major
   problems"): with approval, record it as a follow-up task and leave a todo.
   Moving a hunk forward from a later MR is a plan change the humans decide.

## When the plan and the code disagree

The issue was written against the reference branch at one point in time, and
the branch has moved since. Expect to find paths that are gone, hunks the
section assigns to the wrong MR, a "known state" that no longer matches, or an
assumption in "The model each MR builds toward" that the code does not bear
out. Treat each as a finding, not as something to quietly work around.

1. **Tell the human first**, as soon as you are sure of the facts: what the
   issue says, what the code does, which MRs it affects, and what you propose.
   Keep a running list; one message per finding is fine while working, a
   single list is better when asking for review.
2. **Propose where it should be recorded** and let the human decide:
   - affects only this MR (a path moved, a hunk stripped or kept, a test
     adjusted for a deliberate behavior change): the MR description, under
     "Deviations from the issue";
   - affects a later MR, the order, or the model (a dependency that must move
     forward, a "fails until MR M" that is wrong, a design point that does not
     hold): a comment on the meta issue, so the next MR's section is corrected
     before it is cut;
   - a major problem in the Workspaces code itself (see "Small fixes and
     major problems"): a follow-up task, MR 9 onward, and a todo;
   - a bug or improvement unrelated to Workspaces, or a truly optional
     improvement: a regular Canvas issue, and a comment on the meta issue
     naming it as out of scope.
3. **Post only after approval**, and in the house style for comments: at most
   180 words, short sentences, facts only, no recommendations, no adjectives.
   The MR description and the meta issue are read by people who did not watch
   you work; say what is, not what you did.
4. **Never change the plan yourself.** Do not reorder MRs, move work between
   them, or edit the issue; propose the edit and let a human make it.

## 6. Push and watch CI

1. Ask before pushing; never push without a human saying so. Then
   `git push canvas-3592187 <branch>` and open the MR as a draft against
   `1.x-workspaces`. Every MR uses this one fork; the `#<task-nid>` in the
   MR title and "Closes <task URL>" in the description link the MR to the
   task. `glab mr create` refuses because the git remotes use
   `git.drupal.org` and the API uses `git.drupalcode.org`, so create it
   through the API: `glab api --method POST
   "projects/issue%2Fcanvas-3592187/merge_requests" -f "source_branch=<branch>"
   -f "target_branch=1.x-workspaces" -F "target_project_id=19391" -f
   "title=Draft: #<task-nid> Workspaces MR N: <purpose>" -F
   "description=@<file>"`.
2. Watch the MR pipeline until it finishes:
   `glab ci status -R project/canvas -b <branch>` or
   `glab api "projects/project%2Fcanvas/merge_requests/<iid>"` for
   `head_pipeline`, then `glab api "projects/project%2Fcanvas/jobs/<id>/trace"`
   for a failed job's log.
3. Compare the failed jobs with two baselines: the latest pipeline on
   `1.x-workspaces` (already red before this MR) and the latest !1845 pipeline
   (red in the end state). A failure in neither is new and is yours.
4. Fix new failures with the loop above, push again after asking, and repeat
   until the only failures left are the baseline ones and the "fails until
   MR M" exceptions. Playwright and Cypress shards that hit the job timeout
   are infrastructure, not branch work; note them, do not chase them.
5. Then mark the MR ready, name the reviewers, and summarize in the MR
   description what CI shows and why each remaining failure is expected.

## 7. Commit conventions and the MR text

- Commits follow `AGENTS.md`: one concern per commit, the `🤖 <intent>` line
  of at most 160 characters, a one-paragraph body, and `Co-authored-by` for
  AI assistance. A MR usually splits as "back end", "tests", "UI", "docs".
- The MR targets **`1.x-workspaces`** (not `1.x`) and is titled
  `Draft: #<task-nid> Workspaces MR N: <purpose>` until CI is as expected,
  so GitLab links it to the task.
- MR description, in this order: what the MR does and why (two or three
  sentences); what it deliberately leaves to later MRs; the reviewer checks
  from the issue as a checklist; the tests run, as a checklist; "known state
  after this MR" and inherited failures with the !1845 pipeline that shows
  them; "Left for later MRs", the `@todo Workspaces MR` comments this MR adds,
  the follow-up tasks it created, and the todos addressed to this MR it
  closes; "Cherry-pick to the reference", the small-fix commits to carry back
  to `3592187-optional-wsc` after the merge; deviations from the issue's
  file list; the AI disclosure per
  https://www.drupal.org/docs/develop/issues/issue-procedures-and-etiquette/policy-on-the-use-of-ai-when-contributing-to-drupal.
- "Cherry-pick to the reference" is a list another person can run without
  reading the MR: one entry per commit, with its full 40-character SHA, in
  the order to apply them, then how you checked that they apply to the
  reference (for example `git cherry-pick -n` in a scratch worktree of it).
  Compile it once, when the MR is final, because an early entry can be
  reverted or superseded. A MR with no fix to carry says "None." A fix that
  cannot be listed as a commit that applies is not small.
- Suggest reviewers from the `By:` lines of the touched files' history.

## 8. After the merge

- Ask a human to close the task and tick MR N on the meta issue checklist;
  the API can edit the task, so with approval you may do both.
- Cherry-pick the commits listed under "Cherry-pick to the reference" onto
  the reference branch: `git checkout -b <slug> canvas-3592187/3592187-optional-wsc`,
  `git cherry-pick -x <sha>...`, run the tests those commits touch, and after a
  human says so, `git push canvas-3592187 <slug>:3592187-optional-wsc`. Do
  this before the next MR is cut; it is the only kind of commit the reference
  branch takes. `-x` records the source SHA in the commit message, which is
  what "Set up", step 3 searches for. A commit made by hand (several commits
  squashed, a hunk carried by hand, a test changed to pass on the reference)
  names every source SHA in full in its message. The squash merge removes
  the MR's commits from `1.x-workspaces`; fetch them with
  `git fetch origin refs/merge-requests/<iid>/head`.
- Nothing prompts this step, because a human merges the MR. When you are
  asked to cut the next MR and it was not done, do it first ("Set up",
  step 3).
- Make sure every finding from "When the plan and the code disagree" that
  touches a later MR has reached the meta issue, so the next MR's section can
  be trusted.
- Cut the next MR from the new `1.x-workspaces` head, never from your MR branch.

## Reviewing a Workspaces MR

Check the MR against its section: nothing from a later MR, nothing left out
that the section lists, partial files stripped as described, the reviewer
checks exercised, inherited failures named, no `@todo Workspaces MR N:` left
for this MR, and every todo it adds in the "Todos between MRs" format and
listed in the description. "Cherry-pick to the reference" lists every small
fix made in the MR by its full SHA, in the order to apply them, and no file
the MR copied whole from the reference dropped a line an earlier MR's review
added. Then review the code on its own
terms; the "Design points" section explains the complexity that is deliberate.
A problem the review finds is handled by its size (see "Small fixes and major
problems"): a small fix goes in the MR and is cherry-picked back to the
reference; minor cleanup the thread agrees on becomes an item on MR 14 and a
todo; a major one gets a follow-up task and a todo. Neither blocks the MR.
