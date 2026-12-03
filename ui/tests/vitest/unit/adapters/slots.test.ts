// cspell:ignore plik pliki plików
import { describe, expect, it } from 'vitest';
import { catalogAdapter } from '@tests/vitest/fixtures/adapterCatalog';
import {
  altCandidate,
  equalsSuggestion,
  integerMappingSuggestion,
  makeMappingSlots,
  makeSlot,
  mappingSuggestion,
  titleCandidate,
} from '@tests/vitest/fixtures/adapterSuggestions';
import {
  integerStatic,
  stringStatic,
} from '@tests/vitest/fixtures/propSources';

import {
  candidateCanBeEmpty,
  combineHasContent,
  createStep,
  defaultBindingForSlot,
  isAdapterConfigurable,
  isChainComplete,
  isSlotApplicable,
  isSlotRequired,
  joinPluralForms,
  nestedTransformMustHaveValue,
  offeredCandidates,
  pluralFormLabel,
  pluralFormsComplete,
  slotDefaultValue,
  slotHoldsFieldThatCanBeEmpty,
  slotOnlyListsFieldsThatCanBeEmpty,
  sourceToSteps,
  splitPluralForms,
  stepMustHaveValue,
  stepsToSource,
  supportsLiteralBinding,
} from '@/components/form/components/drupal/adapterSource';

import type {
  AdapterInputSlot,
  AdapterStep,
  AdapterSuggestion,
  CombinePart,
  SlotCandidate,
} from '@/components/form/components/drupal/adapterSource';

// Transforms as the server offers them for a REQUIRED text prop: an input
// whose empty value would leave the prop without a value only offers the
// candidates that are never empty.
describe('fields that can be empty', () => {
  const priceCandidate = {
    id: 'candidate-price',
    label: 'Price',
    source: {
      sourceType: 'entity-field',
      expression: 'ℹ︎␜entity:node:article␝field_price␞␟value',
    },
    schema: { type: 'integer' },
    required: true,
  };
  const salePriceCandidate = {
    id: 'candidate-sale-price',
    label: 'Sale price',
    source: {
      sourceType: 'entity-field',
      expression: 'ℹ︎␜entity:node:article␝field_sale_price␞␟value',
    },
    schema: { type: 'integer' },
    required: false,
  };
  const numbers = [priceCandidate, salePriceCandidate];
  const texts = [titleCandidate, altCandidate];
  // An empty number formats to nothing.
  const formatNumberSuggestion: AdapterSuggestion = {
    id: 'suggestion-format-number',
    label: 'Format number',
    adapter: catalogAdapter({
      id: 'format_number',
      inputs: [
        makeSlot('number', true, {
          schema: { type: 'number' },
          candidates: numbers,
          requiredCandidatesOnly: true,
        }),
      ],
    }),
  };
  // An empty value is what Fallback handles; its default must have a value.
  const requiredFallbackSuggestion: AdapterSuggestion = {
    id: 'suggestion-fallback',
    label: 'Fallback',
    adapter: catalogAdapter({
      id: 'fallback',
      inputs: [
        makeSlot('value', true, {
          mirrorsOutput: true,
          schema: { type: 'string' },
          candidates: texts,
        }),
        makeSlot('default', true, {
          mirrorsOutput: true,
          schema: { type: 'string' },
          candidates: texts,
          requiredCandidatesOnly: true,
        }),
      ],
    }),
  };
  const requiredCombineSuggestion: AdapterSuggestion = {
    id: 'suggestion-combine',
    label: 'Compose text',
    adapter: catalogAdapter({
      id: 'combine',
      inputs: [
        makeSlot('text_1', true, {
          schema: { type: 'string' },
          candidates: texts,
          requiredCandidatesOnly: true,
        }),
        makeSlot('text_2', false, {
          schema: { type: 'string' },
          candidates: texts,
        }),
        makeSlot('pattern', false, { candidates: [] }),
      ],
    }),
  };
  const bind = (candidate: SlotCandidate) => ({
    mode: 'field' as const,
    enabled: true,
    candidateId: candidate.id,
    source: candidate.source,
  });
  const formatStep = (candidate: SlotCandidate = salePriceCandidate) => {
    const step = createStep(formatNumberSuggestion);
    step.bindings.number = bind(candidate);
    return step;
  };
  const fallbackStep = () => {
    const step = createStep(requiredFallbackSuggestion);
    step.bindings.default = { mode: 'literal', enabled: true, value: 'n/a' };
    return step;
  };
  const altPill: CombinePart = {
    kind: 'field',
    label: 'Alternative text',
    source: altCandidate.source,
    candidateId: altCandidate.id,
  };

  it('reads from the candidate whether its value can be empty', () => {
    expect(candidateCanBeEmpty(priceCandidate)).toBe(false);
    expect(candidateCanBeEmpty(salePriceCandidate)).toBe(true);
    // A candidate the server says nothing about.
    expect(
      candidateCanBeEmpty({
        id: 'x',
        label: 'X',
        source: titleCandidate.source,
      }),
    ).toBe(true);
  });

  it('offers only the candidates that are never empty where the slot says so', () => {
    const [number] = formatNumberSuggestion.adapter.inputs;
    expect(offeredCandidates(number)).toEqual([priceCandidate]);
    // The slots that share a list of candidates share what they offer.
    expect(offeredCandidates({ ...number, name: 'other' })).toBe(
      offeredCandidates(number),
    );
    // A later step handles an empty value: every candidate is offered.
    expect(offeredCandidates(number, true)).toBe(number.candidates);
    // A slot that tolerates an empty value always offers every candidate.
    const [value, fallbackDefault] = requiredFallbackSuggestion.adapter.inputs;
    expect(offeredCandidates(value)).toBe(value.candidates);
    expect(offeredCandidates(fallbackDefault)).toEqual([titleCandidate]);
  });

  it('lets the output of a step be empty when a later step handles that', () => {
    // The output of the only step is the value of the prop.
    expect(stepMustHaveValue([formatStep()], 0)).toBe(true);
    // Fallback receives the output in an input that tolerates an empty value.
    const chain = [formatStep(), fallbackStep()];
    expect(stepMustHaveValue(chain, 0)).toBe(false);
    expect(stepMustHaveValue(chain, 1)).toBe(true);
    // Compose text passes an empty value on: its pill of the previous step
    // can be stored as text_1, which only offers what is never empty.
    const combineStep = createStep(requiredCombineSuggestion);
    expect(stepMustHaveValue([formatStep(), combineStep], 0)).toBe(true);
    // … unless a step after it handles the empty value.
    const longChain = [formatStep(), combineStep, fallbackStep()];
    expect(stepMustHaveValue(longChain, 0)).toBe(false);
    expect(stepMustHaveValue(longChain, 1)).toBe(false);
    expect(stepMustHaveValue(longChain, 2)).toBe(true);
  });

  it('accepts a field that can be empty in an early step only', () => {
    const [number] = formatNumberSuggestion.adapter.inputs;
    const step = formatStep();
    // As the only step, the optional sale price leaves the prop empty.
    expect(
      slotHoldsFieldThatCanBeEmpty(number, step.bindings.number, true),
    ).toBe(true);
    expect(isChainComplete([step])).toBe(false);
    // A field that is never empty is fine.
    expect(isChainComplete([formatStep(priceCandidate)])).toBe(true);
    // A Fallback step after it supplies a value.
    const chain = [step, fallbackStep()];
    expect(
      slotHoldsFieldThatCanBeEmpty(number, step.bindings.number, false),
    ).toBe(false);
    expect(isChainComplete(chain)).toBe(true);
    expect(stepsToSource(chain)).toEqual({
      sourceType: 'adapter:fallback',
      adapterInputs: {
        value: {
          sourceType: 'adapter:format_number',
          adapterInputs: { number: salePriceCandidate.source },
        },
        default: { ...stringStatic, value: 'n/a' },
      },
    });
    // The same holds for the slots of the last step: its default must have
    // a value.
    const emptyDefault = fallbackStep();
    emptyDefault.bindings.default = bind(altCandidate);
    expect(isChainComplete([step, emptyDefault])).toBe(false);
    // A bound source that is not one of the candidates is not judged.
    const unknown = formatStep();
    unknown.bindings.number = {
      mode: 'field',
      enabled: true,
      source: salePriceCandidate.source,
    };
    expect(isChainComplete([unknown])).toBe(true);
  });

  it('starts on the field picker when every field of the primary input can be empty', () => {
    // The server offers Format number for a required prop of a bundle whose
    // numbers are all optional: the chain needs a later step.
    const optionalOnly: AdapterSuggestion = {
      ...formatNumberSuggestion,
      adapter: catalogAdapter({
        id: 'format_number',
        inputs: [
          makeSlot('number', true, {
            schema: { type: 'number' },
            candidates: [salePriceCandidate],
            requiredCandidatesOnly: true,
          }),
          makeSlot('prefix', false, {
            schema: { type: 'string' },
            candidates: [],
          }),
        ],
      }),
    };
    const [number, prefix] = optionalOnly.adapter.inputs;
    expect(isAdapterConfigurable(optionalOnly.adapter)).toBe(true);
    // As the only step the input lists a field, but offers none.
    expect(offeredCandidates(number)).toEqual([]);
    expect(slotOnlyListsFieldsThatCanBeEmpty(number)).toBe(true);
    const step = createStep(optionalOnly);
    // It still opens on the field picker, which says what is missing.
    expect(step.bindings.number.mode).toBe('field');
    expect(isChainComplete([step])).toBe(false);
    // A Fallback step after it: the field is offered and can be applied.
    const chain = [step, fallbackStep()];
    const emptyAllowed = !stepMustHaveValue(chain, 0);
    expect(offeredCandidates(number, emptyAllowed)).toEqual([
      salePriceCandidate,
    ]);
    expect(slotOnlyListsFieldsThatCanBeEmpty(number, emptyAllowed)).toBe(false);
    step.bindings.number = bind(salePriceCandidate);
    expect(isChainComplete(chain)).toBe(true);
    // A slot that offers a field, and a setting, are no such slots.
    expect(
      slotOnlyListsFieldsThatCanBeEmpty(
        formatNumberSuggestion.adapter.inputs[0],
      ),
    ).toBe(false);
    expect(slotOnlyListsFieldsThatCanBeEmpty(prefix)).toBe(false);
    expect(step.bindings.prefix.mode).toBe('literal');
    // Any other input that offers no field opens on its literal editor: the
    // default of a Fallback when every text field can be empty.
    const fallback = {
      id: 'fallback',
      inputs: requiredFallbackSuggestion.adapter.inputs.map((slot) => ({
        ...slot,
        candidates: [altCandidate],
      })),
    };
    expect(defaultBindingForSlot(fallback, fallback.inputs[0]).mode).toBe(
      'field',
    );
    expect(defaultBindingForSlot(fallback, fallback.inputs[1]).mode).toBe(
      'literal',
    );
  });

  it('reads a stored field that can be empty as its candidate', () => {
    const stored = {
      sourceType: 'adapter:fallback',
      adapterInputs: {
        value: {
          sourceType: 'adapter:format_number',
          adapterInputs: { number: salePriceCandidate.source },
        },
        default: { ...stringStatic, value: 'n/a' },
      },
    };
    const steps = sourceToSteps(stored, [
      formatNumberSuggestion,
      requiredFallbackSuggestion,
    ]);
    expect(steps?.[0].bindings.number.candidateId).toBe(salePriceCandidate.id);
    expect(isChainComplete(steps ?? [])).toBe(true);
    expect(stepsToSource(steps ?? [])).toEqual(stored);
    // Without the Fallback step the chain cannot be applied.
    expect(isChainComplete((steps ?? []).slice(0, 1))).toBe(false);
  });

  it('composes text of fields that can be empty when a later step handles that', () => {
    const step = createStep(requiredCombineSuggestion);
    step.parts = [{ kind: 'text', text: 'Photo: ' }, altPill];
    expect(isChainComplete([step])).toBe(false);
    expect(isChainComplete([step, fallbackStep()])).toBe(true);
    // A step that passes the empty value on does not help.
    const next = createStep(requiredCombineSuggestion);
    next.parts = [{ kind: 'previous' }, { kind: 'text', text: '!' }];
    expect(isChainComplete([step, next])).toBe(false);
    expect(isChainComplete([step, next, fallbackStep()])).toBe(true);
  });

  it('requires a value of the previous step in an input that must not be empty', () => {
    // The server evaluates `then`, `else` and `default` of a required prop
    // as required, and hands that down into a transform they hold.
    const mustNotBeEmpty = {
      mirrorsOutput: true,
      schema: { type: 'string' },
      candidates: texts,
      requiredCandidatesOnly: true,
    };
    const requiredEqualsSuggestion: AdapterSuggestion = {
      id: 'suggestion-equals',
      label: 'Equals',
      adapter: catalogAdapter({
        id: 'equals',
        inputs: [
          makeSlot('value', true, { candidates: texts }),
          makeSlot('comparison', true, { candidates: texts }),
          makeSlot('then', true, mustNotBeEmpty),
          makeSlot('else', true, mustNotBeEmpty),
        ],
      }),
    };
    // Fallback with the previous step as its value handles an empty value…
    const inValue = fallbackStep();
    expect(stepMustHaveValue([formatStep(), inValue], 0)).toBe(false);
    expect(isChainComplete([formatStep(), inValue])).toBe(true);
    // … but not with the previous step as its default: "the alternative
    // text, or else the sale price" is empty when both are.
    const inDefault = createStep(requiredFallbackSuggestion);
    inDefault.chainInput = 'default';
    inDefault.bindings.value = bind(altCandidate);
    expect(stepMustHaveValue([formatStep(), inDefault], 0)).toBe(true);
    expect(isChainComplete([formatStep(), inDefault])).toBe(false);
    expect(isChainComplete([formatStep(priceCandidate), inDefault])).toBe(true);
    // The same for a branch of a condition.
    const condition = (chainInput: string) => {
      const step = createStep(requiredEqualsSuggestion);
      step.chainInput = chainInput;
      step.bindings.value = bind(altCandidate);
      step.bindings.comparison = { mode: 'literal', enabled: true, value: 'x' };
      step.bindings.then = { mode: 'literal', enabled: true, value: 'Yes' };
      step.bindings.else = { mode: 'literal', enabled: true, value: 'No' };
      return step;
    };
    ['then', 'else'].forEach((chainInput) => {
      const chain = [formatStep(), condition(chainInput)];
      expect(stepMustHaveValue(chain, 0)).toBe(true);
      expect(isChainComplete(chain)).toBe(false);
      expect(
        isChainComplete([formatStep(priceCandidate), condition(chainInput)]),
      ).toBe(true);
      // A Compose text of optional fields is as empty as they are.
      const composed = createStep(requiredCombineSuggestion);
      composed.parts = [{ kind: 'text', text: 'Photo: ' }, altPill];
      expect(isChainComplete([composed, condition(chainInput)])).toBe(false);
    });
    // The value that a condition tests may be empty: the previous step there
    // may be too.
    const tested = [formatStep(), condition('value')];
    expect(stepMustHaveValue(tested, 0)).toBe(false);
    expect(isChainComplete(tested)).toBe(true);
    // A step in between passes "must have a value" on through its own input
    // for the previous step.
    const longChain = [formatStep(), inValue, condition('then')];
    expect(stepMustHaveValue(longChain, 0)).toBe(false);
    expect(stepMustHaveValue(longChain, 1)).toBe(true);
    expect(
      stepMustHaveValue([formatStep(), inDefault, condition('then')], 0),
    ).toBe(true);
  });

  it('requires a value of the transform in a branch that must not be empty', () => {
    // A branch of a required prop only offers the fields that are never
    // empty. The transform in it must have a value too.
    const mustNotBeEmpty = {
      mirrorsOutput: true,
      schema: { type: 'string' },
      candidates: texts,
      requiredCandidatesOnly: true,
    };
    const valueSlot = makeSlot('value', true, { candidates: texts });
    const thenSlot = makeSlot('then', true, mustNotBeEmpty);
    expect(nestedTransformMustHaveValue(thenSlot, true)).toBe(true);
    // Not when the output of the step may be empty, and not for an input
    // that tolerates an empty value.
    expect(nestedTransformMustHaveValue(thenSlot, false)).toBe(false);
    expect(nestedTransformMustHaveValue(valueSlot, true)).toBe(false);

    const requiredEqualsSuggestion: AdapterSuggestion = {
      id: 'suggestion-equals',
      label: 'Equals',
      adapter: catalogAdapter({
        id: 'equals',
        inputs: [
          valueSlot,
          makeSlot('comparison', true, { candidates: texts }),
          thenSlot,
          makeSlot('else', true, mustNotBeEmpty),
        ],
      }),
    };
    // "If the formatted price equals x then Yes, else …" with a transform
    // in `else`.
    const condition = (nested: AdapterStep) => {
      const step = createStep(requiredEqualsSuggestion);
      step.chainInput = 'value';
      step.bindings.comparison = { mode: 'literal', enabled: true, value: 'x' };
      step.bindings.then = { mode: 'literal', enabled: true, value: 'Yes' };
      step.bindings.else = { mode: 'transform', enabled: true, nested };
      return step;
    };
    // Format number of a field that can be empty is empty with it.
    expect(isChainComplete([formatStep(), condition(formatStep())])).toBe(
      false,
    );
    expect(
      isChainComplete([formatStep(), condition(formatStep(priceCandidate))]),
    ).toBe(true);
    // A Compose text of optional fields is as empty as they are.
    const composed = createStep(requiredCombineSuggestion);
    composed.parts = [{ kind: 'text', text: 'Photo: ' }, altPill];
    expect(isChainComplete([formatStep(), condition(composed)])).toBe(false);
    composed.parts = [{ kind: 'text', text: 'Photo' }];
    expect(isChainComplete([formatStep(), condition(composed)])).toBe(true);
    // A Fallback in the branch handles its own empty value.
    const fallback = fallbackStep();
    fallback.bindings.value = bind(altCandidate);
    expect(isChainComplete([formatStep(), condition(fallback)])).toBe(true);
    // When a later step handles an empty value of the condition, its
    // branches may be empty, and so may the transform in one.
    const handled = [formatStep(), condition(formatStep()), fallbackStep()];
    expect(stepMustHaveValue(handled, 1)).toBe(false);
    expect(isChainComplete(handled)).toBe(true);
  });

  it('lets a transform pill be empty, also for a required prop', () => {
    // The server evaluates `text_1` of a required prop as required, and
    // every other text input as one that tolerates an empty value. The pill
    // of the previous step is never empty, so it is stored as `text_1`.
    const composed = (pill: AdapterStep) => {
      const step = createStep(requiredCombineSuggestion);
      step.parts = [
        { kind: 'previous' },
        { kind: 'text', text: ' – ' },
        { kind: 'transform', step: pill },
      ];
      return step;
    };
    // Format number of a field that can be empty: not as the step of a
    // required prop, but as a transform pill.
    expect(isChainComplete([formatStep()])).toBe(false);
    const steps = [formatStep(priceCandidate), composed(formatStep())];
    expect(isChainComplete(steps)).toBe(true);
    expect(stepsToSource(steps)?.adapterInputs).toEqual({
      pattern: { ...stringStatic, value: '{1} – {2}' },
      text_1: {
        sourceType: 'adapter:format_number',
        adapterInputs: { number: priceCandidate.source },
      },
      text_2: {
        sourceType: 'adapter:format_number',
        adapterInputs: { number: salePriceCandidate.source },
      },
    });
    // The previous step must still have a value: it can be `text_1`.
    expect(isChainComplete([formatStep(), composed(formatStep())])).toBe(false);
    // A transform pill is not a part that is never empty.
    expect(
      combineHasContent(
        [{ kind: 'transform', step: formatStep(priceCandidate) }],
        requiredCombineSuggestion.adapter.inputs,
      ),
    ).toBe(false);
  });
});

describe('inputs that the panel knows more about', () => {
  const listStatic = {
    sourceType: 'static:field_item:list_string',
    expression: 'ℹ︎list_string␟value',
    value: null,
  };
  const setting = (
    name: string,
    required: boolean,
    schema: AdapterInputSlot['schema'],
    template = listStatic,
  ) => makeSlot(name, required, { schema, candidates: [], static: template });
  const mirror = { mirrorsOutput: true, schema: { type: 'string' } };
  const dateConditionSuggestion: AdapterSuggestion = {
    id: 'suggestion-date-condition',
    label: 'Compare date with now',
    adapter: catalogAdapter({
      id: 'date_condition',
      inputs: [
        makeSlot('date', true, {
          schema: { type: 'string', format: 'date-time' },
        }),
        setting('condition', true, {
          type: 'string',
          enum: ['is_past', 'is_future', 'within_next', 'within_last'],
        }),
        setting('days', false, { type: 'integer', minimum: 0 }, integerStatic),
        makeSlot('then', true, mirror),
        makeSlot('else', false, mirror),
      ],
    }),
  };
  const formatNumberSuggestion: AdapterSuggestion = {
    id: 'suggestion-format-number',
    label: 'Format number',
    adapter: catalogAdapter({
      id: 'format_number',
      inputs: [
        makeSlot('number', true, { schema: { type: 'number' } }),
        setting(
          'decimals',
          false,
          { type: 'integer', minimum: 0, maximum: 6 },
          integerStatic,
        ),
        setting('thousands_separator', false, {
          type: 'string',
          enum: ['language', 'comma', 'period', 'space', 'apostrophe', 'none'],
        }),
        setting('decimal_separator', false, {
          type: 'string',
          enum: ['language', 'period', 'comma'],
        }),
        setting('prefix', false, { type: 'string' }, stringStatic),
      ],
    }),
  };
  const slotOf = (step: AdapterStep, name: string) =>
    step.adapter.inputs.find((slot) => slot.name === name)!;
  const titleBinding = {
    mode: 'field' as const,
    enabled: true,
    candidateId: titleCandidate.id,
    source: titleCandidate.source,
  };
  const dateConditionStep = (condition: string) => {
    const step = createStep(dateConditionSuggestion);
    step.bindings.date = titleBinding;
    step.bindings.condition = {
      mode: 'literal',
      enabled: true,
      value: condition,
    };
    step.bindings.then = { mode: 'literal', enabled: true, value: 'Soon' };
    return step;
  };

  it('asks for the days of a date condition that counts days only', () => {
    const past = dateConditionStep('is_past');
    const days = slotOf(past, 'days');
    expect(isSlotApplicable(past, days)).toBe(false);
    expect(isSlotRequired(past, days)).toBe(false);
    expect(isChainComplete([past])).toBe(true);

    const within = dateConditionStep('within_next');
    expect(isSlotApplicable(within, days)).toBe(true);
    // The adapter would count 1 day: the panel asks for the number.
    expect(isSlotRequired(within, days)).toBe(true);
    expect(isChainComplete([within])).toBe(false);
    // The input is written without having been revealed first.
    within.bindings.days = { ...within.bindings.days, value: 7 };
    expect(within.bindings.days.enabled).toBe(false);
    expect(isChainComplete([within])).toBe(true);
    expect(stepsToSource([within])).toEqual({
      sourceType: 'adapter:date_condition',
      adapterInputs: {
        date: titleCandidate.source,
        condition: { ...listStatic, value: 'within_next' },
        days: { ...integerStatic, value: 7 },
        then: { ...stringStatic, value: 'Soon' },
      },
    });
    expect(isSlotRequired(dateConditionStep('within_last'), days)).toBe(true);
    // Every other input applies whatever the configuration.
    expect(isSlotApplicable(past, slotOf(past, 'else'))).toBe(true);
    expect(isSlotRequired(past, slotOf(past, 'else'))).toBe(false);
    expect(isSlotRequired(past, slotOf(past, 'then'))).toBe(true);
  });

  it('applies an input while the input it depends on holds its default', () => {
    // A condition whose declared default counts days: the panel does not
    // store the default, and the days still apply.
    const adapter = {
      ...dateConditionSuggestion.adapter,
      inputs: dateConditionSuggestion.adapter.inputs.map((slot) =>
        slot.name === 'condition'
          ? { ...slot, required: false, default: 'within_next' }
          : slot,
      ),
    };
    const step = createStep({ ...dateConditionSuggestion, adapter });
    step.bindings.date = titleBinding;
    step.bindings.then = { mode: 'literal', enabled: true, value: 'Soon' };
    step.bindings.condition = {
      mode: 'literal',
      enabled: false,
      value: undefined,
    };
    const days = slotOf(step, 'days');
    expect(isSlotApplicable(step, days)).toBe(true);
    expect(isSlotRequired(step, days)).toBe(true);
    expect(isChainComplete([step])).toBe(false);
    step.bindings.days = { mode: 'literal', enabled: true, value: 7 };
    expect(stepsToSource([step])?.adapterInputs).toEqual({
      date: titleCandidate.source,
      days: { ...integerStatic, value: 7 },
      then: { ...stringStatic, value: 'Soon' },
    });
    // A stored condition decides, not the default.
    step.bindings.condition = {
      mode: 'literal',
      enabled: true,
      value: 'is_past',
    };
    expect(isSlotApplicable(step, days)).toBe(false);
    // An input without a default that is not stored: the days do not apply.
    expect(isSlotApplicable(dateConditionStep('is_future'), days)).toBe(false);
  });

  it('does not write the days of a date condition that counts none', () => {
    const stored = {
      sourceType: 'adapter:date_condition',
      adapterInputs: {
        date: titleCandidate.source,
        condition: { ...listStatic, value: 'within_last' },
        days: { ...integerStatic, value: 3 },
        then: { ...stringStatic, value: 'New' },
      },
    };
    const [step] = sourceToSteps(stored, [dateConditionSuggestion])!;
    expect(stepsToSource([step])).toEqual(stored);
    // Another condition: the number stays in the panel, and is not written.
    step.bindings.condition = { ...step.bindings.condition, value: 'is_past' };
    expect(step.bindings.days.value).toBe(3);
    expect(isChainComplete([step])).toBe(true);
    expect(stepsToSource([step])?.adapterInputs).toEqual({
      date: titleCandidate.source,
      condition: { ...listStatic, value: 'is_past' },
      then: { ...stringStatic, value: 'New' },
    });
    // Back to a condition that counts days: the number is there again.
    step.bindings.condition = {
      ...step.bindings.condition,
      value: 'within_next',
    };
    expect(stepsToSource([step])?.adapterInputs.days).toEqual({
      ...integerStatic,
      value: 3,
    });
    // A stored condition without its days needs them before Apply.
    const withoutDays: Record<string, unknown> = { ...stored.adapterInputs };
    delete withoutDays.days;
    const [incomplete] = sourceToSteps(
      { ...stored, adapterInputs: withoutDays },
      [dateConditionSuggestion],
    )!;
    expect(isChainComplete([incomplete])).toBe(false);
  });

  it('knows the separators that Format number uses when none is stored', () => {
    const step = createStep(formatNumberSuggestion);
    step.bindings.number = titleBinding;
    const thousands = slotOf(step, 'thousands_separator');
    const decimal = slotOf(step, 'decimal_separator');
    // Both follow the language of the page.
    expect(slotDefaultValue(step, decimal)).toBe('language');
    expect(slotDefaultValue(step, thousands)).toBe('language');
    // The panel knows no default of any other input.
    expect(slotDefaultValue(step, slotOf(step, 'decimals'))).toBeUndefined();
    expect(slotDefaultValue(step, slotOf(step, 'prefix'))).toBeUndefined();
    // A default is shown, not stored.
    expect(stepsToSource([step])).toEqual({
      sourceType: 'adapter:format_number',
      adapterInputs: { number: titleCandidate.source },
    });
    // The adapter never defaults to the same character for both.
    step.bindings.decimal_separator = {
      mode: 'literal',
      enabled: true,
      value: 'comma',
    };
    expect(slotDefaultValue(step, thousands)).toBe('period');
    expect(stepsToSource([step])?.adapterInputs).toEqual({
      number: titleCandidate.source,
      decimal_separator: { ...listStatic, value: 'comma' },
    });
    step.bindings.decimal_separator = {
      mode: 'literal',
      enabled: true,
      value: 'period',
    };
    expect(slotDefaultValue(step, thousands)).toBe('comma');
    // A separator that is not written (its input was cleared) counts as the
    // default again.
    step.bindings.decimal_separator = {
      mode: 'literal',
      enabled: false,
      value: undefined,
    };
    expect(slotDefaultValue(step, thousands)).toBe('language');
    // The same the other way round.
    step.bindings.thousands_separator = {
      mode: 'literal',
      enabled: true,
      value: 'comma',
    };
    expect(slotDefaultValue(step, decimal)).toBe('period');
    step.bindings.thousands_separator = {
      mode: 'literal',
      enabled: true,
      value: 'space',
    };
    expect(slotDefaultValue(step, decimal)).toBe('language');
  });

  it('keeps a stored separator that equals the default', () => {
    const stored = {
      sourceType: 'adapter:format_number',
      adapterInputs: {
        number: titleCandidate.source,
        thousands_separator: { ...listStatic, value: 'language' },
      },
    };
    const [step] = sourceToSteps(stored, [formatNumberSuggestion])!;
    expect(step.bindings.thousands_separator).toEqual({
      mode: 'literal',
      enabled: true,
      value: 'language',
    });
    expect(stepsToSource([step])).toEqual(stored);
  });

  // The language of the template has two plural forms in the catalog of the
  // fixture, as English.
  const pluralSuggestion: AdapterSuggestion = {
    id: 'suggestion-plural',
    label: 'Singular or plural',
    adapter: catalogAdapter({
      id: 'plural',
      inputs: [
        makeSlot('count', true, { schema: { type: 'integer' } }),
        setting('forms', true, { type: 'string' }, stringStatic),
      ],
    }),
  };

  it('shows a text in each plural form, and stores them as one text', () => {
    const step = createStep(pluralSuggestion);
    step.bindings.count = titleBinding;
    const forms = slotOf(step, 'forms');
    expect(splitPluralForms(forms, undefined)).toEqual(['', '']);
    expect(pluralFormLabel(forms, 1)).toBe('First plural form');
    // Every form needs a text: a form of spaces is none.
    step.bindings.forms = {
      mode: 'literal',
      enabled: true,
      value: joinPluralForms(['@count review', ' ']),
    };
    expect(isChainComplete([step])).toBe(false);
    step.bindings.forms.value = joinPluralForms([' @count review', '']);
    expect(isChainComplete([step])).toBe(false);
    // A space is kept: a form can start with one.
    step.bindings.forms.value = joinPluralForms([
      ' @count review',
      ' @count reviews',
    ]);
    expect(isChainComplete([step])).toBe(true);
    expect(stepsToSource([step])?.adapterInputs.forms).toEqual({
      ...stringStatic,
      value: ' @count review\u0003 @count reviews',
    });
    // No text in any form is no text.
    expect(joinPluralForms(['', ''])).toBe('');
    // A stored text in more forms than the language of the template has
    // shows each of them.
    const polish = '@count plik\u0003@count pliki\u0003@count plików';
    expect(splitPluralForms(forms, polish)).toEqual([
      '@count plik',
      '@count pliki',
      '@count plików',
    ]);
    expect(pluralFormLabel(forms, 2)).toBe('Form 3');
    expect(pluralFormsComplete(forms, polish)).toBe(true);
    // In fewer forms: the other forms are empty, and need a text.
    expect(
      pluralFormsComplete({ pluralForms: ['One', 'Few', 'Many'] }, polish),
    ).toBe(true);
    expect(
      pluralFormsComplete(
        { pluralForms: ['One', 'Few', 'Many'] },
        '@count file\u0003@count files',
      ),
    ).toBe(false);
  });
});

describe('supportsLiteralBinding', () => {
  it('rejects slots without a static template', () => {
    expect(supportsLiteralBinding(makeSlot('x', true, { static: null }))).toBe(
      false,
    );
  });

  it('rejects object- and array-shaped slots', () => {
    expect(
      supportsLiteralBinding(
        makeSlot('x', true, { schema: { type: 'object' } }),
      ),
    ).toBe(false);
    expect(
      supportsLiteralBinding(
        makeSlot('x', true, { schema: { type: 'array' } }),
      ),
    ).toBe(false);
    expect(
      supportsLiteralBinding(
        makeSlot('x', true, {
          schema: { $ref: 'json-schema-definitions://canvas.module/image' },
        }),
      ),
    ).toBe(false);
  });

  it('accepts primitive and "any" shapes', () => {
    // A null schema means any value is accepted.
    expect(supportsLiteralBinding(makeSlot('x', true))).toBe(true);
    expect(
      supportsLiteralBinding(
        makeSlot('x', true, { schema: { type: 'string' } }),
      ),
    ).toBe(true);
    expect(
      supportsLiteralBinding(
        makeSlot('x', true, { schema: { type: 'boolean' } }),
      ),
    ).toBe(true);
  });
});

describe('isAdapterConfigurable', () => {
  const videoSlot = {
    mirrorsOutput: true,
    schema: { type: 'object' },
    candidates: [],
  };

  it('accepts an adapter whose required slots can all be populated', () => {
    expect(isAdapterConfigurable(equalsSuggestion.adapter)).toBe(true);
  });

  it('rejects a required slot without fields or a literal editor', () => {
    expect(
      isAdapterConfigurable({
        id: 'equals',
        inputs: [makeSlot('value', true), makeSlot('then', true, videoSlot)],
      }),
    ).toBe(false);
    // The same slot is no obstacle when it is optional.
    expect(
      isAdapterConfigurable({
        id: 'equals',
        inputs: [makeSlot('value', true), makeSlot('else', false, videoSlot)],
      }),
    ).toBe(true);
  });

  it('rejects a mapping whose outputs cannot be typed as text', () => {
    expect(
      isAdapterConfigurable(
        catalogAdapter({
          id: 'mapping',
          inputs: makeMappingSlots({ ...videoSlot, static: null }),
        }),
      ),
    ).toBe(false);
    expect(isAdapterConfigurable(mappingSuggestion.adapter)).toBe(true);
    expect(isAdapterConfigurable(integerMappingSuggestion.adapter)).toBe(true);
  });
});
