import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import { setInitialLayoutModel } from '@/features/layout/layoutModelSlice';
import { selectReturnTo } from '@/features/ui/uiSlice';
import useReturnableLocation, {
  getCodeComponentNames,
} from '@/hooks/useReturnableLocation';

import type { PropsWithChildren } from 'react';
import type { AppStore } from '@/app/store';
import type {
  LayoutModelSliceState,
  RegionNode,
} from '@/features/layout/layoutModelSlice';

// URL-encoded slashes, as in ?from=%2Fbuild.
// @cspell:ignore Fbuild

vi.mock('@/hooks/useEntityTitle', () => ({
  useEntityTitle: () => 'Pricing',
}));

vi.mock('@/services/componentAndLayout', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetPageLayoutQuery: (args: unknown) => ({
    data:
      typeof args === 'object' ? { resolvedPageVariant: 'default' } : undefined,
  }),
}));

const layout = [
  {
    nodeType: 'region',
    id: 'content',
    name: 'Content',
    components: [
      {
        nodeType: 'component',
        uuid: 'a',
        type: 'js.card@abc',
        slots: [
          {
            nodeType: 'slot',
            id: 'a/body',
            name: 'body',
            components: [
              {
                nodeType: 'component',
                uuid: 'b',
                type: 'js.button@def',
                slots: [],
              },
              {
                nodeType: 'component',
                uuid: 'c',
                type: 'sdc.canvas_test_sdc.heading@123',
                slots: [],
              },
            ],
          },
        ],
      },
      {
        nodeType: 'component',
        uuid: 'd',
        type: 'js.card@abc',
        slots: [],
      },
    ],
  },
] as unknown as RegionNode[];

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

describe('getCodeComponentNames', () => {
  it('lists each code component in a layout once', () => {
    expect(getCodeComponentNames(layout)).toEqual(['button', 'card']);
  });
});

describe('useReturnableLocation', () => {
  it('records an Edit page with the shared parts it uses', () => {
    const store = makeStore();
    act(() => {
      store.dispatch(
        setInitialLayoutModel({
          layout,
          model: {},
          updatePreview: false,
          contentTemplate: {
            entityType: 'node',
            bundle: 'article',
            viewMode: 'full',
          },
        } as LayoutModelSliceState),
      );
    });
    renderAt('/editor/node/7/component/a', store);

    expect(selectReturnTo(store.getState())).toEqual({
      path: '/editor/node/7',
      label: 'Pricing',
      parts: {
        codeComponents: ['button', 'card'],
        contentTemplate: {
          entityType: 'node',
          bundle: 'article',
          viewMode: 'full',
        },
        pageVariant: 'default',
      },
    });
  });

  it('records a page the brand kit is opened over from Edit', () => {
    const store = renderAt('/editor/canvas_page/3?task=brand-kit');
    expect(selectReturnTo(store.getState())).toEqual({
      path: '/editor/canvas_page/3',
      label: 'Pricing',
    });
  });

  it('records the path before the layout loads', () => {
    const store = renderAt('/editor/canvas_page/3');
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
