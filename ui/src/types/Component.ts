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
  // The preview is absent from disabled components: they are never added, so
  // the server builds no preview for them.
  default_markup?: string;
  css?: string;
  js_header?: string;
  js_footer?: string;
  version: string;
  broken: boolean;
  metadata?: { [key: string]: any };
  // Set by the client only, for components whose existing instances may be
  // edited, but that the current user may not add: disabled components, and
  // components a module restricts. Absent means the component may be added.
  // @see \Drupal\canvas\Controller\ApiUiDisabledComponentsController
  disabled?: boolean;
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

/**
 * Checks whether new instances of a component type may not be added.
 *
 * @param {ComponentsList | undefined} components
 *   The components the editor knows.
 * @param {string} type
 *   A component ID, optionally followed by `@<version>`.
 *
 * @return boolean
 *   TRUE if the component is disabled, or unknown to the editor.
 */
export const isUnavailableComponentType = (
  components: ComponentsList | undefined,
  type: string,
): boolean => {
  const [componentId] = type.split('@');
  const component = components?.[componentId];
  return !component || component.disabled === true;
};
