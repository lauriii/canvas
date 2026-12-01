import { describe, expect, it } from 'vitest';

import {
  BRIDGING_ADAPTER_IDS,
  buildCandidateTree,
  candidateShortLabel,
  COMBINE_MAX_PARTS,
  combineChainInputName,
  combineHasContent,
  combinePartsToInputs,
  combineSourceToParts,
  combineTextCandidates,
  createStep,
  createStepWithPrimaryField,
  getPrimaryInputName,
  humanizeEnumValue,
  humanizeInputName,
  isAdapterConfigurable,
  isChainComplete,
  isStepComplete,
  linkedSourceShortLabel,
  MAPPING_MAX_ROWS,
  mappingDuplicateRowSlots,
  mappingSourceToRows,
  nextMappingRowSlot,
  normalizeChainSteps,
  serializeMappingRowOutput,
  sourceToSteps,
  stepsToSource,
  supportsLiteralBinding,
} from '@/components/form/components/drupal/adapterSource';

import type {
  AdapterInputSlot,
  AdapterStep,
  AdapterSuggestion,
  CombinePart,
  MappingRow,
  SlotCandidate,
} from '@/components/form/components/drupal/adapterSource';

const stringStatic = {
  sourceType: 'static:field_item:string',
  expression: 'ℹ︎string␟value',
  value: null,
};

const integerStatic = {
  sourceType: 'static:field_item:integer',
  expression: 'ℹ︎integer␟value',
  value: null,
};

const booleanStatic = {
  sourceType: 'static:field_item:boolean',
  expression: 'ℹ︎boolean␟value',
  value: null,
};

const titleCandidate = {
  id: 'candidate-title',
  label: 'Title',
  source: {
    sourceType: 'entity-field',
    expression: 'ℹ︎␜entity:node:article␝title␞␟value',
  },
};

const altCandidate = {
  id: 'candidate-alt',
  label: 'Image → Alternative text',
  source: {
    sourceType: 'entity-field',
    expression: 'ℹ︎␜entity:node:article␝field_image␞␟alt',
  },
};

const makeSlot = (
  name: string,
  required: boolean,
  overrides: Partial<AdapterInputSlot> = {},
): AdapterInputSlot => ({
  name,
  required,
  mirrorsOutput: false,
  schema: null,
  candidates: [titleCandidate, altCandidate],
  static: stringStatic,
  ...overrides,
});

const equalsSuggestion: AdapterSuggestion = {
  id: 'suggestion-equals',
  label: 'Equals',
  adapter: {
    id: 'equals',
    inputs: [
      makeSlot('value', true),
      makeSlot('comparison', true),
      makeSlot('then', true, {
        mirrorsOutput: true,
        schema: { type: 'string' },
      }),
      makeSlot('else', false, {
        mirrorsOutput: true,
        schema: { type: 'string' },
      }),
      makeSlot('negate', false, {
        schema: { type: 'boolean' },
        candidates: [],
        static: booleanStatic,
      }),
    ],
  },
};

const wrapSuggestion: AdapterSuggestion = {
  id: 'suggestion-wrap',
  label: 'Wrap',
  adapter: {
    id: 'wrap',
    inputs: [
      makeSlot('value', true),
      makeSlot('prefix', false),
      makeSlot('suffix', false),
    ],
  },
};

// The slots of a mapping: `value`, the case/output pairs in declaration
// order (the suggester declares 20 of them), and `default`. A case is a
// setting, so it has no field candidates; nor has an output, which mirrors
// the target prop shape like `default` does.
const makeMappingSlots = (
  output: Partial<AdapterInputSlot>,
  pairs: number = 4,
): AdapterInputSlot[] => [
  makeSlot('value', true),
  ...Array.from({ length: pairs }, (_, index) => [
    makeSlot(`case_${index + 1}`, false, {
      schema: { type: 'string' },
      candidates: [],
    }),
    makeSlot(`output_${index + 1}`, false, {
      mirrorsOutput: true,
      candidates: [],
      ...output,
    }),
  ]).flat(),
  makeSlot('default', false, { mirrorsOutput: true, ...output }),
];

// A mapping for a text prop.
const mappingSuggestion: AdapterSuggestion = {
  id: 'suggestion-mapping',
  label: 'Mapping',
  adapter: {
    id: 'mapping',
    inputs: makeMappingSlots({ schema: { type: 'string' } }),
  },
};

// A mapping for an integer prop: the output slots type the outputs.
const integerMappingSuggestion: AdapterSuggestion = {
  id: 'suggestion-mapping',
  label: 'Mapping',
  adapter: {
    id: 'mapping',
    inputs: makeMappingSlots({
      schema: { type: 'integer' },
      static: integerStatic,
    }),
  },
};

// A mapping step with its value bound to the Title field.
const buildMappingStep = (
  rows: MappingRow[],
  suggestion: AdapterSuggestion = mappingSuggestion,
): AdapterStep => {
  const step = createStep(suggestion);
  step.bindings.value = {
    mode: 'field',
    enabled: true,
    candidateId: titleCandidate.id,
    source: titleCandidate.source,
  };
  step.rows = rows;
  return step;
};

const combineSuggestion: AdapterSuggestion = {
  id: 'suggestion-combine',
  label: 'Combine',
  adapter: {
    id: 'combine',
    inputs: [
      makeSlot('text_1', true),
      makeSlot('text_2', true),
      makeSlot('text_3', false),
      makeSlot('text_4', false),
      makeSlot('separator', false, { candidates: [] }),
    ],
  },
};

// A bridging adapter: `value` (required, the primary input) plus a required
// `default` that the user must still fill after picking a field.
const fallbackSuggestion: AdapterSuggestion = {
  id: 'suggestion-fallback',
  label: 'Fallback',
  adapter: {
    id: 'fallback',
    inputs: [
      makeSlot('value', true, { mirrorsOutput: true }),
      makeSlot('default', true, { mirrorsOutput: true }),
    ],
  },
};

const allSuggestions = [
  equalsSuggestion,
  wrapSuggestion,
  mappingSuggestion,
  combineSuggestion,
];

// Builds the configured "Equals" step used across several tests: value bound
// to the Title field, comparison and then bound to literals.
const buildEqualsStep = () => {
  const step = createStep(equalsSuggestion);
  step.bindings.value = {
    mode: 'field',
    enabled: true,
    candidateId: titleCandidate.id,
    source: titleCandidate.source,
  };
  step.bindings.comparison = { mode: 'literal', enabled: true, value: '0' };
  step.bindings.then = { mode: 'literal', enabled: true, value: 'Free' };
  return step;
};

const serializedEquals = {
  sourceType: 'adapter:equals',
  adapterInputs: {
    value: titleCandidate.source,
    comparison: { ...stringStatic, value: '0' },
    then: { ...stringStatic, value: 'Free' },
  },
};

describe('humanizeInputName', () => {
  it('capitalizes and replaces underscores', () => {
    expect(humanizeInputName('text_1')).toBe('Text 1');
    expect(humanizeInputName('needle')).toBe('Needle');
    expect(humanizeInputName('value')).toBe('Value');
    expect(humanizeInputName('starts_with')).toBe('Starts with');
    expect(humanizeInputName('imageStyle')).toBe('Image style');
    // Acronyms stay intact, and enum values keep their capitals.
    expect(humanizeInputName('ctaURL')).toBe('CtaURL');
    expect(humanizeEnumValue('YouTube')).toBe('YouTube');
    expect(humanizeEnumValue('starts_with')).toBe('Starts with');
  });
});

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
    // An explicit empty separator is emitted so the parts concatenate directly.
    expect(stepsToSource([step])).toEqual({
      sourceType: 'adapter:combine',
      adapterInputs: {
        text_1: titleCandidate.source,
        text_2: { ...stringStatic, value: 'and' },
        text_3: altCandidate.source,
        separator: { ...stringStatic, value: '' },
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

  it('rejects an empty chain', () => {
    expect(isChainComplete([])).toBe(false);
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
    const source = {
      sourceType: 'adapter:combine',
      adapterInputs: {
        text_1: titleCandidate.source,
        text_2: { ...stringStatic, value: 'and' },
        text_3: altCandidate.source,
        separator: { ...stringStatic, value: '' },
      },
    };
    const steps = sourceToSteps(source, allSuggestions);
    // Combine reconstructs pill-editor parts rather than per-slot bindings.
    expect(steps?.[0].parts).toEqual([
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
    ]);
    expect(stepsToSource(steps!)).toEqual(source);
  });

  it('writes the separator of a stored combine source back unchanged', () => {
    // The panel only authors an empty separator, but a stored source (config
    // import, API client) can hold any separator, or none: the server then
    // joins the parts with a single space.
    const withSeparator = {
      sourceType: 'adapter:combine',
      adapterInputs: {
        text_1: titleCandidate.source,
        text_2: altCandidate.source,
        separator: { ...stringStatic, value: ' | ' },
      },
    };
    const withoutSeparator = {
      sourceType: 'adapter:combine',
      adapterInputs: {
        text_1: titleCandidate.source,
        text_2: altCandidate.source,
      },
    };
    [withSeparator, withoutSeparator].forEach((source) => {
      const steps = sourceToSteps(source, allSuggestions);
      expect(stepsToSource(steps!)).toEqual(source);
      // Editing the parts keeps the stored separator.
      steps![0].parts = [...steps![0].parts!, { kind: 'text', text: '!' }];
      expect(stepsToSource(steps!)?.adapterInputs).toEqual({
        ...source.adapterInputs,
        text_3: { ...stringStatic, value: '!' },
      });
    });
    // As a later chain step too.
    const chained = {
      sourceType: 'adapter:combine',
      adapterInputs: { text_1: serializedEquals, text_2: altCandidate.source },
    };
    expect(stepsToSource(sourceToSteps(chained, allSuggestions)!)).toEqual(
      chained,
    );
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

describe('mapping rows helpers', () => {
  const textOutput = makeSlot('output_1', false, {
    mirrorsOutput: true,
    schema: { type: 'string' },
    candidates: [],
  });
  const typedOutput = (type: string, extra: Record<string, unknown> = {}) =>
    makeSlot('output_1', false, {
      mirrorsOutput: true,
      schema: { type, ...extra },
      candidates: [],
    });
  const output = (
    row: Partial<MappingRow>,
    slot: AdapterInputSlot = textOutput,
  ) =>
    serializeMappingRowOutput({ slot: 1, key: 'a', value: '', ...row }, slot);

  it('types an edited or new output by the output slot', () => {
    expect(output({ value: '2' }, typedOutput('integer'))?.value).toBe(2);
    // Values the type cannot represent stay strings: the preview rejects
    // them.
    expect(output({ value: 'x' }, typedOutput('integer'))?.value).toBe('x');
    expect(output({ value: 'true' }, typedOutput('boolean'))?.value).toBe(true);
    expect(output({ value: '2.5' }, typedOutput('number'))?.value).toBe(2.5);
    expect(output({ value: '2' })).toEqual({ ...stringStatic, value: '2' });
    // A slot that accepts any value takes text.
    expect(
      output({ value: '2' }, makeSlot('output_1', false, { candidates: [] })),
    ).toEqual({ ...stringStatic, value: '2' });
  });

  it('keeps the original typed value for unedited rows only', () => {
    expect(output({ value: '1', originalValue: 1 })?.value).toBe(1);
    // An edited row no longer matches its original value and is typed again.
    expect(
      output({ value: '2', originalValue: 1 }, typedOutput('integer'))?.value,
    ).toBe(2);
  });

  it('accepts an empty output for a text prop only', () => {
    // The case maps to an empty text.
    expect(output({ value: '' })).toEqual({ ...stringStatic, value: '' });
    // Any other prop has no empty value: the row has no output yet.
    expect(output({ value: '' }, typedOutput('integer'))).toBeNull();
    expect(output({ value: '' }, typedOutput('boolean'))).toBeNull();
    expect(
      output({ value: '' }, typedOutput('string', { enum: ['a', 'b'] })),
    ).toBeNull();
  });

  it('has no output when the output slot takes no literal', () => {
    expect(
      output({ value: 'x' }, makeSlot('output_1', false, { static: null })),
    ).toBeNull();
    expect(output({ value: 'x' }, typedOutput('object'))).toBeNull();
    expect(
      serializeMappingRowOutput({ slot: 1, key: 'a', value: 'x' }, undefined),
    ).toBeNull();
  });

  it('numbers a new row after the highest number in use', () => {
    const rows = (...slots: number[]): MappingRow[] =>
      slots.map((slot) => ({ slot, key: `case ${slot}`, value: '' }));
    expect(nextMappingRowSlot([])).toBe(1);
    expect(nextMappingRowSlot(rows(1, 2, 3))).toBe(4);
    // A removed row leaves a gap: the rows after it are not renumbered, and
    // the gap is not filled while a higher number is free.
    expect(nextMappingRowSlot(rows(1, 3))).toBe(4);
    // The number of a removed last row is free again.
    expect(nextMappingRowSlot(rows(1, 2))).toBe(3);
    // Past the last pair, the lowest free number is used.
    expect(nextMappingRowSlot(rows(1, 2, 4, MAPPING_MAX_ROWS))).toBe(3);
    // No number is free when every pair is in use.
    const all = Array.from({ length: MAPPING_MAX_ROWS }, (_, i) => i + 1);
    expect(nextMappingRowSlot(rows(...all))).toBeNull();
  });

  it('finds the rows that repeat an earlier case', () => {
    expect(
      mappingDuplicateRowSlots([
        { slot: 1, key: 'a', value: '' },
        { slot: 2, key: 'b', value: '' },
        { slot: 4, key: 'a', value: '' },
        // Rows without a case are not written, so they repeat nothing.
        { slot: 5, key: '', value: '' },
        { slot: 6, key: '', value: '' },
      ]),
    ).toEqual(new Set([4]));
  });

  it('reads the pairs in the order of their numbers', () => {
    const rows = mappingSourceToRows(
      {
        sourceType: 'adapter:mapping',
        adapterInputs: {
          value: titleCandidate.source,
          // Stored out of order: the server tests `case_2` before `case_3`.
          case_3: { ...stringStatic, value: 'red' },
          output_3: { ...stringStatic, value: 'danger' },
          case_2: { ...stringStatic, value: 'blue' },
          output_2: { ...stringStatic, value: '' },
        },
      },
      mappingSuggestion.adapter,
    );
    expect(rows).toEqual([
      { slot: 2, key: 'blue', value: '', originalValue: '' },
      { slot: 3, key: 'red', value: 'danger', originalValue: 'danger' },
    ]);
  });

  it('falls back to a single empty row when no pair is stored', () => {
    expect(
      mappingSourceToRows(
        {
          sourceType: 'adapter:mapping',
          adapterInputs: { value: titleCandidate.source },
        },
        mappingSuggestion.adapter,
      ),
    ).toEqual([{ slot: 1, key: '', value: '' }]);
  });
});

describe('mapping step completeness', () => {
  it('needs at least one case', () => {
    expect(isStepComplete(createStep(mappingSuggestion), 1)).toBe(false);
    expect(isStepComplete(buildMappingStep([]), 0)).toBe(false);
    expect(
      isStepComplete(buildMappingStep([{ slot: 1, key: '', value: 'x' }]), 0),
    ).toBe(false);
    expect(
      isStepComplete(buildMappingStep([{ slot: 1, key: 'a', value: 'x' }]), 0),
    ).toBe(true);
  });

  it('still needs its value', () => {
    const step = createStep(mappingSuggestion);
    step.rows = [{ slot: 1, key: 'a', value: 'x' }];
    expect(isStepComplete(step, 0)).toBe(false);
    // A later step takes the previous step's output as its value.
    expect(isStepComplete(step, 1)).toBe(true);
  });

  it('needs an output for every case, unless the prop is text', () => {
    const rows = [
      { slot: 1, key: 'a', value: '1' },
      { slot: 2, key: 'b', value: '' },
    ];
    expect(isStepComplete(buildMappingStep(rows), 0)).toBe(true);
    expect(
      isStepComplete(buildMappingStep(rows, integerMappingSuggestion), 0),
    ).toBe(false);
  });

  it('does not accept a case that is listed twice', () => {
    const step = buildMappingStep([
      { slot: 1, key: 'a', value: 'x' },
      { slot: 2, key: 'a', value: 'y' },
    ]);
    expect(isStepComplete(step, 0)).toBe(false);
    step.rows![1].key = 'b';
    expect(isStepComplete(step, 0)).toBe(true);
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
      isAdapterConfigurable({
        id: 'mapping',
        inputs: makeMappingSlots({ ...videoSlot, static: null }),
      }),
    ).toBe(false);
    expect(isAdapterConfigurable(mappingSuggestion.adapter)).toBe(true);
    expect(isAdapterConfigurable(integerMappingSuggestion.adapter)).toBe(true);
  });
});

describe('BRIDGING_ADAPTER_IDS', () => {
  it('is the curated set of fallback and format_date only', () => {
    expect(BRIDGING_ADAPTER_IDS).toEqual(['fallback', 'format_date']);
  });
});

describe('createStepWithPrimaryField', () => {
  it('pre-binds the primary input to the chosen field candidate', () => {
    const step = createStepWithPrimaryField(fallbackSuggestion, titleCandidate);
    // `value` is the primary input (first required) and is bound to the field.
    expect(step.bindings.value).toEqual({
      mode: 'field',
      enabled: true,
      candidateId: titleCandidate.id,
      source: titleCandidate.source,
    });
  });

  it('leaves the other inputs at their defaults', () => {
    const step = createStepWithPrimaryField(fallbackSuggestion, titleCandidate);
    // `default` is required but unbound, so it keeps the default binding.
    expect(step.bindings.default.enabled).toBe(true);
    expect(step.bindings.default.source).toBeUndefined();
    expect(step.bindings.default.candidateId).toBeUndefined();
  });

  it('opens format_date with the format slot on the literal editor', () => {
    // Both slots are strings with matching text field candidates.
    const formatDateSuggestion: AdapterSuggestion = {
      id: 'suggestion-format-date',
      label: 'Date conversion',
      adapter: {
        id: 'format_date',
        inputs: [
          makeSlot('date', true, { schema: { type: 'string' } }),
          makeSlot('format', true, { schema: { type: 'string' } }),
        ],
      },
    };
    const step = createStepWithPrimaryField(
      formatDateSuggestion,
      titleCandidate,
    );
    expect(step.bindings.date.mode).toBe('field');
    // A date format is picked from the known formats, not read from a field.
    expect(step.bindings.format).toEqual({ mode: 'literal', enabled: true });
    expect(isStepComplete(step, 0)).toBe(false);

    step.bindings.format.value = 'medium';
    expect(stepsToSource([step])).toEqual({
      sourceType: 'adapter:format_date',
      adapterInputs: {
        date: titleCandidate.source,
        format: { ...stringStatic, value: 'medium' },
      },
    });
    // Other string slots with field candidates still open field-bound.
    expect(createStep(fallbackSuggestion).bindings.default.mode).toBe('field');
  });

  it('is incomplete until the remaining required input is filled', () => {
    const step = createStepWithPrimaryField(fallbackSuggestion, titleCandidate);
    // Only the primary field is bound; `default` still needs a value.
    expect(isStepComplete(step, 0)).toBe(false);

    step.bindings.default = {
      mode: 'field',
      enabled: true,
      candidateId: altCandidate.id,
      source: altCandidate.source,
    };
    expect(isStepComplete(step, 0)).toBe(true);
    expect(stepsToSource([step])).toEqual({
      sourceType: 'adapter:fallback',
      adapterInputs: {
        value: titleCandidate.source,
        default: altCandidate.source,
      },
    });
  });
});

describe('candidateShortLabel', () => {
  it('returns the last path segment', () => {
    expect(candidateShortLabel('Title')).toBe('Title');
    expect(candidateShortLabel('Image → Alternative text')).toBe(
      'Alternative text',
    );
    expect(candidateShortLabel('Authored by → User → Picture → Title')).toBe(
      'Title',
    );
  });
});

describe('linkedSourceShortLabel', () => {
  it('returns the last path segment of a field label', () => {
    expect(linkedSourceShortLabel('Title')).toBe('Title');
    expect(linkedSourceShortLabel('Image → Alternative text')).toBe(
      'Alternative text',
    );
  });

  it('keeps the adapter labels an adapted source label starts with', () => {
    expect(linkedSourceShortLabel('Fallback: Title')).toBe('Fallback: Title');
    expect(linkedSourceShortLabel('Fallback: Image → Alternative text')).toBe(
      'Fallback: Alternative text',
    );
    // A chain names its adapters outermost first.
    expect(
      linkedSourceShortLabel(
        'Compose text: Fallback: Authored by → User → Name',
      ),
    ).toBe('Compose text: Fallback: Name');
    // An adapter label is not a path, whatever it contains.
    expect(linkedSourceShortLabel('Is set / not set: Title')).toBe(
      'Is set / not set: Title',
    );
    expect(linkedSourceShortLabel('Mapping')).toBe('Mapping');
  });
});

describe('buildCandidateTree', () => {
  const candidate = (id: string, label: string): SlotCandidate => ({
    id,
    label,
    source: { sourceType: 'entity-field', expression: `expr-${id}` },
  });

  it('keeps single-segment labels as top-level leaves', () => {
    const title = candidate('t', 'Title');
    expect(buildCandidateTree([title])).toEqual([
      { label: 'Title', candidate: title },
    ]);
  });

  it('splits a multi-segment label into nested submenus', () => {
    const alt = candidate('a', 'Image → Alternative text');
    expect(buildCandidateTree([alt])).toEqual([
      {
        label: 'Image',
        children: [{ label: 'Alternative text', candidate: alt }],
      },
    ]);
  });

  it('merges candidates that share a path prefix', () => {
    const name = candidate('n', 'Authored by → User → Name');
    const picture = candidate('p', 'Authored by → User → Picture → Title');
    expect(buildCandidateTree([name, picture])).toEqual([
      {
        label: 'Authored by',
        children: [
          {
            label: 'User',
            children: [
              { label: 'Name', candidate: name },
              {
                label: 'Picture',
                children: [{ label: 'Title', candidate: picture }],
              },
            ],
          },
        ],
      },
    ]);
  });

  it('keeps distinct top-level paths separate', () => {
    const title = candidate('t', 'Title');
    const alt = candidate('a', 'Image → Alternative text');
    const tree = buildCandidateTree([title, alt]);
    expect(tree).toHaveLength(2);
    expect(tree[0]).toEqual({ label: 'Title', candidate: title });
    expect(tree[1].label).toBe('Image');
  });

  it('supports a node that is both a selectable leaf and a submenu', () => {
    // "User" is selectable itself and also a parent of "Name".
    const user = candidate('u', 'Authored by → User');
    const userName = candidate('un', 'Authored by → User → Name');
    expect(buildCandidateTree([user, userName])).toEqual([
      {
        label: 'Authored by',
        children: [
          {
            label: 'User',
            candidate: user,
            children: [{ label: 'Name', candidate: userName }],
          },
        ],
      },
    ]);
  });
});

describe('combine pill editor helpers', () => {
  const combineSlots = combineSuggestion.adapter.inputs;
  const textStatic = (value: string) => ({ ...stringStatic, value });
  const titlePill: CombinePart = {
    kind: 'field',
    label: 'Title',
    source: titleCandidate.source,
    candidateId: titleCandidate.id,
  };
  const altPill: CombinePart = {
    kind: 'field',
    label: 'Alternative text',
    source: altCandidate.source,
    candidateId: altCandidate.id,
  };

  describe('combinePartsToInputs', () => {
    it('maps text plus one pill and skips the empty trailing run', () => {
      const parts: CombinePart[] = [
        { kind: 'text', text: 'Hello ' },
        titlePill,
        { kind: 'text', text: '' },
      ];
      expect(combinePartsToInputs(parts, combineSlots)).toEqual({
        text_1: textStatic('Hello '),
        text_2: titleCandidate.source,
        // Empty separator so the parts concatenate directly.
        separator: textStatic(''),
      });
    });

    it('maps multiple pills with text between them', () => {
      const parts: CombinePart[] = [
        titlePill,
        { kind: 'text', text: ' and ' },
        altPill,
      ];
      expect(combinePartsToInputs(parts, combineSlots)).toEqual({
        text_1: titleCandidate.source,
        text_2: textStatic(' and '),
        text_3: altCandidate.source,
        separator: textStatic(''),
      });
    });

    it('keeps leading and trailing text runs', () => {
      const parts: CombinePart[] = [
        { kind: 'text', text: 'A' },
        titlePill,
        { kind: 'text', text: 'B' },
      ];
      const inputs = combinePartsToInputs(parts, combineSlots);
      expect(inputs.text_1).toEqual(textStatic('A'));
      expect(inputs.text_2).toEqual(titleCandidate.source);
      expect(inputs.text_3).toEqual(textStatic('B'));
    });

    it('skips empty text runs entirely', () => {
      const parts: CombinePart[] = [
        { kind: 'text', text: '' },
        titlePill,
        { kind: 'text', text: '' },
      ];
      expect(combinePartsToInputs(parts, combineSlots)).toEqual({
        text_1: titleCandidate.source,
        separator: textStatic(''),
      });
    });

    it('caps the emitted parts at text_1…text_10', () => {
      const parts: CombinePart[] = Array.from({ length: 12 }, () => titlePill);
      const inputs = combinePartsToInputs(parts, combineSlots);
      const textKeys = Object.keys(inputs).filter((key) =>
        key.startsWith('text_'),
      );
      expect(textKeys).toHaveLength(COMBINE_MAX_PARTS);
      expect(inputs.text_10).toEqual(titleCandidate.source);
      expect(inputs.text_11).toBeUndefined();
    });

    it('places the previous source at its part position when chained', () => {
      const previous = { sourceType: 'adapter:equals', adapterInputs: {} };
      const parts: CombinePart[] = [
        { kind: 'text', text: 'on ' },
        { kind: 'previous' },
        { kind: 'text', text: '!' },
      ];
      expect(combinePartsToInputs(parts, combineSlots, previous)).toEqual({
        text_1: textStatic('on '),
        text_2: previous,
        text_3: textStatic('!'),
        separator: textStatic(''),
      });
    });

    it('falls back to a leading previous source when no part places it', () => {
      const previous = { sourceType: 'adapter:equals', adapterInputs: {} };
      const parts: CombinePart[] = [{ kind: 'text', text: '!' }];
      expect(combinePartsToInputs(parts, combineSlots, previous)).toEqual({
        text_1: previous,
        text_2: textStatic('!'),
        separator: textStatic(''),
      });
    });
  });

  describe('combineChainInputName', () => {
    it('finds the first text input holding a nested adapter source', () => {
      const source = {
        sourceType: 'adapter:combine',
        adapterInputs: {
          text_1: textStatic('on '),
          text_2: { sourceType: 'adapter:equals', adapterInputs: {} },
        },
      };
      expect(combineChainInputName(source)).toBe('text_2');
    });

    it('returns null when no text input holds an adapter source', () => {
      const source = {
        sourceType: 'adapter:combine',
        adapterInputs: { text_1: textStatic('!') },
      };
      expect(combineChainInputName(source)).toBeNull();
    });
  });

  describe('normalizeChainSteps', () => {
    it('strips the previous pill from a combine step that became first', () => {
      const step = createStep(combineSuggestion);
      step.parts = [{ kind: 'previous' }, { kind: 'text', text: '!' }];
      expect(normalizeChainSteps([step])[0].parts).toEqual([
        { kind: 'text', text: '!' },
      ]);
    });

    it('prepends a previous pill to a combine step that became later', () => {
      const first = createStep(equalsSuggestion);
      const combine = createStep(combineSuggestion);
      combine.parts = [{ kind: 'text', text: '!' }];
      expect(normalizeChainSteps([first, combine])[1].parts).toEqual([
        { kind: 'previous' },
        { kind: 'text', text: '!' },
      ]);
    });
  });

  describe('combineTextCandidates', () => {
    it('unions candidates across all text slots, deduplicated by id', () => {
      // text_1 is restricted (required fields only) while text_2 offers the
      // full set including followed references; the union offers both.
      const slots = [
        makeSlot('text_1', true, { candidates: [titleCandidate] }),
        makeSlot('text_2', false, {
          candidates: [titleCandidate, altCandidate],
        }),
        makeSlot('separator', false, { candidates: [] }),
      ];
      expect(combineTextCandidates(slots)).toEqual([
        titleCandidate,
        altCandidate,
      ]);
    });
  });

  describe('combineSourceToParts', () => {
    it('reconstructs text runs and pills, resolving pill labels', () => {
      const source = {
        sourceType: 'adapter:combine',
        adapterInputs: {
          text_1: textStatic('Hello '),
          text_2: titleCandidate.source,
          separator: textStatic(''),
        },
      };
      expect(combineSourceToParts(source, combineSlots)).toEqual([
        { kind: 'text', text: 'Hello ' },
        {
          kind: 'field',
          label: 'Title',
          source: titleCandidate.source,
          candidateId: titleCandidate.id,
        },
      ]);
    });

    it('shows a generic pill for a source matching no candidate', () => {
      const opaque = { sourceType: 'entity-field', expression: 'unknown' };
      const source = {
        sourceType: 'adapter:combine',
        adapterInputs: { text_1: opaque },
      };
      expect(combineSourceToParts(source, combineSlots)).toEqual([
        {
          kind: 'field',
          label: 'Field',
          source: opaque,
          candidateId: undefined,
        },
      ]);
    });

    it('turns the chain input into a previous part when chained', () => {
      const source = {
        sourceType: 'adapter:combine',
        adapterInputs: {
          text_1: textStatic('on '),
          text_2: { sourceType: 'adapter:equals', adapterInputs: {} },
          text_3: textStatic('!'),
        },
      };
      expect(combineSourceToParts(source, combineSlots, 'text_2')).toEqual([
        { kind: 'text', text: 'on ' },
        { kind: 'previous' },
        { kind: 'text', text: '!' },
      ]);
    });

    it('round-trips stored → parts → stored', () => {
      const parts: CombinePart[] = [
        { kind: 'text', text: 'Price: ' },
        titlePill,
        { kind: 'text', text: ' now' },
        altPill,
      ];
      const stored = combinePartsToInputs(parts, combineSlots);
      const source = { sourceType: 'adapter:combine', adapterInputs: stored };
      const reconstructed = combineSourceToParts(source, combineSlots);
      expect(combinePartsToInputs(reconstructed, combineSlots)).toEqual(stored);
    });
  });

  describe('combine completeness', () => {
    it('seeds a fresh combine step with a single empty text part', () => {
      const step = createStep(combineSuggestion);
      expect(step.parts).toEqual([{ kind: 'text', text: '' }]);
    });

    it('is incomplete with no non-empty part and complete once filled', () => {
      const step = createStep(combineSuggestion);
      expect(combineHasContent(step.parts ?? [])).toBe(false);
      expect(isStepComplete(step, 0)).toBe(false);
      expect(isChainComplete([step])).toBe(false);

      step.parts = [{ kind: 'text', text: 'Hi' }];
      expect(combineHasContent(step.parts)).toBe(true);
      expect(isStepComplete(step, 0)).toBe(true);
      expect(isChainComplete([step])).toBe(true);
    });

    it('needs a part that is never empty when the prop is required', () => {
      // For a required prop the suggester restricts text_1 to required
      // fields, while the later slots (and so the pill editor) also offer
      // optional ones.
      const step = createStep({
        ...combineSuggestion,
        adapter: {
          id: 'combine',
          inputs: [
            makeSlot('text_1', true, { candidates: [titleCandidate] }),
            makeSlot('text_2', false),
            makeSlot('separator', false, { candidates: [] }),
          ],
        },
      });
      // Only optional fields: empty for an entity that has none of them.
      step.parts = [altPill, { kind: 'text', text: '' }, altPill];
      expect(isStepComplete(step, 0)).toBe(false);
      // A required field, at any position, is never empty.
      step.parts = [altPill, titlePill];
      expect(isStepComplete(step, 0)).toBe(true);
      // Literal text only decorates the fields: without a value to decorate
      // the composed value is empty.
      step.parts = [altPill, { kind: 'text', text: '!' }];
      expect(isStepComplete(step, 0)).toBe(false);
      step.parts = [{ kind: 'text', text: 'By ' }, titlePill];
      expect(isStepComplete(step, 0)).toBe(true);
      // Text without any field is static content.
      step.parts = [{ kind: 'text', text: '!' }];
      expect(isStepComplete(step, 0)).toBe(true);
      // A step that follows (e.g. a Fallback) handles the empty value.
      step.parts = [altPill];
      expect(isStepComplete(step, 0, false)).toBe(true);
      // A stored source matching no candidate is not known to be optional.
      step.parts = [{ kind: 'field', label: 'Field', source: altPill.source }];
      expect(isStepComplete(step, 0)).toBe(true);
      // A later chain step holds the previous step's output.
      step.parts = [altPill, { kind: 'previous' }];
      expect(isStepComplete(step, 1)).toBe(true);
      // For an optional prop every slot offers the same fields.
      const optionalPropStep = createStep(combineSuggestion);
      optionalPropStep.parts = [altPill];
      expect(isStepComplete(optionalPropStep, 0)).toBe(true);
    });

    it('requires the previous pill in a later chain step', () => {
      const step = createStep(combineSuggestion);
      step.parts = [{ kind: 'text', text: 'on ' }];
      expect(isStepComplete(step, 1)).toBe(false);
      step.parts = [{ kind: 'text', text: 'on ' }, { kind: 'previous' }];
      expect(isStepComplete(step, 1)).toBe(true);
    });

    it('is incomplete beyond the 10 available slots', () => {
      const step = createStep(combineSuggestion);
      // Ten pills fill every slot; empty text runs do not count.
      step.parts = [
        { kind: 'text', text: '' },
        ...Array.from({ length: 10 }, () => titlePill),
      ];
      expect(isStepComplete(step, 0)).toBe(true);
      // Typing into the empty run makes an 11th part, which serialization
      // would drop silently.
      step.parts = [{ kind: 'text', text: 'Re: ' }, ...step.parts.slice(1)];
      expect(isStepComplete(step, 0)).toBe(false);
      // In a later chain step the dropped part could be the chain link.
      step.parts = [
        ...Array.from({ length: 10 }, () => titlePill),
        { kind: 'previous' },
      ];
      expect(isStepComplete(step, 1)).toBe(false);
    });

    it('serializes a configured combine step through stepsToSource', () => {
      const step = createStep(combineSuggestion);
      step.parts = [{ kind: 'text', text: 'Hello ' }, titlePill];
      expect(stepsToSource([step])).toEqual({
        sourceType: 'adapter:combine',
        adapterInputs: {
          text_1: textStatic('Hello '),
          text_2: titleCandidate.source,
          separator: textStatic(''),
        },
      });
    });

    it('round-trips a chain with a positioned previous pill', () => {
      const combine = createStep(combineSuggestion);
      combine.parts = [
        { kind: 'text', text: 'on ' },
        { kind: 'previous' },
        { kind: 'text', text: '!' },
      ];
      const source = stepsToSource([buildEqualsStep(), combine]);
      expect(source?.adapterInputs).toEqual({
        text_1: textStatic('on '),
        text_2: serializedEquals,
        text_3: textStatic('!'),
        separator: textStatic(''),
      });
      const steps = sourceToSteps(source, allSuggestions);
      expect(steps).toHaveLength(2);
      expect(steps?.[1].parts).toEqual(combine.parts);
    });
  });
});
