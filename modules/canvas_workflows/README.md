# Drupal Canvas Workflows

Adds a review workflow and scheduled publishing to [Drupal Canvas](https://www.drupal.org/project/canvas)
workspaces. Without this module, a workspace publishes as soon as someone with publish access asks for it.

## What it adds

- **Review workflow.** A workspace's *Review workflow* field names the workflow of the `canvas_workspace_review`
  type it must be approved in, and the workspace carries a review state of that workflow. States flag whether
  they are *approved for publishing*; the workflow's initial state is where staged writes send a workspace
  back to. The module ships a default workflow (Draft → In review → Approved with *Send for review*, *Approve*
  and *Send back to draft* transitions). Reshape it, or define more, at `/admin/config/workflow/workflows`.
- **Choosing the workflow.** The *Review workflow* field is a dropdown of the review workflows, plus *None*.
  It is on the core workspace form, and in the Canvas editor: in the *Add workspace* dialog and as *Change
  review workflow* in a workspace's menu. A workspace set to *None* needs no review: it has no review state
  and no transitions, and publishes like a workspace on a site without this module. Named workspaces get
  the shipped workflow by default, including those that exist when the module is installed. Only workspaces
  of core's `default` provider take part in review: the Main workspace, and workspaces a module creates with
  its own provider (for example for an automated sync), never have a review workflow. Changing the field
  needs the *Administer workspace review workflows* permission, because core lets everyone who may publish a
  workspace also edit it. Changing the workflow resets the review state and cancels the schedule: an approval
  belongs to the workflow it was given in.
- **Per-transition permissions.** Every transition of every review workflow gets a
  `use {workflow} transition {transition}` permission, as in Content Moderation.
- **Publish gate.** A workspace with a review workflow cannot be published (from Canvas, the core Workspaces
  UI, or cron) until it sits in an approved state. A workspace whose review workflow no longer exists cannot
  be published until it is given another workflow, or *None*. A user with no review-transition permissions
  is unaffected: they work in Main, which never gates publishing. Any staged write into a workspace beyond
  the initial state, or the discard of one of its drafts, demotes it. Any staged write or discard cancels the
  workspace's schedule, whether or not it requires review.
- **Scheduled publishing.** A publisher can schedule an approved workspace; cron publishes it through the
  same validated pipeline as the publish button, on the scheduler's behalf. A schedule whose user is missing or blocked, or a failure,
  cancels the schedule and records the error on the workspace.
- **Workspaces UI.** Reviewers do not need to open Canvas or have permission to publish: anyone with access to
  view a workspace can check its review state and use their permitted transitions on the workspace page
  (`/admin/config/workflow/workspaces/manage/{workspace}`). Publishers have the same review controls on core's
  publish form, which disables publishing changes until the workspace is approved. When a workspace has no
  changes and is in its initial review state, the publish form omits the review UI and leaves core's message
  that there is nothing to publish.
- **Editor UI.** The Canvas editor shows the review badge, transition buttons, review workflow choice, and
  schedule controls when this module is installed (`drupalSettings.canvas.workflowsExtensionAvailable`).

## How it plugs into Canvas

- `hook_entity_base_field_info()` adds the review and schedule base fields to the workspace entity.
- `hook_entity_field_access()` restricts edits of the *Review workflow* field.
- `hook_workspace_presave()` resets the review state and schedule when the review workflow changes.
- `hook_canvas_workspace_staged_write()` and `hook_entity_presave()` demote the review state on staged writes.
- `hook_canvas_workspace_normalize_alter()` adds the review and schedule keys to the workspace API
  representation; the `status`, `schedule` and review workflow endpoints are documented in `openapi.yml` here.
- `hook_workspace_view()` and `hook_form_workspace_publish_form_alter()` add the review state and transition
  buttons to the core Workspaces UI; both use `WorkspaceReviewTransitionForm`.
- A `WorkspacePrePublishEvent` subscriber enforces the review gate; a `WorkspacePostPublishEvent` subscriber
  resets the workspace's review state and schedule after a publish.

## Uninstalling

Uninstalling removes the review and schedule base fields and the shipped workflow. The Main workspace, and
other workspaces outside the review process, store no review data. Named workspaces store their review
workflow and any review state or schedule; core removes those values with the fields, so the workspaces do
not have to be deleted first. After the uninstall every workspace publishes without review.
