# Workspace-staged auto-save architecture

High-level view of how Canvas stages auto-saves in Drupal core Workspaces
(see [ADR 0022](../adr/0022-stage-canvas-drafts-in-workspaces-the-workspace-is-the-unit-of-publish.md)).
Staging follows the negotiated active workspace: a staged content write is
an entity save inside that workspace, so content drafts become pending
revisions. Config has no workspace-aware storage, so every config draft is a
row in Canvas's per-workspace fallback store until publish (staging config
through the contrib Workspaces Config module is a planned follow-up,
https://git.drupalcode.org/project/canvas/-/work_items/3592208). The Main workspace (`canvas_default`) is
the permanent default the editor activates when negotiation yields none;
named workspaces are parallel units of work. The workspace — not the item —
is the unit of review and publish: `CanvasWorkspacePublisher` calls core
`Workspace::publish()` in one database transaction around the whole publish,
and Canvas's pre-publish subscriber validates every pending change and saves
the config fallback drafts to Live before core promotes anything. It saves them only inside that transaction,
which rolls them back when the publish fails later; a publish from any other
surface is refused while the workspace holds config drafts. A content draft
the storage layer rejected blocks the publish until it is re-saved or
discarded.

Invariant: for any target entity (per type, ID, langcode, and workspace),
exactly one staging store holds the current draft. Auto-save keys are
workspace-prefixed (`{workspace}:{type}:{id}[:{langcode}]`); the key-value
stores are one collection per workspace. Reads resolve a fallback row first,
then the primary store: the one tracked workspace revision for content
(loaded by revision id). A successful persist to the primary store deletes
the shadowing fallback row. Config has no primary store: its drafts are
always fallback rows.

Invalid is not the same as unstorable. Staging never runs entity validation,
so a content draft with, say, an invalid title stores in its primary store
like any other draft. Besides config, the fallback store holds the content
drafts the storage layer refuses to write — most often a draft whose
component tree is invalid, since `ComponentTreeItem::preSave()` validates
component inputs and throws. A rejected row carries the storage layer's
message, and a
content entity whose first draft was rejected is still tracked in the
workspace through a placeholder pending revision of its unchanged state, so
core's lock applies from the first auto-save.
Validation runs once, at publish, over every pending change of the workspace
— and any invalid item aborts the whole publish (all or nothing). A rejected
content draft that validates cleanly still blocks the publish, with its
recorded storage message, until it is re-saved (which retries the primary
store) or discarded.

```mermaid
flowchart TB
    subgraph UI["React editor (ui/)"]
        switcher["WorkspaceSwitcher<br>create / activate workspaces<br>via canvas/api/v0/workspaces"]
        layoutApi["Layout editing<br>PATCH canvas/api/v0/layout/…"]
        pendingApi["pendingChangesApi<br>GET auto-saves/pending<br>POST auto-saves/publish<br>DELETE auto-saves/{type}/{id}"]
    end

    subgraph HTTP["Canvas HTTP API (canvas.api.* routes)"]
        wsCtl["ApiWorkspaceController<br>list, create, delete, activate<br>(canvas_workflows adds<br>review transitions, schedule)"]
        layoutCtl["ApiLayoutController<br>(edit + preview)"]
        autoSaveCtl["ApiAutoSaveController<br>(pending list, publish, discard)"]
    end

    subgraph Core["Auto-save core"]
        converter["ClientDataToEntityConverter<br>converts and validates the draft<br>inside the staging workspace"]
        asm["AutoSaveManager (facade)<br>normalization + hashing,<br>idempotent retries, reset against<br>Live baselines, pending list,<br>translation groups"]
        wsa["WorkspaceAutoSave<br>routes writes per entity type,<br>resolves reads: fallback row →<br>tracked revision,<br>rejects writes for entities locked<br>by another workspace"]
    end

    subgraph Staging["Staging stores (per active workspace)"]
        fallback["Fallback store (key-value)<br>canvas.auto_save.{workspace}:<br>every config draft and<br>storage-rejected content drafts;<br>canvas.auto_save_meta.{workspace}:<br>client instance, draft path, attribution,<br>base hash for conflict detection"]
        ws["Active workspace<br>one tracked pending revision per entity<br>via core Workspaces (latest only);<br>staging never validates"]
    end

    subgraph Publish["Workspace publish"]
        publisher["CanvasWorkspacePublisher<br>Workspace::publish() in one transaction"]
        gate["AutoSaveWorkspacePublishSubscriber<br>pre-publish: validate every pending change,<br>save config fallback drafts to Live (all surfaces);<br>a rejected content draft blocks the publish<br>post-publish: clear staging stores,<br>keep the workspace"]
    end

    live["Live<br>default revisions + live configuration"]

    switcher --> wsCtl
    layoutApi --> layoutCtl
    pendingApi --> autoSaveCtl
    layoutCtl --> converter
    converter -- "saveEntity()" --> asm
    autoSaveCtl --> asm
    asm --> wsa
    wsa -- "content entity" --> ws
    wsa -- "config entity, or the storage<br>layer rejected the write" --> fallback
    autoSaveCtl == "publish the whole workspace" ==> publisher
    publisher --> gate
    gate == "core promotes every tracked<br>revision" ==> live
    asm -. "hash baselines loaded<br>outside the workspace" .-> live
```

Publishing a workspace: Canvas's pre-publish subscriber validates
every pending change (a content draft the storage layer rejected is a
violation of its own) and saves the config fallback drafts to Live inside the
publish transaction, core promotes every tracked revision (sibling
translations and dependent path aliases included), and the post-publish
subscriber clears every Canvas staging store for the workspace. Publishes from
any surface (Canvas API, core Workspaces UI, cron) pass the same pre-publish
gates: Canvas's validation, and — with the optional `canvas_workflows`
sub-module — a review-required workspace must sit in an approved-for-publishing
workflow state. Only a publish through `CanvasWorkspacePublisher` saves config
drafts to Live; the other surfaces publish a workspace with config drafts not
at all. Discard clears staging per translation group, and dependent staged
entities such as URL aliases follow their host through both.

Core's `EntityWorkspaceConflict` lock applies as is: an entity with a draft
in one workspace cannot be saved outside that workspace until the draft is
published or discarded. Canvas therefore converts and validates every draft
inside the staging workspace. The lock skips programmatic saves, so the 1.x
external-edit conflict detection stays behind `canvas_dev_cd`: the metadata
store records the hash of the Live copy a draft started from, the pending
list reports a `conflict_id` when the current Live copy (loaded outside the
workspace) hashes differently, and resolving advances the recorded hash or
discards the draft. The pre-publish subscriber refuses to publish a workspace
holding an unresolved conflict, whichever surface asked.
