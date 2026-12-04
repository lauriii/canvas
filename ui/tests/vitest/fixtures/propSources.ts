// Prop sources and prop source suggestions for the tests of the transforms
// ("prop adapters") of the component instance form: the unit tests of
// adapterSource.ts and the component tests of the prop linker, the badge of a
// linked prop, the input with field tokens and the transform panel.
// @see ui/src/components/form/components/drupal/adapterSource.ts

import { adapterCatalog } from '@tests/vitest/fixtures/adapterCatalog';

import type {
  LinkedSourceDescription,
  PooledAdapterInputSlot,
  PooledPropSuggestion,
  PropSourceSuggestions,
  StaticSlotTemplate,
} from '@/components/form/components/drupal/adapterSource';
import type {
  EvaluatedComponentModel,
  PropSource,
  RegionNode,
} from '@/features/layout/layoutModelSlice';

// The literal templates of the slots of a transform: a literal is stored as a
// clone of the template with its value.
export const stringStatic = {
  sourceType: 'static:field_item:string',
  expression: 'ℹ︎string␟value',
  value: null,
};

export const integerStatic = {
  sourceType: 'static:field_item:integer',
  expression: 'ℹ︎integer␟value',
  value: null,
};

export const booleanStatic = {
  sourceType: 'static:field_item:boolean',
  expression: 'ℹ︎boolean␟value',
  value: null,
};

export const datetimeStatic = {
  sourceType: 'static:field_item:datetime',
  expression: 'ℹ︎datetime␟value',
  value: null,
};

// A literal of a template.
export const literal = (template: StaticSlotTemplate, value: unknown) => ({
  ...template,
  value,
});

// The suggestions of the props of a "notice" component in a content template
// of the "story" content type, as the server sends them with the component
// instance form: pooled, each field candidate, candidate set and literal
// template once.
// @see \Drupal\canvas\ShapeMatcher\PropSourceSuggester::structureSuggestionsForHierarchicalResponse()

// The source of a field of a story.
export const storyField = (
  fieldName: string,
  property: string = 'value',
): PropSource => ({
  sourceType: 'entity-field',
  expression: `ℹ︎␜entity:node:story␝${fieldName}␞␟${property}`,
});

// The field candidates, by ID. A text that is never empty, texts that can be
// empty, a date that can be empty, a timestamp, two checkboxes and a number.
export const storyCandidates = {
  title: {
    label: 'Title',
    source: storyField('title'),
    schema: { type: 'string' },
    required: true,
  },
  kicker: {
    label: 'Kicker',
    source: storyField('field_story_kicker'),
    schema: { type: 'string' },
    required: false,
  },
  sponsor: {
    label: 'Sponsor',
    source: storyField('field_story_sponsor'),
    schema: { type: 'string' },
    required: false,
  },
  updated: {
    label: 'Updated',
    source: storyField('field_story_updated'),
    schema: { type: 'string', format: 'date-time' },
    required: false,
  },
  created: {
    label: 'Authored on',
    source: storyField('created'),
    schema: { type: 'integer' },
    required: true,
  },
  breaking: {
    label: 'Breaking news',
    source: storyField('field_story_breaking'),
    schema: { type: 'boolean' },
    required: false,
  },
  published: {
    label: 'Published',
    source: storyField('status'),
    schema: { type: 'boolean' },
    required: false,
  },
  comment_count: {
    label: 'Comment count',
    source: storyField('field_story_comment_count'),
    schema: { type: 'integer' },
    required: true,
  },
} satisfies PropSourceSuggestions['candidates'];

type StoryCandidateId = keyof typeof storyCandidates;

const slot = (
  name: string,
  required: boolean,
  candidates: string | null,
  staticId: string | null,
  overrides: Partial<PooledAdapterInputSlot> = {},
): PooledAdapterInputSlot => ({
  name,
  required,
  mirrorsOutput: false,
  schema: null,
  candidates,
  static: staticId,
  ...overrides,
});

// A field suggestion: a field that fits the prop as it is.
const fieldSuggestion = (id: StoryCandidateId): PooledPropSuggestion => ({
  id,
  label: storyCandidates[id].label,
  source: storyCandidates[id].source,
});

// The suggestions of a boolean prop: the checkboxes, "Fallback", whose
// inputs have the shape of the prop, "Is set / not set", and "Equals", which
// tests a checkbox ("is on").
const booleanPropSuggestions: PooledPropSuggestion[] = [
  fieldSuggestion('breaking'),
  fieldSuggestion('published'),
  {
    id: 'fallback_boolean',
    label: 'Fallback',
    adapter: {
      id: 'fallback',
      inputs: [
        slot('value', true, 'booleans', 'boolean', {
          mirrorsOutput: true,
          schema: { type: 'boolean' },
        }),
        slot('default', true, 'booleans', 'boolean', {
          mirrorsOutput: true,
          schema: { type: 'boolean' },
        }),
      ],
    },
  },
  {
    id: 'is_set',
    label: 'Is set / not set',
    adapter: {
      id: 'is_set',
      inputs: [
        slot('value', true, 'any', 'string'),
        slot('negate', false, 'booleans', 'boolean', {
          schema: { type: 'boolean' },
        }),
      ],
    },
  },
  {
    id: 'equals_boolean',
    label: 'Equals',
    adapter: {
      id: 'equals',
      inputs: [
        slot('value', true, 'any', 'string'),
        slot('comparison', true, 'any', 'string'),
        slot('then', true, 'booleans', 'boolean', {
          mirrorsOutput: true,
          schema: { type: 'boolean' },
        }),
        slot('else', false, 'booleans', 'boolean', {
          mirrorsOutput: true,
          schema: { type: 'boolean' },
        }),
        slot('negate', false, 'booleans', 'boolean', {
          schema: { type: 'boolean' },
        }),
      ],
    },
  },
];

// The suggestions of an optional text prop: the texts, Compose text and Date
// conversion.
const textPropSuggestions: PooledPropSuggestion[] = [
  fieldSuggestion('title'),
  fieldSuggestion('kicker'),
  fieldSuggestion('sponsor'),
  {
    id: 'combine',
    label: 'Compose text',
    adapter: {
      id: 'combine',
      inputs: [
        slot('text_1', true, 'texts', 'string', {
          schema: { type: 'string' },
        }),
        {
          repeat: 9,
          inputs: [
            slot('text_2', false, 'texts', 'string', {
              schema: { type: 'string' },
            }),
          ],
        },
        slot('separator', false, null, 'string', {
          schema: { type: 'string' },
        }),
        slot('pattern', false, null, 'string', {
          schema: { type: 'string' },
        }),
      ],
    },
  },
  {
    id: 'format_date',
    label: 'Date conversion',
    adapter: {
      id: 'format_date',
      inputs: [
        slot('date', true, 'dates', 'datetime', {
          schema: { type: 'string', format: 'date-time' },
        }),
        slot('format', true, null, 'string', { schema: { type: 'string' } }),
      ],
    },
  },
  {
    id: 'fallback',
    label: 'Fallback',
    adapter: {
      id: 'fallback',
      inputs: [
        slot('value', true, 'texts', 'string', {
          mirrorsOutput: true,
          schema: { type: 'string' },
        }),
        slot('default', true, 'texts', 'string', {
          mirrorsOutput: true,
          schema: { type: 'string' },
        }),
      ],
    },
  },
];

// The suggestions of a text prop whose text is picked by the value of a
// field: the texts and Mapping, whose case/output pairs the server describes
// once.
const mappingPropSuggestions: PooledPropSuggestion[] = [
  fieldSuggestion('title'),
  fieldSuggestion('kicker'),
  fieldSuggestion('sponsor'),
  {
    id: 'mapping',
    label: 'Mapping',
    adapter: {
      id: 'mapping',
      inputs: [
        slot('value', true, 'texts', 'string', {
          schema: { type: 'string' },
        }),
        {
          repeat: 20,
          inputs: [
            slot('case_1', false, null, 'string', {
              schema: { type: 'string' },
            }),
            slot('output_1', false, null, 'string', {
              mirrorsOutput: true,
              schema: { type: 'string' },
            }),
          ],
        },
        slot('default', false, 'texts', 'string', {
          mirrorsOutput: true,
          schema: { type: 'string' },
        }),
      ],
    },
  },
];

// The suggestions of a text prop that a transform of another module tests:
// `text_length` of the test module canvas_test_adapters. The editor shows it
// as the catalog declares it, with no code of its own.
const teaserPropSuggestions: PooledPropSuggestion[] = [
  fieldSuggestion('title'),
  fieldSuggestion('kicker'),
  {
    id: 'text_length',
    label: 'Text length',
    adapter: {
      id: 'text_length',
      inputs: [
        slot('text', true, 'texts', 'string', { schema: { type: 'string' } }),
        slot('comparison', false, null, 'string', {
          schema: { type: 'string', enum: ['shorter_than', 'longer_than'] },
        }),
        slot('length', true, null, 'integer', {
          schema: { type: 'integer', minimum: 0 },
        }),
        slot('then', true, 'texts', 'string', {
          mirrorsOutput: true,
          schema: { type: 'string' },
        }),
        slot('else', false, 'texts', 'string', {
          mirrorsOutput: true,
          schema: { type: 'string' },
        }),
      ],
    },
  },
];

// The suggestions of a text prop that tells a count in words: Singular or
// plural, whose text has a form per plural form of the language.
const commentsPropSuggestions: PooledPropSuggestion[] = [
  fieldSuggestion('title'),
  {
    id: 'plural',
    label: 'Singular or plural',
    adapter: {
      id: 'plural',
      inputs: [
        slot('count', true, 'integers', 'integer', {
          schema: { type: 'integer' },
        }),
        slot('forms', true, null, 'string', { schema: { type: 'string' } }),
      ],
    },
  },
];

// The suggestions of a prop with allowed values that the component labels
// (`meta:enum`): Fallback, whose inputs mirror the prop, with the labels.
const sizeSchema = {
  type: 'string',
  enum: ['s', 'l'],
  'meta:enum': { s: 'Small', l: 'Large' },
};
const sizePropSuggestions: PooledPropSuggestion[] = [
  {
    id: 'fallback_size',
    label: 'Fallback',
    adapter: {
      id: 'fallback',
      inputs: [
        slot('value', true, 'texts', 'string', {
          mirrorsOutput: true,
          schema: sizeSchema,
        }),
        slot('default', true, null, 'string', {
          mirrorsOutput: true,
          schema: sizeSchema,
        }),
      ],
    },
  },
];

export const noticeSuggestions: PropSourceSuggestions = {
  props: {
    visible: booleanPropSuggestions,
    featured: booleanPropSuggestions,
    heading: textPropSuggestions,
    text: textPropSuggestions,
    note: textPropSuggestions,
    label: textPropSuggestions,
    tone: mappingPropSuggestions,
    teaser: teaserPropSuggestions,
    comments: commentsPropSuggestions,
    size: sizePropSuggestions,
  },
  candidates: storyCandidates,
  candidateSets: {
    texts: ['title', 'kicker', 'sponsor'],
    dates: ['updated', 'created'],
    booleans: ['breaking', 'published'],
    integers: ['comment_count'],
    any: [
      'title',
      'kicker',
      'sponsor',
      'updated',
      'created',
      'breaking',
      'published',
    ],
  },
  staticTemplates: {
    string: { source: stringStatic, textProperty: null },
    boolean: { source: booleanStatic, textProperty: null },
    datetime: { source: datetimeStatic, textProperty: null },
    integer: { source: integerStatic, textProperty: null },
  },
  adapters: adapterCatalog,
};

// The labels of the transforms, by adapter ID, as the server writes them in
// the label of a source (see noticeSourceLabel()).
const ADAPTER_LABELS: Record<string, string> = {
  is_set: 'Is set / not set',
  equals: 'Equals',
  combine: 'Compose text',
  format_date: 'Date conversion',
  fallback: 'Fallback',
  calculate: 'Calculate',
  mapping: 'Mapping',
  text_length: 'Text length',
  plural: 'Singular or plural',
};

const isAdapted = (
  source: unknown,
): source is { sourceType: string; adapterInputs: Record<string, unknown> } =>
  typeof (source as { sourceType?: unknown })?.sourceType === 'string' &&
  (source as { sourceType: string }).sourceType.startsWith('adapter:');

// The label of a stored source, as the server sends it with the form: the
// labels of the transforms, the outermost one first, then the label of the
// field that they read.
// @see \Drupal\canvas\PropSource\AdaptedPropSource::label()
export const noticeSourceLabel = (source: unknown): string => {
  if (isAdapted(source)) {
    const label = ADAPTER_LABELS[source.sourceType.slice('adapter:'.length)];
    const input = Object.values(source.adapterInputs).find(
      (item) =>
        isAdapted(item) ||
        (item as { sourceType?: string })?.sourceType === 'entity-field',
    );
    return input ? `${label}: ${noticeSourceLabel(input)}` : label;
  }
  const json = JSON.stringify(source);
  return (
    Object.values(storyCandidates).find(
      (candidate) => JSON.stringify(candidate.source) === json,
    )?.label ?? ''
  );
};

// What the badge of a stored source names, part by part, as the server sends
// it with the form: the transforms on the way to the field, by the first
// input in the order of the catalog that reads the entity, and the field.
// @see \Drupal\canvas\PropSource\AdaptedPropSource::describe()
export const noticeSourceDescription = (
  source: unknown,
): LinkedSourceDescription => {
  const transforms: LinkedSourceDescription['transforms'] = [];
  const path: string[] = [];
  let current: unknown = source;
  while (isAdapted(current)) {
    const id = current.sourceType.slice('adapter:'.length);
    const entry = adapterCatalog[id];
    const inputs: Record<string, unknown> = current.adapterInputs;
    const stored = (name: string): unknown => {
      const value = (inputs[name] as { value?: unknown } | undefined)?.value;
      const declared = entry?.inputs[name]?.default;
      if (value === undefined || value === null) {
        return declared;
      }
      return typeof declared === 'boolean'
        ? value === true || value === '1' || value === 1
        : value;
    };
    const operator =
      entry?.condition &&
      !Object.values(entry.inputs).some((input) => input.branch)
        ? Object.values(entry.condition.operators).find((item) =>
            Object.entries(item.settings).every(
              ([name, value]) => stored(name) === value,
            ),
          )
        : undefined;
    transforms.push({
      id,
      label: ADAPTER_LABELS[id] ?? entry?.label ?? id,
      hint: operator
        ? operator.label.charAt(0).toUpperCase() + operator.label.slice(1)
        : null,
      path: [...path],
    });
    const next = Object.keys(entry?.inputs ?? inputs)
      .filter((name) => name in inputs)
      .find(
        (name) =>
          isAdapted(inputs[name]) ||
          (inputs[name] as { sourceType?: string })?.sourceType ===
            'entity-field',
      );
    if (next === undefined) {
      return { transforms, field: null };
    }
    path.push(next);
    current = inputs[next];
  }
  return {
    transforms,
    field: {
      label: noticeSourceLabel(current),
      source: current as PropSource,
      path,
    },
  };
};

// The component instance whose form is shown, and its type.
export const NOTICE_UUID = 'notice-1';
export const NOTICE_TYPE = 'sdc.canvas_showcase.notice';

// The stored sources of the props of the notice:
// - visible: a conversion, "Is set" of Sponsor;
// - featured: a field that is linked as it is, Breaking news;
// - heading: a Date conversion of Updated;
// - text: a Compose text, "Paid for by [Sponsor]";
// - note: a plain text;
// - label: a transform that the prop is not suggested, which the panel
//   cannot show;
// - tone: a Mapping of Kicker, whose case "Breaking" gives "Urgent";
// - teaser: a plain text, which a transform of another module can test;
// - comments: Singular or plural of Comment count, in the two forms of
//   English;
// - size: a Fallback of Kicker to Large, of a prop whose allowed values the
//   component labels.
export const noticeSources = {
  visible: {
    sourceType: 'adapter:is_set',
    adapterInputs: { value: storyCandidates.sponsor.source },
  },
  featured: storyCandidates.breaking.source,
  heading: {
    sourceType: 'adapter:format_date',
    adapterInputs: {
      date: storyCandidates.updated.source,
      format: literal(stringStatic, 'medium'),
    },
  },
  text: {
    sourceType: 'adapter:combine',
    adapterInputs: {
      pattern: literal(stringStatic, 'Paid for by {1}'),
      text_1: storyCandidates.sponsor.source,
    },
  },
  note: literal(stringStatic, 'Hello world'),
  label: {
    sourceType: 'adapter:calculate',
    adapterInputs: {
      a: storyCandidates.created.source,
      operator: literal(stringStatic, 'add'),
      b: literal(integerStatic, 1),
    },
  },
  tone: {
    sourceType: 'adapter:mapping',
    adapterInputs: {
      value: storyCandidates.kicker.source,
      case_1: literal(stringStatic, 'Breaking'),
      output_1: literal(stringStatic, 'Urgent'),
    },
  },
  teaser: literal(stringStatic, 'Read more'),
  comments: {
    sourceType: 'adapter:plural',
    adapterInputs: {
      count: storyCandidates.comment_count.source,
      forms: literal(stringStatic, '@count comment\u0003@count comments'),
    },
  },
  size: {
    sourceType: 'adapter:fallback',
    adapterInputs: {
      value: storyCandidates.kicker.source,
      default: literal(stringStatic, 'l'),
    },
  },
} satisfies Record<string, PropSource>;

export type NoticePropName = keyof typeof noticeSources;

export const noticeModel = (): EvaluatedComponentModel => ({
  source: structuredClone(noticeSources),
  resolved: {
    visible: true,
    featured: false,
    heading: 'Dec 3, 2026',
    text: 'Paid for by Acme',
    note: 'Hello world',
    label: '1',
    tone: 'Urgent',
    teaser: 'Read more',
    comments: '3 comments',
    size: 'l',
  },
});

export const noticeLayout = (): RegionNode[] => [
  {
    nodeType: 'region',
    id: 'content',
    name: 'Content',
    components: [
      {
        nodeType: 'component',
        uuid: NOTICE_UUID,
        type: `${NOTICE_TYPE}@abc123`,
        slots: [],
      },
    ],
  } as unknown as RegionNode,
];

// The component of the notice in the list of components, with the static
// source of each prop: unlinking a prop stores it, with the default value.
const propSourceOf = (template: StaticSlotTemplate, resolved: unknown) => ({
  expression: template.expression,
  sourceType: template.sourceType,
  sourceTypeSettings: undefined,
  default_values: { resolved, source: null },
});

export const noticeComponents = {
  [NOTICE_TYPE]: {
    id: NOTICE_TYPE,
    name: 'Notice',
    propSources: {
      visible: propSourceOf(booleanStatic, true),
      featured: propSourceOf(booleanStatic, false),
      heading: propSourceOf(stringStatic, 'This event is sold out'),
      text: propSourceOf(stringStatic, 'Join the list.'),
      note: propSourceOf(stringStatic, 'A note'),
      label: propSourceOf(stringStatic, 'A label'),
      tone: propSourceOf(stringStatic, 'Calm'),
      teaser: propSourceOf(stringStatic, 'Read more'),
      comments: propSourceOf(stringStatic, 'No comments'),
      size: propSourceOf(stringStatic, 's'),
    },
  },
};
