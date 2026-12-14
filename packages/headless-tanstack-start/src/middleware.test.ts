import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import './middleware';

type Handler = (context: { next: () => Promise<unknown> }) => Promise<unknown>;
const mocks = vi.hoisted(() => ({
  handler: undefined as Handler | undefined,
  getDraftData: vi.fn(),
  getCookie: vi.fn(),
  getResponseHeader: vi.fn(),
  setResponseHeader: vi.fn(),
}));
vi.mock('@tanstack/react-start', () => ({
  createMiddleware: () => ({
    server(handler: Handler) {
      mocks.handler = handler;
      return handler;
    },
  }),
}));
vi.mock('@tanstack/react-start/server', () => ({
  getCookie: mocks.getCookie,
  getResponseHeader: mocks.getResponseHeader,
  setResponseHeader: mocks.setResponseHeader,
}));
vi.mock('./server', () => ({ getDraftData: mocks.getDraftData }));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('CANVAS_SITE_URL', 'https://cms.example');
  vi.stubEnv('CANVAS_EDITOR_ORIGINS', undefined);
  mocks.getDraftData.mockResolvedValue({
    renewUrl: 'https://editor.example/renew',
  });
});
afterEach(() => vi.unstubAllEnvs());

describe('TanStack CSP middleware wiring', () => {
  it.each([
    [undefined, "'self' https://cms.example https://editor.example"],
    ['https://explicit.example', "'self' https://explicit.example"],
  ])(
    'resolves configured origins %j after the handler chain',
    async (configured, expected) => {
      vi.stubEnv('CANVAS_EDITOR_ORIGINS', configured);
      const result = { response: new Response('page') };
      expect(
        await mocks.handler!({
          next: async () => {
            mocks.getResponseHeader.mockReturnValue("default-src 'self'");
            return result;
          },
        }),
      ).toBe(result);
      expect(mocks.setResponseHeader).toHaveBeenCalledWith(
        'Content-Security-Policy',
        `default-src 'self', frame-ancestors ${expected}`,
      );
      expect(result.response.headers.get('Content-Security-Policy')).toBe(
        `default-src 'self', frame-ancestors ${expected}`,
      );
    },
  );
  it('handles an absent session', async () => {
    mocks.getDraftData.mockResolvedValue(null);
    await mocks.handler!({
      next: async () => ({ response: new Response('page') }),
    });
    expect(mocks.setResponseHeader).toHaveBeenCalledWith(
      'Content-Security-Policy',
      "frame-ancestors 'self' https://cms.example",
    );
  });
  it('keeps application-owned frame-ancestors authoritative', async () => {
    const policy =
      "default-src 'self', frame-ancestors https://app-owned.example";
    mocks.getResponseHeader.mockReturnValue(policy);
    await mocks.handler!({
      next: async () => ({ response: new Response('page') }),
    });
    expect(mocks.setResponseHeader).toHaveBeenCalledWith(
      'Content-Security-Policy',
      policy,
    );
  });
  it('handles immutable redirect responses without losing their destination', async () => {
    const result = { response: Response.redirect('https://app.example/login') };
    await mocks.handler!({ next: async () => result });
    expect(result.response.status).toBe(302);
    expect(result.response.headers.get('Location')).toBe(
      'https://app.example/login',
    );
    expect(result.response.headers.get('Content-Security-Policy')).toBe(
      "frame-ancestors 'self' https://cms.example https://editor.example",
    );
  });
  it('preserves application CSP directly on the returned response too', async () => {
    mocks.getResponseHeader.mockReturnValue("default-src 'self'");
    const response = new Response('page', {
      headers: {
        'Content-Security-Policy':
          'script-src https://scripts.example, frame-ancestors https://app-owned.example',
      },
    });
    await mocks.handler!({ next: async () => ({ response }) });
    const policy =
      "default-src 'self', script-src https://scripts.example, frame-ancestors https://app-owned.example";
    expect(response.headers.get('Content-Security-Policy')).toBe(policy);
    expect(mocks.setResponseHeader).toHaveBeenCalledWith(
      'Content-Security-Policy',
      policy,
    );
  });
});

describe('TanStack draft Cache-Control', () => {
  const cookies = (values: Record<string, string>) =>
    mocks.getCookie.mockImplementation((name: string) => values[name]);

  it.each([
    [{ canvas_headless_draft_mode: '1' }],
    [{ canvas_headless_draft_data: 'garbage' }],
    [{ canvas_headless_draft_mode: '' }],
  ])('marks responses to requests with %j private', async (values) => {
    cookies(values);
    const response = new Response('page', {
      headers: { 'Cache-Control': 'public, s-maxage=300' },
    });
    await mocks.handler!({ next: async () => ({ response }) });
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(mocks.setResponseHeader).toHaveBeenCalledWith(
      'Cache-Control',
      'private, no-store',
    );
  });

  it('marks activation responses that set draft cookies private', async () => {
    mocks.getResponseHeader.mockImplementation((name: string) =>
      name === 'Set-Cookie'
        ? 'canvas_headless_draft_mode=1; Path=/; Expires=Thu, 01 Jan 2099 00:00:00 GMT, canvas_headless_draft_data=x; Path=/'
        : undefined,
    );
    const result = {
      response: new Response(null, {
        status: 307,
        headers: { Location: '/node/1' },
      }),
    };
    await mocks.handler!({ next: async () => result });
    expect(result.response.headers.get('Cache-Control')).toBe(
      'private, no-store',
    );
  });

  it('detects draft cookies set on the returned response', async () => {
    const response = new Response(null, { status: 303 });
    response.headers.append(
      'Set-Cookie',
      'canvas_headless_draft_data=; Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    );
    await mocks.handler!({ next: async () => ({ response }) });
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  });

  it('marks immutable redirects for draft requests private', async () => {
    cookies({ canvas_headless_draft_mode: '1' });
    const result = { response: Response.redirect('https://app.example/') };
    await mocks.handler!({ next: async () => result });
    expect(result.response.status).toBe(302);
    expect(result.response.headers.get('Cache-Control')).toBe(
      'private, no-store',
    );
  });

  it('sets the header on the request state before the chain runs', async () => {
    cookies({ canvas_headless_draft_mode: '1' });
    const failure = new Error('handler failed');
    await expect(
      mocks.handler!({
        next: async () => {
          // Start rebuilds thrown-Response and server function error
          // responses from this state.
          expect(mocks.setResponseHeader).toHaveBeenCalledWith(
            'Cache-Control',
            'private, no-store',
          );
          throw failure;
        },
      }),
    ).rejects.toBe(failure);
  });

  it('leaves responses without draft cookies unchanged', async () => {
    cookies({ analytics: '1' });
    mocks.getResponseHeader.mockImplementation((name: string) =>
      name === 'Set-Cookie' ? 'session=abc; Path=/' : undefined,
    );
    const response = new Response('page', {
      headers: { 'Cache-Control': 'public, s-maxage=300' },
    });
    await mocks.handler!({ next: async () => ({ response }) });
    expect(response.headers.get('Cache-Control')).toBe('public, s-maxage=300');
    expect(mocks.setResponseHeader).not.toHaveBeenCalledWith(
      'Cache-Control',
      expect.anything(),
    );
  });
});

describe('TanStack draft Cache-Control on thrown errors', () => {
  const draftSetCookie = 'canvas_headless_draft_data=example; Path=/';
  const rethrown = async (error: unknown) => {
    await expect(
      mocks.handler!({
        next: async () => {
          throw error;
        },
      }),
    ).rejects.toBe(error);
  };

  it('marks headers that set a draft cookie, keeping the rest', async () => {
    const headers = {
      'cache-control': 'public, s-maxage=300',
      'Set-Cookie': draftSetCookie,
      'X-Fixture': 'kept',
    };
    const error = Object.assign(new Error('failure'), { headers });
    await rethrown(error);
    expect(error.headers).toBe(headers);
    expect(headers).toEqual({
      'Set-Cookie': draftSetCookie,
      'X-Fixture': 'kept',
      'Cache-Control': 'private, no-store',
    });
  });

  it('marks headers of errors thrown for draft requests', async () => {
    mocks.getCookie.mockImplementation((name: string) =>
      name === 'canvas_headless_draft_mode' ? '1' : undefined,
    );
    const headers = new Headers({ 'Cache-Control': 'public, s-maxage=300' });
    await rethrown(Object.assign(new Error('failure'), { headers }));
    expect(headers.get('Cache-Control')).toBe('private, no-store');
  });

  it('replaces cache-control entries in tuple headers', async () => {
    const headers = [
      ['cache-control', 'public'],
      ['set-cookie', draftSetCookie],
    ];
    await rethrown(Object.assign(new Error('failure'), { headers }));
    expect(headers).toEqual([
      ['set-cookie', draftSetCookie],
      ['Cache-Control', 'private, no-store'],
    ]);
  });

  it('replaces frozen headers on the error', async () => {
    const error = Object.assign(new Error('failure'), {
      headers: Object.freeze({
        'Cache-Control': 'public',
        'Set-Cookie': draftSetCookie,
        'X-Fixture': 'kept',
      }) as unknown,
    });
    await rethrown(error);
    const headers = error.headers as Headers;
    expect(headers.get('Cache-Control')).toBe('private, no-store');
    expect(headers.get('X-Fixture')).toBe('kept');
    expect(headers.getSetCookie()).toEqual([draftSetCookie]);
  });

  it('rethrows errors whose headers cannot change, unchanged', async () => {
    const headers = Object.freeze({
      'Cache-Control': 'public',
      'Set-Cookie': draftSetCookie,
    });
    const frozen = Object.freeze(
      Object.assign(new Error('failure'), { headers }),
    );
    await rethrown(frozen);
    expect(frozen.headers).toBe(headers);
  });

  it('leaves errors without draft cookies, without headers, and Responses alone', async () => {
    const headers = { 'Cache-Control': 'public', 'X-Fixture': 'kept' };
    await rethrown(Object.assign(new Error('failure'), { headers }));
    expect(headers).toEqual({ 'Cache-Control': 'public', 'X-Fixture': 'kept' });

    mocks.getCookie.mockImplementation((name: string) =>
      name === 'canvas_headless_draft_mode' ? '1' : undefined,
    );
    const bare = new Error('failure');
    await rethrown(bare);
    expect('headers' in bare).toBe(false);

    // Start turns thrown Responses into the response itself.
    const response = new Response('failure', {
      status: 503,
      headers: { 'Cache-Control': 'public' },
    });
    await rethrown(response);
    expect(response.headers.get('Cache-Control')).toBe('public');
  });
});
