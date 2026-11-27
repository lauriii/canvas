/**
 * @file
 * Compiles CSS code for individual components or global Tailwind CSS.
 *
 * Utility functions are provided by our `tailwindcss-in-browser` package.
 * @see https://www.npmjs.com/package/tailwindcss-in-browser
 */

import { useCallback, useMemo } from 'react';
import {
  compilePartialCss,
  compileCss as compileTailwindCss,
  extractClassNameCandidates,
  transformCss as transformCssWithLightningCss,
} from 'tailwindcss-in-browser';

import { useStyleDefinitions } from '@/features/styles/useComponentStyles';
import { getBaseUrl, getCanvasSettings } from '@/utils/drupal-globals';

import { styleOptionClassCandidates } from '../utils/classNameCandidates';
import { UNLAYERED_DISPLAY_UTILITIES } from '../utils/tailwindCss';

const CANVAS_MODULE_UI_PATH =
  `${getBaseUrl()}${getCanvasSettings().canvasModulePath}/ui` as const;

/**
 * Transforms CSS with Lightning CSS.
 *
 * When served in production, the WASM asset path needs to be relative to the
 * Drupal web root, so we pass the asset base URL as `wasmBaseUrl`. In
 * development mode, the library's default URL is resolved by Vite.
 */
const transformCss = (css: string): Promise<string> =>
  transformCssWithLightningCss(css, {
    wasmBaseUrl:
      import.meta.env.MODE === 'production'
        ? `${CANVAS_MODULE_UI_PATH}/dist/assets`
        : undefined,
  });

const useCompileCss = (): {
  extractClassNameCandidates: (markup: string) => string[];
  transformCss: (css: string) => Promise<string>;
  buildTailwindCssFromClassNameCandidates: (
    classNameCandidates: string[],
    configurationCss: string,
  ) => Promise<{ css: string; error?: string }>;
  buildComponentCss: (
    componentCss: string,
    configurationCss: string,
  ) => Promise<{ css: string; error?: string }>;
} => {
  // Style option classes are built too: editors can pick an option that no
  // component source mentions.
  // ponytail: a compile before the styles request resolves omits them; the next one adds them back.
  const { definitions } = useStyleDefinitions();
  const styleClasses = useMemo(
    () => styleOptionClassCandidates(Object.values(definitions)).join(' '),
    [definitions],
  );
  return {
    /**
     * Extracts class names candidates from markup.
     *
     * They can be used to build CSS with Tailwind CSS.
     */
    extractClassNameCandidates,

    /**
     * The transformCss() function transforms modern CSS syntax into
     * browser-compatible code.
     *
     * It uses Lightning CSS under the hood with the same configuration
     * as Tailwind CSS does internally to transform CSS syntax.
     */
    transformCss,

    /**
     * Builds CSS with Tailwind CSS using class name candidates.
     *
     * @param classNameCandidates - Class name candidates.
     * @param configurationCss - Global CSS / Tailwind CSS configuration.
     *
     * @see https://www.npmjs.com/package/tailwindcss-in-browser#tailwind-css-4-configuration
     */
    buildTailwindCssFromClassNameCandidates: useCallback(
      async (classNameCandidates: string[], configurationCss: string) => {
        try {
          const compiledCss = await compileTailwindCss(
            styleClasses
              ? [
                  ...new Set([
                    ...classNameCandidates,
                    ...styleClasses.split(' '),
                  ]),
                ]
              : classNameCandidates,
            configurationCss,
            {
              unlayeredUtilities: UNLAYERED_DISPLAY_UTILITIES,
            },
          );
          // The CSS syntax needs to be transformed.
          const transformedCss = await transformCss(compiledCss);
          return { css: transformedCss };
        } catch (error) {
          console.error('Failed to compile Tailwind CSS:', error);
          return {
            css: '/*! Compiling Tailwind CSS failed. */',
            error: `Failed to compile Tailwind CSS:', ${error}`,
          };
        }
      },
      [styleClasses],
    ),

    /**
     * Builds Component CSS with Tailwind CSS resolving @apply directives.
     *
     * @param componentCss - Component CSS.
     * @param configurationCss - Global CSS / Tailwind CSS configuration.
     *
     * @see https://www.npmjs.com/package/tailwindcss-in-browser#tailwind-css-4-configuration
     */
    buildComponentCss: useCallback(async (componentCss, configurationCss) => {
      try {
        const compiledComponentCss = await compilePartialCss(
          componentCss,
          configurationCss,
        );
        // The CSS syntax needs to be transformed.
        const transformedComponentCss =
          await transformCss(compiledComponentCss);
        return { css: transformedComponentCss };
      } catch (error) {
        console.error('Failed to compile component CSS:', error);
        return {
          css: '/*! Compiling component CSS failed. */',
          error: `Failed to compile component CSS:', ${error}`,
        };
      }
    }, []),
  };
};

export default useCompileCss;
