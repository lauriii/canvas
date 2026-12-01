import type {
  AdaptedPropSource,
  PropSource,
} from '@/features/layout/layoutModelSlice';

/**
 * Types and pure serialization logic for component prop adapters (no-code
 * value transforms).
 *
 * The adapter configuration panel edits an ordered list of steps. Each step
 * wraps the previous one when serialized: step N's primary input (the first
 * `required` input in declaration order) holds step N-1's serialized source,
 * and the last step is the outermost object.
 *
 * @see \Drupal\canvas\PropSource\AdaptedPropSource
 * @see \Drupal\canvas\ShapeMatcher\PropSourceSuggester
 */

// One selectable field candidate for an adapter input slot. Its `source` is a
// ready-to-use prop source that is written verbatim as the input's value.
export interface SlotCandidate {
  id: string;
  label: string;
  source: PropSource;
  // What the server says about the value of the candidate. Absent for a
  // candidate that the editor made up itself.
  // The shape of the value, as a JSON schema with only `type` and `format`:
  // a boolean, a number, a date (`format: date` or `date-time`), a URL
  // (`format: uri-reference`), a text. A field has one shape, whichever slot
  // offers it.
  schema?: SlotSchema;
  // Whether the value is never empty.
  required?: boolean;
  // Only for a list field: the values the candidate can evaluate to (the
  // label of an option, or its stored key), each with the label of its
  // option.
  options?: Array<{ value: string; label: string }>;
}

// A StaticPropSource template used to write literal values into a slot: it is
// cloned with `value` set when the user provides a literal.
export interface StaticSlotTemplate {
  sourceType: string;
  expression: string;
  value: unknown;
}

export interface SlotSchema {
  type?: string;
  enum?: Array<string | number>;
  [key: string]: unknown;
}

// One input slot of an adapter, as delivered by the suggestions endpoint.
export interface AdapterInputSlot {
  name: string;
  required: boolean;
  mirrorsOutput: boolean;
  // `null` means any value is accepted.
  schema: SlotSchema | null;
  // Every field candidate of the slot's candidate set. Which of them the slot
  // offers depends on where its step is in the chain (see offeredCandidates).
  candidates: SlotCandidate[];
  // Present, and `true`, when an empty value of this input would leave a
  // required prop without a value: the slot then only offers the candidates
  // that are never empty, unless a later step of the chain handles an empty
  // value (see stepMustHaveValue).
  requiredCandidatesOnly?: boolean;
  // `null` when the slot's shape is not storable as a static value; only
  // field/step binding is offered then.
  static: StaticSlotTemplate | null;
  // The property of a literal value of this slot that holds the text the
  // author typed, when the server stores that value as an object of field
  // properties: `uri` for the URL of a link prop, which is stored as
  // `{uri: "https://…", options: []}`. `null` when the value is stored as it
  // is typed.
  staticTextProperty: string | null;
}

export interface AdapterDefinition {
  id: string;
  // Ordered (declaration order).
  inputs: AdapterInputSlot[];
}

// A per-prop suggestion item describing an adapter (it carries an `adapter`
// key instead of the `source` key that field suggestions carry).
export interface AdapterSuggestion {
  id?: string;
  label: string;
  adapter: AdapterDefinition;
}

// A suggestion for a prop, as the editor uses it: a field to link the prop to
// (`source`), a label that only holds other fields (`items`), or an adapter.
export interface PropSuggestion {
  id?: string;
  label: string;
  source?: any;
  items?: PropSuggestion[];
  // Present on transform suggestions produced by the adapter suggester; such
  // items have no `source`.
  adapter?: AdapterDefinition;
}

// One input slot of an adapter, as the server sends it. It carries neither
// its field candidates nor its literal template: `candidates` is the ID of a
// candidate set of the same response, or `null` when the slot offers no
// field; `static` is the ID of a static template of the same response, or
// `null` when the slot's shape is not storable as a static value.
export interface PooledAdapterInputSlot extends Omit<
  AdapterInputSlot,
  'candidates' | 'static' | 'staticTextProperty'
> {
  candidates: string | null;
  static: string | null;
}

// Input slots that an adapter repeats, as the server sends them: it describes
// them once. The adapter has the slots in `inputs` `repeat` times, in this
// order. The name of every slot ends in a number, which is one higher in
// every repetition: `case_1`, `output_1`, then `case_2`, `output_2`, …
export interface PooledRepeatedInputSlots {
  repeat: number;
  inputs: PooledAdapterInputSlot[];
}

// A suggestion for a prop, as the server sends it.
export interface PooledPropSuggestion extends Omit<
  PropSuggestion,
  'items' | 'adapter'
> {
  items?: PooledPropSuggestion[];
  adapter?: {
    id: string;
    inputs: Array<PooledAdapterInputSlot | PooledRepeatedInputSlots>;
  };
}

// The suggestions for the props of a component, as the server sends them: in
// the response of the suggestions endpoint, and once in every component
// instance form of a content template. Many input slots offer the same field
// candidates, so each candidate and each ordered list of candidates (a
// candidate set) is sent once, and so is each literal template. The IDs of
// the candidate sets and of the static templates only have a meaning within
// one response.
// @see \Drupal\canvas\ShapeMatcher\PropSourceSuggester::structureSuggestionsForHierarchicalResponse()
export interface PropSourceSuggestions {
  // Keyed by prop name.
  props: Record<string, PooledPropSuggestion[]>;
  // Keyed by candidate ID.
  candidates: Record<string, Omit<SlotCandidate, 'id'>>;
  // The candidate IDs of each candidate set, in the order in which they are
  // offered.
  candidateSets: Record<string, string[]>;
  // Keyed by static template ID: the template, and the property of a literal
  // value that holds the typed text (see AdapterInputSlot.staticTextProperty).
  staticTemplates: Record<
    string,
    { source: StaticSlotTemplate; textProperty: string | null }
  >;
}

// One case/output row of the mapping rows editor. It is stored as the pair of
// inputs `case_N` and `output_N`.
export interface MappingRow {
  // The number N of the pair. It is the identity of the row: it never changes
  // while the row exists, so removing a row leaves a gap instead of
  // renumbering the rows after it. Whatever refers to `output_3` (e.g. a
  // translation) keeps referring to the same case.
  slot: number;
  // The case text.
  key: string;
  // The output, as text: it is typed when the row is serialized.
  value: string;
  // The stored output value this row was read from. Kept so an unedited row
  // is written back as it was stored: the integer 1 must not become the text
  // "1". An edited row is written into the form of this value (see
  // literalValueToStore).
  originalValue?: unknown;
  // A stored output that the editor has no text for: one that is not a
  // literal of the output slot (e.g. a field, written outside the editor), or
  // a literal whose value is not text (see literalEditorValue). It is written
  // back verbatim and shown read-only: `value` is unused.
  source?: PropSource;
}

export type SlotMode = 'field' | 'literal';

// A literal value as the panel edits it.
export type LiteralEditorValue = string | number | boolean | null;

export interface SlotBinding {
  mode: SlotMode;
  // Whether the slot participates in serialization. Required slots are always
  // enabled; optional slots start disabled until revealed by the user.
  enabled: boolean;
  // Field mode: the id of the selected candidate, when the bound source
  // corresponds to one of the slot's candidates.
  candidateId?: string;
  // Field mode: the prop source written verbatim. Preserved even when it does
  // not match any candidate (e.g. the candidate list changed since binding).
  source?: PropSource;
  // Literal mode: the value written into a clone of the slot's static
  // template.
  value?: LiteralEditorValue;
  // Literal mode: the stored value the literal was read from, when the server
  // stores it in another form than the text in `value` (see
  // literalEditorValue). An unedited literal is written back as this value,
  // an edited one into its form.
  originalValue?: unknown;
}

// One part of the combine pill editor's ordered content: a literal text run,
// an inline field reference (pill), or — in a later chain step — the movable
// pill holding the previous step's output.
//
// A pill is stored as one of the inputs `text_1`…`text_10`, and the pattern
// refers to it by that number (`{2}`). `slot` is the number a pill was read
// from: the pill keeps it when the value is written again, so the
// placeholders of a stored pattern do not change when another pill is added
// or removed. A pill inserted in the panel has none yet and gets a free
// number when the value is written (see combinePartsToInputs).
export type CombinePart =
  | { kind: 'text'; text: string }
  | { kind: 'previous'; slot?: number }
  | {
      kind: 'field';
      // Display label for the pill (short field name).
      label: string;
      // The prop source written verbatim for this field.
      source: PropSource;
      // The matching candidate id, when the source corresponds to one of the
      // slot's candidates.
      candidateId?: string;
      slot?: number;
    };

// One step of the transform chain as edited in the panel.
export interface AdapterStep {
  label: string;
  adapter: AdapterDefinition;
  bindings: Record<string, SlotBinding>;
  // Only the combine adapter uses this: the ordered text/field parts edited in
  // the pill editor. When present it is the source of truth for the step's
  // serialization (its `bindings` are unused).
  parts?: CombinePart[];
  // Only the mapping adapter uses this: the case/output rows edited in the
  // rows editor. They are the source of truth for the step's `case_N` and
  // `output_N` inputs (the `bindings` of those inputs are unused).
  rows?: MappingRow[];
}

const ADAPTER_SOURCE_TYPE_PREFIX = 'adapter:';

// combine exposes text_1…text_10, and each holds one pill: a combined value
// can hold at most 10 different pills. Text runs are not counted: they are
// all stored in the pattern.
export const COMBINE_MAX_PARTS = 10;

const COMBINE_TEXT_SLOT_PATTERN = /^text_\d+$/;

// mapping exposes case_1/output_1…case_20/output_20, so a mapping can hold at
// most 20 rows.
export const MAPPING_MAX_ROWS = 20;

const MAPPING_PAIR_SLOT_PATTERN = /^(?:case|output)_\d+$/;

// The slots that the server describes once for input slots that repeat: the
// slots of each repetition, named by counting up the number their names end
// in. A slot whose name has no number cannot repeat: it is listed once.
const expandRepeatedInputSlots = (
  item: PooledAdapterInputSlot | PooledRepeatedInputSlots,
): PooledAdapterInputSlot[] => {
  if (!('repeat' in item)) {
    return [item];
  }
  const slots: PooledAdapterInputSlot[] = [];
  for (let step = 0; step < item.repeat; step++) {
    item.inputs.forEach((slot) => {
      const numbered = /^(.*?)(\d+)$/.exec(slot.name);
      if (numbered) {
        slots.push({
          ...slot,
          name: `${numbered[1]}${Number(numbered[2]) + step}`,
        });
      } else if (step === 0) {
        slots.push(slot);
      }
    });
  }
  return slots;
};

// Expands the suggestions for one prop from the form in which the server
// sends them into the form the editor uses: every input slot of an adapter
// is listed, also the ones the server describes once because they repeat,
// and gets the candidates of the candidate set and the literal template it
// refers to. This is the only place that reads the server's form.
//
// A slot holds every candidate of its candidate set, also when it only offers
// the ones that are never empty (`requiredCandidatesOnly`): which of them it
// offers is decided where the chain is known (see offeredCandidates).
//
// The slots that refer to the same candidate set share one array, and a
// candidate is the same object wherever it is listed. A reference that the
// response does not hold is left out: the slot then offers fewer fields or
// none, or no literal.
export const expandPropSuggestions = (
  suggestions: PropSourceSuggestions | undefined,
  propName: string,
): PropSuggestion[] => {
  if (!suggestions) {
    return [];
  }
  const candidates = new Map<string, SlotCandidate>();
  const candidateOfId = (id: string): SlotCandidate | undefined => {
    if (!candidates.has(id) && suggestions.candidates?.[id]) {
      candidates.set(id, { id, ...suggestions.candidates[id] });
    }
    return candidates.get(id);
  };
  const candidateSets = new Map<string, SlotCandidate[]>();
  const candidatesOfSet = (setId: string | null): SlotCandidate[] => {
    if (setId === null) {
      return [];
    }
    let set = candidateSets.get(setId);
    if (!set) {
      set = (suggestions.candidateSets?.[setId] ?? [])
        .map(candidateOfId)
        .filter(
          (candidate): candidate is SlotCandidate => candidate !== undefined,
        );
      candidateSets.set(setId, set);
    }
    return set;
  };
  return (suggestions.props?.[propName] ?? []).map((suggestion) => {
    const { adapter, ...rest } = suggestion;
    if (!adapter) {
      return rest as PropSuggestion;
    }
    return {
      ...rest,
      adapter: {
        id: adapter.id,
        inputs: adapter.inputs
          .flatMap(expandRepeatedInputSlots)
          .map((slot): AdapterInputSlot => {
            const template =
              slot.static === null
                ? undefined
                : suggestions.staticTemplates?.[slot.static];
            return {
              ...slot,
              candidates: candidatesOfSet(slot.candidates),
              static: template?.source ?? null,
              staticTextProperty: template?.textProperty ?? null,
            };
          }),
      },
    } as PropSuggestion;
  });
};

export const isAdaptedSource = (
  source: unknown,
): source is AdaptedPropSource => {
  if (!source || typeof source !== 'object') {
    return false;
  }
  const candidate = source as Partial<AdaptedPropSource>;
  return (
    typeof candidate.sourceType === 'string' &&
    candidate.sourceType.startsWith(ADAPTER_SOURCE_TYPE_PREFIX) &&
    typeof candidate.adapterInputs === 'object' &&
    candidate.adapterInputs !== null
  );
};

// Turns an enum value into a display label, e.g. "starts_with" → "Starts
// with". Capitals are kept as they are: a value can be a name ("YouTube").
export const humanizeEnumValue = (value: string): string => {
  const spaced = value.replace(/_+/g, ' ').trim();
  if (spaced === '') {
    return value;
  }
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};

// Turns an input machine name into a display label, e.g. "text_1" → "Text 1"
// and "imageStyle" → "Image style". Only a capital that starts a lowercase
// word is split off, so acronyms stay intact.
export const humanizeInputName = (name: string): string =>
  humanizeEnumValue(
    name.replace(
      /([a-z])([A-Z])(?=[a-z])/g,
      (_, a, b) => `${a} ${b.toLowerCase()}`,
    ),
  );

// The backend suggester joins the segments of a candidate's hierarchical
// label with this exact separator (space, arrow, space), e.g.
// "Image → Alternative text".
// @see \Drupal\canvas\ShapeMatcher\PropSourceSuggester::enrichSuggestion()
export const CANDIDATE_LABEL_SEPARATOR = ' → ';

// One node of the field-candidate menu tree. A node can be a selectable leaf
// (has `candidate`), a submenu (has `children`), or both (a field that is
// itself selectable and also has nested fields beneath it).
export interface CandidateTreeNode {
  label: string;
  candidate?: SlotCandidate;
  children?: CandidateTreeNode[];
}

// Builds a nested menu tree from flat candidates by splitting each candidate's
// label on the path separator. Candidates that share a path prefix merge into
// the same submenus rather than repeating the prefix.
export const buildCandidateTree = (
  candidates: SlotCandidate[],
): CandidateTreeNode[] => {
  const roots: CandidateTreeNode[] = [];
  candidates.forEach((candidate) => {
    const segments = candidate.label.split(CANDIDATE_LABEL_SEPARATOR);
    let level = roots;
    segments.forEach((segment, index) => {
      let node = level.find((existing) => existing.label === segment);
      if (!node) {
        node = { label: segment };
        level.push(node);
      }
      if (index === segments.length - 1) {
        node.candidate = candidate;
      } else {
        if (!node.children) {
          node.children = [];
        }
        level = node.children;
      }
    });
  });
  return roots;
};

// The last path segment of a candidate's label, used as the compact trigger
// text while the full path is shown as the trigger's tooltip.
export const candidateShortLabel = (label: string): string => {
  const segments = label.split(CANDIDATE_LABEL_SEPARATOR);
  return segments[segments.length - 1];
};

// The compact text of the linked-field badge, whose tooltip is the full
// label: the last path segment of the linked field. The label of an adapted
// source starts with its adapter labels, outermost first (e.g.
// "Fallback: Image → Alternative text"); that prefix is kept, so the badge
// still names the transform ("Fallback: Alternative text").
// @see \Drupal\canvas\PropSource\AdaptedPropSource::label()
export const linkedSourceShortLabel = (label: string): string => {
  const segments = label.split(CANDIDATE_LABEL_SEPARATOR);
  if (segments.length === 1) {
    return label;
  }
  const prefixEnd = segments[0].lastIndexOf(': ');
  const prefix = prefixEnd === -1 ? '' : segments[0].slice(0, prefixEnd + 2);
  return prefix + segments[segments.length - 1];
};

// The primary input carries the previous step's output when steps are
// chained: it is the first `required` input in declaration order.
export const getPrimaryInputName = (adapter: AdapterDefinition): string => {
  const required = adapter.inputs.find((input) => input.required);
  return (required ?? adapter.inputs[0])?.name ?? '';
};

// The mapping adapter's `case_N` and `output_N` slots are edited together as
// case/output rows rather than as one row per slot.
export const isMappingPairSlot = (
  adapterId: string,
  slotName: string,
): boolean =>
  adapterId === 'mapping' && MAPPING_PAIR_SLOT_PATTERN.test(slotName);

// Whether a slot can be bound to a literal value. Slots without a static
// template, and slots whose shape is an object or array (a plain text input
// cannot produce those), are field-bound only.
export const supportsLiteralBinding = (slot: AdapterInputSlot): boolean => {
  if (slot.static === null) {
    return false;
  }
  const { schema } = slot;
  if (!schema) {
    // `null` schema means any value is accepted: a text literal works.
    return true;
  }
  if (schema.type === 'object' || schema.type === 'array') {
    return false;
  }
  // A $ref without an explicit primitive type denotes an object-like shape.
  if (schema.$ref !== undefined && schema.type === undefined) {
    return false;
  }
  return true;
};

// Whether the value of a field candidate can be empty. The server says of
// every candidate whether its value is never empty (`required`); a candidate
// it says nothing about counts as one that can be empty.
export const candidateCanBeEmpty = (candidate: SlotCandidate): boolean =>
  candidate.required !== true;

// The never-empty candidates of each candidate list, so that the slots that
// share a list also share its filtered list.
const neverEmptyCandidateLists = new WeakMap<
  SlotCandidate[],
  SlotCandidate[]
>();

// The field candidates that a slot offers. A slot whose empty value would
// leave a required prop without a value (`requiredCandidatesOnly`) only
// offers the candidates that are never empty. It offers all of them when
// `emptyAllowed` is set: the output of its step may be empty, because a later
// step of the chain handles that (see stepMustHaveValue).
export const offeredCandidates = (
  slot: AdapterInputSlot,
  emptyAllowed: boolean = false,
): SlotCandidate[] => {
  if (!slot.requiredCandidatesOnly || emptyAllowed) {
    return slot.candidates;
  }
  let neverEmpty = neverEmptyCandidateLists.get(slot.candidates);
  if (!neverEmpty) {
    neverEmpty = slot.candidates.filter(
      (candidate) => !candidateCanBeEmpty(candidate),
    );
    neverEmptyCandidateLists.set(slot.candidates, neverEmpty);
  }
  return neverEmpty;
};

// Whether a slot lists fields, but offers none of them: it only offers the
// candidates that are never empty, and every field it lists can be empty.
// The server offers an adapter whose primary input is such a slot (Format
// number for a required prop of a bundle whose numbers are all optional): a
// field can be picked once a later step handles an empty value.
export const slotOnlyListsFieldsThatCanBeEmpty = (
  slot: AdapterInputSlot,
  emptyAllowed: boolean = false,
): boolean =>
  slot.candidates.length > 0 &&
  offeredCandidates(slot, emptyAllowed).length === 0;

// Whether a slot can be populated in the panel at all: by a field or a
// literal. A slot that only offers candidates that are never empty counts by
// those: the transform must be configurable as the only step.
export const isSlotBindable = (slot: AdapterInputSlot): boolean =>
  offeredCandidates(slot).length > 0 || supportsLiteralBinding(slot);

// Whether an input holds what a condition tests its primary input against:
// the `comparison` of Equals and of Compare numbers, the `needle` of
// Contains. The suggestions do not say this, so it is read from the slots:
// the adapter selects between outputs (it has inputs that mirror the prop),
// and the input is required without being the primary input or an output.
// Such a value is typed far more often than it is read from a field.
export const isConditionOperandSlot = (
  adapter: AdapterDefinition,
  slot: AdapterInputSlot,
): boolean =>
  slot.required &&
  !slot.mirrorsOutput &&
  slot.name !== getPrimaryInputName(adapter) &&
  adapter.inputs.some((input) => input.mirrorsOutput);

// Whether a transform can be completed in the panel. The suggester offers
// every adapter whose output shape matches the prop, but some cannot be
// configured here: a required slot without fields or a literal editor (e.g.
// Equals' `then` for a video prop), or a Mapping whose outputs — typed as
// text in the rows editor — cannot be values of the prop (object and array
// shapes).
export const isAdapterConfigurable = (adapter: AdapterDefinition): boolean =>
  adapter.inputs.every((slot) => !slot.required || isSlotBindable(slot)) &&
  (adapter.id !== 'mapping' ||
    adapter.inputs.every(
      (slot) => !slot.mirrorsOutput || supportsLiteralBinding(slot),
    ));

// The output value type of an adapter, derived from any input that mirrors
// the target prop shape (e.g. mapping's `default`). Falls back to string.
export const getMirroredOutputType = (adapter: AdapterDefinition): string => {
  const mirrored = adapter.inputs.find(
    (input) => input.mirrorsOutput && typeof input.schema?.type === 'string',
  );
  return mirrored?.schema?.type ?? 'string';
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// The server stores a literal in the form of its field type, which is not
// always the text the author typed: the URL of a link prop is stored as
// `{uri: "https://…", options: []}`, the text of an HTML prop as
// `{value: "…", format: "…"}`, and the file of an image URL prop as
// `{target_id: …}`. The literal template of a slot comes with the name of
// the property that holds the typed text: `textProperty` here (see
// AdapterInputSlot.staticTextProperty).
// @see \Drupal\canvas\PropSource\StaticPropSource::getMainPropertyNameOfMultiPropertyValue()
//
// The value of a stored literal as the panel edits it: the value itself when
// it is a scalar, and the typed text of a value that is stored in the form of
// its field type. `undefined` when the panel has no text for the value: it
// must then be kept as it is, and never be shown or written as JSON text.
export const literalEditorValue = (
  textProperty: string | null | undefined,
  value: unknown,
): LiteralEditorValue | undefined => {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== 'object') {
    return value as LiteralEditorValue;
  }
  const text =
    typeof textProperty === 'string' && isPlainObject(value)
      ? value[textProperty]
      : undefined;
  return typeof text === 'string' || typeof text === 'number'
    ? String(text)
    : undefined;
};

// The value to store for a literal that was edited in the panel. A literal
// that was read from a value in the form of its field type is written into
// that form: an unedited one as the stored value itself, an edited one with
// only its text replaced, so the rest of the value (link options, a text
// format) is kept. Any other literal is stored as the edited value: the
// server gives a typed text the form of its field type.
export const literalValueToStore = (
  textProperty: string | null | undefined,
  value: unknown,
  originalValue: unknown,
): unknown => {
  if (
    typeof textProperty !== 'string' ||
    !isPlainObject(originalValue) ||
    literalEditorValue(textProperty, originalValue) === undefined
  ) {
    return value;
  }
  return String(originalValue[textProperty]) === String(value)
    ? originalValue
    : { ...originalValue, [textProperty]: value };
};

// The text form of a mapping output, used both to populate the rows editor
// and to detect whether a row has been edited.
const outputToString = (value: LiteralEditorValue | undefined): string =>
  value === null || value === undefined ? '' : String(value);

const coerceByType = (value: string, type: string): unknown => {
  switch (type) {
    case 'integer': {
      const parsed = parseInt(value, 10);
      return Number.isNaN(parsed) ? value : parsed;
    }
    case 'number': {
      const parsed = parseFloat(value);
      return Number.isNaN(parsed) ? value : parsed;
    }
    case 'boolean':
      return value === 'true' ? true : value === 'false' ? false : value;
    default:
      return value;
  }
};

// The slots that every row of a mapping is written from: all `case_N` slots
// are alike, and so are all `output_N` slots (they mirror the target prop).
export const mappingPairSlots = (
  adapter: AdapterDefinition,
): { caseSlot?: AdapterInputSlot; outputSlot?: AdapterInputSlot } => ({
  caseSlot: adapter.inputs.find((slot) => /^case_\d+$/.test(slot.name)),
  outputSlot: adapter.inputs.find((slot) => /^output_\d+$/.test(slot.name)),
});

// The number for a new mapping row: the one after the highest number in use,
// so a new row is also the last one when the rows are read back in the order
// of their numbers. Only when that is past the last pair, the lowest free
// number. The rows that exist are never renumbered. `null` when every pair is
// in use.
export const nextMappingRowSlot = (rows: MappingRow[]): number | null => {
  const used = new Set(rows.map((row) => row.slot));
  const highest = Math.max(0, ...used);
  if (highest < MAPPING_MAX_ROWS) {
    return highest + 1;
  }
  for (let slot = 1; slot <= MAPPING_MAX_ROWS; slot++) {
    if (!used.has(slot)) {
      return slot;
    }
  }
  return null;
};

// The numbers of the rows whose case repeats the case of an earlier row. The
// server uses the first matching case, so such a row would never apply.
export const mappingDuplicateRowSlots = (rows: MappingRow[]): Set<number> => {
  const seen = new Set<string>();
  const duplicates = new Set<number>();
  rows.forEach((row) => {
    if (row.key === '') {
      return;
    }
    if (seen.has(row.key)) {
      duplicates.add(row.slot);
    }
    seen.add(row.key);
  });
  return duplicates;
};

// The prop source of one mapping row's output, or null when the row has none
// yet. An unedited row keeps its original stored value; an edited or new row
// is typed by the output slot, which mirrors the target prop, and an edited
// one is written into the form of its stored value (see
// literalValueToStore). Only a text prop without a list of allowed values
// accepts an empty output: the case then maps to an empty text.
export const serializeMappingRowOutput = (
  row: MappingRow,
  outputSlot: AdapterInputSlot | undefined,
): PropSource | null => {
  if (row.source !== undefined) {
    return row.source;
  }
  if (
    !outputSlot ||
    outputSlot.static === null ||
    !supportsLiteralBinding(outputSlot)
  ) {
    return null;
  }
  const textProperty = outputSlot.staticTextProperty;
  if (
    row.originalValue !== undefined &&
    outputToString(literalEditorValue(textProperty, row.originalValue)) ===
      row.value
  ) {
    return { ...outputSlot.static, value: row.originalValue };
  }
  const type = outputSlot.schema?.type ?? 'string';
  if (row.value === '' && (type !== 'string' || outputSlot.schema?.enum)) {
    return null;
  }
  return {
    ...outputSlot.static,
    value: literalValueToStore(
      textProperty,
      coerceByType(row.value, type),
      row.originalValue,
    ),
  };
};

// The rows that are written: a row without a case text is not.
const populatedMappingRows = (rows: MappingRow[]): MappingRow[] =>
  rows.filter((row) => row.key !== '');

// Whether a row holds an output.
const mappingRowHasOutput = (row: MappingRow): boolean =>
  row.value !== '' || row.source !== undefined;

// The numbers of the rows that hold an output without a case. Such a row is
// not written, so its output would be lost without a word. A row loses its
// case when another field is picked to compare, and the case is none of the
// values of that field (see bindSlotToCandidate).
export const mappingRowSlotsWithoutCase = (rows: MappingRow[]): Set<number> =>
  new Set(
    rows
      .filter((row) => row.key === '' && mappingRowHasOutput(row))
      .map((row) => row.slot),
  );

// Whether the rows of a mapping step can be written: at least one case, an
// output for every case, a case for every output, and no case listed twice.
export const mappingRowsComplete = (step: AdapterStep): boolean => {
  const rows = populatedMappingRows(step.rows ?? []);
  const { caseSlot, outputSlot } = mappingPairSlots(step.adapter);
  return (
    rows.length > 0 &&
    !!caseSlot?.static &&
    mappingRowSlotsWithoutCase(step.rows ?? []).size === 0 &&
    mappingDuplicateRowSlots(rows).size === 0 &&
    rows.every((row) => serializeMappingRowOutput(row, outputSlot) !== null)
  );
};

// Reconstructs the rows of the rows editor from a stored mapping source, in
// the order of the pair numbers: the order in which the server tests the
// cases. A row keeps the number of its pair. An output is editable when it is
// a literal of the output slot whose value the editor has a text for (see
// literalEditorValue); any other output is kept as it is.
export const mappingSourceToRows = (
  source: AdaptedPropSource,
  adapter: AdapterDefinition,
): MappingRow[] => {
  const { caseSlot, outputSlot } = mappingPairSlots(adapter);
  const rows: MappingRow[] = [];
  for (let slot = 1; slot <= MAPPING_MAX_ROWS; slot++) {
    const caseInput = source.adapterInputs?.[`case_${slot}`];
    const outputInput = source.adapterInputs?.[`output_${slot}`];
    if (caseInput === undefined) {
      continue;
    }
    const row: MappingRow = {
      slot,
      key: outputToString(
        literalEditorValue(caseSlot?.staticTextProperty, caseInput.value),
      ),
      value: '',
    };
    const expression =
      outputInput && 'expression' in outputInput
        ? outputInput.expression
        : undefined;
    const text =
      outputInput !== undefined &&
      outputSlot?.static &&
      supportsLiteralBinding(outputSlot) &&
      outputInput.sourceType === outputSlot.static.sourceType &&
      expression === outputSlot.static.expression
        ? literalEditorValue(outputSlot.staticTextProperty, outputInput.value)
        : undefined;
    if (outputInput !== undefined && text !== undefined) {
      // A literal written from the output slot's own static template.
      row.value = outputToString(text);
      row.originalValue = outputInput.value ?? null;
    } else if (outputInput !== undefined) {
      row.source = outputInput;
    }
    rows.push(row);
  }
  return rows.length > 0 ? rows : [{ slot: 1, key: '', value: '' }];
};

// The binding a slot of a new step starts with. A slot that accepts a
// literal opens on the literal editor when it is a boolean, when it offers no
// field (a setting, such as an operator or a date format), and when it holds
// what a condition tests against (see isConditionOperandSlot). Every other
// slot opens on the field picker. So does the primary input when every field
// it lists can be empty (see offeredCandidates): it holds the data that the
// step transforms, and the picker says how such a field can be picked (see
// slotOnlyListsFieldsThatCanBeEmpty).
export const defaultBindingForSlot = (
  adapter: AdapterDefinition,
  slot: AdapterInputSlot,
): SlotBinding => {
  const binding: SlotBinding = { mode: 'field', enabled: slot.required };
  if (supportsLiteralBinding(slot)) {
    const offersNoField =
      slot.name === getPrimaryInputName(adapter)
        ? slot.candidates.length === 0
        : offeredCandidates(slot).length === 0;
    if (slot.schema?.type === 'boolean') {
      binding.mode = 'literal';
      binding.value = false;
    } else if (offersNoField || isConditionOperandSlot(adapter, slot)) {
      binding.mode = 'literal';
    }
  }
  return binding;
};

export const createStep = (suggestion: AdapterSuggestion): AdapterStep => {
  const step: AdapterStep = {
    label: suggestion.label,
    adapter: suggestion.adapter,
    bindings: Object.fromEntries(
      suggestion.adapter.inputs.map((slot) => [
        slot.name,
        defaultBindingForSlot(suggestion.adapter, slot),
      ]),
    ),
  };
  // The combine adapter is edited as a pill editor rather than per-slot rows;
  // it starts with a single empty text run to type into.
  if (suggestion.adapter.id === 'combine') {
    step.parts = [{ kind: 'text', text: '' }];
  }
  // The mapping adapter's pairs are edited as rows; it starts with one empty
  // row.
  if (suggestion.adapter.id === 'mapping') {
    step.rows = [{ slot: 1, key: '', value: '' }];
  }
  return step;
};

// Restores the combine `previous`-pill invariants after a structural chain
// change (step added, removed, or reordered): a combine step that became the
// first step loses its `previous` pill, and one that became a later step
// gains a leading one. Part edits within a step are NOT normalized — the
// author may remove the pill to reposition it, and Apply stays disabled
// until it is re-inserted (see isStepComplete).
export const normalizeChainSteps = (steps: AdapterStep[]): AdapterStep[] =>
  steps.map((step, index) => {
    if (step.adapter.id !== 'combine') {
      return step;
    }
    const parts = step.parts ?? [{ kind: 'text', text: '' }];
    const hasPrevious = parts.some((part) => part.kind === 'previous');
    if (index === 0 && hasPrevious) {
      const stripped = parts.filter((part) => part.kind !== 'previous');
      return {
        ...step,
        parts: stripped.length > 0 ? stripped : [{ kind: 'text', text: '' }],
      };
    }
    if (index > 0 && !hasPrevious) {
      return { ...step, parts: [{ kind: 'previous' }, ...parts] };
    }
    return step;
  });

// The static template shared by combine's text_1…text_10 inputs, used to write
// literal text runs.
const combineTextStatic = (
  slots: AdapterInputSlot[],
): StaticSlotTemplate | null =>
  slots.find((slot) => COMBINE_TEXT_SLOT_PATTERN.test(slot.name))?.static ??
  null;

// The static template of combine's `pattern` input. It is the same plain text
// template as that of the text inputs.
const combinePatternStatic = (
  slots: AdapterInputSlot[],
): StaticSlotTemplate | null =>
  slots.find((slot) => slot.name === 'pattern')?.static ??
  combineTextStatic(slots);

const isStaticSource = (source: PropSource | undefined): boolean =>
  typeof source?.sourceType === 'string' &&
  source.sourceType.startsWith('static:');

// Merges consecutive text parts, so a removed pill does not leave two adjacent
// editable runs.
export const mergeAdjacentText = (parts: CombinePart[]): CombinePart[] =>
  parts.reduce<CombinePart[]>((acc, part) => {
    const last = acc[acc.length - 1];
    if (part.kind === 'text' && last && last.kind === 'text') {
      acc[acc.length - 1] = { kind: 'text', text: last.text + part.text };
    } else {
      acc.push(part);
    }
    return acc;
  }, []);

// Writes literal text into a combine pattern: a brace is doubled, because a
// single one starts or ends a placeholder.
// @see \Drupal\canvas\Plugin\Adapter\CombineAdapter::parsePattern()
export const escapeCombinePatternText = (text: string): string =>
  text.replace(/[{}]/g, '$&$&');

// Splits a combine pattern into its literal text (strings) and the numbers of
// its placeholders `{1}`…`{10}`, in the order of the pattern. `{{` and `}}`
// are literal braces. The pattern is read from left to right, exactly like
// the server does. The server rejects a single brace that is not part of a
// placeholder, so a stored pattern has none; here it is kept as text.
// @see \Drupal\canvas\Plugin\Adapter\CombineAdapter::parsePattern()
export const parseCombinePattern = (
  pattern: string,
): Array<string | number> => {
  const segments: Array<string | number> = [];
  let text = '';
  (pattern.match(/\{\{|\}\}|\{(?:10|[1-9])\}|[{}]|[^{}]+/g) ?? []).forEach(
    (token) => {
      if (token.length > 2 && token.startsWith('{') && token.endsWith('}')) {
        if (text !== '') {
          segments.push(text);
          text = '';
        }
        segments.push(Number(token.slice(1, -1)));
        return;
      }
      text += token === '{{' ? '{' : token === '}}' ? '}' : token;
    },
  );
  if (text !== '') {
    segments.push(text);
  }
  return segments;
};

// The ids of the field candidates whose value can be empty while the composed
// value must not be: the server says of every candidate whether it is never
// empty, and marks `text_1` as an input that only offers such candidates
// when the targeted prop is required. For an optional prop there are none:
// its value may be empty.
// @see \Drupal\canvas\ShapeMatcher\PropSourceSuggester::buildAdapterSuggestions()
const combineOptionalCandidateIds = (
  slots: AdapterInputSlot[],
): Set<string> => {
  if (!slots.find((slot) => slot.name === 'text_1')?.requiredCandidatesOnly) {
    return new Set();
  }
  return new Set(
    combineTextCandidates(slots)
      .filter(candidateCanBeEmpty)
      .map((candidate) => candidate.id),
  );
};

// Whether a pill always has a value. Every pill counts as never empty (a
// later chain step always holds the previous step's output), except a field
// whose value can be empty (see combineOptionalCandidateIds).
const isNeverEmptyPill = (
  part: CombinePart,
  optionalIds: Set<string>,
): boolean =>
  part.kind !== 'field' ||
  part.candidateId === undefined ||
  !optionalIds.has(part.candidateId);

// One pill source of a combine step, as it is written to a `text_N` input.
// Pills that hold the same source share one input.
interface CombinePillInput {
  source: PropSource;
  neverEmpty: boolean;
  // The number N of the input: first the number the pill was read from.
  slot?: number;
}

// Maps the ordered pill-editor parts to combine's inputs: one `pattern` that
// holds the text runs (braces doubled) with a placeholder `{N}` at the
// position of every pill, and the pill sources as `text_N`. The inputs are
// written in the order in which the pills first appear, after the pattern.
//
// The number of a pill is not its position:
// - A pill read from a stored source keeps its number (`CombinePart.slot`).
// - `text_1` is the required input, which the server evaluates as required
//   when the targeted prop is required. So when the pill of `text_1` is
//   missing or is an optional field, the first pill that is never empty
//   (else the first pill) takes number 1, and trades its own number for it.
// - Every other pill gets the lowest free number, in order of appearance.
//
// When `previousSource` is provided (combine used as a later step in a
// chain), it is the source of the `previous` part — the author decides where
// the previous step's output lands. A missing `previous` part falls back to
// the leading position so the chain link is never dropped. Pills beyond the
// 10 available inputs are not written (see isStepComplete).
//
// Text without any pill has no input to refer to, while `text_1` is required:
// it is written as the literal value of `text_1`, with the pattern `{1}`.
export const combinePartsToInputs = (
  parts: CombinePart[],
  slots: AdapterInputSlot[],
  previousSource?: PropSource,
): Record<string, PropSource> => {
  const textStatic = combineTextStatic(slots);
  const patternStatic = combinePatternStatic(slots);
  if (patternStatic === null) {
    return {};
  }
  const optionalIds = combineOptionalCandidateIds(slots);
  const pills = new Map<string, CombinePillInput>();
  // The pattern in the making: text, and the pills by the key of their source.
  const sequence: Array<{ text: string } | { pill: string }> = [];
  const addPill = (part: CombinePart, source: PropSource) => {
    const key = JSON.stringify(source);
    const slot = 'slot' in part ? part.slot : undefined;
    const pill = pills.get(key);
    if (!pill) {
      pills.set(key, {
        source,
        neverEmpty: isNeverEmptyPill(part, optionalIds),
        slot,
      });
    } else {
      pill.slot ??= slot;
    }
    sequence.push({ pill: key });
  };
  if (previousSource && !parts.some((part) => part.kind === 'previous')) {
    addPill({ kind: 'previous' }, previousSource);
  }
  parts.forEach((part) => {
    if (part.kind === 'text') {
      sequence.push({ text: part.text });
    } else if (part.kind === 'field') {
      addPill(part, part.source);
    } else if (previousSource) {
      addPill(part, previousSource);
    }
  });

  const text = sequence
    .map((item) => ('text' in item ? item.text : ''))
    .join('');
  if (pills.size === 0) {
    if (text === '' || textStatic === null) {
      return {};
    }
    return {
      pattern: { ...patternStatic, value: '{1}' },
      text_1: { ...textStatic, value: text },
    };
  }

  // Number the pills.
  const ordered = [...pills.values()].slice(0, COMBINE_MAX_PARTS);
  const taken = new Map<number, CombinePillInput>();
  ordered.forEach((pill) => {
    if (
      pill.slot !== undefined &&
      Number.isInteger(pill.slot) &&
      pill.slot >= 1 &&
      pill.slot <= COMBINE_MAX_PARTS &&
      !taken.has(pill.slot)
    ) {
      taken.set(pill.slot, pill);
    } else {
      pill.slot = undefined;
    }
  });
  const first = taken.get(1);
  if (!first?.neverEmpty) {
    const anchor =
      ordered.find((pill) => pill.neverEmpty) ??
      (first ? undefined : ordered[0]);
    if (anchor && anchor !== first) {
      const freed = anchor.slot;
      if (freed !== undefined) {
        taken.delete(freed);
      }
      anchor.slot = 1;
      taken.set(1, anchor);
      if (first) {
        first.slot = freed;
        if (freed !== undefined) {
          taken.set(freed, first);
        }
      }
    }
  }
  let free = 1;
  ordered.forEach((pill) => {
    if (pill.slot === undefined) {
      while (taken.has(free)) {
        free++;
      }
      pill.slot = free;
      taken.set(free, pill);
    }
  });

  const written = new Set(ordered);
  const pattern = sequence
    .map((item) => {
      if ('text' in item) {
        return escapeCombinePatternText(item.text);
      }
      const pill = pills.get(item.pill);
      return pill && written.has(pill) ? `{${pill.slot}}` : '';
    })
    .join('');
  const inputs: Record<string, PropSource> = {
    pattern: { ...patternStatic, value: pattern },
  };
  ordered.forEach((pill) => {
    inputs[`text_${pill.slot}`] = pill.source;
  });
  return inputs;
};

// The union of field candidates across all text slots, deduplicated by id.
// The pill editor offers, and resolves labels against, all of them: also the
// fields that can be empty, which `text_1` does not offer when the targeted
// prop is required. Which pill is stored as `text_1` is decided when the
// parts are written (see combinePartsToInputs).
export const combineTextCandidates = (
  slots: AdapterInputSlot[],
): SlotCandidate[] => {
  const byId = new Map<string, SlotCandidate>();
  slots
    .filter((slot) => COMBINE_TEXT_SLOT_PATTERN.test(slot.name))
    .flatMap((slot) => slot.candidates)
    .forEach((candidate) => {
      if (!byId.has(candidate.id)) {
        byId.set(candidate.id, candidate);
      }
    });
  return [...byId.values()];
};

// The name of the text input holding the previous step's output in a stored
// combine source: the first one holding a nested adapter source. NULL when
// none does (combine as the first step of a chain).
export const combineChainInputName = (
  source: AdaptedPropSource,
): string | null => {
  for (let index = 1; index <= COMBINE_MAX_PARTS; index++) {
    if (isAdaptedSource(source.adapterInputs?.[`text_${index}`])) {
      return `text_${index}`;
    }
  }
  return null;
};

// Whether the pill editor can show a stored combine source. It cannot when
// the pattern or the separator is not a literal (the server rejects such a
// pattern; a separator from a field can only be written outside the editor):
// the text between the parts is then not known.
export const isCombineSourceEditable = (source: AdaptedPropSource): boolean =>
  (['pattern', 'separator'] as const).every((name) => {
    const input = source.adapterInputs?.[name];
    return input === undefined || isStaticSource(input);
  });

// Reconstructs the ordered pill-editor parts from a stored combine source.
//
// With a pattern: the text of the pattern becomes text runs, and each
// placeholder `{N}` the pill of `text_N`, which keeps its number N. A literal
// in `text_N` is text too: it joins the text runs around it.
//
// Without a pattern (a source written outside the editor): text_1…text_10 are
// read in order, the same way, and the separator (a single space when the
// source has none) becomes literal text between them. Empty literals are left
// out, as the server skips them along with their separator. The pills get no
// number: writing the parts stores them as a pattern, numbered anew. That
// pattern cannot leave out the separator next to an empty field, which the
// stored source did.
//
// The label of a field pill is resolved from the text slots' combined
// candidates, falling back to a generic label while preserving the source.
// When `chainInputName` is given (combine used as a later chain step), that
// input holds the previous step's output and becomes the movable `previous`
// part.
export const combineSourceToParts = (
  source: AdaptedPropSource,
  slots: AdapterInputSlot[],
  chainInputName: string | null = null,
): CombinePart[] => {
  const candidates = combineTextCandidates(slots);
  const partOfInput = (
    index: number,
    slot: number | undefined,
  ): CombinePart | null => {
    const inputName = `text_${index}`;
    const input = source.adapterInputs?.[inputName];
    if (input === undefined) {
      return null;
    }
    if (inputName === chainInputName) {
      return { kind: 'previous', slot };
    }
    if (isStaticSource(input)) {
      return { kind: 'text', text: String(input.value ?? '') };
    }
    const inputJson = JSON.stringify(input);
    const candidate = candidates.find(
      (item) => JSON.stringify(item.source) === inputJson,
    );
    return {
      kind: 'field',
      label: candidate ? candidateShortLabel(candidate.label) : 'Field',
      source: input,
      candidateId: candidate?.id,
      slot,
    };
  };
  const withoutEmptyText = (parts: CombinePart[]): CombinePart[] =>
    mergeAdjacentText(parts).filter(
      (part) => part.kind !== 'text' || part.text !== '',
    );

  const pattern = source.adapterInputs?.pattern;
  if (pattern !== undefined) {
    const parts: CombinePart[] = [];
    parseCombinePattern(String(pattern.value ?? '')).forEach((segment) => {
      const part =
        typeof segment === 'string'
          ? ({ kind: 'text', text: segment } as const)
          : partOfInput(segment, segment);
      if (part !== null) {
        parts.push(part);
      }
    });
    return withoutEmptyText(parts);
  }

  const separator = source.adapterInputs?.separator;
  const separatorText =
    separator === undefined ? ' ' : String(separator.value ?? '');
  const parts: CombinePart[] = [];
  for (let index = 1; index <= COMBINE_MAX_PARTS; index++) {
    const part = partOfInput(index, undefined);
    if (part === null || (part.kind === 'text' && part.text === '')) {
      continue;
    }
    if (parts.length > 0) {
      parts.push({ kind: 'text', text: separatorText });
    }
    parts.push(part);
  }
  return withoutEmptyText(parts);
};

// The curated set of adapters offered inline as transform-enabled field
// suggestions (each bridges an otherwise-incompatible field to the prop:
// `fallback` lets an optional field satisfy a required prop, `format_date`
// lets a datetime field satisfy a text prop). Kept small on purpose so the
// linker dropdown is not flooded with every adapter.
export const BRIDGING_ADAPTER_IDS = ['fallback', 'format_date'];

// The fields that a bridging adapter is offered for inline: the candidates of
// its primary input. Fallback only bridges a field whose value can be empty:
// a field that is never empty has no use for a default.
export const bridgingFieldCandidates = (
  suggestion: AdapterSuggestion,
): SlotCandidate[] => {
  const primary = getPrimaryInputName(suggestion.adapter);
  const slot = suggestion.adapter.inputs.find(
    (input) => input.name === primary,
  );
  const candidates = slot ? offeredCandidates(slot) : [];
  return suggestion.adapter.id === 'fallback'
    ? candidates.filter(candidateCanBeEmpty)
    : candidates;
};

// Builds a single-step chain for an adapter with its primary input (the first
// required input) pre-bound to the chosen field candidate, all other inputs
// at their defaults. Used by the inline bridging field suggestions: the user
// picks a field, and the panel opens to collect only the adapter's remaining
// required inputs (e.g. fallback's `default`, format_date's `format`).
export const createStepWithPrimaryField = (
  suggestion: AdapterSuggestion,
  candidate: SlotCandidate,
): AdapterStep => {
  const step = createStep(suggestion);
  const primary = getPrimaryInputName(suggestion.adapter);
  if (primary) {
    step.bindings[primary] = {
      mode: 'field',
      enabled: true,
      candidateId: candidate.id,
      source: candidate.source,
    };
  }
  return step;
};

// One of the values that a compared value can be picked from.
export interface ValueChoice {
  // The text that is stored.
  value: string;
  // What the author sees.
  label: string;
}

// A checkbox field is compared with these texts: Equals and Mapping both
// match `true` with a checked and `false` with an unchecked field.
// @see \Drupal\canvas\Plugin\Adapter\EqualsAdapter::valuesAreEqual()
// @see \Drupal\canvas\Plugin\Adapter\MappingAdapter::adapt()
const BOOLEAN_VALUE_CHOICES: ValueChoice[] = [
  { value: 'true', label: 'Yes' },
  { value: 'false', label: 'No' },
];

// The values that a field candidate can evaluate to, when they are known:
// Yes and No for a checkbox field, and the options of a list field (its
// labels, or its stored keys, each shown by the label of its option). `null`
// for any other field: its value is free text.
export const candidateValueChoices = (
  candidate: SlotCandidate | undefined,
): ValueChoice[] | null => {
  if (!candidate) {
    return null;
  }
  // A choice needs a value: an empty one cannot be picked.
  const options = (candidate.options ?? []).filter(
    (option) => option.value !== '',
  );
  if (options.length > 0) {
    return options;
  }
  return candidate.schema?.type === 'boolean' ? BOOLEAN_VALUE_CHOICES : null;
};

// The field candidate that a step compares: the one its primary input is
// bound to. None in a later chain step, whose primary input holds the output
// of the previous step, and none for a bound source that is not one of the
// candidates (it is shown as "Currently bound value").
export const comparedCandidate = (
  step: AdapterStep,
  stepIndex: number,
): SlotCandidate | undefined => {
  if (stepIndex > 0) {
    return undefined;
  }
  const primary = getPrimaryInputName(step.adapter);
  const binding = step.bindings[primary];
  if (
    !binding ||
    binding.mode !== 'field' ||
    binding.candidateId === undefined
  ) {
    return undefined;
  }
  return step.adapter.inputs
    .find((slot) => slot.name === primary)
    ?.candidates.find((candidate) => candidate.id === binding.candidateId);
};

// The values to pick what a step compares its field with from (see
// candidateValueChoices), or `null` when that is free text. They apply to the
// case texts of a Mapping and to the slots for which
// isComparedValueSlot() holds.
export const comparedValueChoices = (
  step: AdapterStep,
  stepIndex: number,
): ValueChoice[] | null =>
  candidateValueChoices(comparedCandidate(step, stepIndex));

// Whether an input holds a value that the primary input must equal: the
// `comparison` of Equals. It is what a condition tests against (see
// isConditionOperandSlot), and like the primary input it accepts any value.
// The operand of another kind of test is not such a value: the `needle` of
// Contains is a part of a text, the `comparison` of Compare numbers a
// number.
export const isComparedValueSlot = (
  adapter: AdapterDefinition,
  slot: AdapterInputSlot,
): boolean => slot.schema === null && isConditionOperandSlot(adapter, slot);

// Whether a compared value is edited as one of the choices. A stored text
// that is none of them is not: Equals also matches a checkbox with `1` or
// `TRUE`, and an option of a list field can have been removed. Such a text
// stays a text field, so it is not rewritten. Clearing it brings the choices
// back.
export const isValueAmongChoices = (
  choices: ValueChoice[],
  value: unknown,
): boolean =>
  value === undefined ||
  value === null ||
  value === '' ||
  choices.some((choice) => choice.value === value);

// The texts that Equals and Mapping match a checkbox field with, next to
// the ones the panel stores (see BOOLEAN_VALUE_CHOICES).
// @see \Drupal\canvas\Plugin\Adapter\EqualsAdapter::valuesAreEqual()
const BOOLEAN_VALUE_SYNONYMS: Record<string, string> = {
  '1': 'true',
  true: 'true',
  '0': 'false',
  false: 'false',
};

// The value among `choices` that a compared value stands for, after another
// field was picked to compare. `undefined` when there is none: the author
// then picks one.
// - A value that is one of the choices stays.
// - A value is carried over by the label that the author saw for it: the
//   label of its choice for the field that was compared before, else the
//   text itself. `Availability` and `Availability (key)` share the labels
//   of their options, so `Sold out` becomes `sold_out` and the other way
//   round. A label that several choices share stands for none of them.
// - For a checkbox field, the other texts that the adapters match it with
//   are carried over too: `1` is Yes, `0` is No.
const alignValueWithChoices = (
  value: string,
  previousChoices: ValueChoice[] | null,
  choices: ValueChoice[],
): string | undefined => {
  if (choices.some((choice) => choice.value === value)) {
    return value;
  }
  if (choices === BOOLEAN_VALUE_CHOICES) {
    const synonym = BOOLEAN_VALUE_SYNONYMS[value.toLowerCase()];
    if (synonym !== undefined) {
      return synonym;
    }
  }
  const label =
    previousChoices?.find((choice) => choice.value === value)?.label ?? value;
  const matches = choices.filter((choice) => choice.label === label);
  return matches.length === 1 ? matches[0].value : undefined;
};

// Binds an input slot of a step to a field candidate.
//
// Picking the field that the step compares (see comparedCandidate) also
// aligns what it is compared with, when the values of that field are known
// (see comparedValueChoices). A text that fits no value of the field would
// never match, and nothing would say so.
// - A typed compared value (see isComparedValueSlot) is carried over to the
//   value of the field that it stands for (see alignValueWithChoices). One
//   that stands for none is replaced: by `true` for a checkbox field, and by
//   no value for a list field, so the author picks one.
// - The cases of a Mapping are carried over the same way. A case that stands
//   for no value of the field is cleared and keeps its output: Apply waits
//   for a case to be picked (see mappingRowSlotsWithoutCase). A row that is
//   left without case and output is dropped.
// - A Mapping without any case gets the two cases of a checkbox field.
export const bindSlotToCandidate = (
  step: AdapterStep,
  stepIndex: number,
  slotName: string,
  candidate: SlotCandidate,
): AdapterStep => {
  const next: AdapterStep = {
    ...step,
    bindings: {
      ...step.bindings,
      [slotName]: {
        ...step.bindings[slotName],
        candidateId: candidate.id,
        source: candidate.source,
      },
    },
  };
  if (stepIndex > 0 || slotName !== getPrimaryInputName(step.adapter)) {
    return next;
  }
  const choices = candidateValueChoices(candidate);
  if (choices === null) {
    return next;
  }
  // The values of the field that was compared until now.
  const previousChoices = comparedValueChoices(step, stepIndex);
  const isBoolean = choices === BOOLEAN_VALUE_CHOICES;
  step.adapter.inputs.forEach((slot) => {
    const binding = next.bindings[slot.name];
    if (
      !isComparedValueSlot(step.adapter, slot) ||
      binding?.mode !== 'literal'
    ) {
      return;
    }
    const value =
      (typeof binding.value === 'string' && binding.value !== ''
        ? alignValueWithChoices(binding.value, previousChoices, choices)
        : undefined) ?? (isBoolean ? 'true' : undefined);
    if (value !== binding.value) {
      next.bindings[slot.name] = {
        ...binding,
        value,
        originalValue: undefined,
      };
    }
  });
  if (next.rows) {
    const rows = next.rows
      .map((row) => {
        const key =
          row.key === ''
            ? ''
            : (alignValueWithChoices(row.key, previousChoices, choices) ?? '');
        return key === row.key ? row : { ...row, key };
      })
      .filter((row) => row.key !== '' || mappingRowHasOutput(row));
    if (rows.length > 0) {
      next.rows = rows;
    } else if (isBoolean) {
      next.rows = choices.map((choice, index) => ({
        slot: index + 1,
        key: choice.value,
        value: '',
      }));
    } else {
      next.rows = [{ slot: 1, key: '', value: '' }];
    }
  }
  return next;
};

// What the panel knows about single inputs of single adapters, and the
// suggestions do not say.
interface InputPanelRule {
  // The input only applies while another input of the step holds one of
  // these literal values. It is required then. Otherwise it is neither shown
  // nor written.
  appliesWhen?: { input: string; values: string[] };
  // The value that the adapter uses for the input when it is not stored,
  // given the literal values of the other inputs. The panel shows such an
  // input with that value selected, in place of a button that reveals it. It
  // is only stored once another value is picked.
  defaultValue?: (
    literalOf: (input: string) => LiteralEditorValue | undefined,
  ) => string;
}

// @see \Drupal\canvas\Plugin\Adapter\DateConditionAdapter
// @see \Drupal\canvas\Plugin\Adapter\FormatNumberAdapter::adapt()
const INPUT_PANEL_RULES: Record<string, Record<string, InputPanelRule>> = {
  date_condition: {
    // The number of days only means something for the two "within"
    // conditions. The adapter counts 1 day when it is not stored: the panel
    // asks for the number instead.
    days: {
      appliesWhen: {
        input: 'condition',
        values: ['within_next', 'within_last'],
      },
    },
  },
  format_number: {
    decimal_separator: { defaultValue: () => 'period' },
    // The adapter never defaults to the same character for both separators.
    thousands_separator: {
      defaultValue: (literalOf) =>
        literalOf('decimal_separator') === 'comma' ? 'period' : 'comma',
    },
  },
};

const inputPanelRule = (
  step: AdapterStep,
  slot: AdapterInputSlot,
): InputPanelRule | undefined =>
  INPUT_PANEL_RULES[step.adapter.id]?.[slot.name];

// The literal value that an input of a step holds in the panel, if any.
const literalValueOfInput = (
  step: AdapterStep,
  inputName: string,
): LiteralEditorValue | undefined => {
  const binding = step.bindings[inputName];
  return binding?.enabled && binding.mode === 'literal'
    ? binding.value
    : undefined;
};

// Whether an input applies to the step as it is configured. One that does
// not is neither shown nor written: the `days` of Compare date with now while
// its condition is not one of the two "within" conditions.
export const isSlotApplicable = (
  step: AdapterStep,
  slot: AdapterInputSlot,
): boolean => {
  const appliesWhen = inputPanelRule(step, slot)?.appliesWhen;
  return (
    !appliesWhen ||
    appliesWhen.values.includes(
      String(literalValueOfInput(step, appliesWhen.input)),
    )
  );
};

// Whether the panel needs a value for an input: an input that the adapter
// requires, and one that only applies to some configurations, when it
// applies.
export const isSlotRequired = (
  step: AdapterStep,
  slot: AdapterInputSlot,
): boolean =>
  slot.required ||
  (inputPanelRule(step, slot)?.appliesWhen !== undefined &&
    isSlotApplicable(step, slot));

// The value that the adapter uses for an optional input that is not stored,
// when the panel knows it: it shows the input with this value selected.
// `undefined` for any other input.
export const slotDefaultValue = (
  step: AdapterStep,
  slot: AdapterInputSlot,
): string | undefined =>
  inputPanelRule(step, slot)?.defaultValue?.((input) =>
    literalValueOfInput(step, input),
  );

// Serializes one configured slot, or null when it is not (completely) bound.
// Optional inputs that are not configured are omitted from the serialized
// source entirely, so the server defaults apply (e.g. format_date's
// granularity defaults to 1).
export const serializeSlot = (
  slot: AdapterInputSlot,
  binding: SlotBinding | undefined,
): PropSource | null => {
  if (!binding || !binding.enabled) {
    return null;
  }
  if (binding.mode === 'field') {
    return binding.source ?? null;
  }
  if (slot.static === null || !supportsLiteralBinding(slot)) {
    return null;
  }
  const { value } = binding;
  if (value === undefined || value === null || value === '') {
    return null;
  }
  return {
    ...slot.static,
    value: literalValueToStore(
      slot.staticTextProperty,
      value,
      binding.originalValue,
    ),
  };
};

// Whether a combine step has content: its composed value is never empty.
// Literal text only decorates the pills: when every pill is empty the value
// is empty too, whatever text surrounds them. So with pills, at least one
// must be never empty; without pills, a non-empty text run is the content.
// Every pill counts as never empty, except a field whose value can be empty
// (see combineOptionalCandidateIds).
// @see \Drupal\canvas\PropSource\AdaptedPropSource::evaluate()
export const combineHasContent = (
  parts: CombinePart[],
  slots: AdapterInputSlot[] = [],
): boolean => {
  const optionalIds = combineOptionalCandidateIds(slots);
  const pills = parts.filter((part) => part.kind !== 'text');
  if (pills.length === 0) {
    return parts.some((part) => part.kind === 'text' && part.text !== '');
  }
  return pills.some((part) => isNeverEmptyPill(part, optionalIds));
};

// The number of `text_N` inputs the parts are written to: one for each
// different pill (a field used twice is stored once), or one for text
// without any pill. Text runs next to pills are stored in the pattern and do
// not count toward the cap.
export const combineInputCount = (parts: CombinePart[]): number => {
  const pills = new Set(
    parts
      .filter((part) => part.kind !== 'text')
      .map((part) =>
        part.kind === 'field' ? JSON.stringify(part.source) : 'previous',
      ),
  );
  if (pills.size > 0) {
    return pills.size;
  }
  return parts.some((part) => part.kind === 'text' && part.text !== '') ? 1 : 0;
};

// Serializes one slot of a step as the panel shows it, or null when it is
// not written: a slot that does not apply to the step as it is configured
// is not, and a slot that the panel requires is written without having been
// revealed first (see isSlotApplicable, isSlotRequired).
export const serializeStepSlot = (
  step: AdapterStep,
  slot: AdapterInputSlot,
): PropSource | null => {
  if (!isSlotApplicable(step, slot)) {
    return null;
  }
  const binding = step.bindings[slot.name];
  return serializeSlot(
    slot,
    binding && isSlotRequired(step, slot)
      ? { ...binding, enabled: true }
      : binding,
  );
};

// The input slot of a step that holds the output of the previous step: the
// primary input, and for Compose text the pill of the previous step, which
// can be stored as `text_1`.
const chainInputSlot = (step: AdapterStep): AdapterInputSlot | undefined => {
  const name =
    step.adapter.id === 'combine'
      ? 'text_1'
      : getPrimaryInputName(step.adapter);
  return step.adapter.inputs.find((slot) => slot.name === name);
};

// Whether the output of a step must never be empty. The output of the last
// step is the value of the prop: the input slots say what a required prop
// needs (`requiredCandidatesOnly`). The output of an earlier step may be
// empty when a later step handles an empty value: when the input that
// receives it, or the same input of a step after that, is not one that only
// offers candidates that are never empty (the `value` of Fallback, of a
// condition, of Mapping). The server evaluates a chain by the same rule.
// @see \Drupal\canvas\PropSource\AdaptedPropSource::evaluate()
export const stepMustHaveValue = (
  steps: AdapterStep[],
  stepIndex: number,
): boolean =>
  steps
    .slice(stepIndex + 1)
    .every((step) => chainInputSlot(step)?.requiredCandidatesOnly === true);

// Whether a slot is bound to a field whose value can be empty while it must
// not be: the slot only offers candidates that are never empty, and the
// output of its step must have a value (see stepMustHaveValue). This happens
// when the step that handled the empty value is removed or moved. A bound
// source that is not one of the candidates is not judged.
export const slotHoldsFieldThatCanBeEmpty = (
  slot: AdapterInputSlot,
  binding: SlotBinding | undefined,
  mustHaveValue: boolean,
): boolean => {
  if (
    !mustHaveValue ||
    !slot.requiredCandidatesOnly ||
    !binding?.enabled ||
    binding.mode !== 'field' ||
    binding.candidateId === undefined
  ) {
    return false;
  }
  const candidate = slot.candidates.find(
    (item) => item.id === binding.candidateId,
  );
  return candidate !== undefined && candidateCanBeEmpty(candidate);
};

export const isStepComplete = (
  step: AdapterStep,
  stepIndex: number,
  // Whether the step's output must never be empty (see stepMustHaveValue):
  // it is the value of the prop, unless a step that follows (e.g. a
  // Fallback) handles an empty value.
  mustHaveValue: boolean = true,
): boolean => {
  if (step.adapter.id === 'combine') {
    // A later chain step must place the previous step's output somewhere
    // (the pill can be moved, but removing it breaks the chain); the first
    // step needs at least one part, which must be one that is never empty
    // when its output must have a value. Pills beyond the available slots
    // would be dropped on serialization — possibly the chain link itself —
    // so exceeding the cap is incomplete too.
    const parts = step.parts ?? [];
    if (combineInputCount(parts) > COMBINE_MAX_PARTS) {
      return false;
    }
    return stepIndex > 0
      ? parts.some((part) => part.kind === 'previous')
      : combineHasContent(parts, mustHaveValue ? step.adapter.inputs : []);
  }
  // No slot of a pair is required by itself: the rows are checked as a whole.
  if (step.adapter.id === 'mapping' && !mappingRowsComplete(step)) {
    return false;
  }
  const primary = getPrimaryInputName(step.adapter);
  return step.adapter.inputs.every((slot) => {
    // The primary input of steps after the first is fed by the previous step.
    if (stepIndex > 0 && slot.name === primary) {
      return true;
    }
    if (!isSlotApplicable(step, slot)) {
      return true;
    }
    if (
      slotHoldsFieldThatCanBeEmpty(
        slot,
        step.bindings[slot.name],
        mustHaveValue,
      )
    ) {
      return false;
    }
    if (!isSlotRequired(step, slot)) {
      return true;
    }
    return serializeStepSlot(step, slot) !== null;
  });
};

export const isChainComplete = (steps: AdapterStep[]): boolean =>
  steps.length > 0 &&
  steps.every((step, index) =>
    isStepComplete(step, index, stepMustHaveValue(steps, index)),
  );

// Serializes the step chain into a nested AdaptedPropSource. Step N's primary
// input holds step N-1's serialized source; the last step is the outermost
// object.
export const stepsToSource = (
  steps: AdapterStep[],
): AdaptedPropSource | null => {
  if (steps.length === 0) {
    return null;
  }
  let current: AdaptedPropSource | null = null;
  steps.forEach((step, index) => {
    const primary = getPrimaryInputName(step.adapter);
    let adapterInputs: Record<string, PropSource>;
    if (step.adapter.id === 'combine') {
      // Combine is serialized from its pill-editor parts. As a later chain
      // step, the previous step's output lands at the `previous` part's
      // position.
      const previousSource = index > 0 ? (current ?? undefined) : undefined;
      adapterInputs = combinePartsToInputs(
        step.parts ?? [],
        step.adapter.inputs,
        previousSource,
      );
    } else {
      adapterInputs = {};
      const { caseSlot, outputSlot } = mappingPairSlots(step.adapter);
      step.adapter.inputs.forEach((slot) => {
        if (index > 0 && slot.name === primary) {
          if (current) {
            adapterInputs[slot.name] = current;
          }
          return;
        }
        if (isMappingPairSlot(step.adapter.id, slot.name)) {
          // Mapping's pairs are serialized from its rows, each to the pair of
          // its own number: the case at its `case_N` slot, directly followed
          // by its output. A row without a case text, or (in an incomplete
          // step) without an output, is not written.
          const row = (step.rows ?? []).find(
            (item) => item.key !== '' && `case_${item.slot}` === slot.name,
          );
          const output = row
            ? serializeMappingRowOutput(row, outputSlot)
            : null;
          if (row && output !== null && caseSlot?.static) {
            adapterInputs[slot.name] = { ...caseSlot.static, value: row.key };
            adapterInputs[`output_${row.slot}`] = output;
          }
          return;
        }
        const serialized = serializeStepSlot(step, slot);
        if (serialized !== null) {
          adapterInputs[slot.name] = serialized;
        }
      });
    }
    current = {
      sourceType: `${ADAPTER_SOURCE_TYPE_PREFIX}${step.adapter.id}`,
      adapterInputs,
    };
  });
  return current;
};

const bindingFromSource = (
  slot: AdapterInputSlot,
  source: PropSource,
): SlotBinding => {
  const sourceJson = JSON.stringify(source);
  const candidate = slot.candidates.find(
    (item) => JSON.stringify(item.source) === sourceJson,
  );
  if (candidate) {
    return {
      mode: 'field',
      enabled: true,
      candidateId: candidate.id,
      source: candidate.source,
    };
  }
  // Only decode a literal when the stored source was written from this
  // slot's own static template: with a template mismatch (e.g. an "any" slot
  // holding a static integer while the template is a string), writing the
  // value back would silently change its type.
  const expression = 'expression' in source ? source.expression : undefined;
  const value =
    slot.static !== null &&
    supportsLiteralBinding(slot) &&
    source.sourceType === slot.static.sourceType &&
    expression === slot.static.expression
      ? literalEditorValue(slot.staticTextProperty, source.value)
      : undefined;
  if (value !== undefined) {
    const binding: SlotBinding = { mode: 'literal', enabled: true, value };
    // A value stored in the form of its field type (e.g. a link) is edited
    // as its text.
    if (isPlainObject(source.value)) {
      binding.originalValue = source.value;
    }
    return binding;
  }
  // A bound source that matches no candidate (e.g. the candidate list changed
  // since it was written), or a literal whose value the panel has no text
  // for: preserved verbatim so applying does not lose it.
  return { mode: 'field', enabled: true, source };
};

// Unwraps an adapter source (chain) back into an ordered step list, innermost
// step first. Unwrapping follows each step's primary input while it holds a
// nested adapter source with a matching suggestion; anything else — including
// an adapter without a matching suggestion, and a combine source the pill
// editor cannot show (see isCombineSourceEditable) — is treated as an opaque
// bound value. Returns null when the source is not an adapter source or when
// the outermost adapter is such a source (it cannot be edited then).
export const sourceToSteps = (
  source: unknown,
  suggestions: AdapterSuggestion[],
): AdapterStep[] | null => {
  if (!isAdaptedSource(source)) {
    return null;
  }

  // Collect chain layers, outermost first.
  const layers: Array<{
    suggestion: AdapterSuggestion;
    source: AdaptedPropSource;
  }> = [];
  let current: unknown = source;
  while (isAdaptedSource(current)) {
    const adapterId = current.sourceType.slice(
      ADAPTER_SOURCE_TYPE_PREFIX.length,
    );
    const suggestion = suggestions.find(
      (item) => item.adapter.id === adapterId,
    );
    if (
      !suggestion ||
      (adapterId === 'combine' && !isCombineSourceEditable(current))
    ) {
      break;
    }
    layers.push({ suggestion, source: current });
    // Combine's chain link is the (movable) text input holding a nested
    // adapter source; every other adapter chains through its primary input.
    current =
      suggestion.adapter.id === 'combine'
        ? current.adapterInputs?.[combineChainInputName(current) ?? '']
        : current.adapterInputs?.[getPrimaryInputName(suggestion.adapter)];
  }
  if (layers.length === 0) {
    return null;
  }

  // The outermost layer is the last step.
  layers.reverse();
  return layers.map(({ suggestion, source: layerSource }, index) => {
    const step = createStep(suggestion);
    // Combine reconstructs its pill-editor parts rather than per-slot
    // bindings. As a later chain step, the input holding the previous step's
    // output becomes the movable `previous` part.
    if (suggestion.adapter.id === 'combine') {
      step.parts = combineSourceToParts(
        layerSource,
        suggestion.adapter.inputs,
        index > 0 ? combineChainInputName(layerSource) : null,
      );
      return step;
    }
    // Mapping reconstructs its rows from the pairs rather than per-slot
    // bindings.
    if (suggestion.adapter.id === 'mapping') {
      step.rows = mappingSourceToRows(layerSource, suggestion.adapter);
    }
    const primary = getPrimaryInputName(suggestion.adapter);
    suggestion.adapter.inputs.forEach((slot) => {
      // Primary inputs of steps after the first hold the previous step's
      // output and are not user-bound.
      if (
        (index > 0 && slot.name === primary) ||
        isMappingPairSlot(suggestion.adapter.id, slot.name)
      ) {
        return;
      }
      const boundSource = layerSource.adapterInputs?.[slot.name];
      if (boundSource !== undefined) {
        step.bindings[slot.name] = bindingFromSource(slot, boundSource);
      }
    });
    return step;
  });
};
