import { createElement, useCallback } from 'react';
import { Provider } from 'react-redux';
import { afterEach, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

import { useAppSelector } from '@/app/hooks';
import { makeStore } from '@/app/store';
import { DEBOUNCE_TIMEOUT } from '@/components/form/react-hook-form/fields/componentFormData';
import {
  createPageDataFormStateHandler,
  useRespondToPageDataStoreUpdates,
} from '@/components/form/react-hook-form/fields/pageDataFormHandlers';
import { usePageDataFieldHandlers } from '@/components/form/react-hook-form/fields/usePageDataFieldHandlers';
import { useDebouncedFormState } from '@/components/form/react-hook-form/hooks/useDebouncedFormState';
import {
  pageDataOwnerSlice,
  pageDataSlice,
  resetPageData,
  selectPageData,
  selectPageDataHistory,
  setInitialPageData,
  setPageData,
  updatePageDataExternally,
} from '@/features/pageData/pageDataSlice';
import {
  initialState,
  pushUndo,
  selectUndoItem,
  UndoRedoActionCreators,
} from '@/features/ui/uiSlice';
import { isAjaxing } from '@/utils/isAjaxing';

vi.mock('@/utils/isAjaxing', () => ({ isAjaxing: vi.fn() }));

let pageData = {
  title: [{ value: 'Some title' }],
};

describe('Set page state', () => {
  it('Should set page state', () => {
    const state = pageDataSlice.reducer({}, setPageData(pageData));
    expect(state).to.deep.equal(pageData);
  });

  it('Should reset page state', () => {
    const state = pageDataSlice.reducer(pageData, resetPageData());
    expect(state).to.deep.equal({});
  });

  it('Should replace page state with initial data', () => {
    const initialPageData = { status: [{ value: true }] };
    const state = pageDataSlice.reducer(
      pageData,
      setInitialPageData({ values: initialPageData, owner: null }),
    );
    expect(state).to.deep.equal(initialPageData);
  });

  it('Should record the entity that owns the initial page data', () => {
    const owner = { entityType: 'canvas_page', entityId: '123' };
    const action = setInitialPageData({ values: pageData, owner });

    expect(pageDataOwnerSlice.reducer(null, action)).to.deep.equal(owner);
  });

  it('Should reset the page data owner', () => {
    const owner = { entityType: 'canvas_page', entityId: '123' };

    expect(pageDataOwnerSlice.reducer(owner, resetPageData())).to.equal(null);
  });
});

describe('Page data form writes', () => {
  const pageDataPresent = (store) =>
    selectPageDataHistory(store.getState()).present;

  afterEach(() => {
    document.body.innerHTML = '';
    document.body.removeAttribute('data-canvas-layout-request-in-progress');
  });

  it('Should remove keys whose value is undefined', () => {
    const state = pageDataSlice.reducer(
      { 'field_tags[0]': 'a', 'field_tags[1]': 'b' },
      setPageData({ 'field_tags[0]': 'a', 'field_tags[1]': undefined }),
    );
    expect(state).to.deep.equal({ 'field_tags[0]': 'a' });
  });

  it('Should write only the changed field', () => {
    const store = makeStore({
      pageData: {
        present: { 'title[0][value]': 'Old', 'body[0][value]': 'Body' },
        past: [],
        future: [],
      },
      ui: initialState,
    });
    const writePageData = createPageDataFormStateHandler(store.dispatch);
    // The AI assistant sets the title while a body write waits for its
    // debounce timeout. The body write holds the form state with the old title.
    store.dispatch(updatePageDataExternally({ 'title[0][value]': 'AI' }));
    writePageData(
      { 'title[0][value]': 'Old', 'body[0][value]': 'Typed' },
      'body[0][value]',
    );
    expect(pageDataPresent(store)).to.deep.include({
      'title[0][value]': 'AI',
      'body[0][value]': 'Typed',
    });
  });

  it('Should cancel only the pending write of an externally updated field', () => {
    vi.useFakeTimers();
    const store = makeStore({
      pageData: {
        present: { 'title[0][value]': 'Old', 'body[0][value]': 'Body' },
        past: [],
        future: [],
      },
      ui: initialState,
    });
    const rhfContext = { setValue: vi.fn() };
    // Two page data fields, as in PageDataFormField.
    const { result } = renderHook(
      () => {
        const pageData = useAppSelector(selectPageData);
        const writeTitle = useDebouncedFormState(
          createPageDataFormStateHandler(store.dispatch),
        );
        const writeBody = useDebouncedFormState(
          createPageDataFormStateHandler(store.dispatch),
        );
        useRespondToPageDataStoreUpdates(
          'title[0][value]',
          pageData,
          rhfContext,
          store.dispatch,
          writeTitle.cancel,
        );
        useRespondToPageDataStoreUpdates(
          'body[0][value]',
          pageData,
          rhfContext,
          store.dispatch,
          writeBody.cancel,
        );
        return { writeTitle, writeBody };
      },
      {
        wrapper: ({ children }) => createElement(Provider, { store }, children),
      },
    );

    // The user types in both fields, then the AI assistant sets the title
    // before the writes' debounce timeout.
    result.current.writeTitle(
      { 'title[0][value]': 'Typed', 'body[0][value]': 'Body' },
      'title[0][value]',
    );
    result.current.writeBody(
      { 'title[0][value]': 'Typed', 'body[0][value]': 'Typed body' },
      'body[0][value]',
    );
    act(() =>
      store.dispatch(updatePageDataExternally({ 'title[0][value]': 'AI' })),
    );
    act(() => vi.advanceTimersByTime(DEBOUNCE_TIMEOUT * 2));
    vi.useRealTimers();

    expect(pageDataPresent(store)).to.deep.include({
      'title[0][value]': 'AI',
      'body[0][value]': 'Typed body',
      externalUpdates: [],
    });
    expect(rhfContext.setValue).toHaveBeenCalledOnce();
    expect(rhfContext.setValue.mock.calls[0].slice(0, 2)).to.deep.equal([
      'title[0][value]',
      'AI',
    ]);
  });

  it('Should cancel only the write of an externally updated field that waits for Drupal AJAX', () => {
    vi.useFakeTimers();
    const store = makeStore({
      pageData: {
        present: { 'title[0][value]': 'Old', 'body[0][value]': 'Body' },
        past: [],
        future: [],
      },
      ui: initialState,
    });
    const rhfContext = { setValue: vi.fn() };
    // Wires a page data field as PageDataFormField does.
    const usePageDataField = (fieldName, pageData) => {
      const write = useDebouncedFormState(
        createPageDataFormStateHandler(store.dispatch),
      );
      const { stableOnChange, latestPropsRef, cancelQueuedWrites } =
        usePageDataFieldHandlers({
          fieldName,
          props: {},
          formState: pageData,
          dispatch: store.dispatch,
          formContext: null,
          updatePageDataStore: write,
        });
      latestPropsRef.current.field = { onChange: () => {} };
      const cancelPendingWrites = useCallback(() => {
        cancelQueuedWrites();
        write.cancel();
      }, [cancelQueuedWrites, write]);
      useRespondToPageDataStoreUpdates(
        fieldName,
        pageData,
        rhfContext,
        store.dispatch,
        cancelPendingWrites,
      );
      return stableOnChange;
    };
    const { result } = renderHook(
      () => {
        const pageData = useAppSelector(selectPageData);
        return {
          changeTitle: usePageDataField('title[0][value]', pageData),
          changeBody: usePageDataField('body[0][value]', pageData),
        };
      },
      {
        wrapper: ({ children }) => createElement(Provider, { store }, children),
      },
    );
    const typeIn = (onChange, value) => {
      const input = document.createElement('input');
      input.value = value;
      onChange({ target: input });
    };

    // The user types in both fields while Drupal AJAX runs, so the writes
    // wait for drupalAjaxStop. Then the AI assistant sets the title.
    vi.mocked(isAjaxing).mockReturnValue(true);
    typeIn(result.current.changeTitle, 'Typed');
    typeIn(result.current.changeBody, 'Typed body');
    act(() =>
      store.dispatch(updatePageDataExternally({ 'title[0][value]': 'AI' })),
    );
    vi.mocked(isAjaxing).mockReturnValue(false);
    act(() => document.dispatchEvent(new CustomEvent('drupalAjaxStop')));
    act(() => vi.advanceTimersByTime(DEBOUNCE_TIMEOUT * 2));
    vi.useRealTimers();

    expect(pageDataPresent(store)).to.deep.include({
      'title[0][value]': 'AI',
      'body[0][value]': 'Typed body',
      externalUpdates: [],
    });
  });

  it('Should remove the indexes of deselected multi-select values', () => {
    document.body.innerHTML = `
      <select multiple data-is-multiselect="true" name="field_tags[]">
        <option value="a">A</option>
        <option value="b">B</option>
        <option value="c">C</option>
      </select>`;
    const store = makeStore({
      pageData: {
        present: {
          'title[0][value]': 'Title',
          'field_tags[0]': 'a',
          'field_tags[1]': 'b',
        },
        past: [],
        future: [],
      },
      ui: initialState,
    });
    createPageDataFormStateHandler(store.dispatch)(
      { 'title[0][value]': 'Title', 'field_tags[]': ['b'] },
      'field_tags[]',
    );
    expect(pageDataPresent(store)).to.deep.equal({
      'title[0][value]': 'Title',
      'field_tags[0]': 'b',
    });
  });
});

describe('Undo/redo', () => {
  it('Should support undo when past state exists', () => {
    const store = makeStore({
      pageData: { present: pageData, past: [{}], future: [] },
      ui: initialState,
    });
    let state = selectPageDataHistory(store.getState());
    expect(state.present).to.deep.equal(pageData);
    expect(state.past).to.have.lengthOf(1);
    expect(state.future).to.have.lengthOf(0);
    store.dispatch(UndoRedoActionCreators.undo('pageData'));

    state = selectPageDataHistory(store.getState());
    expect(state.present).to.deep.equal({});
    expect(state.past).to.have.lengthOf(0);
    expect(state.future).to.have.lengthOf(1);
  });

  it('Should support redo when future state exists', () => {
    const store = makeStore({
      pageData: { present: pageData, past: [{}], future: [] },
      ui: initialState,
    });
    let state = selectPageDataHistory(store.getState());
    expect(state.present).to.deep.equal(pageData);
    store.dispatch(UndoRedoActionCreators.undo('pageData'));

    state = selectPageDataHistory(store.getState());
    expect(state.present).to.deep.equal({});
    expect(state.past).to.have.lengthOf(0);
    expect(state.future).to.have.lengthOf(1);
    store.dispatch(UndoRedoActionCreators.redo('pageData'));

    state = selectPageDataHistory(store.getState());
    expect(state.present).to.deep.equal(pageData);
    expect(state.past).to.have.lengthOf(1);
    expect(state.future).to.have.lengthOf(0);
  });

  it('Should not support undo of initial load', () => {
    const store = makeStore({
      pageData: { present: {}, past: [], future: [] },
      ui: initialState,
    });
    let state = selectPageDataHistory(store.getState());
    expect(state.present).to.deep.equal({});
    expect(state.past).to.have.lengthOf(0);
    expect(state.future).to.have.lengthOf(0);
    store.dispatch(setPageData(pageData));

    state = selectPageDataHistory(store.getState());
    expect(state.present).to.deep.equal(pageData);
    expect(state.past).to.have.lengthOf(0);
    expect(state.future).to.have.lengthOf(0);
  });

  it('Should not add a navigation reset to undo history', () => {
    const store = makeStore({
      pageData: { present: pageData, past: [{}], future: [] },
      ui: initialState,
    });

    store.dispatch(resetPageData());

    const state = selectPageDataHistory(store.getState());
    expect(state.present).to.deep.equal({});
    expect(state.past).to.have.lengthOf(1);
    expect(state.future).to.have.lengthOf(0);
    expect(store.getState().ui.undoStack).to.deep.equal([]);
  });

  it('Should prune future state if undo type changes', () => {
    const store = makeStore({
      pageData: { present: pageData, past: [], future: [] },
      ui: initialState,
    });
    const newState = {
      ...pageData,
      published: [{ value: true }],
    };
    let state = selectPageDataHistory(store.getState());
    expect(state.present).to.deep.equal(pageData);
    store.dispatch(setPageData(newState));

    state = selectPageDataHistory(store.getState());
    expect(state.past).to.have.lengthOf(1);
    expect(state.future).to.have.lengthOf(0);

    store.dispatch(UndoRedoActionCreators.undo('pageData'));
    state = selectPageDataHistory(store.getState());
    expect(state.present).to.deep.equal(pageData);
    expect(state.past).to.have.lengthOf(0);
    expect(state.future).to.have.lengthOf(1);

    store.dispatch(
      pushUndo({
        targetSlice: 'layoutModel',
        routeSnapshot: {
          pathname: '/test',
          search: '',
          hash: '',
        },
      }),
    );
    const undoRedoType = selectUndoItem(store.getState());
    console.log('undoRedoType', undoRedoType);
    expect(undoRedoType.targetSlice).to.eq('layoutModel');

    state = selectPageDataHistory(store.getState());
    expect(state.present).to.deep.equal(pageData);
    expect(state.past).to.have.lengthOf(0);
    expect(state.future).to.have.lengthOf(0);
  });
});
