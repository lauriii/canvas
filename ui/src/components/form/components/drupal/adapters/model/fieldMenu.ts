/**
 * The field-first prop-link menu: its entries, the conversions it applies
 * (see FieldConversionDeclaration), the choices of an input that turn a step
 * into another transform, and the badge of a linked prop.
 */

import { getPrimaryInputName, sameSource } from './chain';
import { isAdapterConfigurable, offeredCandidates } from './slots';
import { createStep } from './steps';
import {
  ADAPTER_SOURCE_TYPE_PREFIX,
  CANDIDATE_LABEL_SEPARATOR,
  candidateCanBeEmpty,
  candidateShortLabel,
  isAdaptedSource,
} from './suggestions';
import { bindSlotToCandidate, candidateValueChoices } from './values';

import type { PropSource } from '@/features/layout/layoutModelSlice';
import type {
  AdapterCatalogEntry,
  AdapterDefinition,
  AdapterInputSlot,
  AdapterStep,
  AdapterSuggestion,
  FieldConversionDeclaration,
  InputChoice,
  PropSuggestion,
  SlotCandidate,
  SlotSchema,
} from './types';

// The field-first prop-link menu
// ------------------------------
// The menu next to a prop lists the fields that can populate the prop: the
// ones that fit it as they are (the direct suggestions), and the ones that
// fit through a conversion that the menu applies when the field is picked
// (the transforms that declare a field conversion, see
// FieldConversionDeclaration). A conversion is stored as the transform that exists
// for it, with the field in its primary input: nothing is stored that the
// transform panel could not have built. Every other transform stays
// reachable through "Use a transform".

// Whether a schema is that of a plain text: no list of allowed values and no
// format (a date, a URL).
const isPlainTextSchema = (schema: SlotSchema | undefined): boolean =>
  schema?.type === 'string' &&
  schema.format === undefined &&
  !Array.isArray(schema.enum);

const isBooleanSchema = (schema: SlotSchema | undefined): boolean =>
  schema?.type === 'boolean';

const isEnumSchema = (schema: SlotSchema | undefined): boolean =>
  Array.isArray(schema?.enum);

// The shape of the prop, as the suggestions say it: the schema of the inputs
// that mirror it (Fallback's `value`, the `then` of a condition). `undefined`
// when no transform is suggested for the prop.
export const propOutputSchema = (
  adapterSuggestions: AdapterSuggestion[],
): SlotSchema | undefined => {
  for (const suggestion of adapterSuggestions) {
    const mirror = suggestion.adapter.inputs.find(
      (slot) => slot.mirrorsOutput && slot.schema !== null,
    );
    if (mirror?.schema) {
      return mirror.schema;
    }
  }
  return undefined;
};

// A conversion that the menu applies when the author picks a field that does
// not fit the prop as it is: the transform declares it.
export type FieldConversion = FieldConversionDeclaration;

// Whether a conversion applies to a prop, by its shape (see propOutputSchema).
const conversionAppliesToProp = (
  conversion: FieldConversion,
  schema: SlotSchema | undefined,
): boolean => {
  switch (conversion.forProp) {
    case 'text':
      return isPlainTextSchema(schema);
    case 'boolean':
      return isBooleanSchema(schema);
    case 'list':
      return isEnumSchema(schema);
    default:
      return true;
  }
};

// Whether a conversion lists one of the fields that the primary input of its
// transform offers.
const conversionListsField = (
  conversion: FieldConversion,
  candidate: SlotCandidate,
): boolean => {
  switch (conversion.fields) {
    case 'optional':
      return candidateCanBeEmpty(candidate);
    case 'list':
      return (candidate.options ?? []).length > 0;
    case 'choices':
      return candidateValueChoices(candidate) !== null;
    default:
      return true;
  }
};

// The transforms among the suggestions that declare a field conversion, in
// the order in which the conversions are tried: a field is listed with the
// first one that applies.
const conversionSuggestions = (
  adapterSuggestions: AdapterSuggestion[],
): AdapterSuggestion[] =>
  adapterSuggestions
    .filter((suggestion) => suggestion.adapter.fieldConversion !== undefined)
    .sort(
      (a, b) =>
        a.adapter.fieldConversion!.weight - b.adapter.fieldConversion!.weight ||
        a.adapter.id.localeCompare(b.adapter.id),
    );

// The slot of the primary input of a transform.
const primarySlot = (adapter: AdapterDefinition) =>
  adapter.inputs.find((slot) => slot.name === getPrimaryInputName(adapter));

// Whether a transform reads a date: its primary input takes one. The field
// that it reads is a date to the author, also a timestamp, which the server
// describes as a number.
const readsDate = (adapter: AdapterDefinition | undefined): boolean =>
  adapter !== undefined &&
  fieldValueKind(primarySlot(adapter)?.schema) === 'date';

// Choices of an input
// -------------------
// An input can list values to pick from (the date formats of the site), and
// transforms that the step becomes in place of a value (see
// AdapterCatalogInput.choices): "Relative" in the format of Date conversion
// makes the step a Relative date, and a date format makes a Relative date
// step a Date conversion again. A transform declares which input of which
// other transform it is a choice of (see AdapterCatalogEntry.choiceOf).
// Nothing is stored for such a choice: the step is the other transform.

// The key of a choice in the select of an input.
export const inputChoiceKey = (choice: InputChoice): string =>
  'adapter' in choice ? `adapter:${choice.adapter}` : choice.value;

// The choices that the select of an input offers: its values, and the
// transforms that the server suggests for the prop.
export const offeredInputChoices = (
  slot: AdapterInputSlot,
  suggestions: AdapterSuggestion[],
): InputChoice[] =>
  (slot.choices ?? []).filter(
    (choice) =>
      !('adapter' in choice) ||
      suggestions.some(
        (suggestion) => suggestion.adapter.id === choice.adapter,
      ),
  );

// The input of another transform whose choices the transform of a step is one
// of, when the server suggests that transform for the prop: the panel shows
// that input in the step, with the transform of the step picked. `undefined`
// for any other step.
export const choiceHostSlot = (
  step: AdapterStep,
  suggestions: AdapterSuggestion[],
): AdapterInputSlot | undefined => {
  const { choiceOf } = step.adapter;
  return choiceOf
    ? suggestions
        .find((suggestion) => suggestion.adapter.id === choiceOf.adapter)
        ?.adapter.inputs.find((slot) => slot.name === choiceOf.input)
    : undefined;
};

// Turns a step into the transform of a choice: into the transform that the
// choice stands for, or, for a value, from such a transform back into the
// transform whose input lists it, with that value. What the primary input
// reads (a field, or the previous step) carries over. `null` when the choice
// does not turn the step into another transform, or when the server does
// not suggest that transform for the prop.
export const convertChoiceStep = (
  step: AdapterStep,
  choice: InputChoice,
  suggestions: AdapterSuggestion[],
): AdapterStep | null => {
  const { choiceOf } = step.adapter;
  const toId = 'adapter' in choice ? choice.adapter : choiceOf?.adapter;
  const suggestion = suggestions.find((item) => item.adapter.id === toId);
  if (
    !suggestion ||
    ('adapter' in choice
      ? suggestion.adapter.choiceOf?.adapter !== step.adapter.id
      : choiceOf === undefined)
  ) {
    return null;
  }
  const next = createStep(suggestion);
  const from = getPrimaryInputName(step.adapter);
  const to = getPrimaryInputName(next.adapter);
  if (step.bindings[from] && next.bindings[to]) {
    next.bindings[to] = { ...step.bindings[from] };
  }
  // The previous step stays in the primary input, which takes it by default.
  if (step.chainInput !== undefined) {
    next.chainInput = step.chainInput;
  }
  if (!('adapter' in choice) && choiceOf) {
    next.bindings[choiceOf.input] = {
      mode: 'literal',
      enabled: true,
      value: choice.value,
    };
  }
  return next;
};

// Whether a list field candidate is the one by its stored keys.
const isKeyCandidate = (candidate: SlotCandidate): boolean =>
  (candidate.options ?? []).some((option) => option.value !== option.label);

// Whether two candidates are the same list field: by the labels of its
// options and by its stored keys.
const areListFieldTwins = (a: SlotCandidate, b: SlotCandidate): boolean => {
  const labelsOf = (candidate: SlotCandidate) =>
    JSON.stringify((candidate.options ?? []).map((option) => option.label));
  return (
    a !== b &&
    (a.options ?? []).length > 0 &&
    labelsOf(a) === labelsOf(b) &&
    isKeyCandidate(a) !== isKeyCandidate(b)
  );
};

// One field of the menu.
export interface FieldMenuEntry {
  // The label of the field: a path whose parts are joined by
  // CANDIDATE_LABEL_SEPARATOR ("Authored by → User → Name").
  label: string;
  // A field that fits the prop: the source that is linked.
  source?: PropSource;
  // A field that fits through a conversion.
  conversion?: {
    conversion: FieldConversion;
    suggestion: AdapterSuggestion;
    candidate: SlotCandidate;
  };
  // What the server says about the field, when it says it: its type, its
  // options. A field that fits the prop has the shape of the prop.
  candidate?: SlotCandidate;
}

// The fields of the menu: first the direct suggestions, in the order of the
// server, then the fields that fit through a conversion, conversion by
// conversion. A field is listed once: a field that fits the prop as it is
// is not listed with a conversion, and a field is listed with the first
// conversion that applies. Fields are told apart by their labels: two
// entries with the same label would read the same.
export const fieldMenuEntries = (
  fieldSuggestions: PropSuggestion[],
  adapterSuggestions: AdapterSuggestion[],
): FieldMenuEntry[] => {
  const known = new Map<string, SlotCandidate>();
  adapterSuggestions.forEach((suggestion) =>
    suggestion.adapter.inputs.forEach((slot) =>
      slot.candidates.forEach((candidate) =>
        known.set(candidate.id, candidate),
      ),
    ),
  );
  const entries: FieldMenuEntry[] = [];
  const labels = new Set<string>();
  const walk = (items: PropSuggestion[], path: string) =>
    items.forEach((item) => {
      const label = path
        ? `${path}${CANDIDATE_LABEL_SEPARATOR}${item.label}`
        : item.label;
      if (item.source && !labels.has(label)) {
        labels.add(label);
        entries.push({
          label,
          source: item.source,
          candidate: item.id === undefined ? undefined : known.get(item.id),
        });
      }
      walk(item.items ?? [], label);
    });
  walk(
    fieldSuggestions.filter((item) => !item.adapter),
    '',
  );
  const propSchema = propOutputSchema(adapterSuggestions);
  conversionSuggestions(adapterSuggestions).forEach((suggestion) => {
    const conversion = suggestion.adapter.fieldConversion!;
    if (
      !conversionAppliesToProp(conversion, propSchema) ||
      !isAdapterConfigurable(suggestion.adapter)
    ) {
      return;
    }
    const slot = primarySlot(suggestion.adapter);
    const candidates = slot ? offeredCandidates(slot) : [];
    candidates
      .filter((candidate) => conversionListsField(conversion, candidate))
      .filter(
        (candidate) =>
          isKeyCandidate(candidate) === !!conversion.prefersKeys ||
          !candidates.some((other) => areListFieldTwins(candidate, other)),
      )
      .forEach((candidate) => {
        if (labels.has(candidate.label)) {
          return;
        }
        labels.add(candidate.label);
        entries.push({
          label: candidate.label,
          conversion: { conversion, suggestion, candidate },
          candidate,
        });
      });
  });
  return entries;
};

// Whether picking an entry with a conversion opens the panel, rather than
// applying the conversion at once.
export const conversionOpensPanel = (
  conversion: NonNullable<FieldMenuEntry['conversion']>,
): boolean =>
  conversion.conversion.opensPanel &&
  !(conversion.conversion.appliesAtOnceFor ?? []).includes(
    fieldValueKind(conversion.candidate.schema, conversion.candidate.options),
  );

// What the menu says an entry does, next to the field: nothing for a field
// that fits the prop, else the conversion. An ellipsis says that the panel
// opens.
export const fieldMenuEntryHint = (entry: FieldMenuEntry): string | null => {
  if (!entry.conversion) {
    return null;
  }
  const { conversion, suggestion } = entry.conversion;
  const hint = conversion.hint ?? suggestion.label;
  return conversionOpensPanel(entry.conversion) ? `${hint}…` : hint;
};

// The field that a stored source reads: the source itself when it reads the
// entity, else the field that its transform reads, as the badge names it
// (see LinkedSourceDescription): its first input that reads the entity, that
// one's first such input, and so on. Inputs are read in the order in which
// the catalog declares them, as the server does; the inputs of an adapter
// that the catalog does not describe in the order in which they are stored.
// `undefined` for a literal, and for a transform that reads no field.
// @see \Drupal\canvas\PropSource\AdaptedPropSource::describe()
export const linkedFieldSource = (
  source: unknown,
  catalog: Record<string, AdapterCatalogEntry> = {},
): PropSource | undefined => {
  let current: unknown = source;
  while (isAdaptedSource(current)) {
    const inputs = current.adapterInputs ?? {};
    const declared = Object.keys(
      catalog[current.sourceType.slice(ADAPTER_SOURCE_TYPE_PREFIX.length)]
        ?.inputs ?? {},
    );
    const names = [
      ...declared.filter((name) => name in inputs),
      ...Object.keys(inputs).filter((name) => !declared.includes(name)),
    ];
    current = names.map((name) => inputs[name]).find(isLinkableSource);
  }
  return isLinkableSource(current) ? current : undefined;
};

// The field that a chain of steps reads first: the first field of its first
// step, in its text or in its inputs.
export const stepsFieldSource = (
  steps: AdapterStep[],
): PropSource | undefined => {
  const [step] = steps;
  const part = step?.parts?.find((item) => item.kind === 'field');
  if (part?.kind === 'field') {
    return part.source;
  }
  return Object.values(step?.bindings ?? {}).find(
    (binding) => binding.enabled && binding.mode === 'field',
  )?.source;
};

// Whether an entry is the field that the prop reads (see linkedFieldSource):
// the field it is linked to as it is, or the field that its transform reads,
// whichever transform that is. The field is the same when the suggestions
// describe it in two shapes: a list field by its labels and by its keys (see
// FieldConversion.prefersKeys), a timestamp as a date and as a number (the
// two have the same label). Picking that entry opens the stored transform:
// it does not replace it.
export const fieldMenuEntryIsLinked = (
  entry: FieldMenuEntry,
  source: unknown,
  adapterSuggestions: AdapterSuggestion[] = [],
  catalog: Record<string, AdapterCatalogEntry> = {},
): boolean => {
  const field = linkedFieldSource(source, catalog);
  const entrySource = entry.conversion?.candidate.source ?? entry.source;
  if (!field || !entrySource) {
    return false;
  }
  if (sameSource(entrySource, field)) {
    return true;
  }
  return adapterSuggestions.some((suggestion) =>
    suggestion.adapter.inputs.some((slot) =>
      slot.candidates.some(
        (candidate) =>
          sameSource(candidate.source, field) &&
          (candidate.label === entry.label ||
            (entry.candidate !== undefined &&
              areListFieldTwins(candidate, entry.candidate))),
      ),
    ),
  );
};

// The step that an entry with a conversion stores: its transform with the
// field in its primary input, and the literals of the conversion.
export const createConversionStep = (
  entry: FieldMenuEntry & {
    conversion: NonNullable<FieldMenuEntry['conversion']>;
  },
): AdapterStep => {
  const { conversion, suggestion, candidate } = entry.conversion;
  const step = createStepWithPrimaryField(suggestion, candidate);
  Object.entries(conversion.literals ?? {}).forEach(([name, value]) => {
    if (step.bindings[name]) {
      step.bindings[name] = {
        ...step.bindings[name],
        mode: 'literal',
        enabled: true,
        value,
      };
    }
  });
  return step;
};

// The menu lists the fields of the bundle first. A field of a referenced
// entity (Authored by → User → Name) and a property of a field (Image →
// Alternative text) are listed under "More fields", in submenus by their
// path. When the bundle has no field of its own that can be picked, the
// other ones are not put away.
export const fieldMenuSections = (
  entries: FieldMenuEntry[],
): { main: FieldMenuEntry[]; more: FieldMenuEntry[] } => {
  const main = entries.filter(
    (entry) => !entry.label.includes(CANDIDATE_LABEL_SEPARATOR),
  );
  const more = entries.filter((entry) =>
    entry.label.includes(CANDIDATE_LABEL_SEPARATOR),
  );
  return main.length === 0 ? { main: more, more: [] } : { main, more };
};

// From this number of fields on, the menu has a search field.
export const FIELD_MENU_SEARCH_MIN = 8;

// The entries whose label holds every word of a search, in any case: first
// the fields of the bundle, then the other ones (see fieldMenuSections).
export const filterFieldMenuEntries = (
  entries: FieldMenuEntry[],
  query: string,
): FieldMenuEntry[] => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const { main, more } = fieldMenuSections(entries);
  return [...main, ...more].filter((entry) => {
    const label = entry.label.toLowerCase();
    return words.every((word) => label.includes(word));
  });
};

// The kind of value of a field, for its icon.
export type FieldValueKind =
  'text' | 'number' | 'boolean' | 'date' | 'link' | 'list' | 'image' | 'other';

// The kind of value of a field, from the schema of its value and its options.
export const fieldValueKind = (
  schema: SlotSchema | null | undefined,
  options?: SlotCandidate['options'],
): FieldValueKind => {
  if ((options ?? []).length > 0 || Array.isArray(schema?.enum)) {
    return 'list';
  }
  switch (schema?.type) {
    case 'boolean':
      return 'boolean';
    case 'integer':
    case 'number':
      return 'number';
    case 'object':
      return 'image';
    case 'string':
      if (schema.format === 'date' || schema.format === 'date-time') {
        return 'date';
      }
      if (
        typeof schema.format === 'string' &&
        schema.format.startsWith('uri')
      ) {
        return 'link';
      }
      return 'text';
    default:
      return 'other';
  }
};

// The kind of value of a field of the menu: what the server says about it,
// else, for a field that fits the prop as it is, the shape of the prop. A
// field that a conversion reads as a date (see readsDate) is a date to the
// author, also a timestamp, which the server describes as a number.
export const fieldMenuEntryKind = (
  entry: FieldMenuEntry,
  propSchema: SlotSchema | undefined,
): FieldValueKind => {
  if (readsDate(entry.conversion?.suggestion.adapter)) {
    return 'date';
  }
  return fieldValueKind(
    entry.candidate?.schema ?? (entry.source ? propSchema : undefined),
    entry.candidate?.options,
  );
};

// Whether a source is linkable: it reads the entity (a field, its URL, the
// entity itself) or is a transform. A literal is not.
// @see \Drupal\canvas\PropSource\LinkablePropSourceInterface
const isLinkableSource = (source: unknown): source is PropSource => {
  if (!source || typeof source !== 'object') {
    return false;
  }
  const { sourceType } = source as { sourceType?: unknown };
  return (
    typeof sourceType === 'string' &&
    !sourceType.startsWith('static:') &&
    sourceType !== 'default-relative-url'
  );
};

// What the badge of a linked prop says.
export interface LinkedSourceBadge {
  // The field that the prop shows: the last part of the label of the field.
  // `null` for a transform that reads no field (a Compose text of literals
  // only), and without a description of the source: the badge then shows the
  // label of the source.
  field: string | null;
  // The field's full label, its parts joined by " / ".
  fieldPath: string | null;
  // The field source, for its type. Absent when there is no field.
  fieldSource?: PropSource;
  // What is done with the field: the transforms, the first one first. `null`
  // for a field that is linked as it is.
  hint: string | null;
  // Whether the prop holds a transform.
  adapted: boolean;
  // The transform that reads the field, when there is one: its adapter ID.
  fieldTransform?: string;
}

// What the server says that a linked prop reads, part by part: the
// transforms on the way to the field, the outermost one first, and the field.
// The label of the source joins the same parts into one text (`Is set / not
// set: Sponsor`), which a translation can punctuate otherwise, and a field
// label can contain its separator: the badge does not split it.
// @see \Drupal\canvas\PropSource\AdaptedPropSource::describe()
export interface LinkedSourceDescription {
  transforms: Array<{
    // The adapter ID.
    id: string;
    label: string;
    // What the transform does, when it says more than its label: the
    // operator of a condition without branches ("Is not set").
    hint: string | null;
    // The input names that lead to it from the stored source.
    path: string[];
  }>;
  // `null` when no field populates the last transform (a Compose text of
  // literals only).
  field: { label: string; source: PropSource; path: string[] } | null;
}

// Reads the description that the server renders with the badge, as JSON in
// an attribute. The form turns an attribute that holds JSON into its value
// (see hyperscriptify's propsify): it can be the parsed value already.
// `null` when there is none, or it is not one.
export const parseLinkedSourceDescription = (
  value: unknown,
): LinkedSourceDescription | null => {
  let parsed: unknown = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      return null;
    }
  }
  return typeof parsed === 'object' &&
    parsed !== null &&
    Array.isArray((parsed as LinkedSourceDescription).transforms) &&
    'field' in parsed
    ? (parsed as LinkedSourceDescription)
    : null;
};

// What the badge of a linked prop says, from the description of the stored
// source by the server (see LinkedSourceDescription). Without one, the badge
// names nothing in particular: it shows the label of the source.
// `fieldStep` says what the transform that reads the field does, when the
// editor knows it better than the server: the operator of a condition with
// branches and what it compares the field with ("Is on", see
// conditionHint). It is used for the transform with the same adapter ID.
export const linkedSourceBadge = (
  description: LinkedSourceDescription | null,
  adapted: boolean,
  fieldStep?: { id: string; hint: string | null },
): LinkedSourceBadge => {
  const field = description?.field ?? null;
  if (!description || field === null) {
    return { field: null, fieldPath: null, hint: null, adapted };
  }
  const transforms = description.transforms.map((transform, index, all) =>
    index === all.length - 1 && fieldStep?.hint && fieldStep.id === transform.id
      ? { ...transform, hint: fieldStep.hint }
      : transform,
  );
  const badge: LinkedSourceBadge = {
    field: candidateShortLabel(field.label),
    fieldPath: field.label.replaceAll(CANDIDATE_LABEL_SEPARATOR, ' / '),
    fieldSource: field.source,
    // The transform that is applied first comes first.
    hint:
      transforms.length === 0
        ? null
        : transforms
            .map((transform) => transform.hint ?? transform.label)
            .reverse()
            .join(', '),
    adapted: transforms.length > 0,
  };
  if (transforms.length > 0) {
    badge.fieldTransform = transforms[transforms.length - 1].id;
  }
  return badge;
};

// The kind of value of the field of a badge, for its icon: what the server
// says about the field (its candidate with the same source), else, for a
// field that is linked as it is, the shape of the prop. Like in the menu (see
// fieldMenuEntryKind), a field that a transform reads as a date (Date
// conversion, Relative date) is a date.
export const linkedFieldKind = (
  badge: LinkedSourceBadge,
  candidate: Pick<SlotCandidate, 'schema' | 'options'> | undefined,
  propSchema: SlotSchema | undefined,
  adapterSuggestions: AdapterSuggestion[] = [],
): FieldValueKind => {
  if (
    badge.fieldTransform !== undefined &&
    readsDate(
      adapterSuggestions.find(
        (suggestion) => suggestion.adapter.id === badge.fieldTransform,
      )?.adapter,
    )
  ) {
    return 'date';
  }
  if (candidate) {
    return fieldValueKind(candidate.schema, candidate.options);
  }
  return badge.adapted ? 'other' : fieldValueKind(propSchema);
};

// Builds a single-step chain for an adapter with its primary input (the first
// required input) bound to the chosen field candidate, all other inputs at
// their defaults (see bindSlotToCandidate: a Mapping of a checkbox starts
// with the cases Yes and No). Used by the conversions of the field-first
// menu: the author picks a field, and the conversion is applied, or the
// panel opens to collect the adapter's remaining inputs (e.g. Fallback's
// `default`, the cases of a Mapping).
// A first step with `field` in its primary input, when that input offers
// the field: the transform that is added to a field that is linked as it is
// reads that field.
export const withPrimaryField = (
  step: AdapterStep,
  field: PropSource,
): AdapterStep => {
  const primary = getPrimaryInputName(step.adapter);
  const candidate = step.adapter.inputs
    .find((slot) => slot.name === primary)
    ?.candidates.find((item) => sameSource(item.source, field));
  if (!candidate) {
    return step;
  }
  return bindSlotToCandidate(
    {
      ...step,
      bindings: {
        ...step.bindings,
        [primary]: { ...step.bindings[primary], mode: 'field', enabled: true },
      },
    },
    0,
    primary,
    candidate,
  );
};

export const createStepWithPrimaryField = (
  suggestion: AdapterSuggestion,
  candidate: SlotCandidate,
): AdapterStep => {
  const step = createStep(suggestion);
  const primary = getPrimaryInputName(suggestion.adapter);
  if (!primary) {
    return step;
  }
  step.bindings[primary] = {
    ...step.bindings[primary],
    mode: 'field',
    enabled: true,
  };
  return bindSlotToCandidate(step, 0, primary, candidate);
};
