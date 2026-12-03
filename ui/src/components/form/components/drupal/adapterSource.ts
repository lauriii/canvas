import type {
  AdaptedPropSource,
  PropSource,
} from '@/features/layout/layoutModelSlice';

/**
 * Types and pure serialization logic for component prop adapters (no-code
 * value transforms).
 *
 * The adapter configuration panel edits an ordered list of steps. Each step
 * wraps the previous one when serialized: one input of step N holds step
 * N-1's serialized source, and the last step is the outermost object. That
 * input is the chain link of step N. By default it is the primary input (the
 * first `required` input in declaration order); the author can move it to an
 * input that mirrors the output (`then`, `else`, `default`), and the primary
 * input is then bound like any other input.
 *
 * The chain link rule
 * -------------------
 * A stored source is a tree, and it does not say which nested transform of a
 * transform is "the previous step". The editor reads it by one rule, and only
 * writes what that rule reads back the same way, so a transform reopens as it
 * was built:
 *
 * 1. Only some inputs can hold the previous step: the primary input and the
 *    inputs that mirror the output, except the outputs of a Mapping (its rows
 *    hold literals). For Compose text: the text inputs. See chainInputNames().
 * 2. The previous step of a transform is the nested transform in the FIRST of
 *    those inputs that holds one: the primary input before the inputs that
 *    mirror the output, those in the order in which the adapter declares
 *    them, and the text inputs of Compose text in the order of their numbers.
 *    Nothing else is looked at: not the kind of the nested transform, and not
 *    whether the editor can show it. See chainLinkInputName().
 * 3. Every other nested transform of the same transform belongs to that
 *    step. It is never read as a step of the list. The panel keeps it as it
 *    is stored and shows it read-only ("Currently bound value", a pill).
 * 4. The list ends where the previous step is a transform that the panel
 *    cannot show (no suggestion for its adapter, a Compose text without a
 *    literal pattern): that one is kept as it is too.
 *
 * What the editor writes therefore never has a nested transform in an input
 * that the rule reads before the chain link: see chainInputBlockedBy() and,
 * for the numbers of the pills of Compose text, combinePartsToInputs(). Code
 * that lets an author put a second transform into a step must keep to this.
 *
 * A transform in a branch
 * -----------------------
 * A step can hold transforms of its own next to the previous step: one in
 * each branch (`then`, `else`, `default`) that the rule reads after an input
 * that holds a transform. The first transform the rule finds is the previous
 * step, so a transform in a branch is never the first one: see
 * canHoldNestedTransform(). It is a single transform that is edited in place
 * (`SlotBinding.nested`), not a list of steps, and it holds no transform that
 * the panel edits. A stored transform that is nested deeper, or in any other
 * input, is kept as it is stored and shown read-only.
 *
 * A transform pill
 * ----------------
 * A Compose text step has no branch: its text inputs hold pills. Next to the
 * pill of the previous step it can hold transform pills (`CombinePart` of the
 * kind `transform`): each is a single transform that is edited in place, by
 * the rules of a transform in a branch, and its output is placed in the text.
 * The chain link rule reads the nested transform in the text input with the
 * lowest number as the previous step. So only a step that has a previous
 * step holds transform pills, and the pill of the previous step is written
 * with a lower number than every one of them: see combineCanHoldTransformPills()
 * and combinePartsToInputs(). In a first step, and in a Compose text that is
 * itself the transform of a branch or of a pill, a stored transform in a text
 * input is kept as it is stored (a pill named "Field").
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

// How an input slot is populated: by a field, by a literal value, or — a
// branch of a step only, see canHoldNestedTransform — by a transform of its
// own that is edited in place.
export type SlotMode = 'field' | 'literal' | 'transform';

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
  // Transform mode: the transform that populates the slot. It is a single
  // transform, not a chain: it is written and read as a first step, and none
  // of its own slots is in transform mode. Kept, like the field and the
  // value of the other modes, while the slot is in another mode.
  nested?: AdapterStep;
}

// One part of the combine pill editor's ordered content: a literal text run,
// an inline field reference (pill), or — in a later chain step — the movable
// pill holding the previous step's output, and pills that each hold a
// transform of their own (see "A transform pill" in the file header).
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
    }
  | {
      kind: 'transform';
      // The transform whose output is placed in the text. Like the transform
      // in a branch (see SlotBinding.nested) it is a single transform, not a
      // chain: it is written and read as a first step, none of its own slots
      // is in transform mode, and when it is a Compose text it holds no
      // transform pill.
      step: AdapterStep;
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
  // In a step after the first: the name of the input that holds the output of
  // the previous step (the chain link, see "The chain link rule" above).
  // `undefined` is the input that takes it by default (see
  // defaultChainInputName), `null` is no input: the author took the previous
  // step out of its input and has not picked another one yet (see
  // isStepComplete). The binding of that input is kept but unused. The first
  // step and a Compose text step (whose chain link is its `previous` part) do
  // not use it. Read it with stepChainInputName().
  chainInput?: string | null;
  // Only the combine adapter uses this: the number of the pill of the
  // previous step while that pill is not among the parts (the author removed
  // it to move it, or the step is the first one). The pill gets it back when
  // it is inserted again, so it keeps its number (see withCombineParts).
  previousSlot?: number;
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
// itself selectable and also has nested fields beneath it). The tree is built
// of field candidates, or of the entries of the prop-link menu.
export interface CandidateTreeNode<
  T extends { label: string } = SlotCandidate,
> {
  label: string;
  candidate?: T;
  children?: CandidateTreeNode<T>[];
}

// Builds a nested menu tree from flat candidates by splitting each candidate's
// label on the path separator. Candidates that share a path prefix merge into
// the same submenus rather than repeating the prefix.
export const buildCandidateTree = <T extends { label: string } = SlotCandidate>(
  candidates: T[],
): CandidateTreeNode<T>[] => {
  const roots: CandidateTreeNode<T>[] = [];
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

// The primary input holds the data that the adapter transforms: it is the
// first `required` input in declaration order. In a later step of a chain it
// holds the previous step's output, unless the author moved that to another
// input (see stepChainInputName).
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

// The inputs of an adapter that can hold the output of the previous step, in
// the order in which the chain link rule reads them (see the file header):
// the primary input, then the inputs that mirror the output in declaration
// order. The outputs of a Mapping are not among them: the rows editor holds
// literals. For Compose text: its text inputs, in the order of their numbers.
export const chainInputNames = (adapter: AdapterDefinition): string[] => {
  if (adapter.id === 'combine') {
    return adapter.inputs
      .map((slot) => slot.name)
      .filter((name) => COMBINE_TEXT_SLOT_PATTERN.test(name))
      .sort((a, b) => Number(a.slice(5)) - Number(b.slice(5)));
  }
  const primary = getPrimaryInputName(adapter);
  return [
    ...(primary === '' ? [] : [primary]),
    ...adapter.inputs
      .filter(
        (slot) =>
          slot.mirrorsOutput &&
          slot.name !== primary &&
          !isMappingPairSlot(adapter.id, slot.name),
      )
      .map((slot) => slot.name),
  ];
};

// Whether an input with the schema `inputSchema` takes a value of the shape
// `shape`. Only the type and the format are compared, which is what the
// server says about a value. A plain text input also takes a number.
const schemaTakesShape = (
  inputSchema: SlotSchema | null,
  shape: SlotSchema | null,
): boolean => {
  if (
    inputSchema === null ||
    shape === null ||
    inputSchema.type === undefined
  ) {
    return true;
  }
  const isNumber = shape.type === 'integer' || shape.type === 'number';
  const typeFits =
    inputSchema.type === shape.type ||
    (inputSchema.type === 'number' && isNumber) ||
    (inputSchema.type === 'string' &&
      inputSchema.format === undefined &&
      isNumber);
  return (
    typeFits &&
    (inputSchema.format === undefined || inputSchema.format === shape.format)
  );
};

// The input that holds the previous step's output when a step is added after
// another one: the primary input. The output of the previous step has the
// shape of the prop, so a primary input of another type cannot take it: the
// `value` of Compare numbers or the `date` of Compare date with now for a
// text prop, the `text` of Contains for a boolean prop. The previous step
// then starts in the first input that mirrors the output (`then`): the step
// tests a field and selects between the previous step and another value. An
// adapter without such an input (Format number) has no other place for it.
// The shape of the prop is read from an input that mirrors it.
export const defaultChainInputName = (adapter: AdapterDefinition): string => {
  const [primary = '', ...branches] = chainInputNames(adapter);
  const slotOf = (name: string) =>
    adapter.inputs.find((slot) => slot.name === name);
  const primarySlot = slotOf(primary);
  if (branches.length === 0 || !primarySlot || primarySlot.mirrorsOutput) {
    return primary;
  }
  return schemaTakesShape(
    primarySlot.schema,
    slotOf(branches[0])?.schema ?? null,
  )
    ? primary
    : branches[0];
};

// The name of the input of a step that holds the output of the previous step
// (the chain link). `null` when no input does: in the first step, in a
// Compose text step (its `previous` part is the chain link), and in a later
// step whose author took the previous step out of its input.
export const stepChainInputName = (
  step: AdapterStep,
  stepIndex: number,
): string | null => {
  if (stepIndex === 0 || step.adapter.id === 'combine') {
    return null;
  }
  return step.chainInput === undefined
    ? defaultChainInputName(step.adapter)
    : step.chainInput;
};

// Whether an input of a step can be picked to hold the previous step: in a
// later step, the inputs that the chain link rule reads (see
// chainInputNames). A primary input of another type than the prop is not
// among them when the previous step can go into an input that mirrors the
// output instead (see defaultChainInputName): its value would be rejected.
export const canHoldPreviousStep = (
  step: AdapterStep,
  stepIndex: number,
  slotName: string,
): boolean => {
  if (stepIndex === 0 || step.adapter.id === 'combine') {
    return false;
  }
  const names = chainInputNames(step.adapter);
  return (
    names.includes(slotName) &&
    (slotName !== names[0] || defaultChainInputName(step.adapter) === names[0])
  );
};

// Whether the binding of an input holds a transform of the step itself: one
// that the panel keeps as it is stored, or one that is edited in place.
const bindingHoldsTransform = (binding: SlotBinding | undefined): boolean =>
  !!binding?.enabled &&
  ((binding.mode === 'field' && isAdaptedSource(binding.source)) ||
    (binding.mode === 'transform' && binding.nested !== undefined));

// The input that keeps `slotName` from holding the previous step: an input
// that the chain link rule reads before it and that holds a transform of the
// step itself (see bindingHoldsTransform). Reading the stored source would
// take that transform for the previous step, and the panel would reopen with
// other steps than the author built. `undefined` when there is none.
export const chainInputBlockedBy = (
  step: AdapterStep,
  slotName: string,
): string | undefined => {
  const names = chainInputNames(step.adapter);
  return names
    .slice(0, Math.max(names.indexOf(slotName), 0))
    .find((name) => bindingHoldsTransform(step.bindings[name]));
};

// Whether an input of a step can hold a transform of its own, which is
// edited in place: a branch of the step that the chain link rule reads after
// an input that holds a transform.
// - A branch is an input that mirrors the output, other than the primary
//   input and the outputs of a Mapping: `then`, `else`, `default`. It has the
//   shape of the prop, so the transforms that are offered for the prop are
//   the ones that fit it.
// - The transform before it is the previous step, or another transform of
//   the step itself. The chain link rule reads the first transform it finds
//   as the previous step (see the file header): a transform in a branch
//   without one before it would reopen as a step of the list. So the first
//   step holds none, and a step whose previous step is in `else` holds none
//   in `then`. The same tree is built the other way round: with that
//   transform as the previous step.
// - Compose text has no branch: its text inputs hold pills.
export const canHoldNestedTransform = (
  step: AdapterStep,
  stepIndex: number,
  slotName: string,
): boolean => {
  if (step.adapter.id === 'combine') {
    return false;
  }
  const names = chainInputNames(step.adapter);
  const position = names.indexOf(slotName);
  if (position < 1) {
    return false;
  }
  const chainInput = stepChainInputName(step, stepIndex);
  return names
    .slice(0, position)
    .some(
      (name) =>
        name === chainInput || bindingHoldsTransform(step.bindings[name]),
    );
};

// Whether the transform in a branch of a step must never be empty: when the
// output of the step must have a value (see stepMustHaveValue) and an empty
// value of the branch would leave it without one. The server evaluates the
// transform in a branch by the same rule.
// @see \Drupal\canvas\PropSource\AdaptedPropSource::evaluate()
export const nestedTransformMustHaveValue = (
  slot: AdapterInputSlot,
  mustHaveValue: boolean,
): boolean => mustHaveValue && slot.requiredCandidatesOnly === true;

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
// until it is re-inserted (see isStepComplete). Any other step keeps its
// chain link (`chainInput`) through such a change: it is unused while the
// step is the first one.
export const normalizeChainSteps = (steps: AdapterStep[]): AdapterStep[] =>
  steps.map((step, index) => {
    if (step.adapter.id !== 'combine') {
      return step;
    }
    const parts = step.parts ?? [{ kind: 'text', text: '' }];
    const hasPrevious = parts.some((part) => part.kind === 'previous');
    if (index === 0 && hasPrevious) {
      const stripped = parts.filter((part) => part.kind !== 'previous');
      return withCombineParts(
        step,
        stripped.length > 0 ? stripped : [{ kind: 'text', text: '' }],
      );
    }
    if (index > 0 && !hasPrevious) {
      return withCombineParts(step, [{ kind: 'previous' }, ...parts]);
    }
    return step;
  });

// Changes the parts of a Compose text step. The pill of the previous step
// keeps its number while it is not among the parts: a removed pill leaves
// its number on the step (`previousSlot`), and a pill inserted again gets it
// back. A transform pill read from a stored source then keeps its number too
// (see combinePartsToInputs).
export const withCombineParts = (
  step: AdapterStep,
  parts: CombinePart[],
): AdapterStep => {
  const { previousSlot, ...rest } = step;
  const before = step.parts?.find((part) => part.kind === 'previous');
  const after = parts.find((part) => part.kind === 'previous');
  if (!after) {
    const slot = before?.slot ?? previousSlot;
    return slot === undefined
      ? { ...rest, parts }
      : { ...rest, parts, previousSlot: slot };
  }
  if (after.slot === undefined && previousSlot !== undefined) {
    return {
      ...rest,
      parts: parts.map((part) =>
        part === after ? { kind: 'previous', slot: previousSlot } : part,
      ),
    };
  }
  return { ...rest, parts };
};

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

// Whether a pill always has a value. The pill of the previous step counts as
// never empty (a later chain step always holds the previous step's output),
// and so does a field, except one whose value can be empty (see
// combineOptionalCandidateIds). A transform pill does not: the fields that
// its transform reads can be empty (see isStepComplete), and its output is
// then empty too.
const isNeverEmptyPill = (
  part: CombinePart,
  optionalIds: Set<string>,
): boolean =>
  part.kind === 'previous' ||
  (part.kind === 'field' &&
    (part.candidateId === undefined || !optionalIds.has(part.candidateId)));

// Whether a Compose text step can hold transform pills: a step of the list
// that has a previous step. The chain link rule reads the nested transform in
// the text input with the lowest number as the previous step (see the file
// header), so a transform pill needs the pill of the previous step, which is
// written with a lower number (see combinePartsToInputs). In a first step a
// transform pill would reopen as a step of the list. The same text is built
// the other way round: with that transform as the step before. A Compose text
// that is the transform of a branch or of a pill holds none: it is one level
// deep.
export const combineCanHoldTransformPills = (
  stepIndex: number,
  isNested: boolean = false,
): boolean => stepIndex > 0 && !isNested;

// The transforms of the transform pills of a Compose text step, in the order
// of the parts.
export const combineTransformPillSteps = (
  parts: CombinePart[],
): AdapterStep[] =>
  parts.flatMap((part) => (part.kind === 'transform' ? [part.step] : []));

// The label of a transform pill: the label of its transform and, once its
// primary input is bound to a field, the name of that field. Two pills of the
// same transform can then be told apart: "Format number: Salary to".
export const transformPillLabel = (step: AdapterStep): string => {
  const candidate = comparedCandidate(step, 0);
  return candidate
    ? `${step.label}: ${candidateShortLabel(candidate.label)}`
    : step.label;
};

// The name of the transform pill at a position of the parts: its label (see
// transformPillLabel) and, when another transform pill of the same parts has
// that label too, its number among the pills with that label, in the order
// of the text: "Format number (2)". Until their fields are picked, and
// always for Compose text, two pills of the same transform have the same
// label. The pill, its buttons and its box are named by it.
export const transformPillName = (
  parts: CombinePart[],
  partIndex: number,
): string => {
  const part = parts[partIndex];
  if (part?.kind !== 'transform') {
    return '';
  }
  const label = transformPillLabel(part.step);
  const same = parts.flatMap((item, index) =>
    item.kind === 'transform' && transformPillLabel(item.step) === label
      ? [index]
      : [],
  );
  return same.length < 2 ? label : `${label} (${same.indexOf(partIndex) + 1})`;
};

// The name of the pill of the previous step, after the label of that step.
// A transform pill can have the same label: the previous step is said.
export const previousPillName = (previousLabel: string): string =>
  `${previousLabel} (previous step)`;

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
//   A new pill that holds a transform gets the lowest free number above that
//   of the pill of the previous step, so that no pill trades its number.
// - The pill of the previous step gets a lower number than every other pill
//   that holds a nested transform (a transform pill, or one kept as it is
//   stored): the chain link rule reads the nested transform with the lowest
//   number as the previous step (see the file header). It trades numbers
//   with that pill only if needed: when no number above its own is free, or
//   when it has no number (see withCombineParts).
// - A transform pill is written as the source of its transform. Whether that
//   transform is complete is not judged here: see isStepComplete.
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
    } else if (part.kind === 'transform') {
      const source = stepsToSource([part.step]);
      if (source) {
        addPill(part, source);
      }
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
  const lowestFree = (from: number): number => {
    let free = from;
    while (taken.has(free)) {
      free++;
    }
    return free;
  };
  const assign = (pill: CombinePillInput, slot: number) => {
    pill.slot = slot;
    taken.set(slot, pill);
  };
  const previousPill = previousSource
    ? pills.get(JSON.stringify(previousSource))
    : undefined;
  const linked = previousPill !== undefined && ordered.includes(previousPill);
  // A new pill that holds a transform is numbered after the pill of the
  // previous step has its number.
  const afterPrevious = (pill: CombinePillInput): boolean =>
    linked && pill !== previousPill && isAdaptedSource(pill.source);
  ordered.forEach((pill) => {
    if (pill.slot === undefined && !afterPrevious(pill)) {
      assign(pill, lowestFree(1));
    }
  });
  ordered.forEach((pill) => {
    if (pill.slot === undefined) {
      const above = lowestFree((previousPill?.slot ?? 0) + 1);
      assign(pill, above <= COMBINE_MAX_PARTS ? above : lowestFree(1));
    }
  });
  // The chain link rule: the previous step is the nested transform with the
  // lowest number.
  if (previousPill && linked) {
    const lowest = ordered
      .filter((pill) => isAdaptedSource(pill.source))
      .reduce((a, b) => ((a.slot ?? 0) <= (b.slot ?? 0) ? a : b), previousPill);
    if (lowest !== previousPill) {
      [previousPill.slot, lowest.slot] = [lowest.slot, previousPill.slot];
    }
  }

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
// combine source: the one with the lowest number that holds a nested adapter
// source (the chain link rule, see the file header). NULL when none does
// (combine as the first step of a chain).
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
//
// When `nestedSuggestions` is given too (the step is a step of the list),
// every other text input that holds a transform which the panel can show
// becomes a transform pill: it is read like the transform in a branch (see
// stepFromSource). The chain link is the text input with the lowest number
// that holds a transform, so such an input has a higher number. Without a
// chain link, and when the panel cannot show the transform, it stays a field
// pill that keeps its source as it is stored.
export const combineSourceToParts = (
  source: AdaptedPropSource,
  slots: AdapterInputSlot[],
  chainInputName: string | null = null,
  nestedSuggestions: AdapterSuggestion[] | null = null,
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
    if (
      chainInputName !== null &&
      nestedSuggestions !== null &&
      isAdaptedSource(input)
    ) {
      const suggestion = suggestionForSource(input, nestedSuggestions);
      if (suggestion) {
        return {
          kind: 'transform',
          step: stepFromSource(suggestion, input, null, null),
          slot,
        };
      }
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
// bound to. None in a later chain step whose primary input holds the output
// of the previous step, and none for a bound source that is not one of the
// candidates (it is shown as "Currently bound value").
export const comparedCandidate = (
  step: AdapterStep,
  stepIndex: number,
): SlotCandidate | undefined => {
  const primary = getPrimaryInputName(step.adapter);
  if (stepChainInputName(step, stepIndex) === primary) {
    return undefined;
  }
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
  const primary = getPrimaryInputName(step.adapter);
  if (slotName !== primary || stepChainInputName(step, stepIndex) === primary) {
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

// One condition row
// -----------------
// The transforms that test a value are shown as one condition row: the field,
// an operator, the value to compare with, and `then` and `else` where the
// transform has them. The menus list them as one "Condition" entry. They are
// stored as the transforms that exist: the operator decides which one is
// stored, and with which settings (`negate`, `position`, `operator`,
// `condition`). Nothing is stored that the panel could not build with the
// separate transforms.

// The transforms of the condition row, in the order in which a new condition
// tries them: Is set first, so that a new condition needs no value to compare
// with. Is set outputs a boolean: it is only offered for a boolean prop.
export const CONDITION_ADAPTER_IDS = [
  'is_set',
  'if_set',
  'equals',
  'contains',
  'compare',
  'date_condition',
];

// The inputs of each transform of the condition row that its operator
// decides: they are not shown as inputs of their own.
const CONDITION_SETTING_INPUTS: Record<string, string[]> = {
  is_set: ['negate'],
  if_set: ['negate'],
  equals: ['negate'],
  contains: ['negate', 'position'],
  compare: ['operator'],
  date_condition: ['condition'],
};

// The value that a transform uses for a setting that is not stored.
// @see \Drupal\canvas\Plugin\Adapter\ContainsAdapter::adapt()
const CONDITION_SETTING_DEFAULTS: Record<string, LiteralEditorValue> = {
  negate: false,
  position: 'contains',
};

// The input of each transform that holds what the field is compared with.
const CONDITION_OPERAND_INPUTS: Record<string, string> = {
  equals: 'comparison',
  contains: 'needle',
  compare: 'comparison',
};

// An operator of the condition row, and how it is stored.
export interface ConditionOperatorDefinition {
  // What the author sees.
  label: string;
  // The transforms that store it, the preferred one first. A step that is
  // one of them stays that transform (see convertConditionStep).
  adapterIds: string[];
  // The settings that it stores, by input. A setting that is not listed, or
  // that has its default value (see CONDITION_SETTING_DEFAULTS), is not
  // stored.
  settings: Record<string, LiteralEditorValue>;
  // The value that a checkbox field is compared with: Is on and Is off are
  // Equals with a fixed comparison.
  comparison?: string;
}

// The operators, in the order of the operator list.
export const CONDITION_OPERATORS = {
  is_on: {
    label: 'is on',
    adapterIds: ['equals'],
    settings: { negate: false },
    comparison: 'true',
  },
  is_off: {
    label: 'is off',
    adapterIds: ['equals'],
    settings: { negate: false },
    comparison: 'false',
  },
  is_set: {
    label: 'is set',
    adapterIds: ['is_set', 'if_set'],
    settings: { negate: false },
  },
  is_not_set: {
    label: 'is not set',
    adapterIds: ['is_set', 'if_set'],
    settings: { negate: true },
  },
  equals: {
    label: 'equals',
    adapterIds: ['equals'],
    settings: { negate: false },
  },
  not_equals: {
    label: 'does not equal',
    adapterIds: ['equals'],
    settings: { negate: true },
  },
  contains: {
    label: 'contains',
    adapterIds: ['contains'],
    settings: { negate: false, position: 'contains' },
  },
  not_contains: {
    label: 'does not contain',
    adapterIds: ['contains'],
    settings: { negate: true, position: 'contains' },
  },
  starts_with: {
    label: 'starts with',
    adapterIds: ['contains'],
    settings: { negate: false, position: 'starts_with' },
  },
  not_starts_with: {
    label: 'does not start with',
    adapterIds: ['contains'],
    settings: { negate: true, position: 'starts_with' },
  },
  ends_with: {
    label: 'ends with',
    adapterIds: ['contains'],
    settings: { negate: false, position: 'ends_with' },
  },
  not_ends_with: {
    label: 'does not end with',
    adapterIds: ['contains'],
    settings: { negate: true, position: 'ends_with' },
  },
  greater_than: {
    label: 'is greater than',
    adapterIds: ['compare'],
    settings: { operator: 'greater_than' },
  },
  at_least: {
    label: 'is at least',
    adapterIds: ['compare'],
    settings: { operator: 'at_least' },
  },
  less_than: {
    label: 'is less than',
    adapterIds: ['compare'],
    settings: { operator: 'less_than' },
  },
  at_most: {
    label: 'is at most',
    adapterIds: ['compare'],
    settings: { operator: 'at_most' },
  },
  is_past: {
    label: 'is in the past',
    adapterIds: ['date_condition'],
    settings: { condition: 'is_past' },
  },
  is_future: {
    label: 'is in the future',
    adapterIds: ['date_condition'],
    settings: { condition: 'is_future' },
  },
  within_next: {
    label: 'is within the next … days',
    adapterIds: ['date_condition'],
    settings: { condition: 'within_next' },
  },
  within_last: {
    label: 'was within the last … days',
    adapterIds: ['date_condition'],
    settings: { condition: 'within_last' },
  },
} satisfies Record<string, ConditionOperatorDefinition>;

export type ConditionOperator = keyof typeof CONDITION_OPERATORS;

const ALL_CONDITION_OPERATORS = Object.keys(
  CONDITION_OPERATORS,
) as ConditionOperator[];

const conditionOperator = (
  operator: ConditionOperator,
): ConditionOperatorDefinition => CONDITION_OPERATORS[operator];

const IS_SET_OPERATORS: ConditionOperator[] = ['is_set', 'is_not_set'];
const TEXT_OPERATORS: ConditionOperator[] = [
  ...IS_SET_OPERATORS,
  'equals',
  'not_equals',
  'contains',
  'not_contains',
  'starts_with',
  'ends_with',
];

// The operators that the list offers for a kind of value. A stored operator
// that is not among them is listed too (see conditionOperatorChoices): the
// negated "starts with" and "ends with" are only listed then. A checkbox
// also offers "does not equal": Yes with `negate` is the test that a
// checkbox without a value passes too, which "is off" does not.
const CONDITION_OPERATORS_BY_KIND: Record<FieldValueKind, ConditionOperator[]> =
  {
    boolean: ['is_on', 'is_off', ...IS_SET_OPERATORS, 'not_equals'],
    text: TEXT_OPERATORS,
    link: TEXT_OPERATORS,
    list: TEXT_OPERATORS,
    number: [
      ...IS_SET_OPERATORS,
      'equals',
      'not_equals',
      'greater_than',
      'at_least',
      'less_than',
      'at_most',
    ],
    date: [
      ...IS_SET_OPERATORS,
      'is_past',
      'is_future',
      'within_next',
      'within_last',
    ],
    image: IS_SET_OPERATORS,
    other: IS_SET_OPERATORS,
  };

// The operators for a condition whose field is not picked yet: every one
// that needs no particular kind of field.
const ANY_FIELD_CONDITION_OPERATORS = ALL_CONDITION_OPERATORS.filter(
  (operator) =>
    !['is_on', 'is_off', 'not_starts_with', 'not_ends_with'].includes(operator),
);

// What the transforms of the condition row need besides a step: the
// transforms that the panel can configure for the prop, and the shape of the
// prop (see propOutputSchema).
export interface ConditionContext {
  suggestions: AdapterSuggestion[];
  propSchema: SlotSchema | undefined;
}

export const isConditionAdapter = (adapterId: string): boolean =>
  CONDITION_ADAPTER_IDS.includes(adapterId);

const inputSlot = (
  adapter: AdapterDefinition,
  name: string,
): AdapterInputSlot | undefined =>
  adapter.inputs.find((slot) => slot.name === name);

// The value of a setting of a step: the literal it holds, or the default of
// the transform when it is not stored. `null` when it is not a literal (a
// stored field): the condition row cannot show it.
const readConditionSetting = (
  step: AdapterStep,
  input: string,
): { value: LiteralEditorValue | undefined } | null => {
  const binding = step.bindings[input];
  if (!binding?.enabled) {
    return { value: CONDITION_SETTING_DEFAULTS[input] };
  }
  if (binding.mode !== 'literal') {
    return null;
  }
  return { value: binding.value ?? CONDITION_SETTING_DEFAULTS[input] };
};

// The candidate of a slot that stands for a field: the candidate itself, or
// the one candidate of the slot with the same label. The server can describe
// one field in two shapes, each in the slots that take it: a created date is
// a date in an input that takes any value, and a number (a timestamp) in the
// date input of Compare date with now. A condition tests the field, in the
// shape that its transform takes.
const conditionFieldIn = (
  slot: AdapterInputSlot | undefined,
  candidate: SlotCandidate,
): SlotCandidate | undefined => {
  if (!slot) {
    return undefined;
  }
  const same = slot.candidates.find((item) => item.id === candidate.id);
  if (same) {
    return same;
  }
  const twins = slot.candidates.filter(
    (item) => item.label === candidate.label,
  );
  return twins.length === 1 ? twins[0] : undefined;
};

// What a condition step tests: the previous step (in its primary input), a
// field, no field yet, or a bound source that is none of the candidates.
type ConditionSubject =
  | { kind: 'previous' }
  | { kind: 'field'; candidate: SlotCandidate }
  | { kind: 'none' }
  | { kind: 'other' };

const conditionSubject = (
  step: AdapterStep,
  stepIndex: number,
): ConditionSubject => {
  const primary = getPrimaryInputName(step.adapter);
  if (stepChainInputName(step, stepIndex) === primary) {
    return { kind: 'previous' };
  }
  const binding = step.bindings[primary];
  const candidate =
    binding?.candidateId === undefined
      ? undefined
      : inputSlot(step.adapter, primary)?.candidates.find(
          (item) => item.id === binding.candidateId,
        );
  if (candidate) {
    return { kind: 'field', candidate };
  }
  return binding?.source === undefined ? { kind: 'none' } : { kind: 'other' };
};

// The kind of value of a field that a condition tests. A field that Compare
// date with now offers is a date, also a timestamp, which the server
// describes as a number.
export const conditionFieldKind = (
  candidate: SlotCandidate,
  context: ConditionContext,
): FieldValueKind => {
  const dateCondition = context.suggestions.find(
    (suggestion) => suggestion.adapter.id === 'date_condition',
  );
  const dateSlot =
    dateCondition &&
    inputSlot(
      dateCondition.adapter,
      getPrimaryInputName(dateCondition.adapter),
    );
  if (conditionFieldIn(dateSlot, candidate)) {
    return 'date';
  }
  return fieldValueKind(candidate.schema, candidate.options);
};

// The operator of a condition step, from the transform and its settings.
// `null` when the condition row cannot show the step: it is not a condition,
// a setting is not a literal (a `negate` bound to a field), it is a value that
// no operator stores, or the primary input holds a literal. Such a step is
// shown with its inputs, as any other transform.
export const conditionOperatorOf = (
  step: AdapterStep,
  stepIndex: number,
  propSchema: SlotSchema | undefined,
): ConditionOperator | null => {
  const settingInputs = CONDITION_SETTING_INPUTS[step.adapter.id];
  if (!settingInputs) {
    return null;
  }
  const subject = conditionSubject(step, stepIndex);
  const primary = getPrimaryInputName(step.adapter);
  if (subject.kind !== 'previous' && step.bindings[primary]?.mode !== 'field') {
    return null;
  }
  const settings: Record<string, LiteralEditorValue | undefined> = {};
  for (const input of settingInputs) {
    const setting = readConditionSetting(step, input);
    if (setting === null) {
      return null;
    }
    settings[input] = setting.value;
  }
  // Is on and Is off are what a checkbox is compared with.
  const comparesBoolean =
    subject.kind === 'previous'
      ? propSchema?.type === 'boolean'
      : subject.kind === 'field' &&
        subject.candidate.schema?.type === 'boolean';
  const comparison = step.bindings.comparison;
  const comparisonValue =
    comparison?.enabled && comparison.mode === 'literal'
      ? comparison.value
      : undefined;
  return (
    ALL_CONDITION_OPERATORS.find((operator) => {
      const definition = conditionOperator(operator);
      if (!definition.adapterIds.includes(step.adapter.id)) {
        return false;
      }
      if (
        !settingInputs.every(
          (input) =>
            settings[input] ===
            (definition.settings[input] ?? CONDITION_SETTING_DEFAULTS[input]),
        )
      ) {
        return false;
      }
      return (
        definition.comparison === undefined ||
        (comparesBoolean && comparisonValue === definition.comparison)
      );
    }) ?? null
  );
};

// Whether a condition with `then` and `else` says the same as Is set on a
// boolean prop: `then` is true and `else` is false.
const branchesAreTrueAndFalse = (step: AdapterStep): boolean => {
  const isLiteral = (name: string, value: boolean) => {
    const binding = step.bindings[name];
    return (
      binding?.mode === 'literal' &&
      binding.value === value &&
      (binding.enabled || inputSlot(step.adapter, name)?.required === true)
    );
  };
  return isLiteral('then', true) && isLiteral('else', false);
};

// The transform that stores an operator for a step: the transform of the
// step when it stores the operator, else the first one that does and that is
// offered. Is set is only taken for a step whose `then` and `else` say the
// same (true and false): it has neither.
const conditionAdapterFor = (
  step: AdapterStep,
  stepIndex: number,
  operator: ConditionOperator,
  context: ConditionContext,
): AdapterSuggestion | undefined => {
  const { adapterIds } = conditionOperator(operator);
  const offered = (adapterId: string) =>
    context.suggestions.find(
      (suggestion) => suggestion.adapter.id === adapterId,
    );
  if (adapterIds.includes(step.adapter.id)) {
    return offered(step.adapter.id);
  }
  const chainInput = stepChainInputName(step, stepIndex);
  return adapterIds
    .filter(
      (adapterId) =>
        adapterId !== 'is_set' ||
        ((chainInput === null ||
          chainInput === getPrimaryInputName(step.adapter)) &&
          branchesAreTrueAndFalse(step)),
    )
    .map(offered)
    .find((suggestion) => suggestion !== undefined);
};

// Carries what a field is compared with over to another transform: a typed
// value, as a number for Compare numbers, and a field that the other
// transform offers for it.
const carryConditionOperand = (step: AdapterStep, next: AdapterStep): void => {
  const fromName = CONDITION_OPERAND_INPUTS[step.adapter.id];
  const toName = CONDITION_OPERAND_INPUTS[next.adapter.id];
  const binding = fromName ? step.bindings[fromName] : undefined;
  const slot = toName ? inputSlot(next.adapter, toName) : undefined;
  if (!binding || !slot || !toName) {
    return;
  }
  if (binding.mode === 'field') {
    if (
      binding.candidateId !== undefined &&
      slot.candidates.some((candidate) => candidate.id === binding.candidateId)
    ) {
      next.bindings[toName] = {
        mode: 'field',
        enabled: true,
        candidateId: binding.candidateId,
        source: binding.source,
      };
    }
    return;
  }
  const { value } = binding;
  if (
    binding.mode !== 'literal' ||
    value === undefined ||
    value === null ||
    value === '' ||
    typeof value === 'boolean' ||
    !supportsLiteralBinding(slot)
  ) {
    return;
  }
  let carried: LiteralEditorValue = String(value);
  if (slot.schema?.type === 'number' || slot.schema?.type === 'integer') {
    const number = Number(value);
    if (
      String(value).trim() === '' ||
      !Number.isFinite(number) ||
      (slot.schema.type === 'integer' && !Number.isInteger(number))
    ) {
      return;
    }
    carried = number;
  }
  next.bindings[toName] = {
    ...next.bindings[toName],
    mode: 'literal',
    enabled: true,
    value: carried,
    originalValue: undefined,
  };
};

// The step that stores `operator` for a condition step: the same transform
// with other settings, or another transform that keeps the field, the
// previous step, `then` and `else`, and what the field is compared with
// where the other transform takes it. With `field`, the field that the step
// tests is replaced by that one. `null` when no transform that is offered
// stores the operator for the field: a field that the transform does not
// offer, the previous step in a primary input of another type (see
// defaultChainInputName), the previous step in a branch that the transform
// does not have, or a bound source that is none of the candidates (it is
// only kept by the same transform).
//
// A step that has the operator already is returned as it is: an unedited
// condition is written back as it was stored. A setting that already has
// the value of the operator is kept as it is stored too.
export const convertConditionStep = (
  step: AdapterStep,
  stepIndex: number,
  operator: ConditionOperator,
  context: ConditionContext,
  field?: SlotCandidate,
): AdapterStep | null => {
  if (
    !field &&
    conditionOperatorOf(step, stepIndex, context.propSchema) === operator
  ) {
    return step;
  }
  const definition = conditionOperator(operator);
  const suggestion = conditionAdapterFor(step, stepIndex, operator, context);
  if (!suggestion) {
    return null;
  }
  const from = step.adapter;
  const to = suggestion.adapter;
  const fromPrimary = getPrimaryInputName(from);
  const toPrimary = getPrimaryInputName(to);
  const subject: ConditionSubject = field
    ? { kind: 'field', candidate: field }
    : conditionSubject(step, stepIndex);
  const chainInput = stepChainInputName(step, stepIndex);
  const fieldInTarget =
    subject.kind === 'field'
      ? conditionFieldIn(inputSlot(to, toPrimary), subject.candidate)
      : undefined;
  if (
    (subject.kind === 'previous' && defaultChainInputName(to) !== toPrimary) ||
    (subject.kind === 'field' && !fieldInTarget) ||
    (subject.kind === 'other' && to.id !== from.id) ||
    (chainInput !== null &&
      chainInput !== fromPrimary &&
      !chainInputNames(to).includes(chainInput))
  ) {
    return null;
  }
  let next: AdapterStep;
  if (to.id === from.id) {
    next = { ...step, bindings: { ...step.bindings } };
  } else {
    next = createStep(suggestion);
    // The previous step stays where it is: in the primary input, which
    // takes it by default, or in a branch.
    if (step.chainInput !== undefined && step.chainInput !== fromPrimary) {
      next.chainInput = step.chainInput;
    }
    next.bindings[toPrimary] = { ...step.bindings[fromPrimary] };
    ['then', 'else'].forEach((name) => {
      if (!next.bindings[name]) {
        return;
      }
      if (step.bindings[name]) {
        next.bindings[name] = step.bindings[name];
      } else if (context.propSchema?.type === 'boolean') {
        // Is set has no branches: it says true when the field is set.
        next.bindings[name] = {
          mode: 'literal',
          enabled: true,
          value: name === 'then',
        };
      }
    });
    carryConditionOperand(step, next);
  }
  if (fieldInTarget && (field || to.id !== from.id)) {
    next.bindings[toPrimary] = {
      ...next.bindings[toPrimary],
      mode: 'field',
      enabled: true,
    };
    // Aligns what a checkbox or a list field is compared with.
    next = bindSlotToCandidate(next, stepIndex, toPrimary, fieldInTarget);
  }
  CONDITION_SETTING_INPUTS[to.id].forEach((input) => {
    const slot = inputSlot(to, input);
    if (!slot) {
      return;
    }
    const wanted =
      definition.settings[input] ?? CONDITION_SETTING_DEFAULTS[input];
    if (readConditionSetting(next, input)?.value === wanted) {
      return;
    }
    next.bindings[input] =
      wanted === CONDITION_SETTING_DEFAULTS[input] && !slot.required
        ? { ...defaultBindingForSlot(to, slot), enabled: false }
        : { mode: 'literal', enabled: true, value: wanted };
  });
  if (definition.comparison !== undefined) {
    next.bindings.comparison = {
      ...next.bindings.comparison,
      mode: 'literal',
      enabled: true,
      value: definition.comparison,
      originalValue: undefined,
    };
  }
  return next;
};

// The operators that the operator list of a condition step offers: the ones
// for the kind of value that it tests (see CONDITION_OPERATORS_BY_KIND) that
// a transform which is offered stores for it (see convertConditionStep), and
// the operator of the step. The previous step has the shape of the prop. A
// condition without a field offers every operator that needs no particular
// kind of field.
export const conditionOperatorChoices = (
  step: AdapterStep,
  stepIndex: number,
  context: ConditionContext,
): ConditionOperator[] => {
  const current = conditionOperatorOf(step, stepIndex, context.propSchema);
  const subject = conditionSubject(step, stepIndex);
  const forKind =
    subject.kind === 'field'
      ? CONDITION_OPERATORS_BY_KIND[
          conditionFieldKind(subject.candidate, context)
        ]
      : subject.kind === 'previous'
        ? CONDITION_OPERATORS_BY_KIND[fieldValueKind(context.propSchema)]
        : ANY_FIELD_CONDITION_OPERATORS;
  return ALL_CONDITION_OPERATORS.filter(
    (operator) =>
      operator === current ||
      (forKind.includes(operator) &&
        convertConditionStep(step, stepIndex, operator, context) !== null),
  );
};

export const conditionOperatorLabel = (operator: ConditionOperator): string =>
  conditionOperator(operator).label;

// The fields that a condition can test: the ones that the transforms of the
// condition row offer for their primary input, each once. A field that the
// server describes in two shapes is listed once, by its label (see
// conditionFieldIn).
export const conditionFieldCandidates = (
  context: ConditionContext,
  emptyAllowed: boolean = false,
): SlotCandidate[] => {
  const candidates = new Map<string, SlotCandidate>();
  CONDITION_ADAPTER_IDS.forEach((adapterId) => {
    const suggestion = context.suggestions.find(
      (item) => item.adapter.id === adapterId,
    );
    const slot =
      suggestion &&
      inputSlot(suggestion.adapter, getPrimaryInputName(suggestion.adapter));
    (slot ? offeredCandidates(slot, emptyAllowed) : []).forEach((candidate) => {
      if (!candidates.has(candidate.label)) {
        candidates.set(candidate.label, candidate);
      }
    });
  });
  return [...candidates.values()];
};

// Picks the field that a condition step tests. The step keeps its transform
// when that offers the field (what the field is compared with is aligned,
// see bindSlotToCandidate). Otherwise it becomes the first operator for the
// kind of the field that a transform which is offered stores for it: Is on
// for a checkbox, else Is set.
// A checkbox that replaces another field (or none, in a new condition) of
// "is set" or "is not set" becomes "is on" or "is off": an unchecked box
// holds `false`, which is a value, so "is set" would be true for it too.
// "is set" stays available in the operator list for a checkbox.
export const pickConditionField = (
  step: AdapterStep,
  stepIndex: number,
  candidate: SlotCandidate,
  context: ConditionContext,
): AdapterStep => {
  const primary = getPrimaryInputName(step.adapter);
  const subject = conditionSubject(step, stepIndex);
  const sameField =
    subject.kind === 'field' &&
    (subject.candidate.id === candidate.id ||
      subject.candidate.label === candidate.label);
  const operator = conditionOperatorOf(step, stepIndex, context.propSchema);
  if (
    !sameField &&
    (operator === 'is_set' || operator === 'is_not_set') &&
    conditionFieldKind(candidate, context) === 'boolean'
  ) {
    const next = convertConditionStep(
      step,
      stepIndex,
      operator === 'is_set' ? 'is_on' : 'is_off',
      context,
      candidate,
    );
    if (next) {
      return next;
    }
  }
  const offered = conditionFieldIn(inputSlot(step.adapter, primary), candidate);
  if (offered) {
    return bindSlotToCandidate(
      {
        ...step,
        bindings: {
          ...step.bindings,
          [primary]: {
            ...step.bindings[primary],
            mode: 'field',
            enabled: true,
          },
        },
      },
      stepIndex,
      primary,
      offered,
    );
  }
  for (const operator of CONDITION_OPERATORS_BY_KIND[
    conditionFieldKind(candidate, context)
  ]) {
    const next = convertConditionStep(
      step,
      stepIndex,
      operator,
      context,
      candidate,
    );
    if (next) {
      return next;
    }
  }
  return step;
};

// A new condition: the first transform of the condition row that is offered,
// with the first operator that it stores.
export const createConditionStep = (
  context: ConditionContext,
): AdapterStep | null => {
  const suggestion = CONDITION_ADAPTER_IDS.map((adapterId) =>
    context.suggestions.find((item) => item.adapter.id === adapterId),
  ).find((item) => item !== undefined);
  if (!suggestion) {
    return null;
  }
  const step = createStep(suggestion);
  if (conditionOperatorOf(step, 0, context.propSchema) !== null) {
    return step;
  }
  const operator = ALL_CONDITION_OPERATORS.find((item) =>
    conditionOperator(item).adapterIds.includes(suggestion.adapter.id),
  );
  return (operator && convertConditionStep(step, 0, operator, context)) ?? step;
};

// The label of a step in the panel: "Condition" for a step that the
// condition row shows, else the label of its transform.
export const CONDITION_LABEL = 'Condition';
export const stepDisplayLabel = (
  step: AdapterStep,
  stepIndex: number,
  propSchema: SlotSchema | undefined,
): string =>
  conditionOperatorOf(step, stepIndex, propSchema) === null
    ? step.label
    : CONDITION_LABEL;

// The label of an input of a step that the condition row shows: the field is
// what follows "If", and what it is compared with is its value. `null` for
// any other input.
export const conditionInputLabel = (
  step: AdapterStep,
  slotName: string,
): string | null => {
  if (slotName === getPrimaryInputName(step.adapter)) {
    return 'If';
  }
  return CONDITION_OPERAND_INPUTS[step.adapter.id] === slotName
    ? 'Value'
    : null;
};

// The inputs of a step that the condition row shows in its first line or
// not at all: the field, and the settings that the operator decides. Is on
// and Is off also decide what the field is compared with.
export const conditionRowOwnInputs = (
  step: AdapterStep,
  operator: ConditionOperator,
): string[] => [
  getPrimaryInputName(step.adapter),
  ...CONDITION_SETTING_INPUTS[step.adapter.id],
  ...(conditionOperator(operator).comparison !== undefined
    ? ['comparison']
    : []),
];

// One entry of a menu that adds a transform: "Use a transform", "Add step",
// a transform in a branch, a transform pill.
export interface TransformMenuItem {
  // The adapter ID, or `condition` for the entry of the condition row.
  id: string;
  label: string;
  create: () => AdapterStep;
}

// The entries of a menu that adds a transform: the transforms that the panel
// can configure for the prop, in the order of the suggestions, with the
// transforms of the condition row as one "Condition" entry where the first
// of them is.
export const transformMenuItems = (
  context: ConditionContext,
): TransformMenuItem[] => {
  const items: TransformMenuItem[] = [];
  context.suggestions.forEach((suggestion) => {
    if (!isConditionAdapter(suggestion.adapter.id)) {
      items.push({
        id: suggestion.adapter.id,
        label: suggestion.label,
        create: () => createStep(suggestion),
      });
      return;
    }
    if (items.some((item) => item.id === 'condition')) {
      return;
    }
    items.push({
      id: 'condition',
      label: CONDITION_LABEL,
      create: () => createConditionStep(context) ?? createStep(suggestion),
    });
  });
  return items;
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
// granularity defaults to 1). A slot in transform mode is written as the
// source of its transform.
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
  if (binding.mode === 'transform') {
    // Whether the transform is complete is not judged here: see
    // isStepComplete.
    return binding.nested ? stepsToSource([binding.nested]) : null;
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
// A pill counts as never empty, except a field whose value can be empty
// (see combineOptionalCandidateIds) and a transform pill (see
// isNeverEmptyPill).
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
// different pill (a field used twice is stored once, and so are two
// transform pills that are configured alike), or one for text without any
// pill. Text runs next to pills are stored in the pattern and do not count
// toward the cap.
export const combineInputCount = (parts: CombinePart[]): number => {
  const pills = new Set(
    parts
      .filter((part) => part.kind !== 'text')
      .map((part) =>
        part.kind === 'field'
          ? JSON.stringify(part.source)
          : part.kind === 'transform'
            ? JSON.stringify(stepsToSource([part.step]))
            : 'previous',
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

// The input slot of a later step that holds the output of the previous step
// (see stepChainInputName). For Compose text it is the pill of the previous
// step, which can be stored as `text_1`.
const chainInputSlot = (step: AdapterStep): AdapterInputSlot | undefined => {
  const name =
    step.adapter.id === 'combine' ? 'text_1' : stepChainInputName(step, 1);
  return step.adapter.inputs.find((slot) => slot.name === name);
};

// Whether the output of a step must never be empty. The output of the last
// step is the value of the prop: the input slots say what a required prop
// needs (`requiredCandidatesOnly`). The output of an earlier step may be
// empty when a later step handles an empty value: when the input that
// receives it, or the input that receives the output of a step after that,
// is not one that only offers candidates that are never empty (the `value`
// of Fallback, of a condition, of Mapping). The server evaluates a chain by
// the same rule: it hands "required" down through the inputs that must not
// be empty. So the previous step in the `then`, `else` or `default` of a
// required prop must have a value, like a field in that input.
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
  // Whether the step is the transform in a branch of another step (see
  // SlotBinding.nested) or the transform of a pill (see CombinePart): it
  // holds no transform in a branch and no transform pill itself.
  isNested: boolean = false,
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
    // A transform pill must be complete itself, and what is written must be
    // read back the same way (see combineCanHoldTransformPills). Its output
    // may be empty: it is never stored as `text_1`, and the other text
    // inputs tolerate an empty value.
    const transformPills = combineTransformPillSteps(parts);
    if (
      transformPills.length > 0 &&
      (!combineCanHoldTransformPills(stepIndex, isNested) ||
        !transformPills.every((nested) =>
          isStepComplete(nested, 0, false, true),
        ))
    ) {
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
  // A later step must hold the previous step in one of its inputs, and what
  // is written must be read back with the same steps (see
  // chainInputBlockedBy).
  const chainInput = stepChainInputName(step, stepIndex);
  if (
    stepIndex > 0 &&
    (chainInput === null || chainInputBlockedBy(step, chainInput) !== undefined)
  ) {
    return false;
  }
  return step.adapter.inputs.every((slot) => {
    // This input is fed by the previous step.
    if (slot.name === chainInput) {
      return true;
    }
    if (!isSlotApplicable(step, slot)) {
      return true;
    }
    // A transform in a branch must be complete itself, and what is written
    // must be read back the same way (see canHoldNestedTransform).
    const binding = step.bindings[slot.name];
    if (
      binding?.mode === 'transform' &&
      (binding.enabled || isSlotRequired(step, slot))
    ) {
      return (
        !isNested &&
        binding.nested !== undefined &&
        canHoldNestedTransform(step, stepIndex, slot.name) &&
        isStepComplete(
          binding.nested,
          0,
          nestedTransformMustHaveValue(slot, mustHaveValue),
          true,
        )
      );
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

// Serializes the step chain into a nested AdaptedPropSource. The chain link
// of step N (see stepChainInputName) holds step N-1's serialized source; the
// last step is the outermost object.
export const stepsToSource = (
  steps: AdapterStep[],
): AdaptedPropSource | null => {
  if (steps.length === 0) {
    return null;
  }
  let current: AdaptedPropSource | null = null;
  steps.forEach((step, index) => {
    const chainInput = stepChainInputName(step, index);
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
        if (slot.name === chainInput) {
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

// Names the part of the steps that a preview error is about, from the path
// that the server reports with it: the adapter IDs and input names on the way
// to the transform that failed, outermost first, then the input that failed
// (e.g. `['fallback', 'value', 'combine', 'text_2', 'format_number',
// 'number']`). The outermost transform is the last step, and the input of a
// step that holds the previous step leads to that step.
//
// Returns, e.g., "Step 1 (Compose text), pill “Format number”", "Step 2
// (Equals), the transform of Else (Format date)", "Step 3 (Fallback)"; or
// null when the error is about the value as a whole (an empty path), about
// the only step and not about a pill or branch of it, or when the path does
// not match the steps (they changed since the preview was requested). A
// deeper tree than the panel edits is named by the nearest step, pill or
// branch.
export const previewErrorLocation = (
  steps: AdapterStep[],
  path: string[],
): string | null => {
  if (path.length === 0 || steps.length === 0) {
    return null;
  }
  // Each step's serialized source, the whole chain up to it.
  const sources = steps.map((step, index) =>
    stepsToSource(steps.slice(0, index + 1)),
  );
  let stepIndex = steps.length - 1;
  let position = 0;
  while (path[position] === steps[stepIndex].adapter.id) {
    const step = steps[stepIndex];
    const stepName =
      steps.length > 1 ? `Step ${stepIndex + 1} (${step.label})` : step.label;
    const inputName = path[position + 1];
    // The error is about this step itself, or about one of its own inputs:
    // the message says which input.
    const isNested = path.length > position + 2;
    if (!isNested) {
      return steps.length > 1 ? stepName : null;
    }
    const inputSource = JSON.stringify(
      sources[stepIndex]?.adapterInputs[inputName],
    );
    // The input that holds the previous step: the error is in that step.
    if (
      stepIndex > 0 &&
      inputSource === JSON.stringify(sources[stepIndex - 1])
    ) {
      stepIndex -= 1;
      position += 2;
      continue;
    }
    // A transform pill of a Compose text.
    const parts = step.parts ?? [];
    const pillIndex = parts.findIndex(
      (part) =>
        part.kind === 'transform' &&
        JSON.stringify(stepsToSource([part.step])) === inputSource,
    );
    if (pillIndex !== -1) {
      return `${stepName}, pill “${transformPillName(parts, pillIndex)}”`;
    }
    // The transform in a branch.
    const nested = step.bindings[inputName]?.nested;
    if (step.bindings[inputName]?.mode === 'transform' && nested) {
      return `${stepName}, the transform of ${humanizeInputName(inputName)} (${nested.label})`;
    }
    // A transform that the panel keeps as it is stored, without editing it:
    // the step that holds it.
    return steps.length > 1 ? stepName : null;
  }
  return null;
};

// The text of the errors of a preview response, each with the part of the
// steps it is about. The endpoint's own 422 has `{message, path}` errors. The
// API's exception handler answers other errors (e.g. a 403 when the author may
// not view a field that a step reads, a 400 for a malformed request) with
// strings.
// @see \Drupal\canvas\EventSubscriber\ApiExceptionSubscriber
export const previewErrorText = (
  steps: AdapterStep[],
  errors: ReadonlyArray<string | { message: string; path?: string[] }>,
): string =>
  errors
    .map((error) => {
      if (typeof error === 'string') {
        return error;
      }
      const location = Array.isArray(error.path)
        ? previewErrorLocation(steps, error.path)
        : null;
      return location ? `${location}: ${error.message}` : error.message;
    })
    .join(' ');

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

// The name of the input of a stored adapter source that holds the previous
// step: the first of the inputs that can hold it (see chainInputNames) that
// holds a nested adapter source. This is the chain link rule, see the file
// header. `null` when none does: the source is the first step of its chain.
export const chainLinkInputName = (
  source: AdaptedPropSource,
  adapter: AdapterDefinition,
): string | null =>
  adapter.id === 'combine'
    ? combineChainInputName(source)
    : (chainInputNames(adapter).find((name) =>
        isAdaptedSource(source.adapterInputs?.[name]),
      ) ?? null);

// The suggestion to show a stored adapter source with, or `undefined` when
// the panel cannot show it: an adapter that is not offered for the prop, or a
// combine source that the pill editor cannot show (see
// isCombineSourceEditable).
const suggestionForSource = (
  source: AdaptedPropSource,
  suggestions: AdapterSuggestion[],
): AdapterSuggestion | undefined => {
  const adapterId = source.sourceType.slice(ADAPTER_SOURCE_TYPE_PREFIX.length);
  const suggestion = suggestions.find((item) => item.adapter.id === adapterId);
  return suggestion &&
    (adapterId !== 'combine' || isCombineSourceEditable(source))
    ? suggestion
    : undefined;
};

// Reads one stored adapter source into a step.
// - `chainInput` is the input that holds the previous step, which is a step
//   of the list: it is not bound. `null` in a first step and in the transform
//   of a branch.
// - `nestedSuggestions` is set for a step of the list: every other transform
//   in an input that can hold the previous step (see chainInputNames) is then
//   read as the transform of that branch, when the panel can show it. Such an
//   input is read after the one that holds the first transform, which the
//   chain link rule names (see chainLinkInputName): the previous step, or in
//   a first step a transform that the panel cannot show. For Compose text
//   these are its transform pills, which only a step with a previous step
//   holds (see combineSourceToParts). Without it (the step is the transform
//   of a branch or of a pill itself) every nested transform is kept as it is
//   stored.
const stepFromSource = (
  suggestion: AdapterSuggestion,
  source: AdaptedPropSource,
  chainInput: string | null,
  nestedSuggestions: AdapterSuggestion[] | null,
): AdapterStep => {
  const step = createStep(suggestion);
  // Combine reconstructs its pill-editor parts rather than per-slot
  // bindings. As a later chain step, the input holding the previous step's
  // output becomes the movable `previous` part, and the other transforms in
  // its text inputs become transform pills.
  if (suggestion.adapter.id === 'combine') {
    step.parts = combineSourceToParts(
      source,
      suggestion.adapter.inputs,
      chainInput,
      nestedSuggestions,
    );
    return step;
  }
  if (chainInput !== null) {
    step.chainInput = chainInput;
  }
  // Mapping reconstructs its rows from the pairs rather than per-slot
  // bindings.
  if (suggestion.adapter.id === 'mapping') {
    step.rows = mappingSourceToRows(source, suggestion.adapter);
  }
  const firstTransformInput = chainLinkInputName(source, suggestion.adapter);
  const branchNames = chainInputNames(suggestion.adapter);
  suggestion.adapter.inputs.forEach((slot) => {
    // The chain link holds the previous step's output and is not
    // user-bound.
    if (
      slot.name === chainInput ||
      isMappingPairSlot(suggestion.adapter.id, slot.name)
    ) {
      return;
    }
    const boundSource = source.adapterInputs?.[slot.name];
    if (boundSource === undefined) {
      return;
    }
    if (
      nestedSuggestions !== null &&
      isAdaptedSource(boundSource) &&
      slot.name !== firstTransformInput &&
      branchNames.includes(slot.name)
    ) {
      const nestedSuggestion = suggestionForSource(
        boundSource,
        nestedSuggestions,
      );
      if (nestedSuggestion) {
        step.bindings[slot.name] = {
          mode: 'transform',
          enabled: true,
          nested: stepFromSource(nestedSuggestion, boundSource, null, null),
        };
        return;
      }
    }
    step.bindings[slot.name] = bindingFromSource(slot, boundSource);
  });
  return step;
};

// Unwraps an adapter source (chain) back into an ordered step list, innermost
// step first. Unwrapping follows the chain link of each step (see
// chainLinkInputName) while the nested adapter source it holds has a matching
// suggestion. A transform in another branch of a step is read as the
// transform of that branch, and a transform in another text input of a
// Compose text step as a transform pill (see stepFromSource). Anything else — including
// an adapter without a matching suggestion, a combine source the pill editor
// cannot show (see isCombineSourceEditable), and a nested adapter source in
// any other input or nested deeper — is treated as an opaque bound value.
// Returns null when the source is not an adapter source or when the
// outermost adapter is such a source (it cannot be edited then).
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
    // The input that holds the layer below.
    chainInput: string | null;
  }> = [];
  let current: unknown = source;
  while (isAdaptedSource(current)) {
    const suggestion = suggestionForSource(current, suggestions);
    if (!suggestion) {
      break;
    }
    const chainInput = chainLinkInputName(current, suggestion.adapter);
    layers.push({ suggestion, source: current, chainInput });
    current =
      chainInput === null ? undefined : current.adapterInputs?.[chainInput];
  }
  if (layers.length === 0) {
    return null;
  }

  // The outermost layer is the last step. Only a later step has a chain
  // link. In the first step the input that the rule names holds a transform
  // that the panel cannot show: it is bound like any other input, and kept
  // as it is.
  layers.reverse();
  return layers.map((layer, index) =>
    stepFromSource(
      layer.suggestion,
      layer.source,
      index > 0 ? layer.chainInput : null,
      suggestions,
    ),
  );
};

// Comparing sources
// ------------------
// An editor that holds an edit until it is applied (the input with field
// tokens of a text prop) compares it with the stored source.

// Writes a value as JSON with the keys of its objects sorted: two sources
// that only differ in the order of their keys are the same source.
const canonicalJson = (value: unknown): string =>
  JSON.stringify(value, (_, item: unknown) =>
    isPlainObject(item)
      ? Object.fromEntries(
          Object.keys(item)
            .sort()
            .map((key) => [key, item[key]]),
        )
      : item,
  );

// Whether two sources are the same, whatever the order of their keys.
export const sameSource = (a: unknown, b: unknown): boolean =>
  canonicalJson(a ?? null) === canonicalJson(b ?? null);

// Whether a step holds a transform anywhere: in a branch, as a pill, or as a
// stored value that the editor keeps as it is.
const stepHoldsTransform = (step: AdapterStep): boolean =>
  Object.values(step.bindings).some(
    (binding) =>
      binding.mode === 'transform' ||
      binding.nested !== undefined ||
      isAdaptedSource(binding.source),
  ) ||
  (step.rows ?? []).some((row) => isAdaptedSource(row.source)) ||
  (step.parts ?? []).some((part) => part.kind === 'transform');

// Field tokens in a text prop
// ---------------------------
// A plain text prop takes fields and transforms as tokens in its own input:
// "Paid for by [Sponsor]". The text with its tokens is edited as one Compose
// text step, "a text step", whose parts can hold transform pills although
// it has no step before it. It is stored as the transforms that exist (see
// textTokensToSteps), and nothing else: a text without tokens is the plain
// text of the prop, a text with fields is a Compose text, and a text with a
// transform pill is the transform of one of its pills as the step before a
// Compose text, whose pill of the previous step stands where that transform
// pill is. The chain link rule reads that transform back as the previous step:
// it is the transform pill with the lowest number.

// A pill that keeps a stored transform as it is (a pill named "Field"): the
// panel cannot show that transform.
const isStoredTransformPart = (part: CombinePart): boolean =>
  part.kind === 'field' && isAdaptedSource(part.source);

// The position of the transform pill of a text step that is stored as the
// step before the Compose text: the one with the lowest number, else, while
// no transform pill has a number, the first one. -1 when there is none.
export const textTokenAnchorIndex = (parts: CombinePart[]): number => {
  let anchor = -1;
  let anchorSlot: number | undefined;
  parts.forEach((part, index) => {
    if (part.kind !== 'transform') {
      return;
    }
    if (
      anchor === -1 ||
      (part.slot !== undefined &&
        (anchorSlot === undefined || part.slot < anchorSlot))
    ) {
      anchor = index;
      anchorSlot = part.slot;
    }
  });
  return anchor;
};

// The steps that a text step is stored as: the text step itself, or, when it
// holds transform pills, the transform of the first one by number (see
// textTokenAnchorIndex) and the text step with the pill of the previous step
// in its place. That pill keeps the number of the transform pill. The steps
// are previewed, judged (see isChainComplete) and written (see stepsToSource)
// like the steps of the panel, which shows them as they are.
export const textTokensToSteps = (step: AdapterStep): AdapterStep[] => {
  const parts = step.parts ?? [];
  const anchorIndex = textTokenAnchorIndex(parts);
  const anchor = parts[anchorIndex];
  if (anchor?.kind !== 'transform') {
    return [step];
  }
  const previous: CombinePart =
    anchor.slot === undefined
      ? { kind: 'previous' }
      : { kind: 'previous', slot: anchor.slot };
  return [
    anchor.step,
    {
      ...step,
      parts: parts.map((part, index) =>
        index === anchorIndex ? previous : part,
      ),
    },
  ];
};

// Whether the transform pill at a position of a text step must have a value:
// the pill that is stored as the previous step does, for a required prop (see
// stepMustHaveValue). The other ones may be empty, as in the panel.
export const textTokenMustHaveValue = (
  step: AdapterStep,
  partIndex: number,
): boolean =>
  partIndex === textTokenAnchorIndex(step.parts ?? []) &&
  stepMustHaveValue(textTokensToSteps(step), 0);

// The text step that the input of a text prop shows for its stored source, or
// `null` when it cannot show it, and the badge is shown instead: it opens the
// transform in the panel. It shows a Compose text, and a Compose text with the step before it
// as a pill, when the editor writes the text back exactly as it is stored.
// Not:
// - a chain of more steps, or a step before a Compose text that holds a
//   transform itself (in a branch, or kept as it is stored);
// - a pill that keeps a transform as it is stored;
// - a Compose text that the pill editor cannot show (a separator or a pattern
//   that is not a literal), or one that it would write otherwise (a source
//   without a pattern, an input that Compose text does not have).
export const textTokenStep = (
  storedSource: unknown,
  suggestions: AdapterSuggestion[],
): AdapterStep | null => {
  const steps = sourceToSteps(storedSource, suggestions);
  if (!steps || steps.length > 2) {
    return null;
  }
  const composed = steps[steps.length - 1];
  if (composed.adapter.id !== 'combine') {
    return null;
  }
  // A transform that a pill holds: a single one, as in the panel.
  const canBeTokenPill = (step: AdapterStep): boolean =>
    isAdapterConfigurable(step.adapter) &&
    !stepHoldsTransform(step) &&
    !(step.parts ?? []).some(isStoredTransformPart);
  let parts = composed.parts ?? [];
  if (steps.length === 2) {
    const [first] = steps;
    if (!canBeTokenPill(first)) {
      return null;
    }
    parts = parts.map((part) =>
      part.kind !== 'previous'
        ? part
        : part.slot === undefined
          ? { kind: 'transform', step: first }
          : { kind: 'transform', step: first, slot: part.slot },
    );
  }
  if (
    parts.some(isStoredTransformPart) ||
    !combineTransformPillSteps(parts).every(canBeTokenPill)
  ) {
    return null;
  }
  // Not the number of the pill of the previous step while it is not among
  // the parts (`previousSlot`): the text step has no previous step.
  const step: AdapterStep = {
    label: composed.label,
    adapter: composed.adapter,
    bindings: composed.bindings,
    parts,
  };
  return sameSource(stepsToSource(textTokensToSteps(step)), storedSource)
    ? step
    : null;
};

// The text of a text step without tokens, which is stored as the plain text
// of the prop. `null` while it holds a token.
export const textTokensPlainText = (step: AdapterStep): string | null => {
  const parts = step.parts ?? [];
  return parts.every((part) => part.kind === 'text')
    ? parts.map((part) => (part.kind === 'text' ? part.text : '')).join('')
    : null;
};

// Where a token is inserted into the parts of a text: in the text run at
// `index`, in place of its text from `start` to `end` (the selection, or
// the caret when they are the same).
export interface CombineCaret {
  index: number;
  start: number;
  end: number;
}

// Inserts a pill into the parts of a Compose text at a caret, which splits
// its text run in two. Without a caret, or with one that is no longer in a
// text run, the pill is added at the end. The parts end with a text run, and
// `textIndex` is the position of the text run after the pill: the caret goes
// there.
export const insertCombinePart = (
  parts: CombinePart[],
  part: CombinePart,
  caret: CombineCaret | null,
): { parts: CombinePart[]; textIndex: number } => {
  const run = caret ? parts[caret.index] : undefined;
  if (caret && run?.kind === 'text') {
    const start = Math.max(0, Math.min(caret.start, run.text.length));
    const end = Math.max(start, Math.min(caret.end, run.text.length));
    return {
      parts: [
        ...parts.slice(0, caret.index),
        { kind: 'text', text: run.text.slice(0, start) },
        part,
        { kind: 'text', text: run.text.slice(end) },
        ...parts.slice(caret.index + 1),
      ],
      textIndex: caret.index + 2,
    };
  }
  const next: CombinePart[] = [...parts, part, { kind: 'text', text: '' }];
  return { parts: next, textIndex: next.length - 1 };
};

// The text step of a plain text with a token inserted at a caret: the text
// before the caret, the token, and the text after it. A selection is
// replaced by the token.
export const textWithToken = (
  combine: AdapterSuggestion,
  text: string,
  caret: { start: number; end: number } | null,
  token: CombinePart,
): AdapterStep => {
  const at = caret ?? { start: text.length, end: text.length };
  const { parts } = insertCombinePart([{ kind: 'text', text }], token, {
    index: 0,
    ...at,
  });
  return {
    ...createStep(combine),
    parts: parts.filter((part) => part.kind !== 'text' || part.text !== ''),
  };
};
