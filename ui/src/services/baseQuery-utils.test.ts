import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureStore } from '@reduxjs/toolkit';
import { createApi } from '@reduxjs/toolkit/query/react';

import {
  publishReviewSlice,
  setAutoSavesHash,
} from '@/components/review/PublishReview.slice';
import {
  baseQueryWithAutoSaves,
  extractEntityParams,
  replaceEntityParamsInUrl,
} from '@/services/baseQuery';
import { handleAutoSavesHashUpdate } from '@/utils/autoSaves';
import { getDrupalSettings } from '@/utils/drupal-globals';

import type { AutoSavesHash } from '@/types/AutoSaves';

describe('extractEntityParams', () => {
  it('removes query parameters and hash fragments', () => {
    const url = '/canvas/editor/node/1234/?foo=bar#section';
    const result = extractEntityParams(url);
    expect(result).toEqual({ entityType: 'node', entityId: '1234' });
  });

  it('removes hash fragments', () => {
    const url = '/canvas/editor/node/1234#section';
    const result = extractEntityParams(url);
    expect(result).toEqual({ entityType: 'node', entityId: '1234' });
  });

  it('works with template editor URLs', () => {
    const url = '/canvas/template/article/bundle/view/5678?x=1#y';
    const result = extractEntityParams(url);
    expect(result).toEqual({
      entityType: 'article',
      templateBundle: 'bundle',
      templateViewMode: 'view',
      entityId: '5678',
    });
  });

  it('returns undefined for non-matching URLs', () => {
    const url = '/not/a/matching/url?foo=bar#baz';
    const result = extractEntityParams(url);
    expect(result).toEqual({ entityType: undefined, entityId: undefined });
  });
});

describe('replaceEntityParamsInUrl', () => {
  it('replaces {entity_type} and {entity_id} in the URL', () => {
    const url = '/api/{entity_type}/{entity_id}';
    const result = replaceEntityParamsInUrl(url, 'node', '123');
    expect(result).toBe('/api/node/123');
  });

  it('replaces all template params in the URL', () => {
    const url =
      '/api/{entity_type}/{template_bundle}/{template_view_mode}/{entity_id}';
    const result = replaceEntityParamsInUrl(
      url,
      'article',
      '456',
      'bundle',
      'view',
    );
    expect(result).toBe('/api/article/bundle/view/456');
  });

  it('throws an error if a required param is missing', () => {
    const url = '/api/{entity_type}/{entity_id}';
    expect(() => replaceEntityParamsInUrl(url, undefined, '123')).toThrow();
    expect(() => replaceEntityParamsInUrl(url, 'node', undefined)).toThrow();
  });

  it('returns the URL unchanged if no params are present', () => {
    const url = '/api/static/path';
    const result = replaceEntityParamsInUrl(url);
    expect(result).toBe('/api/static/path');
  });
});

describe('baseQueryWithAutoSaves', () => {
  const BASE_URL = 'http://localhost/';
  const LAYOUT_URL = 'canvas/api/v0/layout/node/1';
  const TEMPLATE_LAYOUT_URL =
    'canvas/api/v0/layout-content-template/node.article.full/1';
  const CONFIG_URL = 'canvas/api/v0/config/auto-save/js_component/button';

  type SentRequest = {
    method: string;
    url: string;
    body?: Record<string, unknown>;
    headers: Headers;
    respond: (status: number, body?: unknown) => void;
  };

  /** The requests that reached fetch, in order. Each one waits for respond(). */
  let sent: SentRequest[] = [];

  /** When true, fetch responds at once instead of waiting for respond(). */
  let respondAtOnce = false;

  const testApi = createApi({
    reducerPath: 'baseQueryTestApi',
    baseQuery: baseQueryWithAutoSaves,
    endpoints: (builder) => ({
      patchLayout: builder.mutation<{ autoSaves?: AutoSavesHash }, string>({
        query: (change) => ({
          url: LAYOUT_URL,
          method: 'PATCH',
          body: { change },
        }),
        // Stores the hash from the response, as the layout mutations do.
        // @see previewApi.endpoints.updateComponent
        async onQueryStarted(_change, { dispatch, queryFulfilled }) {
          try {
            const { data, meta } = await queryFulfilled;
            handleAutoSavesHashUpdate(dispatch, data.autoSaves, meta);
          } catch {
            // A failed request stores no hash.
          }
        },
      }),
      // The URL placeholders cannot be replaced outside the editor routes, so
      // the base query throws.
      patchLayoutOutsideEditor: builder.mutation<unknown, string>({
        query: (change) => ({
          url: 'canvas/api/v0/layout/{entity_type}/{entity_id}',
          method: 'PATCH',
          body: { change },
        }),
      }),
      postTemplateLayout: builder.mutation<unknown, string>({
        query: (change) => ({
          url: TEMPLATE_LAYOUT_URL,
          method: 'POST',
          body: { change },
        }),
      }),
      patchConfig: builder.mutation<unknown, string>({
        query: (change) => ({
          url: CONFIG_URL,
          method: 'PATCH',
          body: { change },
        }),
      }),
      getLayout: builder.query<unknown, void>({
        query: () => LAYOUT_URL,
      }),
    }),
  });
  const {
    patchLayout,
    patchLayoutOutsideEditor,
    postTemplateLayout,
    patchConfig,
    getLayout,
  } = testApi.endpoints;

  const makeStore = () =>
    configureStore({
      reducer: {
        [testApi.reducerPath]: testApi.reducer,
        publishReview: publishReviewSlice.reducer,
        configuration: () => ({ baseUrl: BASE_URL }),
      },
      middleware: (getDefaultMiddleware) =>
        getDefaultMiddleware().concat(testApi.middleware),
    });

  /** Lets every request that is not held back reach fetch. */
  const settle = async () => {
    for (let turn = 0; turn < 10; turn++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  };

  /** The requests that reached fetch, as "METHOD url" or as their change. */
  const sentLines = () => sent.map(({ method, url }) => `${method} ${url}`);
  const sentChanges = () => sent.map(({ body }) => body?.change);

  beforeEach(() => {
    sent = [];
    respondAtOnce = false;
    vi.stubGlobal(
      'fetch',
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init);
        // Mutations fetch a CSRF token first.
        if (request.url.includes('session/token')) {
          return new Response('test-csrf-token', { status: 200 });
        }
        const body =
          request.method === 'GET' ? undefined : await request.json();
        return new Promise<Response>((resolve) => {
          const respond = (status: number, responseBody: unknown = {}) =>
            resolve(
              new Response(JSON.stringify(responseBody), {
                status,
                headers: { 'Content-Type': 'application/json' },
              }),
            );
          sent.push({
            method: request.method,
            url: request.url.replace(BASE_URL, ''),
            body,
            headers: request.headers,
            respond,
          });
          if (respondAtOnce) {
            respond(200);
          }
        });
      },
    );
  });

  afterEach(async () => {
    // The queue is shared by all tests. Respond to every request, so that a
    // failed test does not block the next one.
    respondAtOnce = true;
    sent.forEach(({ respond }) => respond(200));
    await settle();
    vi.unstubAllGlobals();
  });

  it.each([
    ['a layout PATCH', () => patchLayout.initiate('second')],
    [
      'a content template layout POST',
      () => postTemplateLayout.initiate('second'),
    ],
  ])(
    'sends %s only after the previous layout mutation resolved',
    async (_label, secondMutation) => {
      const store = makeStore();
      const first = store.dispatch(patchLayout.initiate('first'));
      const second = store.dispatch(secondMutation());

      await settle();
      expect(sentChanges()).toEqual(['first']);

      sent[0].respond(200);
      await first;
      await settle();
      expect(sentChanges()).toEqual(['first', 'second']);

      sent[1].respond(200);
      expect(await second).not.toHaveProperty('error');
    },
  );

  it('sends the autoSaves hash that the previous response stored', async () => {
    const hash = (value: string): AutoSavesHash => ({
      'node:1:en': { autoSaveStartingPoint: '1', hash: value },
    });
    const store = makeStore();
    store.dispatch(setAutoSavesHash({ [LAYOUT_URL]: hash('before-first') }));

    // Both mutations start while the store holds the same hash.
    const first = store.dispatch(patchLayout.initiate('first'));
    const second = store.dispatch(patchLayout.initiate('second'));
    await settle();
    expect(sent[0].body?.autoSaves).toEqual(hash('before-first'));

    sent[0].respond(200, { autoSaves: hash('after-first') });
    await first;
    await settle();
    expect(sent[1].body?.autoSaves).toEqual(hash('after-first'));

    sent[1].respond(200, { autoSaves: hash('after-second') });
    await second;
    expect(store.getState().publishReview.autoSavesHash).toEqual({
      [LAYOUT_URL]: hash('after-second'),
    });
  });

  it('sends the next layout mutation after the previous one failed', async () => {
    const store = makeStore();
    const first = store.dispatch(patchLayout.initiate('first'));
    const second = store.dispatch(patchLayout.initiate('second'));
    await settle();
    expect(sentChanges()).toEqual(['first']);

    sent[0].respond(409, { errors: [{ detail: 'Conflict.' }] });
    expect(await first).toHaveProperty('error.status', 409);
    await settle();
    expect(sentChanges()).toEqual(['first', 'second']);

    sent[1].respond(200);
    expect(await second).not.toHaveProperty('error');
  });

  it('sends the next layout mutation after the previous one threw', async () => {
    // RTK Query logs the error that the base query throws.
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = makeStore();
    const first = store.dispatch(patchLayoutOutsideEditor.initiate('first'));
    const second = store.dispatch(patchLayout.initiate('second'));

    expect(await first).toHaveProperty(
      'error.message',
      expect.stringContaining('requires an Entity type'),
    );
    await settle();
    expect(sentChanges()).toEqual(['second']);

    sent[0].respond(200);
    expect(await second).not.toHaveProperty('error');
  });

  it('does not hold other requests back while a layout mutation is pending', async () => {
    const store = makeStore();
    const layoutMutation = store.dispatch(patchLayout.initiate('first'));
    const configMutation = store.dispatch(patchConfig.initiate('config'));
    const layoutQuery = store.dispatch(getLayout.initiate());

    await settle();
    expect(sentLines()).toHaveLength(3);
    expect(sentLines()).toEqual(
      expect.arrayContaining([
        `PATCH ${LAYOUT_URL}`,
        `PATCH ${CONFIG_URL}`,
        `GET ${LAYOUT_URL}`,
      ]),
    );

    sent.forEach(({ respond }) => respond(200));
    await Promise.all([layoutMutation, configMutation, layoutQuery]);
    layoutQuery.unsubscribe();
  });

  describe('X-Canvas-Workspace header', () => {
    const setStagingWorkspace = (id: string) => {
      (getDrupalSettings().canvas as any).workspaces = {
        stagingWorkspaceId: id,
      };
    };

    afterEach(() => {
      delete (getDrupalSettings().canvas as any).workspaces;
    });

    it('is sent on writes with the page’s staging workspace', async () => {
      setStagingWorkspace('campaign');
      respondAtOnce = true;
      await makeStore().dispatch(patchConfig.initiate('change'));

      expect(sent).toHaveLength(1);
      expect(sent[0].headers.get('X-Canvas-Workspace')).toBe('campaign');
    });

    it('is sent on reads, which load content entities too', async () => {
      setStagingWorkspace('campaign');
      respondAtOnce = true;
      await makeStore().dispatch(getLayout.initiate());

      expect(sent).toHaveLength(1);
      expect(sent[0].headers.get('X-Canvas-Workspace')).toBe('campaign');
    });

    it('is omitted on writes when the page has no staging workspace', async () => {
      respondAtOnce = true;
      await makeStore().dispatch(patchConfig.initiate('change'));

      expect(sent[0].headers.has('X-Canvas-Workspace')).toBe(false);
    });
  });
});
