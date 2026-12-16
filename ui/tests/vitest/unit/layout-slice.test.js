import { createElement } from 'react';
import { Provider } from 'react-redux';
import { act, renderHook } from '@testing-library/react';

import { makeStore } from '@/app/store';
import { useRespondToComponentFormUpdates } from '@/components/form/react-hook-form/fields/componentFormHandlers';
import {
  _addNewComponentToLayout,
  _linkPropToEntityValue,
  addLinkedPatternToLayout,
  deleteNode,
  detachLinkedPattern,
  duplicateNode,
  initialState,
  layoutModelSlice,
  moveNode,
  selectLayout,
  selectLayoutHistory,
  selectNodeCapability,
  selectNodeRegionStructure,
  selectPathStructure,
  selectPatternLinkCapability,
  selectRegionStructure,
  selectStyleCapability,
  setCapabilities,
  setInitialLayoutModel,
  setLayoutModel,
  shiftNode,
  sortNode,
  updateExistingComponentValues,
} from '@/features/layout/layoutModelSlice';
import { setPageData } from '@/features/pageData/pageDataSlice';
import {
  EditorFrameContext,
  selectSelection,
  selectUndoItem,
  setSelection,
  initialState as uiInitialState,
  UndoRedoActionCreators,
} from '@/features/ui/uiSlice';
import { componentAndLayoutApi } from '@/services/componentAndLayout';
import {
  endUpdateComponentRequest,
  previewApi,
  startUpdateComponentRequest,
} from '@/services/preview';
import { isAjaxing } from '@/utils/isAjaxing';

import layoutFixture from '../../fixtures/layout-default.json';

vi.mock('@/utils/isAjaxing', () => ({ isAjaxing: vi.fn() }));

let layout;

beforeEach(() => {
  layout = layoutFixture;
});

describe('Set layout model', () => {
  it('Should set model and layout', () => {
    const state = layoutModelSlice.reducer(
      initialState,
      setLayoutModel(layout),
    );
    expect(state.layout).to.eq(layout.layout);
    expect(state.model).to.eq(layout.model);
  });
});

describe('Delete node', () => {
  it('Should delete node', () => {
    expect(layout.layout[0].components).to.have.length(5);
    expect(layout.layout[0].components.map((item) => item.uuid)).to.deep.equal([
      'a7470350-deb2-4d9f-982c-464d356403d4',
      'static-static-card2df',
      'static-static-card3rr',
      'static-image-static-imageStyle-something7d',
      'ee07d472-a754-4427-b6d4-acfc6f92bbdc',
    ]);
    let state = layoutModelSlice.reducer(
      layout,
      deleteNode('static-static-card2df'),
    );
    expect(state.layout[0].components.length).to.eq(4);
    expect(state.layout[0].components.map((item) => item.uuid)).to.deep.equal([
      'a7470350-deb2-4d9f-982c-464d356403d4',
      'static-static-card3rr',
      'static-image-static-imageStyle-something7d',
      'ee07d472-a754-4427-b6d4-acfc6f92bbdc',
    ]);

    // Delete node with children
    // Check if all UUIDs of nested component(Two Column) exists before deletion
    const childUuids = [
      'ee07d472-a754-4427-b6d4-acfc6f92bbdc',
      '6f3224e2-cb61-46e4-a9e4-35b4d18f0a82',
      '3b709ed2-99d3-4db2-869d-ca426f69fbb9',
      'eaa37ee1-7d50-4041-b04c-c80bdbac3412',
    ];
    expect(
      Object.keys(state.model).filter((item) => childUuids.includes(item))
        .length,
    ).to.eq(4);
    state = layoutModelSlice.reducer(
      layout,
      deleteNode('ee07d472-a754-4427-b6d4-acfc6f92bbdc'),
    );
    expect(state.layout[0].components.length).to.eq(4);
    expect(state.layout[0].components.map((item) => item.uuid)).to.deep.equal([
      'a7470350-deb2-4d9f-982c-464d356403d4',
      'static-static-card2df',
      'static-static-card3rr',
      'static-image-static-imageStyle-something7d',
    ]);
    // To be double sure: check if all UUIDs of nested component(Two Column) should not exist after deletion
    expect(
      Object.keys(state.model).filter((item) => childUuids.includes(item))
        .length,
    ).to.eq(0);
    expect(Object.keys(state.model)).to.deep.equal([
      'static-image-udf7d',
      'static-static-card1ab',
      'static-static-card2df',
      'static-static-card3rr',
      'static-image-static-imageStyle-something7d',
      'a7470350-deb2-4d9f-982c-464d356403d4',
    ]);
  });
});

describe('Move node', () => {
  it('Should move node', () => {
    expect(layout.layout[0].components[0].slots[0].components.length).to.eq(2);
    expect(layout.layout[0].components[4].slots[0].components.length).to.eq(1);
    expect(
      layout.layout[0].components[0].slots[0].components[0].uuid,
    ).to.deep.equal('static-static-card1ab');
    const state = layoutModelSlice.reducer(
      layout,
      moveNode({
        uuid: 'static-static-card1ab',
        to: [0, 4, 0, 1],
      }),
    );
    expect(state.layout[0].components[0].slots[0].components.length).to.eq(1);
    expect(state.layout[0].components[4].slots[0].components.length).to.eq(2);
    expect(
      state.layout[0].components[4].slots[0].components.map(
        (item) => item.uuid,
      ),
    ).to.deep.equal([
      '6f3224e2-cb61-46e4-a9e4-35b4d18f0a82',
      'static-static-card1ab',
    ]);
  });
});

describe('Sort node', () => {
  it('Should sort node', () => {
    expect(layout.layout[0].components[0].slots[0].components[0].uuid).to.eq(
      'static-static-card1ab',
    );
    expect(layout.layout[0].components[0].slots[0].components[1].uuid).to.eq(
      'static-image-udf7d',
    );
    const state = layoutModelSlice.reducer(
      layout,
      sortNode({
        uuid: 'static-static-card1ab',
        to: 1,
      }),
    );
    expect(state.layout[0].components[0].slots[0].components[0].uuid).to.eq(
      'static-image-udf7d',
    );
    expect(state.layout[0].components[0].slots[0].components[1].uuid).to.eq(
      'static-static-card1ab',
    );
    expect(
      state.layout[0].components[0].slots[0].components.map(
        (item) => item.uuid,
      ),
    ).to.deep.equal(['static-image-udf7d', 'static-static-card1ab']);
  });
});

describe('Shift node down', () => {
  it('Should shift node', () => {
    expect(layout.layout[0].components[0].slots[0].components[0].uuid).to.eq(
      'static-static-card1ab',
    );
    expect(layout.layout[0].components[0].slots[0].components[1].uuid).to.eq(
      'static-image-udf7d',
    );
    const state = layoutModelSlice.reducer(
      layout,
      shiftNode({
        uuid: 'static-static-card1ab',
        direction: 'down',
      }),
    );
    expect(state.layout[0].components[0].slots[0].components[0].uuid).to.eq(
      'static-image-udf7d',
    );
    expect(state.layout[0].components[0].slots[0].components[1].uuid).to.eq(
      'static-static-card1ab',
    );
    expect(
      state.layout[0].components[0].slots[0].components.map(
        (item) => item.uuid,
      ),
    ).to.deep.equal(['static-image-udf7d', 'static-static-card1ab']);
  });
});

describe('Shift node up', () => {
  it('Should shift node', () => {
    expect(layout.layout[0].components[3].uuid).to.eq(
      'static-image-static-imageStyle-something7d',
    );
    expect(layout.layout[0].components[2].uuid).to.eq('static-static-card3rr');
    const state = layoutModelSlice.reducer(
      layout,
      shiftNode({
        uuid: 'static-image-static-imageStyle-something7d',
        direction: 'up',
      }),
    );
    expect(state.layout[0].components[3].uuid).to.eq('static-static-card3rr');
    expect(state.layout[0].components[2].uuid).to.eq(
      'static-image-static-imageStyle-something7d',
    );
    expect(state.layout[0].components.map((item) => item.uuid)).to.deep.equal([
      'a7470350-deb2-4d9f-982c-464d356403d4',
      'static-static-card2df',
      'static-image-static-imageStyle-something7d',
      'static-static-card3rr',
      'ee07d472-a754-4427-b6d4-acfc6f92bbdc',
    ]);
  });
});

describe('Undo/redo', () => {
  it('Should support undo when past state exists', () => {
    const store = makeStore({
      layoutModel: { present: layout, past: [initialState], future: [] },
      ui: uiInitialState,
    });
    let state = selectLayoutHistory(store.getState());
    expect(state.present).to.eq(layout);
    expect(state.past.length).to.eq(1);
    expect(state.future.length).to.eq(0);
    store.dispatch(UndoRedoActionCreators.undo('layoutModel'));

    state = selectLayoutHistory(store.getState());
    expect(state.present).to.eq(initialState);
    expect(state.past.length).to.eq(0);
    expect(state.future.length).to.eq(1);
  });

  it('Should support redo when future state exists', () => {
    const store = makeStore({
      layoutModel: { present: layout, past: [initialState], future: [] },
      ui: uiInitialState,
    });
    let state = selectLayoutHistory(store.getState());
    expect(state.present).to.eq(layout);
    store.dispatch(UndoRedoActionCreators.undo('layoutModel'));

    state = selectLayoutHistory(store.getState());
    expect(state.present).to.eq(initialState);
    expect(state.past.length).to.eq(0);
    expect(state.future.length).to.eq(1);
    store.dispatch(UndoRedoActionCreators.redo('layoutModel'));

    state = selectLayoutHistory(store.getState());
    expect(state.present).to.deep.eq({ ...layout, updatePreview: true });
    expect(state.past.length).to.eq(1);
    expect(state.future.length).to.eq(0);
  });

  it('Should not support undo of initial load', () => {
    const store = makeStore({
      layoutModel: { present: initialState, past: [], future: [] },
      ui: uiInitialState,
    });
    let state = selectLayoutHistory(store.getState());
    expect(state.present).to.eq(initialState);
    expect(state.past.length).to.eq(0);
    expect(state.future.length).to.eq(0);
    store.dispatch(setInitialLayoutModel(layout));
    expect(selectUndoItem(store.getState())).to.eq(undefined);

    state = selectLayoutHistory(store.getState());
    expect(state.present.layout).to.deep.equal(layout.layout);
    expect(state.present.model).to.deep.equal(layout.model);
    expect(state.past.length).to.eq(0);
    expect(state.future.length).to.eq(0);
  });

  it('Should prune future state if undo type changes', () => {
    const store = makeStore({
      layoutModel: { present: layout, past: [initialState], future: [] },
      pageData: {
        present: { title: [{ value: 'Title' }] },
        past: [{}],
        future: [],
      },
      ui: uiInitialState,
    });
    let state = selectLayoutHistory(store.getState());
    expect(state.present).to.deep.equal(layout);

    state = selectLayoutHistory(store.getState());
    expect(state.past.length).to.eq(1);
    expect(state.future.length).to.eq(0);

    store.dispatch(UndoRedoActionCreators.undo('layoutModel'));
    state = selectLayoutHistory(store.getState());
    expect(state.present).to.deep.equal(initialState);
    expect(state.past.length).to.eq(0);
    expect(state.future.length).to.eq(1);

    store.dispatch(setPageData({ title: [{ value: 'New title' }] }));
    const undoItem = selectUndoItem(store.getState());
    expect(undoItem.targetSlice).to.eq('pageData');

    state = selectLayoutHistory(store.getState());
    expect(state.present).to.deep.equal(initialState);
    expect(state.past.length).to.eq(0);
    expect(state.future.length).to.eq(0);
  });
});

describe('Duplicate node', () => {
  it('Should duplicate a node correctly with a new UUID and duplicate its children nodes', () => {
    // Initialize state with a layout
    const initialStateWithLayout = layoutModelSlice.reducer(
      initialState,
      setLayoutModel({
        layout: [
          {
            nodeType: 'region',
            name: 'content',
            components: [
              {
                uuid: 'original-node',
                nodeType: 'component',
                name: 'Original Node',
                slots: [
                  {
                    id: 'original-node/child1',
                    nodeType: 'slot',
                    name: 'Slot 1',
                    components: [],
                  },
                  {
                    id: 'original-node/child2',
                    nodeType: 'slot',
                    name: 'Slot 2',
                    components: [],
                  },
                ],
              },
            ],
          },
        ],
        model: {},
        updatePreview: true,
      }),
    );

    const nodeToDuplicateUUID = 'original-node';
    const stateAfterDuplication = layoutModelSlice.reducer(
      initialStateWithLayout,
      duplicateNode({ uuid: nodeToDuplicateUUID }),
    );

    const originalNode = initialStateWithLayout.layout[0].components.find(
      (node) => node.uuid === nodeToDuplicateUUID,
    );
    const newNode = stateAfterDuplication.layout[0].components.find(
      (node) => node.uuid !== nodeToDuplicateUUID,
    );

    // Ensure the new node is a duplicate and has a different UUID
    expect(newNode).to.not.be.undefined;
    expect(newNode.uuid).to.not.equal(nodeToDuplicateUUID);
    expect(newNode.type).to.equal(originalNode.type);
    expect(newNode.nodeType).to.equal(originalNode.nodeType);
    expect(newNode.slots.length).to.equal(originalNode.slots.length);

    // Verify each child node's UUID in the new node
    originalNode.slots.forEach((originalChild, index) => {
      const newChild = newNode.slots[index];
      expect(newChild).to.not.be.undefined;
      expect(newChild.id).to.not.equal(originalChild.id);
      expect(newChild.name).to.equal(originalChild.name);
      expect(newChild.nodeType).to.equal(originalChild.nodeType);
      expect(newChild.components).to.deep.equal(originalChild.components);
    });

    // Verify the model for the new node and its children
    expect(stateAfterDuplication.model[newNode.uuid]).to.deep.equal(
      stateAfterDuplication.model[nodeToDuplicateUUID],
    );
  });
});

describe('Capabilities', () => {
  const capabilities = {
    regions: { content: { structure: true } },
    nodes: {
      // A server-built entry wins over the default.
      'static-static-card2df': { remove: false, duplicate: true, copy: false },
    },
    style: { use: false, custom: true },
  };
  const marker = {
    nodeType: 'component',
    uuid: 'new-marker',
    type: 'marker.page_content@1',
    slots: [],
  };
  const stateWith = (caps, extraComponents = []) => {
    const store = makeStore({ ui: uiInitialState });
    store.dispatch(
      setInitialLayoutModel({
        ...layout,
        layout: [
          {
            ...layout.layout[0],
            components: [...layout.layout[0].components, ...extraComponents],
          },
        ],
        capabilities: caps,
        updatePreview: false,
      }),
    );
    return store;
  };

  it('Should use the entry of a known instance', () => {
    const state = stateWith(capabilities).getState();
    expect(selectNodeCapability(state, 'static-static-card2df', 'remove')).to.be
      .false;
    expect(selectNodeCapability(state, 'static-static-card2df', 'duplicate')).to
      .be.true;
    expect(selectNodeCapability(state, 'static-static-card2df', 'copy')).to.be
      .false;
  });

  it('Should allow an instance inserted on the client without a marker', () => {
    const state = stateWith(capabilities).getState();
    // In a slot, not only at the root of the region.
    for (const uuid of [
      'ee07d472-a754-4427-b6d4-acfc6f92bbdc',
      'static-image-udf7d',
    ]) {
      expect(selectNodeCapability(state, uuid, 'remove')).to.be.true;
      expect(selectNodeCapability(state, uuid, 'duplicate')).to.be.true;
      expect(selectNodeCapability(state, uuid, 'copy')).to.be.true;
    }
  });

  it('Should deny an instance inserted on the client with a marker in it', () => {
    const wrapper = {
      nodeType: 'component',
      uuid: 'new-wrapper',
      type: 'sdc.canvas_test_sdc.two_column@f90c1f6cfb2fc04a',
      slots: [
        {
          nodeType: 'slot',
          id: 'new-wrapper/column_one',
          name: 'column_one',
          components: [marker],
        },
      ],
    };
    const state = stateWith(capabilities, [wrapper]).getState();
    for (const uuid of ['new-wrapper', 'new-marker']) {
      expect(selectNodeCapability(state, uuid, 'remove')).to.be.false;
      expect(selectNodeCapability(state, uuid, 'duplicate')).to.be.false;
      expect(selectNodeCapability(state, uuid, 'copy')).to.be.false;
    }
  });

  it('Should deny an instance with an entry once a marker is moved into it', () => {
    const allowed = { remove: true, duplicate: true, copy: true };
    const wrapper = 'ee07d472-a754-4427-b6d4-acfc6f92bbdc';
    const store = stateWith(
      {
        ...capabilities,
        nodes: {
          [wrapper]: allowed,
          'new-marker': { remove: false, duplicate: false, copy: false },
        },
      },
      [marker],
    );
    expect(selectNodeCapability(store.getState(), wrapper, 'remove')).to.be
      .true;
    // Into the wrapper's first slot, before the next response replaces the
    // wrapper's entry.
    store.dispatch(moveNode({ uuid: 'new-marker', to: [0, 4, 0, 0] }));
    const state = store.getState();
    expect(
      selectLayout(state)[0].components[4].slots[0].components[0].uuid,
    ).to.eq('new-marker');
    expect(selectNodeCapability(state, wrapper, 'remove')).to.be.false;
    expect(selectNodeCapability(state, wrapper, 'duplicate')).to.be.false;
    expect(selectNodeCapability(state, wrapper, 'copy')).to.be.false;
  });

  it('Should deny an instance inserted on the client into a locked region', () => {
    const locked = {
      ...capabilities,
      regions: { content: { structure: false } },
    };
    let state = stateWith(locked).getState();
    expect(selectNodeCapability(state, 'static-static-card3rr', 'remove')).to.be
      .false;
    // A region without an entry is locked.
    state = stateWith({ ...capabilities, regions: {} }).getState();
    expect(selectNodeCapability(state, 'static-static-card3rr', 'copy')).to.be
      .false;
    // So is every region before any capabilities arrive.
    state = stateWith(undefined).getState();
    expect(selectNodeCapability(state, 'static-static-card3rr', 'remove')).to.be
      .false;
  });

  it('Should lock the structure of a region the server locks, or does not list', () => {
    let state = stateWith(capabilities).getState();
    expect(selectRegionStructure(state, 'content')).to.be.true;
    // A drop target in a slot, and an instance in a slot.
    expect(selectPathStructure(state, [0, 4, 0, 0])).to.be.true;
    expect(selectNodeRegionStructure(state, 'static-image-udf7d')).to.be.true;

    state = stateWith({
      ...capabilities,
      regions: { content: { structure: false } },
    }).getState();
    expect(selectRegionStructure(state, 'content')).to.be.false;
    expect(selectPathStructure(state, [0, 4, 0, 0])).to.be.false;
    expect(selectNodeRegionStructure(state, 'static-image-udf7d')).to.be.false;

    // A region without an entry, and every region before any capabilities
    // arrive.
    state = stateWith({ ...capabilities, regions: {} }).getState();
    expect(selectRegionStructure(state, 'content')).to.be.false;
    state = stateWith(undefined).getState();
    expect(selectPathStructure(state, [0, 0])).to.be.false;
    // No region, path or instance.
    state = stateWith(capabilities).getState();
    expect(selectRegionStructure(state, 'not-a-region')).to.be.false;
    expect(selectPathStructure(state, [5, 0])).to.be.false;
    expect(selectPathStructure(state, null)).to.be.false;
    expect(selectNodeRegionStructure(state, undefined)).to.be.false;
  });

  it('Should deny a UUID that is not in the layout', () => {
    const state = stateWith(capabilities).getState();
    expect(selectNodeCapability(state, 'not-in-the-layout', 'remove')).to.be
      .false;
    expect(selectNodeCapability(state, undefined, 'remove')).to.be.false;
  });

  it('Should replace the capabilities outside undo history', () => {
    const store = stateWith(capabilities);
    expect(selectStyleCapability(store.getState())).to.deep.equal({
      use: false,
      custom: true,
    });
    store.dispatch(deleteNode('static-static-card3rr'));
    const past = selectLayoutHistory(store.getState()).past.length;
    store.dispatch(
      setCapabilities({ ...capabilities, style: { use: true, custom: true } }),
    );
    expect(selectStyleCapability(store.getState()).use).to.be.true;
    expect(selectLayoutHistory(store.getState()).past.length).to.eq(past);
    expect(selectUndoItem(store.getState())).to.not.eq(undefined);
    // Without capabilities, styles may not change.
    expect(
      selectStyleCapability(stateWith(undefined).getState()),
    ).to.deep.equal({ use: false, custom: false });
  });
});

describe('Add new component to layout', () => {
  it('Should reject an invalid predefinedUUID and leave the layout unchanged', () => {
    const store = makeStore();
    const layoutBefore = selectLayout(store.getState());
    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});

    store.dispatch(
      _addNewComponentToLayout(
        { to: [0, 0], component: {}, predefinedUUID: 'not-a-valid-uuid' },
        () => {},
      ),
    );

    expect(consoleErrorSpy).toHaveBeenCalledOnce();
    expect(selectLayout(store.getState())).to.deep.equal(layoutBefore);

    consoleErrorSpy.mockRestore();
  });

  it('Should give the new component the styles it is placed with', () => {
    const store = makeStore();
    store.dispatch(setLayoutModel(layout));
    const uuid = '00000000-0000-4000-8000-000000000001';

    store.dispatch(
      _addNewComponentToLayout(
        {
          to: [0, 0],
          component: { id: 'sdc.canvas_test_styles.teaser', version: 'abc' },
          withStyles: { spacing: 'large' },
          predefinedUUID: uuid,
        },
        () => {},
      ),
    );

    const [node] = selectLayout(store.getState())[0].components;
    expect(node.uuid).to.equal(uuid);
    expect(node.styles).to.deep.equal({ spacing: 'large' });
  });
});

describe('Linked patterns', () => {
  const linkedUuid = '00000000-0000-4000-8000-0000000000aa';
  const linked = {
    nodeType: 'component',
    uuid: linkedUuid,
    type: 'pattern.hero@a2bc7f5e10c33f4e',
    slots: [],
  };
  // The pattern's tree: two top-level components.
  const patternTree = {
    layout: [
      {
        nodeType: 'component',
        uuid: 'pattern-heading',
        type: 'sdc.canvas_test_sdc.heading@1',
        slots: [],
      },
      {
        nodeType: 'component',
        uuid: 'pattern-cta',
        type: 'sdc.canvas_test_sdc.my-cta@e5ef92acda2ee2d1',
        slots: [],
      },
    ],
    model: {
      'pattern-heading': { resolved: { text: 'Hello' } },
      'pattern-cta': { resolved: { text: 'Go' } },
    },
  };
  const capabilities = (link) => ({
    regions: { content: { structure: true } },
    nodes: {},
    style: { use: true, custom: true },
    patterns: { link },
  });
  const storeWith = (caps) => {
    const store = makeStore({ ui: uiInitialState });
    store.dispatch(
      setInitialLayoutModel({
        ...layout,
        layout: [
          {
            ...layout.layout[0],
            components: [
              layout.layout[0].components[0],
              linked,
              ...layout.layout[0].components.slice(1),
            ],
          },
        ],
        model: { ...layout.model, [linkedUuid]: { resolved: {} } },
        capabilities: caps,
        updatePreview: false,
      }),
    );
    return store;
  };

  it('Should replace a linked pattern with a copy of its tree in one undo step', () => {
    const store = storeWith(capabilities(true));
    const before = selectLayout(store.getState());
    const pastBefore = selectLayoutHistory(store.getState()).past.length;
    const copyUuid = '00000000-0000-4000-8000-0000000000bb';

    store.dispatch(
      detachLinkedPattern({
        uuid: linkedUuid,
        layoutModel: patternTree,
        useUUID: copyUuid,
      }),
    );

    const { present, past } = selectLayoutHistory(store.getState());
    const components = present.layout[0].components;
    // The copy takes the linked pattern's position, with fresh UUIDs.
    expect(components.map(({ type }) => type)).to.deep.equal([
      before[0].components[0].type,
      'sdc.canvas_test_sdc.heading@1',
      'sdc.canvas_test_sdc.my-cta@e5ef92acda2ee2d1',
      ...before[0].components.slice(2).map(({ type }) => type),
    ]);
    expect(components[1].uuid).to.equal(copyUuid);
    expect(components[2].uuid).to.not.equal('pattern-cta');
    expect(present.model[copyUuid]).to.deep.equal({
      resolved: { text: 'Hello' },
    });
    expect(present.model[components[2].uuid]).to.deep.equal({
      resolved: { text: 'Go' },
    });
    expect(present.model).to.not.have.property(linkedUuid);
    expect(past.length).to.equal(pastBefore + 1);

    // One undo brings the linked pattern back.
    store.dispatch(UndoRedoActionCreators.undo('layoutModel'));
    expect(selectLayout(store.getState())).to.deep.equal(before);
  });

  it('Should only detach a linked pattern', () => {
    const store = storeWith(capabilities(true));
    const before = selectLayoutHistory(store.getState());
    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});

    store.dispatch(
      detachLinkedPattern({
        uuid: 'static-static-card2df',
        layoutModel: patternTree,
      }),
    );

    expect(consoleErrorSpy).toHaveBeenCalledOnce();
    expect(selectLayoutHistory(store.getState()).present.layout).to.equal(
      before.present.layout,
    );
    consoleErrorSpy.mockRestore();
  });

  it('Should insert a linked pattern only where the server allows linking', async () => {
    for (const link of [true, false]) {
      const store = storeWith(capabilities(link));
      await store.dispatch(
        componentAndLayoutApi.util.upsertQueryData('getComponents', undefined, {
          'pattern.cta': { id: 'pattern.cta', version: 'abc123' },
        }),
      );
      expect(selectPatternLinkCapability(store.getState())).to.equal(link);
      const setSelectedComponent = vi.fn();

      store.dispatch(
        addLinkedPatternToLayout(
          { to: [0, 0], patternId: 'cta' },
          setSelectedComponent,
        ),
      );

      const [first] = selectLayout(store.getState())[0].components;
      if (link) {
        expect(first.type).to.equal('pattern.cta@abc123');
        expect(first.slots).to.deep.equal([]);
        expect(setSelectedComponent).toHaveBeenCalledWith(
          first.uuid,
          expect.anything(),
        );
      } else {
        expect(first.type).to.not.equal('pattern.cta@abc123');
        expect(setSelectedComponent).not.toHaveBeenCalled();
      }
    }
    // Without capabilities, linking is not allowed.
    expect(selectPatternLinkCapability(storeWith(undefined).getState())).to.be
      .false;
  });
});

describe('Update existing component values', () => {
  const uuid = 'static-static-card2df';
  const textField = `canvas_component_props[${uuid}][text][0][value]`;
  let store;
  let selections;
  let updateComponent;

  beforeEach(async () => {
    vi.mocked(isAjaxing).mockReturnValue(false);
    store = makeStore();
    store.dispatch(setLayoutModel(layout));
    // The text prop's widget holds its value in one text element. The href
    // prop's link widget does not.
    await store.dispatch(
      componentAndLayoutApi.util.upsertQueryData('getComponents', undefined, {
        'sdc.canvas_test_sdc.my-cta': {
          propSources: {
            text: { jsonSchema: { type: 'string' } },
            href: { jsonSchema: { type: 'string', format: 'uri' } },
          },
        },
      }),
    );
    // The component instance form stores its transforms here.
    window._canvasTransforms = {
      'sdc.canvas_test_sdc.my-cta': {
        text: { mainProperty: { multiple: false } },
        href: { link: { multiple: false } },
      },
    };
    store.dispatch(setSelection({ items: [uuid] }));
    updateComponent = vi
      .spyOn(previewApi.endpoints.updateComponent, 'initiate')
      .mockReturnValue(() => Promise.resolve({ data: {} }));
    // Each change of the selection.
    selections = [];
    let lastItems = selectSelection(store.getState()).items;
    store.subscribe(() => {
      const { items } = selectSelection(store.getState());
      if (items !== lastItems) {
        selections.push(items);
        lastItems = items;
      }
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete window._canvasTransforms;
  });

  it('Should re-select a selected component through Redux only', async () => {
    // Fails if the thunk reads drupalSettings.canvas.componentSelectionUtils,
    // which is not set here.
    await store.dispatch(
      updateExistingComponentValues({
        componentToUpdateId: uuid,
        values: { href: 'https://example.com' },
      }),
    );

    expect(updateComponent).toHaveBeenCalledOnce();
    expect(updateComponent.mock.calls[0][0].model.resolved.href).toBe(
      'https://example.com',
    );
    // The link widget cannot show the new value without rebuilding the form,
    // so the component is deselected while the form re-renders, then selected
    // again.
    expect(selections).toEqual([[], [uuid]]);
  });

  it('Should set the form field of a selected component without rebuilding the form', async () => {
    await store.dispatch(
      updateExistingComponentValues({
        componentToUpdateId: uuid,
        values: { text: 'Updated' },
      }),
    );

    expect(updateComponent.mock.calls[0][0].model.resolved.text).toBe(
      'Updated',
    );
    // The selection does not change, so the form stays mounted. The text field
    // is flagged to show the new value.
    expect(selections).toEqual([]);
    const formState = store.getState().formState.component_instance_form;
    expect(formState.values[textField]).toBe('Updated');
    expect(formState.externalUpdates).toEqual([textField]);
  });

  it('Should pass the undo group to the PATCH', async () => {
    await store.dispatch(
      updateExistingComponentValues({
        componentToUpdateId: uuid,
        values: { text: 'Updated' },
        undoGroup: 'ai:1',
      }),
    );

    expect(updateComponent.mock.calls[0][0].undoGroup).toBe('ai:1');
  });

  it('Should show the value in the flagged form field and cancel its pending write', async () => {
    const setValue = vi.fn();
    const cancelPendingWrite = vi.fn();
    const otherCancelPendingWrite = vi.fn();
    renderHook(
      () => {
        useRespondToComponentFormUpdates(
          textField,
          { setValue },
          store.dispatch,
          cancelPendingWrite,
        );
        useRespondToComponentFormUpdates(
          'other',
          { setValue },
          store.dispatch,
          otherCancelPendingWrite,
        );
      },
      {
        wrapper: ({ children }) => createElement(Provider, { store }, children),
      },
    );
    await act(() =>
      store.dispatch(
        updateExistingComponentValues({
          componentToUpdateId: uuid,
          values: { text: 'Updated' },
        }),
      ),
    );

    expect(cancelPendingWrite).toHaveBeenCalledOnce();
    expect(setValue).toHaveBeenCalledOnce();
    expect(setValue.mock.calls[0].slice(0, 2)).toEqual([textField, 'Updated']);
    // Other fields keep their pending writes.
    expect(otherCancelPendingWrite).not.toHaveBeenCalled();
    expect(
      store.getState().formState.component_instance_form.externalUpdates,
    ).toEqual([]);
  });

  it('Should set the previous value in the form field if the server rejects the update', async () => {
    updateComponent.mockReturnValue(() =>
      Promise.resolve({ error: { status: 422 } }),
    );
    await store.dispatch(
      updateExistingComponentValues({
        componentToUpdateId: uuid,
        values: { text: 'Rejected' },
      }),
    );

    const formState = store.getState().formState.component_instance_form;
    expect(formState.values[textField]).toBe('Art');
    expect(formState.externalUpdates).toEqual([textField]);
  });

  it('Should wait for an in-flight component prop PATCH before it updates', async () => {
    // A prop edit typed in the form is in flight.
    startUpdateComponentRequest();
    const update = store.dispatch(
      updateExistingComponentValues({
        componentToUpdateId: uuid,
        values: { text: 'Updated' },
      }),
    );
    await Promise.resolve();
    expect(updateComponent).not.toHaveBeenCalled();

    // Its response sets the model with the typed value of another prop.
    store.dispatch(
      setLayoutModel({
        ...layout,
        model: {
          ...layout.model,
          [uuid]: {
            ...layout.model[uuid],
            resolved: { ...layout.model[uuid].resolved, href: '/typed' },
          },
        },
      }),
    );
    endUpdateComponentRequest();
    await update;

    // The update is built on the model with the typed value.
    expect(updateComponent.mock.calls[0][0].model.resolved).toMatchObject({
      text: 'Updated',
      href: '/typed',
    });
  });

  // Content templates and page variants both offer linking a prop.
  it.each([EditorFrameContext.TEMPLATE, EditorFrameContext.ENTITY])(
    'Should send a linked prop to the layout API of the %s being edited',
    async (editorFrameContext) => {
      const newSource = { sourceType: 'host-entity-url', absolute: false };
      await store.dispatch(
        _linkPropToEntityValue({
          propName: 'href',
          componentToUpdateId: uuid,
          newSource,
          inputUIData: {
            selectedComponentType: 'sdc.canvas_test_sdc.my-cta',
            version: 'abc',
            editorFrameContext,
          },
        }),
      );

      expect(updateComponent).toHaveBeenCalledOnce();
      const [payload] = updateComponent.mock.calls[0];
      expect(payload.type).toBe(editorFrameContext);
      expect(payload.componentType).toBe('sdc.canvas_test_sdc.my-cta@abc');
      expect(payload.model.source.href).toEqual(newSource);
      // The server resolves the newly linked prop.
      expect(payload.model.resolved).not.toHaveProperty('href');
    },
  );
});
