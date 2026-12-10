import path from 'path';

import { formatFilePathForOutput } from '../../utils/utils';
import { brandKitStylesHash } from './brand-kit-styles';
import {
  findStyleLibraryCollisions,
  formatStyleLibraryDiagnostic,
  styleLibraryHash,
} from './style-library';
import { updatePulledBases } from './style-outputs';

import type { ApiService } from '../../services/api';
import type { Result } from '../../types/Result';
import type { BrandKitStyles } from './brand-kit-styles';
import type { LocalStyleLibrary, StyleLibraryPayload } from './style-library';

/**
 * How a local file relates to the site and to the base recorded at the last
 * pull:
 * - `conflict`: the file and the site both changed since the last pull;
 * - `site-changed`: only the site changed, so pushing the file would revert
 *   the site's edit.
 * Push sends neither without `--force`.
 */
export type ThreeWayOperation =
  'update' | 'unchanged' | 'conflict' | 'site-changed';

export interface StyleLibraryPushPlanEntry {
  local: LocalStyleLibrary;
  operation: 'create' | ThreeWayOperation;
}

export const SITE_CHANGED_DETAIL =
  'Skipped (changed on the site since the last pull)';
export const SITE_CHANGED_HINT =
  'Run canvas pull to get changes made on the site since the last pull, or push with --force to overwrite them.';
export const CONFLICT_MESSAGE =
  'Changed locally and on the site since the last pull. Run canvas pull and merge your changes, or push with --force to overwrite the site.';

/**
 * Compares hashes of the local and site versions with the base recorded at the
 * last pull. Without a base, any difference is an update, as in a two-way
 * comparison.
 */
export function planThreeWay(
  local: string,
  remote: string,
  base: string | null | undefined,
): ThreeWayOperation {
  if (local === remote) {
    return 'unchanged';
  }
  if (!base || base === remote) {
    return 'update';
  }
  return local === base ? 'site-changed' : 'conflict';
}

/**
 * The site style library that Brand kit > Styles edits. Keep in sync with
 * `OWN_LIBRARY` in the UI's BrandKitStylesSection.tsx.
 */
export const BRAND_KIT_STYLE_LIBRARY_ID = 'brand_kit';

/**
 * Validates local libraries and splits off the brand kit's own library, which
 * push skips by default: pull writes it to disk, and pushing that copy back
 * would revert edits made in the brand kit since the pull. A skipped library
 * is checked for rule errors only. Style IDs it shares with pushed libraries
 * are not errors, because a stale copy does not reach the site.
 */
export function prepareStyleLibraryPush(
  libraries: LocalStyleLibrary[],
  includeBrandKitLibrary: boolean,
): { pushed: LocalStyleLibrary[]; errors: Result[]; messages: string[] } {
  const isSkipped = (local: LocalStyleLibrary) =>
    !includeBrandKitLibrary && local.library.id === BRAND_KIT_STYLE_LIBRARY_ID;
  const pushed = libraries.filter((local) => !isSkipped(local));
  const skipped = libraries.filter(isSkipped);
  return {
    pushed,
    errors: [
      ...collectStyleLibraryErrors(pushed),
      ...collectStyleLibraryErrors(skipped),
    ],
    messages: skipped.map(
      (local) =>
        `Skipped ${formatFilePathForOutput(local.filePath)}: it is edited in the brand kit. Use --include-brand-kit-library to push it.`,
    ),
  };
}

/**
 * Returns a failed result per library with local rule errors. Warnings, such
 * as options without a value, do not block a push.
 */
export function collectStyleLibraryErrors(
  libraries: LocalStyleLibrary[],
  definitions: { id: string; provider?: string; providerType?: string }[] = [],
): Result[] {
  const collisions = findStyleLibraryCollisions(libraries, definitions);
  return libraries
    .map((local): Result | null => {
      const messages = [
        ...local.diagnostics
          .filter((diagnostic) => diagnostic.severity === 'error')
          .map(formatStyleLibraryDiagnostic),
        ...(collisions.get(local) ?? []),
      ];
      return messages.length > 0
        ? {
            itemName: path.relative(process.cwd(), local.filePath),
            itemType: 'Style library',
            success: false,
            details: [{ content: messages.join('\n') }],
          }
        : null;
    })
    .filter((result): result is Result => result !== null);
}

/**
 * Plans which local libraries to create or update. `bases` holds the library
 * hashes from `.canvas/pulled.json`; a library without one is compared with
 * the site only.
 */
export function planStyleLibraryPush(
  libraries: LocalStyleLibrary[],
  remote: StyleLibraryPayload[],
  bases: Record<string, string> = {},
): StyleLibraryPushPlanEntry[] {
  const remoteById = new Map(remote.map((library) => [library.id, library]));
  return libraries.map((local) => {
    const existing = remoteById.get(local.library.id);
    return {
      local,
      operation: !existing
        ? 'create'
        : planThreeWay(
            styleLibraryHash(local.library),
            styleLibraryHash(existing),
            bases[local.library.id],
          ),
    };
  });
}

/**
 * Pushes planned libraries one by one. Unchanged libraries are not sent, so
 * a push right after a pull changes nothing on the site. Conflicts and
 * libraries changed only on the site are sent only with `force`. Canvas
 * validation errors name the offending style or option in their source
 * pointer.
 *
 * Returns a result per library, and the hashes of the libraries that now
 * match the site, for `.canvas/pulled.json`.
 */
export async function pushStyleLibraries(
  plan: StyleLibraryPushPlanEntry[],
  apiService: Pick<ApiService, 'createStyleLibrary' | 'updateStyleLibrary'>,
  force = false,
): Promise<{ results: Result[]; bases: Record<string, string> }> {
  const results: Result[] = [];
  const bases: Record<string, string> = {};
  for (const { local, operation } of plan) {
    const itemName = path.basename(local.filePath);
    if (!force && operation === 'site-changed') {
      results.push({
        itemName,
        success: true,
        details: [{ content: SITE_CHANGED_DETAIL }],
      });
      continue;
    }
    if (!force && operation === 'conflict') {
      results.push({
        itemName,
        success: false,
        details: [{ content: CONFLICT_MESSAGE }],
      });
      continue;
    }
    try {
      if (operation === 'create') {
        await apiService.createStyleLibrary(local.library);
      } else if (operation !== 'unchanged') {
        await apiService.updateStyleLibrary(local.library);
      }
      bases[local.library.id] = styleLibraryHash(local.library);
      results.push({
        itemName,
        success: true,
        details: [
          {
            content:
              operation === 'create'
                ? 'Created'
                : operation === 'unchanged'
                  ? 'Unchanged'
                  : operation === 'update'
                    ? 'Updated'
                    : 'Updated (forced)',
          },
        ],
      });
    } catch (error) {
      results.push({
        itemName,
        success: false,
        details: [
          { content: error instanceof Error ? error.message : String(error) },
        ],
      });
    }
  }
  return { results, bases };
}

/**
 * Lists the style libraries, and the brand kit style options, that changed
 * both locally and on the site since the last pull. Without `--force`, push
 * stops before pushing anything when this is not empty.
 */
export function collectStyleConflicts(
  plan: StyleLibraryPushPlanEntry[],
  brandKitStylesOperation: ThreeWayOperation | undefined,
  projectRoot: string,
): Result[] {
  return [
    ...plan
      .filter((entry) => entry.operation === 'conflict')
      .map((entry) => ({
        itemName: path.relative(projectRoot, entry.local.filePath),
        itemType: 'Style library',
        success: false,
        details: [{ content: CONFLICT_MESSAGE }],
      })),
    ...(brandKitStylesOperation === 'conflict'
      ? [
          {
            itemName: 'canvas.brand-kit.json styles',
            itemType: 'Brand kit style options',
            success: false,
            details: [{ content: CONFLICT_MESSAGE }],
          },
        ]
      : []),
  ];
}

/**
 * Pushes the style options of `canvas.brand-kit.json` (none and an empty map
 * clear them) three-way against the site and the base in
 * `.canvas/pulled.json`. Options changed only on the site are kept, and a
 * conflict throws, unless `force` is set. After a push, or when nothing
 * differs, the local options become the new base.
 */
export async function pushBrandKitStyles(
  styles: BrandKitStyles | null,
  apiService: Pick<ApiService, 'getBrandKit' | 'updateBrandKitStyles'>,
  options: { projectRoot: string; base: string | null; force: boolean },
): Promise<ThreeWayOperation> {
  const local = styles && Object.keys(styles).length > 0 ? styles : null;
  const remote = (await apiService.getBrandKit()).styles ?? null;
  const operation = planThreeWay(
    brandKitStylesHash(local),
    brandKitStylesHash(remote),
    options.base,
  );
  if (operation === 'site-changed' && !options.force) {
    return operation;
  }
  if (operation === 'conflict' && !options.force) {
    throw new Error(CONFLICT_MESSAGE);
  }
  if (operation !== 'unchanged') {
    await apiService.updateBrandKitStyles(local);
  }
  await updatePulledBases(options.projectRoot, {
    brandKitStyles: brandKitStylesHash(local),
  });
  return operation;
}
