import { useMemo } from 'react';
import { createApi } from '@reduxjs/toolkit/query/react';

import { baseQuery } from '@/services/baseQuery';

import type { IconPack } from '@/types/Icons';

export const iconsApi = createApi({
  reducerPath: 'iconsApi',
  baseQuery,
  tagTypes: ['Icons'],
  endpoints: (builder) => ({
    // Every installed pack. Packs the site-wide `icons.allowed_packs`
    // allow-list leaves out are flagged `offered: false`.
    getIconPacks: builder.query<IconPack[], void>({
      query: () => 'canvas/api/v0/icons',
      providesTags: () => [{ type: 'Icons', id: 'LIST' }],
      transformResponse: (response: { packs: Record<string, IconPack> }) => {
        // Sort packs alphabetically by label.
        const packs = Object.values(response.packs);
        packs.sort((a, b) => a.label.localeCompare(b.label));
        return packs;
      },
    }),
  }),
});

export const { useGetIconPacksQuery } = iconsApi;

/**
 * Whether the icon picker offers the given pack to authors.
 *
 * A pack without the `offered` flag is offered.
 */
export const isOfferedPack = (pack: IconPack): boolean =>
  pack.offered !== false;

// The catalog only changes on deploy or CLI push, but a push can happen
// mid-session: refetch when the cached catalog is over a minute old.
const REFETCH_AFTER_SECONDS = 60;

/**
 * Returns the icon packs to resolve stored icon ids against.
 *
 * Server-side rendering resolves an icon id against every installed pack:
 * the `icons.allowed_packs` allow-list only limits what the picker offers.
 *
 * @see \Drupal\canvas\Icon\IconResolver::resolve()
 * @see \Drupal\canvas\Controller\ApiIconsController::list()
 */
export const useIconPacksForResolution = ({
  skip = false,
}: { skip?: boolean } = {}): IconPack[] | undefined =>
  useGetIconPacksQuery(undefined, {
    skip,
    refetchOnMountOrArgChange: REFETCH_AFTER_SECONDS,
  }).data;

/**
 * Returns the icon packs the picker offers to authors.
 *
 * These are the installed packs the `icons.allowed_packs` allow-list keeps.
 */
export const useOfferedIconPacks = ({ skip = false }: { skip?: boolean } = {}):
  IconPack[] | undefined => {
  const packs = useIconPacksForResolution({ skip });
  return useMemo(() => packs?.filter(isOfferedPack), [packs]);
};
