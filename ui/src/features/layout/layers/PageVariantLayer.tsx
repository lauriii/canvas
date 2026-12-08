import { useParams } from 'react-router';
import { skipToken } from '@reduxjs/toolkit/query';

import { useAppSelector } from '@/app/hooks';
import { ListIndentContext } from '@/components/sidePanel/ListIndentContext';
import { pageTemplateName } from '@/components/topbar/BuildBar';
import LockedTemplateLayer from '@/features/layout/layers/LockedTemplateLayer';
import { selectPageData } from '@/features/pageData/pageDataSlice';
import { useEditorNavigation } from '@/hooks/useEditorNavigation';
import usePreviewAsEditor from '@/hooks/usePreviewAsEditor';
import { useTemplateRef } from '@/hooks/useTemplateRef';
import { useGetPageLayoutQuery } from '@/services/componentAndLayout';
import {
  PAGE_VARIANT_ENTITY_TYPE,
  resolvePageVariantSelection,
  useGetDefaultPageVariantQuery,
  useGetPageVariantsQuery,
} from '@/services/pageVariants';

import type React from 'react';

/**
 * A locked layer for the page variant that renders the edited page.
 *
 * The page's content renders inside the variant (at its "Page content"
 * marker), so the content region nests under this layer. The variant itself
 * is edited separately: the locked row explains where it comes from, and
 * offers "Edit <label> page template" to users who may edit it.
 *
 * Editing a variant needs "administer page template". Without that permission
 * both the variant editor route and the variants list (which supplies the
 * label) return 403, so the row has a generic label and no link: it tells the
 * user to ask a site builder instead.
 *
 * @see LockedTemplateLayer
 */
const PageVariantLayer = ({ children }: { children: React.ReactNode }) => {
  const { entityType, entityId } = useParams();
  const { isTemplateContext, isTemplatePreviewRoute } = useTemplateRef();
  const { urlForEditor } = useEditorNavigation();
  const pageData = useAppSelector(selectPageData);
  // Same flag the Templates panel gates its "Page templates" section on.
  // Previewing Edit as an editor shows the row as users without it see it.
  const { hasPermission } = usePreviewAsEditor();
  const canEditVariants = hasPermission('pageVariants');

  const isEntityEditorRoute =
    !!entityType &&
    !!entityId &&
    !isTemplateContext &&
    !isTemplatePreviewRoute &&
    entityType !== PAGE_VARIANT_ENTITY_TYPE;

  const { data: layout } = useGetPageLayoutQuery(
    isEntityEditorRoute ? { entityType, entityId } : skipToken,
  );
  const { data: variants } = useGetPageVariantsQuery(undefined, {
    skip: !isEntityEditorRoute || !canEditVariants,
  });
  const { data: defaultVariant } = useGetDefaultPageVariantQuery(undefined, {
    skip: !isEntityEditorRoute || !canEditVariants,
  });

  const variantId = resolvePageVariantSelection(
    layout?.resolvedPageVariant,
    pageData.page_variant,
    defaultVariant?.default_page_variant,
  );
  if (!isEntityEditorRoute || !variantId) {
    return children;
  }

  // Without the permission the variants list is unavailable, so use a
  // generic label instead of exposing the raw machine name.
  const label = canEditVariants
    ? variants?.[variantId]?.label || variantId
    : 'Page template';
  const name = canEditVariants ? pageTemplateName(label) : 'page template';

  return (
    <div data-testid="canvas-page-variant-layer">
      <LockedTemplateLayer
        title={label}
        description={`This comes from the ${name}, which every page that uses it shares.`}
        edit={
          canEditVariants
            ? {
                label: `Edit ${name}`,
                to: urlForEditor(PAGE_VARIANT_ENTITY_TYPE, variantId),
              }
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
