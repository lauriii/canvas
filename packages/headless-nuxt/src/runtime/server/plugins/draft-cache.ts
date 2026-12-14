import { getCookie, getResponseHeader, setResponseHeader } from 'h3';
import { DRAFT_DATA_COOKIE_NAME } from '@drupal-canvas/headless';

import { NUXT_DRAFT_FLAG_COOKIE_NAME } from '../adapter';

import type { H3Event } from 'h3';

const DRAFT_COOKIE_NAMES = [
  NUXT_DRAFT_FLAG_COOKIE_NAME,
  DRAFT_DATA_COOKIE_NAME,
];

/** The slice of the Nitro app this plugin needs; see ./csp for why. */
interface NitroAppLike {
  hooks: {
    hook: (
      name: 'beforeResponse',
      handler: (
        event: H3Event,
        response?: { body?: unknown },
      ) => void | Promise<void>,
    ) => void;
  };
}

/** Whether the request carries a draft cookie, whatever its value. */
export function hasDraftCookie(event: H3Event): boolean {
  return DRAFT_COOKIE_NAMES.some(
    (name) => getCookie(event, name) !== undefined,
  );
}

function setsDraftCookie(setCookie: string[]): boolean {
  return setCookie.some((cookie) =>
    DRAFT_COOKIE_NAMES.includes(cookie.split('=', 1)[0]!.trim()),
  );
}

/**
 * Marks the responses this hook processes `Cache-Control: private, no-store`
 * when the request carries a draft cookie or the response sets one: drafts,
 * their page data, redirects and errors, and draft activation and exit. The
 * cookies' values do not matter, so expired or invalid sessions are covered
 * too. Responses without draft cookies keep their headers.
 *
 * A handler that returns a Response has its headers copied after this hook,
 * so the header is also set on that Response. Thrown errors skip this hook;
 * ../error-handler covers their JSON responses.
 */
export default (nitroApp: NitroAppLike): void => {
  nitroApp.hooks.hook('beforeResponse', (event, response) => {
    const body = response?.body instanceof Response ? response.body : null;
    const outgoing = getResponseHeader(event, 'set-cookie');
    const draft =
      hasDraftCookie(event) ||
      setsDraftCookie(
        Array.isArray(outgoing) ? outgoing : outgoing ? [String(outgoing)] : [],
      ) ||
      (body !== null && setsDraftCookie(body.headers.getSetCookie()));
    if (!draft) {
      return;
    }
    setResponseHeader(event, 'Cache-Control', 'private, no-store');
    if (body) {
      try {
        body.headers.set('Cache-Control', 'private, no-store');
      } catch {
        // Responses with immutable headers (e.g. Response.redirect()).
        response!.body = new Response(body.body, body);
        (response!.body as Response).headers.set(
          'Cache-Control',
          'private, no-store',
        );
      }
    }
  });
};
