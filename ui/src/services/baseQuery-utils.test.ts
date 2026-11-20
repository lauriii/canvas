import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureStore } from '@reduxjs/toolkit';
import { createApi } from '@reduxjs/toolkit/query/react';

import {
  publishReviewSlice,
  setAutoSavesHash,
} from '@/components/review/PublishReview.slice';
import { setMaintenanceMessage } from '@/features/error-handling/queryErrorSlice';
import {
  baseQuery,
  baseQueryWithAutoSaves,
  extractEntityParams,
  replaceEntityParamsInUrl,
} from '@/services/baseQuery';
import { handleAutoSavesHashUpdate } from '@/utils/autoSaves';
import { forgetCsrfToken } from '@/utils/csrf';
import { getDrupalSettings } from '@/utils/drupal-globals';

import type { BaseQueryApi } from '@reduxjs/toolkit/query/react';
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
    // The CSRF token is cached per base URL, which later tests share.
    forgetCsrfToken(BASE_URL);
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

describe('baseQuery', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    forgetCsrfToken('http://localhost/');
  });

  it('fetches a new CSRF token when a mutation gets a 403 with an HTML body', async () => {
    const tokens = ['stale-token', 'new-token'];
    const sentTokens: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const request =
          input instanceof Request ? input : new Request(input, init);
        if (request.url.endsWith('session/token')) {
          return new Response(tokens.shift());
        }
        const token = request.headers.get('X-CSRF-Token')!;
        sentTokens.push(token);
        return token === 'new-token'
          ? Response.json({ saved: true })
          : new Response('<html>Forbidden</html>', {
              status: 403,
              headers: { 'Content-Type': 'text/html' },
            });
      }),
    );
    const api = {
      type: 'mutation',
      endpoint: 'test',
      getState: () => ({ configuration: { baseUrl: 'http://localhost/' } }),
      signal: new AbortController().signal,
      abort: vi.fn(),
      dispatch: vi.fn(),
    } as unknown as BaseQueryApi;

    const result = await baseQuery(
      { url: 'canvas/api/v0/test', method: 'POST', body: {} },
      api,
      {},
    );

    expect(result.data).toEqual({ saved: true });
    expect(sentTokens).toEqual(['stale-token', 'new-token']);
  });

  // Drupal's maintenance mode response: the configured message, which may be
  // empty or happen to be valid JSON, as plain text (or an HTML page).
  it.each([
    ['a message', 'Back soon.', 'text/plain; charset=UTF-8', 'Back soon.'],
    [
      'an empty message',
      '',
      'text/plain; charset=UTF-8',
      'Site under maintenance.',
    ],
    [
      'a message that is valid JSON',
      '"Back soon."',
      'text/plain; charset=UTF-8',
      'Back soon.',
    ],
    [
      'an HTML page',
      '<p>Back soon.</p>',
      'text/html; charset=UTF-8',
      '<p>Back soon.</p>',
    ],
  ])(
    'flags maintenance mode on HTTP 503 with %s',
    async (_label, body, contentType, expectedMessage) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(
          async () =>
            new Response(body, {
              status: 503,
              headers: { 'Content-Type': contentType },
            }),
        ),
      );
      const dispatch = vi.fn();
      const api = {
        dispatch,
        getState: () => ({ configuration: { baseUrl: 'http://localhost/' } }),
        signal: new AbortController().signal,
        abort: vi.fn(),
        type: 'query',
        endpoint: 'test',
        extra: undefined,
      } as unknown as BaseQueryApi;
      // The request never settles, so wait for the dispatch instead.
      void baseQuery('foo', api, {});
      await vi.waitFor(() =>
        expect(dispatch).toHaveBeenCalledWith(
          setMaintenanceMessage(expectedMessage),
        ),
      );
      vi.unstubAllGlobals();
    },
  );

  it('returns a regular error on HTTP 503 with a JSON body', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ message: 'Busy.' }, { status: 503 })),
    );
    const dispatch = vi.fn();
    const api = {
      dispatch,
      getState: () => ({ configuration: { baseUrl: 'http://localhost/' } }),
      signal: new AbortController().signal,
      abort: vi.fn(),
      type: 'query',
      endpoint: 'test',
      extra: undefined,
    } as unknown as BaseQueryApi;
    const result = await baseQuery('foo', api, {});
    expect(result.error).toMatchObject({
      status: 503,
      data: { message: 'Busy.' },
    });
    expect(dispatch).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe('baseQuery with a stale CSRF token', () => {
  const baseUrl = 'http://localhost/';
  const api = (dispatch: () => void) =>
    ({
      dispatch,
      getState: () => ({ configuration: { baseUrl } }),
      signal: new AbortController().signal,
      abort: vi.fn(),
      type: 'mutation',
      endpoint: 'test',
      extra: undefined,
    }) as unknown as BaseQueryApi;

  // Responds to token requests with a new token each time, and to other
  // requests with the given responses in order. Returns the token each of
  // those requests was sent with.
  const stubFetch = (...responses: Response[]) => {
    const sentTokens: Array<string | null> = [];
    let tokenCount = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const request = input instanceof Request ? input : new Request(input);
        if (request.url === `${baseUrl}session/token`) {
          tokenCount += 1;
          return new Response(`token-${tokenCount}`);
        }
        sentTokens.push(request.headers.get('X-CSRF-Token'));
        return responses.shift();
      }),
    );
    return sentTokens;
  };

  afterEach(() => {
    vi.unstubAllGlobals();
    forgetCsrfToken(baseUrl);
  });

  it('retries once with a new token, then flags maintenance mode on HTTP 503', async () => {
    const sentTokens = stubFetch(
      Response.json({ message: 'Invalid CSRF token.' }, { status: 403 }),
      new Response('Back soon.', {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=UTF-8' },
      }),
    );
    const dispatch = vi.fn();
    const settled = vi.fn();

    void Promise.resolve(baseQuery('foo', api(dispatch), {})).then(
      settled,
      settled,
    );

    await vi.waitFor(() =>
      expect(dispatch).toHaveBeenCalledWith(
        setMaintenanceMessage('Back soon.'),
      ),
    );
    expect(sentTokens).toEqual(['token-1', 'token-2']);
    // The request never settles.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(settled).not.toHaveBeenCalled();
  });

  it('retries once with a new token, then returns a JSON HTTP 503 as a regular error', async () => {
    const sentTokens = stubFetch(
      Response.json({ message: 'Invalid CSRF token.' }, { status: 403 }),
      Response.json({ message: 'Busy.' }, { status: 503 }),
    );
    const dispatch = vi.fn();

    const result = await baseQuery('foo', api(dispatch), {});

    expect(result.error).toMatchObject({
      status: 503,
      data: { message: 'Busy.' },
    });
    expect(sentTokens).toEqual(['token-1', 'token-2']);
    expect(dispatch).not.toHaveBeenCalled();
  });
});
