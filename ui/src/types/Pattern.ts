import type { LayoutModelPiece } from '@/features/layout/layoutModelSlice';

export interface Pattern {
  layoutModel: LayoutModelPiece;
  name: string;
  id: string;
  // Whether site builders chose not to offer it in Edit mode's Library and
  // "Start from a pattern". The server always sends it; test fixtures may omit
  // it, meaning offered.
  // @see \Drupal\canvas\Entity\EditModeVisibilityInterface
  hiddenInEditMode?: boolean;
  default_markup: string;
  css: string;
  js_header: string;
  js_footer: string;
}

// Type for the API response, an object keyed by pattern ID
export interface PatternsList {
  [key: string]: Pattern;
}
