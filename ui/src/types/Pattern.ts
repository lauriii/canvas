import type { LayoutModelPiece } from '@/features/layout/layoutModelSlice';
import type { EditModeVisibility } from '@/types/Component';

export interface Pattern {
  layoutModel: LayoutModelPiece;
  name: string;
  id: string;
  // Whether site builders chose to hide it in Edit mode's Library and "Start
  // from a pattern" (true) or to show it (false). Null: it follows its folder.
  // The server always sends it; test fixtures may omit it.
  // @see \Drupal\canvas\Entity\EditModeVisibilityInterface
  hiddenInEditMode?: boolean | null;
  editModeVisibility?: EditModeVisibility;
  default_markup: string;
  css: string;
  js_header: string;
  js_footer: string;
}

// Type for the API response, an object keyed by pattern ID
export interface PatternsList {
  [key: string]: Pattern;
}
