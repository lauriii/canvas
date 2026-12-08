import { useAppSelector } from '@/app/hooks';
import { selectNoCodeComponent } from '@/features/layout/layoutModelSlice';
import {
  EditorFrameContext,
  selectEditorFrameContext,
} from '@/features/ui/uiSlice';

/**
 * Whether the editor edits a synced pattern, which defines props and slots.
 *
 * @see docs/adr/0031-no-code-components-are-synced-patterns.md
 */
const useIsNoCodeComponentContext = (): boolean => {
  const editorFrameContext = useAppSelector(selectEditorFrameContext);
  const noCodeComponent = useAppSelector(selectNoCodeComponent);
  return editorFrameContext === EditorFrameContext.PATTERN && !!noCodeComponent;
};

export default useIsNoCodeComponentContext;
