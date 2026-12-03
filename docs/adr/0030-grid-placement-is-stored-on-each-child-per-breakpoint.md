# 30. Grid placement is stored on each child per breakpoint

Date: 2026-11-21

Issue: <https://drupal.org/…>

## Status

Proposed

## Context

Canvas is adding a built-in Grid component that lets editors place, resize, and overlap any component freely and arrange it separately per screen size. Each child needs a position (column, row, spans, and stacking) for each screen size.

Component tree items describe an instance: `uuid`, `component_id`, `component_version`, `parent_uuid`, `slot`, `inputs`, and `label`. No item data describes the item's position within its parent. Slots render their children as one value, so an SDC or code component cannot position children individually. Canvas has preview viewport widths but no stored breakpoints.

## Decision

- **Placement on the child.** Each tree item gets a nullable `placement` field prop: a map from breakpoint ID to `{ column, row, column_span, row_span, z? }` with 1-based grid lines. It is allowed only on direct children of `layout.grid` and is synchronized across translations.
- **Only customized breakpoints are stored.** Other breakpoints are derived at read time: from the nearest customized breakpoint, copying the placement when the column counts match and stacking in reading order otherwise. The first edit on a breakpoint stores it for every child of the grid.
- **Site-wide breakpoints.** Canvas stores breakpoints in `canvas.breakpoints` config: an ordered list of `id`, `label`, `min_width`, and `columns`. The core Breakpoint module is not used, because its breakpoints belong to a theme and are media query strings without column counts.
- **A Canvas-owned source renders the Grid.** The intrinsic `layout` source wraps each slot child in a cell element. The cell's inline custom properties hold the effective grid area for each breakpoint, and a stylesheet generated from the registry switches them with media queries.
- **The Grid has no props.** Its appearance comes from core Style API styles on the container. Gap and row height are Canvas-provided styles whose options reference brand kit `dimension` tokens, offered only on the Grid. Built-in defaults apply without them.
- **Canvas AI emits `placement`** in the same shape, validated by the same constraint.

## Consequences

- **Structural operations need no extra code.** Move, duplicate, paste, delete, and undo carry placement with the item.
- **The component tree gains a field prop** and an update hook that adds a column.
- **A registry change can never make content unpublishable.** Placement values are validated for shape only. Unknown breakpoint IDs are ignored and out-of-range values are clamped at render.
- **The derivation algorithm exists in PHP and TypeScript.** Both are tested against shared fixtures. Headless output includes effective placements, so front ends do not derive.
- **The data does not depend on the Grid's code.** Other components could declare grid slots later without a data change.
- **Per-breakpoint styles in the core Style API work can reuse the same registry.**
