import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureStore } from '@reduxjs/toolkit';

import { selectCachedComponents } from '@/features/layout/layoutModelSlice';
import {
  componentAndLayoutApi,
  mergeComponentLists,
} from '@/services/componentAndLayout';

import type { RootState } from '@/app/store';
import type { CanvasComponent, ComponentsList } from '@/types/Component';

const ADDABLE_URL = '/canvas/api/v0/config/component';
const DISABLED_URL = '/canvas/api/v0/ui/components/disabled';

const addable = (id: string, name: string): CanvasComponent => ({
  id,
  name,
  library: 'dynamic_components',
  source: 'Blocks',
  default_markup: `<div>${name}</div>`,
  css: '',
  js_header: '',
  js_footer: '',
  version: 'abc',
  broken: false,
});

// Disabled components come without a preview.
const disabled = (id: string, name: string): CanvasComponent => ({
  id,
  name,
  library: 'dynamic_components',
  source: 'Blocks',
  version: 'def',
  broken: false,
});

/** The responses of the fake server, by path. */
let responses: Record<string, () => Response> = {};

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

beforeEach(() => {
  responses = {};
  vi.stubGlobal(
    'fetch',
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const { pathname } = new URL(new Request(input, init).url);
      const respond = responses[pathname];
      return respond ? respond() : jsonResponse({}, 404);
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const fetchComponents = async () => {
  const store = configureStore({
    reducer: {
      [componentAndLayoutApi.reducerPath]: componentAndLayoutApi.reducer,
      configuration: () => ({ baseUrl: 'http://localhost/' }),
      publishReview: () => ({ autoSavesHash: {}, clientInstanceId: 'test' }),
    },
    middleware: (getDefaultMiddleware) =>
      getDefaultMiddleware().concat(componentAndLayoutApi.middleware),
  });
  const result = await store.dispatch(
    componentAndLayoutApi.endpoints.getComponents.initiate(),
  );
  return { store, result };
};

describe('getComponents', () => {
  it('merges the disabled components, flagged as disabled', async () => {
    responses[ADDABLE_URL] = () =>
      jsonResponse({
        'block.b': addable('block.b', 'Banner'),
        'block.shared': addable('block.shared', 'Shared'),
      });
    responses[DISABLED_URL] = () =>
      jsonResponse({
        'block.a': disabled('block.a', 'Accordion'),
        // A component in both lists may be added: the component list wins.
        'block.shared': disabled('block.shared', 'Shared, but disabled'),
      });

    const { store, result } = await fetchComponents();

    expect(result.error).toBeUndefined();
    const components = result.data as ComponentsList;
    // Sorted by name, as before.
    expect(Object.keys(components)).toEqual([
      'block.a',
      'block.b',
      'block.shared',
    ]);
    expect(components['block.a'].disabled).toBe(true);
    expect(components['block.a'].default_markup).toBeUndefined();
    expect(components['block.b'].disabled).toBeUndefined();
    expect(components['block.shared']).toEqual(
      addable('block.shared', 'Shared'),
    );
    // Thunks read the components from this cache key.
    expect(
      selectCachedComponents(store.getState() as unknown as RootState),
    ).toEqual(components);
  });

  it('accepts an empty list of disabled components', async () => {
    responses[ADDABLE_URL] = () =>
      jsonResponse({ 'block.b': addable('block.b', 'Banner') });
    responses[DISABLED_URL] = () => jsonResponse({});

    const { result } = await fetchComponents();

    expect(result.data).toEqual({ 'block.b': addable('block.b', 'Banner') });
  });

  it('returns the component list alone when the disabled components fail to load', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    responses[ADDABLE_URL] = () =>
      jsonResponse({ 'block.b': addable('block.b', 'Banner') });
    responses[DISABLED_URL] = () => jsonResponse({ message: 'Denied' }, 403);

    const { result } = await fetchComponents();

    expect(result.error).toBeUndefined();
    expect(result.data).toEqual({ 'block.b': addable('block.b', 'Banner') });
    expect(warn).toHaveBeenCalledOnce();
  });

  it('fails when the component list fails to load', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    responses[ADDABLE_URL] = () => jsonResponse({ message: 'Broken' }, 500);
    responses[DISABLED_URL] = () =>
      jsonResponse({ 'block.a': disabled('block.a', 'Accordion') });

    const { result } = await fetchComponents();

    expect(result.data).toBeUndefined();
    expect(result.error).toMatchObject({ status: 500 });
  });
});

describe('mergeComponentLists', () => {
  it('accepts an empty component list from the server', () => {
    // An empty PHP array is encoded as a JSON array.
    expect(
      mergeComponentLists([] as unknown as ComponentsList, {
        'block.a': disabled('block.a', 'Accordion'),
      }),
    ).toEqual({
      'block.a': { ...disabled('block.a', 'Accordion'), disabled: true },
    });
  });
});
