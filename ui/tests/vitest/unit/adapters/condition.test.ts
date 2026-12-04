import { describe, expect, it } from 'vitest';
import { withCatalog } from '@tests/vitest/fixtures/adapterCatalog';
import {
  altCandidate,
  fallbackSuggestion,
  makeSlot,
  wrapSuggestion,
} from '@tests/vitest/fixtures/adapterSuggestions';
import {
  booleanStatic,
  integerStatic,
  stringStatic,
} from '@tests/vitest/fixtures/propSources';

import {
  conditionFieldCandidates,
  conditionHint,
  conditionInputLabel,
  conditionOperatorChoices,
  conditionOperatorLabel,
  conditionOperatorOf,
  conditionRowOwnInputs,
  convertConditionStep,
  createConditionStep,
  createStep,
  isSlotApplicable,
  pickConditionField,
  sourceToSteps,
  stepChainInputName,
  stepDisplayLabel,
  stepsOutcome,
  stepsToSource,
  transformMenuItems,
  withFirstStepField,
  withFirstStepFieldReplaced,
} from '@/components/form/components/drupal/adapterSource';

import type {
  AdapterInputSlot,
  AdapterStep,
  AdapterSuggestion,
  ConditionContext,
  ConditionOperator,
  LiteralEditorValue,
  SlotCandidate,
} from '@/components/form/components/drupal/adapterSource';

describe('one condition row', () => {
  const field = (
    id: string,
    label: string,
    schema: SlotCandidate['schema'],
    extra: Partial<SlotCandidate> = {},
  ): SlotCandidate => ({
    id,
    label,
    source: {
      sourceType: 'entity-field',
      expression: `ℹ︎␜entity:node:article␝${id}␞␟value`,
    },
    schema,
    required: false,
    ...extra,
  });
  const text = field('field_sponsor', 'Sponsor', { type: 'string' });
  const link = field('field_link', 'Link', {
    type: 'string',
    format: 'uri-reference',
  });
  const checkbox = field('field_breaking', 'Breaking', { type: 'boolean' });
  const list = field(
    'field_type',
    'Type (key)',
    { type: 'string' },
    {
      options: [
        { value: 'news', label: 'News' },
        { value: 'opinion', label: 'Opinion' },
      ],
    },
  );
  const price = field('field_price', 'Price', { type: 'number' });
  const deadline = field('field_deadline', 'Deadline', {
    type: 'string',
    format: 'date-time',
  });
  // A timestamp: the server describes it as a number, and offers it as a
  // date too.
  const created = field('created', 'Authored on', { type: 'integer' });
  const image = field('field_image', 'Image', { type: 'object' });
  const everyField = [
    text,
    link,
    checkbox,
    list,
    price,
    deadline,
    created,
    image,
  ];

  const numberStatic = {
    sourceType: 'static:field_item:float',
    expression: 'ℹ︎float␟value',
    value: null,
  };
  const listStatic = {
    sourceType: 'static:field_item:list_string',
    expression: 'ℹ︎list_string␟value',
    value: null,
  };
  const setting = (
    name: string,
    required: boolean,
    schema: AdapterInputSlot['schema'],
    template: AdapterInputSlot['static'] = listStatic,
  ) => makeSlot(name, required, { schema, candidates: [], static: template });
  const negate = makeSlot('negate', false, {
    schema: { type: 'boolean' },
    candidates: [checkbox],
    static: booleanStatic,
  });
  // The suggestions of the conditions for a prop of a shape: `then` and
  // `else` mirror it.
  const conditionSuggestions = (
    schema: AdapterInputSlot['schema'],
    template: AdapterInputSlot['static'],
  ): AdapterSuggestion[] => {
    const branches = [
      makeSlot('then', true, {
        mirrorsOutput: true,
        schema,
        static: template,
        candidates: [text],
      }),
      makeSlot('else', false, {
        mirrorsOutput: true,
        schema,
        static: template,
        candidates: [text],
      }),
    ];
    const suggestions: AdapterSuggestion[] = [
      {
        id: 'date_condition',
        label: 'Compare date with now',
        adapter: {
          id: 'date_condition',
          inputs: [
            makeSlot('date', true, {
              schema: { type: 'string', format: 'date-time' },
              candidates: [deadline, created],
            }),
            setting('condition', true, {
              type: 'string',
              enum: ['is_past', 'is_future', 'within_next', 'within_last'],
            }),
            setting(
              'days',
              false,
              { type: 'integer', minimum: 0 },
              integerStatic,
            ),
            ...branches,
          ],
        },
      },
      {
        id: 'compare',
        label: 'Compare numbers',
        adapter: {
          id: 'compare',
          inputs: [
            makeSlot('value', true, {
              schema: { type: 'number' },
              candidates: [price, created],
            }),
            setting('operator', true, {
              type: 'string',
              enum: ['greater_than', 'at_least', 'less_than', 'at_most'],
            }),
            makeSlot('comparison', true, {
              schema: { type: 'number' },
              candidates: [price],
              static: numberStatic,
            }),
            ...branches,
          ],
        },
      },
      {
        id: 'contains',
        label: 'Contains',
        adapter: {
          id: 'contains',
          inputs: [
            makeSlot('text', true, {
              schema: { type: 'string' },
              candidates: [text, link, list, price],
            }),
            makeSlot('needle', true, {
              schema: { type: 'string' },
              candidates: [text],
            }),
            setting('position', false, {
              type: 'string',
              enum: ['contains', 'starts_with', 'ends_with'],
            }),
            negate,
            ...branches,
          ],
        },
      },
      {
        id: 'equals',
        label: 'Equals',
        adapter: {
          id: 'equals',
          inputs: [
            makeSlot('value', true, { candidates: everyField }),
            makeSlot('comparison', true, { candidates: everyField }),
            ...branches,
            negate,
          ],
        },
      },
      {
        id: 'when_set',
        label: 'If set',
        adapter: {
          id: 'when_set',
          inputs: [
            makeSlot('value', true, { candidates: everyField }),
            negate,
            ...branches,
          ],
        },
      },
    ];
    if (schema?.type === 'boolean') {
      suggestions.push({
        id: 'is_set',
        label: 'Is set / not set',
        adapter: {
          id: 'is_set',
          inputs: [makeSlot('value', true, { candidates: everyField }), negate],
        },
      });
    }
    return suggestions.map(withCatalog);
  };
  const textProp: ConditionContext = {
    suggestions: conditionSuggestions({ type: 'string' }, stringStatic),
    propSchema: { type: 'string' },
  };
  const booleanProp: ConditionContext = {
    suggestions: conditionSuggestions({ type: 'boolean' }, booleanStatic),
    propSchema: { type: 'boolean' },
  };
  const suggestionOf = (context: ConditionContext, adapterId: string) =>
    context.suggestions.find((item) => item.adapter.id === adapterId)!;
  // A new condition that tests a field.
  const conditionOn = (
    candidate: SlotCandidate,
    context: ConditionContext = textProp,
  ) => pickConditionField(createConditionStep(context)!, 0, candidate, context);
  const literal = (template: object, value: unknown) => ({
    ...template,
    value,
  });

  // Every operator, the field it is tried with, and what it stores for a
  // text prop with `then` "Yes".
  const storedFor: Record<
    ConditionOperator,
    [SlotCandidate, string, Record<string, unknown>]
  > = {
    is_on: [checkbox, 'equals', { comparison: literal(stringStatic, 'true') }],
    is_off: [
      checkbox,
      'equals',
      { comparison: literal(stringStatic, 'false') },
    ],
    is_set: [text, 'when_set', {}],
    is_not_set: [text, 'when_set', { negate: literal(booleanStatic, true) }],
    equals: [text, 'equals', { comparison: literal(stringStatic, 'x') }],
    not_equals: [
      text,
      'equals',
      {
        comparison: literal(stringStatic, 'x'),
        negate: literal(booleanStatic, true),
      },
    ],
    contains: [text, 'contains', { needle: literal(stringStatic, 'x') }],
    not_contains: [
      text,
      'contains',
      {
        needle: literal(stringStatic, 'x'),
        negate: literal(booleanStatic, true),
      },
    ],
    starts_with: [
      text,
      'contains',
      {
        needle: literal(stringStatic, 'x'),
        position: literal(listStatic, 'starts_with'),
      },
    ],
    not_starts_with: [
      text,
      'contains',
      {
        needle: literal(stringStatic, 'x'),
        position: literal(listStatic, 'starts_with'),
        negate: literal(booleanStatic, true),
      },
    ],
    ends_with: [
      text,
      'contains',
      {
        needle: literal(stringStatic, 'x'),
        position: literal(listStatic, 'ends_with'),
      },
    ],
    not_ends_with: [
      text,
      'contains',
      {
        needle: literal(stringStatic, 'x'),
        position: literal(listStatic, 'ends_with'),
        negate: literal(booleanStatic, true),
      },
    ],
    greater_than: [
      price,
      'compare',
      {
        operator: literal(listStatic, 'greater_than'),
        comparison: literal(numberStatic, 5),
      },
    ],
    at_least: [
      price,
      'compare',
      {
        operator: literal(listStatic, 'at_least'),
        comparison: literal(numberStatic, 5),
      },
    ],
    less_than: [
      price,
      'compare',
      {
        operator: literal(listStatic, 'less_than'),
        comparison: literal(numberStatic, 5),
      },
    ],
    at_most: [
      price,
      'compare',
      {
        operator: literal(listStatic, 'at_most'),
        comparison: literal(numberStatic, 5),
      },
    ],
    is_past: [
      deadline,
      'date_condition',
      { condition: literal(listStatic, 'is_past') },
    ],
    is_future: [
      deadline,
      'date_condition',
      { condition: literal(listStatic, 'is_future') },
    ],
    within_next: [
      deadline,
      'date_condition',
      {
        condition: literal(listStatic, 'within_next'),
        days: literal(integerStatic, 7),
      },
    ],
    within_last: [
      deadline,
      'date_condition',
      {
        condition: literal(listStatic, 'within_last'),
        days: literal(integerStatic, 7),
      },
    ],
  };
  // The value that a step compares with, where its operator needs one.
  const withOperand = (step: AdapterStep): AdapterStep => {
    const operand: Record<string, [string, LiteralEditorValue]> = {
      equals: ['comparison', 'x'],
      contains: ['needle', 'x'],
      compare: ['comparison', 5],
      date_condition: ['days', 7],
    };
    const [name, value] = operand[step.adapter.id] ?? [];
    const next: AdapterStep = {
      ...step,
      bindings: {
        ...step.bindings,
        then: { mode: 'literal', enabled: true, value: 'Yes' },
      },
    };
    if (
      name &&
      isSlotApplicable(
        next,
        next.adapter.inputs.find((slot) => slot.name === name)!,
      ) &&
      next.bindings.comparison?.value !== 'true' &&
      next.bindings.comparison?.value !== 'false'
    ) {
      next.bindings[name] = { mode: 'literal', enabled: true, value };
    }
    return next;
  };

  it.each(Object.keys(storedFor) as ConditionOperator[])(
    'stores %s as the transform that has it, and reads it back',
    (operator) => {
      const [candidate, adapterId, settings] = storedFor[operator];
      const step = convertConditionStep(
        conditionOn(candidate),
        0,
        operator,
        textProp,
      );
      expect(step).not.toBeNull();
      expect(conditionOperatorOf(step!, 0, textProp.propSchema)).toBe(operator);
      const source = stepsToSource([withOperand(step!)]);
      expect(source).toEqual({
        sourceType: `adapter:${adapterId}`,
        adapterInputs: {
          [adapterId === 'contains'
            ? 'text'
            : adapterId === 'date_condition'
              ? 'date'
              : 'value']: candidate.source,
          then: literal(stringStatic, 'Yes'),
          ...settings,
        },
      });
      // The stored source opens with the operator, and is written back as
      // it was stored.
      const steps = sourceToSteps(source, textProp.suggestions)!;
      expect(conditionOperatorOf(steps[0], 0, textProp.propSchema)).toBe(
        operator,
      );
      expect(conditionOperatorChoices(steps[0], 0, textProp)).toContain(
        operator,
      );
      expect(stepsToSource(steps)).toEqual(source);
    },
  );

  it('stores Is set as Is set for a boolean prop, with nothing else', () => {
    const step = conditionOn(text, booleanProp);
    expect(step.adapter.id).toBe('is_set');
    expect(conditionOperatorOf(step, 0, booleanProp.propSchema)).toBe('is_set');
    expect(stepsToSource([step])).toEqual({
      sourceType: 'adapter:is_set',
      adapterInputs: { value: text.source },
    });
    const notSet = convertConditionStep(step, 0, 'is_not_set', booleanProp)!;
    expect(stepsToSource([notSet])).toEqual({
      sourceType: 'adapter:is_set',
      adapterInputs: {
        value: text.source,
        negate: literal(booleanStatic, true),
      },
    });
    // Another operator brings `then` and `else`: true and false say what
    // Is set said.
    const contains = convertConditionStep(step, 0, 'contains', booleanProp)!;
    expect(contains.adapter.id).toBe('contains');
    expect(contains.bindings.text.source).toEqual(text.source);
    expect(contains.bindings.then).toMatchObject({ value: true });
    expect(contains.bindings.else).toMatchObject({
      value: false,
      enabled: true,
    });
    // Back to Is set: true and false are what Is set says.
    expect(
      convertConditionStep(contains, 0, 'is_set', booleanProp)!.adapter.id,
    ).toBe('is_set');
    // Other branches are kept by If set.
    const inverted = {
      ...contains,
      bindings: {
        ...contains.bindings,
        then: { ...contains.bindings.then, value: false },
        else: { ...contains.bindings.else, value: true },
      },
    };
    const ifSet = convertConditionStep(inverted, 0, 'is_set', booleanProp)!;
    expect(ifSet.adapter.id).toBe('when_set');
    expect(ifSet.bindings.then).toMatchObject({ value: false });
  });

  it('offers the date operators only where Compare date with now is offered', () => {
    // The server suggests Compare date with now only when the module of the
    // transforms whose output depends on the current time is installed.
    const withoutTime: ConditionContext = {
      ...textProp,
      suggestions: textProp.suggestions.filter(
        (item) => item.adapter.id !== 'date_condition',
      ),
    };
    const dateOperators = [
      'is_past',
      'is_future',
      'within_next',
      'within_last',
    ];
    expect(
      conditionOperatorChoices(conditionOn(deadline), 0, textProp),
    ).toEqual(expect.arrayContaining(dateOperators));
    // A date field can still be tested for a value, and nothing else.
    const deadlineCondition = conditionOn(deadline, withoutTime);
    expect(deadlineCondition.adapter.id).toBe('when_set');
    expect(conditionOperatorChoices(deadlineCondition, 0, withoutTime)).toEqual(
      ['is_set', 'is_not_set'],
    );
    expect(
      convertConditionStep(deadlineCondition, 0, 'is_past', withoutTime),
    ).toBeNull();
    // The fields of the other conditions are still offered.
    expect(
      conditionFieldCandidates(withoutTime).map((item) => item.label),
    ).toContain('Deadline');
  });

  it('keeps If set for a boolean prop that holds it', () => {
    const source = {
      sourceType: 'adapter:when_set',
      adapterInputs: {
        value: text.source,
        then: literal(booleanStatic, true),
        else: literal(booleanStatic, false),
      },
    };
    const steps = sourceToSteps(source, booleanProp.suggestions)!;
    expect(conditionOperatorOf(steps[0], 0, booleanProp.propSchema)).toBe(
      'is_set',
    );
    expect(
      stepsToSource([
        convertConditionStep(steps[0], 0, 'is_set', booleanProp)!,
      ]),
    ).toEqual(source);
    const notSet = convertConditionStep(
      steps[0],
      0,
      'is_not_set',
      booleanProp,
    )!;
    expect(notSet.adapter.id).toBe('when_set');
  });

  it('keeps the field, the branches and the value to compare with', () => {
    let step = conditionOn(text);
    step = convertConditionStep(step, 0, 'equals', textProp)!;
    step.bindings.comparison = { mode: 'literal', enabled: true, value: '12' };
    step.bindings.then = { mode: 'literal', enabled: true, value: 'Yes' };
    step.bindings.else = {
      mode: 'field',
      enabled: true,
      candidateId: text.id,
      source: text.source,
    };
    const contains = convertConditionStep(step, 0, 'starts_with', textProp)!;
    expect(contains.adapter.id).toBe('contains');
    expect(contains.bindings.text.candidateId).toBe(text.id);
    expect(contains.bindings.needle).toMatchObject({
      mode: 'literal',
      value: '12',
    });
    expect(contains.bindings.then).toEqual(step.bindings.then);
    expect(contains.bindings.else).toEqual(step.bindings.else);
    // The settings of the old transform go with it.
    expect(
      convertConditionStep(contains, 0, 'contains', textProp)!.bindings.position
        .enabled,
    ).toBe(false);
    // A number is carried over as a number.
    const onPrice = pickConditionField(contains, 0, price, textProp);
    expect(onPrice.adapter.id).toBe('contains');
    const compare = convertConditionStep(onPrice, 0, 'at_least', textProp)!;
    expect(compare.bindings.comparison).toMatchObject({ value: 12 });
    expect(compare.bindings.else).toEqual(step.bindings.else);
    // A text that is no number is not.
    const typed = {
      ...onPrice,
      bindings: {
        ...onPrice.bindings,
        needle: { mode: 'literal', enabled: true, value: 'abc' } as const,
      },
    };
    expect(
      convertConditionStep(typed, 0, 'at_least', textProp)!.bindings.comparison
        .value,
    ).toBeUndefined();
  });

  it('lists the operators for the kind of the field', () => {
    const choices = (candidate: SlotCandidate) =>
      conditionOperatorChoices(conditionOn(candidate), 0, textProp);
    expect(choices(checkbox)).toEqual([
      'is_on',
      'is_off',
      'is_set',
      'is_not_set',
      'not_equals',
    ]);
    expect(choices(text)).toEqual([
      'is_set',
      'is_not_set',
      'equals',
      'not_equals',
      'contains',
      'not_contains',
      'starts_with',
      'ends_with',
    ]);
    expect(choices(link)).toEqual(choices(text));
    expect(choices(list)).toEqual(choices(text));
    expect(choices(price)).toEqual([
      'is_set',
      'is_not_set',
      'equals',
      'not_equals',
      'greater_than',
      'at_least',
      'less_than',
      'at_most',
    ]);
    // A timestamp is a date to the author.
    expect(choices(created)).toEqual([
      'is_set',
      'is_not_set',
      'is_past',
      'is_future',
      'within_next',
      'within_last',
    ]);
    expect(choices(deadline)).toEqual(choices(created));
    expect(choices(image)).toEqual(['is_set', 'is_not_set']);
    // Without a field: every operator that needs no kind of field.
    expect(
      conditionOperatorChoices(createConditionStep(textProp)!, 0, textProp),
    ).toEqual([
      'is_set',
      'is_not_set',
      'equals',
      'not_equals',
      'contains',
      'not_contains',
      'starts_with',
      'ends_with',
      'greater_than',
      'at_least',
      'less_than',
      'at_most',
      'is_past',
      'is_future',
      'within_next',
      'within_last',
    ]);
    // Only the conditions that are offered.
    const withoutContains = {
      ...textProp,
      suggestions: textProp.suggestions.filter(
        (item) => item.adapter.id !== 'contains',
      ),
    };
    expect(
      conditionOperatorChoices(
        conditionOn(text, withoutContains),
        0,
        withoutContains,
      ),
    ).toEqual(['is_set', 'is_not_set', 'equals', 'not_equals']);
  });

  it('lists a stored operator that the kind of the field does not offer', () => {
    // Contains on a number, and Equals on a checkbox with `1`.
    const containsPrice = sourceToSteps(
      {
        sourceType: 'adapter:contains',
        adapterInputs: {
          text: price.source,
          needle: literal(stringStatic, '9'),
          then: literal(stringStatic, 'Yes'),
        },
      },
      textProp.suggestions,
    )!;
    expect(conditionOperatorChoices(containsPrice[0], 0, textProp)).toContain(
      'contains',
    );
    const equalsOne = sourceToSteps(
      {
        sourceType: 'adapter:equals',
        adapterInputs: {
          value: checkbox.source,
          comparison: literal(stringStatic, '1'),
          then: literal(stringStatic, 'Yes'),
        },
      },
      textProp.suggestions,
    )!;
    expect(conditionOperatorOf(equalsOne[0], 0, textProp.propSchema)).toBe(
      'equals',
    );
    expect(conditionOperatorChoices(equalsOne[0], 0, textProp)).toEqual([
      'is_on',
      'is_off',
      'is_set',
      'is_not_set',
      'equals',
      'not_equals',
    ]);
  });

  it('cannot show a condition whose settings are no literals', () => {
    const negatedByField = sourceToSteps(
      {
        sourceType: 'adapter:when_set',
        adapterInputs: {
          value: text.source,
          negate: checkbox.source,
          then: literal(stringStatic, 'Yes'),
        },
      },
      textProp.suggestions,
    )!;
    expect(
      conditionOperatorOf(negatedByField[0], 0, textProp.propSchema),
    ).toBeNull();
    // A literal that no operator stores.
    const oddPosition = sourceToSteps(
      {
        sourceType: 'adapter:contains',
        adapterInputs: {
          text: text.source,
          needle: literal(stringStatic, 'x'),
          position: literal(listStatic, 'middle'),
          then: literal(stringStatic, 'Yes'),
        },
      },
      textProp.suggestions,
    )!;
    expect(
      conditionOperatorOf(oddPosition[0], 0, textProp.propSchema),
    ).toBeNull();
    // A typed value in place of the field.
    const typedValue = sourceToSteps(
      {
        sourceType: 'adapter:equals',
        adapterInputs: {
          value: literal(stringStatic, 'a'),
          comparison: literal(stringStatic, 'a'),
          then: literal(stringStatic, 'Yes'),
        },
      },
      textProp.suggestions,
    )!;
    expect(
      conditionOperatorOf(typedValue[0], 0, textProp.propSchema),
    ).toBeNull();
    // Not a condition.
    expect(
      conditionOperatorOf(createStep(wrapSuggestion), 0, textProp.propSchema),
    ).toBeNull();
  });

  it('keeps a bound source that is none of the fields with its transform', () => {
    const steps = sourceToSteps(
      {
        sourceType: 'adapter:when_set',
        adapterInputs: {
          value: { sourceType: 'entity-field', expression: 'ℹ︎gone' },
          then: literal(stringStatic, 'Yes'),
        },
      },
      textProp.suggestions,
    )!;
    expect(conditionOperatorChoices(steps[0], 0, textProp)).toEqual([
      'is_set',
      'is_not_set',
    ]);
  });

  it('changes the transform when the field needs another one', () => {
    let step = convertConditionStep(
      conditionOn(price),
      0,
      'greater_than',
      textProp,
    )!;
    step.bindings.then = { mode: 'literal', enabled: true, value: 'Yes' };
    // A date: Compare numbers does not offer it.
    step = pickConditionField(step, 0, deadline, textProp);
    expect(step.adapter.id).toBe('when_set');
    expect(conditionOperatorOf(step, 0, textProp.propSchema)).toBe('is_set');
    expect(step.bindings.value.candidateId).toBe(deadline.id);
    expect(step.bindings.then).toMatchObject({ value: 'Yes' });
    // A transform that offers the field keeps it, and aligns what it is
    // compared with: a checkbox is compared with Yes.
    step = convertConditionStep(conditionOn(text), 0, 'equals', textProp)!;
    step = pickConditionField(step, 0, checkbox, textProp);
    expect(step.adapter.id).toBe('equals');
    expect(conditionOperatorOf(step, 0, textProp.propSchema)).toBe('is_on');
    // A checkbox that replaces the field of "is set" is "is on", and of
    // "is not set" "is off": an unchecked box holds false, which is set.
    step = pickConditionField(conditionOn(text), 0, checkbox, textProp);
    expect(conditionOperatorOf(step, 0, textProp.propSchema)).toBe('is_on');
    expect(step.bindings.then).toMatchObject({ enabled: true });
    step = pickConditionField(
      convertConditionStep(conditionOn(text), 0, 'is_not_set', textProp)!,
      0,
      checkbox,
      textProp,
    );
    expect(conditionOperatorOf(step, 0, textProp.propSchema)).toBe('is_off');
    // A new condition, for a boolean prop too.
    expect(
      conditionOperatorOf(
        conditionOn(checkbox, booleanProp),
        0,
        booleanProp.propSchema,
      ),
    ).toBe('is_on');
    expect(
      stepsToSource([
        pickConditionField(
          createConditionStep(booleanProp)!,
          0,
          checkbox,
          booleanProp,
        ),
      ]),
    ).toMatchObject({
      sourceType: 'adapter:equals',
      adapterInputs: {
        value: checkbox.source,
        comparison: { value: 'true' },
        then: { value: true },
        else: { value: false },
      },
    });
    // "is set" stays what a stored checkbox condition tests, also when its
    // own field is picked again, and it stays among the operators.
    step = convertConditionStep(conditionOn(checkbox), 0, 'is_set', textProp)!;
    expect(conditionOperatorOf(step, 0, textProp.propSchema)).toBe('is_set');
    step = pickConditionField(step, 0, checkbox, textProp);
    expect(conditionOperatorOf(step, 0, textProp.propSchema)).toBe('is_set');
    expect(conditionOperatorChoices(step, 0, textProp)).toContain('is_set');
  });

  it('starts a new condition with the operator for the kind of its field', () => {
    const operatorOf = (step: AdapterStep, context = textProp) =>
      conditionOperatorOf(step, 0, context.propSchema);
    // The operators declare the kinds that they are the default for: a
    // checkbox is on, a date is in the past, a number is greater than a
    // number that the author types.
    expect(operatorOf(conditionOn(checkbox))).toBe('is_on');
    expect(operatorOf(conditionOn(deadline))).toBe('is_past');
    expect(operatorOf(conditionOn(created))).toBe('is_past');
    const priceCondition = conditionOn(price);
    expect(operatorOf(priceCondition)).toBe('greater_than');
    expect(priceCondition.bindings.value.candidateId).toBe(price.id);
    // Any other kind keeps the operator that a new condition starts with.
    expect(operatorOf(conditionOn(text))).toBe('is_set');
    expect(operatorOf(conditionOn(list))).toBe('is_set');
    // Without the transform of the default, the condition keeps it too.
    const withoutTime: ConditionContext = {
      ...textProp,
      suggestions: textProp.suggestions.filter(
        (item) => item.adapter.id !== 'date_condition',
      ),
    };
    expect(operatorOf(conditionOn(deadline, withoutTime))).toBe('is_set');
    // A condition whose operator the author picked first keeps it.
    const notSet = convertConditionStep(
      createConditionStep(textProp)!,
      0,
      'is_not_set',
      textProp,
    )!;
    expect(operatorOf(pickConditionField(notSet, 0, deadline, textProp))).toBe(
      'is_not_set',
    );
    // A condition that tests a field already keeps its operator for a date.
    expect(
      operatorOf(pickConditionField(conditionOn(text), 0, deadline, textProp)),
    ).toBe('is_set');
  });

  it('adds a condition on the field that the prop is linked to', () => {
    const added = (candidate: SlotCandidate, context = booleanProp) =>
      withFirstStepField(
        createConditionStep(context)!,
        candidate.source,
        context,
      );
    expect(
      conditionOperatorOf(added(checkbox), 0, booleanProp.propSchema),
    ).toBe('is_on');
    expect(added(checkbox).bindings.value.candidateId).toBe(checkbox.id);
    expect(conditionOperatorOf(added(text), 0, booleanProp.propSchema)).toBe(
      'is_set',
    );
    // Another transform reads it in its primary input.
    const wrap = withFirstStepField(
      createStep(wrapSuggestion),
      altCandidate.source,
      textProp,
    );
    expect(wrap.bindings.value.candidateId).toBe(altCandidate.id);
  });

  it('replaces the field of the first step and keeps the rest', () => {
    const step = convertConditionStep(
      conditionOn(text),
      0,
      'contains',
      textProp,
    )!;
    step.bindings.needle = { mode: 'literal', enabled: true, value: 'x' };
    step.bindings.then = { mode: 'literal', enabled: true, value: 'Yes' };
    const [replaced] = withFirstStepFieldReplaced(
      [step],
      { source: link.source, label: link.label },
      textProp,
    )!;
    expect(conditionOperatorOf(replaced, 0, textProp.propSchema)).toBe(
      'contains',
    );
    expect(replaced.bindings.text.candidateId).toBe(link.id);
    expect(replaced.bindings.needle).toMatchObject({ value: 'x' });
    expect(replaced.bindings.then).toMatchObject({ value: 'Yes' });
    // A field of another kind changes the transform as the field of the
    // condition row does, and keeps the branches.
    const [date] = withFirstStepFieldReplaced(
      [step],
      { source: deadline.source, label: deadline.label },
      textProp,
    )!;
    expect(conditionOperatorOf(date, 0, textProp.propSchema)).toBe('is_set');
    expect(date.bindings.value.candidateId).toBe(deadline.id);
    expect(date.bindings.then).toMatchObject({ value: 'Yes' });
    // A field that no condition can test is not put there.
    expect(
      withFirstStepFieldReplaced(
        [step],
        { source: { sourceType: 'entity-field', expression: 'x' }, label: 'X' },
        textProp,
      ),
    ).toBeNull();
  });

  it('says what the steps show', () => {
    expect(stepsOutcome([], textProp)).toBeNull();
    // A condition without a field says nothing yet.
    expect(stepsOutcome([createConditionStep(textProp)!], textProp)).toBeNull();
    expect(stepsOutcome([conditionOn(text)], textProp)).toBe('Sponsor is set');
    expect(stepsOutcome([conditionOn(checkbox)], textProp)).toBe(
      'Breaking is on',
    );
    // What the field is compared with: a number, a text in quotes, the
    // label of an option of a list field.
    const price5 = conditionOn(price);
    price5.bindings.comparison = { mode: 'literal', enabled: true, value: 5 };
    expect(stepsOutcome([price5], textProp)).toBe('Price is greater than 5');
    const equals = convertConditionStep(
      conditionOn(text),
      0,
      'equals',
      textProp,
    )!;
    equals.bindings.comparison = {
      mode: 'literal',
      enabled: true,
      value: 'Acme',
    };
    expect(stepsOutcome([equals], textProp)).toBe(
      'Sponsor equals \u201cAcme\u201d',
    );
    const type = pickConditionField(equals, 0, list, textProp);
    type.bindings.comparison = {
      mode: 'literal',
      enabled: true,
      value: 'news',
    };
    expect(stepsOutcome([type], textProp)).toBe(
      'Type (key) equals \u201cNews\u201d',
    );
    // Another transform is named after its field, and later steps by their
    // labels.
    const wrap = withFirstStepField(
      createStep(wrapSuggestion),
      altCandidate.source,
      textProp,
    );
    expect(stepsOutcome([wrap, createStep(fallbackSuggestion)], textProp)).toBe(
      'Alternative text, Wrap, Fallback',
    );
  });

  it('says what a condition tests for the badge, which names its field', () => {
    expect(conditionHint(conditionOn(text), textProp)).toBe('Is set');
    expect(conditionHint(conditionOn(checkbox), textProp)).toBe('Is on');
    const equals = convertConditionStep(
      conditionOn(text),
      0,
      'equals',
      textProp,
    )!;
    equals.bindings.comparison = {
      mode: 'literal',
      enabled: true,
      value: 'Acme',
    };
    expect(conditionHint(equals, textProp)).toBe('Equals \u201cAcme\u201d');
    // Another transform says nothing: the badge names it by its label.
    expect(conditionHint(createStep(wrapSuggestion), textProp)).toBeNull();
  });

  it('lists every field that a condition can test once', () => {
    expect(conditionFieldCandidates(textProp).map((item) => item.id)).toEqual(
      everyField.map((item) => item.id),
    );
  });

  it('tests a field that the server describes in two shapes as one field', () => {
    // The created date is a date where any value is taken, and a timestamp
    // in the date input of Compare date with now.
    const createdAsDate = field(
      'created_date',
      'Authored on',
      { type: 'string', format: 'date' },
      {
        source: {
          sourceType: 'entity-field',
          expression: 'ℹ︎␜entity:node:article␝created␞␟value␟date',
        },
      },
    );
    const twins: ConditionContext = {
      ...textProp,
      suggestions: textProp.suggestions.map((suggestion) => ({
        ...suggestion,
        adapter: {
          ...suggestion.adapter,
          inputs: suggestion.adapter.inputs.map((slot) =>
            slot.candidates.includes(created) &&
            suggestion.adapter.id !== 'date_condition' &&
            suggestion.adapter.id !== 'compare'
              ? {
                  ...slot,
                  candidates: slot.candidates.map((item) =>
                    item === created ? createdAsDate : item,
                  ),
                }
              : slot,
          ),
        },
      })),
    };
    const labels = conditionFieldCandidates(twins).map((item) => item.label);
    expect(labels.filter((label) => label === 'Authored on')).toHaveLength(1);
    // A new condition tests it as a date: whether it is in the past, in
    // the shape that Compare date with now takes.
    const past = pickConditionField(
      createConditionStep(twins)!,
      0,
      createdAsDate,
      twins,
    );
    expect(conditionOperatorOf(past, 0, twins.propSchema)).toBe('is_past');
    expect(past.bindings.date.candidateId).toBe(created.id);
    // Each transform tests the field in the shape that it takes.
    const set = convertConditionStep(past, 0, 'is_set', twins)!;
    expect(set.bindings.value.candidateId).toBe(createdAsDate.id);
    expect(conditionOperatorChoices(set, 0, twins)).toEqual([
      'is_set',
      'is_not_set',
      'is_past',
      'is_future',
      'within_next',
      'within_last',
    ]);
    // Picked in the other shape, it is the same field.
    expect(
      pickConditionField(past, 0, createdAsDate, twins).bindings.date
        .candidateId,
    ).toBe(created.id);
  });

  it('tests the previous step by the shape of the prop', () => {
    const steps = sourceToSteps(
      {
        sourceType: 'adapter:when_set',
        adapterInputs: {
          value: {
            sourceType: 'adapter:wrap',
            adapterInputs: { value: text.source },
          },
          then: literal(stringStatic, 'Yes'),
        },
      },
      [...textProp.suggestions, wrapSuggestion],
    )!;
    expect(steps).toHaveLength(2);
    // Compare numbers and Compare date with now cannot take a text.
    expect(conditionOperatorChoices(steps[1], 1, textProp)).toEqual(
      conditionOperatorChoices(conditionOn(text), 0, textProp),
    );
    const contains = convertConditionStep(steps[1], 1, 'contains', textProp)!;
    expect(stepChainInputName(contains, 1)).toBe('text');
    contains.bindings.needle = { mode: 'literal', enabled: true, value: 'x' };
    expect(stepsToSource([steps[0], contains])).toMatchObject({
      sourceType: 'adapter:contains',
      adapterInputs: {
        text: { sourceType: 'adapter:wrap' },
        then: literal(stringStatic, 'Yes'),
      },
    });
    expect(convertConditionStep(steps[1], 1, 'is_past', textProp)).toBeNull();
    // The previous step in `else`: the field is tested, and stays there.
    const inElse = { ...steps[1], chainInput: 'else' };
    inElse.bindings = {
      ...inElse.bindings,
      value: {
        mode: 'field',
        enabled: true,
        candidateId: deadline.id,
        source: deadline.source,
      },
    };
    const past = convertConditionStep(inElse, 1, 'is_past', textProp)!;
    expect(past.adapter.id).toBe('date_condition');
    expect(stepChainInputName(past, 1)).toBe('else');
    expect(stepsToSource([steps[0], past])).toMatchObject({
      sourceType: 'adapter:date_condition',
      adapterInputs: {
        date: deadline.source,
        else: { sourceType: 'adapter:wrap' },
      },
    });
  });

  it('is one entry of the transform menus', () => {
    const items = transformMenuItems({
      ...textProp,
      suggestions: [
        wrapSuggestion,
        ...textProp.suggestions,
        fallbackSuggestion,
      ],
    });
    expect(items.map((item) => [item.id, item.label])).toEqual([
      ['wrap', 'Wrap'],
      ['condition', 'Condition'],
      ['fallback', 'Fallback'],
    ]);
    // A new condition is Is set where it is offered, else If set.
    expect(items[1].create().adapter.id).toBe('when_set');
    expect(createConditionStep(booleanProp)!.adapter.id).toBe('is_set');
    // A condition that needs a setting gets the first one.
    const compareOnly = {
      ...textProp,
      suggestions: [suggestionOf(textProp, 'compare')],
    };
    const compare = createConditionStep(compareOnly)!;
    expect(conditionOperatorOf(compare, 0, textProp.propSchema)).toBe(
      'greater_than',
    );
    expect(createConditionStep({ ...textProp, suggestions: [] })).toBeNull();
  });

  it('names the step and its inputs', () => {
    const step = convertConditionStep(
      conditionOn(text),
      0,
      'equals',
      textProp,
    )!;
    expect(stepDisplayLabel(step, 0, textProp.propSchema)).toBe('Condition');
    expect(conditionInputLabel(step, 'value')).toBe('If');
    expect(conditionInputLabel(step, 'comparison')).toBe('Value');
    expect(conditionInputLabel(step, 'then')).toBeNull();
    expect(conditionRowOwnInputs(step, 'equals')).toEqual(['value', 'negate']);
    expect(
      conditionRowOwnInputs(
        convertConditionStep(step, 0, 'is_on', textProp)!,
        'is_on',
      ),
    ).toEqual(['value', 'negate', 'comparison']);
    expect(conditionOperatorLabel('within_next', textProp)).toBe(
      'is within the next … days',
    );
    expect(stepDisplayLabel(createStep(wrapSuggestion), 0, undefined)).toBe(
      'Wrap',
    );
  });
});
