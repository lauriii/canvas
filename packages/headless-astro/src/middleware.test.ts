import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DRAFT_DATA_COOKIE_NAME } from '@drupal-canvas/headless';
import { createDraftServer } from '@drupal-canvas/headless/server';

import {
  ASTRO_DRAFT_FLAG_COOKIE_NAME,
  createAstroDraftAdapter,
} from './adapter';
import { onRequest } from './middleware';

import type { APIContext } from 'astro';

const { getDraftData } = vi.hoisted(() => ({ getDraftData: vi.fn() }));
vi.mock('./server', () => ({ getDraftData }));

/** A context whose cookies hold `names`, from the request or set by the route. */
function withCookies(names: Record<string, string>): APIContext {
  return {
    cookies: { has: (name: string) => name in names },
  } as unknown as APIContext;
}

beforeEach(() => {
  vi.stubEnv('CANVAS_SITE_URL', 'https://cms.example');
  vi.stubEnv('CANVAS_EDITOR_ORIGINS', undefined);
  getDraftData.mockResolvedValue({ renewUrl: 'https://editor.example/renew' });
});
afterEach(() => vi.unstubAllEnvs());

describe('Astro CSP wiring', () => {
  it.each([
    [undefined, "'self' https://cms.example https://editor.example"],
    ['https://explicit.example', "'self' https://explicit.example"],
  ])(
    'resolves configured origins %j after the route runs',
    async (configured, expected) => {
      vi.stubEnv('CANVAS_EDITOR_ORIGINS', configured);
      const response = new Response('page');
      const context = withCookies({});
      await onRequest(context, async () => {
        response.headers.set('Content-Security-Policy', "default-src 'self'");
        return response;
      });
      expect(getDraftData).toHaveBeenCalledWith(context);
      expect(response.headers.get('Content-Security-Policy')).toBe(
        `default-src 'self', frame-ancestors ${expected}`,
      );
    },
  );
  it('handles an absent session', async () => {
    getDraftData.mockResolvedValue(null);
    const response = new Response('page');
    await onRequest(withCookies({}), async () => response);
    expect(response.headers.get('Content-Security-Policy')).toBe(
      "frame-ancestors 'self' https://cms.example",
    );
  });
  it('keeps application-owned frame-ancestors authoritative', async () => {
    const response = new Response('page', {
      headers: {
        'Content-Security-Policy':
          "default-src 'self', frame-ancestors https://app-owned.example",
      },
    });
    await onRequest(withCookies({}), async () => response);
    expect(response.headers.get('Content-Security-Policy')).toBe(
      "default-src 'self', frame-ancestors https://app-owned.example",
    );
  });
});

describe('Astro request-local preview context', () => {
  it('uses each document URL when page loaders pass only the pathname', async () => {
    const sharedCookies = new Map([
      [ASTRO_DRAFT_FLAG_COOKIE_NAME, '1'],
      [
        DRAFT_DATA_COOKIE_NAME,
        JSON.stringify({
          path: '/node/99',
          resourceVersion: 'rel:working-copy',
          sub: '1',
          renewUrl: 'https://cms.example/canvas-headless/renew',
          accessToken: 'test-token',
          tokenType: 'Bearer',
          tokenExpiresAt: Date.now() + 60_000,
          codeVerifier: 'test-verifier',
        }),
      ],
    ]);
    const apiUrls: URL[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      apiUrls.push(url);
      return Response.json({
        content: {
          root: 'root',
          elements: {
            root: {
              type: 'renderless-container',
              props: {},
              children: [],
            },
          },
        },
        head: { title: url.searchParams.get('language') },
        route: { managedByCanvas: true },
      });
    });
    const load = (language: string, path = '/node/1') => {
      const adapter = createAstroDraftAdapter({
        url: new URL(
          `https://app.example/node/1?_canvas_language=${language}&_canvas_viewMode=teaser&_canvas_pageVariant=alternate&tracking=app-only`,
        ),
        cookies: {
          get: (name) => {
            const value = sharedCookies.get(name);
            return value === undefined ? undefined : { value };
          },
          set: (name, value) => {
            sharedCookies.set(name, value);
          },
        },
        redirect: (target) => Response.redirect(`https://app.example${target}`),
      });
      return createDraftServer({
        adapter,
        config: { baseUrl: 'https://cms.example' },
        fetchImpl,
      }).fetchPage(path);
    };
    await load('en');
    await load('pl');
    await load('en');
    await load('pl', '/node/1?_canvas_language=de&page=2');
    expect(apiUrls.map((url) => url.searchParams.get('language'))).toEqual([
      'en',
      'pl',
      'en',
      'de',
    ]);
    expect(apiUrls.map((url) => url.searchParams.get('requestUri'))).toEqual([
      '/node/1',
      '/node/1',
      '/node/1',
      '/node/1?page=2',
    ]);
    for (const url of apiUrls) {
      expect(url.searchParams.get('viewMode')).toBe('teaser');
      expect(url.searchParams.get('pageVariant')).toBe('alternate');
      expect(url.searchParams.has('tracking')).toBe(false);
    }
  });
});

describe('Astro draft Cache-Control', () => {
  it.each([
    [{ [ASTRO_DRAFT_FLAG_COOKIE_NAME]: '1' }],
    [{ [DRAFT_DATA_COOKIE_NAME]: 'garbage' }],
  ])('marks responses with draft cookies %j private', async (names) => {
    const response = new Response('page', {
      headers: { 'Cache-Control': 'public, s-maxage=300' },
    });
    await onRequest(withCookies(names), async () => response);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  });

  it('marks responses that set a draft cookie private, as on activation', async () => {
    const names: Record<string, string> = {};
    const response = new Response(null, { status: 307 });
    await onRequest(withCookies(names), async () => {
      names[DRAFT_DATA_COOKIE_NAME] = '{}';
      return response;
    });
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  });

  it('marks responses whose own Set-Cookie sets a draft cookie private', async () => {
    const response = new Response('ok');
    response.headers.append(
      'Set-Cookie',
      `${DRAFT_DATA_COOKIE_NAME}=x; Path=/`,
    );
    const result = (await onRequest(
      withCookies({}),
      async () => response,
    )) as Response;
    expect(result.headers.get('Cache-Control')).toBe('private, no-store');
  });

  it('keeps marking requests whose draft cookies the route deleted', async () => {
    const names: Record<string, string> = {
      [ASTRO_DRAFT_FLAG_COOKIE_NAME]: '1',
    };
    const response = new Response(null, { status: 303 });
    await onRequest(withCookies(names), async () => {
      delete names[ASTRO_DRAFT_FLAG_COOKIE_NAME];
      return response;
    });
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  });

  it.each([
    [{ [ASTRO_DRAFT_FLAG_COOKIE_NAME]: '1' }, 'private, no-store'],
    [{}, null],
  ])(
    'replaces immutable redirects instead of throwing (%j)',
    async (names, cacheControl) => {
      const result = (await onRequest(withCookies(names), async () =>
        Response.redirect('https://app.example/next', 302),
      )) as Response;
      expect(result.status).toBe(302);
      expect(result.headers.get('Location')).toBe('https://app.example/next');
      expect(result.headers.get('Content-Security-Policy')).toBe(
        "frame-ancestors 'self' https://cms.example https://editor.example",
      );
      expect(result.headers.get('Cache-Control')).toBe(cacheControl);
    },
  );

  it('leaves responses without draft cookies unchanged', async () => {
    const response = new Response('page', {
      headers: { 'Cache-Control': 'public, s-maxage=300' },
    });
    await onRequest(withCookies({ analytics: '1' }), async () => response);
    expect(response.headers.get('Cache-Control')).toBe('public, s-maxage=300');
    const bare = new Response('page');
    await onRequest(withCookies({}), async () => bare);
    expect(bare.headers.has('Cache-Control')).toBe(false);
  });
});
