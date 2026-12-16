// cspell:ignore uuidv
import { v4 as uuidv4, validate as uuidValidate } from 'uuid';
import { createSelector, createSlice } from '@reduxjs/toolkit';

import { propValuesToFormValues } from '@/components/form/react-hook-form/fields/componentFormData';
import { FORM_TYPES } from '@/features/form/constants';
import { updateFieldValuesExternally } from '@/features/form/formStateSlice';
import {
  DEFAULT_REGION,
  selectEditorFrameContext,
  setSelection,
} from '@/features/ui/uiSlice';
import { afterPendingEdits } from '@/hooks/useUndoRedo';
import { isMarkerComponentType } from '@/services/pageVariants';
import { isLinkedPatternComponentType, patternApi } from '@/services/patterns';
import { previewApi } from '@/services/preview';
import { hasSlotDefinitions, isPropSourceComponent } from '@/types/Component';
import { setCanvasDrupalSetting } from '@/utils/drupal-globals';

import { isEmptySlotMarkerNode } from './exposedSlots';
import {
  componentSubtreeMatchesType,
  findComponentByUuid,
  findNodePathByUuid,
  insertNodeAtPath,
  moveNodeToPath,
  recurseNodes,
  removeComponentByUuid,
  replaceUUIDsAndUpdateModel,
} from './layoutUtils';

import type { PropsValues } from '@drupal-canvas/types';
import type { PayloadAction } from '@reduxjs/toolkit';
import type { StateWithHistory } from 'redux-undo';
import type { AppThunk } from '@/app/store';
import type {
  CanvasComponent,
  ComponentsList,
  PropSourceComponent,
} from '@/types/Component';
import type { InputUIData } from '@/types/Form';
import type { StyleSelection } from '@/types/Styles';
import type { UUID } from '@/types/UUID';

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
  /**
   * Core Style API selection: style ID to option ID. Omitted when empty.
   *
   * @see \Drupal\canvas\Style\ComponentStyles
   */
  styles?: StyleSelection;
}

export interface SetComponentStylesPayload {
  /** The instances to change, each with its new selection. */
  changes: Array<{ uuid: UUID; styles: StyleSelection }>;
  /**
   * Changes with the same key within a short time merge into one undo step,
   * for example `uuid:styleId` while arrowing through a segmented control.
   *
   * @see app/undoGroup.ts styleUndoGroup
   */
  mergeKey?: string;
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
 * An exposed slot of the page variant that a content template fills.
 *
 * Keyed by the ID of the layout region that holds the template's fill.
 *
 * @see \Drupal\canvas\Controller\ApiLayoutController::buildVariantSlotRegions()
 */
export interface VariantSlotDefinition extends ExposedSlotDefinition {
  /** The variant's exposed slot machine name. */
  slot: string;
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
  viewModeLabel: string;
  // The template editor link, present only when the user may edit the
  // template.
  links?: { 'edit-form'?: string };
}

/**
 * A template prop that prints a field of the edited entity, in per-content
 * editing.
 */
export interface TemplateFieldProp {
  fieldName: string;
  label: string;
}

/**
 * Template field props keyed by template-owned component UUID, then by prop
 * name.
 */
export type TemplateFieldProps = Record<
  string,
  Record<string, TemplateFieldProp>
>;

/**
 * What the server allows on one component instance.
 *
 * @see LayoutCapabilities
 */
export interface NodeCapabilities {
  remove: boolean;
  duplicate: boolean;
  /** Copy, and Create pattern. */
  copy: boolean;
}

/**
 * Entity-level style capability: whether styles may change at all, and
 * whether custom style values may be used.
 *
 * @see \Drupal\canvas\Style\ComponentStyles::styleAccess()
 */
export interface StyleCapabilities {
  use: boolean;
  custom: boolean;
}

/**
 * The layout edits the server allows, from every layout API response.
 *
 * Each capability is computed by the server code that refuses the edit on
 * write. Use selectNodeCapability() and selectStyleCapability() instead of
 * reading it directly: they apply the defaults for instances without an
 * entry.
 *
 * @see docs/adr/0037-editor-capabilities-are-advertised-by-the-server.md
 * @see \Drupal\canvas\Editor\LayoutCapabilities
 */
export interface LayoutCapabilities {
  regions: Record<string, { structure: boolean }>;
  nodes: Record<UUID, NodeCapabilities>;
  style: StyleCapabilities;
  /**
   * Entity-level: whether linked patterns may be placed. The server always
   * sends it; tests' fixtures may leave it out, which counts as false.
   *
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\PatternComponent::isTranslatableHost()
   */
  patterns?: { link: boolean };
}

export interface LayoutModelSliceState extends RootLayoutModel {
  updatePreview: boolean;
  isInitialized?: boolean;
  translations?: Record<string, any>;
  // The capabilities of the last layout API response. Non-undoable metadata,
  // like translations: set via setInitialLayoutModel and setCapabilities, and
  // replaced as a whole by each response.
  capabilities?: LayoutCapabilities;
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
  // Content template editor: the exposed slots of the explicitly selected page
  // variant, keyed by the ID of the region holding the template's fill, and
  // the kept fills that no exposed slot renders. Non-undoable metadata, set
  // via setInitialLayoutModel.
  variantSlots?: Record<string, VariantSlotDefinition>;
  unmatchedVariantSlotFills?: string[];
  contentTemplate?: PerContentTemplateInfo;
  // Per-content editing: the URL of the entity's own edit form.
  editFormUrl?: string | null;
  // Per-content editing: the template's props that print an entity field.
  templateFieldProps?: TemplateFieldProps;
  emptySlotMarkerType?: string;
  perContentMode?: boolean;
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
};

type AddNewNodePayload = {
  to: number[];
  component: CanvasComponent;
  withValues?: Record<string, any>;
  /**
   * An optional style selection for the new component. It is part of the
   * insertion, so it is not an undo step of its own.
   */
  withStyles?: StyleSelection;
  /**
   * Pass an optional UUID that will be assigned to the new component. Allows you to define the UUID
   * so that you can then do something with the newly inserted node using that UUID.
   */
  predefinedUUID?: string;
};

type AddNewPatternPayload = {
  to: number[] | undefined;
  layoutModel: LayoutModelPiece;
};

type AddLinkedPatternPayload = {
  to: number[] | undefined;
  patternId: string;
};

type DetachLinkedPatternPayload = {
  /** The UUID of the linked pattern to replace with a copy. */
  uuid: string;
  /** The pattern's component tree, copied with fresh UUIDs. */
  layoutModel: LayoutModelPiece;
  /** The UUID to give the copy's first top-level component. */
  useUUID?: string;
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

export type PropSource =
  AdaptedPropSource | StaticPropSource | DynamicPropSource;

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

/** Sets an instance's styles, omitting the key when the selection is empty. */
function writeStyles(
  state: LayoutModelSliceState,
  uuid: UUID,
  styles: StyleSelection,
): void {
  const node = findComponentByUuid(state.layout, uuid);
  if (!node || node.nodeType !== NodeType.Component) {
    return;
  }
  if (Object.keys(styles).length === 0) {
    delete node.styles;
  } else {
    node.styles = { ...styles };
  }
}

/**
 * Inserts the components of a layout model piece at a path, with fresh UUIDs.
 *
 * Shared by the reducers that insert a tree, so each one stays a single undo
 * step.
 */
const insertLayoutModelPiece = (
  state: LayoutModelSliceState,
  to: number[] | undefined,
  layoutModel: LayoutModelPiece,
  useUUID?: string,
): void => {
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
  const newLayout: Array<RegionNode> = JSON.parse(JSON.stringify(state.layout));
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
  // Per-content editing: filling an empty override removes its marker.
  syncOverriddenSlotEmptiness(state);
  // Flag a preview update.
  state.updatePreview = true;
};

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
    setComponentStyles: create.reducer(
      (state, action: PayloadAction<SetComponentStylesPayload>) => {
        for (const { uuid, styles } of action.payload.changes) {
          writeStyles(state, uuid, styles);
        }
        state.updatePreview = true;
      },
    ),
    /**
     * Replaces styles with the ones the server kept after a layout POST.
     *
     * Not undoable. It leaves `updatePreview` as it is, but that flag stays
     * true after any earlier edit, so the preview effects watching `layout`
     * POST the reconciled layout once more. That response restores nothing,
     * so it does not repeat. Clearing the flag here would avoid that request,
     * but could drop an edit made in the same render.
     *
     * @see app/store.ts
     * @see \Drupal\canvas\Style\ComponentStyles::restoreUnchangeable()
     */
    restoreServerStyles: create.reducer(
      (state, action: PayloadAction<Record<UUID, StyleSelection>>) => {
        for (const [uuid, styles] of Object.entries(action.payload)) {
          writeStyles(state, uuid, styles);
        }
      },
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
      // Flag a preview update.
      state.updatePreview = true;
    }),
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
        const { uuid, to } = action.payload;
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
        // Per-content editing: a move can empty the source exposed slot.
        syncOverriddenSlotEmptiness(state);
        // Flag a preview update.
        state.updatePreview = true;
      },
    ),
    insertNodes: create.reducer(
      (state, action: PayloadAction<InsertMultipleNodesPayload>) => {
        const { layoutModel, to, useUUID } = action.payload;
        insertLayoutModelPiece(state, to, layoutModel, useUUID);
      },
    ),
    // Replaces a linked pattern with a copy of the pattern's tree, at the same
    // position, in one undo step.
    detachLinkedPattern: create.reducer(
      (state, action: PayloadAction<DetachLinkedPatternPayload>) => {
        const { uuid, layoutModel, useUUID } = action.payload;
        const node = findComponentByUuid(state.layout, uuid);
        const path = findNodePathByUuid(state.layout, uuid);
        if (
          !node ||
          node.nodeType !== NodeType.Component ||
          !isLinkedPatternComponentType(node.type) ||
          !path
        ) {
          console.error(`Cannot detach ${uuid}: it is not a linked pattern.`);
          return;
        }
        // A linked pattern has no slots, so only its own model entry goes.
        delete state.model[uuid];
        state.layout = removeComponentByUuid(state.layout, uuid);
        insertLayoutModelPiece(state, path, layoutModel, useUUID);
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
          capabilities,
          exposedSlots,
          slotOverrides,
          previewSlotOverrides,
          slotDefaults,
          variantSlots,
          unmatchedVariantSlotFills,
          contentTemplate,
          editFormUrl,
          templateFieldProps,
          emptySlotMarkerType,
        } = action.payload;
        state.layout = layout;
        state.model = model;
        state.updatePreview = updatePreview;
        state.isInitialized = isInitialized;
        state.translations = translations || {};
        state.capabilities = capabilities;
        state.exposedSlots = exposedSlots;
        state.slotOverrides = slotOverrides;
        state.previewSlotOverrides = previewSlotOverrides;
        state.slotDefaults = slotDefaults;
        state.variantSlots = variantSlots;
        state.unmatchedVariantSlotFills = unmatchedVariantSlotFills;
        state.contentTemplate = contentTemplate;
        state.editFormUrl = editFormUrl;
        state.templateFieldProps = templateFieldProps;
        state.emptySlotMarkerType = emptySlotMarkerType;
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
    /**
     * Replaces the capabilities with a layout API POST or PATCH response's.
     *
     * Not undoable. A response without capabilities, for example a mocked
     * one, leaves the previous ones in place.
     */
    setCapabilities: create.reducer(
      (state, action: PayloadAction<LayoutCapabilities | undefined>) => {
        if (action.payload) {
          state.capabilities = action.payload;
        }
      },
    ),
  }),
});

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
// - withStyles: Optional style selection of the component.
export const _addNewComponentToLayout =
  (payload: AddNewNodePayload, setSelectedComponent: Function): AppThunk =>
  (dispatch, getState) => {
    const { to, component, withValues, withStyles, predefinedUUID } = payload;

    if (predefinedUUID !== undefined && !uuidValidate(predefinedUUID)) {
      console.error(
        `Cannot add component. "${predefinedUUID}" is not a valid UUID.`,
      );
      return;
    }
    // Populate the model data with the default values
    const buildInitialData = (component: CanvasComponent): ComponentModel => {
      if (isPropSourceComponent(component)) {
        const initialData: EvaluatedComponentModel = {
          resolved: {},
          source: {},
        };
        Object.keys(component.propSources).forEach((propName) => {
          const prop = component.propSources[propName];
          // These will be needed when we support client-side preview updates.
          initialData.resolved[propName] = prop.default_values?.resolved || [];
          // These are the values the server needs.
          // @todo Reduce the verbosity of this in https://drupal.org/i/3463996
          //   and https://drupal.org/i/3528043 to send less data.
          initialData.source[propName] = {
            expression: prop.expression,
            sourceType: prop.sourceType,
            value: prop.default_values?.source || [],
            sourceTypeSettings: prop.sourceTypeSettings || undefined,
          };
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
    const uuid = predefinedUUID ?? uuidv4();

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
    const layoutModel: LayoutModelPiece = {
      layout: [
        {
          slots,
          nodeType: NodeType.Component,
          type: `${component.id}@${component.version}`,
          uuid: uuid,
          ...(withStyles &&
            Object.keys(withStyles).length > 0 && { styles: withStyles }),
        },
      ],
      model: {
        [uuid]: withValues
          ? updateValues(component, initialData, withValues)
          : initialData,
      },
    };

    dispatch(
      insertNodes({
        to,
        layoutModel,
        useUUID: uuid,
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
// - withStyles: Optional style selection of the component.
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

// Updates prop values of a component instance from outside its form, such as
// from the AI assistant.
//
// Payload properties:
// - componentToUpdateId: The UUID of the component instance.
// - values: Resolved prop values, keyed by prop name.
// - sources: Optional prop sources, keyed by prop name.
// - undoGroup: Optional undo group the update joins, see app/undoGroup.ts.
export const updateExistingComponentValues =
  (payload: any): AppThunk =>
  async (dispatch, getState) => {
    // Write the user's pending form edits first and wait for their PATCH
    // responses. Otherwise this update is built from a model without them,
    // and a late edit carries the old values of the props updated here.
    await new Promise<void>((resolve) => afterPendingEdits(resolve));
    const state = getState();
    const components: ComponentsList | undefined = state?.componentAndLayoutApi
      ?.queries?.['getComponents(undefined)']?.data as
      ComponentsList | undefined;
    if (!components) {
      console.warn('No components list found, cannot update component values.');
      return;
    }

    let resetSelection: string | undefined = undefined;
    const { values, componentToUpdateId, sources = {}, undoGroup } = payload;
    const selectionItems = state?.ui?.selection?.items;

    const layout = selectLayout(state);
    const model = selectModel(state)[componentToUpdateId];
    const node = findComponentByUuid(layout, componentToUpdateId);
    const [selectedComponentType, version] = (
      node ? (node.type as string) : 'noop'
    ).split('@');

    const componentMetadata = components[selectedComponentType];

    // If the component being updated is selected, its form shows the new
    // values. Where the widgets allow it, they are set in the form state and
    // react-hook-form, so other fields keep their focus and unsent typing.
    // Otherwise the component is deselected, then re-selected after the value
    // update, which rebuilds the form with the updated values. Only the Redux
    // selection changes: the same component is re-selected, so the URL stays
    // the same. The selected component's form stores its transforms in
    // window._canvasTransforms.
    // @see ComponentInstanceForm
    const formTransforms = window._canvasTransforms?.[selectedComponentType];
    let formValues: PropsValues | null = null;
    if (
      Array.isArray(selectionItems) &&
      selectionItems.includes(componentToUpdateId)
    ) {
      formValues =
        Object.keys(sources).length === 0
          ? propValuesToFormValues(
              values,
              componentToUpdateId,
              componentMetadata,
              formTransforms,
            )
          : null;
      if (!formValues) {
        resetSelection = componentToUpdateId;
        dispatch(setSelection({ items: [] }));
      }
    }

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
      undoGroup,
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
    // The form shows the new values before the PATCH is sent, so that an
    // edit made while it is in flight carries them.
    if (formValues) {
      dispatch(
        updateFieldValuesExternally({
          formId: FORM_TYPES.COMPONENT_INSTANCE_FORM,
          values: formValues,
        }),
      );
    }
    const result = await dispatch(
      previewApi.endpoints.updateComponent.initiate(valuePayload, {
        fixedCacheKey: componentToUpdateId,
      }),
    );
    // If the server rejected the values, the form shows the previous ones.
    if (formValues && 'error' in result) {
      const previousFormValues = propValuesToFormValues(
        Object.fromEntries(
          Object.keys(values).map((propName) => [
            propName,
            model.resolved[propName],
          ]),
        ),
        componentToUpdateId,
        componentMetadata,
        formTransforms,
      );
      if (previousFormValues) {
        dispatch(
          updateFieldValuesExternally({
            formId: FORM_TYPES.COMPONENT_INSTANCE_FORM,
            values: previousFormValues,
          }),
        );
      }
    }

    // If resetSelection is not undefined, it means a component was deselected
    // before it's values were updated, and should be re-selected now that the
    // update is complete.
    if (resetSelection) {
      dispatch(setSelection({ items: [resetSelection] }));
    }
  };

export const _linkPropToEntityValue =
  (payload: {
    propName: string;
    componentToUpdateId: string;
    newSource: PropSource;
    inputUIData: InputUIData;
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

    const { propName, componentToUpdateId, newSource, inputUIData } = payload;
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
      const resolved = {
        ...model.resolved,
      };
      // Do not provide a resolved value with the newly linked prop.
      delete resolved[propName];

      // Content templates and page variants both offer linking: send the
      // update to the layout API of the entity being edited.
      const valuePayload = {
        type: inputUIData.editorFrameContext,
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

export const addNewPatternToLayout =
  (payload: AddNewPatternPayload, setSelectedComponent: Function): AppThunk =>
  (dispatch, getState) => {
    const uuid = uuidv4();

    const { to, layoutModel } = payload;

    if (!to || !layoutModel) {
      return;
    }
    // A copy keeps the linked patterns inside the pattern, which the server
    // refuses where linking is.
    if (
      !selectPatternLinkCapability(getState()) &&
      hasLinkedPattern(layoutModel)
    ) {
      console.warn(
        'The pattern contains linked patterns, which this content cannot hold. Insert cancelled.',
      );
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

// Inserts a linked pattern: one `pattern.<id>` component that renders the
// pattern's current tree, instead of a copy of it. The server refuses linked
// patterns in translatable content, and advertises that refusal as the
// `patterns.link` capability.
// @see docs/adr/0040-linked-patterns-are-a-component-source.md
export const addLinkedPatternToLayout =
  (
    payload: AddLinkedPatternPayload,
    setSelectedComponent: Function,
  ): AppThunk =>
  (dispatch, getState) => {
    const { to, patternId } = payload;
    const state = getState();
    if (!to || !selectPatternLinkCapability(state)) {
      return;
    }
    const components = state?.componentAndLayoutApi?.queries?.[
      'getComponents(undefined)'
    ]?.data as ComponentsList | undefined;
    const component = components?.[`pattern.${patternId}`];
    if (!component) {
      console.warn(
        `The pattern ${patternId} has no linked pattern component. Insert cancelled.`,
      );
      return;
    }
    dispatch(_addNewComponentToLayout({ to, component }, setSelectedComponent));
  };

// Replaces a linked pattern with a copy of the pattern's tree, in one undo
// step, and selects the copy's first component. The patterns list is fetched
// first: the cached one predates edits published since it loaded, which the
// linked pattern already shows.
export const detachLinkedPatternInLayout =
  (
    payload: { uuid: string; patternId: string },
    setSelectedComponent: Function,
  ): AppThunk<Promise<void>> =>
  async (dispatch, getState) => {
    const { uuid: linkedUuid, patternId } = payload;
    const request = dispatch(
      patternApi.endpoints.getPatterns.initiate(undefined, {
        forceRefetch: true,
      }),
    );
    let patterns;
    try {
      patterns = await request.unwrap();
    } catch {
      console.error(`Cannot detach ${linkedUuid}: loading patterns failed.`);
      return;
    } finally {
      request.unsubscribe();
    }
    const pattern = patterns[patternId];
    if (!pattern) {
      console.error(`Cannot detach ${linkedUuid}: no pattern ${patternId}.`);
      return;
    }
    const uuid = uuidv4();
    dispatch(
      detachLinkedPattern({
        uuid: linkedUuid,
        layoutModel: pattern.layoutModel,
        useUUID: uuid,
      }),
    );
    const updatedLayout = selectLayout(getState());
    if (findComponentByUuid(updatedLayout, uuid)) {
      setSelectedComponent(uuid, updatedLayout);
    }
  };

// Action creators are generated for each case reducer function.
export const {
  setComponentStyles,
  restoreServerStyles,
  deleteNode,
  setLayoutModel,
  setInitialized,
  setInitialLayoutModel,
  setTranslations,
  setPreviewSlotOverrides,
  setCapabilities,
  duplicateNode,
  moveNode,
  shiftNode,
  sortNode,
  setUpdatePreview,
  insertNodes,
  detachLinkedPattern,
  addExposedSlot,
  updateExposedSlotLabel,
  removeExposedSlot,
  deleteComponentAndExposedSlots,
  overrideSlotDefaultContent,
  revertSlotOverride,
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
export const selectTemplateFieldProps = (state: StateWithHistoryWrapper) =>
  state.layoutModel.present.templateFieldProps;
export const selectIsPerContentMode = (state: StateWithHistoryWrapper) =>
  Boolean(state.layoutModel.present.perContentMode);
export const selectVariantSlots = (state: StateWithHistoryWrapper) =>
  state.layoutModel.present.variantSlots;
export const selectUnmatchedVariantSlotFills = (
  state: StateWithHistoryWrapper,
) => state.layoutModel.present.unmatchedVariantSlotFills;
/**
 * The slot that anchors a region in the preview, if any.
 *
 * In per-content editing, each region is an exposed slot of the content
 * template. In the content template editor, each region besides the content
 * region holds the template's fill for an exposed slot of its page variant.
 * Either way, the region sits in the preview where that slot renders.
 */
export const selectRegionSlotAnchor = (
  state: StateWithHistoryWrapper,
  regionId: string,
): ExposedSlotDefinition | undefined =>
  state.layoutModel.present.perContentMode
    ? state.layoutModel.present.exposedSlots?.[regionId]
    : state.layoutModel.present.variantSlots?.[regionId];

/**
 * Whether the server allows removing, duplicating or copying an instance.
 *
 * An instance in the layout that is, or holds, a marker is denied, even when
 * its entry allows the operation: an optimistic move may have put a marker in
 * its slots since the last layout API response.
 *
 * An instance without an entry in the capabilities was inserted on the client
 * since the last layout API response. It gets the default of ADR 0037: allowed,
 * unless its region's structure is locked. A region without an entry is
 * locked. A UUID that is not in the layout is denied.
 *
 * @see docs/adr/0037-editor-capabilities-are-advertised-by-the-server.md
 */
export const selectNodeCapability = (
  state: StateWithHistoryWrapper,
  uuid: string | null | undefined,
  operation: keyof NodeCapabilities,
): boolean => {
  if (!uuid) {
    return false;
  }
  const { capabilities, layout } = state.layoutModel.present;
  const node = findComponentByUuid(layout, uuid);
  if (node && componentSubtreeMatchesType(node, isMarkerComponentType)) {
    return false;
  }
  const entry = capabilities?.nodes[uuid];
  if (entry) {
    return entry[operation];
  }
  const path = node ? findNodePathByUuid(layout, uuid) : null;
  if (!node || !path) {
    return false;
  }
  return selectPathStructure(state, path);
};

/**
 * Whether the server allows changing a region's structure.
 *
 * Inserting, pasting, duplicating, moving and reordering components in a
 * region change its structure, and so do overriding an exposed slot and
 * reverting the override. The server locks the structure of an exposed slot
 * whose tree all translations share, in a non-default translation. A region
 * without an entry is locked.
 *
 * @see docs/adr/0037-editor-capabilities-are-advertised-by-the-server.md
 * @see \Drupal\canvas\Editor\LayoutCapabilities::isSlotStructureLocked()
 */
export const selectRegionStructure = (
  state: StateWithHistoryWrapper,
  regionId: string | null | undefined,
): boolean =>
  Boolean(
    regionId &&
    state.layoutModel.present.capabilities?.regions[regionId]?.structure,
  );

/**
 * Whether the server allows changing the structure of the region a layout path
 * points into, for example a drop target or the path of a selected instance.
 */
export const selectPathStructure = (
  state: StateWithHistoryWrapper,
  path: number[] | null | undefined,
): boolean =>
  selectRegionStructure(
    state,
    path?.length ? state.layoutModel.present.layout[path[0]]?.id : undefined,
  );

/**
 * Whether the server allows changing the structure of an instance's region.
 */
export const selectNodeRegionStructure = (
  state: StateWithHistoryWrapper,
  uuid: string | null | undefined,
): boolean =>
  selectPathStructure(
    state,
    uuid ? findNodePathByUuid(state.layoutModel.present.layout, uuid) : null,
  );

const NO_STYLE_CAPABILITIES: StyleCapabilities = { use: false, custom: false };

/**
 * Whether a tree contains a linked pattern, at any depth.
 */
export const hasLinkedPattern = (layoutModel: LayoutModelPiece): boolean =>
  layoutModel.layout.some((component) =>
    componentSubtreeMatchesType(component, isLinkedPatternComponentType),
  );

/**
 * Whether linked patterns may be placed in the edited entity.
 *
 * Without capabilities, they may not.
 *
 * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\PatternComponent::isTranslatableHost()
 */
export const selectPatternLinkCapability = (
  state: StateWithHistoryWrapper,
): boolean => Boolean(state.layoutModel.present.capabilities?.patterns?.link);

/**
 * Whether styles may change, for every instance of the edited entity.
 *
 * Without capabilities, styles may not change.
 *
 * @see \Drupal\canvas\Style\ComponentStyles::styleAccess()
 */
export const selectStyleCapability = (
  state: StateWithHistoryWrapper,
): StyleCapabilities =>
  state.layoutModel.present.capabilities?.style ?? NO_STYLE_CAPABILITIES;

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
