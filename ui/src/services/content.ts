import { createApi } from '@reduxjs/toolkit/query/react';

import { HOMEPAGE_CONFIG_ID } from '@/components/pageInfo/PageInfo';
import { baseQueryWithAutoSaves } from '@/services/baseQuery';
import { pendingChangesApi } from '@/services/pendingChangesApi';

import type { AutoSavesHash } from '@/types/AutoSaves';
import type { StagedConfig } from '@/types/Config';
import type { ContentStub } from '@/types/Content';

export interface ContentListResponse {
  data: ContentStub[];
  meta?: { count: number };
  links?: Record<string, { href: string }>;
}

export interface DeleteContentRequest {
  entityType: string;
  entityId: string;
}

export interface CreateContentResponse {
  entity_id: string;
  entity_type: string;
}

export interface CreateContentRequest {
  entity_id?: string;
  entity_type: string;
}

export interface SetLangcodeRequest {
  entityId: string;
  langcode: string;
}

export interface SetLangcodeResponse {
  langcode: string;
}

export interface UpdateContentRequest {
  entityType: string;
  entityId: string;
  status?: boolean;
  conflictToResolve?: string;
}

export interface ContentListResult {
  items: ContentStub[];
  totalCount: number | null;
}

/**
 * One revision of a page, in the language being edited.
 */
export interface PageRevision {
  id: number;
  // When it was made, as a Unix timestamp.
  created: number;
  // Who made it, or NULL if their account was deleted.
  author: string | null;
  message: string | null;
  title: string;
  published: boolean;
  // Whether this is what the page shows now in this language, published or
  // not. At most one listed revision is.
  live: boolean;
  // What it did: went live, took the page offline, changed the page while
  // offline, or created it unpublished.
  event: 'published' | 'unpublished' | 'saved' | 'created';
}

/**
 * A page's unpublished changes, on top of its live revision.
 */
export interface PageDraft {
  // When they were last saved, as a Unix timestamp.
  updated: number;
  // Who last saved them, or NULL if their account was deleted.
  author: string | null;
}

export interface PageRevisionsRequest {
  entityId: string;
  // Lists the revisions older than this one, to load more of the history.
  before?: number;
}

export interface PageRevisionsResponse {
  // Newest first, one page of them.
  revisions: PageRevision[];
  // Whether there are older revisions than those listed.
  hasMore: boolean;
  // The page's default revision, or NULL if it has none.
  liveRevisionId: number | null;
  // NULL when the page has no unpublished changes.
  draft: PageDraft | null;
  canRestore: boolean;
}

export interface PageRevisionRequest {
  entityId: string;
  revisionId: number;
}

export interface PageRevisionPreviewResponse {
  html: string;
  revision: number;
  // When it was made, as a Unix timestamp.
  created: number;
  // Who made it, or NULL if their account was deleted.
  author: string | null;
  title: string;
  published: boolean;
  message: string | null;
  // Whether this is what the page shows now in this language.
  live: boolean;
}

export interface RestorePageRevisionRequest extends PageRevisionRequest {
  // The hashes the client holds for the page's layout, to detect that someone
  // else changed the page since it was loaded.
  autoSaves: AutoSavesHash;
  clientInstanceId: string;
}

export interface RestorePageRevisionResponse {
  hasDraft: boolean;
  // The page's hashes after restoring, as the layout GET response has them.
  autoSaves: AutoSavesHash;
}

export interface ContentListParams {
  entityType: string;
  search?: string;
  offset?: number;
}

const buildUpdateContentBody = ({
  status,
  conflictToResolve,
}: Pick<UpdateContentRequest, 'status' | 'conflictToResolve'>) => {
  if (conflictToResolve !== undefined) {
    return { resolved_conflict_id: conflictToResolve };
  }
  if (status !== undefined) {
    return { status };
  }
  return {};
};

export const contentApi = createApi({
  reducerPath: 'contentApi',
  baseQuery: baseQueryWithAutoSaves,
  tagTypes: ['Content', 'StagedConfig', 'PendingChanges', 'PageRevisions'],
  endpoints: (builder) => ({
    getContentList: builder.query<ContentListResult, ContentListParams>({
      query: ({ entityType, search, offset }) => {
        const params = new URLSearchParams();
        if (search) {
          const normalizedSearch = search.toLowerCase().trim();
          params.append('search', normalizedSearch);
        }
        if (offset && offset > 0) {
          params.append('page[offset]', String(offset));
        }
        const hasParams = params.toString().length > 0;
        return {
          url: `/canvas/api/v0/content/${entityType}`,
          params: hasParams ? params : undefined,
        };
      },
      transformResponse: (
        response: ContentListResponse,
      ): ContentListResult => ({
        items: response.data,
        totalCount: response.meta?.count ?? null,
      }),
      serializeQueryArgs: ({ queryArgs }) => {
        return `${queryArgs.entityType}-${queryArgs.search || ''}`;
      },
      merge: (currentCache, newItems, { arg }) => {
        if (arg.offset && arg.offset > 0) {
          currentCache.items.push(...newItems.items);
        } else {
          currentCache.items = newItems.items;
        }
        currentCache.totalCount = newItems.totalCount;
      },
      forceRefetch: ({ currentArg, previousArg }) => {
        return currentArg !== previousArg;
      },
      providesTags: [{ type: 'Content', id: 'LIST' }],
    }),
    deleteContent: builder.mutation<void, DeleteContentRequest>({
      query: ({ entityType, entityId }) => ({
        url: `/canvas/api/v0/content/${entityType}/${entityId}`,
        method: 'DELETE',
      }),
      // Use optimistic update instead of cache invalidation to preserve scroll position and
      // ensure the deleted item is removed from the UI. Cache invalidation re-fetches using the
      // last subscribed query args (e.g., offset=50), which only updates that portion of the
      // cache — if the deleted item was in an earlier page (e.g., offset=0), it remains visible.
      async onQueryStarted(
        { entityType, entityId },
        { dispatch, queryFulfilled, getState },
      ) {
        const patchResults: Array<{ undo: () => void }> = [];
        const state = getState() as any;
        const queryCache = state[contentApi.reducerPath]?.queries;

        if (queryCache) {
          Object.keys(queryCache).forEach((queryKey) => {
            const query = queryCache[queryKey];
            if (
              query?.endpointName === 'getContentList' &&
              query?.originalArgs?.entityType === entityType
            ) {
              try {
                const patchResult = dispatch(
                  contentApi.util.updateQueryData(
                    'getContentList',
                    query.originalArgs,
                    (draft) => {
                      draft.items = draft.items.filter(
                        (item) => String(item.id) !== String(entityId),
                      );
                      if (draft.totalCount !== null) {
                        draft.totalCount -= 1;
                      }
                    },
                  ),
                );
                patchResults.push(patchResult);
              } catch {
                // Query might not exist in cache
              }
            }
          });
        }
        try {
          await queryFulfilled;
        } catch {
          patchResults.forEach((result) => result.undo());
        }
      },
    }),
    createContent: builder.mutation<
      CreateContentResponse,
      CreateContentRequest
    >({
      query: ({ entity_type, entity_id }) => ({
        url: `/canvas/api/v0/content/${entity_type}`,
        method: 'POST',
        body: entity_id ? { entity_id } : {},
      }),
      // Instead of invalidating the cache tag { type: 'Content', id: 'LIST' }, we manually refetch the first 50 items after creation.
      // The newly added page is ensured to be the first item of the pages due to the sort order used by the backend.
      // Since we are using pagination queries with offset for pages, if the last subscribed argument in RTK was with offset=50,
      // then invalidating the cache tag would re-fetch with offset=50 without that newly added item.
      async onQueryStarted({ entity_type }, { dispatch, queryFulfilled }) {
        try {
          await queryFulfilled;
          // Force refetch from offset 0 to get fresh data including the new item.
          dispatch(
            contentApi.endpoints.getContentList.initiate(
              { entityType: entity_type, offset: 0 },
              { forceRefetch: true },
            ),
          );
        } catch {
          // If creation fails, no refetch needed
        }
      },
    }),
    updateContent: builder.mutation<void, UpdateContentRequest>({
      query: ({ entityType, entityId, status, conflictToResolve }) => ({
        url: `/canvas/api/v0/content/auto-save/${entityType}/${entityId}`,
        method: 'PATCH',
        body: buildUpdateContentBody({ status, conflictToResolve }),
      }),
      invalidatesTags: [
        { type: 'Content', id: 'LIST' },
        { type: 'PendingChanges', id: 'LIST' },
      ],
      async onQueryStarted(arg, { dispatch, queryFulfilled, getState }) {
        const { entityType, entityId, status } = arg;
        if (status === undefined) {
          return;
        }

        const unpublishLinkRel = 'disable';
        const publishLinkRel = 'enable';

        // Update function to apply to matching queries
        const updatePageData = (draft: ContentListResult) => {
          const page = draft.items.find(
            (item) => String(item.id) === String(entityId),
          );
          if (!page) {
            return;
          }

          page.status = status;
          page.hasUnsavedStatusChange = true;

          // Swap links: both unpublish and publish use the same PATCH endpoint
          const fromLink = status === false ? unpublishLinkRel : publishLinkRel;
          const toLink = status === false ? publishLinkRel : unpublishLinkRel;
          const existingUrl = page.links[fromLink];
          delete page.links[fromLink];
          if (existingUrl) {
            page.links[toLink] = existingUrl;
          }
        };

        // Optimistically update all cached queries for this entity type
        const patchResults: Array<{ undo: () => void }> = [];
        const state = getState() as any;
        const queryCache = state[contentApi.reducerPath]?.queries;

        if (queryCache) {
          Object.keys(queryCache).forEach((queryKey) => {
            const query = queryCache[queryKey];
            if (
              query?.endpointName === 'getContentList' &&
              query?.originalArgs?.entityType === entityType
            ) {
              try {
                const patchResult = dispatch(
                  contentApi.util.updateQueryData(
                    'getContentList',
                    query.originalArgs,
                    updatePageData,
                  ),
                );
                patchResults.push(patchResult);
              } catch {
                // Query might not exist in cache, which is fine
              }
            }
          });
        }

        try {
          await queryFulfilled;
          dispatch(
            pendingChangesApi.util.invalidateTags([
              { type: 'PendingChanges', id: 'LIST' },
            ]),
          );
        } catch {
          // Revert optimistic updates on error
          patchResults.forEach((result) => result.undo());
        }
      },
    }),
    getStagedConfig: builder.query<StagedConfig, string>({
      query: (entityId) => ({
        url: `/canvas/api/v0/config/auto-save/staged_config_update/${entityId}`,
        method: 'GET',
      }),
      providesTags: (_result, _error, entityId) => [
        { type: 'StagedConfig', id: entityId },
      ],
    }),
    setStagedConfig: builder.mutation<void, StagedConfig>({
      query: (body) => ({
        url: `/canvas/api/v0/staged-update/auto-save`,
        method: 'POST',
        body,
      }),
      // Hardcode HOMEPAGE_CONFIG_ID for now, as it is the only config we handle right now.
      // In the future we can generalize this.
      invalidatesTags: [
        { type: 'StagedConfig', id: HOMEPAGE_CONFIG_ID },
        { type: 'Content', id: 'LIST' },
      ],
    }),
    getPageRevisions: builder.query<
      PageRevisionsResponse,
      PageRevisionsRequest
    >({
      query: ({ entityId, before }) => ({
        url: `/canvas/api/v0/content/canvas_page/${entityId}/revisions`,
        params: before === undefined ? undefined : { before },
      }),
      providesTags: (_result, _error, { entityId }) => [
        { type: 'PageRevisions', id: entityId },
      ],
    }),
    // Renders a revision without touching the page's draft.
    getPageRevisionPreview: builder.query<
      PageRevisionPreviewResponse,
      PageRevisionRequest
    >({
      query: ({ entityId, revisionId }) =>
        `/canvas/api/v0/layout/canvas_page/${entityId}/revisions/${revisionId}`,
      providesTags: (_result, _error, { entityId }) => [
        { type: 'PageRevisions', id: entityId },
      ],
    }),
    // Makes a revision the page's draft. Nothing is published.
    restorePageRevision: builder.mutation<
      RestorePageRevisionResponse,
      RestorePageRevisionRequest
    >({
      query: ({ entityId, revisionId, autoSaves, clientInstanceId }) => ({
        url: `/canvas/api/v0/content/canvas_page/${entityId}/revisions/${revisionId}/restore`,
        method: 'POST',
        body: { autoSaves, clientInstanceId },
      }),
      invalidatesTags: (_result, _error, { entityId }) => [
        { type: 'Content', id: 'LIST' },
        // The page's unpublished changes are now the restored version.
        { type: 'PageRevisions', id: entityId },
      ],
    }),
    setLangcode: builder.mutation<SetLangcodeResponse, SetLangcodeRequest>({
      query: ({ entityId, langcode }) => ({
        url: `/canvas/api/v0/content/canvas_page/${entityId}/langcode`,
        method: 'PATCH',
        body: { langcode },
      }),
    }),
  }),
});

export const {
  useGetContentListQuery,
  useDeleteContentMutation,
  useCreateContentMutation,
  useUpdateContentMutation,
  useGetStagedConfigQuery,
  useSetStagedConfigMutation,
  useSetLangcodeMutation,
  useGetPageRevisionsQuery,
  useLazyGetPageRevisionsQuery,
  useGetPageRevisionPreviewQuery,
  useRestorePageRevisionMutation,
} = contentApi;
