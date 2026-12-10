import fs from 'fs/promises';
import path from 'path';
import chalk from 'chalk';
import { Option } from 'commander';
import * as p from '@clack/prompts';
import {
  detectHeadlessSdk,
  discoverCanvasProject,
  loadComponentsMetadata,
} from '@drupal-canvas/discovery';

import {
  ensureBrandKitFileReadable,
  ensureConfig,
  getConfig,
  parseBooleanSetting,
} from '../config.js';
import {
  buildColorPushPlannedResults,
  pushColors,
} from '../lib/colors/color-push.js';
import { validateColorsConfig } from '../lib/colors/color-validate.js';
import {
  buildFontPushPlannedResults,
  pushFonts,
} from '../lib/fonts/font-push.js';
import { brandKitStylesHash } from '../lib/styles/brand-kit-styles';
import { readLocalStyleLibraries } from '../lib/styles/style-library';
import {
  collectStyleLibraryErrors,
  CONFLICT_MESSAGE,
  planStyleLibraryPush,
  planThreeWay,
  prepareStyleLibraryPush,
  pushStyleLibraries,
  SITE_CHANGED_DETAIL,
  SITE_CHANGED_HINT,
} from '../lib/styles/style-library-push';
import {
  readPulledBases,
  updatePulledBases,
} from '../lib/styles/style-outputs';
import {
  createApiService,
  ensureAuthConfig,
  supportsPageVariants,
} from '../services/api.js';
import { buildCanvasProject } from '../utils/build-project';
import {
  applySyncOptionAliasesAndWarnings,
  parseBooleanOption,
  pluralize,
  pluralizeComponent,
  updateConfigFromOptions,
} from '../utils/command-helpers';
import { printCommandIntro } from '../utils/command-intro';
import {
  collectContentTemplateResults,
  prepareContentTemplates,
  pushContentTemplates,
} from '../utils/prepare-content-templates-push';
import {
  collectPageVariantResults,
  preparePageVariants,
  pushPageVariants,
} from '../utils/prepare-page-variants-push';
import {
  collectPageResults,
  entitiesHaveColorProps,
  preparePages,
  pushPages,
} from '../utils/prepare-pages-push';
import {
  prepareGlobalAssetLibraryUpdate,
  pushBuiltComponents,
} from '../utils/prepare-push';
import {
  formatErrorMessage,
  PushPhaseError,
  ReportedPushError,
  runPushResourcePipeline,
} from '../utils/push-resource-pipeline';
import {
  reportResults,
  splitFailedResultsByFile,
} from '../utils/report-results';
import { createProgressCallback, processInPool } from '../utils/request-pool';
import { preflightCodeComponentPayloads } from '../utils/target-component-metadata';
import { formatFilePathForOutput } from '../utils/utils';
import { validateContentTemplates } from '../utils/validate-content-template';
import { validatePages } from '../utils/validate-page';
import { validatePageTemplates } from '../utils/validate-page-variant';

import type { DiscoveryWarning } from '@drupal-canvas/discovery';
import type { Command } from 'commander';
import type { ColorPushOutcome } from '../lib/colors/color-push.js';
import type {
  StyleLibraryPushPlanEntry,
  ThreeWayOperation,
} from '../lib/styles/style-library-push';
import type { ApiService } from '../services/api.js';
import type {
  AssetLibrary,
  BrandKitColorEntry,
  BrandKitFontEntry,
  BuildManifest,
  UploadedArtifact,
  UploadedArtifactResult,
} from '../types/Component.js';
import type { ContentTemplateListItem } from '../types/ContentTemplate.js';
import type { PageListItem } from '../types/Page.js';
import type { Result } from '../types/Result.js';
import type { CommandSummaryResource } from '../utils/command-summary';

interface PushOptions {
  clientId?: string;
  clientSecret?: string;
  siteUrl?: string;
  scope?: string;
  includePages?: boolean;
  includeContentTemplates?: boolean;
  pages?: boolean;
  contentTemplates?: boolean;
  pageTemplates?: boolean;
  includeBrandKit?: boolean;
  includeBrandKitLibrary?: boolean;
  force?: boolean;
  pruneColors?: boolean;
  dir?: string;
  yes?: boolean;
}

type PlannedPushResourceKey =
  | 'components'
  | 'pages'
  | 'content-templates'
  | 'page-templates'
  | 'brand-kit'
  | 'brand-kit-colors'
  | 'style-libraries';

interface NotStartedPushResource {
  key: PlannedPushResourceKey;
  label: string;
  operations: Map<string, number>;
}

const PLANNED_OPERATION_ORDER = ['create', 'update', 'delete'];
const SUMMARY_CHILD_INDENT = '  ';
const SUMMARY_DETAIL_INDENT = '    ';
const PUSH_REPORT_OPTIONS = {
  showTitle: false,
  indent: false,
  failureStyle: 'inline' as const,
};

class ArtifactUploadError extends Error {
  constructor(public readonly failedResults: Result[]) {
    super(
      [
        'Some uploads failed:',
        ...failedResults.map(formatArtifactUploadFailureMessage),
      ].join('\n'),
    );
    this.name = 'ArtifactUploadError';
  }
}

function comparePlannedOperations(a: string, b: string): number {
  const aIndex = PLANNED_OPERATION_ORDER.indexOf(a);
  const bIndex = PLANNED_OPERATION_ORDER.indexOf(b);
  return (
    (aIndex === -1 ? PLANNED_OPERATION_ORDER.length : aIndex) -
      (bIndex === -1 ? PLANNED_OPERATION_ORDER.length : bIndex) ||
    a.localeCompare(b)
  );
}

function formatNotStartedResource(resource: NotStartedPushResource): string {
  const operations = [...resource.operations.entries()]
    .sort(([a], [b]) => comparePlannedOperations(a, b))
    .map(([operation, count]) => `${count} ${operation}`)
    .join(', ');
  return `${resource.label}: ${operations}`;
}

function removeNotStartedResource(
  resources: NotStartedPushResource[],
  key: PlannedPushResourceKey,
): void {
  const index = resources.findIndex((resource) => resource.key === key);
  if (index !== -1) {
    resources.splice(index, 1);
  }
}

function buildNotStartedResources(
  plannedResults: Result[],
): NotStartedPushResource[] {
  const resourceDefinitions: Array<{
    key: PlannedPushResourceKey;
    label: string;
    itemType: string;
  }> = [
    { key: 'components', label: 'Components', itemType: 'Component' },
    { key: 'pages', label: 'Pages', itemType: 'Page' },
    {
      key: 'content-templates',
      label: 'Content templates',
      itemType: 'Content template',
    },
    {
      key: 'page-templates',
      label: 'Page templates',
      itemType: 'Page template',
    },
    { key: 'brand-kit', label: 'brand kit', itemType: 'Font variant' },
    {
      key: 'brand-kit-colors',
      label: 'brand kit colors',
      itemType: 'Color',
    },
    {
      key: 'style-libraries',
      label: 'Style libraries',
      itemType: 'Style library',
    },
  ];

  return resourceDefinitions
    .map((definition) => {
      const operations = new Map<string, number>();
      for (const result of plannedResults) {
        if (result.itemType !== definition.itemType) {
          continue;
        }
        const operation = result.details?.[0]?.content.trim();
        if (!operation) {
          continue;
        }
        operations.set(operation, (operations.get(operation) ?? 0) + 1);
      }
      return operations.size > 0
        ? {
            key: definition.key,
            label: definition.label,
            operations,
          }
        : null;
    })
    .filter((resource): resource is NotStartedPushResource =>
      Boolean(resource),
    );
}

export function formatDiscoveryWarning(warning: DiscoveryWarning): string {
  const location = warning.path
    ? ` (${formatFilePathForOutput(warning.path)})`
    : '';
  return `${warning.message}${location}`;
}

export function formatDiscoveryWarningReport(
  warnings: DiscoveryWarning[],
): string | null {
  if (warnings.length === 0) {
    return null;
  }

  return [
    'Warnings',
    ...warnings.map(
      (warning) =>
        `${SUMMARY_CHILD_INDENT}${chalk.yellow('!')} ${formatDiscoveryWarning(warning)}`,
    ),
  ].join('\n');
}

function reportDiscoveryWarnings(warnings: DiscoveryWarning[]): void {
  const report = formatDiscoveryWarningReport(warnings);
  if (report) {
    p.log.message(report);
  }
}

function formatArtifactUploadFailureMessage(result: Result): string {
  const message = result.details?.[0]?.content ?? 'Unknown error';
  return `Failed to upload ${result.itemName}: ${message}`;
}

function reportPushFailure(
  error: unknown,
  completedResources: CommandSummaryResource[],
  notStartedResources: NotStartedPushResource[],
): void {
  const message = formatErrorMessage(error);
  const isAuthFailure =
    !(error instanceof PushPhaseError) &&
    (message.includes('Authentication Error') ||
      message.includes('Authentication failed'));
  const phase =
    error instanceof PushPhaseError
      ? error.phase
      : isAuthFailure
        ? 'Authentication failed'
        : 'Push failed';
  const lines: string[] = [];

  if (completedResources.length > 0 && notStartedResources.length > 0) {
    lines.push('Not started');
    for (const resource of notStartedResources) {
      lines.push(
        `${SUMMARY_CHILD_INDENT}${formatNotStartedResource(resource)}`,
      );
    }
  }

  if (!(error instanceof ReportedPushError)) {
    const failedResults =
      error instanceof PushPhaseError && error.failedResults.length > 0
        ? error.failedResults
        : [
            {
              itemName: phase,
              success: false,
              details: [{ content: message }],
            },
          ];

    if (lines.length > 0) {
      lines.push('');
    }
    lines.push('Failed');
    for (const result of failedResults) {
      lines.push(`${SUMMARY_CHILD_INDENT}${chalk.red('✗')} ${result.itemName}`);
      for (const detail of result.details ?? []) {
        lines.push(
          ...detail.content
            .split('\n')
            .map((line) => `${SUMMARY_DETAIL_INDENT}${line}`),
        );
      }
    }
  }

  if (lines.length > 0) {
    p.log.message(lines.join('\n'));
  }
  p.outro(
    completedResources.length > 0
      ? `${chalk.red('✗')} Push incomplete`
      : `${chalk.red('✗')} Push failed`,
  );
}

export type SyncExclusionSource = 'flag' | 'deprecated-flag' | 'env' | 'config';

export interface SyncExclusionMessageOptions {
  noFlag: string;
  // Only categories with a shipped deprecated `--include-*` flag or
  // `CANVAS_INCLUDE_*` environment variable carry these.
  includeFlag?: string;
  envName?: string;
  configPath: string;
}

export function getSyncExclusionSource(
  noOption: boolean | undefined,
  includeOption: boolean | undefined,
  envValue: string | undefined,
): SyncExclusionSource {
  if (noOption === false) {
    return 'flag';
  }
  if (includeOption === false) {
    return 'deprecated-flag';
  }
  if (parseBooleanSetting(envValue ?? '') === false) {
    return 'env';
  }
  return 'config';
}

export function getSyncExclusionMessage(
  label: string,
  source: SyncExclusionSource,
  options: SyncExclusionMessageOptions,
): string {
  switch (source) {
    case 'flag':
      return `Local ${label} were found but excluded by ${options.noFlag}. Remove that flag to push them.`;
    case 'deprecated-flag':
      return `Local ${label} were found but excluded by deprecated ${options.includeFlag}=false. Remove that flag, or use ${options.noFlag} when you want to exclude them.`;
    case 'env':
      return `Local ${label} were found but excluded by deprecated ${options.envName}=false. Remove that environment variable, or set "${options.configPath}" to true in canvas.config.json to push them.`;
    case 'config':
      return `Local ${label} were found but excluded by "${options.configPath}": false in canvas.config.json. Set it to true to push them.`;
  }
}

/**
 * Reads the build manifest from the dist directory.
 */
export async function readBuildManifest(
  distDir: string,
): Promise<BuildManifest> {
  const manifestPath = path.join(distDir, 'canvas-manifest.json');
  const content = await fs.readFile(manifestPath, 'utf-8');
  return JSON.parse(content) as BuildManifest;
}

/**
 * Collects vendor, local, and shared artifact files from the build manifest.
 *
 * Only vendor and local entries are uploaded as file artifacts.
 * Component build artifacts are handled by js_component config entities,
 * and global CSS/JS is handled by the asset_library entity.
 */
export function collectManifestArtifacts(manifest: BuildManifest): Array<{
  name: string;
  filePath: string;
  type: 'vendor' | 'local' | 'shared';
  path?: string;
  source?: string;
}> {
  const files: Array<{
    name: string;
    filePath: string;
    type: 'vendor' | 'local' | 'shared';
    path?: string;
    source?: string;
  }> = [];

  for (const [specifier, filePath] of Object.entries(manifest.vendor)) {
    files.push({ name: specifier, filePath, type: 'vendor' as const });
  }

  for (const [specifier, filePath] of Object.entries(manifest.local)) {
    // Carry the original disk path and (for text modules) the verbatim source
    // so a subsequent pull can reconstruct the source file on disk.
    const meta = manifest.localSources?.[specifier];
    files.push({
      name: specifier,
      filePath,
      type: 'local' as const,
      ...(meta?.path !== undefined ? { path: meta.path } : {}),
      ...(meta?.source !== undefined ? { source: meta.source } : {}),
    });
  }

  // Add shared chunks - use filePath as the name since they don't have import specifiers
  for (const filePath of manifest.shared ?? []) {
    files.push({ name: filePath, filePath, type: 'shared' as const });
  }

  return files;
}

interface GroupedUploadedManifest {
  vendor: UploadedArtifact[];
  local: UploadedArtifact[];
  shared: UploadedArtifact[];
  // Verbatim sources of local modules bundled into other artifacts. Not
  // uploaded as file artifacts (there is no artifact); sent as-is so a pull can
  // restore the editable file. Never part of the runtime import map.
  bundledSources: Array<{ path: string; source: string }>;
}

/**
 * Uploads artifact files and builds manifest entries from the results.
 */
async function uploadAndBuildManifest(
  files: Array<{
    name: string;
    filePath: string;
    type: 'vendor' | 'local' | 'shared';
    path?: string;
    source?: string;
  }>,
  distDir: string,
  apiService: Pick<ApiService, 'uploadArtifact'>,
  spinner: { message: (msg?: string) => void },
): Promise<GroupedUploadedManifest> {
  const uploadProgress = createProgressCallback(
    spinner,
    'Pushing dependencies',
    new Set(files.map((file) => file.filePath)).size,
  );

  const uniqueFiles = Array.from(
    new Map(files.map((file) => [file.filePath, file])).values(),
  );

  const results = await processInPool(uniqueFiles, async (file) => {
    const absolutePath = path.resolve(distDir, file.filePath);
    const fileBuffer = await fs.readFile(absolutePath);
    const filename = path.basename(file.filePath);

    const uploadResult: UploadedArtifactResult =
      await apiService.uploadArtifact(filename, fileBuffer);
    uploadProgress();

    return uploadResult;
  });

  const uploadedByFilePath = new Map<string, UploadedArtifactResult>();
  const failedResults: Result[] = [];

  for (const result of results) {
    if (result.success && result.result) {
      uploadedByFilePath.set(uniqueFiles[result.index].filePath, result.result);
    } else {
      const fileName = uniqueFiles[result.index]?.name || 'unknown';
      failedResults.push({
        itemName: fileName,
        itemType: 'Artifact',
        success: false,
        details: [{ content: result.error?.message || 'Unknown error' }],
      });
    }
  }

  const grouped: GroupedUploadedManifest = {
    vendor: [],
    local: [],
    shared: [],
    bundledSources: [],
  };

  if (failedResults.length === 0) {
    for (const file of files) {
      const uploadResult = uploadedByFilePath.get(file.filePath);
      if (uploadResult) {
        // Only local entries carry path/source; vendor and shared stay
        // {name, uri}.
        grouped[file.type].push({
          name: file.name,
          uri: uploadResult.uri,
          ...(file.path !== undefined ? { path: file.path } : {}),
          ...(file.source !== undefined ? { source: file.source } : {}),
        });
      }
    }
  }

  if (failedResults.length > 0) {
    throw new ArtifactUploadError(failedResults);
  }

  return grouped;
}

/**
 * Uploads build artifacts from manifest.
 */
export async function uploadManifestArtifacts(
  outputDir: string,
  options: {
    apiService: Pick<ApiService, 'uploadArtifact'>;
    createSpinner?: () => {
      start: (msg?: string) => void;
      stop: (msg?: string) => void;
      error: (msg?: string) => void;
      message: (msg?: string) => void;
    };
    logInfo?: (msg: string) => void;
  },
): Promise<{
  artifactCount: number;
  groupedManifest: GroupedUploadedManifest;
}> {
  const createSpinner = options.createSpinner ?? (() => p.spinner());
  const emptyManifest: GroupedUploadedManifest = {
    vendor: [],
    local: [],
    shared: [],
    bundledSources: [],
  };

  const artifactFiles: Array<{
    name: string;
    filePath: string;
    type: 'vendor' | 'local' | 'shared';
  }> = [];
  // Sources of bundled local modules, carried verbatim (no artifact to upload).
  let bundledSources: Array<{ path: string; source: string }> = [];
  try {
    const manifest = await readBuildManifest(outputDir);
    artifactFiles.push(...collectManifestArtifacts(manifest));
    bundledSources = manifest.bundledSources ?? [];
  } catch {
    // Build manifest may not exist if build wasn't run. This is not fatal once
    // components have already been pushed.
    options.logInfo?.(
      'No dependency map found, skipping component dependency upload',
    );
  }

  if (artifactFiles.length === 0) {
    options.logInfo?.('No component dependencies to upload');
    return {
      artifactCount: 0,
      groupedManifest: { ...emptyManifest, bundledSources },
    };
  }

  const dependencySpinner = createSpinner();
  dependencySpinner.start('Pushing dependencies');

  const groupedManifest = await uploadAndBuildManifest(
    artifactFiles,
    outputDir,
    options.apiService,
    dependencySpinner,
  ).catch((error) => {
    dependencySpinner.error('Pushed dependencies');
    throw error;
  });
  groupedManifest.bundledSources = bundledSources;
  const artifactCount =
    groupedManifest.vendor.length +
    groupedManifest.local.length +
    groupedManifest.shared.length;
  dependencySpinner.stop('Pushed dependencies');

  return { artifactCount, groupedManifest };
}

/**
 * Uploads build artifacts from manifest and syncs the uploaded manifest.
 */
export async function syncManifestArtifacts(
  outputDir: string,
  options: {
    apiService: Pick<ApiService, 'uploadArtifact' | 'syncManifest'>;
    createSpinner?: () => {
      start: (msg?: string) => void;
      stop: (msg?: string) => void;
      error: (msg?: string) => void;
      message: (msg?: string) => void;
    };
    logInfo?: (msg: string) => void;
  },
): Promise<{
  artifactCount: number;
  groupedManifest: GroupedUploadedManifest;
}> {
  const result = await uploadManifestArtifacts(outputDir, options);
  if (result.artifactCount === 0) {
    return result;
  }

  await options.apiService.syncManifest({
    vendor: result.groupedManifest.vendor,
    local: result.groupedManifest.local,
    shared: result.groupedManifest.shared,
  });

  return result;
}

export async function updateGlobalAssetLibraryForPush(
  apiService: Pick<
    ApiService,
    'getGlobalAssetLibrary' | 'updateGlobalAssetLibrary'
  >,
  globalAssetLibraryUpdate: Partial<AssetLibrary> | undefined,
  manifestSyncResult: {
    artifactCount: number;
    groupedManifest: GroupedUploadedManifest;
  },
): Promise<void> {
  const assetLibraryPatch: Partial<AssetLibrary> = {
    ...(globalAssetLibraryUpdate ?? {}),
  };
  // Always send the current manifest groups, even when empty since empty
  // arrays lets the backend clear them.
  assetLibraryPatch.imports = manifestSyncResult.groupedManifest.vendor;
  assetLibraryPatch.assets = manifestSyncResult.groupedManifest.local;
  assetLibraryPatch.shared = manifestSyncResult.groupedManifest.shared;
  assetLibraryPatch.bundledSources =
    manifestSyncResult.groupedManifest.bundledSources;

  const currentAssetLibrary = await apiService.getGlobalAssetLibrary();
  const supportsCodebaseSync =
    Object.hasOwn(currentAssetLibrary, 'bundledSources') &&
    Object.hasOwn(currentAssetLibrary, 'packageJson');

  if (!supportsCodebaseSync) {
    delete assetLibraryPatch.bundledSources;
    delete assetLibraryPatch.packageJson;
    assetLibraryPatch.assets = assetLibraryPatch.assets?.map(
      ({ name, uri }) => ({ name, uri }),
    );
  }

  await apiService.updateGlobalAssetLibrary(assetLibraryPatch);
}

function buildDependencyResults(
  groupedManifest: GroupedUploadedManifest,
): Result[] {
  return [
    ...groupedManifest.vendor.map((dependency) => ({
      itemName: dependency.name,
      itemType: 'Dependency',
      success: true,
      details: [{ content: 'Third-party' }],
    })),
    ...groupedManifest.local.map((dependency) => ({
      itemName: dependency.name,
      itemType: 'Dependency',
      success: true,
      details: [{ content: 'Local' }],
    })),
  ];
}

/**
 * Registers the push command.
 *
 * Pushes local components, global CSS, component dependencies, and content to Drupal.
 * 1. Component configs (via js_component entities)
 * 2. Global CSS/JS (via asset_library)
 * 3. Component dependencies (uploaded as files, tracked in manifest)
 */
export function pushCommand(program: Command): void {
  program
    .command('push')
    .description(
      'build and push local components, global CSS, component dependencies, and optional fonts and content to Drupal',
    )
    .option('--client-id <id>', 'Client ID')
    .option('--client-secret <secret>', 'Client Secret')
    .option('--site-url <url>', 'Site URL')
    .option('--scope <scope>', 'Scope')
    .addOption(
      new Option(
        '--include-pages [enabled]',
        'Include pages in the push operation',
      )
        .preset('true')
        .argParser(parseBooleanOption)
        .default(undefined),
    )
    .addOption(
      new Option(
        '--include-content-templates [enabled]',
        'Include content templates in the push operation',
      )
        .preset('true')
        .argParser(parseBooleanOption)
        .default(undefined),
    )
    .option('--no-pages', 'Exclude pages from the push operation')
    .option(
      '--no-content-templates',
      'Exclude content templates from the push operation',
    )
    .option(
      '--no-page-templates',
      'Exclude page templates from the push operation',
    )
    .addOption(
      new Option(
        '--include-brand-kit [enabled]',
        'Include brand kit (fonts and colors) in the push operation',
      )
        .preset('true')
        .argParser(parseBooleanOption)
        .default(undefined),
    )
    .option(
      '--no-include-brand-kit',
      'Exclude brand kit (fonts and colors) from the push operation',
    )
    .option(
      '--prune-colors',
      'Delete colors from the site that are absent from canvas.brand-kit.json',
    )
    .option(
      '--include-brand-kit-library',
      'Push styles/brand_kit.utilities.yml, which the brand kit edits on the site and push skips by default',
    )
    .option(
      '--force',
      'Push style libraries and brand kit style options that changed on the site since the last pull, overwriting those changes',
    )
    .option('-d, --dir <directory>', 'Component directory')
    .option('-y, --yes', 'Skip confirmation prompts')
    .action(async (options: PushOptions) => {
      let apiService: ApiService | undefined;
      const completedResources: CommandSummaryResource[] = [];
      const notStartedResources: NotStartedPushResource[] = [];
      try {
        printCommandIntro('push');
        // Update config with CLI options.
        applySyncOptionAliasesAndWarnings(options);
        updateConfigFromOptions(options);

        // Validate the brand kit file upfront. Doing this before authentication
        // and discovery ensures a malformed file won't cause a partial push.
        // Style libraries follow the brand kit option. A missing styles
        // directory leaves the site's libraries unmanaged. The brand kit's own
        // library is pushed only with --include-brand-kit-library. When it is
        // skipped, it is checked for rule errors only.
        let localStyleLibraries: Awaited<
          ReturnType<typeof readLocalStyleLibraries>
        > = null;
        let skippedStyleLibraryMessages: string[] = [];
        {
          const earlyConfig = getConfig();
          if (earlyConfig.includeBrandKit) {
            ensureBrandKitFileReadable();
            if (earlyConfig.colors !== undefined) {
              validateColorsConfig(earlyConfig.colors);
            }
            localStyleLibraries = await readLocalStyleLibraries(
              path.resolve(process.cwd(), earlyConfig.stylesDir),
            );
            if (localStyleLibraries) {
              const prepared = prepareStyleLibraryPush(
                localStyleLibraries,
                options.includeBrandKitLibrary ?? false,
              );
              if (prepared.errors.length > 0) {
                throw new PushPhaseError(
                  'Style library validation failed',
                  'Style library validation failed. Nothing was pushed.',
                  prepared.errors,
                );
              }
              localStyleLibraries = prepared.pushed;
              skippedStyleLibraryMessages = prepared.messages;
            }
          }
        }
        const hasStyleLibraries = (localStyleLibraries?.length ?? 0) > 0;

        await ensureAuthConfig();
        await ensureConfig(['componentDir']);
        const config = getConfig();
        const pageVariantsSupported = await supportsPageVariants(
          config.siteUrl,
        );
        const { componentDir, aliasBaseDir, outputDir } = config;
        const includesPages = config.includePages;
        const includesContentTemplates = config.includeContentTemplates;
        const includesPageTemplates = config.includePageTemplates;
        const includesBrandKit = config.includeBrandKit;
        const hasBrandKitFontsConfig = config.fonts !== undefined;
        const hasBrandKitColorsConfig = config.colors !== undefined;
        const hasBrandKitStylesConfig = config.brandKitStyles !== undefined;
        const hasBrandKitConfig =
          hasBrandKitFontsConfig ||
          hasBrandKitColorsConfig ||
          hasBrandKitStylesConfig;
        // When the Canvas Headless SDK is installed, components are pushed as
        // external components (metadata only): the headless app renders them.
        // The app's entries may be framework single-file components (.vue,
        // .astro, .svelte) that the Canvas build pipeline cannot compile, so
        // discovery must not require a JavaScript entry in this mode.
        const headlessSdkDetected = detectHeadlessSdk(process.cwd());
        // Step 1. Discover all components, pages, content templates and page
        // templates.
        const discoveryResult = await discoverCanvasProject({
          componentRoot: componentDir,
          pagesRoot: config.pagesDir,
          contentTemplatesRoot: config.contentTemplatesDir,
          pageTemplatesRoot: config.pageTemplatesDir,
          projectRoot: process.cwd(),
          requireJsEntry: !headlessSdkDetected,
        });
        const {
          components,
          pages: allDiscoveredPages,
          contentTemplates: allDiscoveredContentTemplates,
          pageTemplates: allDiscoveredPageTemplates,
          warnings,
        } = discoveryResult;
        const discoveredPages = includesPages ? allDiscoveredPages : [];
        const hasIgnoredPages = !includesPages && allDiscoveredPages.length > 0;
        const discoveredContentTemplates = includesContentTemplates
          ? allDiscoveredContentTemplates
          : [];
        const hasIgnoredContentTemplates =
          !includesContentTemplates && allDiscoveredContentTemplates.length > 0;
        const discoveredPageTemplates = includesPageTemplates
          ? allDiscoveredPageTemplates
          : [];
        const hasIgnoredPageTemplates =
          !includesPageTemplates && allDiscoveredPageTemplates.length > 0;
        const componentDiscoveryWarnings =
          components.length > 0 ? warnings : [];
        const immediateDiscoveryWarnings =
          components.length > 0 ? [] : warnings;
        const logIgnoredLocalResources = () => {
          for (const message of skippedStyleLibraryMessages) {
            p.log.info(message);
          }
          if (hasIgnoredPages) {
            p.log.info(
              getSyncExclusionMessage(
                'pages',
                getSyncExclusionSource(
                  options.pages,
                  options.includePages,
                  process.env.CANVAS_INCLUDE_PAGES,
                ),
                {
                  noFlag: '--no-pages',
                  includeFlag: '--include-pages',
                  envName: 'CANVAS_INCLUDE_PAGES',
                  configPath: 'sync.pages',
                },
              ),
            );
          }
          if (hasIgnoredContentTemplates) {
            p.log.info(
              getSyncExclusionMessage(
                'content templates',
                getSyncExclusionSource(
                  options.contentTemplates,
                  options.includeContentTemplates,
                  process.env.CANVAS_INCLUDE_CONTENT_TEMPLATES,
                ),
                {
                  noFlag: '--no-content-templates',
                  includeFlag: '--include-content-templates',
                  envName: 'CANVAS_INCLUDE_CONTENT_TEMPLATES',
                  configPath: 'sync.contentTemplates',
                },
              ),
            );
          }
          if (hasIgnoredPageTemplates) {
            p.log.info(
              getSyncExclusionMessage(
                'page templates',
                getSyncExclusionSource(
                  options.pageTemplates,
                  undefined,
                  undefined,
                ),
                {
                  noFlag: '--no-page-templates',
                  configPath: 'sync.pageTemplates',
                },
              ),
            );
          }
        };

        if (
          components.length === 0 &&
          discoveredPages.length === 0 &&
          discoveredContentTemplates.length === 0 &&
          discoveredPageTemplates.length === 0 &&
          !(includesBrandKit && hasBrandKitConfig) &&
          !hasStyleLibraries
        ) {
          logIgnoredLocalResources();
          p.log.warn(
            'No components, pages, content templates, or page templates found for the enabled sync settings.',
          );
          p.outro('Nothing to push');
          return;
        }

        if (
          components.length === 0 &&
          discoveredPages.length === 0 &&
          discoveredContentTemplates.length === 0 &&
          discoveredPageTemplates.length === 0 &&
          includesBrandKit &&
          hasBrandKitConfig
        ) {
          p.log.info(
            'No components, pages, content templates, or page templates found; syncing brand kit from canvas.brand-kit.json.',
          );
        }

        if (components.length === 0) {
          p.log.info(
            'No components found. Skipping component and global CSS push.',
          );
        }

        logIgnoredLocalResources();

        apiService = await createApiService();
        const pushApiService = apiService;
        const existingComponents =
          components.length > 0 ? await apiService.listComponents() : {};
        const remoteNames = new Set(Object.keys(existingComponents));
        const localNames = new Set(components.map((c) => c.name));
        // Hashes of what the site had at the last pull or push, so pushing a
        // file nobody edited since does not revert an edit made on the site.
        const pulledBases = await readPulledBases(process.cwd());
        const force = options.force ?? false;

        // Style libraries are pushed only where component styles are active,
        // and never deleted: removing a style would orphan instances using it.
        let styleLibraryPlan: StyleLibraryPushPlanEntry[] = [];
        if (localStyleLibraries && hasStyleLibraries) {
          const styles = await apiService.getStyles();
          if (!styles?.active) {
            p.log.warn(
              `Component styles are not active on ${config.siteUrl}. Skipped ${localStyleLibraries.length} style ${pluralize(localStyleLibraries.length, 'library', 'libraries')} in ${config.stylesDir}/.`,
            );
          } else {
            const collisionErrors = collectStyleLibraryErrors(
              localStyleLibraries,
              styles.styles,
            );
            if (collisionErrors.length > 0) {
              throw new PushPhaseError(
                'Style library validation failed',
                'Style library validation failed. Nothing was pushed.',
                collisionErrors,
              );
            }
            styleLibraryPlan = planStyleLibraryPush(
              localStyleLibraries,
              await apiService.listStyleLibraries(),
              pulledBases.styleLibraries,
            );
          }
        }

        let remoteBrandKitFonts: BrandKitFontEntry[] = [];
        let remoteBrandKitColors: BrandKitColorEntry[] = [];
        let brandKitStylesOperation: ThreeWayOperation | undefined;
        if (includesBrandKit && hasBrandKitConfig) {
          try {
            const brandKit = await apiService.getBrandKit();
            remoteBrandKitFonts = brandKit.fonts ?? [];
            remoteBrandKitColors = brandKit.colors ?? [];
            if (hasBrandKitStylesConfig) {
              brandKitStylesOperation = planThreeWay(
                brandKitStylesHash(config.brandKitStyles),
                brandKitStylesHash(brandKit.styles),
                pulledBases.brandKitStyles,
              );
            }
          } catch {
            remoteBrandKitFonts = [];
            remoteBrandKitColors = [];
          }
        }

        const allDiscoveredEntities = [
          ...discoveredPages,
          ...discoveredContentTemplates,
          ...discoveredPageTemplates,
        ];

        // Fetch remote brand kit colors for page/template color-prop reconciliation
        // when the primary brand-kit fetch was skipped or returned nothing. Skip
        // when includesBrandKit && hasBrandKitConfig because the fetch was already
        // attempted above (even if it returned an empty colors array).
        if (
          allDiscoveredEntities.length > 0 &&
          remoteBrandKitColors.length === 0 &&
          !(includesBrandKit && hasBrandKitConfig)
        ) {
          const componentMetadata =
            await loadComponentsMetadata(discoveryResult);
          const requiresRemoteColors = await entitiesHaveColorProps(
            allDiscoveredEntities,
            componentMetadata,
          );
          // If the push payload needs to reference remote colors, fetch them
          // before the push so colors can be matched with their uuids for
          // updating.
          if (requiresRemoteColors) {
            try {
              const brandKit = await apiService.getBrandKit();
              remoteBrandKitColors = brandKit.colors ?? [];
            } catch {
              remoteBrandKitColors = [];
            }
          }
        }

        // Fetch remote pages early for the planned operations summary.
        const remotePages =
          includesPages && discoveredPages.length > 0
            ? await apiService.listPages()
            : {};
        const remotePageByUuid = new Map<string, PageListItem>();
        for (const remotePage of Object.values(remotePages)) {
          remotePageByUuid.set(remotePage.uuid, remotePage);
        }

        // Fetch remote content templates early for the planned operations summary.
        const remoteContentTemplates =
          includesContentTemplates && discoveredContentTemplates.length > 0
            ? await apiService.listContentTemplates()
            : {};
        const remoteContentTemplateById = new Map<
          string,
          ContentTemplateListItem
        >();
        for (const remote of Object.values(remoteContentTemplates)) {
          remoteContentTemplateById.set(remote.id, remote);
        }

        // Fetch remote page variants (and the site default) early for the
        // planned operations summary.
        const remotePageVariants =
          includesPageTemplates ||
          (pageVariantsSupported && (includesPages || includesContentTemplates))
            ? await apiService.listPageVariants()
            : {};
        const currentDefaultPageVariant = includesPageTemplates
          ? (await apiService.getDefaultPageVariant()).default_page_variant
          : null;
        const remotePageVariantIds = new Set(Object.keys(remotePageVariants));
        const localPageTemplateIds = new Set(
          discoveredPageTemplates.map((t) => t.id),
        );
        // When page templates are synchronized, only locally authored IDs
        // remain after the replacement-style sync. Otherwise, dependents may
        // reference any existing remote variant.
        const availablePageVariantIds = pageVariantsSupported
          ? includesPageTemplates
            ? localPageTemplateIds
            : remotePageVariantIds
          : undefined;
        // When page templates are synchronized, remote variants absent locally
        // are candidates for deletion. The push step changes the site default
        // before deleting its previous variant, or keeps that variant when no
        // replacement becomes default.
        const remotePageVariantIdsToDelete = includesPageTemplates
          ? Array.from(remotePageVariantIds).filter(
              (id) => !localPageTemplateIds.has(id),
            )
          : [];

        // Build a preview of planned operations.
        const operationLabels: Record<string, string> = {
          create: 'create',
          update: 'update',
          unchanged: 'unchanged',
          delete: 'delete',
          conflict: 'conflict',
          'site-changed': 'changed on the site',
        };
        const plannedResults: Result[] = [
          ...styleLibraryPlan.map((entry) => ({
            itemName: path.basename(entry.local.filePath),
            itemType: 'Style library',
            success: true,
            details: [{ content: operationLabels[entry.operation] }],
          })),
          ...components.map((c) => ({
            itemName: c.name,
            itemType: 'Component',
            success: true,
            details: [
              {
                content: remoteNames.has(c.name)
                  ? operationLabels.update
                  : operationLabels.create,
              },
            ],
          })),
          ...[...remoteNames]
            .filter((name) => !localNames.has(name))
            .map((name) => ({
              itemName: name,
              itemType: 'Component',
              success: true,
              details: [{ content: operationLabels.delete }],
            })),
          ...discoveredPages.map((page) => ({
            itemName: page.name,
            itemType: 'Page',
            success: true,
            details: [
              {
                content:
                  page.uuid && remotePageByUuid.has(page.uuid)
                    ? operationLabels.update
                    : operationLabels.create,
              },
            ],
          })),
          ...discoveredContentTemplates.map((template) => {
            const hasFullId =
              template.entityTypeId && template.bundle && template.viewMode;
            const templateId = hasFullId
              ? `${template.entityTypeId}.${template.bundle}.${template.viewMode}`
              : null;
            return {
              itemName: template.label ?? template.name,
              itemType: 'Content template',
              success: true,
              details: [
                {
                  content:
                    templateId && remoteContentTemplateById.has(templateId)
                      ? operationLabels.update
                      : operationLabels.create,
                },
              ],
            };
          }),
          ...discoveredPageTemplates.map((pageTemplate) => ({
            itemName: pageTemplate.id,
            itemType: 'Page template',
            success: true,
            details: [
              {
                content: remotePageVariantIds.has(pageTemplate.id)
                  ? operationLabels.update
                  : operationLabels.create,
              },
            ],
          })),
          ...remotePageVariantIdsToDelete.map((id) => ({
            itemName: id,
            itemType: 'Page template',
            success: true,
            details: [{ content: operationLabels.delete }],
          })),
          ...(includesBrandKit && config.fonts !== undefined
            ? buildFontPushPlannedResults(config.fonts, remoteBrandKitFonts, {
                create: operationLabels.create,
                update: operationLabels.update,
                delete: operationLabels.delete,
              })
            : []),
          ...(brandKitStylesOperation
            ? [
                {
                  itemName: 'canvas.brand-kit.json styles',
                  itemType: 'Brand kit style options',
                  success: true,
                  details: [
                    { content: operationLabels[brandKitStylesOperation] },
                  ],
                },
              ]
            : []),
          ...(includesBrandKit && config.colors !== undefined
            ? buildColorPushPlannedResults(
                config.colors,
                remoteBrandKitColors,
                {
                  create: operationLabels.create,
                  update: operationLabels.update,
                  unchanged: operationLabels.unchanged,
                  delete: operationLabels.delete,
                },
                options.pruneColors ?? false,
              )
            : []),
        ];
        if (plannedResults.length > 0) {
          notStartedResources.push(...buildNotStartedResources(plannedResults));
          reportResults(plannedResults, 'Plan', 'Item', {
            preview: true,
          });
        }

        // Without --force, a style library or the brand kit style options
        // changed both locally and on the site stop the push before it starts.
        if (!force) {
          const conflicts: Result[] = [
            ...styleLibraryPlan
              .filter((entry) => entry.operation === 'conflict')
              .map((entry) => ({
                itemName: path.relative(process.cwd(), entry.local.filePath),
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
          if (conflicts.length > 0) {
            throw new PushPhaseError(
              'Style conflict',
              'Styles changed locally and on the site since the last pull. Nothing was pushed.',
              conflicts,
            );
          }
        }

        for (const warning of immediateDiscoveryWarnings) {
          p.log.warn(formatDiscoveryWarning(warning));
        }

        if (headlessSdkDetected && components.length > 0) {
          p.log.info(
            'Canvas Headless SDK detected: components are pushed as external (metadata only).',
          );
        }

        if (!options.yes) {
          const parts: string[] = [];
          if (components.length > 0) {
            parts.push(
              `${components.length} ${pluralizeComponent(components.length)}`,
            );
          }
          if (discoveredPages.length > 0) {
            parts.push(
              `${discoveredPages.length} ${pluralize(discoveredPages.length, 'page')}`,
            );
          }
          if (discoveredPageTemplates.length > 0) {
            parts.push(
              `${discoveredPageTemplates.length} page ${pluralize(discoveredPageTemplates.length, 'template')}`,
            );
          }
          if (includesBrandKit && hasBrandKitConfig) {
            const brandKitParts = [
              ...(hasBrandKitFontsConfig ? ['fonts'] : []),
              ...(hasBrandKitColorsConfig ? ['colors'] : []),
            ];
            parts.push(
              `brand kit ${brandKitParts.join(' and ')} (canvas.brand-kit.json)`,
            );
          }
          const confirmed = await p.confirm({
            message: `Push these changes to ${config.siteUrl}?`,
            initialValue: true,
          });
          if (p.isCancel(confirmed) || !confirmed) {
            p.cancel('Operation cancelled');
            return;
          }
        }

        await apiService.signalPushStart();

        let componentResults: Result[] = [];
        let globalCssResult: Result | undefined;
        let globalAssetLibraryUpdate: Partial<AssetLibrary> | undefined;
        let fontCount = 0;
        let colorPruneFailures: ColorPushOutcome[] = [];

        // Step 1b: Push style libraries before components, so components can
        // be built and previewed with the styles they accept.
        if (styleLibraryPlan.length > 0) {
          removeNotStartedResource(notStartedResources, 'style-libraries');
          const styleSpinner = p.spinner();
          styleSpinner.start('Pushing style libraries');
          const { results: styleResults, bases } = await pushStyleLibraries(
            styleLibraryPlan,
            apiService,
            force,
          );
          await updatePulledBases(process.cwd(), { styleLibraries: bases });
          const styleFailed = styleResults.some((result) => !result.success);
          if (styleFailed) {
            styleSpinner.error('Style library push failed');
          } else {
            styleSpinner.stop('Pushed style libraries');
          }
          reportResults(
            styleResults,
            'Pushed style libraries',
            'Style library',
            PUSH_REPORT_OPTIONS,
          );
          if (
            !force &&
            styleLibraryPlan.some((entry) => entry.operation === 'site-changed')
          ) {
            p.log.info(SITE_CHANGED_HINT);
          }
          if (styleFailed) {
            throw new ReportedPushError(
              'Style library push failed',
              'Style library push failed. Nothing else was pushed.',
            );
          }
          completedResources.push({
            label: 'Style libraries',
            count: styleResults.length,
            unit: 'library',
            unitPlural: 'libraries',
            action: 'pushed',
          });
        }

        if (components.length > 0) {
          removeNotStartedResource(notStartedResources, 'components');
          const componentPushApiService = apiService;
          // Step 2: Build components, Tailwind CSS, and dependency artifacts.
          const componentSpinner = p.spinner();
          componentSpinner.start('Pushing components');
          const canvasBuild = await buildCanvasProject({
            projectRoot: process.cwd(),
            componentDir,
            aliasBaseDir,
            outputDir,
            discoveryResult,
            cleanOutputDir: true,
            requireJsEntries: true,
            headlessSdkDetected,
          }).catch((error) => {
            const message = formatErrorMessage(error);
            if (message.startsWith('Missing local Tailwind CSS file')) {
              componentSpinner.error('Pushed assets');
              reportResults(
                [
                  {
                    itemName: 'Tailwind CSS',
                    itemType: 'Asset',
                    success: false,
                    details: [{ content: message }],
                  },
                ],
                'Pushed assets',
                'Asset',
                PUSH_REPORT_OPTIONS,
              );
              reportDiscoveryWarnings(componentDiscoveryWarnings);
              throw new ReportedPushError(
                'Tailwind build failed',
                'Tailwind build failed, global assets upload aborted. Nothing was pushed.',
              );
            }
            componentSpinner.error('Build failed');
            reportDiscoveryWarnings(componentDiscoveryWarnings);
            throw new PushPhaseError('Build failed', message);
          });

          if (canvasBuild.componentResults.some((r) => !r.success)) {
            componentSpinner.error('Build failed');
            reportResults(
              splitFailedResultsByFile(
                canvasBuild.componentResults.filter(
                  (result) => !result.success,
                ),
              ),
              'Build failed',
              'Component',
              PUSH_REPORT_OPTIONS,
            );
            reportDiscoveryWarnings(componentDiscoveryWarnings);
            throw new ReportedPushError(
              'Build failed',
              'Component build failed. Nothing was pushed.',
            );
          }

          if (!canvasBuild.tailwindResult.success) {
            componentSpinner.error('Pushed assets');
            reportResults(
              [canvasBuild.tailwindResult],
              'Pushed assets',
              'Asset',
              PUSH_REPORT_OPTIONS,
            );
            reportDiscoveryWarnings(componentDiscoveryWarnings);
            throw new ReportedPushError(
              'Build failed',
              'Tailwind build failed, global assets upload aborted. Nothing was pushed.',
            );
          }

          const preflight = await preflightCodeComponentPayloads(
            canvasBuild.builtComponents,
            componentPushApiService,
          );
          for (const warning of preflight.warnings) {
            p.log.warn(warning);
          }
          if (preflight.results.some((result) => !result.success)) {
            componentSpinner.error('Validation failed');
            reportResults(
              preflight.results.filter((result) => !result.success),
              'Component validation failed',
              'Component',
              PUSH_REPORT_OPTIONS,
            );
            reportDiscoveryWarnings(componentDiscoveryWarnings);
            throw new ReportedPushError(
              'Component validation failed',
              'Target validation failed. Nothing was pushed.',
            );
          }

          // Build and push components.
          try {
            componentResults = await pushBuiltComponents(
              canvasBuild.builtComponents,
              componentPushApiService,
              'Pushing',
              componentSpinner,
              remoteBrandKitColors,
            );
          } catch (error) {
            reportDiscoveryWarnings(componentDiscoveryWarnings);
            throw new PushPhaseError(
              'Component upload failed',
              formatErrorMessage(error),
            );
          }
          if (componentResults.some((r) => !r.success)) {
            reportResults(
              componentResults,
              'Pushed components',
              'Component',
              PUSH_REPORT_OPTIONS,
            );
            reportDiscoveryWarnings(componentDiscoveryWarnings);
            throw new ReportedPushError(
              'Component push failed',
              'Component push failed. Nothing else was pushed.',
            );
          }
          reportResults(
            componentResults,
            'Pushed components',
            'Component',
            PUSH_REPORT_OPTIONS,
          );
          reportDiscoveryWarnings(componentDiscoveryWarnings);
          completedResources.push({
            label: 'Components',
            count: componentResults.length,
            unit: 'component',
            action: 'pushed',
          });

          // Prepare the global Tailwind CSS update. The final asset library
          // PATCH is sent after dependency artifacts are uploaded so CSS and
          // manifest fields land in the same config entity update.
          const assetSpinner = p.spinner();
          assetSpinner.start('Preparing assets');
          const preparedGlobalAssetLibrary =
            await prepareGlobalAssetLibraryUpdate(
              config.outputDir,
              process.cwd(),
            );
          globalCssResult = preparedGlobalAssetLibrary.result;
          globalAssetLibraryUpdate = preparedGlobalAssetLibrary.assetLibrary;
          if (globalCssResult.success) {
            assetSpinner.stop('Prepared assets');
          } else {
            assetSpinner.error('Global CSS push failed');
          }
          if (!globalCssResult.success) {
            reportResults([globalCssResult], 'Pushed assets', 'Asset', {
              ...PUSH_REPORT_OPTIONS,
              showSuccessHeading: false,
            });
            throw new ReportedPushError(
              'Global CSS push failed',
              globalCssResult.details?.[0]?.content ??
                'Global CSS push failed.',
            );
          }
        }

        // Step 4b: Push fonts from canvas.brand-kit.json (when configured)
        if (includesBrandKit && config.fonts) {
          removeNotStartedResource(notStartedResources, 'brand-kit');
          const fontOutcomeLabels: Record<string, string> = {
            create: chalk.green('Created'),
            update: chalk.cyan('Updated'),
            delete: chalk.red('Deleted'),
            unchanged: chalk.dim('Unchanged'),
          };
          const fontSpinner = p.spinner();
          fontSpinner.start('Pushing brand kit');
          try {
            const result = await pushFonts(config, apiService);
            fontCount = result.count + result.skipped + result.deleted;
            const parts: string[] = [];
            if (result.count > 0) {
              parts.push(`${result.count} new`);
            }
            if (result.skipped > 0) {
              parts.push(`${result.skipped} unchanged`);
            }
            if (result.deleted > 0) {
              parts.push(`${result.deleted} deleted`);
            }
            fontSpinner.stop(
              parts.length > 0
                ? 'Pushed brand kit'
                : 'No brand kit font variants to update',
            );
            if (result.outcomes.length > 0) {
              reportResults(
                result.outcomes.map((o) => ({
                  itemName: o.itemName,
                  success: true,
                  details: [{ content: fontOutcomeLabels[o.operation] }],
                })),
                'Pushed brand kit',
                'Font variant',
                PUSH_REPORT_OPTIONS,
              );
            }
            if (fontCount > 0) {
              completedResources.push({
                label: 'brand kit',
                count: fontCount,
                unit: 'font variant',
                action: 'pushed',
              });
            }
          } catch (err) {
            fontSpinner.error('Brand kit push failed');
            throw new PushPhaseError(
              'Brand kit push failed',
              formatErrorMessage(err),
            );
          }
        }

        // Step 4b2: Push style options from canvas.brand-kit.json (when the
        // file has a styles key; an absent key leaves them unmanaged).
        if (includesBrandKit && config.brandKitStyles !== undefined) {
          const stylesSpinner = p.spinner();
          stylesSpinner.start('Pushing brand kit style options');
          try {
            const remote = (await apiService.getBrandKit()).styles ?? null;
            const local =
              config.brandKitStyles &&
              Object.keys(config.brandKitStyles).length > 0
                ? config.brandKitStyles
                : null;
            const operation = planThreeWay(
              brandKitStylesHash(local),
              brandKitStylesHash(remote),
              pulledBases.brandKitStyles,
            );
            if (operation === 'unchanged') {
              stylesSpinner.stop(
                chalk.dim('Brand kit style options unchanged'),
              );
            } else if (operation === 'site-changed' && !force) {
              stylesSpinner.stop(
                chalk.dim(`Brand kit style options: ${SITE_CHANGED_DETAIL}`),
              );
              p.log.info(SITE_CHANGED_HINT);
            } else if (operation === 'conflict' && !force) {
              throw new Error(CONFLICT_MESSAGE);
            } else {
              await apiService.updateBrandKitStyles(local);
              stylesSpinner.stop(chalk.cyan('Updated brand kit style options'));
            }
            if (operation !== 'site-changed' || force) {
              await updatePulledBases(process.cwd(), {
                brandKitStyles: brandKitStylesHash(local),
              });
            }
          } catch (error) {
            stylesSpinner.error(
              chalk.red(
                `Brand kit style options were not pushed: ${error instanceof Error ? error.message : String(error)}`,
              ),
            );
            throw error;
          }
        }

        // Step 4c: Push colors from canvas.brand-kit.json (when the file has
        // a colors key; an absent key leaves the site's colors unmanaged).
        if (includesBrandKit && config.colors !== undefined) {
          removeNotStartedResource(notStartedResources, 'brand-kit-colors');
          const colorOutcomeLabels: Record<string, string> = {
            create: chalk.green('Created'),
            update: chalk.cyan('Updated'),
            delete: chalk.red('Deleted'),
            unchanged: chalk.dim('Unchanged'),
          };
          const colorSpinner = p.spinner();
          colorSpinner.start('Pushing brand kit colors');
          try {
            const result = await pushColors(config.colors, apiService, {
              pruneColors: options.pruneColors ?? false,
            });
            if (result !== null) {
              const changedCount =
                result.created + result.updated + result.deleted;
              colorSpinner.stop(
                changedCount > 0
                  ? 'Pushed brand kit colors'
                  : 'No brand kit colors to update',
              );
              if (result.outcomes.length > 0) {
                reportResults(
                  result.outcomes.map((outcome) => ({
                    itemName: outcome.itemName,
                    success: outcome.success,
                    details: [
                      {
                        content: outcome.success
                          ? colorOutcomeLabels[outcome.operation]
                          : (outcome.detail ?? 'Failed'),
                      },
                    ],
                  })),
                  'Pushed brand kit colors',
                  'Color',
                  PUSH_REPORT_OPTIONS,
                );
              }
              if (result.serverOnly.length > 0) {
                const count = result.serverOnly.length;
                p.log.info(
                  [
                    `${count} ${pluralize(count, 'color')} on the site ${count === 1 ? 'is' : 'are'} not in canvas.brand-kit.json and ${count === 1 ? 'was' : 'were'} left unchanged:`,
                    ...result.serverOnly.map((name) => `  ${name}`),
                    'Run `canvas pull` to add them to the file, or `canvas push --prune-colors` to delete them from the site.',
                  ].join('\n'),
                );
              }
              const pushedCount = changedCount + result.unchanged;
              if (pushedCount > 0) {
                completedResources.push({
                  label: 'brand kit colors',
                  count: pushedCount,
                  unit: 'color',
                  action: 'pushed',
                });
              }
              // Refused prune deletions must fail the command at the end,
              // after the remaining resources have pushed.
              colorPruneFailures = result.outcomes.filter(
                (outcome) => !outcome.success,
              );
              // Re-fetch if new colors were created so page serialization can
              // resolve their UUIDs — the pre-push snapshot doesn't include them.
              if (result.created > 0) {
                try {
                  const refreshed = await apiService.getBrandKit();
                  remoteBrandKitColors = refreshed.colors ?? [];
                } catch {
                  // Non-fatal: pages that reference newly created colors will
                  // fail validation, which is the same outcome as before this fix.
                }
              }
            }
          } catch (err) {
            colorSpinner.error('Brand kit colors push failed');
            throw new PushPhaseError(
              'Brand kit colors push failed',
              formatErrorMessage(err),
            );
          }
        }

        if (components.length > 0) {
          // Upload component dependencies and prepare the dependency map.
          const manifestSyncResult = await uploadManifestArtifacts(outputDir, {
            apiService,
          }).catch((error) => {
            throw new PushPhaseError(
              'Component dependency upload failed',
              formatErrorMessage(error),
              error instanceof ArtifactUploadError ? error.failedResults : [],
            );
          });
          const dependencyResults = buildDependencyResults(
            manifestSyncResult.groupedManifest,
          );
          if (dependencyResults.length > 0) {
            reportResults(
              dependencyResults,
              'Pushed dependencies',
              'Dependency',
              PUSH_REPORT_OPTIONS,
            );
            completedResources.push({
              label: 'Dependencies',
              count: dependencyResults.length,
              unit: 'dependency',
              unitPlural: 'dependencies',
              action: 'pushed',
            });
          }

          const assetSpinner = p.spinner();
          assetSpinner.start('Pushing assets');
          try {
            await updateGlobalAssetLibraryForPush(
              apiService,
              globalAssetLibraryUpdate,
              manifestSyncResult,
            );
          } catch (error) {
            assetSpinner.error('Assets push failed');
            throw new PushPhaseError(
              'Assets push failed',
              formatErrorMessage(error),
            );
          }
          assetSpinner.stop('Pushed assets');
          if (globalCssResult) {
            reportResults([globalCssResult], 'Pushed assets', 'Asset', {
              ...PUSH_REPORT_OPTIONS,
              showSuccessHeading: false,
            });
          }
          completedResources.push({
            label: 'Global CSS',
            action: 'pushed',
          });
        }

        // Validate and push page templates before pages and content templates,
        // because both can reference a newly created page template.
        if (
          discoveredPageTemplates.length > 0 ||
          remotePageVariantIdsToDelete.length > 0
        ) {
          const hasLocalPageTemplates = discoveredPageTemplates.length > 0;
          const pageTemplateSummary = await runPushResourcePipeline({
            labels: {
              start: 'Pushing page templates',
              validating: 'Validating page templates',
              preparing: 'Preparing page templates',
              pushing: 'Pushing page templates',
              done: 'Pushed page templates',
            },
            phases: {
              validation: 'Page template validation failed',
              preparation: 'Page template preparation failed',
              push: 'Page template push failed',
            },
            messages: {
              validation: 'Page template validation failed.',
              preparation: 'Page template preparation failed.',
              noValidItems: 'No valid page templates to push.',
              push: 'Some page templates failed to push.',
            },
            itemLabel: 'Page template',
            validate: hasLocalPageTemplates
              ? async () =>
                  (await validatePageTemplates(discoveryResult)).results
              : undefined,
            markStarted: () =>
              removeNotStartedResource(notStartedResources, 'page-templates'),
            prepare: hasLocalPageTemplates
              ? async () => {
                  const componentVersions =
                    await pushApiService.listComponentVersions();
                  return preparePageVariants(
                    discoveredPageTemplates,
                    componentVersions,
                    discoveryResult,
                    remoteBrandKitColors,
                  );
                }
              : undefined,
            failOnPreparationFailures: true,
            hasPushWork: (validPageTemplates) =>
              validPageTemplates.length > 0 ||
              remotePageVariantIdsToDelete.length > 0,
            push: (validPageTemplates) =>
              pushPageVariants(
                validPageTemplates,
                remotePageVariantIds,
                pushApiService,
                {
                  remoteIdsToDelete: remotePageVariantIdsToDelete,
                  currentDefault: currentDefaultPageVariant,
                },
              ),
            collectResults: (pushResults, failedPreps) =>
              collectPageVariantResults(
                pushResults,
                failedPreps,
                discoveredPageTemplates,
              ),
            reportOptions: PUSH_REPORT_OPTIONS,
            summary: {
              label: 'Page templates',
              unit: 'page template',
            },
          });
          if (pageTemplateSummary) {
            completedResources.push(pageTemplateSummary);
          }
        }

        // Validate and push pages.
        if (discoveredPages.length > 0) {
          const pageSummary = await runPushResourcePipeline({
            labels: {
              start: 'Pushing pages',
              validating: 'Validating pages',
              preparing: 'Preparing pages',
              pushing: 'Pushing pages',
              done: 'Pushed pages',
            },
            phases: {
              validation: 'Page validation failed',
              preparation: 'Page preparation failed',
              push: 'Page push failed',
            },
            messages: {
              validation: 'Page validation failed.',
              noValidItems: 'No valid pages to push.',
              push: 'Some pages failed to push.',
            },
            itemLabel: 'Page',
            validate: async () =>
              (
                await validatePages(discoveryResult, {
                  remotePageByUuid,
                  availablePageVariantIds,
                  remoteBrandKitColors,
                })
              ).results,
            markStarted: () =>
              removeNotStartedResource(notStartedResources, 'pages'),
            prepare: async () => {
              const componentVersions =
                await pushApiService.listComponentVersions();
              return preparePages(
                discoveredPages,
                componentVersions,
                discoveryResult,
                remoteBrandKitColors,
              );
            },
            push: (validPages) =>
              pushPages(
                validPages,
                remotePageByUuid,
                pushApiService,
                pageVariantsSupported,
              ),
            collectResults: (pushResults, failedPreps) =>
              collectPageResults(pushResults, failedPreps, discoveredPages),
            reportOptions: PUSH_REPORT_OPTIONS,
            summary: {
              label: 'Pages',
              unit: 'page',
            },
          });
          if (pageSummary) {
            completedResources.push(pageSummary);
          }
        }

        // Validate and push content templates.
        if (discoveredContentTemplates.length > 0) {
          const contentTemplateSummary = await runPushResourcePipeline({
            labels: {
              start: 'Pushing content templates',
              validating: 'Validating content templates',
              preparing: 'Preparing content templates',
              pushing: 'Pushing content templates',
              done: 'Pushed content templates',
              empty: 'No valid content templates to push',
            },
            phases: {
              validation: 'Content template validation failed',
              preparation: 'Content template preparation failed',
              push: 'Content template push failed',
            },
            messages: {
              validation: 'Content template validation failed.',
              noValidItems: 'No valid content templates to push.',
              push: 'Some content templates failed to push.',
            },
            itemLabel: 'Content template',
            validate: async () =>
              (
                await validateContentTemplates(discoveryResult, {
                  apiService: pushApiService,
                  availablePageVariantIds,
                })
              ).results,
            markStarted: () =>
              removeNotStartedResource(
                notStartedResources,
                'content-templates',
              ),
            prepare: async () => {
              const componentVersions =
                await pushApiService.listComponentVersions();
              return prepareContentTemplates(
                discoveredContentTemplates,
                componentVersions,
                discoveryResult,
                remoteBrandKitColors,
              );
            },
            push: (validTemplates) =>
              pushContentTemplates(
                validTemplates,
                remoteContentTemplateById,
                pushApiService,
                pageVariantsSupported,
              ),
            collectResults: (pushResults, failedPreps) =>
              collectContentTemplateResults(
                pushResults,
                failedPreps,
                discoveredContentTemplates,
              ),
            reportOptions: PUSH_REPORT_OPTIONS,
            summary: {
              label: 'Content templates',
              unit: 'content template',
            },
          });
          if (contentTemplateSummary) {
            completedResources.push(contentTemplateSummary);
          }
        }

        if (colorPruneFailures.length > 0) {
          throw new PushPhaseError(
            'Brand kit color prune incomplete',
            [
              `${colorPruneFailures.length} ${pluralize(colorPruneFailures.length, 'color')} could not be deleted:`,
              ...colorPruneFailures.map(
                (outcome) =>
                  `  ${outcome.itemName}: ${outcome.detail ?? 'deletion refused'}`,
              ),
            ].join('\n'),
          );
        }

        await apiService.signalPushComplete();
        p.outro(`${chalk.green('✓')} Push completed`);
      } catch (error) {
        await apiService?.signalPushFail(
          error instanceof Error ? error.message : undefined,
        );
        reportPushFailure(error, completedResources, notStartedResources);
        process.exit(1);
      }
    });
}
