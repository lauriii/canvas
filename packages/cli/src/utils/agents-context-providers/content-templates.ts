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

/**
 * What an agent reads to write a transform: how a transform is stored, and
 * the chain link rule that the editor reads a stored transform by.
 *
 * @see docs/prop-adapters.md of Drupal Canvas, "The chain link rule"
 */
export const TRANSFORMS_ABOUT = [
  'A transform is stored as a prop source {"sourceType": "adapter:<adapter ID>", "adapterInputs": {"<input name>": <prop source>}}. `transforms` lists the transforms that are offered for each prop, `adapters` what each adapter declares: the labels of its inputs, their allowed values, defaults and operators.',
  'An input holds a field (the `source` of one of its `fields`, by ID in `fields` of the component), a literal (its `literal` template with `value` set; a value stored as an object of field properties holds the typed text in `literalTextProperty`), or another transform. Leave out an input that is not required to use its default.',
  'An entry with `repeat` stands for numbered inputs: its inputs `repeat` times, the number counting up (`case_1`, `output_1`, `case_2`, `output_2` …).',
  'The first required input is the primary input: the data being transformed. An input with `mirrorsOutput` has the shape of the prop (`then`, `else`, `default`). An input with `requiredCandidatesOnly` takes only the fields with `required`.',
  'The editor shows a stored transform as a list of steps, by the chain link rule. The inputs that can hold the previous step are the primary input, then the inputs with `mirrorsOutput` in the order of `inputs`; for an adapter with the `pattern` editor its `text_N` inputs by number; the `case_N` and `output_N` of the `pairs` editor never. The previous step is the transform in the first of them that holds one. Put the previous step there, and no other transform into an input that is read before it: every other nested transform belongs to its step.',
];

type TransformSlot = Record<string, unknown>;

export interface PropTransforms {
  props: Record<
    string,
    Array<{ label: string; adapter: string; inputs: TransformSlot[] }>
  >;
  fields: Record<string, unknown>;
}

/**
 * Finds the transforms that are offered for each prop in a response of the
 * suggestions endpoint, with the fields and the literal templates that
 * their inputs refer to.
 *
 * Only the form with `props` describes transforms with the fields they
 * offer: returns null for an earlier form, and for a response without
 * transforms.
 */
export function transformsByProp(raw: unknown): PropTransforms | null {
  if (!isRecord(raw) || !isRecord(raw.props)) {
    return null;
  }
  const candidateSets = isRecord(raw.candidateSets) ? raw.candidateSets : {};
  const candidates = isRecord(raw.candidates) ? raw.candidates : {};
  const staticTemplates = isRecord(raw.staticTemplates)
    ? raw.staticTemplates
    : {};
  const used = new Set<string>();
  const convertSlot = (slot: unknown): TransformSlot => {
    if (!isRecord(slot)) {
      return {};
    }
    if (Array.isArray(slot.inputs)) {
      return { repeat: slot.repeat, inputs: slot.inputs.map(convertSlot) };
    }
    const { candidates: setId, static: templateId, ...rest } = slot;
    const set =
      typeof setId === 'string' && Array.isArray(candidateSets[setId])
        ? (candidateSets[setId] as unknown[]).filter(
            (id): id is string => typeof id === 'string',
          )
        : [];
    set.forEach((id) => used.add(id));
    const template =
      typeof templateId === 'string' && isRecord(staticTemplates[templateId])
        ? staticTemplates[templateId]
        : null;
    return {
      ...rest,
      fields: set,
      literal: template?.source ?? null,
      ...(typeof template?.textProperty === 'string'
        ? { literalTextProperty: template.textProperty }
        : {}),
    };
  };
  const collect = (items: unknown[]): PropTransforms['props'][string] =>
    items.flatMap((item) => {
      if (!isRecord(item)) {
        return [];
      }
      if (isRecord(item.adapter) && typeof item.adapter.id === 'string') {
        return [
          {
            label: typeof item.label === 'string' ? item.label : '',
            adapter: item.adapter.id,
            inputs: Array.isArray(item.adapter.inputs)
              ? item.adapter.inputs.map(convertSlot)
              : [],
          },
        ];
      }
      return Array.isArray(item.items) ? collect(item.items) : [];
    });
  const props: PropTransforms['props'] = {};
  for (const [propName, items] of Object.entries(raw.props)) {
    const transforms = Array.isArray(items) ? collect(items) : [];
    if (transforms.length > 0) {
      props[propName] = transforms;
    }
  }
  if (Object.keys(props).length === 0) {
    return null;
  }
  const fields: Record<string, unknown> = {};
  for (const id of used) {
    if (id in candidates) {
      fields[id] = candidates[id];
    }
  }
  return { props, fields };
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
  description:
    'Writes prop source suggestions, the transforms offered for props and entity view modes.',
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

    const propTransforms: Record<
      string,
      Record<string, Record<string, PropTransforms>>
    > = {};
    let adapters: Record<string, unknown> | null = null;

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
          return { ...job, suggestions: null, transforms: null, catalog: null };
        }
        const flattened: Record<string, PropSourceSuggestion[]> = {};
        for (const [propName, suggestions] of Object.entries(byProp)) {
          const flat = flattenSuggestions(suggestions);
          if (flat.length > 0) {
            flattened[propName] = flat;
          }
        }
        return {
          ...job,
          suggestions: flattened,
          transforms: transformsByProp(raw),
          catalog:
            isRecord(raw) && isRecord(raw.adapters) ? raw.adapters : null,
        };
      });

      for (const result of results) {
        if (!result.success || !result.result) continue;
        const {
          entityTypeId,
          bundle,
          componentId,
          suggestions,
          transforms,
          catalog,
        } = result.result;
        // A response in a form that this version does not know would give a
        // file without suggestions: say so instead of writing it.
        if (suggestions === null) {
          throw new Error(
            `Cannot read the prop source suggestions for ${componentId}: the response of Drupal Canvas has a form that this version of the CLI does not know. Update @drupal-canvas/cli and the Drupal Canvas module to versions that match.`,
          );
        }
        // The catalog is the same in every response.
        adapters ??= catalog;
        if (transforms !== null) {
          propTransforms[entityTypeId] ??= {};
          propTransforms[entityTypeId][bundle] ??= {};
          propTransforms[entityTypeId][bundle][componentId] = transforms;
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
    const propTransformsPath = await writeContextFile('prop-transforms.json', {
      about: TRANSFORMS_ABOUT,
      adapters: adapters ?? {},
      transforms: propTransforms,
    });
    writeMessage(
      `Saved the transforms offered for content template component props to ${propTransformsPath}.`,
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
