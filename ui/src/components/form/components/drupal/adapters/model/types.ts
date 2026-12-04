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
  staticTextProperty: string | null; // What the catalog says about the input (see AdapterCatalogInput).
  // Absent for an adapter that the catalog does not describe.
  label?: string;
  description?: string;
  enumLabels?: Record<string, string>;
  default?: LiteralEditorValue;
  defaultWhen?: Record<string, Record<string, LiteralEditorValue>>;
  appliesWhen?: Record<string, LiteralEditorValue[]>;
  choices?: InputChoice[];
  branch?: boolean;
  pluralForms?: string[];
}

export interface AdapterDefinition {
  id: string;
  // Ordered (declaration order).
  inputs: AdapterInputSlot[];
  // What the catalog declares about the adapter (see AdapterCatalogEntry),
  // when it declares it.
  editor?: AdapterCatalogEntry['editor'];
  condition?: AdapterConditionDeclaration;
  fieldConversion?: FieldConversionDeclaration;
  choiceOf?: AdapterCatalogEntry['choiceOf'];
}

// A value to pick for an input (see AdapterCatalogInput.choices): a literal
// value, or an adapter that the step becomes (see AdapterCatalogEntry.choiceOf).
export type InputChoice =
  { value: string; label: string } | { adapter: string; label: string };

// What the catalog says about an input of an adapter. Only `label` is always
// there.
// @see \Drupal\canvas\Plugin\Adapter\AdapterInput
export interface AdapterCatalogInput {
  label: string;
  // Shown under the input.
  description?: string;
  // The label of each value that the schema allows, keyed by the value as
  // text.
  enumLabels?: Record<string, string>;
  // The value that the adapter uses when the input is not stored.
  default?: LiteralEditorValue;
  // Another default while another input holds a literal: by that input, then
  // by its literal value.
  defaultWhen?: Record<string, Record<string, LiteralEditorValue>>;
  // The input only applies while another input holds one of these literal
  // values, by that input. It is required then.
  appliesWhen?: Record<string, LiteralEditorValue[]>;
  // The values to pick from (the date formats of the site), and the adapters
  // that the step can become in their place. Any other value can be typed.
  choices?: InputChoice[];
  // Whether the adapter outputs the value of the input as it is.
  branch?: boolean;
  // The label of each plural form of the language of the template, when the
  // literal of the input holds a text in each of them (see pluralForms.ts).
  pluralForms?: string[];
}

// An operator of a condition (see AdapterConditionDeclaration).
// @see \Drupal\canvas\Plugin\Adapter\ConditionOperator
export interface ConditionOperatorDeclaration {
  // What follows the field, in lowercase ("is set").
  label: string;
  // The literal of each setting input that it stores. A setting that is not
  // listed, or that has its default, is not stored.
  settings: Record<string, LiteralEditorValue>;
  // The literal that it stores in the operand input, which the author then
  // does not set: "is on" is Equals with `true`.
  operandValue?: string;
  // The kinds of fields it is offered for (see FieldValueKind). Absent: every
  // kind. Empty: only shown for a condition that stores it.
  fieldKinds?: string[];
  // The kinds of fields for which a new condition starts with it ("is on" for
  // a checkbox). Absent: none.
  defaultFor?: string[];
}

// How an adapter that tests a value is shown as a condition row.
// @see \Drupal\canvas\Plugin\Adapter\AdapterCondition
export interface AdapterConditionDeclaration {
  // The order of the conditions: a new condition is the lightest one.
  weight: number;
  // The input that holds what the field is compared with.
  operand?: string;
  // By operator key, in the order of the operator list.
  operators: Record<string, ConditionOperatorDeclaration>;
}

// How the field menu of a prop lists fields that fit it through an adapter.
// @see \Drupal\canvas\Plugin\Adapter\FieldConversion
export interface FieldConversionDeclaration {
  // The order in which the conversions are tried.
  weight: number;
  // Which props it applies to: any, plain text, boolean, or a prop with a
  // list of allowed values.
  forProp: 'any' | 'text' | 'boolean' | 'list';
  // Which of the fields of the primary input it lists: any, the ones that
  // can be empty, the list fields, the fields with values to pick from (a
  // list field or a checkbox).
  fields: 'any' | 'optional' | 'list' | 'choices';
  // A list field is listed once: by its keys when this is set, else by its
  // labels.
  prefersKeys?: boolean;
  // The literals of other inputs that it sets.
  literals?: Record<string, LiteralEditorValue>;
  // Whether the panel opens with the field bound, rather than the conversion
  // being stored at once.
  opensPanel: boolean;
  // The kinds of fields for which it is stored at once all the same.
  appliesAtOnceFor?: string[];
  // What the menu and the badge say it does, when it is not the label of the
  // adapter.
  hint?: string;
}

// What the catalog says about an installed adapter, besides the fields that
// its inputs offer for a prop: it is the same for every prop.
// @see \Drupal\canvas\ShapeMatcher\AdapterCatalog::build()
export interface AdapterCatalogEntry {
  label: string;
  // By input name.
  inputs: Record<string, AdapterCatalogInput>;
  condition?: AdapterConditionDeclaration;
  fieldConversion?: FieldConversionDeclaration;
  // The editor of its numbered inputs: a text with placeholders (`pattern`,
  // `text_1` …) or rows of a case and an output (`case_1`, `output_1` …).
  editor?: 'pattern' | 'pairs';
  // The setting of another adapter whose choices offer this adapter.
  choiceOf?: { adapter: string; input: string };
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
  'candidates' | 'static' | 'staticTextProperty' | keyof AdapterCatalogInput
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
// candidate set) is sent once, and so is each literal template, and what
// the editor needs to know about each adapter. The IDs of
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
  // Keyed by adapter ID: every installed adapter, once (see
  // AdapterCatalogEntry).
  adapters?: Record<string, AdapterCatalogEntry>;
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
// A pill is stored as one of the inputs `text_1`…`text_N`, and the pattern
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
