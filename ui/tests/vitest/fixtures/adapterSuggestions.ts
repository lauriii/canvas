// Adapter suggestions, candidates and steps that the unit tests of the
// transform editor's logic share (ui/tests/vitest/unit/adapters/).
// @see ui/src/components/form/components/drupal/adapterSource.ts

import { withCatalog } from '@tests/vitest/fixtures/adapterCatalog';
import {
  booleanStatic,
  integerStatic,
  stringStatic,
} from '@tests/vitest/fixtures/propSources';

import { createStep } from '@/components/form/components/drupal/adapterSource';

import type {
  AdapterInputSlot,
  AdapterStep,
  AdapterSuggestion,
  MappingRow,
} from '@/components/form/components/drupal/adapterSource';

export const linkStatic = {
  sourceType: 'static:field_item:link',
  expression: 'ℹ︎link␟url',
  value: null,
  sourceTypeSettings: { instance: { title: 0, link_type: 17 } },
};

export const storedLink = (uri: string) => ({
  ...linkStatic,
  value: { uri, options: [] },
});

// The literal template of an HTML prop, stored as `{value: "…", format: "…"}`.
export const htmlStatic = {
  sourceType: 'static:field_item:text_long',
  expression: 'ℹ︎text_long␟processed',
  value: null,
  sourceTypeSettings: { instance: { allowed_formats: ['canvas_html_block'] } },
};

// The server says what the value of a candidate is like: the title is a text
// that is never empty, the alternative text can be empty.
export const titleCandidate = {
  id: 'candidate-title',
  label: 'Title',
  source: {
    sourceType: 'entity-field',
    expression: 'ℹ︎␜entity:node:article␝title␞␟value',
  },
  schema: { type: 'string' },
  required: true,
};

export const altCandidate = {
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
export const promotedCandidate = {
  id: 'candidate-promoted',
  label: 'Promoted',
  source: {
    sourceType: 'entity-field',
    expression: 'ℹ︎␜entity:node:article␝promote␞␟value',
  },
  schema: { type: 'boolean' },
  required: false,
};

export const availabilitySource = (property: string) => ({
  sourceType: 'entity-field',
  expression: `ℹ︎␜entity:node:article␝field_availability␞␟${property}`,
});

export const availabilityLabelCandidate = {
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

export const availabilityKeyCandidate = {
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
export const sizeCandidate = {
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
export const comparableCandidates = [
  titleCandidate,
  altCandidate,
  promotedCandidate,
  availabilityLabelCandidate,
  availabilityKeyCandidate,
  sizeCandidate,
];

export const makeSlot = (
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

export const equalsSuggestion: AdapterSuggestion = withCatalog({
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
});

export const wrapSuggestion: AdapterSuggestion = withCatalog({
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
});

// The slots of a mapping: `value`, the case/output pairs in declaration
// order (the suggester declares 20 of them), and `default`. A case is a
// setting, so it has no field candidates; nor has an output, which mirrors
// the target prop shape like `default` does.
export const makeMappingSlots = (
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
export const mappingSuggestion: AdapterSuggestion = withCatalog({
  id: 'suggestion-mapping',
  label: 'Mapping',
  adapter: {
    id: 'mapping',
    inputs: makeMappingSlots({ schema: { type: 'string' } }),
  },
});

// A mapping for an integer prop: the output slots type the outputs.
export const integerMappingSuggestion: AdapterSuggestion = withCatalog({
  id: 'suggestion-mapping',
  label: 'Mapping',
  adapter: {
    id: 'mapping',
    inputs: makeMappingSlots({
      schema: { type: 'integer' },
      static: integerStatic,
    }),
  },
});

// A mapping for a URL prop: the server stores its outputs as link values.
export const linkSchema = { type: 'string', format: 'uri-reference' };

export const linkMappingSuggestion: AdapterSuggestion = withCatalog({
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
});

// A mapping step with its value bound to the Title field.
export const buildMappingStep = (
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

export const combineSuggestion: AdapterSuggestion = withCatalog({
  id: 'suggestion-combine',
  label: 'Combine',
  adapter: {
    id: 'combine',
    // The server declares ten text inputs: a combined value holds at most
    // ten pills (see combineMaxParts).
    inputs: [
      makeSlot('text_1', true),
      makeSlot('text_2', true),
      ...Array.from({ length: 8 }, (_, index) =>
        makeSlot(`text_${index + 3}`, false),
      ),
      makeSlot('separator', false, { candidates: [] }),
      makeSlot('pattern', false, { candidates: [] }),
    ],
  },
});

// A bridging adapter: `value` (required, the primary input) plus a required
// `default` that the user must still fill after picking a field.
export const fallbackSuggestion: AdapterSuggestion = withCatalog({
  id: 'suggestion-fallback',
  label: 'Fallback',
  adapter: {
    id: 'fallback',
    inputs: [
      makeSlot('value', true, { mirrorsOutput: true }),
      makeSlot('default', true, { mirrorsOutput: true }),
    ],
  },
});

export const allSuggestions = [
  equalsSuggestion,
  wrapSuggestion,
  mappingSuggestion,
  combineSuggestion,
];

// Builds the configured "Equals" step used across several tests: value bound
// to the Title field, comparison and then bound to literals.
export const buildEqualsStep = () => {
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

export const serializedEquals = {
  sourceType: 'adapter:equals',
  adapterInputs: {
    value: titleCandidate.source,
    comparison: { ...stringStatic, value: '0' },
    then: { ...stringStatic, value: 'Free' },
  },
};
