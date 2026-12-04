import { describe, expect, it } from 'vitest';
import { adapterCatalog } from '@tests/vitest/fixtures/adapterCatalog';
import {
  altCandidate,
  linkSchema,
  linkStatic,
  makeSlot,
  storedLink,
  titleCandidate,
} from '@tests/vitest/fixtures/adapterSuggestions';
import {
  booleanStatic,
  stringStatic,
} from '@tests/vitest/fixtures/propSources';

import {
  buildCandidateTree,
  candidateShortLabel,
  combineTextCandidates,
  createStep,
  expandPropSuggestions,
  humanizeEnumValue,
  humanizeInputName,
  offeredCandidates,
  sourceToSteps,
  stepsToSource,
  supportsLiteralBinding,
} from '@/components/form/components/drupal/adapterSource';

import type {
  AdapterInputSlot,
  AdapterSuggestion,
  PooledAdapterInputSlot,
  PropSourceSuggestions,
  SlotCandidate,
} from '@/components/form/components/drupal/adapterSource';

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

  it('adds what the catalog declares about each adapter and its inputs', () => {
    const [, , equals] = expandPropSuggestions(
      { ...pooled, adapters: adapterCatalog },
      'heading',
    );
    const { adapter } = equals as AdapterSuggestion;
    // The condition row shows Equals with its declared operators.
    expect(adapter.condition?.operand).toBe('comparison');
    expect(Object.keys(adapter.condition?.operators ?? {})).toEqual([
      'is_on',
      'is_off',
      'equals',
      'not_equals',
    ]);
    expect(adapter.fieldConversion?.forProp).toBe('boolean');
    // Each slot has its label, and the default the adapter uses.
    expect(adapter.inputs.map((slot) => slot.label)).toEqual([
      'Value',
      'Comparison',
      'Then',
      'Negate',
    ]);
    expect(adapter.inputs[3].default).toBe(false);
    // What the server says about the slot for the prop is kept.
    expect(adapter.inputs[2].candidates).toEqual([expandedTitle]);
    // An adapter that the catalog does not describe keeps its slots.
    const [, , unknown] = expandPropSuggestions(
      { ...pooled, adapters: {} },
      'heading',
    );
    expect(unknown).toEqual(expandPropSuggestions(pooled, 'heading')[2]);
    expect(unknown.adapter?.inputs[0].label).toBeUndefined();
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
        // The catalog says that the pairs are edited as rows.
        adapters: adapterCatalog,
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
    // A repeated slot differs from the described one in its name only, and
    // the catalog describes each by its name.
    expect(slots[39]).toEqual(
      makeSlot('case_20', false, { candidates: [], label: 'Case 20' }),
    );
    expect(slots[40]).toEqual(
      makeSlot('output_20', false, {
        candidates: [],
        mirrorsOutput: true,
        label: 'Output 20',
        branch: true,
      }),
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
