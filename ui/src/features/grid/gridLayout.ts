import { getCanvasSettings } from '@/utils/drupal-globals';

import { effectiveLayout, isCustomized, readingOrder } from './gridPlacement';

import type {
  ComponentNode,
  RegionNode,
  SlotNode,
} from '@/features/layout/layoutModelSlice';
import type {
  Breakpoint,
  GridArea,
  GridChildren,
  Placement,
} from './gridPlacement';

/** @see \Drupal\canvas\Plugin\Canvas\ComponentSource\Layout::GRID_COMPONENT_ID */
export const GRID_COMPONENT_ID = 'layout.grid';

const DEFAULT_BREAKPOINTS: Breakpoint[] = [
  { id: 'desktop', label: 'Desktop', min_width: 1280, columns: 24 },
  { id: 'tablet', label: 'Tablet', min_width: 768, columns: 12 },
  { id: 'mobile', label: 'Mobile', min_width: 0, columns: 8 },
];

/** The breakpoint registry, ordered from widest to narrowest. */
export const getBreakpoints = (): Breakpoint[] =>
  [...(getCanvasSettings()?.breakpoints ?? DEFAULT_BREAKPOINTS)].sort(
    (a: Breakpoint, b: Breakpoint) => b.min_width - a.min_width,
  );

/**
 * The breakpoint whose layout a preview width shows: the one with the largest
 * minimum width that is less than or equal to it.
 */
export const breakpointForWidth = (
  width: number,
  breakpoints: Breakpoint[] = getBreakpoints(),
): Breakpoint =>
  breakpoints.find((b) => b.min_width <= width) ??
  breakpoints[breakpoints.length - 1];

/**
 * A grid's own settings, in px and rows.
 *
 * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\Layout::DEFAULT_SETTINGS
 */
export interface GridSettings {
  gap: number;
  rows: number;
}

export const GRID_DEFAULTS: GridSettings = { gap: 16, rows: 4 };
export const GRID_LIMITS = { gap: [0, 120], rows: [1, 60] } as const;

export const gridSettingsOf = (
  model: { resolved?: Record<string, unknown> } | undefined,
): GridSettings => ({
  gap: Number(model?.resolved?.gap ?? GRID_DEFAULTS.gap),
  rows: Number(model?.resolved?.rows ?? GRID_DEFAULTS.rows),
});

export const isGridType = (type: string | undefined): boolean =>
  !!type && type.split('@')[0] === GRID_COMPONENT_ID;

export const gridChildren = (slot: SlotNode): GridChildren =>
  slot.components.map((child) => [child.uuid, child.placement]);

export const gridSlot = (grid: ComponentNode): SlotNode | undefined =>
  grid.slots[0];

/**
 * A change to the layout of one grid, for one breakpoint.
 *
 * Structural reducers accept it too, so that dropping a component on a grid
 * and placing it is a single undo step.
 */
export interface GridUpdate {
  gridUuid: string;
  breakpointId: string;
  /**
   * Areas keyed by child uuid. When the breakpoint is automatic, this must
   * hold the effective area of every child, so customizing it moves nothing.
   */
  areas: Record<string, GridArea>;
  /** Reorder the children to the breakpoint's reading order. */
  reorder?: boolean;
  /**
   * A child that just arrived from another grid: its old placement there
   * means nothing here, so it is dropped first.
   */
  fresh?: string;
}

const findGrid = (
  nodes: Array<RegionNode | ComponentNode | SlotNode>,
  uuid: string,
): ComponentNode | null => {
  for (const node of nodes) {
    if (node.nodeType === 'component' && node.uuid === uuid) return node;
    const children =
      node.nodeType === 'component' ? node.slots : node.components;
    const found = findGrid(children, uuid);
    if (found) return found;
  }
  return null;
};

/**
 * Applies a grid update to a layout in place (an Immer draft).
 */
export const applyGridUpdate = (
  layout: RegionNode[],
  update: GridUpdate,
): void => {
  const grid = findGrid(layout, update.gridUuid);
  const slot = grid && gridSlot(grid);
  if (!slot) return;
  for (const child of slot.components) {
    if (child.uuid === update.fresh) delete child.placement;
    const area = update.areas[child.uuid];
    if (area) {
      const stored: GridArea = {
        column: area.column,
        row: area.row,
        column_span: area.column_span,
        row_span: area.row_span,
      };
      if (area.z) stored.z = area.z;
      child.placement = { ...child.placement, [update.breakpointId]: stored };
    }
  }
  if (update.reorder) {
    const areas = effectiveLayout(
      getBreakpoints(),
      gridChildren(slot),
      update.breakpointId,
    );
    const order = readingOrder(
      areas,
      slot.components.map((c) => c.uuid),
    );
    slot.components.sort(
      (a, b) => order.indexOf(a.uuid) - order.indexOf(b.uuid),
    );
  }
};

/**
 * Removes one breakpoint's layout from every child of a grid, in place.
 */
export const resetGridBreakpoint = (
  layout: RegionNode[],
  gridUuid: string,
  breakpointId: string,
): void => {
  const grid = findGrid(layout, gridUuid);
  const slot = grid && gridSlot(grid);
  if (!slot) return;
  for (const child of slot.components) {
    if (!child.placement) continue;
    delete child.placement[breakpointId];
    if (!Object.keys(child.placement).length) {
      delete child.placement;
    }
  }
};

/**
 * Clears the placement of every component that is not a direct grid child.
 *
 * Runs after structural changes, so every path that moves a component out of
 * a grid clears its placement: the server rejects it anywhere else.
 */
export const clearStrayPlacements = (layout: RegionNode[]): void => {
  const visit = (components: ComponentNode[], inGrid: boolean) => {
    for (const component of components) {
      if (!inGrid && component.placement) delete component.placement;
      const isGrid = isGridType(component.type);
      for (const slot of component.slots) {
        visit(slot.components, isGrid);
      }
    }
  };
  for (const region of layout) {
    visit(region.components, false);
  }
};

/**
 * Whether a grid's layout for a breakpoint is customized.
 */
export const isGridBreakpointCustomized = (
  slot: SlotNode,
  breakpointId: string,
): boolean => isCustomized(breakpointId, gridChildren(slot));

export type { Breakpoint, GridArea, Placement };
