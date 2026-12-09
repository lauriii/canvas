import {
  getPropsValues,
  propValuesToFormValues,
} from '@/components/form/react-hook-form/fields/componentFormData';

describe('componentFormData - getPropsValues propSource fallback', () => {
  const selectedComponent = 'test-uuid';
  const selectedComponentType = 'sdc.test.date-time-example';

  const dateTimeFieldSource = {
    sourceType: 'static:field_item:datetime',
    sourceTypeSettings: {
      storage: { datetime_type: 'datetime' },
    },
  };

  const components = {
    [selectedComponentType]: {
      id: selectedComponentType,
      name: 'Date time example',
      library: 'elements',
      source: 'sdc',
      default_markup: '',
      css: '',
      js_header: '',
      js_footer: '',
      version: '1.0',
      broken: false,
      metadata: {},
      transforms: {},
      propSources: {
        date_time: {
          expression: '',
          sourceType: 'static:field_item:datetime',
          sourceTypeSettings: dateTimeFieldSource.sourceTypeSettings,
          default_values: { resolved: {}, source: {} },
        },
      },
    },
  };

  const transformConfig = {
    date_time: { dateTime: {} },
  };

  const formState = {
    [`canvas_component_props[${selectedComponent}][date_time][date]`]:
      '2026-01-15',
    [`canvas_component_props[${selectedComponent}][date_time][time]`]:
      '14:30:00',
  };

  it('does not drop the value when source[key] is missing', () => {
    // Simulates a freshly-evaluated model where `date_time` has an empty
    // default value and has not been saved yet, so the backend has
    // stripped it from `source`.
    const inputAndUiData = {
      selectedComponent,
      selectedComponentType,
      components,
      layout: [],
      version: '1.0',
      editorFrameContext: 'entity',
      model: {
        [selectedComponent]: {
          resolved: {},
          source: {},
        },
      },
    };

    const { propsValues } = getPropsValues(
      formState,
      inputAndUiData,
      transformConfig,
    );

    expect(propsValues.date_time).toBe('2026-01-15T14:30:00.000Z');
  });

  it('still works when source[key] is present', () => {
    const inputAndUiData = {
      selectedComponent,
      selectedComponentType,
      components,
      layout: [],
      version: '1.0',
      editorFrameContext: 'entity',
      model: {
        [selectedComponent]: {
          resolved: {},
          source: { date_time: dateTimeFieldSource },
        },
      },
    };

    const { propsValues } = getPropsValues(
      formState,
      inputAndUiData,
      transformConfig,
    );

    expect(propsValues.date_time).toBe('2026-01-15T14:30:00.000Z');
  });
});

describe('componentFormData - propValuesToFormValues', () => {
  const uuid = 'test-uuid';
  const component = {
    propSources: {
      heading: { jsonSchema: { type: 'string' } },
      count: { jsonSchema: { type: 'integer' } },
      featured: { jsonSchema: { type: 'boolean' } },
      color: {
        jsonSchema: {
          type: 'string',
          $ref: 'json-schema-definitions://canvas.module/color',
        },
      },
      body: {
        jsonSchema: { type: 'string', contentMediaType: 'text/html' },
      },
      style: { jsonSchema: { type: 'string', enum: ['primary'] } },
      href: { jsonSchema: { type: 'string', format: 'uri' } },
      date: { jsonSchema: { type: 'string', format: 'date' } },
      image: { jsonSchema: { type: 'object' } },
      tags: { jsonSchema: { type: 'array' } },
      empty: { jsonSchema: { type: 'string' } },
    },
  };
  // As the component instance form sends them.
  const transforms = {
    heading: { mainProperty: { multiple: false } },
    count: { mainProperty: {} },
    featured: { mainProperty: {} },
    color: { mainProperty: {} },
    body: { mainProperty: { name: 'value' } },
    style: {},
    href: { link: {} },
    date: { mainProperty: {}, dateTime: {} },
    image: { mainProperty: { name: 'target_id' }, mediaSelection: {} },
    tags: { mainProperty: { multiple: true } },
    empty: { mainProperty: {} },
  };

  it('maps scalar props with a one-element widget to their element', () => {
    expect(
      propValuesToFormValues(
        { heading: 'Hello', count: 3, empty: null },
        uuid,
        component,
        transforms,
      ),
    ).toEqual({
      [`canvas_component_props[${uuid}][heading][0][value]`]: 'Hello',
      [`canvas_component_props[${uuid}][count][0][value]`]: 3,
      [`canvas_component_props[${uuid}][empty][0][value]`]: '',
    });
  });

  it.each([
    'featured',
    'color',
    'body',
    'style',
    'href',
    'date',
    'image',
    'tags',
    'missing',
  ])('returns null when the %s prop is among the values', (propName) => {
    expect(
      propValuesToFormValues(
        { heading: 'Hello', [propName]: 'x' },
        uuid,
        component,
        transforms,
      ),
    ).toBe(null);
  });

  it('returns null for a component without prop sources', () => {
    expect(
      propValuesToFormValues({ heading: 'Hello' }, uuid, {}, transforms),
    ).toBe(null);
  });

  it('returns null without the transforms of the form', () => {
    expect(
      propValuesToFormValues({ heading: 'Hello' }, uuid, component, undefined),
    ).toBe(null);
  });
});
