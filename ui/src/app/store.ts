import undoable from 'redux-undo';
import { v4 as uuidv4 } from 'uuid';
import { combineSlices, configureStore } from '@reduxjs/toolkit';
import { setupListeners } from '@reduxjs/toolkit/query';

import {
  currentUndoGroup,
  resetPageDataFollowUps,
  styleUndoGroup,
  takePageDataFollowUp,
  undoGroupLabel,
} from '@/app/undoGroup';
import { publishReviewSlice } from '@/components/review/PublishReview.slice';
import codeEditorSlice from '@/features/code-editor/codeEditorSlice';
import { configurationSlice } from '@/features/configuration/configurationSlice';
import { queryErrorSlice } from '@/features/error-handling/queryErrorSlice';
import { extensionsSlice } from '@/features/extensions/extensionsSlice';
import { formStateSlice } from '@/features/form/formStateSlice';
import {
  layoutModelReducer,
  restoreServerStyles,
  setCapabilities,
  setInitialized,
  setInitialLayoutModel,
  setPreviewSlotOverrides,
  setTranslations,
  setUpdatePreview,
} from '@/features/layout/layoutModelSlice';
import { optimisticPreviewListener } from '@/features/layout/preview/optimisticPreviewListener';
import { notificationsSlice } from '@/features/notifications/notificationsSlice';
import {
  externalUpdateComplete,
  pageDataOwnerReducer,
  pageDataReducer,
  resetPageData,
  setInitialPageData,
  setPageData,
} from '@/features/pageData/pageDataSlice';
import { previewSlice } from '@/features/pagePreview/previewSlice';
import { personalizationSlice } from '@/features/personalization/personalizationSlice';
import { codeComponentDialogSlice } from '@/features/ui/codeComponentDialogSlice';
import { dialogSlice } from '@/features/ui/dialogSlice';
import { primaryPanelSlice } from '@/features/ui/primaryPanelSlice';
import {
  clearUndoRedoHistory,
  performUndoOrRedo,
  pushUndo,
  setLatestUndoRedoActionId,
  uiSlice,
} from '@/features/ui/uiSlice';
import { assetLibraryApi } from '@/services/assetLibrary';
import { brandKitApi } from '@/services/brandKit';
import { componentAndLayoutApi } from '@/services/componentAndLayout';
import { componentInstanceFormApi } from '@/services/componentInstanceForm';
import { contentApi } from '@/services/content';
import { contentEntityReferenceApi } from '@/services/contentEntityReferenceApi';
import { extensionsApi } from '@/services/extensions';
import { headlessComponentSyncApi } from '@/services/headlessComponentSync';
import { headlessFrontendsApi } from '@/services/headlessFrontends';
import { notificationsApi } from '@/services/notificationsApi';
import { pageDataFormApi } from '@/services/pageDataForm';
import { pageVariantsApi } from '@/services/pageVariants';
import { patternApi } from '@/services/patterns';
import { pendingChangesApi } from '@/services/pendingChangesApi';
import { personalizationApi } from '@/services/personalization';
import { previewApi } from '@/services/preview';
import { slotFieldsApi } from '@/services/slotFields';
import { stylesApi } from '@/services/styles';
import { rtkQueryErrorHandler } from '@/utils/rtkQuery-error';

import type { Action, Middleware, ThunkAction } from '@reduxjs/toolkit';
import type { UnknownAction } from 'redux';
import type { UndoGroupMeta } from '@/app/undoGroup';
import type { LayoutModelSliceState } from '@/features/layout/layoutModelSlice';
import type { PageDataState } from '@/features/pageData/pageDataSlice';
import type { UndoRedoStackItem, UndoRedoType } from '@/features/ui/uiSlice';

// Reducer enhancer to decorate undoable aware reducers and unset future state
// if an action is performed on another undoable slice.
// @see https://redux.js.org/usage/implementing-undo-history#meet-reducer-enhancers
// @see https://en.wikipedia.org/wiki/History_Eraser
const historyEraser = <T>(
  reducer: any,
  thisType: UndoRedoType,
  forceStateOnUndoRedo: Partial<T> = {},
) => {
  return (state: any, action: UnknownAction, ...slices: any[]) => {
    // Pass through to the inner (undoable) reducer.
    const newState = reducer(state, action, ...slices);
    const type = action.type;
    if (
      type === 'ui/pushUndo' &&
      action.payload !== null &&
      typeof action.payload === 'object' &&
      'targetSlice' in action.payload &&
      (action.payload as UndoRedoStackItem).targetSlice !== thisType &&
      newState.future.length > 0
    ) {
      // Discard the future (redo) states for this slice as we've moved into a
      // future state for another slice.
      // E.g. If this reducer is applied to the 'pageData' slice, but we've
      // pushed 'layoutModel' to the undo stack, then any future (redo) state
      // for this slice is no longer valid.
      // Without this historyEraser, slices would retain their future state when
      // they are not needed or reachable.
      return { ...newState, future: [] };
    }
    if (
      !type.startsWith(`${thisType}/`) &&
      !type.startsWith(`@@redux-undo/${thisType}`)
    ) {
      return newState;
    }
    // For actions in this slice we want to force a certain undo/redo state.
    return {
      ...newState,
      past: newState.past.map((i: T) => ({ ...i, ...forceStateOnUndoRedo })),
      future: newState.future.map((i: T) => ({
        ...i,
        ...forceStateOnUndoRedo,
      })),
    };
  };
};

// Consecutive changes in one undo group merge into one undo step.
// @see undoRedoActionIdMiddleware
const groupByUndoGroup = (action: Action) =>
  (action as Action & { meta?: UndoGroupMeta }).meta?.undoGroup ?? null;

// `combineSlices` automatically combines the reducers using
// their `reducerPath`s, therefore we no longer need to call `combineReducers`.
const rootReducer = combineSlices(
  {
    layoutModel: historyEraser<LayoutModelSliceState>(
      undoable(layoutModelReducer, {
        undoType: '@@redux-undo/layoutModel_UNDO',
        redoType: '@@redux-undo/layoutModel_REDO',
        clearHistoryType: '@@redux-undo/layoutModel_CLEAR_HISTORY',
        // Keep in sync with the actions undoRedoActionIdMiddleware ignores, so
        // each item on the ui slice's undo stack has a history entry here.
        filter: (action) =>
          action.type !== setInitialLayoutModel.type &&
          action.type !== setInitialized.type &&
          action.type !== setTranslations.type &&
          action.type !== setPreviewSlotOverrides.type &&
          action.type !== setCapabilities.type &&
          action.type !== restoreServerStyles.type &&
          action.type !== setUpdatePreview.type,
        groupBy: groupByUndoGroup,
        // A filtered action still changes the present state. Without syncing,
        // the next action of any slice is stored as a duplicate history entry
        // that the undo/redo stack in the ui slice does not track, so undo
        // appears to do nothing. For example: setPreviewSlotOverrides after
        // every template preview update.
        syncFilter: true,
      }),
      'layoutModel',
      // We want any redo/undo actions to trigger a preview update from the
      // server.
      { updatePreview: true },
    ),
    pageData: historyEraser<PageDataState>(
      undoable(pageDataReducer, {
        undoType: '@@redux-undo/pageData_UNDO',
        redoType: '@@redux-undo/pageData_REDO',
        clearHistoryType: '@@redux-undo/pageData_CLEAR_HISTORY',
        filter: (action, currentState, previousHistory) => {
          const { present } = previousHistory;
          return (
            Object.keys(present).length > 0 &&
            action.type !== setInitialPageData.type &&
            action.type !== resetPageData.type &&
            // Clears the flag that a form field read an external update. It
            // changes no value, so it is not an undo step.
            action.type !== externalUpdateComplete.type
          );
        },
        // Without syncing, the next change stores the state from before a
        // filtered action, so undo and redo would restore a cleared
        // externalUpdates flag, and the field would then clear it again.
        syncFilter: true,
        groupBy: groupByUndoGroup,
      }),
      'pageData',
    ),
    pageDataOwner: pageDataOwnerReducer,
  },
  patternApi,
  pageVariantsApi,
  assetLibraryApi,
  brandKitApi,
  headlessComponentSyncApi,
  headlessFrontendsApi,
  personalizationApi,
  componentAndLayoutApi,
  previewApi,
  componentInstanceFormApi,
  pageDataFormApi,
  extensionsApi,
  configurationSlice,
  primaryPanelSlice,
  dialogSlice,
  codeComponentDialogSlice,
  uiSlice,
  formStateSlice,
  extensionsSlice,
  notificationsApi,
  notificationsSlice,
  pendingChangesApi,
  publishReviewSlice,
  contentApi,
  contentEntityReferenceApi,
  slotFieldsApi,
  stylesApi,
  codeEditorSlice,
  previewSlice,
  queryErrorSlice,
  personalizationSlice,
);
// Infer the `RootState` type from the root reducer
export type RootState = ReturnType<typeof rootReducer>;

// Middleware to add unique ID to undo/redo actions and store it.
const undoRedoActionIdMiddleware: Middleware<{}, RootState> =
  (store) => (next) => (action) => {
    const type = (action as Action).type;
    // If the action being performed is an UNDO or REDO action we need to move
    // items between the undo and redo stacks.
    const matchesUndoRedo = type.match(/@@redux-undo\/[^_]+_(UNDO|REDO)/);
    if (matchesUndoRedo && matchesUndoRedo.length === 2) {
      const id = uuidv4();
      const [, undoOrRedo] = matchesUndoRedo;
      store.dispatch(performUndoOrRedo(undoOrRedo === 'UNDO'));
      store.dispatch(setLatestUndoRedoActionId(id));
      return next({
        ...(action as Action),
        meta: {
          id,
        },
      });
    }
    // If the action being performed is a CLEAR_HISTORY action we need to clear
    // the undo and redo stacks and reset the latestUndoRedoActionId in the uiSlice.
    const matchesClear = type.match(/@@redux-undo\/[^_]+_CLEAR_HISTORY/);
    if (matchesClear && matchesClear.length === 1) {
      store.dispatch(clearUndoRedoHistory());
      resetPageDataFollowUps();
      return next(action);
    }
    if (
      type === setUpdatePreview.type ||
      type === setInitialLayoutModel.type ||
      type === setTranslations.type ||
      type === setPreviewSlotOverrides.type ||
      type === setCapabilities.type ||
      type === restoreServerStyles.type ||
      type === setInitialPageData.type ||
      type === resetPageData.type ||
      type === externalUpdateComplete.type ||
      type === setInitialized.type
    ) {
      // Ignore actions that initialize or reset editor state outside user
      // edits, or reconcile it with the server. They should not appear in the
      // user-facing undo/redo history. Keep this list in step with the
      // layoutModel and pageData `filter` above.
      return next(action);
    }
    const [slice] = type.split('/');
    // The undo step's label, shown on the Undo and Redo buttons.
    let label = (action as Action & { meta?: UndoGroupMeta }).meta?.undoLabel;
    // A layoutModel change in an undo group merges into the previous undo step
    // when that step has the same group, so it adds no undo stack entry.
    // The group comes from the action's meta, from runInUndoGroup(), or, for
    // rapid changes to the same style, from styleUndoGroup().
    // Only layoutModel actions join these groups. A pageData change, such as
    // a title the assistant set, stays its own undo step.
    // @see app/undoGroup.ts
    if (slice === 'layoutModel') {
      const historyGroup = store.getState().layoutModel.group;
      const typedAction = action as Action & { meta?: UndoGroupMeta };
      const group =
        typedAction.meta?.undoGroup ??
        currentUndoGroup() ??
        styleUndoGroup(typedAction, historyGroup)?.group;
      if (group) {
        action = {
          ...typedAction,
          meta: { ...typedAction.meta, undoGroup: group },
        };
        if (group === historyGroup) {
          return next(action);
        }
        label ??= undoGroupLabel(group);
      }
    }
    if (slice === 'pageData') {
      const { present, group: historyGroup } = store.getState().pageData;
      const typedAction = action as Action & {
        meta?: UndoGroupMeta;
        payload?: Record<string, unknown>;
      };
      const followUp =
        type === setPageData.type &&
        takePageDataFollowUp(typedAction.payload ?? {}, historyGroup);
      // redux-undo stores no step for an action that leaves the state
      // unchanged, such as a field writing the value it already has.
      if (pageDataReducer(present, action as UnknownAction) === present) {
        return next(action);
      }
      // Each pageData change gets a group of its own, so that a follow-up
      // value, such as the path alias generated from a changed title, can
      // join its step. A follow-up value is a step of its own when another
      // pageData change, an undo or a redo came after the change it follows
      // from.
      const group = followUp ? historyGroup : `pageData:${uuidv4()}`;
      action = {
        ...typedAction,
        meta: { ...typedAction.meta, undoGroup: group },
      };
      if (group === historyGroup) {
        return next(action);
      }
    }
    if (slice === 'layoutModel' || slice === 'pageData') {
      // Get current route from state and push undo with route snapshot.
      const state = store.getState();
      const currentRoute = state.ui.currentRoute;
      store.dispatch(
        pushUndo({
          targetSlice: slice as UndoRedoType,
          routeSnapshot: currentRoute,
          ...(label && { label }),
          ...(import.meta.env.DEV &&
            import.meta.env.TEST === false && {
              // Add debug info for the action that triggered the undo/redo,
              // only in development mode.
              debugInfoAction: action as Action,
            }),
        }),
      );
    }
    return next(action);
  };

// The store setup is wrapped in `makeStore` to allow reuse
// when setting up tests that need the same store config
export const makeStore = (preloadedState?: Partial<RootState>) => {
  const store = configureStore({
    reducer: rootReducer,
    // Adding the api middleware enables caching, invalidation, polling,
    // and other useful features of `rtk-query`.
    middleware: (getDefaultMiddleware) => {
      return getDefaultMiddleware().concat(
        patternApi.middleware,
        pageVariantsApi.middleware,
        assetLibraryApi.middleware,
        brandKitApi.middleware,
        headlessComponentSyncApi.middleware,
        headlessFrontendsApi.middleware,
        personalizationApi.middleware,
        componentAndLayoutApi.middleware,
        previewApi.middleware,
        componentInstanceFormApi.middleware,
        pageDataFormApi.middleware,
        extensionsApi.middleware,
        notificationsApi.middleware,
        undoRedoActionIdMiddleware,
        optimisticPreviewListener.middleware,
        pendingChangesApi.middleware,
        contentApi.middleware,
        contentEntityReferenceApi.middleware,
        slotFieldsApi.middleware,
        stylesApi.middleware,
        rtkQueryErrorHandler, // Add the error handling middleware
      );
    },
    ...(import.meta.env.DEV && {
      // Configuration passed to Redux DevTools.
      // @see https://github.com/reduxjs/redux-devtools/blob/main/extension/docs/API/Arguments.md
      devTools: {
        actionsDenylist: [
          // Do not include actions from RTK Query in the logs. They are
          // usually not useful for debugging, and can be very verbose.
          '.*Api/.*',
          '__rtkq',
          // The following actions from the UI slice can fill up the list of
          // actions very quickly. It's better to comment out the following
          // lines when they're specifically needed for debugging.
          'ui/setIsPanning',
          'ui/setHoveredComponent',
          'ui/unsetHoveredComponent',
        ],
      },
    }),
    preloadedState,
  });
  // configure listeners using the provided defaults
  // optional, but required for `refetchOnFocus`/`refetchOnReconnect` behaviors
  setupListeners(store.dispatch);
  return store;
};

// Infer the type of `store`
export type AppStore = ReturnType<typeof makeStore>;
// Infer the `AppDispatch` type from the store itself
export type AppDispatch = AppStore['dispatch'];
export type AppThunk<ThunkReturnType = void> = ThunkAction<
  ThunkReturnType,
  RootState,
  unknown,
  Action
>;
