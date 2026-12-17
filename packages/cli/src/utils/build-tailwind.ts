import { promises as fs } from 'node:fs';
import path from 'path';
import { compileCss, extractClassNameCandidates } from 'tailwindcss-in-browser';
import { upsertClassNameCandidatesInComment } from '@drupal-canvas/ui/features/code-editor/utils/classNameCandidates';
import { UNLAYERED_DISPLAY_UTILITIES } from '@drupal-canvas/ui/features/code-editor/utils/tailwindCss';
import { resolveHostGlobalCssPath } from '@drupal-canvas/vite-compat';

import { getConfig } from '../config';
import { analyzeImports } from '../lib/import-analyzer';
import { readLocalStyleLibraries } from '../lib/styles/style-library';
import {
  collectOptionClasses,
  definitionsFromStyleLibrary,
  readStylesSnapshot,
} from '../lib/styles/style-outputs';
import { transformCss } from '../lib/transform-css';
import { fileExists, formatFilePathForOutput } from './utils';

import type { DiscoveredComponent } from '@drupal-canvas/discovery';
import type { Result } from '../types/Result';

/**
 * Gets global CSS from the local project.
 * @returns Promise resolving to global CSS content.
 */
export async function getGlobalCss(): Promise<string> {
  const globalCssPath = resolveHostGlobalCssPath(process.cwd());
  if (await fileExists(globalCssPath)) {
    return await fs.readFile(globalCssPath, 'utf-8');
  }

  throw new Error(
    `Missing local Tailwind CSS file at ${formatFilePathForOutput(globalCssPath)}. Create this file, or set "globalCssPath" in canvas.config.json to an existing CSS file.`,
  );
}

// Builds CSS using the given class name candidates.
export async function buildTailwindCss(
  classNameCandidates: string[],
  globalSourceCodeCss: string,
  distDir: string,
) {
  const compiledTwCss = await compileCss(
    classNameCandidates,
    globalSourceCodeCss,
    {
      // Keep generated display utilities outside the utilities layer so they
      // can override Drupal System's unlayered `.hidden` class.
      unlayeredUtilities: UNLAYERED_DISPLAY_UTILITIES,
    },
  );
  const transformedTwCss = await transformCss(compiledTwCss);
  await fs.writeFile(path.join(distDir, 'index.css'), transformedTwCss);
}

async function upsertClassNameCandidatesForComponent(
  component: DiscoveredComponent,
  jsEntryPath: string,
  globalSourceCodeJs: string,
): Promise<{
  nextSource: string;
  nextClassNameCandidates: string[];
}> {
  // The entry and the local modules it imports (`@/lib/…`, relative files),
  // so classes in a shared helper are built too.
  const config = getConfig();
  const { files } = await analyzeImports(
    [jsEntryPath],
    path.resolve(config.componentDir),
    path.resolve(config.aliasBaseDir),
  );
  const sources = files.size > 0 ? [...files.keys()] : [jsEntryPath];
  const classNameCandidates = [
    ...new Set(
      (
        await Promise.all(
          sources.map(async (source) =>
            extractClassNameCandidates(await fs.readFile(source, 'utf-8')),
          ),
        )
      ).flat(),
    ),
  ];

  // Add it to our globally tracked index of class name candidates, which
  // are extracted from all local code components. They're stored as a JS comment
  // in the global asset library.
  // @see ui/src/features/code-editor/utils/classNameCandidates.ts
  return upsertClassNameCandidatesInComment(
    globalSourceCodeJs,
    component.name,
    classNameCandidates,
  );
}

/**
 * Option classes from local style libraries and the `.canvas/styles.json`
 * snapshot, so styles editors pick are built even when no component source
 * mentions them. Unreadable libraries are skipped: `canvas validate` reports
 * them.
 */
export async function getStyleOptionClassCandidates(
  projectRoot: string,
  stylesDir: string,
): Promise<string[]> {
  const libraries =
    (stylesDir
      ? await readLocalStyleLibraries(path.resolve(projectRoot, stylesDir))
      : null) ?? [];
  return collectOptionClasses([
    ...libraries.flatMap((local) => definitionsFromStyleLibrary(local.library)),
    ...(await readStylesSnapshot(projectRoot)),
  ]);
}

/**
 * Complete Tailwind CSS building workflow that can be shared between commands.
 * @param selectedComponents - Discovered local components to include in the build.
 * @param outputDir - Optional output directory. Defaults to the config componentDir/dist.
 */
export async function buildTailwindForComponents(
  selectedComponents: DiscoveredComponent[],
  outputDir?: string,
): Promise<Result> {
  const config = getConfig();
  const distDir = outputDir ?? path.join(config.componentDir, 'dist');

  // Get global CSS from the local project.
  let globalSourceCodeCss;
  try {
    globalSourceCodeCss = await getGlobalCss();
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    return {
      itemName: 'Tailwind CSS',
      success: false,
      details: [{ heading: 'Error getting global CSS', content: errorMessage }],
    };
  }

  let globalSourceCodeJs = '';
  let allClassNameCandidates: string[] = [];
  try {
    for (const component of selectedComponents) {
      if (!component.jsEntryPath) {
        continue;
      }
      const { nextSource, nextClassNameCandidates } =
        await upsertClassNameCandidatesForComponent(
          component,
          component.jsEntryPath,
          globalSourceCodeJs,
        );
      globalSourceCodeJs = nextSource;
      allClassNameCandidates = nextClassNameCandidates;
    }
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    return {
      itemName: 'Tailwind CSS',
      success: false,
      details: [
        {
          heading: 'Error extracting class name candidates',
          content: errorMessage,
        },
      ],
    };
  }

  // Write the local class name candidate index to the dist directory.
  try {
    await fs.mkdir(distDir, { recursive: true });
    const targetFile = path.join(distDir, 'index.js');
    await fs.writeFile(targetFile, globalSourceCodeJs, 'utf-8');
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    return {
      itemName: 'Tailwind CSS',
      success: false,
      details: [
        {
          heading: 'Error writing class name candidate index',
          content: errorMessage,
        },
      ],
    };
  }

  // Build the final Tailwind CSS.
  try {
    const styleCandidates = await getStyleOptionClassCandidates(
      process.cwd(),
      config.stylesDir,
    );
    await buildTailwindCss(
      [...new Set([...allClassNameCandidates, ...styleCandidates])],
      globalSourceCodeCss,
      distDir,
    );
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    return {
      itemName: 'Tailwind CSS',
      success: false,
      details: [
        { heading: 'Error building Tailwind CSS', content: errorMessage },
      ],
    };
  }

  return {
    itemName: 'Tailwind CSS',
    success: true,
  };
}
