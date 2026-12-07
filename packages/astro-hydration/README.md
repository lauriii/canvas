# Astro Island Hydration Library

The purpose of this library is to build the necessary Astro files for the JS
component source plugin to power in-browser JS components in Canvas.

## Why Astro?

[Astro](https://astro.build/) can bundle JS components from any JS rendering
framework. Using Astro's special `<astro-island/>` tag and hydration script, we
can render JS components server-side and hydrate them by attaching the necessary
Astro code.

## How it works

This directory is an Astro project and is defined as an
[npm workspace](https://docs.npmjs.com/cli/v7/using-npm/workspaces) in
ui/package.json. It is built as part of Canvas UI's build process.

The build emits content-hashed assets and two manifests. Drupal uses
`dist/import-map.json` for bare imports and `dist/.vite/manifest.json` to
resolve library files, preloads, and server-side rendering modules. Deploy both
manifests with the generated assets.

The hydration library loads Astro's setup and Canvas's island element in a
classic script. Its stylesheet applies `display: contents` to the islands.

---

Relevant reading:
[Islands architecture](https://docs.astro.build/en/concepts/islands/)

## Canvas island client renderer

`src/lib/canvas-client.ts` wraps Astro's Preact client renderer so every Code
Component island renders inside the `drupal-canvas` context and JSON:API client
providers, configured from `drupalSettings.canvasData.v0` and the island's own
`data-canvas-preview` attribute (one wrapper per island element and component).
Mounted islands re-read the settings when an update is announced: Drupal's AJAX
`settings` command after it merged a response's settings (the renderer wraps
`Drupal.AjaxCommands.prototype.settings`, since core attaches no behavior for a
settings-only response), Drupal's behavior attachment, the
`drupal-canvas:settings-updated` event dispatched on `window`, or a call to
`notifyCanvasSettingsUpdated()`. The `canvas/astro.hydration` library depends on
`core/drupal` so the connection is made when the renderer evaluates.
