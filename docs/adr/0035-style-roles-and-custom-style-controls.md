# 35. Style roles and custom style controls

Date: 2026-12-03

## Status

Proposed.

## Context

The Style tab shows one control per style, and picks the control from the style's options: swatches for brand kit colors, a switch for one option, icons when every option has one, a segmented control for a few short labels, otherwise a select.

Some concerns span several styles. A layout is a mode (stack, row, wrap, grid), alignment on both axes, a gap, and columns. Editors set it fastest in one control: direction icons, a 3×3 grid that sets alignment on both axes in one click, a gap, and columns only for a grid. Which style a grid cell sets depends on the main axis: in a stack, vertical position is justification; in a row, it is alignment.

The editor cannot build such a control. It sees option IDs and class strings, not what a style controls or what each option means. Hard-coding style IDs would tie the control to one style library.

Sites that build a complete no-code editor on Canvas need their own controls, for layout, size, spacing, or concerns Canvas does not know about, without changing Canvas. Their code may use any framework, and has to run where Canvas runs without Drupal globals, such as Workbench and headless editors.

## Decision

1. **A style can declare a role**: what it controls, and what each option means. `role` is a Canvas extension key, declared where `tokens`, `custom`, and `responsive` are (a style library, or a theme's or module's Canvas extension):
   - `role: layout.align`: the option IDs are values of the role.
   - `role: { name: layout.justify, options: { spread: between } }`: maps option IDs that are not.

   Canvas defines a vocabulary of roles, each with its values, labels, and icons, in one file shared by the server and every client. The first roles are `layout.mode` (`stack`, `row`, `wrap`, `grid`), `layout.align` (`start`, `center`, `end`, `stretch`, `baseline`), `layout.justify` (`start`, `center`, `end`, `between`, `around`), `layout.gap`, and `layout.columns` (each option maps to a number). A role outside the vocabulary must be named `{extension}.{name}`. Canvas passes it through unchecked, with option IDs as its values. A Canvas role or value that is not in the vocabulary is dropped and logged; the style still works without it.

   Rendering ignores roles. Built-in controls use them for icons, and to show a style only where it applies: `layout.columns` with a `grid` mode, `layout.align`, `layout.justify` and `layout.gap` once a mode is set. A stored value that does not apply stays visible, marked with the condition it needs.
2. **Controls are declared, not registered in code.** An extension declares controls in `{extension}.canvas_style_controls.yml`:

   ```yaml
   layout:
     label: Layout
     module: js/layout-control.js
     roles: [layout.mode, layout.align, layout.justify, layout.gap, layout.columns]
     requires: [layout.mode]
     replaces: canvas.layout
     placement: style-tab
   ```

   `module` is an ES module path in the extension, or a URL. `requires` lists the roles a component must accept for the control to appear. The styles endpoint lists each control with its module's URL and a content hash. A control claims styles by role within one scope: the component itself, or one named part. When two controls claim the same style, a `replaces` declaration wins; otherwise the first declaration in extension weight, then ID, order wins, and the other is logged. Styles no control claims get the built-in control for one style.
3. **A control is a custom element in an ES module.** Canvas imports the module the first time a selected component has the styles it claims. Its default export is a custom element class. Canvas defines it as `canvas-control-{extension}-{id}`, so authors never choose global tag names. Nothing is read from or written to `drupalSettings` or other globals. `@drupal-canvas/style-controls` provides the TypeScript types, the role vocabulary, an optional base class, and a test host. Canvas serves it through its import map as a module shared with Canvas (ADR 0024), and publishes it to npm.
4. **Canvas sets the control's `state`**, a plain JSON snapshot, whenever the selection, its values, or the edited breakpoint change:
   - `apiVersion`, `breakpoint` (`id`, `label`, and whether it is the primary breakpoint), and `readOnly`.
   - `roles`: for each claimed role, the value at the edited breakpoint in role terms (a role value, or `{ custom: '24px' }`); where it comes from (`here`, `inherited`, or `default`); the breakpoints that have their own value; the choices, each marked available or not for this component; and the custom value units, when typed values are allowed.
   - `layout`: the element's computed layout at the previewed width, read from the preview: display, main axis, wrapping, alignment, justification, gap, and column count. A control can place content correctly when the component's own markup sets the layout, without the component declaring its defaults.

   Option IDs, selection keys, part prefixes, class names, and the stored breakpoint shape never appear in `state`.
5. **A control dispatches intents**, as a bubbling `canvas-intent` event:
   - `{ type: 'set', values, gesture? }` sets several roles at once, as one undo step. Sets marked `gesture` (a drag) merge into one undo step.
   - `{ type: 'preview', values }` and `{ type: 'preview-end' }` show values on the page without saving them.
   - `{ type: 'reset', roles, scope }` clears roles at the edited breakpoint (`here`) or at every breakpoint (`everywhere`).

   Canvas maps role values to each style's option IDs and applies the breakpoint rule, the component's limits, the custom value rules, and validation, then sets the new `state`. An intent for a role the control did not claim is rejected and logged. An unknown intent type is ignored with a warning.
6. **Controls fail safe.** If the module does not load, the element throws, or a claimed style has a stored value that does not render as stored, the Style tab shows the built-in controls for those styles instead, where notices explain and fix stored values.
7. **Canvas's own composite controls use the same contract**, as declarations of the `canvas` extension. The built-in Layout control is `canvas.layout`.
8. **Compatibility.** The `@drupal-canvas/style-controls` version is the contract's version. `state` and the intents only gain fields within a major version, and `state.apiVersion` changes with it.

## Consequences

- A control works with every style library that declares roles, so one Layout control serves a site's library, a theme, and another site's library alike.
- Style libraries must declare roles for composite controls to appear. `canvas validate` warns when an option's classes contradict its role (option `center` with `items-end`), and when a component accepts two styles with the same role. It can suggest roles from utility classes, but roles are never inferred silently: inference works for one utility framework only.
- The role vocabulary becomes a public contract. Changing a role's values is a breaking change.
- Extension code runs in the editor's window, trusted like any module code. It changes styles only through intents, limited to the roles it claims, and through the same validation as Canvas's own controls.
- The same intents can drive on-page handles, keyboard shortcuts, and the AI assistant, so every way of changing a layout follows the same rules.
- The editor needs a step that assigns styles to controls before rendering the Style tab, a hover preview of several styles at once, and a readout of the computed layout.
- Stored values and rendering do not change.

## Open questions

- Should roles be proposed to the core Style API, so other style UIs can use them?
- What does `placement: overlay` (handles on the page) add to `state`, such as the element's geometry?
- Should the row decorations extension point move to declared modules, so the Style tab has one extension mechanism?
- When browsers support scoped custom element registries, should each control get its own registry instead of a generated tag name?

## Amendments

### 2026-12-09: Child layout roles

The first roles describe containers, and their conditions read only the element's own values. So an editor cannot use roles to give one child of a row a larger share of the free space, or make one grid item span two columns. This amendment adds child roles. It extends Decision 1 (the vocabulary and conditions), Decision 4 (`state`), and Decision 7 (built-in controls).

1. **Child roles (extends Decision 1).** The vocabulary gains two child roles:
   - `layout.grow`: each option maps to a number of 0 or more, the child's share of the free space along the parent's main axis. 0 means the child keeps its content size.
   - `layout.span`: each option maps to a positive integer, the number of columns the child spans, or to `full`, every column.

   A child role is stored on the child, like every style value, and describes how the child sits in its parent. Rendering still ignores roles: the option classes do the work.
2. **A child role's condition reads the parent's layout (extends Decision 1).** A container role's condition reads the element's own stored values. A child role's condition reads its parent's layout instead: `layout.grow` applies when the parent's computed display is `flex` or `inline-flex`, along either axis and wrapping or not, so a stack, a row and a wrap all qualify; `layout.span` applies when it is `grid` or `inline-grid`. The parent's layout is the computed layout of the nearest ancestor that generates a box, skipping elements with `display: contents`, at the edited breakpoint's previewed width. It is not the parent component's stored `layout.mode`, because a slot wrapper, the parent's own markup, or a parent without roles may set the layout. A stored value that does not apply stays visible, marked with the condition it needs, as for container roles.

   Conditions never reject a value, in the editor or anywhere else. They only decide what controls show and mark. Without a preview, such as for the AI assistant or server-side validation, a child role's condition cannot be evaluated, and the value is stored as sent.
3. **`state.parentLayout` (extends Decision 4).** `state` gains `parentLayout`, with the same fields as `layout`, read from the parent defined above. It is null when the element is not rendered at the previewed width, for example when it is hidden at that breakpoint. This adds a field within the major version, as Decision 8 allows. A control that claims child roles for a named part (ADR 0033) gets the parent layout of the part's element.
4. **Built-in Layout item control (extends Decision 7).** The built-in `canvas.layout_item` control claims `layout.grow` and `layout.span`, and shows each only where its condition holds. When `state.parentLayout` is null, it shows the child roles that have a stored value, marked as unknown, and hides the others. `canvas validate` warns when an option's classes contradict its child role, such as a column span class on a `layout.grow` option.

Consequences:

- Moving a component to another parent can leave values that do not apply there. They stay stored, and the Style tab shows them marked. Moving the component back to a matching parent makes them apply again.
- A component can be sized or spanned in its parent only if it accepts styles with the child roles. Style libraries and component authors must declare `layout.grow` and `layout.span` styles on every component that can sit in a flex or grid layout.
- The Style tab reads the parent's computed layout from the preview as well as the element's own, at each breakpoint.

Open questions:

- Should `layout.order`, or the child's own alignment on the cross axis, become child roles?

## References

- ADR 0024: import map entries for Canvas's own use
- ADR 0027: core Style API in Canvas
- ADR 0032: design tokens
- ADR 0033: named parts
- ADR 0034: values per breakpoint
