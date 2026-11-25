# 22. Stage Canvas drafts in Workspaces: the workspace is the unit of publish

Date: 2026-10-12

Issue: <https://git.drupalcode.org/project/canvas/-/work_items/3592187>

**Also see the [diagram](../diagrams/workspace-autosave.md).**

## Status

Proposed

## Context

Canvas 1.x auto-saves drafts as normalized snapshots in key-value: no
revisions, invisible to other modules, hash-based conflict detection, and
publish is per item. Every editor's drafts share one pool, so related edits
can't be grouped, reviewed, or published atomically alongside non-Canvas
content.

Core Workspaces already does this for content: pending revisions per
workspace, isolated preview, one workspace per entity, atomic publish. Core
has no workspace-aware storage for configuration.

Constraints:

- Workspaces only stages revisionable, publishable content; most Canvas
  entities are config. A pending revision carries only revisionable fields.
- Auto-saves may be invalid and must never be refused; publishes must be
  fully validated.
- Storage can reject what key-value accepted: an invalid component tree
  throws in presave.
- Saving code components, asset libraries, brand kits, staged config updates
  or staged config translations has side effects a draft must not trigger.
- Core publishes a workspace whole.
- API saves skip forms, so nothing stamps revision metadata.
- Existing key-value drafts must migrate intact.

## Decision

A Canvas staged content write is an entity save inside the active workspace,
every config draft is a per-workspace fallback row plus a tracked marker, and
the workspace is the unit of publish. Workspaces and Workspaces UI become hard dependencies.

1. **Staging follows the active workspace**, falling back to the Main
   workspace (`canvas_default`, labeled "Canvas drafts"): a workspace
   created at install that can't be deleted. Main is the 1.x auto-save under a new name and exists only
   in the Canvas editor (https://git.drupalcode.org/project/canvas/-/work_items/3592294):
   - Main uses a Canvas workspace provider, not core's default one. Core
     therefore leaves it out of the workspace listing page, the parent
     selector and the switcher form.
   - A Canvas workspace negotiator, after core's, makes Main the active
     workspace of every editor and Canvas API request whose session holds no
     workspace. The headless content API is not an editor request, and neither
     is a request whose `X-Canvas-Workspace` header is `live`.
   - Main is never stored in the session. Choosing Main in the Canvas
     switcher clears the session workspace. The provider refuses `view` on
     Main outside an editor request, so core's activate URL is a 403 for
     Main and a session that holds Main is in Live there.
   - A form built in Main does not carry Main, unlike a form built in a named
     workspace: Canvas removes core's `active_workspace_id` value and
     `workspace` query parameters from it. A request that such a form sends
     to a path outside the editor, for example to the media library, runs in
     Live: media uploaded there is saved Live, as on 1.x.
   - Core's workspace selection leaves Main out of a matched or limited
     result too: Canvas excludes Main from that query, which core does not
     filter by provider.
   - Leaving the editor from Main therefore always lands in Live, whatever
     route led to Main. A named workspace stays active outside the editor,
     as in core; Workspaces UI shows it there and offers the switch back.
   - Canvas access governs Main, as it governed the 1.x auto-save store; no
     core workspace permission and no new Canvas permission is needed to use
     it. Every user who may use the Canvas UI may `view` Main in an editor
     request. Anyone else gets no active workspace there; staging still
     falls back to Main. The "publish auto-saves" permission publishes Main;
     publishing switches into Main unchecked, so the publisher need not be
     in Main. Nobody may delete Main. Named workspaces need core's workspace
     permissions: to view, to write into (`update`), to publish, to create
     and to delete one.
   - A request names its workspace in the `X-Canvas-Workspace` header: a
     workspace ID, or `live` for the published site, which is no workspace.
     The routes that load or save content entities require the header (the
     `canvas_requires_workspace` route option) and answer 400 without it, so
     no account that may use the Canvas UI writes into Main by accident. The
     Canvas UI sends the ID of the workspace its page was loaded with on every
     request. External clients, such as the Canvas CLI and Workbench, send
     `live` and read and write Live, as on 1.x: a page PATCH changes the Live
     page. `live` while the request runs in a workspace, for example because
     the session holds one, is a 409. The routes and their URLs are the same
     for the editor and for external clients, whatever authenticated the
     request.

   Auto-save keys are
   `{workspace}:{type}:{id}[:{langcode}]`, and the key-value collections are
   per workspace (`canvas.auto_save.{workspace}` for fallback drafts,
   `canvas.auto_save_meta.{workspace}` for client instance, verbatim draft
   path and attribution), which caps workspace IDs at 100 characters.
   - A content draft is the entity's one tracked pending revision; the
     previous one is deleted. A presave hook after the Workspaces one stamps
     revision user and time. Every editable field is revisionable.
   - Every config draft is a fallback row plus a tracked marker. Config has
     no workspace-aware storage, and Canvas marks its config entity types
     workspace-ignored so core allows the Live save at publish. The fallback
     row, not the marker, locks the entity (decision 5).
     - Every config draft also gets a tracked, internal
     `canvas_auto_save_draft_marker` content entity so core Workspaces lists and
     counts config drafts instead of treating config-only workspaces as empty.
     Created once on first auto-save (reading label and timestamp dynamically
     from the fallback store) and deleted outside any workspace when the draft
     is discarded or the entity/workspace is deleted or published. Canvas's
     pending list skips markers; the `auto_save_draft_markers` Doctor check
     flags missing or orphaned markers as an advisory risk.
   - A config save reaches Live whatever workspace is active, while the
     entity's draft is in the one workspace that owns it (decision 5), which
     need not be the active one. Each save of a Canvas config entity is
     reconciled with that draft, wherever it is: a change to `label`,
     `status`, `dependencies` or a content template's `page_variant` is
     copied into the draft and advances its recorded base hash; a change to
     any other exported property discards the draft, which would otherwise
     revert the save when its workspace is published. The saves a workspace
     publish makes are not reconciled (the latch in decision 4).
   - The fallback store also takes content drafts storage rejected. A
     fallback row shadows the primary store until the next successful
     primary persist, so exactly one store holds a target's current draft.
     A content entity
     whose first draft was rejected still gets a placeholder pending revision
     of its unchanged state, so core's lock applies from the first auto-save;
     the rejection is recorded on the row.
   - Staging never validates. Client data is converted and validated inside
     the staging workspace so core's lock passes for an entity drafted there.
   - Writes are idempotent; reverting to Live values clears staging. Dirty
     state is computed at read time by hashing staged against Live per
     translation, with Live loaded outside the workspace. A translation's
     draft is its own diff against Live, so editing one translation never
     marks its siblings.
   - Entities staged implicitly with an item (a page's URL alias) aren't
     listed separately and follow the host through publish and discard.
   - Kernel tests provision the same infrastructure as an installed site.

2. **The workspace is the unit of publish.** The publish endpoint takes no
   item selection; `CanvasWorkspacePublisher` calls core's workspace publish
   in one database transaction around the whole publish. Core runs the same
   sequence for every publish (API, Workspaces UI, cron):
   - A Canvas pre-publish subscriber validates each pending change: entity
     validation, recorded form violations, update access.
   - The same subscriber then saves the config fallback drafts to Live. Core
     dispatches this event before it opens its own transaction, so the
     subscriber saves them only while the publish runs in
     `CanvasWorkspacePublisher`'s transaction, which rolls them back when the
     publish fails later. A publish from any other surface is refused while the
     workspace holds config fallback drafts, before anything is written; a
     workspace without them publishes as core does. A storage-rejected
     content draft can't be staged here, since core captured the revision
     set before the event; it blocks the publish until re-saved or discarded.
   - Any failure in those two steps throws before the first live write and
     is reported per item (422). A pre-publish gate that stops the publish
     is a 409.
   - Core promotes every tracked revision, translations and path aliases
     included.
   - A post-publish subscriber clears Canvas's stores.

3. **Config drafts are preview-only until publish.** A config auto-save is a
   fallback row in the workspace's collection: it reads back through the
   auto-save API and Canvas's own preview overlays, lists as a pending
   change, and is saved Live by the pre-publish subscriber inside the
   publish transaction. Outside the Canvas preview, every consumer (view
   builders, Views, page variant resolution) renders the Live config, inside
   and outside the workspace. Direct config writes are not staged: Canvas
   API config create, update and delete requests, component enable and
   disable, and non-Canvas config edits made while a workspace is active
   take effect immediately, and the pending list does not show them.
   Content delete, content translation delete and config translation
   override delete are Live operations too; the controllers step outside
   the workspace for them, since core has no staged deletion, and content
   delete access is decided there as well, since core forbids deleting an
   entity Live has while a workspace is active. Content create runs inside
   the workspace: core writes the new entity's first revision to Live,
   unpublished, and tracks the entity in the workspace until publish.
   A content template is created disabled, because the create request saves
   it to Live: the core display keeps rendering until the publish of the
   template's first draft enables it. Hashes and dirty state compare against
   Live.

   Staging config as real workspace-scoped configuration, so that a template
   edited in a workspace affects pages rendered elsewhere while the workspace
   is active and direct config writes join the review, is a planned follow-up
   built on the contrib Workspaces Config module (https://git.drupalcode.org/project/canvas/-/work_items/3592208). That module
   requires Drupal 11.4, while Canvas keeps supporting 11.3, so it will be an
   optional dependency.

4. **Extension points for publish gates.** `canvas` exposes a hook on every
   staged write into a workspace, an alter on the workspace API
   representation, and a publish-time staging latch so listeners can ignore
   the pre-publish subscriber's saves. Review and scheduling are built on
   these in a separate module
   ([ADR 23](0023-workspace-review-and-scheduled-publishing-as-an-optional-sub-module.md)),
   not in `canvas`.

5. **Cross-workspace locks are surfaced.** Core's one-workspace-per-entity
   lock applies everywhere, Main included. Staged writes check ownership
   explicitly (programmatic saves skip validation) and reject foreign-owned
   entities with a 409 naming the owner. The editor gets the
   active-workspace context at boot and the lock in the layout response:
   every editor URL boots through the entity-less route
   (https://git.drupalcode.org/project/canvas/-/work_items/3567161).

   A config draft is locked the same way. Core's tracker does not know
   config drafts, so the same check looks for a fallback row of the entity
   in any other workspace. Editors do not know which Canvas items are
   content and which are config, so there is one rule: one workspace at a
   time until the draft is published or discarded. The editor shows no lock
   notice for config; the second editor's write gets the 409. A staged
   translation shares its config entity's lock: a draft of either one locks
   both, so a write can never partially pass (the parent staged, then the
   translation refused).

   The lock does not cover a Live save from outside any workspace that skips
   validation (Canvas CLI, Drush, config sync), so the 1.x hash-based
   external-edit conflict detection stays, behind `canvas_dev_cd`
   (https://git.drupalcode.org/project/canvas/-/work_items/3591732). The hash
   of the Live copy a content draft started from is recorded in the
   per-workspace metadata store; fallback rows carry it as on 1.x. The
   pending list compares it to the current Live copy, loaded outside the
   workspace. Resolving by keeping the draft advances the recorded hash;
   keeping Live is the workspace discard. As on 1.x, an unresolved conflict
   refuses the publish: the pre-publish subscriber adds the conflict
   violation, and because core dispatches that event for every publish
   surface, the Workspaces UI and Drush are gated too. This applies to config
   drafts as well (refusing publish if the Live entity changed after the draft
   started, which handles concurrent drafts left behind when a workspace
   publishes). One conflicted item (detection is `canvas_page` only for full
   resolution flows) blocks the whole workspace until resolved or discarded.

6. **Management API**: thin wrappers over core to list viewable workspaces
   (label, pending count, access flags), create, delete, and activate
   (a named workspace persists through core negotiation; Main clears the
   session workspace, see decision 1).

   Every workspace-aware endpoint reports workspace problems the same way.
   A workspace ID in the URL that doesn't exist is a 404. A workspace the
   request resolves to or names (session, body, header) that can't be used,
   because it was deleted or isn't the active one, is a 409 with
   `source.pointer: workspace` and an `ErrorCodesEnum` code. An entity
   another workspace owns is a 409 with the `EntityLockedInAnotherWorkspace`
   code and the owner in `meta.workspace`. Refused access, including
   deleting Main, is a 403. Deleting a workspace that has child workspaces,
   which core forbids, is a plain 409.

7. **Update path**, one straight line from 1.x: enable Workspaces, create
   Main, re-key the form violation stores under the Main prefix; make the
   page owner field revisionable; move every key-value draft into Main through the staged
   write path (content → pending revision, config → fallback collection),
   keeping payload, editor and time,
   dropping and logging the rows it does not stage, then empty the store. No role
   changes: Canvas roles keep working in Main with the permissions they
   have, and a site grants core's workspace permissions to the roles that
   should use named workspaces. The migration uses the unchecked workspace
   switch, so update.php needs no workspace permissions.

## Consequences

1. **BREAKING: no per-item publish.** You publish the whole workspace. One
   invalid item blocks it with grouped per-item violations.
2. Drafts are real entities: standard storage, revisions, cache tags,
   authorship, and visibility to other modules, read through core
   negotiation.
3. Non-Canvas changes made in a workspace publish with it, and the review
   manifest lists them.
4. Inside a workspace, every workspace-aware read (views blocks, references,
   menus) sees staged, possibly invalid data. Renderers must tolerate invalid
   field values. Live never activates a workspace.
5. An entity with a Canvas draft, content or config, can't be edited outside
   its workspace until published or discarded. One workspace with a draft of
   a shared config entity, such as the global asset library, blocks every
   other workspace from drafting it. The 1.x hash-based conflict detection stays for
   the Live saves that lock does not cover (decision 5).
6. Publish access to Main is the 1.x publish permission. Publish access to a
   named workspace is core's, where publish maps to the `edit` permissions.
   A site that already uses Workspaces keeps its grants: they decide who
   uses named workspaces, in Canvas and elsewhere.
7. A pattern, folder or component created through the Canvas config API
   still goes Live on creation; only Canvas editor drafts stage.
8. One transaction wraps the whole publish on the Canvas path, so any
   failure rolls back content and the fallback config saves together. Other
   publish surfaces (Workspaces UI, Drush, cron) can publish only workspaces
   without config fallback drafts. This limit goes away if config drafts become workspace-tracked config
   (https://git.drupalcode.org/project/canvas/-/work_items/3592208) or if
   core opens its publish transaction before the pre-publish event. A
   rollback restores the database only: the config factory and the entity
   caches still hold what the publish wrote until they are reset.
9. Core promotes revisions verbatim, and authorship stays the stager's. A
   page created in a workspace is therefore created published: core saves
   an unpublished default revision to Live and a published pending revision
   tracked by the workspace (`WorkspaceProviderBase::entityPresave()` and
   `entityInsert()`), so one workspace publish makes the page live. A page
   created outside a workspace stays unpublished, as on 1.x. The editor
   stages later status changes. Update-access failures are 422 violations,
   not 403.
10. Staged state lives in several stores (pending revisions, fallback and
    metadata collections, form violation stores), kept consistent by the
    one-store-per-target invariant. No draft history; retention is
    latest-only.
11. Workspace switches happen often. A switch can make Layout Builder
    clear block definitions, which triggers component generation, which
    saves config and starts the cycle again. To prevent the recursion,
    generation blocks re-entry and runs outside any workspace, since
    generated components mirror code, not editorial intent.
12. The upgrade is heavy: two module installs, a workspace, a schema change
    on pages, and a key-value migration before editors can work.
13. With no named workspace in the session, Canvas editor requests run in
    Main and all other requests run in Live. Changes made outside the
    editor are then Live changes: they do not join Main and do not wait for
    a Canvas publish. A page with a draft in Main still can't be saved in
    Live (consequence 5): the external API answers such a PATCH with a 409.
14. A site with neither Toolbar nor Navigation shows no active workspace
    outside the editor, as with core Workspaces alone.
