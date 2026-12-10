import type {
  BrandKitColor,
  CodeComponentSerialized,
} from '@/types/CodeComponent';
import type { PatternsList } from '@/types/Pattern';
import type { TransformConfig } from '@/utils/transforms';

export interface FieldData {
  [key: string]: FieldDataItem;
}

export interface DefaultValues {
  resolved: object;
  source: object;
}

export interface FieldDataItem {
  expression: string;
  sourceType: string;
  sourceTypeSettings?: {
    storage?: object;
    instance?: object;
    cardinality?: number;
  };
  jsonSchema?: {
    type: 'number' | 'integer' | 'string' | 'boolean' | 'array' | 'object';
    properties?: object;
    enum?: any[];
    format?: string;
    maxItems?: number;
  };
  default_values: DefaultValues;
  [x: string | number | symbol]: unknown;
}

interface BaseComponent {
  id: string;
  name: string;
  library: string;
  source: string;
  default_markup: string;
  css: string;
  js_header: string;
  js_footer: string;
  version: string;
  broken: boolean;
  // Whether site builders chose to hide it in Edit mode's Library (true) or to
  // show it (false). Null: it follows its folder, then its source's default.
  // The server always sends it; test fixtures may omit it.
  // @see \Drupal\canvas\Entity\EditModeVisibilityInterface
  hiddenInEditMode?: boolean | null;
  editModeVisibility?: EditModeVisibility;
  metadata?: { [key: string]: any };
}

/**
 * Whether a Library item is offered in Edit mode, and why.
 *
 * Resolved by the server from the item's own setting, then its folder's, then
 * its source's default. Folders and item settings change without the listing
 * being fetched again, so the UI resolves it again and only reads `default`
 * from here (see resolveEditModeVisibility()). Test fixtures may omit it,
 * meaning shown by default.
 *
 * @see \Drupal\canvas\Entity\EditModeVisibility
 */
export interface EditModeVisibility {
  hidden: boolean;
  from: 'item' | 'folder' | 'default';
  // "never": only makes sense in page templates, and is never offered in a
  // page's Library, whatever the item or its folder says.
  default: 'shown' | 'hidden' | 'never';
}

export type libraryTypes =
  | 'dynamic_components'
  | 'primary_components'
  | 'extension_components'
  | 'elements';

// For now, these are only Blocks. Later, it will be more.
export interface DynamicComponent extends BaseComponent {
  library: 'dynamic_components';
}

// JSComponent Interface
export interface JSComponent extends BaseComponent {
  library: 'primary_components';
  source: 'Code component';
  type?: CodeComponentSerialized['type'];
  hasFallbackImplementation?: boolean;
  transforms: any[];
}

export interface PropSourceComponent extends BaseComponent {
  library: 'elements' | 'extension_components';
  propSources: FieldData;
  metadata: {
    slots?: {
      [key: string]: {
        title: string;
        [key: string]: any;
      };
    };
    [key: string]: any;
  };
  transforms: TransformConfig;
}
// Union type for any component
export type CanvasComponent =
  DynamicComponent | JSComponent | PropSourceComponent;

// ComponentsList representing the API response
export interface ComponentsList {
  [key: string]: CanvasComponent;
}

export type Folder = {
  id: string;
  name: string;
  items: string[];
  weight?: number;
};

export interface Folders {
  [key: string]: Folder;
}

export type FolderInList = {
  id: string;
  name: string;
  weight?: number;
  // Whether the folder's items are hidden in Edit mode (true) or shown
  // (false), unless they have a setting of their own. Null: each follows its
  // source's default.
  // @see \Drupal\canvas\Entity\Folder::getHiddenInEditMode()
  hiddenInEditMode?: boolean | null;
  items:
    | ComponentsList
    | Record<string, CodeComponentSerialized>
    | PatternsList
    | Record<string, BrandKitColor>;
};

export type FoldersInList = FolderInList[];

export type FolderType = 'component' | 'pattern' | 'js_component' | 'color';

/**
 * Type predicate to check if a component is a PropSourceComponent.
 *
 * @param {CanvasComponent | undefined} component
 *   Component to test.
 *
 * @return boolean
 *   TRUE if the component is a PropSourceComponent (has propSources).
 */
export const isPropSourceComponent = (
  component: CanvasComponent | undefined,
): component is PropSourceComponent => {
  return component !== undefined && 'propSources' in component;
};

/**
 * Type predicate to check if a component has slot definitions.
 *
 * Slots can exist on any component that implements ComponentSourceWithSlotsInterface.
 *
 * @param {CanvasComponent | undefined} component
 *   Component to test.
 *
 * @return boolean
 *   TRUE if the component has slot definitions in its metadata.
 */
export const hasSlotDefinitions = (
  component: CanvasComponent | undefined,
): component is CanvasComponent & {
  metadata: { slots: Record<string, { title: string }> };
} => {
  return typeof component?.metadata?.slots === 'object';
};
