# 27. Component styles on the core Style API

Date: 2026-11-21

## Status

Accepted (experimental: behind `canvas.settings:experimental.styles`, and
active when core provides `plugin.manager.style` or the
`canvas_style_polyfill` module is installed)

## Context

Site design owners need a safe way to let editors change how a component
looks, within options they approve. Without one, every component invents its
own enum props (`tone`, `spacing`, `align`), named differently each time,
mixed in with content, and invisible to tools.

Drupal core is adding a Style API (`#3517033`, code in `#3631482` and
`#3631504`). Themes and modules declare mutually exclusive options in
`{provider}.utilities.yml`, and core applies a selection through the `#styles`
render property. UI Styles 2.x is being rebuilt on it, and Display Builder
stores per-node selections in the same shape: a map of style ID to option ID.

## Decision

1. **Adopt the core Style API, and polyfill it until core ships it.**
   Canvas introduces no parallel format: themes write core's
   `{provider}.utilities.yml`. `ComponentStyles` reads definitions through
   `StyleSourceInterface`. `CoreStyleSource` is registered when core provides
   a `plugin.manager.style` of the shape Canvas expects. Only it and
   `StyleHooks` (which adds style libraries) use core's Style API types.
   Otherwise the separate `canvas_style_polyfill` module registers a source
   that reads the same files with core's defaults. It never runs beside core:
   once core has the API, the polyfill registers nothing and the status
   report says it can be uninstalled. Deleting it later changes nothing else
   in Canvas and no stored data. It does not polyfill `themes.yml`, modes, or
   `hook_style_alter()` for other modules, which Canvas does not use.
2. **Store a `styles` field prop per instance.** It is the eighth column of
   `component_tree`, in the synchronized `tree` column group, so every
   translation shares one look. It is added by `canvas_update_11201`, a
   `hook_update_N` rather than a post-update, because field tables are built
   from code and any entity load selects the column once the code is
   deployed. Config trees store `styles` as an optional mapping, sorted and
   omitted when empty, so exports do not change for unstyled instances. A
   value is an option ID, or option IDs keyed by breakpoint (ADR 0034).
3. **Which components accept styles.** Component settings `styles` holds a
   list of style IDs or `['*']`. Every component opts in: a missing value
   means none, so editors only see styles the component's author chose, and
   a theme's full utilities list never floods every component. SDCs opt in
   with `thirdPartySettings.canvas.styles`, code components with `styles` in
   `component.yml`. Blocks have no declaration yet and accept none unless a
   site builder sets the Component's settings. Settings equal to the default
   are excluded from the version hash, so enabling styles creates no new
   component versions.
4. **Validate shapes only** (amended 2026-12-09: new or changed entries are
   judged). Unavailable or no-longer-accepted entries are kept, filtered out
   before anything renders, reported by data health, and recoverable in the
   editor. Every instance is filtered against the component's active version,
   whatever version it records, and the Style tab reads the same version
   (2026-12-07). A theme switch never blocks saves. This deliberately differs
   from UI Styles' `selected_mapping`. An SDC's declaration shape is checked
   when it is discovered, against `component-metadata.schema.json`: a
   malformed one makes the SDC ineligible, with the reasons at
   `/admin/appearance/component/status`. Style IDs the site does not provide
   are not a shape error (2026-12-07).
   The AI assistant's `place_components` and `edit_components` tools are
   stricter than storage (2026-12-09): they refuse a style value that
   `ComponentStyles::degraded()` reports or `restoreUnchangeable()` would
   drop, with the reason and the options the component offers, so the model
   can correct itself. They judge against the draft brand kit, as the Style
   tab does. Storage stays lenient for the entries a write does not change.
   **Write-time judgment (2026-12-09).** The layout API and the config API
   judge each entry that a write adds or changes, with
   `ComponentStyles::degradedChanges()`: against the component's active
   version and the draft brand kit, as the Style tab and the AI tools do. Only
   the breakpoint values that changed are judged. An entry it reports, except
   one that renders through a `fallback`, gets its previous value back, or is
   removed when it is new, after the style permissions are applied. A fallback
   at one breakpoint does not exempt a value at another breakpoint that does
   not render. The response lists the instance in `stylesRestored` with the
   reason `unavailable_choice`, and the editor says the choice is not
   available for this component. Unchanged entries keep the lenient rule, so a
   theme switch or a brand kit edit still never blocks or changes a save. A
   value that moves between the root and a part (ADR 0033 decision 6) keeps
   its style ID and value and leaves its old key, so it is not judged as a new
   choice. Every entry of a new instance, such as a pattern insert or a
   duplicate, is judged. Stripping and reporting, rather than a 422, keeps
   auto-saves working: they POST without validation, and the editor shows a
   failed POST poorly.
5. **Rendering.** For SDCs and blocks, Canvas merges each option into
   `#attributes` itself, with core's algorithm
   (`StyleDefinition::applyOrBubbleOnArray()` for local targets), instead of
   setting core's `#styles`. Output is identical with either source, which
   the published markup of the reference design system confirms. Code
   components get React's standard `className` and `style` props, and
   read option IDs with the `useStyleOptions()` hook from `drupal-canvas`.
   It is a hook, not a prop, so a props spread can never leak it into the
   DOM. The selection travels to the island renderer in an internal prop that
   is removed before the component receives its props.
6. **Headless.** Code component elements carry `styles` and `attributes`
   (`class`, `style`) only when the client advertises the `styles` capability
   in `Canvas-Client-Capabilities`, so pinned front ends never see new keys.
   `@drupal-canvas/json-render` accepts unknown element keys before any
   Canvas release can emit them.
7. **Site style libraries.** `canvas.style_library.*` config entities hold
   styles in core's utilities format for sites without a theme (for example
   Acquia Source). They are registered with core through `hook_style_alter()`
   (a deriver cannot be used: derivative IDs contain `:`) and treated as
   untrusted: options may only set `class`, `style`, `data-*` (not those htmx
   or Drupal act on), or `aria-*`, and `library` is rejected. Extensions win
   collisions. A CLI push saves, and so publishes, a library. The brand kit
   saves drafts (auto-saves): Canvas resolves styles itself (§5), so previews
   apply draft libraries without core seeing them, and publishing a library
   also publishes the global CSS that builds its classes. Removing a style or
   option that content or a draft uses fails validation. A style ID made only
   of digits fails validation too, and the polyfill skips one from a
   `*.utilities.yml` file: PHP keeps such array keys as integers, which break
   code that expects string style IDs (2026-12-09).

   **Cascade contract (2026-12-09).** The CSS Canvas builds for option
   classes, in the browser (`useCompileCss()`, used by `useRebuildGlobalCss()`)
   and in the CLI (`buildTailwindCss()`), is Tailwind output in
   `@layer utilities`. The one exception is a class whose full name, variants
   included, ends with an entry in `UNLAYERED_DISPLAY_UTILITIES`: it stays
   unlayered, so `hidden`, `md:block`, and `lg:grid` can override Drupal
   System's unlayered `.hidden`. The match is by suffix, so it also covers
   classes that are not display utilities, such as `overflow-hidden`,
   `overflow-x-hidden`, `border-hidden`, `outline-hidden`, and
   `backface-hidden`. Unlayered classes compete with theme CSS by specificity
   and source order. For every other option class, unlayered theme and module
   CSS for the same property wins, whatever its specificity. A theme that wants
   options to win declares the layer order of Canvas's CSS
   (`@layer properties, theme, base, components, utilities;`) and puts its
   rules in `components`, so the order holds wherever its CSS loads.
   `attribute: style` options are inline and win over both, unless the theme
   uses `!important`. CSS a theme or module ships for its own styles (their
   `library`) is outside this contract. Moving option CSS to another layer, or
   out of one, breaks themes that rely on this order.

## Consequences

- Canvas shares one design vocabulary with core, UI Styles, and Display
  Builder; UI Suite themes work in Canvas unchanged.
- The endpoint (`/canvas/api/v0/styles`), the headless keys, and the CLI file
  format are experimental until core commits the Style API; expect one
  rework of `ComponentStyles` if core changes.
- PHP and JavaScript resolve selections identically; shared fixtures in
  `packages/drupal-canvas/src/styles.fixtures.json` keep them from drifting.
- Component-specific variants stay enum props: style IDs are global, so a
  component can only narrow a style's options, never add its own.
- A localized look needs asymmetric translation, which is out of scope.

## References

- OpenSpec change `core-style-api` in the canvas-specs repository.
- `\Drupal\canvas\Style\ComponentStyles`
- `packages/drupal-canvas/src/styles.tsx`
