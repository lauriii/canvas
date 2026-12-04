/**
 * The condition row: the transforms that test a value, shown as one row
 * with an operator.
 */

import { isPatternAdapter } from './catalog';
import {
  chainInputNames,
  defaultChainInputName,
  getPrimaryInputName,
  sameSource,
  stepChainInputName,
} from './chain';
import { fieldValueKind, withPrimaryField } from './fieldMenu';
import { offeredCandidates, supportsLiteralBinding } from './slots';
import {
  createStep,
  defaultBindingForSlot,
  normalizeChainSteps,
  stepMustHaveValue,
} from './steps';
import { candidateShortLabel } from './suggestions';
import { bindSlotToCandidate, comparedValueChoices } from './values';

import type { PropSource } from '@/features/layout/layoutModelSlice';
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
// separate transforms. Each transform declares its operators and settings
// (see AdapterConditionDeclaration).

// The transforms of the condition row are the adapters that declare a
// condition (see AdapterConditionDeclaration): its operators, the input that
// holds what the field is compared with (the operand), and the settings that
// an operator stores. The editor knows none of them by its ID.

// An operator of the condition row, as the operator list shows it: the
// operators that several transforms declare with the same key (Is set and
// If set both store "is set") are one.
export interface ConditionOperatorDefinition {
  key: ConditionOperator;
  // What the author sees, as the first transform that declares it says it.
  label: string;
  // The transforms that store it, the preferred one (the lightest) first. A
  // step that is one of them stays that transform (see convertConditionStep).
  adapterIds: string[];
  // Whether it decides the operand: "is on" is Equals with `true`.
  decidesOperand: boolean;
  // The kinds of fields it is offered for. `undefined`: every kind.
  fieldKinds?: string[];
  // The kinds of fields for which a new condition starts with it.
  defaultFor?: string[];
}

// The key of an operator, as the transforms declare it.
export type ConditionOperator = string;

// The transforms of the condition row among `adapters`, lightest first: a new
// condition is the first one, so Is set (which needs no value to compare
// with, and is only offered for a boolean prop) comes before the others.
const conditionAdapters = (
  adapters: AdapterDefinition[],
): AdapterDefinition[] =>
  adapters
    .filter((adapter) => adapter.condition !== undefined)
    .sort(
      (a, b) =>
        a.condition!.weight - b.condition!.weight || a.id.localeCompare(b.id),
    );

// The operators of a transform, in the order in which they are read: the
// ones that decide the operand first. They are the more specific ones: "is
// on" is "equals" with a fixed value.
const operatorKeysOf = (adapter: AdapterDefinition): ConditionOperator[] => {
  const operators = adapter.condition?.operators ?? {};
  const keys = Object.keys(operators);
  return [
    ...keys.filter((key) => operators[key].operandValue !== undefined),
    ...keys.filter((key) => operators[key].operandValue === undefined),
  ];
};

// The operators of the transforms of the condition row among `adapters`, in
// the order of the operator list: the ones that decide the operand first,
// then by transform, lightest first, in the order in which each declares
// them.
export const conditionOperatorDefinitions = (
  adapters: AdapterDefinition[],
): ConditionOperatorDefinition[] => {
  const definitions = new Map<ConditionOperator, ConditionOperatorDefinition>();
  conditionAdapters(adapters).forEach((adapter) =>
    Object.entries(adapter.condition!.operators).forEach(([key, operator]) => {
      const known = definitions.get(key);
      if (known) {
        known.adapterIds.push(adapter.id);
        return;
      }
      definitions.set(key, {
        key,
        label: operator.label,
        adapterIds: [adapter.id],
        decidesOperand: operator.operandValue !== undefined,
        fieldKinds: operator.fieldKinds,
        defaultFor: operator.defaultFor,
      });
    }),
  );
  const all = [...definitions.values()];
  return [
    ...all.filter((definition) => definition.decidesOperand),
    ...all.filter((definition) => !definition.decidesOperand),
  ];
};

// The inputs of a transform of the condition row that its operator decides:
// they are not shown as inputs of their own.
const conditionSettingInputs = (adapter: AdapterDefinition): string[] => [
  ...new Set(
    Object.values(adapter.condition?.operators ?? {}).flatMap((operator) =>
      Object.keys(operator.settings),
    ),
  ),
];

// The value that a transform uses for a setting that is not stored.
const conditionSettingDefault = (
  adapter: AdapterDefinition,
  input: string,
): LiteralEditorValue | undefined =>
  adapter.inputs.find((slot) => slot.name === input)?.default;

// Whether an operator is offered for a kind of value. A stored operator that
// is not is listed too (see conditionOperatorChoices): the negated "starts
// with" and "ends with" are only listed then.
const isOperatorForKind = (
  definition: ConditionOperatorDefinition,
  kind: FieldValueKind,
): boolean =>
  definition.fieldKinds === undefined || definition.fieldKinds.includes(kind);

// Whether an operator is offered for a condition whose field is not picked
// yet: it needs no particular kind of field.
const isOperatorForAnyField = (
  definition: ConditionOperatorDefinition,
): boolean =>
  !definition.decidesOperand &&
  (definition.fieldKinds === undefined || definition.fieldKinds.length > 0);

// What the transforms of the condition row need besides a step: the
// transforms that the panel can configure for the prop, and the shape of the
// prop (see propOutputSchema).
export interface ConditionContext {
  suggestions: AdapterSuggestion[];
  propSchema: SlotSchema | undefined;
}

export const isConditionAdapter = (adapter: AdapterDefinition): boolean =>
  adapter.condition !== undefined;

// The adapters that a step and a context of the condition row know of: the
// one of the step, and the ones that are offered.
const knownAdapters = (
  context: ConditionContext,
  step?: AdapterStep,
): AdapterDefinition[] => [
  ...(step ? [step.adapter] : []),
  ...context.suggestions
    .map((suggestion) => suggestion.adapter)
    .filter((adapter) => adapter.id !== step?.adapter.id),
];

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
  const fallback = conditionSettingDefault(step.adapter, input);
  if (!binding?.enabled) {
    return { value: fallback };
  }
  if (binding.mode !== 'literal') {
    return null;
  }
  return { value: binding.value ?? fallback };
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

// The kind of value of a field that a condition tests. A field that a
// condition offers for a primary input that takes a date (Compare date with
// now) is a date, also a timestamp, which the server describes as a number.
export const conditionFieldKind = (
  candidate: SlotCandidate,
  context: ConditionContext,
): FieldValueKind => {
  const testsAsDate = conditionAdapters(
    context.suggestions.map((suggestion) => suggestion.adapter),
  ).some((adapter) => {
    const slot = inputSlot(adapter, getPrimaryInputName(adapter));
    return (
      fieldValueKind(slot?.schema) === 'date' &&
      conditionFieldIn(slot, candidate) !== undefined
    );
  });
  return testsAsDate
    ? 'date'
    : fieldValueKind(candidate.schema, candidate.options);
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
  const { condition } = step.adapter;
  if (!condition) {
    return null;
  }
  const subject = conditionSubject(step, stepIndex);
  const primary = getPrimaryInputName(step.adapter);
  if (subject.kind !== 'previous' && step.bindings[primary]?.mode !== 'field') {
    return null;
  }
  const settingInputs = conditionSettingInputs(step.adapter);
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
  const operand =
    condition.operand === undefined
      ? undefined
      : step.bindings[condition.operand];
  const operandValue =
    operand?.enabled && operand.mode === 'literal' ? operand.value : undefined;
  return (
    operatorKeysOf(step.adapter).find((key) => {
      const operator = condition.operators[key];
      if (
        !settingInputs.every(
          (input) =>
            settings[input] ===
            (operator.settings[input] ??
              conditionSettingDefault(step.adapter, input)),
        )
      ) {
        return false;
      }
      return (
        operator.operandValue === undefined ||
        (comparesBoolean && operandValue === operator.operandValue)
      );
    }) ?? null
  );
};

// Whether a condition with `then` and `else` says the same as a condition
// without branches (Is set) on a boolean prop: `then` is true and `else` is
// false.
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

// Whether a transform has branches: inputs that mirror the prop.
const hasBranches = (adapter: AdapterDefinition): boolean =>
  adapter.inputs.some((slot) => slot.mirrorsOutput);

// The transform that stores an operator for a step: the transform of the
// step when it stores the operator, else the first one that does and that is
// offered. A transform without branches (Is set) is only taken for a step
// whose `then` and `else` say the same (true and false): it has neither.
const conditionAdapterFor = (
  step: AdapterStep,
  stepIndex: number,
  operator: ConditionOperator,
  context: ConditionContext,
): AdapterSuggestion | undefined => {
  const offered = conditionAdapters(
    context.suggestions.map((suggestion) => suggestion.adapter),
  )
    .filter((adapter) => adapter.condition!.operators[operator] !== undefined)
    .map((adapter) =>
      context.suggestions.find(
        (suggestion) => suggestion.adapter.id === adapter.id,
      ),
    )
    .filter((suggestion) => suggestion !== undefined);
  if (step.adapter.condition?.operators[operator] !== undefined) {
    return offered.find(
      (suggestion) => suggestion.adapter.id === step.adapter.id,
    );
  }
  const chainInput = stepChainInputName(step, stepIndex);
  return offered.find(
    (suggestion) =>
      hasBranches(suggestion.adapter) ||
      ((chainInput === null ||
        chainInput === getPrimaryInputName(step.adapter)) &&
        branchesAreTrueAndFalse(step)),
  );
};

// Carries what a field is compared with over to another transform: a typed
// value, as a number for Compare numbers, and a field that the other
// transform offers for it.
const carryConditionOperand = (step: AdapterStep, next: AdapterStep): void => {
  const fromName = step.adapter.condition?.operand;
  const toName = next.adapter.condition?.operand;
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
  const suggestion = conditionAdapterFor(step, stepIndex, operator, context);
  const definition = suggestion?.adapter.condition?.operators[operator];
  if (!suggestion || !definition) {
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
        // A condition without branches (Is set) says true when it holds.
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
  conditionSettingInputs(to).forEach((input) => {
    const slot = inputSlot(to, input);
    if (!slot) {
      return;
    }
    const fallback = conditionSettingDefault(to, input);
    const wanted = definition.settings[input] ?? fallback;
    if (readConditionSetting(next, input)?.value === wanted) {
      return;
    }
    next.bindings[input] =
      wanted === fallback && !slot.required
        ? { ...defaultBindingForSlot(to, slot), enabled: false }
        : { mode: 'literal', enabled: true, value: wanted ?? null };
  });
  const operand = to.condition?.operand;
  if (definition.operandValue !== undefined && operand !== undefined) {
    next.bindings[operand] = {
      ...next.bindings[operand],
      mode: 'literal',
      enabled: true,
      value: definition.operandValue,
      originalValue: undefined,
    };
  }
  return next;
};

// The operators that the operator list of a condition step offers: the ones
// for the kind of value that it tests (see isOperatorForKind) that a
// transform which is offered stores for it (see convertConditionStep), and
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
  const kind =
    subject.kind === 'field'
      ? conditionFieldKind(subject.candidate, context)
      : subject.kind === 'previous'
        ? fieldValueKind(context.propSchema)
        : null;
  return conditionOperatorDefinitions(knownAdapters(context, step))
    .filter(
      (definition) =>
        definition.key === current ||
        ((kind === null
          ? isOperatorForAnyField(definition)
          : isOperatorForKind(definition, kind)) &&
          convertConditionStep(step, stepIndex, definition.key, context) !==
            null),
    )
    .map((definition) => definition.key);
};

// The label of an operator, as the first transform that declares it says it.
export const conditionOperatorLabel = (
  operator: ConditionOperator,
  context: ConditionContext,
  step?: AdapterStep,
): string =>
  conditionOperatorDefinitions(knownAdapters(context, step)).find(
    (definition) => definition.key === operator,
  )?.label ?? operator;

// The fields that a condition can test: the ones that the transforms of the
// condition row offer for their primary input, each once. A field that the
// server describes in two shapes is listed once, by its label (see
// conditionFieldIn).
export const conditionFieldCandidates = (
  context: ConditionContext,
  emptyAllowed: boolean = false,
): SlotCandidate[] => {
  const candidates = new Map<string, SlotCandidate>();
  conditionAdapters(
    context.suggestions.map((suggestion) => suggestion.adapter),
  ).forEach((adapter) => {
    const slot = inputSlot(adapter, getPrimaryInputName(adapter));
    (slot ? offeredCandidates(slot, emptyAllowed) : []).forEach((candidate) => {
      if (!candidates.has(candidate.label)) {
        candidates.set(candidate.label, candidate);
      }
    });
  });
  return [...candidates.values()];
};

// The operator that a new condition starts with: the first one of the
// lightest condition (see createConditionStep). `null` when no condition is
// offered.
const newConditionOperator = (
  context: ConditionContext,
): ConditionOperator | null => {
  const step = createConditionStep(context);
  return step ? conditionOperatorOf(step, 0, context.propSchema) : null;
};

// The operator that a new condition gets for a kind of field: the first one
// that declares itself the default for that kind (see
// ConditionOperatorDeclaration.defaultFor). `undefined` when none does: the
// condition keeps the operator that it starts with.
const defaultOperatorFor = (
  kind: FieldValueKind,
  adapters: AdapterDefinition[],
): ConditionOperator | undefined =>
  conditionOperatorDefinitions(adapters).find((definition) =>
    definition.defaultFor?.includes(kind),
  )?.key;

// Picks the field that a condition step tests. The step keeps its transform
// when that offers the field (what the field is compared with is aligned,
// see bindSlotToCandidate). Otherwise it becomes the first operator for the
// kind of the field that a transform which is offered stores for it: Is on
// for a checkbox, else Is set.
// A new condition (no field yet, and the operator that it starts with) gets
// the operator that the transforms declare as the default for the kind of
// the field: "is on" for a checkbox, "is in the past" for a date where the
// Time-based Transforms module is on, "is greater than" for a number where
// Compare numbers is offered.
// A checkbox that replaces another field of "is set" or "is not set" becomes
// "is on" or "is off": an unchecked box holds `false`, which is a value, so
// "is set" would be true for it too. "is set" stays available in the
// operator list for a checkbox.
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
  if (subject.kind === 'none' && operator === newConditionOperator(context)) {
    const preferred = defaultOperatorFor(
      conditionFieldKind(candidate, context),
      knownAdapters(context, step),
    );
    const next =
      preferred === undefined || preferred === operator
        ? null
        : convertConditionStep(step, stepIndex, preferred, context, candidate);
    if (next) {
      return next;
    }
  }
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
  const kind = conditionFieldKind(candidate, context);
  for (const definition of conditionOperatorDefinitions(
    knownAdapters(context, step),
  ).filter((item) => isOperatorForKind(item, kind))) {
    const next = convertConditionStep(
      step,
      stepIndex,
      definition.key,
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
  const [adapter] = conditionAdapters(
    context.suggestions.map((suggestion) => suggestion.adapter),
  );
  const suggestion = context.suggestions.find(
    (item) => item.adapter.id === adapter?.id,
  );
  if (!suggestion) {
    return null;
  }
  const step = createStep(suggestion);
  if (conditionOperatorOf(step, 0, context.propSchema) !== null) {
    return step;
  }
  const [operator] = operatorKeysOf(suggestion.adapter);
  return (
    (operator === undefined
      ? null
      : convertConditionStep(step, 0, operator, context)) ?? step
  );
};

// A transform that is added as the first step to a prop that is linked to
// a field as it is, reading that field: a condition tests it, with the
// operator that a new condition has for its kind (see pickConditionField),
// and another transform reads it in its primary input (see
// withPrimaryField). The step as it is when the transform cannot read it.
export const withFirstStepField = (
  step: AdapterStep,
  field: PropSource,
  context: ConditionContext,
): AdapterStep => {
  if (conditionOperatorOf(step, 0, context.propSchema) === null) {
    return withPrimaryField(step, field);
  }
  const candidate = conditionFieldCandidates(context, true).find((item) =>
    sameSource(item.source, field),
  );
  return candidate ? pickConditionField(step, 0, candidate, context) : step;
};

// The fields that the first step of the steps can read in its input that
// reads the field: the fields of a condition (see conditionFieldCandidates),
// or the fields that the primary input of another transform offers. None
// when that step does not read a field there: a Compose text, a primary
// input that holds a typed value, no step.
export const firstStepFieldCandidates = (
  steps: AdapterStep[],
  context: ConditionContext,
): SlotCandidate[] => {
  const [step] = steps;
  if (!step || isPatternAdapter(step.adapter)) {
    return [];
  }
  const emptyAllowed = !stepMustHaveValue(steps, 0);
  if (conditionOperatorOf(step, 0, context.propSchema) !== null) {
    return conditionFieldCandidates(context, emptyAllowed);
  }
  const primary = getPrimaryInputName(step.adapter);
  const slot = inputSlot(step.adapter, primary);
  return slot && step.bindings[primary]?.mode === 'field'
    ? offeredCandidates(slot, emptyAllowed)
    : [];
};

// The steps with another field in the input of their first step that reads
// the field (see firstStepFieldCandidates), as the field row of the panel
// picks it. The field of a condition is picked as the condition row picks
// it (see pickConditionField). Everything else of the steps is kept: the
// operator, the value to compare with, `then` and `else`, the settings.
// `null` when the first step cannot read that field there: the field row
// then applies the field as the field menu does.
export const withFirstStepFieldReplaced = (
  steps: AdapterStep[],
  field: { source: PropSource; label: string },
  context: ConditionContext,
): AdapterStep[] | null => {
  const [step, ...rest] = steps;
  const candidate = firstStepFieldCandidates(steps, context).find(
    (item) =>
      sameSource(item.source, field.source) || item.label === field.label,
  );
  if (!step || !candidate) {
    return null;
  }
  if (conditionOperatorOf(step, 0, context.propSchema) !== null) {
    return normalizeChainSteps([
      pickConditionField(step, 0, candidate, context),
      ...rest,
    ]);
  }
  const primary = getPrimaryInputName(step.adapter);
  return normalizeChainSteps([
    bindSlotToCandidate(
      {
        ...step,
        bindings: {
          ...step.bindings,
          [primary]: { ...step.bindings[primary], enabled: true },
        },
      },
      0,
      primary,
      candidate,
    ),
    ...rest,
  ]);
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
  return step.adapter.condition?.operand === slotName ? 'Value' : null;
};

// The inputs of a step that the condition row shows in its first line or
// not at all: the field, and the settings that the operator decides. Is on
// and Is off also decide what the field is compared with.
export const conditionRowOwnInputs = (
  step: AdapterStep,
  operator: ConditionOperator,
): string[] => {
  const operand = step.adapter.condition?.operand;
  return [
    getPrimaryInputName(step.adapter),
    ...conditionSettingInputs(step.adapter),
    ...(operand !== undefined &&
    step.adapter.condition?.operators[operator]?.operandValue !== undefined
      ? [operand]
      : []),
  ];
};

// The field that the first step of the steps reads, by the last part of its
// label: the first field of its text, or of its inputs, as the field row
// names it (see stepsFieldSource). `null` when it reads none.
const firstFieldLabel = (step: AdapterStep): string | null => {
  const part = step.parts?.find((item) => item.kind === 'field');
  if (part?.kind === 'field') {
    return candidateShortLabel(part.label);
  }
  for (const slot of step.adapter.inputs) {
    const binding = step.bindings[slot.name];
    if (binding?.enabled && binding.mode === 'field') {
      const candidate = slot.candidates.find(
        (item) => item.id === binding.candidateId,
      );
      return candidate ? candidateShortLabel(candidate.label) : null;
    }
  }
  return null;
};

// What a condition step compares its field with, in words: a typed value (a
// text in quotes, a value of a list field or a checkbox by its label) or a
// field. `null` when the operator decides it, or it is not set.
const conditionOperandText = (
  step: AdapterStep,
  operator: ConditionOperator,
): string | null => {
  const { condition } = step.adapter;
  if (
    !condition?.operand ||
    condition.operators[operator]?.operandValue !== undefined
  ) {
    return null;
  }
  const binding = step.bindings[condition.operand];
  if (!binding?.enabled) {
    return null;
  }
  if (binding.mode === 'field') {
    const candidate = inputSlot(
      step.adapter,
      condition.operand,
    )?.candidates.find((item) => item.id === binding.candidateId);
    return candidate ? candidateShortLabel(candidate.label) : null;
  }
  const { value } = binding;
  if (typeof value === 'number') {
    return String(value);
  }
  if (typeof value !== 'string' || value === '') {
    return null;
  }
  const choice = comparedValueChoices(step, 0)?.find(
    (item) => item.value === value,
  );
  return `\u201c${choice?.label ?? value}\u201d`;
};

// What a first step that the condition row shows tests, after its field:
// its operator and what it compares the field with ("is set", "equals
// “News”"). `null` for any other step.
const conditionPhrase = (
  step: AdapterStep,
  context: ConditionContext,
): string | null => {
  const operator = conditionOperatorOf(step, 0, context.propSchema);
  if (operator === null) {
    return null;
  }
  const operand = conditionOperandText(step, operator);
  return [
    conditionOperatorLabel(operator, context, step),
    ...(operand === null ? [] : [operand]),
  ].join(' ');
};

// What the transform that reads the field does, for the badge, which names
// the field: a first step that the condition row shows says what it tests,
// with a capital ("Is on", "Equals “News”"). `null` for any other step: the
// badge names it by the label that the server gives it.
export const conditionHint = (
  step: AdapterStep,
  context: ConditionContext,
): string | null => {
  const phrase = conditionPhrase(step, context);
  return phrase === null
    ? null
    : phrase.charAt(0).toUpperCase() + phrase.slice(1);
};

// What the prop shows, in words, for the title of the panel: the field that
// the steps read, and what they do with it. A first step that the condition
// row shows says what it tests ("Sponsor is set", "Price is greater than
// 5"). Any other step adds its label ("Updated, Date conversion"). `null`
// when there is no step, or the first step is a condition without a field.
export const stepsOutcome = (
  steps: AdapterStep[],
  context: ConditionContext,
): string | null => {
  const [step, ...rest] = steps;
  if (!step) {
    return null;
  }
  const field = firstFieldLabel(step);
  const phrase = conditionPhrase(step, context);
  let first: string;
  if (phrase !== null) {
    if (field === null) {
      return null;
    }
    first = `${field} ${phrase}`;
  } else {
    first = field === null ? step.label : `${field}, ${step.label}`;
  }
  return [
    first,
    ...rest.map((later, index) =>
      stepDisplayLabel(later, index + 1, context.propSchema),
    ),
  ].join(', ');
};
