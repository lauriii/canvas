/**
 * The chain of steps: the chain link rule (see adapterSource.ts) and the
 * codec between a stored source and the steps that the panel edits
 * (stepsToSource, sourceToSteps). It has no UI dependencies.
 */

import { isPairsAdapter, isPatternAdapter } from './catalog';
import {
  COMBINE_TEXT_SLOT_PATTERN,
  combineChainInputName,
  combinePartsToInputs,
  combineSourceToParts,
  isCombineSourceEditable,
} from './combine';
import {
  isPlainObject,
  literalEditorValue,
  literalValueToStore,
} from './literals';
import {
  isMappingPairSlot,
  mappingPairSlots,
  mappingSourceToRows,
  serializeMappingRowOutput,
} from './mapping';
import {
  isSlotApplicable,
  isSlotRequired,
  supportsLiteralBinding,
} from './slots';
import { createStep } from './steps';
import { ADAPTER_SOURCE_TYPE_PREFIX, isAdaptedSource } from './suggestions';

import type {
  AdaptedPropSource,
  PropSource,
} from '@/features/layout/layoutModelSlice';
import type {
  AdapterDefinition,
  AdapterInputSlot,
  AdapterStep,
  AdapterSuggestion,
  SlotBinding,
  SlotSchema,
} from './types';

// The primary input holds the data that the adapter transforms: it is the
// first `required` input in declaration order. In a later step of a chain it
// holds the previous step's output, unless the author moved that to another
// input (see stepChainInputName).
export const getPrimaryInputName = (adapter: AdapterDefinition): string => {
  const required = adapter.inputs.find((input) => input.required);
  return (required ?? adapter.inputs[0])?.name ?? '';
};

// The inputs of an adapter that can hold the output of the previous step, in
// the order in which the chain link rule reads them (see the file header):
// the primary input, then the inputs that mirror the output in declaration
// order. The outputs of a Mapping are not among them: the rows editor holds
// literals. For Compose text: its text inputs, in the order of their numbers.
export const chainInputNames = (adapter: AdapterDefinition): string[] => {
  if (isPatternAdapter(adapter)) {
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
          !isMappingPairSlot(adapter, slot.name),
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
  if (stepIndex === 0 || isPatternAdapter(step.adapter)) {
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
  if (stepIndex === 0 || isPatternAdapter(step.adapter)) {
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
  if (isPatternAdapter(step.adapter)) {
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
    if (isPatternAdapter(step.adapter)) {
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
        if (isMappingPairSlot(step.adapter, slot.name)) {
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

// The name of the input of a stored adapter source that holds the previous
// step: the first of the inputs that can hold it (see chainInputNames) that
// holds a nested adapter source. This is the chain link rule, see the file
// header. `null` when none does: the source is the first step of its chain.
export const chainLinkInputName = (
  source: AdaptedPropSource,
  adapter: AdapterDefinition,
): string | null =>
  isPatternAdapter(adapter)
    ? combineChainInputName(source)
    : (chainInputNames(adapter).find((name) =>
        isAdaptedSource(source.adapterInputs?.[name]),
      ) ?? null);

// The suggestion to show a stored adapter source with, or `undefined` when
// the panel cannot show it: an adapter that is not offered for the prop, or a
// combine source that the pill editor cannot show (see
// isCombineSourceEditable).
export const suggestionForSource = (
  source: AdaptedPropSource,
  suggestions: AdapterSuggestion[],
): AdapterSuggestion | undefined => {
  const adapterId = source.sourceType.slice(ADAPTER_SOURCE_TYPE_PREFIX.length);
  const suggestion = suggestions.find((item) => item.adapter.id === adapterId);
  return suggestion &&
    (!isPatternAdapter(suggestion.adapter) || isCombineSourceEditable(source))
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
export const stepFromSource = (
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
  if (isPatternAdapter(suggestion.adapter)) {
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
  if (isPairsAdapter(suggestion.adapter)) {
    step.rows = mappingSourceToRows(source, suggestion.adapter);
  }
  const firstTransformInput = chainLinkInputName(source, suggestion.adapter);
  const branchNames = chainInputNames(suggestion.adapter);
  suggestion.adapter.inputs.forEach((slot) => {
    // The chain link holds the previous step's output and is not
    // user-bound.
    if (
      slot.name === chainInput ||
      isMappingPairSlot(suggestion.adapter, slot.name)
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
