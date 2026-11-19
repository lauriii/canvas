# 23. Workspace review and scheduled publishing as an optional sub-module

Date: 2026-10-13

Issue: <https://git.drupalcode.org/project/canvas/-/work_items/3592187>

## Status

Proposed

## Context

[ADR 22](0022-stage-canvas-drafts-in-workspaces-the-workspace-is-the-unit-of-publish.md)
makes the workspace the unit of publish. Core Workspaces has no review step:
anyone with edit access to a workspace can publish it at once, and nothing
publishes it later on a schedule. Sites with an editorial process want an
approval gate before a workspace goes live and a way to set a go-live time.
Not every Canvas site wants either, so this must not become a requirement of
`canvas`.

Contrib candidates (wse, workspace_approval, entity_workflow) were evaluated
and rejected: each brings its own state model and UI, none exposes a publish
gate Canvas's API could present. A fixed three-state machine was tried first
and turned out to be a strict subset of what a core Workflows workflow type
expresses.

## Decision

Review and scheduling live in the optional `canvas_workflows` sub-module,
which depends on core Workflows and builds on the extension points `canvas`
exposes (ADR 22, decision 4). Without it, workspaces publish without review
and can't be scheduled.

1. **Review is a core workflow** of a Canvas workflow type
   (`canvas_workspace_review`): states carry an "approved for publishing"
   flag, one is initial, and each transition has a generated permission
   (`use {workflow} transition {transition}`, like content_moderation). The
   sub-module ships draft → in review → approved with
   submit/approve/send-back; sites can edit it in the Workflows UI or add
   more workflows of the type. The `canvas_review_workflow` base field of a
   workspace references the workflow it must be approved in; empty means the
   workspace needs no review and has no review state or transitions. This
   follows content_moderation, where an entity is either in a workflow or
   not moderated; there is no separate "require review" flag. Named
   workspaces default to the shipped workflow. `canvas_workspace_status`
   stores the state (unknown or empty resolves to the initial state).
   Changing the workflow resets the state and cancels the schedule, because
   two workflows can share a state ID. A workspace whose workflow no longer
   exists stays blocked from publishing. Only workspaces of core's `default`
   provider are in the review process. Workspaces of other providers never
   have a review workflow and have no transitions. That covers Main, which
   has no edit form, and adding one would grant editors permissions they
   don't need to work in Canvas. It also covers workspaces that a module
   creates for its own purpose, such as an automated sync, which would
   otherwise wait for an approval no one gives. Editing
   `canvas_review_workflow` needs the
   `administer canvas workspace review` permission: core grants workspace
   edit and publish access through the same permissions, so without it every
   publisher could switch the gate off. The field is a dropdown on the core
   workspace form and in the Canvas workspace switcher.

2. **The review gate runs before Canvas's validation.** A pre-publish
   subscriber refuses review-required workspaces that aren't approved, on
   every publish path (API, Workspaces UI, cron). It runs at a higher
   priority than the validation subscriber in `canvas`, so a review refusal
   wins over a validation failure and reaches the API as a 409 rather than
   a 422.

3. **Edits demote.** A staged write into a workspace, or the discard of one
   of its drafts, resets a workspace past the initial state to the initial
   state. It cancels the workspace's schedule whatever its state, because a
   workspace that needs no review can be scheduled without approval. This
   happens through the staged-write hook, so fallback-store writes count too.
   Publish-time staging is exempt via the latch, since those saves aren't
   editorial.

4. **Scheduled publishing** via `canvas_scheduled_publish_at/by/error` on
   the workspace. Scheduling needs publish access and, where review is
   required, approval. Cron publishes due workspaces through the same
   pipeline, switched to the scheduling user. A schedule whose user is
   missing, deleted or blocked is not published. A failure cancels the
   schedule and records the error; no retry.

5. **API.** Three routes: transition (by workflow transition ID), schedule
   and unschedule. The workspace listing gains review state ID and label,
   approved/initial flags, the permission-filtered available transitions
   and the schedule, through the normalize alter hook. The UI renders
   whatever transitions the server returns.

6. **After a publish**, the workspace's review state and schedule are
   cleared, so the next editing cycle starts in the initial state. This
   applies to Main and to named workspaces: a publish keeps both.

7. **Install.** The base fields and the shipped workflow install with the
   module. Existing workspaces of the `default` provider get the default
   workflow; workspaces of other providers are left alone. There is no
   update path from 1.x: nothing like this existed.

## Consequences

1. The review process is site config: states, transitions and
   per-transition access, with the shipped workflow only a default. A
   reshaped workflow needs no UI change.
2. The Workflows dependency and the workflow type's config schema are
   carried by the sub-module, not by `canvas`.
3. A workspace whose stored state its workflow no longer defines resolves to
   the initial state, mirroring content_moderation, so editing or swapping
   workflows can't strand a workspace.
4. Any edit, by anyone, sends an approved workspace back to the start and
   drops its schedule. Reviewers approve a snapshot, not a stream.
5. A scheduled publish runs with the scheduler's permissions, and a failure
   is silent until someone reads the error on the workspace.
6. `canvas` must keep the three extension points stable, since they are
   the sub-module's only coupling.
