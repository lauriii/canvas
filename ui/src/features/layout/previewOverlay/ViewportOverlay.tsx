import { useCallback, useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import ReactDOM from 'react-dom';

import { useAppSelector } from '@/app/hooks';
import {
  selectContentRegion,
  selectIsPerContentMode,
  selectLayout,
  selectTemplateFieldProps,
  selectVariantSlots,
} from '@/features/layout/layoutModelSlice';
import { usePreviewGeometry } from '@/features/layout/preview/PreviewGeometryContext';
import RegionOverlay from '@/features/layout/previewOverlay/RegionOverlay';
import TemplateFieldOverlay from '@/features/layout/previewOverlay/TemplateFieldOverlay';
import {
  selectDragging,
  selectEditorViewPortScale,
  selectZooming,
} from '@/features/ui/uiSlice';
import { useEditedItemLabel } from '@/hooks/useEditedItemLabel';
import useResizeObserver from '@/hooks/useResizeObserver';
import useTransitionEndListener from '@/hooks/useTransitionEndListener';
import useWindowResizeListener from '@/hooks/useWindowResizeListener';

import type React from 'react';

import styles from './PreviewOverlay.module.css';

interface ViewportOverlayProps {
  previewContainerRef: React.RefObject<HTMLDivElement>;
}
interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}
const ViewportOverlay: React.FC<ViewportOverlayProps> = (props) => {
  const { previewContainerRef } = props;
  const [portalRoot, setPortalRoot] = useState<HTMLElement | null>(null);
  const positionDivRef = useRef<HTMLDivElement | null>(null);
  const editorViewPortScale = useAppSelector(selectEditorViewPortScale);
  const contentRegion = useAppSelector(selectContentRegion);
  const layout = useAppSelector(selectLayout);
  const editedItem = useEditedItemLabel();
  const perContentMode = useAppSelector(selectIsPerContentMode);
  const variantSlots = useAppSelector(selectVariantSlots);
  const templateFieldProps = useAppSelector(selectTemplateFieldProps);
  const { templateFieldRects } = usePreviewGeometry();
  const [rect, setRect] = useState<Rect | null>(null);
  const { treeDragging, isDragging } = useAppSelector(selectDragging);
  const isZooming = useAppSelector(selectZooming);

  const updateRect = useCallback(() => {
    // The top and left must equal the distance from the parent (positionAnchor, which is always static) to the iFrame.
    // Using getBoundingClientRect takes the scale/transform origin into account whereas .offSet doesn't.
    if (previewContainerRef.current) {
      const parent = document.getElementById('positionAnchor');
      if (!parent) {
        return;
      }
      const parentRect = parent.getBoundingClientRect();
      const iframeRect = previewContainerRef.current.getBoundingClientRect();

      const newRect = {
        left: iframeRect.left - parentRect.left,
        top: iframeRect.top - parentRect.top,
        width: iframeRect.width,
        height: iframeRect.height,
      };

      setRect((prevState) => {
        if (
          !prevState ||
          prevState.left !== newRect.left ||
          prevState.top !== newRect.top ||
          prevState.width !== newRect.width ||
          prevState.height !== newRect.height
        ) {
          return newRect;
        }
        return prevState;
      });
    }
  }, [previewContainerRef]);

  useWindowResizeListener(updateRect);
  useResizeObserver(previewContainerRef, updateRect);

  useTransitionEndListener(
    previewContainerRef.current
      ? previewContainerRef.current.closest(
          '.canvasEditorFrameScalingContainer',
        )
      : null,
    updateRect,
  );

  useEffect(() => {
    const targetDiv = document.getElementById('canvasPreviewOverlay');
    if (targetDiv) {
      setPortalRoot(targetDiv);
    }
    updateRect();
  }, [previewContainerRef, updateRect, editorViewPortScale]);

  if (!portalRoot || !rect || treeDragging) return null;

  // This overlay is portalled and rendered higher up the DOM tree to ensure that when the editor frame is zoomed, the UI
  // rendered inside the overlay does not also scale. We don't want tiny text in the UI when a user zooms out for instance.
  return ReactDOM.createPortal(
    <div
      ref={positionDivRef}
      className={clsx('canvas--viewport-overlay', styles.viewportOverlay, {
        [styles.isZooming]: isZooming,
      })}
      style={{
        top: `${rect.top}px`,
        left: `${rect.left}px`,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
      }}
    >
      {/* Per-content editing: the template's entity fields are clickable.
          They render first, so exposed-slot regions paint on top. They are
          hidden while dragging, so they do not cover drop targets. */}
      {perContentMode &&
        !isDragging &&
        Object.entries(templateFieldRects).map(([id, fieldRect]) => {
          const [componentUuid, propName] = id.split('/');
          const field = templateFieldProps?.[componentUuid]?.[propName];
          return field ? (
            <TemplateFieldOverlay
              key={id}
              id={id}
              field={field}
              rect={fieldRect}
            />
          ) : null;
        })}
      {/* Per-content editing: every exposed-slot region renders, even when
          empty (it is a drop target, or an inherited unit anchored over the
          default). */}
      {perContentMode ? (
        layout.map((region) => (
          <RegionOverlay key={region.id} region={region} />
        ))
      ) : (
        <>
          <RegionOverlay
            region={contentRegion}
            label={editedItem.label}
            icon={<editedItem.Icon width={10} height={10} />}
          />
          {/* Content template editor: the template's fills for the slots of
              its page template, each where that slot renders. */}
          {layout
            .filter((region) => variantSlots?.[region.id])
            .map((region) => (
              <RegionOverlay key={region.id} region={region} />
            ))}
        </>
      )}
    </div>,
    portalRoot,
  );
};

export default ViewportOverlay;
