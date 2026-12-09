import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import { selectReturnTo } from '@/features/ui/uiSlice';
import useReturnableLocation from '@/hooks/useReturnableLocation';

import type { PropsWithChildren } from 'react';
import type { AppStore } from '@/app/store';

// URL-encoded slashes, as in ?from=%2Fbuild.
// @cspell:ignore Fbuild

vi.mock('@/hooks/useEntityTitle', () => ({
  useEntityTitle: () => 'Pricing',
}));

const renderAt = (location: string, store: AppStore = makeStore()) => {
  renderHook(() => useReturnableLocation(), {
    wrapper: ({ children }: PropsWithChildren) => (
      <AppWrapper store={store} location={location} path="*">
        {children}
      </AppWrapper>
    ),
  });
  return store;
};

describe('useReturnableLocation', () => {
  it('records an Edit page with its title', () => {
    const store = renderAt('/editor/node/7/component/a');
    expect(selectReturnTo(store.getState())).toEqual({
      path: '/editor/node/7',
      label: 'Pricing',
    });
  });

  it('records a page the brand kit is opened over from Edit', () => {
    const store = renderAt('/editor/canvas_page/3?task=brand-kit');
    expect(selectReturnTo(store.getState())).toEqual({
      path: '/editor/canvas_page/3',
      label: 'Pricing',
    });
  });

  it.each([
    '/template/node/article/full/7',
    '/pattern/hero',
    '/editor/page_variant/default',
    '/editor',
    // A page that only previews the brand kit opened from the Build home.
    '/editor/canvas_page/10?task=brand-kit&from=%2Fbuild',
  ])('does not record %s', (location) => {
    const store = renderAt(location);
    expect(selectReturnTo(store.getState())).toBeNull();
  });
});
