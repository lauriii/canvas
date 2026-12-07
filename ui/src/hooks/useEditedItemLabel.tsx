import { useParams } from 'react-router';
import TemplateIcon from '@assets/icons/template.svg?react';
import { FileTextIcon, SectionIcon } from '@radix-ui/react-icons';

import { useAppSelector } from '@/app/hooks';
import {
  EditorFrameContext,
  selectEditorFrameContext,
} from '@/features/ui/uiSlice';
import { useEntityTitle } from '@/hooks/useEntityTitle';
import { useTemplateCaption } from '@/hooks/useTemplateCaption';
import { useTemplateRef } from '@/hooks/useTemplateRef';
import {
  PAGE_VARIANT_ENTITY_TYPE,
  useGetPageVariantQuery,
} from '@/services/pageVariants';
import { useGetPatternsQuery } from '@/services/patterns';

import type { ReactElement } from 'react';

/**
 * Returns the label and icon of the item the editor edits.
 *
 * The top bar and the Layers panel both name the edited item, so that every
 * editor (page, content template, page template, pattern) labels it the same
 * way in both places.
 */
export function useEditedItemLabel(): { label: string; icon: ReactElement } {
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

  if (isPatternContext) {
    return {
      label: (patternId && patterns?.[patternId]?.name) || 'Pattern',
      icon: <SectionIcon />,
    };
  }
  if (isTemplateContext || isTemplatePreviewRoute) {
    return { label: templateCaption || 'Template', icon: <TemplateIcon /> };
  }
  if (isPageVariantRoute) {
    return {
      label: pageVariant?.label || entityId || '',
      icon: <TemplateIcon />,
    };
  }
  return {
    // On the Canvas root (e.g. `/canvas`) no entity is loaded.
    label: entityId ? title || 'Untitled page' : 'No page selected',
    icon: <FileTextIcon />,
  };
}
