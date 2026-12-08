import { useCallback } from 'react';
import { createSelector } from '@reduxjs/toolkit';
import { createApi } from '@reduxjs/toolkit/query/react';

import { setPostPreviewCompleted } from '@/components/review/PublishReview.slice';
import {
  setLayoutModel,
  setTranslations,
} from '@/features/layout/layoutModelSlice';
import { previewEditCount } from '@/features/layout/preview/previewEdits';
import {
  setHtml,
  setSnapshotHTML,
  setSnapshotTitle,
} from '@/features/pagePreview/previewSlice';
import {
  baseQueryWithAutoSaves,
  clearCanvasLayoutRequestIfIdle,
  popCanvasLayoutRequest,
  pushCanvasLayoutRequest,
} from '@/services/baseQuery';
import {
  componentAndLayoutApi,
  usePostPatternLayoutMutation,
  usePostTemplateLayoutMutation,
} from '@/services/componentAndLayout';
import { pendingChangesApi } from '@/services/pendingChangesApi';
import { handleAutoSavesHashUpdate } from '@/utils/autoSaves';
import { getEntityTitle } from '@/utils/entityTitle';

import type { AppStore, RootState } from '@/app/store';
import type {
  ComponentModel,
  EvaluatedComponentModel,
  PropSource,
  ResolvedValues,
} from '@/features/layout/layoutModelSlice';
import type { EditorFrameContext } from '@/features/ui/uiSlice';
import type { ConflictError } from '@/services/pendingChangesApi';
import type { AutoSavesHash } from '@/types/AutoSaves';
import type { InputUIData } from '@/types/Form';

export type UpdateComponentResultType = {
  html: string;
  layout: any;
  model: any;
  autoSaves: AutoSavesHash;
  errors?: Array<ConflictError>;
};

export type UpdateComponentQueryArg = {
  type: EditorFrameContext;
  componentInstanceUuid: string;
  componentType: string;
  model: Omit<ComponentModel, 'name'> | Omit<EvaluatedComponentModel, 'name'>;
};

export const previewApi = createApi({
  reducerPath: 'previewApi',
  baseQuery: baseQueryWithAutoSaves,
  endpoints: (builder) => ({
    postPreview: builder.mutation<
      { html: string; autoSaves: AutoSavesHash },
      {
        entityType: string;
        entityId: string;
        layout: any;
        model: any;
        entity_form_fields: any;
      }
    >({
      query: ({ entityType, entityId, ...body }) => ({
        url: `canvas/api/v0/layout/${entityType}/${entityId}`,
        method: 'POST',
        body,
      }),
      async onQueryStarted(arg, { dispatch, queryFulfilled }) {
        const editsAtRequest = previewEditCount();
        pushCanvasLayoutRequest();
        try {
          const { data, meta } = await queryFulfilled;
          const { html, autoSaves } = data;
          dispatch(
            pendingChangesApi.util.invalidateTags([
              { type: 'PendingChanges', id: 'LIST' },
            ]),
          );
          dispatch(setHtml(html, editsAtRequest));
          handleAutoSavesHashUpdate(dispatch, autoSaves, meta);
          previewSuccessCount++;
          dispatch(setPostPreviewCompleted(true));
        } catch (error) {
          // A failed preview may be followed moments later by a successful one
          // (e.g. the user keeps editing). Capture the success count at the
          // time of failure and re-throw only if no successful request has
          // completed by the time the delay expires.
          const successCountAtFailure = previewSuccessCount;
          setTimeout(() => {
            if (previewSuccessCount === successCountAtFailure) {
              throw error;
            }
          }, 5000);
        } finally {
          popCanvasLayoutRequest();
        }
      },
    }),
    // Snapshot preview updates the preview frame without changing the active
    // model in the UI.
    getSnapshotPreview: builder.query<
      {
        html: string;
        entity_form_fields?: Record<string, unknown>;
        translations?: Record<string, any>;
      },
      {
        entityType: string;
        entityId: string;
        language: string;
        isTemplate?: boolean;
        templateInfo?: { bundle?: string; viewMode?: string };
      }
    >({
      query: ({ entityType, entityId, language, isTemplate, templateInfo }) => {
        // Request the translation via the `canvas_preview_langcode` query
        // parameter. The backend routes the request through the site's
        // configured language negotiation — redirecting when needed — so the
        // right translation is served regardless of the negotiation method.
        const path = isTemplate
          ? `canvas/api/v0/layout-content-template/${entityType}.${templateInfo?.bundle}.${templateInfo?.viewMode}/${entityId}`
          : `canvas/api/v0/layout/${entityType}/${entityId}`;
        const url = language
          ? `${path}?canvas_preview_langcode=${encodeURIComponent(language)}`
          : path;
        return { url, method: 'GET' };
      },
      async onQueryStarted(arg, { dispatch, queryFulfilled }) {
        try {
          const { data } = await queryFulfilled;
          const { html, entity_form_fields, translations } = data;
          // Update the snapshot HTML for preview-only display.
          dispatch(setSnapshotHTML(html));
          // Update the snapshot title for the translated page title display.
          const title = getEntityTitle(
            arg.entityType,
            (entity_form_fields as Record<string, string>) || {},
          );
          dispatch(setSnapshotTitle(title || ''));
          // Update translations for template component overrides.
          if (translations) {
            dispatch(setTranslations(translations));
          }
        } catch {
          // Error is handled by the component.
        }
      },
    }),
    updateComponent: builder.mutation<
      UpdateComponentResultType,
      UpdateComponentQueryArg
    >({
      query: ({ type, ...body }) => {
        let url = '';
        if (type === 'entity') {
          url = 'canvas/api/v0/layout/{entity_type}/{entity_id}';
        } else if (type === 'template') {
          url =
            'canvas/api/v0/layout-content-template/{entity_type}.{template_bundle}.{template_view_mode}/{entity_id}';
        } else if (type === 'pattern') {
          url = 'canvas/api/v0/layout-pattern/{entity_id}';
        }
        return {
          url,
          method: 'PATCH',
          body,
        };
      },
      async onQueryStarted(body, { dispatch, getState, queryFulfilled }) {
        const editsAtRequest = previewEditCount();
        // Force any ajax calls to wait.
        pushCanvasLayoutRequest();
        let data: any;
        let meta: any;
        try {
          ({ data, meta } = await queryFulfilled);
        } catch {
          // If the request fails (e.g. the server rejects an invalid field
          // value), we must still release the lock so that subsequent Drupal
          // AJAX calls are not permanently blocked.
          // @see https://www.drupal.org/project/canvas/issues/3579026
          return;
        } finally {
          // Tell ajax calls they're good to go regardless of success/failure.
          popCanvasLayoutRequest();
        }
        const { html, layout, model, autoSaves } = data;
        dispatch(
          pendingChangesApi.util.invalidateTags([
            { type: 'PendingChanges', id: 'LIST' },
          ]),
        );
        // Clear any stale snapshot (e.g. from a prior language/template preview)
        // so selectPreviewHtml returns this fresh editor html instead of the
        // preview snapshot, which selectPreviewHtml prefers while set.
        dispatch(setSnapshotHTML(''));
        dispatch(setSnapshotTitle(''));
        // A render requested while this one was in flight, e.g. for a move,
        // was built from a model without its prop value, so no later render
        // may show it. Once a render built from the store and requested after
        // the edits made since this request has been received, those edits
        // no longer make this html stale. It matches the layout and model set
        // below.
        const { renderedEdits } = (getState() as RootState).preview;
        dispatch(setHtml(html, Math.max(editsAtRequest, renderedEdits), true));
        handleAutoSavesHashUpdate(dispatch, autoSaves, meta);
        // Pass update preview false to prevent a subsequent preview update,
        // we have the data here.
        dispatch(setLayoutModel({ layout, model, updatePreview: false }));
      },
    }),
  }),
});

export const {
  usePostPreviewMutation,
  useGetSnapshotPreviewQuery,
  useUpdateComponentMutation,
} = previewApi;

let lastBody = {};
/**
 * A hook that wraps useUpdateComponentMutation with a simpler interface.
 *
 * Instead of manually constructing the full UpdateComponentQueryArg at every
 * call site, consumers pass only the model payload. The hook derives
 * `type`, `componentInstanceUuid`, and `componentType` from `inputUIData`.
 *
 * @param inputUIData - The return value of useInputUIData().
 */
export const usePatchComponent = () => {
  const [updateComponent] = useUpdateComponentMutation();

  return (
    inputUIData: InputUIData,
    model: UpdateComponentQueryArg['model'],
  ) => {
    const {
      selectedComponent,
      selectedComponentType,
      version,
      editorFrameContext,
    } = inputUIData;

    const arg = {
      type: editorFrameContext,
      componentInstanceUuid: selectedComponent,
      componentType: `${selectedComponentType}@${version}`,
      model,
    };

    // Prevent duplicate requests
    const stringBody = JSON.stringify(arg);
    if (stringBody === lastBody) {
      clearCanvasLayoutRequestIfIdle();
      // Return a resolved promise to mimic successful completion
      return Promise.resolve({ data: undefined }) as any;
    }
    lastBody = stringBody;
    return updateComponent(arg);
  };
};

/**
 * A targeted variant of usePatchComponent for the common case of updating a
 * single prop on the current component.
 *
 * The caller provides only the prop name and its new source/resolved values.
 * The hook spreads the existing model's source and resolved, overriding just
 * the named prop — avoiding the repetitive spread boilerplate at every call
 * site.
 *
 * Only valid for EvaluatedComponentModel instances (components with source
 * data). Returns null without patching if the current model is not evaluated.
 */
export const usePatchProp = () => {
  const [updateComponent] = useUpdateComponentMutation();

  return (
    inputUIData: InputUIData,
    propName: string,
    sourceValue: PropSource | PropSource['value'],
    resolvedValue: ResolvedValues[string],
  ) => {
    const {
      selectedComponent,
      selectedComponentType,
      version,
      editorFrameContext,
      model,
    } = inputUIData;

    const selectedModel = model?.[selectedComponent];
    if (!selectedModel || !('source' in selectedModel)) {
      return null;
    }

    return updateComponent({
      type: editorFrameContext,
      componentInstanceUuid: selectedComponent,
      componentType: `${selectedComponentType}@${version}`,
      model: {
        source: {
          ...selectedModel.source,
          [propName]: sourceValue,
        },
        resolved: {
          ...selectedModel.resolved,
          [propName]: resolvedValue,
        },
      },
    });
  };
};

// A selector that returns the current updateComponent mutation loading state
// given a component ID.
// For each API endpoint, RTK Query makes a .select method available allowing
// you to select the current state given a cache key. This returns a new
// function every time. As a result we must use createSelector to memoize it.
// @see https://redux-toolkit.js.org/rtk-query/usage/usage-without-react-hooks
const createUpdateComponentSelector = createSelector(
  (componentInstanceId: string) => componentInstanceId,
  (componentInstanceId) =>
    previewApi.endpoints.updateComponent.select({
      fixedCacheKey: componentInstanceId,
      requestId: undefined,
    }),
);

type PostPreviewResult = { html: string; autoSaves: AutoSavesHash };
type PostPreviewArg = {
  layout: any;
  model: any;
  entity_form_fields: any;
  entityId: string;
  entityType: string;
};

// Incremented each time a postPreview request completes successfully.
// Used to detect whether an error has been superseded by a later success.
let previewSuccessCount = 0;

/**
 * Creates a queue that sends an editor context's layout saves one at a time.
 *
 * The server applies saves in the order they arrive, so saves sent in parallel
 * can arrive out of order, and an older layout would overwrite a newer one.
 * While a save is in flight, a new one waits, and only the newest waiting save
 * is sent when it finishes. Each save holds the whole layout, so a waiting save
 * that a newer one replaces is outdated: it is never sent and never settles.
 * Each save names its target in its argument, because the editor may show
 * another entity by the time the save is sent.
 */
export const createLayoutSaveQueue = () => {
  let active: Promise<unknown> | null = null;
  // Identifies the newest waiting save.
  let pending: object | null = null;
  return {
    async send<Result>(request: () => Promise<Result>): Promise<Result> {
      const save = {};
      pending = save;
      while (active) {
        await active.catch(() => {});
        if (pending !== save) {
          return new Promise<never>(() => {});
        }
      }
      pending = null;
      const promise = request();
      active = promise;
      try {
        return await promise;
      } finally {
        if (active === promise) {
          active = null;
        }
      }
    },
    async waitUntilIdle(): Promise<void> {
      while (active || pending) {
        await (active ?? Promise.resolve()).catch(() => {});
      }
    },
  };
};

const layoutSaveQueues = {
  entity: createLayoutSaveQueue(),
  template: createLayoutSaveQueue(),
  pattern: createLayoutSaveQueue(),
};

/**
 * Sends a layout save mutation's requests through a layout save queue.
 *
 * The returned trigger keeps its identity across renders, like the mutation's
 * own trigger, so effects can depend on it.
 */
const useQueuedLayoutSaves = <Arg, Result, State>(
  queue: ReturnType<typeof createLayoutSaveQueue>,
  [trigger, mutationState]: readonly [
    (arg: Arg) => { unwrap: () => Promise<Result> },
    State,
  ],
): [(arg: Arg) => Promise<Result>, State] => [
  useCallback(
    (arg: Arg) => queue.send(() => trigger(arg).unwrap()),
    [queue, trigger],
  ),
  mutationState,
];

/**
 * Waits for all active or queued layout saves to complete.
 *
 * Required before operations that move the auto-save entry (like changing the
 * langcode) to ensure requests-in-progress aren't written to the old key.
 */
export async function waitForPreviewRequests(): Promise<void> {
  await Promise.all(
    Object.values(layoutSaveQueues).map((queue) => queue.waitUntilIdle()),
  );
}

/**
 * Waits until the editor frame has auto-saved a layout change.
 *
 * The editor frame saves layout changes from an effect, which never runs if
 * the editor is left in the same render. Call this between a layout change
 * and navigating away from the editor.
 *
 * @param store
 *   The Redux store.
 * @param since
 *   The time of the layout change, from Date.now().
 * @param timeout
 *   The most milliseconds to wait.
 */
export function waitForLayoutSave(
  store: Pick<AppStore, 'getState' | 'subscribe'>,
  since: number,
  timeout = 10000,
): Promise<void> {
  // Each editor context saves with its own request, as Preview.tsx sends it.
  const isSaved = () => {
    const state = store.getState();
    return [
      previewApi.endpoints.postPreview.select({
        fixedCacheKey: 'editorFramePreview',
        requestId: undefined,
      })(state),
      componentAndLayoutApi.endpoints.postTemplateLayout.select({
        fixedCacheKey: 'editorFrameTemplatePreview',
        requestId: undefined,
      })(state),
      componentAndLayoutApi.endpoints.postPatternLayout.select({
        fixedCacheKey: 'editorFramePatternPreview',
        requestId: undefined,
      })(state),
    ].some(
      (request) =>
        (request.startedTimeStamp ?? 0) >= since && !request.isLoading,
    );
  };
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      unsubscribe();
      resolve();
    };
    const timer = setTimeout(done, timeout);
    const unsubscribe = store.subscribe(() => {
      if (isSaved()) {
        done();
      }
    });
  });
}

/**
 * Waits until the form has saved its changes to the layout model.
 *
 * A form change marks a layout request as in progress at once, but its
 * request waits for a debounce, and the model gets the new value only from
 * the response. Call this before reading the model to save it elsewhere,
 * e.g. as a pattern.
 *
 * @param timeout
 *   The most milliseconds to wait.
 *
 * @see createEnhancedOnChange()
 */
export function waitForComponentUpdates(timeout = 5000): Promise<void> {
  const isBusy = () =>
    document.body.hasAttribute('data-canvas-layout-request-in-progress');
  if (!isBusy()) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      observer.disconnect();
      resolve();
    };
    const timer = setTimeout(done, timeout);
    const observer = new MutationObserver(() => {
      if (!isBusy()) {
        done();
      }
    });
    observer.observe(document.body, {
      attributeFilter: ['data-canvas-layout-request-in-progress'],
    });
  });
}

/**
 * Queued version of usePostPreviewMutation that prevents parallel requests.
 *
 * This also prevents entity lock contention on the backend.
 *
 * @see createLayoutSaveQueue()
 */
export function useQueuedPostPreviewMutation(
  options?: Parameters<typeof usePostPreviewMutation>[0],
): [
  (arg: PostPreviewArg) => Promise<PostPreviewResult>,
  ReturnType<typeof usePostPreviewMutation>[1],
] {
  return useQueuedLayoutSaves(
    layoutSaveQueues.entity,
    usePostPreviewMutation(options),
  );
}

/**
 * Queued version of usePostTemplateLayoutMutation.
 *
 * @see createLayoutSaveQueue()
 */
export const useQueuedPostTemplateLayoutMutation = (
  options?: Parameters<typeof usePostTemplateLayoutMutation>[0],
) =>
  useQueuedLayoutSaves(
    layoutSaveQueues.template,
    usePostTemplateLayoutMutation(options),
  );

/**
 * Queued version of usePostPatternLayoutMutation.
 *
 * @see createLayoutSaveQueue()
 */
export const useQueuedPostPatternLayoutMutation = (
  options?: Parameters<typeof usePostPatternLayoutMutation>[0],
) =>
  useQueuedLayoutSaves(
    layoutSaveQueues.pattern,
    usePostPatternLayoutMutation(options),
  );

// A selector that can be called from anywhere in the code base to
// determine the current update mutation loading state given a component
// instance ID. As createUpdateComponentSelector is memoized, we must also use
// createSelector here so that the subsequent selector is memoised.
// Returns false if componentInstanceId is undefined.
// @see https://redux-toolkit.js.org/rtk-query/usage/usage-without-react-hooks
// @see https://redux.js.org/tutorials/fundamentals/part-7-standard-patterns#memoizing-selectors-with-createselector
export const selectUpdateComponentLoadingState: (
  state: RootState,
  componentInstanceId: string | undefined,
) => boolean = createSelector(
  [
    (state: RootState) => state,
    (_state: RootState, componentInstanceId: string | undefined) =>
      componentInstanceId,
  ],
  (state, componentInstanceId): boolean => {
    if (!componentInstanceId) {
      return false;
    }
    const selectUpdateComponentSelector =
      createUpdateComponentSelector(componentInstanceId);
    return selectUpdateComponentSelector(state).isLoading;
  },
);
