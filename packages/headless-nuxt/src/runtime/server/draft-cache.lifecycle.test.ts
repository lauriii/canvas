/**
 * The draft Cache-Control hook and error handler through h3's real request
 * lifecycle, wired as Nitro wires them: beforeResponse as the app's
 * onBeforeResponse, and onError running the error handler chain Nitro
 * generates, ending with Nitro's built-in production handler.
 */
import {
  createApp,
  createError,
  createRouter,
  defineEventHandler,
  setCookie,
  setResponseStatus,
  toWebHandler,
} from 'h3';
import nitroErrorHandler, {
  defaultHandler,
} from 'nitropack/runtime/internal/error/prod';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import draftErrorHandler from './error-handler';
import installDraftCache from './plugins/draft-cache';

import type { H3Event } from 'h3';

function createNitroLikeApp() {
  let beforeResponse!: (
    event: H3Event,
    response?: { body?: unknown },
  ) => void | Promise<void>;
  installDraftCache({
    hooks: {
      hook(_name, handler) {
        beforeResponse = handler;
      },
    },
  });
  const errorHandlers = [draftErrorHandler, nitroErrorHandler];
  const app = createApp({
    onError: async (error, event) => {
      for (const handler of errorHandlers) {
        await handler(error, event, { defaultHandler });
        if (event.handled) {
          return;
        }
      }
    },
    onBeforeResponse: (event, response) => beforeResponse(event, response),
  });
  const router = createRouter()
    .get(
      '/page',
      defineEventHandler(() => '<html>page</html>'),
    )
    .get(
      '/data-not-found',
      defineEventHandler((event) => {
        setResponseStatus(event, 404);
        return null;
      }),
    )
    .get(
      '/throws-404',
      defineEventHandler(() => {
        throw createError({ statusCode: 404 });
      }),
    )
    .get(
      '/throws-500',
      defineEventHandler(() => {
        throw new Error('boom');
      }),
    )
    .get(
      '/activate',
      defineEventHandler((event) => {
        setCookie(event, 'canvas_headless_draft_mode', '1');
        return new Response(null, { status: 307, headers: { Location: '/' } });
      }),
    );
  app.use(router);
  return toWebHandler(app);
}

// Nitro logs unhandled errors; the thrown ones here are expected.
beforeAll(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

const handle = createNitroLikeApp();
const request = (path: string, cookie?: string) =>
  handle(
    new Request(`https://app.example${path}`, {
      headers: {
        accept: 'application/json',
        ...(cookie && { cookie }),
      },
    }),
  );

describe('Nuxt draft Cache-Control through the h3 lifecycle', () => {
  it.each([
    ['/page', 200],
    ['/data-not-found', 404],
    ['/throws-404', 404],
    ['/throws-500', 500],
    ['/no-such-route', 404],
  ])('marks %s for draft requests private (%i)', async (path, status) => {
    for (const cookie of [
      'canvas_headless_draft_mode=1',
      'canvas_headless_draft_data=garbage',
    ]) {
      const response = await request(path, cookie);
      expect(response.status).toBe(status);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
    }
  });

  it('keeps thrown error bodies as Nitro renders them', async () => {
    const draft = await request('/throws-500', 'canvas_headless_draft_mode=1');
    const anonymous = await request('/throws-500');
    expect(await draft.json()).toEqual(await anonymous.json());
    expect(draft.headers.get('content-type')).toBe('application/json');
  });

  it('marks activation responses that set draft cookies private', async () => {
    const response = await request('/activate');
    expect(response.status).toBe(307);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });

  it.each([
    ['/page', null],
    ['/throws-404', 'no-cache'],
    ['/throws-500', 'no-cache'],
  ])(
    'leaves %s for requests without draft cookies as Nitro sends it',
    async (path, cacheControl) => {
      const response = await request(path, 'analytics=1');
      expect(response.headers.get('cache-control')).toBe(cacheControl);
    },
  );
});
