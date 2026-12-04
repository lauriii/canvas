/**
 * Steps of the chain: creating them, the menus that add them, and whether
 * a chain is complete.
 */

import { isPairsAdapter, isPatternAdapter } from './catalog';
import {
  canHoldNestedTransform,
  chainInputBlockedBy,
  getPrimaryInputName,
  nestedTransformMustHaveValue,
  serializeStepSlot,
  stepChainInputName,
} from './chain';
import {
  combineCanHoldTransformPills,
  combineHasContent,
  combineInputCount,
  combineMaxParts,
  combineTransformPillSteps,
  withCombineParts,
} from './combine';
import {
  CONDITION_LABEL,
  createConditionStep,
  isConditionAdapter,
} from './condition';
import { mappingRowsComplete } from './mapping';
import { pluralFormsComplete } from './pluralForms';
import {
  isConditionOperandSlot,
  isSlotApplicable,
  isSlotRequired,
  offeredCandidates,
  supportsLiteralBinding,
} from './slots';
import { candidateCanBeEmpty } from './suggestions';

import type { ConditionContext } from './condition';
import type {
  AdapterDefinition,
  AdapterInputSlot,
  AdapterStep,
  AdapterSuggestion,
  SlotBinding,
} from './types';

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
  if (isPatternAdapter(suggestion.adapter)) {
    step.parts = [{ kind: 'text', text: '' }];
  }
  // The mapping adapter's pairs are edited as rows; it starts with one empty
  // row.
  if (isPairsAdapter(suggestion.adapter)) {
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
    if (!isPatternAdapter(step.adapter)) {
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
    if (!isConditionAdapter(suggestion.adapter)) {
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

// The input slot of a later step that holds the output of the previous step
// (see stepChainInputName). For Compose text it is the pill of the previous
// step, which can be stored as `text_1`.
const chainInputSlot = (step: AdapterStep): AdapterInputSlot | undefined => {
  const name = isPatternAdapter(step.adapter)
    ? 'text_1'
    : stepChainInputName(step, 1);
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
  if (isPatternAdapter(step.adapter)) {
    // A later chain step must place the previous step's output somewhere
    // (the pill can be moved, but removing it breaks the chain); the first
    // step needs at least one part, which must be one that is never empty
    // when its output must have a value. Pills beyond the available slots
    // would be dropped on serialization — possibly the chain link itself —
    // so exceeding the cap is incomplete too.
    const parts = step.parts ?? [];
    if (combineInputCount(parts) > combineMaxParts(step.adapter.inputs)) {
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
  if (isPairsAdapter(step.adapter) && !mappingRowsComplete(step)) {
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
    // A text in each plural form needs every form.
    if (
      slot.pluralForms &&
      step.bindings[slot.name]?.mode === 'literal' &&
      !pluralFormsComplete(slot, step.bindings[slot.name]?.value)
    ) {
      return false;
    }
    return serializeStepSlot(step, slot) !== null;
  });
};

export const isChainComplete = (steps: AdapterStep[]): boolean =>
  steps.length > 0 &&
  steps.every((step, index) =>
    isStepComplete(step, index, stepMustHaveValue(steps, index)),
  );
