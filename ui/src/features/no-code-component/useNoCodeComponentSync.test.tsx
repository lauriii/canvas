import { Provider } from 'react-redux';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';

import { makeStore } from '@/app/store';
import {
  addProp,
  addSlot,
  removeProp,
  removeSlot,
  reorderSlots,
  selectCodeComponentProperty,
  selectInitialSlotIds,
  selectSavedPropIds,
  updateProp,
  updateSlot,
} from '@/features/code-editor/codeEditorSlice';
import {
  DUPLICATE_PROP_NAME_MESSAGE,
  DUPLICATE_SLOT_NAME_MESSAGE,
  getPropNameErrors,
  MISSING_PROP_NAME_MESSAGE,
  PROP_NAME_WITHOUT_LETTERS_MESSAGE,
} from '@/features/code-editor/utils/utils';
import {
  NodeType,
  selectNoCodeComponent,
  setInitialLayoutModel,
  setNoCodeComponentProps,
} from '@/features/layout/layoutModelSlice';
import {
  noCodeComponentFromServer,
  RETIRED_PROP_NAME_MESSAGE,
  RETIRED_SLOT_NAME_MESSAGE,
  SLOT_NAME_LENGTH_MESSAGE,
} from '@/features/no-code-component/noCodeComponent';
import useNoCodeComponentSync from '@/features/no-code-component/useNoCodeComponentSync';
import { UndoRedoActionCreators } from '@/features/ui/uiSlice';

import type { PropsWithChildren } from 'react';
import type {
  ComponentPropSource,
  EvaluatedComponentModel,
  NoCodeComponentDefinition,
} from '@/features/layout/layoutModelSlice';
import type { PatternComponentDefinition } from '@/types/Pattern';

const serverDefinition: PatternComponentDefinition = {
  synced: true,
  props: {
    heading: { title: 'Heading', type: 'string', examples: ['Hello'] },
  },
  required: ['heading'],
  slots: {},
};

vi.mock('react-router', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useParams: () => ({ patternId: 'card' }),
}));

// The "heading" prop is not published yet, so its name can be changed.
const patternsQuery = vi.hoisted(() => ({
  data: {
    card: {
      synced: true,
      props: {} as Record<string, unknown>,
      slots: {} as Record<string, unknown>,
    },
  },
  isLoading: false,
}));

vi.mock('@/services/patterns', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetPatternsQuery: () => patternsQuery,
}));

const linkedSource: Record<string, ComponentPropSource> = {
  title: { sourceType: 'component-prop', prop: 'heading' },
};

const footerSlot = {
  label: 'Footer',
  componentUuid: 'card',
  slotName: 'footer',
};

describe('useNoCodeComponentSync', () => {
  let store: ReturnType<typeof makeStore>;
  const definition = () =>
    selectNoCodeComponent(store.getState()) as NoCodeComponentDefinition;
  const titleSource = () =>
    (
      store.getState().layoutModel.present.model as Record<
        string,
        EvaluatedComponentModel
      >
    ).card.source;
  const undoSteps = () => store.getState().layoutModel.past.length;
  const editorProps = () =>
    selectCodeComponentProperty('props')(store.getState());
  const editorSlots = () =>
    selectCodeComponentProperty('slots')(store.getState());
  const headingPropId = () => editorProps()[0].id;
  const dispatch = (action: Parameters<typeof store.dispatch>[0]) => {
    act(() => {
      store.dispatch(action);
    });
  };
  // Lets the typing pause.
  const pause = () => {
    act(() => {
      vi.advanceTimersByTime(1000);
    });
  };
  const undo = () => dispatch(UndoRedoActionCreators.undo('layoutModel'));
  const update = (
    id: string,
    updates: Parameters<typeof updateProp>[0]['updates'],
  ) => {
    dispatch(updateProp({ id, updates }));
    pause();
  };
  const addNewProp = () => {
    dispatch(addProp());
    return editorProps()[1].id;
  };

  const renderSync = async () => {
    const rendered = renderHook(() => useNoCodeComponentSync(), {
      wrapper: ({ children }: PropsWithChildren) => (
        <Provider store={store}>{children}</Provider>
      ),
    });
    await waitFor(() => expect(rendered.result.current.isLoaded).toBe(true));
    return rendered;
  };

  beforeEach(() => {
    patternsQuery.data = { card: { synced: true, props: {}, slots: {} } };
    vi.useFakeTimers({ shouldAdvanceTime: true });
    store = makeStore({});
    store.dispatch(
      setInitialLayoutModel({
        layout: [
          {
            nodeType: NodeType.Region,
            id: 'content',
            name: 'Content',
            components: [
              {
                nodeType: NodeType.Component,
                uuid: 'card',
                type: 'sdc.canvas_test.card@a',
                slots: ['footer', 'aside'].map((name) => ({
                  nodeType: NodeType.Slot,
                  id: `card/${name}`,
                  name,
                  components: [],
                })),
              },
            ],
          },
        ],
        model: { card: { source: linkedSource, resolved: {} } },
        updatePreview: false,
        noCodeComponent: noCodeComponentFromServer(serverDefinition),
      }),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ['cleared', '', MISSING_PROP_NAME_MESSAGE],
    ['without letters', '!!!', PROP_NAME_WITHOUT_LETTERS_MESSAGE],
  ])(
    'keeps a prop and its links while its name is %s',
    async (_, name, error) => {
      const { result } = await renderSync();
      const stepsBefore = undoSteps();

      update(headingPropId(), { name });
      expect(
        getPropNameErrors(
          editorProps(),
          result.current.reservedPropNames,
          result.current.namedPropIds,
        ).get(headingPropId()),
      ).toBe(error);
      expect(result.current.hasInvalidProps).toBe(true);
      expect(Object.keys(definition().props)).toEqual(['heading']);
      expect(definition().required).toEqual(['heading']);
      expect(titleSource()).toEqual(linkedSource);
      expect(undoSteps()).toBe(stepsBefore);

      // Naming it again renames the prop and relinks its inputs in one step.
      update(headingPropId(), { name: 'Title text' });
      expect(result.current.hasInvalidProps).toBe(false);
      expect(Object.keys(definition().props)).toEqual(['titleText']);
      expect(definition().required).toEqual(['titleText']);
      expect(titleSource().title).toEqual({
        sourceType: 'component-prop',
        prop: 'titleText',
      });
      expect(undoSteps()).toBe(stepsBefore + 1);

      undo();
      expect(Object.keys(definition().props)).toEqual(['heading']);
      expect(titleSource()).toEqual(linkedSource);
    },
  );

  it('saves the other props while a prop name is taken', async () => {
    const { result } = await renderSync();
    const stepsBefore = undoSteps();

    // A new prop that takes the name of another prop is not saved, but a
    // change to the example of that other prop is.
    const newId = addNewProp();
    update(newId, { name: 'Heading' });
    update(headingPropId(), { example: 'Bye' });
    expect(Object.keys(definition().props)).toEqual(['heading']);
    expect(definition().props.heading.examples).toEqual(['Bye']);
    expect(definition().required).toEqual(['heading']);
    expect(titleSource()).toEqual(linkedSource);
    expect(undoSteps()).toBe(stepsBefore + 1);

    // Once it has its own name, it is saved.
    update(newId, { name: 'Body' });
    expect(Object.keys(definition().props)).toEqual(['heading', 'body']);

    // A prop renamed to the name that a prop with an error keeps is held back
    // too, so both keep their saved version and their links.
    update(headingPropId(), { name: 'Body' });
    expect(
      getPropNameErrors(
        editorProps(),
        result.current.reservedPropNames,
        result.current.namedPropIds,
      ).get(newId),
    ).toBeDefined();
    expect(result.current.hasInvalidProps).toBe(true);
    expect(Object.keys(definition().props)).toEqual(['heading', 'body']);
    expect(titleSource()).toEqual(linkedSource);
    expect(undoSteps()).toBe(stepsBefore + 2);
  });

  it.each([
    // "123" would be reordered first and turned into a number key.
    ['not a valid machine name', [], '123', undefined, 'Count 2', 'count2'],
    // Published pages still have values for the removed "subtitle" prop.
    [
      'the name of a removed prop',
      ['subtitle'],
      'Subtitle',
      RETIRED_PROP_NAME_MESSAGE,
      'Subtitle 2',
      'subtitle2',
    ],
  ])(
    'does not save a new prop whose name is %s',
    async (_, retired, name, error, validName, machineName) => {
      Object.assign(patternsQuery.data.card, {
        retiredNames: { props: retired, slots: [] },
      });
      const { result } = await renderSync();
      const stepsBefore = undoSteps();

      const newId = addNewProp();
      update(newId, { name });
      expect(result.current.checkPropName(editorProps()[1])).toBe(error);
      expect(result.current.hasInvalidProps).toBe(true);
      expect(Object.keys(definition().props)).toEqual(['heading']);
      expect(titleSource()).toEqual(linkedSource);
      expect(undoSteps()).toBe(stepsBefore);

      update(newId, { name: validName });
      expect(result.current.hasInvalidProps).toBe(false);
      expect(Object.keys(definition().props)).toEqual(['heading', machineName]);
    },
  );

  it('unlinks the inputs of a prop whose type changes', async () => {
    await renderSync();
    const stepsBefore = undoSteps();

    update(headingPropId(), {
      type: 'integer',
      derivedType: 'integer',
      example: '0',
    });
    expect(definition().props.heading.type).toBe('integer');
    expect(titleSource().title).toBeUndefined();
    expect(undoSteps()).toBe(stepsBefore + 1);

    undo();
    expect(definition().props.heading.type).toBe('string');
    expect(titleSource()).toEqual(linkedSource);
  });

  it('locks published props right after a publish', async () => {
    const { result, rerender } = await renderSync();
    expect(selectSavedPropIds(store.getState())).toEqual([]);

    // Publishing fetches the patterns list again.
    patternsQuery.data = {
      card: { synced: true, props: serverDefinition.props, slots: {} },
    };
    rerender();
    const headingId = headingPropId();
    expect(selectSavedPropIds(store.getState())).toEqual([headingId]);

    // A new prop that takes the published name with another type gets an
    // error and is not saved.
    dispatch(removeProp({ propId: headingId }));
    pause();
    expect(definition().props).toEqual({});
    dispatch(addProp());
    const newId = headingPropId();
    update(newId, { name: 'Heading', type: 'integer', derivedType: 'integer' });
    expect(
      getPropNameErrors(
        editorProps(),
        result.current.reservedPropNames,
        result.current.namedPropIds,
        result.current.checkPropName,
      ).get(newId),
    ).toBe('This name was published as Text. Use another name.');
    expect(definition().props).toEqual({});
    expect(selectSavedPropIds(store.getState())).toEqual([headingId]);

    // Undo restores the published prop, which is locked again.
    undo();
    expect(Object.keys(definition().props)).toEqual(['heading']);
    expect(headingPropId()).toBe(headingId);
  });

  it('does not save a list prop until it has an option', async () => {
    const { result } = await renderSync();
    const stepsBefore = undoSteps();

    const columnsId = addNewProp();
    update(columnsId, {
      name: 'Columns',
      type: 'integer',
      derivedType: 'listInteger',
      enum: [{ value: '', label: '' }],
    });
    expect(Object.keys(definition().props)).toEqual(['heading']);
    expect(undoSteps()).toBe(stepsBefore);
    // The props UI reports missing options next to them, once they are left.
    expect(result.current.hasInvalidProps).toBe(false);

    // Changes to the other props are still saved.
    update(headingPropId(), { example: 'Bye' });
    expect(Object.keys(definition().props)).toEqual(['heading']);
    expect(definition().props.heading.examples).toEqual(['Bye']);
    expect(undoSteps()).toBe(stepsBefore + 1);

    update(columnsId, { enum: [{ value: '2', label: '2' }] });
    expect(definition().props.columns).toMatchObject({
      type: 'integer',
      enum: [2],
    });
  });

  describe('slots', () => {
    it('saves slots with props in one undo step, in their order', async () => {
      await renderSync();
      const stepsBefore = undoSteps();

      dispatch(addSlot({ name: 'Footer', target: 'card/footer' }));
      dispatch(addSlot({ name: 'Aside', target: 'card/aside' }));
      update(headingPropId(), { example: 'Bye' });
      expect(definition().slots).toEqual({
        footer: footerSlot,
        aside: { label: 'Aside', componentUuid: 'card', slotName: 'aside' },
      });
      expect(definition().props.heading.examples).toEqual(['Bye']);
      expect(undoSteps()).toBe(stepsBefore + 1);

      // A slot moves, and can use another slot in the tree.
      const [footerId, asideId] = editorSlots().map(({ id }) => id);
      dispatch(reorderSlots({ oldIndex: 1, newIndex: 0 }));
      pause();
      expect(Object.keys(definition().slots)).toEqual(['aside', 'footer']);

      // Undo loads the slots again, and they keep their IDs.
      undo();
      expect(editorSlots().map(({ id }) => id)).toEqual([footerId, asideId]);

      dispatch(removeSlot({ slotId: footerId }));
      pause();
      expect(Object.keys(definition().slots)).toEqual(['aside']);
    });

    it('does not save a slot with a taken, cleared, or removed name', async () => {
      Object.assign(patternsQuery.data.card, {
        retiredNames: { props: [], slots: ['sidebar'] },
      });
      const { result } = await renderSync();

      dispatch(addSlot({ name: 'Footer', target: 'card/footer' }));
      pause();
      const [footerId] = editorSlots().map(({ id }) => id);
      const rename = (name: string) => {
        dispatch(updateSlot({ id: footerId, updates: { name } }));
        pause();
      };

      // A slot cannot take a prop's name, and the prop shows the clash too.
      rename('Heading');
      expect(result.current.slotNameErrors.get(footerId)).toBe(
        DUPLICATE_PROP_NAME_MESSAGE,
      );
      expect(
        getPropNameErrors(editorProps(), result.current.reservedPropNames).get(
          headingPropId(),
        ),
      ).toBe(DUPLICATE_SLOT_NAME_MESSAGE);
      expect(Object.keys(definition().slots)).toEqual(['footer']);

      rename('');
      expect(result.current.slotNameErrors.get(footerId)).toBe(
        MISSING_PROP_NAME_MESSAGE,
      );
      rename('Sidebar');
      expect(result.current.slotNameErrors.get(footerId)).toBe(
        RETIRED_SLOT_NAME_MESSAGE,
      );
      expect(Object.keys(definition().slots)).toEqual(['footer']);

      rename('Side');
      expect(result.current.slotNameErrors.size).toBe(0);
      expect(Object.keys(definition().slots)).toEqual(['side']);

      // Two slots cannot share a name.
      dispatch(addSlot({ name: 'Side', target: 'card/aside' }));
      pause();
      const asideId = editorSlots()[1].id;
      expect(result.current.slotNameErrors.get(asideId)).toBe(
        DUPLICATE_SLOT_NAME_MESSAGE,
      );
      expect(Object.keys(definition().slots)).toEqual(['side']);
    });

    it('keeps a slot with a name error while saving its slot in the tree', async () => {
      const { result } = await renderSync();

      dispatch(addSlot({ name: 'Footer', target: 'card/footer' }));
      pause();
      const [footerId] = editorSlots().map(({ id }) => id);
      dispatch(
        updateSlot({
          id: footerId,
          updates: { name: 'Fo', target: 'card/aside' },
        }),
      );
      // A new slot without a name is never saved.
      dispatch(addSlot({ name: '', target: 'card/footer' }));
      pause();
      const [, newId] = editorSlots().map(({ id }) => id);
      // The slot keeps its saved name, but uses its new slot in the tree, so
      // no other slot can use the same one.
      expect(definition().slots).toEqual({
        footer: { ...footerSlot, slotName: 'aside' },
      });

      // A change elsewhere loads the slots again, and keeps both edits.
      dispatch(
        setNoCodeComponentProps({
          ...definition(),
          props: {
            heading: { ...definition().props.heading, examples: ['Bye'] },
          },
        }),
      );
      expect(editorSlots()).toEqual([
        expect.objectContaining({
          id: footerId,
          name: 'Fo',
          target: 'card/aside',
        }),
        expect.objectContaining({ id: newId, name: '', target: 'card/footer' }),
      ]);
      expect(result.current.slotNameErrors.get(footerId)).toBe(
        SLOT_NAME_LENGTH_MESSAGE,
      );
    });

    it('loads a slot added elsewhere, and locks published slots', async () => {
      const { rerender } = await renderSync();

      dispatch(
        setNoCodeComponentProps({
          ...definition(),
          slots: { footer: footerSlot },
        }),
      );
      expect(editorSlots()).toEqual([
        expect.objectContaining({ name: 'Footer', target: 'card/footer' }),
      ]);
      expect(selectInitialSlotIds(store.getState())).toEqual([]);

      // Publishing fetches the patterns list again.
      patternsQuery.data = {
        card: {
          synced: true,
          props: {},
          slots: {
            footer: {
              label: 'Footer',
              component_uuid: 'card',
              slot_name: 'footer',
            },
          },
        },
      };
      rerender();
      const [footerId] = editorSlots().map(({ id }) => id);
      expect(selectInitialSlotIds(store.getState())).toEqual([footerId]);

      // Undo restores a removed published slot, which is locked again.
      dispatch(removeSlot({ slotId: footerId }));
      pause();
      expect(definition().slots).toEqual({});
      undo();
      const [restoredId] = editorSlots().map(({ id }) => id);
      expect(selectInitialSlotIds(store.getState())).toEqual([restoredId]);
    });
  });
});
