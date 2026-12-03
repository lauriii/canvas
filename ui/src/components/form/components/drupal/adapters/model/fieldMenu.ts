/**
 * The field-first prop-link menu: its entries, the conversions it applies
 * (FIELD_CONVERSIONS), date formats, and the badge of a linked prop.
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

import type {
  AdaptedPropSource,
  PropSource,
} from '@/features/layout/layoutModelSlice';
import type {
  AdapterStep,
  AdapterSuggestion,
  LiteralEditorValue,
  PropSuggestion,
  SlotCandidate,
  SlotSchema,
} from './types';

// The field-first prop-link menu
// ------------------------------
// The menu next to a prop lists the fields that can populate the prop: the
// ones that fit it as they are (the direct suggestions), and the ones that
// fit through a conversion that the menu applies when the field is picked
// (FIELD_CONVERSIONS). A conversion is stored as the transform that exists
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
// not fit the prop as it is.
export interface FieldConversion {
  // The transform that is stored, with the field in its primary input.
  adapterId: string;
  // Which props it applies to, by their shape (see propOutputSchema).
  forProp: (schema: SlotSchema | undefined) => boolean;
  // Which of the fields that the primary input offers it is listed for.
  offers: (candidate: SlotCandidate) => boolean;
  // A list field is offered twice: by the labels of its options and by its
  // stored keys (see SlotCandidate.options). A conversion lists it once: by
  // its keys when this is set, else by its labels. A condition on a key
  // keeps working after an option label is edited.
  prefersKeys?: boolean;
  // Literal values of other inputs that the conversion sets.
  literals?: Record<string, LiteralEditorValue>;
  // Whether the conversion needs more from the author (Fallback's `default`,
  // the cases of a Mapping), for every field or for the given one: the
  // transform panel then opens with the field bound. Otherwise the
  // conversion is applied at once (see conversionOpensPanel).
  opensPanel: boolean | ((candidate: SlotCandidate) => boolean);
  // What the menu and the badge say it does, when it is not the label of the
  // transform.
  hint?: string;
}

// The date format that a date conversion starts with. It exists on every
// site: Drupal core provides it.
export const DEFAULT_DATE_FORMAT = 'medium';

// Date formats
// ------------
// A date is displayed by Date conversion (`format_date`), in a date format of
// the site, or by Relative date (`relative_date`: "2 days ago"). Relative
// date belongs to the optional module of the transforms whose output depends
// on the current time: the server only suggests it when that module is
// installed. The panel shows both as one transform with a format select, in
// which "relative" stands for Relative date. Nothing is stored for it: the
// step becomes the other transform (see convertDateFormatStep).

// The value of the format select that stands for Relative date.
export const RELATIVE_DATE_FORMAT = 'relative';

const FORMAT_DATE_ADAPTER_ID = 'format_date';

const RELATIVE_DATE_ADAPTER_ID = 'relative_date';

// Whether the server suggests Relative date for the prop: the format select
// then offers it.
export const offersRelativeDate = (suggestions: AdapterSuggestion[]): boolean =>
  suggestions.some(
    (suggestion) => suggestion.adapter.id === RELATIVE_DATE_ADAPTER_ID,
  );

// Whether a step is Relative date with Date conversion suggested for the
// prop: the panel shows it with the format select, which can turn it into
// Date conversion.
export const showsDateFormatOfRelativeDate = (
  step: AdapterStep,
  suggestions: AdapterSuggestion[],
): boolean =>
  step.adapter.id === RELATIVE_DATE_ADAPTER_ID &&
  suggestions.some(
    (suggestion) => suggestion.adapter.id === FORMAT_DATE_ADAPTER_ID,
  );

// Turns a step that displays a date into the transform of another format:
// Date conversion into Relative date for RELATIVE_DATE_FORMAT, and Relative
// date into Date conversion with the date format `format`. The date (a field,
// or the previous step) carries over. `null` when the step is neither, when
// it already is that transform, or when the server does not suggest the other
// transform for the prop.
export const convertDateFormatStep = (
  step: AdapterStep,
  format: string,
  suggestions: AdapterSuggestion[],
): AdapterStep | null => {
  const toRelative = format === RELATIVE_DATE_FORMAT;
  const [fromId, toId] = toRelative
    ? [FORMAT_DATE_ADAPTER_ID, RELATIVE_DATE_ADAPTER_ID]
    : [RELATIVE_DATE_ADAPTER_ID, FORMAT_DATE_ADAPTER_ID];
  const suggestion = suggestions.find((item) => item.adapter.id === toId);
  if (step.adapter.id !== fromId || !suggestion) {
    return null;
  }
  const next = createStep(suggestion);
  if (step.bindings.date) {
    next.bindings.date = { ...step.bindings.date };
  }
  // The previous step stays in the date input, which takes it by default.
  if (step.chainInput !== undefined) {
    next.chainInput = step.chainInput;
  }
  if (!toRelative) {
    next.bindings.format = { mode: 'literal', enabled: true, value: format };
  }
  return next;
};

// The conversions, in the order in which they are tried: a field is listed
// with the first one that applies.
export const FIELD_CONVERSIONS: FieldConversion[] = [
  // An optional field into a required prop. A field that is never empty has
  // no use for a default.
  {
    adapterId: 'fallback',
    forProp: () => true,
    offers: candidateCanBeEmpty,
    opensPanel: true,
  },
  // A date or a timestamp into a text prop. A timestamp always has a time
  // of day: it is applied at once. A date text may be a date only, which
  // the suggestions do not tell apart from a date with a time (both are
  // `format: date-time`), and the format `medium` would show a time of
  // 00:00 that the field does not hold: the panel opens, with the preview,
  // for the author to pick the format.
  {
    adapterId: 'format_date',
    forProp: isPlainTextSchema,
    offers: () => true,
    literals: { format: DEFAULT_DATE_FORMAT },
    opensPanel: (candidate) =>
      candidate.schema?.type !== 'integer' &&
      candidate.schema?.type !== 'number',
  },
  // A number into a text prop.
  {
    adapterId: 'format_number',
    forProp: isPlainTextSchema,
    offers: () => true,
    opensPanel: false,
  },
  // A list field into a boolean prop: true for the option that is picked.
  {
    adapterId: 'equals',
    forProp: isBooleanSchema,
    offers: (candidate) => (candidate.options ?? []).length > 0,
    prefersKeys: true,
    literals: { then: true, else: false },
    opensPanel: true,
  },
  // Any other field into a boolean prop: true when it has a value. A field
  // that is never empty would always be true.
  {
    adapterId: 'is_set',
    forProp: isBooleanSchema,
    offers: candidateCanBeEmpty,
    opensPanel: false,
    hint: 'Is set',
  },
  // A list field or a checkbox into a prop with a list of allowed values.
  {
    adapterId: 'mapping',
    forProp: isEnumSchema,
    offers: (candidate) => candidateValueChoices(candidate) !== null,
    prefersKeys: true,
    opensPanel: true,
  },
];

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
  FIELD_CONVERSIONS.forEach((conversion) => {
    const suggestion = adapterSuggestions.find(
      (item) => item.adapter.id === conversion.adapterId,
    );
    if (
      !suggestion ||
      !conversion.forProp(propSchema) ||
      !isAdapterConfigurable(suggestion.adapter)
    ) {
      return;
    }
    const primary = getPrimaryInputName(suggestion.adapter);
    const slot = suggestion.adapter.inputs.find(
      (input) => input.name === primary,
    );
    const candidates = slot ? offeredCandidates(slot) : [];
    candidates
      .filter(conversion.offers)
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
): boolean => {
  const { opensPanel } = conversion.conversion;
  return typeof opensPanel === 'function'
    ? opensPanel(conversion.candidate)
    : opensPanel;
};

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
// (see linkedSourceBadge): its first input that reads the entity, that
// one's first such input, and so on. `undefined` for a literal, and for a
// transform that reads no field.
export const linkedFieldSource = (source: unknown): PropSource | undefined => {
  let current: unknown = source;
  while (isAdaptedSource(current)) {
    current = Object.values(current.adapterInputs).find(isLinkableSource);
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
): boolean => {
  const field = linkedFieldSource(source);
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
// field that a date conversion is offered for is a date to the author, also
// a timestamp, which the server describes as a number.
export const fieldMenuEntryKind = (
  entry: FieldMenuEntry,
  propSchema: SlotSchema | undefined,
): FieldValueKind => {
  if (entry.conversion?.suggestion.adapter.id === 'format_date') {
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
  // The field that the prop shows: the last part of its label. `null` for a
  // transform that reads no field (a Compose text of literals only): the
  // badge then shows the label of the source.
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

// What the badge of a linked prop says, from the label of the stored source
// and the source. The label of a transform starts with the labels of the
// transforms, the outermost one first, and ends with the label of the field
// that it reads (`Is set / not set: Sponsor`, `Fallback: Format number: Sale
// price`): it is the label of its first input that reads the entity, of
// that one's first such input, and so on.
// @see \Drupal\canvas\PropSource\AdaptedPropSource::label()
export const linkedSourceBadge = (
  label: string,
  source: unknown,
): LinkedSourceBadge => {
  const transforms: AdaptedPropSource[] = [];
  let current: unknown = source;
  while (isAdaptedSource(current)) {
    transforms.push(current);
    current = Object.values(current.adapterInputs).find(isLinkableSource);
  }
  if (transforms.length === 0) {
    return {
      field: candidateShortLabel(label),
      fieldPath: label.replaceAll(CANDIDATE_LABEL_SEPARATOR, ' / '),
      fieldSource: isLinkableSource(source) ? source : undefined,
      hint: null,
      adapted: false,
    };
  }
  const parts = label.split(': ');
  const fieldLabel =
    isLinkableSource(current) && parts.length > transforms.length
      ? parts.slice(transforms.length).join(': ')
      : null;
  if (fieldLabel === null) {
    return { field: null, fieldPath: null, hint: null, adapted: true };
  }
  const hints = transforms.map((transform, index) => {
    const adapterId = transform.sourceType.slice(
      ADAPTER_SOURCE_TYPE_PREFIX.length,
    );
    if (adapterId === 'is_set') {
      const negate = (
        transform.adapterInputs.negate as { value?: unknown } | undefined
      )?.value;
      return negate === true || negate === '1' ? 'Is not set' : 'Is set';
    }
    return parts[index];
  });
  return {
    field: candidateShortLabel(fieldLabel),
    fieldPath: fieldLabel.replaceAll(CANDIDATE_LABEL_SEPARATOR, ' / '),
    fieldSource: current as PropSource,
    // The transform that is applied first comes first.
    hint: hints.reverse().join(', '),
    adapted: true,
    fieldTransform: transforms[transforms.length - 1].sourceType.slice(
      ADAPTER_SOURCE_TYPE_PREFIX.length,
    ),
  };
};

// The kind of value of the field of a badge, for its icon: what the server
// says about the field (its candidate with the same source), else, for a
// field that is linked as it is, the shape of the prop. Like in the menu (see
// fieldMenuEntryKind), a field that a date conversion or a relative date
// reads is a date.
export const linkedFieldKind = (
  badge: LinkedSourceBadge,
  candidate: Pick<SlotCandidate, 'schema' | 'options'> | undefined,
  propSchema: SlotSchema | undefined,
): FieldValueKind => {
  if (
    badge.fieldTransform === FORMAT_DATE_ADAPTER_ID ||
    badge.fieldTransform === RELATIVE_DATE_ADAPTER_ID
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
