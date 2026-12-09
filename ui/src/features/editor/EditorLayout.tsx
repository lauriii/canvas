import { useCallback, useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { useLocation, useParams } from 'react-router';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import ContextualPanel from '@/components/panel/ContextualPanel';
import Editor from '@/features/editor/Editor';
import {
  loadRightSidebarWidthPx,
  saveRightSidebarWidthPx,
  SIDEBAR_MAX_PX,
  SIDEBAR_MIN_PX,
} from '@/features/editor/editorLayoutStorage';
import {
  keepsActivePanel,
  setActivePanel,
} from '@/features/ui/primaryPanelSlice';
import {
  EditorFrameContext,
  EditorFrameMode,
  selectEditorFrameContext,
  selectEditorFrameMode,
  selectIsMultiSelect,
  selectSelectedComponentUuid,
} from '@/features/ui/uiSlice';
import useReturnableLocation from '@/hooks/useReturnableLocation';
import { isBrandKitTask } from '@/hooks/useWorkspaceMode';
import { PAGE_VARIANT_ENTITY_TYPE } from '@/services/pageVariants';

import type React from 'react';

import styles from '@/features/editor/EditorLayout.module.css';

interface EditorLayoutProps {
  context: EditorFrameContext;
}

const EditorLayout: React.FC<EditorLayoutProps> = ({ context }) => {
  const editorFrameContext = useAppSelector(selectEditorFrameContext);
  const editorFrameMode = useAppSelector(selectEditorFrameMode);
  const selectedComponent = useAppSelector(selectSelectedComponentUuid);
  const isMultiSelect = useAppSelector(selectIsMultiSelect);

  const { entityType } = useParams();
  const dispatch = useAppDispatch();
  useReturnableLocation();
  // The brand kit's section previews it on a page, read-only, without the
  // page's own settings.
  // @see INTERIM_SECTIONS
  const location = useLocation();
  const isReadOnly = isBrandKitTask(location.search);
  // Read when the entity type changes: the panel is chosen on arrival.
  const keepPanel = useRef(false);
  keepPanel.current = keepsActivePanel(location.state);
  // While a page template is edited, open the Templates panel so the left
  // sidebar shows which template is on the canvas, unless the navigation keeps
  // the open panel, such as the Library after "Back to Build".
  // @see keepsActivePanel()
  useEffect(() => {
    if (entityType === PAGE_VARIANT_ENTITY_TYPE && !keepPanel.current) {
      dispatch(setActivePanel('templates'));
    }
  }, [entityType, dispatch]);
  const isTemplateContext = editorFrameContext === EditorFrameContext.TEMPLATE;
  // Like templates, page variants have no "Page data" tab, so the right panel
  // only appears when a component is selected.
  const isSettingsOnlyContext =
    isTemplateContext || entityType === PAGE_VARIANT_ENTITY_TYPE;
  const isPanelHidden =
    isReadOnly ||
    editorFrameMode === EditorFrameMode.INTERACTIVE ||
    (isSettingsOnlyContext && !isMultiSelect && !selectedComponent);

  const [rightWidthPx, setRightWidthPx] = useState(loadRightSidebarWidthPx);
  const rightWidthPxRef = useRef(rightWidthPx);
  const layoutRef = useRef<HTMLDivElement>(null);
  const rightColumnRef = useRef<HTMLDivElement>(null);
  const resizeHandleRef = useRef<HTMLDivElement | null>(null);
  const pointerIdRef = useRef<number>(-1);
  const isDraggingRef = useRef(false);

  rightWidthPxRef.current = rightWidthPx;

  const getResizeCursor = useCallback((widthPx: number) => {
    if (widthPx <= SIDEBAR_MIN_PX) return 'w-resize';
    if (widthPx >= SIDEBAR_MAX_PX) return 'e-resize';
    return 'col-resize';
  }, []);

  const handlePointerMove = useCallback(
    (e: PointerEvent) => {
      if (
        !isDraggingRef.current ||
        !layoutRef.current ||
        !rightColumnRef.current
      )
        return;
      const rect = layoutRef.current.getBoundingClientRect();
      const newRight = rect.right - e.clientX;
      const clamped = Math.max(
        SIDEBAR_MIN_PX,
        Math.min(SIDEBAR_MAX_PX, newRight),
      );
      rightWidthPxRef.current = clamped;
      rightColumnRef.current.style.width = `${clamped}px`;
      setRightWidthPx(clamped);
      document.body.style.cursor = getResizeCursor(clamped);
    },
    [getResizeCursor],
  );

  const handlePointerUp = useCallback(() => {
    if (!isDraggingRef.current) return;
    isDraggingRef.current = false;
    if (
      resizeHandleRef.current &&
      pointerIdRef.current >= 0 &&
      resizeHandleRef.current.hasPointerCapture(pointerIdRef.current)
    ) {
      resizeHandleRef.current.releasePointerCapture(pointerIdRef.current);
    }
    const final = rightWidthPxRef.current;
    setRightWidthPx(final);
    saveRightSidebarWidthPx(final);
    if (rightColumnRef.current) {
      rightColumnRef.current.style.transition = '';
    }
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    document.body.style.touchAction = '';
    document.removeEventListener('pointermove', handlePointerMove);
    document.removeEventListener('pointerup', handlePointerUp);
    document.removeEventListener('pointercancel', handlePointerUp);
  }, [handlePointerMove]);

  const handleResizePointerDown = useCallback(
    (e: React.PointerEvent) => {
      e.preventDefault();
      if (isPanelHidden) return;
      const handle = e.currentTarget as HTMLDivElement;
      isDraggingRef.current = true;
      resizeHandleRef.current = handle;
      pointerIdRef.current = e.pointerId;
      if (rightColumnRef.current) {
        rightColumnRef.current.style.transition = 'none';
      }
      handle.setPointerCapture(e.pointerId);
      document.body.style.cursor = getResizeCursor(rightWidthPxRef.current);
      document.body.style.userSelect = 'none';
      document.body.style.touchAction = 'none';
      document.addEventListener('pointermove', handlePointerMove);
      document.addEventListener('pointerup', handlePointerUp);
      document.addEventListener('pointercancel', handlePointerUp);
    },
    [isPanelHidden, getResizeCursor, handlePointerMove, handlePointerUp],
  );

  useEffect(() => {
    return () => {
      document.removeEventListener('pointermove', handlePointerMove);
      document.removeEventListener('pointerup', handlePointerUp);
      document.removeEventListener('pointercancel', handlePointerUp);
      if (isDraggingRef.current) {
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        document.body.style.touchAction = '';
      }
    };
  }, [handlePointerMove, handlePointerUp]);

  // `inert` also keeps keyboard focus out of the read-only page. React 18
  // does not know the attribute, so set it directly.
  useEffect(() => {
    layoutRef.current?.toggleAttribute('inert', isReadOnly);
  }, [isReadOnly]);

  const effectiveRightWidth = isPanelHidden ? 0 : rightWidthPx;
  const showHandle = !isPanelHidden;

  const resizeCursor = getResizeCursor(rightWidthPx);

  return (
    <div
      ref={layoutRef}
      className={clsx(styles.layout, { [styles.readOnly]: isReadOnly })}
      data-testid="canvas-editor-layout"
    >
      <div className={styles.center}>
        <Editor context={context} />
      </div>
      {showHandle && (
        <div
          ref={resizeHandleRef}
          className={styles.resizeHandle}
          style={{ cursor: resizeCursor }}
          onPointerDown={handleResizePointerDown}
          role="separator"
          aria-orientation="vertical"
          aria-valuenow={rightWidthPx}
          aria-valuemin={SIDEBAR_MIN_PX}
          aria-valuemax={SIDEBAR_MAX_PX}
        />
      )}
      <div
        ref={rightColumnRef}
        className={clsx(styles.rightColumn, {
          [styles.rightColumnHidden]: isPanelHidden,
        })}
        style={{ width: effectiveRightWidth }}
      >
        <ContextualPanel />
      </div>
    </div>
  );
};

export default EditorLayout;
