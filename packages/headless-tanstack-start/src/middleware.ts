import { createMiddleware } from '@tanstack/react-start';

/** Cookie names in Set-Cookie values, joined or not (Expires never matches). */
const SET_COOKIE_NAME = /(?:^|,\s*)([^=;,\s]+)=/g;

function setsCookie(setCookies: string, names: string[]): boolean {
  return [...setCookies.matchAll(SET_COOKIE_NAME)].some(([, name]) =>
    names.includes(name!),
  );
}

/** Sets Cache-Control in place on a Headers, tuple list or plain object. */
function setCacheControl(headers: object): void {
  const value = 'private, no-store';
  if (headers instanceof Headers) {
    headers.set('Cache-Control', value);
  } else if (Array.isArray(headers)) {
    const others = headers.filter(
      ([name]) => String(name).toLowerCase() !== 'cache-control',
    );
    headers.splice(0, headers.length, ...others, ['Cache-Control', value]);
  } else {
    const record = headers as Record<string, unknown>;
    for (const name of Object.keys(record)) {
      if (name.toLowerCase() === 'cache-control') {
        delete record[name];
      }
    }
    record['Cache-Control'] = value;
    if (record['Cache-Control'] !== value) {
      throw new TypeError('Read-only headers');
    }
  }
}

/**
 * Marks the headers a thrown error carries `private, no-store` when they
 * belong to a draft response. A non-Response error thrown by a server route
 * bypasses request middleware, but the server's error response copies the
 * error's own `headers`, so those headers are adjusted on the same error
 * before it is rethrown. Errors without headers, and headers that cannot be
 * changed, are left as they are.
 */
function markErrorHeaders(
  error: unknown,
  draftRequest: boolean,
  draftCookies: string[],
): void {
  if (error instanceof Response || typeof error !== 'object' || !error) {
    return;
  }
  const target = error as { headers?: unknown };
  const raw = target.headers;
  if (!raw || typeof raw !== 'object') {
    return;
  }
  try {
    const headers = new Headers(raw as HeadersInit);
    if (
      !draftRequest &&
      !setsCookie(headers.getSetCookie().join(', '), draftCookies)
    ) {
      return;
    }
    setCacheControl(raw);
    // A getter can hand out a fresh copy on every read; check what h3 reads.
    if (
      new Headers(target.headers as HeadersInit).get('Cache-Control') !==
      'private, no-store'
    ) {
      throw new TypeError('Headers not adjusted');
    }
  } catch {
    try {
      // A frozen or immutable headers value: replace it on the error.
      const headers = new Headers(raw as HeadersInit);
      headers.set('Cache-Control', 'private, no-store');
      target.headers = headers;
    } catch {
      // A read-only property: nothing to adjust.
    }
  }
}

/**
 * Merges the `frame-ancestors` directive into every response's
 * Content-Security-Policy, restricting who may embed the app.
 * Merged, not set: a policy the app already sends (default-src,
 * script-src, ...) is preserved. An application-owned frame-ancestors
 * directive remains authoritative.
 *
 * Also marks the responses it processes `Cache-Control: private, no-store`
 * when the request carries a draft cookie or the response sets one: drafts,
 * their server function data, redirects and errors, and draft activation and
 * exit. The
 * cookies' values do not matter, so expired or invalid sessions are covered
 * too. Responses without draft cookies keep their headers. For non-Response
 * errors thrown past it, only the headers the error carries can be marked.
 *
 * Wire it into the app's global request middleware:
 *
 * ```ts
 * // src/start.ts
 * import { createStart } from '@tanstack/react-start';
 * import { cspMiddleware } from '@drupal-canvas/headless-tanstack-start/middleware';
 *
 * export const startInstance = createStart(() => ({
 *   requestMiddleware: [cspMiddleware],
 * }));
 * ```
 *
 * The shared resolver uses CANVAS_EDITOR_ORIGINS when set, or the site and
 * draft editor origins by default, always including 'self'.
 */
export const cspMiddleware = createMiddleware().server(async ({ next }) => {
  // Imported lazily: createStart's configuration is an isomorphic module
  // graph, and the server helpers must stay out of the client bundle. The
  // .server() callback only ever runs server-side.
  const [
    { getCookie, getResponseHeader, setResponseHeader },
    { mergeFrameAncestors, resolveFrameAncestors },
    { DRAFT_DATA_COOKIE_NAME },
    { getDraftData },
    { TANSTACK_DRAFT_FLAG_COOKIE_NAME },
  ] = await Promise.all([
    import('@tanstack/react-start/server'),
    import('@drupal-canvas/headless/server'),
    import('@drupal-canvas/headless'),
    import('./server'),
    import('./adapter'),
  ]);
  const draftCookies = [
    TANSTACK_DRAFT_FLAG_COOKIE_NAME,
    DRAFT_DATA_COOKIE_NAME,
  ];
  const draftRequest = draftCookies.some(
    (name) => getCookie(name) !== undefined,
  );
  if (draftRequest) {
    // Before next(): responses Start builds from this request's response
    // state, e.g. for thrown errors, carry it too.
    setResponseHeader('Cache-Control', 'private, no-store');
  }
  const draftData = await getDraftData();
  // The handler chain runs first so a policy it sets is merged, not lost.
  let result: Awaited<ReturnType<typeof next>>;
  try {
    result = await next();
  } catch (error) {
    markErrorHeaders(error, draftRequest, draftCookies);
    throw error;
  }
  // A route can set headers through Start's response helpers or directly on
  // its returned Response. Preserve both before adding the Canvas policy.
  const policies = [
    getResponseHeader('Content-Security-Policy'),
    result.response.headers.get('Content-Security-Policy'),
  ].filter((policy): policy is string => !!policy);
  const policy = mergeFrameAncestors(
    [...new Set(policies)],
    resolveFrameAncestors(draftData),
  ).join(', ');
  const setCookies = [
    getResponseHeader('Set-Cookie') ?? '',
    ...result.response.headers.getSetCookie(),
  ].join(', ');
  const draft = draftRequest || setsCookie(setCookies, draftCookies);
  const headers: [string, string][] = [['Content-Security-Policy', policy]];
  if (draft) {
    headers.push(['Cache-Control', 'private, no-store']);
  }
  try {
    for (const [name, value] of headers) {
      result.response.headers.set(name, value);
    }
  } catch {
    // Native redirects and fetch responses can have immutable headers.
    result.response = new Response(result.response.body, result.response);
    for (const [name, value] of headers) {
      result.response.headers.set(name, value);
    }
  }
  for (const [name, value] of headers) {
    setResponseHeader(name, value);
  }
  return result;
});
