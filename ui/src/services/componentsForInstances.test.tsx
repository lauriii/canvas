import { Provider } from 'react-redux';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureStore } from '@reduxjs/toolkit';
import { render, renderHook, screen, waitFor } from '@testing-library/react';

import ComponentList from '@/components/list/ComponentList';
import useComponentsForInstances from '@/hooks/useComponentsForInstances';
import { componentAndLayoutApi } from '@/services/componentAndLayout';
import {
  mergeComponentLists,
  selectComponentsForInstances,
} from '@/services/componentsForInstances';

import type { ReactNode } from 'react';
import type { RootState } from '@/app/store';
import type { CanvasComponent, ComponentsList } from '@/types/Component';

vi.mock('@/hooks/useCanvasHeadlessSettings', () => ({
  useCanvasHeadlessSettings: () => undefined,
}));

vi.mock('@/services/headlessFrontends', () => ({
  useGetFrontendsQuery: () => ({ data: undefined, isLoading: false }),
}));

vi.mock('react-error-boundary', () => ({
  useErrorBoundary: () => ({ showBoundary: vi.fn() }),
}));

vi.mock('@/components/list/ListItem', () => ({
  default: () => null,
}));

vi.mock('@/components/list/LibraryItemList', () => ({
  default: ({
    items,
  }: {
    items?: Record<string, { id: string; name: string }>;
  }) => (
    <div>
      {Object.values(items ?? {}).map((item) => (
        <span key={item.id}>{item.name}</span>
      ))}
    </div>
  ),
}));

const ADDABLE_URL = '/canvas/api/v0/config/component';
const DISABLED_URL = '/canvas/api/v0/ui/components/disabled';
const FOLDERS_URL = '/canvas/api/v0/config/folder';

const component = (id: string, name: string): CanvasComponent => ({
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

/** The responses of the fake server, by path. */
let responses: Record<string, () => Response> = {};
let requestedPaths: string[] = [];

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

beforeEach(() => {
  requestedPaths = [];
  responses = {
    [ADDABLE_URL]: () =>
      jsonResponse({
        'block.b': component('block.b', 'Banner'),
        'block.shared': component('block.shared', 'Shared'),
      }),
    [DISABLED_URL]: () =>
      jsonResponse({
        'block.a': component('block.a', 'Accordion'),
        // A component in both lists may be added: the component list wins.
        'block.shared': component('block.shared', 'Shared, but disabled'),
      }),
    [FOLDERS_URL]: () => jsonResponse({}),
  };
  vi.stubGlobal(
    'fetch',
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const { pathname } = new URL(new Request(input, init).url);
      requestedPaths.push(pathname);
      const respond = responses[pathname];
      return respond ? respond() : jsonResponse({}, 404);
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const makeStore = () =>
  configureStore({
    reducer: {
      [componentAndLayoutApi.reducerPath]: componentAndLayoutApi.reducer,
      configuration: () => ({ baseUrl: 'http://localhost/' }),
      publishReview: () => ({ autoSavesHash: {}, clientInstanceId: 'test' }),
    },
    middleware: (getDefaultMiddleware) =>
      getDefaultMiddleware().concat(componentAndLayoutApi.middleware),
  });

type Store = ReturnType<typeof makeStore>;

const loadBothLists = async (store: Store) => {
  await Promise.all([
    store.dispatch(componentAndLayoutApi.endpoints.getComponents.initiate()),
    store.dispatch(
      componentAndLayoutApi.endpoints.getDisabledComponents.initiate(),
    ),
  ]);
};

const selectFromStore = (store: Store) =>
  selectComponentsForInstances(store.getState() as unknown as RootState);

const wrapper =
  (store: Store) =>
  ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );

describe('the component list', () => {
  it('lists only the components that may be added', async () => {
    const store = makeStore();
    const result = await store.dispatch(
      componentAndLayoutApi.endpoints.getComponents.initiate(),
    );

    expect(result.data).toEqual({
      'block.b': component('block.b', 'Banner'),
      'block.shared': component('block.shared', 'Shared'),
    });
    expect(requestedPaths).toEqual([ADDABLE_URL]);
  });

  it('offers only the components that may be added in the Library', async () => {
    const store = makeStore();
    // Existing instances already loaded the components that may only be seen.
    await loadBothLists(store);

    render(<ComponentList searchTerm="" visibility="all" />, {
      wrapper: wrapper(store),
    });

    expect(await screen.findByText('Banner')).toBeInTheDocument();
    expect(screen.getByText('Shared')).toBeInTheDocument();
    expect(screen.queryByText('Accordion')).not.toBeInTheDocument();
    expect(screen.queryByText('Shared, but disabled')).not.toBeInTheDocument();
  });
});

describe('selectComponentsForInstances', () => {
  it('merges the components that may only be seen, flagged as disabled', async () => {
    const store = makeStore();
    await loadBothLists(store);

    expect(selectFromStore(store)).toEqual({
      'block.a': { ...component('block.a', 'Accordion'), disabled: true },
      'block.b': component('block.b', 'Banner'),
      'block.shared': component('block.shared', 'Shared'),
    });
  });

  it('falls back to the component list alone', async () => {
    responses[DISABLED_URL] = () => jsonResponse({ message: 'Denied' }, 403);
    const store = makeStore();

    expect(selectFromStore(store)).toBeUndefined();
    await loadBothLists(store);

    expect(selectFromStore(store)).toEqual({
      'block.b': component('block.b', 'Banner'),
      'block.shared': component('block.shared', 'Shared'),
    });
  });
});

describe('useComponentsForInstances', () => {
  it('gets both lists merged, once both are loaded', async () => {
    const store = makeStore();
    const { result } = renderHook(() => useComponentsForInstances(), {
      wrapper: wrapper(store),
    });

    expect(result.current.data).toBeUndefined();
    expect(result.current.isLoading).toBe(true);
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.error).toBeUndefined();
    expect(result.current.data).toEqual(selectFromStore(store));
    expect(result.current.data?.['block.a'].disabled).toBe(true);
  });

  it('accepts no components that may only be seen', async () => {
    responses[DISABLED_URL] = () => jsonResponse({});
    const store = makeStore();
    const { result } = renderHook(() => useComponentsForInstances(), {
      wrapper: wrapper(store),
    });

    await waitFor(() => expect(result.current.data).toBeDefined());

    expect(Object.keys(result.current.data ?? {})).toEqual([
      'block.b',
      'block.shared',
    ]);
  });

  it('gets the component list alone when the other list fails to load', async () => {
    responses[DISABLED_URL] = () => jsonResponse({ message: 'Denied' }, 403);
    const store = makeStore();
    const { result } = renderHook(() => useComponentsForInstances(), {
      wrapper: wrapper(store),
    });

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.error).toBeUndefined();
    expect(result.current.data).toEqual({
      'block.b': component('block.b', 'Banner'),
      'block.shared': component('block.shared', 'Shared'),
    });
  });

  it('fails when the component list fails to load', async () => {
    responses[ADDABLE_URL] = () => jsonResponse({ message: 'Broken' }, 500);
    const store = makeStore();
    const { result } = renderHook(() => useComponentsForInstances(), {
      wrapper: wrapper(store),
    });

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.data).toBeUndefined();
    expect(result.current.error).toMatchObject({ status: 500 });
  });
});

describe('mergeComponentLists', () => {
  it('accepts an empty component list from the server', () => {
    // An empty PHP array is encoded as a JSON array.
    expect(
      mergeComponentLists([] as unknown as ComponentsList, {
        'block.a': component('block.a', 'Accordion'),
      }),
    ).toEqual({
      'block.a': { ...component('block.a', 'Accordion'), disabled: true },
    });
  });
});
