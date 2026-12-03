import { processInPool } from '../request-pool';

import type { AgentsContextProvider } from '../agents-context';

interface PropSourceSuggestion {
  label: string;
  source: Record<string, unknown>;
}

function flattenSuggestions(items: unknown[]): PropSourceSuggestion[] {
  const result: PropSourceSuggestion[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    if (record.source && typeof record.source === 'object') {
      result.push({
        label: typeof record.label === 'string' ? record.label : '',
        source: record.source as Record<string, unknown>,
      });
    }
    if (Array.isArray(record.items)) {
      result.push(...flattenSuggestions(record.items));
    }
  }
  return result;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Finds the suggestions by prop name in a response of the suggestions
 * endpoint.
 *
 * Drupal Canvas sends one of two forms, by its version:
 * - The suggestions in `props`, next to what the input slots of the
 *   suggested adapters refer to (`candidates`, `candidateSets`,
 *   `staticTemplates`) and the catalog of the adapters (`adapters`). Only
 *   `props` is read.
 * - An earlier version: the suggestions at the top level, a list for every
 *   prop name.
 *
 * Returns null for a response of neither form.
 */
export function suggestionsByProp(
  raw: unknown,
): Record<string, unknown[]> | null {
  // A component without props, in the earlier form.
  if (Array.isArray(raw) && raw.length === 0) {
    return {};
  }
  if (!isRecord(raw)) {
    return null;
  }
  // In the earlier form `props` can only be the list for a prop of that
  // name.
  const byProp = isRecord(raw.props) ? raw.props : raw;
  return Object.values(byProp).every(Array.isArray)
    ? (byProp as Record<string, unknown[]>)
    : null;
}

function simplifyViewModes(
  viewModes: Record<
    string,
    Record<string, Record<string, { label: string; hasTemplate: boolean }>>
  >,
): Record<string, Record<string, Record<string, string>>> {
  const result: Record<string, Record<string, Record<string, string>>> = {};
  for (const [entityType, bundles] of Object.entries(viewModes)) {
    result[entityType] = {};
    for (const [bundle, modes] of Object.entries(bundles)) {
      result[entityType][bundle] = {};
      for (const [viewMode, info] of Object.entries(modes)) {
        result[entityType][bundle][viewMode] = info.label;
      }
    }
  }
  return result;
}

export const contentTemplatesContextProvider: AgentsContextProvider = {
  name: 'content-templates',
  description: 'Writes prop source suggestions and entity view modes.',
  default: true,
  execute: async ({ apiService, writeContextFile, writeMessage }) => {
    const [viewModes, components] = await Promise.all([
      apiService.listViewModes(),
      apiService.listComponents(),
    ]);
    const componentIds = Object.keys(components).map((name) => `js.${name}`);
    const bundles: Array<{ entityTypeId: string; bundle: string }> = [];
    for (const [entityTypeId, bundleMap] of Object.entries(viewModes)) {
      for (const bundle of Object.keys(bundleMap)) {
        bundles.push({ entityTypeId, bundle });
      }
    }

    const propSources: Record<
      string,
      Record<string, Record<string, Record<string, PropSourceSuggestion[]>>>
    > = {};

    if (componentIds.length > 0 && bundles.length > 0) {
      const jobs = bundles.flatMap(({ entityTypeId, bundle }) =>
        componentIds.map((componentId) => ({
          entityTypeId,
          bundle,
          componentId,
        })),
      );

      const results = await processInPool(jobs, async (job) => {
        const raw = await apiService.fetchPropSourceSuggestions(
          job.entityTypeId,
          job.bundle,
          job.componentId,
        );
        const byProp = suggestionsByProp(raw);
        if (byProp === null) {
          return { ...job, suggestions: null };
        }
        const flattened: Record<string, PropSourceSuggestion[]> = {};
        for (const [propName, suggestions] of Object.entries(byProp)) {
          const flat = flattenSuggestions(suggestions);
          if (flat.length > 0) {
            flattened[propName] = flat;
          }
        }
        return { ...job, suggestions: flattened };
      });

      for (const result of results) {
        if (!result.success || !result.result) continue;
        const { entityTypeId, bundle, componentId, suggestions } =
          result.result;
        // A response in a form that this version does not know would give a
        // file without suggestions: say so instead of writing it.
        if (suggestions === null) {
          throw new Error(
            `Cannot read the prop source suggestions for ${componentId}: the response of Drupal Canvas has a form that this version of the CLI does not know. Update @drupal-canvas/cli and the Drupal Canvas module to versions that match.`,
          );
        }
        if (Object.keys(suggestions).length === 0) continue;
        propSources[entityTypeId] ??= {};
        propSources[entityTypeId][bundle] ??= {};
        propSources[entityTypeId][bundle][componentId] = suggestions;
      }
    }

    const propSourcesPath = await writeContextFile(
      'prop-sources.json',
      propSources,
    );
    writeMessage(
      `Saved prop source suggestions for content template component props to ${propSourcesPath}.`,
    );
    const viewModesPath = await writeContextFile(
      'view-modes.json',
      simplifyViewModes(viewModes),
    );
    writeMessage(
      `Saved content template entity view modes to ${viewModesPath}.`,
    );
  },
};
