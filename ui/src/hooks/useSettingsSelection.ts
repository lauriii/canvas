import { useAppSelector } from '@/app/hooks';
import { selectLayout } from '@/features/layout/layoutModelSlice';
import { findSlotById } from '@/features/layout/layoutUtils';
import {
  EditorFrameContext,
  selectEditorFrameContext,
  selectSelectedComponentUuid,
} from '@/features/ui/uiSlice';

/**
 * Returns the id of the single selected node that has settings to show.
 *
 * A slot selected outside the template editor has no settings: selecting it
 * only makes Library Insert place items in that slot. In the template editor,
 * a selected slot's settings offer to expose it.
 */
export function useSettingsSelection(): string | undefined {
  const selectedComponent = useAppSelector(selectSelectedComponentUuid);
  const isTemplateContext =
    useAppSelector(selectEditorFrameContext) === EditorFrameContext.TEMPLATE;
  const isSlotWithoutSettings = useAppSelector(
    (state) =>
      !isTemplateContext &&
      !!selectedComponent &&
      !!findSlotById(selectLayout(state), selectedComponent),
  );
  return isSlotWithoutSettings ? undefined : selectedComponent;
}

export default useSettingsSelection;
