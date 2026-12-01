import { describe, expect, it } from 'vitest';

import {
  bindSlotToCandidate,
  buildCandidateTree,
  candidateCanBeEmpty,
  candidateShortLabel,
  candidateValueChoices,
  canHoldNestedTransform,
  canHoldPreviousStep,
  chainInputBlockedBy,
  chainInputNames,
  chainLinkInputName,
  COMBINE_MAX_PARTS,
  combineCanHoldTransformPills,
  combineChainInputName,
  combineHasContent,
  combineInputCount,
  combinePartsToInputs,
  combineSourceToParts,
  combineTextCandidates,
  combineTransformPillSteps,
  comparedCandidate,
  comparedValueChoices,
  conditionFieldCandidates,
  conditionInputLabel,
  conditionOperatorChoices,
  conditionOperatorLabel,
  conditionOperatorOf,
  conditionRowOwnInputs,
  conversionOpensPanel,
  convertConditionStep,
  createConditionStep,
  createConversionStep,
  createStep,
  createStepWithPrimaryField,
  DEFAULT_DATE_FORMAT,
  defaultBindingForSlot,
  defaultChainInputName,
  escapeCombinePatternText,
  expandPropSuggestions,
  FIELD_MENU_SEARCH_MIN,
  fieldMenuEntries,
  fieldMenuEntryHint,
  fieldMenuEntryIsLinked,
  fieldMenuEntryKind,
  fieldMenuSections,
  fieldValueKind,
  filterFieldMenuEntries,
  getPrimaryInputName,
  humanizeEnumValue,
  humanizeInputName,
  inlineFieldInputName,
  inlineSettingsSummary,
  inlineTransformStep,
  insertCombinePart,
  isAdapterConfigurable,
  isChainComplete,
  isCombineSourceEditable,
  isComparedValueSlot,
  isConditionOperandSlot,
  isSlotApplicable,
  isSlotRequired,
  isStepComplete,
  isValueAmongChoices,
  linkedFieldKind,
  linkedSourceBadge,
  MAPPING_MAX_ROWS,
  mappingDuplicateRowSlots,
  mappingRowSlotsWithoutCase,
  mappingSourceToRows,
  nestedTransformMustHaveValue,
  nextMappingRowSlot,
  normalizeChainSteps,
  offeredCandidates,
  parseCombinePattern,
  pickConditionField,
  previousPillName,
  propOutputSchema,
  sameSource,
  serializeMappingRowOutput,
  slotDefaultValue,
  slotHoldsFieldThatCanBeEmpty,
  slotOnlyListsFieldsThatCanBeEmpty,
  sourceToSteps,
  stepChainInputName,
  stepDisplayLabel,
  stepMustHaveValue,
  stepsToSource,
  supportsLiteralBinding,
  textTokenAnchorIndex,
  textTokenMustHaveValue,
  textTokensPlainText,
  textTokenStep,
  textTokensToSteps,
  textWithToken,
  transformMenuItems,
  transformPillLabel,
  transformPillName,
  withCombineParts,
} from '@/components/form/components/drupal/adapterSource';

import type {
  AdapterInputSlot,
  AdapterStep,
  AdapterSuggestion,
  CombinePart,
  ConditionContext,
  ConditionOperator,
  LiteralEditorValue,
  MappingRow,
  PooledAdapterInputSlot,
  PropSourceSuggestions,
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

// The literal template of a URL prop. The server stores the URL that was typed
// in the form of the link field type: `{uri: "https://…", options: []}`. It
// sends the name of the property that holds the typed text with the template:
// a slot holds it as `staticTextProperty`.
const linkStatic = {
  sourceType: 'static:field_item:link',
  expression: 'ℹ︎link␟url',
  value: null,
  sourceTypeSettings: { instance: { title: 0, link_type: 17 } },
};
const storedLink = (uri: string) => ({
  ...linkStatic,
  value: { uri, options: [] },
});

// The literal template of an HTML prop, stored as `{value: "…", format: "…"}`.
const htmlStatic = {
  sourceType: 'static:field_item:text_long',
  expression: 'ℹ︎text_long␟processed',
  value: null,
  sourceTypeSettings: { instance: { allowed_formats: ['canvas_html_block'] } },
};

// The server says what the value of a candidate is like: the title is a text
// that is never empty, the alternative text can be empty.
const titleCandidate = {
  id: 'candidate-title',
  label: 'Title',
  source: {
    sourceType: 'entity-field',
    expression: 'ℹ︎␜entity:node:article␝title␞␟value',
  },
  schema: { type: 'string' },
  required: true,
};

const altCandidate = {
  id: 'candidate-alt',
  label: 'Image → Alternative text',
  source: {
    sourceType: 'entity-field',
    expression: 'ℹ︎␜entity:node:article␝field_image␞␟alt',
  },
  schema: { type: 'string' },
  required: false,
};

// A checkbox field, and a list field by the label of its option and by its
// stored key.
const promotedCandidate = {
  id: 'candidate-promoted',
  label: 'Promoted',
  source: {
    sourceType: 'entity-field',
    expression: 'ℹ︎␜entity:node:article␝promote␞␟value',
  },
  schema: { type: 'boolean' },
  required: false,
};
const availabilitySource = (property: string) => ({
  sourceType: 'entity-field',
  expression: `ℹ︎␜entity:node:article␝field_availability␞␟${property}`,
});
const availabilityLabelCandidate = {
  id: 'candidate-availability',
  label: 'Availability',
  source: availabilitySource('label'),
  schema: { type: 'string' },
  required: true,
  options: [
    { value: 'In stock', label: 'In stock' },
    { value: 'Sold out', label: 'Sold out' },
  ],
};
const availabilityKeyCandidate = {
  id: 'candidate-availability-key',
  label: 'Availability (key)',
  source: availabilitySource('value'),
  schema: { type: 'string' },
  required: true,
  options: [
    { value: 'in_stock', label: 'In stock' },
    { value: 'sold_out', label: 'Sold out' },
  ],
};
// Another list field, by its key.
const sizeCandidate = {
  id: 'candidate-size-key',
  label: 'Size (key)',
  source: {
    sourceType: 'entity-field',
    expression: 'ℹ︎␜entity:node:article␝field_size␞␟value',
  },
  schema: { type: 'string' },
  required: false,
  options: [
    { value: 'small', label: 'Small' },
    { value: 'large', label: 'Large' },
  ],
};
// What a condition compares: any of the fields above.
const comparableCandidates = [
  titleCandidate,
  altCandidate,
  promotedCandidate,
  availabilityLabelCandidate,
  availabilityKeyCandidate,
  sizeCandidate,
];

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
  staticTextProperty: null,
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

// A mapping for a URL prop: the server stores its outputs as link values.
const linkSchema = { type: 'string', format: 'uri-reference' };
const linkMappingSuggestion: AdapterSuggestion = {
  id: 'suggestion-mapping',
  label: 'Mapping',
  adapter: {
    id: 'mapping',
    inputs: makeMappingSlots({
      schema: linkSchema,
      static: linkStatic,
      staticTextProperty: 'uri',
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
      makeSlot('pattern', false, { candidates: [] }),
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

describe('expandPropSuggestions', () => {
  // The server sends a candidate without its ID: that is the key.
  const { id: titleId, ...pooledTitle } = titleCandidate;
  const { id: altId, ...pooledAlt } = altCandidate;
  const expandedTitle = titleCandidate;
  const expandedAlt = altCandidate;
  const expandedSlot = (
    name: string,
    required: boolean,
    overrides: Partial<AdapterInputSlot> = {},
  ) =>
    makeSlot(name, required, {
      candidates: [expandedTitle, expandedAlt],
      ...overrides,
    });
  const pooledSlot = (
    name: string,
    candidates: string | null,
    overrides: Partial<PooledAdapterInputSlot> = {},
  ): PooledAdapterInputSlot => ({
    name,
    required: true,
    mirrorsOutput: false,
    schema: null,
    candidates,
    static: 'string',
    ...overrides,
  });
  const titleSuggestion = {
    id: 'suggestion-title',
    label: 'Title',
    source: titleCandidate.source,
  };
  const imageSuggestion = {
    label: 'Image',
    items: [
      {
        id: 'suggestion-alt',
        label: 'Alternative text',
        source: altCandidate.source,
      },
    ],
  };
  const pooled: PropSourceSuggestions = {
    props: {
      heading: [
        titleSuggestion,
        imageSuggestion,
        {
          id: 'suggestion-equals',
          label: 'Equals',
          adapter: {
            id: 'equals',
            inputs: [
              pooledSlot('value', 'all'),
              pooledSlot('comparison', 'all'),
              pooledSlot('then', 'title', { mirrorsOutput: true }),
              pooledSlot('negate', null, {
                required: false,
                schema: { type: 'boolean' },
                static: 'boolean',
              }),
            ],
          },
        },
      ],
      visible: [],
    },
    candidates: { [titleId]: pooledTitle, [altId]: pooledAlt },
    candidateSets: { all: [titleId, altId], title: [titleId] },
    staticTemplates: {
      string: { source: stringStatic, textProperty: null },
      boolean: { source: booleanStatic, textProperty: null },
      link: { source: linkStatic, textProperty: 'uri' },
    },
  };

  it('gives every input slot the candidates and the literal template it refers to', () => {
    const [title, image, equals] = expandPropSuggestions(pooled, 'heading');
    // A field suggestion is used as it was sent.
    expect(title).toEqual(titleSuggestion);
    expect(image).toEqual(imageSuggestion);
    expect(equals).toEqual({
      id: 'suggestion-equals',
      label: 'Equals',
      adapter: {
        id: 'equals',
        inputs: [
          expandedSlot('value', true),
          expandedSlot('comparison', true),
          expandedSlot('then', true, {
            mirrorsOutput: true,
            candidates: [expandedTitle],
          }),
          // No candidate set: the slot offers no field.
          expandedSlot('negate', false, {
            schema: { type: 'boolean' },
            candidates: [],
            static: booleanStatic,
          }),
        ],
      },
    });
    // The expanded suggestion is what the editor works with.
    const step = createStep(equals as AdapterSuggestion);
    expect(Object.keys(step.bindings)).toEqual([
      'value',
      'comparison',
      'then',
      'negate',
    ]);
  });

  it('shares the candidates between the slots that offer them', () => {
    const [, , equals] = expandPropSuggestions(pooled, 'heading');
    const [value, comparison, then] = equals.adapter!.inputs;
    expect(comparison.candidates).toBe(value.candidates);
    expect(then.candidates[0]).toBe(value.candidates[0]);
  });

  it('keeps every candidate of a slot that only offers the ones that are never empty', () => {
    const list = {
      label: 'Availability (key)',
      source: {
        sourceType: 'entity-field',
        expression: 'ℹ︎␜entity:node:article␝field_availability␞␟value',
      },
      schema: { type: 'string' },
      required: false,
      options: [
        { value: 'in_stock', label: 'In stock' },
        { value: 'sold_out', label: 'Sold out' },
      ],
    };
    const [fallback] = expandPropSuggestions(
      {
        ...pooled,
        props: {
          heading: [
            {
              id: 'suggestion-fallback',
              label: 'Fallback',
              adapter: {
                id: 'fallback',
                inputs: [
                  // The value may be empty: that is what the default is for.
                  pooledSlot('value', 'all', { mirrorsOutput: true }),
                  // The default of a required prop may not. It refers to the
                  // same candidate set.
                  pooledSlot('default', 'all', {
                    mirrorsOutput: true,
                    requiredCandidatesOnly: true,
                  }),
                  pooledSlot('other', 'optional', {
                    requiredCandidatesOnly: true,
                  }),
                ],
              },
            },
          ],
        },
        candidates: { ...pooled.candidates, list },
        candidateSets: {
          all: [altId, 'list', titleId],
          optional: [altId, 'list'],
        },
      },
      'heading',
    ) as AdapterSuggestion[];
    const [value, fallbackDefault, other] = fallback.adapter.inputs;
    // The candidates keep what the server says about them.
    expect(value.candidates).toEqual([
      expandedAlt,
      { id: 'list', ...list },
      expandedTitle,
    ]);
    // The slot that only offers the candidates that are never empty holds
    // the same list, and says so: which of them it offers depends on the
    // chain.
    expect(fallbackDefault.candidates).toBe(value.candidates);
    expect(fallbackDefault).toEqual(
      expandedSlot('default', true, {
        mirrorsOutput: true,
        candidates: value.candidates,
        requiredCandidatesOnly: true,
      }),
    );
    expect(value.requiredCandidatesOnly).toBeUndefined();
    expect(offeredCandidates(value)).toBe(value.candidates);
    expect(offeredCandidates(fallbackDefault)).toEqual([expandedTitle]);
    // The same candidate, in both lists.
    expect(offeredCandidates(fallbackDefault)[0]).toBe(value.candidates[2]);
    // No candidate of the set is never empty: the slot offers no field, so
    // it opens on the literal editor.
    expect(other.candidates).toEqual([expandedAlt, { id: 'list', ...list }]);
    expect(offeredCandidates(other)).toEqual([]);
    const step = createStep(fallback);
    expect(step.bindings.other.mode).toBe('literal');
    expect(step.bindings.default.mode).toBe('field');
  });

  it('lists every input slot that the server describes once', () => {
    const [mapping] = expandPropSuggestions(
      {
        ...pooled,
        props: {
          heading: [
            {
              id: 'suggestion-mapping',
              label: 'Mapping',
              adapter: {
                id: 'mapping',
                inputs: [
                  pooledSlot('value', 'all'),
                  // The pairs: a case, directly followed by its output.
                  {
                    repeat: 20,
                    inputs: [
                      pooledSlot('case_1', null, { required: false }),
                      pooledSlot('output_1', null, {
                        required: false,
                        mirrorsOutput: true,
                      }),
                    ],
                  },
                  pooledSlot('default', 'title', { mirrorsOutput: true }),
                ],
              },
            },
          ],
        },
      },
      'heading',
    );
    const slots = mapping.adapter!.inputs;
    expect(slots).toHaveLength(42);
    expect(slots.slice(0, 5).map((slot) => slot.name)).toEqual([
      'value',
      'case_1',
      'output_1',
      'case_2',
      'output_2',
    ]);
    expect(slots.slice(-3).map((slot) => slot.name)).toEqual([
      'case_20',
      'output_20',
      'default',
    ]);
    // A repeated slot differs from the described one in its name only.
    expect(slots[39]).toEqual(makeSlot('case_20', false, { candidates: [] }));
    expect(slots[40]).toEqual(
      makeSlot('output_20', false, { candidates: [], mirrorsOutput: true }),
    );
    // The expanded adapter is what the rows editor works with.
    const step = createStep(mapping as AdapterSuggestion);
    step.bindings.value = {
      mode: 'field',
      enabled: true,
      source: titleCandidate.source,
    };
    step.rows = [{ slot: 20, key: 'a', value: 'A' }];
    expect(stepsToSource([step])?.adapterInputs).toEqual({
      value: titleCandidate.source,
      case_20: { ...stringStatic, value: 'a' },
      output_20: { ...stringStatic, value: 'A' },
    });
  });

  it('counts up from the number of the described slot', () => {
    const [combine] = expandPropSuggestions(
      {
        ...pooled,
        props: {
          heading: [
            {
              id: 'suggestion-combine',
              label: 'Compose text',
              adapter: {
                id: 'combine',
                inputs: [
                  pooledSlot('text_1', 'title'),
                  {
                    repeat: 9,
                    inputs: [pooledSlot('text_2', 'all', { required: false })],
                  },
                  pooledSlot('pattern', null, { required: false }),
                ],
              },
            },
          ],
        },
      },
      'heading',
    );
    expect(combine.adapter!.inputs.map((slot) => slot.name)).toEqual([
      'text_1',
      'text_2',
      'text_3',
      'text_4',
      'text_5',
      'text_6',
      'text_7',
      'text_8',
      'text_9',
      'text_10',
      'pattern',
    ]);
    expect(
      combineTextCandidates(combine.adapter!.inputs).map((item) => item.id),
    ).toEqual([titleId, altId]);
  });

  it('tells which property of a literal holds the typed text', () => {
    const [fallback] = expandPropSuggestions(
      {
        ...pooled,
        props: {
          heading: [
            {
              id: 'suggestion-fallback',
              label: 'Fallback',
              adapter: {
                id: 'fallback',
                inputs: [
                  pooledSlot('value', 'all', { mirrorsOutput: true }),
                  pooledSlot('default', null, {
                    mirrorsOutput: true,
                    schema: linkSchema,
                    static: 'link',
                  }),
                  // A shape that is not storable has no template.
                  pooledSlot('other', 'all', { static: null }),
                ],
              },
            },
          ],
        },
      },
      'heading',
    ) as AdapterSuggestion[];
    const [value, fallbackDefault, other] = fallback.adapter.inputs;
    expect(value.static).toBe(stringStatic);
    expect(value.staticTextProperty).toBeNull();
    expect(fallbackDefault.static).toBe(linkStatic);
    expect(fallbackDefault.staticTextProperty).toBe('uri');
    expect(other.static).toBeNull();
    expect(other.staticTextProperty).toBeNull();

    // A stored URL is edited as the URL that was typed, and written back in
    // the form it was stored in.
    const source = {
      sourceType: 'adapter:fallback',
      adapterInputs: {
        value: titleCandidate.source,
        default: storedLink('https://example.com/tickets'),
      },
    };
    const steps = sourceToSteps(source, [fallback])!;
    expect(steps[0].bindings.default).toEqual({
      mode: 'literal',
      enabled: true,
      value: 'https://example.com/tickets',
      originalValue: { uri: 'https://example.com/tickets', options: [] },
    });
    expect(stepsToSource(steps)).toEqual(source);
    steps[0].bindings.default.value = 'https://example.com/shop';
    expect(stepsToSource(steps)?.adapterInputs.default).toEqual(
      storedLink('https://example.com/shop'),
    );
  });

  it('has no suggestions for a prop or a form without any', () => {
    expect(expandPropSuggestions(pooled, 'visible')).toEqual([]);
    expect(expandPropSuggestions(pooled, 'unknown')).toEqual([]);
    expect(expandPropSuggestions(undefined, 'heading')).toEqual([]);
  });

  it('leaves out a reference the response does not hold', () => {
    const [, , equals] = expandPropSuggestions(
      {
        ...pooled,
        candidates: { [titleId]: pooledTitle },
        candidateSets: { all: [titleId, altId] },
      },
      'heading',
    );
    const [value, , then] = equals.adapter!.inputs;
    // An unknown candidate of a known set.
    expect(value.candidates).toEqual([expandedTitle]);
    // An unknown set.
    expect(then.candidates).toEqual([]);
    // An unknown template: the slot takes no literal.
    const [first] = expandPropSuggestions(
      { ...pooled, staticTemplates: {} },
      'heading',
    )[2].adapter!.inputs;
    expect(first.static).toBeNull();
    expect(supportsLiteralBinding(first)).toBe(false);
  });
});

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
    adapter: {
      id: 'format_number',
      inputs: [
        makeSlot('number', true, {
          schema: { type: 'number' },
          candidates: numbers,
          requiredCandidatesOnly: true,
        }),
      ],
    },
  };
  // An empty value is what Fallback handles; its default must have a value.
  const requiredFallbackSuggestion: AdapterSuggestion = {
    id: 'suggestion-fallback',
    label: 'Fallback',
    adapter: {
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
    },
  };
  const requiredCombineSuggestion: AdapterSuggestion = {
    id: 'suggestion-combine',
    label: 'Compose text',
    adapter: {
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
    },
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
      adapter: {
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
      },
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
      adapter: {
        id: 'equals',
        inputs: [
          makeSlot('value', true, { candidates: texts }),
          makeSlot('comparison', true, { candidates: texts }),
          makeSlot('then', true, mustNotBeEmpty),
          makeSlot('else', true, mustNotBeEmpty),
        ],
      },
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
      adapter: {
        id: 'equals',
        inputs: [
          valueSlot,
          makeSlot('comparison', true, { candidates: texts }),
          thenSlot,
          makeSlot('else', true, mustNotBeEmpty),
        ],
      },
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

describe('the values a condition compares with', () => {
  // The conditions as the server offers them for an optional text prop.
  const mirror = { mirrorsOutput: true, schema: { type: 'string' } };
  const conditionEqualsSuggestion: AdapterSuggestion = {
    id: 'suggestion-equals',
    label: 'Equals',
    adapter: {
      id: 'equals',
      inputs: [
        makeSlot('value', true, { candidates: comparableCandidates }),
        makeSlot('comparison', true, { candidates: comparableCandidates }),
        makeSlot('then', true, mirror),
        makeSlot('else', false, mirror),
        makeSlot('negate', false, {
          schema: { type: 'boolean' },
          candidates: [],
          static: booleanStatic,
        }),
      ],
    },
  };
  const compareSuggestion: AdapterSuggestion = {
    id: 'suggestion-compare',
    label: 'Compare numbers',
    adapter: {
      id: 'compare',
      inputs: [
        makeSlot('value', true, { schema: { type: 'number' } }),
        makeSlot('operator', true, {
          schema: { type: 'string', enum: ['greater_than', 'less_than'] },
          candidates: [],
        }),
        makeSlot('comparison', true, { schema: { type: 'number' } }),
        makeSlot('then', true, mirror),
        makeSlot('else', false, mirror),
      ],
    },
  };
  const containsSuggestion: AdapterSuggestion = {
    id: 'suggestion-contains',
    label: 'Contains',
    adapter: {
      id: 'contains',
      inputs: [
        makeSlot('text', true, { schema: { type: 'string' } }),
        makeSlot('needle', true, { schema: { type: 'string' } }),
        makeSlot('then', true, mirror),
        makeSlot('else', false, mirror),
      ],
    },
  };
  const conditionMappingSuggestion: AdapterSuggestion = {
    ...mappingSuggestion,
    adapter: {
      id: 'mapping',
      inputs: mappingSuggestion.adapter.inputs.map((slot) =>
        slot.name === 'value'
          ? { ...slot, candidates: comparableCandidates }
          : slot,
      ),
    },
  };
  const slotOf = (suggestion: AdapterSuggestion, name: string) =>
    suggestion.adapter.inputs.find((slot) => slot.name === name)!;
  const yesNo = [
    { value: 'true', label: 'Yes' },
    { value: 'false', label: 'No' },
  ];

  it('opens what a condition tests against on the literal editor', () => {
    const modes = (suggestion: AdapterSuggestion) =>
      Object.fromEntries(
        Object.entries(createStep(suggestion).bindings).map(
          ([name, binding]) => [name, binding.mode],
        ),
      );
    // The compared value is typed, although fields are offered for it. The
    // primary input and the outputs open on the field picker.
    expect(modes(conditionEqualsSuggestion)).toEqual({
      value: 'field',
      comparison: 'literal',
      then: 'field',
      else: 'field',
      negate: 'literal',
    });
    expect(modes(compareSuggestion)).toEqual({
      value: 'field',
      // A setting offers no field.
      operator: 'literal',
      comparison: 'literal',
      then: 'field',
      else: 'field',
    });
    expect(modes(containsSuggestion).needle).toBe('literal');
    // An adapter that does not select between outputs has no such input:
    // its second required input opens on the field picker.
    const calculate = {
      id: 'calculate',
      inputs: [
        makeSlot('a', true, { schema: { type: 'number' } }),
        makeSlot('b', true, { schema: { type: 'number' } }),
      ],
    };
    expect(isConditionOperandSlot(calculate, calculate.inputs[1])).toBe(false);
    expect(defaultBindingForSlot(calculate, calculate.inputs[1]).mode).toBe(
      'field',
    );
    // Fallback selects between outputs, but its inputs are those outputs.
    expect(createStep(fallbackSuggestion).bindings.default.mode).toBe('field');
  });

  it('knows which input must equal the primary input', () => {
    const { adapter } = conditionEqualsSuggestion;
    expect(
      adapter.inputs
        .filter((slot) => isComparedValueSlot(adapter, slot))
        .map((slot) => slot.name),
    ).toEqual(['comparison']);
    // A number to compare with and a part of a text are no such values.
    expect(
      isComparedValueSlot(
        compareSuggestion.adapter,
        slotOf(compareSuggestion, 'comparison'),
      ),
    ).toBe(false);
    expect(
      isComparedValueSlot(
        containsSuggestion.adapter,
        slotOf(containsSuggestion, 'needle'),
      ),
    ).toBe(false);
  });

  it('knows the values of a checkbox and of a list field', () => {
    expect(candidateValueChoices(promotedCandidate)).toEqual(yesNo);
    // A list field by its label compares with the labels, by its key with
    // the stored keys: both are shown by the label.
    expect(candidateValueChoices(availabilityLabelCandidate)).toEqual([
      { value: 'In stock', label: 'In stock' },
      { value: 'Sold out', label: 'Sold out' },
    ]);
    expect(candidateValueChoices(availabilityKeyCandidate)).toEqual([
      { value: 'in_stock', label: 'In stock' },
      { value: 'sold_out', label: 'Sold out' },
    ]);
    // Any other field is compared with free text.
    expect(candidateValueChoices(titleCandidate)).toBeNull();
    expect(candidateValueChoices(undefined)).toBeNull();
    expect(
      candidateValueChoices({ ...titleCandidate, options: [] }),
    ).toBeNull();
  });

  it('offers the values of the field that the step compares', () => {
    const step = createStep(conditionEqualsSuggestion);
    // No field yet.
    expect(comparedValueChoices(step, 0)).toBeNull();
    step.bindings.value = {
      mode: 'field',
      enabled: true,
      candidateId: promotedCandidate.id,
      source: promotedCandidate.source,
    };
    expect(comparedCandidate(step, 0)).toBe(promotedCandidate);
    expect(comparedValueChoices(step, 0)).toEqual(yesNo);
    // In a later chain step the compared value is the previous step's.
    expect(comparedValueChoices(step, 1)).toBeNull();
    // Unless the previous step is in a branch: the step then compares its
    // own field.
    expect(comparedCandidate({ ...step, chainInput: 'else' }, 1)).toBe(
      promotedCandidate,
    );
    expect(comparedValueChoices({ ...step, chainInput: 'else' }, 1)).toEqual(
      yesNo,
    );
    expect(comparedValueChoices({ ...step, chainInput: null }, 1)).toEqual(
      yesNo,
    );
    // Picking that field aligns the compared value, as in the first step.
    const later = {
      ...createStep(conditionEqualsSuggestion),
      chainInput: 'then',
    };
    expect(
      bindSlotToCandidate(later, 1, 'value', promotedCandidate).bindings
        .comparison.value,
    ).toBe('true');
    // Not while the field is not what the step compares.
    expect(
      bindSlotToCandidate(
        createStep(conditionEqualsSuggestion),
        1,
        'value',
        promotedCandidate,
      ).bindings.comparison.value,
    ).toBeUndefined();
    // A bound source that is not one of the candidates has no known values.
    step.bindings.value = {
      mode: 'field',
      enabled: true,
      source: promotedCandidate.source,
    };
    expect(comparedValueChoices(step, 0)).toBeNull();
    // Nor has a literal.
    step.bindings.value = { mode: 'literal', enabled: true, value: 'x' };
    expect(comparedValueChoices(step, 0)).toBeNull();
  });

  it('keeps a stored text that is none of the values as text', () => {
    expect(isValueAmongChoices(yesNo, 'true')).toBe(true);
    expect(isValueAmongChoices(yesNo, '')).toBe(true);
    expect(isValueAmongChoices(yesNo, undefined)).toBe(true);
    expect(isValueAmongChoices(yesNo, null)).toBe(true);
    // Equals also matches a checked checkbox with these texts.
    expect(isValueAmongChoices(yesNo, '1')).toBe(false);
    expect(isValueAmongChoices(yesNo, 'TRUE')).toBe(false);
  });

  it('stores the text that the adapters compare a checkbox with', () => {
    const step = bindSlotToCandidate(
      createStep(conditionEqualsSuggestion),
      0,
      'value',
      promotedCandidate,
    );
    // Picking a checkbox field presets "Yes".
    expect(step.bindings.comparison).toEqual({
      mode: 'literal',
      enabled: true,
      value: 'true',
    });
    step.bindings.then = { mode: 'literal', enabled: true, value: 'Promoted' };
    expect(stepsToSource([step])).toEqual({
      sourceType: 'adapter:equals',
      adapterInputs: {
        value: promotedCandidate.source,
        comparison: { ...stringStatic, value: 'true' },
        then: { ...stringStatic, value: 'Promoted' },
      },
    });
    // Reading it back gives the same choice.
    const [read] = sourceToSteps(stepsToSource([step]), [
      conditionEqualsSuggestion,
    ])!;
    expect(read.bindings.comparison.value).toBe('true');
    expect(
      isValueAmongChoices(
        comparedValueChoices(read, 0)!,
        read.bindings.comparison.value,
      ),
    ).toBe(true);
  });

  it('aligns the compared value with the field that is picked', () => {
    const typed = createStep(conditionEqualsSuggestion);
    typed.bindings.comparison = {
      mode: 'literal',
      enabled: true,
      value: 'Sold out',
    };
    // One of the labels of the list field: kept.
    const byLabel = bindSlotToCandidate(
      typed,
      0,
      'value',
      availabilityLabelCandidate,
    );
    expect(byLabel.bindings.value).toEqual({
      mode: 'field',
      enabled: true,
      candidateId: availabilityLabelCandidate.id,
      source: availabilityLabelCandidate.source,
    });
    expect(byLabel.bindings.comparison.value).toBe('Sold out');
    // The same field by its key: the key of the option with that label.
    const byKey = bindSlotToCandidate(
      byLabel,
      0,
      'value',
      availabilityKeyCandidate,
    );
    expect(byKey.bindings.comparison.value).toBe('sold_out');
    // And back: the label that the key was shown with.
    expect(
      bindSlotToCandidate(byKey, 0, 'value', availabilityLabelCandidate)
        .bindings.comparison.value,
    ).toBe('Sold out');
    // A typed label is the key of its option too.
    expect(
      bindSlotToCandidate(typed, 0, 'value', availabilityKeyCandidate).bindings
        .comparison.value,
    ).toBe('sold_out');
    // Not one of the options of another list field: the author picks one.
    const otherList = bindSlotToCandidate(byKey, 0, 'value', sizeCandidate);
    expect(otherList.bindings.comparison.value).toBeUndefined();
    expect(isChainComplete([otherList])).toBe(false);
    // Two options with one label: the label stands for neither.
    expect(
      bindSlotToCandidate(
        { ...typed, bindings: { ...typed.bindings } },
        0,
        'value',
        {
          ...availabilityKeyCandidate,
          options: [
            { value: 'sold_out', label: 'Sold out' },
            { value: 'gone', label: 'Sold out' },
          ],
        },
      ).bindings.comparison.value,
    ).toBeUndefined();
    // A checkbox: the other texts that Equals matches it with are the
    // choices Yes and No. Any other text becomes Yes.
    const checkbox = (value: string) => {
      const step = createStep(conditionEqualsSuggestion);
      step.bindings.comparison = { mode: 'literal', enabled: true, value };
      return bindSlotToCandidate(step, 0, 'value', promotedCandidate).bindings
        .comparison.value;
    };
    expect(checkbox('false')).toBe('false');
    expect(checkbox('0')).toBe('false');
    expect(checkbox('FALSE')).toBe('false');
    expect(checkbox('1')).toBe('true');
    expect(checkbox('No')).toBe('false');
    expect(checkbox('Sold out')).toBe('true');
    // Free text stays for a field without known values.
    expect(
      bindSlotToCandidate(typed, 0, 'value', titleCandidate).bindings.comparison
        .value,
    ).toBe('Sold out');
    // A comparison that is read from a field is left alone.
    const fromField = createStep(conditionEqualsSuggestion);
    fromField.bindings.comparison = {
      mode: 'field',
      enabled: true,
      candidateId: titleCandidate.id,
      source: titleCandidate.source,
    };
    expect(
      bindSlotToCandidate(fromField, 0, 'value', promotedCandidate).bindings
        .comparison,
    ).toEqual(fromField.bindings.comparison);
    // Only the compared field aligns: not another input, and not the
    // primary input of a later step.
    expect(
      bindSlotToCandidate(typed, 0, 'then', promotedCandidate).bindings
        .comparison.value,
    ).toBe('Sold out');
    expect(
      bindSlotToCandidate(typed, 1, 'value', promotedCandidate).bindings
        .comparison.value,
    ).toBe('Sold out');
    // The step that was passed is not changed.
    expect(typed.bindings.value.candidateId).toBeUndefined();
  });

  it('gives a mapping of a checkbox field its two cases', () => {
    const step = bindSlotToCandidate(
      createStep(conditionMappingSuggestion),
      0,
      'value',
      promotedCandidate,
    );
    expect(step.rows).toEqual([
      { slot: 1, key: 'true', value: '' },
      { slot: 2, key: 'false', value: '' },
    ]);
    expect(comparedValueChoices(step, 0)).toEqual(yesNo);
    step.rows![0].value = 'Featured';
    step.rows![1].value = 'Regular';
    expect(stepsToSource([step])).toEqual({
      sourceType: 'adapter:mapping',
      adapterInputs: {
        value: promotedCandidate.source,
        case_1: { ...stringStatic, value: 'true' },
        output_1: { ...stringStatic, value: 'Featured' },
        case_2: { ...stringStatic, value: 'false' },
        output_2: { ...stringStatic, value: 'Regular' },
      },
    });
    // Rows that the author started are kept, with the case that the typed
    // text stands for. A list field presets none.
    const started = createStep(conditionMappingSuggestion);
    started.rows = [{ slot: 1, key: '1', value: 'Featured' }];
    expect(
      bindSlotToCandidate(started, 0, 'value', promotedCandidate).rows,
    ).toEqual([{ slot: 1, key: 'true', value: 'Featured' }]);
    const list = bindSlotToCandidate(
      createStep(conditionMappingSuggestion),
      0,
      'value',
      availabilityKeyCandidate,
    );
    expect(list.rows).toEqual([{ slot: 1, key: '', value: '' }]);
    expect(comparedValueChoices(list, 0)).toEqual(
      availabilityKeyCandidate.options,
    );
  });

  it('aligns the cases of a mapping with the field that is picked', () => {
    const byLabel = bindSlotToCandidate(
      createStep(conditionMappingSuggestion),
      0,
      'value',
      availabilityLabelCandidate,
    );
    byLabel.rows = [
      { slot: 1, key: 'In stock', value: 'Ships today' },
      { slot: 3, key: 'Sold out', value: 'Join the waiting list' },
    ];
    expect(isChainComplete([byLabel])).toBe(true);
    // The same field by its key: every case becomes the key of its option.
    // A row keeps its number and its output.
    const byKey = bindSlotToCandidate(
      byLabel,
      0,
      'value',
      availabilityKeyCandidate,
    );
    expect(byKey.rows).toEqual([
      { slot: 1, key: 'in_stock', value: 'Ships today' },
      { slot: 3, key: 'sold_out', value: 'Join the waiting list' },
    ]);
    expect(isChainComplete([byKey])).toBe(true);
    expect(stepsToSource([byKey])?.adapterInputs).toEqual({
      value: availabilityKeyCandidate.source,
      case_1: { ...stringStatic, value: 'in_stock' },
      output_1: { ...stringStatic, value: 'Ships today' },
      case_3: { ...stringStatic, value: 'sold_out' },
      output_3: { ...stringStatic, value: 'Join the waiting list' },
    });
    // And back to the labels.
    expect(
      bindSlotToCandidate(byKey, 0, 'value', availabilityLabelCandidate).rows,
    ).toEqual(byLabel.rows);
    // The step that was passed is not changed.
    expect(byLabel.rows[0].key).toBe('In stock');

    // A field with other values: a case that is none of them would never
    // match. It is cleared and keeps its output, and Apply waits for a case.
    byKey.rows = [
      ...byKey.rows!,
      { slot: 4, key: 'small', value: 'Only small sizes' },
    ];
    const bySize = bindSlotToCandidate(byKey, 0, 'value', sizeCandidate);
    expect(bySize.rows).toEqual([
      { slot: 1, key: '', value: 'Ships today' },
      { slot: 3, key: '', value: 'Join the waiting list' },
      { slot: 4, key: 'small', value: 'Only small sizes' },
    ]);
    expect(mappingRowSlotsWithoutCase(bySize.rows!)).toEqual(new Set([1, 3]));
    expect(isChainComplete([bySize])).toBe(false);
    // Picking a case for an output, or removing its row, completes it.
    bySize.rows![0].key = 'large';
    bySize.rows = bySize.rows!.filter((row) => row.slot !== 3);
    expect(mappingRowSlotsWithoutCase(bySize.rows)).toEqual(new Set());
    expect(isChainComplete([bySize])).toBe(true);

    // A field whose values are not known compares with the cases as typed.
    expect(bindSlotToCandidate(byKey, 0, 'value', titleCandidate).rows).toEqual(
      byKey.rows,
    );

    // The two cases that a checkbox field preset are dropped when a list
    // field is picked before an output was typed.
    const preset = bindSlotToCandidate(
      createStep(conditionMappingSuggestion),
      0,
      'value',
      promotedCandidate,
    );
    expect(
      bindSlotToCandidate(preset, 0, 'value', availabilityKeyCandidate).rows,
    ).toEqual([{ slot: 1, key: '', value: '' }]);
    // One with an output stays, without its case.
    preset.rows![1].value = 'Regular';
    expect(
      bindSlotToCandidate(preset, 0, 'value', availabilityKeyCandidate).rows,
    ).toEqual([{ slot: 2, key: '', value: 'Regular' }]);
    // The cases of a list field make way for the two cases of a checkbox.
    const picked = bindSlotToCandidate(
      createStep(conditionMappingSuggestion),
      0,
      'value',
      availabilityKeyCandidate,
    );
    picked.rows = [{ slot: 2, key: 'sold_out', value: '' }];
    expect(
      bindSlotToCandidate(picked, 0, 'value', promotedCandidate).rows,
    ).toEqual([
      { slot: 1, key: 'true', value: '' },
      { slot: 2, key: 'false', value: '' },
    ]);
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
    adapter: {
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
    },
  };
  const formatNumberSuggestion: AdapterSuggestion = {
    id: 'suggestion-format-number',
    label: 'Format number',
    adapter: {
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
          enum: ['comma', 'period', 'space', 'apostrophe', 'none'],
        }),
        setting('decimal_separator', false, {
          type: 'string',
          enum: ['period', 'comma'],
        }),
        setting('prefix', false, { type: 'string' }, stringStatic),
      ],
    },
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
    expect(slotDefaultValue(step, decimal)).toBe('period');
    expect(slotDefaultValue(step, thousands)).toBe('comma');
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
    // A separator that is not written (its input was cleared) counts as the
    // default again.
    step.bindings.decimal_separator = {
      mode: 'literal',
      enabled: false,
      value: undefined,
    };
    expect(slotDefaultValue(step, thousands)).toBe('comma');
  });

  it('keeps a stored separator that equals the default', () => {
    const stored = {
      sourceType: 'adapter:format_number',
      adapterInputs: {
        number: titleCandidate.source,
        thousands_separator: { ...listStatic, value: 'comma' },
      },
    };
    const [step] = sourceToSteps(stored, [formatNumberSuggestion])!;
    expect(step.bindings.thousands_separator).toEqual({
      mode: 'literal',
      enabled: true,
      value: 'comma',
    });
    expect(stepsToSource([step])).toEqual(stored);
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
    adapter: {
      id,
      inputs: [
        primary,
        makeSlot('comparison', true),
        makeSlot('then', true, { mirrorsOutput: true, schema: propSchema }),
        makeSlot('else', false, { mirrorsOutput: true, schema: propSchema }),
      ],
    },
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
      chainInputNames({
        id: 'combine',
        inputs: [
          makeSlot('text_1', true),
          makeSlot('text_10', false),
          makeSlot('text_2', false),
          makeSlot('pattern', false),
        ],
      }),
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

describe('a transform pill', () => {
  const textStatic = (value: string) => ({ ...stringStatic, value });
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
  const pill = (step: AdapterStep, slot?: number): CombinePart =>
    slot === undefined
      ? { kind: 'transform', step }
      : { kind: 'transform', step, slot };
  const text = (value: string): CombinePart => ({ kind: 'text', text: value });
  // Compose text as a later step, with these parts.
  const composed = (parts: CombinePart[]): AdapterStep => ({
    ...createStep(combineSuggestion),
    parts,
  });
  const combineSource = (adapterInputs: Record<string, unknown>) => ({
    sourceType: 'adapter:combine',
    adapterInputs,
  });
  const unknown = { sourceType: 'adapter:unknown', adapterInputs: {} };
  const suggestions = [...allSuggestions, fallbackSuggestion];

  it('is held by a step of the list that has a previous step', () => {
    expect(combineCanHoldTransformPills(1)).toBe(true);
    expect(combineCanHoldTransformPills(2)).toBe(true);
    // The first step: the chain link rule would read the transform pill
    // with the lowest number as the previous step.
    expect(combineCanHoldTransformPills(0)).toBe(false);
    // A Compose text that is the transform of a branch or of a pill.
    expect(combineCanHoldTransformPills(1, true)).toBe(false);
  });

  it('is written into a text input and read back as it was built', () => {
    // "Posted (previous step) · Apply by (a transform of its own)".
    const steps = [
      wrapStep('a'),
      composed([
        text('Posted '),
        { kind: 'previous' },
        text(' · Apply by '),
        pill(wrapStep('b')),
      ]),
    ];
    expect(isChainComplete(steps)).toBe(true);
    const stored = combineSource({
      pattern: textStatic('Posted {1} · Apply by {2}'),
      text_1: wrapped('a'),
      text_2: wrapped('b'),
    });
    expect(JSON.stringify(stepsToSource(steps))).toBe(JSON.stringify(stored));

    // The text input with the lowest number that holds a transform is the
    // previous step. The other one is the transform pill: it is read like a
    // first step.
    const read = sourceToSteps(stored, suggestions)!;
    expect(read.map((step) => step.adapter.id)).toEqual(['wrap', 'combine']);
    expect(read[1].parts).toEqual([
      text('Posted '),
      { kind: 'previous', slot: 1 },
      text(' · Apply by '),
      pill(wrapStep('b'), 2),
    ]);
    expect(combineTransformPillSteps(read[1].parts!)).toEqual([wrapStep('b')]);
    expect(isChainComplete(read)).toBe(true);
    expect(JSON.stringify(stepsToSource(read))).toBe(JSON.stringify(stored));
  });

  it('gets a higher number than the previous step, wherever the pills are in the text', () => {
    // Two transform pills before the pill of the previous step. The chain
    // link rule reads the nested transform with the lowest number as the
    // previous step, so that pill is `text_1`.
    const steps = [
      wrapStep('a'),
      composed([
        pill(wrapStep('b')),
        text(', '),
        pill(wrapStep('c')),
        text(' and '),
        { kind: 'previous' },
      ]),
    ];
    const stored = combineSource({
      pattern: textStatic('{2}, {3} and {1}'),
      text_2: wrapped('b'),
      text_3: wrapped('c'),
      text_1: wrapped('a'),
    });
    expect(JSON.stringify(stepsToSource(steps))).toBe(JSON.stringify(stored));
    const read = sourceToSteps(stored, suggestions)!;
    expect(read).toHaveLength(2);
    expect(read[0]).toEqual(wrapStep('a'));
    expect(read[1].parts).toEqual([
      pill(wrapStep('b'), 2),
      text(', '),
      pill(wrapStep('c'), 3),
      text(' and '),
      { kind: 'previous', slot: 1 },
    ]);
    expect(JSON.stringify(stepsToSource(read))).toBe(JSON.stringify(stored));

    // The pill of the previous step was removed and inserted again, so it
    // has no number, and the lowest free one is above that of a transform
    // pill: the two trade numbers. A field keeps its number.
    const titlePill: CombinePart = {
      kind: 'field',
      label: 'Title',
      source: titleCandidate.source,
      candidateId: titleCandidate.id,
      slot: 1,
    };
    const moved = [
      wrapStep('a'),
      composed([titlePill, pill(wrapStep('b'), 2), { kind: 'previous' }]),
    ];
    const written = stepsToSource(moved)!;
    expect(written.adapterInputs).toEqual({
      pattern: textStatic('{1}{3}{2}'),
      text_1: titleCandidate.source,
      text_3: wrapped('b'),
      text_2: wrapped('a'),
    });
    const reread = sourceToSteps(written, suggestions)!;
    expect(reread[0]).toEqual(wrapStep('a'));
    expect(reread[1].parts).toEqual([
      titlePill,
      pill(wrapStep('b'), 3),
      { kind: 'previous', slot: 2 },
    ]);
  });

  it('is added to a stored step with a gap without moving the previous step', () => {
    // A stored text with a gap below the pill of the previous step.
    const stored = combineSource({
      pattern: textStatic('{1} {3}'),
      text_1: titleCandidate.source,
      text_3: wrapped('a'),
    });
    const read = sourceToSteps(stored, suggestions)!;
    expect(read[1].parts).toEqual([
      expect.objectContaining({ kind: 'field', slot: 1 }),
      text(' '),
      { kind: 'previous', slot: 3 },
    ]);
    // A new transform pill gets the lowest free number above that of the
    // previous step: no pill trades its number.
    const added = [
      read[0],
      { ...read[1], parts: [...read[1].parts!, pill(wrapStep('b'))] },
    ];
    expect(stepsToSource(added)?.adapterInputs).toEqual({
      pattern: textStatic('{1} {3}{4}'),
      text_1: titleCandidate.source,
      text_3: wrapped('a'),
      text_4: wrapped('b'),
    });

    // No number above that of the previous step is free: the new pill takes
    // a lower one, and trades it with the previous step.
    const top = combineSource({
      pattern: textStatic('{1} {10}'),
      text_1: titleCandidate.source,
      text_10: wrapped('a'),
    });
    const readTop = sourceToSteps(top, suggestions)!;
    const addedTop = [
      readTop[0],
      { ...readTop[1], parts: [...readTop[1].parts!, pill(wrapStep('b'))] },
    ];
    expect(stepsToSource(addedTop)?.adapterInputs).toEqual({
      pattern: textStatic('{1} {2}{10}'),
      text_1: titleCandidate.source,
      text_2: wrapped('a'),
      text_10: wrapped('b'),
    });
  });

  it('keeps its number when the pill of the previous step is removed and inserted again', () => {
    const stored = combineSource({
      pattern: textStatic('{1} {2}'),
      text_1: wrapped('a'),
      text_2: wrapped('b'),
    });
    const [first, step] = sourceToSteps(stored, suggestions)!;
    // The author removes the pill of the previous step, inserts a field, and
    // inserts the pill of the previous step again.
    const removed = withCombineParts(
      step,
      step.parts!.filter((part) => part.kind !== 'previous'),
    );
    expect(isChainComplete([first, removed])).toBe(false);
    const titlePill: CombinePart = {
      kind: 'field',
      label: 'Title',
      source: titleCandidate.source,
      candidateId: titleCandidate.id,
    };
    const withField = withCombineParts(removed, [...removed.parts!, titlePill]);
    const inserted = withCombineParts(withField, [
      ...withField.parts!,
      { kind: 'previous' },
    ]);
    expect(inserted.parts).toContainEqual({ kind: 'previous', slot: 1 });
    expect(stepsToSource([first, inserted])?.adapterInputs).toEqual({
      pattern: textStatic(' {2}{3}{1}'),
      text_2: wrapped('b'),
      text_3: titleCandidate.source,
      text_1: wrapped('a'),
    });
    // So does a step that is moved to the first place and back.
    const [moved] = normalizeChainSteps([step]);
    const [, back] = normalizeChainSteps([first, moved]);
    expect(back.parts).toContainEqual({ kind: 'previous', slot: 1 });
    expect(JSON.stringify(stepsToSource([first, back]))).toBe(
      JSON.stringify(stored),
    );
  });

  it('holds any transform that is offered, with its own editor', () => {
    const mapping = {
      sourceType: 'adapter:mapping',
      adapterInputs: {
        value: altCandidate.source,
        case_1: { ...stringStatic, value: 'blue' },
        output_1: { ...stringStatic, value: 'sky' },
      },
    };
    const inner = combineSource({
      pattern: textStatic(' · by {1}'),
      text_1: altCandidate.source,
    });
    const stored = combineSource({
      pattern: textStatic('{1}{2}{3}'),
      text_1: wrapped('a'),
      text_2: mapping,
      text_3: inner,
    });
    const steps = sourceToSteps(stored, suggestions)!;
    expect(steps.map((step) => step.adapter.id)).toEqual(['wrap', 'combine']);
    const [mappingPill, combinePill] = combineTransformPillSteps(
      steps[1].parts!,
    );
    expect(mappingPill.rows).toEqual([
      { slot: 1, key: 'blue', value: 'sky', originalValue: 'sky' },
    ]);
    expect(mappingPill.bindings.value.candidateId).toBe(altCandidate.id);
    // A Compose text in a pill holds its text with the field: when the
    // field is empty, so is the pill. It has no previous step.
    expect(combinePill.parts).toEqual([
      text(' · by '),
      {
        kind: 'field',
        label: 'Alternative text',
        source: altCandidate.source,
        candidateId: altCandidate.id,
        slot: 1,
      },
    ]);
    expect(isChainComplete(steps)).toBe(true);
    expect(JSON.stringify(stepsToSource(steps))).toBe(JSON.stringify(stored));
  });

  it('shows the same transform twice as two pills, and stores it once', () => {
    const stored = combineSource({
      pattern: textStatic('{2}{1} – {2}'),
      text_2: wrapped('b'),
      text_1: wrapped('a'),
    });
    const steps = sourceToSteps(stored, suggestions)!;
    expect(steps[1].parts).toEqual([
      pill(wrapStep('b'), 2),
      { kind: 'previous', slot: 1 },
      text(' – '),
      pill(wrapStep('b'), 2),
    ]);
    expect(combineInputCount(steps[1].parts!)).toBe(2);
    expect(JSON.stringify(stepsToSource(steps))).toBe(JSON.stringify(stored));
    // Each pill is edited by itself. Once they differ, the second one gets
    // a number of its own.
    const parts = [...steps[1].parts!];
    parts[3] = pill(wrapStep('c'), 2);
    expect(combineInputCount(parts)).toBe(3);
    expect(
      stepsToSource([steps[0], { ...steps[1], parts }])?.adapterInputs,
    ).toEqual({
      pattern: textStatic('{2}{1} – {3}'),
      text_2: wrapped('b'),
      text_1: wrapped('a'),
      text_3: wrapped('c'),
    });
  });

  it('is one level deep, and what the panel cannot show is kept as it is stored', () => {
    // A transform that is not offered for the prop, and a Compose text in a
    // pill that holds a transform itself.
    const deep = combineSource({
      pattern: textStatic('{1}!'),
      text_1: wrapped('c'),
    });
    const stored = combineSource({
      pattern: textStatic('{1}{2}{3}'),
      text_1: wrapped('a'),
      text_2: unknown,
      text_3: deep,
    });
    const steps = sourceToSteps(stored, suggestions)!;
    expect(steps.map((step) => step.adapter.id)).toEqual(['wrap', 'combine']);
    const [, kept, shown] = steps[1].parts!;
    expect(kept).toEqual({
      kind: 'field',
      label: 'Field',
      source: unknown,
      candidateId: undefined,
      slot: 2,
    });
    // The transform inside the pill is not a transform pill itself, and is
    // not read as a previous step: it is a pill that is kept as it is.
    expect(shown.kind === 'transform' && shown.step.parts).toEqual([
      {
        kind: 'field',
        label: 'Field',
        source: wrapped('c'),
        candidateId: undefined,
        slot: 1,
      },
      text('!'),
    ]);
    expect(isChainComplete(steps)).toBe(true);
    expect(JSON.stringify(stepsToSource(steps))).toBe(JSON.stringify(stored));

    // A first step has no previous step: the list ends at a transform that
    // the panel cannot show, and no transform in a later text input is read
    // as a transform pill.
    const first = combineSource({
      pattern: textStatic('{1}{2}'),
      text_1: unknown,
      text_2: wrapped('b'),
    });
    const firstSteps = sourceToSteps(first, suggestions)!;
    expect(firstSteps).toHaveLength(1);
    expect(firstSteps[0].parts?.map((part) => part.kind)).toEqual([
      'field',
      'field',
    ]);
    expect(JSON.stringify(stepsToSource(firstSteps))).toBe(
      JSON.stringify(first),
    );
  });

  it('must be complete, and in a step that has a previous step', () => {
    const withPill = (step: AdapterStep) =>
      composed([{ kind: 'previous' }, text(' / '), pill(step)]);
    // An incomplete transform in a pill: its primary input is not bound.
    expect(
      isChainComplete([wrapStep('a'), withPill(createStep(wrapSuggestion))]),
    ).toBe(false);
    const step = withPill(wrapStep('b'));
    expect(isChainComplete([wrapStep('a'), step])).toBe(true);

    // The step became the first one: it loses the pill of the previous
    // step, and its transform pill would be read as the previous step.
    const [first] = normalizeChainSteps([step]);
    expect(first.parts).toEqual([text(' / '), pill(wrapStep('b'))]);
    expect(isChainComplete([first])).toBe(false);
    // As a later step again it gets the pill of the previous step back.
    expect(isChainComplete(normalizeChainSteps([wrapStep('a'), first]))).toBe(
      true,
    );
    // The pill of the previous step was removed to move it.
    expect(
      isChainComplete([wrapStep('a'), composed([pill(wrapStep('b'))])]),
    ).toBe(false);

    // A Compose text in a branch or in a pill holds no transform pill.
    const condition: AdapterStep = {
      ...buildEqualsStep(),
      chainInput: 'value',
    };
    condition.bindings.else = {
      mode: 'transform',
      enabled: true,
      nested: composed([text('By '), pill(wrapStep('c'))]),
    };
    expect(isChainComplete([wrapStep('a'), condition])).toBe(false);
    expect(
      isChainComplete([
        wrapStep('a'),
        withPill(composed([text('By '), pill(wrapStep('c'))])),
      ]),
    ).toBe(false);
  });

  it('counts as one of the ten text inputs', () => {
    const fields = Array.from({ length: 8 }, (_, index): CombinePart => ({
      kind: 'field',
      label: `Field ${index}`,
      source: {
        sourceType: 'entity-field',
        expression: `ℹ︎␜entity:node:article␝field_${index}␞␟value`,
      },
    }));
    const parts: CombinePart[] = [
      ...fields,
      { kind: 'previous' },
      pill(wrapStep('b')),
    ];
    expect(combineInputCount(parts)).toBe(COMBINE_MAX_PARTS);
    expect(isChainComplete([wrapStep('a'), composed(parts)])).toBe(true);
    // An eleventh pill would not be written.
    const tooMany = [...parts, pill(wrapStep('c'))];
    expect(combineInputCount(tooMany)).toBe(COMBINE_MAX_PARTS + 1);
    expect(isChainComplete([wrapStep('a'), composed(tooMany)])).toBe(false);
  });

  it('is labelled by its transform and the field it reads', () => {
    expect(transformPillLabel(createStep(wrapSuggestion))).toBe('Wrap');
    expect(transformPillLabel(wrapStep('b'))).toBe('Wrap: Title');
    // The last segment of the path of the field.
    const step = createStep(wrapSuggestion);
    step.bindings.value = {
      mode: 'field',
      enabled: true,
      candidateId: altCandidate.id,
      source: altCandidate.source,
    };
    expect(transformPillLabel(step)).toBe('Wrap: Alternative text');
    // A Compose text has no single field.
    expect(transformPillLabel(composed([text('By ')]))).toBe('Combine');
  });

  it('is named apart from the previous step and from a pill of the same transform', () => {
    const parts: CombinePart[] = [
      { kind: 'previous' },
      text(' – '),
      pill(createStep(wrapSuggestion)),
      text(' / '),
      pill(wrapStep('b')),
      pill(createStep(wrapSuggestion)),
    ];
    // Two pills with the same label are numbered in the order of the text.
    // A pill with a label of its own needs no number.
    expect(transformPillName(parts, 2)).toBe('Wrap (1)');
    expect(transformPillName(parts, 4)).toBe('Wrap: Title');
    expect(transformPillName(parts, 5)).toBe('Wrap (2)');
    expect(transformPillName([pill(createStep(wrapSuggestion))], 0)).toBe(
      'Wrap',
    );
    expect(transformPillName(parts, 1)).toBe('');
    // The previous step can be the same transform.
    expect(previousPillName('Wrap')).toBe('Wrap (previous step)');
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
      adapter: {
        id: 'equals',
        inputs: [
          makeSlot('value', true),
          makeSlot('comparison', true),
          then,
          { ...then, name: 'else', required: false },
        ],
      },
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

  it('writes an edited output into the form it was stored in', () => {
    const linkOutput = makeSlot('output_1', false, {
      mirrorsOutput: true,
      schema: linkSchema,
      candidates: [],
      static: linkStatic,
      staticTextProperty: 'uri',
    });
    const stored = {
      uri: 'https://example.com/pre-order',
      title: 'Pre-order',
      options: { attributes: { rel: 'nofollow' } },
    };
    // Unedited: the stored value itself.
    expect(
      output({ value: stored.uri, originalValue: stored }, linkOutput)?.value,
    ).toBe(stored);
    // Edited: only the URL is replaced. The text of the stored value is never
    // written as the URL.
    expect(
      output(
        { value: 'https://example.com/preorder', originalValue: stored },
        linkOutput,
      ),
    ).toEqual({
      ...linkStatic,
      value: { ...stored, uri: 'https://example.com/preorder' },
    });
    expect(output({ value: '', originalValue: stored }, linkOutput)).toEqual({
      ...linkStatic,
      value: { ...stored, uri: '' },
    });

    // The file of an image URL prop: its ID is a number in the stored value
    // and text in the row.
    const imageStatic = {
      sourceType: 'static:field_item:image',
      expression: 'ℹ︎image␟src_with_alternate_widths',
      value: null,
    };
    const imageOutput = makeSlot('output_1', false, {
      mirrorsOutput: true,
      schema: linkSchema,
      candidates: [],
      static: imageStatic,
      staticTextProperty: 'target_id',
    });
    const [row] = mappingSourceToRows(
      {
        sourceType: 'adapter:mapping',
        adapterInputs: {
          case_1: { ...stringStatic, value: 'a' },
          output_1: { ...imageStatic, value: { target_id: 6 } },
        },
      },
      { id: 'mapping', inputs: [imageOutput] },
    );
    expect(row).toEqual({
      slot: 1,
      key: 'a',
      value: '6',
      originalValue: { target_id: 6 },
    });
    expect(serializeMappingRowOutput(row, imageOutput)?.value).toBe(
      row.originalValue,
    );
    expect(
      serializeMappingRowOutput({ ...row, value: '7' }, imageOutput)?.value,
    ).toEqual({ target_id: '7' });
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

  it('needs a case for every output', () => {
    const step = buildMappingStep([
      { slot: 1, key: 'a', value: 'x' },
      // A row without case and output is not written: it does not count.
      { slot: 2, key: '', value: '' },
    ]);
    expect(isStepComplete(step, 0)).toBe(true);
    // An output without a case would be lost.
    step.rows![1].value = 'y';
    expect(mappingRowSlotsWithoutCase(step.rows!)).toEqual(new Set([2]));
    expect(isStepComplete(step, 0)).toBe(false);
    step.rows![1].key = 'b';
    expect(isStepComplete(step, 0)).toBe(true);
    // So would a kept output that is not a literal.
    step.rows![1] = {
      slot: 2,
      key: '',
      value: '',
      source: titleCandidate.source,
    };
    expect(isStepComplete(step, 0)).toBe(false);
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
    // The format is a setting: the slot offers no field.
    const formatDateSuggestion: AdapterSuggestion = {
      id: 'suggestion-format-date',
      label: 'Date conversion',
      adapter: {
        id: 'format_date',
        inputs: [
          makeSlot('date', true, { schema: { type: 'string' } }),
          makeSlot('format', true, {
            schema: { type: 'string' },
            candidates: [],
          }),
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

describe('the field-first menu', () => {
  // A field of a referenced entity, a date, a number, a sponsor text.
  const authorNameCandidate: SlotCandidate = {
    id: 'candidate-author-name',
    label: 'Authored by → User → Name',
    source: {
      sourceType: 'entity-field',
      expression: 'ℹ︎␜entity:node:article␝uid␞␟entity␜␜entity:user␝name␞␟value',
    },
    schema: { type: 'string' },
    required: false,
  };
  const updatedCandidate: SlotCandidate = {
    id: 'candidate-updated',
    label: 'Updated',
    source: {
      sourceType: 'entity-field',
      expression: 'ℹ︎␜entity:node:article␝field_updated␞␟value',
    },
    schema: { type: 'string', format: 'date-time' },
    required: false,
  };
  const minutesCandidate: SlotCandidate = {
    id: 'candidate-minutes',
    label: 'Reading time',
    source: {
      sourceType: 'entity-field',
      expression: 'ℹ︎␜entity:node:article␝field_minutes␞␟value',
    },
    schema: { type: 'integer' },
    required: false,
  };
  const sponsorCandidate: SlotCandidate = {
    id: 'candidate-sponsor',
    label: 'Sponsor',
    source: {
      sourceType: 'entity-field',
      expression: 'ℹ︎␜entity:node:article␝field_sponsor␞␟value',
    },
    schema: { type: 'string' },
    required: false,
  };
  // A timestamp: the server describes it as a number.
  const createdCandidate: SlotCandidate = {
    id: 'candidate-created',
    label: 'Authored on',
    source: {
      sourceType: 'entity-field',
      expression: 'ℹ︎␜entity:node:article␝created␞␟value',
    },
    schema: { type: 'integer' },
    required: true,
  };
  const direct = (candidate: SlotCandidate) => ({
    id: candidate.id,
    label: candidate.label,
    source: candidate.source,
  });
  const suggestion = (
    id: string,
    label: string,
    inputs: AdapterInputSlot[],
  ): AdapterSuggestion => ({
    id: `suggestion-${id}`,
    label,
    adapter: { id, inputs },
  });
  const mirror = (
    name: string,
    required: boolean,
    schema: AdapterInputSlot['schema'],
    overrides: Partial<AdapterInputSlot> = {},
  ) => makeSlot(name, required, { mirrorsOutput: true, schema, ...overrides });

  // The transforms that a boolean prop is offered.
  const booleanSchema = { type: 'boolean' };
  const booleanSuggestions = [
    suggestion('fallback', 'Fallback', [
      mirror('value', true, booleanSchema, { candidates: [promotedCandidate] }),
      mirror('default', true, booleanSchema, {
        candidates: [promotedCandidate],
        static: booleanStatic,
      }),
    ]),
    suggestion('equals', 'Equals', [
      makeSlot('value', true, { candidates: comparableCandidates }),
      makeSlot('comparison', true, { candidates: comparableCandidates }),
      mirror('then', true, booleanSchema, { static: booleanStatic }),
      mirror('else', false, booleanSchema, { static: booleanStatic }),
    ]),
    suggestion('is_set', 'Is set / not set', [
      makeSlot('value', true, {
        candidates: [
          ...comparableCandidates,
          sponsorCandidate,
          updatedCandidate,
          authorNameCandidate,
        ],
      }),
      makeSlot('negate', false, {
        schema: booleanSchema,
        candidates: [],
        static: booleanStatic,
      }),
    ]),
  ];

  it('lists the fields that reach a boolean prop through a condition', () => {
    const entries = fieldMenuEntries(
      [direct(promotedCandidate)],
      booleanSuggestions,
    );
    expect(
      entries.map((entry) => [
        entry.label,
        entry.conversion?.suggestion.adapter.id ?? 'direct',
        fieldMenuEntryHint(entry),
      ]),
    ).toEqual([
      // A field that fits the prop comes first, and only once: not again
      // with Fallback or Is set.
      ['Promoted', 'direct', null],
      // A list field is compared, by its keys: a label can be edited.
      ['Availability (key)', 'equals', 'Equals…'],
      ['Size (key)', 'equals', 'Equals…'],
      // Any other field that can be empty is tested for a value. A field
      // that is never empty (Title) would always be set.
      ['Image → Alternative text', 'is_set', 'Is set'],
      ['Sponsor', 'is_set', 'Is set'],
      ['Updated', 'is_set', 'Is set'],
      ['Authored by → User → Name', 'is_set', 'Is set'],
    ]);
    // A field that fits the prop has the shape of the prop.
    expect(entries[0].source).toEqual(promotedCandidate.source);
    expect(entries[0].candidate).toBe(promotedCandidate);
  });

  it('applies a condition with the field in its primary input', () => {
    const entries = fieldMenuEntries([], booleanSuggestions);
    const isSet = entries.find((entry) => entry.label === 'Sponsor')!;
    const isSetStep = createConversionStep({
      ...isSet,
      conversion: isSet.conversion!,
    });
    expect(conversionOpensPanel(isSet.conversion!)).toBe(false);
    expect(isStepComplete(isSetStep, 0)).toBe(true);
    expect(stepsToSource([isSetStep])).toEqual({
      sourceType: 'adapter:is_set',
      adapterInputs: { value: sponsorCandidate.source },
    });
    // Equals selects true for the option that the author picks in the
    // panel, and false for every other one.
    const equals = entries.find(
      (entry) => entry.label === 'Availability (key)',
    )!;
    const equalsStep = createConversionStep({
      ...equals,
      conversion: equals.conversion!,
    });
    expect(conversionOpensPanel(equals.conversion!)).toBe(true);
    expect(equalsStep.bindings.then).toMatchObject({
      mode: 'literal',
      enabled: true,
      value: true,
    });
    expect(equalsStep.bindings.else).toMatchObject({
      mode: 'literal',
      enabled: true,
      value: false,
    });
    expect(isStepComplete(equalsStep, 0)).toBe(false);
  });

  it('lists a list field by its labels where it is tested for a value', () => {
    const optional = {
      ...availabilityLabelCandidate,
      required: false,
    };
    const optionalKey = { ...availabilityKeyCandidate, required: false };
    const entries = fieldMenuEntries(
      [],
      [
        suggestion('is_set', 'Is set / not set', [
          makeSlot('value', true, { candidates: [optionalKey, optional] }),
        ]),
        suggestion('if_set', 'If set', [
          makeSlot('value', true),
          mirror('then', true, booleanSchema),
        ]),
      ],
    );
    expect(entries.map((entry) => entry.label)).toEqual(['Availability']);
  });

  it('converts a date and a number for a text prop', () => {
    const textSchema = { type: 'string' };
    const entries = fieldMenuEntries(
      [direct(titleCandidate)],
      [
        suggestion('fallback', 'Fallback', [
          mirror('value', true, textSchema, {
            candidates: [titleCandidate, altCandidate],
          }),
          mirror('default', true, textSchema, { requiredCandidatesOnly: true }),
        ]),
        suggestion('format_date', 'Date conversion', [
          makeSlot('date', true, {
            schema: { type: 'string', format: 'date-time' },
            candidates: [updatedCandidate, createdCandidate],
          }),
          makeSlot('format', true, { schema: textSchema, candidates: [] }),
        ]),
        suggestion('format_number', 'Format number', [
          makeSlot('number', true, {
            schema: { type: 'number' },
            candidates: [minutesCandidate],
          }),
        ]),
        // No condition for a text prop: it is a transform of its own.
        suggestion('is_set', 'Is set / not set', [
          makeSlot('value', true, { candidates: [sponsorCandidate] }),
        ]),
      ],
    );
    expect(
      entries.map((entry) => [entry.label, fieldMenuEntryHint(entry)]),
    ).toEqual([
      ['Title', null],
      // A field that can be empty gets a default.
      ['Image → Alternative text', 'Fallback…'],
      // A date text may be a date only: the panel opens to pick the format.
      ['Updated', 'Date conversion…'],
      // A timestamp always has a time of day: applied at once.
      ['Authored on', 'Date conversion'],
      ['Reading time', 'Format number'],
    ]);
    const date = entries[2];
    const dateStep = createConversionStep({
      ...date,
      conversion: date.conversion!,
    });
    // A date conversion starts with a date format that every site has.
    expect(DEFAULT_DATE_FORMAT).toBe('medium');
    expect(stepsToSource([dateStep])).toEqual({
      sourceType: 'adapter:format_date',
      adapterInputs: {
        date: updatedCandidate.source,
        format: { ...stringStatic, value: 'medium' },
      },
    });
    expect(conversionOpensPanel(date.conversion!)).toBe(true);
    expect(conversionOpensPanel(entries[3].conversion!)).toBe(false);
    expect(conversionOpensPanel(entries[4].conversion!)).toBe(false);
    expect(conversionOpensPanel(entries[1].conversion!)).toBe(true);
  });

  it('offers only the fields that a slot offers for a required prop', () => {
    const entries = fieldMenuEntries(
      [],
      [
        suggestion('format_date', 'Date conversion', [
          makeSlot('date', true, {
            schema: { type: 'string', format: 'date-time' },
            candidates: [updatedCandidate, titleCandidate],
            requiredCandidatesOnly: true,
          }),
          makeSlot('format', true, {
            schema: { type: 'string' },
            candidates: [],
          }),
          mirror('then', true, { type: 'string' }),
        ]),
      ],
    );
    // Updated can be empty, so it is no value for a required text prop.
    expect(entries.map((entry) => entry.label)).toEqual(['Title']);
  });

  it('maps a list field or a checkbox for a prop with allowed values', () => {
    const toneSchema = { type: 'string', enum: ['neutral', 'critical'] };
    const toneMapping = suggestion(
      'mapping',
      'Mapping',
      makeMappingSlots({ schema: toneSchema }).map((slot) =>
        slot.name === 'value'
          ? { ...slot, candidates: comparableCandidates }
          : slot,
      ),
    );
    const entries = fieldMenuEntries([], [toneMapping]);
    expect(
      entries.map((entry) => [entry.label, fieldMenuEntryHint(entry)]),
    ).toEqual([
      ['Promoted', 'Mapping…'],
      ['Availability (key)', 'Mapping…'],
      ['Size (key)', 'Mapping…'],
    ]);
    // A Mapping of a checkbox starts with its two cases.
    const step = createConversionStep({
      ...entries[0],
      conversion: entries[0].conversion!,
    });
    expect(step.rows?.map((row) => row.key)).toEqual(['true', 'false']);
    // Not for a text prop: a text has no allowed values to map to.
    expect(fieldMenuEntries([], [mappingSuggestion])).toEqual([]);
  });

  it('marks the field that the prop reads, whichever transform reads it', () => {
    const entries = fieldMenuEntries(
      [direct(promotedCandidate)],
      booleanSuggestions,
    );
    const [promoted, availability, alt] = entries;
    const sponsor = entries.find((entry) => entry.label === 'Sponsor')!;
    const updated = entries.find((entry) => entry.label === 'Updated')!;
    expect(fieldMenuEntryIsLinked(promoted, promotedCandidate.source)).toBe(
      true,
    );
    expect(fieldMenuEntryIsLinked(promoted, undefined)).toBe(false);
    expect(fieldMenuEntryIsLinked(promoted, booleanStatic)).toBe(false);
    // A conversion by the field in its primary input, whatever else the
    // transform holds.
    const equals = {
      sourceType: 'adapter:equals',
      adapterInputs: {
        value: availabilityKeyCandidate.source,
        comparison: { ...stringStatic, value: 'sold_out' },
      },
    };
    expect(fieldMenuEntryIsLinked(availability, equals)).toBe(true);
    expect(fieldMenuEntryIsLinked(alt, equals)).toBe(false);
    // Linked as it is, the field is the same field.
    expect(
      fieldMenuEntryIsLinked(availability, availabilityKeyCandidate.source),
    ).toBe(true);
    // Another transform that reads the field: Contains on a field that the
    // menu lists with Is set.
    const contains = {
      sourceType: 'adapter:contains',
      adapterInputs: {
        text: sponsorCandidate.source,
        needle: { ...stringStatic, value: 'DL-' },
        then: { ...stringStatic, value: 'Instant download' },
      },
    };
    expect(fieldMenuEntryIsLinked(sponsor, contains)).toBe(true);
    expect(fieldMenuEntryIsLinked(alt, contains)).toBe(false);
    // A field that fits the prop as it is, read by a transform.
    expect(
      fieldMenuEntryIsLinked(promoted, {
        sourceType: 'adapter:equals',
        adapterInputs: {
          value: promotedCandidate.source,
          comparison: { ...stringStatic, value: 'true' },
        },
      }),
    ).toBe(true);
    // A chain: the field is in the first step, a date conversion, and a
    // Fallback holds that step. Key order does not matter.
    const chain = {
      sourceType: 'adapter:fallback',
      adapterInputs: {
        value: {
          sourceType: 'adapter:format_date',
          adapterInputs: {
            format: { ...stringStatic, value: 'job_day' },
            date: {
              expression: 'ℹ︎␜entity:node:article␝field_updated␞␟value',
              sourceType: 'entity-field',
            },
          },
        },
        default: { ...stringStatic, value: 'Open until filled' },
      },
    };
    expect(fieldMenuEntryIsLinked(updated, chain)).toBe(true);
    expect(fieldMenuEntryIsLinked(sponsor, chain)).toBe(false);
    // A list field that is stored by its labels is the field that the menu
    // lists by its keys: the suggestions say that the two are the same.
    const byLabel = {
      sourceType: 'adapter:equals',
      adapterInputs: {
        value: availabilityLabelCandidate.source,
        comparison: { ...stringStatic, value: 'Sold out' },
      },
    };
    expect(fieldMenuEntryIsLinked(availability, byLabel)).toBe(false);
    expect(
      fieldMenuEntryIsLinked(availability, byLabel, booleanSuggestions),
    ).toBe(true);
    expect(fieldMenuEntryIsLinked(alt, byLabel, booleanSuggestions)).toBe(
      false,
    );
    // So is a field that the suggestions describe in two shapes with the
    // same label (a timestamp as a date and as a number).
    const updatedAsNumber: SlotCandidate = {
      ...updatedCandidate,
      id: 'candidate-updated-number',
      source: {
        sourceType: 'entity-field',
        expression: 'ℹ︎␜entity:node:article␝field_updated␞␟timestamp',
      },
      schema: { type: 'integer' },
    };
    const withNumber = [
      ...booleanSuggestions,
      suggestion('date_condition', 'Compare date with now', [
        makeSlot('date', true, { candidates: [updatedAsNumber] }),
      ]),
    ];
    const dateCondition = {
      sourceType: 'adapter:date_condition',
      adapterInputs: { date: updatedAsNumber.source },
    };
    expect(fieldMenuEntryIsLinked(updated, dateCondition, withNumber)).toBe(
      true,
    );
    expect(fieldMenuEntryIsLinked(sponsor, dateCondition, withNumber)).toBe(
      false,
    );
    // A transform that reads no field.
    expect(
      fieldMenuEntryIsLinked(sponsor, {
        sourceType: 'adapter:combine',
        adapterInputs: { pattern: { ...stringStatic, value: 'Hello' } },
      }),
    ).toBe(false);
  });

  it('puts the fields of other entities and the parts of fields under More', () => {
    const entries = fieldMenuEntries(
      [direct(promotedCandidate)],
      booleanSuggestions,
    );
    const { main, more } = fieldMenuSections(entries);
    expect(main.map((entry) => entry.label)).toEqual([
      'Promoted',
      'Availability (key)',
      'Size (key)',
      'Sponsor',
      'Updated',
    ]);
    expect(more.map((entry) => entry.label)).toEqual([
      'Image → Alternative text',
      'Authored by → User → Name',
    ]);
    // A bundle without fields of its own shows the other ones.
    expect(fieldMenuSections(more)).toEqual({ main: more, more: [] });
  });

  it('searches the labels of the fields', () => {
    const entries = fieldMenuEntries(
      [direct(promotedCandidate)],
      booleanSuggestions,
    );
    const labels = (query: string) =>
      filterFieldMenuEntries(entries, query).map((entry) => entry.label);
    expect(labels('user')).toEqual(['Authored by → User → Name']);
    // Every word, in any case and order.
    expect(labels('NAME authored')).toEqual(['Authored by → User → Name']);
    // The fields of the bundle first.
    expect(labels('te')).toEqual([
      'Promoted',
      'Updated',
      'Image → Alternative text',
    ]);
    expect(labels('nothing like it')).toEqual([]);
    expect(FIELD_MENU_SEARCH_MIN).toBe(8);
  });

  it('tells the kind of value of a field for its icon', () => {
    expect(fieldValueKind({ type: 'string' })).toBe('text');
    expect(fieldValueKind({ type: 'integer' })).toBe('number');
    expect(fieldValueKind({ type: 'number' })).toBe('number');
    expect(fieldValueKind({ type: 'boolean' })).toBe('boolean');
    expect(fieldValueKind({ type: 'string', format: 'date' })).toBe('date');
    expect(fieldValueKind({ type: 'string', format: 'date-time' })).toBe(
      'date',
    );
    expect(fieldValueKind({ type: 'string', format: 'uri-reference' })).toBe(
      'link',
    );
    expect(fieldValueKind({ type: 'object' })).toBe('image');
    expect(fieldValueKind({ type: 'string', enum: ['a'] })).toBe('list');
    expect(
      fieldValueKind(
        availabilityKeyCandidate.schema,
        availabilityKeyCandidate.options,
      ),
    ).toBe('list');
    expect(fieldValueKind(undefined)).toBe('other');
    expect(fieldValueKind(null)).toBe('other');
  });

  it('tells the kind of value of a field of the menu', () => {
    const textSchema = { type: 'string' };
    const createdCandidate: SlotCandidate = {
      ...minutesCandidate,
      id: 'candidate-created',
      label: 'Authored on',
      required: true,
    };
    const [title, created, minutes] = fieldMenuEntries(
      [
        {
          id: 'not-a-candidate',
          label: 'Title',
          source: titleCandidate.source,
        },
      ],
      [
        suggestion('format_date', 'Date conversion', [
          makeSlot('date', true, {
            schema: { type: 'string', format: 'date-time' },
            candidates: [createdCandidate],
          }),
          makeSlot('format', true, { schema: textSchema, candidates: [] }),
        ]),
        suggestion('format_number', 'Format number', [
          makeSlot('number', true, {
            schema: { type: 'number' },
            candidates: [minutesCandidate],
          }),
          mirror('prefix', false, textSchema),
        ]),
      ],
    );
    // A field that fits the prop as it is has the shape of the prop.
    expect(fieldMenuEntryKind(title, textSchema)).toBe('text');
    expect(fieldMenuEntryKind(title, { type: 'boolean' })).toBe('boolean');
    // A timestamp is a number to the server, and a date to the author.
    expect(fieldMenuEntryKind(created, textSchema)).toBe('date');
    expect(fieldMenuEntryKind(minutes, textSchema)).toBe('number');
  });

  it('reads the shape of the prop from the inputs that mirror it', () => {
    expect(propOutputSchema(booleanSuggestions)).toEqual(booleanSchema);
    expect(propOutputSchema([wrapSuggestion])).toBeUndefined();
    expect(propOutputSchema([])).toBeUndefined();
  });
});

describe('linkedSourceBadge', () => {
  const sponsor = {
    sourceType: 'entity-field',
    expression: 'ℹ︎␜entity:node:story␝field_story_sponsor␞␟value',
  };
  it('names a field that is linked as it is', () => {
    expect(linkedSourceBadge('Title', titleCandidate.source)).toEqual({
      field: 'Title',
      fieldPath: 'Title',
      fieldSource: titleCandidate.source,
      hint: null,
      adapted: false,
    });
    expect(
      linkedSourceBadge('Image → Alternative text', altCandidate.source),
    ).toMatchObject({
      field: 'Alternative text',
      fieldPath: 'Image / Alternative text',
    });
  });

  it('names the field of a transform, and the transform as a hint', () => {
    expect(
      linkedSourceBadge('Is set / not set: Sponsor', {
        sourceType: 'adapter:is_set',
        adapterInputs: { value: sponsor },
      }),
    ).toEqual({
      field: 'Sponsor',
      fieldPath: 'Sponsor',
      fieldSource: sponsor,
      hint: 'Is set',
      adapted: true,
      fieldTransform: 'is_set',
    });
    expect(
      linkedSourceBadge('Is set / not set: Sponsor', {
        sourceType: 'adapter:is_set',
        adapterInputs: {
          value: sponsor,
          negate: { ...booleanStatic, value: true },
        },
      }).hint,
    ).toBe('Is not set');
    expect(
      linkedSourceBadge('Fallback: Image → Alternative text', {
        sourceType: 'adapter:fallback',
        adapterInputs: {
          value: altCandidate.source,
          default: { ...stringStatic, value: 'A photo' },
        },
      }),
    ).toMatchObject({
      field: 'Alternative text',
      fieldPath: 'Image / Alternative text',
      hint: 'Fallback',
    });
  });

  it('names the transforms of a chain in the order they apply', () => {
    // The label follows the first input that reads the entity: a literal
    // before it does not count.
    expect(
      linkedSourceBadge('Fallback: Format number: Reading time', {
        sourceType: 'adapter:fallback',
        adapterInputs: {
          value: {
            sourceType: 'adapter:format_number',
            adapterInputs: {
              prefix: { ...stringStatic, value: '~' },
              number: {
                sourceType: 'entity-field',
                expression: 'ℹ︎␜entity:node:story␝field_story_minutes␞␟value',
              },
            },
          },
          default: { ...stringStatic, value: 'Quick read' },
        },
      }),
    ).toMatchObject({
      field: 'Reading time',
      hint: 'Format number, Fallback',
      fieldTransform: 'format_number',
    });
  });

  it('tells the kind of value of the field for its icon', () => {
    const created = {
      sourceType: 'entity-field',
      expression: 'ℹ︎␜entity:node:story␝created␞␟value',
    };
    const timestamp = { schema: { type: 'integer' }, required: true };
    // What the server says about the field.
    expect(
      linkedFieldKind(
        linkedSourceBadge('Is set / not set: Authored on', {
          sourceType: 'adapter:is_set',
          adapterInputs: { value: created },
        }),
        timestamp,
        { type: 'boolean' },
      ),
    ).toBe('number');
    // A timestamp that a date conversion reads is a date to the author.
    const formatted = linkedSourceBadge(
      'Compose text: Date conversion: Authored on',
      {
        sourceType: 'adapter:combine',
        adapterInputs: {
          text_1: {
            sourceType: 'adapter:format_date',
            adapterInputs: {
              date: created,
              format: { ...stringStatic, value: 'medium' },
            },
          },
        },
      },
    );
    expect(formatted.field).toBe('Authored on');
    expect(linkedFieldKind(formatted, timestamp, { type: 'string' })).toBe(
      'date',
    );
    // A field that is linked as it is has the shape of the prop.
    const title = linkedSourceBadge('Title', titleCandidate.source);
    expect(linkedFieldKind(title, undefined, { type: 'string' })).toBe('text');
    // Nothing is known about the field of a transform: the default icon.
    expect(
      linkedFieldKind(
        linkedSourceBadge('Is set / not set: Title', {
          sourceType: 'adapter:is_set',
          adapterInputs: { value: titleCandidate.source },
        }),
        undefined,
        { type: 'boolean' },
      ),
    ).toBe('other');
  });

  it('names a transform that reads no field by its label', () => {
    expect(
      linkedSourceBadge('Compose text', {
        sourceType: 'adapter:combine',
        adapterInputs: { text_1: { ...stringStatic, value: 'Hello' } },
      }),
    ).toEqual({ field: null, fieldPath: null, hint: null, adapted: true });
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
  // For a required prop text_1 only offers the fields that are never empty,
  // while the later slots (and so the pill editor) also offer the other ones.
  const requiredPropSlots = [
    makeSlot('text_1', true, { requiredCandidatesOnly: true }),
    makeSlot('text_2', false),
    makeSlot('separator', false, { candidates: [] }),
    makeSlot('pattern', false, { candidates: [] }),
  ];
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
  // A pill of a field of its own, matching no candidate.
  const fieldSource = (name: string) => ({
    sourceType: 'entity-field',
    expression: `ℹ︎␜entity:node:article␝${name}␞␟value`,
  });
  const fieldPill = (
    name: string,
  ): Extract<CombinePart, { kind: 'field' }> => ({
    kind: 'field',
    label: name,
    source: fieldSource(name),
  });
  const inputNames = (inputs: Record<string, unknown>) => Object.keys(inputs);

  describe('inserting a pill', () => {
    it('inserts a pill where the caret was in the text', () => {
      const text = (value: string): CombinePart => ({
        kind: 'text',
        text: value,
      });
      const parts = [text('From '), titlePill, text(' to ')];
      // In the middle of a text run, in place of the selection: the run is
      // split.
      expect(
        insertCombinePart(parts, altPill, { index: 2, start: 1, end: 3 }),
      ).toEqual({
        parts: [text('From '), titlePill, text(' '), altPill, text(' ')],
        textIndex: 4,
      });
      // Without a caret, at the end, followed by a text run.
      expect(insertCombinePart(parts, altPill, null)).toEqual({
        parts: [...parts, altPill, text('')],
        textIndex: 4,
      });
      // A caret that is not in a text run any more.
      expect(
        insertCombinePart(parts, altPill, { index: 1, start: 0, end: 0 }),
      ).toEqual({ parts: [...parts, altPill, text('')], textIndex: 4 });
      // A caret beyond the text of its run is at its end.
      expect(
        insertCombinePart([text('By')], altPill, {
          index: 0,
          start: 5,
          end: 9,
        }),
      ).toEqual({ parts: [text('By'), altPill, text('')], textIndex: 2 });
    });
  });

  describe('the pattern', () => {
    it('doubles the braces of literal text', () => {
      expect(escapeCombinePatternText('From $ {now}')).toBe('From $ {{now}}');
      expect(escapeCombinePatternText('}{1}')).toBe('}}{{1}}');
      expect(escapeCombinePatternText('No braces')).toBe('No braces');
    });

    it('splits a pattern into text and placeholder numbers', () => {
      expect(parseCombinePattern('From {1} per {10}')).toEqual([
        'From ',
        1,
        ' per ',
        10,
      ]);
      expect(parseCombinePattern('{2}{1}')).toEqual([2, 1]);
      expect(parseCombinePattern('')).toEqual([]);
      expect(parseCombinePattern('Zürich · €')).toEqual(['Zürich · €']);
    });

    it('reads doubled braces as literal braces, from left to right', () => {
      expect(parseCombinePattern('{{1}}')).toEqual(['{1}']);
      expect(parseCombinePattern('{{{1}}}')).toEqual(['{', 1, '}']);
      expect(parseCombinePattern('{1}}}')).toEqual([1, '}']);
      expect(parseCombinePattern('}}{{')).toEqual(['}{']);
    });

    it('reads back any text it escaped', () => {
      ['{', '}', '{1}', '{{1}}', '}{', 'a{b}c{{d}}', '{10}{0}{}'].forEach(
        (text) => {
          expect(parseCombinePattern(escapeCombinePatternText(text))).toEqual([
            text,
          ]);
        },
      );
    });

    it('keeps what is not a placeholder as text', () => {
      // The server rejects these: a stored pattern does not have them.
      expect(parseCombinePattern('{0} {11} {a} { 1 }')).toEqual([
        '{0} {11} {a} { 1 }',
      ]);
    });
  });

  describe('combinePartsToInputs', () => {
    it('writes text plus one pill and ignores the empty trailing run', () => {
      const parts: CombinePart[] = [
        { kind: 'text', text: 'Hello ' },
        titlePill,
        { kind: 'text', text: '' },
      ];
      const inputs = combinePartsToInputs(parts, combineSlots);
      expect(inputs).toEqual({
        pattern: textStatic('Hello {1}'),
        text_1: titleCandidate.source,
      });
      // No separator: the pattern holds the text between the parts.
      expect(inputNames(inputs)).toEqual(['pattern', 'text_1']);
    });

    it('numbers new pills in the order in which they appear', () => {
      const parts: CombinePart[] = [
        titlePill,
        { kind: 'text', text: ' and ' },
        altPill,
      ];
      const inputs = combinePartsToInputs(parts, combineSlots);
      expect(inputs).toEqual({
        pattern: textStatic('{1} and {2}'),
        text_1: titleCandidate.source,
        text_2: altCandidate.source,
      });
      expect(inputNames(inputs)).toEqual(['pattern', 'text_1', 'text_2']);
    });

    it('keeps leading and trailing text runs', () => {
      const parts: CombinePart[] = [
        { kind: 'text', text: 'A' },
        titlePill,
        { kind: 'text', text: 'B' },
      ];
      expect(combinePartsToInputs(parts, combineSlots).pattern).toEqual(
        textStatic('A{1}B'),
      );
    });

    it('doubles the braces of the text runs', () => {
      const parts: CombinePart[] = [
        { kind: 'text', text: 'Save {now} on ' },
        titlePill,
        { kind: 'text', text: ' {1}' },
      ];
      const inputs = combinePartsToInputs(parts, combineSlots);
      expect(inputs.pattern).toEqual(textStatic('Save {{now}} on {1} {{1}}'));
      // And reads them back as typed.
      expect(
        combineSourceToParts(
          { sourceType: 'adapter:combine', adapterInputs: inputs },
          combineSlots,
        ),
      ).toEqual([
        { kind: 'text', text: 'Save {now} on ' },
        { ...titlePill, slot: 1 },
        { kind: 'text', text: ' {1}' },
      ]);
    });

    it('writes a pill without any text', () => {
      const parts: CombinePart[] = [
        { kind: 'text', text: '' },
        titlePill,
        { kind: 'text', text: '' },
      ];
      expect(combinePartsToInputs(parts, combineSlots)).toEqual({
        pattern: textStatic('{1}'),
        text_1: titleCandidate.source,
      });
    });

    it('writes text without any pill as the literal of text_1', () => {
      // `text_1` is required, and a pattern needs an input to refer to. The
      // text is not a pattern there: its braces stay as they are.
      const parts: CombinePart[] = [
        { kind: 'text', text: 'All {sizes}' },
        { kind: 'text', text: '!' },
      ];
      expect(combinePartsToInputs(parts, combineSlots)).toEqual({
        pattern: textStatic('{1}'),
        text_1: textStatic('All {sizes}!'),
      });
      // Nothing at all is nothing to write.
      expect(
        combinePartsToInputs([{ kind: 'text', text: '' }], combineSlots),
      ).toEqual({});
    });

    it('stores a field that is used twice once', () => {
      const parts: CombinePart[] = [
        titlePill,
        { kind: 'text', text: ' = ' },
        titlePill,
        altPill,
      ];
      expect(combinePartsToInputs(parts, combineSlots)).toEqual({
        pattern: textStatic('{1} = {1}{2}'),
        text_1: titleCandidate.source,
        text_2: altCandidate.source,
      });
    });

    it('caps the pills at text_1…text_10', () => {
      const parts: CombinePart[] = Array.from({ length: 12 }, (_, index) =>
        fieldPill(`field_${index + 1}`),
      );
      const inputs = combinePartsToInputs(parts, combineSlots);
      expect(
        inputNames(inputs).filter((key) => key.startsWith('text_')),
      ).toHaveLength(COMBINE_MAX_PARTS);
      expect(inputs.text_10).toEqual(fieldSource('field_10'));
      expect(inputs.text_11).toBeUndefined();
      // The pattern refers to the pills that are written only.
      expect(inputs.pattern.value).toBe('{1}{2}{3}{4}{5}{6}{7}{8}{9}{10}');
    });

    it('keeps the number of a pill that was read from a stored source', () => {
      // `{3} {1}` was stored; a pill is added at the end.
      const parts: CombinePart[] = [
        { ...altPill, slot: 3 },
        { kind: 'text', text: ' ' },
        { ...titlePill, slot: 1 },
        fieldPill('field_new'),
      ];
      const inputs = combinePartsToInputs(parts, combineSlots);
      // The new pill gets the lowest free number.
      expect(inputs).toEqual({
        pattern: textStatic('{3} {1}{2}'),
        text_3: altCandidate.source,
        text_1: titleCandidate.source,
        text_2: fieldSource('field_new'),
      });
      // The inputs are written in the order in which the pills appear.
      expect(inputNames(inputs)).toEqual([
        'pattern',
        'text_3',
        'text_1',
        'text_2',
      ]);
      // Removing a pill does not renumber the others.
      expect(combinePartsToInputs(parts.slice(2), combineSlots)).toEqual({
        pattern: textStatic('{1}{2}'),
        text_1: titleCandidate.source,
        text_2: fieldSource('field_new'),
      });
    });

    it('moves the first pill to text_1 when its pill was removed', () => {
      // `{1}, {3}, {2}` was stored; the pill of the required text_1 is
      // removed. The other pill keeps its number.
      const parts: CombinePart[] = [
        { ...altPill, slot: 3 },
        { kind: 'text', text: ', ' },
        { ...fieldPill('field_other'), slot: 2 },
      ];
      expect(combinePartsToInputs(parts, combineSlots)).toEqual({
        pattern: textStatic('{1}, {2}'),
        text_1: altCandidate.source,
        text_2: fieldSource('field_other'),
      });
    });

    it('gives two stored pills that claim one number different numbers', () => {
      const parts: CombinePart[] = [
        { ...titlePill, slot: 1 },
        { ...altPill, slot: 1 },
      ];
      expect(combinePartsToInputs(parts, combineSlots)).toEqual({
        pattern: textStatic('{1}{2}'),
        text_1: titleCandidate.source,
        text_2: altCandidate.source,
      });
    });

    it('puts a pill that is never empty in text_1 for a required prop', () => {
      // The server evaluates text_1 as a required input: an optional field
      // there fails for an entity that has no value for it.
      const optionalFirst: CombinePart[] = [
        altPill,
        { kind: 'text', text: ' – ' },
        titlePill,
      ];
      const inputs = combinePartsToInputs(optionalFirst, requiredPropSlots);
      expect(inputs).toEqual({
        pattern: textStatic('{2} – {1}'),
        text_2: altCandidate.source,
        text_1: titleCandidate.source,
      });
      expect(inputNames(inputs)).toEqual(['pattern', 'text_2', 'text_1']);
      // Also when a stored source has the optional field in text_1: the two
      // pills trade their numbers.
      expect(
        combinePartsToInputs(
          [
            { ...altPill, slot: 1 },
            { kind: 'text', text: ' – ' },
            { ...titlePill, slot: 4 },
          ],
          requiredPropSlots,
        ),
      ).toEqual({
        pattern: textStatic('{4} – {1}'),
        text_4: altCandidate.source,
        text_1: titleCandidate.source,
      });
      // The value of an optional prop may be empty, so every pill is as good
      // as another: the pills keep the order in which they appear.
      expect(combinePartsToInputs(optionalFirst, combineSlots)).toEqual({
        pattern: textStatic('{1} – {2}'),
        text_1: altCandidate.source,
        text_2: titleCandidate.source,
      });
      // Optional fields only (a step that follows handles the empty value):
      // the first pill is the one of text_1.
      expect(
        combinePartsToInputs(
          [{ kind: 'text', text: 'Photo: ' }, altPill],
          requiredPropSlots,
        ),
      ).toEqual({
        pattern: textStatic('Photo: {1}'),
        text_1: altCandidate.source,
      });
    });

    it('places the previous source at its part position when chained', () => {
      const previous = { sourceType: 'adapter:equals', adapterInputs: {} };
      const parts: CombinePart[] = [
        { kind: 'text', text: 'on ' },
        { kind: 'previous' },
        { kind: 'text', text: '!' },
      ];
      expect(combinePartsToInputs(parts, combineSlots, previous)).toEqual({
        pattern: textStatic('on {1}!'),
        text_1: previous,
      });
      // The previous step always has a value: for a required prop it is the
      // pill of text_1, wherever it is placed.
      expect(
        combinePartsToInputs(
          [altPill, { kind: 'text', text: ' on ' }, { kind: 'previous' }],
          requiredPropSlots,
          previous,
        ),
      ).toEqual({
        pattern: textStatic('{2} on {1}'),
        text_2: altCandidate.source,
        text_1: previous,
      });
    });

    it('numbers the previous step before any other nested transform', () => {
      const previous = { sourceType: 'adapter:equals', adapterInputs: {} };
      // A transform in a pill that was stored outside the editor: the panel
      // keeps it as it is, with its number.
      const other = { sourceType: 'adapter:wrap', adapterInputs: {} };
      const kept: CombinePart = {
        kind: 'field',
        label: 'Field',
        source: other,
        slot: 1,
      };
      // The pill of the previous step was removed and inserted again, so it
      // has no number. The lowest free one is 2, but the nested transform
      // with the lowest number is read as the previous step: the two pills
      // trade numbers.
      const written = combinePartsToInputs(
        [kept, { kind: 'text', text: ' / ' }, { kind: 'previous' }],
        combineSlots,
        previous,
      );
      expect(written).toEqual({
        pattern: textStatic('{2} / {1}'),
        text_2: other,
        text_1: previous,
      });
      expect(
        combineChainInputName({
          sourceType: 'adapter:combine',
          adapterInputs: written,
        }),
      ).toBe('text_1');
      // Numbers that already are in that order stay.
      expect(
        combinePartsToInputs(
          [
            { ...titlePill, slot: 1 },
            { ...kept, slot: 4 },
            { kind: 'previous', slot: 2 },
          ],
          combineSlots,
          previous,
        ),
      ).toEqual({
        pattern: textStatic('{1}{4}{2}'),
        text_1: titleCandidate.source,
        text_4: other,
        text_2: previous,
      });
      // A field has no part in this: it keeps the lower number.
      expect(
        combinePartsToInputs(
          [{ ...titlePill, slot: 1 }, { kind: 'previous' }],
          combineSlots,
          previous,
        ),
      ).toEqual({
        pattern: textStatic('{1}{2}'),
        text_1: titleCandidate.source,
        text_2: previous,
      });
    });

    it('falls back to a leading previous source when no part places it', () => {
      const previous = { sourceType: 'adapter:equals', adapterInputs: {} };
      const parts: CombinePart[] = [{ kind: 'text', text: '!' }];
      expect(combinePartsToInputs(parts, combineSlots, previous)).toEqual({
        pattern: textStatic('{1}!'),
        text_1: previous,
      });
    });
  });

  describe('combineChainInputName', () => {
    it('finds the first text input holding a nested adapter source', () => {
      const source = {
        sourceType: 'adapter:combine',
        adapterInputs: {
          pattern: textStatic('{2} on {1}'),
          text_2: titleCandidate.source,
          text_1: { sourceType: 'adapter:equals', adapterInputs: {} },
        },
      };
      expect(combineChainInputName(source)).toBe('text_1');
    });

    it('finds the one with the lowest number when several hold one', () => {
      // The number decides, not the order in which the inputs are stored or
      // in which the pattern places them.
      const source = {
        sourceType: 'adapter:combine',
        adapterInputs: {
          pattern: textStatic('{4} {1} {2}'),
          text_4: { sourceType: 'adapter:equals', adapterInputs: {} },
          text_1: titleCandidate.source,
          text_2: { sourceType: 'adapter:wrap', adapterInputs: {} },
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
      expect(combineTextCandidates(requiredPropSlots)).toEqual([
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
          pattern: textStatic('Hello {1}, {{{2}}}'),
          text_1: titleCandidate.source,
          text_2: altCandidate.source,
        },
      };
      expect(combineSourceToParts(source, combineSlots)).toEqual([
        { kind: 'text', text: 'Hello ' },
        { ...titlePill, slot: 1 },
        { kind: 'text', text: ', {' },
        { ...altPill, slot: 2 },
        { kind: 'text', text: '}' },
      ]);
    });

    it('shows a field that is used twice as two pills', () => {
      const source = {
        sourceType: 'adapter:combine',
        adapterInputs: {
          pattern: textStatic('{1} = {1}'),
          text_1: titleCandidate.source,
        },
      };
      const parts = combineSourceToParts(source, combineSlots);
      expect(parts).toEqual([
        { ...titlePill, slot: 1 },
        { kind: 'text', text: ' = ' },
        { ...titlePill, slot: 1 },
      ]);
      expect(combinePartsToInputs(parts, combineSlots)).toEqual(
        source.adapterInputs,
      );
    });

    it('reads a literal in a text input as text', () => {
      // Text without any pill, as the panel writes it.
      expect(
        combineSourceToParts(
          {
            sourceType: 'adapter:combine',
            adapterInputs: {
              pattern: textStatic('{1}'),
              text_1: textStatic('All {sizes}'),
            },
          },
          combineSlots,
        ),
      ).toEqual([{ kind: 'text', text: 'All {sizes}' }]);
      // A source written outside the editor: the literal joins the text
      // around it, and writing the parts folds it into the pattern.
      const parts = combineSourceToParts(
        {
          sourceType: 'adapter:combine',
          adapterInputs: {
            pattern: textStatic('{2}: {1} now'),
            text_1: textStatic('{only}'),
            text_2: titleCandidate.source,
          },
        },
        combineSlots,
      );
      expect(parts).toEqual([
        { ...titlePill, slot: 2 },
        { kind: 'text', text: ': {only} now' },
      ]);
      expect(combinePartsToInputs(parts, combineSlots)).toEqual({
        pattern: textStatic('{1}: {{only}} now'),
        text_1: titleCandidate.source,
      });
    });

    it('shows a generic pill for a source matching no candidate', () => {
      const opaque = { sourceType: 'entity-field', expression: 'unknown' };
      const source = {
        sourceType: 'adapter:combine',
        adapterInputs: { pattern: textStatic('{1}'), text_1: opaque },
      };
      expect(combineSourceToParts(source, combineSlots)).toEqual([
        {
          kind: 'field',
          label: 'Field',
          source: opaque,
          candidateId: undefined,
          slot: 1,
        },
      ]);
    });

    it('turns the chain input into a previous part when chained', () => {
      const source = {
        sourceType: 'adapter:combine',
        adapterInputs: {
          pattern: textStatic('on {2}!'),
          text_1: titleCandidate.source,
          text_2: { sourceType: 'adapter:equals', adapterInputs: {} },
        },
      };
      // The input is the chain link: it is not shown where the pattern does
      // not place it.
      expect(combineSourceToParts(source, combineSlots, 'text_2')).toEqual([
        { kind: 'text', text: 'on ' },
        { kind: 'previous', slot: 2 },
        { kind: 'text', text: '!' },
      ]);
    });

    it('reads a source without a pattern in the order of its inputs', () => {
      const source = {
        sourceType: 'adapter:combine',
        adapterInputs: {
          text_1: textStatic('Hello '),
          text_2: titleCandidate.source,
          text_4: { sourceType: 'adapter:equals', adapterInputs: {} },
          separator: textStatic(''),
        },
      };
      // The pills carry no number: they are numbered anew when written.
      expect(combineSourceToParts(source, combineSlots, 'text_4')).toEqual([
        { kind: 'text', text: 'Hello ' },
        titlePill,
        { kind: 'previous' },
      ]);
      // The separator is text between the parts; without one it is a space.
      expect(
        combineSourceToParts(
          {
            sourceType: 'adapter:combine',
            adapterInputs: {
              text_1: titleCandidate.source,
              text_2: altCandidate.source,
            },
          },
          combineSlots,
        ),
      ).toEqual([titlePill, { kind: 'text', text: ' ' }, altPill]);
    });

    it('round-trips stored → parts → stored', () => {
      const parts: CombinePart[] = [
        { kind: 'text', text: 'Price: ' },
        titlePill,
        { kind: 'text', text: ' {now}' },
        altPill,
      ];
      const stored = combinePartsToInputs(parts, combineSlots);
      const source = { sourceType: 'adapter:combine', adapterInputs: stored };
      const reconstructed = combineSourceToParts(source, combineSlots);
      const written = combinePartsToInputs(reconstructed, combineSlots);
      expect(written).toEqual(stored);
      expect(inputNames(written)).toEqual(inputNames(stored));
    });

    it('writes a stored pattern back as it is', () => {
      // Whatever numbers a source written outside the editor uses.
      const stored = {
        pattern: textStatic('{7}: {{{3}}} {7} {1}'),
        text_7: titleCandidate.source,
        text_3: altCandidate.source,
        text_1: fieldSource('field_first'),
      };
      [stored, { ...stored, pattern: textStatic('{3}{1}{7}') }].forEach(
        (adapterInputs) => {
          const source = { sourceType: 'adapter:combine', adapterInputs };
          expect(
            combinePartsToInputs(
              combineSourceToParts(source, combineSlots),
              combineSlots,
            ),
          ).toEqual(adapterInputs);
        },
      );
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
      const step = createStep({
        ...combineSuggestion,
        adapter: { id: 'combine', inputs: requiredPropSlots },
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
      // A stored source matching no candidate is not known to be one that
      // can be empty.
      step.parts = [{ kind: 'field', label: 'Field', source: altPill.source }];
      expect(isStepComplete(step, 0)).toBe(true);
      // A later chain step holds the previous step's output.
      step.parts = [altPill, { kind: 'previous' }];
      expect(isStepComplete(step, 1)).toBe(true);
      // The value of an optional prop may be empty.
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

    it('counts the inputs that the parts are written to', () => {
      expect(combineInputCount([{ kind: 'text', text: '' }])).toBe(0);
      // Text without any pill is the literal of text_1.
      expect(combineInputCount([{ kind: 'text', text: 'Hi' }])).toBe(1);
      // Text next to pills is stored in the pattern.
      expect(
        combineInputCount([
          { kind: 'text', text: 'By ' },
          titlePill,
          { kind: 'text', text: ', ' },
          altPill,
          { kind: 'previous' },
        ]),
      ).toBe(3);
      // A field that is used twice is stored once.
      expect(combineInputCount([titlePill, altPill, titlePill])).toBe(2);
    });

    it('is incomplete beyond the 10 available slots', () => {
      const step = createStep(combineSuggestion);
      const tenPills = Array.from({ length: 10 }, (_, index) =>
        fieldPill(`field_${index + 1}`),
      );
      // Ten different pills fill every slot. Text runs do not count: they
      // are stored in the pattern.
      step.parts = [
        { kind: 'text', text: 'Re: ' },
        ...tenPills.flatMap((pill): CombinePart[] => [
          pill,
          { kind: 'text', text: ', ' },
        ]),
      ];
      expect(isStepComplete(step, 0)).toBe(true);
      // Nor does a pill that repeats another one.
      step.parts = [...step.parts, tenPills[0]];
      expect(isStepComplete(step, 0)).toBe(true);
      // An 11th pill would be dropped silently when serialized.
      step.parts = [...tenPills, titlePill];
      expect(isStepComplete(step, 0)).toBe(false);
      // In a later chain step the dropped pill could be the chain link.
      step.parts = [...tenPills, { kind: 'previous' }];
      expect(isStepComplete(step, 1)).toBe(false);
    });

    it('serializes a configured combine step through stepsToSource', () => {
      const step = createStep(combineSuggestion);
      step.parts = [{ kind: 'text', text: 'Hello ' }, titlePill];
      expect(stepsToSource([step])).toEqual({
        sourceType: 'adapter:combine',
        adapterInputs: {
          pattern: textStatic('Hello {1}'),
          text_1: titleCandidate.source,
        },
      });
    });

    it('round-trips a chain with a positioned previous pill', () => {
      const combine = createStep(combineSuggestion);
      combine.parts = [
        { kind: 'text', text: 'on ' },
        { kind: 'previous' },
        { kind: 'text', text: '!' },
        titlePill,
      ];
      const source = stepsToSource([buildEqualsStep(), combine]);
      expect(source?.adapterInputs).toEqual({
        pattern: textStatic('on {1}!{2}'),
        text_1: serializedEquals,
        text_2: titleCandidate.source,
      });
      const steps = sourceToSteps(source, allSuggestions);
      expect(steps).toHaveLength(2);
      expect(steps?.[1].parts).toEqual([
        { kind: 'text', text: 'on ' },
        { kind: 'previous', slot: 1 },
        { kind: 'text', text: '!' },
        { ...titlePill, slot: 2 },
      ]);
      expect(stepsToSource(steps!)).toEqual(source);
    });
  });
});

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
        id: 'if_set',
        label: 'If set',
        adapter: {
          id: 'if_set',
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
    return suggestions;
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
    is_set: [text, 'if_set', {}],
    is_not_set: [text, 'if_set', { negate: literal(booleanStatic, true) }],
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
    expect(ifSet.adapter.id).toBe('if_set');
    expect(ifSet.bindings.then).toMatchObject({ value: false });
  });

  it('keeps If set for a boolean prop that holds it', () => {
    const source = {
      sourceType: 'adapter:if_set',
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
    expect(notSet.adapter.id).toBe('if_set');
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
        sourceType: 'adapter:if_set',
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
        sourceType: 'adapter:if_set',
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
    expect(step.adapter.id).toBe('if_set');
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
    const step = pickConditionField(
      createConditionStep(twins)!,
      0,
      createdAsDate,
      twins,
    );
    expect(step.bindings.value.candidateId).toBe(createdAsDate.id);
    expect(conditionOperatorChoices(step, 0, twins)).toEqual([
      'is_set',
      'is_not_set',
      'is_past',
      'is_future',
      'within_next',
      'within_last',
    ]);
    // Each transform tests the field in the shape that it takes.
    const past = convertConditionStep(step, 0, 'is_past', twins)!;
    expect(past.bindings.date.candidateId).toBe(created.id);
    const set = convertConditionStep(past, 0, 'is_set', twins)!;
    expect(set.bindings.value.candidateId).toBe(createdAsDate.id);
    // Picked in the other shape, it is the same field.
    expect(
      pickConditionField(past, 0, createdAsDate, twins).bindings.date
        .candidateId,
    ).toBe(created.id);
  });

  it('tests the previous step by the shape of the prop', () => {
    const steps = sourceToSteps(
      {
        sourceType: 'adapter:if_set',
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
    expect(items[1].create().adapter.id).toBe('if_set');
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
    expect(conditionOperatorLabel('within_next')).toBe(
      'is within the next … days',
    );
    expect(stepDisplayLabel(createStep(wrapSuggestion), 0, undefined)).toBe(
      'Wrap',
    );
  });

  it('says what a condition is in one line', () => {
    const summary = (step: AdapterStep, context: ConditionContext = textProp) =>
      inlineSettingsSummary(step, context.propSchema);
    // For a boolean prop the operator says it all.
    const isSet = conditionOn(text, booleanProp);
    expect(isSet.adapter.id).toBe('is_set');
    expect(summary(isSet, booleanProp)).toBe('is set');
    const isOn = convertConditionStep(
      conditionOn(checkbox, booleanProp),
      0,
      'is_on',
      booleanProp,
    )!;
    expect(summary(isOn, booleanProp)).toBe('is on');
    // What a text is compared with is quoted, and the branches follow.
    const startsWith = convertConditionStep(
      conditionOn(text),
      0,
      'starts_with',
      textProp,
    )!;
    startsWith.bindings.needle = {
      mode: 'literal',
      enabled: true,
      value: 'Remote',
    };
    startsWith.bindings.then = { mode: 'literal', enabled: true, value: 'Yes' };
    expect(summary(startsWith)).toBe('starts with “Remote”, then “Yes”');
    // An option of a list field is named by its label.
    const equals = convertConditionStep(
      conditionOn(list),
      0,
      'equals',
      textProp,
    )!;
    equals.bindings.comparison = {
      mode: 'literal',
      enabled: true,
      value: 'opinion',
    };
    expect(summary(equals)).toBe('equals Opinion');
    // The days of a date condition take the place of the ellipsis.
    const within = convertConditionStep(
      conditionOn(deadline),
      0,
      'within_next',
      textProp,
    )!;
    within.bindings.days = { mode: 'literal', enabled: true, value: 30 };
    within.bindings.then = { mode: 'literal', enabled: true, value: 'Soon' };
    within.bindings.else = { mode: 'literal', enabled: true, value: 'Later' };
    expect(summary(within)).toBe(
      'is within the next 30 days, then “Soon”, else “Later”',
    );
    // A branch that holds a field is named by the field.
    within.bindings.else = {
      mode: 'field',
      enabled: true,
      candidateId: text.id,
      source: text.source,
    };
    expect(summary(within)).toBe(
      'is within the next 30 days, then “Soon”, else Sponsor',
    );
  });
});

describe('settings under the prop', () => {
  it('shows a single transform that is written back as it is stored', () => {
    const step = inlineTransformStep(serializedEquals, allSuggestions);
    expect(step?.adapter.id).toBe('equals');
    expect(stepsToSource([step!])).toEqual(serializedEquals);
    // The order of the keys does not matter.
    const reordered = {
      adapterInputs: Object.fromEntries(
        Object.entries(serializedEquals.adapterInputs).reverse(),
      ),
      sourceType: serializedEquals.sourceType,
    };
    expect(inlineTransformStep(reordered, allSuggestions)).not.toBeNull();
  });

  it('leaves everything else to the transform panel', () => {
    // No transform.
    expect(
      inlineTransformStep(titleCandidate.source, allSuggestions),
    ).toBeNull();
    expect(inlineTransformStep(undefined, allSuggestions)).toBeNull();
    // A transform that no suggestion describes.
    expect(
      inlineTransformStep(
        { ...serializedEquals, sourceType: 'adapter:unknown' },
        allSuggestions,
      ),
    ).toBeNull();
    // A chain of two steps.
    const wrap = createStep(wrapSuggestion);
    wrap.bindings.prefix = { mode: 'literal', enabled: true, value: '€' };
    const chain = stepsToSource([buildEqualsStep(), wrap]);
    expect(sourceToSteps(chain, allSuggestions)).toHaveLength(2);
    expect(inlineTransformStep(chain, allSuggestions)).toBeNull();
    // A Compose text.
    const combine = stepsToSource([
      withCombineParts(createStep(combineSuggestion), [
        { kind: 'text', text: 'By ' },
        {
          kind: 'field',
          label: 'Title',
          source: titleCandidate.source,
          candidateId: titleCandidate.id,
        },
      ]),
    ]);
    expect(sourceToSteps(combine, allSuggestions)).toHaveLength(1);
    expect(inlineTransformStep(combine, allSuggestions)).toBeNull();
    // A step that holds a transform as a stored value.
    const holdingTransform = {
      ...serializedEquals,
      adapterInputs: {
        ...serializedEquals.adapterInputs,
        else: { sourceType: 'adapter:unknown', adapterInputs: {} },
      },
    };
    expect(sourceToSteps(holdingTransform, allSuggestions)).toHaveLength(1);
    expect(inlineTransformStep(holdingTransform, allSuggestions)).toBeNull();
    // A stored value that would be written otherwise: an input that the
    // transform does not have is dropped.
    const extraInput = {
      ...serializedEquals,
      adapterInputs: {
        ...serializedEquals.adapterInputs,
        extra: { ...stringStatic, value: 'x' },
      },
    };
    expect(sourceToSteps(extraInput, allSuggestions)).toHaveLength(1);
    expect(inlineTransformStep(extraInput, allSuggestions)).toBeNull();
  });

  it('compares sources whatever the order of their keys', () => {
    expect(
      sameSource({ a: 1, b: { c: 2, d: 3 } }, { b: { d: 3, c: 2 }, a: 1 }),
    ).toBe(true);
    expect(sameSource({ a: 1 }, { a: 2 })).toBe(false);
    expect(sameSource(null, undefined)).toBe(true);
    expect(sameSource([1, 2], [2, 1])).toBe(false);
  });

  it('leaves out the field that the badge names', () => {
    expect(inlineFieldInputName(buildEqualsStep())).toBe('value');
    const literalValue = buildEqualsStep();
    literalValue.bindings.value = {
      mode: 'literal',
      enabled: true,
      value: 'x',
    };
    expect(inlineFieldInputName(literalValue)).toBeNull();
    expect(inlineFieldInputName(createStep(equalsSuggestion))).toBeNull();
  });

  it('says what a mapping is in one line', () => {
    const step = buildMappingStep([
      { slot: 1, key: 'news', value: 'News desk' },
      { slot: 3, key: 'opinion', value: '' },
      // A row without a case is not stored.
      { slot: 2, key: '', value: 'Lost' },
    ]);
    expect(inlineSettingsSummary(step, { type: 'string' })).toBe(
      '“news” → “News desk”, “opinion” → “”',
    );
    step.bindings.default = { mode: 'literal', enabled: true, value: 'Other' };
    expect(inlineSettingsSummary(step, { type: 'string' })).toBe(
      '“news” → “News desk”, “opinion” → “”, otherwise “Other”',
    );
    // The cases of a list field by their labels, allowed values humanized.
    const enumMapping: AdapterSuggestion = {
      ...mappingSuggestion,
      adapter: {
        ...mappingSuggestion.adapter,
        inputs: makeMappingSlots({
          schema: { type: 'string', enum: ['neutral', 'accent_color'] },
        }),
      },
    };
    const listCase = buildMappingStep(
      [{ slot: 1, key: 'sold_out', value: 'accent_color' }],
      enumMapping,
    );
    listCase.adapter.inputs[0] = {
      ...listCase.adapter.inputs[0],
      candidates: [availabilityKeyCandidate],
    };
    listCase.bindings.value = {
      mode: 'field',
      enabled: true,
      candidateId: availabilityKeyCandidate.id,
      source: availabilityKeyCandidate.source,
    };
    listCase.bindings.default = {
      mode: 'literal',
      enabled: true,
      value: 'neutral',
    };
    expect(inlineSettingsSummary(listCase, undefined)).toBe(
      'Sold out → Accent color, otherwise Neutral',
    );
  });

  it('names every other stored setting', () => {
    const fallback = createStepWithPrimaryField(
      fallbackSuggestion,
      titleCandidate,
    );
    expect(inlineSettingsSummary(fallback, undefined)).toBe('Default settings');
    fallback.bindings.default = {
      mode: 'literal',
      enabled: true,
      value: 'Untitled',
    };
    expect(inlineSettingsSummary(fallback, undefined)).toBe(
      'Default: “Untitled”',
    );
    const wrap = createStepWithPrimaryField(wrapSuggestion, titleCandidate);
    wrap.bindings.prefix = { mode: 'literal', enabled: true, value: '€' };
    wrap.bindings.suffix = {
      mode: 'field',
      enabled: true,
      candidateId: altCandidate.id,
      source: altCandidate.source,
    };
    expect(inlineSettingsSummary(wrap, undefined)).toBe(
      `Prefix: “€”, Suffix: ${candidateShortLabel(altCandidate.label)}`,
    );
    // A date format is named by the words of its ID.
    const formatDate = createStepWithPrimaryField(
      {
        id: 'suggestion-format-date',
        label: 'Date conversion',
        adapter: {
          id: 'format_date',
          inputs: [
            makeSlot('date', true, { schema: { type: 'string' } }),
            makeSlot('format', true, {
              schema: { type: 'string' },
              candidates: [],
            }),
          ],
        },
      },
      titleCandidate,
    );
    formatDate.bindings.format.value = 'story_date';
    expect(inlineSettingsSummary(formatDate, undefined)).toBe(
      'Format: Story date',
    );
  });
});

describe('field tokens in a text prop', () => {
  const text = (value: string): CombinePart => ({ kind: 'text', text: value });
  const titlePill = (slot?: number): CombinePart =>
    slot === undefined
      ? {
          kind: 'field',
          label: 'Title',
          source: titleCandidate.source,
          candidateId: titleCandidate.id,
        }
      : {
          kind: 'field',
          label: 'Title',
          source: titleCandidate.source,
          candidateId: titleCandidate.id,
          slot,
        };
  // The step "Wrap" as a transform pill holds it.
  const wrapStep = (prefix: string): AdapterStep => {
    const step = createStepWithPrimaryField(wrapSuggestion, titleCandidate);
    step.bindings.prefix = { mode: 'literal', enabled: true, value: prefix };
    return step;
  };
  const wrapped = (prefix: string) => ({
    sourceType: 'adapter:wrap',
    adapterInputs: {
      value: titleCandidate.source,
      prefix: { ...stringStatic, value: prefix },
    },
  });
  const pill = (step: AdapterStep, slot?: number): CombinePart =>
    slot === undefined
      ? { kind: 'transform', step }
      : { kind: 'transform', step, slot };
  const textStep = (parts: CombinePart[]): AdapterStep => ({
    ...createStep(combineSuggestion),
    parts,
  });
  const combineSource = (adapterInputs: Record<string, unknown>) => ({
    sourceType: 'adapter:combine',
    adapterInputs,
  });
  const pattern = (value: string) => ({ ...stringStatic, value });
  const suggestions = [...allSuggestions, fallbackSuggestion];

  it('inserts a token at the caret of a plain text', () => {
    const token = titlePill();
    expect(
      textWithToken(combineSuggestion, 'Paid for by ', null, token).parts,
    ).toEqual([text('Paid for by '), token]);
    expect(
      textWithToken(combineSuggestion, 'By  today', { start: 3, end: 3 }, token)
        .parts,
    ).toEqual([text('By '), token, text(' today')]);
    // A selection is replaced, and no empty text is kept.
    expect(
      textWithToken(combineSuggestion, 'By NAME', { start: 3, end: 7 }, token)
        .parts,
    ).toEqual([text('By '), token]);
    expect(
      textWithToken(combineSuggestion, '', { start: 0, end: 0 }, token).parts,
    ).toEqual([token]);
    // A caret beyond the text is at its end.
    expect(
      textWithToken(combineSuggestion, 'By ', { start: 9, end: 9 }, token)
        .parts,
    ).toEqual([text('By '), token]);
    const step = textWithToken(combineSuggestion, 'Paid for by ', null, token);
    expect(step.adapter.id).toBe('combine');
    expect(stepsToSource(textTokensToSteps(step))).toEqual(
      combineSource({
        pattern: pattern('Paid for by {1}'),
        text_1: titleCandidate.source,
      }),
    );
  });

  it('is a plain text without tokens', () => {
    expect(textTokensPlainText(textStep([text('By '), text('me')]))).toBe(
      'By me',
    );
    expect(textTokensPlainText(textStep([]))).toBe('');
    expect(textTokensPlainText(textStep([text('By '), titlePill()]))).toBe(
      null,
    );
    expect(
      textTokensPlainText(textStep([text('By '), pill(wrapStep('a'))])),
    ).toBe(null);
  });

  it('stores a transform pill as the step before the Compose text', () => {
    // Without a transform pill the text step is the only step.
    const fields = textStep([text('By '), titlePill()]);
    expect(textTokensToSteps(fields)).toEqual([fields]);
    expect(textTokenAnchorIndex(fields.parts!)).toBe(-1);

    // New pills: the first one is the previous step.
    const built = textStep([
      text('From '),
      pill(wrapStep('a')),
      text(' to '),
      pill(wrapStep('b')),
    ]);
    expect(textTokenAnchorIndex(built.parts!)).toBe(1);
    const steps = textTokensToSteps(built);
    expect(steps.map((step) => step.adapter.id)).toEqual(['wrap', 'combine']);
    expect(steps[0]).toEqual(wrapStep('a'));
    expect(steps[1].parts).toEqual([
      text('From '),
      { kind: 'previous' },
      text(' to '),
      pill(wrapStep('b')),
    ]);
    expect(isChainComplete(steps)).toBe(true);
    const stored = combineSource({
      pattern: pattern('From {1} to {2}'),
      text_1: wrapped('a'),
      text_2: wrapped('b'),
    });
    expect(JSON.stringify(stepsToSource(steps))).toBe(JSON.stringify(stored));

    // It opens as it was built, the pills with their numbers. The pill with
    // the lowest number is the previous step, wherever it is in the text.
    const read = textTokenStep(stored, suggestions)!;
    expect(read.parts).toEqual([
      text('From '),
      pill(wrapStep('a'), 1),
      text(' to '),
      pill(wrapStep('b'), 2),
    ]);
    const swapped = textStep([
      pill(wrapStep('b'), 2),
      text(' to '),
      pill(wrapStep('a'), 1),
    ]);
    expect(textTokenAnchorIndex(swapped.parts!)).toBe(2);
    expect(stepsToSource(textTokensToSteps(swapped))).toEqual(
      combineSource({
        pattern: pattern('{2} to {1}'),
        text_2: wrapped('b'),
        text_1: wrapped('a'),
      }),
    );
    // A new pill before a numbered one: the numbered one stays the previous
    // step, and the new one gets a higher number.
    const added = textStep([pill(wrapStep('c')), text(' · '), ...read.parts!]);
    expect(textTokenAnchorIndex(added.parts!)).toBe(3);
    expect(stepsToSource(textTokensToSteps(added))).toEqual(
      combineSource({
        pattern: pattern('{3} · From {1} to {2}'),
        text_3: wrapped('c'),
        text_1: wrapped('a'),
        text_2: wrapped('b'),
      }),
    );
  });

  it('opens a Compose text that it writes back as it is stored', () => {
    // Fields and text.
    const byline = combineSource({
      pattern: pattern('Paid for by {1}'),
      text_1: titleCandidate.source,
    });
    const step = textTokenStep(byline, suggestions)!;
    expect(step.parts).toEqual([text('Paid for by '), titlePill(1)]);
    expect(step.previousSlot).toBeUndefined();
    expect(stepsToSource(textTokensToSteps(step))).toEqual(byline);
    // Text without a field, as the panel stores it.
    const plain = combineSource({
      pattern: pattern('{1}'),
      text_1: { ...stringStatic, value: 'Staff' },
    });
    const plainStep = textTokenStep(plain, suggestions)!;
    expect(plainStep.parts).toEqual([text('Staff')]);
    expect(textTokensPlainText(plainStep)).toBe('Staff');
    expect(stepsToSource(textTokensToSteps(plainStep))).toEqual(plain);
    // A transform before the Compose text is its pill.
    const chain = combineSource({
      pattern: pattern('Posted {1}'),
      text_1: wrapped('a'),
    });
    expect(textTokenStep(chain, suggestions)!.parts).toEqual([
      text('Posted '),
      pill(wrapStep('a'), 1),
    ]);
  });

  it('leaves every other stored value to the panel', () => {
    // Not a Compose text.
    expect(textTokenStep(serializedEquals, suggestions)).toBeNull();
    expect(textTokenStep(titleCandidate.source, suggestions)).toBeNull();
    expect(textTokenStep(undefined, suggestions)).toBeNull();
    // A Compose text after a chain of two steps.
    const wrapOfWrap = {
      sourceType: 'adapter:wrap',
      adapterInputs: { value: wrapped('a') },
    };
    const long = combineSource({
      pattern: pattern('Posted {1}'),
      text_1: wrapOfWrap,
    });
    expect(sourceToSteps(long, suggestions)).toHaveLength(3);
    expect(textTokenStep(long, suggestions)).toBeNull();
    // A Compose text after a transform that the panel cannot show: it is
    // kept as it is stored, as a pill named "Field".
    const unknown = { sourceType: 'adapter:unknown', adapterInputs: {} };
    expect(
      textTokenStep(
        combineSource({ pattern: pattern('Posted {1}'), text_1: unknown }),
        suggestions,
      ),
    ).toBeNull();
    // The step before holds a transform itself.
    const holding = combineSource({
      pattern: pattern('Posted {1}'),
      text_1: {
        sourceType: 'adapter:wrap',
        adapterInputs: {
          value: titleCandidate.source,
          suffix: unknown,
        },
      },
    });
    expect(sourceToSteps(holding, suggestions)).toHaveLength(2);
    expect(textTokenStep(holding, suggestions)).toBeNull();
    // A Compose text that the editor would write otherwise: without a
    // pattern, with its separator.
    const separated = combineSource({
      text_1: titleCandidate.source,
      separator: { ...stringStatic, value: ' · ' },
      text_2: altCandidate.source,
    });
    expect(sourceToSteps(separated, suggestions)).toHaveLength(1);
    expect(textTokenStep(separated, suggestions)).toBeNull();
    // A separator from a field: the pill editor cannot show it.
    expect(
      textTokenStep(
        combineSource({
          text_1: titleCandidate.source,
          separator: altCandidate.source,
        }),
        suggestions,
      ),
    ).toBeNull();
  });

  it('needs a value from the pill that is stored as the previous step, for a required prop', () => {
    // `text_1` only offers fields that are never empty: the prop is
    // required.
    const requiredCombine: AdapterSuggestion = {
      ...combineSuggestion,
      adapter: {
        ...combineSuggestion.adapter,
        inputs: combineSuggestion.adapter.inputs.map((slot) =>
          slot.name === 'text_1'
            ? { ...slot, requiredCandidatesOnly: true }
            : slot,
        ),
      },
    };
    const parts = [pill(wrapStep('a')), text(' · '), pill(wrapStep('b'))];
    const required = { ...createStep(requiredCombine), parts };
    expect(textTokenMustHaveValue(required, 0)).toBe(true);
    expect(textTokenMustHaveValue(required, 2)).toBe(false);
    expect(textTokenMustHaveValue(textStep(parts), 0)).toBe(false);
    // A text of optional fields only is not complete for a required prop.
    const optional = textWithToken(requiredCombine, 'Photo: ', null, {
      kind: 'field',
      label: 'Alternative text',
      source: altCandidate.source,
      candidateId: altCandidate.id,
    });
    expect(isChainComplete(textTokensToSteps(optional))).toBe(false);
    expect(
      isChainComplete(
        textTokensToSteps(
          textWithToken(requiredCombine, 'By ', null, titlePill()),
        ),
      ),
    ).toBe(true);
  });
});
