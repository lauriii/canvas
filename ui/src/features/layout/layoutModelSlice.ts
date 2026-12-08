// cspell:ignore uuidv
import { v4 as uuidv4, validate as uuidValidate } from 'uuid';
import { createSelector, createSlice } from '@reduxjs/toolkit';

import {
  applyGridUpdate,
  clearStrayPlacements,
  resetGridBreakpoint,
} from '@/features/grid/gridLayout';
import {
  DEFAULT_REGION,
  selectEditorFrameContext,
} from '@/features/ui/uiSlice';
import { previewApi } from '@/services/preview';
import { hasSlotDefinitions, isPropSourceComponent } from '@/types/Component';
import {
  getCanvasSettings,
  setCanvasDrupalSetting,
} from '@/utils/drupal-globals';

import { isEmptySlotMarkerNode } from './exposedSlots';
import {
  findComponentByUuid,
  findNodePathByUuid,
  insertNodeAtPath,
  moveNodeToPath,
  recurseNodes,
  removeComponentByUuid,
  replaceUUIDsAndUpdateModel,
} from './layoutUtils';

import type { PayloadAction } from '@reduxjs/toolkit';
import type { StateWithHistory } from 'redux-undo';
import type { AppThunk } from '@/app/store';
import type { GridSettings, GridUpdate } from '@/features/grid/gridLayout';
import type { Placement } from '@/features/grid/gridPlacement';
import type { CodeComponentPropSerialized } from '@/types/CodeComponent';
import type {
  CanvasComponent,
  ComponentsList,
  FieldDataItem,
  PropSourceComponent,
} from '@/types/Component';
import type { InputUIData } from '@/types/Form';
import type { UUID } from '@/types/UUID';

const canvasSettings = getCanvasSettings();

export enum NodeType {
  Region = 'region',
  Component = 'component',
  Slot = 'slot',
}

export interface RegionNode {
  name: string;
  id: string;
  nodeType: NodeType.Region;
  components: ComponentNode[];
}

export interface ComponentNode {
  nodeType: NodeType.Component;
  uuid: UUID;
  type: string;
  slots: SlotNode[];
  // Only on direct children of a grid: the grid area per breakpoint id.
  // @see \Drupal\canvas\Grid\GridPlacement
  placement?: Placement;
}

export interface SlotNode {
  nodeType: NodeType.Slot;
  id: string;
  name: string;
  components: ComponentNode[];
}

export type LayoutNode = RegionNode | ComponentNode | SlotNode;
export type LayoutChildNode = ComponentNode | SlotNode;

export interface RootLayoutModel {
  layout: Array<RegionNode>;
  model: ComponentModels;
}

export interface LayoutModelPiece {
  layout: ComponentNode[];
  model: ComponentModels;
}

export type ComponentModels = Record<
  string,
  ComponentModel | EvaluatedComponentModel
>;

/**
 * A content template's exposed slot definition, keyed by slot field name.
 */
export interface ExposedSlotDefinition {
  label: string;
  slotName: string;
  componentUuid: UUID;
}

/**
 * An exposed slot's template default content, supplied by the server as data.
 *
 * The client copies it (fresh UUIDs) when the slot is overridden. NULL when the
 * slot has no default content.
 */
export interface SlotDefaultContent {
  layout: ComponentNode[];
  model: ComponentModels;
}

/**
 * Per-entity override state for one exposed slot, in per-content editing.
 */
export interface SlotOverrideState {
  /** The entity has its own content for this slot (vs. inheriting the default). */
  overridden: boolean;
  /** The override is deliberately empty (renders nothing). */
  empty: boolean;
}

/**
 * The identity of the content template a per-content entity follows.
 */
export interface PerContentTemplateInfo {
  entityType: string;
  bundle: string;
  viewMode: string;
}

/**
 * The props and slots of the synced pattern open in the pattern editor.
 *
 * Props use the code component format; `required` lists prop names. Slots are
 * keyed by slot name and target an empty slot in the pattern's tree, in the
 * same shape as a content template's exposed slots.
 *
 * @see docs/adr/0031-no-code-components-are-synced-patterns.md
 * @see \Drupal\canvas\Entity\Pattern::getComponentDefinitionForClient()
 */
export interface NoCodeComponentDefinition {
  props: Record<string, CodeComponentPropSerialized>;
  required: string[];
  slots: Record<string, ExposedSlotDefinition>;
}

export interface LayoutModelSliceState extends RootLayoutModel {
  updatePreview: boolean;
  isInitialized?: boolean;
  translations?: Record<string, any>;
  // Per-content editing (templated entity with exposed slots): the template's
  // exposed slot definitions and each slot's override state. Set only via
  // setInitialLayoutModel (non-undoable metadata, like translations).
  exposedSlots?: Record<string, ExposedSlotDefinition>;
  slotOverrides?: Record<string, SlotOverrideState>;
  // Content template editor: each exposed slot's override state on the
  // preview entity. Unlike slotOverrides, this does not enable per-content
  // mode.
  previewSlotOverrides?: Record<string, SlotOverrideState>;
  slotDefaults?: Record<string, SlotDefaultContent | null>;
  contentTemplate?: PerContentTemplateInfo;
  // Per-content editing: the URL of the entity's own edit form.
  editFormUrl?: string | null;
  emptySlotMarkerType?: string;
  perContentMode?: boolean;
  // Pattern editor: the props and slots of a synced pattern. Absent for
  // unsynced patterns and other editor contexts. Set initially via
  // setInitialLayoutModel, then changed by undoable actions so it is saved and
  // undone with the tree.
  noCodeComponent?: NoCodeComponentDefinition;
}

export const initialState: LayoutModelSliceState = {
  layout: [],
  model: {},
  updatePreview: false,
  isInitialized: false,
  translations: {},
};

// This wrapper is necessary because when using slices with redux-undo,
// you reference state.[sliceName].present.
export interface StateWithHistoryWrapper {
  layoutModel: StateWithHistory<LayoutModelSliceState>;
}

type MoveNodePayload = {
  uuid: string | undefined;
  to: number[] | undefined;
  // Places the moved component on the grid it lands in, in the same step.
  grid?: GridUpdate;
};

type ShiftNodePayload = {
  uuid: string | undefined;
  direction: 'up' | 'down';
};

type DuplicateNodePayload = {
  uuid: string;
};

type InsertMultipleNodesPayload = {
  to: number[] | undefined;
  layoutModel: LayoutModelPiece;
  /**
   * Pass an optional UUID that will be assigned to the last, top level node being inserted. Allows you to define the UUID
   * so that you can then do something with the newly inserted node using that UUID.
   */
  useUUID?: string;
  // Places the inserted component on the grid it lands in, in the same step.
  grid?: GridUpdate;
};

type AddNewNodePayload = {
  to: number[];
  component: CanvasComponent;
  withValues?: Record<string, any>;
  /**
   * Pass an optional UUID that will be assigned to the new component. Allows you to define the UUID
   * so that you can then do something with the newly inserted node using that UUID.
   */
  predefinedUUID?: string;
  // Places the new component on the grid it lands in, in the same step.
  grid?: GridUpdate;
};

type AddNewPatternPayload = {
  to: number[] | undefined;
  layoutModel: LayoutModelPiece;
};

type SortNodePayload = {
  uuid: string | undefined;
  to: number | undefined;
};

type AddExposedSlotPayload = {
  fieldName: string;
  label: string;
  slotName: string;
  componentUuid: UUID;
};

type UpdateExposedSlotLabelPayload = {
  fieldName: string;
  label: string;
};

type DeleteComponentAndExposedSlotsPayload = {
  uuid: string;
  fieldNames: string[];
};

type AnyValue = string | boolean | [] | number | {} | null;

// @see \Drupal\canvas\PropSource\PropSource::parse()
export interface BasePropSource {
  sourceType: string;
  value?: any;
}
// @see \Drupal\canvas\PropSource\DynamicPropSource
export interface DynamicPropSource extends BasePropSource {
  expression: string;
}

// @see \Drupal\canvas\PropSource\StaticPropSource
export interface StaticPropSource extends BasePropSource {
  expression: string;
  // This can be omitted if it duplicates the resolved value. There are some
  // scenarios where the resolved value will differ from the source value, e.g.
  // a media reference - in that case the source value will be the target ID,
  // whilst the resolved value will be the image URI or similar.
  value?: AnyValue;
  sourceTypeSettings: Record<string, AnyValue>;
}

// @see \Drupal\canvas\PropSource\AdaptedPropSource
export interface AdaptedPropSource extends BasePropSource {
  adapterInputs: Record<string, PropSource>;
}

// @see \Drupal\canvas\PropSource\ComponentPropSource
export interface ComponentPropSource extends BasePropSource {
  sourceType: 'component-prop';
  prop: string;
}

export type PropSource =
  | AdaptedPropSource
  | StaticPropSource
  | DynamicPropSource
  | ComponentPropSource;

export type ResolvedValues = Record<string, AnyValue>;

export interface ComponentModel {
  // The (resolved) explicit component inputs that are used to:
  // - render previews
  // - perform client-side preview updates (for ComponentSources that support this — impossible if server-rendered)
  // - populate forms (unless EvaluatedComponentModel is used)
  // TRICKY: any ComponentSource that wants to support client-side preview updates MUST ensure that `resolved` contains
  // values that are considered valid by the component's logic; otherwise rendering will fail. IOW: they must meet the
  // specified types/schema.
  // @see \Drupal\canvas\ComponentSource\ComponentSourceBase::getExplicitInputDefinitions()
  // TRICKY: conversely, this means that any ComponentSource that does not support client-side rendering is free to use
  // whichever structure it likes, as long as its ::inputToClientModel() and ::clientModelToInput() methods are each
  // others' inverses. This is why for example the `block` ComponentSource opted to transform the stored (server-side)
  // explicit inputs to the form structure for its client-side `resolved` values.
  // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\BlockComponent
  // @see docs/components.md#3.2.1
  // @todo Make this less confusing in https://www.drupal.org/project/canvas/issues/3521041
  resolved: ResolvedValues;
}

export type Sources = Record<string, PropSource>;

/**
 * The source and resolved value of a prop set to its default static value.
 */
export const getDefaultPropModel = (
  prop: FieldDataItem,
): { source: StaticPropSource; resolved: AnyValue } => ({
  // These will be needed when we support client-side preview updates.
  resolved: prop.default_values?.resolved || [],
  // These are the values the server needs.
  // @todo Reduce the verbosity of this in https://drupal.org/i/3463996
  //   and https://drupal.org/i/3528043 to send less data.
  source: {
    expression: prop.expression,
    sourceType: prop.sourceType,
    value: prop.default_values?.source || [],
    sourceTypeSettings: (prop.sourceTypeSettings ||
      undefined) as StaticPropSource['sourceTypeSettings'],
  },
});

export const isComponentPropSource = (
  source: PropSource | undefined,
): source is ComponentPropSource => source?.sourceType === 'component-prop';

/**
 * Updates the inputs linked to a no-code component's props that changed.
 *
 * An input linked to a renamed prop is linked to its new name. An input linked
 * to a removed prop is unlinked and gets its default static value back.
 *
 * @param renamed
 *   The new machine names of renamed props, keyed by their old machine names.
 * @param removed
 *   The machine names of removed props.
 *
 * @returns The changed models, keyed by component instance UUID.
 */
export const relinkComponentPropSources = (
  layout: RegionNode[],
  model: ComponentModels,
  components: ComponentsList | undefined,
  renamed: Record<string, string>,
  removed: string[],
): Record<string, EvaluatedComponentModel> => {
  const changed: Record<string, EvaluatedComponentModel> = {};
  Object.entries(model).forEach(([uuid, componentModel]) => {
    if (!isEvaluatedComponentModel(componentModel)) {
      return;
    }
    Object.entries(componentModel.source).forEach(([propName, source]) => {
      if (!isComponentPropSource(source)) {
        return;
      }
      const linkedProp = source.prop;
      const isRenamed = Object.hasOwn(renamed, linkedProp);
      if (!isRenamed && !removed.includes(linkedProp)) {
        return;
      }
      const next = (changed[uuid] ??= {
        source: { ...componentModel.source },
        resolved: { ...componentModel.resolved },
      });
      if (isRenamed) {
        next.source[propName] = { ...source, prop: renamed[linkedProp] };
        return;
      }
      const type = findComponentByUuid(layout, uuid)?.type ?? '';
      const component = components?.[type.split('@')[0]];
      const propSource = isPropSourceComponent(component)
        ? component.propSources[propName]
        : undefined;
      if (propSource) {
        const { source: defaultSource, resolved } =
          getDefaultPropModel(propSource);
        next.source[propName] = defaultSource;
        next.resolved[propName] = resolved;
      } else {
        delete next.source[propName];
        delete next.resolved[propName];
      }
    });
  });
  return changed;
};

/**
 * Gets the no-code component props that inputs are linked to.
 *
 * @returns The machine names of the linked props, each once.
 */
export const getLinkedComponentProps = (model: ComponentModels): string[] => [
  ...new Set(
    Object.values(model).flatMap((componentModel) =>
      isEvaluatedComponentModel(componentModel)
        ? Object.values(componentModel.source)
            .filter(isComponentPropSource)
            .map((source) => source.prop)
        : [],
    ),
  ),
];

/**
 * Unlinks every input linked to a no-code component's props.
 *
 * Links only work inside the component that owns the props, so a subtree that
 * leaves it, as a pattern or a paste, gets each input's default static value.
 *
 * @param nodes
 *   The subtree.
 * @param model
 *   The models of the subtree.
 *
 * @returns The models, with the linked inputs unlinked.
 */
export const unlinkComponentPropSources = (
  nodes: ComponentNode[],
  model: ComponentModels,
  components: ComponentsList | undefined,
): ComponentModels => ({
  ...model,
  ...relinkComponentPropSources(
    [
      {
        nodeType: NodeType.Region,
        id: DEFAULT_REGION,
        name: DEFAULT_REGION,
        components: nodes,
      },
    ],
    model,
    components,
    {},
    getLinkedComponentProps(model),
  ),
});

export interface EvaluatedComponentModel extends ComponentModel {
  // The (source) explicit component inputs that are used to:
  // - populate the component instance form
  // - store the explicit inputs
  // Note: The server evaluates `source` into `resolved`.
  // (PropSources are used by ComponentSources without an explicit input UX, but only a schema — such as SDCs. The
  // schema is mapped to PropSources that are able to meet the schema expectations, and to resolve the values stored in
  // those PropSources, evaluation is needed.)
  // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase
  // @see docs/components.md#3.1.1
  // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\SingleDirectoryComponent
  // @see docs/components.md#3.3.1
  // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent
  source: Sources;
}

export const isEvaluatedComponentModel = (
  model: ComponentModel,
): model is EvaluatedComponentModel => {
  return 'source' in model;
};

export const syncPropSourcesToResolvedValues = (
  sources: Sources,
  component: CanvasComponent,
  resolvedValues: ResolvedValues,
): Sources => {
  if (!isPropSourceComponent(component)) {
    return sources;
  }
  const fieldData = component.propSources;

  // We need to include a source entry for any props with a resolved value.
  // We don't store a source entry for empty values, so once the value is no
  // longer empty we need to populate the source data for it from the
  // prop source defaults for this component.
  const missingProps = Object.keys(fieldData).filter(
    (key) => !(key in sources) && Object.keys(resolvedValues).includes(key),
  );

  // Likewise, if a resolved value is now empty, we need to remove it from
  // the source data so it is not evaluated server side.
  const emptyProps = Object.keys(fieldData).filter(
    (key) => !Object.keys(resolvedValues).includes(key) && key in sources,
  );

  return missingProps.reduce(
    (carry: Sources, propName: string) => ({
      ...carry,
      // Add in the missing source.
      [propName]: fieldData[propName],
    }),
    Object.entries(sources).reduce((carry: Sources, [propName, source]) => {
      if (emptyProps.includes(propName)) {
        // Ignore this source as the value is now empty.
        return carry;
      }
      return {
        ...carry,
        [propName]: {
          ...source,
          // Set the value from resolved values. This might duplicate the value
          // in the resolved key for components where the source and resolved
          // values are the same, however this method is generally called before
          // a patchComponent request to Drupal which will remove values from
          // the source key if it duplicates the resolved value. So for a simple
          // component with e.g. a string property, we would have duplication
          // here but this would be removed from the model returned from Drupal
          // during patchComponent and hence the model stored in the redux store
          // after this request. For a component with an expression such as an
          // image component - at this point both resolved and source may be a
          // media entity ID. When patchComponent is called in that instance,
          // Drupal will retain the media entity ID in the source value, but
          // return the evaluated expression for the resolved values - e.g. this
          // might be the src, alt, height and width for the media entity.
          value: resolvedValues[propName],
        },
      };
    }, {}),
  );
};

// --- Per-content editing: exposed-slot override helpers -------------------
//
// No-ops outside per-content mode.

/**
 * Copies the slot's template default (fresh UUIDs, models included) and marks
 * the slot overridden, in one reducer.
 */
function forkSlotToOverride(
  state: LayoutModelSliceState,
  region: RegionNode,
  fieldName: string,
): void {
  const defaultContent = state.slotDefaults?.[fieldName];
  const forked: ComponentNode[] = [];
  if (defaultContent) {
    for (const child of defaultContent.layout) {
      const { updatedNode, updatedModel } = replaceUUIDsAndUpdateModel(
        child,
        defaultContent.model,
      );
      Object.assign(state.model, updatedModel);
      forked.push(updatedNode);
    }
  }
  region.components = forked;
  if (!state.slotOverrides) {
    state.slotOverrides = {};
  }
  state.slotOverrides[fieldName] = { overridden: true, empty: false };
}

/**
 * Fork the exposed slot at a destination path, if it is not yet overridden.
 * Invoked by insert/move reducers so dropping into a still-defaulted exposed
 * slot materializes the override before the new content lands.
 */
function ensureOverriddenForPath(
  state: LayoutModelSliceState,
  path: number[] | undefined,
): void {
  if (!state.perContentMode || !Array.isArray(path) || path.length < 1) {
    return;
  }
  const region = state.layout[path[0]];
  if (!region || !state.exposedSlots?.[region.id]) {
    return;
  }
  const fieldName = region.id;
  if (state.slotOverrides?.[fieldName]?.overridden) {
    return;
  }
  forkSlotToOverride(state, region, fieldName);
}

/**
 * After a mutation, an overridden slot without content holds exactly one
 * empty slot marker; one with content holds none.
 */
function syncOverriddenSlotEmptiness(state: LayoutModelSliceState): void {
  // The server emits the marker type with every per-content layout.
  const markerType = state.emptySlotMarkerType;
  if (
    !state.perContentMode ||
    !state.exposedSlots ||
    !state.slotOverrides ||
    !markerType
  ) {
    return;
  }
  for (const fieldName of Object.keys(state.exposedSlots)) {
    const override = state.slotOverrides[fieldName];
    if (!override?.overridden) {
      continue;
    }
    const slot = state.layout.find((region) => region.id === fieldName);
    if (!slot) {
      continue;
    }
    const markers = slot.components.filter((c) => isEmptySlotMarkerNode(c));
    const real = slot.components.filter((c) => !isEmptySlotMarkerNode(c));
    if (real.length > 0) {
      // Real content present: drop any stray markers.
      if (markers.length > 0) {
        for (const marker of markers) {
          delete state.model[marker.uuid];
        }
        slot.components = real;
      }
      override.empty = false;
      continue;
    }
    // Overridden but empty: ensure exactly one marker as the sole content.
    const alreadyJustMarker =
      slot.components.length === 1 && markers.length === 1;
    if (!alreadyJustMarker) {
      for (const marker of markers) {
        delete state.model[marker.uuid];
      }
      const markerUuid = uuidv4();
      slot.components = [
        {
          nodeType: NodeType.Component,
          uuid: markerUuid,
          type: markerType,
          slots: [],
        },
      ];
      state.model[markerUuid] = { resolved: {} };
    }
    override.empty = true;
  }
}

/**
 * Removes the slots of a no-code component hosted by any of the given
 * components, which are about to be or have been removed from the tree.
 *
 * When the components are replaced, a slot moves to the replacement's slot of
 * the same name, if it has one. Creating a component from a selection that
 * holds component slots gives the new component slots with those names.
 */
function pruneNoCodeComponentSlots(
  state: LayoutModelSliceState,
  removedUuids: string[],
  replacement?: ComponentNode,
): void {
  const slots = state.noCodeComponent?.slots;
  if (!slots) {
    return;
  }
  for (const [name, slot] of Object.entries(slots)) {
    if (!removedUuids.includes(slot.componentUuid)) {
      continue;
    }
    if (
      replacement?.slots.some(
        (replacementSlot) => replacementSlot.name === name,
      )
    ) {
      slots[name] = {
        ...slot,
        componentUuid: replacement.uuid,
        slotName: name,
      };
    } else {
      delete slots[name];
    }
  }
}

export const layoutModelSlice = createSlice({
  name: 'layoutModel',
  initialState,
  reducers: (create) => ({
    setUpdatePreview: create.reducer(
      (state, action: PayloadAction<boolean>) => ({
        ...state,
        updatePreview: action.payload,
      }),
    ),
    deleteNode: create.reducer((state, action: PayloadAction<string>) => {
      const deletedComponent = findComponentByUuid(
        state.layout,
        action.payload,
      );

      const removableModelsUuids = [action.payload];
      if (deletedComponent) {
        recurseNodes(deletedComponent, (node: ComponentNode) => {
          removableModelsUuids.push(node.uuid);
        });
      }
      for (const uuid of removableModelsUuids) {
        if (state.model[uuid]) delete state.model[uuid];
      }

      state.layout = removeComponentByUuid(state.layout, action.payload);
      // Per-content editing: emptying an overridden slot keeps it overridden but
      // empty (represented by the marker), not reverted.
      syncOverriddenSlotEmptiness(state);
      // Pattern editor: a deleted component takes its component slots along.
      pruneNoCodeComponentSlots(state, removableModelsUuids);
      // Flag a preview update.
      state.updatePreview = true;
    }),
    // Replaces a component and its descendants with a new instance, which
    // keeps the component's UUID, position, and grid placement.
    replaceNode: create.reducer(
      (state, action: PayloadAction<LayoutModelPiece>) => {
        const [replacement] = action.payload.layout;
        const node = replacement
          ? findComponentByUuid(state.layout, replacement.uuid)
          : null;
        if (!replacement || !node) {
          console.error('Cannot replace a component that is not in the tree.');
          return;
        }
        const replacedUuids = [node.uuid];
        recurseNodes(node, (child: ComponentNode) => {
          replacedUuids.push(child.uuid);
          delete state.model[child.uuid];
        });
        node.type = replacement.type;
        node.slots = replacement.slots;
        Object.assign(state.model, action.payload.model);
        // Pattern editor: component slots in the replaced tree move to the
        // replacement or go away with the tree.
        pruneNoCodeComponentSlots(state, replacedUuids, replacement);
        // Flag a preview update.
        state.updatePreview = true;
      },
    ),
    duplicateNode: create.reducer(
      (state, action: PayloadAction<DuplicateNodePayload>) => {
        const { uuid } = action.payload;
        const nodeToDuplicate = findComponentByUuid(state.layout, uuid);

        if (!nodeToDuplicate) {
          console.error(`Cannot duplicate ${uuid}. Check the uuid is valid.`);
          return;
        }

        if (nodeToDuplicate.nodeType !== 'component') {
          console.error(
            `Cannot duplicate Slots or Regions. Check the uuid ${uuid} is a valid Component.`,
          );
          return;
        }

        const { updatedNode, updatedModel } = replaceUUIDsAndUpdateModel(
          nodeToDuplicate,
          state.model,
        );

        // Add the updated model to the state
        state.model = { ...state.model, ...updatedModel };

        const nodePath = findNodePathByUuid(state.layout, uuid);
        if (nodePath === null) {
          console.error(
            `Cannot find ${uuid} in layout. Check the uuid is valid.`,
          );
          return;
        }
        nodePath[nodePath.length - 1]++;
        const rootIndex = nodePath.shift();
        if (rootIndex === undefined) {
          throw new Error(
            'Path should be at least two items long, starting from the root region',
          );
        }
        const root = state.layout[rootIndex];
        const newState = state.layout;
        newState[rootIndex] = insertNodeAtPath(
          root,
          nodePath,
          updatedNode,
        ) as RegionNode;
        state.layout = newState;
        // Flag a preview update.
        state.updatePreview = true;
      },
    ),
    moveNode: create.reducer(
      (state, action: PayloadAction<MoveNodePayload>) => {
        const { uuid, to, grid } = action.payload;
        if (!uuid || !Array.isArray(to)) {
          console.error(
            `Cannot move ${uuid} to position ${to}. Check both uuid and to are defined/valid.`,
          );
          return;
        }

        // Per-content editing: fork the destination exposed slot's default
        // before content lands in it (no-op if already overridden).
        ensureOverriddenForPath(state, [...to]);
        // Create a mutable copy of the path array since action payloads are frozen.
        state.layout = moveNodeToPath(state.layout, uuid, [...to]);
        if (grid) {
          applyGridUpdate(state.layout, grid);
        }
        clearStrayPlacements(state.layout);
        // Per-content editing: a move can empty the source exposed slot.
        syncOverriddenSlotEmptiness(state);
        // Flag a preview update.
        state.updatePreview = true;
      },
    ),
    insertNodes: create.reducer(
      (state, action: PayloadAction<InsertMultipleNodesPayload>) => {
        const { layoutModel, to, useUUID, grid } = action.payload;

        if (!Array.isArray(to)) {
          console.error(
            `Cannot insert nodes. Invalid parameters: newNodes: ${layoutModel}, to: ${to}.`,
          );
          return;
        }

        // Per-content editing: fork the destination exposed slot's default
        // before inserting (no-op if already overridden). Must run before the
        // layout/model snapshots below so the forked copy is carried through.
        ensureOverriddenForPath(state, [...to]);

        let updatedModel: ComponentModels = { ...state.model };
        const newLayout: Array<RegionNode> = JSON.parse(
          JSON.stringify(state.layout),
        );
        const components = layoutModel.layout;
        const model = layoutModel.model;

        // Create a mutable copy of the path array since action payloads
        // are frozen.
        const toPath = [...to];
        const rootIndex = toPath.shift();
        if (rootIndex === undefined) {
          throw new Error(
            'Path should be at least two items long, starting from the root region',
          );
        }
        let regionRoot = newLayout[rootIndex];

        // Loop through each node in reverse order to maintain the correct insert positions
        for (let i = components.length - 1; i >= 0; i--) {
          const node = components[i];
          const specifyUUID = i === 0;
          const { updatedNode, updatedModel: nodeUpdatedModel } =
            replaceUUIDsAndUpdateModel(
              node,
              model,
              specifyUUID ? useUUID : undefined,
            );
          updatedModel = { ...updatedModel, ...nodeUpdatedModel };
          regionRoot = insertNodeAtPath(regionRoot, toPath, updatedNode);
        }

        state.model = updatedModel;
        state.layout[rootIndex] = regionRoot;
        if (grid) {
          applyGridUpdate(state.layout, grid);
        }
        // Pasted or pattern components may carry a placement from a grid.
        clearStrayPlacements(state.layout);
        // Per-content editing: filling an empty override removes its marker.
        syncOverriddenSlotEmptiness(state);
        // Flag a preview update.
        state.updatePreview = true;
      },
    ),
    sortNode: create.reducer(
      (state, action: PayloadAction<SortNodePayload>) => {
        const { uuid, to } = action.payload;
        if (!uuid || to === undefined) {
          console.error(
            `Cannot sort ${uuid} to position ${to}. Check both uuid and to are defined/valid.`,
          );
          return;
        }

        const cloneNode = JSON.parse(
          JSON.stringify(findComponentByUuid(state.layout, uuid)),
        );
        const nodePath = findNodePathByUuid(state.layout, uuid);
        const rootIndex = nodePath?.shift() ?? undefined;
        if (rootIndex === undefined) {
          throw new Error(
            'Path should be at least two items long, starting from the root region',
          );
        }
        if (cloneNode && nodePath) {
          const insertPosition = [...nodePath.slice(0, -1), to];
          const newLayout = removeComponentByUuid(state.layout, uuid);

          state.layout[rootIndex] = insertNodeAtPath(
            newLayout[rootIndex],
            insertPosition,
            cloneNode,
          );
          // Flag a preview update.
          state.updatePreview = true;
        }
      },
    ),
    shiftNode: create.reducer(
      (state, action: PayloadAction<ShiftNodePayload>) => {
        const { uuid, direction } = action.payload;
        if (!uuid) {
          console.error(
            `Cannot shift ${uuid} ${direction}. Check both uuid and direction are defined/valid.`,
          );
          return;
        }

        const cloneNode = JSON.parse(
          JSON.stringify(findComponentByUuid(state.layout, uuid)),
        );
        const nodePath = findNodePathByUuid(state.layout, uuid);
        const rootIndex = nodePath?.shift() ?? undefined;
        if (rootIndex === undefined) {
          throw new Error(
            'Path should be at least two items long, starting from the root region',
          );
        }
        if (cloneNode && nodePath) {
          const newPos =
            direction === 'down'
              ? nodePath[nodePath.length - 1] + 1
              : Math.max(0, nodePath[nodePath.length - 1] - 1);
          const insertPosition = [...nodePath.slice(0, -1), newPos];
          const newLayout = removeComponentByUuid(state.layout, uuid);

          state.layout[rootIndex] = insertNodeAtPath(
            newLayout[rootIndex],
            insertPosition,
            cloneNode,
          );
          // Flag a preview update.
          state.updatePreview = true;
        }
      },
    ),
    // Template editor: expose a slot, keyed by its field name. The host
    // component UUID and slot name identify the slot in the tree.
    addExposedSlot: create.reducer(
      (state, action: PayloadAction<AddExposedSlotPayload>) => {
        const { fieldName, label, slotName, componentUuid } = action.payload;
        if (!state.exposedSlots) {
          state.exposedSlots = {};
        }
        state.exposedSlots[fieldName] = {
          label,
          slotName,
          componentUuid,
        };
        // Persist the working set with the next template save.
        state.updatePreview = true;
      },
    ),
    // Template editor: relabel an exposed slot (its field name never changes).
    updateExposedSlotLabel: create.reducer(
      (state, action: PayloadAction<UpdateExposedSlotLabelPayload>) => {
        const { fieldName, label } = action.payload;
        const existing = state.exposedSlots?.[fieldName];
        if (existing) {
          existing.label = label;
          state.updatePreview = true;
        }
      },
    ),
    // Template editor: detach an exposed slot definition. The backing field and
    // any per-entity content survive; re-exposing the field restores them.
    removeExposedSlot: create.reducer(
      (state, action: PayloadAction<string>) => {
        if (state.exposedSlots) {
          delete state.exposedSlots[action.payload];
          state.updatePreview = true;
        }
      },
    ),
    // Template editor delete protection: remove a component subtree together
    // with the exposed slot definitions it hosts, in a single (undoable) step.
    deleteComponentAndExposedSlots: create.reducer(
      (state, action: PayloadAction<DeleteComponentAndExposedSlotsPayload>) => {
        const { uuid, fieldNames } = action.payload;
        const deletedComponent = findComponentByUuid(state.layout, uuid);

        const removableModelsUuids = [uuid];
        if (deletedComponent) {
          recurseNodes(deletedComponent, (node: ComponentNode) => {
            removableModelsUuids.push(node.uuid);
          });
        }
        for (const removableUuid of removableModelsUuids) {
          if (state.model[removableUuid]) delete state.model[removableUuid];
        }

        state.layout = removeComponentByUuid(state.layout, uuid);
        if (state.exposedSlots) {
          for (const fieldName of fieldNames) {
            delete state.exposedSlots[fieldName];
          }
        }
        state.updatePreview = true;
      },
    ),
    // Per-content editing: override an inherited exposed slot with an editable
    // copy of its template default. No-op if already overridden.
    overrideSlotDefaultContent: create.reducer(
      (state, action: PayloadAction<string>) => {
        const fieldName = action.payload;
        if (!state.exposedSlots?.[fieldName]) {
          return;
        }
        if (state.slotOverrides?.[fieldName]?.overridden) {
          return;
        }
        const region = state.layout.find((r) => r.id === fieldName);
        if (!region) {
          return;
        }
        forkSlotToOverride(state, region, fieldName);
        // An override of an empty default becomes an empty override (marker).
        syncOverriddenSlotEmptiness(state);
        state.updatePreview = true;
      },
    ),
    // Per-content editing: discard an entity override so the template default
    // returns. Clearing the slot to empty (no marker) means "inherit" on save,
    // distinct from an empty override (which keeps the marker).
    revertSlotOverride: create.reducer(
      (state, action: PayloadAction<string>) => {
        const fieldName = action.payload;
        if (!state.exposedSlots?.[fieldName]) {
          return;
        }
        const slot = state.layout.find((r) => r.id === fieldName);
        if (slot) {
          for (const child of slot.components) {
            if (state.model[child.uuid]) delete state.model[child.uuid];
            recurseNodes(child, (node: ComponentNode) => {
              if (state.model[node.uuid]) delete state.model[node.uuid];
            });
          }
          slot.components = [];
        }
        if (state.slotOverrides) {
          state.slotOverrides[fieldName] = { overridden: false, empty: false };
        }
        state.updatePreview = true;
      },
    ),
    // One grid gesture: move, resize, stacking, or the first edit that
    // customizes a breakpoint. One undo step.
    setGridPlacements: create.reducer(
      (state, action: PayloadAction<GridUpdate>) => {
        applyGridUpdate(state.layout, action.payload);
        state.updatePreview = true;
      },
    ),
    resetGridLayout: create.reducer(
      (
        state,
        action: PayloadAction<{ gridUuid: string; breakpointId: string }>,
      ) => {
        resetGridBreakpoint(
          state.layout,
          action.payload.gridUuid,
          action.payload.breakpointId,
        );
        state.updatePreview = true;
      },
    ),
    // A change to a grid's own settings, such as its gap. One undo step.
    setGridSettings: create.reducer(
      (
        state,
        action: PayloadAction<{ uuid: string; settings: GridSettings }>,
      ) => {
        const { uuid, settings } = action.payload;
        state.model[uuid] = {
          resolved: { ...state.model[uuid]?.resolved, ...settings },
        };
        state.updatePreview = true;
      },
    ),
    // Pattern editor: the props of a synced pattern, in the code component
    // format, as edited with the code editor's props UI, and its slots, if
    // given, in their new order. `models` replaces the models of the
    // components whose inputs are linked to a renamed or removed prop, so the
    // change and its links are undone together.
    // @see relinkComponentPropSources()
    setNoCodeComponentProps: create.reducer(
      (
        state,
        action: PayloadAction<
          Pick<NoCodeComponentDefinition, 'props' | 'required'> & {
            slots?: NoCodeComponentDefinition['slots'];
            models?: Record<string, EvaluatedComponentModel>;
          }
        >,
      ) => {
        if (!state.noCodeComponent) {
          return;
        }
        const { props, required, slots, models = {} } = action.payload;
        state.noCodeComponent.props = props;
        state.noCodeComponent.required = required;
        if (slots) {
          state.noCodeComponent.slots = slots;
        }
        Object.assign(state.model, models);
        state.updatePreview = true;
      },
    ),
    setInitialized: create.reducer((state, action: PayloadAction<boolean>) => {
      state.isInitialized = action.payload;
      if (!action.payload) {
        state.updatePreview = false;
      }
    }),
    setLayoutModel: create.reducer(
      (state, action: PayloadAction<LayoutModelSliceState>) => {
        const { layout, model, updatePreview } = action.payload;
        state.layout = layout;
        state.model = model;
        state.updatePreview = updatePreview;
      },
    ),
    // Identical to setLayoutModel but with a different type for ensuring this
    // doesn't trigger an undo/redo action.
    setInitialLayoutModel: create.reducer(
      (state, action: PayloadAction<LayoutModelSliceState>) => {
        const {
          layout,
          model,
          updatePreview,
          isInitialized = true,
          translations,
          exposedSlots,
          slotOverrides,
          previewSlotOverrides,
          slotDefaults,
          contentTemplate,
          editFormUrl,
          emptySlotMarkerType,
          noCodeComponent,
        } = action.payload;
        state.layout = layout;
        state.model = model;
        state.updatePreview = updatePreview;
        state.isInitialized = isInitialized;
        state.translations = translations || {};
        state.exposedSlots = exposedSlots;
        state.slotOverrides = slotOverrides;
        state.previewSlotOverrides = previewSlotOverrides;
        state.slotDefaults = slotDefaults;
        state.contentTemplate = contentTemplate;
        state.editFormUrl = editFormUrl;
        state.emptySlotMarkerType = emptySlotMarkerType;
        state.noCodeComponent = noCodeComponent;
        // Only the Layout API response for a templated entity has
        // `slotOverrides`, so its presence means per-content mode.
        state.perContentMode = slotOverrides !== undefined;
      },
    ),
    setTranslations: create.reducer(
      (state, action: PayloadAction<Record<string, any>>) => {
        state.translations = action.payload;
      },
    ),
    setPreviewSlotOverrides: create.reducer(
      (state, action: PayloadAction<Record<string, SlotOverrideState>>) => {
        state.previewSlotOverrides = action.payload;
      },
    ),
  }),
});

/**
 * Builds a new instance of a component, with its default values.
 *
 * @param component
 *   The component to instantiate.
 * @param uuid
 *   The UUID of the new instance.
 * @param withValues
 *   Optional values that override the defaults.
 */
export const buildNewComponentLayoutModel = (
  component: CanvasComponent,
  uuid: string,
  withValues?: Record<string, any> | null,
): LayoutModelPiece => {
  // Populate the model data with the default values
  const buildInitialData = (component: CanvasComponent): ComponentModel => {
    if (isPropSourceComponent(component)) {
      const initialData: EvaluatedComponentModel = {
        resolved: {},
        source: {},
      };
      Object.keys(component.propSources).forEach((propName) => {
        const { source, resolved } = getDefaultPropModel(
          component.propSources[propName],
        );
        initialData.resolved[propName] = resolved;
        initialData.source[propName] = source;
      });
      return initialData;
    }
    return {
      resolved: {},
    };
  };

  // This is called if withValues is not null. The withValues object
  // specifies values that should override the defaults for the newly inserted
  // component.
  const updateValues = (
    component: CanvasComponent,
    initialData: ComponentModel | EvaluatedComponentModel,
    newValues: Record<string, any>,
  ) => {
    const resolved = {
      ...initialData.resolved,
      ...newValues,
    };
    if (!isEvaluatedComponentModel(initialData)) {
      return { resolved };
    }
    return {
      source: syncPropSourcesToResolvedValues(
        initialData.source,
        component,
        resolved,
      ),
      resolved,
    };
  };

  const slots: SlotNode[] = [];

  // Create empty slots in the layout data for each child slot the component
  // has. Slot definitions can exist on any component that implements
  // ComponentSourceWithSlotsInterface.
  if (hasSlotDefinitions(component)) {
    Object.keys(component.metadata.slots).forEach((name) => {
      slots.push({
        id: `${uuid}/${name}`,
        name: name,
        nodeType: NodeType.Slot,
        components: [],
      });
    });
  }
  const initialData = buildInitialData(component);
  return {
    layout: [
      {
        slots,
        nodeType: NodeType.Component,
        type: `${component.id}@${component.version}`,
        uuid: uuid,
      },
    ],
    model: {
      [uuid]: withValues
        ? updateValues(component, initialData, withValues)
        : initialData,
    },
  };
};

// This underscore-prefixed function is used internally when the `to`
// value (where it should be placed in the layout) is already known. For example
// drag and drop operations are aware of the destination coordinates, so this
// is the method called.
// The non-underscored version of this function *can* specify a destination, but
// has additional logic for determining the best destination if one is not provided.
//
// Payload properties:
// - component: The component to add to the layout.
// - to: Optional coordinates where the component should be added. If not
//       provided, they are added after the current selection.
// - withValues: Optional values to override the default values of the
//   component.
export const _addNewComponentToLayout =
  (payload: AddNewNodePayload, setSelectedComponent: Function): AppThunk =>
  (dispatch, getState) => {
    const { to, component, withValues, predefinedUUID, grid } = payload;

    if (predefinedUUID !== undefined && !uuidValidate(predefinedUUID)) {
      console.error(
        `Cannot add component. "${predefinedUUID}" is not a valid UUID.`,
      );
      return;
    }
    const uuid = predefinedUUID ?? uuidv4();
    const layoutModel = buildNewComponentLayoutModel(
      component,
      uuid,
      withValues,
    );

    dispatch(
      insertNodes({
        to,
        layoutModel,
        useUUID: uuid,
        grid,
      }),
    );

    // Get the new state immediately after the insertNode action was called so that setSelectedComponent will find
    // the newly added component.
    const updatedState = getState();
    const updatedLayout = selectLayout(updatedState);
    setSelectedComponent(uuid, updatedLayout);
  };

// This action eventually calls _addNewComponentToLayout, but first determines
// where to insert the new component based on the current selection if there
// isn't a `to` value in the payload specifying destination coordinates.
//
// Payload properties:
// - component: The component to add to the layout.
// - to: Optional coordinates where the component should be added. If not
//       provided, they are added after the current selection.
// - withValues: Optional values to override the default values of the
//   component.
export const addNewComponentToLayout =
  (
    payload: AddNewNodePayload,
    setSelectedComponent: Function = () => {},
  ): AppThunk =>
  (dispatch, getState) => {
    const state = getState();
    let to: number[] = [0, 0];
    const theLayout = selectLayout(state);
    const selectionItems = state?.ui?.selection?.items;
    // If destination coordinates are provided, use them.
    if (payload.to) {
      to = payload.to;
    } else {
      // If no destination coordinates are provided, insert the new component
      // after the current selection.
      const selectedComponent = selectionItems ? selectionItems.at(-1) : null;
      if (selectedComponent) {
        // The component should be inserted after the selected component,
        // so increase the path value if the final item by 1.
        const nodePath = findNodePathByUuid(theLayout, selectedComponent);
        if (nodePath !== null) {
          nodePath[nodePath.length - 1] += 1;
          to = nodePath;
        }
      }
    }

    dispatch(
      _addNewComponentToLayout({ ...payload, to }, setSelectedComponent),
    );
  };

export const updateExistingComponentValues =
  (payload: any): AppThunk =>
  async (dispatch, getState) => {
    const { componentSelectionUtils } = canvasSettings;
    const state = getState();
    const components: ComponentsList | undefined = state?.componentAndLayoutApi
      ?.queries?.['getComponents(undefined)']?.data as
      ComponentsList | undefined;
    if (!components) {
      console.warn('No components list found, cannot update component values.');
      return;
    }

    let resetSelection: string | undefined = undefined;
    const { values, componentToUpdateId, sources = {} } = payload;
    const selectionItems = state?.ui?.selection?.items;

    // If the component being updated is currently selected, it is temporarily
    // deselected, then re-selected after the value update. This ensures the
    // form re-renders with the updated values.
    if (
      Array.isArray(selectionItems) &&
      selectionItems.includes(componentToUpdateId)
    ) {
      resetSelection = componentToUpdateId;
      componentSelectionUtils.setSelectedComponent(null);
    }

    const layout = selectLayout(state);
    const model = selectModel(state)[componentToUpdateId];
    const node = findComponentByUuid(layout, componentToUpdateId);
    const [selectedComponentType, version] = (
      node ? (node.type as string) : 'noop'
    ).split('@');

    const componentMetadata = components[selectedComponentType];
    // Exit early if attempting to update a prop that does not exist.
    Object.keys(values).forEach((key) => {
      if (!(componentMetadata as PropSourceComponent)?.propSources?.[key]) {
        console.warn(
          `Component ${selectedComponentType} does not have a prop named ${key}. Update cancelled.`,
        );
        return;
      }
    });

    // Resolved will be updated in all cases.
    const resolved = {
      ...model.resolved,
      ...values,
    };

    const type = selectEditorFrameContext(state);
    const valuePayload = {
      type,
      componentInstanceUuid: componentToUpdateId,
      componentType: `${selectedComponentType}@${version}`,
      model: {
        ...model,
        resolved,
      },
    };

    // If the model includes source data, the model value needs to be processed
    // to account for that.
    if (isEvaluatedComponentModel(model) && componentMetadata) {
      const updatedSource = {
        ...model.source,
        ...sources,
      };

      valuePayload.model = {
        source: syncPropSourcesToResolvedValues(
          updatedSource,
          componentMetadata,
          resolved,
        ),
        resolved,
      };
    }
    await dispatch(
      previewApi.endpoints.updateComponent.initiate(valuePayload, {
        fixedCacheKey: componentToUpdateId,
      }),
    );

    // If resetSelection is not undefined, it means a component was deselected
    // before it's values were updated, and should be re-selected now that the
    // update is complete.
    if (resetSelection) {
      componentSelectionUtils.setSelectedComponent(resetSelection);
    }
  };

export const _linkPropToEntityValue =
  (payload: {
    propName: string;
    componentToUpdateId: string;
    newSource: PropSource;
    inputUIData: InputUIData;
    // Pattern editor: the props to save with the link, when linking changes
    // a prop's example.
    // @see getLinkedInputExampleProps()
    noCodeComponentProps?: NoCodeComponentDefinition['props'];
    // Pattern editor: the required props to save with the link, when linking
    // adds a prop.
    // @see addPropFromInput()
    noCodeComponentRequired?: NoCodeComponentDefinition['required'];
  }): AppThunk =>
  async (dispatch, getState) => {
    const state = getState();
    const components: ComponentsList | undefined = state?.componentAndLayoutApi
      ?.queries?.['getComponents(undefined)']?.data as
      ComponentsList | undefined;
    if (!components) {
      console.warn('No components list found, cannot update component values.');
      return;
    }

    const {
      propName,
      componentToUpdateId,
      newSource,
      inputUIData,
      noCodeComponentProps,
      noCodeComponentRequired,
    } = payload;
    const { selectedComponentType, version } = inputUIData;
    const model = selectModel(state)[componentToUpdateId];
    const componentMetadata = components[selectedComponentType];
    // Exit early if attempting to update a prop that does not exist.
    if (
      !(componentMetadata as PropSourceComponent)?.propSources?.[propName] ||
      !model
    ) {
      console.warn(
        `Component ${selectedComponentType} does not have a prop named ${propName}. Update cancelled.`,
      );
      return;
    }

    // Only components with an evaluated model have a source to be updated.
    if (isEvaluatedComponentModel(model) && componentMetadata) {
      const source = {
        ...model.source,
        [propName]: newSource,
      };

      const noCodeComponent = selectNoCodeComponent(state);
      if (noCodeComponentProps && noCodeComponent) {
        // The link and the prop's example, or the new prop, are saved, and
        // undone, together.
        // The input's value is the prop's new example, so it still resolves
        // to its current value.
        dispatch(
          setNoCodeComponentProps({
            props: noCodeComponentProps,
            required: noCodeComponentRequired ?? noCodeComponent.required,
            models: { [componentToUpdateId]: { ...model, source } },
          }),
        );
        return;
      }

      const resolved = {
        ...model.resolved,
      };
      // Do not provide a resolved value with the newly linked prop.
      delete resolved[propName];

      const valuePayload = {
        // Props are linked in content templates and in no-code component
        // patterns, so target the layout endpoint of the current editor.
        type: selectEditorFrameContext(state),
        componentInstanceUuid: componentToUpdateId,
        componentType: `${selectedComponentType}@${version}`,
        model: {
          ...model,
          resolved,
          source,
        },
      };

      await dispatch(
        previewApi.endpoints.updateComponent.initiate(valuePayload, {
          fixedCacheKey: componentToUpdateId,
        }),
      );
    }
  };

/**
 * Sets the props, and slots, of a synced pattern and updates the inputs linked
 * to the props.
 *
 * @see relinkComponentPropSources()
 */
export const updateNoCodeComponentProps =
  (
    payload: Pick<NoCodeComponentDefinition, 'props' | 'required'> & {
      slots?: NoCodeComponentDefinition['slots'];
      renamed: Record<string, string>;
      removed: string[];
    },
  ): AppThunk =>
  (dispatch, getState) => {
    const state = getState();
    const { props, required, slots, renamed, removed } = payload;
    const components = state?.componentAndLayoutApi?.queries?.[
      'getComponents(undefined)'
    ]?.data as ComponentsList | undefined;
    const models = relinkComponentPropSources(
      selectLayout(state),
      selectModel(state),
      components,
      renamed,
      removed,
    );
    dispatch(setNoCodeComponentProps({ props, required, slots, models }));
  };

export const addNewPatternToLayout =
  (payload: AddNewPatternPayload, setSelectedComponent: Function): AppThunk =>
  (dispatch, getState) => {
    const uuid = uuidv4();

    const { to, layoutModel } = payload;

    if (!to || !layoutModel) {
      return;
    }

    dispatch(
      insertNodes({
        to,
        layoutModel,
        useUUID: uuid,
      }),
    );

    // Get the new state immediately after the insertNodes action was called so that setSelectedComponent will find
    // the newly added component.
    const updatedState = getState();
    const updatedLayout = selectLayout(updatedState);
    setSelectedComponent(uuid, updatedLayout);
  };

// Action creators are generated for each case reducer function.
export const {
  deleteNode,
  replaceNode,
  setLayoutModel,
  setInitialized,
  setInitialLayoutModel,
  setTranslations,
  setPreviewSlotOverrides,
  duplicateNode,
  moveNode,
  shiftNode,
  sortNode,
  setUpdatePreview,
  insertNodes,
  addExposedSlot,
  updateExposedSlotLabel,
  removeExposedSlot,
  deleteComponentAndExposedSlots,
  overrideSlotDefaultContent,
  revertSlotOverride,
  setGridPlacements,
  resetGridLayout,
  setGridSettings,
  setNoCodeComponentProps,
} = layoutModelSlice.actions;

export const layoutModelReducer = layoutModelSlice.reducer;

// When using redux-undo, you reference the current state by state.[sliceName].present.[targetKey].
// These selectors are written outside the slice because the type of state is different. Here, we need
// to be able to access the history, so we use the StateWithHistoryWrapper type.
export const selectLayout = (state: StateWithHistoryWrapper) =>
  state.layoutModel.present.layout;
export const selectModel = (state: StateWithHistoryWrapper) =>
  state.layoutModel.present.model;
export const selectLayoutHistory = (state: StateWithHistoryWrapper) =>
  state.layoutModel;
export const selectUpdatePreview = (state: StateWithHistoryWrapper) =>
  state.layoutModel.present.updatePreview;
export const selectIsInitialized = (state: StateWithHistoryWrapper) =>
  state.layoutModel.present.isInitialized;
export const selectTranslations = (state: StateWithHistoryWrapper) =>
  state.layoutModel.present.translations;
export const selectExposedSlots = (state: StateWithHistoryWrapper) =>
  state.layoutModel.present.exposedSlots;
export const selectSlotOverrides = (state: StateWithHistoryWrapper) =>
  state.layoutModel.present.slotOverrides;
export const selectPreviewSlotOverrides = (state: StateWithHistoryWrapper) =>
  state.layoutModel.present.previewSlotOverrides;
export const selectSlotDefaults = (state: StateWithHistoryWrapper) =>
  state.layoutModel.present.slotDefaults;
export const selectPerContentTemplateInfo = (state: StateWithHistoryWrapper) =>
  state.layoutModel.present.contentTemplate;
export const selectEditFormUrl = (state: StateWithHistoryWrapper) =>
  state.layoutModel.present.editFormUrl;
export const selectIsPerContentMode = (state: StateWithHistoryWrapper) =>
  Boolean(state.layoutModel.present.perContentMode);
export const selectNoCodeComponent = (state: StateWithHistoryWrapper) =>
  state.layoutModel.present.noCodeComponent;

// The editor edits a single content region (the page's, or a variant's, tree).
// This selector returns that content region, synthesizing an empty one as a
// fallback so consumers always have a region to render into.
export const selectContentRegion = createSelector(
  [selectLayout],
  (layout: Array<RegionNode>): RegionNode =>
    layout.find((region) => region.id === DEFAULT_REGION) ||
    layout[0] ||
    ({
      components: [],
      name: DEFAULT_REGION,
      id: DEFAULT_REGION,
      nodeType: NodeType.Region,
    } as RegionNode),
);

// Add some of the functionality offered here to drupalSettings, so extensions
// can use it.
const layoutUtils = {
  addNewComponentToLayout,
  addNewPatternToLayout,
  selectContentRegion,
  updateExistingComponentValues,
};
setCanvasDrupalSetting('layoutUtils', layoutUtils);
