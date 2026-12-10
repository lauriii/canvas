import { useParams } from 'react-router';

import { useAppSelector } from '@/app/hooks';
import {
  EditorFrameContext,
  selectEditorFrameContext,
} from '@/features/ui/uiSlice';
import { PAGE_VARIANT_ENTITY_TYPE } from '@/services/pageVariants';

/**
 * The kind of entity whose slots the editor can expose, if any.
 *
 * - 'template': a content template. A field on the bundle backs each exposed
 *   slot, and editors customize its content per item.
 * - 'pageVariant': a page variant. Content templates that select the variant
 *   fill its exposed slots by name.
 * - null: the edited entity cannot expose slots.
 *
 * @see \Drupal\canvas\Plugin\Validation\Constraint\ValidExposedSlotConstraintValidator
 */
export type ExposedSlotOwner = 'template' | 'pageVariant' | null;

const useExposedSlotOwner = (): ExposedSlotOwner => {
  const editorFrameContext = useAppSelector(selectEditorFrameContext);
  const { entityType } = useParams();
  if (editorFrameContext === EditorFrameContext.TEMPLATE) {
    return 'template';
  }
  if (
    editorFrameContext === EditorFrameContext.ENTITY &&
    entityType === PAGE_VARIANT_ENTITY_TYPE
  ) {
    return 'pageVariant';
  }
  return null;
};

export default useExposedSlotOwner;
