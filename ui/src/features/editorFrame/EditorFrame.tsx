import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import clsx from 'clsx';
import { useHotkeys } from 'react-hotkeys-hook';
import { useLocation, useParams } from 'react-router';
import { useDebouncedCallback } from 'use-debounce';
import { useGesture } from '@use-gesture/react';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import ErrorBoundary from '@/components/error/ErrorBoundary';
import Preview from '@/features/layout/preview/Preview';
import ViewportToolbar from '@/features/layout/preview/ViewportToolbar';
import PreviewOverlay from '@/features/layout/previewOverlay/PreviewOverlay';
import {
  editorViewPortZoomIn,
  editorViewPortZoomOut,
  scaleValues,
  selectDragging,
  selectEditorViewPort,
  selectFirstLoadComplete,
  selectPanning,
  selectViewportWidth,
  setEditorFrameModeEditing,
  setEditorFrameModeInteractive,
  setEditorFrameViewPort,
  setIsPanning,
  setIsZooming,
} from '@/features/ui/uiSlice';
import useComponentSelection from '@/hooks/useComponentSelection';
import useCopyPasteComponents from '@/hooks/useCopyPasteComponents';
import useProtectedDeleteNode from '@/hooks/useProtectedDeleteNode';
import useResizeObserver from '@/hooks/useResizeObserver';
import useSyncParamsToState from '@/hooks/useSyncParamsToState';
import { useUndoRedo } from '@/hooks/useUndoRedo';
import { isBrandKitTask } from '@/hooks/useWorkspaceMode';
import { isMarkerComponentType } from '@/services/pageVariants';
import { getHalfwayScrollPosition } from '@/utils/function-utils';

import { selectLayout } from '../layout/layoutModelSlice';
import {
  componentSubtreeMatchesType,
  findComponentByUuid,
} from '../layout/layoutUtils';

import type React from 'react';

import styles from './EditorFrame.module.css';

// The space around the read-only preview, in the pane.
const READ_ONLY_MARGIN = 24;

// Zoom sensitivity for Ctrl/Cmd + wheel, picked based on how it feels during
// testing. A trackpad pinch sends many small deltas and a mouse wheel notch one
// large delta, so each delta is capped: a notch zooms by about 10% and a pinch
// follows the fingers.
const WHEEL_ZOOM_SENSITIVITY = 0.01;
const MAX_WHEEL_ZOOM_DELTA = 10;

// While dragging a component, holding the pointer near the top or bottom edge of
// the editor pane auto-scrolls the canvas vertically, so you can place a component
// above or below the fold on a long page. It is deliberately vertical-only and
// "reluctant": components stack vertically, so horizontal auto-scroll on a
// centered canvas is rarely wanted (and was the original #3534972 bug), and on a
// canvas you freely pan and zoom an eager auto-scroll feels like it runs away.
//
// Height, in pixels, of the strip at the top/bottom edge that triggers it.
const DRAG_AUTOSCROLL_EDGE_PX = 60;
// The pointer must dwell in the strip this long before scrolling starts, so
// sweeping past the edge does nothing — only parking there engages it.
const DRAG_AUTOSCROLL_DWELL_MS = 300;
// After the dwell, the speed eases in from zero to full over this long, so it
// starts gently instead of jumping.
const DRAG_AUTOSCROLL_RAMP_MS = 250;
// Maximum auto-scroll speed, in pixels per animation frame (~480px/s at 60fps),
// reached at the very edge; it tapers to zero at the strip's inner boundary.
const DRAG_AUTOSCROLL_MAX_SPEED_PX = 8;

const EditorFrame: React.FC = () => {
  const dispatch = useAppDispatch();
  useSyncParamsToState();
  const editorFrameRef = useRef<HTMLDivElement | null>(null);
  const editorPaneRef = useRef<HTMLDivElement | null>(null);
  const animFrameScrollRef = useRef<number | null>(null);
  const scalingContainerRef = useRef<HTMLDivElement | null>(null);
  // Use a ref for panningStart to ensure immediate access in event handlers
  const panningStartRef = useRef<{
    mouseX: number;
    mouseY: number;
    scrollLeft: number;
    scrollTop: number;
  } | null>(null);
  const editorViewPort = useAppSelector(selectEditorViewPort);
  const firstLoadComplete = useAppSelector(selectFirstLoadComplete);
  const [isVisible, setIsVisible] = useState(false);
  const [panningMode, setPanningMode] = useState(false);
  const isPanning = useAppSelector(selectPanning);
  const [zoomModifierKeyPressed, setZoomModifierKeyPressed] = useState(false);
  const zoomModifierKeyPressedRef = useRef(false);
  const [spaceKeyPressed, setSpaceKeyPressed] = useState(false);
  const spaceKeyPressedRef = useRef(false);
  const { componentId: selectedComponent } = useParams();
  const { unsetSelectedComponent } = useComponentSelection();
  const protectedDeleteNode = useProtectedDeleteNode();
  const layout = useAppSelector(selectLayout);
  // Markers can be repositioned but never deleted or copied. The same applies
  // to any ancestor whose slots contain a marker: deleting or copying it would
  // take the marker with it.
  const selectedNode = selectedComponent
    ? findComponentByUuid(layout, selectedComponent)
    : null;
  const selectedComponentIsMarker =
    !!selectedNode &&
    componentSubtreeMatchesType(selectedNode, isMarkerComponentType);
  const panningModeRef = useRef(panningMode);
  const { copySelectedComponent, pasteAfterSelectedComponent } =
    useCopyPasteComponents();
  const { isUndoable, dispatchUndo } = useUndoRedo();
  const { isDragging, previewDragging, listDragging } =
    useAppSelector(selectDragging);
  // The custom pane auto-scroll only applies to drags that target the canvas:
  // placing a component from the library (list) or moving one in the preview.
  // Layers-tree and code-panel drags scroll their own containers, not the canvas.
  const isCanvasDrag = previewDragging || listDragging;
  // Read the latest dragging state from event handlers without recreating them.
  const isDraggingRef = useRef(isDragging);

  useHotkeys(['NumpadAdd', 'Equal'], () => dispatch(editorViewPortZoomIn()));
  useHotkeys(['Minus', 'NumpadSubtract'], () =>
    dispatch(editorViewPortZoomOut()),
  );
  useHotkeys('ctrl', () => setZoomModifierKeyPressed(true), {
    keydown: true,
    keyup: false,
  });
  useHotkeys('ctrl', () => setZoomModifierKeyPressed(false), {
    keydown: false,
    keyup: true,
  });

  useHotkeys(
    'space',
    (event) => {
      // Canvas AI's input is in the shadowDom and thus is not recognized as a form
      // element or content editable which are normally ignored automatically by useHotKeys.
      // We need to manually check the target to avoid interfering with typing spaces in there.
      if ((event.target as HTMLElement)?.tagName === 'DEEP-CHAT') {
        return;
      }
      event.preventDefault();
      if (!event.repeat && !spaceKeyPressedRef.current) {
        setSpaceKeyPressed(true);
      }
    },
    {
      keydown: true,
      keyup: false,
      eventListenerOptions: { capture: true }, // ensure we capture the space key before other handlers (like selecting the current focused component)
    },
  );
  useHotkeys('space', () => setSpaceKeyPressed(false), {
    keydown: false,
    keyup: true,
    preventDefault: true,
  });

  // TODO This should have a better keyboard shortcut, but as the Interactive mode is still
  // in development/buggy, leaving it as something obscure for now.
  useHotkeys('v', () => dispatch(setEditorFrameModeInteractive()), {
    keydown: true,
    keyup: false,
  });
  useHotkeys('v', () => dispatch(setEditorFrameModeEditing()), {
    keydown: false,
    keyup: true,
  });
  // The page that previews the brand kit is read-only: its editing shortcuts
  // are off, even with a component still selected.
  const isReadOnly = isBrandKitTask(useLocation().search);
  // The read-only preview can't be panned or zoomed: it is scaled to fit.
  const viewportWidth = useAppSelector(selectViewportWidth);
  const viewportWidthRef = useRef(viewportWidth);
  viewportWidthRef.current = viewportWidth;
  useHotkeys(
    ['Backspace', 'Delete'],
    () => {
      if (selectedComponent && !selectedComponentIsMarker) {
        // Route through the exposed-slot delete protection: in the template
        // editor the confirmation dialog owns the deletion (and exposed slot cleanup)
        // when the component hosts exposed slots.
        const deferredToDialog = protectedDeleteNode(selectedComponent);
        if (!deferredToDialog) {
          unsetSelectedComponent();
        }
      }
    },
    { enabled: !isReadOnly },
  );
  useHotkeys(
    'mod+c',
    () => {
      if (!selectedComponentIsMarker) {
        copySelectedComponent();
      }
    },
    { enabled: !isReadOnly },
  );
  useHotkeys(
    'mod+v',
    () => {
      pasteAfterSelectedComponent();
    },
    { enabled: !isReadOnly },
  );

  // Update the width/height of the editorFrame to accommodate the scaled viewport.
  // CSS transforms don't affect layout, so we manually sync the parent's dimensions.
  const updateEditorFrameSize = useCallback(() => {
    if (!scalingContainerRef.current || !editorFrameRef.current) {
      return;
    }

    const rect = scalingContainerRef.current.getBoundingClientRect();
    editorFrameRef.current.style.width = rect.width ? `${rect.width}px` : '';
    editorFrameRef.current.style.height = rect.height ? `${rect.height}px` : '';
  }, []);

  // Where the read-only preview's top is in the pane's content, once it is
  // positioned.
  const readOnlyPreviewTopRef = useRef<number | null>(null);
  const measurePreviewTop = useCallback(() => {
    const pane = editorPaneRef.current;
    const scalingContainer = scalingContainerRef.current;
    if (!pane || !scalingContainer) {
      return null;
    }
    return (
      scalingContainer.getBoundingClientRect().top -
      pane.getBoundingClientRect().top +
      pane.scrollTop
    );
  }, []);

  const handlePreviewResize = useCallback(() => {
    updateEditorFrameSize();
    // The read-only preview is scaled around its center, so its top moves
    // down when its page grows after it was positioned, e.g. as the page
    // fits its content: keep its top where it was.
    const pane = editorPaneRef.current;
    const positionedTop = readOnlyPreviewTopRef.current;
    if (!isReadOnly || !pane || positionedTop === null) {
      return;
    }
    const top = measurePreviewTop();
    if (top !== null && top !== positionedTop) {
      pane.scrollTop += top - positionedTop;
      readOnlyPreviewTopRef.current = top;
    }
  }, [isReadOnly, measurePreviewTop, updateEditorFrameSize]);

  useResizeObserver(scalingContainerRef, handlePreviewResize);

  // The point, in client coordinates, that stays in place on the next scale
  // change. Null means the center of the editor pane.
  const zoomAnchorRef = useRef<{ x: number; y: number } | null>(null);
  // The preview point held under the anchor by the last scale change, in
  // unscaled preview coordinates.
  const lastZoomAnchorRef = useRef<{
    previewX: number;
    previewY: number;
  } | null>(null);

  // Scale the preview while keeping the anchor point in place, so the preview
  // zooms toward the cursor and doesn't move out of view.
  const applyScale = useCallback(
    (scale: number, anchor: { x: number; y: number } | null = null) => {
      const pane = editorPaneRef.current;
      const scalingContainer = scalingContainerRef.current;
      if (!pane || !scalingContainer) {
        return;
      }

      const paneRect = pane.getBoundingClientRect();
      const anchorClientX = anchor?.x ?? paneRect.left + pane.clientWidth / 2;
      const anchorClientY = anchor?.y ?? paneRect.top + pane.clientHeight / 2;
      const before = scalingContainer.getBoundingClientRect();
      // Transforms don't affect offsetWidth, so this is the applied scale.
      const currentScale = before.width / scalingContainer.offsetWidth || 1;
      // The anchor in unscaled preview coordinates. Scroll positions are
      // rounded to whole pixels, so measuring the point again on every step of
      // a continuous zoom would let it drift. Keep the previous step's point
      // while it is still within a pixel of the anchor.
      const last = lastZoomAnchorRef.current;
      const keepLast =
        last &&
        Math.abs(before.left + last.previewX * currentScale - anchorClientX) <=
          1 &&
        Math.abs(before.top + last.previewY * currentScale - anchorClientY) <=
          1;
      const previewX = keepLast
        ? last.previewX
        : (anchorClientX - before.left) / currentScale;
      const previewY = keepLast
        ? last.previewY
        : (anchorClientY - before.top) / currentScale;
      lastZoomAnchorRef.current = { previewX, previewY };

      scalingContainer.style.transform = `scale(${scale})`;
      updateEditorFrameSize();

      // A scroll position synced from Redux before this scale change would undo
      // the adjustment below.
      if (animFrameScrollRef.current) {
        cancelAnimationFrame(animFrameScrollRef.current);
        animFrameScrollRef.current = null;
      }
      const after = scalingContainer.getBoundingClientRect();
      pane.scrollLeft += after.left + previewX * scale - anchorClientX;
      pane.scrollTop += after.top + previewY * scale - anchorClientY;
    },
    [updateEditorFrameSize],
  );

  const debouncedScrollPosUpdate = useDebouncedCallback(() => {
    if (!isDragging) {
      dispatch(
        setEditorFrameViewPort({
          x: editorPaneRef.current?.scrollLeft,
          y: editorPaneRef.current?.scrollTop,
        }),
      );
    }
  }, 250);

  const debouncedIsPanningUpdate = useDebouncedCallback(() => {
    dispatch(setIsPanning(false));
  }, 250);

  const debouncedIsZoomingUpdate = useDebouncedCallback(() => {
    dispatch(setIsZooming(false));
  }, 250);

  useEffect(() => {
    panningModeRef.current = panningMode;
  }, [panningMode]);

  useEffect(() => {
    isDraggingRef.current = isDragging;
  }, [isDragging]);

  // Vertically auto-scroll the editor pane while a component is being dragged
  // onto/around the canvas, when the pointer is parked near the top or bottom
  // edge. This is intentionally not dnd-kit's built-in auto-scroll: that only
  // fires while the pointer is over a drop target (so it does nothing near the
  // bottom edge over empty space) and only after the drag has moved in the scroll
  // direction, which made scrolling to place a component above or below the fold
  // feel inconsistent (#3534972). See the DRAG_AUTOSCROLL_* constants above for
  // why it is vertical-only and reluctant.
  useEffect(() => {
    if (!isCanvasDrag) {
      return;
    }
    const pane = editorPaneRef.current;
    if (!pane) {
      return;
    }

    // Latest pointer position, in viewport coordinates. The pointer moves
    // continuously during a drag, so a listener keeps this current.
    let pointer: { x: number; y: number } | null = null;
    // The top/bottom edge each arm only once the pointer has been more than a
    // strip's height away from it, so picking a component up already near an edge
    // and holding still doesn't scroll.
    let armedTop = false;
    let armedBottom = false;
    // Timestamp the pointer entered the top/bottom strip; reset when it leaves.
    // The dwell before scrolling is measured from here.
    let dwellStart: number | null = null;
    let frame: number | null = null;

    const onPointerMove = (event: PointerEvent) => {
      pointer = { x: event.clientX, y: event.clientY };
    };

    const tick = (time: number) => {
      if (pointer) {
        const rect = pane.getBoundingClientRect();
        const edge = DRAG_AUTOSCROLL_EDGE_PX;
        if (pointer.y > rect.top + edge) armedTop = true;
        if (pointer.y < rect.bottom - edge) armedBottom = true;

        const insidePane =
          pointer.x >= rect.left &&
          pointer.x <= rect.right &&
          pointer.y >= rect.top &&
          pointer.y <= rect.bottom;

        // Direction toward the near edge (-1 up, +1 down) and how far into the
        // strip the pointer is, but only for an armed edge and over the pane.
        let direction = 0;
        let penetration = 0;
        if (insidePane && armedTop && pointer.y < rect.top + edge) {
          direction = -1;
          penetration = rect.top + edge - pointer.y;
        } else if (
          insidePane &&
          armedBottom &&
          pointer.y > rect.bottom - edge
        ) {
          direction = 1;
          penetration = pointer.y - (rect.bottom - edge);
        }

        if (direction !== 0) {
          if (dwellStart === null) {
            dwellStart = time;
          }
          const held = time - dwellStart;
          if (held >= DRAG_AUTOSCROLL_DWELL_MS) {
            // Ease speed in over the ramp window after the dwell, and taper it by
            // how deep into the strip the pointer is.
            const rampFactor = Math.min(
              1,
              (held - DRAG_AUTOSCROLL_DWELL_MS) / DRAG_AUTOSCROLL_RAMP_MS,
            );
            const depthFactor = Math.min(1, penetration / edge);
            const speed =
              DRAG_AUTOSCROLL_MAX_SPEED_PX * depthFactor * rampFactor;
            if (speed > 0) {
              pane.scrollBy(0, direction * speed);
            }
          }
        } else {
          dwellStart = null;
        }
      }
      frame = requestAnimationFrame(tick);
    };

    window.addEventListener('pointermove', onPointerMove, true);
    frame = requestAnimationFrame(tick);

    return () => {
      window.removeEventListener('pointermove', onPointerMove, true);
      if (frame !== null) {
        cancelAnimationFrame(frame);
      }
    };
  }, [isCanvasDrag]);

  useEffect(() => {
    zoomModifierKeyPressedRef.current = zoomModifierKeyPressed;
  }, [zoomModifierKeyPressed]);

  useEffect(() => {
    spaceKeyPressedRef.current = spaceKeyPressed;
  }, [spaceKeyPressed]);

  // Fits the read-only preview to the pane's width, with a margin on each
  // side, never past 100%, and shows its top, centered. The scale is not
  // snapped to a zoom level: the preview can't be zoomed, and shows no zoom.
  const fitReadOnlyPreview = useCallback(() => {
    const pane = editorPaneRef.current;
    const scalingContainer = scalingContainerRef.current;
    const width = viewportWidthRef.current;
    if (!pane || !scalingContainer || !width || !pane.clientWidth) {
      return;
    }
    const scale = Math.max(
      0.1,
      Math.min(1, (pane.clientWidth - 2 * READ_ONLY_MARGIN) / width),
    );
    applyScale(scale);
    const paneRect = pane.getBoundingClientRect();
    const previewRect = scalingContainer.getBoundingClientRect();
    const x = Math.round(
      previewRect.left -
        paneRect.left +
        pane.scrollLeft +
        (previewRect.width - pane.clientWidth) / 2,
    );
    const y = Math.round(
      previewRect.top - paneRect.top + pane.scrollTop - READ_ONLY_MARGIN,
    );
    // Also scroll the DOM right away, so the preview doesn't show at the
    // previous position first.
    pane.scrollLeft = x;
    pane.scrollTop = y;
    dispatch(setEditorFrameViewPort({ x, y, scale }));
    readOnlyPreviewTopRef.current = measurePreviewTop();
  }, [applyScale, dispatch, measurePreviewTop]);

  // A layout effect, so that hiding, resetting and showing the preview happen
  // before the browser paints, and the reset shows as a single step.
  useLayoutEffect(() => {
    if (!firstLoadComplete) {
      // Hide the previous entity's preview while the next one loads.
      setIsVisible(false);
      readOnlyPreviewTopRef.current = null;
      return;
    }
    const pane = editorPaneRef.current;
    if (isReadOnly) {
      fitReadOnlyPreview();
      setIsVisible(true);
      return;
    }
    if (scalingContainerRef.current && pane) {
      // Each entity or template opens at 100%. Apply it to the DOM right
      // away, so the preview is measured at that scale.
      const scale = 1;
      applyScale(scale);

      // Measure the preview's actual offset in the pane. Deriving it from the
      // pane's scrollHeight is unreliable, because content can briefly
      // overflow the frame while the preview loads.
      const previewTop =
        scalingContainerRef.current.getBoundingClientRect().top -
        pane.getBoundingClientRect().top +
        pane.scrollTop;

      const y = previewTop - 50;
      const x = getHalfwayScrollPosition(pane);

      // Scroll the preview to the middle top. Also scroll the DOM right away,
      // so the preview doesn't show at the previous position first.
      pane.scrollLeft = x;
      pane.scrollTop = y;
      dispatch(setEditorFrameViewPort({ x, y, scale }));
      setIsVisible(true);
    }
  }, [applyScale, dispatch, firstLoadComplete, fitReadOnlyPreview, isReadOnly]);

  // The read-only preview fits again when its viewport changes, and when the
  // pane is resized, e.g. with the window, at most once a frame.
  useLayoutEffect(() => {
    if (isReadOnly && firstLoadComplete) {
      fitReadOnlyPreview();
    }
  }, [firstLoadComplete, fitReadOnlyPreview, isReadOnly, viewportWidth]);
  const fitFrameRef = useRef<number | null>(null);
  const handlePaneResize = useCallback(() => {
    if (!isReadOnly || !firstLoadComplete || fitFrameRef.current !== null) {
      return;
    }
    fitFrameRef.current = requestAnimationFrame(() => {
      fitFrameRef.current = null;
      fitReadOnlyPreview();
    });
  }, [firstLoadComplete, fitReadOnlyPreview, isReadOnly]);
  useResizeObserver(editorPaneRef, handlePaneResize);
  useEffect(
    () => () => {
      if (fitFrameRef.current !== null) {
        cancelAnimationFrame(fitFrameRef.current);
      }
    },
    [],
  );

  useEffect(() => {
    // We can't update the scroll position while dragging is happening because DNDKit seems to cancel the drag operation
    // as soon as we do. So, when isDragging becomes false, we update the scroll position to make sure it's updated after.
    if (!isDragging) {
      debouncedScrollPosUpdate();
    }
  }, [debouncedScrollPosUpdate, isDragging]);

  const handlePaneScroll = useCallback(
    (event: React.UIEvent<HTMLDivElement>) => {
      if (!event.currentTarget) {
        return;
      }
      // dnd-kit auto-scroll fires this handler while a component is being
      // dragged. Do not enter panning mode then: `.isPanning` sets
      // pointer-events: none on the preview overlay, which drops the drag's drop
      // target and stalls the auto-scroll before it can reveal the off-screen
      // slots the user is dragging toward (top or bottom edge). Panning proper
      // (space/middle-mouse drag) is unaffected — it never runs mid-drag.
      if (!isDraggingRef.current) {
        dispatch(setIsPanning(true));
        debouncedIsPanningUpdate();
      }
      debouncedScrollPosUpdate();
    },
    [debouncedIsPanningUpdate, debouncedScrollPosUpdate, dispatch],
  );

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    // Reset zoomModifierKeyPressed to false if left button is clicked along with ctrl key press
    if (e.ctrlKey && e.button === 0) {
      setZoomModifierKeyPressed(false);
      e.preventDefault();
      return;
    }

    // Space + mouse left button || middle mouse button
    if ((spaceKeyPressedRef.current && e.button === 0) || e.button === 1) {
      setPanningMode(true);
      dispatch(setIsPanning(true));
      if (editorPaneRef.current) {
        panningStartRef.current = {
          mouseX: e.clientX,
          mouseY: e.clientY,
          scrollLeft: editorPaneRef.current.scrollLeft,
          scrollTop: editorPaneRef.current.scrollTop,
        };
      }
      document.addEventListener('mousemove', handleDocumentMouseMove);
      document.addEventListener('mouseup', handleDocumentMouseUp);
      e.preventDefault();
    }
  };

  const handleDocumentMouseMove = useCallback(
    (e: MouseEvent) => {
      if (
        panningModeRef.current &&
        panningStartRef.current &&
        editorPaneRef.current
      ) {
        const deltaX = e.clientX - panningStartRef.current.mouseX;
        const deltaY = e.clientY - panningStartRef.current.mouseY;
        const newScrollLeft = panningStartRef.current.scrollLeft - deltaX;
        const newScrollTop = panningStartRef.current.scrollTop - deltaY;

        if (animFrameScrollRef.current) {
          cancelAnimationFrame(animFrameScrollRef.current);
        }

        animFrameScrollRef.current = requestAnimationFrame(() => {
          if (editorPaneRef.current) {
            editorPaneRef.current.scrollLeft = newScrollLeft;
            editorPaneRef.current.scrollTop = newScrollTop;
          }
          debouncedScrollPosUpdate();
        });
      }
    },
    [debouncedScrollPosUpdate],
  );

  const handleDocumentMouseUp = useCallback(() => {
    setPanningMode(false);
    panningStartRef.current = null;
    debouncedIsPanningUpdate();
    document.removeEventListener('mousemove', handleDocumentMouseMove);
    document.removeEventListener('mouseup', handleDocumentMouseUp);
  }, [debouncedIsPanningUpdate, handleDocumentMouseMove]);

  const minScale = scaleValues[0].scale;
  const maxScale = scaleValues[scaleValues.length - 1].scale;

  const clampScale = useCallback(
    (scale: number) => Math.max(minScale, Math.min(maxScale, scale)),
    [minScale, maxScale],
  );

  // Pinch gesture tracking refs
  const isSafariGestureActiveRef = useRef(false); // True during Safari GestureEvents (blocks onWheel)
  const pinchStartScaleRef = useRef(1); // Scale at gesture start (Safari only)
  const pinchMovementBaselineRef = useRef(0); // Initial movement[0] value to normalize Safari gesture deltas

  /**
   * Configure gesture handling for smooth free-form panning and precise zooming.
   * - Track pad scroll: Free X/Y panning
   * - Cmd/Ctrl + wheel: Continuous zoom based on scroll delta
   * - Pinch: Multi-touch zoom gesture
   *
   * Browser behavior note:
   * - Chrome/Firefox: trackpad pinch fires wheel events with ctrlKey=true and large dy values.
   *   onWheel handles zoom for these browsers. onPinch fires too but is ignored via the
   *   event.type guard below to avoid double-zooming.
   * - Safari: pinch fires native GestureEvents (gesturestart/gesturechange/gestureend) which
   *   @use-gesture routes through onPinch. Safari does NOT fire wheel events during the pinch,
   *   so onWheel never runs. The zoom logic in onPinch handles Safari exclusively, guarded by
   *   checking that the event type starts with "gesture".
   */
  useGesture(
    {
      onWheel: ({ event, delta: [dx, dy], ctrlKey, metaKey }) => {
        event.preventDefault();

        if (ctrlKey || metaKey) {
          // Skip if Safari is handling pinch via GestureEvents
          if (isSafariGestureActiveRef.current) return;

          dispatch(setIsZooming(true));

          // Scale exponentially for a logarithmic zoom feel, so zooming in and
          // back out by the same amount returns to the same scale.
          const cappedDelta = Math.max(
            -MAX_WHEEL_ZOOM_DELTA,
            Math.min(MAX_WHEEL_ZOOM_DELTA, dy),
          );
          const newScale = clampScale(
            editorViewPort.scale *
              Math.exp(-cappedDelta * WHEEL_ZOOM_SENSITIVITY),
          );

          // Zoom toward the cursor. Only set the anchor when the scale changes,
          // otherwise no scale sync would consume it.
          if (newScale !== editorViewPort.scale) {
            zoomAnchorRef.current = { x: event.clientX, y: event.clientY };
          }
          dispatch(setEditorFrameViewPort({ scale: newScale }));
          debouncedIsZoomingUpdate();
        } else {
          // Free-form panning mode
          if (editorPaneRef.current) {
            dispatch(setIsPanning(true));
            editorPaneRef.current.scrollLeft += dx;
            editorPaneRef.current.scrollTop += dy;
            debouncedScrollPosUpdate();
            debouncedIsPanningUpdate();
          }
        }
      },
      onPinch: ({ first, last, movement, origin, event }) => {
        const eventType = (event as Event)?.type ?? '';
        const isSafariGesture = eventType.startsWith('gesture');

        // Chrome/Firefox handle pinch via onWheel; only Safari uses GestureEvents here
        if (!isSafariGesture) {
          return;
        }

        if (first) {
          isSafariGestureActiveRef.current = true;
          pinchStartScaleRef.current = editorViewPort.scale;
          // Safari's gesturestart fires with movement[0] ~= 1.0, not 0. Capture as
          // a baseline so all subsequent deltas are relative to the true gesture start.
          pinchMovementBaselineRef.current = movement[0];
          dispatch(setIsZooming(true));
        }

        const relativeDelta = movement[0] - pinchMovementBaselineRef.current;
        const newScale = clampScale(
          pinchStartScaleRef.current * (1 + relativeDelta),
        );

        // Write scale directly to DOM for smooth 60fps updates, bypassing Redux
        // until gesture ends. Zoom toward the point between the fingers.
        applyScale(newScale, { x: origin[0], y: origin[1] });

        if (last) {
          // Sync final scale to Redux
          dispatch(setEditorFrameViewPort({ scale: newScale }));

          // Clear Safari gesture flag after dispatching
          isSafariGestureActiveRef.current = false;

          debouncedIsZoomingUpdate();
        }
      },
    },
    {
      target: editorPaneRef,
      eventOptions: { passive: false },
    },
  );

  // Sync scroll position from Redux to DOM
  useEffect(() => {
    if (animFrameScrollRef.current) {
      cancelAnimationFrame(animFrameScrollRef.current);
    }

    animFrameScrollRef.current = requestAnimationFrame(() => {
      if (editorPaneRef.current) {
        editorPaneRef.current.scrollLeft = editorViewPort.x;
        editorPaneRef.current.scrollTop = editorViewPort.y;
      }
    });
  }, [editorViewPort.x, editorViewPort.y]);

  // Sync scale from Redux to DOM. Skip during Safari pinch gestures since
  // onPinch owns the DOM transform during the gesture for smooth 60fps updates.
  useLayoutEffect(() => {
    if (isSafariGestureActiveRef.current) return;

    applyScale(editorViewPort.scale, zoomAnchorRef.current);
    zoomAnchorRef.current = null;
  }, [applyScale, editorViewPort.scale]);

  useEffect(() => {
    return () => {
      // Cleanup on unmount in case any listeners are still attached.
      document.removeEventListener('mousemove', handleDocumentMouseMove);
      document.removeEventListener('mouseup', handleDocumentMouseUp);
    };
  }, [handleDocumentMouseMove, handleDocumentMouseUp]);

  // Update the editorFrame size when the scale changes or on initial render.
  useLayoutEffect(() => {
    updateEditorFrameSize();
  }, [editorViewPort.scale, updateEditorFrameSize]);

  return (
    <div className={styles.editorFrameContainer}>
      <div
        className={clsx(styles.editorPane, {
          [styles.spaceKeyPressed]: spaceKeyPressed,
          [styles.zoomModifierKeyPressed]: zoomModifierKeyPressed,
          [styles.isPanning]: isPanning,
          [styles.panningMode]: panningMode,
        })}
        onMouseDown={handleMouseDown}
        onScroll={handlePaneScroll}
        ref={editorPaneRef}
        // Marks this element as the editor pane so the app can exclude it from
        // dnd-kit's built-in auto-scroll (it auto-scrolls itself, see above).
        data-canvas-editor-pane="true"
      >
        <div
          className={clsx(styles.editorFrame, {
            [styles.visible]: isVisible,
          })}
          // @ts-ignore
          style={{ '--editor-frame-scale': editorViewPort.scale }}
          ref={editorFrameRef}
          data-testid="canvas-editor-frame"
        >
          <div style={{ position: 'relative' }} id="positionAnchor">
            <div
              className={clsx(
                'canvasEditorFrameScalingContainer',
                styles.canvasEditorFrameScalingContainer,
              )}
              data-testid="canvas-editor-frame-scaling"
              ref={scalingContainerRef}
            >
              <ErrorBoundary
                title="An unexpected error has occurred while rendering preview."
                variant="alert"
                onReset={isUndoable ? dispatchUndo : undefined}
                resetButtonText={isUndoable ? 'Undo last action' : undefined}
              >
                <Preview />
              </ErrorBoundary>
            </div>

            <PreviewOverlay />
          </div>
        </div>
      </div>
      {/* The read-only preview fits itself, and its viewport is picked
          outside the canvas: it has no floating toolbar. */}
      {!isReadOnly && (
        <ViewportToolbar
          editorPaneRef={editorPaneRef}
          scalingContainerRef={scalingContainerRef}
        />
      )}
    </div>
  );
};

export default EditorFrame;
