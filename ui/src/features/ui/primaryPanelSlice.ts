import { createAppSlice } from '@/app/createAppSlice';

import type { PayloadAction } from '@reduxjs/toolkit';

const PANEL_STATE_KEY = 'canvas_panel_state';

// Try to load initial state from localStorage.
const loadSavedState = (): Partial<PrimaryPanelState> => {
  try {
    const saved = localStorage.getItem(PANEL_STATE_KEY);
    if (saved) {
      return JSON.parse(saved);
    }
  } catch (e) {
    console.warn('Failed to load panel state from localStorage:', e);
  }
  return {};
};

/**
 * Which tools the Canvas UI shows.
 *
 * "edit" is for working on content. "build" adds the tools that shape the site
 * for everyone: code components, templates, the brand kit and headless
 * frontends.
 *
 * @see \Drupal\canvas\Controller\CanvasController (the permission flags)
 */
export type WorkspaceMode = 'edit' | 'build';

/**
 * Side panels that only show in "build" mode.
 */
export const BUILD_PANELS = ['code', 'templates', 'brandKit'];

export interface PrimaryPanelState {
  activePanel: string;
  // NULL until the user picks a mode; the default then depends on permissions.
  mode: WorkspaceMode | null;
  isHidden: boolean;
  aiPanelOpen: boolean;
  manageLibraryTab: string | null;
}

export enum LayoutItemType {
  PATTERN = 'pattern',
  COMPONENT = 'component',
  DYNAMIC = 'dynamicComponent',
  CODE = 'code',
  COLOR = 'color',
  UNDEFINED = 'undefined',
}

const savedState = loadSavedState();

const initialState: PrimaryPanelState = {
  activePanel: savedState.activePanel || '',
  mode: savedState.mode ?? null,
  isHidden: false,
  aiPanelOpen: false,
  manageLibraryTab: null,
};

// Temporary workaround to persist primary panel state when switching between entities until
// we can use routing without full page reloads. It only remembers 'pages' or 'templates' as the active panel.
const saveToLocalStorage = (state: PrimaryPanelState) => {
  try {
    const dataToSave = {
      activePanel:
        state.activePanel === 'templates' || state.activePanel === 'pages'
          ? state.activePanel
          : '',
      mode: state.mode,
    };
    localStorage.setItem(PANEL_STATE_KEY, JSON.stringify(dataToSave));
  } catch (e) {
    console.warn('Failed to save panel state to localStorage:', e);
  }
};

export const primaryPanelSlice = createAppSlice({
  name: 'primaryPanel',
  // `createSlice` will infer the state type from the `initialState` argument
  initialState,
  // The `reducers` field lets us define reducers and generate associated actions
  reducers: (create) => ({
    setActivePanel: create.reducer((state, action: PayloadAction<string>) => {
      state.activePanel = action.payload;
      // Opening a "build" panel from anywhere (e.g. the color picker's brand
      // kit link) switches to "build" mode, where that panel can show.
      if (BUILD_PANELS.includes(action.payload)) {
        state.mode = 'build';
      }
      saveToLocalStorage(state);
    }),
    setMode: create.reducer((state, action: PayloadAction<WorkspaceMode>) => {
      state.mode = action.payload;
      saveToLocalStorage(state);
    }),
    unsetActivePanel: create.reducer((state) => {
      state.activePanel = '';
      saveToLocalStorage(state);
    }),
    setAiPanelOpen: create.reducer((state) => {
      state.aiPanelOpen = true;
    }),
    setAiPanelClosed: create.reducer((state) => {
      state.aiPanelOpen = false;
    }),
    setLibraryTab: create.reducer((state, action: PayloadAction<string>) => {
      state.manageLibraryTab = action.payload;
    }),
  }),
  selectors: {
    selectActivePanel: (primaryPanel): string => {
      return primaryPanel.activePanel;
    },
    selectAiPanelOpen: (primaryPanel): boolean => {
      return primaryPanel.aiPanelOpen;
    },
    selectLibraryTab: (primaryPanel): string | null => {
      return primaryPanel.manageLibraryTab;
    },
    selectMode: (primaryPanel): WorkspaceMode | null => {
      return primaryPanel.mode;
    },
  },
});

// Action creators are generated for each case reducer function.
export const {
  setActivePanel,
  setMode,
  unsetActivePanel,
  setAiPanelOpen,
  setAiPanelClosed,
  setLibraryTab,
} = primaryPanelSlice.actions;

// Selectors returned by `slice.selectors` take the root state as their first argument.
export const {
  selectActivePanel,
  selectAiPanelOpen,
  selectLibraryTab,
  selectMode,
} = primaryPanelSlice.selectors;
