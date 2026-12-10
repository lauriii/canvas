import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { Button, Tooltip } from '@radix-ui/themes';

import { useAppSelector } from '@/app/hooks';
import { useWorkspaceReturn } from '@/features/build/shell/workspaceReturn';
import { selectIsProcessing } from '@/features/code-editor/codeEditorSlice';
import useReturnTo from '@/hooks/useReturnTo';
import {
  usePostPatternLayoutMutation,
  usePostTemplateLayoutMutation,
} from '@/services/componentAndLayout';
import { useQueuedPostPreviewMutation } from '@/services/preview';

import styles from './BuildShell.module.css';

/**
 * Whether an editor's change is still being saved.
 *
 * Code editor changes save after a short delay and compile first. Canvas
 * editor changes save with the preview request of the page, template or
 * pattern: those share fixed cache keys with the editor's own hooks.
 *
 * @see SavingOverlay
 * @see Preview
 */
export const useIsAutoSaving = (): boolean => {
  const isSavingCode = useAppSelector(selectIsProcessing);
  const [, { isLoading: isSavingPage }] = useQueuedPostPreviewMutation({
    fixedCacheKey: 'editorFramePreview',
  });
  const [, { isLoading: isSavingTemplate }] = usePostTemplateLayoutMutation({
    fixedCacheKey: 'editorFrameTemplatePreview',
  });
  const [, { isLoading: isSavingPattern }] = usePostPatternLayoutMutation({
    fixedCacheKey: 'editorFramePatternPreview',
  });
  return isSavingCode || isSavingPage || isSavingTemplate || isSavingPattern;
};

const AUTO_SAVE_NOTE = 'Changes save automatically';

interface DoneButtonProps {
  // Where "Done" goes without a page to go back to.
  fallbackPath: string;
}

/**
 * Leaves the item open in Build's editor: the last button of the top bar.
 *
 * It reads "Done" in every editor. Opened from a page (?from=), it returns
 * there, with the same component selected, and its tooltip names the page:
 * "← <page>", first in the breadcrumb, leads there too. Otherwise it goes to
 * the fallback path.
 *
 * It is solid and dark, so it stands apart from the review button, the top
 * bar's one accent, and from the gray "No changes". Every change is
 * auto-saved, so it never asks to confirm, and its tooltip says so: clicked
 * while a change is still saving, it shows a spinner in place of its label,
 * at the same width, and leaves once the save is done. Its label stays put
 * otherwise, as the code editor saves after every pause in typing.
 *
 * @see features/build/shell/workspaceReturn.ts
 */
const DoneButton = ({ fallbackPath }: DoneButtonProps) => {
  const navigate = useNavigate();
  const { from, editReturnLabel } = useWorkspaceReturn();
  const { returnToPage } = useReturnTo();
  const isAutoSaving = useIsAutoSaving();
  const [isLeaving, setIsLeaving] = useState(false);

  const leave = useCallback(() => {
    if (from) {
      returnToPage();
    } else {
      navigate(fallbackPath);
    }
  }, [from, returnToPage, navigate, fallbackPath]);

  // Leave once the save in flight is done.
  useEffect(() => {
    if (isLeaving && !isAutoSaving) {
      setIsLeaving(false);
      leave();
    }
  }, [isLeaving, isAutoSaving, leave]);

  return (
    <Tooltip
      content={
        from ? (
          <span className={styles.tipLines}>
            <span>Back to {editReturnLabel ?? 'page'}</span>
            <span className={styles.tipNote}>{AUTO_SAVE_NOTE}</span>
          </span>
        ) : (
          AUTO_SAVE_NOTE
        )
      }
      side="bottom"
    >
      <Button
        size="2"
        variant="solid"
        color="gray"
        highContrast
        onClick={() => (isAutoSaving ? setIsLeaving(true) : leave())}
        loading={isLeaving}
        aria-busy={isLeaving || undefined}
        data-testid="canvas-build-done"
      >
        Done
      </Button>
    </Tooltip>
  );
};

export default DoneButton;
