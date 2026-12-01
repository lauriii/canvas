import {
  CANVAS_COMPONENT_PREVIEW_QUERY,
  CANVAS_PATTERN_PREVIEW_QUERY,
} from '@drupal-canvas/headless';
import { isPageRedirect } from '@drupal-canvas/headless/server';

import { CanvasComponentTree } from './canvas-component-tree';
import { CanvasRuntime } from './canvas-runtime';
import {
  fetchComponentPreview,
  fetchPatternPreview,
  getDraftData,
} from './server';

interface ComponentPreviewPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * The isolated App Router page that reuses the current Canvas draft session
 * for component and pattern library thumbnails.
 * Mount it at app/api/canvas/component-preview/page.tsx.
 */
export async function ComponentPreviewPage({
  searchParams,
}: ComponentPreviewPageProps) {
  const query = await searchParams;
  const rawComponentId = query[CANVAS_COMPONENT_PREVIEW_QUERY];
  const componentId =
    typeof rawComponentId === 'string' ? rawComponentId : null;
  const rawPatternId = query[CANVAS_PATTERN_PREVIEW_QUERY];
  const patternId = typeof rawPatternId === 'string' ? rawPatternId : null;
  const draftData = await getDraftData();
  if (!draftData || (!componentId && !patternId)) {
    return null;
  }

  const page = componentId
    ? await fetchComponentPreview(componentId)
    : await fetchPatternPreview(patternId!);
  if (!page || isPageRedirect(page)) {
    return null;
  }

  return (
    <main data-canvas-component-preview-document>
      <style>{`
        html, body { margin: 0; background: white; }
        [data-canvas-component-preview-document] {
          position: fixed;
          inset: 0;
          z-index: 2147483646;
          overflow: auto;
          background: white;
        }
        nextjs-portal { display: none !important; }
      `}</style>
      <CanvasRuntime>
        <CanvasComponentTree
          tree={page.content}
          context={page.context}
          preview={page.isPreview}
        />
      </CanvasRuntime>
    </main>
  );
}

export default ComponentPreviewPage;
