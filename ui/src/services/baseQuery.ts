import { fetchBaseQuery } from '@reduxjs/toolkit/query/react';

import { setMaintenanceMessage } from '@/features/error-handling/queryErrorSlice';
import { fetchCsrfToken, forgetCsrfToken } from '@/utils/csrf';
import {
  getCanvasSettings,
  getStagingWorkspaceId,
} from '@/utils/drupal-globals';

import type {
  BaseQueryApi,
  BaseQueryFn,
  FetchArgs,
  FetchBaseQueryError,
} from '@reduxjs/toolkit/query/react';
import type { RootState } from '@/app/store';
import type { AppConfiguration } from '@/features/configuration/configurationSlice';

export const baseQuery: BaseQueryFn<
  string | FetchArgs,
  unknown,
  FetchBaseQueryError
> = async (args, api, extraOptions) => {
  const state = api.getState() as RootState;
  return rawBaseQuery(state.configuration)(args, api, extraOptions);
};

export const pushCanvasLayoutRequest = () => {
  // Some requests that update components or their form should not occur at the
  // same time as a Drupal AJAX request. Those requests are identified here,
  // then a variable in canvasSettings is used to track such a request being in
  // progress. AJAX events will wait until these requests are complete.
  // @see the override of Drupal.Ajax.prototype.eventResponse in
  //   ajax.command.customizations.js
  const canvasSettings = getCanvasSettings();
  if (typeof canvasSettings?.canvasLayoutRequestInProgress === 'undefined') {
    canvasSettings.canvasLayoutRequestInProgress = [];
  }

  // Set body attribute to allow CSS to block use of elements that may cause
  // conflicts during layout / model / entity updating requests.
  document.body.setAttribute('data-canvas-layout-request-in-progress', 'true');
  canvasSettings.canvasLayoutRequestInProgress.push(true);
};

export const popCanvasLayoutRequest = () => {
  const canvasSettings = getCanvasSettings();
  canvasSettings.canvasLayoutRequestInProgress.pop();
  if (canvasSettings.canvasLayoutRequestInProgress.length === 0) {
    // Notify the application that the layout request has completed.
    const event = new CustomEvent('canvasLayoutRequestComplete');
    document.dispatchEvent(event);
    setTimeout(() => {
      if (canvasSettings.canvasLayoutRequestInProgress.length === 0) {
        document.body.removeAttribute('data-canvas-layout-request-in-progress');
      }
    }, 10);
  }
};

/**
 * Extracts entityType and entityId from a URL
 * @param url - The URL string to parse.
 * @returns An object with entityType and entityId, or undefined values if not found.
 */
export const extractEntityParams = (url: string) => {
  // Remove query parameters and hash fragments
  url = url.split('?')[0].split('#')[0];
  // Match /canvas/(editor||preview)/:entityType/:entityId/
  const matchPageEditor = url.match(
    /\/canvas\/(editor|preview)\/([^/]+)\/([^/]+)\/?/,
  );
  // /template/:entityType/:bundle/:viewMode/:previewEntityId/
  // /canvas/api/v0/layout-content-template/{entity_type}.{template_bundle}.{template_view_mode}/{entity_id}
  const matchTemplateEditor = url.match(
    /\/canvas\/template\/([^/]+)\/([^/]+)\/([^/]+)\/([^/]+)\/?/,
  );
  // /pattern/:patternId/
  // /canvas/api/v0/layout-pattern/{entity_id}
  const matchPatternEditor = url.match(/\/canvas\/pattern\/([^/]+)\/?/);
  if (matchPageEditor) {
    return { entityType: matchPageEditor[2], entityId: matchPageEditor[3] };
  } else if (matchTemplateEditor) {
    return {
      entityType: matchTemplateEditor[1],
      templateBundle: matchTemplateEditor[2],
      templateViewMode: matchTemplateEditor[3],
      entityId: matchTemplateEditor[4],
    };
  } else if (matchPatternEditor) {
    return { entityType: 'pattern', entityId: matchPatternEditor[1] };
  }
  return { entityType: undefined, entityId: undefined };
};

/**
 * Replaces {entity_type} and {entity_id} in a URL string with extracted values.
 * Throws an error if a required value is missing.
 */
export const replaceEntityParamsInUrl = (
  url: string,
  entityType?: string,
  entityId?: string,
  templateBundle?: string,
  templateViewMode?: string,
): string => {
  let newUrl = url;
  if (url.includes('{entity_type}')) {
    if (entityType !== undefined) {
      newUrl = newUrl.replace('{entity_type}', entityType);
    } else {
      throw new Error(
        `The URL "${url}" requires an Entity type, but it could not be extracted from the current location.`,
      );
    }
  }
  if (url.includes('{entity_id}')) {
    if (entityId !== undefined) {
      newUrl = newUrl.replace('{entity_id}', entityId);
    } else {
      throw new Error(
        `The URL "${url}" requires an Entity ID, but it could not be extracted from the current location.`,
      );
    }
  }
  if (url.includes('{template_bundle}')) {
    if (templateBundle !== undefined) {
      newUrl = newUrl.replace('{template_bundle}', templateBundle);
    } else {
      throw new Error(
        `The URL "${url}" requires a Template Bundle, but it could not be extracted from the current location.`,
      );
    }
  }
  if (url.includes('{template_view_mode}')) {
    if (templateViewMode !== undefined) {
      newUrl = newUrl.replace('{template_view_mode}', templateViewMode);
    } else {
      throw new Error(
        `The URL "${url}" requires a Template View Mode, but it could not be extracted from the current location.`,
      );
    }
  }
  return newUrl;
};

const rawBaseQuery = (appConfiguration: AppConfiguration) => {
  const { baseUrl } = appConfiguration;
  const defaultQuery = fetchBaseQuery({
    baseUrl,
    prepareHeaders: async (headers, api) => {
      // Names the workspace this page was loaded with. Routes that load or
      // save content entities require it on every request.
      // @see \Drupal\canvas\EventSubscriber\WorkspaceRequestSubscriber
      const stagingWorkspaceId = getStagingWorkspaceId();
      if (stagingWorkspaceId) {
        headers.set('X-Canvas-Workspace', stagingWorkspaceId);
      }
      if (api.type === 'mutation') {
        try {
          headers.set('X-CSRF-Token', await fetchCsrfToken(baseUrl));
        } catch (error) {
          console.error((error as Error).message);
        }
      }
    },
  });
  return async (
    arg: string | FetchArgs,
    api: BaseQueryApi,
    extraOptions: object = {},
  ) => {
    const url = typeof arg == 'string' ? arg : arg.url;
    const { entityType, entityId, templateBundle, templateViewMode } =
      extractEntityParams(window.location.href);
    const newUrl = replaceEntityParamsInUrl(
      url,
      entityType,
      entityId,
      templateBundle,
      templateViewMode,
    );
    const newArg = typeof arg == 'string' ? newUrl : { ...arg, url: newUrl };
    let result = await defaultQuery(newArg, api, extraOptions);
    // The cached CSRF token is stale if the session changed. Drupal rejects
    // the request before handling it, so it is safe to send again. Read the
    // response status: a 403 with an HTML body is a parsing error.
    if (api.type === 'mutation' && result.meta?.response?.status === 403) {
      forgetCsrfToken(baseUrl);
      result = await defaultQuery(newArg, api, extraOptions);
    }
    // Drupal responds with HTTP 503 and a plain text or HTML maintenance
    // message when the site is in maintenance mode. The message is
    // configurable, so it can be empty or happen to be valid JSON: rely on the
    // content type rather than on whether the body parses. A 503 with a JSON
    // content type is not maintenance mode (for example, the artifact upload
    // lock), so it is returned as a regular error.
    // @see \Drupal\Core\EventSubscriber\MaintenanceModeSubscriber::onMaintenanceModeRequest()
    // @see \Drupal\canvas\Controller\ApiArtifactController
    const { error, meta } = result;
    const status =
      error?.status === 'PARSING_ERROR' ? error.originalStatus : error?.status;
    const contentType = meta?.response?.headers.get('Content-Type') ?? '';
    if (error && status === 503 && !contentType.includes('json')) {
      const { data } = error;
      api.dispatch(
        setMaintenanceMessage(
          typeof data === 'string' && data ? data : 'Site under maintenance.',
        ),
      );
      // Intentionally never settle. Drupal has ended the session, and
      // MaintenanceModeOverlay leaves the page once the site is back online.
      // In-flight callers must not run their error handling (error
      // boundaries, toasts, optimistic update rollbacks), so code after an
      // `await` on this request, including `finally` blocks, never runs.
      return new Promise<never>(() => {});
    }
    return result;
  };
};

/**
 * Runs layout POST/PATCH requests one at a time.
 *
 * Each response returns a new autoSaves hash. A request sent before the
 * previous one resolves would carry the old hash and fail with a 409.
 *
 * Must wrap withAutoSavesInjection, so the hash is read after the wait.
 */
const withSerializedLayoutMutations: (
  baseQuery: BaseQueryFn<string | FetchArgs, unknown, FetchBaseQueryError>,
) => BaseQueryFn<string | FetchArgs, unknown, FetchBaseQueryError> = (
  baseQuery,
) => {
  let chain: Promise<void> = Promise.resolve();

  return async (args, api, extraOptions) => {
    const url = typeof args === 'string' ? args : args.url;
    const method =
      typeof args === 'object' && args.method ? String(args.method) : 'GET';
    const isLayoutDataMutation =
      api.type === 'mutation' &&
      (method === 'PATCH' || method === 'POST') &&
      typeof url === 'string' &&
      (url.includes('canvas/api/v0/layout/') ||
        url.includes('canvas/api/v0/layout-content-template/'));

    if (!isLayoutDataMutation) {
      return baseQuery(args, api, extraOptions);
    }

    // Resolve entity placeholders
    const { entityType, entityId, templateBundle, templateViewMode } =
      extractEntityParams(window.location.href);
    const resolvedUrl = replaceEntityParamsInUrl(
      url,
      entityType,
      entityId,
      templateBundle,
      templateViewMode,
    );
    const resolvedArgs =
      typeof args === 'string' ? resolvedUrl : { ...args, url: resolvedUrl };

    const previous = chain;
    let release!: () => void;
    chain = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await baseQuery(resolvedArgs, api, extraOptions);
    } finally {
      // The new hash is stored by onQueryStarted handlers, which run after this
      // function returns. Defer the release so the next request reads it.
      setTimeout(release, 0);
    }
  };
};

// Higher-order base query to inject the current autoSavesHash and clientInstanceId for all mutations (POST, PATCH, DELETE)
// to allow the backend to recognize potential conflicts where the client is updating potentially out of date data.
export const withAutoSavesInjection: (
  baseQuery: BaseQueryFn<string | FetchArgs, unknown, FetchBaseQueryError>,
) => BaseQueryFn<string | FetchArgs, unknown, FetchBaseQueryError> = (
  baseQuery,
) => {
  return (args, api, extraOptions) => {
    if (typeof args === 'object') {
      const { url } = args;
      if (
        url &&
        api.type === 'mutation' &&
        // Skip autoSaves injection for mutations that do not impact data that
        // is autosaved, such as creating folders.
        ![
          'createFolder',
          'createContentTemplate',
          'updateContentTemplate',
          'updateFolder',
          'uploadFont',
          'createColor',
          'updateColor',
          'deleteColor',
          'setLangcode',
        ].includes(api.endpoint)
      ) {
        const state = api.getState() as RootState;
        const { publishReview } = state;
        const { entityType, entityId, templateBundle, templateViewMode } =
          extractEntityParams(window.location.href);
        const autoSaveKey = replaceEntityParamsInUrl(
          url,
          entityType,
          entityId,
          templateBundle,
          templateViewMode,
        );
        // We want to send back the specific autoSave hash for the particular URL being updated
        const autoSaves =
          autoSaveKey && publishReview.autoSavesHash[autoSaveKey]
            ? publishReview.autoSavesHash[autoSaveKey]
            : undefined;
        return baseQuery(
          {
            ...args,
            body: {
              ...args.body,
              ...(autoSaves && { autoSaves }),
              clientInstanceId: publishReview.clientInstanceId,
            },
          },
          api,
          extraOptions,
        );
      }
    }
    return baseQuery(args, api, extraOptions);
  };
};

// Default base query: autoSaves injection plus serialized layout mutations.
export const baseQueryWithAutoSaves: BaseQueryFn<
  string | FetchArgs,
  unknown,
  FetchBaseQueryError
> = withSerializedLayoutMutations(withAutoSavesInjection(baseQuery));
