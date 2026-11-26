---
name: canvas-workspaces-qa-tag
description:
  Use when asked to "make a QA tag", "build a workspaces-qa tag from <branch>",
  "cut workspaces-qa-N", "rebuild the canvas QA zip", or to make a git tag on
  the Canvas issue fork `issue/canvas-3592187` whose commit carries the built
  front-end assets, so the GitLab archive zip installs as a working Canvas
  module. Argument is a branch or tag on the fork, optionally followed by the
  tag name. Temporary skill; delete it when the Workspaces series has merged
  into 1.x.
---

# Canvas Workspaces QA tag

Makes a built-assets tag on the issue fork `issue/canvas-3592187` from a
branch or tag that already exists there. A downstream project installs Canvas
from the GitLab archive zip of that tag's commit through a Composer `package`
repository pinned by SHA; its CI cannot build the UI or use `vcs` repositories.

`ui/dist`, `packages/astro-hydration/dist` and
`packages/headless-embedded-preview/dist` are gitignored on every branch. Only
drupal.org release tags carry them, through the `release` job in
`.gitlab-ci.yml`. A plain branch archive therefore installs a Canvas with no
editor UI. `scripts/build-tag.sh` reproduces that `release` job, minus the
drupal.org release parts: it builds the assets, commits them on a detached
commit and tags that commit locally. It never pushes. It prints the `git push`
command, and the user runs it.

## Requirements

- macOS. The script is written for macOS bash 3.2 and BSD `mktemp`.
- A Canvas module checkout with a git remote for the fork
  (`git@git.drupal.org:issue/canvas-3592187.git`) and push access to it. The
  script expects the remote to be named `canvas-3592187`; pass `--remote NAME`
  if it has another name.
- `node` with the same major version as `.nvmrc` at the source commit, plus
  `npm`, `npx`, `jq`, `curl` and `unzip`.

## Argument

```
<ref> [tag-name]
```

- `<ref>`: a branch or tag on the fork remote, or a full commit SHA reachable
  from one of its branches. A local branch that is not on the fork is refused:
  push it first.
- `tag-name`: optional. Default is the next free `workspaces-qa-<N>` on the
  fork. A name matching `vX.Y.Z` or `X.Y.Z` is refused, as is any name that
  already exists.

## Workflow

### 1. Run the script

The build takes several minutes (`npm ci`, the UI build, the preview
package). Run it in the background from the Canvas module root, with its
output and its build directory in a temporary directory outside the checkout,
and wait for it to finish. Do not poll.

```bash
.agents/skills/canvas-workspaces-qa-tag/scripts/build-tag.sh <ref> [tag-name] \
  --build-dir <tmp>/qa-build > <tmp>/qa-build.log 2>&1
```

The script never touches the checkout's working tree; it builds in a throwaway
worktree under `--build-dir`.

Flags: `--dry-run` is a build check: it keeps the worktree and deletes the
local tag again; `--keep` keeps the worktree after a successful build;
`--remote NAME` selects the fork remote (its URL must still be the
`issue/canvas-3592187` project); `--help` prints the usage.

Each step prints a `==> ` header. On failure the worktree is kept and the
script prints its path and the tails of the npm logs. Fix the cause and run
again; a failed run creates no tag.

If the `release` job in `.gitlab-ci.yml` at the source commit differs from the
build commands in the script, follow the CI job and update the script.

### 2. Read the report

The script ends with a fenced report block: tag name, build commit SHA,
source commit SHA, the ref as given, the fork branches containing the source,
the SHA-form zip URL, and the `require` section of `composer.json` at the
source. Below the block it prints the `git push` command and the `--verify`
command. Read the whole log, not only the block: a `WARNING` line (for example
a Node minor version mismatch) belongs in the report to the user.

### 3. Hand the push command to the user

Do not run the push. Give the user the values from the report block, in this
order: tag name, build commit SHA, source commit SHA, zip URL, `require` of
`composer.json` (the downstream `package` repository definition has to repeat
it). Add one line saying which branch tip or tag the source is, and one line
per `WARNING`. If the source branch carries the `canvas_workflows` sub-module,
say so, because the downstream tests differ.

Then give the push command exactly as the script printed it, in a code block,
and state that the tag is local only and the zip URL does not work until the
user has pushed. Stop there.

### 4. Verify after the user pushed

When the user says the push is done, run:

```bash
.agents/skills/canvas-workspaces-qa-tag/scripts/build-tag.sh --verify <tag-name>
```

It checks that the tag on the fork resolves to the local build commit and
that the archive zip lists the three built-asset paths. Run it from the
checkout that built the tag. Report `VERIFIED` with the zip URL, or the error.

## Rules

- Never push the tag or the build commit to `origin` (`project/canvas`). The
  script refuses `origin` and any remote whose URL is not the fork.
- Never run `git push` for the tag as part of this skill. Print the command
  for the user to run. The script has no push mode.
- Use `--dry-run` when the user asks only for a build check. A normal run
  leaves a local tag behind; a local tag that was never pushed blocks a later
  build with the same name until it is pushed or deleted.
- Never push the build commit to a branch, and never commit built assets on a
  branch. The build commit is detached and only the tag points to it.
- Never move, delete or force-push an existing tag. Every rebuild gets a new
  name. The downstream project pins by commit SHA and Composer caches the zip
  by version; a deleted tag lets the commit be garbage collected and the zip
  URL 404.
- Tag names never match `^v?\d+\.\d+\.\d+$`: `vX.Y.Z` runs the release CI
  job, `X.Y.Z` looks like a drupal.org release.
- The script never posts to GitLab, edits an issue or MR, or touches the
  source branch. Comments and description changes need an explicit ask.

## Context

- Meta issue: https://git.drupalcode.org/project/canvas/-/work_items/3592187
- Sub-module task: https://git.drupalcode.org/project/canvas/-/work_items/3592209
- Existing tags: `git ls-remote --tags canvas-3592187 'refs/tags/workspaces-qa-*'`
