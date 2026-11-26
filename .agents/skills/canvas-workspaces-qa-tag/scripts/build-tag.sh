#!/bin/bash
# Build a Canvas QA tag whose commit carries the built front-end assets.
# Reproduces the release job in .gitlab-ci.yml, minus the drupal.org release
# parts. See ../SKILL.md.
#
# This script never pushes. It creates the tag locally and prints the
# `git push` command for a human to run. After the push, run it again with
# --verify to check the tag and the archive zip on the fork.
#
# Usage:
#   build-tag.sh <ref> [tag-name] [--tag NAME] [--remote NAME] [--build-dir DIR]
#                [--dry-run] [--keep]
#   build-tag.sh --verify <tag-name> [--remote NAME]
#
#   <ref>        A branch or tag that exists on the fork remote, or a full
#                commit SHA reachable from one of its branches. The tag and the
#                build commit record it verbatim next to the SHA it resolved to.
#   tag-name     Optional. Default: the next free workspaces-qa-<N> on the fork.
#   --remote     Fork remote name. Default canvas-3592187. Its URL must be the
#                issue/canvas-3592187 project; origin is never accepted.
#   --build-dir  Parent directory for the throwaway worktree and logs.
#                Default: a mktemp directory.
#   --dry-run    Build check only. The worktree is kept and the local tag is
#                deleted again, so nothing is left to push.
#   --keep       Keep the worktree after a successful build.
#   --verify     After the human pushed <tag-name>: check that the tag on the
#                fork resolves to the local build commit and that the archive
#                zip lists the built assets. Builds nothing.
#
# Runs on macOS bash 3.2. Exits non-zero on the first failed step.

set -euo pipefail

step() { printf '\n==> %s\n' "$*"; }
note() { printf '    %s\n' "$*"; }

BUILD_DIR=""
LOG_DIR=""
on_error() {
  # Called for a bare failing command (ERR trap) and from die(). Leaves the
  # worktree in place so the failure can be inspected.
  [ -n "$BUILD_DIR" ] && [ -d "$BUILD_DIR" ] || return 0
  printf '\nFAILED. Worktree kept for inspection: %s\n' "$BUILD_DIR" >&2
  printf 'Remove it with: git -C %s worktree remove --force %s\n' "${ROOT:-.}" "$BUILD_DIR" >&2
  for f in "$LOG_DIR"/*.log; do
    [ -f "$f" ] || continue
    printf '\n--- tail %s ---\n' "$f" >&2
    tail -n 25 "$f" >&2
  done
}
die() { printf '\nERROR: %s\n' "$*" >&2; on_error; exit 1; }

usage() { sed -n '2,/^$/p' "$0" | sed 's/^# \{0,1\}//'; }

REF=""
TAG=""
REMOTE="canvas-3592187"
BUILD_PARENT=""
DRY_RUN=0
KEEP=0
VERIFY_TAG=""

while [ $# -gt 0 ]; do
  case "$1" in
    --tag) TAG="${2:-}"; shift 2 ;;
    --tag=*) TAG="${1#--tag=}"; shift ;;
    --remote) REMOTE="${2:-}"; shift 2 ;;
    --remote=*) REMOTE="${1#--remote=}"; shift ;;
    --build-dir) BUILD_PARENT="${2:-}"; shift 2 ;;
    --build-dir=*) BUILD_PARENT="${1#--build-dir=}"; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    --keep) KEEP=1; shift ;;
    --verify) VERIFY_TAG="${2:-}"; shift 2 ;;
    --verify=*) VERIFY_TAG="${1#--verify=}"; shift ;;
    -h|--help) usage; exit 0 ;;
    -*) die "Unknown option: $1" ;;
    *)
      if [ -z "$REF" ]; then REF="$1"
      elif [ -z "$TAG" ]; then TAG="$1"
      else die "Unexpected argument: $1"
      fi
      shift ;;
  esac
done
[ -n "$REF" ] || [ -n "$VERIFY_TAG" ] || { usage; die "A branch, tag or commit SHA on the fork is required."; }

# ---------------------------------------------------------------------------
step "Guards"
ROOT=$(git rev-parse --show-toplevel 2>/dev/null) || die "Run from inside a Canvas git checkout."
cd "$ROOT"
[ -f canvas.info.yml ] || die "$ROOT is not the Canvas module root."
[ "$REMOTE" != "origin" ] || die "origin is project/canvas. The tag goes to the issue fork only."
REMOTE_URL=$(git remote get-url "$REMOTE" 2>/dev/null) || die "Remote '$REMOTE' does not exist in $ROOT."
case "$REMOTE_URL" in
  *issue/canvas-3592187|*issue/canvas-3592187.git) ;;
  *) die "Remote '$REMOTE' is $REMOTE_URL, not the issue/canvas-3592187 fork." ;;
esac
for tool in node npm npx jq curl unzip; do
  command -v "$tool" >/dev/null 2>&1 || die "$tool is not installed."
done
note "checkout: $ROOT"
note "fork remote: $REMOTE -> $REMOTE_URL"
PROJECT_PATH=$(printf '%s' "${REMOTE_URL%.git}" | sed -E 's#^.*[:/]([^/]+/[^/]+)$#\1#')
PROJECT_NAME=${PROJECT_PATH##*/}

zip_url() { printf 'https://git.drupalcode.org/%s/-/archive/%s/%s-%s.zip' "$PROJECT_PATH" "$1" "$PROJECT_NAME" "$1"; }

# ---------------------------------------------------------------------------
if [ -n "$VERIFY_TAG" ]; then
  TAG="$VERIFY_TAG"
  step "Verify $TAG on $REMOTE"
  BUILD_SHA=$(git rev-parse --verify --quiet "refs/tags/$TAG^{commit}") \
    || die "Tag '$TAG' does not exist in this checkout. Run --verify from the checkout that built it."
  REMOTE_SHA=$(git ls-remote "$REMOTE" "refs/tags/$TAG^{}" | cut -f1)
  [ -n "$REMOTE_SHA" ] || die "Tag '$TAG' is not on $REMOTE yet. Push it first."
  [ "$REMOTE_SHA" = "$BUILD_SHA" ] || die "Remote tag resolves to '$REMOTE_SHA', expected local build commit $BUILD_SHA."
  note "remote $TAG -> $REMOTE_SHA"

  step "Verify the archive zip"
  ZIP_URL=$(zip_url "$BUILD_SHA")
  ZIP_DIR=$(mktemp -d -t canvas-qa-zip)
  ATTEMPT=0
  until curl -sfL -o "$ZIP_DIR/canvas-qa.zip" "$ZIP_URL"; do
    ATTEMPT=$((ATTEMPT + 1))
    [ "$ATTEMPT" -lt 8 ] || die "Could not download $ZIP_URL after $ATTEMPT attempts."
    note "zip not available yet (attempt $ATTEMPT), retrying in 10s"
    sleep 10
  done
  FOUND=$(unzip -l "$ZIP_DIR/canvas-qa.zip" | grep -cE '/(ui/dist/assets/index\.js|packages/astro-hydration/dist/hydration\.js|packages/headless-embedded-preview/dist/canvas-headless-preview\.js)$' || true)
  [ "$FOUND" -eq 3 ] || die "Expected 3 built-asset paths in the zip, found $FOUND."
  note "zip contains the three built-asset paths ($(du -h "$ZIP_DIR/canvas-qa.zip" | cut -f1))"
  rm -rf "$ZIP_DIR"
  note "VERIFIED: $ZIP_URL"
  exit 0
fi

# ---------------------------------------------------------------------------
step "Resolve source ref '$REF' on $REMOTE"
git fetch --quiet "$REMOTE" 2>/dev/null || die "git fetch $REMOTE failed."
SOURCE_SHA=""
SOURCE_KIND=""
HEAD_LINE=$(git ls-remote --heads "$REMOTE" "refs/heads/$REF" 2>/dev/null | head -n 1 || true)
if [ -n "$HEAD_LINE" ]; then
  SOURCE_SHA=${HEAD_LINE%%[[:space:]]*}
  SOURCE_KIND="branch"
else
  TAG_LINE=$(git ls-remote --tags "$REMOTE" "refs/tags/$REF^{}" "refs/tags/$REF" 2>/dev/null || true)
  if [ -n "$TAG_LINE" ]; then
    # Prefer the peeled line (annotated tag -> commit); fall back to the plain one.
    PEELED=$(printf '%s\n' "$TAG_LINE" | grep '\^{}$' | head -n 1 || true)
    [ -n "$PEELED" ] || PEELED=$(printf '%s\n' "$TAG_LINE" | head -n 1)
    SOURCE_SHA=${PEELED%%[[:space:]]*}
    SOURCE_KIND="tag"
    git fetch --quiet "$REMOTE" "refs/tags/$REF" 2>/dev/null || die "Could not fetch tag $REF from $REMOTE."
  elif printf '%s' "$REF" | grep -Eq '^[0-9a-f]{40}$'; then
    SOURCE_SHA="$REF"
    SOURCE_KIND="commit"
  fi
fi
[ -n "$SOURCE_SHA" ] || {
  if git show-ref --verify --quiet "refs/heads/$REF"; then
    die "'$REF' is a local branch that is not on $REMOTE. Push it to the fork first."
  fi
  die "'$REF' is not a branch, tag or commit on $REMOTE."
}
git cat-file -e "$SOURCE_SHA^{commit}" 2>/dev/null || die "Commit $SOURCE_SHA is not available locally after fetch."
CONTAINING=$(git branch -r --contains "$SOURCE_SHA" 2>/dev/null | sed 's/^[ *]*//' | grep "^$REMOTE/" || true)
[ -n "$CONTAINING" ] || die "Commit $SOURCE_SHA is not reachable from any branch on $REMOTE. Push it to the fork first."
note "$SOURCE_KIND $REF -> $SOURCE_SHA"
note "on fork branches: $(printf '%s' "$CONTAINING" | tr '\n' ' ')"

NVMRC=$(git show "$SOURCE_SHA:.nvmrc" 2>/dev/null | tr -d '[:space:]' || true)
NODE_VERSION=$(node -v | sed 's/^v//')
if [ -n "$NVMRC" ]; then
  if [ "${NODE_VERSION%%.*}" != "${NVMRC%%.*}" ]; then
    die "Node $NODE_VERSION found; .nvmrc at the source wants $NVMRC (major mismatch)."
  elif [ "$NODE_VERSION" != "$NVMRC" ]; then
    note "WARNING: node $NODE_VERSION, .nvmrc says $NVMRC (same major, continuing)."
  fi
fi

# ---------------------------------------------------------------------------
step "Tag name"
if [ -z "$TAG" ]; then
  MAX=$(git ls-remote --tags "$REMOTE" 'refs/tags/workspaces-qa-*' 2>/dev/null \
    | sed -n 's|.*refs/tags/workspaces-qa-\([0-9][0-9]*\)$|\1|p' | sort -n | tail -n 1)
  [ -n "$MAX" ] || MAX=0
  TAG="workspaces-qa-$((MAX + 1))"
  note "auto-selected $TAG (highest existing: workspaces-qa-$MAX)"
fi
printf '%s' "$TAG" | grep -Eq '^v?[0-9]+\.[0-9]+\.[0-9]+$' \
  && die "Tag '$TAG' looks like a release tag (vX.Y.Z triggers the release CI job; X.Y.Z looks like a drupal.org release)."
git check-ref-format "refs/tags/$TAG" || die "'$TAG' is not a valid tag name."
[ -z "$(git ls-remote --tags "$REMOTE" "refs/tags/$TAG" 2>/dev/null)" ] \
  || die "Tag '$TAG' already exists on $REMOTE. Never move an existing tag; pick a new name."
! git show-ref --verify --quiet "refs/tags/$TAG" \
  || die "Tag '$TAG' already exists locally but not on $REMOTE: an earlier build was not pushed. Push it, or delete it (git tag -d $TAG) and build again."
note "tag: $TAG"

# ---------------------------------------------------------------------------
step "Worktree"
if [ -z "$BUILD_PARENT" ]; then
  BUILD_PARENT=$(mktemp -d -t canvas-qa-build)
else
  mkdir -p "$BUILD_PARENT"
fi
STAMP=$(date +%Y%m%d%H%M%S)
BUILD_DIR="$BUILD_PARENT/canvas-build-$STAMP"
LOG_DIR="$BUILD_PARENT/logs-$STAMP"
mkdir -p "$LOG_DIR"
git worktree add --quiet --detach "$BUILD_DIR" "$SOURCE_SHA" || die "git worktree add failed."
note "worktree: $BUILD_DIR"
note "logs: $LOG_DIR"
trap on_error ERR

run_logged() {
  # run_logged <log-name> <command...>
  local log="$LOG_DIR/$1.log"; shift
  note "\$ $* (log: $log)"
  "$@" >"$log" 2>&1 || die "Command failed: $* (see $log)"
}

# ---------------------------------------------------------------------------
step "Build (same commands as the release job in .gitlab-ci.yml)"
cd "$BUILD_DIR"
note "release job recipe at the source commit, for comparison:"
grep -n -B4 -A3 '!/ui/dist' .gitlab-ci.yml | sed 's/^/      /' || note "(no '!/ui/dist' line found in .gitlab-ci.yml; check the release job by hand)"
run_logged npm-ci npm ci
( cd ui && run_logged ui-build npm run build )
run_logged preview-build npx turbo run build --filter=@drupal-canvas/headless-embedded-preview

# ---------------------------------------------------------------------------
step "Verify every library asset exists"
MISSING=0
# Every dist path the two libraries files reference, plus a known minimum set.
ASSETS=$( { grep -oE '[^ ]*dist/[^:]+' canvas.libraries.yml;
            grep -oE '[^ ]*dist/[^:]+' modules/canvas_headless/canvas_headless.libraries.yml | sed 's|^\.\./\.\./||';
            printf '%s\n' ui/dist/assets/index.js \
              packages/astro-hydration/dist/canvas-client.js \
              packages/astro-hydration/dist/hydration.js \
              packages/astro-hydration/dist/styles/hydration.css \
              packages/headless-embedded-preview/dist/canvas-headless-preview.js \
              packages/headless-embedded-preview/dist/canvas-headless-preview.css; } | sort -u)
for f in $ASSETS; do
  if [ -e "$f" ]; then note "OK      $f"; else note "MISSING $f"; MISSING=1; fi
done
[ "$MISSING" -eq 0 ] || die "Build incomplete: at least one library asset is missing."

# ---------------------------------------------------------------------------
step "Build commit (detached)"
printf '%s\n' "!/ui/dist" "!/packages/astro-hydration/dist" "!/packages/headless-embedded-preview/dist" >> .gitignore
git add .gitignore ui/dist packages/astro-hydration/dist packages/headless-embedded-preview/dist
UNEXPECTED=$(git status --short | grep -v -E '^A  (ui/dist|packages/(astro-hydration|headless-embedded-preview)/dist)/' | grep -v -E '^M  \.gitignore$' || true)
if [ -n "$UNEXPECTED" ]; then
  printf '%s\n' "$UNEXPECTED" >&2
  die "The build touched tracked files other than .gitignore and the dist directories. Investigate before tagging."
fi
COMMIT_MSG="Add built assets for QA build of $REF ($SOURCE_SHA)"
git commit --quiet -m "$COMMIT_MSG"
BUILD_SHA=$(git rev-parse HEAD)
note "build commit: $BUILD_SHA"
git show --stat --format='    %H%n    %s' HEAD | tail -n 3 | sed 's/^/    /'

# ---------------------------------------------------------------------------
step "Tag $TAG"
git tag -a "$TAG" -m "Built assets for QA. Source: $REF ($SOURCE_SHA)" "$BUILD_SHA"
note "$TAG -> $(git rev-parse "$TAG^{commit}")"

# ---------------------------------------------------------------------------
ZIP_URL=$(zip_url "$BUILD_SHA")
PUSH_CMD="git -C $ROOT push -o ci.skip $REMOTE refs/tags/$TAG:refs/tags/$TAG"

if [ "$DRY_RUN" -eq 1 ]; then
  step "DRY RUN: no tag is left behind"
  git tag -d "$TAG" >/dev/null
  note "local tag $TAG deleted again; the build commit lives only in the kept worktree."
  note "removing the worktree ($BUILD_DIR) will orphan commit $BUILD_SHA."
fi

# ---------------------------------------------------------------------------
cd "$ROOT"
trap - ERR
if [ "$DRY_RUN" -eq 0 ] && [ "$KEEP" -eq 0 ]; then
  step "Clean up"
  git worktree remove --force "$BUILD_DIR"
  rm -rf "$LOG_DIR"
  note "worktree and logs removed; the local tag $TAG keeps the build commit"
else
  step "Worktree kept"
  note "$BUILD_DIR"
  note "remove with: git -C $ROOT worktree remove --force $BUILD_DIR"
fi

# ---------------------------------------------------------------------------
REQUIRE=$(git show "$SOURCE_SHA:composer.json" | jq -c .require)
step "Report"
cat <<EOF
\`\`\`
Tag name:          $TAG$( [ "$DRY_RUN" -eq 1 ] && printf ' (DRY RUN, tag deleted)' || printf ' (local only, NOT pushed)' )
Build commit SHA:  $BUILD_SHA
Source commit SHA: $SOURCE_SHA
Source ref:        $REF ($SOURCE_KIND on $REMOTE)
Fork branches containing the source: $(printf '%s' "$CONTAINING" | tr '\n' ' ')
Zip URL (SHA form, works after the push): $ZIP_URL
composer.json require at source: $REQUIRE
\`\`\`
EOF
if [ "$DRY_RUN" -eq 0 ]; then
  cat <<EOF

NOT PUSHED. A human runs:
  $PUSH_CMD
Then verify the tag and the zip on the fork:
  $0 --verify $TAG$( [ "$REMOTE" != "canvas-3592187" ] && printf ' --remote %s' "$REMOTE" )
EOF
fi
