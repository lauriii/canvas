# 34. Style values can differ per breakpoint

Date: 2026-11-22

## Status

Accepted. Implemented for class patterns (`responsive: property` is not implemented yet).

## Context

Visual site builders commonly let an editor set a value per breakpoint: a hero's headline is Huge on desktop and Large on phones. Canvas stores one value per selection key, and ADR 0027 reserved per-breakpoint objects with a `base` key (validation rejects them today with "not supported yet").

Parts (ADR 0033), brand kit colors (ADR 0032), and custom values all multiply with breakpoints, so the storage and rendering shape needs settling before more builds on top.

The hard part is rendering, not storage. Core's options are fixed strings: `ts-display--l` has no phone variant unless the theme writes one, and a utility framework spells it differently (`md:text-xl` in Tailwind, `text-md-xl` in Bootstrap).

## Decision

1. **Storage:** a selection value is a string (every breakpoint) or an object keyed by breakpoint, with `base` required: `{"heading.display_size": {"base": "l", "md": "xl"}}`. Values cascade upward from `base`, mobile first (min-width), as Tailwind does. Every value form (option ID, `=` custom value, `canvas-color:` reference) is allowed per breakpoint.
2. **Breakpoints come from Canvas viewports**, not the theme's breakpoints file: they are what the editor previews. Each has an ID (`md`), a min-width, and a label. A theme can map them to its own media queries.
3. **A style says how it goes responsive**, in its Canvas extension (the same place as `tokens` and `custom`):
   - `responsive: { class: '{breakpoint}:{value}' }` for utility frameworks, where a breakpoint prefix produces a different class. Canvas emits one class per breakpoint, from the pattern.
   - `responsive: property` for styles whose options set custom properties, the Tessera pattern. Canvas emits the base class, plus `--{property}-{breakpoint}` values in the inline style, and the theme's CSS reads them in its own media queries.
   - Without `responsive`, a style takes only a `base` value. The editor shows it as not responsive.
4. **Editing:** the viewport selector in the toolbar sets the size the preview shows. An edit changes a responsive style's value where the showing value is set: `base` (every size) when nothing is set at or below the previewed breakpoint. The label's menu sets a value for the previewed breakpoint and wider on purpose, and such a value is marked as set for some sizes only. Reset clears the value where it is set. Amended: editing the previewed breakpoint by default turned ordinary first edits in the default Tablet preview into Tablet-and-wider values that never reached phones.
5. **Resolution stays in one place:** `ComponentStyles::resolveWithDefinitions()` and its two client copies resolve per breakpoint against the shared test cases (ADR 0033 follow-up), so the server, the editor, and drupal-canvas agree.

## Implementation notes

- `base` is optional: `{"md": "row"}` sets a value from Tablet up only.
- Breakpoints are `md` (768px, Tablet preview) and `xl` (1280px, Desktop and wider previews). The default Tablet preview is 1024px wide, so the desktop breakpoint can't be Tailwind's `lg` (1024px). `ComponentStyles::BREAKPOINTS` and `STYLE_BREAKPOINTS` in drupal-canvas list them, and the shared fixtures check they match.
- Style library styles are built with Tailwind, so they default to `{breakpoint}:{value}`; `responsive: false` opts out.
- One transform moves a value to a breakpoint: `ComponentStyles::atBreakpoint()` on the server and `styleClassesAtBreakpoint()` in drupal-canvas, which the editor's preview, `resolveStyles()`, and every Tailwind build (code editor, brand kit, CLI) share.
- `useStyleOptions()` still returns `base` values.
- **Breakpoints are a stored and published contract (2026-12-09).** Adding a breakpoint is safe. Renaming or removing one silently drops values unless an update path comes with it:
  - Canvas stores breakpoint IDs as keys in selections: in the `styles` column of component tree field tables, in config entity component trees, and in auto-save entries. The update path rewrites all of them.
  - Published CSS carries the IDs too: compiled class names (`md:p-8`), breakpoint-suffixed custom properties in custom values (`md:p-(--space-md)`), and the class patterns themes map with `{breakpoint}`. So the change also needs a global CSS rebuild, and themes must update their patterns.
  - `minWidth` is not resolved at render. Only the editor reads it, from `GET /canvas/api/v0/styles`, to map the previewed viewport width to a breakpoint (`useEditingBreakpoint()`). It must equal the widths of the CSS breakpoints Canvas builds (Tailwind's `md` 768px and `xl` 1280px) and the ones themes map. Otherwise the editor previews a breakpoint at widths where its CSS does not apply. Changing it needs a matching CSS change.
  - Only `label` may change freely.

## Consequences

- Responsive styles need theme or framework cooperation, declared once per style. Styles without it keep working, base only.
- Selections get larger. Undo, copy and paste, data health, and the CLI must treat objects as values.
- Brand kit narrowing, fallbacks, and limits apply per breakpoint value, so a fallback can apply to `md` only.

## Open questions

- Do states (hover, focus) follow the same object shape (`{"base": "x", "hover": "y"}`), or a separate key?
- How much of this belongs in a core proposal, since core's `#styles` would need the same shape?

## References

- ADR 0027: core Style API in Canvas (the reserved `base` shape)
- ADR 0032: design tokens
- ADR 0033: named parts
