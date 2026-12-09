import { Provider } from 'react-redux';
import { describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';

import { makeStore } from '@/app/store';
import {
  MAX_CONCURRENT_USAGE_REQUESTS,
  useComponentUsages,
} from '@/features/build/useComponentUsages';

import type { PropsWithChildren } from 'react';

const mocks = vi.hoisted(() => ({
  requests: [] as Array<{
    id: string;
    resolve: (usage: unknown) => void;
    unsubscribe: () => void;
  }>,
}));

vi.mock(import('@/services/componentAndLayout'), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    componentAndLayoutApi: {
      ...original.componentAndLayoutApi,
      endpoints: {
        ...original.componentAndLayoutApi.endpoints,
        getComponentUsageDetails: {
          // A thunk, as RTK Query's initiate() returns.
          initiate: (id: string) => () => {
            let resolve: (usage: unknown) => void = () => {};
            const promise = new Promise((done) => {
              resolve = done;
            });
            const request = { id, resolve, unsubscribe: vi.fn() };
            mocks.requests.push(request);
            return { unwrap: () => promise, unsubscribe: request.unsubscribe };
          },
        },
      },
    } as never,
  };
});

describe('useComponentUsages', () => {
  it('sends a few requests at a time, and the next as each one answers', async () => {
    mocks.requests = [];
    const store = makeStore();
    const ids = ['js.a', 'js.b', 'js.c', 'js.d', 'js.e', 'js.f'];
    const { result, rerender, unmount } = renderHook(
      ({ list }) => useComponentUsages(list),
      {
        initialProps: { list: ids.slice(0, 5) },
        wrapper: ({ children }: PropsWithChildren) => (
          <Provider store={store}>{children}</Provider>
        ),
      },
    );

    expect(mocks.requests.map((request) => request.id)).toEqual(
      ids.slice(0, MAX_CONCURRENT_USAGE_REQUESTS),
    );
    expect(result.current['js.a']).toEqual({ status: 'loading' });

    await act(async () => mocks.requests[0].resolve({ pattern: [] }));
    await waitFor(() =>
      expect(result.current['js.a']).toEqual({
        status: 'done',
        usage: { pattern: [] },
      }),
    );
    expect(mocks.requests.map((request) => request.id)).toContain('js.e');

    // Rows that come into view later are queued after the others.
    rerender({ list: ids });
    expect(mocks.requests).toHaveLength(5);
    await act(async () => mocks.requests[1].resolve(null));
    await waitFor(() => expect(mocks.requests).toHaveLength(6));
    expect(result.current['js.b']).toEqual({ status: 'done', usage: null });

    unmount();
    expect(mocks.requests[0].unsubscribe).toHaveBeenCalled();
  });
});
