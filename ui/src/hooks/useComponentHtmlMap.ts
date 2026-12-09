import { useEffect, useRef } from 'react';
import { createCanvasGeometryObserver } from '@drupal-canvas/preview-geometry';

import { useAppSelector } from '@/app/hooks';
import { measureTemplateFieldRects } from '@/features/layout/exposedSlots';
import { selectTemplateFieldProps } from '@/features/layout/layoutModelSlice';
import { usePreviewDomUpdater } from '@/features/layout/preview/PreviewDomContext';
import { usePreviewGeometryUpdater } from '@/features/layout/preview/PreviewGeometryContext';
import { mapCanvasDocument } from '@/utils/function-utils';

export function useComponentHtmlMap(iframe: HTMLIFrameElement | null) {
  const { updateDomMaps, clearDomMaps } = usePreviewDomUpdater();
  const { updateGeometry, updateTemplateFieldRects, clearGeometry } =
    usePreviewGeometryUpdater();
  const iframeDocument = iframe?.contentDocument ?? null;

  // Per-content editing: the template's entity fields are measured with every
  // geometry snapshot, and again when the field mapping changes.
  const templateFieldProps = useAppSelector(selectTemplateFieldProps);
  const templateFieldPropsRef = useRef(templateFieldProps);
  const measureTemplateFieldsRef = useRef<() => void>(() => {});
  useEffect(() => {
    templateFieldPropsRef.current = templateFieldProps;
    measureTemplateFieldsRef.current();
  }, [templateFieldProps]);

  useEffect(() => {
    clearDomMaps();
    clearGeometry();
    const view = iframeDocument?.defaultView;
    if (!iframeDocument?.body || !view) {
      return;
    }

    const refreshDomMaps = () => {
      updateDomMaps(mapCanvasDocument(iframeDocument));
    };
    refreshDomMaps();
    const measureTemplateFields = () => {
      updateTemplateFieldRects(
        measureTemplateFieldRects(
          iframeDocument,
          templateFieldPropsRef.current,
        ),
      );
    };
    measureTemplateFieldsRef.current = measureTemplateFields;
    const geometryObserver = createCanvasGeometryObserver({
      root: iframeDocument,
      onChange: (geometry) => {
        updateGeometry(geometry);
        measureTemplateFields();
      },
    });

    const observer = new view.MutationObserver((mutations) => {
      if (mutations.length === 0) {
        return;
      }
      refreshDomMaps();
    });

    observer.observe(iframeDocument, {
      attributes: false,
      characterData: false,
      childList: true,
      subtree: true,
    });

    return () => {
      observer.disconnect();
      geometryObserver.disconnect();
      measureTemplateFieldsRef.current = () => {};
      clearDomMaps();
      clearGeometry();
    };
  }, [
    clearDomMaps,
    clearGeometry,
    iframeDocument,
    updateDomMaps,
    updateGeometry,
    updateTemplateFieldRects,
  ]);
}
