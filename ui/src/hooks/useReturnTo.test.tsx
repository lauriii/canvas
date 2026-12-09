import { act } from 'react';
import { useLocation } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, renderHook, screen } from '@testing-library/react';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import {
  forgetPath,
  forgetReturnTo,
  selectLastBuildPath,
  selectLastBuildSection,
  selectReturnTo,
  setLastBuildLocation,
  setLastBuildPart,
  setReturnTo,
  uiSlice,
} from '@/features/ui/uiSlice';
import useReturnTo, { isReturnNavigation } from '@/hooks/useReturnTo';
import { pageDataFormApi } from '@/services/pageDataForm';

import type { PropsWithChildren } from 'react';
import type { AppStore } from '@/app/store';

// URL-encoded slashes, as in ?from=%2Feditor.
// @cspell:ignore Feditor Fnode Fcomponent Fexample Fabc

const mocks = vi.hoisted(() => ({ uid: undefined as string | undefined }));

vi.mock('@/utils/drupal-globals', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getCurrentUserId: () => mocks.uid,
}));

const Location = () => {
  const { pathname, search, state } = useLocation();
  return (
    <div data-testid="location" data-return={isReturnNavigation(state)}>
      {`${pathname}${search}`}
    </div>
  );
};

const Back = () => {
  const { returnToPage } = useReturnTo();
  return (
    <button type="button" onClick={returnToPage}>
      Back
    </button>
  );
};

const renderBack = (store: AppStore, location: string) =>
  render(
    <AppWrapper store={store} location={location} path="*">
      <Back />
      <Location />
    </AppWrapper>,
  );

describe('useReturnTo', () => {
  afterEach(() => {
    window.sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('goes back to the page, with a fresh page data form', () => {
    const store = makeStore();
    store.dispatch(
      setReturnTo({ path: '/editor/canvas_page/7', label: 'Pricing' }),
    );
    const dispatch = vi.spyOn(store, 'dispatch');
    renderBack(store, '/code-editor/component/card');

    act(() => screen.getByRole('button', { name: 'Back' }).click());

    expect(screen.getByTestId('location')).toHaveTextContent(
      /^\/editor\/canvas_page\/7$/,
    );
    expect(screen.getByTestId('location')).toHaveAttribute(
      'data-return',
      'true',
    );
    expect(dispatch).toHaveBeenCalledWith(
      pageDataFormApi.util.invalidateTags([
        { type: 'PageDataForm', id: 'FORM' },
      ]),
    );
  });

  it('goes back to the page Build was opened from (?from=) first', () => {
    const store = makeStore();
    store.dispatch(
      setReturnTo({ path: '/editor/canvas_page/7', label: 'Pricing' }),
    );
    renderBack(
      store,
      '/pattern/hero?from=%2Feditor%2Fnode%2F3%2Fcomponent%2Fabc',
    );

    act(() => screen.getByRole('button', { name: 'Back' }).click());

    // With the same component selected.
    expect(screen.getByTestId('location')).toHaveTextContent(
      /^\/editor\/node\/3\/component\/abc$/,
    );
  });

  it('ignores a ?from= that is not an Edit page', () => {
    const store = makeStore();
    store.dispatch(
      setReturnTo({ path: '/editor/canvas_page/7', label: 'Pricing' }),
    );
    renderBack(store, '/pattern/hero?from=%2F%2Fexample.com');

    act(() => screen.getByRole('button', { name: 'Back' }).click());

    expect(screen.getByTestId('location')).toHaveTextContent(
      /^\/editor\/canvas_page\/7$/,
    );
  });

  it('goes to the Edit home when no page is known', () => {
    renderBack(makeStore(), '/template/node/article/full');

    act(() => screen.getByRole('button', { name: 'Back' }).click());

    expect(screen.getByTestId('location')).toHaveTextContent(/^\/editor$/);
  });

  it('exposes the page to return to', () => {
    const store = makeStore();
    store.dispatch(setReturnTo({ path: '/editor/node/3', label: 'News' }));
    const { result } = renderHook(() => useReturnTo(), {
      wrapper: ({ children }: PropsWithChildren) => (
        <AppWrapper store={store} location="/build" path="*">
          {children}
        </AppWrapper>
      ),
    });
    expect(result.current.returnTo).toEqual({
      path: '/editor/node/3',
      label: 'News',
    });
  });
});

describe('returnTo state', () => {
  afterEach(() => {
    window.sessionStorage.clear();
    vi.restoreAllMocks();
    mocks.uid = undefined;
  });

  it('is kept per user, so the next user in the tab starts afresh', async () => {
    const returnTo = { path: '/editor/canvas_page/7', label: 'Pricing' };
    mocks.uid = '1';
    makeStore().dispatch(setReturnTo(returnTo));
    expect(window.sessionStorage.getItem('Canvas.returnTo.1')).not.toBeNull();

    // A reload after logging in as another user.
    vi.resetModules();
    mocks.uid = '2';
    const otherUser = await import('@/features/ui/uiSlice');
    expect(otherUser.initialState.returnTo).toBeNull();

    vi.resetModules();
    mocks.uid = '1';
    const sameUser = await import('@/features/ui/uiSlice');
    expect(sameUser.initialState.returnTo).toEqual(returnTo);
  });

  it('is mirrored to sessionStorage', () => {
    const store = makeStore();
    const returnTo = { path: '/editor/canvas_page/7', label: 'Pricing' };
    store.dispatch(setReturnTo(returnTo));
    expect(
      JSON.parse(window.sessionStorage.getItem('Canvas.returnTo') ?? 'null'),
    ).toEqual(returnTo);

    store.dispatch(forgetReturnTo());
    expect(window.sessionStorage.getItem('Canvas.returnTo')).toBeNull();
  });

  it('works when storage is unavailable', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('Blocked');
    });
    const store = makeStore();
    store.dispatch(setReturnTo({ path: '/editor/node/1', label: 'One' }));
    expect(selectReturnTo(store.getState())?.path).toBe('/editor/node/1');
  });

  it('forgets a deleted page only', () => {
    const state = uiSlice.reducer(
      undefined,
      setReturnTo({ path: '/editor/canvas_page/7', label: 'Pricing' }),
    );
    expect(
      uiSlice.reducer(state, forgetPath('/editor/canvas_page/8')).returnTo,
    ).not.toBeNull();
    expect(
      uiSlice.reducer(state, forgetPath('/editor/canvas_page/7')).returnTo,
    ).toBeNull();
  });

  it('remembers the last Build location and section for the tab', () => {
    const store = makeStore();
    store.dispatch(
      setLastBuildLocation({ path: '/pattern/hero', section: 'patterns' }),
    );
    // A location outside the sections keeps the last section.
    store.dispatch(setLastBuildLocation({ path: '/app/tool', section: null }));
    expect(selectLastBuildPath(store.getState())).toBe('/app/tool');
    expect(selectLastBuildSection(store.getState())).toBe('patterns');
    expect(
      JSON.parse(window.sessionStorage.getItem('Canvas.lastBuildPath') ?? ''),
    ).toBe('/app/tool');
    expect(
      JSON.parse(
        window.sessionStorage.getItem('Canvas.lastBuildSection') ?? '',
      ),
    ).toBe('patterns');
  });

  it('forgets the last Build location when its item is deleted', () => {
    const state = uiSlice.reducer(
      undefined,
      setLastBuildLocation({
        path: '/pattern/hero/component/abc',
        section: 'patterns',
      }),
    );
    expect(
      uiSlice.reducer(state, forgetPath('/pattern/other')).lastBuildPath,
    ).not.toBeNull();
    const forgotten = uiSlice.reducer(state, forgetPath('/pattern/hero'));
    expect(forgotten.lastBuildPath).toBeNull();
    // The section is still there.
    expect(forgotten.lastBuildSection).toBe('patterns');
  });

  it.each([
    ['/code-editor/component/card', '/code-editor/component/card'],
    ['/pattern/hero', '/pattern/hero'],
    ['/template/node/article/full/1', '/template/node/article/full'],
    ['/editor/page_variant/default', '/editor/page_variant/default'],
    // The brand kit, open over a page that was deleted.
    ['/editor/canvas_page/7?task=brand-kit', '/editor/canvas_page/7'],
  ])(
    'forgets the part to continue with at %s when %s is deleted',
    (path, deleted) => {
      const state = uiSlice.reducer(
        undefined,
        setLastBuildPart({ path, label: 'Part' }),
      );
      expect(
        uiSlice.reducer(state, forgetPath('/pattern/other')).lastBuildPart,
      ).not.toBeNull();
      expect(
        uiSlice.reducer(state, forgetPath(deleted)).lastBuildPart,
      ).toBeNull();
    },
  );
});
