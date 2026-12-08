import { useCallback, useEffect, useRef } from 'react';
import { useErrorBoundary } from 'react-error-boundary';
import { useParams } from 'react-router';
import { skipToken } from '@reduxjs/toolkit/query';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import { selectAutoSavesHash } from '@/components/review/PublishReview.slice';
import { exposedSlotsToServer } from '@/features/layout/exposedSlots';
import {
  selectExposedSlots,
  selectIsInitialized,
  selectLayout,
  selectModel,
  selectNoCodeComponent,
  selectUpdatePreview,
} from '@/features/layout/layoutModelSlice';
import HeadlessPreview from '@/features/layout/preview/HeadlessPreview';
import { PreviewDomProvider } from '@/features/layout/preview/PreviewDomContext';
import { PreviewGeometryProvider } from '@/features/layout/preview/PreviewGeometryContext';
import Viewport from '@/features/layout/preview/Viewport';
import { noCodeComponentToServer } from '@/features/no-code-component/noCodeComponent';
import { selectPageData } from '@/features/pageData/pageDataSlice';
import {
  selectPreviewBackgroundUpdate,
  selectPreviewHtml,
} from '@/features/pagePreview/previewSlice';
import {
  clearPreviewAfterUndoRedo,
  selectEditorFrameContext,
  selectNeedsPreviewAfterUndoRedo,
  selectSelectedComponentUuid,
} from '@/features/ui/uiSlice';
import { useCanvasHeadlessSettings } from '@/hooks/useCanvasHeadlessSettings';
import { useStableCallback } from '@/hooks/useStableCallback';
import useSyncTitle from '@/hooks/useSyncTitle';
import { useGetPageLayoutQuery } from '@/services/componentAndLayout';
import {
  selectUpdateComponentLoadingState,
  useQueuedPostPatternLayoutMutation,
  useQueuedPostPreviewMutation,
  useQueuedPostTemplateLayoutMutation,
} from '@/services/preview';
import { isAjaxing } from '@/utils/isAjaxing';

import type React from 'react';

const Preview: React.FC = () => {
  const dispatch = useAppDispatch();
  const layout = useAppSelector(selectLayout);
  const updatePreview = useAppSelector(selectUpdatePreview);
  const model = useAppSelector(selectModel);
  const exposedSlots = useAppSelector(selectExposedSlots);
  const noCodeComponent = useAppSelector(selectNoCodeComponent);
  const selectedComponent = useAppSelector(selectSelectedComponentUuid);
  const backgroundUpdate = useAppSelector(selectPreviewBackgroundUpdate);
  const entity_form_fields = useAppSelector(selectPageData);
  const needsPreviewAfterUndoRedo = useAppSelector(
    selectNeedsPreviewAfterUndoRedo,
  );
  const { entityId, entityType, bundle, viewMode, previewEntityId, patternId } =
    useParams();
  const editorFrameContext = useAppSelector(selectEditorFrameContext);
  const headlessSettings = useCanvasHeadlessSettings();
  const frameSrcDoc = useAppSelector(selectPreviewHtml);
  const autoSavesHash = useAppSelector(selectAutoSavesHash);
  const { showBoundary } = useErrorBoundary();
  useSyncTitle();

  // Whether the model in the store belongs to the currently routed entity.
  // The loaders set this false the moment the route changes and true only once
  // the new entity's layout has loaded. A ref keeps it readable at request-send
  // time, including inside a parked poll whose closure was captured earlier.
  const isInitialized = useAppSelector(selectIsInitialized);
  const isInitializedRef = useRef(isInitialized);
  isInitializedRef.current = isInitialized;

  const pollingIntervalRef = useRef<ReturnType<typeof setInterval> | null>(
    null,
  );
  // The save effect's inputs when it last scheduled a save.
  const lastScheduledRef = useRef<unknown[] | null>(null);

  // --- API Mutations ---
  const [postPreview, { isLoading: isFetching }] = useQueuedPostPreviewMutation(
    {
      fixedCacheKey: 'editorFramePreview',
    },
  );

  const [postTemplatePreview, { isLoading: isTemplateFetching }] =
    useQueuedPostTemplateLayoutMutation({
      fixedCacheKey: 'editorFrameTemplatePreview',
    });

  const [postPatternPreview, { isLoading: isPatternFetching }] =
    useQueuedPostPatternLayoutMutation({
      fixedCacheKey: 'editorFramePatternPreview',
    });

  // While the page layout is fetched again, as after publishing, the preview
  // stays visible with the loading bar on top. Shares LayoutLoader's cache
  // entry, so this adds no request. Loading another entity's layout clears
  // the preview instead, see useEditorLayoutLoader.
  const { isFetching: isLayoutFetching } = useGetPageLayoutQuery(
    entityId && entityType ? { entityId, entityType } : skipToken,
  );
  const isPatching = useAppSelector((state) =>
    selectUpdateComponentLoadingState(state, selectedComponent),
  );

  const sendPreviewRequest = useCallback(
    async (context: 'entity' | 'template' | 'pattern') => {
      // The layout/model come from a store shared across entities, while the
      // request target is derived from the current route. If the routed
      // entity's own layout has not loaded yet, the store holds an emptied
      // model or, in the template editor, the previously edited entity's
      // model; persisting it now would overwrite the entity just navigated
      // to. Skip until the current entity is initialized. This also cancels any
      // request that was parked (behind an in-flight AJAX) before navigation.
      if (!isInitializedRef.current) {
        return;
      }
      try {
        // Execute Request
        if (context === 'entity' && entityId && entityType) {
          await postPreview({
            layout,
            model,
            entity_form_fields,
            entityId,
            entityType,
          });
        } else if (
          context === 'template' &&
          entityType &&
          bundle &&
          viewMode &&
          previewEntityId
        ) {
          await postTemplatePreview({
            entityType,
            bundle,
            viewMode,
            previewEntityId,
            layout,
            model,
            entity_form_fields,
            // Persist the exposed-slot working set alongside the layout.
            exposed_slots: exposedSlotsToServer(exposedSlots),
          });
        } else if (context === 'pattern' && patternId) {
          await postPatternPreview({
            patternId,
            layout,
            model,
            entity_form_fields,
            // Persist a synced pattern's props and slots alongside the layout.
            ...(noCodeComponent && {
              component: noCodeComponentToServer(noCodeComponent),
            }),
          });
        }
      } catch (err) {
        showBoundary(err);
      }
    },
    [
      layout,
      model,
      entity_form_fields,
      exposedSlots,
      noCodeComponent,
      entityId,
      entityType,
      bundle,
      viewMode,
      previewEntityId,
      patternId,
      postPreview,
      postTemplatePreview,
      postPatternPreview,
      showBoundary,
    ],
  );

  /**
   * STABLE WRAPPER:
   * This function identity never changes, but it always "sees" the latest
   * sendPreviewRequest closure. This allows us to use it in useEffect
   * without triggering the effect when layout/model changes.
   */
  const stableScheduleRequest = useStableCallback(
    (context: 'entity' | 'template' | 'pattern') => {
      // Clear any existing polling to avoid double-requests
      if (pollingIntervalRef.current) {
        clearInterval(pollingIntervalRef.current);
        pollingIntervalRef.current = null;
      }

      if (isAjaxing()) {
        pollingIntervalRef.current = setInterval(() => {
          if (!isAjaxing()) {
            if (pollingIntervalRef.current) {
              clearInterval(pollingIntervalRef.current);
              pollingIntervalRef.current = null;
            }
            sendPreviewRequest(context);
          }
        }, 50);
      } else {
        sendPreviewRequest(context);
      }
    },
  );

  // Effect: Trigger POSTing of layout, model and entity_form_fields when they change
  // to generate a new preview and create a new autoSave. exposedSlots is a
  // dependency too: exposing, relabeling or detaching a slot changes neither
  // layout nor model, and updatePreview may already be true from an earlier
  // edit, so without it that change would never be saved. The same applies to
  // a synced pattern's props and slots (noCodeComponent).
  useEffect(() => {
    const inputs = [
      layout,
      model,
      entity_form_fields,
      exposedSlots,
      noCodeComponent,
      updatePreview,
      editorFrameContext,
    ];
    // An undo or redo leaves updatePreview true, so clearing its flag below
    // runs this effect again with nothing else changed. That run must not
    // save the same layout a second time.
    if (
      !needsPreviewAfterUndoRedo &&
      lastScheduledRef.current?.every((input, i) => input === inputs[i])
    ) {
      return;
    }
    if (updatePreview || needsPreviewAfterUndoRedo) {
      // If we're triggering because of undo/redo flag, clear it immediately
      if (needsPreviewAfterUndoRedo) {
        dispatch(clearPreviewAfterUndoRedo());
      }
      lastScheduledRef.current = inputs;

      const context =
        editorFrameContext === 'template'
          ? 'template'
          : editorFrameContext === 'pattern'
            ? 'pattern'
            : 'entity';
      stableScheduleRequest(context);
    }
  }, [
    layout,
    model,
    entity_form_fields,
    exposedSlots,
    noCodeComponent,
    updatePreview,
    needsPreviewAfterUndoRedo,
    editorFrameContext,
    stableScheduleRequest,
    dispatch,
  ]);

  // Effect: Cleanup interval on unmount
  useEffect(() => {
    return () => {
      if (pollingIntervalRef.current) {
        clearInterval(pollingIntervalRef.current);
        pollingIntervalRef.current = null;
      }
    };
  }, []);

  // When the canvas_headless module embeds a frontend app, the app owns
  // the rendering: the srcdoc preview pipeline is bypassed, while the
  // mutation flow above keeps running so edits still persist to auto-save.
  return (
    <PreviewGeometryProvider>
      {headlessSettings ? (
        <HeadlessPreview
          settings={headlessSettings}
          autoSavesHash={autoSavesHash}
        />
      ) : (
        <PreviewDomProvider>
          <Viewport
            frameSrcDoc={frameSrcDoc}
            isFetching={
              !isInitialized ||
              ((isFetching ||
                isPatching ||
                isTemplateFetching ||
                isPatternFetching ||
                isLayoutFetching) &&
                !backgroundUpdate)
            }
          />
        </PreviewDomProvider>
      )}
    </PreviewGeometryProvider>
  );
};
export default Preview;
