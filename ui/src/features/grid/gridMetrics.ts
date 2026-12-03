import { toGridArea } from './gridPlacement';

import type { GridArea } from './gridPlacement';

/**
 * The rendered geometry of a grid, in unscaled px of the preview document,
 * relative to the grid element's border box.
 *
 * Snapping uses these rendered lines, never nominal sizes: a row that grew to
 * fit long text still snaps at its real top and bottom.
 */
export interface GridMetrics {
  /** Column tracks: start and end of each. */
  columns: Array<{ start: number; end: number }>;
  /** Rendered row tracks: start and end of each. */
  rows: Array<{ start: number; end: number }>;
  /** The minimum row height, used for rows below the last rendered one. */
  rowHeight: number;
  rowGap: number;
  columnGap: number;
}

const px = (value: string): number => Number.parseFloat(value) || 0;

const tracks = (template: string, start: number, gap: number) => {
  const sizes = template
    .split(/\s+/)
    .filter((s) => s.endsWith('px'))
    .map(px);
  let position = start;
  return sizes.map((size) => {
    const track = { start: position, end: position + size };
    position += size + gap;
    return track;
  });
};

/**
 * Measures a grid element. Call at the start of each gesture.
 */
export const measureGrid = (grid: HTMLElement): GridMetrics => {
  const style = grid.ownerDocument.defaultView!.getComputedStyle(grid);
  const left = px(style.borderLeftWidth) + px(style.paddingLeft);
  const top = px(style.borderTopWidth) + px(style.paddingTop);
  const rowGap = px(style.rowGap);
  const columnGap = px(style.columnGap);
  // `minmax(48px, auto)` resolves to its declared form, so read the minimum.
  const rowHeight =
    px(style.gridAutoRows.match(/minmax\(\s*([\d.]+)px/)?.[1] ?? '') ||
    px(style.gridAutoRows) ||
    48;
  return {
    columns: tracks(style.gridTemplateColumns, left, columnGap),
    rows: tracks(style.gridTemplateRows, top, rowGap),
    rowHeight,
    rowGap,
    columnGap,
  };
};

/**
 * The start and end of a 1-based row, extending past the rendered rows with
 * rows of the minimum height: the grid grows to fit what is placed there.
 */
export const rowTrack = (
  metrics: GridMetrics,
  row: number,
): { start: number; end: number } => {
  const { rows, rowHeight, rowGap } = metrics;
  if (row <= rows.length) return rows[row - 1];
  const last = rows[rows.length - 1];
  const base = last ? last.end + rowGap : 0;
  const start = base + (row - rows.length - 1) * (rowHeight + rowGap);
  return { start, end: start + rowHeight };
};

/** The rectangle an area covers, in grid px. */
export const areaRect = (metrics: GridMetrics, area: GridArea) => {
  const first = metrics.columns[area.column - 1];
  const last =
    metrics.columns[
      Math.min(area.column + area.column_span - 1, metrics.columns.length) - 1
    ];
  const top = rowTrack(metrics, area.row);
  const bottom = rowTrack(metrics, area.row + area.row_span - 1);
  return {
    left: first?.start ?? 0,
    top: top.start,
    width: (last?.end ?? 0) - (first?.start ?? 0),
    height: bottom.end - top.start,
  };
};

const nearestIndex = (lines: number[], value: number): number => {
  let best = 0;
  for (let i = 1; i < lines.length; i++) {
    if (Math.abs(lines[i] - value) < Math.abs(lines[best] - value)) best = i;
  }
  return best;
};

/** Row starts, including enough virtual rows to reach a position. */
const rowStarts = (metrics: GridMetrics, until: number): number[] => {
  const starts: number[] = [];
  for (let row = 1; ; row++) {
    const track = rowTrack(metrics, row);
    starts.push(track.start);
    if (track.start > until + metrics.rowHeight * 2 || row > 2000) break;
  }
  return starts;
};

const rowEnds = (metrics: GridMetrics, until: number): number[] => {
  const ends: number[] = [];
  for (let row = 1; ; row++) {
    const track = rowTrack(metrics, row);
    ends.push(track.end);
    if (track.end > until + metrics.rowHeight * 2 || row > 2000) break;
  }
  return ends;
};

/** The 1-based column whose start is nearest to x. */
export const nearestColumnStart = (metrics: GridMetrics, x: number) =>
  nearestIndex(
    metrics.columns.map((c) => c.start),
    x,
  ) + 1;

/** The 1-based column whose end is nearest to x. */
export const nearestColumnEnd = (metrics: GridMetrics, x: number) =>
  nearestIndex(
    metrics.columns.map((c) => c.end),
    x,
  ) + 1;

/** The 1-based row whose start is nearest to y. */
export const nearestRowStart = (metrics: GridMetrics, y: number) =>
  nearestIndex(rowStarts(metrics, y), y) + 1;

/** The 1-based row whose end is nearest to y. */
export const nearestRowEnd = (metrics: GridMetrics, y: number) =>
  nearestIndex(rowEnds(metrics, y), y) + 1;

/** The 1-based cell containing a point, or the nearest one. */
export const cellAt = (metrics: GridMetrics, x: number, y: number) => {
  const column =
    metrics.columns.findIndex((c) => x < c.end + metrics.columnGap / 2) + 1 ||
    metrics.columns.length;
  let row = 1;
  while (rowTrack(metrics, row).end + metrics.rowGap / 2 < y && row < 2000) {
    row++;
  }
  return { column, row };
};

/**
 * The number of rows that fit a height, starting at a row.
 */
export const rowsForHeight = (
  metrics: GridMetrics,
  row: number,
  height: number,
): number => {
  const start = rowTrack(metrics, row).start;
  let span = 1;
  while (rowTrack(metrics, row + span - 1).end - start < height - 0.5) {
    span++;
    if (span > 500) break;
  }
  return span;
};

/**
 * Shows an area on a grid cell in the preview right away, ahead of the server
 * render, so the content reflows live while resizing.
 */
export const applyLiveArea = (
  cell: HTMLElement | undefined,
  breakpointId: string,
  area: GridArea,
) => {
  if (!cell) return;
  cell.style.setProperty(
    `--canvas-grid-area-${breakpointId}`,
    toGridArea(area),
  );
  if (area.z) {
    cell.style.setProperty(`--canvas-grid-z-${breakpointId}`, String(area.z));
  } else {
    cell.style.removeProperty(`--canvas-grid-z-${breakpointId}`);
  }
};

/**
 * The natural height of a cell's content, which a resize may not go below.
 */
export const contentHeight = (cell: HTMLElement | undefined): number => {
  if (!cell) return 0;
  let top = Infinity;
  let bottom = -Infinity;
  for (const child of Array.from(cell.children)) {
    const rect = child.getBoundingClientRect();
    if (rect.height === 0 && rect.width === 0) continue;
    top = Math.min(top, rect.top);
    bottom = Math.max(bottom, rect.bottom);
  }
  return bottom > top ? bottom - top : 0;
};
