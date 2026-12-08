import { afterEach, describe, expect, it, vi } from 'vitest';

import { makeStore } from '@/app/store';
import { initialState as configurationInitialState } from '@/features/configuration/configurationSlice';
import { componentAndLayoutApi } from '@/services/componentAndLayout';
import { patternApi } from '@/services/patterns';

// The Edit-mode kit mutations update the cached listings at once, and restore
// them when the server rejects the change.
describe('Edit-mode kit mutations', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // Serves `listing` at `listUrl`, and answers PATCH requests with `status`.
  const stubFetch = (
    listUrl: string,
    listing: Record<string, unknown>,
    status: number,
  ) => {
    const patched = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = input instanceof Request ? input : null;
        const url = String(request ? request.url : input);
        const method = request?.method ?? init?.method ?? 'GET';
        if (url.endsWith('session/token')) {
          return new Response('token');
        }
        if (method === 'PATCH') {
          patched(url, await (request ? request.json() : init?.body));
          // The response never arrives before the cache is checked.
          await new Promise((resolve) => setTimeout(resolve, 0));
          return Response.json({}, { status });
        }
        if (url.endsWith(listUrl)) {
          return Response.json(listing);
        }
        return Response.json({});
      }),
    );
    return patched;
  };

  const makeTestStore = () =>
    // Requests need an absolute URL outside a browser.
    makeStore({
      configuration: { ...configurationInitialState, baseUrl: 'http://test/' },
    });

  it.each([
    [200, true],
    [403, false],
  ])(
    'hides a component at once, and on a %i response keeps it hidden: %s',
    async (status, keptHidden) => {
      const patched = stubFetch(
        'canvas/api/v0/config/component',
        { 'sdc.theme.heading': { id: 'sdc.theme.heading', name: 'Heading' } },
        status,
      );
      const store = makeTestStore();
      const subscription = store.dispatch(
        componentAndLayoutApi.endpoints.getComponents.initiate(),
      );
      await subscription;
      const isHidden = () =>
        componentAndLayoutApi.endpoints.getComponents.select()(store.getState())
          .data?.['sdc.theme.heading']?.hiddenInEditMode;

      const mutation = store.dispatch(
        componentAndLayoutApi.endpoints.setComponentHiddenInEditMode.initiate({
          id: 'sdc.theme.heading',
          hidden: true,
        }),
      );
      expect(isHidden()).toBe(true);
      await mutation;
      expect(patched).toHaveBeenCalledWith(
        expect.stringMatching(
          /canvas\/api\/v0\/config\/component\/sdc\.theme\.heading$/,
        ),
        // Not auto-saved: no client instance is added.
        { hiddenInEditMode: true },
      );
      // Let the rollback, if any, apply.
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(!!isHidden()).toBe(keptHidden);
      subscription.unsubscribe();
    },
  );

  it.each([
    [200, false],
    [403, true],
  ])(
    'shows a pattern at once, and on a %i response keeps it hidden: %s',
    async (status, keptHidden) => {
      const patched = stubFetch(
        'canvas/api/v0/config/pattern',
        { hero: { id: 'hero', name: 'Hero', hiddenInEditMode: true } },
        status,
      );
      const store = makeTestStore();
      const subscription = store.dispatch(
        patternApi.endpoints.getPatterns.initiate(),
      );
      await subscription;
      const isHidden = () =>
        patternApi.endpoints.getPatterns.select()(store.getState()).data?.hero
          ?.hiddenInEditMode;

      const mutation = store.dispatch(
        patternApi.endpoints.setPatternHiddenInEditMode.initiate({
          id: 'hero',
          hidden: false,
        }),
      );
      expect(isHidden()).toBe(false);
      await mutation;
      expect(patched).toHaveBeenCalledWith(
        expect.stringMatching(/canvas\/api\/v0\/config\/pattern\/hero$/),
        { hiddenInEditMode: false },
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(isHidden()).toBe(keptHidden);
      subscription.unsubscribe();
    },
  );
});
