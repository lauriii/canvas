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
 * Opened from a page (?from=), it reads "Back to <page>" and returns there,
 * with the same component selected. A long page name shortens to 200px, and
 * it reads "Back" when the top bar is short of room: its tooltip names the
 * page first. It is then the only way back: the breadcrumb leaves it out.
 * Otherwise it reads "Done" and goes to the fallback path.
 *
 * It is soft, so the review button stays the top bar's one primary action.
 * Every change is auto-saved, so it never asks to confirm, and its tooltip
 * says so: clicked while a change is still saving, it shows a spinner in
 * place of its label, at the same width, and leaves once the save is done.
 * Its label stays put otherwise, as the code editor saves after every pause
 * in typing.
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

  const target = editReturnLabel ?? 'page';
  return (
    <Tooltip
      content={
        from ? (
          <span className={styles.tipLines}>
            <span>Back to {target}</span>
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
        variant="soft"
        onClick={() => (isAutoSaving ? setIsLeaving(true) : leave())}
        loading={isLeaving}
        aria-busy={isLeaving || undefined}
        data-testid="canvas-build-done"
      >
        {/* A long page name shortens; short of room, "Back to <page>"
            reads "Back". The tooltip and screen readers keep the name. */}
        <span className={styles.doneLabel}>
          {from ? (
            <>
              Back<span className={styles.doneTarget}> to {target}</span>
            </>
          ) : (
            'Done'
          )}
        </span>
      </Button>
    </Tooltip>
  );
};

export default DoneButton;
