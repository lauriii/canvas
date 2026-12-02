import { createApi } from '@reduxjs/toolkit/query/react';

import { baseQuery } from '@/services/baseQuery';

import type { StyleLibrary, StylesResponse, StyleUsage } from '@/types/Styles';

/**
 * Lists the component styles this site offers. The editor fetches it once,
 * with the draft brand kit applied, and builds every Style tab from it.
 *
 * @see \Drupal\canvas\Controller\ApiStylesController
 */
export const stylesApi = createApi({
  reducerPath: 'stylesApi',
  baseQuery,
  tagTypes: ['Styles', 'StyleLibraries'],
  endpoints: (builder) => ({
    getStyles: builder.query<StylesResponse, void>({
      query: () => 'canvas/api/v0/styles?preview=1',
      providesTags: () => [{ type: 'Styles', id: 'LIST' }],
    }),
    /** Every style and option, before the brand kit: for the brand kit UI. */
    getUnbrandedStyles: builder.query<StylesResponse, void>({
      query: () => 'canvas/api/v0/styles?unbranded=1',
      providesTags: () => [{ type: 'Styles', id: 'UNBRANDED' }],
    }),
    /** Site style libraries: styles defined in the brand kit or the CLI. */
    getStyleLibraries: builder.query<Record<string, StyleLibrary>, void>({
      query: () => 'canvas/api/v0/config/style_library',
      providesTags: () => ['StyleLibraries'],
    }),
    /** Creates or replaces a library. Libraries are published on save. */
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
} = stylesApi;
