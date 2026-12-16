# 37. The server advertises the editor capabilities it enforces

Date: 2026-12-10

## Status

Proposed.

## Context

The server refuses some layout edits, and quietly undoes others:

- A page variant must hold exactly one "Page content" marker, and no other component tree may hold one. Removing the marker, or a component that contains it, leaves none. Duplicating it adds a second one. Pasting a copy of it, or saving it in a pattern, puts it in a tree that may not hold it, or adds a second one.
- In a non-default translation of a content entity whose exposed slot field shares its tree with all translations, the slot's structure (which components, in which order, in which slots) may only change in the default translation. A changed structure is refused with a 403 response. Removing, duplicating, inserting, moving and reordering components in the slot all change its structure, and so do overriding the slot and reverting the override.
- Styles are shared by all translations, and need the "use component styles" permission. Custom style values need the "use custom style values" permission. A write that changes styles it may not change gets the previous styles back.

When a client decides these rules on its own, from component types and from the translation, two copies of each rule exist, and they drift apart. When the client offers an operation the server refuses, the editor shows an error screen instead of a disabled control, for example when a translator rearranges a synchronized slot. When the client hides an operation the server allows, the editor is stricter than the site's configuration.

## Decision

1. **The layout API advertises capabilities.** Every layout response (GET, POST and PATCH) carries a top-level `capabilities` object, computed for the current user, entity and translation after the write:

   ```json
   {
     "capabilities": {
       "regions": { "<region id>": { "structure": true } },
       "nodes": { "<component instance UUID>": { "remove": true, "duplicate": true, "copy": true } },
       "style": { "use": true, "custom": true }
     }
   }
   ```

   `regions` has an entry for every region in the layout, and `nodes` an entry for every component instance in it, markers included. For GET and PATCH, the layout is the response's `layout`. A POST response carries no `layout`, so its entries cover the submitted layout as written. `capabilities` sits next to `layout`, not inside a layout node: layout nodes are posted back, and `capabilities` is not. The POST body schema accepts a `capabilities` key, as it accepts the other response-only keys (`isNew`, `translations`, `resolvedPageVariant`, `pageVariant`), so a GET response can be posted back as it is. The server ignores it and computes the capabilities itself. Each response's `capabilities` replaces the client's previous map as a whole. It is never merged into it.

2. **Each capability names its enforcer**, and that enforcer is the only code that computes it:

   | Capability | False when | Enforcer |
   |---|---|---|
   | `regions[id].structure` | The region is an exposed slot field of per-content editing, the entity is a non-default translation, and the field's tree is shared by all translations (not translatable, or translatable with a synchronized tree). | The structure check in `ApiLayoutController::writeSlotRegions()`. |
   | `nodes[uuid].remove`, `nodes[uuid].duplicate` | The node, or any node in its slots, is the "Page content" marker (`Marker::PAGE_CONTENT_COMPONENT_ID`). | `PageVariantHasContentMarkerConstraint` (exactly one marker per page variant tree), and the layout API's page variant identity check, which refuses a submitted tree whose marker UUIDs are not exactly the variant's one marker. |
   | | The region that contains the node has `structure: false`. | The structure check in `ApiLayoutController::writeSlotRegions()`. |
   | `nodes[uuid].duplicate`, `nodes[uuid].copy` | The node is the empty slot marker (`Marker::EMPTY_SLOT_COMPONENT_ID`). | `ComponentTreeStructureConstraint`, which allows the empty slot marker only as the sole root of an entity's exposed slot field. |
   | `nodes[uuid].copy` | The node, or any node in its slots, is the "Page content" marker. | `PageVariantHasContentMarkerConstraint`, the page variant identity check, and the `ComponentTreeMeetsRequirementsConstraint` rule that forbids the marker in every other component tree (content entities, patterns and content templates). |
   | `style.use` | The entity is a non-default translation, or the user lacks "use component styles". | `ComponentStyles::restoreUnchangeable()` |
   | `style.custom` | The user lacks "use custom style values". It only matters when `style.use` is true. | `ComponentStyles::restoreUnchangeable()` |

   A capability is false when any of its rows applies. The enforcer's condition is extracted into a function that both the write path and the capability computation call. A capability is never computed from a copy of the condition. `nodes[uuid].remove` of the empty slot marker is false too, by decision 8.

3. **`copy` gates every operation that places a copy of the node's subtree elsewhere:** Copy, and Create pattern. Pasting is an insert into the target region (decision 4). A region lock does not make `copy` false: copying reads the node, and only the paste writes.

4. **Style is entity-level.** `style` applies to every component instance in the response. It gates the Style tab and the style clipboard. Style limits per component and per style, and the brand kit's choices, stay in the component list and the Style tab (ADR 0027, ADR 0031): they narrow the values offered, and are not refusals of an operation.

5. **Region structure gates every structural operation.** The server refuses a structure change only through the structure of the region it changes, so there is no per-node `move`, `insert` or `reorder`. The client derives these from `regions[id].structure`:

   - inserting, pasting and duplicating into a region, and moving or reordering within it, need that region's `structure`;
   - a move between regions needs `structure` of both regions;
   - overriding an exposed slot and reverting the override need the slot region's `structure`.

   `nodes[uuid].remove` and `nodes[uuid].duplicate` already include the containing region's `structure` (decision 2), so the client does not combine them again.

6. **The Canvas field region advertises `structure: true` until a server-side lock exists.** The layout API does not refuse a structure change to the Canvas field in a non-default translation, so the region does not advertise a lock. A lock on that structure is a behavior change. It is enforced on the server first, and then advertised through `regions[id].structure` by amending this ADR. Today, a structure change in a non-default translation of a Canvas field whose tree all translations share has these results:

   - The layout API stores it in that translation's auto-save draft. The pending changes list does not show that draft, and it is not published on its own.
   - Publishing the default translation's draft publishes the translation's draft with it. The default translation's structure is then synchronized to the translation, so the translation's structure change is lost. The translation's translated inputs stay at their positions, so they can end up on other component instances.
   - Saving the translation outside the editor, through the entity API (for example, from a translation module), copies its structure to every translation. This applies when changes to untranslatable fields are not limited to the default translation. Canvas's content language settings form keeps that limit off for Canvas pages, but a content moderation workflow on the bundle turns it on. When it is on, entity validation reports a core `ContentTranslationSynchronizedFieldsConstraint` violation.

7. **Defaults for UUIDs without an entry.** Between a client-side insert and the next response, a node has no entry. A node that the client inserted gets `remove`, `duplicate` and `copy` as true, unless it or any node in its slots is a marker (any `marker.*` component), or its region has `structure: false`. Those cases get false. Any other UUID without an entry is denied. A region without an entry is treated as `structure: false`. A node with an entry that is, or holds, a marker gets false too, whatever its entry says: a client-side move may have put a marker in its slots since the entry was built. This is only ever stricter than the server.

8. **The empty slot marker is managed by the editor, not by editors.** The editor adds the empty slot marker when an overridden slot becomes empty, and removes it when content is added to that slot. Its entry in `nodes` is all false. `duplicate` and `copy` are false by decision 2. `remove` is false because removing the marker turns an empty override into no override: that is the slot's revert, which is a region operation gated by `structure` (decision 5). This is the only capability value without a refusal of its own.

9. **The client gates operations on capabilities only.** The context menu (Delete, Duplicate, Copy, Paste, the style clipboard, Create pattern, Move), keyboard shortcuts, drag and drop, the component library's insert targets, the slot override and revert controls, and the Style tab ask the capabilities. The client still uses component types for presentation, such as a marker's icon or label, but not to decide whether an operation is allowed.

10. **Per-prop translatability is out of scope.** Which inputs a non-default translation may change is enforced per prop, by `ComponentTreeSymmetricalTranslationConstraint`. It refuses changed inputs, not layout operations, so it does not fit a per-node or per-region capability. A per-prop capability is added only by amending this ADR.

11. **A capability is added only together with the server function that enforces it.** A component source or extension that needs a new capability (for example, block settings that only some users may change) amends this ADR with the new key, its enforcer, and its default for UUIDs without an entry. A capability without an enforcer is never advertised: the client may style an operation for presentation, but it does not decide whether the operation is allowed.

## Consequences

- The client and the server cannot disagree on these rules: both call the same function. A rule changed on the server reaches the editor without a client change.
- Translators of synchronized per-content slots see disabled structure controls, including Delete, Duplicate, Move and the slot override and revert controls, instead of an error screen.
- The response grows with every component instance. Capabilities depend on the user and the translation, so a layout response is not cacheable across users.
- The client relies on the server for these rules. A client that ignores `capabilities` still gets the same refusals and restored styles as before.
- Translators of a Canvas field whose tree all translations share are offered structure controls (decision 6). The editor shows their structure changes in the translation's draft, but publishing does not keep them.
- Adding a refusal to the write path without a capability is allowed, but the editor offers the operation until the capability is added.
- Optimistic inserts and moves use decision 7 until the next response, so a subtree with a marker is never briefly offered for removal, duplication or copying.
- The editor stores the last response's `capabilities` in the layout model, outside undo history. It reads them only through `selectNodeCapability()`, which applies the defaults of decision 7, `selectStyleCapability()`, and `selectRegionStructure()` with its path and instance variants `selectPathStructure()` and `selectNodeRegionStructure()`. Before the first response, every region is locked and styles may not change.

## Amendments

### 2026-12-09: Linking patterns

`capabilities` has an entity-level `patterns` object: `{ "link": true }`. `patterns.link` is false when the edited entity is content of a translatable bundle, including a Canvas page, or a content template for such a bundle. Its enforcer is the linked pattern check of `ComponentTreeStructureConstraint`, which calls `PatternComponent::isTranslatableHost()`; `LayoutCapabilities::compute()` calls the same function. Like `style`, it is not per node, and before the first response linking is not allowed. The editor reads it through `selectPatternLinkCapability()`. See ADR 0040.

## References

- ADR 0019: page variants replace theme global regions
- ADR 0022: exposed slots store per-entity content in per-slot fields
- ADR 0027: component styles on the core Style API
- `PageVariantHasContentMarkerConstraint`, `ComponentTreeStructureConstraint`, `ComponentTreeSymmetricalTranslationConstraint`, `ComponentTreeMeetsRequirementsConstraint`
- `ApiLayoutController::writeSlotRegions()`, `ComponentStyles::restoreUnchangeable()`
- `LayoutCapabilities::compute()`, which calls the extracted conditions: `LayoutCapabilities::isSlotStructureLocked()`, `Marker::pageContentMarkerUuids()` and `ComponentStyles::styleAccess()`
