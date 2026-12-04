/**
 * The values that a compared value or a Mapping case can be picked from,
 * and binding an input of a step to a field.
 */

import { getPrimaryInputName, stepChainInputName } from './chain';
import { mappingRowHasOutput } from './mapping';
import { isConditionOperandSlot } from './slots';

import type {
  AdapterDefinition,
  AdapterInputSlot,
  AdapterStep,
  SlotCandidate,
  SlotSchema,
} from './types';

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

// The words of a prop name that say that the prop shows or hides something:
// its true value is "Shown" (or "Hidden").
const SHOWS_WORDS = ['visible', 'show', 'shown', 'display', 'displayed'];
const HIDES_WORDS = ['hidden', 'hide', 'invisible'];

// A value of a prop as the author reads it, for the preview: a boolean by
// what it means for the prop (Shown or Hidden for a prop named for it, such
// as `visible` or `showBadge`, else On or Off), an allowed value by its label
// (`meta:enum`, which the server adds to the schema of the prop), a text as
// it is. `raw` is the value as it is stored when the text says it in other
// words, else `null`.
export const propValueText = (
  value: unknown,
  schema: SlotSchema | undefined,
  propName: string,
): { text: string; raw: string | null } => {
  const raw = typeof value === 'string' ? value : (JSON.stringify(value) ?? '');
  if (typeof value === 'boolean') {
    const words = propName
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .toLowerCase()
      .split(/[^a-z]+/);
    const shows = words.some((word) => SHOWS_WORDS.includes(word));
    const hides = words.some((word) => HIDES_WORDS.includes(word));
    const text = shows
      ? value
        ? 'Shown'
        : 'Hidden'
      : hides
        ? value
          ? 'Hidden'
          : 'Shown'
        : value
          ? 'On'
          : 'Off';
    return { text, raw };
  }
  const labels = schema?.['meta:enum'];
  if (
    (typeof value === 'string' || typeof value === 'number') &&
    labels !== null &&
    typeof labels === 'object'
  ) {
    const label = (labels as Record<string, unknown>)[String(value)];
    if (typeof label === 'string' && label !== raw) {
      return { text: label, raw };
    }
  }
  return { text: raw, raw: null };
};
