import type { LayoutModelPiece } from '@/features/layout/layoutModelSlice';
import type { CodeComponentPropSerialized } from '@/types/CodeComponent';

/**
 * A slot of a no-code component, mapped to an empty slot in the pattern's tree.
 */
export interface NoCodeComponentSlot {
  label: string;
  component_uuid: string;
  slot_name: string;
}

/**
 * The component definition of a pattern.
 *
 * Props use the code component prop format. They and the slots are meaningful
 * only when `synced` is true, which makes the pattern the no-code component
 * `no_code.<pattern ID>`. Syncing is one-way.
 *
 * @see docs/adr/0031-no-code-components-are-synced-patterns.md
 */
export interface PatternComponentDefinition {
  synced: boolean;
  props: Record<string, CodeComponentPropSerialized>;
  required: string[];
  slots: Record<string, NoCodeComponentSlot>;
}

/**
 * The prop and slot names that the published no-code component removed.
 *
 * Published pages still have values and content for them, so props and slots
 * cannot use them again.
 */
export interface RetiredNames {
  props: string[];
  slots: string[];
}

export interface Pattern extends Partial<PatternComponentDefinition> {
  retiredNames?: RetiredNames;
  layoutModel: LayoutModelPiece;
  name: string;
  id: string;
  default_markup: string;
  css: string;
  js_header: string;
  js_footer: string;
}

// Type for the API response, an object keyed by pattern ID
export interface PatternsList {
  [key: string]: Pattern;
}
