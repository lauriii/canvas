// Need to use the React-specific entry point to import createApi
import { createApi } from '@reduxjs/toolkit/query/react';

import { forgetPath } from '@/features/ui/uiSlice';
import { baseQuery } from '@/services/baseQuery';
import { brandKitApi } from '@/services/brandKit';

import type { LayoutModelPiece } from '@/features/layout/layoutModelSlice';
import type { Pattern, PatternsList } from '@/types/Pattern';

interface SavePatternData extends LayoutModelPiece {
  name: string;
}

async function invalidateColorUsageDetails(
  dispatch: (action: unknown) => void,
  queryFulfilled: Promise<unknown>,
) {
  try {
    await queryFulfilled;
    dispatch(brandKitApi.util.invalidateTags(['ColorUsageDetails']));
  } catch {
    // noop
  }
}

// Define a service using a base URL and expected endpoints
export const patternApi = createApi({
  reducerPath: 'patternsApi',
  baseQuery,
  tagTypes: ['Patterns'],
  endpoints: (builder) => ({
    getPatterns: builder.query<PatternsList, void>({
      query: () => `/canvas/api/v0/config/pattern`,
      providesTags: () => [{ type: 'Patterns', id: 'LIST' }],
    }),
    savePattern: builder.mutation<{ html: string }, SavePatternData>({
      query: (body) => ({
        url: '/canvas/api/v0/config/pattern',
        method: 'POST',
        body,
      }),
      invalidatesTags: () => [{ type: 'Patterns', id: 'LIST' }],
      onQueryStarted: (_arg, { dispatch, queryFulfilled }) =>
        invalidateColorUsageDetails(dispatch, queryFulfilled),
    }),
    deletePattern: builder.mutation<void, string>({
      query: (id) => ({
        url: `/canvas/api/v0/config/pattern/${id}`,
        method: 'DELETE',
      }),
      invalidatesTags: () => [{ type: 'Patterns', id: 'LIST' }],
      async onQueryStarted(id, { dispatch, queryFulfilled }) {
        try {
          await queryFulfilled;
          dispatch(brandKitApi.util.invalidateTags(['ColorUsageDetails']));
          // "Continue" on the Build home must not lead to it.
          dispatch(forgetPath(`/pattern/${id}`));
        } catch {
          // The mutation error is surfaced by its caller.
        }
      },
    }),
    updatePattern: builder.mutation<unknown, { id: string; name: string }>({
      query: ({ id, name }) => ({
        url: `/canvas/api/v0/config/pattern/${id}`,
        method: 'PATCH',
        body: { name },
      }),
      invalidatesTags: () => [{ type: 'Patterns', id: 'LIST' }],
      onQueryStarted: (_arg, { dispatch, queryFulfilled }) =>
        invalidateColorUsageDetails(dispatch, queryFulfilled),
    }),
    // Hides or shows a pattern in Edit mode's Library and "Start from a
    // pattern", or lets it follow its folder again (null): the Edit-mode kit.
    // It does not change the pattern itself, so every cached listing is
    // updated in place instead of fetched again, and restored if the server
    // rejects the change.
    // @see \Drupal\canvas\Entity\EditModeVisibilityInterface
    setPatternHiddenInEditMode: builder.mutation<
      Pattern,
      { id: string; hidden: boolean | null }
    >({
      query: ({ id, hidden }) => ({
        url: `/canvas/api/v0/config/pattern/${id}`,
        method: 'PATCH',
        body: { hiddenInEditMode: hidden },
      }),
      async onQueryStarted(
        { id, hidden },
        { dispatch, getState, queryFulfilled },
      ) {
        const patchResults = patternApi.util
          .selectCachedArgsForQuery(getState(), 'getPatterns')
          .map((args) =>
            dispatch(
              patternApi.util.updateQueryData('getPatterns', args, (draft) => {
                if (draft[id]) {
                  draft[id].hiddenInEditMode = hidden;
                }
              }),
            ),
          );
        try {
          await queryFulfilled;
        } catch {
          patchResults.forEach((patchResult) => patchResult.undo());
        }
      },
    }),
  }),
});

// Export hooks for usage in functional patterns, which are
// auto-generated based on the defined endpoints
export const {
  useGetPatternsQuery,
  useSavePatternMutation,
  useDeletePatternMutation,
  useUpdatePatternMutation,
  useSetPatternHiddenInEditModeMutation,
} = patternApi;
