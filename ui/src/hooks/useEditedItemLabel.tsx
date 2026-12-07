import { useParams } from 'react-router';
import TemplateIcon from '@assets/icons/template.svg?react';
import { FileTextIcon, HomeIcon, SectionIcon } from '@radix-ui/react-icons';

import { useAppSelector } from '@/app/hooks';
import { selectHomepagePath } from '@/features/configuration/configurationSlice';
import {
  EditorFrameContext,
  selectEditorFrameContext,
} from '@/features/ui/uiSlice';
import { useEntityTitle } from '@/hooks/useEntityTitle';
import { useTemplateCaption } from '@/hooks/useTemplateCaption';
import { useTemplateRef } from '@/hooks/useTemplateRef';
import { useGetContentListQuery } from '@/services/content';
import {
  PAGE_VARIANT_ENTITY_TYPE,
  useGetPageVariantQuery,
} from '@/services/pageVariants';
import { useGetPatternsQuery } from '@/services/patterns';

import type { ComponentType } from 'react';

/**
 * Returns the label and icon of the item the editor edits.
 *
 * The top bar, the Layers panel, and the preview's name tag all name the
 * edited item, so that every editor (page, content template, page template,
 * pattern) labels it the same way in each place. The icon is a component, so
 * each place can size it.
 */
export function useEditedItemLabel(): {
  label: string;
  Icon: ComponentType<{ width?: string | number; height?: string | number }>;
} {
  const { entityType, entityId, patternId } = useParams();
  const editorFrameContext = useAppSelector(selectEditorFrameContext);
  const isPatternContext = editorFrameContext === EditorFrameContext.PATTERN;
  // Sourced from the patterns list, not the layout, so the name stays current
  // after a rename.
  const { data: patterns } = useGetPatternsQuery(undefined, {
    skip: !isPatternContext,
  });
  const { isTemplateContext, isTemplatePreviewRoute } = useTemplateRef();
  const templateCaption = useTemplateCaption();
  const isPageVariantRoute = entityType === PAGE_VARIANT_ENTITY_TYPE;
  const { data: pageVariant } = useGetPageVariantQuery(entityId ?? '', {
    skip: !isPageVariantRoute || !entityId,
  });
  const title = useEntityTitle();
  const homepagePath = useAppSelector(selectHomepagePath);
  // The first page of the pages list, which the top bar's page navigation
  // also loads, so this shares its cached response.
  const { data: pages } = useGetContentListQuery({
    entityType: 'canvas_page',
    search: '',
    offset: 0,
  });
  const isHomepage =
    entityType === 'canvas_page' &&
    !!pages?.items.find(
      (page) =>
        page.internalPath === homepagePath && String(page.id) === entityId,
    );

  if (isPatternContext) {
    return {
      label: (patternId && patterns?.[patternId]?.name) || 'Pattern',
      Icon: SectionIcon,
    };
  }
  if (isTemplateContext || isTemplatePreviewRoute) {
    return { label: templateCaption || 'Template', Icon: TemplateIcon };
  }
  if (isPageVariantRoute) {
    return {
      label: pageVariant?.label || entityId || '',
      Icon: TemplateIcon,
    };
  }
  return {
    // On the Canvas root (e.g. `/canvas`) no entity is loaded.
    label: entityId ? title || 'Untitled page' : 'No page selected',
    Icon: isHomepage ? HomeIcon : FileTextIcon,
  };
}
