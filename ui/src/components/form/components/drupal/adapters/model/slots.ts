/**
 * The input slots of a step: what a slot offers (fields, a literal), and
 * what the panel knows about single inputs that the suggestions do not say.
 */

import { isPairsAdapter } from './catalog';
import { candidateCanBeEmpty } from './suggestions';

import type {
  AdapterDefinition,
  AdapterInputSlot,
  AdapterStep,
  LiteralEditorValue,
  SlotCandidate,
} from './types';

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
// the operand that the condition declares (the `comparison` of Equals and of
// Compare numbers, the `needle` of Contains). Such a value is typed far more
// often than it is read from a field.
export const isConditionOperandSlot = (
  adapter: AdapterDefinition,
  slot: AdapterInputSlot,
): boolean =>
  adapter.condition?.operand !== undefined &&
  adapter.condition.operand === slot.name;

// Whether a transform can be completed in the panel. The suggester offers
// every adapter whose output shape matches the prop, but some cannot be
// configured here: a required slot without fields or a literal editor (e.g.
// Equals' `then` for a video prop), or a Mapping whose outputs — typed as
// text in the rows editor — cannot be values of the prop (object and array
// shapes).
export const isAdapterConfigurable = (adapter: AdapterDefinition): boolean =>
  adapter.inputs.every((slot) => !slot.required || isSlotBindable(slot)) &&
  (!isPairsAdapter(adapter) ||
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

// The value that the adapter uses for an input that another input depends
// on: the literal it holds in the panel, else, when it is not stored, its
// declared default. The panel does not store a value that equals the
// default (see convertConditionStep and the select of a step input), so the
// default counts as picked. `undefined` for an input that holds a field.
const configuredValueOfInput = (
  step: AdapterStep,
  inputName: string,
): LiteralEditorValue | undefined => {
  const literal = literalValueOfInput(step, inputName);
  if (literal !== undefined || step.bindings[inputName]?.enabled) {
    return literal;
  }
  const declared = step.adapter.inputs.find(
    (slot) => slot.name === inputName,
  )?.default;
  return declared === null ? undefined : declared;
};

// Whether an input applies to the step as it is configured. One that does
// not is neither shown nor written: the `days` of Compare date with now while
// its condition is not one of the two "within" conditions.
// @see \Drupal\canvas\Plugin\Adapter\AdapterInput::$appliesWhen
export const isSlotApplicable = (
  step: AdapterStep,
  slot: AdapterInputSlot,
): boolean =>
  Object.entries(slot.appliesWhen ?? {}).every(([input, values]) => {
    const configured = configuredValueOfInput(step, input);
    return (
      configured !== undefined &&
      values.some((value) => String(value) === String(configured))
    );
  });

// Whether the panel needs a value for an input: an input that the adapter
// requires, and one that only applies to some configurations, when it
// applies.
export const isSlotRequired = (
  step: AdapterStep,
  slot: AdapterInputSlot,
): boolean =>
  slot.required ||
  (slot.appliesWhen !== undefined && isSlotApplicable(step, slot));

// The value that the adapter uses for an optional input that is not stored,
// for an input with a list of allowed values: the panel shows it as the
// selected value of the input, and stores nothing until another value is
// picked. It is the declared default of the input, or the one it declares
// for the value that another input holds, stored or by default (the
// thousands separator of Format number is a period while the decimal
// separator is a comma).
// `undefined` for any other input.
// @see \Drupal\canvas\Plugin\Adapter\AdapterInput::$default
export const slotDefaultValue = (
  step: AdapterStep,
  slot: AdapterInputSlot,
): string | undefined => {
  if (!Array.isArray(slot.schema?.enum)) {
    return undefined;
  }
  for (const [input, byValue] of Object.entries(slot.defaultWhen ?? {})) {
    const literal = configuredValueOfInput(step, input);
    const value = literal === undefined ? undefined : byValue[String(literal)];
    if (value !== undefined && value !== null) {
      return String(value);
    }
  }
  return slot.default === undefined || slot.default === null
    ? undefined
    : String(slot.default);
};
