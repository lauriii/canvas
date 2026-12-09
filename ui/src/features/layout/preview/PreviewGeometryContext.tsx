import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from 'react';
import isEqual from 'lodash/isEqual';

import type { ReactNode } from 'react';
import type {
  CanvasBoundaryType,
  CanvasGeometry,
  CanvasRect,
} from '@drupal-canvas/preview-geometry';

export type CanvasGeometryMap = Record<
  CanvasBoundaryType,
  Record<string, CanvasGeometry>
>;

/**
 * Per-content editing: the measured output of each template prop that prints
 * an entity field, keyed by `{componentUuid}/{propName}`.
 */
export type TemplateFieldRects = Record<string, CanvasRect>;

interface PreviewGeometryContextValue {
  geometryMap: CanvasGeometryMap;
  templateFieldRects: TemplateFieldRects;
}

interface PreviewGeometryContextUpdater {
  updateGeometry: (geometry: CanvasGeometry[]) => void;
  updateTemplateFieldRects: (rects: TemplateFieldRects) => void;
  clearGeometry: () => void;
}

const ValueContext = createContext<PreviewGeometryContextValue | null>(null);
const UpdateContext = createContext<PreviewGeometryContextUpdater | null>(null);

function emptyGeometryMap(): CanvasGeometryMap {
  return { component: {}, slot: {}, region: {} };
}

export function indexCanvasGeometry(
  geometry: CanvasGeometry[],
): CanvasGeometryMap {
  const map = emptyGeometryMap();
  geometry.forEach((item) => {
    map[item.type][item.id] = item;
  });
  return map;
}

export const usePreviewGeometry = (): PreviewGeometryContextValue => {
  const context = useContext(ValueContext);
  if (context === null) {
    throw new Error('usePreviewGeometry must be used within a Provider');
  }
  return context;
};

export const usePreviewGeometryUpdater = (): PreviewGeometryContextUpdater => {
  const context = useContext(UpdateContext);
  if (context === null) {
    throw new Error('usePreviewGeometryUpdater must be used within a Provider');
  }
  return context;
};

export const PreviewGeometryProvider: React.FC<{ children: ReactNode }> = ({
  children,
}) => {
  const [geometryMap, setGeometryMap] =
    useState<CanvasGeometryMap>(emptyGeometryMap);
  const [templateFieldRects, setTemplateFieldRects] =
    useState<TemplateFieldRects>({});
  const updateGeometry = useCallback((geometry: CanvasGeometry[]) => {
    const next = indexCanvasGeometry(geometry);
    setGeometryMap((previous) => (isEqual(previous, next) ? previous : next));
  }, []);
  const updateTemplateFieldRects = useCallback((next: TemplateFieldRects) => {
    setTemplateFieldRects((previous) =>
      isEqual(previous, next) ? previous : next,
    );
  }, []);
  const clearGeometry = useCallback(() => {
    setGeometryMap(emptyGeometryMap());
    setTemplateFieldRects({});
  }, []);
  const value = useMemo(
    () => ({ geometryMap, templateFieldRects }),
    [geometryMap, templateFieldRects],
  );
  const updater = useMemo(
    () => ({ updateGeometry, updateTemplateFieldRects, clearGeometry }),
    [clearGeometry, updateGeometry, updateTemplateFieldRects],
  );

  return (
    <ValueContext.Provider value={value}>
      <UpdateContext.Provider value={updater}>
        {children}
      </UpdateContext.Provider>
    </ValueContext.Provider>
  );
};
