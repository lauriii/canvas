/**
 * The condition row: the transforms that test a value, shown as one row
 * with an operator.
 */

import {
  chainInputNames,
  defaultChainInputName,
  getPrimaryInputName,
  stepChainInputName,
} from './chain';
import { fieldValueKind } from './fieldMenu';
import { offeredCandidates, supportsLiteralBinding } from './slots';
import { createStep, defaultBindingForSlot } from './steps';
import { bindSlotToCandidate } from './values';

import type { FieldValueKind } from './fieldMenu';
import type {
  AdapterDefinition,
  AdapterInputSlot,
  AdapterStep,
  AdapterSuggestion,
  LiteralEditorValue,
  SlotCandidate,
  SlotSchema,
} from './types';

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
  'when_set',
  'equals',
  'contains',
  'compare',
  'date_condition',
];

// The inputs of each transform of the condition row that its operator
// decides: they are not shown as inputs of their own.
const CONDITION_SETTING_INPUTS: Record<string, string[]> = {
  is_set: ['negate'],
  when_set: ['negate'],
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
    adapterIds: ['is_set', 'when_set'],
    settings: { negate: false },
  },
  is_not_set: {
    label: 'is not set',
    adapterIds: ['is_set', 'when_set'],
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
