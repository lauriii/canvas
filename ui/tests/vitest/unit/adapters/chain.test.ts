import { describe, expect, it } from 'vitest';
import { catalogAdapter } from '@tests/vitest/fixtures/adapterCatalog';
import {
  allSuggestions,
  altCandidate,
  buildEqualsStep,
  buildMappingStep,
  combineSuggestion,
  equalsSuggestion,
  fallbackSuggestion,
  htmlStatic,
  integerMappingSuggestion,
  linkMappingSuggestion,
  linkStatic,
  makeSlot,
  mappingSuggestion,
  serializedEquals,
  storedLink,
  titleCandidate,
  wrapSuggestion,
} from '@tests/vitest/fixtures/adapterSuggestions';
import {
  integerStatic,
  stringStatic,
} from '@tests/vitest/fixtures/propSources';

import {
  canHoldNestedTransform,
  canHoldPreviousStep,
  chainInputBlockedBy,
  chainInputNames,
  chainLinkInputName,
  createStep,
  defaultChainInputName,
  getPrimaryInputName,
  isChainComplete,
  isCombineSourceEditable,
  isStepComplete,
  previewErrorLocation,
  previewErrorText,
  sameSource,
  sourceToSteps,
  stepChainInputName,
  stepsToSource,
} from '@/components/form/components/drupal/adapterSource';

import chainLinkFixture from '../../../../../tests/fixtures/prop-adapters/chain-link.json';

import type {
  AdapterInputSlot,
  AdapterStep,
  AdapterSuggestion,
} from '@/components/form/components/drupal/adapterSource';

describe('getPrimaryInputName', () => {
  it('returns the first required input in declaration order', () => {
    expect(getPrimaryInputName(equalsSuggestion.adapter)).toBe('value');
    expect(getPrimaryInputName(combineSuggestion.adapter)).toBe('text_1');
  });
});

describe('stepsToSource', () => {
  it('serializes a single step with field and literal bindings', () => {
    expect(stepsToSource([buildEqualsStep()])).toEqual(serializedEquals);
  });

  it('omits optional inputs that are not configured', () => {
    const source = stepsToSource([buildEqualsStep()]);
    expect(source?.adapterInputs).not.toHaveProperty('else');
    expect(source?.adapterInputs).not.toHaveProperty('negate');
  });

  it('nests a two-step chain with the last step outermost', () => {
    const wrapper = createStep(wrapSuggestion);
    wrapper.bindings.prefix = { mode: 'literal', enabled: true, value: '$' };
    expect(stepsToSource([buildEqualsStep(), wrapper])).toEqual({
      sourceType: 'adapter:wrap',
      adapterInputs: {
        value: serializedEquals,
        prefix: { ...stringStatic, value: '$' },
      },
    });
  });

  it('serializes mapping rows to case/output pairs', () => {
    const step = buildMappingStep([
      { slot: 1, key: 'blue', value: 'primary' },
      { slot: 2, key: 'red', value: 'danger' },
      // Rows without a case are not serialized.
      { slot: 3, key: '', value: 'ignored' },
    ]);
    const source = stepsToSource([step]);
    expect(source).toEqual({
      sourceType: 'adapter:mapping',
      adapterInputs: {
        value: titleCandidate.source,
        case_1: { ...stringStatic, value: 'blue' },
        output_1: { ...stringStatic, value: 'primary' },
        case_2: { ...stringStatic, value: 'red' },
        output_2: { ...stringStatic, value: 'danger' },
      },
    });
    // A case is directly followed by its output, in declaration order.
    expect(Object.keys(source!.adapterInputs)).toEqual([
      'value',
      'case_1',
      'output_1',
      'case_2',
      'output_2',
    ]);
  });

  it('writes each mapping row to the pair of its own number', () => {
    // Row 2 was removed, and a row was added after that: the remaining rows
    // keep their numbers, the new row gets the next one.
    const step = buildMappingStep([
      { slot: 1, key: 'blue', value: 'primary' },
      { slot: 3, key: 'green', value: 'success' },
      { slot: 4, key: 'gray', value: 'neutral' },
    ]);
    step.bindings.default = { mode: 'literal', enabled: true, value: 'none' };
    expect(stepsToSource([step])?.adapterInputs).toEqual({
      value: titleCandidate.source,
      case_1: { ...stringStatic, value: 'blue' },
      output_1: { ...stringStatic, value: 'primary' },
      case_3: { ...stringStatic, value: 'green' },
      output_3: { ...stringStatic, value: 'success' },
      case_4: { ...stringStatic, value: 'gray' },
      output_4: { ...stringStatic, value: 'neutral' },
      default: { ...stringStatic, value: 'none' },
    });
  });

  it('types new mapping outputs by the output slot', () => {
    const step = buildMappingStep(
      [{ slot: 1, key: 'blue', value: '1' }],
      integerMappingSuggestion,
    );
    expect(stepsToSource([step])?.adapterInputs).toEqual({
      value: titleCandidate.source,
      case_1: { ...stringStatic, value: 'blue' },
      output_1: { ...integerStatic, value: 1 },
    });
  });

  it('keeps the previous step as the value of a later mapping step', () => {
    const mapping = createStep(mappingSuggestion);
    mapping.rows = [{ slot: 2, key: 'Free', value: 'gratis' }];
    expect(stepsToSource([buildEqualsStep(), mapping])).toEqual({
      sourceType: 'adapter:mapping',
      adapterInputs: {
        value: serializedEquals,
        case_2: { ...stringStatic, value: 'Free' },
        output_2: { ...stringStatic, value: 'gratis' },
      },
    });
  });

  it('writes the previous step into the input that the step names', () => {
    // AND: "if the title is 0 then (previous step) else No".
    const and = buildEqualsStep();
    and.chainInput = 'then';
    and.bindings.else = { mode: 'literal', enabled: true, value: 'No' };
    const andSource = stepsToSource([buildEqualsStep(), and]);
    expect(andSource).toEqual({
      sourceType: 'adapter:equals',
      adapterInputs: {
        value: titleCandidate.source,
        comparison: { ...stringStatic, value: '0' },
        then: serializedEquals,
        else: { ...stringStatic, value: 'No' },
      },
    });
    // The inputs keep the order in which the adapter declares them.
    expect(Object.keys(andSource!.adapterInputs)).toEqual([
      'value',
      'comparison',
      'then',
      'else',
    ]);
    // OR: "if the title is 0 then Free else (previous step)". The binding
    // that `else` had is kept, but not written.
    const or = buildEqualsStep();
    or.chainInput = 'else';
    or.bindings.else = { mode: 'literal', enabled: true, value: 'unused' };
    expect(stepsToSource([buildEqualsStep(), or])?.adapterInputs).toEqual({
      ...serializedEquals.adapterInputs,
      else: serializedEquals,
    });
    // A Mapping whose default is the result of another rule.
    const mapping = buildMappingStep([{ slot: 1, key: 'blue', value: 'sky' }]);
    mapping.chainInput = 'default';
    expect(stepsToSource([buildEqualsStep(), mapping])?.adapterInputs).toEqual({
      value: titleCandidate.source,
      case_1: { ...stringStatic, value: 'blue' },
      output_1: { ...stringStatic, value: 'sky' },
      default: serializedEquals,
    });
    // The first step has no previous step: its input is written from its
    // binding.
    expect(stepsToSource([or])?.adapterInputs.else).toEqual({
      ...stringStatic,
      value: 'unused',
    });
    // A previous step that is in no input is not written.
    const unplaced = { ...buildEqualsStep(), chainInput: null };
    expect(stepsToSource([buildEqualsStep(), unplaced])).toEqual(
      serializedEquals,
    );
  });

  it('serializes a combine step from its pill-editor parts', () => {
    const step = createStep(combineSuggestion);
    // The pill editor: a field, literal text, then another field.
    step.parts = [
      {
        kind: 'field',
        label: 'Title',
        source: titleCandidate.source,
        candidateId: titleCandidate.id,
      },
      { kind: 'text', text: 'and' },
      {
        kind: 'field',
        label: 'Alternative text',
        source: altCandidate.source,
        candidateId: altCandidate.id,
      },
    ];
    // The text is one pattern, with a placeholder at the position of each
    // pill.
    expect(stepsToSource([step])).toEqual({
      sourceType: 'adapter:combine',
      adapterInputs: {
        pattern: { ...stringStatic, value: '{1}and{2}' },
        text_1: titleCandidate.source,
        text_2: altCandidate.source,
      },
    });
  });

  it('returns null for an empty chain', () => {
    expect(stepsToSource([])).toBeNull();
  });
});

describe('isChainComplete', () => {
  it('detects an incomplete configuration', () => {
    const step = createStep(equalsSuggestion);
    step.bindings.value = {
      mode: 'field',
      enabled: true,
      candidateId: titleCandidate.id,
      source: titleCandidate.source,
    };
    // comparison and then are still unbound.
    expect(isChainComplete([step])).toBe(false);

    // An empty-string literal does not count as bound.
    step.bindings.comparison = { mode: 'literal', enabled: true, value: '' };
    step.bindings.then = { mode: 'literal', enabled: true, value: 'Free' };
    expect(isChainComplete([step])).toBe(false);
  });

  it('accepts a complete configuration', () => {
    expect(isChainComplete([buildEqualsStep()])).toBe(true);
  });

  it('treats an enabled but empty optional slot as complete', () => {
    const step = buildEqualsStep();
    step.bindings.else = { mode: 'literal', enabled: true, value: '' };
    expect(isChainComplete([step])).toBe(true);
  });

  it('auto-binds the primary input of steps after the first', () => {
    const wrapper = createStep(wrapSuggestion);
    // The wrapper's `value` primary input is fed by the previous step, so the
    // chain is complete without a user binding for it.
    expect(isChainComplete([buildEqualsStep(), wrapper])).toBe(true);
    // As step 1 the same configuration is incomplete.
    expect(isChainComplete([wrapper])).toBe(false);
  });

  it('needs an input for the previous step in every later step', () => {
    const first = buildEqualsStep();
    // In `else`, the previous step completes the step like a value does, and
    // the primary input is bound like in a first step.
    const later = buildEqualsStep();
    later.chainInput = 'else';
    expect(isChainComplete([first, later])).toBe(true);
    later.bindings.value = { mode: 'field', enabled: true };
    expect(isChainComplete([first, later])).toBe(false);
    // In `then`, the binding that `then` had does not count.
    const inThen = createStep(equalsSuggestion);
    inThen.chainInput = 'then';
    inThen.bindings.value = buildEqualsStep().bindings.value;
    inThen.bindings.comparison = { mode: 'literal', enabled: true, value: '0' };
    expect(isChainComplete([first, inThen])).toBe(true);
    expect(isChainComplete([inThen])).toBe(false);
    // The author took the previous step out of its input and picked no other
    // input yet.
    expect(
      isChainComplete([first, { ...buildEqualsStep(), chainInput: null }]),
    ).toBe(false);
    // The first step does not need one.
    expect(isChainComplete([{ ...buildEqualsStep(), chainInput: null }])).toBe(
      true,
    );
  });

  it('rejects an empty chain', () => {
    expect(isChainComplete([])).toBe(false);
  });
});

describe('the chain link', () => {
  // Conditions with a typed primary input, for a prop of the given shape.
  const condition = (
    id: string,
    primary: AdapterInputSlot,
    propSchema: AdapterInputSlot['schema'],
  ): AdapterSuggestion => ({
    label: id,
    adapter: catalogAdapter({
      id,
      inputs: [
        primary,
        makeSlot('comparison', true),
        makeSlot('then', true, { mirrorsOutput: true, schema: propSchema }),
        makeSlot('else', false, { mirrorsOutput: true, schema: propSchema }),
      ],
    }),
  });
  const text = { type: 'string' };
  const number = makeSlot('value', true, { schema: { type: 'number' } });
  const date = makeSlot('date', true, {
    schema: { type: 'string', format: 'date-time' },
  });
  const plainText = makeSlot('text', true, { schema: text });
  const formatNumber = {
    id: 'format_number',
    inputs: [makeSlot('number', true, { schema: { type: 'number' } })],
  };
  const nested = (prefix: string) => ({
    sourceType: 'adapter:wrap',
    adapterInputs: {
      value: titleCandidate.source,
      prefix: { ...stringStatic, value: prefix },
    },
  });

  it('names the inputs that can hold the previous step, in the order of the rule', () => {
    // The primary input, then the inputs that mirror the output.
    expect(chainInputNames(equalsSuggestion.adapter)).toEqual([
      'value',
      'then',
      'else',
    ]);
    expect(chainInputNames(fallbackSuggestion.adapter)).toEqual([
      'value',
      'default',
    ]);
    expect(chainInputNames(wrapSuggestion.adapter)).toEqual(['value']);
    // The outputs of a Mapping mirror the output too, but its rows hold
    // literals.
    expect(chainInputNames(mappingSuggestion.adapter)).toEqual([
      'value',
      'default',
    ]);
    // Compose text: its text inputs, by their numbers.
    expect(
      chainInputNames(
        catalogAdapter({
          id: 'combine',
          inputs: [
            makeSlot('text_1', true),
            makeSlot('text_10', false),
            makeSlot('text_2', false),
            makeSlot('pattern', false),
          ],
        }),
      ),
    ).toEqual(['text_1', 'text_2', 'text_10']);
  });

  it('starts the previous step in the primary input, or in then when that input is of another type', () => {
    const defaults = (suggestion: AdapterSuggestion) =>
      defaultChainInputName(suggestion.adapter);
    // An input that accepts any value, and one that mirrors the prop.
    expect(defaults(equalsSuggestion)).toBe('value');
    expect(defaults(mappingSuggestion)).toBe('value');
    expect(defaults(fallbackSuggestion)).toBe('value');
    // A number or a date cannot take the text of a text prop.
    expect(defaults(condition('compare', number, text))).toBe('then');
    expect(defaults(condition('date_condition', date, text))).toBe('then');
    // A number can take the value of a number prop, and of an integer prop.
    expect(defaults(condition('compare', number, { type: 'number' }))).toBe(
      'value',
    );
    expect(defaults(condition('compare', number, { type: 'integer' }))).toBe(
      'value',
    );
    // A plain text takes every text, also a URL or one of a list, and a
    // number. It does not take a boolean.
    expect(defaults(condition('contains', plainText, text))).toBe('text');
    expect(
      defaults(
        condition('contains', plainText, {
          type: 'string',
          format: 'uri-reference',
        }),
      ),
    ).toBe('text');
    expect(
      defaults(
        condition('contains', plainText, { type: 'string', enum: ['a', 'b'] }),
      ),
    ).toBe('text');
    expect(
      defaults(condition('contains', plainText, { type: 'integer' })),
    ).toBe('text');
    expect(
      defaults(condition('contains', plainText, { type: 'boolean' })),
    ).toBe('then');
    // An adapter without an input that mirrors the output has no other
    // place.
    expect(defaultChainInputName(formatNumber)).toBe('number');
  });

  it('knows the input of a step that holds the previous step', () => {
    const step = createStep(condition('compare', number, text));
    // The first step has none.
    expect(stepChainInputName(step, 0)).toBeNull();
    expect(stepChainInputName({ ...step, chainInput: 'else' }, 0)).toBeNull();
    // A later step: the default, or what the author picked.
    expect(stepChainInputName(step, 1)).toBe('then');
    expect(stepChainInputName({ ...step, chainInput: 'else' }, 2)).toBe('else');
    expect(stepChainInputName({ ...step, chainInput: null }, 1)).toBeNull();
    // Compose text holds the previous step as a pill.
    expect(stepChainInputName(createStep(combineSuggestion), 1)).toBeNull();
  });

  it('offers the previous step for the inputs that can take it', () => {
    const offered = (step: AdapterStep, stepIndex: number) =>
      step.adapter.inputs
        .filter((slot) => canHoldPreviousStep(step, stepIndex, slot.name))
        .map((slot) => slot.name);
    const equals = createStep(equalsSuggestion);
    expect(offered(equals, 0)).toEqual([]);
    expect(offered(equals, 1)).toEqual(['value', 'then', 'else']);
    // A primary input of another type than the prop is not offered: the
    // previous step can only go into a branch.
    expect(offered(createStep(condition('compare', number, text)), 1)).toEqual([
      'then',
      'else',
    ]);
    expect(
      offered(createStep(condition('compare', number, { type: 'number' })), 1),
    ).toEqual(['value', 'then', 'else']);
    // Without a branch, the primary input is the only place.
    expect(
      offered(createStep({ label: 'Format number', adapter: formatNumber }), 1),
    ).toEqual(['number']);
    expect(offered(createStep(mappingSuggestion), 1)).toEqual([
      'value',
      'default',
    ]);
    expect(offered(createStep(combineSuggestion), 1)).toEqual([]);
  });

  it('reads the previous step from the first input that holds a transform', () => {
    const { adapter } = equalsSuggestion;
    const link = (adapterInputs: Record<string, unknown>) =>
      chainLinkInputName(
        { sourceType: 'adapter:equals', adapterInputs } as never,
        adapter,
      );
    const literal = { ...stringStatic, value: 'x' };
    expect(link({ value: titleCandidate.source, then: literal })).toBeNull();
    expect(link({ value: nested('a'), then: literal })).toBe('value');
    expect(link({ value: titleCandidate.source, then: nested('a') })).toBe(
      'then',
    );
    expect(
      link({ value: titleCandidate.source, then: literal, else: nested('a') }),
    ).toBe('else');
    // The primary input comes first, then the inputs that mirror the output
    // in the order in which the adapter declares them: not the order in
    // which they are stored.
    expect(
      link({ else: nested('c'), then: nested('b'), value: nested('a') }),
    ).toBe('value');
    expect(link({ else: nested('c'), then: nested('b'), value: literal })).toBe(
      'then',
    );
    // Whether the editor can show the transform does not matter.
    expect(
      link({
        value: { sourceType: 'adapter:unknown', adapterInputs: {} },
        else: nested('c'),
      }),
    ).toBe('value');
    // An input that cannot hold the previous step is not looked at.
    expect(link({ value: literal, comparison: nested('a') })).toBeNull();
    expect(
      chainLinkInputName(
        {
          sourceType: 'adapter:mapping',
          adapterInputs: { output_1: nested('a'), default: nested('b') },
        } as never,
        mappingSuggestion.adapter,
      ),
    ).toBe('default');
    // Compose text: the text input with the lowest number.
    expect(
      chainLinkInputName(
        {
          sourceType: 'adapter:combine',
          adapterInputs: { text_3: nested('a'), text_2: nested('b') },
        } as never,
        combineSuggestion.adapter,
      ),
    ).toBe('text_2');
  });

  it('keeps the previous step out of an input after another nested transform', () => {
    // A transform in the tested value and one in `then`. The first is the
    // previous step, the second is the transform of its branch.
    const stored = {
      sourceType: 'adapter:equals',
      adapterInputs: {
        value: serializedEquals,
        comparison: { ...stringStatic, value: 'Free' },
        then: nested('a'),
      },
    };
    const steps = sourceToSteps(stored, allSuggestions)!;
    const [, step] = steps;
    expect(step.chainInput).toBe('value');
    expect(step.bindings.then.mode).toBe('transform');
    expect(step.bindings.then.nested?.adapter.id).toBe('wrap');
    // Moving the previous step to `else` would store a transform in `then`
    // before it, which is read as the previous step.
    expect(chainInputBlockedBy(step, 'else')).toBe('then');
    expect(chainInputBlockedBy(step, 'then')).toBeUndefined();
    expect(chainInputBlockedBy(step, 'value')).toBeUndefined();
    const moved: AdapterStep = {
      ...step,
      chainInput: 'else',
      bindings: {
        ...step.bindings,
        value: buildEqualsStep().bindings.value,
      },
    };
    expect(isChainComplete([steps[0], moved])).toBe(false);
    // Once `then` holds something else, `else` can take the previous step.
    moved.bindings.then = { mode: 'literal', enabled: true, value: 'x' };
    expect(chainInputBlockedBy(moved, 'else')).toBeUndefined();
    expect(isChainComplete([steps[0], moved])).toBe(true);
    // A binding that is not written does not count.
    expect(
      chainInputBlockedBy(
        {
          ...step,
          bindings: {
            ...step.bindings,
            then: { ...step.bindings.then, enabled: false },
          },
        },
        'else',
      ),
    ).toBeUndefined();
    // A transform that the panel cannot show, and keeps as it is stored,
    // blocks the inputs after it in the same way.
    const opaque = sourceToSteps(
      {
        sourceType: 'adapter:equals',
        adapterInputs: {
          ...stored.adapterInputs,
          then: { sourceType: 'adapter:unknown', adapterInputs: {} },
        },
      },
      allSuggestions,
    )![1];
    expect(opaque.bindings.then.mode).toBe('field');
    expect(chainInputBlockedBy(opaque, 'else')).toBe('then');
  });
});

describe('a transform in a branch', () => {
  const comparison = { ...stringStatic, value: 'x' };
  const wrapped = (prefix: string) => ({
    sourceType: 'adapter:wrap',
    adapterInputs: {
      value: titleCandidate.source,
      prefix: { ...stringStatic, value: prefix },
    },
  });
  // The step "Wrap" as the panel creates and fills it.
  const wrapStep = (prefix: string): AdapterStep => {
    const step = createStep(wrapSuggestion);
    step.bindings.value = {
      mode: 'field',
      enabled: true,
      candidateId: titleCandidate.id,
      source: titleCandidate.source,
    };
    step.bindings.prefix = { mode: 'literal', enabled: true, value: prefix };
    return step;
  };
  const nestedBinding = (nested: AdapterStep) => ({
    mode: 'transform' as const,
    enabled: true,
    nested,
  });
  // Equals as a later step: the previous step in `chainInput`.
  const laterEquals = (chainInput: string | null): AdapterStep => ({
    ...buildEqualsStep(),
    chainInput,
  });
  const suggestions = [...allSuggestions, fallbackSuggestion];

  it('is offered for a branch after an input that holds a transform', () => {
    // The first step holds no transform: the first one that the chain link
    // rule finds is the previous step.
    const first = buildEqualsStep();
    ['value', 'comparison', 'then', 'else', 'negate'].forEach((name) => {
      expect(canHoldNestedTransform(first, 0, name)).toBe(false);
    });
    // The previous step in the tested value: both branches come after it.
    const inValue = laterEquals('value');
    expect(canHoldNestedTransform(inValue, 1, 'then')).toBe(true);
    expect(canHoldNestedTransform(inValue, 1, 'else')).toBe(true);
    // Not the input that holds the previous step, and not an input that
    // does not mirror the prop.
    expect(canHoldNestedTransform(inValue, 1, 'value')).toBe(false);
    expect(canHoldNestedTransform(inValue, 1, 'comparison')).toBe(false);
    expect(canHoldNestedTransform(inValue, 1, 'negate')).toBe(false);
    // The previous step in `then`: `else` comes after it.
    const inThen = laterEquals('then');
    expect(canHoldNestedTransform(inThen, 1, 'else')).toBe(true);
    expect(canHoldNestedTransform(inThen, 1, 'then')).toBe(false);
    // The previous step in `else`: a transform in `then` would be read as
    // the previous step.
    expect(canHoldNestedTransform(laterEquals('else'), 1, 'then')).toBe(false);
    // The previous step in no input.
    expect(canHoldNestedTransform(laterEquals(null), 1, 'else')).toBe(false);
    // The same step as the first step: the input that held the previous
    // step is bound to a field again.
    expect(canHoldNestedTransform(inValue, 0, 'else')).toBe(false);
    // A transform of the step itself counts like the previous step: one
    // that is kept as it is stored …
    const unknown = { sourceType: 'adapter:unknown', adapterInputs: {} };
    const afterOpaque: AdapterStep = {
      ...first,
      bindings: {
        ...first.bindings,
        then: { mode: 'field', enabled: true, source: unknown },
      },
    };
    expect(canHoldNestedTransform(afterOpaque, 0, 'else')).toBe(true);
    // … but not one that is not written.
    afterOpaque.bindings.then = {
      ...afterOpaque.bindings.then,
      enabled: false,
    };
    expect(canHoldNestedTransform(afterOpaque, 0, 'else')).toBe(false);
    // The default of a Mapping and of a Fallback are branches. The outputs
    // of a Mapping are not: its rows hold literals.
    const mapping: AdapterStep = {
      ...buildMappingStep([{ slot: 1, key: 'a', value: 'b' }]),
      chainInput: 'value',
    };
    expect(canHoldNestedTransform(mapping, 1, 'default')).toBe(true);
    expect(canHoldNestedTransform(mapping, 1, 'output_1')).toBe(false);
    const fallback: AdapterStep = {
      ...createStep(fallbackSuggestion),
      chainInput: 'value',
    };
    expect(canHoldNestedTransform(fallback, 1, 'default')).toBe(true);
    expect(canHoldNestedTransform(fallback, 1, 'value')).toBe(false);
    // The previous step in the default of a Fallback: its value is the
    // primary input, which the rule reads first.
    expect(
      canHoldNestedTransform(
        { ...fallback, chainInput: 'default' },
        1,
        'value',
      ),
    ).toBe(false);
    // Compose text has no branch.
    const combine = createStep(combineSuggestion);
    combine.parts = [{ kind: 'previous' }];
    expect(canHoldNestedTransform(combine, 1, 'text_2')).toBe(false);
  });

  it('is named by a preview error, like a step of the list', () => {
    // "If the wrapped title equals x then Free, else the title wrapped
    // another way".
    const condition = laterEquals('value');
    condition.bindings.else = nestedBinding(wrapStep('b'));
    const steps = [wrapStep('a'), condition];
    // The transform in a branch.
    expect(
      previewErrorLocation(steps, ['equals', 'else', 'wrap', 'prefix']),
    ).toBe('Step 2 (Equals), the transform of Else (Wrap)');
    // The previous step, through the input that holds it.
    expect(
      previewErrorLocation(steps, ['equals', 'value', 'wrap', 'prefix']),
    ).toBe('Step 1 (Wrap)');
    expect(previewErrorLocation(steps, ['equals', 'value', 'wrap'])).toBe(
      'Step 1 (Wrap)',
    );
    // The step itself, or one of its own inputs: the message names that.
    expect(previewErrorLocation(steps, ['equals', 'comparison'])).toBe(
      'Step 2 (Equals)',
    );
    expect(previewErrorLocation(steps, ['equals'])).toBe('Step 2 (Equals)');
    // The only step is not named: the panel shows no other.
    expect(previewErrorLocation([wrapStep('a')], ['wrap', 'prefix'])).toBe(
      null,
    );
    // The value as a whole, and a path that the steps no longer match
    // (they changed while the preview was in flight).
    expect(previewErrorLocation(steps, [])).toBe(null);
    expect(previewErrorLocation(steps, ['fallback', 'value', 'wrap'])).toBe(
      null,
    );
    // A transform that the panel does not edit: the nearest step.
    expect(
      previewErrorLocation(steps, ['equals', 'then', 'wrap', 'prefix']),
    ).toBe('Step 2 (Equals)');

    // The text of a response: each error with its location. A 403 or 400
    // from the API's exception handler has strings, without a path.
    expect(
      previewErrorText(steps, [
        { message: 'Bad prefix.', path: ['equals', 'else', 'wrap', 'prefix'] },
        { message: 'Not accepted.', path: [] },
      ]),
    ).toBe(
      'Step 2 (Equals), the transform of Else (Wrap): Bad prefix. Not accepted.',
    );
    expect(
      previewErrorText(steps, ['Access denied to entity while evaluating.']),
    ).toBe('Access denied to entity while evaluating.');
    expect(previewErrorText(steps, [{ message: 'No path.' }])).toBe('No path.');
  });

  it('is written into its branch and read back as it was built', () => {
    // "If the wrapped title equals x then Free, else the title wrapped
    // another way": a condition on the output of a transform, with another
    // transform in a branch.
    const condition = laterEquals('value');
    condition.bindings.else = nestedBinding(wrapStep('b'));
    const steps = [wrapStep('a'), condition];
    expect(isChainComplete(steps)).toBe(true);
    const stored = {
      sourceType: 'adapter:equals',
      adapterInputs: {
        value: wrapped('a'),
        comparison: { ...stringStatic, value: '0' },
        then: { ...stringStatic, value: 'Free' },
        else: wrapped('b'),
      },
    };
    expect(stepsToSource(steps)).toEqual(stored);
    expect(JSON.stringify(stepsToSource(steps))).toBe(JSON.stringify(stored));
    const read = sourceToSteps(stored, suggestions)!;
    expect(read).toHaveLength(2);
    expect(read[1].chainInput).toBe('value');
    expect(read[1].bindings.then.value).toBe('Free');
    expect(read[1].bindings.else).toEqual(nestedBinding(wrapStep('b')));
    expect(JSON.stringify(stepsToSource(read))).toBe(JSON.stringify(stored));

    // Two transforms next to the previous step: `then` and `else`.
    condition.bindings.then = nestedBinding(wrapStep('c'));
    const both = { ...stored.adapterInputs, then: wrapped('c') };
    expect(stepsToSource(steps)?.adapterInputs).toEqual(both);
    const readBoth = sourceToSteps(stepsToSource(steps), suggestions)!;
    expect(readBoth[1].bindings.then).toEqual(nestedBinding(wrapStep('c')));
    expect(readBoth[1].bindings.else).toEqual(nestedBinding(wrapStep('b')));

    // The previous step in `then`, a transform in `else`.
    const and = laterEquals('then');
    and.bindings.else = nestedBinding(wrapStep('b'));
    const andStored = stepsToSource([wrapStep('a'), and])!;
    expect(andStored.adapterInputs).toEqual({
      value: titleCandidate.source,
      comparison: { ...stringStatic, value: '0' },
      then: wrapped('a'),
      else: wrapped('b'),
    });
    const readAnd = sourceToSteps(andStored, suggestions)!;
    expect(readAnd[0].bindings.prefix.value).toBe('a');
    expect(readAnd[1].chainInput).toBe('then');
    expect(readAnd[1].bindings.else).toEqual(nestedBinding(wrapStep('b')));

    // The default of a Mapping and of a Fallback.
    const mapping: AdapterStep = {
      ...buildMappingStep([{ slot: 1, key: 'blue', value: 'sky' }]),
      chainInput: 'value',
    };
    mapping.bindings.default = nestedBinding(wrapStep('b'));
    const mappingStored = stepsToSource([wrapStep('a'), mapping])!;
    expect(mappingStored.adapterInputs).toEqual({
      value: wrapped('a'),
      case_1: { ...stringStatic, value: 'blue' },
      output_1: { ...stringStatic, value: 'sky' },
      default: wrapped('b'),
    });
    const readMapping = sourceToSteps(mappingStored, suggestions)!;
    expect(readMapping[1].chainInput).toBe('value');
    expect(readMapping[1].bindings.default).toEqual(
      nestedBinding(wrapStep('b')),
    );
    const fallback: AdapterStep = {
      ...createStep(fallbackSuggestion),
      chainInput: 'value',
    };
    fallback.bindings.default = nestedBinding(wrapStep('b'));
    const fallbackStored = stepsToSource([wrapStep('a'), fallback])!;
    expect(fallbackStored.adapterInputs).toEqual({
      value: wrapped('a'),
      default: wrapped('b'),
    });
    expect(
      sourceToSteps(fallbackStored, suggestions)![1].bindings.default,
    ).toEqual(nestedBinding(wrapStep('b')));
  });

  it('shows a Mapping and a Compose text in a branch with their own editors', () => {
    const mapping = {
      sourceType: 'adapter:mapping',
      adapterInputs: {
        value: altCandidate.source,
        case_1: { ...stringStatic, value: 'blue' },
        output_1: { ...stringStatic, value: 'sky' },
        default: { ...stringStatic, value: 'none' },
      },
    };
    const combine = {
      sourceType: 'adapter:combine',
      adapterInputs: {
        pattern: { ...stringStatic, value: 'By {1}' },
        text_1: titleCandidate.source,
      },
    };
    const stored = {
      sourceType: 'adapter:equals',
      adapterInputs: {
        value: wrapped('a'),
        comparison,
        then: mapping,
        else: combine,
      },
    };
    const steps = sourceToSteps(stored, suggestions)!;
    expect(steps.map((step) => step.adapter.id)).toEqual(['wrap', 'equals']);
    const { then, else: otherwise } = steps[1].bindings;
    expect(then.nested?.rows).toEqual([
      { slot: 1, key: 'blue', value: 'sky', originalValue: 'sky' },
    ]);
    expect(then.nested?.bindings.value.candidateId).toBe(altCandidate.id);
    expect(then.nested?.bindings.default.value).toBe('none');
    // The transform of a branch has no previous step: no pill for it.
    expect(otherwise.nested?.parts).toEqual([
      { kind: 'text', text: 'By ' },
      {
        kind: 'field',
        label: 'Title',
        source: titleCandidate.source,
        candidateId: titleCandidate.id,
        slot: 1,
      },
    ]);
    expect(isChainComplete(steps)).toBe(true);
    expect(JSON.stringify(stepsToSource(steps))).toBe(JSON.stringify(stored));
  });

  it('is one level deep: a transform nested deeper is kept as it is stored', () => {
    const unknown = { sourceType: 'adapter:unknown', adapterInputs: {} };
    // A condition in `else` that holds two transforms itself, and a Compose
    // text in `then` with a transform as a pill.
    const deepCondition = {
      sourceType: 'adapter:equals',
      adapterInputs: {
        value: wrapped('c'),
        comparison,
        then: wrapped('d'),
        else: unknown,
      },
    };
    const deepCombine = {
      sourceType: 'adapter:combine',
      adapterInputs: {
        pattern: { ...stringStatic, value: '{1} / {2}' },
        text_1: titleCandidate.source,
        text_2: wrapped('e'),
      },
    };
    const stored = {
      sourceType: 'adapter:equals',
      adapterInputs: {
        value: wrapped('a'),
        comparison,
        then: deepCombine,
        else: deepCondition,
      },
    };
    const steps = sourceToSteps(stored, suggestions)!;
    expect(steps).toHaveLength(2);
    const nestedCondition = steps[1].bindings.else.nested!;
    expect(nestedCondition.adapter.id).toBe('equals');
    // No input of the transform of a branch holds the previous step or a
    // transform that the panel edits.
    expect(nestedCondition.chainInput).toBeUndefined();
    expect(nestedCondition.bindings.value).toEqual({
      mode: 'field',
      enabled: true,
      source: wrapped('c'),
    });
    expect(nestedCondition.bindings.then).toEqual({
      mode: 'field',
      enabled: true,
      source: wrapped('d'),
    });
    expect(nestedCondition.bindings.else).toEqual({
      mode: 'field',
      enabled: true,
      source: unknown,
    });
    expect(steps[1].bindings.then.nested?.parts).toEqual([
      {
        kind: 'field',
        label: 'Title',
        source: titleCandidate.source,
        candidateId: titleCandidate.id,
        slot: 1,
      },
      { kind: 'text', text: ' / ' },
      { kind: 'field', label: 'Field', source: wrapped('e'), slot: 2 },
    ]);
    expect(isChainComplete(steps)).toBe(true);
    expect(JSON.stringify(stepsToSource(steps))).toBe(JSON.stringify(stored));

    // A transform that the panel cannot show at all is kept whole: an
    // adapter that is not offered, a Compose text without a literal pattern.
    const kept = sourceToSteps(
      {
        sourceType: 'adapter:equals',
        adapterInputs: {
          value: wrapped('a'),
          comparison,
          then: unknown,
          else: {
            sourceType: 'adapter:combine',
            adapterInputs: {
              pattern: titleCandidate.source,
              text_1: titleCandidate.source,
            },
          },
        },
      },
      suggestions,
    )!;
    expect(kept[1].bindings.then.mode).toBe('field');
    expect(kept[1].bindings.then.source).toEqual(unknown);
    expect(kept[1].bindings.else.mode).toBe('field');
    // So is a transform in an input that is not a branch: what a condition
    // tests against.
    const operand = sourceToSteps(
      {
        sourceType: 'adapter:equals',
        adapterInputs: {
          value: wrapped('a'),
          comparison: wrapped('b'),
          then: comparison,
        },
      },
      suggestions,
    )!;
    expect(operand[1].bindings.comparison).toEqual({
      mode: 'field',
      enabled: true,
      source: wrapped('b'),
    });
  });

  it('must be complete, and in a place where it is read back the same way', () => {
    const condition = laterEquals('value');
    const chain = () => [wrapStep('a'), condition];
    // An incomplete transform in a branch: its primary input is not bound.
    condition.bindings.else = nestedBinding(createStep(wrapSuggestion));
    expect(isChainComplete(chain())).toBe(false);
    condition.bindings.else = nestedBinding(wrapStep('b'));
    expect(isChainComplete(chain())).toBe(true);
    // A branch in transform mode without a transform.
    condition.bindings.else = { mode: 'transform', enabled: true };
    expect(isChainComplete(chain())).toBe(false);
    // An optional branch that is not written is not judged.
    condition.bindings.else = { mode: 'transform', enabled: false };
    expect(isChainComplete(chain())).toBe(true);
    expect(stepsToSource(chain())?.adapterInputs.else).toBeUndefined();
    condition.bindings.else = nestedBinding(wrapStep('b'));

    // The step moved to the first place: the transform in `else` would be
    // read as the previous step.
    expect(isChainComplete([condition])).toBe(false);
    // The previous step moved behind the transform, or taken out.
    expect(
      isChainComplete([wrapStep('a'), { ...condition, chainInput: null }]),
    ).toBe(false);
    const inThen: AdapterStep = {
      ...condition,
      chainInput: 'then',
      bindings: {
        ...condition.bindings,
        then: nestedBinding(wrapStep('c')),
      },
    };
    // `then` holds the previous step: its own binding is not written.
    expect(isChainComplete([wrapStep('a'), inThen])).toBe(true);
    expect(stepsToSource([wrapStep('a'), inThen])?.adapterInputs.then).toEqual(
      wrapped('a'),
    );
    // "Previous step" is not offered for `else` while `then` would hold a
    // transform again.
    expect(chainInputBlockedBy(inThen, 'else')).toBe('then');
    expect(
      isChainComplete([wrapStep('a'), { ...inThen, chainInput: 'else' }]),
    ).toBe(false);

    // The transform of a branch holds no transform in a branch itself.
    const deep = laterEquals('value');
    const inner = buildEqualsStep();
    inner.bindings.then = {
      mode: 'field',
      enabled: true,
      source: wrapped('c'),
    };
    inner.bindings.else = nestedBinding(wrapStep('d'));
    deep.bindings.else = nestedBinding(inner);
    expect(isStepComplete(inner, 0)).toBe(true);
    expect(isChainComplete([wrapStep('a'), deep])).toBe(false);
  });
});

describe('sourceToSteps', () => {
  it('round-trips a single step', () => {
    const steps = sourceToSteps(serializedEquals, allSuggestions);
    expect(steps).toHaveLength(1);
    expect(steps?.[0].adapter.id).toBe('equals');
    // The field binding is matched back to its candidate.
    expect(steps?.[0].bindings.value.mode).toBe('field');
    expect(steps?.[0].bindings.value.candidateId).toBe(titleCandidate.id);
    // Literal bindings are recognized.
    expect(steps?.[0].bindings.comparison.mode).toBe('literal');
    expect(steps?.[0].bindings.comparison.value).toBe('0');
    // Unbound optional inputs stay disabled.
    expect(steps?.[0].bindings.else.enabled).toBe(false);
    expect(stepsToSource(steps!)).toEqual(serializedEquals);
  });

  it('round-trips a two-step chain', () => {
    const chained = {
      sourceType: 'adapter:wrap',
      adapterInputs: {
        value: serializedEquals,
        prefix: { ...stringStatic, value: '$' },
      },
    };
    const steps = sourceToSteps(chained, allSuggestions);
    expect(steps).toHaveLength(2);
    // Innermost step first.
    expect(steps?.[0].adapter.id).toBe('equals');
    expect(steps?.[1].adapter.id).toBe('wrap');
    expect(steps?.[1].bindings.prefix.value).toBe('$');
    expect(stepsToSource(steps!)).toEqual(chained);
  });

  it('reads the previous step from then, else or default', () => {
    const roundTrip = (source: unknown) => {
      const steps = sourceToSteps(source, allSuggestions)!;
      const written = stepsToSource(steps);
      expect(written).toEqual(source);
      // Also the order of the inputs.
      expect(JSON.stringify(written)).toBe(JSON.stringify(source));
      return steps;
    };
    // OR: the previous step is the `else` of a condition on a field.
    const or = roundTrip({
      sourceType: 'adapter:equals',
      adapterInputs: {
        value: altCandidate.source,
        comparison: { ...stringStatic, value: 'x' },
        then: { ...stringStatic, value: 'Yes' },
        else: serializedEquals,
      },
    });
    expect(or.map((step) => step.adapter.id)).toEqual(['equals', 'equals']);
    expect(or[0].chainInput).toBeUndefined();
    expect(or[1].chainInput).toBe('else');
    // The primary input is bound like any other input.
    expect(or[1].bindings.value.candidateId).toBe(altCandidate.id);
    expect(or[1].bindings.then.value).toBe('Yes');
    // The input that holds the previous step keeps its default binding.
    expect(or[1].bindings.else.enabled).toBe(false);
    // AND: the previous step is `then`.
    const and = roundTrip({
      sourceType: 'adapter:equals',
      adapterInputs: {
        value: altCandidate.source,
        comparison: { ...stringStatic, value: 'x' },
        then: serializedEquals,
        else: { ...stringStatic, value: 'No' },
      },
    });
    expect(and[1].chainInput).toBe('then');
    // A Mapping whose default is another rule, itself a chain of two steps.
    const mapping = roundTrip({
      sourceType: 'adapter:mapping',
      adapterInputs: {
        value: altCandidate.source,
        case_1: { ...stringStatic, value: 'blue' },
        output_1: { ...stringStatic, value: 'sky' },
        default: {
          sourceType: 'adapter:wrap',
          adapterInputs: {
            value: serializedEquals,
            prefix: { ...stringStatic, value: '$' },
          },
        },
      },
    });
    expect(mapping.map((step) => step.adapter.id)).toEqual([
      'equals',
      'wrap',
      'mapping',
    ]);
    expect(mapping.map((step) => step.chainInput)).toEqual([
      undefined,
      'value',
      'default',
    ]);
    expect(mapping[2].rows).toEqual([
      { slot: 1, key: 'blue', value: 'sky', originalValue: 'sky' },
    ]);
  });

  it('reads one nested transform as the previous step and writes the others back as they are stored', () => {
    const wrapped = (prefix: string) => ({
      sourceType: 'adapter:wrap',
      adapterInputs: {
        value: titleCandidate.source,
        prefix: { ...stringStatic, value: prefix },
      },
    });
    const read = (adapterInputs: Record<string, unknown>) => {
      const source = { sourceType: 'adapter:equals', adapterInputs };
      const steps = sourceToSteps(source, allSuggestions)!;
      // Whatever the panel shows, applying writes what was stored.
      expect(JSON.stringify(stepsToSource(steps))).toBe(JSON.stringify(source));
      return steps;
    };
    const comparison = { ...stringStatic, value: 'x' };
    // Two branches hold a transform: the first one is the previous step,
    // the second one is the transform of its branch.
    let steps = read({
      value: altCandidate.source,
      comparison,
      then: wrapped('a'),
      else: wrapped('b'),
    });
    expect(steps).toHaveLength(2);
    expect(steps[0].bindings.prefix.value).toBe('a');
    expect(steps[1].chainInput).toBe('then');
    expect(steps[1].bindings.else.mode).toBe('transform');
    expect(steps[1].bindings.else.nested?.bindings.prefix.value).toBe('b');
    // The primary input comes before a branch.
    steps = read({ value: wrapped('a'), comparison, then: wrapped('b') });
    expect(steps[0].bindings.prefix.value).toBe('a');
    expect(steps[1].chainInput).toBe('value');
    expect(steps[1].bindings.then.nested?.bindings.prefix.value).toBe('b');
    // A transform that the panel cannot show ends the list where the rule
    // finds it: a transform in a later input is not read in its place. It
    // is the transform of its branch.
    const unknown = { sourceType: 'adapter:unknown', adapterInputs: {} };
    steps = read({ value: unknown, comparison, then: wrapped('b') });
    expect(steps).toHaveLength(1);
    expect(steps[0].chainInput).toBeUndefined();
    expect(steps[0].bindings.value).toEqual({
      mode: 'field',
      enabled: true,
      source: unknown,
    });
    expect(steps[0].bindings.then.nested?.bindings.prefix.value).toBe('b');
    // A transform in a branch that the panel cannot show is kept as it is
    // stored.
    steps = read({ value: wrapped('a'), comparison, then: unknown });
    expect(steps).toHaveLength(2);
    expect(steps[1].bindings.then).toEqual({
      mode: 'field',
      enabled: true,
      source: unknown,
    });
    // An input that cannot hold the previous step: what a condition tests
    // against, the output of a Mapping row.
    steps = read({
      value: altCandidate.source,
      comparison: wrapped('a'),
      then: comparison,
    });
    expect(steps).toHaveLength(1);
    expect(steps[0].bindings.comparison.source).toEqual(wrapped('a'));
    const mapping = {
      sourceType: 'adapter:mapping',
      adapterInputs: {
        value: altCandidate.source,
        case_1: { ...stringStatic, value: 'blue' },
        output_1: wrapped('a'),
      },
    };
    const mappingSteps = sourceToSteps(mapping, allSuggestions)!;
    expect(mappingSteps).toHaveLength(1);
    expect(mappingSteps[0].rows?.[0].source).toEqual(wrapped('a'));
    expect(stepsToSource(mappingSteps)).toEqual(mapping);
  });

  it('round-trips mapping rows, keeping the numbers of their pairs', () => {
    const source = {
      sourceType: 'adapter:mapping',
      adapterInputs: {
        value: titleCandidate.source,
        case_1: { ...stringStatic, value: 'blue' },
        output_1: { ...stringStatic, value: 'primary' },
        // The pair numbers in use can have gaps.
        case_3: { ...stringStatic, value: 'red' },
        output_3: { ...stringStatic, value: 'danger' },
        default: { ...stringStatic, value: 'neutral' },
      },
    };
    const steps = sourceToSteps(source, allSuggestions);
    expect(steps?.[0].rows).toEqual([
      { slot: 1, key: 'blue', value: 'primary', originalValue: 'primary' },
      { slot: 3, key: 'red', value: 'danger', originalValue: 'danger' },
    ]);
    // The pairs are not read into per-slot bindings.
    expect(steps?.[0].bindings.case_1.enabled).toBe(false);
    expect(steps?.[0].bindings.default.value).toBe('neutral');
    const serialized = stepsToSource(steps!);
    expect(serialized).toEqual(source);
    expect(Object.keys(serialized!.adapterInputs)).toEqual(
      Object.keys(source.adapterInputs),
    );
  });

  it('round-trips typed mapping outputs without losing their types', () => {
    const source = {
      sourceType: 'adapter:mapping',
      adapterInputs: {
        value: titleCandidate.source,
        case_1: { ...stringStatic, value: '1' },
        output_1: { ...integerStatic, value: 1 },
        // A text where the prop takes an integer: kept while unedited.
        case_2: { ...stringStatic, value: 'flag' },
        output_2: { ...integerStatic, value: '2' },
      },
    };
    const steps = sourceToSteps(source, [integerMappingSuggestion]);
    expect(steps?.[0].rows).toEqual([
      { slot: 1, key: '1', value: '1', originalValue: 1 },
      { slot: 2, key: 'flag', value: '2', originalValue: '2' },
    ]);
    // Unedited rows keep their original typed values.
    expect(stepsToSource(steps!)).toEqual(source);
    // An edited row is typed by the output slot.
    steps![0].rows![1].value = '3';
    expect(stepsToSource(steps!)?.adapterInputs.output_2).toEqual({
      ...integerStatic,
      value: 3,
    });
  });

  it('edits a mapping output as the text that was typed, whatever its stored form', () => {
    const source = {
      sourceType: 'adapter:mapping',
      adapterInputs: {
        value: titleCandidate.source,
        case_1: { ...stringStatic, value: 'Engineering' },
        output_1: storedLink('https://example.com/careers/engineering'),
        case_2: { ...stringStatic, value: 'Design' },
        output_2: storedLink('https://example.com/careers/design'),
        default: storedLink('https://example.com/careers'),
      },
    };
    const steps = sourceToSteps(source, [linkMappingSuggestion]);
    // The rows and the default show the URL, not the stored object.
    expect(steps?.[0].rows).toEqual([
      {
        slot: 1,
        key: 'Engineering',
        value: 'https://example.com/careers/engineering',
        originalValue: source.adapterInputs.output_1.value,
      },
      {
        slot: 2,
        key: 'Design',
        value: 'https://example.com/careers/design',
        originalValue: source.adapterInputs.output_2.value,
      },
    ]);
    expect(steps?.[0].bindings.default).toEqual({
      mode: 'literal',
      enabled: true,
      value: 'https://example.com/careers',
      originalValue: source.adapterInputs.default.value,
    });
    // Unedited, every value is written back as it was stored.
    expect(stepsToSource(steps!)).toEqual(source);

    // An edit replaces the URL inside the stored value.
    steps![0].rows![1].value = 'https://example.com/jobs/design';
    steps![0].bindings.default.value = 'https://example.com/jobs';
    // A new row has no stored form yet: the server gives it one.
    steps![0].rows!.push({ slot: 3, key: 'Sales', value: '/careers/sales' });
    const edited = stepsToSource(steps!)?.adapterInputs;
    expect(edited?.output_1).toEqual(source.adapterInputs.output_1);
    expect(edited?.output_2).toEqual(
      storedLink('https://example.com/jobs/design'),
    );
    expect(edited?.default).toEqual(storedLink('https://example.com/jobs'));
    expect(edited?.output_3).toEqual({
      ...linkStatic,
      value: '/careers/sales',
    });
  });

  it('reads a stored literal of a single slot as the text that was typed', () => {
    const then = makeSlot('then', true, {
      mirrorsOutput: true,
      schema: { type: 'string', contentMediaType: 'text/html' },
      candidates: [],
      static: htmlStatic,
      staticTextProperty: 'value',
    });
    const suggestion: AdapterSuggestion = {
      label: 'Equals',
      adapter: catalogAdapter({
        id: 'equals',
        inputs: [
          makeSlot('value', true),
          makeSlot('comparison', true),
          then,
          { ...then, name: 'else', required: false },
        ],
      }),
    };
    const html = (value: unknown) => ({ ...htmlStatic, value });
    const source = {
      sourceType: 'adapter:equals',
      adapterInputs: {
        value: titleCandidate.source,
        comparison: { ...stringStatic, value: 'x' },
        then: html({ value: '<p>Yes</p>', format: 'canvas_html_block' }),
        // A value the editor has no text for: kept as it is.
        else: html({ format: 'canvas_html_block' }),
      },
    };
    const steps = sourceToSteps(source, [suggestion]);
    expect(steps?.[0].bindings.then).toEqual({
      mode: 'literal',
      enabled: true,
      value: '<p>Yes</p>',
      originalValue: source.adapterInputs.then.value,
    });
    expect(steps?.[0].bindings.else).toEqual({
      mode: 'field',
      enabled: true,
      source: source.adapterInputs.else,
    });
    expect(stepsToSource(steps!)).toEqual(source);
    // An edit keeps the rest of the stored value: here the text format.
    steps![0].bindings.then.value = '<p>No</p>';
    expect(stepsToSource(steps!)?.adapterInputs.then).toEqual(
      html({ value: '<p>No</p>', format: 'canvas_html_block' }),
    );
  });

  it('keeps a mapping output that is not a literal verbatim', () => {
    const source = {
      sourceType: 'adapter:mapping',
      adapterInputs: {
        value: titleCandidate.source,
        // Written outside the editor: the editor writes literal outputs only.
        case_1: { ...stringStatic, value: 'blue' },
        output_1: altCandidate.source,
        // A literal that was not written from the output slot's template.
        case_2: { ...stringStatic, value: 'red' },
        output_2: { ...integerStatic, value: 7 },
        // A literal whose stored value the editor has no text for.
        case_3: { ...stringStatic, value: 'green' },
        output_3: { ...stringStatic, value: { text: 'success' } },
      },
    };
    const steps = sourceToSteps(source, allSuggestions);
    expect(steps?.[0].rows).toEqual([
      { slot: 1, key: 'blue', value: '', source: altCandidate.source },
      {
        slot: 2,
        key: 'red',
        value: '',
        source: { ...integerStatic, value: 7 },
      },
      {
        slot: 3,
        key: 'green',
        value: '',
        source: { ...stringStatic, value: { text: 'success' } },
      },
    ]);
    expect(isChainComplete(steps!)).toBe(true);
    expect(stepsToSource(steps!)).toEqual(source);
  });

  it('preserves a static source written from a different template verbatim', () => {
    const integerStaticSource = {
      sourceType: 'static:field_item:integer',
      expression: 'ℹ︎integer␟value',
      value: 5,
    };
    // The equals `comparison` slot accepts anything but its static template
    // is a string: decoding this as a literal would turn the integer into a string.
    const source = {
      sourceType: 'adapter:equals',
      adapterInputs: {
        value: titleCandidate.source,
        comparison: integerStaticSource,
        then: { ...stringStatic, value: 'Free' },
      },
    };
    const steps = sourceToSteps(source, allSuggestions);
    expect(steps?.[0].bindings.comparison.mode).toBe('field');
    expect(steps?.[0].bindings.comparison.source).toEqual(integerStaticSource);
    expect(stepsToSource(steps!)).toEqual(source);
  });

  it('round-trips combine through pill-editor parts', () => {
    // The number of a placeholder is not its position.
    const source = {
      sourceType: 'adapter:combine',
      adapterInputs: {
        pattern: { ...stringStatic, value: '{2} and {1}' },
        text_2: titleCandidate.source,
        text_1: altCandidate.source,
      },
    };
    const steps = sourceToSteps(source, allSuggestions);
    // Combine reconstructs pill-editor parts rather than per-slot bindings.
    // A pill keeps the number of its input.
    expect(steps?.[0].parts).toEqual([
      {
        kind: 'field',
        label: 'Title',
        source: titleCandidate.source,
        candidateId: titleCandidate.id,
        slot: 2,
      },
      { kind: 'text', text: ' and ' },
      {
        kind: 'field',
        label: 'Alternative text',
        source: altCandidate.source,
        candidateId: altCandidate.id,
        slot: 1,
      },
    ]);
    const written = stepsToSource(steps!);
    expect(written).toEqual(source);
    expect(Object.keys(written!.adapterInputs)).toEqual([
      'pattern',
      'text_2',
      'text_1',
    ]);
  });

  it('converts a stored combine source without a pattern to a pattern', () => {
    // The panel always writes a pattern, but a stored source (config import,
    // API client) can join its parts with a separator, or with none: the
    // server then joins them with a single space. The separator becomes
    // literal text between the parts.
    const text = (value: string) => ({ ...stringStatic, value });
    const convert = (adapterInputs: Record<string, unknown>) =>
      stepsToSource(
        sourceToSteps(
          { sourceType: 'adapter:combine', adapterInputs },
          allSuggestions,
        )!,
      )?.adapterInputs;
    expect(
      convert({
        text_1: titleCandidate.source,
        text_2: altCandidate.source,
        separator: text(' | '),
      }),
    ).toEqual({
      pattern: text('{1} | {2}'),
      text_1: titleCandidate.source,
      text_2: altCandidate.source,
    });
    expect(
      convert({ text_1: titleCandidate.source, text_2: altCandidate.source }),
    ).toEqual({
      pattern: text('{1} {2}'),
      text_1: titleCandidate.source,
      text_2: altCandidate.source,
    });
    // What the panel wrote before it wrote patterns: literal parts and an
    // empty separator. The pills are numbered anew.
    expect(
      convert({
        text_1: text('By '),
        text_2: titleCandidate.source,
        text_3: text(' {draft}'),
        separator: text(''),
      }),
    ).toEqual({
      pattern: text('By {1} {{draft}}'),
      text_1: titleCandidate.source,
    });
    // The server skips an empty literal part along with its separator.
    expect(
      convert({
        text_1: text('A'),
        text_2: text(''),
        text_3: titleCandidate.source,
        separator: text('-'),
      }),
    ).toEqual({ pattern: text('A-{1}'), text_1: titleCandidate.source });
    // As a later chain step too.
    expect(
      convert({ text_1: serializedEquals, text_2: altCandidate.source }),
    ).toEqual({
      pattern: text('{1} {2}'),
      text_1: serializedEquals,
      text_2: altCandidate.source,
    });
  });

  it('reads one nested transform of a Compose text as the previous step and the others as pills', () => {
    const wrapped = {
      sourceType: 'adapter:wrap',
      adapterInputs: {
        value: altCandidate.source,
        prefix: { ...stringStatic, value: '$' },
      },
    };
    const unknown = { sourceType: 'adapter:unknown', adapterInputs: {} };
    // Three text inputs hold a transform.
    const source = {
      sourceType: 'adapter:combine',
      adapterInputs: {
        pattern: { ...stringStatic, value: '{3} by {1}{2}' },
        text_3: serializedEquals,
        text_1: wrapped,
        text_2: unknown,
      },
    };
    const steps = sourceToSteps(source, allSuggestions)!;
    // The one with the lowest number is the previous step, wherever the
    // pattern places it.
    expect(steps.map((step) => step.adapter.id)).toEqual(['wrap', 'combine']);
    expect(steps[1].parts).toEqual([
      // One that the panel can show is a transform pill.
      { kind: 'transform', step: buildEqualsStep(), slot: 3 },
      { kind: 'text', text: ' by ' },
      { kind: 'previous', slot: 1 },
      // One that it cannot show is a pill that is kept as it is stored.
      {
        kind: 'field',
        label: 'Field',
        source: unknown,
        candidateId: undefined,
        slot: 2,
      },
    ]);
    expect(JSON.stringify(stepsToSource(steps))).toBe(JSON.stringify(source));
  });

  it('does not edit a combine source whose separator is not a literal', () => {
    // Only a source written outside the editor: the text between the parts
    // is not known, so the pill editor cannot show it.
    const source = {
      sourceType: 'adapter:combine',
      adapterInputs: {
        text_1: titleCandidate.source,
        text_2: altCandidate.source,
        separator: titleCandidate.source,
      },
    };
    expect(isCombineSourceEditable(source)).toBe(false);
    expect(sourceToSteps(source, allSuggestions)).toBeNull();
    // Nested, it is an opaque bound value that is written back verbatim.
    const wrapped = {
      sourceType: 'adapter:wrap',
      adapterInputs: {
        value: source,
        prefix: { ...stringStatic, value: '$' },
      },
    };
    const steps = sourceToSteps(wrapped, allSuggestions);
    expect(steps).toHaveLength(1);
    expect(stepsToSource(steps!)).toEqual(wrapped);
  });

  it('returns null for non-adapter sources', () => {
    expect(sourceToSteps(titleCandidate.source, allSuggestions)).toBeNull();
    expect(sourceToSteps(undefined, allSuggestions)).toBeNull();
    expect(sourceToSteps(null, allSuggestions)).toBeNull();
  });

  it('returns null when the outermost adapter has no suggestion', () => {
    expect(
      sourceToSteps(
        { sourceType: 'adapter:unknown', adapterInputs: {} },
        allSuggestions,
      ),
    ).toBeNull();
  });

  it('preserves a nested unknown adapter as an opaque bound value', () => {
    const unknownInner = {
      sourceType: 'adapter:unknown',
      adapterInputs: {},
    };
    const source = {
      sourceType: 'adapter:wrap',
      adapterInputs: {
        value: unknownInner,
        prefix: { ...stringStatic, value: '$' },
      },
    };
    const steps = sourceToSteps(source, allSuggestions);
    expect(steps).toHaveLength(1);
    expect(steps?.[0].bindings.value.mode).toBe('field');
    expect(steps?.[0].bindings.value.source).toEqual(unknownInner);
    expect(stepsToSource(steps!)).toEqual(source);
  });
});

describe('comparing sources', () => {
  it('compares sources whatever the order of their keys', () => {
    expect(
      sameSource({ a: 1, b: { c: 2, d: 3 } }, { b: { d: 3, c: 2 }, a: 1 }),
    ).toBe(true);
    expect(sameSource({ a: 1 }, { a: 2 })).toBe(false);
    expect(sameSource(null, undefined)).toBe(true);
    expect(sameSource([1, 2], [2, 1])).toBe(false);
  });
});

// The cases of the chain link rule that the server checks too, with the
// declarations of the adapters that it checks against the plugins: the two
// implementations of the rule cannot drift apart.
// @see tests/fixtures/prop-adapters/chain-link.json
// @see \Drupal\Tests\canvas\Kernel\PropSource\AdaptedPropSourceTest::testChainLinkRule()
describe('the chain link rule, as the server implements it', () => {
  const fixtureSuggestions: AdapterSuggestion[] = Object.entries(
    chainLinkFixture.adapters,
  ).map(([id, declaration]) => ({
    label: id,
    adapter: {
      id,
      ...(declaration.editor === null
        ? {}
        : { editor: declaration.editor as 'pattern' | 'pairs' }),
      inputs: declaration.inputs.map((input) =>
        makeSlot(input.name, 'required' in input && input.required === true, {
          mirrorsOutput:
            'mirrorsOutput' in input && input.mirrorsOutput === true,
          candidates: [],
        }),
      ),
    },
  }));

  it.each(chainLinkFixture.cases)('$label', ({ source, steps }) => {
    const read = sourceToSteps(source, fixtureSuggestions);
    expect(
      read?.map((step, index) => ({
        adapter: step.adapter.id,
        chainInput:
          step.adapter.editor === 'pattern' && index > 0
            ? // The text input of the pill of the previous step.
              `text_${step.parts?.find((part) => part.kind === 'previous')?.slot}`
            : (step.chainInput ?? null),
      })),
    ).toEqual(steps);
    // The steps are written back as they were read.
    expect(sameSource(stepsToSource(read!), source)).toBe(true);
  });
});
