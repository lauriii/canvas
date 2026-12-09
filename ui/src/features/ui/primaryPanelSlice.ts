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

export interface PrimaryPanelState {
  activePanel: string;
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
    };
    localStorage.setItem(PANEL_STATE_KEY, JSON.stringify(dataToSave));
  } catch (e) {
    console.warn('Failed to save panel state to localStorage:', e);
  }
};

/**
 * Navigation state that keeps the open side panel on the route it leads to.
 *
 * Routes that open their own panel when they load, such as the code editor's
 * Code panel, leave it open instead.
 */
export interface KeepPanelNavigationState {
  canvasKeepPanel: true;
}

/**
 * Whether navigation state keeps the open side panel.
 */
export const keepsActivePanel = (state: unknown): boolean =>
  !!state &&
  typeof state === 'object' &&
  (state as Partial<KeepPanelNavigationState>).canvasKeepPanel === true;

export const primaryPanelSlice = createAppSlice({
  name: 'primaryPanel',
  // `createSlice` will infer the state type from the `initialState` argument
  initialState,
  // The `reducers` field lets us define reducers and generate associated actions
  reducers: (create) => ({
    setActivePanel: create.reducer((state, action: PayloadAction<string>) => {
      // Opening the Library opens its default tab, unless a tab is chosen
      // after this.
      // @see Library
      if (action.payload === 'library' && state.activePanel !== 'library') {
        state.manageLibraryTab = null;
      }
      state.activePanel = action.payload;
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
  },
});

// Action creators are generated for each case reducer function.
export const {
  setActivePanel,
  unsetActivePanel,
  setAiPanelOpen,
  setAiPanelClosed,
  setLibraryTab,
} = primaryPanelSlice.actions;

// Selectors returned by `slice.selectors` take the root state as their first argument.
export const { selectActivePanel, selectAiPanelOpen, selectLibraryTab } =
  primaryPanelSlice.selectors;
