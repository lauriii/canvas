import { DRAFT_DATA_COOKIE_NAME } from '@drupal-canvas/headless';
import {
  mergeFrameAncestors,
  resolveFrameAncestors,
} from '@drupal-canvas/headless/server';

import { ASTRO_DRAFT_FLAG_COOKIE_NAME } from './adapter';
import { getDraftData } from './server';

import type { MiddlewareHandler } from 'astro';

/**
 * Merges the `frame-ancestors` directive into every response's
 * Content-Security-Policy, restricting who may embed the app.
 * Registered by the canvas() integration. Merged, not set: a policy the
 * app already sends (default-src, script-src, ...) is preserved. An
 * application-owned frame-ancestors directive remains authoritative.
 * Otherwise, the shared resolver uses CANVAS_EDITOR_ORIGINS when set, or
 * the site and draft editor origins by default, always including 'self'.
 *
 * Also marks the responses it processes `Cache-Control: private, no-store` when
 * the request carries a draft cookie or the response sets one: drafts,
 * redirects and errors, and draft activation and exit. The cookies' values do
 * not matter, so expired or invalid sessions are covered too. Responses without
 * draft cookies keep their headers.
 */
const DRAFT_COOKIE_NAMES = [
  ASTRO_DRAFT_FLAG_COOKIE_NAME,
  DRAFT_DATA_COOKIE_NAME,
];

/** Whether Set-Cookie values on a response set or clear a draft cookie. */
function setsDraftCookie(response: Response): boolean {
  return response.headers
    .getSetCookie()
    .some((cookie) =>
      DRAFT_COOKIE_NAMES.includes(cookie.split('=', 1)[0]!.trim()),
    );
}

export const onRequest: MiddlewareHandler = async (context, next) => {
  // Before next(): a route may delete the cookies this request carried.
  const draftRequest = DRAFT_COOKIE_NAMES.some((name) =>
    context.cookies.has(name),
  );
  const draftData = await getDraftData(context);
  let response = await next();
  const headers = new Headers({
    // Joined with ', ': the standard serialization of a policy list in
    // one header field.
    'Content-Security-Policy': mergeFrameAncestors(
      response.headers.get('Content-Security-Policy'),
      resolveFrameAncestors(draftData),
    ).join(', '),
  });
  // After next(): has() also sees cookies the route set, as on activation.
  if (
    draftRequest ||
    DRAFT_COOKIE_NAMES.some((name) => context.cookies.has(name)) ||
    setsDraftCookie(response)
  ) {
    headers.set('Cache-Control', 'private, no-store');
  }
  try {
    headers.forEach((value, name) => response.headers.set(name, value));
  } catch {
    // Responses with immutable headers, e.g. Response.redirect().
    response = new Response(response.body, response);
    headers.forEach((value, name) => response.headers.set(name, value));
  }
  return response;
};
