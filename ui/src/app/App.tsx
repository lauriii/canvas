import { Outlet } from 'react-router';
import {
  DndContext,
  PointerSensor,
  pointerWithin,
  rectIntersection,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { InfoCircledIcon } from '@radix-ui/react-icons';
import { Box, Callout, Flex } from '@radix-ui/themes';

import AiPanel from '@/components/aiExtension/AiPanel';
import DevTools from '@/components/devTools/DevTools';
import ErrorBoundary from '@/components/error/ErrorBoundary';
import MaintenanceModeOverlay from '@/components/MaintenanceModeOverlay';
import SavingOverlay from '@/components/SavingOverlay';
import Toast from '@/components/Toast';
import BuildBar from '@/components/topbar/BuildBar';
import Topbar from '@/components/topbar/Topbar';
import useExtensions from '@/features/extensions/useExtensions';
import DragEventsHandler from '@/features/layout/previewOverlay/DragEventsHandler';
import { findPreviewDropZoneId } from '@/features/layout/previewOverlay/previewDropTarget';
import NotificationToastManager from '@/features/notifications/NotificationToastManager';
import useNavigationListener from '@/hooks/useNavigationListener';
import useRouteSync from '@/hooks/useRouteSync';
import useWorkspaceMode from '@/hooks/useWorkspaceMode';
import { getCanvasSettings } from '@/utils/drupal-globals';

import type React from 'react';
import type { CollisionDetection } from '@dnd-kit/core';

import styles from '@/features/editor/App.module.css';

// This uses the suggested composition here https://docs.dndkit.com/api-documentation/context-provider/collision-detection-algorithms#composition-of-existing-algorithms
// the collision will use the mouse cursor's position, but if the mouse cursor is not in a valid dropzone it will fallback
// and use the rectangle intersection check (based on the drag overlay's size)
function customCollisionDetectionAlgorithm(
  args: Parameters<CollisionDetection>[0],
): ReturnType<CollisionDetection> {
  // When dragging in the layers, use the rectIntersection as it works best.
  const origin = args.active.data.current?.origin;
  if (origin === 'layers') {
    return rectIntersection(args);
  }

  // Over the editor pane, resolve the drop target from the pointer position
  // alone, so it doesn't depend on the drag preview's offset rect or on
  // hitting a thin drop zone band. See findPreviewDropZoneId(). Over the pane
  // but outside the previewed page there is no target, so dropping cancels.
  const pointer = args.pointerCoordinates;
  const pane = document.querySelector('[data-canvas-editor-pane="true"]');
  const viewport = document.querySelector<HTMLElement>(
    '.canvas--viewport-overlay',
  );
  const within = (el: Element, p: { x: number; y: number }) => {
    const r = el.getBoundingClientRect();
    return p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom;
  };
  if (
    (origin === 'overlay' || origin === 'library') &&
    pointer &&
    pane &&
    viewport &&
    within(pane, pointer)
  ) {
    if (within(viewport, pointer)) {
      // Per-content editing renders one root region per exposed slot; use the
      // one under the pointer. A single root region is used wherever the
      // pointer is.
      const roots = Array.from(
        viewport.querySelectorAll<HTMLElement>(
          ':scope > [data-canvas-drop-container]',
        ),
      );
      const root =
        roots.length === 1 ? roots[0] : roots.find((el) => within(el, pointer));
      if (!root) {
        return [];
      }
      const id = findPreviewDropZoneId(root, pointer, args.active.id);
      const droppable = args.droppableContainers.find((d) => d.id === id);
      return droppable
        ? [{ id: droppable.id, data: { droppableContainer: droppable } }]
        : [];
    }
    return [];
  }

  // First, let's see if there are any collisions with the pointer
  const pointerCollisions = pointerWithin(args);

  // Collision detection algorithms return an array of collisions
  if (pointerCollisions.length > 0) {
    return pointerCollisions;
  }

  // If there are no collisions with the pointer, return rectangle intersections
  return rectIntersection(args);
}

// The editor pane runs its own drag auto-scroll (see EditorFrame), driven purely
// by the pointer's distance from the pane edges. That is consistent regardless of
// what drop target — if any — is under the pointer, unlike dnd-kit's built-in
// auto-scroll, which only fires over a droppable and only after movement in the
// scroll direction (#3534972). Exclude the pane here so the two don't both scroll
// it; other scrollable containers (e.g. the layers panel) keep dnd-kit's default.
function canAutoScroll(element: Element): boolean {
  return !(
    element instanceof HTMLElement &&
    element.dataset.canvasEditorPane === 'true'
  );
}

const App: React.FC = () => {
  useRouteSync();
  useExtensions();
  useNavigationListener();

  const pointerSensor = useSensor(PointerSensor, {
    // Require the mouse to move by 3 pixels before activating - without this you can't click to select a component
    activationConstraint: {
      distance: 3,
    },
  });
  const sensors = useSensors(pointerSensor);
  // Build screens show the Build bar under the top bar; the attribute makes
  // room for it. @see styles/tokens/layout.css
  const hasBuildBar = useWorkspaceMode().mode === 'build';
  return (
    <div className="canvas-app" data-build-bar={hasBuildBar || undefined}>
      <div className={styles.canvasCalloutContainer}>
        <Box maxWidth="500px">
          <Callout.Root color="orange" size="2">
            <Callout.Icon>
              <InfoCircledIcon />
            </Callout.Icon>
            <Callout.Text>
              Drupal Canvas requires a browser window at least 1024 pixels wide
              to function properly.
            </Callout.Text>
            <Callout.Text>
              Please resize your browser window or switch to a device with a
              larger screen to continue using Drupal Canvas.
            </Callout.Text>
          </Callout.Root>
        </Box>
      </div>
      <div className={styles.canvasAppContent}>
        <ErrorBoundary
          variant="alert"
          title="Drupal Canvas has encountered an unexpected error."
        >
          <DndContext
            sensors={sensors}
            collisionDetection={customCollisionDetectionAlgorithm}
            // The editor pane auto-scrolls itself (see EditorFrame); keep dnd-kit
            // from also scrolling it. See #3534972 and canAutoScroll above.
            autoScroll={{ canScroll: canAutoScroll }}
          >
            <Flex className={styles.canvasContainer} gap="0">
              <ErrorBoundary variant="page">
                <AiPanel />
                <Outlet />
              </ErrorBoundary>
            </Flex>
            <Topbar />
            {hasBuildBar && <BuildBar />}
            <DragEventsHandler />
            {import.meta.env.DEV && <DevTools />}
            <SavingOverlay />
            <Toast />
            {getCanvasSettings()?.devMode && <NotificationToastManager />}
          </DndContext>
        </ErrorBoundary>
        {/* Outside the error boundary, so it shows even when a failed request
            replaces the app with the error alert. */}
        <MaintenanceModeOverlay />
      </div>
    </div>
  );
};

export default App;
