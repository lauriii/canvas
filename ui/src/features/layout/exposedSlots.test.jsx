import { Provider } from 'react-redux';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it } from 'vitest';
import { DropdownMenu, Theme } from '@radix-ui/themes';
import {
  act,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { makeStore } from '@/app/store';
import {
  CANVAS_SLOT_EMPTY_MARKER_ID,
  countExposedSlots,
  exposedSlotsToServer,
  filterNonMarkerComponents,
  findExposedSlotEntry,
  findExposedSlotsInSubtree,
  findSlotNestingConflict,
  getSlotFieldErrorMessage,
  getSlotRegionState,
  isEmptySlotMarkerNode,
  isInheritedSlotRegion,
} from '@/features/layout/exposedSlots';
import DeleteComponentWithExposedSlotsDialog from '@/features/layout/exposeSlot/DeleteComponentWithExposedSlotsDialog';
import {
  addExposedSlot,
  deleteComponentAndExposedSlots,
  deleteNode,
  duplicateNode,
  insertNodes,
  overrideSlotDefaultContent,
  removeExposedSlot,
  revertSlotOverride,
  selectExposedSlots,
  selectIsPerContentMode,
  selectLayout,
  selectNoCodeComponent,
  selectSlotOverrides,
  setInitialLayoutModel,
  setPreviewSlotOverrides,
  updateExposedSlotLabel,
} from '@/features/layout/layoutModelSlice';
import { SlotContextMenuContent } from '@/features/layout/preview/SlotContextMenu';
import ComponentSlots from '@/features/no-code-component/ComponentSlots';
import NoCodeComponentPanel from '@/features/no-code-component/NoCodeComponentPanel';
import useNoCodeComponentSync from '@/features/no-code-component/useNoCodeComponentSync';
import {
  selectDialogOpen,
  setDialogWithDataOpen,
} from '@/features/ui/dialogSlice';
import {
  EditorFrameContext,
  selectSelectedComponentUuid,
  setEditorFrameContext,
  setSelection,
  UndoRedoActionCreators,
} from '@/features/ui/uiSlice';
import {
  deriveSlotFieldName,
  validateSlotFieldName,
} from '@/features/validation/validation';
import useOverrideSlot from '@/hooks/useOverrideSlot';
import useProtectedDeleteNode from '@/hooks/useProtectedDeleteNode';
import { componentAndLayoutApi } from '@/services/componentAndLayout';
import { patternApi } from '@/services/patterns';

// The expose/detach *dialog* UI coverage (the single "Slot field" Select that
// defaults to reusing an existing field, the "Add new slot…" create path, and
// Disable editing) lives in the Playwright spec
// tests/src/Playwright/tests/isolatedPerTest/exposeSlot.spec.ts, because those
// dialogs now depend on the slot-field candidate/create APIs. This file keeps
// the pure helper, reducer and per-content coverage.

// A minimal layout with one component hosting one empty slot.
const buildLayoutModel = () => ({
  layout: [
    {
      name: 'Content',
      id: 'content',
      nodeType: 'region',
      components: [
        {
          nodeType: 'component',
          uuid: 'comp-1',
          type: 'sdc.canvas_test_all_props@1',
          slots: [
            {
              nodeType: 'slot',
              id: 'comp-1/the_body',
              name: 'the_body',
              components: [],
            },
          ],
        },
      ],
    },
  ],
  model: { 'comp-1': { resolved: {} } },
});

const renderWith = (store, ui) =>
  render(
    <Provider store={store}>
      <MemoryRouter>
        <Theme
          accentColor="blue"
          hasBackground={false}
          panelBackground="solid"
          appearance="light"
        >
          {ui}
        </Theme>
      </MemoryRouter>
    </Provider>,
  );

describe('deriveSlotFieldName', () => {
  it('derives a canvas_slot_-prefixed field machine name from a label', () => {
    expect(deriveSlotFieldName('My Hero')).toBe('canvas_slot_my_hero');
    expect(deriveSlotFieldName('  Featured   Area!! ')).toBe(
      'canvas_slot_featured_area',
    );
    expect(deriveSlotFieldName('Call-to-Action')).toBe(
      'canvas_slot_call_to_action',
    );
    expect(deriveSlotFieldName('123 Go')).toBe('canvas_slot_123_go');
  });

  it('returns an empty string when no valid suffix remains', () => {
    expect(deriveSlotFieldName('!!!')).toBe('');
    expect(deriveSlotFieldName('   ')).toBe('');
  });
});

describe('validateSlotFieldName', () => {
  it('accepts valid slot field names', () => {
    expect(validateSlotFieldName('canvas_slot_my_hero')).toBe('');
    expect(validateSlotFieldName('canvas_slot_hero')).toBe('');
    expect(validateSlotFieldName('canvas_slot_abc')).toBe('');
  });

  it('requires a value', () => {
    expect(validateSlotFieldName('')).toBe('Machine name is required.');
    expect(validateSlotFieldName('   ')).toBe('Machine name is required.');
  });

  it('requires the canvas_slot_ prefix', () => {
    expect(validateSlotFieldName('my_hero')).toBe(
      'Machine name must start with "canvas_slot_".',
    );
  });

  it('rejects invalid patterns', () => {
    // Trailing underscore not allowed.
    expect(validateSlotFieldName('canvas_slot_hero_')).not.toBe('');
    // Uppercase / special characters not allowed.
    expect(validateSlotFieldName('canvas_slot_Hero')).not.toBe('');
    expect(validateSlotFieldName('canvas_slot_he ro')).not.toBe('');
  });

  it('enforces the 32-character limit', () => {
    // 'canvas_slot_' (12) + 21 chars = 33, over the 32-char field-name cap.
    expect(validateSlotFieldName(`canvas_slot_${'a'.repeat(21)}`)).not.toBe('');
  });

  it('enforces uniqueness within the template', () => {
    expect(
      validateSlotFieldName('canvas_slot_hero', [
        'canvas_slot_hero',
        'canvas_slot_footer',
      ]),
    ).toBe('This machine name is already in use in this template.');
    expect(
      validateSlotFieldName('canvas_slot_sidebar', [
        'canvas_slot_hero',
        'canvas_slot_footer',
      ]),
    ).toBe('');
  });
});

describe('exposedSlots helpers', () => {
  it('describes a failed slot field request from the server response', () => {
    const fallback = 'Could not create the slot field.';
    // A 4xx response carries the reason, e.g. an existing field (409).
    expect(
      getSlotFieldErrorMessage(
        {
          status: 409,
          data: { errors: ['The article bundle already has a field_x field.'] },
        },
        fallback,
      ),
    ).toBe('The article bundle already has a field_x field.');
    // A successful response that is not JSON: the field was created.
    expect(
      getSlotFieldErrorMessage(
        {
          status: 'PARSING_ERROR',
          originalStatus: 201,
          data: 'Notice: something<br>{"fieldName":"field_x"}',
          error: 'SyntaxError',
        },
        fallback,
      ),
    ).toBe(
      'The slot field was created, but the response could not be read. Select it in the slot field list.',
    );
    // Anything else names no cause.
    expect(
      getSlotFieldErrorMessage(
        { status: 'FETCH_ERROR', error: 'TypeError: Failed to fetch' },
        fallback,
      ),
    ).toBe(fallback);
    expect(
      getSlotFieldErrorMessage(
        { status: 500, data: { message: 'Database error.' } },
        fallback,
      ),
    ).toBe(fallback);
  });

  const sliceShape = {
    hero: {
      label: 'Hero',
      slotName: 'the_body',
      componentUuid: 'comp-1',
    },
    footer: {
      label: 'Footer',
      slotName: 'the_footer',
      componentUuid: 'comp-2',
    },
  };

  it('converts the slice shape to the server shape', () => {
    const server = exposedSlotsToServer(sliceShape);
    expect(server.hero).toEqual({
      component_uuid: 'comp-1',
      slot_name: 'the_body',
      label: 'Hero',
    });
    expect(server.footer).toEqual({
      component_uuid: 'comp-2',
      slot_name: 'the_footer',
      label: 'Footer',
    });
  });

  it('finds an exposed slot by host component + slot name', () => {
    expect(
      findExposedSlotEntry(sliceShape, 'comp-1', 'the_body')?.fieldName,
    ).toBe('hero');
    expect(findExposedSlotEntry(sliceShape, 'comp-1', 'nope')).toBe(null);
    expect(findExposedSlotEntry(undefined, 'comp-1', 'the_body')).toBe(null);
  });

  it('counts the exposed slots in a server-side map', () => {
    expect(countExposedSlots(exposedSlotsToServer(sliceShape))).toBe(2);
    expect(countExposedSlots(undefined)).toBe(0);
  });

  it('finds nesting conflicts blocking a slot exposure in both directions', () => {
    // outer (comp-1/the_body, exposed as "hero") hosts inner (comp-3), whose
    // own slot is the exposure candidate.
    const layout = [
      {
        name: 'Content',
        id: 'content',
        nodeType: 'region',
        components: [
          {
            nodeType: 'component',
            uuid: 'comp-1',
            type: 'sdc.canvas_test_all_props@1',
            slots: [
              {
                nodeType: 'slot',
                id: 'comp-1/the_body',
                name: 'the_body',
                components: [
                  {
                    nodeType: 'component',
                    uuid: 'comp-3',
                    type: 'sdc.canvas_test_all_props@1',
                    slots: [
                      {
                        nodeType: 'slot',
                        id: 'comp-3/the_body',
                        name: 'the_body',
                        components: [],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ];
    const innerSlot = layout[0].components[0].slots[0].components[0].slots[0];
    const outerSlot = layout[0].components[0].slots[0];
    const exposedOuter = { hero: sliceShape.hero };
    const exposedInner = {
      inner: { label: 'Inner', slotName: 'the_body', componentUuid: 'comp-3' },
    };

    // Exposing the inner slot while the outer is exposed: blocked ('inside').
    const inside = findSlotNestingConflict(
      exposedOuter,
      layout,
      innerSlot,
      'comp-3',
    );
    expect(inside?.direction).toBe('inside');
    expect(inside?.fieldName).toBe('hero');

    // Exposing the outer slot while the inner is exposed: blocked ('contains').
    const contains = findSlotNestingConflict(
      exposedInner,
      layout,
      outerSlot,
      'comp-1',
    );
    expect(contains?.direction).toBe('contains');
    expect(contains?.fieldName).toBe('inner');

    // A sibling-hosted exposed slot does not block, nor does an empty map.
    expect(
      findSlotNestingConflict(
        { footer: sliceShape.footer },
        layout,
        innerSlot,
        'comp-3',
      ),
    ).toBe(null);
    expect(
      findSlotNestingConflict(undefined, layout, innerSlot, 'comp-3'),
    ).toBe(null);
  });

  it('finds exposed slots hosted anywhere within a component subtree', () => {
    const { layout } = buildLayoutModel();
    const component = layout[0].components[0];
    const found = findExposedSlotsInSubtree(
      { hero: sliceShape.hero },
      component,
    );
    expect(found).toHaveLength(1);
    expect(found[0].fieldName).toBe('hero');
    // A slot hosted by a different component is not matched.
    expect(
      findExposedSlotsInSubtree({ footer: sliceShape.footer }, component),
    ).toHaveLength(0);
  });
});

describe('layoutModelSlice exposed-slot reducers', () => {
  let store;

  beforeEach(() => {
    store = makeStore({});
    store.dispatch(
      setInitialLayoutModel({ ...buildLayoutModel(), updatePreview: false }),
    );
  });

  it('adds, relabels and detaches an exposed slot', () => {
    store.dispatch(
      addExposedSlot({
        fieldName: 'hero',
        label: 'Hero',
        slotName: 'the_body',
        componentUuid: 'comp-1',
      }),
    );
    expect(selectExposedSlots(store.getState()).hero).toEqual({
      label: 'Hero',
      slotName: 'the_body',
      componentUuid: 'comp-1',
    });

    store.dispatch(
      updateExposedSlotLabel({ fieldName: 'hero', label: 'Hero area' }),
    );
    expect(selectExposedSlots(store.getState()).hero.label).toBe('Hero area');

    // Disable editing deletes the working-set entry; the backing field and any
    // per-entity content survive on the server.
    store.dispatch(removeExposedSlot('hero'));
    expect(selectExposedSlots(store.getState())).not.toHaveProperty('hero');
  });

  it('deletes a hosting component and its exposed slot together', () => {
    store.dispatch(
      addExposedSlot({
        fieldName: 'hero',
        label: 'Hero',
        slotName: 'the_body',
        componentUuid: 'comp-1',
      }),
    );

    store.dispatch(
      deleteComponentAndExposedSlots({ uuid: 'comp-1', fieldNames: ['hero'] }),
    );

    const layout = selectLayout(store.getState());
    expect(layout[0].components).toHaveLength(0);
    expect(selectExposedSlots(store.getState())).not.toHaveProperty('hero');
  });

  it('undoes a delete after the preview slot overrides are updated', () => {
    const layoutModel = buildLayoutModel();
    layoutModel.layout[0].components.push({
      nodeType: 'component',
      uuid: 'comp-2',
      type: 'sdc.canvas_test_all_props@1',
      slots: [],
    });
    layoutModel.model['comp-2'] = { resolved: {} };
    store.dispatch(
      setInitialLayoutModel({ ...layoutModel, updatePreview: false }),
    );

    store.dispatch(deleteNode('comp-1'));
    expect(selectLayout(store.getState())[0].components).toHaveLength(1);

    // The response to the preview update sets the slot overrides, then other
    // slices update.
    store.dispatch(setPreviewSlotOverrides({}));
    store.dispatch(setSelection({ items: [] }));

    store.dispatch(UndoRedoActionCreators.undo('layoutModel'));
    expect(selectLayout(store.getState())[0].components).toHaveLength(2);
  });
});

describe('DeleteComponentWithExposedSlotsDialog', () => {
  let store;

  beforeEach(() => {
    store = makeStore({});
    store.dispatch(
      setInitialLayoutModel({ ...buildLayoutModel(), updatePreview: false }),
    );
    store.dispatch(
      addExposedSlot({
        fieldName: 'hero',
        label: 'Hero',
        slotName: 'the_body',
        componentUuid: 'comp-1',
      }),
    );
    store.dispatch(
      setDialogWithDataOpen({
        operation: 'deleteComponentWithExposedSlots',
        data: {
          componentUuid: 'comp-1',
          componentName: 'Test component',
          fieldNames: ['hero'],
          labels: ['Hero'],
        },
      }),
    );
    renderWith(store, <DeleteComponentWithExposedSlotsDialog />);
  });

  it('names the hosted slot and deletes component + slot on confirm', async () => {
    expect(
      await screen.findByText(/hosts editable slot “Hero”/),
    ).toBeInTheDocument();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Delete' }),
    );
    expect(selectLayout(store.getState())[0].components).toHaveLength(0);
    expect(selectExposedSlots(store.getState())).not.toHaveProperty('hero');
  });
});

describe('component slot removal in the pattern editor', () => {
  let store;

  // The pattern editor of a no-code component whose "the_body" slot of
  // comp-1 is its "cards" slot. Only the slots in `publishedSlots` are
  // published.
  const setUpPatternEditor = async (publishedSlots) => {
    store = makeStore({});
    store.dispatch(setEditorFrameContext(EditorFrameContext.PATTERN));
    store.dispatch(
      setInitialLayoutModel({
        ...buildLayoutModel(),
        updatePreview: false,
        noCodeComponent: {
          props: {},
          required: [],
          slots: {
            cards: {
              label: 'Cards',
              slotName: 'the_body',
              componentUuid: 'comp-1',
            },
          },
        },
      }),
    );
    await store.dispatch(
      patternApi.util.upsertQueryData('getPatterns', undefined, {
        card: {
          id: 'card',
          name: 'Card',
          synced: true,
          props: {},
          required: [],
          slots: publishedSlots,
        },
      }),
    );
  };

  const PatternEditor = ({ children }) => (
    <Provider store={store}>
      <MemoryRouter initialEntries={['/component/card']}>
        <Theme>
          <Routes>
            <Route path="/component/:patternId" element={children} />
          </Routes>
        </Theme>
      </MemoryRouter>
    </Provider>
  );

  const publishedCards = {
    cards: { label: 'Cards', component_uuid: 'comp-1', slot_name: 'the_body' },
  };

  // Deleting the host of a published slot loses content on pages, so it is
  // confirmed. A draft slot is removed right away.
  it.each([
    ['confirms deleting', publishedCards, true],
    ['deletes right away', {}, false],
  ])(
    '%s a component that hosts a component slot',
    async (_, publishedSlots, confirms) => {
      await setUpPatternEditor(publishedSlots);
      const { result } = renderHook(() => useProtectedDeleteNode(), {
        wrapper: PatternEditor,
      });

      let deferred;
      act(() => {
        deferred = result.current('comp-1');
      });
      expect(deferred).toBe(confirms);
      if (confirms) {
        expect(selectLayout(store.getState())[0].components).toHaveLength(1);
        const { open, data } = selectDialogOpen(
          store.getState(),
        ).deleteComponentWithExposedSlots;
        expect(open).toBe(true);
        expect(data).toMatchObject({
          componentUuid: 'comp-1',
          fieldNames: ['cards'],
          labels: ['Cards'],
          isComponentSlots: true,
        });

        render(<DeleteComponentWithExposedSlotsDialog />, {
          wrapper: PatternEditor,
        });
        expect(
          await screen.findByText(
            'It holds the component slot “Cards”. Pages lose the content in that slot.',
          ),
        ).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
      }
      expect(selectLayout(store.getState())[0].components).toHaveLength(0);
      expect(selectNoCodeComponent(store.getState()).slots).toEqual({});
    },
  );

  // The Component panel's slots, edited with the code editor's slots UI.
  const SlotsPanel = () => {
    const { isLoaded, slotNameErrors } = useNoCodeComponentSync();
    return isLoaded ? <ComponentSlots nameErrors={slotNameErrors} /> : null;
  };

  const upsertComponents = (slotTitle) =>
    store.dispatch(
      componentAndLayoutApi.util.upsertQueryData('getComponents', undefined, {
        'sdc.canvas_test_all_props': {
          name: 'All props',
          metadata: { slots: { the_body: { title: slotTitle } } },
        },
      }),
    );

  it('locks a published slot, and removes it right away', async () => {
    await setUpPatternEditor(publishedCards);
    render(<SlotsPanel />, { wrapper: PatternEditor });

    expect(
      await screen.findByRole('textbox', { name: 'Slot name' }),
    ).toBeDisabled();
    expect(
      screen.getByText(/Published slots keep their name/),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Remove slot' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() =>
      expect(selectNoCodeComponent(store.getState()).slots).toEqual({}),
    );

    // Undo restores the slot, which is locked again.
    act(() => {
      store.dispatch(UndoRedoActionCreators.undo('layoutModel'));
    });
    expect(selectNoCodeComponent(store.getState()).slots).toHaveProperty(
      'cards',
    );
    expect(
      await screen.findByRole('textbox', { name: 'Slot name' }),
    ).toBeDisabled();
  });

  it('adds a slot that uses a free slot, named after it', async () => {
    await setUpPatternEditor({});
    await upsertComponents('Cards');
    render(<SlotsPanel />, { wrapper: PatternEditor });

    // The only slot in the tree is used.
    expect(await screen.findByRole('button', { name: 'Add' })).toBeDisabled();
    expect(screen.getByRole('combobox', { name: 'Uses' })).toHaveTextContent(
      'Cards (All props)',
    );

    await userEvent.click(screen.getByRole('button', { name: 'Remove slot' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    const nameField = screen.getByRole('textbox', { name: 'Slot name' });
    expect(nameField).toHaveValue('Cards');
    expect(screen.getByRole('combobox', { name: 'Uses' })).toHaveTextContent(
      'Cards (All props)',
    );
    await waitFor(() =>
      expect(selectNoCodeComponent(store.getState()).slots).toEqual({
        cards: {
          label: 'Cards',
          componentUuid: 'comp-1',
          slotName: 'the_body',
        },
      }),
    );

    // A name with less than 3 letters or numbers is not saved.
    await userEvent.clear(nameField);
    await userEvent.type(nameField, 'Ca');
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Use at least 3 letters or numbers.',
    );
  });

  it('names a slot by its component slot in its menu, which focuses its name', async () => {
    await setUpPatternEditor({});
    await upsertComponents('Body');
    const [component] = selectLayout(store.getState())[0].components;
    render(
      <>
        <NoCodeComponentPanel />
        <DropdownMenu.Root>
          <DropdownMenu.Trigger>
            <button>Slot menu</button>
          </DropdownMenu.Trigger>
          <SlotContextMenuContent
            slot={component.slots[0]}
            parentComponent={component}
            menuType="dropdown"
          />
        </DropdownMenu.Root>
      </>,
      { wrapper: PatternEditor },
    );
    const nameField = await screen.findByRole('textbox', { name: 'Slot name' });

    act(() => screen.getByRole('button', { name: 'Slot menu' }).focus());
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByRole('menu')).toHaveAttribute(
      'aria-label',
      'Context menu for slot Cards',
    );
    await userEvent.click(
      screen.getByRole('menuitem', { name: 'Edit component slot' }),
    );
    await waitFor(() =>
      expect(screen.queryByRole('menu')).not.toBeInTheDocument(),
    );
    // The menu does not move focus back to its trigger once it closes.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(nameField).toHaveFocus();
  });
});

// --- Per-content (slot-scoped) editing ------------------------------------

// A per-content layout: each exposed slot is its own top-level region node
// keyed by the backing field name, containing only entity-owned content.
// Template chrome is not part of the layout at all; the slot's template
// default ships as data in slotDefaults (for the override fork). Passing
// slotOverrides puts the store in per-content mode.
// @see ApiLayoutController per-content GET.
const buildPerContentModel = () => ({
  layout: [
    {
      name: 'Hero',
      id: 'hero',
      nodeType: 'region',
      components: [],
    },
  ],
  model: {},
  exposedSlots: {
    hero: {
      label: 'Hero',
      slotName: 'exposed_slot',
      componentUuid: 'host-1',
    },
  },
  slotOverrides: { hero: { overridden: false, empty: false } },
  emptySlotMarkerType: 'marker.empty_slot@0123456789abcdef',
  slotDefaults: {
    hero: {
      layout: [
        {
          nodeType: 'component',
          uuid: 'default-1',
          type: 'sdc.canvas_test_all_props@1',
          slots: [],
        },
      ],
      model: { 'default-1': { resolved: {} } },
    },
  },
});

// The components of the exposed slot's region in the current store state.
const exposedSlotComponents = (state) =>
  selectLayout(state).find((region) => region.id === 'hero').components;

describe('per-content mode helpers', () => {
  it('detects inherited slot regions', () => {
    const { exposedSlots, slotOverrides, slotDefaults } =
      buildPerContentModel();
    // Not overridden + a template default exists: inherited.
    expect(
      isInheritedSlotRegion('hero', exposedSlots, slotOverrides, slotDefaults),
    ).toBe(true);
    // Overridden: not inherited.
    expect(
      isInheritedSlotRegion(
        'hero',
        exposedSlots,
        { hero: { overridden: true, empty: false } },
        slotDefaults,
      ),
    ).toBe(false);
    // No template default: an ordinary empty area, not inherited.
    expect(
      isInheritedSlotRegion('hero', exposedSlots, slotOverrides, {
        hero: null,
      }),
    ).toBe(false);
    // Not an exposed slot region at all.
    expect(
      isInheritedSlotRegion(
        'content',
        exposedSlots,
        slotOverrides,
        slotDefaults,
      ),
    ).toBe(false);
  });

  it('derives the slot region state', () => {
    const { exposedSlots, slotOverrides, slotDefaults } =
      buildPerContentModel();
    expect(
      getSlotRegionState('hero', exposedSlots, slotOverrides, slotDefaults),
    ).toBe('inherited');
    expect(
      getSlotRegionState(
        'hero',
        exposedSlots,
        { hero: { overridden: true, empty: true } },
        { hero: null },
      ),
    ).toBe('overridden');
    // No template default and not overridden: nothing to override.
    expect(
      getSlotRegionState('hero', exposedSlots, slotOverrides, { hero: null }),
    ).toBe('empty');
    expect(
      getSlotRegionState('content', exposedSlots, slotOverrides, slotDefaults),
    ).toBeNull();
  });

  it('recognizes and filters the empty slot marker', () => {
    const marker = {
      nodeType: 'component',
      uuid: 'm',
      type: `${CANVAS_SLOT_EMPTY_MARKER_ID}@0123456789abcdef`,
      slots: [],
    };
    const ordinary = {
      nodeType: 'component',
      uuid: 'c-1',
      type: 'sdc.canvas_test_all_props@1',
      slots: [],
    };
    expect(isEmptySlotMarkerNode(marker)).toBe(true);
    expect(isEmptySlotMarkerNode(ordinary)).toBe(false);
    expect(
      filterNonMarkerComponents([marker, ordinary]).map((c) => c.uuid),
    ).toEqual(['c-1']);
  });
});

describe('per-content override reducers', () => {
  let store;

  beforeEach(() => {
    store = makeStore({});
    store.dispatch(
      setInitialLayoutModel({
        ...buildPerContentModel(),
        updatePreview: false,
      }),
    );
  });

  it('enters per-content mode from the slot-scoped GET', () => {
    expect(selectIsPerContentMode(store.getState())).toBe(true);
    expect(selectSlotOverrides(store.getState()).hero).toEqual({
      overridden: false,
      empty: false,
    });
    // The template default is data, not layout: it is stored aside and its
    // UUID appears nowhere in the editable layout or model.
    expect(
      store.getState().layoutModel.present.slotDefaults.hero.layout,
    ).toHaveLength(1);
    expect(exposedSlotComponents(store.getState())).toHaveLength(0);
    expect(store.getState().layoutModel.present.model).not.toHaveProperty(
      'default-1',
    );
  });

  it('forks the default to fresh, editable UUIDs and marks it overridden', () => {
    store.dispatch(overrideSlotDefaultContent('hero'));

    const components = exposedSlotComponents(store.getState());
    expect(components).toHaveLength(1);
    // Fresh UUID: no longer the template default's UUID.
    expect(components[0].uuid).not.toBe('default-1');
    // Its model was copied under the new UUID; the template default's UUID
    // stays out of the editable model.
    expect(store.getState().layoutModel.present.model).toHaveProperty(
      components[0].uuid,
    );
    expect(store.getState().layoutModel.present.model).not.toHaveProperty(
      'default-1',
    );
    // The slot is now overridden and not empty.
    expect(selectSlotOverrides(store.getState()).hero).toEqual({
      overridden: true,
      empty: false,
    });
  });

  it('forks the default on a first drop into a still-defaulted exposed slot', () => {
    store.dispatch(
      insertNodes({
        to: [0, 0],
        useUUID: 'new-1',
        layoutModel: {
          layout: [
            {
              nodeType: 'component',
              uuid: 'new-1',
              type: 'sdc.canvas_test_all_props@1',
              slots: [],
            },
          ],
          model: { 'new-1': { resolved: {} } },
        },
      }),
    );

    const components = exposedSlotComponents(store.getState());
    const uuids = components.map((c) => c.uuid);
    // The dropped component landed, and the default was forked to a fresh UUID.
    expect(uuids).toContain('new-1');
    expect(uuids).not.toContain('default-1');
    expect(components).toHaveLength(2);
    expect(selectSlotOverrides(store.getState()).hero.overridden).toBe(true);
  });

  it('materializes an override directly when the slot has no default', () => {
    store = makeStore({});
    store.dispatch(
      setInitialLayoutModel({
        ...buildPerContentModel(),
        slotDefaults: { hero: null },
        updatePreview: false,
      }),
    );

    store.dispatch(
      insertNodes({
        to: [0, 0],
        useUUID: 'new-1',
        layoutModel: {
          layout: [
            {
              nodeType: 'component',
              uuid: 'new-1',
              type: 'sdc.canvas_test_all_props@1',
              slots: [],
            },
          ],
          model: { 'new-1': { resolved: {} } },
        },
      }),
    );

    const components = exposedSlotComponents(store.getState());
    expect(components.map((c) => c.uuid)).toEqual(['new-1']);
    expect(selectSlotOverrides(store.getState()).hero.overridden).toBe(true);
  });

  it('reverts an override, clearing the entity content so the default returns on save', () => {
    store.dispatch(overrideSlotDefaultContent('hero'));
    const forkedUuid = exposedSlotComponents(store.getState())[0].uuid;

    store.dispatch(revertSlotOverride('hero'));

    // The slot is cleared (no marker) => inherit the default on save.
    expect(exposedSlotComponents(store.getState())).toHaveLength(0);
    expect(selectSlotOverrides(store.getState()).hero).toEqual({
      overridden: false,
      empty: false,
    });
    // The override content's model was removed.
    expect(store.getState().layoutModel.present.model).not.toHaveProperty(
      forkedUuid,
    );
  });

  it('keeps an emptied override empty (marker), distinct from reverting', () => {
    store.dispatch(overrideSlotDefaultContent('hero'));
    const forkedUuid = exposedSlotComponents(store.getState())[0].uuid;

    store.dispatch(deleteNode(forkedUuid));

    const components = exposedSlotComponents(store.getState());
    // The last real component is replaced by exactly one empty slot marker.
    expect(components).toHaveLength(1);
    expect(isEmptySlotMarkerNode(components[0])).toBe(true);
    expect(selectSlotOverrides(store.getState()).hero).toEqual({
      overridden: true,
      empty: true,
    });
  });

  it('uses the marker type emitted by the server for an empty override', () => {
    store.dispatch(
      setInitialLayoutModel({
        ...buildPerContentModel(),
        emptySlotMarkerType: 'marker.empty_slot@fedcba9876543210',
        updatePreview: false,
      }),
    );
    store.dispatch(overrideSlotDefaultContent('hero'));
    store.dispatch(deleteNode(exposedSlotComponents(store.getState())[0].uuid));

    expect(exposedSlotComponents(store.getState())[0].type).toBe(
      'marker.empty_slot@fedcba9876543210',
    );
  });

  it('drops the marker when content is added back to an empty override', () => {
    store.dispatch(overrideSlotDefaultContent('hero'));
    const forkedUuid = exposedSlotComponents(store.getState())[0].uuid;
    store.dispatch(deleteNode(forkedUuid));
    // Sanity: it is now an empty override (marker present).
    expect(
      isEmptySlotMarkerNode(exposedSlotComponents(store.getState())[0]),
    ).toBe(true);

    store.dispatch(
      insertNodes({
        to: [0, 0],
        useUUID: 'new-2',
        layoutModel: {
          layout: [
            {
              nodeType: 'component',
              uuid: 'new-2',
              type: 'sdc.canvas_test_all_props@1',
              slots: [],
            },
          ],
          model: { 'new-2': { resolved: {} } },
        },
      }),
    );

    const components = exposedSlotComponents(store.getState());
    expect(components.map((c) => c.uuid)).toEqual(['new-2']);
    expect(components.some((c) => isEmptySlotMarkerNode(c))).toBe(false);
    expect(selectSlotOverrides(store.getState()).hero).toEqual({
      overridden: true,
      empty: false,
    });
  });
});

describe('useOverrideSlot', () => {
  it('selects the first forked component after an override', () => {
    const store = makeStore({});
    store.dispatch(
      setInitialLayoutModel({
        ...buildPerContentModel(),
        updatePreview: false,
      }),
    );
    // The inherited slot is selected as a whole.
    store.dispatch(
      setSelection({ items: ['host-1/exposed_slot'], consecutive: true }),
    );
    const { result } = renderHook(() => useOverrideSlot(), {
      wrapper: ({ children }) => (
        <Provider store={store}>
          <MemoryRouter>{children}</MemoryRouter>
        </Provider>
      ),
    });

    act(() => result.current('hero'));

    const forkedUuid = exposedSlotComponents(store.getState())[0].uuid;
    expect(forkedUuid).not.toBe('default-1');
    expect(selectSelectedComponentUuid(store.getState())).toBe(forkedUuid);
  });
});
