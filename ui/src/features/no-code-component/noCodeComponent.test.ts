import { beforeEach, describe, expect, it } from 'vitest';

import { makeStore } from '@/app/store';
import {
  _linkPropToEntityValue,
  buildNewComponentLayoutModel,
  deleteNode,
  getLinkedComponentProps,
  NodeType,
  relinkComponentPropSources,
  replaceNode,
  selectNoCodeComponent,
  setInitialLayoutModel,
  setNoCodeComponentProps,
  unlinkComponentPropSources,
  updateNoCodeComponentProps,
} from '@/features/layout/layoutModelSlice';
import {
  addPropFromInput,
  deserializeNoCodeProps,
  deserializeNoCodeSlots,
  findComponentSlotSelection,
  formatSlotLocation,
  getComponentSlotBlocker,
  getComponentSlotNameError,
  getComponentSlotTargets,
  getLinkedInputExampleProps,
  getNewComponentSlotLabel,
  getPropFocusFromPointer,
  getPropMachineNames,
  getPropNameChanges,
  getPropShape,
  getPublishedPropNameError,
  getPublishedProps,
  getSavableProps,
  getSavedProps,
  getSavedSlotIds,
  getSlotLocations,
  getUnlinkedPropIds,
  isComponentSlotFilled,
  isSameNoCodeComponent,
  keepHeldBackProps,
  keepSavedSlotName,
  noCodeComponentFromServer,
  noCodeComponentToServer,
  RETIRED_PROP_NAME_MESSAGE,
  RETIRED_SLOT_NAME_MESSAGE,
  serializeNoCodeProps,
  serializeNoCodeSlots,
  SLOT_NAME_LENGTH_MESSAGE,
} from '@/features/no-code-component/noCodeComponent';
import { UndoRedoActionCreators } from '@/features/ui/uiSlice';
import { componentAndLayoutApi } from '@/services/componentAndLayout';

import type {
  ComponentModels,
  ComponentNode,
  EvaluatedComponentModel,
  NoCodeComponentDefinition,
  RegionNode,
} from '@/features/layout/layoutModelSlice';
import type { CodeComponentProp } from '@/types/CodeComponent';
import type { CanvasComponent, ComponentsList } from '@/types/Component';
import type { InputUIData } from '@/types/Form';
import type { PatternComponentDefinition } from '@/types/Pattern';

const component = (
  uuid: string,
  type: string,
  slots: Record<string, ComponentNode[]> = {},
): ComponentNode => ({
  nodeType: NodeType.Component,
  uuid,
  type,
  slots: Object.entries(slots).map(([name, components]) => ({
    nodeType: NodeType.Slot,
    id: `${uuid}/${name}`,
    name,
    components,
  })),
});

const region = (components: ComponentNode[]): RegionNode[] => [
  { nodeType: NodeType.Region, id: 'content', name: 'Content', components },
];

const buildLayout = (): RegionNode[] =>
  region([
    component('card', 'sdc.canvas_test.card@a', {
      footer: [],
      body: [component('heading', 'sdc.canvas_test.heading@a')],
    }),
    component('grid', 'layout.grid@a', { content: [] }),
  ]);

const serverDefinition: PatternComponentDefinition = {
  synced: true,
  props: {
    heading: { title: 'Heading', type: 'string', examples: ['Hello'] },
    count: { title: 'Count', type: 'integer' },
  },
  required: ['heading'],
  slots: {
    footer: { label: 'Footer', component_uuid: 'card', slot_name: 'footer' },
  },
};

// The heading's text is linked to the "heading" prop and the card's title to
// the "count" prop.
const linkedModel = (): ComponentModels => ({
  card: {
    source: { title: { sourceType: 'component-prop', prop: 'count' } },
    resolved: {},
  },
  heading: {
    source: {
      text: { sourceType: 'component-prop', prop: 'heading' },
      level: {
        sourceType: 'static:field_item:string',
        expression: 'ℹ︎string␟value',
        sourceTypeSettings: {},
      },
    },
    resolved: { level: 'h2' },
  },
});

const textPropSource = {
  sourceType: 'static:field_item:string',
  expression: 'ℹ︎string␟value',
  jsonSchema: { type: 'string' as const },
  default_values: { source: [{ value: 'Default text' }], resolved: 'Default' },
};

const components = {
  'sdc.canvas_test.heading': { propSources: { text: textPropSource } },
} as unknown as ComponentsList;

const asInteger = (prop: CodeComponentProp): CodeComponentProp => ({
  ...prop,
  type: 'integer',
  derivedType: 'integer',
  example: '0',
});

describe('no-code component helpers', () => {
  it.each([
    ['props.count', { focusProp: 'count', focusExample: false }],
    ['props.count.examples', { focusProp: 'count', focusExample: true }],
    ['props.count.enum', { focusProp: 'count', focusExample: false }],
    ['props.count.items.enum', { focusProp: 'count', focusExample: false }],
    ['props.count.title', undefined],
    ['slots.footer', undefined],
  ])('finds the prop that the error at %s is about', (pointer, focus) => {
    expect(getPropFocusFromPointer(pointer)).toEqual(focus);
  });

  it('converts the server definition and back', () => {
    const definition = noCodeComponentFromServer(serverDefinition);
    expect(definition?.slots).toEqual({
      footer: { label: 'Footer', componentUuid: 'card', slotName: 'footer' },
    });
    expect(noCodeComponentToServer(definition!)).toEqual({
      props: serverDefinition.props,
      required: ['heading'],
      slots: serverDefinition.slots,
    });
  });

  it.each([
    ['an unsynced pattern', { ...serverDefinition, synced: false }, undefined],
    ['no definition', undefined, undefined],
    [
      'empty maps encoded as arrays',
      { synced: true, props: [], required: [], slots: [] },
      { props: {}, required: [], slots: {} },
    ],
  ])('reads %s from the server', (_, definition, expected) => {
    expect(
      noCodeComponentFromServer(definition as PatternComponentDefinition),
    ).toEqual(expected);
  });

  it('round-trips props through the code editor format, keeping IDs', () => {
    const { props, required } = deserializeNoCodeProps(serverDefinition);
    expect(props.map((prop) => prop.name)).toEqual(['Heading', 'Count']);
    expect(required).toEqual([props[0].id]);
    const serialized = serializeNoCodeProps(props, required);
    expect(serialized.required).toEqual(['heading']);
    expect(Object.keys(serialized.props)).toEqual(['heading', 'count']);
    expect(serialized.props.heading.examples).toEqual(['Hello']);
    // Loaded again, props keep their IDs by machine name.
    const again = deserializeNoCodeProps(
      { props: { heading: serverDefinition.props.heading }, required: [] },
      props,
    );
    expect(again.props.map(({ id }) => id)).toEqual([props[0].id]);
  });

  it('restores the ID of a removed published prop, unless it was reshaped', () => {
    const first = deserializeNoCodeProps(serverDefinition);
    const published = getPublishedProps(serverDefinition.props);
    const saved = getSavedProps(
      first.props,
      getPublishedProps({ heading: serverDefinition.props.heading }),
    );
    expect(Array.from(saved.keys())).toEqual(['heading']);
    // The prop was removed, so the editor no longer has it.
    const restored = deserializeNoCodeProps(
      serverDefinition,
      first.props.slice(1),
      saved,
    );
    expect(restored.props.map(({ id }) => id)).toEqual(
      first.props.map(({ id }) => id),
    );
    // A prop of another type took the published name, such as before an undo.
    const reAdded = deserializeNoCodeProps(
      {
        props: { heading: { title: 'Heading', type: 'integer' } },
        required: [],
      },
      [asInteger(first.props[0])],
      saved,
    );
    expect(reAdded.props[0].id).not.toBe(first.props[0].id);
    expect(getSavedProps(reAdded.props, published, saved).get('heading')).toBe(
      saved.get('heading'),
    );
  });

  describe('published prop names', () => {
    const style = {
      title: 'Style',
      type: 'string' as const,
      enum: ['dark'],
      'meta:enum': { dark: 'Dark' },
      examples: ['dark'],
    };
    const definition = {
      props: { heading: serverDefinition.props.heading, style },
      required: [],
    };
    const [heading, styleProp] = deserializeNoCodeProps(definition).props;
    const published = getPublishedProps(definition.props);
    const relabeled = {
      ...styleProp,
      example: '',
      enum: [{ value: 'dark', label: 'Night' }],
    };
    const withOption = {
      ...styleProp,
      enum: [...(styleProp.enum ?? []), { value: 'light', label: 'Light' }],
    };

    it.each([
      ['the published prop', heading, [], undefined],
      // Published pages still have values for a removed prop.
      ['a removed prop', heading, ['heading'], RETIRED_PROP_NAME_MESSAGE],
      [
        'a prop of another type',
        asInteger(heading),
        [],
        'This name was published as Text. Use another name.',
      ],
      ['a prop with other option labels and example', relabeled, [], undefined],
      [
        'a prop with another option',
        withOption,
        [],
        'This name was published with other settings. Use another name.',
      ],
    ])('checks the name of %s', (_, prop, retired, error) => {
      expect(getPublishedPropNameError(prop, published, retired)).toBe(error);
    });

    it('compares list options but not labels or examples as the shape', () => {
      expect(getPropShape(relabeled)).toBe(getPropShape(styleProp));
      expect(getPropShape(withOption)).not.toBe(getPropShape(styleProp));
      // Without the published props, every prop counts as published.
      expect(getSavedProps([withOption], undefined).get('style')?.id).toBe(
        styleProp.id,
      );
    });
  });

  describe('prop name changes', () => {
    const { props, required } = deserializeNoCodeProps(serverDefinition);
    const [heading, count] = props;
    const previous = getPropMachineNames(props);
    const previousProps = serializeNoCodeProps(props, required).props;

    it('maps prop IDs to machine names', () => {
      expect(previous).toEqual(
        new Map([
          [heading.id, 'heading'],
          [count.id, 'count'],
        ]),
      );
    });

    // Rows that compare shapes pass the props before the change.
    it.each<
      [
        string,
        CodeComponentProp[],
        Record<string, string>,
        string[],
        string[],
        boolean?,
      ]
    >([
      [
        'renames a prop and removes a missing one',
        [{ ...heading, name: 'Title' }],
        { heading: 'title' },
        ['count'],
        ['title'],
      ],
      // A prop whose name is cleared keeps its machine name until it gets a
      // new one, so its links follow the new name.
      [
        'keeps the machine name of a cleared name',
        [{ ...heading, name: '' }, count],
        {},
        [],
        ['heading', 'count'],
      ],
      [
        'lets a new prop with a removed name take over its links',
        [{ ...heading, id: 'new', name: 'Heading' }, count],
        {},
        [],
        ['heading', 'count'],
      ],
      [
        'keeps the links of a prop with a new example',
        [{ ...heading, example: 'Hi' }, count],
        {},
        [],
        ['heading', 'count'],
        true,
      ],
      [
        'removes a prop whose type changes',
        [asInteger(heading), count],
        {},
        ['heading'],
        ['heading', 'count'],
        true,
      ],
      [
        'does not rename a prop whose type changes',
        [{ ...asInteger(heading), name: 'Title' }, count],
        {},
        ['heading'],
        ['title', 'count'],
        true,
      ],
      // Options are part of the shape.
      [
        'removes a prop whose options change',
        [
          heading,
          {
            ...count,
            derivedType: 'listInteger',
            enum: [{ value: 1, label: 'One' }],
          },
        ],
        {},
        ['count'],
        ['heading', 'count'],
        true,
      ],
    ])('%s', (_, next, renamed, removed, names, withShapes) => {
      const changes = getPropNameChanges(
        previous,
        next,
        withShapes ? previousProps : undefined,
      );
      expect(changes.renamed).toEqual(renamed);
      expect(changes.removed).toEqual(removed);
      expect(changes.names).toEqual(
        new Map(next.map(({ id }, index) => [id, names[index]])),
      );
    });
  });

  it('relinks inputs to renamed props and unlinks removed props', () => {
    const model = linkedModel();
    const changed = relinkComponentPropSources(
      buildLayout(),
      model,
      components,
      { count: 'total' },
      ['heading'],
    );
    expect(changed.card.source.title).toEqual({
      sourceType: 'component-prop',
      prop: 'total',
    });
    // The text input gets the default value of the heading's text prop back.
    expect(changed.heading.source.text).toEqual({
      sourceType: 'static:field_item:string',
      expression: 'ℹ︎string␟value',
      value: [{ value: 'Default text' }],
      sourceTypeSettings: undefined,
    });
    expect(changed.heading.resolved).toEqual({ level: 'h2', text: 'Default' });
    expect(changed.heading.source.level).toBe(
      (model.heading as EvaluatedComponentModel).source.level,
    );
    // The current model is not changed.
    expect(model).toEqual(linkedModel());

    expect(
      relinkComponentPropSources(buildLayout(), model, components, {}, []),
    ).toEqual({});
    // Without the component's prop sources, the input is left empty.
    expect(
      relinkComponentPropSources(buildLayout(), model, undefined, {}, [
        'heading',
      ]).heading,
    ).toEqual({
      source: {
        level: (model.heading as EvaluatedComponentModel).source.level,
      },
      resolved: { level: 'h2' },
    });
  });

  it('unlinks every linked input of a subtree that leaves its component', () => {
    const model = linkedModel();
    expect(getLinkedComponentProps(model)).toEqual(['count', 'heading']);
    // A subtree, as a copy or a new pattern, without its region.
    const subtree = buildLayout()[0].components.slice(0, 1);
    const unlinked = unlinkComponentPropSources(subtree, model, components);
    expect(getLinkedComponentProps(unlinked)).toEqual([]);
    expect(unlinked).toEqual({
      ...model,
      ...relinkComponentPropSources(buildLayout(), model, components, {}, [
        'count',
        'heading',
      ]),
    });
    // The current model is not changed.
    expect(model).toEqual(linkedModel());
  });

  describe('linked input examples', () => {
    const props = {
      ...serverDefinition.props,
      title: { title: 'Title', type: 'string' as const },
      label: {
        title: 'Label',
        type: 'string' as const,
        examples: ['Example text'],
      },
      wide: { title: 'Wide', type: 'boolean' as const, examples: [false] },
    };

    // An empty example, or the default example of the prop's type, is
    // replaced.
    it.each([
      ['title', 'Our copy'],
      ['label', 'Our copy'],
      ['count', 3],
      ['wide', true],
    ])("makes a linked input's value the example of %s", (name, value) => {
      expect(
        getLinkedInputExampleProps(props, name, value, new Map())?.[name],
      ).toEqual({ ...props[name as keyof typeof props], examples: [value] });
    });

    it.each([
      ['an example the author entered', 'heading', 'Our copy', false],
      ['the example of a published prop', 'title', 'Our copy', true],
      ['a value that is not scalar', 'title', { src: '/a.png' }, false],
      ['an empty value', 'title', '', false],
    ])('keeps %s', (_, name, value, isPublished) => {
      const published = isPublished
        ? getPublishedProps({ title: props.title })
        : new Map();
      expect(
        getLinkedInputExampleProps(props, name, value, published),
      ).toBeUndefined();
    });
  });

  it('adds a prop made from an input, named after its label', () => {
    const definition = noCodeComponentFromServer(
      serverDefinition,
    ) as NoCodeComponentDefinition;
    const size = {
      prop: {
        type: 'string' as const,
        enum: ['small', 'large'],
        title: 'Size',
        'meta:enum': { small: 'Small', large: 'Large' },
        examples: ['small'],
      },
      required: true,
    };
    // The input's value becomes the example, and the option labels stay.
    expect(addPropFromInput(definition, size, 'large')).toEqual({
      props: {
        ...serverDefinition.props,
        size: {
          title: 'Size',
          type: 'string',
          examples: ['large'],
          enum: ['small', 'large'],
          'meta:enum': { small: 'Small', large: 'Large' },
        },
      },
      required: ['heading', 'size'],
      name: 'size',
    });
    // A name that a prop, a slot, or a removed prop has gets a number.
    const heading = {
      prop: { type: 'string' as const, title: 'Heading', examples: ['A'] },
      required: false,
    };
    expect(addPropFromInput(definition, heading, 'B')).toMatchObject({
      props: { heading2: { title: 'Heading 2', examples: ['B'] } },
      required: ['heading'],
      name: 'heading2',
    });
    expect(
      addPropFromInput(
        definition,
        { ...heading, prop: { ...heading.prop, title: 'Footer' } },
        'B',
        ['footer2'],
      )?.name,
    ).toBe('footer3');
    // A value that is not a valid example as it is keeps the input's example.
    expect(
      addPropFromInput(definition, heading, { src: '/a.png' })?.props.heading2
        .examples,
    ).toEqual(['A']);
    // A prop that the props UI cannot edit as it is is not offered.
    expect(
      addPropFromInput(
        definition,
        {
          prop: { type: 'string', title: 'Code', pattern: '^[a-z]+$' },
          required: false,
        } as never,
        'abc',
      ),
    ).toBeUndefined();
  });

  it('finds the props that no input is linked to', () => {
    const { props } = deserializeNoCodeProps(serverDefinition);
    expect([...getUnlinkedPropIds(props, ['heading'])]).toEqual([props[1].id]);
    expect(
      getUnlinkedPropIds(props, getLinkedComponentProps(linkedModel())).size,
    ).toBe(0);
  });

  it('compares component definitions, including the order of props and slots', () => {
    const { slots } = noCodeComponentFromServer(serverDefinition)!;
    const a = { props: serverDefinition.props, required: ['heading'], slots };
    // Key order of a prop does not count.
    const reordered = {
      ...a,
      props: {
        heading: { examples: ['Hello'], type: 'string', title: 'Heading' },
        count: serverDefinition.props.count,
      },
    } as typeof a;
    expect(isSameNoCodeComponent(a, { ...a })).toBe(true);
    expect(isSameNoCodeComponent(a, reordered)).toBe(true);
    // The order of the props counts.
    expect(
      isSameNoCodeComponent(a, {
        ...a,
        props: {
          count: serverDefinition.props.count,
          heading: serverDefinition.props.heading,
        },
      }),
    ).toBe(false);
    expect(isSameNoCodeComponent(a, { ...a, required: [] })).toBe(false);
    expect(isSameNoCodeComponent(a, undefined)).toBe(false);
    const aside = { label: 'Aside', componentUuid: 'grid', slotName: 'x' };
    expect(
      isSameNoCodeComponent(
        { ...a, slots: { ...slots, aside } },
        { ...a, slots: { aside, ...slots } },
      ),
    ).toBe(false);
  });

  it('converts slots for the slots UI and back, in their order', () => {
    const slots = {
      footer: { label: 'Footer', componentUuid: 'card', slotName: 'footer' },
      mainContent: {
        label: 'Main content',
        componentUuid: 'card',
        slotName: 'body',
      },
    };
    const loaded = deserializeNoCodeSlots(slots);
    expect(loaded).toEqual([
      {
        id: expect.any(String),
        name: 'Footer',
        example: '',
        target: 'card/footer',
      },
      {
        id: expect.any(String),
        name: 'Main content',
        example: '',
        target: 'card/body',
      },
    ]);
    expect(serializeNoCodeSlots(loaded)).toEqual(slots);
    // Loaded again, slots keep their IDs by machine name.
    expect(
      deserializeNoCodeSlots(slots, [loaded[1]]).map(({ id }) => id),
    ).toEqual([expect.any(String), loaded[1].id]);
    // Reordered and renamed, the keys follow the names, in the new order. A
    // slot without a name or a target is not saved.
    expect(
      Object.entries(
        serializeNoCodeSlots([
          { ...loaded[1], name: 'Body' },
          loaded[0],
          { id: 'new', name: '', target: 'grid/content' },
          { id: 'other', name: 'Other' },
        ]),
      ),
    ).toEqual([
      ['body', { label: 'Body', componentUuid: 'card', slotName: 'body' }],
      ['footer', slots.footer],
    ]);
  });

  it('checks slot names and finds the published slots', () => {
    const slot = { id: 'a', name: 'Card footer' };
    expect(getComponentSlotNameError(slot)).toBeUndefined();
    // Published pages still have content for a removed slot.
    expect(getComponentSlotNameError(slot, ['cardFooter'])).toBe(
      RETIRED_SLOT_NAME_MESSAGE,
    );
    expect(getComponentSlotNameError({ id: 'b', name: 'Hi' })).toBe(
      SLOT_NAME_LENGTH_MESSAGE,
    );
    const slots = [slot, { id: 'b', name: 'Aside' }, { id: 'c', name: '' }];
    expect(getSavedSlotIds(slots, ['cardFooter'])).toEqual(['a']);
    // Without the published slots, every named slot counts as published.
    expect(getSavedSlotIds(slots, undefined)).toEqual(['a', 'b']);
  });

  it('keeps the saved version of a slot with an error', () => {
    const saved = { id: 'a', name: 'Footer', target: 'card/footer' };
    const { props, heldBackIds } = getSavableProps(
      [
        { ...saved, name: '' },
        { id: 'b', name: 'Footer', target: 'card/body' },
        { id: 'c', name: '1st' },
      ],
      new Set(['a', 'c']),
      new Map([['a', saved]]),
    );
    // A slot that takes the name the saved version keeps is held back too.
    expect(props).toEqual([saved]);
    expect([...heldBackIds]).toEqual(['a', 'c', 'b']);

    // A held back slot keeps only its saved name, so the slot in the tree
    // that it uses is saved.
    expect(
      getSavableProps(
        [{ ...saved, name: 'Fo', target: 'card/body' }],
        new Set(['a']),
        new Map([['a', saved]]),
        keepSavedSlotName,
      ).props,
    ).toEqual([{ ...saved, target: 'card/body' }]);
  });

  it('keeps held back edits when props or slots are loaded again', () => {
    const loaded = [
      { id: 'a', name: 'Footer', target: 'card/footer' },
      { id: 'b', name: 'Body', target: 'card/body' },
    ];
    const edited = [
      { id: 'a', name: 'Fo', target: 'card/footer' },
      { id: 'b', name: 'Body', target: 'card/body' },
      { id: 'c', name: '', target: 'card/aside' },
      { id: 'd', name: 'x', target: 'card/header' },
      { id: 'e', name: '', target: 'card/main' },
    ];
    const saved = new Map(
      [...loaded, { id: 'd', name: 'Header', target: 'card/header' }].map(
        (slot) => [slot.id, slot],
      ),
    );
    // The held back edit of a loaded slot stays, and so do the slots that were
    // never saved. A held back slot that was saved but is no longer loaded,
    // such as after its component was deleted, is not kept.
    expect(
      keepHeldBackProps(
        loaded,
        edited,
        new Set(['a', 'c', 'd']),
        saved,
        (loadedSlot, editedSlot) => ({ ...loadedSlot, name: editedSlot.name }),
      ),
    ).toEqual([edited[0], loaded[1], edited[2], edited[4]]);
  });

  describe('slots in the tree', () => {
    const layout = buildLayout();
    const [card, grid] = layout[0].components;

    it.each([
      ['an empty slot', card.slots[0], card, null],
      ['a slot with content', card.slots[1], card, 'notEmpty'],
      ['a grid slot', grid.slots[0], grid, 'grid'],
    ])('tells why %s can or cannot be used', (_, slot, parent, blocker) => {
      expect(getComponentSlotBlocker(slot, parent)).toBe(blocker);
    });

    it.each([
      ['card/body', true],
      ['card/footer', false],
      ['missing/body', false],
    ])('tells whether %s holds content', (slotId, filled) => {
      expect(isComponentSlotFilled(layout, slotId)).toBe(filled);
    });

    // A component slot selects its content, or else its component.
    it.each([
      ['body', 'heading'],
      ['footer', 'card'],
      ['missing', undefined],
    ])('selects what the %s slot is about', (name, uuid) => {
      const slots = {
        body: { label: 'Body', componentUuid: 'card', slotName: 'body' },
        footer: { label: 'Footer', componentUuid: 'card', slotName: 'footer' },
      };
      expect(findComponentSlotSelection(layout, slots, name)).toBe(uuid);
    });

    const used = [
      { id: 'a', name: 'Footer', example: '', target: 'card/footer' },
      { id: 'b', name: 'Body', example: '', target: 'card/body' },
      { id: 'c', name: 'Gone', example: '', target: 'deleted/content' },
    ];
    // The heading has no slots and the card's footer is the only empty slot.
    // A slot keeps its own slot in the tree, even when it holds content, but
    // not one that is no longer in the tree.
    it.each([
      ['no slots', [], undefined, ['card/footer']],
      ['a new slot', used, undefined, []],
      ['a slot with an empty target', used, 'a', ['card/footer']],
      ['a slot whose target holds content', used, 'b', ['card/body']],
      ['a slot whose target was deleted', used, 'c', []],
    ])('offers slots for %s', (_, slots, slotId, targets) => {
      expect(getComponentSlotTargets(layout, slots, slotId)).toEqual(targets);
    });
  });

  it('numbers components whose slots would read the same', () => {
    const section = (uuid: string) =>
      component(uuid, 'sdc.canvas_test.section@a', { content: [] });
    const sectionComponents = {
      'sdc.canvas_test.section': {
        name: 'Section',
        metadata: { slots: { content: { title: 'Content' } } },
      },
      'sdc.canvas_test.card': {
        name: 'Card',
        metadata: { slots: { body: { title: 'Body' } } },
      },
    } as unknown as ComponentsList;
    const layout = region([
      section('first'),
      component('card', 'sdc.canvas_test.card@a', {
        body: [section('nested')],
      }),
      section('last'),
    ]);
    const locations = getSlotLocations(layout, sectionComponents);
    expect(
      Object.fromEntries(
        [...locations].map(([id, location]) => [
          id,
          formatSlotLocation(location),
        ]),
      ),
    ).toEqual({
      'first/content': 'Content (Section 1)',
      'card/body': 'Body (Card)',
      'nested/content': 'Content (Section 2)',
      'last/content': 'Content (Section 3)',
    });

    // Sections are numbered among all Sections, so the slot choices, which
    // leave out the first one's slot, still say "Section 2".
    const used = [
      { id: 'a', name: 'Content', example: '', target: 'first/content' },
    ];
    expect(
      getComponentSlotTargets(layout, used).map((id) =>
        formatSlotLocation(locations.get(id)!),
      ),
    ).toEqual(['Content (Section 2)', 'Content (Section 3)']);
  });

  it('lists available slots in tree order, as Layers does', () => {
    const layout = region([
      component('outer', 'sdc.canvas_test.section@a', {
        content: [
          component('panel', 'no_code.panel@a', { main: [], aside: [] }),
          component('inner', 'sdc.canvas_test.section@a', {
            content: [
              component('nested', 'sdc.canvas_test.card@a', {
                header: [],
                footer: [],
              }),
            ],
          }),
        ],
        footer: [],
      }),
      component('last', 'sdc.canvas_test.section@a', { content: [] }),
    ]);
    expect(getComponentSlotTargets(layout, [])).toEqual([
      'panel/main',
      'panel/aside',
      'nested/header',
      'nested/footer',
      'outer/footer',
      'last/content',
    ]);
    expect([...getSlotLocations(layout, undefined).keys()]).toEqual([
      'outer/content',
      'panel/main',
      'panel/aside',
      'inner/content',
      'nested/header',
      'nested/footer',
      'outer/footer',
      'last/content',
    ]);
  });

  // A name needs 3 letters or numbers, and starts with a letter.
  it.each([
    ['Content', 'Content'],
    ['Footer', 'Footer 2'],
    ['Heading', 'Heading 2'],
    ['Hi', 'Hi 2'],
    ['2nd', 'Slot'],
  ])('suggests a free label for a new slot from %s', (title, label) => {
    expect(getNewComponentSlotLabel(title, ['footer', 'heading'])).toBe(label);
  });
});

describe('layoutModelSlice no-code component reducers', () => {
  let store: ReturnType<typeof makeStore>;
  const select = () =>
    selectNoCodeComponent(store.getState()) as NoCodeComponentDefinition;
  const present = () => store.getState().layoutModel.present;
  const undo = () => store.dispatch(UndoRedoActionCreators.undo('layoutModel'));
  const load = async (
    model: ComponentModels,
    layout: RegionNode[] = buildLayout(),
    synced = true,
  ) => {
    store.dispatch(
      setInitialLayoutModel({
        layout,
        model,
        updatePreview: false,
        noCodeComponent: synced
          ? noCodeComponentFromServer(serverDefinition)
          : undefined,
      }),
    );
    await store.dispatch(
      componentAndLayoutApi.util.upsertQueryData(
        'getComponents',
        undefined,
        components,
      ),
    );
  };

  beforeEach(async () => {
    store = makeStore({});
    await load({ card: { resolved: {} }, heading: { resolved: {} } });
  });

  it('sets props and slots', () => {
    store.dispatch(
      setNoCodeComponentProps({ props: {}, required: [] as string[] }),
    );
    expect(select().props).toEqual({});
    expect(select().slots).toHaveProperty('footer');
    expect(present().updatePreview).toBe(true);

    const aside = { label: 'Aside', componentUuid: 'card', slotName: 'body' };
    const { footer } = select().slots;
    store.dispatch(
      setNoCodeComponentProps({
        props: {},
        required: [],
        slots: { footer, aside },
      }),
    );
    expect(select().slots.aside).toEqual(aside);
    // Slots are set in their new order.
    store.dispatch(
      setNoCodeComponentProps({
        props: {},
        required: [],
        slots: { aside, footer },
      }),
    );
    expect(Object.keys(select().slots)).toEqual(['aside', 'footer']);
    undo();
    expect(Object.keys(select().slots)).toEqual(['footer', 'aside']);
  });

  it('updates the links of changed props in the same undo step', async () => {
    await load(linkedModel());
    const model = () =>
      present().model as Record<string, EvaluatedComponentModel>;

    store.dispatch(
      updateNoCodeComponentProps({
        props: { total: serverDefinition.props.count },
        required: [],
        renamed: { count: 'total' },
        removed: ['heading'],
      }),
    );
    expect(Object.keys(select().props)).toEqual(['total']);
    expect(model().card.source.title).toEqual({
      sourceType: 'component-prop',
      prop: 'total',
    });
    expect(model().heading.resolved.text).toBe('Default');

    undo();
    expect(Object.keys(select().props)).toEqual(['heading', 'count']);
    expect(model()).toEqual(linkedModel());
  });

  // Linking an existing prop sets its example, and a new prop made from the
  // input is added and linked.
  it.each([
    [
      'an existing prop',
      () => ({
        name: 'heading',
        props: {
          ...serverDefinition.props,
          heading: {
            ...serverDefinition.props.heading,
            examples: ['Our copy'],
          },
        },
        required: undefined,
      }),
      'heading',
      { ...serverDefinition.props.heading, examples: ['Our copy'] },
      ['heading'],
    ],
    [
      'a new prop',
      () =>
        addPropFromInput(
          select(),
          {
            prop: { type: 'string', title: 'Text', examples: ['Default'] },
            required: true,
          },
          'Our copy',
        )!,
      'text',
      { title: 'Text', type: 'string', examples: ['Our copy'] },
      ['heading', 'text'],
    ],
  ])(
    'links an input to %s in one undo step',
    async (_, getProps, name, prop, required) => {
      const initialModel = {
        card: { resolved: {} },
        heading: {
          source: { text: textPropSource },
          resolved: { text: 'Our copy' },
        },
      };
      await load(initialModel);
      const added = getProps();
      expect(added).toBeDefined();
      await store.dispatch(
        _linkPropToEntityValue({
          propName: 'text',
          componentToUpdateId: 'heading',
          newSource: { sourceType: 'component-prop', prop: added.name },
          inputUIData: {
            selectedComponentType: 'sdc.canvas_test.heading',
            version: 'a',
          } as InputUIData,
          noCodeComponentProps: added.props,
          noCodeComponentRequired: added.required,
        }),
      );
      expect(select().props).toEqual(added.props);
      expect(select().props[name]).toEqual(prop);
      expect(select().required).toEqual(required);
      expect(present().model.heading).toEqual({
        source: { text: { sourceType: 'component-prop', prop: name } },
        // The input still resolves to its value, which is the prop's example.
        resolved: { text: 'Our copy' },
      });

      undo();
      expect(select().props).toEqual(serverDefinition.props);
      expect(select().required).toEqual(['heading']);
      expect(present().model).toEqual(initialModel);
    },
  );

  it('replaces a selection with a component instance in one undo step', async () => {
    const layout = buildLayout();
    const placed = {
      ...component('placed', 'sdc.canvas_test.heading@a'),
      placement: { tablet: { column: 2, row: 1, column_span: 4, row_span: 1 } },
    };
    layout[0].components[1].slots[0].components.push(placed);
    const initialModel = {
      card: { resolved: {} },
      heading: { resolved: { text: 'Hi' } },
      placed: { resolved: { text: 'Placed' } },
    };
    await load(initialModel, layout, false);
    const hero = {
      id: 'no_code.hero',
      version: 'v1',
      propSources: {},
    } as unknown as CanvasComponent;

    store.dispatch(replaceNode(buildNewComponentLayoutModel(hero, 'card')));
    store.dispatch(replaceNode(buildNewComponentLayoutModel(hero, 'placed')));
    const [card, grid] = present().layout[0].components;
    expect(card).toEqual(component('card', 'no_code.hero@v1'));
    expect(grid.slots[0].components[0]).toEqual({
      ...component('placed', 'no_code.hero@v1'),
      placement: placed.placement,
    });
    expect(present().model).toEqual({
      card: { resolved: {}, source: {} },
      placed: { resolved: {}, source: {} },
    });

    undo();
    expect(present().layout[0].components[0]).toEqual(
      component('card', 'no_code.hero@v1'),
    );
    expect(present().model.placed).toEqual(initialModel.placed);
  });

  it('moves the slots of a replaced selection to the instance', () => {
    // The card and its heading host slots of the component being edited.
    // The new component has only one of them.
    const wrapper = {
      id: 'no_code.wrapper',
      version: 'v1',
      propSources: {},
      metadata: { slots: { aside: { title: 'Aside' } } },
    } as unknown as CanvasComponent;
    store.dispatch(
      setNoCodeComponentProps({
        ...select(),
        slots: {
          ...select().slots,
          aside: {
            label: 'Aside',
            componentUuid: 'heading',
            slotName: 'content',
          },
        },
      }),
    );

    store.dispatch(replaceNode(buildNewComponentLayoutModel(wrapper, 'card')));
    expect(select().slots).toEqual({
      aside: { label: 'Aside', componentUuid: 'card', slotName: 'aside' },
    });

    undo();
    expect(Object.keys(select().slots)).toEqual(['footer', 'aside']);
  });

  it('removes the slots of a deleted component', () => {
    store.dispatch(deleteNode('card'));
    expect(select().slots).toEqual({});
  });

  it('clears the definition for other layouts', async () => {
    await load({}, buildLayout(), false);
    expect(selectNoCodeComponent(store.getState())).toBeUndefined();
  });
});
