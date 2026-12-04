import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import { v4 as uuidv4 } from 'uuid';
import { useDndMonitor, useDroppable } from '@dnd-kit/core';
import { Tooltip } from '@radix-ui/themes';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import {
  _addNewComponentToLayout,
  moveNode,
  resetGridLayout,
  selectLayout,
  selectModel,
  setGridPlacements,
  setGridSettings,
} from '@/features/layout/layoutModelSlice';
import { findNodePathByUuid } from '@/features/layout/layoutUtils';
import { usePreviewDom } from '@/features/layout/preview/PreviewDomContext';
import { notePreviewEdit } from '@/features/layout/preview/previewEdits';
import { usePreviewGeometry } from '@/features/layout/preview/PreviewGeometryContext';
import { getCurrentPointer } from '@/features/layout/previewOverlay/snapRightToCursor';
import {
  selectEditorViewPortScale,
  selectSelectedComponentUuid,
  selectViewportWidth,
  unsetHoveredComponent,
} from '@/features/ui/uiSlice';
import useComponentSelection from '@/hooks/useComponentSelection';

import {
  breakpointForWidth,
  getBreakpoints,
  GRID_LIMITS,
  gridChildren,
  gridSettingsOf,
  isGridBreakpointCustomized,
} from './gridLayout';
import {
  applyLiveArea,
  areaRect,
  cellAt,
  contentHeight,
  measureGrid,
  nearestColumnEnd,
  nearestColumnStart,
  nearestRowEnd,
  nearestRowStart,
  rowTrack,
} from './gridMetrics';
import { areasEqual, effectiveLayout } from './gridPlacement';

import type React from 'react';
import type {
  DragEndEvent,
  DragMoveEvent,
  DragStartEvent,
} from '@dnd-kit/core';
import type {
  ComponentNode,
  SlotNode,
} from '@/features/layout/layoutModelSlice';
import type { GridUpdate } from './gridLayout';
import type { GridMetrics } from './gridMetrics';
import type { GridArea } from './gridPlacement';

import styles from './GridOverlay.module.css';

// The rows a component dropped from the library starts with. Rows grow to fit
// content, so nothing clips if it needs more.
const NEW_BLOCK_ROWS = 2;

type Gesture =
  | {
      kind: 'move' | 'drop';
      uuid?: string;
      area: GridArea;
    }
  | {
      kind: 'resize';
      uuid: string;
      area: GridArea;
    };

interface ResizeState {
  uuid: string;
  start: GridArea;
  handle: { x: -1 | 0 | 1; y: -1 | 0 | 1 };
  metrics: GridMetrics;
  minRows: number;
}

interface MoveState {
  uuid: string;
  start: GridArea;
  grab: { x: number; y: number };
  pointer: { x: number; y: number };
  metrics: GridMetrics;
}

const HANDLES: Array<{ x: -1 | 0 | 1; y: -1 | 0 | 1; name: string }> = [
  { x: -1, y: -1, name: 'top left' },
  { x: 0, y: -1, name: 'top' },
  { x: 1, y: -1, name: 'top right' },
  { x: 1, y: 0, name: 'right' },
  { x: 1, y: 1, name: 'bottom right' },
  { x: 0, y: 1, name: 'bottom' },
  { x: -1, y: 1, name: 'bottom left' },
  { x: -1, y: 0, name: 'left' },
];

const describeArea = (area: GridArea) =>
  `Column ${area.column}, row ${area.row}, ${area.column_span} ${area.column_span === 1 ? 'column' : 'columns'} by ${area.row_span} ${area.row_span === 1 ? 'row' : 'rows'}`;

const isEditableTarget = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) ||
    !!target.closest('[role="dialog"], [role="menu"], [role="listbox"]'));

const overlaps = (a: GridArea, b: GridArea) =>
  a.column < b.column + b.column_span &&
  b.column < a.column + a.column_span &&
  a.row < b.row + b.row_span &&
  b.row < a.row + a.row_span;

export const gridDroppableId = (slotId: string) => `grid:${slotId}`;

export interface GridOverlayProps {
  slot: SlotNode;
  grid: ComponentNode;
}

/**
 * Editing on a Grid: drag to move, eight handles to resize, the arrow keys,
 * and stacking order. The cell lines show only during a gesture.
 *
 * Every gesture is one undo step. While it runs, the block is moved and sized
 * in the preview directly, so its content reflows live; the server render
 * that follows produces the same markup.
 */
const GridOverlay: React.FC<GridOverlayProps> = ({ slot, grid }) => {
  const dispatch = useAppDispatch();
  const layout = useAppSelector(selectLayout);
  const model = useAppSelector(selectModel)[grid.uuid];
  const scale = useAppSelector(selectEditorViewPortScale);
  const viewportWidth = useAppSelector(selectViewportWidth);
  const selectedUuid = useAppSelector(selectSelectedComponentUuid);
  const { setSelectedComponent } = useComponentSelection();
  const { geometryMap } = usePreviewGeometry();
  const componentsMap = usePreviewDom()?.componentsMap;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [gesture, setGesture] = useState<Gesture | null>(null);
  // The row count while the grid's bottom handle is dragged.
  const [rowsDrag, setRowsDrag] = useState<number | null>(null);
  const rowsDragRef = useRef<GridMetrics | null>(null);
  const [metrics, setMetrics] = useState<GridMetrics | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const resizeRef = useRef<ResizeState | null>(null);
  const moveRef = useRef<MoveState | null>(null);

  const breakpoints = useMemo(() => getBreakpoints(), []);
  const breakpoint = breakpointForWidth(viewportWidth, breakpoints);
  const columns = breakpoint.columns;
  const isWidest = breakpoint.id === breakpoints[0]?.id;
  const customized = isGridBreakpointCustomized(slot, breakpoint.id);
  const children = useMemo(() => gridChildren(slot), [slot]);
  const areas = useMemo(
    () => effectiveLayout(breakpoints, children, breakpoint.id),
    [breakpoints, children, breakpoint.id],
  );
  const childUuids = useMemo(
    () => new Set(slot.components.map((c) => c.uuid)),
    [slot.components],
  );
  const selectedChild =
    selectedUuid && childUuids.has(selectedUuid) ? selectedUuid : null;
  const isActive =
    selectedUuid === grid.uuid || selectedChild !== null || gesture !== null;

  const gridElement = componentsMap?.[grid.uuid]?.elements?.[0];
  const cellOf = useCallback(
    (uuid: string) => componentsMap?.[uuid]?.elements?.[0],
    [componentsMap],
  );

  const { setNodeRef } = useDroppable({
    id: gridDroppableId(slot.id),
    data: {
      destination: 'grid',
      parentSlot: slot,
      component: grid,
      accepts: ['overlay', 'library'],
    },
  });
  const setRefs = useCallback(
    (el: HTMLDivElement | null) => {
      rootRef.current = el;
      setNodeRef(el);
    },
    [setNodeRef],
  );

  const measure = useCallback(() => {
    if (!gridElement) return null;
    const measured = measureGrid(gridElement);
    setMetrics(measured);
    return measured;
  }, [gridElement]);

  // Keep the lines of an empty grid current; other grids measure per gesture.
  const isEmpty = slot.components.length === 0;
  const gridRect = geometryMap.slot[slot.id]?.rect;
  useEffect(() => {
    if (isEmpty) measure();
  }, [isEmpty, measure, gridRect?.width, gridRect?.height]);

  /** Pointer position in unscaled grid px. */
  const toLocal = useCallback(
    (clientX: number, clientY: number) => {
      const rect = rootRef.current?.getBoundingClientRect();
      return rect
        ? { x: (clientX - rect.left) / scale, y: (clientY - rect.top) / scale }
        : { x: 0, y: 0 };
    },
    [scale],
  );

  /**
   * Builds the update for one changed child. On an automatic breakpoint, the
   * first edit stores every child's current area, so nothing else moves.
   */
  const buildUpdate = useCallback(
    (changes: Record<string, GridArea>): GridUpdate => ({
      gridUuid: grid.uuid,
      breakpointId: breakpoint.id,
      areas: customized ? changes : { ...areas, ...changes },
      // Tree order is reading order on the widest breakpoint.
      reorder: isWidest,
    }),
    [areas, breakpoint.id, customized, grid.uuid, isWidest],
  );

  const commit = useCallback(
    (uuid: string, area: GridArea) => {
      if (areasEqual(area, areas[uuid])) return;
      applyLiveArea(cellOf(uuid), breakpoint.id, area);
      notePreviewEdit();
      dispatch(setGridPlacements(buildUpdate({ [uuid]: area })));
      setAnnouncement(describeArea(area));
    },
    [areas, breakpoint.id, buildUpdate, cellOf, dispatch],
  );

  // ---------------------------------------------------------------------
  // Moving blocks and dropping components, through the shared drag context.
  // ---------------------------------------------------------------------
  const pointerOf = (event: DragMoveEvent | DragEndEvent) => {
    // The delta includes scrolling, so it drifts while the editor scrolls.
    const tracked = getCurrentPointer();
    if (tracked) return tracked;
    const activator = event.activatorEvent as PointerEvent | MouseEvent;
    return {
      x: (activator?.clientX ?? 0) + event.delta.x,
      y: (activator?.clientY ?? 0) + event.delta.y,
    };
  };

  const clearLift = (uuid: string | undefined) => {
    const cell = uuid ? cellOf(uuid) : undefined;
    if (!cell) return;
    cell.style.removeProperty('transform');
    cell.style.removeProperty('z-index');
    cell.style.removeProperty('transition');
    cell.style.removeProperty('filter');
    cell.style.removeProperty('pointer-events');
  };

  const dropArea = (
    local: { x: number; y: number },
    measured: GridMetrics,
  ): GridArea => {
    const cell = cellAt(measured, local.x, local.y);
    const span = Math.max(1, Math.floor(columns / 2));
    // Centered on the pointer, and within the rows the grid already has, so
    // the grid does not grow under the pointer while approaching its bottom.
    const lastRow = Math.max(measured.rows.length, cell.row);
    return {
      column: Math.max(
        1,
        Math.min(cell.column - Math.floor(span / 2), columns - span + 1),
      ),
      row: Math.max(
        1,
        Math.min(
          cell.row - Math.floor(NEW_BLOCK_ROWS / 2),
          lastRow - NEW_BLOCK_ROWS + 1,
        ),
      ),
      column_span: span,
      row_span: NEW_BLOCK_ROWS,
    };
  };

  useDndMonitor({
    onDragStart(event: DragStartEvent) {
      const uuid = String(event.active.id);
      if (!childUuids.has(uuid) || !areas[uuid]) return;
      const measured = measure();
      if (!measured) return;
      const activator = event.activatorEvent as PointerEvent;
      const pointer = toLocal(activator.clientX, activator.clientY);
      const rect = areaRect(measured, areas[uuid]);
      moveRef.current = {
        uuid,
        start: areas[uuid],
        grab: { x: pointer.x - rect.left, y: pointer.y - rect.top },
        pointer,
        metrics: measured,
      };
    },
    onDragMove(event: DragMoveEvent) {
      const isOver = event.over?.id === gridDroppableId(slot.id);
      const move = moveRef.current;
      const pointer = pointerOf(event);
      const local = toLocal(pointer.x, pointer.y);
      if (move) {
        const cell = cellOf(move.uuid);
        if (!isOver) {
          // Leaving the grid: the block may land in another slot.
          clearLift(move.uuid);
          setGesture(null);
          return;
        }
        if (cell) {
          // The block follows the pointer; the footprint shows where it lands.
          cell.style.transform = `translate(${local.x - move.pointer.x}px, ${local.y - move.pointer.y}px)`;
          cell.style.zIndex = '1000';
          cell.style.transition = 'none';
          cell.style.filter = 'drop-shadow(0 8px 16px rgb(0 0 0 / 0.18))';
          cell.style.pointerEvents = 'none';
        }
        const m = move.metrics;
        const left = local.x - move.grab.x;
        const top = local.y - move.grab.y;
        const span = Math.min(move.start.column_span, columns);
        const area: GridArea = {
          ...move.start,
          column: Math.min(
            Math.max(1, nearestColumnStart(m, left)),
            columns - span + 1,
          ),
          column_span: span,
          row: Math.max(1, nearestRowStart(m, top)),
        };
        setMetrics(m);
        setGesture({ kind: 'move', uuid: move.uuid, area });
        return;
      }
      // A component from the library or elsewhere on the page.
      const origin = event.active.data.current?.origin;
      if (!isOver || !['library', 'overlay'].includes(origin)) {
        if (gesture) setGesture(null);
        return;
      }
      const measured = metrics && gesture ? metrics : measure();
      if (!measured) return;
      setGesture({ kind: 'drop', area: dropArea(local, measured) });
    },
    onDragEnd(event: DragEndEvent) {
      const move = moveRef.current;
      const current = gesture;
      moveRef.current = null;
      setGesture(null);
      const isOver = event.over?.id === gridDroppableId(slot.id);
      if (move) {
        const cell = cellOf(move.uuid);
        if (!isOver || !current) {
          clearLift(move.uuid);
          return;
        }
        // Settle from where the block was let go into its snapped cell.
        const before = cell?.getBoundingClientRect();
        clearLift(move.uuid);
        commit(move.uuid, current.area);
        if (cell && before) {
          const after = cell.getBoundingClientRect();
          cell.style.transition = 'none';
          cell.style.transform = `translate(${before.left - after.left}px, ${before.top - after.top}px)`;
          requestAnimationFrame(() => {
            cell.style.transition =
              'transform 140ms cubic-bezier(0.2, 0, 0, 1)';
            cell.style.removeProperty('transform');
            window.setTimeout(
              () => cell.style.removeProperty('transition'),
              160,
            );
          });
        }
        return;
      }
      if (!isOver || !current || current.kind !== 'drop') return;
      const slotPath = findNodePathByUuid(layout, slot.id);
      if (!slotPath) return;
      const origin = event.active.data.current?.origin;
      if (origin === 'library') {
        const type = event.active.data.current?.type;
        if (type !== 'component' && type !== 'dynamicComponent') return;
        const uuid = uuidv4();
        dispatch(
          _addNewComponentToLayout(
            {
              to: [...slotPath, slot.components.length],
              component: event.active.data.current?.item,
              predefinedUUID: uuid,
              grid: buildUpdate({ [uuid]: current.area }),
            },
            setSelectedComponent,
          ),
        );
        setAnnouncement(describeArea(current.area));
      } else if (origin === 'overlay') {
        const uuid = String(event.active.id);
        dispatch(
          moveNode({
            uuid,
            to: [...slotPath, slot.components.length],
            grid: { ...buildUpdate({ [uuid]: current.area }), fresh: uuid },
          }),
        );
        setAnnouncement(describeArea(current.area));
      }
    },
    onDragCancel() {
      clearLift(moveRef.current?.uuid);
      moveRef.current = null;
      setGesture(null);
    },
  });

  // ---------------------------------------------------------------------
  // Resizing with eight handles.
  // ---------------------------------------------------------------------
  const startResize = (
    event: React.PointerEvent<HTMLDivElement>,
    handle: ResizeState['handle'],
  ) => {
    if (!selectedChild || event.button !== 0) return;
    // The drag handle underneath would start moving the block.
    event.stopPropagation();
    event.preventDefault();
    const measured = measure();
    const start = areas[selectedChild];
    if (!measured || !start) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dispatch(unsetHoveredComponent());
    // A block may not get shorter than its content at the minimum row height,
    // nor shorter than it already is when its content is taller.
    const needed = Math.ceil(
      (contentHeight(cellOf(selectedChild)) + measured.rowGap) /
        (measured.rowHeight + measured.rowGap),
    );
    resizeRef.current = {
      uuid: selectedChild,
      start,
      handle,
      metrics: measured,
      minRows: Math.max(1, Math.min(needed, start.row_span)),
    };
    setGesture({ kind: 'resize', uuid: selectedChild, area: start });
  };

  const onResizeMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const resize = resizeRef.current;
    if (!resize) return;
    const { start, handle, metrics: m, minRows } = resize;
    const local = toLocal(event.clientX, event.clientY);
    const endColumn = start.column + start.column_span - 1;
    const endRow = start.row + start.row_span - 1;
    let { column, row, column_span, row_span } = start;
    if (handle.x === 1) {
      column_span =
        Math.min(Math.max(nearestColumnEnd(m, local.x), column), columns) -
        column +
        1;
    } else if (handle.x === -1) {
      column = Math.min(Math.max(1, nearestColumnStart(m, local.x)), endColumn);
      column_span = endColumn - column + 1;
    }
    if (handle.y === 1) {
      row_span = Math.max(nearestRowEnd(m, local.y) - row + 1, minRows);
    } else if (handle.y === -1) {
      row = Math.min(
        Math.max(1, nearestRowStart(m, local.y)),
        endRow - minRows + 1,
      );
      row_span = endRow - row + 1;
    }
    const area: GridArea = { ...start, column, row, column_span, row_span };
    if (!areasEqual(area, gesture?.area)) {
      applyLiveArea(cellOf(resize.uuid), breakpoint.id, area);
      setGesture({ kind: 'resize', uuid: resize.uuid, area });
    }
  };

  const endResize = (event: React.PointerEvent<HTMLDivElement>) => {
    const resize = resizeRef.current;
    if (!resize) return;
    event.currentTarget.releasePointerCapture(event.pointerId);
    resizeRef.current = null;
    const area = gesture?.area ?? resize.start;
    setGesture(null);
    if (areasEqual(area, resize.start)) return;
    commit(resize.uuid, area);
  };

  // Escape cancels a resize.
  useEffect(() => {
    if (gesture?.kind !== 'resize') return;
    const onKey = (event: KeyboardEvent) => {
      const resize = resizeRef.current;
      if (event.key !== 'Escape' || !resize) return;
      applyLiveArea(cellOf(resize.uuid), breakpoint.id, resize.start);
      resizeRef.current = null;
      setGesture(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [gesture?.kind, breakpoint.id, cellOf]);

  // ---------------------------------------------------------------------
  // Keyboard: arrows move, Shift + arrows resize, ⌘] / ⌘[ change stacking.
  // ---------------------------------------------------------------------
  const restack = useCallback(
    (uuid: string, direction: 1 | -1) => {
      const own = areas[uuid];
      if (!own) return;
      const others = Object.entries(areas).filter(
        ([other, area]) => other !== uuid && overlaps(own, area),
      );
      if (!others.length) {
        setAnnouncement('Nothing overlaps this block.');
        return;
      }
      const zs = others.map(([, area]) => area.z ?? 0);
      const z = direction === 1 ? Math.max(...zs) + 1 : Math.min(...zs) - 1;
      commit(uuid, { ...own, z });
      setAnnouncement(direction === 1 ? 'Brought forward.' : 'Sent backward.');
    },
    [areas, commit],
  );

  useEffect(() => {
    if (!selectedChild) return;
    const onKey = (event: KeyboardEvent) => {
      if (isEditableTarget(event.target) || event.altKey) return;
      const area = areas[selectedChild];
      if (!area) return;
      const mod = event.metaKey || event.ctrlKey;
      if (mod && (event.key === ']' || event.key === '[')) {
        event.preventDefault();
        restack(selectedChild, event.key === ']' ? 1 : -1);
        return;
      }
      if (mod) return;
      const deltas: Record<string, [number, number]> = {
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0],
        ArrowUp: [0, -1],
        ArrowDown: [0, 1],
      };
      const delta = deltas[event.key];
      if (!delta) return;
      event.preventDefault();
      const [dx, dy] = delta;
      const next = event.shiftKey
        ? {
            ...area,
            column_span: Math.min(
              Math.max(1, area.column_span + dx),
              columns - area.column + 1,
            ),
            row_span: Math.max(1, area.row_span + dy),
          }
        : {
            ...area,
            // Arrows stop at the grid edges. The grid grows downward.
            column: Math.min(
              Math.max(1, area.column + dx),
              columns - area.column_span + 1,
            ),
            row: Math.max(1, area.row + dy),
          };
      commit(selectedChild, next);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [areas, columns, commit, restack, selectedChild]);

  // ---------------------------------------------------------------------
  // Rendering.
  // ---------------------------------------------------------------------
  const showLines = gesture !== null || isEmpty || rowsDrag !== null;
  const lines = useMemo(() => {
    if (!showLines || !metrics) return null;
    const lastRow = Math.max(
      metrics.rows.length,
      gesture ? gesture.area.row + gesture.area.row_span - 1 : 0,
      rowsDrag ?? 0,
    );
    const rows = Array.from({ length: lastRow }, (_, i) =>
      rowTrack(metrics, i + 1),
    );
    return { columns: metrics.columns, rows };
  }, [gesture, metrics, rowsDrag, showLines]);

  const footprint = gesture && metrics ? areaRect(metrics, gesture.area) : null;

  const selectedRect =
    selectedChild && geometryMap.component[selectedChild] && gridRect
      ? {
          left: geometryMap.component[selectedChild].rect.left - gridRect.left,
          top: geometryMap.component[selectedChild].rect.top - gridRect.top,
          width: geometryMap.component[selectedChild].rect.width,
          height: geometryMap.component[selectedChild].rect.height,
        }
      : null;

  const sourceLabel = useMemo(() => {
    if (customized) return null;
    const index = breakpoints.findIndex((b) => b.id === breakpoint.id);
    const candidates = [
      ...breakpoints.slice(0, index).reverse(),
      ...breakpoints.slice(index + 1),
    ];
    return (
      candidates.find((b) => isGridBreakpointCustomized(slot, b.id))?.label ??
      null
    );
  }, [breakpoint.id, breakpoints, customized, slot]);

  const s = (value: number) => value * scale;

  // Dragging the grid's bottom edge sets its row count.
  const settings = gridSettingsOf(model);
  const startRowsDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    event.stopPropagation();
    event.preventDefault();
    if (!gridElement) return;
    // Measure with only the configured rows, so the handle snaps to them.
    const measured = measure();
    if (!measured) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    rowsDragRef.current = measured;
    setRowsDrag(settings.rows);
  };
  const onRowsDragMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const m = rowsDragRef.current;
    if (!m || !gridElement) return;
    const [min, max] = GRID_LIMITS.rows;
    const rows = Math.min(
      max,
      Math.max(min, nearestRowEnd(m, toLocal(event.clientX, event.clientY).y)),
    );
    if (rows === rowsDrag) return;
    gridElement.style.setProperty('--canvas-grid-rows', String(rows));
    setRowsDrag(rows);
  };
  const endRowsDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!rowsDragRef.current) return;
    event.currentTarget.releasePointerCapture(event.pointerId);
    rowsDragRef.current = null;
    const rows = rowsDrag;
    setRowsDrag(null);
    if (rows === null || rows === settings.rows) return;
    notePreviewEdit();
    dispatch(
      setGridSettings({ uuid: grid.uuid, settings: { ...settings, rows } }),
    );
    setAnnouncement(`${rows} ${rows === 1 ? 'row' : 'rows'}`);
  };

  return (
    <div
      ref={setRefs}
      className={clsx(styles.gridOverlay, { [styles.active]: isActive })}
      data-testid={`canvas-grid-overlay-${grid.uuid}`}
    >
      {lines && (
        <svg
          className={clsx(styles.lines, { [styles.linesEmpty]: isEmpty })}
          width="100%"
          height={s(Math.max(...lines.rows.map((r) => r.end), 0))}
          aria-hidden="true"
        >
          {lines.rows.map((row, r) =>
            lines.columns.map((column, c) => (
              <rect
                key={`${r}-${c}`}
                x={s(column.start)}
                y={s(row.start)}
                width={Math.max(0, s(column.end - column.start))}
                height={Math.max(0, s(row.end - row.start))}
                rx={2}
              />
            )),
          )}
        </svg>
      )}

      {isEmpty && !gesture && (
        <div className={styles.emptyLabel}>Drop components here</div>
      )}

      {footprint && gesture && (
        <div
          className={clsx(styles.footprint, {
            [styles.footprintResize]: gesture.kind === 'resize',
          })}
          style={{
            left: s(footprint.left),
            top: s(footprint.top),
            width: s(footprint.width),
            height: s(footprint.height),
          }}
        >
          {gesture.kind === 'resize' && (
            <span className={styles.readout}>
              {gesture.area.column_span} × {gesture.area.row_span}
            </span>
          )}
        </div>
      )}

      {selectedRect && !(gesture?.kind === 'move') && (
        <div
          className={styles.handles}
          style={{
            left: s(selectedRect.left),
            top: s(selectedRect.top),
            width: s(selectedRect.width),
            height: s(selectedRect.height),
          }}
        >
          {HANDLES.map((handle) => (
            <div
              key={handle.name}
              role="presentation"
              aria-label={`Resize from ${handle.name}`}
              data-testid={`canvas-grid-handle-${handle.name.replace(' ', '-')}`}
              className={clsx(
                styles.handle,
                styles[`h${handle.x + 1}${handle.y + 1}`],
              )}
              onPointerDown={(event) => startResize(event, handle)}
              onPointerMove={onResizeMove}
              onPointerUp={endResize}
              onPointerCancel={endResize}
              // The release would select whatever is underneath.
              onClick={(event) => event.stopPropagation()}
            />
          ))}
        </div>
      )}

      {(selectedUuid === grid.uuid || rowsDrag !== null) && (
        <div
          role="presentation"
          aria-label="Drag to set the number of rows"
          data-testid="canvas-grid-rows-handle"
          className={styles.rowsHandle}
          onPointerDown={startRowsDrag}
          onPointerMove={onRowsDragMove}
          onPointerUp={endRowsDrag}
          onPointerCancel={endRowsDrag}
          onClick={(event) => event.stopPropagation()}
        >
          {rowsDrag !== null && (
            <span className={styles.rowsReadout}>
              {rowsDrag} {rowsDrag === 1 ? 'row' : 'rows'}
            </span>
          )}
        </div>
      )}

      {isActive && (
        <div
          className={clsx(styles.badge, {
            // At the top of the page there is no room above the grid.
            [styles.badgeInside]: (gridRect?.top ?? 0) < 30,
          })}
          data-testid="canvas-grid-badge"
        >
          <Tooltip
            content={
              customized
                ? `${breakpoint.label} has its own layout for this grid.`
                : sourceLabel
                  ? `${breakpoint.label} follows the ${sourceLabel} layout. Moving or resizing a block gives ${breakpoint.label} its own layout.`
                  : `Blocks stack in order. Moving or resizing a block gives ${breakpoint.label} its own layout.`
            }
          >
            <span className={styles.badgeLabel}>
              {breakpoint.label} layout
              {!customized && (
                <span className={styles.badgeMode}> · Automatic</span>
              )}
            </span>
          </Tooltip>
          {customized && breakpoints.length > 1 && (
            <button
              type="button"
              className={styles.badgeReset}
              onClick={(event) => {
                event.stopPropagation();
                dispatch(
                  resetGridLayout({
                    gridUuid: grid.uuid,
                    breakpointId: breakpoint.id,
                  }),
                );
                setAnnouncement(
                  `${breakpoint.label} layout reset to automatic.`,
                );
              }}
            >
              Reset
            </button>
          )}
        </div>
      )}

      <div className="visually-hidden" aria-live="polite">
        {announcement}
      </div>
    </div>
  );
};

export default GridOverlay;
