import {
  send,
  setResponseHeader,
  setResponseHeaders,
  setResponseStatus,
} from 'h3';

import { hasDraftCookie } from './plugins/draft-cache';

import type { H3Event } from 'h3';

interface ErrorHandlerContext {
  defaultHandler: (
    error: Error,
    event: H3Event,
    opts?: { json?: boolean },
  ) => Promise<NitroErrorResponse> | NitroErrorResponse;
}

interface NitroErrorResponse {
  status: number;
  statusText?: string;
  headers: Record<string, string>;
  body: unknown;
}

/**
 * Nitro error handler for requests that carry a draft cookie. Thrown errors
 * skip the beforeResponse hook, and Nitro's built-in handler marks JSON
 * errors `no-cache` (always for 404s). Registered by the module after
 * Nuxt's own handler, which renders HTML error pages, it sends Nitro's
 * default error response with `Cache-Control: private, no-store` instead.
 * Other requests fall through to the built-in handler unchanged.
 */
export default async function draftErrorHandler(
  error: Error,
  event: H3Event,
  { defaultHandler }: ErrorHandlerContext,
): Promise<void> {
  if (event.handled || !hasDraftCookie(event)) {
    return;
  }
  const response = await defaultHandler(error, event, { json: true });
  setResponseHeaders(event, response.headers);
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  setResponseStatus(event, response.status, response.statusText);
  await send(
    event,
    typeof response.body === 'string'
      ? response.body
      : JSON.stringify(response.body, null, 2),
  );
}
