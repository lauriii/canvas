# 39. Extensions contribute data to the editor over `postMessage()`

Date: 2026-12-09

## Status

Accepted.

## Context

ADR 0009 runs extensions in an iframe and lets them talk to Canvas with `window.postMessage()`. An extension can read data from the editor: the preview HTML and the selected component. It cannot add anything to the editor's own UI. It cannot mark a component in the Layers panel, offer an action on a component, or select a component.

Extensions that need this reach into objects the Canvas UI puts on `drupalSettings.canvas`, such as the Redux store, `layoutUtils` and `componentSelectionUtils`. These run in the editor's window, so they work only for code that Canvas loads into that window, not for an extension in an iframe. They also expose the editor's internals: a change to the store's shape or to a selection function breaks the extension without notice.

Layer rows already show facts that Canvas features provide: short notes, shown as an icon with a tooltip at the end of a component's row, and menu items, offered first in the component's context menu (in the Layers panel and in the preview). An extension needs the same two things, and a way to select a component.

Only one extension is open at a time, and its iframe exists only while it is open. Opening another side panel closes it.

## Decision

### 1. Contributions are data messages

An extension contributes to the editor by posting a message `{ type: 'canvas:contribute:<point>', payload }` to its parent window. There are two contribution points:

- **`layerFacts`.** The payload maps component instance UUIDs to arrays of facts: `{ "<uuid>": [{ "tone": "warning" | "info", "label": "…" }] }`. Each fact is shown on the component's Layers row, as a warning or an info icon whose tooltip and accessible name is the label. Each message replaces every fact the extension contributed earlier, so an empty object removes them all.
- **`componentActions`.** The payload is an array of actions: `[{ "id": "…", "label": "…", "appliesTo": ["<component ID>", …] }]`. Each action is offered as a menu item, with its label, in the context menu of the components it applies to. `appliesTo` lists component config entity IDs, such as `sdc.my_theme.card`, without a version. Without `appliesTo`, the action applies to every component. Each message replaces every action the extension contributed earlier.

Contributions are data only. An extension never sends markup, styles or code to the editor, and never receives the editor's DOM, store or components. Canvas validates each payload and drops what does not match the shapes above.

### 2. Actions call back with a message

When the user picks an action, Canvas posts `{ type: 'canvas:action:<id>', payload: { uuid } }` to the extension's iframe, with the UUID of the component the menu belongs to. The extension then does the work itself.

An extension changes data only through Canvas' HTTP APIs that are opened to external callers and authenticated with OAuth2 (ADR 0009). There is no message that changes the layout, the component inputs or any other data.

### 3. Selection is a command message

An extension selects a component by posting `{ type: 'canvas:command:select', payload: { uuid } }`. Canvas selects it as a click in the editor does: the selection and the URL change together. Canvas ignores a UUID that is not in the current layout.

### 4. Contributions come only from the open extension

Canvas accepts contribution and command messages only from the open extension's iframe, from the origin of the extension's URL. An extension contributes only while it is open: Canvas does not load extensions in hidden iframes. A hidden iframe for each extension would load every extension's page on every editor load, whether the user uses it or not, and would need its own lifecycle and data subscriptions.

- An extension's actions are removed when it closes, because nothing would receive the action message.
- An extension's facts stay after it closes, until it contributes facts again, or the editor reloads. Opening another side panel, such as Layers, closes the extension, so facts that left with it could never be seen next to the rows they describe. Facts are the result of the extension's last contribution: they do not follow later edits.

The facts of several extensions are kept apart: each extension's message replaces only its own facts.

### 5. The extensions library wraps the messages

The `@drupal-canvas/extensions` package offers a function per message: `contributeLayerFacts(facts)`, `registerComponentAction(action, onSelect)` and `selectComponent(uuid)`. `registerComponentAction()` keeps the extension's actions, posts all of them on each change, and calls `onSelect(uuid)` for the action's `canvas:action:<id>` message. It returns a function that removes the action.

### 6. In-process globals stay internal

`drupalSettings.canvas.store`, `drupalSettings.canvas.layoutUtils`, `drupalSettings.canvas.navUtils` and `drupalSettings.canvas.componentSelectionUtils` are internal, as ADR 0009 states. `componentSelectionUtils` is deprecated in favor of `selectComponent()`.

`drupalSettings.canvas.styleExtensions` stays the one allowed in-process extension point (ADR 0009), and does not move to messages. Its decorations render inside the Style tab, which is not a Layers row or a context menu, and they must update with each style change without a message round trip.

## Consequences

- Extensions can mark components in the Layers panel, offer actions on components, and select components, without access to the editor's internals.
- Each new place in the editor that extensions may contribute to needs a new contribution point, decided by an amendment to this ADR. Contribution points carry data, so Canvas keeps control of its own UI.
- An extension must be open to contribute. Facts left by a closed extension can be out of date.
- Extensions that use `componentSelectionUtils` should move to `selectComponent()`. The global keeps working until it is removed.
