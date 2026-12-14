/**
 * @file
 * The client for the Canvas Headless module's entity-render endpoint: render
 * one content entity directly and get its Canvas content back as structured
 * data. Drupal Canvas Headless exposes it at
 * `/canvas/content-api/entity?type={type}&id={id}&viewMode={viewMode}`.
 */

import {
  CANVAS_CLIENT_CAPABILITIES_HEADER,
  CANVAS_HEADLESS_CAPABILITIES,
} from '../constants';
import { getSessionToken } from '../token';

import type { DraftData } from '../draft-data';
import type { EntityResult } from '../entity';

/**
 * Fetches one content entity by type and ID, rendered through Canvas.
 *
 * Renders the entity in the given view mode (defaults to `full`) without the
 * surrounding page. With a draft session the request
 * carries the session's user-bound bearer token, so content the initiating
 * editor may see (e.g. unpublished entities) renders; without one — or once
 * the session token has expired — the request is anonymous and resolves only
 * what anonymous visitors may see. Returns null for anything the current
 * access level cannot see (403/404). Authenticated requests are never
 * stored; anonymous requests leave caching to the runtime.
 * The request-local excludeAutoSave option excludes Canvas auto-saves while
 * retaining the editor's access permissions.
 */
export async function fetchEntity(options: {
  baseUrl: string;
  type: string;
  id: string;
  viewMode?: string;
  excludeAutoSave?: boolean;
  draftData?: DraftData | null;
  fetchImpl?: typeof fetch;
}): Promise<EntityResult | null> {
  const {
    baseUrl,
    type,
    id,
    viewMode,
    draftData,
    excludeAutoSave,
    fetchImpl = fetch,
  } = options;

  const headers: Record<string, string> = {
    Accept: 'application/json',
    [CANVAS_CLIENT_CAPABILITIES_HEADER]:
      CANVAS_HEADLESS_CAPABILITIES.join(', '),
  };
  let liveDraft = false;
  if (draftData) {
    const token = getSessionToken(draftData);
    if (token) {
      liveDraft = true;
      headers.Authorization = `${token.tokenType} ${token.value}`;
    }
  }

  const url = new URL(
    `${baseUrl.replace(/\/$/, '')}/canvas/content-api/entity`,
  );
  url.searchParams.set('type', type);
  url.searchParams.set('id', id);
  if (viewMode) {
    url.searchParams.set('viewMode', viewMode);
  }
  if (liveDraft && excludeAutoSave === true) {
    url.searchParams.set('excludeAutoSave', 'true');
  }
  const response = await fetchImpl(
    url,
    liveDraft ? { headers, cache: 'no-store' } : { headers },
  );

  if (!response.ok) {
    return null;
  }
  const entityResult = (await response.json()) as Omit<
    EntityResult,
    'isPreview'
  >;
  return {
    ...entityResult,
    isPreview: liveDraft && entityResult.managedByCanvas,
  };
}
