/**
 * @file
 * Builds the document of a code component preview iframe.
 *
 * The code editor previews the component being edited. Build's Global CSS
 * section previews a sample component with the global CSS being edited.
 *
 * @see ui/lib/code-editor-preview.js
 */

import { buildColorStyles } from '@/features/brandKit/colorCss';
import {
  buildFontFaceStyles,
  getFontPreloadDefinitions,
} from '@/features/brandKit/fontCss';
import {
  getCanvasSettings,
  getDrupal,
  getDrupalSettings,
} from '@/utils/drupal-globals';

import type {
  BrandKit,
  CodeComponentPropPreviewValue,
  CodeComponentSerialized,
} from '@/types/CodeComponent';

/**
 * Returns the URL that serves a code component's working copy, as `kind`
 * ("js" or "css"): its auto-save, or else the published component.
 */
export const getCodeComponentAutoSaveUrl = (
  kind: 'js' | 'css',
  componentId: string,
): string =>
  getDrupal().url(
    `canvas/api/v0/auto-saves/${kind}/js_component/${componentId}`,
  );

/**
 * Returns the page's import maps for the preview, so code components can
 * import other code components' working copies (`@/components/<id>`).
 */
export const getPreviewImportMapTags = (): string => {
  const previewImportMapAdditions = {
    '@/components/': getDrupal().url(
      'canvas/api/v0/auto-saves/js/js_component/',
    ),
  };
  return Array.from(document.querySelectorAll('script[type="importmap"]'))
    .map((el) => {
      try {
        const importMap = JSON.parse(el.textContent || '{}');
        if (importMap.imports) {
          importMap.imports = {
            ...importMap.imports,
            ...previewImportMapAdditions,
          };
        }
        return `<script type="importmap">${JSON.stringify(importMap)}</script>`;
      } catch {
        return el.outerHTML;
      }
    })
    .join('\n');
};

export interface PreviewDocumentOptions {
  importMapTags: string;
  // The code components whose working copy CSS is linked: those the previewed
  // component may import.
  codeComponents: Record<string, CodeComponentSerialized> | undefined;
  // The component whose CSS is given as `componentCss` instead of linked.
  componentId?: string;
  componentCss: string;
  globalCss: string;
  brandKitColors: BrandKit['colors'];
  brandKitFonts: BrandKit['fonts'];
  // Where the preview script imports the component and its slot examples
  // from, and what it renders them with.
  compiledJsUrl: string;
  compiledJsForSlotsUrl: string;
  propValues: Record<string, CodeComponentPropPreviewValue>;
  slotNames: string[];
}

/**
 * Builds the document of a code component preview iframe.
 */
export const buildPreviewDocument = ({
  importMapTags,
  codeComponents,
  componentId,
  componentCss,
  globalCss,
  brandKitColors,
  brandKitFonts,
  compiledJsUrl,
  compiledJsForSlotsUrl,
  propValues,
  slotNames,
}: PreviewDocumentOptions): string => {
  const colorCss = buildColorStyles(brandKitColors ?? []);
  const fontCss = buildFontFaceStyles(brandKitFonts ?? []);
  const fontPreloads = getFontPreloadDefinitions(brandKitFonts ?? [])
    .map(
      ({ href, type }) =>
        `<link rel="preload" as="font" type="${type}" href="${href}" crossorigin="anonymous" />`,
    )
    .join('\n');
  // Add CSS for all code components except the one given as componentCss.
  // @todo Make this more efficient by introducing better backend support, see https://drupal.org/i/3520867
  const componentCssLinks = Object.keys(codeComponents ?? {})
    .filter(
      (componentName) =>
        codeComponents?.[componentName].machineName !== componentId,
    )
    .map(
      (componentName) =>
        `<link rel="stylesheet" href="${getCodeComponentAutoSaveUrl('css', componentName)}" />`,
    )
    .join('\n');
  // Remove the `canvas` and `canvasExtension` properties from `drupalSettings`.
  // They are only added for the Canvas UI, and are not available normally.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { canvas, canvasExtension, ...drupalSettings } = getDrupalSettings();
  // The data the preview script renders the component with. It is loaded via
  // an `src` attribute instead of inline because of Content Security Policy
  // (CSP) restrictions.
  const previewJsData = JSON.stringify({
    compiledJsUrl,
    compiledJsForSlotsUrl,
    propValues,
    slotNames,
    drupalSettings,
  });
  return `
    <html>
      <head>
        ${importMapTags}
        ${fontPreloads}
        <style>${fontCss}</style>
        <style>${colorCss}</style>
        <style>${globalCss}</style>
        ${componentCssLinks}
        <style>${componentCss}</style>
        <script id="canvas-code-editor-preview-data" type="application/json">
          ${previewJsData}
        </script>
        <script type="module" src="${getCanvasSettings()?.codeEditorPreviewUrl}"></script>
      </head>
      <body>
        <div id="canvas-code-editor-preview-root"></div>
        <script>
          document.addEventListener('click', function (e) {
            const anchor = e.target.closest('a');
            if (anchor) {
              e.preventDefault();
              e.stopPropagation();
            }
          });
        </script>
      </body>
    </html>`;
};
