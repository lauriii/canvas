/**
 * The types of the transform editor: the suggestions as the server sends
 * them and as the editor uses them, and the steps that the panel edits.
 */

import type { PropSource } from '@/features/layout/layoutModelSlice';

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
