import { createApi } from '@reduxjs/toolkit/query/react';

import { baseQueryWithAutoSaves } from '@/services/baseQuery';
import { handleAutoSavesHashUpdate } from '@/utils/autoSaves';

import type { AutoSavesHash } from '@/types/AutoSaves';
import type { StyleLibrary, StylesResponse, StyleUsage } from '@/types/Styles';

/**
 * Lists the component styles this site offers. The editor fetches it once,
 * with the draft brand kit applied, and builds every Style tab from it.
 *
 * @see \Drupal\canvas\Controller\ApiStylesController
 */
export const stylesApi = createApi({
  reducerPath: 'stylesApi',
  baseQuery: baseQueryWithAutoSaves,
  tagTypes: ['Styles', 'StyleLibraries', 'StyleLibraryAutoSave'],
  endpoints: (builder) => ({
    getStyles: builder.query<StylesResponse, void>({
      query: () => 'canvas/api/v0/styles?preview=1',
      providesTags: () => [{ type: 'Styles', id: 'LIST' }],
    }),
    /** Every style and option, before the brand kit: for the brand kit UI. */
    getUnbrandedStyles: builder.query<StylesResponse, void>({
      // With drafts: the brand kit lists styles it has not published yet.
      query: () => 'canvas/api/v0/styles?unbranded=1&preview=1',
      providesTags: () => [{ type: 'Styles', id: 'UNBRANDED' }],
    }),
    /** Site style libraries: styles defined in the brand kit or the CLI. */
    getStyleLibraries: builder.query<Record<string, StyleLibrary>, void>({
      query: () => 'canvas/api/v0/config/style_library',
      providesTags: () => ['StyleLibraries'],
    }),
    /** A library's draft, or null data when it has none. */
    getStyleLibraryAutoSave: builder.query<
      { data: StyleLibrary | null; autoSaves: AutoSavesHash },
      string
    >({
      query: (id) => `canvas/api/v0/config/auto-save/style_library/${id}`,
      providesTags: (result, error, id) => [
        { type: 'StyleLibraryAutoSave', id },
      ],
      async onQueryStarted(id, { dispatch, queryFulfilled }) {
        try {
          const { data, meta } = await queryFulfilled;
          handleAutoSavesHashUpdate(dispatch, data.autoSaves, meta);
        } catch {
          // The query's error state reports it.
        }
      },
    }),
    /**
     * Saves a library draft: previews show it, Review changes publishes it
     * with the global CSS.
     */
    updateStyleLibraryAutoSave: builder.mutation<
      void,
      { id: string; data: Partial<StyleLibrary> }
    >({
      query: ({ id, data }) => ({
        url: `canvas/api/v0/config/auto-save/style_library/${id}`,
        method: 'PATCH',
        body: { data },
      }),
      invalidatesTags: (result, error, { id }) => [
        { type: 'StyleLibraryAutoSave', id },
        { type: 'Styles', id: 'LIST' },
        { type: 'Styles', id: 'UNBRANDED' },
      ],
    }),
    /**
     * Creates or replaces a published library. The brand kit only creates its
     * empty library this way; its styles go through drafts.
     */
    saveStyleLibrary: builder.mutation<
      StyleLibrary,
      { library: StyleLibrary; isNew: boolean }
    >({
      query: ({ library, isNew }) => ({
        url: isNew
          ? 'canvas/api/v0/config/style_library'
          : `canvas/api/v0/config/style_library/${library.id}`,
        method: isNew ? 'POST' : 'PATCH',
        body: library,
      }),
      invalidatesTags: [
        'StyleLibraries',
        { type: 'Styles', id: 'LIST' },
        { type: 'Styles', id: 'UNBRANDED' },
      ],
    }),
    /** Instances per style option, for the brand kit UI. */
    getStyleUsage: builder.query<StyleUsage, void>({
      query: () => 'canvas/api/v0/styles/usage',
      keepUnusedDataFor: 0,
    }),
  }),
});

export const {
  useGetStylesQuery,
  useGetUnbrandedStylesQuery,
  useGetStyleUsageQuery,
  useGetStyleLibrariesQuery,
  useSaveStyleLibraryMutation,
  useGetStyleLibraryAutoSaveQuery,
  useUpdateStyleLibraryAutoSaveMutation,
} = stylesApi;
