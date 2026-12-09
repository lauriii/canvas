/**
 * Serializes the Redux layout into the chat's current_layout parameter.
 *
 * @see \Drupal\canvas_ai\Controller\CanvasBuilder::render()
 */

import { isEvaluatedComponentModel } from '@/features/layout/layoutModelSlice';

import type {
  ComponentModel,
  ComponentModels,
  ComponentNode,
  RegionNode,
  ResolvedValues,
} from '@/features/layout/layoutModelSlice';

interface CurrentLayoutComponent {
  name: string;
  uuid: ComponentNode['uuid'];
  props: ResolvedValues;
  // Props whose value comes from elsewhere, such as an entity field, which
  // the AI tools cannot write.
  readonly_props?: string[];
  // The media ID behind each media-backed prop, which the AI tools accept in
  // place of the resolved value.
  media_ids?: Record<string, number>;
  slots?: Record<string, { components: CurrentLayoutComponent[] }>;
}

interface CurrentLayout {
  regions: Record<
    string,
    { nodePathPrefix: number[]; components: CurrentLayoutComponent[] }
  >;
}

// @see \Drupal\canvas\PropSource\StaticPropSource
const STATIC_SOURCE_TYPE_PREFIX = 'static:';

// Lists the props that are not stored as a static value, and the media ID of
// each static prop that references a media item. Components without prop
// sources, such as blocks, get neither.
const describePropSources = (
  model: ComponentModel | undefined,
): Pick<CurrentLayoutComponent, 'readonly_props' | 'media_ids'> => {
  if (!model || !isEvaluatedComponentModel(model)) return {};
  const readonlyProps: string[] = [];
  const mediaIds: Record<string, number> = {};
  Object.entries(model.source).forEach(([propName, source]) => {
    if (!source.sourceType.startsWith(STATIC_SOURCE_TYPE_PREFIX)) {
      readonlyProps.push(propName);
      return;
    }
    if (
      'sourceTypeSettings' in source &&
      (source.sourceTypeSettings?.storage as { target_type?: string })
        ?.target_type === 'media'
    ) {
      // The source holds the reference, while `resolved` holds the evaluated
      // image object. Right after a client-side update, it is the bare ID.
      const { value } = source;
      const mediaId =
        typeof value === 'number'
          ? value
          : (value as { target_id?: unknown } | null | undefined)?.target_id;
      if (typeof mediaId === 'number') {
        mediaIds[propName] = mediaId;
      }
    }
  });
  return {
    ...(readonlyProps.length > 0 && { readonly_props: readonlyProps }),
    ...(Object.keys(mediaIds).length > 0 && { media_ids: mediaIds }),
  };
};

// Recursively describes each component by name, uuid and resolved prop values,
// nesting slot children under their slot id.
const processComponents = (
  components: ComponentNode[] | undefined,
  model: ComponentModels,
): CurrentLayoutComponent[] => {
  if (!components) return [];
  return components.map((component) => {
    const transformedComponent: CurrentLayoutComponent = {
      name: component.type.split('@')[0],
      uuid: component.uuid,
      props: model[component.uuid]?.resolved ?? {},
      ...describePropSources(model[component.uuid]),
    };
    // Handle slots if they exist
    if (component.slots && component.slots.length > 0) {
      transformedComponent.slots = Object.fromEntries(
        component.slots.map((slot) => [
          slot.id,
          { components: processComponents(slot.components, model) },
        ]),
      );
    }
    return transformedComponent;
  });
};

/**
 * Builds the current_layout request parameter from a layout tree and its model.
 *
 * @see \Drupal\canvas_ai\CanvasAiPageBuilderHelper::getComponentsByUuid()
 * @see \Drupal\canvas_ai\CanvasAiPageBuilderHelper::printLayoutForAgent()
 */
export const buildCurrentLayout = (
  layout: RegionNode[],
  model: ComponentModels,
): CurrentLayout => {
  const regions: CurrentLayout['regions'] = {};
  layout.forEach((region, regionIndex) => {
    regions[region.id] = {
      nodePathPrefix: [regionIndex],
      components: processComponents(region.components, model),
    };
  });
  return { regions };
};
