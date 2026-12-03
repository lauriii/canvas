/**
 * Derives the effective placement of grid children for every breakpoint.
 *
 * This mirrors \Drupal\canvas\Grid\GridPlacement exactly. Both are tested
 * against tests/fixtures/grid/placement.json.
 */

export interface GridArea {
  column: number;
  row: number;
  column_span: number;
  row_span: number;
  z?: number;
}

/** Stored placement of one grid child, keyed by breakpoint id. */
export type Placement = Record<string, GridArea>;

export interface Breakpoint {
  id: string;
  label: string;
  min_width: number;
  columns: number;
}

/** Stored placements keyed by child uuid, in tree order. */
export type GridChildren = Array<[string, Placement | null | undefined]>;

export const isCustomized = (
  breakpointId: string,
  children: GridChildren,
): boolean =>
  children.some(([, placement]) => placement?.[breakpointId] !== undefined);

/** Caps an area to the column count, so a registry change never breaks it. */
export const clampArea = (area: GridArea, columns: number): GridArea => {
  const column = Math.min(Math.max(1, area.column), columns);
  const clamped: GridArea = {
    column,
    row: Math.max(1, area.row),
    column_span: Math.min(Math.max(1, area.column_span), columns - column + 1),
    row_span: Math.max(1, area.row_span),
  };
  if (area.z) {
    clamped.z = area.z;
  }
  return clamped;
};

const sourceIndex = (
  breakpoints: Breakpoint[],
  index: number,
  children: GridChildren,
): number | null => {
  for (let i = index - 1; i >= 0; i--) {
    if (isCustomized(breakpoints[i].id, children)) return i;
  }
  for (let i = index + 1; i < breakpoints.length; i++) {
    if (isCustomized(breakpoints[i].id, children)) return i;
  }
  return null;
};

const nearestRowSpan = (
  breakpoints: Breakpoint[],
  index: number,
  placement: Placement | null | undefined,
): number => {
  const candidates = [
    ...breakpoints.slice(0, index).reverse(),
    ...breakpoints.slice(index + 1),
  ];
  for (const candidate of candidates) {
    const area = placement?.[candidate.id];
    if (area) return Math.max(1, area.row_span);
  }
  return 1;
};

const layoutFor = (
  breakpoints: Breakpoint[],
  index: number,
  children: GridChildren,
  layouts: Array<Record<string, GridArea>>,
): Record<string, GridArea> => {
  const breakpoint = breakpoints[index];
  const columns = Math.max(1, breakpoint.columns);

  if (isCustomized(breakpoint.id, children)) {
    let lowest = 0;
    for (const [, placement] of children) {
      const area = placement?.[breakpoint.id];
      if (area) {
        lowest = Math.max(
          lowest,
          Math.max(1, area.row) + Math.max(1, area.row_span) - 1,
        );
      }
    }
    // Children without a placement for this breakpoint are appended below
    // the lowest row, in tree order, at full width.
    const layout: Record<string, GridArea> = {};
    let row = lowest + 1;
    for (const [uuid, placement] of children) {
      const area = placement?.[breakpoint.id];
      if (area) {
        layout[uuid] = clampArea(area, columns);
        continue;
      }
      const rowSpan = nearestRowSpan(breakpoints, index, placement);
      layout[uuid] = {
        column: 1,
        row,
        column_span: columns,
        row_span: rowSpan,
      };
      row += rowSpan;
    }
    return layout;
  }

  const source = sourceIndex(breakpoints, index, children);
  if (source === null) {
    // Nothing is customized: stack in tree order.
    const layout: Record<string, GridArea> = {};
    children.forEach(([uuid], i) => {
      layout[uuid] = {
        column: 1,
        row: i + 1,
        column_span: columns,
        row_span: 1,
      };
    });
    return layout;
  }

  // A narrower source is not computed yet when deriving a wider breakpoint.
  const sourceLayout =
    layouts[source] ?? layoutFor(breakpoints, source, children, layouts);
  if (breakpoints[source].columns === breakpoint.columns) {
    return { ...sourceLayout };
  }

  // A backdrop covers the whole source grid, such as a full-bleed image with
  // text over it. It keeps covering everything stacked over it, instead of
  // being stacked above it.
  const backdrops = backdropsOf(sourceLayout, breakpoints[source].columns);

  // Stack in the source's reading order: by row, then column, then tree
  // order. Array.prototype.sort is stable, so equal areas keep tree order.
  const order = readingOrder(
    sourceLayout,
    children.map(([uuid]) => uuid).filter((uuid) => !backdrops.has(uuid)),
  );
  // What sits over a backdrop keeps a margin of one cell on every side, as
  // it has inside the backdrop on the source.
  const inset = backdrops.size && columns >= 4 ? 1 : 0;
  const rows: Record<string, number> = {};
  let row = 1 + inset;
  for (const uuid of order) {
    rows[uuid] = row;
    row += sourceLayout[uuid].row_span;
  }
  const layout: Record<string, GridArea> = {};
  for (const [uuid] of children) {
    layout[uuid] = backdrops.has(uuid)
      ? { column: 1, row: 1, column_span: columns, row_span: row - 1 + inset }
      : {
          column: 1 + inset,
          row: rows[uuid],
          column_span: columns - 2 * inset,
          row_span: sourceLayout[uuid].row_span,
        };
  }
  return layout;
};

/**
 * The children that cover every column and row of a layout.
 *
 * There are none when nothing else is placed, so a lone child still stacks.
 */
const backdropsOf = (
  layout: Record<string, GridArea>,
  columns: number,
): Set<string> => {
  const areas = Object.entries(layout);
  const bottom = Math.max(
    0,
    ...areas.map(([, area]) => area.row + area.row_span - 1),
  );
  const backdrops = areas
    .filter(
      ([, area]) =>
        area.column === 1 &&
        area.column_span >= columns &&
        area.row === 1 &&
        area.row + area.row_span - 1 >= bottom,
    )
    .map(([uuid]) => uuid);
  return new Set(backdrops.length < areas.length ? backdrops : []);
};

/**
 * Sorts child uuids by row, then column, then their given (tree) order.
 */
export const readingOrder = (
  layout: Record<string, GridArea>,
  uuids: string[],
): string[] =>
  [...uuids].sort(
    (a, b) =>
      layout[a].row - layout[b].row || layout[a].column - layout[b].column,
  );

/**
 * Computes the effective area of every child for every breakpoint.
 *
 * @return
 *   Effective areas keyed by child uuid, then by breakpoint id.
 */
export const effectivePlacements = (
  breakpoints: Breakpoint[],
  children: GridChildren,
): Record<string, Record<string, GridArea>> => {
  const result: Record<string, Record<string, GridArea>> = {};
  children.forEach(([uuid]) => {
    result[uuid] = {};
  });
  const layouts: Array<Record<string, GridArea>> = [];
  breakpoints.forEach((breakpoint, index) => {
    layouts[index] = layoutFor(breakpoints, index, children, layouts);
    for (const [uuid, area] of Object.entries(layouts[index])) {
      result[uuid][breakpoint.id] = area;
    }
  });
  return result;
};

/**
 * The effective areas of every child for one breakpoint.
 */
export const effectiveLayout = (
  breakpoints: Breakpoint[],
  children: GridChildren,
  breakpointId: string,
): Record<string, GridArea> => {
  const all = effectivePlacements(breakpoints, children);
  return Object.fromEntries(
    Object.entries(all).map(([uuid, areas]) => [uuid, areas[breakpointId]]),
  );
};

/** Formats an area as a CSS `grid-area` value. */
export const toGridArea = (area: GridArea): string =>
  `${area.row} / ${area.column} / span ${area.row_span} / span ${area.column_span}`;

export const areasEqual = (a?: GridArea, b?: GridArea): boolean =>
  !!a &&
  !!b &&
  a.column === b.column &&
  a.row === b.row &&
  a.column_span === b.column_span &&
  a.row_span === b.row_span &&
  (a.z ?? 0) === (b.z ?? 0);
