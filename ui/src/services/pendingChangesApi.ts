// Need to use the React-specific entry point to import createApi
import { createApi } from '@reduxjs/toolkit/query/react';

import {
  setConflicts,
  setErrors,
  setPreviousPendingChanges,
} from '@/components/review/PublishReview.slice';
import { baseQuery } from '@/services/baseQuery';
import { componentAndLayoutApi } from '@/services/componentAndLayout';
import { patternApi } from '@/services/patterns';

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

export interface ConflictError {
  code?: number;
  detail: string;
  source: {
    pointer: string;
  };
  meta?: ConflictErrorMeta;
}

export interface ConflictErrorMeta {
  entity_type?: string;
  entity_id?: string | number;
  label?: string;
  api_auto_save_key?: string;
  conflict_id?: string;
  // The hash of the change that was published when the error occurred.
  data_hash?: string;
}

export interface ErrorResponse {
  errors: Array<ConflictError>;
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

/**
 * Adds the hash of the published change to each error about a change.
 *
 * This allows hiding an error once its entity is changed again.
 *
 * @see getCurrentErrors() in components/review/utils.ts
 */
const withPublishedDataHashes = (
  response: ErrorResponse | undefined,
  published: PendingChanges,
): ErrorResponse | undefined => {
  if (!Array.isArray(response?.errors)) {
    return response;
  }
  return {
    ...response,
    errors: response.errors.map((error) => {
      const dataHash =
        published[error.meta?.api_auto_save_key ?? '']?.data_hash;
      return dataHash
        ? { ...error, meta: { ...error.meta, data_hash: dataHash } }
        : error;
    }),
  };
};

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
      PendingChanges
    >({
      query: (body) => ({
        url: `/canvas/api/v0/auto-saves/publish`,
        method: 'POST',
        body,
      }),
      async onQueryStarted(body, { dispatch, queryFulfilled }) {
        try {
          await queryFulfilled;

          dispatch(
            pendingChangesApi.util.updateQueryData(
              'getAllPendingChanges',
              undefined,
              (draft) => {
                // Remove only the changes that were successfully published
                Object.keys(body).forEach((key) => {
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
            Object.values(body).some(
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
          // Inserting a pattern copies it from the pattern listing, so
          // publishing a pattern must fetch the listing again.
          if (
            Object.values(body).some(
              (change) => change.entity_type === 'pattern',
            )
          ) {
            dispatch(
              patternApi.util.invalidateTags([
                { type: 'Patterns', id: 'LIST' },
              ]),
            );
            // Publishing a synced pattern can create a new version of its
            // no-code component, which new instances must use.
            dispatch(
              componentAndLayoutApi.util.invalidateTags([
                { type: 'Components', id: 'LIST' },
                { type: 'Folders', id: 'LIST' },
              ]),
            );
          }
          dispatch(setPreviousPendingChanges());
          dispatch(setErrors());
        } catch (error: any) {
          dispatch(setErrors(withPublishedDataHashes(error.error?.data, body)));

          // Handle conflicts
          // @todo https://www.drupal.org/i/3503404
          if (error.error?.status === STATUS_CODE.CONFLICT) {
            // set previous response
            dispatch(setPreviousPendingChanges(body));
            // set conflicts
            dispatch(setConflicts(error?.error?.data?.errors));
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
