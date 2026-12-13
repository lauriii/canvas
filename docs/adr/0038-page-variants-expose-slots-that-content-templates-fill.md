# 38. Page variants expose slots that content templates fill

Date: 2026-12-09

## Status

Proposed.

## Context

A page variant renders the whole page, and a content template renders the route's entity where the variant's "Page content" marker sits (see ADR 0019). A content template can place output only there. Chrome that belongs to one kind of content, such as a hero band above the main column or a sidebar for one bundle, sits outside the marker, so it needs one variant per bundle, each a near copy of the others.

A variant cannot show a field of the page itself: it renders on routes of every entity type and bundle, so only prop sources that work for every host entity are allowed in its tree. A content template knows its bundle, so its trees can bind fields.

ADR 0022 already defines how a component tree exposes a slot: an entry keyed by a stable machine name names a component instance and one of its slots, plus a label. The components already in the slot are its default content, and a filler replaces them entirely.

## Decision

1. **Variants expose slots with the content template shape.** A page variant has `exposed_slots`: a mapping keyed by a slot machine name, each entry holding `component_uuid`, `slot_name` and `label`, the same entry shape as a content template's exposed slots. The key is the slot's stable identity. No field backs a variant's exposed slot, so its key is a plain machine name, not a field name, and variant slot names and content template slot field names are separate namespaces. Labels are translatable like other labels.
2. **Existing children are the default.** The components a variant places in an exposed slot are that slot's default content. A fill replaces the default entirely. Without a fill, or with an empty fill, the slot renders its default.
3. **Shared validation, plus one variant rule.** A variant's exposed slot must name a component instance in the variant's tree and a slot that its component defines. A slot cannot be exposed twice, and an exposed slot's host component cannot sit inside another exposed slot. These rules are the same as for content templates. The content template rules about entity type, view mode and backing fields do not apply to variants. One rule applies only to variants: an exposed slot's subtree must not contain the "Page content" marker, because a fill would replace the marker and the page would lose its main content.
4. **Content templates fill, nothing else, in the first version.** Only a content template fills a variant's exposed slots, and only when it selects that variant explicitly. A template that follows the site default has no configuration dependency on the variant, so a change of the default would silently move its fills to another variant. The template stores its fills separately from its own tree, keyed by the variant's exposed slot name, and its fills may bind fields like the rest of the template. A fill for a slot that the variant does not expose renders nothing and is kept, so exposing the slot again restores it. Canvas pages do not fill variant slots, because that needs per-page storage.
5. **Rendering injects fills.** The variant renders its tree with each fill injected into its exposed slot, by the same subtree injection that merges per-entity content into a content template's exposed slots. A fill whose component instance UUIDs collide with the variant's tree is not merged: the slot renders its default content and an error is logged.
6. **Detaching keeps content.** Detaching an exposed slot drops its mapping entry only. Deleting the component that hosts an exposed slot drops that entry too. The content of the slot, and every content template's fill for it, stay.
7. **The variant editor reuses the template editor's slot actions.** A slot's menu exposes it, relabels it and detaches it, as in the content template editor. A slot that holds the "Page content" marker cannot be exposed.

### Rejected alternative: a variant slot marker

A `marker.variant_slot` component with one `default` slot would mark a fillable place in the tree. Its per-instance slot name cannot be a source setting, because settings live on the shared Component's versioned properties. It would need an explicit input, which markers do not have, or one Component per slot name. It would also need its own update path and its own creation next to the "Page content" marker's, and default-content semantics of its own next to those of ADR 0022. That is a second mechanism for what exposed slots already express.

## Consequences

- Per-bundle chrome no longer needs one variant per bundle: one variant exposes a slot, and each bundle's content template fills it, with field bindings.
- A variant keeps its own default content in each exposed slot, so pages and templates that do not fill a slot render as before.
- An exposed slot's machine name cannot change without orphaning every template's fill for it; the label stays editable.
- Component instance UUID uniqueness spans the variant's tree and every fill rendered into it. Rendering falls back to the slot's default when a fill collides.
- Filling a slot requires selecting the variant explicitly in the content template, one more step for site builders who use the site default.
- Rendering a filled variant loads the route entity's content template, which is cached configuration.

This decision amends ADR 0019, whose variants gain exposed slots next to the "Page content" marker, and ADR 0022, whose statement that page variants do not use exposed slots no longer holds.

## Amendments

### 2026-12-09: How content templates store and edit fills

A content template stores its fills in `variant_slot_fills`, separate from its own `component_tree` and keyed by the variant's exposed slot machine name. Reserved root slots inside `component_tree` were rejected: they would mix two render targets in one tree, and every consumer of the tree would have to skip them. Each fill is a component tree validated like the template's tree, so it may bind the template's fields, and config export position-encodes its keys like the tree's. A fill's component instance UUIDs must not occur in the template's tree, in another fill or in the selected variant's tree. Only a full view mode template fills a variant, because only its selection renders the page chrome. The config health check reports fills that no exposed slot renders. In the template editor, each exposed slot of the selected variant is a layout region of its own beside the content region, shown where the slot renders in the preview.
