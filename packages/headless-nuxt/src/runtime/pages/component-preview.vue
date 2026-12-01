<script setup lang="ts">
import { createError } from 'h3';
import { useAsyncData, useRequestEvent, useRoute } from 'nuxt/app';
import {
  CANVAS_COMPONENT_PREVIEW_QUERY,
  CANVAS_PATTERN_PREVIEW_QUERY,
} from '@drupal-canvas/headless';
import { isPageRedirect } from '@drupal-canvas/headless/server';

import CanvasComponentTree from '../components/CanvasComponentTree';
import {
  fetchComponentPreview,
  fetchPatternPreview,
  getDraftData,
} from '../server/session';

const route = useRoute();
const rawComponentId = route.query[CANVAS_COMPONENT_PREVIEW_QUERY];
const componentId = typeof rawComponentId === 'string' ? rawComponentId : null;
const rawPatternId = route.query[CANVAS_PATTERN_PREVIEW_QUERY];
const patternId = typeof rawPatternId === 'string' ? rawPatternId : null;
if (!componentId && !patternId) {
  throw createError({ statusCode: 404 });
}
// The request event exists only during SSR. useAsyncData carries that result
// in the Nuxt payload so hydration does not replace the preview with an empty
// client-side render.
const { data: page } = await useAsyncData(
  componentId
    ? `canvas-component-preview:${componentId}`
    : `canvas-pattern-preview:${patternId}`,
  async () => {
    const event = useRequestEvent();
    if (!event || !(await getDraftData(event))) {
      return null;
    }
    const result = componentId
      ? await fetchComponentPreview(event, componentId)
      : await fetchPatternPreview(event, patternId!);
    return result && !isPageRedirect(result) ? result : null;
  },
);
if (!page.value) {
  throw createError({ statusCode: 404 });
}
</script>

<template>
  <main data-canvas-component-preview-document>
    <CanvasComponentTree
      :tree="page?.content ?? null"
      :preview="page?.isPreview ?? false"
    />
  </main>
</template>

<style>
html,
body {
  margin: 0;
  background: white;
}

[data-canvas-component-preview-document] {
  position: fixed;
  inset: 0;
  z-index: 2147483646;
  overflow: auto;
  background: white;
}

nuxt-devtools {
  display: none !important;
}
</style>
