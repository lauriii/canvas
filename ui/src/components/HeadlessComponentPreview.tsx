import { useRef } from 'react';
import { useParams } from 'react-router';

import {
  calculateComponentPreviewSizing,
  COMPONENT_PREVIEW_IFRAME_HEIGHT,
  COMPONENT_PREVIEW_IFRAME_WIDTH,
} from '@/components/componentPreviewSizing';
import { useHeadlessDraftSession } from '@/features/layout/preview/useHeadlessDraftSession';

import type {
  CanvasGeometry,
  CanvasRect,
} from '@drupal-canvas/preview-geometry';
import type { HeadlessSettings } from '@drupal-canvas/types';

import styles from './ComponentPreview.module.css';

interface HeadlessComponentPreviewProps {
  /** The component or pattern to preview. */
  component: { id: string; name: string };
  settings: HeadlessSettings;
  /** Whether `component` is a component or a pattern. */
  previewType?: 'component' | 'pattern';
}

/**
 * Crops a component preview to its largest component, or a pattern preview to
 * the union of its components, because a pattern may have several roots.
 */
function getComponentCrop(
  geometry: CanvasGeometry[],
  iframeHeight: number,
  previewType: 'component' | 'pattern',
): CanvasRect | null {
  const componentCrops = geometry.flatMap(({ type, rect }) => {
    if (type !== 'component') {
      return [];
    }

    const left = Math.max(
      0,
      Math.min(COMPONENT_PREVIEW_IFRAME_WIDTH, rect.left),
    );
    const top = Math.max(0, Math.min(iframeHeight, rect.top));
    const right = Math.max(
      0,
      Math.min(COMPONENT_PREVIEW_IFRAME_WIDTH, rect.right),
    );
    const bottom = Math.max(0, Math.min(iframeHeight, rect.bottom));
    const width = right - left;
    const height = bottom - top;

    return width > 0 && height > 0
      ? [{ top, right, bottom, left, width, height }]
      : [];
  });

  if (previewType === 'pattern' && componentCrops.length > 0) {
    const top = Math.min(...componentCrops.map((crop) => crop.top));
    const right = Math.max(...componentCrops.map((crop) => crop.right));
    const bottom = Math.max(...componentCrops.map((crop) => crop.bottom));
    const left = Math.min(...componentCrops.map((crop) => crop.left));
    return {
      top,
      right,
      bottom,
      left,
      width: right - left,
      height: bottom - top,
    };
  }

  return (
    componentCrops.sort(
      (first, second) =>
        second.width * second.height - first.width * first.height,
    )[0] ?? null
  );
}

/**
 * Renders an app-owned component or a pattern through the configured headless
 * frontend.
 */
const HeadlessComponentPreview: React.FC<HeadlessComponentPreviewProps> = ({
  component,
  settings,
  previewType = 'component',
}) => {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const { entityId, entityType, previewEntityId, patternId } = useParams();
  const { geometry } = useHeadlessDraftSession(
    iframeRef,
    settings,
    entityType ?? (patternId ? 'pattern' : undefined),
    entityId ?? previewEntityId ?? patternId,
    undefined,
    COMPONENT_PREVIEW_IFRAME_HEIGHT,
    previewType === 'pattern'
      ? { patternPreviewId: component.id }
      : { componentPreviewId: component.id },
  );
  const componentCrop = getComponentCrop(
    geometry,
    COMPONENT_PREVIEW_IFRAME_HEIGHT,
    previewType,
  );
  const crop = componentCrop ?? {
    top: 0,
    right: COMPONENT_PREVIEW_IFRAME_WIDTH,
    bottom: COMPONENT_PREVIEW_IFRAME_HEIGHT,
    left: 0,
    width: COMPONENT_PREVIEW_IFRAME_WIDTH,
    height: COMPONENT_PREVIEW_IFRAME_HEIGHT,
  };
  const sizing = calculateComponentPreviewSizing(crop.width, crop.height);

  return (
    <div
      className={styles.wrapper}
      style={{
        width: `${sizing.width}px`,
        height: `${sizing.height}px`,
        visibility: componentCrop ? 'visible' : 'hidden',
      }}
      aria-label={`${component.name} headless preview thumbnail`}
    >
      <div
        className={styles.scaled}
        style={{
          width: `${COMPONENT_PREVIEW_IFRAME_WIDTH}px`,
          height: `${COMPONENT_PREVIEW_IFRAME_HEIGHT}px`,
          transform: `translate(${-crop.left * sizing.scale}px, ${-crop.top * sizing.scale}px) scale(${sizing.scale})`,
        }}
      >
        <iframe
          ref={iframeRef}
          title={component.name}
          width={COMPONENT_PREVIEW_IFRAME_WIDTH}
          height={COMPONENT_PREVIEW_IFRAME_HEIGHT}
          data-preview-component-id={component.id}
          className={styles.iframe}
          tabIndex={-1}
        />
      </div>
    </div>
  );
};

export default HeadlessComponentPreview;
