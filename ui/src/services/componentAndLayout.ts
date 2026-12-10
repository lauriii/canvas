import { createApi } from '@reduxjs/toolkit/query/react';

import { setPostPreviewCompleted } from '@/components/review/PublishReview.slice';
import {
  setLayoutModel,
  setPreviewSlotOverrides,
  setTranslations,
} from '@/features/layout/layoutModelSlice';
import { previewEditCount } from '@/features/layout/preview/previewEdits';
import {
  resetPageData,
  setInitialPageData,
} from '@/features/pageData/pageDataSlice';
import {
  setHtml,
  setSnapshotHTML,
  setSnapshotTitle,
} from '@/features/pagePreview/previewSlice';
import { forgetPath } from '@/features/ui/uiSlice';
import { baseQueryWithAutoSaves } from '@/services/baseQuery';
import { brandKitApi } from '@/services/brandKit';
import { pendingChangesApi } from '@/services/pendingChangesApi';
import { handleAutoSavesHashUpdate } from '@/utils/autoSaves';

import type { ExposedSlotServerDefinition } from '@/features/layout/exposedSlots';
import type {
  ExposedSlotDefinition,
  PerContentTemplateInfo,
  RootLayoutModel,
  SlotDefaultContent,
  SlotOverrideState,
} from '@/features/layout/layoutModelSlice';
import type {
  UpdateComponentQueryArg,
  UpdateComponentResultType,
} from '@/services/preview';
import type { AutoSavesHash } from '@/types/AutoSaves';
import type { CodeComponentSerialized } from '@/types/CodeComponent';
import type {
  CanvasComponent,
  ComponentsList,
  libraryTypes,
} from '@/types/Component';

type getComponentsQueryOptions = {
  libraries: libraryTypes[];
  mode: 'include' | 'exclude';
};

export type LayoutApiResponse = RootLayoutModel & {
  entity_form_fields: Record<string, any>;
  isNew: boolean;
  isPublished: boolean;
  publishedVersion?: boolean;
  updated?: number;
  hasUnsavedStatusChange?: boolean;
  html: string;
  autoSaves: AutoSavesHash;
  translations?: Record<string, any>;
  // Per-content editing (templated entity with exposed slots), emitted by the
  // slot-scoped Layout API GET. @see ApiLayoutController per-content mode.
  exposedSlots?: Record<string, ExposedSlotDefinition>;
  slotOverrides?: Record<string, SlotOverrideState>;
  // Content template editor: each exposed slot's override state on the
  // preview entity, whose own content the preview shows in that slot.
  previewSlotOverrides?: Record<string, SlotOverrideState>;
  slotDefaults?: Record<string, SlotDefaultContent | null>;
  contentTemplate?: PerContentTemplateInfo;
  editFormUrl?: string | null;
  // The `<id>@<version>` type of the empty slot marker (per-content mode).
  emptySlotMarkerType?: string;
  // For content entities: the page variant rendering this entity, null when
  // core block layout renders the page. Absent for config entities.
  resolvedPageVariant?: string | null;
};

export type TemplateViewMode = {
  entityType: string;
  bundle: string;
  viewMode: string;
  viewModeLabel: string;
  label: string;
  // The template's exposed slots, keyed by field name, from
  // normalizeForClientSide().
  // Used for the template-editor initial working set and the list count badge.
  exposed_slots?: Record<string, ExposedSlotServerDefinition>;
  status: boolean;
  id: string;
  suggestedPreviewEntityId?: number | string | null;
  pageVariant?: string | null;
};

export type TemplateInBundle = {
  label: string;
  viewModes: {
    [key: string]: TemplateViewMode;
  };
  deleteUrl?: string;
  editFieldsUrl?: string;
};

export type TemplatesInBundle = {
  [key: string]: TemplateInBundle;
};

export type TemplateList = {
  [key: string]: {
    // The bundles' collection label, e.g. "Content types".
    label: string;
    // The entity type's own collection label, e.g. "Content".
    entityTypeLabel: string;
    bundles: TemplatesInBundle;
  };
};

export type ModeData = {
  label: string;
  hasTemplate: boolean;
};

export type ViewModesListItem = {
  [key: string]: ModeData;
};

export type ViewModesList = {
  [key: string]: ViewModesListItem;
};

export type PreviewContentEntity = {
  id: string;
  label: string;
  // Present only when the current user may update this entity: the entity's
  // edit-form URL. Gates the "Edit CMS content" link.
  editUrl?: string | null;
  // Present only when the user may edit this entity in Canvas, which requires
  // exposed slots on its bundle's `full` template. Gates "Edit in Canvas".
  canvasUrl?: string | null;
  // Present only when the user may administer this bundle's fields: the Field
  // UI "Manage fields" URL. Gates the "Manage fields" link.
  manageFieldsUrl?: string | null;
};

export type PreviewContentEntitiesResponse = {
  [key: string]: PreviewContentEntity;
};

/**
 * How many content entities a content template applies to.
 *
 * Only entities the current user may view are counted. The label words what
 * is counted, e.g. "Article content items", in the singular for one.
 */
export type ContentTemplateUsageResponse = {
  count: number;
  label: string;
};

export type ComponentUsageListResponse = {
  data: Record<string, boolean>;
  links: {
    prev: string | null;
    next: string | null;
  };
};
/**
 * What uses a component, by entity type: saved content under "content", and
 * component tree config entities (page_variant, page_region,
 * content_template, pattern) under their entity type ID. Null when nothing
 * uses it.
 *
 * @see \Drupal\canvas\Controller\ApiUsageControllers::componentDetails()
 */
export type ComponentUsageDetailsResponse = Partial<
  Record<
    string,
    Array<{
      id: string;
      title: string;
      // Content only.
      type?: string;
      bundle?: string;
      revision_id?: string;
      // Content only: the entity's URL, e.g. its path alias, and when the
      // revision was changed, as a Unix timestamp.
      path?: string | null;
      changed?: number | null;
    }>
  >
>;

/** Rebuilds component id → folder id map from folder records (matches `getFolders` transformResponse). */
export function rebuildComponentIndexedFolders(
  folders: Record<string, { items?: string[] }>,
): Record<string, string> {
  return Object.entries(folders).reduce(
    (carry, [folderId, folderInfo]) => {
      folderInfo?.items?.forEach((componentId: string) => {
        carry[componentId] = folderId;
      });
      return carry;
    },
    {} as Record<string, string>,
  );
}

/** Normalize folder API payloads (items as string[], stable id/weight). */
function normalizeFolderFromApi(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object') {
    return {};
  }
  const r = raw as Record<string, unknown>;
  return {
    ...r,
    id: r.id != null ? String(r.id) : r.id,
    items: Array.isArray(r.items) ? r.items : [],
    weight: typeof r.weight === 'number' ? r.weight : Number(r.weight) || 0,
    name: r.name,
    type: r.type,
  };
}

export const componentAndLayoutApi = createApi({
  reducerPath: 'componentAndLayoutApi',
  baseQuery: baseQueryWithAutoSaves,
  tagTypes: [
    'Components',
    'CodeComponents',
    'CodeComponentAutoSave',
    'Layout',
    'Folders',
    'ContentTemplates',
    'ViewModes',
    'PreviewContentEntities',
  ],
  endpoints: (builder) => ({
    getComponents: builder.query<
      ComponentsList,
      getComponentsQueryOptions | void
    >({
      query: () => `canvas/api/v0/config/component`,
      providesTags: () => [{ type: 'Components', id: 'LIST' }],
      transformResponse: (response: ComponentsList) => {
        return Object.fromEntries(
          Object.entries(response).sort(([, a], [, b]) =>
            a.name.localeCompare(b.name),
          ),
        );
      },
    }),
    // Hides or shows a component in Edit mode's Library, or lets it follow its
    // folder again (null): the Edit-mode kit. The setting is not versioned and
    // does not change the component, so every cached listing is updated in
    // place instead of fetched again with every preview, and restored if the
    // server rejects the change.
    // @see \Drupal\canvas\Entity\EditModeVisibilityInterface
    setComponentHiddenInEditMode: builder.mutation<
      CanvasComponent,
      { id: string; hidden: boolean | null }
    >({
      query: ({ id, hidden }) => ({
        url: `canvas/api/v0/config/component/${id}`,
        method: 'PATCH',
        body: { hiddenInEditMode: hidden },
      }),
      async onQueryStarted(
        { id, hidden },
        { dispatch, getState, queryFulfilled },
      ) {
        const patchResults = componentAndLayoutApi.util
          .selectCachedArgsForQuery(getState(), 'getComponents')
          .map((args) =>
            dispatch(
              componentAndLayoutApi.util.updateQueryData(
                'getComponents',
                args,
                (draft) => {
                  if (draft[id]) {
                    draft[id].hiddenInEditMode = hidden;
                  }
                },
              ),
            ),
          );
        try {
          await queryFulfilled;
        } catch {
          patchResults.forEach((patchResult) => patchResult.undo());
        }
      },
    }),
    // Global assets for component preview <iframe>s, rendered with the
    // front-end theme.
    getPreviewAssets: builder.query<
      { css: string; jsHeader: string; jsFooter: string },
      void
    >({
      query: () => `/canvas/api/v0/ui/preview-assets`,
    }),
    getComponentUsageList: builder.query<ComponentUsageListResponse, void>({
      query: () => `/canvas/api/v0/usage/component`,
    }),
    getComponentUsageDetails: builder.query<
      ComponentUsageDetailsResponse,
      string
    >({
      query: (id) => `/canvas/api/v0/usage/component/${id}/details`,
    }),
    getPageLayout: builder.query<
      LayoutApiResponse,
      { entityId: string; entityType: string; language?: string }
    >({
      query: ({ entityId, entityType, language }) => {
        // When a language code is provided, request that translation via the
        // `canvas_preview_langcode` query parameter. The backend routes the
        // request through the site's configured language negotiation —
        // redirecting when needed — so the right translation is served
        // regardless of the negotiation method.
        const path = `canvas/api/v0/layout/${entityType}/${entityId}`;
        return language
          ? `${path}?canvas_preview_langcode=${encodeURIComponent(language)}`
          : path;
      },
      providesTags: () => [{ type: 'Layout' }],
      async onQueryStarted(arg, { dispatch, queryFulfilled }) {
        const editsAtRequest = previewEditCount();
        try {
          const {
            data: { entity_form_fields, html, autoSaves, translations },
            meta,
          } = await queryFulfilled;
          // Only update page data and HTML for the default language. Translation
          // queries (with a language parameter) must not overwrite the editor's
          // active entity form fields or preview HTML — those are managed
          // separately by the snapshot preview query.
          if (!arg.language) {
            dispatch(
              setInitialPageData({
                values: entity_form_fields,
                owner: {
                  entityType: arg.entityType,
                  entityId: arg.entityId,
                },
              }),
            );
            // Clear any stale snapshot (e.g. from a prior template preview) so
            // selectPreviewHtml returns the fresh html.
            dispatch(setSnapshotHTML(''));
            dispatch(setSnapshotTitle(''));
            dispatch(setHtml(html, editsAtRequest));
          }
          handleAutoSavesHashUpdate(dispatch, autoSaves, meta);
          dispatch(setTranslations(translations || {}));
        } catch (err) {
          // Only reset page data when the default-language query fails.
          // Translated-language query failures should not affect the
          // editor's active entity form fields.
          if (!arg.language) {
            dispatch(resetPageData());
          }
        }
      },
    }),
    getConflictPageLayout: builder.query<
      LayoutApiResponse,
      {
        entityId: string;
        entityType: 'canvas_page';
        publishedVersion?: boolean;
        versionKey?: string;
      }
    >({
      query: ({ entityId, entityType, publishedVersion = false }) => ({
        url: `canvas/api/v0/layout/${entityType}/${entityId}`,
        params: publishedVersion ? { autoSaved: false } : undefined,
      }),
      providesTags: () => [{ type: 'Layout' }],
    }),
    getTemplateLayout: builder.query<
      LayoutApiResponse,
      {
        entityType: string;
        bundle: string;
        viewMode: string;
        previewEntityId: string;
      }
    >({
      query: ({ bundle, viewMode, entityType, previewEntityId }) => {
        return `canvas/api/v0/layout-content-template/${entityType}.${bundle}.${viewMode}/${previewEntityId}`;
      },
      // The extra template-scoped tag lets a mutation on one content template
      // refetch only that template's frame. Invalidating the untagged `Layout`
      // still reaches this query, because an invalidation without an id
      // matches every provider of the type.
      providesTags: (result, error, { entityType, bundle, viewMode }) => [
        { type: 'Layout' },
        { type: 'Layout', id: `${entityType}.${bundle}.${viewMode}` },
      ],
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        const editsAtRequest = previewEditCount();
        try {
          const {
            data: { entity_form_fields, html, autoSaves },
            meta,
          } = await queryFulfilled;
          dispatch(
            setInitialPageData({
              values: entity_form_fields,
              owner: null,
            }),
          );
          // Clear any stale snapshot (e.g. from a prior language/template
          // preview) so selectPreviewHtml returns this fresh editor html.
          // Mirrors getPageLayout; without it a leftover preview snapshot masks
          // the template editor frame.
          dispatch(setSnapshotHTML(''));
          dispatch(setSnapshotTitle(''));
          dispatch(setHtml(html, editsAtRequest));
          handleAutoSavesHashUpdate(dispatch, autoSaves, meta);
        } catch (err) {
          dispatch(resetPageData());
        }
      },
    }),
    getPatternLayout: builder.query<LayoutApiResponse, string>({
      query: (patternId) => `canvas/api/v0/layout-pattern/${patternId}`,
      providesTags: () => [{ type: 'Layout' }],
      async onQueryStarted(arg, { dispatch, queryFulfilled }) {
        const editsAtRequest = previewEditCount();
        try {
          const {
            data: { entity_form_fields, html, autoSaves },
            meta,
          } = await queryFulfilled;
          dispatch(
            setInitialPageData({
              values: entity_form_fields,
              owner: null,
            }),
          );
          // Clear any stale snapshot (e.g. from a prior language/template
          // preview) so selectPreviewHtml returns this fresh editor html.
          // Mirrors getTemplateLayout; without it a leftover preview snapshot
          // masks the pattern editor frame.
          dispatch(setSnapshotHTML(''));
          dispatch(setHtml(html, editsAtRequest));
          handleAutoSavesHashUpdate(dispatch, autoSaves, meta);
        } catch (err) {
          dispatch(resetPageData());
        }
      },
    }),
    deletePageTranslation: builder.mutation<void, string>({
      query: (url) => ({
        url,
        method: 'DELETE',
      }),
    }),
    postTemplateLayout: builder.mutation<
      {
        html: string;
        autoSaves: AutoSavesHash;
        previewSlotOverrides?: Record<string, SlotOverrideState>;
      },
      {
        layout: any;
        model: any;
        entity_form_fields: any;
        // Template editor's exposed-slot working set, persisted with the layout.
        exposed_slots?: Record<string, ExposedSlotServerDefinition>;
      }
    >({
      query: (body) => ({
        url: 'canvas/api/v0/layout-content-template/{entity_type}.{template_bundle}.{template_view_mode}/{entity_id}',
        method: 'POST',
        body,
      }),
      async onQueryStarted(arg, { dispatch, queryFulfilled }) {
        const editsAtRequest = previewEditCount();
        const { data, meta } = await queryFulfilled;
        const { html, autoSaves, previewSlotOverrides } = data;
        dispatch(
          pendingChangesApi.util.invalidateTags([
            { type: 'PendingChanges', id: 'LIST' },
          ]),
        );
        dispatch(brandKitApi.util.invalidateTags(['ColorUsageDetails']));
        // Update our template preview slice.
        dispatch(setHtml(html, editsAtRequest));
        // Exposing or detaching a slot changes which of the preview entity's
        // overrides the preview shows.
        if (previewSlotOverrides) {
          dispatch(setPreviewSlotOverrides(previewSlotOverrides));
        }
        handleAutoSavesHashUpdate(dispatch, autoSaves, meta);
        dispatch(setPostPreviewCompleted(true));
      },
    }),
    updateComponentInTemplate: builder.mutation<
      UpdateComponentResultType,
      UpdateComponentQueryArg
    >({
      query: (body) => ({
        url: 'canvas/api/v0/layout-content-template/{entity_type}.{template_bundle}.{template_view_mode}/{entity_id}',
        method: 'PATCH',
        body,
      }),
      async onQueryStarted(body, { dispatch, queryFulfilled }) {
        const editsAtRequest = previewEditCount();
        const { data, meta } = await queryFulfilled;
        const { html, layout, model, autoSaves } = data;
        dispatch(
          pendingChangesApi.util.invalidateTags([
            { type: 'PendingChanges', id: 'LIST' },
          ]),
        );
        dispatch(brandKitApi.util.invalidateTags(['ColorUsageDetails']));
        dispatch(setHtml(html, editsAtRequest, true));
        handleAutoSavesHashUpdate(dispatch, autoSaves, meta);
        // Pass update preview false to prevent a subsequent preview update,
        // we have the data here.
        dispatch(setLayoutModel({ layout, model, updatePreview: false }));
      },
    }),

    postPatternLayout: builder.mutation<
      { html: string; autoSaves: AutoSavesHash },
      { layout: any; model: any; entity_form_fields: any }
    >({
      query: (body) => ({
        url: 'canvas/api/v0/layout-pattern/{entity_id}',
        method: 'POST',
        body,
      }),
      async onQueryStarted(arg, { dispatch, queryFulfilled }) {
        const editsAtRequest = previewEditCount();
        const { data, meta } = await queryFulfilled;
        const { html, autoSaves } = data;
        dispatch(
          pendingChangesApi.util.invalidateTags([
            { type: 'PendingChanges', id: 'LIST' },
          ]),
        );
        dispatch(brandKitApi.util.invalidateTags(['ColorUsageDetails']));
        // Update our pattern preview slice.
        dispatch(setHtml(html, editsAtRequest));
        handleAutoSavesHashUpdate(dispatch, autoSaves, meta);
        dispatch(setPostPreviewCompleted(true));
      },
    }),
    updateComponentInPattern: builder.mutation<
      UpdateComponentResultType,
      UpdateComponentQueryArg
    >({
      query: (body) => ({
        url: 'canvas/api/v0/layout-pattern/{entity_id}',
        method: 'PATCH',
        body,
      }),
      async onQueryStarted(body, { dispatch, queryFulfilled }) {
        const editsAtRequest = previewEditCount();
        const { data, meta } = await queryFulfilled;
        const { html, layout, model, autoSaves } = data;
        dispatch(
          pendingChangesApi.util.invalidateTags([
            { type: 'PendingChanges', id: 'LIST' },
          ]),
        );
        dispatch(brandKitApi.util.invalidateTags(['ColorUsageDetails']));
        dispatch(setHtml(html, editsAtRequest, true));
        handleAutoSavesHashUpdate(dispatch, autoSaves, meta);
        // Pass update preview false to prevent a subsequent preview update,
        // we have the data here.
        dispatch(setLayoutModel({ layout, model, updatePreview: false }));
      },
    }),

    getCodeComponents: builder.query<
      Record<string, CodeComponentSerialized>,
      { status?: boolean } | void
    >({
      query: () => 'canvas/api/v0/config/js_component',
      providesTags: () => [{ type: 'CodeComponents', id: 'LIST' }],
    }),
    getCodeComponent: builder.query<CodeComponentSerialized, string>({
      query: (id) => `canvas/api/v0/config/js_component/${id}`,
      providesTags: (result, error, id) => [{ type: 'CodeComponents', id }],
    }),
    createCodeComponent: builder.mutation<
      CodeComponentSerialized,
      Partial<CodeComponentSerialized>
    >({
      query: (body) => ({
        url: 'canvas/api/v0/config/js_component',
        method: 'POST',
        body,
      }),
      // Also invalidate the per-id cache entry: reusing a machine name that was
      // previously deleted would otherwise serve the stale, emptied cache entry
      // left behind by deleteCodeComponent's onQueryStarted.
      invalidatesTags: (result) => [
        { type: 'CodeComponents', id: 'LIST' },
        ...(result?.machineName
          ? [{ type: 'CodeComponents' as const, id: result.machineName }]
          : []),
      ],
    }),
    updateCodeComponent: builder.mutation<
      CodeComponentSerialized,
      {
        id: string;
        changes: Partial<CodeComponentSerialized>;
        isExposing?: boolean;
      }
    >({
      query: ({ id, changes }) => ({
        url: `canvas/api/v0/config/js_component/${id}`,
        method: 'PATCH',
        body: changes,
      }),
      invalidatesTags: (result, error, { id }) => [
        { type: 'CodeComponents', id },
        { type: 'CodeComponentAutoSave', id },
        { type: 'CodeComponents', id: 'LIST' },
        { type: 'Components', id: 'LIST' },
        { type: 'Layout' },
      ],
      async onQueryStarted(isExposing, { dispatch, queryFulfilled }) {
        // If the component is newly exposed, refetch our folder config.
        if (isExposing) {
          try {
            await queryFulfilled;
          } catch {
            // The caller shows the failure; there is nothing to refetch.
            return;
          }
          dispatch(
            componentAndLayoutApi.endpoints.getFolders.initiate(undefined, {
              forceRefetch: true,
              subscribe: false,
            }),
          );
        }
      },
    }),
    deleteCodeComponent: builder.mutation<void, string>({
      query: (id) => ({
        url: `canvas/api/v0/config/js_component/${id}`,
        method: 'DELETE',
      }),
      // Manually delete the cache entry for the deleted component.
      // This is necessary because we need to delete RTK's cache entry for the component. If we do this
      // by invalidating the cache tag in the invalidatesTags function, getCodeComponent gets called for this deleted component
      // on a re-render which results in a 404.
      async onQueryStarted(id, { dispatch, queryFulfilled }) {
        const deleteCacheEntry = dispatch(
          componentAndLayoutApi.util.updateQueryData(
            'getCodeComponent',
            id,
            (draft) => {
              for (const key in draft) {
                delete (draft as Record<string, any>)[key];
              }
            },
          ),
        );
        try {
          await queryFulfilled;
          // The Edit | Build switch must not lead back to it.
          dispatch(forgetPath(`/code-editor/component/${id}`));
        } catch (error) {
          deleteCacheEntry.undo();
        }
      },
      invalidatesTags: (result, error, id) => [
        { type: 'CodeComponentAutoSave', id },
        { type: 'CodeComponents', id: 'LIST' },
        { type: 'Components', id: 'LIST' },
        { type: 'Folders', id: 'LIST' },
      ],
    }),
    createFolder: builder.mutation<any, any>({
      query: (body) => ({
        url: 'canvas/api/v0/config/folder',
        method: 'POST',
        body: {
          items: body.items || [],
          name: body.name,
          weight: body.weight || 0,
          type: body.type,
        },
      }),
      transformResponse: (response: unknown) =>
        normalizeFolderFromApi(response),
      async onQueryStarted(body, { dispatch, queryFulfilled, getState }) {
        // If weight is not explicitly provided, calculate it to place the folder at the top.
        if (body.weight === undefined || body.weight === 0) {
          const state = getState() as any;
          const foldersData =
            state.componentAndLayoutApi?.queries?.['getFolders(undefined)']
              ?.data;

          if (foldersData?.folders) {
            const folders = Object.entries(foldersData.folders)
              .filter(
                ([folderKey]) => !folderKey.startsWith('optimistic-folder-'),
              )
              .map(([, folder]) => folder);
            if (folders.length > 0) {
              // Find the minimum weight among existing folders
              const minWeight = Math.min(
                ...folders.map((folder: any) => folder.weight || 0),
              );
              // Set new folder weight to be less than minimum to appear at top
              body.weight = minWeight - 1;
            }
          }
        }

        try {
          const { data } = await queryFulfilled;
          const created = data as { id?: string };
          const id =
            created?.id != null && String(created.id).length > 0
              ? String(created.id)
              : null;

          const foldersCache =
            componentAndLayoutApi.endpoints.getFolders.select()(
              getState() as any,
            );

          if (foldersCache.data && id) {
            const normalized = normalizeFolderFromApi(data) as Record<
              string,
              unknown
            >;
            dispatch(
              componentAndLayoutApi.util.updateQueryData(
                'getFolders',
                undefined,
                (draft) => {
                  draft.folders[id] = normalized;
                  draft.componentIndexedFolders =
                    rebuildComponentIndexedFolders(draft.folders);
                },
              ),
            );
            return;
          }

          dispatch(
            componentAndLayoutApi.endpoints.getFolders.initiate(undefined, {
              forceRefetch: true,
              subscribe: false,
            }),
          );
        } catch {
          dispatch(
            componentAndLayoutApi.util.invalidateTags([
              { type: 'Folders', id: 'LIST' },
            ]),
          );
        }
      },
      // Avoid loading the full folder list again: that briefly replaces cache and flickers the
      // library. The POST response is merged into `getFolders` in onQueryStarted instead.
      invalidatesTags: [],
    }),
    updateFolder: builder.mutation<
      any,
      { id: string; changes: any; skipFoldersOptimistic?: boolean }
    >({
      query: ({ id, changes }) => ({
        url: `canvas/api/v0/config/folder/${id}`,
        method: 'PATCH',
        body: changes,
      }),
      async onQueryStarted(
        { id, changes, skipFoldersOptimistic },
        { dispatch, queryFulfilled },
      ) {
        if (skipFoldersOptimistic) {
          return;
        }
        const patchResult = dispatch(
          componentAndLayoutApi.util.updateQueryData(
            'getFolders',
            undefined,
            (draft) => {
              const folderDraft = draft.folders[id];
              if (!folderDraft) {
                return;
              }
              if (changes.name !== undefined) {
                folderDraft.name = changes.name;
              }
              if (changes.weight !== undefined) {
                folderDraft.weight = changes.weight;
              }
              if (changes.items !== undefined) {
                folderDraft.items = changes.items;
              }
              draft.componentIndexedFolders = rebuildComponentIndexedFolders(
                draft.folders,
              );
            },
          ),
        );
        try {
          await queryFulfilled;
        } catch {
          patchResult.undo();
        }
      },
      invalidatesTags: (result, error, arg) => {
        // Batched handler updates (move / reorder) set skipFoldersOptimistic and apply one
        // optimistic cache patch; invalidating after each PATCH reloads the list from the server
        // mid-operation and causes flicker. Those flows call invalidateTags once after all requests.
        if (!error && arg.skipFoldersOptimistic) {
          return [];
        }
        return [{ type: 'Folders', id: 'LIST' }, { type: 'Layout' }];
      },
    }),
    // Hides or shows a folder's items in Edit mode's Library, or lets each
    // follow its source's default (null). Items with a setting of their own
    // keep it. Like the items' setting, the folders listing is updated in
    // place, and restored if the server rejects the change. Nothing else is
    // fetched again: the Library resolves each item with its folder.
    // @see \Drupal\canvas\Entity\Folder::getHiddenInEditMode()
    setFolderHiddenInEditMode: builder.mutation<
      unknown,
      {
        id: string;
        name: string;
        weight: number;
        items: string[];
        hidden: boolean | null;
      }
    >({
      query: ({ id, name, weight, items, hidden }) => ({
        url: `canvas/api/v0/config/folder/${id}`,
        method: 'PATCH',
        body: { name, weight, items, hiddenInEditMode: hidden },
      }),
      async onQueryStarted({ id, hidden }, { dispatch, queryFulfilled }) {
        const patchResult = dispatch(
          componentAndLayoutApi.util.updateQueryData(
            'getFolders',
            undefined,
            (draft) => {
              if (draft.folders[id]) {
                draft.folders[id].hiddenInEditMode = hidden;
              }
            },
          ),
        );
        try {
          await queryFulfilled;
        } catch {
          patchResult.undo();
        }
      },
    }),
    deleteFolder: builder.mutation<void, string>({
      query: (id) => ({
        url: `canvas/api/v0/config/folder/${id}`,
        method: 'DELETE',
      }),
      invalidatesTags: [
        { type: 'Folders', id: 'LIST' },
        { type: 'Components', id: 'LIST' },
      ],
    }),
    getFolders: builder.query<
      {
        folders: Record<string, any>;
        componentIndexedFolders: Record<string, string>;
      },
      void
    >({
      query: () => 'canvas/api/v0/config/folder',
      providesTags: () => [{ type: 'Folders', id: 'LIST' }],
      transformResponse: (response: any) => {
        const raw = response && typeof response === 'object' ? response : {};
        const folders = Object.fromEntries(
          Object.entries(raw).map(([id, folder]) => [
            id,
            normalizeFolderFromApi(folder),
          ]),
        );
        return {
          folders,
          componentIndexedFolders: rebuildComponentIndexedFolders(folders),
        };
      },
    }),
    getAutoSave: builder.query<
      { data: CodeComponentSerialized; autoSaves: AutoSavesHash },
      string
    >({
      query: (id) => `canvas/api/v0/config/auto-save/js_component/${id}`,
      providesTags: (result, error, id) => [
        { type: 'CodeComponentAutoSave', id },
      ],
      async onQueryStarted(id, { dispatch, queryFulfilled }) {
        try {
          const {
            data: { autoSaves },
            meta,
          } = await queryFulfilled;
          handleAutoSavesHashUpdate(dispatch, autoSaves, meta);
        } catch (err) {
          console.error(err);
        }
      },
    }),
    updateAutoSave: builder.mutation<
      void,
      {
        id: string;
        data: Partial<CodeComponentSerialized>;
      }
    >({
      query: ({ id, data }) => ({
        url: `canvas/api/v0/config/auto-save/js_component/${id}`,
        method: 'PATCH',
        body: { data },
      }),
      invalidatesTags: (result, error, { id }) => [
        { type: 'CodeComponentAutoSave', id },
        { type: 'Components', id: 'LIST' }, // The component list contains markup for the preview thumbnails.
      ],
    }),
    createContentTemplate: builder.mutation<any, any>({
      query: (body) => ({
        url: 'canvas/api/v0/config/content_template',
        method: 'POST',
        body,
      }),
      invalidatesTags: [
        { type: 'ContentTemplates', id: 'LIST' },
        { type: 'ViewModes', id: 'LIST' },
      ],
    }),
    deleteContentTemplate: builder.mutation<void, string>({
      query: (id: string) => ({
        url: `canvas/api/v0/config/content_template/${id}`,
        method: 'DELETE',
      }),
      async onQueryStarted(id, { dispatch, queryFulfilled }) {
        try {
          await queryFulfilled;
          // The Edit | Build switch must not lead back to it. The ID is
          // "<entity type>.<bundle>.<view mode>".
          dispatch(forgetPath(`/template/${id.split('.').join('/')}`));
        } catch {
          // The mutation error is surfaced by its caller.
        }
      },
      invalidatesTags: [
        { type: 'ContentTemplates', id: 'LIST' },
        { type: 'ViewModes', id: 'LIST' },
      ],
    }),
    updateContentTemplate: builder.mutation<
      TemplateViewMode,
      { id: string; pageVariant?: string | null; status?: boolean }
    >({
      query: ({ id, ...body }) => ({
        url: `canvas/api/v0/config/content_template/${id}`,
        method: 'PATCH',
        body,
      }),
      // The page template selection changes what the editor frame renders
      // around the template, so that template's layout has to be refetched
      // too. Scoped to the mutated template on purpose: this mutation is also
      // reachable while a page is open, and invalidating `Layout` outright
      // would refetch that page's layout and discard its unsaved page data.
      invalidatesTags: (result, error, { id }) => [
        { type: 'ContentTemplates', id: 'LIST' },
        { type: 'Layout', id },
      ],
    }),
    getContentTemplates: builder.query<TemplateList, void>({
      query: () => `canvas/api/v0/config/content_template`,
      providesTags: () => [{ type: 'ContentTemplates', id: 'LIST' }],
    }),
    getViewModes: builder.query<ViewModesList, void>({
      query: () => `canvas/api/v0/ui/content_template/view_modes`,
      providesTags: () => [{ type: 'ViewModes', id: 'LIST' }],
    }),
    getPreviewContentEntities: builder.query<
      PreviewContentEntitiesResponse,
      { entityTypeId: string; bundle: string }
    >({
      query: ({ entityTypeId, bundle }) =>
        `canvas/api/v0/ui/content_template/suggestions/preview/${entityTypeId}/${bundle}`,
      providesTags: (result, error, { entityTypeId, bundle }) => [
        { type: 'PreviewContentEntities', id: `${entityTypeId}-${bundle}` },
      ],
    }),
    // Fetched once per bundle, when a content template opens in Build, and
    // cached: the count is the same for every view mode.
    getContentTemplateUsage: builder.query<
      ContentTemplateUsageResponse,
      { entityTypeId: string; bundle: string }
    >({
      query: ({ entityTypeId, bundle }) =>
        `canvas/api/v0/ui/content_template/usage/${entityTypeId}/${bundle}`,
    }),
  }),
});

export const {
  useGetComponentsQuery,
  useSetComponentHiddenInEditModeMutation,
  useSetFolderHiddenInEditModeMutation,
  useGetComponentUsageDetailsQuery,
  useGetComponentUsageListQuery,
  useGetPageLayoutQuery,
  useGetConflictPageLayoutQuery,
  useGetTemplateLayoutQuery,
  usePostTemplateLayoutMutation,
  useUpdateComponentInTemplateMutation,
  useGetPatternLayoutQuery,
  usePostPatternLayoutMutation,
  useUpdateComponentInPatternMutation,
  useGetCodeComponentsQuery,
  useGetCodeComponentQuery,
  useCreateCodeComponentMutation,
  useUpdateCodeComponentMutation,
  useDeleteCodeComponentMutation,
  useCreateFolderMutation,
  useUpdateFolderMutation,
  useDeleteFolderMutation,
  useGetFoldersQuery,
  useGetAutoSaveQuery,
  useUpdateAutoSaveMutation,
  useCreateContentTemplateMutation,
  useDeleteContentTemplateMutation,
  useUpdateContentTemplateMutation,
  useGetContentTemplatesQuery,
  useGetViewModesQuery,
  useGetPreviewContentEntitiesQuery,
  useGetContentTemplateUsageQuery,
  useDeletePageTranslationMutation,
  useGetPreviewAssetsQuery,
} = componentAndLayoutApi;
