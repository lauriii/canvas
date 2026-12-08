// Need to use the React-specific entry point to import createApi
import { createApi } from '@reduxjs/toolkit/query/react';

import { baseQuery } from '@/services/baseQuery';
import { brandKitApi } from '@/services/brandKit';
import {
  componentAndLayoutApi,
  getPatternLayoutTagId,
} from '@/services/componentAndLayout';

import type {
  LayoutModelPiece,
  NoCodeComponentDefinition,
} from '@/features/layout/layoutModelSlice';
import type { Pattern, PatternsList } from '@/types/Pattern';

interface SavePatternData
  extends
    LayoutModelPiece,
    Partial<Pick<NoCodeComponentDefinition, 'props' | 'required'>> {
  name: string;
  /**
   * Saves the pattern as a no-code component.
   *
   * @see docs/adr/0031-no-code-components-are-synced-patterns.md
   */
  synced?: boolean;
}

/**
 * Whether a pattern may be deleted, and if a component in use may not, where
 * it is used.
 *
 * @see \Drupal\canvas\Controller\ApiUsageControllers::pattern()
 */
export interface PatternUsage {
  deletable: boolean;
  // Each entity that uses the component, such as { label: 'Home', type: 'page' }.
  usages?: Array<{ label: string; type: string }>;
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

/**
 * Fetches the component library again once a synced pattern is saved.
 *
 * Saving a synced pattern generates its no-code component, `no_code.<ID>`.
 */
async function invalidateComponents(
  dispatch: (action: unknown) => void,
  queryFulfilled: Promise<unknown>,
  moreTags: Parameters<
    typeof componentAndLayoutApi.util.invalidateTags
  >[0] = [],
) {
  try {
    await queryFulfilled;
    dispatch(
      componentAndLayoutApi.util.invalidateTags([
        { type: 'Components', id: 'LIST' },
        { type: 'Folders', id: 'LIST' },
        ...moreTags,
      ]),
    );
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
    // Whether a pattern may be deleted: a synced pattern cannot be while its
    // no-code component is in use.
    getPatternUsage: builder.query<PatternUsage, string>({
      query: (id) => `/canvas/api/v0/usage/pattern/${id}`,
      // Usage changes with every page edit, so ask again each time.
      keepUnusedDataFor: 0,
    }),
    savePattern: builder.mutation<Pattern, SavePatternData>({
      query: (body) => ({
        url: '/canvas/api/v0/config/pattern',
        method: 'POST',
        body,
      }),
      invalidatesTags: () => [{ type: 'Patterns', id: 'LIST' }],
      onQueryStarted: async (arg, { dispatch, queryFulfilled }) => {
        await Promise.all([
          invalidateColorUsageDetails(dispatch, queryFulfilled),
          arg.synced ? invalidateComponents(dispatch, queryFulfilled) : null,
        ]);
      },
    }),
    // Deleting a synced pattern also deletes its no-code component.
    deletePattern: builder.mutation<void, { id: string; synced?: boolean }>({
      query: ({ id }) => ({
        url: `/canvas/api/v0/config/pattern/${id}`,
        method: 'DELETE',
      }),
      invalidatesTags: () => [{ type: 'Patterns', id: 'LIST' }],
      onQueryStarted: async (arg, { dispatch, queryFulfilled }) => {
        await Promise.all([
          invalidateColorUsageDetails(dispatch, queryFulfilled),
          arg.synced ? invalidateComponents(dispatch, queryFulfilled) : null,
        ]);
      },
    }),
    // Renaming a synced pattern also renames its no-code component.
    updatePattern: builder.mutation<
      unknown,
      { id: string; name: string; synced?: boolean }
    >({
      query: ({ id, name }) => ({
        url: `/canvas/api/v0/config/pattern/${id}`,
        method: 'PATCH',
        body: { name },
      }),
      invalidatesTags: () => [{ type: 'Patterns', id: 'LIST' }],
      onQueryStarted: async (arg, { dispatch, queryFulfilled }) => {
        await Promise.all([
          invalidateColorUsageDetails(dispatch, queryFulfilled),
          arg.synced ? invalidateComponents(dispatch, queryFulfilled) : null,
        ]);
      },
    }),
    // Converts a pattern to a no-code component. This cannot be undone:
    // component instances depend on a synced pattern.
    convertPatternToComponent: builder.mutation<
      Pattern,
      { id: string; name: string }
    >({
      query: ({ id, name }) => ({
        url: `/canvas/api/v0/config/pattern/${id}`,
        method: 'PATCH',
        body: { synced: true, name },
      }),
      invalidatesTags: () => [{ type: 'Patterns', id: 'LIST' }],
      onQueryStarted: ({ id }, { dispatch, queryFulfilled }) =>
        invalidateComponents(dispatch, queryFulfilled, [
          // A pattern editor open on this pattern fetches its layout again to
          // switch to editing a component. @see PatternLayout
          { type: 'Layout', id: getPatternLayoutTagId(id) },
        ]),
    }),
  }),
});

// Export hooks for usage in functional patterns, which are
// auto-generated based on the defined endpoints
export const {
  useGetPatternsQuery,
  useGetPatternUsageQuery,
  useSavePatternMutation,
  useDeletePatternMutation,
  useUpdatePatternMutation,
  useConvertPatternToComponentMutation,
} = patternApi;
