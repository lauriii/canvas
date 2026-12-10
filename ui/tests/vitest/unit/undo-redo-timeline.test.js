import { createElement } from 'react';
import { Provider } from 'react-redux';
import { afterEach, beforeEach, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

import { makeStore } from '@/app/store';
import {
  markPageDataFollowUp,
  resetPageDataFollowUps,
  runInUndoGroup,
} from '@/app/undoGroup';
import { DEBOUNCE_TIMEOUT } from '@/components/form/react-hook-form/fields/componentFormData';
import {
  createComponentFormStateHandler,
  POLLED_BACKGROUND_TIMEOUT,
} from '@/components/form/react-hook-form/fields/componentFormHandlers';
import { COMPONENT_PREVIEW_UPDATE_EVENT } from '@/components/form/react-hook-form/fields/componentPreviewEvents';
import { createPageDataFormStateHandler } from '@/components/form/react-hook-form/fields/pageDataFormHandlers';
import { useDebouncedFormState } from '@/components/form/react-hook-form/hooks/useDebouncedFormState';
import {
  deleteNode,
  initialState,
  insertNodes,
  selectLayoutHistory,
  setLayoutModel,
} from '@/features/layout/layoutModelSlice';
import {
  externalUpdateComplete,
  selectPageDataHistory,
  setPageData,
  updatePageDataExternally,
} from '@/features/pageData/pageDataSlice';
import {
  selectRedoItem,
  selectUndoItem,
  initialState as uiInitialState,
  UndoRedoActionCreators,
} from '@/features/ui/uiSlice';
import { useUndoRedo } from '@/hooks/useUndoRedo';
import {
  popCanvasLayoutRequest,
  pushCanvasLayoutRequest,
} from '@/services/baseQuery';
import {
  endUpdateComponentRequest,
  startUpdateComponentRequest,
} from '@/services/preview';
import { isAjaxing } from '@/utils/isAjaxing';

vi.mock('@/utils/isAjaxing', () => ({ isAjaxing: vi.fn() }));

let pageData = {
  title: [{ value: 'Some title' }],
};
let layout = {
  updatePreview: false,
  layout: [
    {
      nodeType: 'region',
      components: [
        {
          nodeType: 'component',
          uuid: 'static-static-card1ab',
          type: 'sdc_test:my-cta',
          slots: [],
        },
      ],
      id: 'content',
      name: 'Content',
    },
  ],
  model: {
    'static-static-card1ab': {
      text: 'hello, world!',
      href: 'https://drupal.org',
      name: 'My Test CTA Component',
    },
  },
};

describe('Undo/redo timeline works across slices', () => {
  it('Should support undo and redo across slices', () => {
    // Mock different routes for testing.
    const routeA = {
      pathname: '/editor/canvas_page/1',
      search: '?test=alpha',
      hash: '#test-bravo',
    };
    const routeB = {
      pathname: '/code-editor/component/hero',
      search: '?test=charlie',
      hash: '#test-delta',
    };
    const routeC = {
      pathname: '/template/node/page/full',
      search: '?test=echo',
      hash: '#test-foxtrot',
    };

    // No need to mock window.location since middleware uses Redux state

    const store = makeStore({
      pageData: { present: pageData, past: [{}], future: [] },
      layoutModel: { present: layout, past: [initialState], future: [] },
      ui: {
        ...uiInitialState,
        currentRoute: routeA, // Start on route A
      },
    });
    let pageState = selectPageDataHistory(store.getState());
    let layoutState = selectLayoutHistory(store.getState());
    expect(pageState.present).to.deep.equal(pageData);
    expect(pageState.past).to.have.lengthOf(1);
    expect(pageState.future).to.have.lengthOf(0);
    expect(layoutState.present).to.deep.equal({
      ...layout,
      updatePreview: false,
    });
    expect(layoutState.past).to.have.lengthOf(1);
    expect(layoutState.future).to.have.lengthOf(0);
    expect(store.getState().ui.redoStack).to.deep.equal([]);
    expect(store.getState().ui.undoStack).to.deep.equal([]);

    // Perform some actions.
    // 1) Update page title (on route A)
    const newTitle = { title: [{ value: 'New title' }] };
    store.dispatch(setPageData(newTitle));
    pageState = selectPageDataHistory(store.getState());
    layoutState = selectLayoutHistory(store.getState());
    expect(pageState.present).to.deep.equal(newTitle);
    expect(pageState.past).to.have.lengthOf(2);
    expect(pageState.future).to.have.lengthOf(0);
    expect(layoutState.present).to.deep.equal(layout);
    expect(layoutState.past).to.have.lengthOf(1);
    expect(layoutState.future).to.have.lengthOf(0);
    expect(store.getState().ui.redoStack).to.deep.equal([]);
    expect(store.getState().ui.undoStack).to.deep.equal([
      {
        targetSlice: 'pageData',
        routeSnapshot: routeA, // First action was on route A
      },
    ]);

    // Verify the route snapshot was captured correctly
    const undoItem1 = selectUndoItem(store.getState());
    expect(undoItem1).to.deep.equal({
      targetSlice: 'pageData',
      routeSnapshot: routeA,
    });

    // 2) Change layout model (simulate navigation to route B)
    store.dispatch({ type: 'ui/setCurrentRoute', payload: routeB });

    const newItem = {
      layout: [
        {
          slots: [],
          nodeType: 'component',
          type: 'some.block',
          uuid: 'abc1234',
        },
      ],
      model: {
        abc1234: { title: 'New component' },
      },
    };

    store.dispatch(
      insertNodes({
        to: [0, 0],
        layoutModel: newItem,
        useUUID: 'abc1234',
      }),
    );
    pageState = selectPageDataHistory(store.getState());
    layoutState = selectLayoutHistory(store.getState());
    expect(pageState.present).to.deep.equal(newTitle);
    expect(pageState.past).to.have.lengthOf(2);
    expect(pageState.future).to.have.lengthOf(0);
    expect(Object.keys(layoutState.present.model)).to.deep.equal([
      'static-static-card1ab',
      'abc1234',
    ]);
    expect(layoutState.past).to.have.lengthOf(2);
    expect(layoutState.future).to.have.lengthOf(0);
    expect(store.getState().ui.redoStack).to.deep.equal([]);
    expect(store.getState().ui.undoStack).to.deep.equal([
      {
        targetSlice: 'pageData',
        routeSnapshot: routeA, // First action was on route A
      },
      {
        targetSlice: 'layoutModel',
        routeSnapshot: routeB, // Second action was on route B
      },
    ]);

    // Verify the route snapshots were captured correctly
    const undoItem2 = selectUndoItem(store.getState());
    expect(undoItem2).to.deep.equal({
      targetSlice: 'layoutModel',
      routeSnapshot: routeB,
    });

    // 3) Change page title (simulate navigation to route C)
    store.dispatch({ type: 'ui/setCurrentRoute', payload: routeC });

    const newerTitle = { title: [{ value: 'Newer title' }] };
    store.dispatch(setPageData(newerTitle));
    pageState = selectPageDataHistory(store.getState());
    layoutState = selectLayoutHistory(store.getState());
    expect(pageState.present).to.deep.equal(newerTitle);
    expect(pageState.past).to.have.lengthOf(3);
    expect(pageState.future).to.have.lengthOf(0);
    expect(Object.keys(layoutState.present.model)).to.deep.equal([
      'static-static-card1ab',
      'abc1234',
    ]);
    expect(layoutState.past).to.have.lengthOf(2);
    expect(layoutState.future).to.have.lengthOf(0);
    expect(store.getState().ui.redoStack).to.deep.equal([]);
    expect(store.getState().ui.undoStack).to.deep.equal([
      {
        targetSlice: 'pageData',
        routeSnapshot: routeA, // First action was on route A
      },
      {
        targetSlice: 'layoutModel',
        routeSnapshot: routeB, // Second action was on route B
      },
      {
        targetSlice: 'pageData',
        routeSnapshot: routeC, // Third action was on route C
      },
    ]);

    // Verify the route snapshots were captured correctly
    const undoItem3 = selectUndoItem(store.getState());
    expect(undoItem3).to.deep.equal({
      targetSlice: 'pageData',
      routeSnapshot: routeC,
    });

    // 4) Undo page title change (3) - should restore to route C
    let undoItem = selectUndoItem(store.getState());
    store.dispatch(UndoRedoActionCreators.undo(undoItem?.targetSlice));
    pageState = selectPageDataHistory(store.getState());
    layoutState = selectLayoutHistory(store.getState());
    expect(pageState.present).to.deep.equal(newTitle);
    expect(pageState.past).to.have.lengthOf(2);
    expect(pageState.future).to.have.lengthOf(1);
    expect(Object.keys(layoutState.present.model)).to.deep.equal([
      'static-static-card1ab',
      'abc1234',
    ]);
    expect(layoutState.past).to.have.lengthOf(2);
    expect(layoutState.future).to.have.lengthOf(0);
    expect(store.getState().ui.redoStack).to.deep.equal([
      {
        targetSlice: 'pageData',
        routeSnapshot: routeC,
      },
    ]);
    expect(store.getState().ui.undoStack).to.deep.equal([
      {
        targetSlice: 'pageData',
        routeSnapshot: routeA, // First action was on route A
      },
      {
        targetSlice: 'layoutModel',
        routeSnapshot: routeB, // Second action was on route B
      },
    ]);

    // Verify current route was restored to route C after undo
    expect(store.getState().ui.currentRoute).to.deep.equal(routeC);

    // 5) Undo layout model change (2) - should restore to route B
    undoItem = selectUndoItem(store.getState());
    expect(undoItem).to.deep.equal({
      targetSlice: 'layoutModel',
      routeSnapshot: routeB,
    });
    store.dispatch(UndoRedoActionCreators.undo(undoItem?.targetSlice));
    pageState = selectPageDataHistory(store.getState());
    layoutState = selectLayoutHistory(store.getState());
    expect(pageState.present).to.deep.equal(newTitle);
    expect(pageState.past).to.have.lengthOf(2);
    expect(pageState.future).to.have.lengthOf(1);
    expect(layoutState.past).to.have.lengthOf(1);
    expect(Object.keys(layoutState.present.model)).to.deep.equal([
      'static-static-card1ab',
    ]);
    expect(layoutState.future).to.have.lengthOf(1);
    expect(store.getState().ui.redoStack).to.deep.equal([
      {
        targetSlice: 'layoutModel',
        routeSnapshot: routeB, // Redo should restore to route B
      },
      {
        targetSlice: 'pageData',
        routeSnapshot: routeC, // Redo should restore to route C
      },
    ]);
    expect(store.getState().ui.undoStack).to.deep.equal([
      {
        targetSlice: 'pageData',
        routeSnapshot: routeA, // First action was on route A
      },
    ]);

    // Verify current route was restored to route B after undo
    expect(store.getState().ui.currentRoute).to.deep.equal(routeB);

    // 6) Redo layout model change (2) - should restore to route C
    let redoItem = selectRedoItem(store.getState());
    expect(redoItem).to.deep.equal({
      targetSlice: 'layoutModel',
      routeSnapshot: routeB,
    });
    store.dispatch(UndoRedoActionCreators.redo(redoItem?.targetSlice));
    pageState = selectPageDataHistory(store.getState());
    layoutState = selectLayoutHistory(store.getState());
    expect(pageState.present).to.deep.equal(newTitle);
    expect(pageState.past).to.have.lengthOf(2);
    expect(pageState.future).to.have.lengthOf(1);
    expect(layoutState.past).to.have.lengthOf(2);
    expect(Object.keys(layoutState.present.model)).to.deep.equal(
      ['static-static-card1ab', 'abc1234'],
      'Layout state restored',
    );
    expect(layoutState.future).to.have.lengthOf(0);
    expect(store.getState().ui.redoStack).to.deep.equal([
      {
        targetSlice: 'pageData',
        routeSnapshot: routeC, // Redo should restore to route C
      },
    ]);
    expect(store.getState().ui.undoStack).to.deep.equal([
      {
        targetSlice: 'pageData',
        routeSnapshot: routeA, // First action was on route A
      },
      {
        targetSlice: 'layoutModel',
        routeSnapshot: routeB, // Second action was on route B
      },
    ]);

    // Verify current route was restored to route B after redo
    expect(store.getState().ui.currentRoute).to.deep.equal(routeB);

    // 7) Redo page title change (3) - should restore to route C
    redoItem = selectRedoItem(store.getState());
    expect(redoItem).to.deep.equal({
      targetSlice: 'pageData',
      routeSnapshot: routeC,
    });
    store.dispatch(UndoRedoActionCreators.redo(redoItem?.targetSlice));
    pageState = selectPageDataHistory(store.getState());
    layoutState = selectLayoutHistory(store.getState());
    expect(pageState.present).to.deep.equal(newerTitle);
    expect(pageState.past).to.have.lengthOf(3);
    expect(pageState.future).to.have.lengthOf(0);
    expect(layoutState.past).to.have.lengthOf(2);
    expect(Object.keys(layoutState.present.model)).to.deep.equal(
      ['static-static-card1ab', 'abc1234'],
      'Layout state restored',
    );
    expect(layoutState.future).to.have.lengthOf(0);
    expect(store.getState().ui.redoStack).to.deep.equal([]);
    expect(store.getState().ui.undoStack).to.deep.equal([
      {
        targetSlice: 'pageData',
        routeSnapshot: routeA, // First action was on route A
      },
      {
        targetSlice: 'layoutModel',
        routeSnapshot: routeB, // Second action was on route B
      },
      {
        targetSlice: 'pageData',
        routeSnapshot: routeC, // Third action was on route C
      },
    ]);

    // Verify current route was restored to route C after redo
    expect(store.getState().ui.currentRoute).to.deep.equal(routeC);

    // 8) Undo page title change (7)
    undoItem = selectUndoItem(store.getState());
    expect(undoItem).to.deep.equal({
      targetSlice: 'pageData',
      routeSnapshot: routeC,
    });
    store.dispatch(UndoRedoActionCreators.undo(undoItem?.targetSlice));
    pageState = selectPageDataHistory(store.getState());
    layoutState = selectLayoutHistory(store.getState());
    expect(pageState.present).to.deep.equal(newTitle);
    expect(pageState.past).to.have.lengthOf(2);
    expect(pageState.future).to.have.lengthOf(1);
    expect(Object.keys(layoutState.present.model)).to.deep.equal([
      'static-static-card1ab',
      'abc1234',
    ]);
    expect(layoutState.past).to.have.lengthOf(2);
    expect(layoutState.future).to.have.lengthOf(0);
    expect(store.getState().ui.redoStack).to.deep.equal([
      {
        targetSlice: 'pageData',
        routeSnapshot: routeC, // Redo should restore to route C
      },
    ]);
    expect(store.getState().ui.undoStack).to.deep.equal([
      {
        targetSlice: 'pageData',
        routeSnapshot: routeA, // First action was on route A
      },
      {
        targetSlice: 'layoutModel',
        routeSnapshot: routeB, // Second action was on route B
      },
    ]);

    // 9) Make a layout model change (still on route C)
    const secondNewItem = {
      layout: [
        {
          slots: [],
          nodeType: 'component',
          type: 'some.other_block',
          uuid: 'bar1234',
        },
      ],
      model: {
        bar1234: { title: 'Second component' },
      },
    };

    store.dispatch(
      insertNodes({
        to: [0, 1],
        layoutModel: secondNewItem,
        useUUID: 'bar1234',
      }),
    );
    pageState = selectPageDataHistory(store.getState());
    layoutState = selectLayoutHistory(store.getState());
    expect(pageState.present).to.deep.equal(newTitle);
    expect(pageState.past).to.have.lengthOf(2);
    // Future state should be lost because we've dispatched a different action.
    expect(pageState.future).to.have.lengthOf(0);
    expect(Object.keys(layoutState.present.model)).to.deep.equal([
      'static-static-card1ab',
      'abc1234',
      'bar1234',
    ]);
    expect(layoutState.past).to.have.lengthOf(3);
    expect(layoutState.future).to.have.lengthOf(0);
    // There is now no redo because we've performed a different action.
    expect(store.getState().ui.redoStack).to.deep.equal([]);
    expect(store.getState().ui.undoStack).to.deep.equal([
      {
        targetSlice: 'pageData',
        routeSnapshot: routeA, // First action was on route A
      },
      {
        targetSlice: 'layoutModel',
        routeSnapshot: routeB, // Second action was on route B
      },
      {
        targetSlice: 'layoutModel',
        routeSnapshot: routeC, // Third action was on route C
      },
    ]);

    // 10) Make a page title change
    const newestTitle = { title: [{ value: 'Newest title' }] };
    store.dispatch(setPageData(newestTitle));
    pageState = selectPageDataHistory(store.getState());
    layoutState = selectLayoutHistory(store.getState());
    expect(pageState.present).to.deep.equal(newestTitle);
    expect(pageState.past).to.have.lengthOf(3);
    expect(pageState.future).to.have.lengthOf(0);
    expect(Object.keys(layoutState.present.model)).to.deep.equal([
      'static-static-card1ab',
      'abc1234',
      'bar1234',
    ]);
    expect(layoutState.past).to.have.lengthOf(3);
    expect(layoutState.future).to.have.lengthOf(0);
    // There is now no redo because we've performed a different action.
    expect(store.getState().ui.redoStack).to.deep.equal([]);
    expect(store.getState().ui.undoStack).to.deep.equal([
      {
        targetSlice: 'pageData',
        routeSnapshot: routeA, // First action was on route A
      },
      {
        targetSlice: 'layoutModel',
        routeSnapshot: routeB, // Second action was on route B
      },
      {
        targetSlice: 'layoutModel',
        routeSnapshot: routeC, // Third action was on route C
      },
      {
        targetSlice: 'pageData',
        routeSnapshot: routeC, // Fourth action was on route C
      },
    ]);

    // 11) Undo page title change (10)
    undoItem = selectUndoItem(store.getState());
    expect(undoItem).to.deep.equal({
      targetSlice: 'pageData',
      routeSnapshot: routeC,
    });
    store.dispatch(UndoRedoActionCreators.undo(undoItem?.targetSlice));
    pageState = selectPageDataHistory(store.getState());
    layoutState = selectLayoutHistory(store.getState());
    expect(pageState.present).to.deep.equal(newTitle);
    expect(pageState.past).to.have.lengthOf(2);
    expect(pageState.future).to.have.lengthOf(1);
    expect(Object.keys(layoutState.present.model)).to.deep.equal([
      'static-static-card1ab',
      'abc1234',
      'bar1234',
    ]);
    expect(layoutState.past).to.have.lengthOf(3);
    expect(layoutState.future).to.have.lengthOf(0);
    expect(store.getState().ui.redoStack).to.deep.equal([
      {
        targetSlice: 'pageData',
        routeSnapshot: routeC,
      },
    ]);
    expect(store.getState().ui.undoStack).to.deep.equal([
      {
        targetSlice: 'pageData',
        routeSnapshot: routeA,
      },
      {
        targetSlice: 'layoutModel',
        routeSnapshot: routeB,
      },
      {
        targetSlice: 'layoutModel',
        routeSnapshot: routeC,
      },
    ]);

    // 12) Undo layout model change (9)
    undoItem = selectUndoItem(store.getState());
    expect(undoItem?.targetSlice).to.eq('layoutModel');
    store.dispatch(UndoRedoActionCreators.undo(undoItem?.targetSlice));
    pageState = selectPageDataHistory(store.getState());
    layoutState = selectLayoutHistory(store.getState());
    expect(pageState.present).to.deep.equal(newTitle);
    expect(pageState.past).to.have.lengthOf(2);
    expect(pageState.future).to.have.lengthOf(1);
    expect(Object.keys(layoutState.present.model)).to.deep.equal([
      'static-static-card1ab',
      'abc1234',
    ]);
    expect(layoutState.past).to.have.lengthOf(2);
    expect(layoutState.future).to.have.lengthOf(1);
    expect(store.getState().ui.redoStack).to.deep.equal([
      {
        targetSlice: 'layoutModel',
        routeSnapshot: routeC,
      },
      {
        targetSlice: 'pageData',
        routeSnapshot: routeC,
      },
    ]);
    expect(store.getState().ui.undoStack).to.deep.equal([
      {
        targetSlice: 'pageData',
        routeSnapshot: routeA,
      },
      {
        targetSlice: 'layoutModel',
        routeSnapshot: routeB,
      },
    ]);

    // 13) Redo layout model change (9)
    redoItem = selectRedoItem(store.getState());
    expect(redoItem?.targetSlice).to.eq('layoutModel');
    store.dispatch(UndoRedoActionCreators.redo(redoItem?.targetSlice));
    pageState = selectPageDataHistory(store.getState());
    layoutState = selectLayoutHistory(store.getState());
    expect(pageState.present).to.deep.equal(newTitle);
    expect(pageState.past).to.have.lengthOf(2);
    expect(pageState.future).to.have.lengthOf(1);
    expect(Object.keys(layoutState.present.model)).to.deep.equal([
      'static-static-card1ab',
      'abc1234',
      'bar1234',
    ]);
    expect(layoutState.past).to.have.lengthOf(3);
    expect(layoutState.future).to.have.lengthOf(0);
    expect(store.getState().ui.redoStack).to.deep.equal([
      {
        targetSlice: 'pageData',
        routeSnapshot: routeC,
      },
    ]);
    expect(store.getState().ui.undoStack).to.deep.equal([
      {
        targetSlice: 'pageData',
        routeSnapshot: routeA,
      },
      {
        targetSlice: 'layoutModel',
        routeSnapshot: routeB,
      },
      {
        targetSlice: 'layoutModel',
        routeSnapshot: routeC,
      },
    ]);

    // Simulate a patch update.
    store.dispatch(
      setLayoutModel({
        ...layoutState.present,
        updatePreview: false,
      }),
    );
    layoutState = selectLayoutHistory(store.getState());
    // updatePreview should be false.
    expect(layoutState.present.updatePreview).to.eq(false);

    // And another one.
    // Simulate a patch update.
    store.dispatch(
      setLayoutModel({
        ...layoutState.present,
        updatePreview: false,
      }),
    );
    layoutState = selectLayoutHistory(store.getState());
    // updatePreview should be false.
    expect(layoutState.present.updatePreview).to.eq(false);

    // Now undo the second one.
    undoItem = selectUndoItem(store.getState());
    expect(undoItem?.targetSlice).to.eq('layoutModel');
    store.dispatch(UndoRedoActionCreators.undo(undoItem?.targetSlice));
    layoutState = selectLayoutHistory(store.getState());
    // There should be a future state.
    expect(layoutState.future.length).to.eq(1);
    // updatePreview should be false.
    expect(layoutState.present.updatePreview).to.eq(true);
    // But so should the future state.
    expect(
      layoutState.future.reduce(
        (carry, item) => carry && item.updatePreview,
        true,
      ),
    ).to.eq(true);

    // And a subsequent update.
    store.dispatch(deleteNode('static-static-card1ab'));
    layoutState = selectLayoutHistory(store.getState());
    // updatePreview should be true as the preview would have been updated.
    expect(layoutState.present.updatePreview).to.eq(true);

    // And the setLayoutModel in the past entry should also be true, even though
    // we passed 'false' when dispatching setLayoutModel.
    expect(
      layoutState.past.reduce(
        (carry, item) => carry && item.updatePreview,
        true,
      ),
    ).to.eq(true);

    // Then undo the delete operation.
    undoItem = selectUndoItem(store.getState());
    expect(undoItem?.targetSlice).to.eq('layoutModel');
    store.dispatch(UndoRedoActionCreators.undo(undoItem?.targetSlice));

    // Even though the previous entry from setLayoutModel had updatePreview: false
    // the undo entry we restored from past should have updatePreview true, to
    // trigger a refetch of the preview.
    layoutState = selectLayoutHistory(store.getState());
    expect(layoutState.present.updatePreview).to.eq(true);

    // Now let's undo the setLayoutModel.
    undoItem = selectUndoItem(store.getState());
    expect(undoItem).to.deep.equal({
      targetSlice: 'layoutModel',
      routeSnapshot: routeC,
    });
    store.dispatch(UndoRedoActionCreators.undo(undoItem?.targetSlice));

    // The next redo should be to set the layout.
    redoItem = selectRedoItem(store.getState());
    expect(redoItem).to.deep.equal({
      targetSlice: 'layoutModel',
      routeSnapshot: routeC,
    });
    layoutState = selectLayoutHistory(store.getState());
    // We can redo both the setLayoutModel and the delete operation.
    expect(layoutState.future).to.have.lengthOf(2);
    // The next redo will be to set the model again, this should include the
    // static card.
    expect(
      Object.keys(layoutState.future[0].model).includes(
        'static-static-card1ab',
      ),
    ).to.eq(true);
    // The final redo will be to delete the node, this should not include the
    // static card.
    expect(
      Object.keys(layoutState.future[1].model).includes(
        'static-static-card1ab',
      ),
    ).to.eq(false);
    // A redo of a setLayoutModel should include re-fetching a preview.
    expect(layoutState.future[0].updatePreview).to.eq(true);
    // So should the delete node action.
    expect(layoutState.future[1].updatePreview).to.eq(true);
    // And the undo of the deleteNode 'insertNode' should also have triggered a
    // re-fetching of the preview so updatePreview should be true.
    expect(layoutState.present.updatePreview).to.eq(true);
  });

  // @see https://www.drupal.org/i/3592395
  it('Should undo the first component added to an empty layout', () => {
    const emptyLayout = {
      ...initialState,
      isInitialized: true,
      layout: [
        { nodeType: 'region', id: 'content', name: 'Content', components: [] },
      ],
      model: {},
    };
    const store = makeStore({
      layoutModel: { present: emptyLayout, past: [], future: [] },
      ui: uiInitialState,
    });

    store.dispatch(
      insertNodes({
        to: [0, 0],
        layoutModel: {
          layout: [
            {
              slots: [],
              nodeType: 'component',
              type: 'some.block',
              uuid: 'abc1234',
            },
          ],
          model: { abc1234: { title: 'New component' } },
        },
        useUUID: 'abc1234',
      }),
    );
    let layoutState = selectLayoutHistory(store.getState());
    expect(Object.keys(layoutState.present.model)).to.deep.equal(['abc1234']);
    expect(layoutState.past).to.have.lengthOf(1);
    expect(store.getState().ui.undoStack).to.have.lengthOf(1);

    store.dispatch(UndoRedoActionCreators.undo('layoutModel'));
    layoutState = selectLayoutHistory(store.getState());
    expect(layoutState.present.model).to.deep.equal({});
    expect(layoutState.present.layout[0].components).to.have.lengthOf(0);
    expect(store.getState().ui.undoStack).to.have.lengthOf(0);
    expect(store.getState().ui.redoStack).to.have.lengthOf(1);
  });
});

describe('Undo groups', () => {
  const insert = (uuid, to) =>
    insertNodes({
      to,
      layoutModel: {
        layout: [
          { slots: [], nodeType: 'component', type: 'some.block', uuid },
        ],
        model: { [uuid]: { title: uuid } },
      },
      useUUID: uuid,
    });
  const modelKeys = () =>
    Object.keys(selectLayoutHistory(store.getState()).present.model);
  const undoSlices = () =>
    store.getState().ui.undoStack.map((item) => item.targetSlice);
  const undo = () =>
    store.dispatch(
      UndoRedoActionCreators.undo(selectUndoItem(store.getState()).targetSlice),
    );
  // Marks a follow-up value of the current page data change.
  const markFollowUp = (fieldName, value) =>
    markPageDataFollowUp(
      fieldName,
      value,
      selectPageDataHistory(store.getState()).group,
    );
  let store;

  beforeEach(() => {
    resetPageDataFollowUps();
    store = makeStore({
      pageData: { present: pageData, past: [], future: [] },
      layoutModel: { present: layout, past: [], future: [] },
    });
  });

  it('merges the layout changes of one group into one undo step', () => {
    runInUndoGroup('ai:1', () => {
      store.dispatch(insert('one', [0, 1]));
      store.dispatch(insert('two', [0, 2]));
    });
    // The response to a request sent inside the group arrives later.
    const { present } = selectLayoutHistory(store.getState());
    store.dispatch({
      ...setLayoutModel({
        layout: present.layout,
        model: { ...present.model, two: { title: 'Edited' } },
        updatePreview: false,
      }),
      meta: { undoGroup: 'ai:1' },
    });
    expect(modelKeys()).to.deep.equal(['static-static-card1ab', 'one', 'two']);
    expect(undoSlices()).to.deep.equal(['layoutModel']);
    expect(selectLayoutHistory(store.getState()).past).to.have.lengthOf(1);

    undo();
    expect(modelKeys()).to.deep.equal(['static-static-card1ab']);
    expect(undoSlices()).to.deep.equal([]);
  });

  it('makes a group on an empty page one undo step, its first change included', () => {
    store = makeStore({
      pageData: { present: pageData, past: [], future: [] },
      layoutModel: {
        present: {
          ...layout,
          layout: [{ ...layout.layout[0], components: [] }],
          model: {},
        },
        past: [],
        future: [],
      },
    });
    runInUndoGroup('ai:5', () => store.dispatch(insert('one', [0, 0])));
    expect(undoSlices()).to.deep.equal(['layoutModel']);
    runInUndoGroup('ai:5', () => store.dispatch(insert('two', [0, 1])));
    runInUndoGroup('ai:5', () => store.dispatch(insert('three', [0, 2])));
    expect(undoSlices()).to.deep.equal(['layoutModel']);
    expect(selectLayoutHistory(store.getState()).past).to.have.lengthOf(1);

    undo();
    expect(modelKeys()).to.deep.equal([]);
    expect(undoSlices()).to.deep.equal([]);
  });

  it('starts a new undo step after a change outside the group', () => {
    runInUndoGroup('ai:2', () => store.dispatch(insert('one', [0, 1])));
    // A user change between two hops of the same turn.
    store.dispatch(deleteNode('static-static-card1ab'));
    runInUndoGroup('ai:2', () => store.dispatch(insert('two', [0, 1])));
    expect(undoSlices()).to.deep.equal([
      'layoutModel',
      'layoutModel',
      'layoutModel',
    ]);

    undo();
    expect(modelKeys()).to.deep.equal(['one']);
    undo();
    expect(modelKeys()).to.deep.equal(['static-static-card1ab', 'one']);
    undo();
    expect(modelKeys()).to.deep.equal(['static-static-card1ab']);
  });

  it('keeps the label of a step when undo and redo move it', () => {
    const labels = (stack) =>
      store.getState().ui[stack].map((item) => item.label);
    const redo = () =>
      store.dispatch(
        UndoRedoActionCreators.redo(
          selectRedoItem(store.getState()).targetSlice,
        ),
      );
    runInUndoGroup('ai:4', () => store.dispatch(insert('one', [0, 1])), 'AI');
    // The response to a request sent inside the group gets the group's label.
    store.dispatch(deleteNode('static-static-card1ab'));
    const { present } = selectLayoutHistory(store.getState());
    store.dispatch({
      ...setLayoutModel({ ...present, updatePreview: false }),
      meta: { undoGroup: 'ai:4' },
    });
    store.dispatch({
      ...updatePageDataExternally({ title: [{ value: 'AI' }] }),
      meta: { undoLabel: 'title' },
    });
    expect(labels('undoStack')).to.deep.equal(['AI', undefined, 'AI', 'title']);

    undo();
    undo();
    expect(labels('undoStack')).to.deep.equal(['AI', undefined]);
    expect(labels('redoStack')).to.deep.equal(['AI', 'title']);
    redo();
    redo();
    expect(labels('undoStack')).to.deep.equal(['AI', undefined, 'AI', 'title']);
    expect(labels('redoStack')).to.deep.equal([]);
  });

  it('keeps each page data change in a group as its own undo step', () => {
    runInUndoGroup('ai:3', () => {
      store.dispatch(insert('one', [0, 1]));
      store.dispatch(updatePageDataExternally({ title: [{ value: 'AI' }] }));
    });
    expect(undoSlices()).to.deep.equal(['layoutModel', 'pageData']);

    undo();
    expect(selectPageDataHistory(store.getState()).present.title).to.deep.equal(
      pageData.title,
    );
    expect(modelKeys()).to.deep.equal(['static-static-card1ab', 'one']);
    undo();
    expect(modelKeys()).to.deep.equal(['static-static-card1ab']);
    expect(undoSlices()).to.deep.equal([]);
  });
  it('makes an external page data update one undo step with its completion', () => {
    const pageDataPresent = () =>
      selectPageDataHistory(store.getState()).present;
    store.dispatch(updatePageDataExternally({ title: [{ value: 'AI' }] }));
    // The form field read the external update.
    store.dispatch(externalUpdateComplete('title'));
    expect(undoSlices()).to.deep.equal(['pageData']);
    expect(selectPageDataHistory(store.getState()).past).to.have.lengthOf(1);

    undo();
    expect(pageDataPresent().title).to.deep.equal(pageData.title);
    store.dispatch(UndoRedoActionCreators.redo('pageData'));
    // Redo does not restore the cleared flag.
    expect(pageDataPresent().title).to.deep.equal([{ value: 'AI' }]);
    expect(pageDataPresent().externalUpdates).to.deep.equal([]);
  });

  it('adds no undo step for a page data write that changes no value', () => {
    store.dispatch(setPageData({ title: [{ value: 'Typed' }] }));
    undo();
    // A field writes the value that undo restored, such as a path alias that
    // is generated again from the restored title.
    store.dispatch(setPageData({ title: [{ value: 'Some title' }] }));
    expect(undoSlices()).to.deep.equal([]);
    expect(
      store.getState().ui.redoStack.map((item) => item.targetSlice),
    ).to.deep.equal(['pageData']);
    expect(selectPageDataHistory(store.getState()).future).to.have.lengthOf(1);
  });

  it('makes a marked follow-up page data value join the previous step', () => {
    const pageDataPresent = () =>
      selectPageDataHistory(store.getState()).present;
    store.dispatch(setPageData({ title: [{ value: 'New' }] }));
    // The path widget generates the alias from the changed title.
    markFollowUp('path', '/new');
    store.dispatch(setPageData({ path: '/new' }));
    expect(undoSlices()).to.deep.equal(['pageData']);
    expect(selectPageDataHistory(store.getState()).past).to.have.lengthOf(1);

    undo();
    expect(pageDataPresent()).to.deep.equal(pageData);
    // A value other than the marked one is a step of its own.
    store.dispatch(setPageData({ title: [{ value: 'Other' }] }));
    markFollowUp('path', '/other');
    store.dispatch(setPageData({ path: '/typed' }));
    expect(undoSlices()).to.deep.equal(['pageData', 'pageData']);
  });

  it('makes a follow-up value its own step after another page data change', () => {
    const pageDataPresent = () =>
      selectPageDataHistory(store.getState()).present;
    const newTitle = { title: [{ value: 'New' }] };
    store.dispatch(setPageData(newTitle));
    markFollowUp('path', '/new');
    // Another field writes before the generated alias.
    store.dispatch(setPageData({ status: true }));
    store.dispatch(setPageData({ path: '/new' }));
    expect(undoSlices()).to.deep.equal(['pageData', 'pageData', 'pageData']);

    // Undo never reverts the other field's change with the alias.
    undo();
    expect(pageDataPresent()).to.deep.equal({
      ...pageData,
      ...newTitle,
      status: true,
    });
    undo();
    expect(pageDataPresent()).to.deep.equal({ ...pageData, ...newTitle });
    undo();
    expect(pageDataPresent()).to.deep.equal(pageData);
  });
});

describe('Undo/redo with a pending edit', () => {
  const typedPageData = { title: [{ value: 'Typed title' }] };
  const typedLayout = {
    ...layout,
    model: {
      'static-static-card1ab': {
        ...layout.model['static-static-card1ab'],
        text: 'Typed text',
      },
    },
  };
  let store;
  let result;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(isAjaxing).mockReturnValue(false);
    store = makeStore({
      pageData: { present: pageData, past: [], future: [] },
      layoutModel: { present: layout, past: [], future: [] },
    });
    // Two page data fields' debounced store writes, as in PageDataFormField.
    ({ result } = renderHook(
      () => ({
        writePageData: useDebouncedFormState(
          createPageDataFormStateHandler(store.dispatch),
        ),
        writeOtherPageData: useDebouncedFormState(
          createPageDataFormStateHandler(store.dispatch),
        ),
        undoRedo: useUndoRedo(),
      }),
      {
        wrapper: ({ children }) => createElement(Provider, { store }, children),
      },
    ));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('applies the pending edit and then reverts it', () => {
    result.current.writePageData(typedPageData);
    // Undo before the debounce timeout.
    act(() => result.current.undoRedo.dispatchUndo());

    let pageState = selectPageDataHistory(store.getState());
    expect(pageState.present).to.deep.equal(pageData);
    expect(pageState.future).to.have.lengthOf(1);
    expect(pageState.future[0]).to.deep.include(typedPageData);
    expect(store.getState().ui.redoStack).to.have.lengthOf(1);

    // No late write lands after the undo, so redo is still available.
    act(() => vi.advanceTimersByTime(DEBOUNCE_TIMEOUT * 2));
    expect(selectPageDataHistory(store.getState()).present).to.deep.equal(
      pageData,
    );
    expect(selectRedoItem(store.getState())?.targetSlice).to.eq('pageData');

    act(() => result.current.undoRedo.dispatchRedo());
    pageState = selectPageDataHistory(store.getState());
    expect(pageState.present).to.deep.include(typedPageData);
    expect(store.getState().ui.redoStack).to.have.lengthOf(0);
  });

  it('applies pending edits of two fields in the order they were made', () => {
    // The first field is written before the second.
    result.current.writePageData({ ...pageData, alias: '' });
    act(() => vi.advanceTimersByTime(DEBOUNCE_TIMEOUT * 2));
    // Each write holds a snapshot of the whole form. Here the second field is
    // typed in first, so its snapshot has the old title.
    result.current.writeOtherPageData({ ...pageData, alias: 'x' });
    result.current.writePageData({ ...typedPageData, alias: 'x' });
    act(() => result.current.undoRedo.dispatchUndo());

    // Undo reverts the latest snapshot, which has the typed title.
    const pageState = selectPageDataHistory(store.getState());
    expect(pageState.present).to.deep.include({ ...pageData, alias: 'x' });
    expect(pageState.future).to.have.lengthOf(1);
    expect(pageState.future[0]).to.deep.include({
      ...typedPageData,
      alias: 'x',
    });
  });

  it('waits for Drupal AJAX to stop before it undoes', () => {
    vi.mocked(isAjaxing).mockReturnValue(true);
    // While AJAX runs, createEnhancedOnChange() holds the edit in its own
    // drupalAjaxStop listener, added before undo is pressed.
    document.addEventListener(
      'drupalAjaxStop',
      () => result.current.writePageData(typedPageData),
      { once: true },
    );
    act(() => result.current.undoRedo.dispatchUndo());
    // Nothing happens while AJAX runs.
    expect(selectPageDataHistory(store.getState()).past).to.have.lengthOf(0);
    expect(selectUndoItem(store.getState())).to.eq(undefined);

    vi.mocked(isAjaxing).mockReturnValue(false);
    act(() => document.dispatchEvent(new CustomEvent('drupalAjaxStop')));
    const pageState = selectPageDataHistory(store.getState());
    expect(pageState.present).to.deep.equal(pageData);
    expect(pageState.future).to.have.lengthOf(1);
    expect(store.getState().ui.redoStack).to.have.lengthOf(1);
  });

  it('waits for an in-flight component prop PATCH and its response before it undoes', () => {
    // A component prop PATCH is in flight, as in updateComponent's
    // onQueryStarted().
    pushCanvasLayoutRequest();
    startUpdateComponentRequest();
    act(() => result.current.undoRedo.dispatchUndo());
    // Nothing happens while the request runs.
    expect(selectLayoutHistory(store.getState()).past).to.have.lengthOf(0);

    // onQueryStarted() pops the layout request, sets the layout model from the
    // response, and then ends the updateComponent request.
    act(() => {
      popCanvasLayoutRequest();
      store.dispatch(setLayoutModel(typedLayout));
      endUpdateComponentRequest();
    });

    // Undo reverts the prop edit from the response.
    const layoutState = selectLayoutHistory(store.getState());
    expect(layoutState.present.model).to.deep.equal(layout.model);
    expect(layoutState.future).to.have.lengthOf(1);
    expect(layoutState.future[0].model).to.deep.equal(typedLayout.model);
    expect(selectRedoItem(store.getState())?.targetSlice).to.eq('layoutModel');
  });

  it('does not wait for a preview update before it undoes', () => {
    const earlierLayout = {
      ...layout,
      model: {
        'static-static-card1ab': {
          ...layout.model['static-static-card1ab'],
          text: 'Earlier text',
        },
      },
    };
    store.dispatch(setLayoutModel(earlierLayout));
    store.dispatch(setLayoutModel(typedLayout));
    act(() => result.current.undoRedo.dispatchUndo());
    // The preview update the undo starts is in flight, as in postPreview's
    // onQueryStarted().
    pushCanvasLayoutRequest();
    try {
      // The second press applies at once.
      act(() => result.current.undoRedo.dispatchUndo());
      const layoutState = selectLayoutHistory(store.getState());
      expect(layoutState.present.model).to.deep.equal(layout.model);
      expect(layoutState.future).to.have.lengthOf(2);
    } finally {
      popCanvasLayoutRequest();
    }
  });

  it('applies undo and redo pressed during a component prop PATCH in order', () => {
    const earlierLayout = {
      ...layout,
      model: {
        'static-static-card1ab': {
          ...layout.model['static-static-card1ab'],
          text: 'Earlier text',
        },
      },
    };
    store.dispatch(setLayoutModel(earlierLayout));
    startUpdateComponentRequest();
    act(() => result.current.undoRedo.dispatchUndo());
    act(() => result.current.undoRedo.dispatchUndo());
    act(() => result.current.undoRedo.dispatchRedo());
    act(() => {
      store.dispatch(setLayoutModel(typedLayout));
      endUpdateComponentRequest();
    });

    // Both undo presses reverted the edits from the latest, and the redo then
    // restored the earlier one.
    const layoutState = selectLayoutHistory(store.getState());
    expect(layoutState.present.model).to.deep.equal(earlierLayout.model);
    expect(layoutState.future).to.have.lengthOf(1);
    expect(layoutState.future[0].model).to.deep.equal(typedLayout.model);
    expect(store.getState().ui.undoStack).to.have.lengthOf(1);
    expect(store.getState().ui.redoStack).to.have.lengthOf(1);
  });

  it('sends a pending background preview update before it undoes', () => {
    const uuid = 'static-static-card1ab';
    // A listener updates the preview in real time, so the PATCH waits for
    // POLLED_BACKGROUND_TIMEOUT.
    const realTimePreview = (event) => event.setPreviewBackgroundUpdate(true);
    document.addEventListener(COMPONENT_PREVIEW_UPDATE_EVENT, realTimePreview);
    // The PATCH starts an updateComponent request, as in its onQueryStarted().
    const patchComponent = vi.fn(() => startUpdateComponentRequest());
    const writeProp = createComponentFormStateHandler({
      dispatch: store.dispatch,
      transforms: { href: {} },
      selectedComponentType: 'sdc_test:my-cta',
      selectedComponent: uuid,
      propName: 'text',
      isScalarProp: true,
      polledBackgroundUpdate: { current: null },
      component: {},
      patchComponent,
      editorFrameContext: 'entity',
      version: '1',
    });
    writeProp(
      {},
      {
        selectedComponent: uuid,
        selectedComponentType: 'sdc_test:my-cta',
        model: {
          [uuid]: { source: {}, resolved: typedLayout.model[uuid] },
        },
      },
      {},
    );
    document.removeEventListener(
      COMPONENT_PREVIEW_UPDATE_EVENT,
      realTimePreview,
    );
    expect(patchComponent).not.toHaveBeenCalled();

    // Undo sends the PATCH at once and waits for its response.
    act(() => result.current.undoRedo.dispatchUndo());
    expect(patchComponent).toHaveBeenCalledTimes(1);
    expect(selectLayoutHistory(store.getState()).past).to.have.lengthOf(0);
    act(() => {
      store.dispatch(setLayoutModel(typedLayout));
      endUpdateComponentRequest();
    });

    const layoutState = selectLayoutHistory(store.getState());
    expect(layoutState.present.model).to.deep.equal(layout.model);
    expect(layoutState.future[0].model).to.deep.equal(typedLayout.model);
    // The timer does not send the PATCH again.
    act(() => vi.advanceTimersByTime(POLLED_BACKGROUND_TIMEOUT * 2));
    expect(patchComponent).toHaveBeenCalledTimes(1);
  });
});
