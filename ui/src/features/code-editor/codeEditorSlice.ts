import { v4 as uuidv4 } from 'uuid';
import { createSelector, createSlice } from '@reduxjs/toolkit';

import {
  deserializeRequired,
  getPropMachineName,
  getTranslatableStringsPayload,
  serializeDataDependencies,
  serializeProps,
  serializeRequired,
  serializeSlots,
} from '@/features/code-editor/utils/utils';
import { replacePropInCondition } from '@/features/code-editor/utils/visibilityRules';
import { authoredStyleParts } from '@/features/styles/authoredStyleParts';

import type { PayloadAction } from '@reduxjs/toolkit';
import type { RootState } from '@/app/store';
import type {
  AssetLibrary,
  BrandKit,
  CodeComponent,
  CodeComponentProp,
  CodeComponentSerialized,
  CodeComponentSlot,
} from '@/types/CodeComponent';

interface CodeEditorState {
  status: CodeEditorStatusOptions;
  codeComponent: CodeComponent;
  globalAssetLibrary: AssetLibrary;
  brandKit: BrandKit;
  previewCompiledJsForSlots: string;
  forceRefresh: boolean;
  // IDs of all props/slots that exist when the component is first loaded from the backend.
  // Newly added props/slots are not added here until the next reload.
  initialPropIds: string[];
  initialSlotIds: string[];
}

interface CodeEditorStatusOptions {
  needsAutoSave: boolean;
  needsAutoSaveOnFirstCompilation: boolean;
  compilationError: boolean;
  isCompiling: boolean;
  isSaving: boolean;
  hasUnsavedChanges: boolean;
}

export const initialState: CodeEditorState = {
  status: {
    needsAutoSave: false,
    needsAutoSaveOnFirstCompilation: false,
    compilationError: false,
    isCompiling: false,
    isSaving: false,
    hasUnsavedChanges: false,
  },
  codeComponent: {
    machineName: '',
    name: '',
    status: false,
    type: 'react',
    props: [],
    required: [],
    slots: [],
    sourceCodeJs: '',
    sourceCodeCss: '',
    compiledJs: '',
    compiledCss: '',
    importedJsComponents: [],
    dataFetches: {},
    dataDependencies: {},
  },
  globalAssetLibrary: {
    id: 'global',
    label: 'Global',
    css: {
      original: '',
      compiled: '',
    },
    js: {
      original: '',
      compiled: '',
    },
  },
  brandKit: {
    id: 'global',
    label: 'Global brand kit',
    fonts: null,
    colors: null,
  },
  previewCompiledJsForSlots: '',
  forceRefresh: false,
  initialPropIds: [],
  initialSlotIds: [],
};

/**
 * Updates the visibility conditions of props, and of style parts and their
 * styles, after a prop was renamed or removed.
 */
const replacePropInConditions = (
  codeComponent: CodeComponent,
  from: string,
  to: string | null,
) => {
  if (from === to) return;
  codeComponent.props.forEach((prop) => {
    const condition = prop['x-canvas-visible-if'];
    if (condition) {
      prop['x-canvas-visible-if'] = replacePropInCondition(condition, from, to);
    }
  });
  // The site returns style conditions as JSON.
  const follow = (item: { visible_if?: unknown } | null | undefined) => {
    if (!item?.visible_if) return;
    const condition =
      typeof item.visible_if === 'string'
        ? JSON.parse(item.visible_if)
        : item.visible_if;
    const updated = replacePropInCondition(condition, from, to);
    if (updated) item.visible_if = updated;
    else delete item.visible_if;
  };
  Object.values(codeComponent.styleParts ?? {}).forEach((part) => {
    follow(part);
    Object.values(part.limits ?? {}).forEach(follow);
    if (!Array.isArray(part.styles)) Object.values(part.styles).forEach(follow);
  });
};

export const codeEditorSlice = createSlice({
  name: 'codeEditor',
  initialState,

  reducers: (create) => ({
    initializeCodeEditor: create.reducer(
      (
        state,
        action: PayloadAction<{
          codeComponent: CodeComponent;
          globalAssetLibrary: AssetLibrary;
          brandKit: BrandKit;
          status?: Partial<CodeEditorStatusOptions>;
        }>,
      ) => ({
        // Note that we're starting from the initial state, has `needsAutoSave`
        // set to false.
        // The `setCodeComponent` and `setGlobalAssetLibrary` actions will set
        // `needsAutoSave` to true by default.
        ...initialState,
        codeComponent: {
          ...initialState.codeComponent,
          ...action.payload.codeComponent,
          // Do not use previously compiled code. It will be re-compiled.
          compiledCss: '',
          compiledJs: '',
        },
        globalAssetLibrary: {
          ...initialState.globalAssetLibrary,
          ...action.payload.globalAssetLibrary,
          css: {
            ...initialState.globalAssetLibrary.css,
            ...action.payload.globalAssetLibrary.css,
            // Do not use previously compiled CSS. It will be re-compiled.
            compiled: '',
          },
        },
        brandKit: {
          ...initialState.brandKit,
          ...action.payload.brandKit,
        },
        status: {
          ...initialState.status,
          ...action.payload.status,
        },
        initialPropIds: action.payload.codeComponent.props.map(
          (prop) => prop.id,
        ),
        initialSlotIds: action.payload.codeComponent.slots.map(
          (slot) => slot.id,
        ),
      }),
    ),

    resetCodeEditor: create.reducer(() => initialState),

    setStatus: create.reducer(
      (state, action: PayloadAction<Partial<CodeEditorStatusOptions>>) => ({
        ...state,
        status: { ...state.status, ...action.payload },
      }),
    ),

    /**
     * Sets a property of the code component and sets the `needsAutoSave` status
     * to true by default.
     *
     * @param [0] - The property to set.
     * @param [1] - The value to set.
     * @param [2] - (optional) A partial status object to override the existing status.
     *   By default, auto-save will be set to true.
     */
    setCodeComponentProperty: create.reducer(
      (
        state,
        action: PayloadAction<
          | [keyof CodeComponent, CodeComponent[keyof CodeComponent]]
          | [
              keyof CodeComponent,
              CodeComponent[keyof CodeComponent],
              Partial<CodeEditorStatusOptions>,
            ]
        >,
      ) => ({
        ...state,
        codeComponent: {
          ...state.codeComponent,
          [action.payload[0]]: action.payload[1],
        },
        status: {
          ...state.status, // Use the existing status.
          needsAutoSave: true, // Override auto-save to true.
          ...(action.payload[2] && action.payload[2]), // Override with the new status if provided.
        },
      }),
    ),

    addProp: (state) => {
      state.codeComponent.props.push({
        id: uuidv4(),
        name: '',
        type: 'string',
        example: '',
        format: undefined,
        $ref: undefined,
        derivedType: 'text',
      });
    },
    updateProp: (
      state,
      action: PayloadAction<{
        id: string;
        updates: Partial<CodeComponentProp>;
      }>,
    ) => {
      const { id, updates } = action.payload;
      const propIndex = state.codeComponent.props.findIndex((p) => p.id === id);
      if (propIndex !== -1) {
        const currentProp = state.codeComponent.props[propIndex];
        state.codeComponent.props[propIndex] = {
          ...currentProp,
          ...updates,
        } as CodeComponentProp;
        // Conditions refer to machine names: follow a rename.
        if (updates.name && currentProp.name) {
          replacePropInConditions(
            state.codeComponent,
            getPropMachineName(currentProp.name),
            getPropMachineName(updates.name),
          );
        }
        // Set auto-save to true when updating a prop.
        state.status.needsAutoSave = true;
      }
    },

    removeProp: (
      state,
      action: PayloadAction<{
        propId: string;
      }>,
    ) => {
      const { propId } = action.payload;
      const removed = state.codeComponent.props.find((p) => p.id === propId);
      state.codeComponent.props = state.codeComponent.props.filter(
        (prop) => prop.id !== propId,
      );
      // Conditions cannot refer to a prop that no longer exists.
      if (removed?.name) {
        replacePropInConditions(
          state.codeComponent,
          getPropMachineName(removed.name),
          null,
        );
      }
      state.codeComponent.required = state.codeComponent.required.filter(
        (id) => id !== propId,
      );
      // Set auto-save to true when removing a prop.
      state.status.needsAutoSave = true;
    },

    reorderProps: (
      state,
      action: PayloadAction<{
        oldIndex: number;
        newIndex: number;
      }>,
    ) => {
      const { oldIndex, newIndex } = action.payload;
      const props = state.codeComponent.props;
      const [removed] = props.splice(oldIndex, 1);
      props.splice(newIndex, 0, removed);
      // Set auto-save to true when reordering a prop.
      state.status.needsAutoSave = true;
    },

    toggleRequired: (
      state,
      action: PayloadAction<{
        propId: string;
      }>,
    ) => {
      const { propId } = action.payload;
      const prop = state.codeComponent.props.find((p) => p.id === propId);
      if (!prop) return;

      if (state.codeComponent.required.includes(propId)) {
        state.codeComponent.required = state.codeComponent.required.filter(
          (id) => id !== propId,
        );
      } else {
        state.codeComponent.required.push(propId);
      }
      // Set auto-save to true when toggling required.
      state.status.needsAutoSave = true;
    },

    /**
     * Sets the required prop IDs from an array of prop machine names.
     *
     * Converts name-based required (e.g. from AI or external sources) to
     * the internal ID-based representation by looking up current props.
     */
    setRequiredFromNames: (state, action: PayloadAction<string[]>) => {
      state.codeComponent.required = deserializeRequired(
        state.codeComponent.props,
        action.payload,
      );
      state.status.needsAutoSave = true;
    },

    setEntityFieldExpressions: (
      state,
      action: PayloadAction<{
        propId: string;
        expressions: string[];
      }>,
    ) => {
      const { propId, expressions } = action.payload;
      const prop = state.codeComponent.props.find((p) => p.id === propId);
      if (!prop) {
        return;
      }
      if (expressions.length === 0) {
        delete prop.entityFieldExpressions;
      } else {
        prop.entityFieldExpressions = expressions;
      }
      state.status.needsAutoSave = true;
    },

    addSlot: (state) => {
      state.codeComponent.slots.push({
        id: uuidv4(),
        name: '',
        example: '',
      });
    },

    updateSlot: (
      state,
      action: PayloadAction<{
        id: string;
        updates: Partial<CodeComponentSlot>;
      }>,
    ) => {
      const { id, updates } = action.payload;
      const slotIndex = state.codeComponent.slots.findIndex((s) => s.id === id);
      if (slotIndex !== -1) {
        const currentSlot = state.codeComponent.slots[slotIndex];
        state.codeComponent.slots[slotIndex] = {
          ...currentSlot,
          ...updates,
        } as CodeComponentSlot;
        // Set auto-save to true when updating a slot.
        state.status.needsAutoSave = true;
      }
    },

    removeSlot: (
      state,
      action: PayloadAction<{
        slotId: string;
      }>,
    ) => {
      const { slotId } = action.payload;
      state.codeComponent.slots = state.codeComponent.slots.filter(
        (slot) => slot.id !== slotId,
      );
      // Set auto-save to true when removing a slot.
      state.status.needsAutoSave = true;
    },

    reorderSlots: (
      state,
      action: PayloadAction<{
        oldIndex: number;
        newIndex: number;
      }>,
    ) => {
      const { oldIndex, newIndex } = action.payload;
      const slots = state.codeComponent.slots;
      const [removed] = slots.splice(oldIndex, 1);
      slots.splice(newIndex, 0, removed);
      // Set auto-save to true when reordering a slot.
      state.status.needsAutoSave = true;
    },

    /**
     * Sets a property of the global asset library and sets the `needsAutoSave`
     * status to true by default.
     *
     * @param [0] - The type of asset to set: 'css' or 'js'.
     * @param [1] - The property to set: 'original' or 'compiled'.
     * @param [2] - The value to set.
     * @param [3] - (optional) A partial status object to override the existing status.
     *   By default, auto-save will be set to true.
     */
    setGlobalAssetLibraryProperty: create.reducer(
      (
        state,
        action: PayloadAction<
          | [
              keyof Pick<AssetLibrary, 'css' | 'js'>,
              keyof AssetLibrary['css'] | keyof AssetLibrary['js'],
              string,
            ]
          | [
              keyof Pick<AssetLibrary, 'css' | 'js'>,
              keyof AssetLibrary['css'] | keyof AssetLibrary['js'],
              string,
              Partial<CodeEditorStatusOptions>,
            ]
        >,
      ) => ({
        ...state,
        globalAssetLibrary: {
          ...state.globalAssetLibrary,
          [action.payload[0]]: {
            ...state.globalAssetLibrary[action.payload[0]],
            [action.payload[1]]: action.payload[2],
          },
        },
        status: {
          ...state.status, // Use the existing status.
          needsAutoSave: true, // Override auto-save to true.
          ...(action.payload[3] && action.payload[3]), // Override with the new status if provided.
        },
      }),
    ),

    setBrandKitFonts: create.reducer(
      (
        state,
        action: PayloadAction<
          | [BrandKit['fonts']]
          | [BrandKit['fonts'], Partial<CodeEditorStatusOptions>]
        >,
      ) => ({
        ...state,
        brandKit: {
          ...state.brandKit,
          fonts: action.payload[0],
        },
        status: {
          ...state.status,
          needsAutoSave: false,
          ...(action.payload[1] && action.payload[1]),
        },
      }),
    ),

    setBrandKitColors: create.reducer(
      (
        state,
        action: PayloadAction<
          | [BrandKit['colors']]
          | [BrandKit['colors'], Partial<CodeEditorStatusOptions>]
        >,
      ) => ({
        ...state,
        brandKit: {
          ...state.brandKit,
          colors: action.payload[0],
        },
        status: {
          ...state.status,
          needsAutoSave: false,
          ...(action.payload[1] && action.payload[1]),
        },
      }),
    ),

    setPreviewCompiledJsForSlots: create.reducer(
      (state, action: PayloadAction<string>) => ({
        ...state,
        previewCompiledJsForSlots: action.payload,
      }),
    ),

    addDataFetch: (
      state,
      action: PayloadAction<{ id: string; data: any; error: boolean }>,
    ) => {
      state.codeComponent.dataFetches[action.payload.id] = action.payload;
    },

    clearDataFetches: (state) => {
      state.codeComponent.dataFetches = {};
    },
    setForceRefresh: (state, action: PayloadAction<boolean>) => {
      return {
        ...state,
        forceRefresh: action.payload,
      };
    },
  }),
});

export const selectStatus = (state: RootState) => state.codeEditor.status;

// Select the entire code component (deserialized), or a specific property.
export const selectCodeComponent = <
  K extends keyof CodeComponent | undefined = undefined,
>(
  state: RootState,
  property?: K,
): K extends keyof CodeComponent ? CodeComponent[K] : CodeComponent => {
  if (property) {
    return state.codeEditor.codeComponent[
      property
    ] as K extends keyof CodeComponent ? CodeComponent[K] : CodeComponent;
  }
  return state.codeEditor.codeComponent as K extends keyof CodeComponent
    ? CodeComponent[K]
    : CodeComponent;
};

// Curried selector to select a specific property of the code component.
export const selectCodeComponentProperty =
  <K extends keyof CodeComponent>(property: K) =>
  (state: RootState) =>
    selectCodeComponent(state, property);

export const selectCodeComponentSerialized = createSelector(
  [(state: RootState) => selectCodeComponent(state)],
  (codeComponent): CodeComponentSerialized => ({
    machineName: codeComponent.machineName,
    name: codeComponent.name,
    status: codeComponent.status,
    props: serializeProps(codeComponent.props),
    required: serializeRequired(codeComponent.props, codeComponent.required),
    slots: serializeSlots(codeComponent.slots),
    sourceCodeJs: codeComponent.sourceCodeJs,
    sourceCodeCss: codeComponent.sourceCodeCss,
    compiledJs: codeComponent.compiledJs,
    compiledCss: codeComponent.compiledCss,
    importedJsComponents: codeComponent.importedJsComponents,
    dataDependencies: serializeDataDependencies(
      codeComponent.props,
      codeComponent.dataDependencies,
    ),
    // Unknown (a draft saved before styles existed) is left out, so the
    // server keeps what the component accepts.
    ...(codeComponent.styles !== undefined && { styles: codeComponent.styles }),
    // Sent back so conditions follow renamed and removed props.
    ...(codeComponent.styleParts !== undefined && {
      styleParts: authoredStyleParts(codeComponent.styleParts),
    }),
    ...getTranslatableStringsPayload(codeComponent.sourceCodeJs),
  }),
);

// Select the entire global asset library, or a specific property.
export const selectGlobalAssetLibrary = <T = AssetLibrary>(
  state: RootState,
  properties?: ['css' | 'js', 'original' | 'compiled'] | 'css' | 'js',
): T => {
  if (!properties) {
    return state.codeEditor.globalAssetLibrary as T;
  }

  if (typeof properties === 'string') {
    return state.codeEditor.globalAssetLibrary[properties] as T;
  }
  if (state.codeEditor.globalAssetLibrary[properties[0]] === null) {
    return '' as T;
  }

  return (state.codeEditor.globalAssetLibrary[properties[0]][properties[1]] ??
    '') as T;
};

// Curried selector to select a specific CSS or JS property of the global asset
// library.
export const selectGlobalAssetLibraryProperty =
  (properties: ['css' | 'js', 'original' | 'compiled']) => (state: RootState) =>
    selectGlobalAssetLibrary<
      AssetLibrary[(typeof properties)[0]][(typeof properties)[1]]
    >(state, properties);

export const selectBrandKit = <T = BrandKit>(
  state: RootState,
  property?: keyof BrandKit,
): T => {
  if (!property) {
    return state.codeEditor.brandKit as T;
  }

  return state.codeEditor.brandKit[property] as T;
};

export const selectPreviewCompiledJsForSlots = (state: RootState) =>
  state.codeEditor.previewCompiledJsForSlots;

export const selectForceRefresh = (state: RootState) =>
  state.codeEditor.forceRefresh;

export const selectSavedPropIds = (state: RootState) =>
  state.codeEditor.initialPropIds;

export const selectInitialSlotIds = (state: RootState) =>
  state.codeEditor.initialSlotIds;

export const {
  initializeCodeEditor,
  resetCodeEditor,
  setStatus,
  setCodeComponentProperty,
  setGlobalAssetLibraryProperty,
  setBrandKitFonts,
  setBrandKitColors,
  addProp,
  updateProp,
  removeProp,
  reorderProps,
  toggleRequired,
  setRequiredFromNames,
  setEntityFieldExpressions,
  addSlot,
  updateSlot,
  removeSlot,
  reorderSlots,
  setPreviewCompiledJsForSlots,
  addDataFetch,
  clearDataFetches,
  setForceRefresh,
} = codeEditorSlice.actions;

export default codeEditorSlice;
