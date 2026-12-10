import type { AssetLibraryFont } from '@/types/CodeComponent';

export const BRAND_KIT_ID = 'global';

export const BRAND_KIT_ACCEPTED_FILE_TYPES = [
  'woff2',
  'woff',
  'ttf',
  'otf',
] as const satisfies AssetLibraryFont['format'][];

// The query parameter of a link to Brand kit that points at a color, e.g.
// from Search Build: its row scrolls into view and lights up.
export const COLOR_PARAM = 'color';
