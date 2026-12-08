import { act } from 'react';
import { useLocation } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, renderHook, screen } from '@testing-library/react';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import {
  forgetReturnTo,
  selectReturnTo,
  setReturnTo,
  uiSlice,
} from '@/features/ui/uiSlice';
import useReturnTo, { isReturnNavigation } from '@/hooks/useReturnTo';
import { pageDataFormApi } from '@/services/pageDataForm';

import type { PropsWithChildren } from 'react';
import type { AppStore } from '@/app/store';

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
      uiSlice.reducer(state, forgetReturnTo('/editor/canvas_page/8')).returnTo,
    ).not.toBeNull();
    expect(
      uiSlice.reducer(state, forgetReturnTo('/editor/canvas_page/7')).returnTo,
    ).toBeNull();
  });
});
