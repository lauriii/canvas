// Need to use the React-specific entry point to import createApi
import { createApi } from '@reduxjs/toolkit/query/react';

import { baseQuery } from '@/services/baseQuery';
import { brandKitApi } from '@/services/brandKit';

import type { LayoutModelPiece } from '@/features/layout/layoutModelSlice';
import type { PatternsList } from '@/types/Pattern';

// Whether a component ID, or a layout node's component type
// (`<component id>@<version>`), is a linked pattern: a pattern placed by
// reference, which renders the pattern's current tree.
// @see \Drupal\canvas\Plugin\Canvas\ComponentSource\PatternComponent
export const isLinkedPatternComponentType = (type?: string): boolean =>
  !!type?.startsWith('pattern.');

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
      onQueryStarted: (_arg, { dispatch, queryFulfilled }) =>
        invalidateColorUsageDetails(dispatch, queryFulfilled),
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
  }),
});

// Export hooks for usage in functional patterns, which are
// auto-generated based on the defined endpoints
export const {
  useGetPatternsQuery,
  useSavePatternMutation,
  useDeletePatternMutation,
  useUpdatePatternMutation,
} = patternApi;
