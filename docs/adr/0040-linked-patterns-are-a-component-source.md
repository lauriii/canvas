# 40. Linked patterns are a component source

Date: 2026-12-09

## Status

Accepted.

## Context

A pattern is a reusable component tree. Inserting a pattern copies its tree into the tree being edited. Later changes to the pattern do not reach the copies. To fix a shared element in every place it is used, such as a call to action, a site builder must find and edit every copy.

A site builder needs a second way to use a pattern: placing it by reference, so that every place shows the pattern's current tree.

Canvas already has one abstraction for "something that renders in a component tree": the component source. A component source brings the component audit (where is it used), config dependencies, the config import validator that blocks deleting configuration that content still uses, and the `fallback` source that keeps a tree working when that configuration is deleted anyway.

Patterns are config entities. They are not translatable. Content of a translatable bundle, and the content template for such a bundle, store a value per language.

## Decision

### 1. A `pattern` component source

Each pattern gets one Component config entity, `pattern.<pattern ID>`, from a `pattern` component source. Saving a pattern creates or updates it. Its label is the pattern's label. Its component instances are "linked patterns".

A linked pattern has no settings, no explicit inputs and no slots. Its version therefore never changes: editing the pattern changes what every linked pattern renders, not the component's version.

The Component's status follows the pattern's status. A disabled pattern is hidden from the patterns library, so its Component is disabled too, like a disabled code component's. Linked patterns that are already placed keep rendering.

### 2. Rendering

A linked pattern renders the pattern's current tree, with the pattern as a cacheability dependency, so saving the pattern invalidates every page that links to it.

In a preview, a linked pattern renders the pattern's auto-saved draft when that draft is valid, and the saved pattern otherwise. The pattern's own components render without the annotations that make component instances selectable in the editor: the editor treats a linked pattern as one leaf. The pattern is edited in the pattern editor.

### 3. Dependencies and deletion

The Component of a linked pattern depends on its pattern. Deleting a pattern that is not linked anywhere deletes its Component too. Deleting a pattern that is still linked switches its Component to the `fallback` source, like any other component whose configuration is deleted. A config import that deletes a pattern that is still linked is rejected, like a config import that deletes any other configuration that a used component depends on.

### 4. No cycles

A pattern may not link to itself, directly or through other patterns. Validation rejects such a pattern tree, reading the other patterns as saved. A config import that creates such a chain is rejected, reading the other patterns from the imported configuration.

A tree that bypasses both, for example by writing configuration directly, still renders: rendering stops at a pattern that is already being rendered, renders nothing in its place, and logs a warning. It also stops at a maximum nesting depth.

### 5. Not in translatable content

A linked pattern may not be placed in content of a translatable bundle, nor in a content template for a translatable bundle. A pattern has one value, so every translation would show the same content, and translators could not change it. Inserting a copy of the pattern stays possible there, unless the pattern itself contains linked patterns: the copy keeps them, so it is rejected too. Making patterns translatable is a separate decision.

Page variants and patterns may contain linked patterns. A pattern copied into a tree keeps the linked patterns it contains.

### 6. Copy stays the default

Inserting a pattern by copy stays the default. Linking is a second choice in the editor. Linked pattern components are not listed in the component library: they are inserted from the patterns library.

## Consequences

- A change to a pattern reaches every place that links to it, without editing each copy.
- Linked patterns reuse the component audit, config dependencies, the config import validator and the `fallback` source, instead of a parallel mechanism.
- Every pattern adds one Component config entity, which configuration exports include.
- Content editors cannot change a linked pattern's content in place. A linked pattern is locked in the editor, and changing it needs permission to edit patterns.
- Translatable content cannot link to patterns until patterns are translatable.
- Deleting a pattern that content still links to leaves `fallback` components in that content, which render an empty placeholder.

## Amendments

### 2026-12-09: The editor inserts, edits and detaches linked patterns

A pattern's menu in the patterns library offers **Insert linked** next to **Insert**, which still copies. Dragging a pattern still copies it. The layout API advertises whether the edited entity may link to patterns as the entity-level `patterns.link` capability of ADR 0037, computed by `PatternComponent::isTranslatableHost()`, the function that the tree structure validator calls (§5). When it is false, **Insert linked** is disabled and names the reason, and so are **Insert** and dragging for a pattern that contains linked patterns, because the copy keeps them (§5). In the pattern editor, **Insert linked** is disabled for the edited pattern, and both inserts for a pattern that links to it directly (§4). Longer cycles are left to the server.

A linked pattern is a locked leaf in the editor: the Layers panel and the preview name tag mark it with a link icon, and the component instance form explains how to change it instead of showing inputs. Its menu offers **Edit pattern**, which opens the pattern editor and needs permission to edit patterns, and **Detach from pattern**, which replaces it with a copy of the pattern's tree, with new UUIDs, at the same position. Detaching is one undo step, and it needs the same capability as removing the linked pattern. The copy is made from the saved pattern, which the editor fetches again when detaching: publishing a pattern edit may have changed it since the editor loaded the patterns. A pattern's unpublished draft, which the preview shows when it is valid, is not copied.
