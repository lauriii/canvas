import { useParams } from 'react-router';
import { skipToken } from '@reduxjs/toolkit/query';

import { useAppSelector } from '@/app/hooks';
import { ListIndentContext } from '@/components/sidePanel/ListIndentContext';
import SidebarNode from '@/components/sidePanel/SidebarNode';
import { selectPageData } from '@/features/pageData/pageDataSlice';
import { useEditorNavigation } from '@/hooks/useEditorNavigation';
import { useTemplateRef } from '@/hooks/useTemplateRef';
import { useGetPageLayoutQuery } from '@/services/componentAndLayout';
import {
  PAGE_VARIANT_ENTITY_TYPE,
  resolvePageVariantSelection,
  useGetDefaultPageVariantQuery,
  useGetPageVariantsQuery,
} from '@/services/pageVariants';
import { hasPermission } from '@/utils/permissions';

import type React from 'react';

/**
 * A locked layer for the page variant that renders the edited page.
 *
 * The page's content renders inside the variant (at its "Page content"
 * marker), so the content region nests under this layer. The variant itself
 * is edited separately; clicking the layer jumps to editing it.
 *
 * The layout API sends the variant's label and editor link only when the user
 * may edit the variant. An unsaved Page data selection can name another
 * variant, which the layout API did not resolve: its label and link then come
 * from the variants list, which needs the "pageVariants" permission. Without
 * them the row is rendered as a non-navigating, generically labeled node
 * rather than dropping the user into the editor's error boundary.
 */
const PageVariantLayer = ({ children }: { children: React.ReactNode }) => {
  const { entityType, entityId } = useParams();
  const { isTemplateContext, isTemplatePreviewRoute } = useTemplateRef();
  const { urlForEditor } = useEditorNavigation();
  const pageData = useAppSelector(selectPageData);

  const isEntityEditorRoute =
    !!entityType &&
    !!entityId &&
    !isTemplateContext &&
    !isTemplatePreviewRoute &&
    entityType !== PAGE_VARIANT_ENTITY_TYPE;

  const { data: layout } = useGetPageLayoutQuery(
    isEntityEditorRoute ? { entityType, entityId } : skipToken,
  );
  // The variant the layout GET resolved, with its label and editor link only
  // when the user may edit it.
  const savedVariant = layout?.pageVariant;
  // Same flag the Templates panel gates its "Page templates" section on. The
  // variants list and the site default setting need it.
  const canListVariants = hasPermission('pageVariants');
  // An unsaved "Site default" selection resolves to the site default.
  const { data: defaultVariant } = useGetDefaultPageVariantQuery(undefined, {
    skip: !isEntityEditorRoute || !canListVariants,
  });

  const variantId = resolvePageVariantSelection(
    savedVariant?.id,
    pageData.page_variant,
    defaultVariant?.default_page_variant,
  );
  // An unsaved selection can name a variant the layout GET did not resolve,
  // for example when no variant rendered the page yet. Only the variants list
  // has that variant's label.
  const isSavedVariant = variantId === savedVariant?.id;
  const { data: variants } = useGetPageVariantsQuery(undefined, {
    skip: !isEntityEditorRoute || !canListVariants || isSavedVariant,
  });
  const canEditVariant = isSavedVariant
    ? !!savedVariant?.links?.['edit-form']
    : canListVariants;
  if (!isEntityEditorRoute || !variantId) {
    return children;
  }

  return (
    <div data-testid="canvas-page-variant-layer">
      <SidebarNode
        // Without edit access there is no label, so use a generic one instead
        // of exposing the raw machine name.
        title={
          (isSavedVariant
            ? savedVariant?.label
            : canListVariants && (variants?.[variantId]?.label || variantId)) ||
          'Page template'
        }
        variant="template"
        to={
          canEditVariant
            ? urlForEditor(PAGE_VARIANT_ENTITY_TYPE, variantId)
            : undefined
        }
      />
      {/* Component rows below add a 20px collapse-triangle gutter; indent the
          region row two steps so the tree levels read evenly. */}
      <ListIndentContext.Provider value={2}>
        {children}
      </ListIndentContext.Provider>
    </div>
  );
};

export default PageVariantLayer;
