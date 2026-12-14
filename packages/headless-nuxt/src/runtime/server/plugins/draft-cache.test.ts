import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import {
  createEvent,
  getResponseHeader,
  setCookie,
  setResponseHeader,
} from 'h3';
import { beforeEach, describe, expect, it } from 'vitest';

import install from './draft-cache';

import type { H3Event } from 'h3';

let beforeResponse: (
  event: H3Event,
  response?: { body?: unknown },
) => void | Promise<void>;

function makeEvent(cookie?: string): H3Event {
  const req = new IncomingMessage(new Socket());
  if (cookie) {
    req.headers.cookie = cookie;
  }
  return createEvent(req, new ServerResponse(req));
}

beforeEach(() => {
  install({
    hooks: {
      hook(_name, handler) {
        beforeResponse = handler;
      },
    },
  });
});

describe('Nuxt draft cache hook', () => {
  it.each([
    ['canvas_headless_draft_mode=1'],
    ['canvas_headless_draft_data=garbage'],
    ['other=1; canvas_headless_draft_mode='],
  ])('marks responses to requests with %s private', async (cookie) => {
    const event = makeEvent(cookie);
    setResponseHeader(event, 'Cache-Control', 'public, s-maxage=300');
    await beforeResponse(event, { body: '<html>' });
    expect(getResponseHeader(event, 'cache-control')).toBe('private, no-store');
  });

  it('marks responses that set a draft cookie private', async () => {
    const event = makeEvent();
    setCookie(event, 'canvas_headless_draft_data', '{}');
    await beforeResponse(event, { body: null });
    expect(getResponseHeader(event, 'cache-control')).toBe('private, no-store');
  });

  it('sets the header on a returned Response, whose headers win', async () => {
    const event = makeEvent('canvas_headless_draft_mode=1');
    const response = {
      body: new Response('{}', {
        headers: { 'Cache-Control': 'public, s-maxage=300' },
      }) as unknown,
    };
    await beforeResponse(event, response);
    expect((response.body as Response).headers.get('cache-control')).toBe(
      'private, no-store',
    );
  });

  it('detects a draft cookie set on a returned Response', async () => {
    const event = makeEvent();
    const body = new Response(null, { status: 307 });
    body.headers.append('Set-Cookie', 'canvas_headless_draft_mode=1; Path=/');
    const response = { body: body as unknown };
    await beforeResponse(event, response);
    expect((response.body as Response).headers.get('cache-control')).toBe(
      'private, no-store',
    );
  });

  it('replaces a returned Response whose headers are immutable', async () => {
    const event = makeEvent('canvas_headless_draft_mode=1');
    const response = {
      body: Response.redirect('https://app.example/', 307) as unknown,
    };
    await beforeResponse(event, response);
    expect((response.body as Response).status).toBe(307);
    expect((response.body as Response).headers.get('cache-control')).toBe(
      'private, no-store',
    );
  });

  it('leaves responses without draft cookies unchanged', async () => {
    const event = makeEvent('analytics=1');
    setResponseHeader(event, 'Cache-Control', 'public, s-maxage=300');
    const body = new Response('page', {
      headers: { 'Cache-Control': 'public, s-maxage=60' },
    });
    await beforeResponse(event, { body });
    expect(getResponseHeader(event, 'cache-control')).toBe(
      'public, s-maxage=300',
    );
    expect(body.headers.get('cache-control')).toBe('public, s-maxage=60');

    const bare = makeEvent();
    await beforeResponse(bare, { body: 'page' });
    expect(getResponseHeader(bare, 'cache-control')).toBeUndefined();
  });
});
