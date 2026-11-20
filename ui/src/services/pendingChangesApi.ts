// Need to use the React-specific entry point to import createApi
import { createApi } from '@reduxjs/toolkit/query/react';

import {
  setConflicts,
  setErrors,
  setPreviousPendingChanges,
} from '@/components/review/PublishReview.slice';
import { baseQuery } from '@/services/baseQuery';
import { componentAndLayoutApi } from '@/services/componentAndLayout';
import { previewApi, waitForPreviewRequests } from '@/services/preview';
import { workspacesApi } from '@/services/workspacesApi';
import { getStagingWorkspaceId } from '@/utils/drupal-globals';

import type { FetchBaseQueryError } from '@reduxjs/toolkit/query';

interface Owner {
  name: string;
  avatar: string | null;
  uri: string;
  id: number;
}

export interface PendingChange {
  owner: Owner;
  entity_type: string;
  entity_id: string | number;
  data_hash: string;
  langcode: string;
  label: string;
  updated: number;
  hasConflict?: boolean;
  conflict_id?: string;
}

export type PendingChanges = {
  [x: string]: PendingChange;
};

interface SuccessResponse {
  message: string;
}

// What the editor reviewed, for the server to confirm before publishing. Both
// fields are required by the server; a request without them is a 400.
interface PublishAllRequest {
  workspace: string | null;
  pendingChanges: Record<string, string>;
}

export interface ApiErrorEntry {
  code?: number;
  detail: string;
  source: {
    pointer: string;
  };
  meta?: ApiErrorMeta;
}

export interface ApiErrorMeta {
  entity_type?: string;
  entity_id?: string | number;
  label?: string;
  api_auto_save_key?: string;
  conflict_id?: string;
}

// A 409 error entry describing an unresolved conflict on a pending change.
export type ConflictError = ApiErrorEntry;

export interface ErrorResponse {
  errors: Array<ApiErrorEntry>;
}

type DiscardPendingChangeArg = PendingChange & {
  pointer?: string;
};

export enum STATUS_CODE {
  CONFLICT = 409,
  UNPROCESSABLE_ENTITY = 422,
}

export enum CONFLICT_CODE {
  UNEXPECTED = 1,
  EXPECTED = 2,
  DETECTED = 4,
  WORKSPACE_NO_LONGER_EXISTS = 9,
  ACTIVE_WORKSPACE_MISMATCH = 10,
  PENDING_CHANGES_OUTDATED = 11,
}

export interface PendingChangesResponse {
  data: PendingChanges;
  errors?: ConflictError[];
}

type PendingChangesApiResponse = PendingChanges | PendingChangesResponse;

const isPendingChangesResponse = (
  response: PendingChangesApiResponse,
): response is PendingChangesResponse => {
  const asWrapped = response as { data?: unknown };
  return typeof asWrapped.data === 'object' && asWrapped.data !== null;
};

export const getAutoSaveKeyFromError = (
  error: ConflictError,
): string | undefined => error.meta?.api_auto_save_key ?? error.source.pointer;

const isResolvableConflictError = (error?: ConflictError): boolean =>
  error?.code === CONFLICT_CODE.DETECTED;

const normalizePendingChangesResponse = (
  response: PendingChangesApiResponse,
): PendingChangesResponse => {
  if (isPendingChangesResponse(response)) {
    return response;
  }

  return {
    data: response as PendingChanges,
  };
};

export const applyConflictStateFromResponse = (
  response: PendingChangesApiResponse,
): PendingChanges => {
  const normalizedResponse = normalizePendingChangesResponse(response);
  const errorsByPointer = new Map<string, ConflictError>();
  for (const error of normalizedResponse.errors ?? []) {
    const pointer = getAutoSaveKeyFromError(error);
    if (pointer) {
      errorsByPointer.set(pointer, error);
    }
  }

  return Object.fromEntries(
    Object.entries(normalizedResponse.data ?? {}).map(([pointer, change]) => {
      const conflictError = errorsByPointer.get(pointer);
      const hasConflict = isResolvableConflictError(conflictError);
      const conflictId = hasConflict
        ? conflictError?.meta?.conflict_id
        : undefined;

      return [
        pointer,
        {
          ...change,
          hasConflict,
          conflict_id: conflictId,
        },
      ];
    }),
  );
};

// Define a service using a base URL and expected endpoints
export const pendingChangesApi = createApi({
  reducerPath: 'pendingChangesApi',
  baseQuery,
  tagTypes: ['PendingChanges'],
  endpoints: (builder) => ({
    getAllPendingChanges: builder.query<PendingChanges, void>({
      query: () => ({
        url: `/canvas/api/v0/auto-saves/pending`,
        validateStatus: (response) =>
          response.status === STATUS_CODE.CONFLICT || response.status === 200,
      }),
      transformResponse: (response: PendingChangesApiResponse) =>
        applyConflictStateFromResponse(response),
      providesTags: () => [{ type: 'PendingChanges', id: 'LIST' }],
    }),
    publishAllPendingChanges: builder.mutation<
      SuccessResponse | ErrorResponse,
      void
    >({
      // Publish the entire active workspace in one atomic request.
      // We send a snapshot of the current workspace ID and a hash of
      // all pending changes. The server will reject the request if
      // another browser tab modified the workspace or change list
      // since this view was loaded.
      queryFn: async (
        _arg,
        { dispatch, getState },
        _extraOptions,
        fetchWithBaseQuery,
      ) => {
        // This tab's own auto-saves can still be in flight when the user
        // clicks publish right after an edit. The cached hashes are then older
        // than the drafts on the server, which would refuse the request as
        // "edited after the review". Wait for those requests and reload the
        // list. Changes made in another tab are not picked up here, so the
        // server still refuses those.
        let waitedForAutoSaves = false;
        for (;;) {
          await waitForPreviewRequests();
          const autoSaves = [
            ...dispatch(previewApi.util.getRunningMutationsThunk()),
            ...dispatch(componentAndLayoutApi.util.getRunningMutationsThunk()),
          ];
          if (!autoSaves.length) {
            break;
          }
          waitedForAutoSaves = true;
          await Promise.allSettled(autoSaves);
        }
        if (waitedForAutoSaves) {
          await dispatch(
            pendingChangesApi.endpoints.getAllPendingChanges.initiate(
              undefined,
              { subscribe: false, forceRefetch: true },
            ),
          );
        }
        const reviewed =
          pendingChangesApi.endpoints.getAllPendingChanges.select(undefined)(
            getState() as any,
          ).data ?? {};
        const body: PublishAllRequest = {
          workspace: getStagingWorkspaceId(),
          pendingChanges: Object.fromEntries(
            Object.entries(reviewed).map(([pointer, change]) => [
              pointer,
              change.data_hash,
            ]),
          ),
        };
        const result = await fetchWithBaseQuery({
          url: `/canvas/api/v0/auto-saves/publish`,
          method: 'POST',
          body,
        });
        return result.error
          ? { error: result.error as FetchBaseQueryError }
          : { data: result.data as SuccessResponse | ErrorResponse };
      },
      async onQueryStarted(_, { dispatch, getState, queryFulfilled }) {
        // Snapshot so a refused publish can restore the pending changes below.
        const pendingChangesBeforePublish =
          pendingChangesApi.endpoints.getAllPendingChanges.select(undefined)(
            getState() as any,
          ).data;
        try {
          await queryFulfilled;

          // The whole workspace was published: the cached list, which the
          // request may have reloaded, holds what that was.
          const published =
            pendingChangesApi.endpoints.getAllPendingChanges.select(undefined)(
              getState() as any,
            ).data ?? {};
          dispatch(
            pendingChangesApi.util.updateQueryData(
              'getAllPendingChanges',
              undefined,
              (draft) => {
                // A successful publish clears every pending change.
                Object.keys(draft).forEach((key) => {
                  delete draft[key];
                });
                return draft;
              },
            ),
          );

          // Invalidate the layout query cache of the current entity to ensure that the autoSaves hash is updated
          // ALSO, For example Drupal has hook_entity_presave which allows altering an entity before it is saved.
          // Canvas will not be aware of any changes made in custom code here, therefore if Canvas doesn't re-request
          // after publishing, the auto-save request could wipe out any changes that were made in
          // any hook_entity_presave code
          dispatch(
            componentAndLayoutApi.util.invalidateTags([
              { type: 'Layout' },
              { type: 'CodeComponents', id: 'LIST' },
            ]),
          );
          // The content template listing holds the published template
          // configuration, such as `exposed_slots`, which the Content panel
          // lists entities by. Exposing or removing slots also decides whether
          // the preview entities offer "Edit in Canvas".
          if (
            Object.values(published).some(
              (change) => change.entity_type === 'content_template',
            )
          ) {
            dispatch(
              componentAndLayoutApi.util.invalidateTags([
                { type: 'ContentTemplates', id: 'LIST' },
                'PreviewContentEntities',
              ]),
            );
          }
          dispatch(setPreviousPendingChanges());
          dispatch(setErrors());
        } catch (error: any) {
          dispatch(setErrors(error.error?.data));

          // A pre-publish gate refused: restore the untouched pending changes.
          // @todo https://www.drupal.org/i/3503404
          if (error.error?.status === STATUS_CODE.CONFLICT) {
            dispatch(setPreviousPendingChanges(pendingChangesBeforePublish));
            dispatch(setConflicts(error?.error?.data?.errors));
            // The cached workspaces may have changed on the server. The
            // restored pending changes above trigger their own refetch.
            dispatch(workspacesApi.util.invalidateTags(['Workspaces']));
          }
        }
      },
    }),
    discardPendingChange: builder.mutation<
      SuccessResponse | ErrorResponse,
      DiscardPendingChangeArg
    >({
      query: (change: PendingChange) => ({
        url: `/canvas/api/v0/auto-saves/${change.entity_type}/${change.entity_id}`,
        method: 'DELETE',
      }),
      async onQueryStarted(change, { dispatch, queryFulfilled }) {
        try {
          await queryFulfilled;
          if (change.pointer) {
            dispatch(
              pendingChangesApi.util.updateQueryData(
                'getAllPendingChanges',
                undefined,
                (draft) => {
                  delete draft[change.pointer as string];
                },
              ),
            );
          }
          dispatch(
            pendingChangesApi.util.invalidateTags([
              { type: 'PendingChanges', id: 'LIST' },
            ]),
          );
          // The workspace badge reflects whether it has pending changes.
          dispatch(workspacesApi.util.invalidateTags(['Workspaces']));

          // Reset errors
          dispatch(setConflicts());
          dispatch(setPreviousPendingChanges());
          dispatch(setErrors());
        } catch (error: any) {
          dispatch(
            setErrors({
              errors: [
                {
                  code: 0,
                  detail:
                    error?.error?.data?.message ??
                    'Failed to discard pending change',
                  source: { pointer: '' },
                  meta: {
                    entity_type: change.entity_type,
                    entity_id: change.entity_id,
                    label: change.label,
                  },
                },
              ],
            }),
          );
        }
      },
    }),
  }),
});

// Export hooks for usage in functional layout, which are
// auto-generated based on the defined endpoints
export const {
  useGetAllPendingChangesQuery,
  usePublishAllPendingChangesMutation,
  useDiscardPendingChangeMutation,
} = pendingChangesApi;
