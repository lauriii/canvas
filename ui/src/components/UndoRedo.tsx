import { useEffect } from 'react';
import { useHotkeys } from 'react-hotkeys-hook';
import { ResetIcon } from '@radix-ui/react-icons';
import { Button } from '@radix-ui/themes';

import { useAppSelector } from '@/app/hooks';
import { selectUnappliedEditOpen } from '@/features/ui/uiSlice';
import { useUndoRedo } from '@/hooks/useUndoRedo';
import { isKeyInUnappliedDraft } from '@/utils/editorShortcuts';

import styles from '@/components/topbar/Topbar.module.css';

const UndoRedo = () => {
  const undoRedo = useUndoRedo();
  // While the transform panel of a prop is open, undo and redo would change
  // the stored layout under the edit in it: they wait until it is applied or
  // canceled. A text input of the panel keeps the browser's own undo (see
  // isKeyInUnappliedDraft()).
  // @see ui/src/components/form/components/drupal/PropLinkController.tsx
  const unappliedEditOpen = useAppSelector(selectUnappliedEditOpen);
  const isUndoable = undoRedo.isUndoable && !unappliedEditOpen;
  const isRedoable = undoRedo.isRedoable && !unappliedEditOpen;
  const dispatchUndo = () => isUndoable && undoRedo.dispatchUndo();
  const dispatchRedo = () => isRedoable && undoRedo.dispatchRedo();

  // The useHotKeys hook listens to the parent document.
  // 'mod' listens for cmd on Mac and ctrl on Windows.
  useHotkeys(
    'mod+z',
    () => {
      dispatchUndo();
    },
    {
      // Enable hotkeys on form tags. Ignore the default behavior of the browser and
      // have redux handle the undo so it's correctly added to redux's history.
      enableOnFormTags: true,
      preventDefault: true,
      // An edit that is not applied yet keeps the browser's own undo: an undo
      // of the layout would change what the edit applies to, or drop it.
      ignoreEventWhen: isKeyInUnappliedDraft,
    },
  );

  // Mac redo is cmd+shift+z, Windows redo is ctrl+y.
  useHotkeys(
    ['meta+shift+z', 'ctrl+y'],
    () => {
      dispatchRedo();
    },
    {
      enableOnFormTags: true,
      preventDefault: true,
      ignoreEventWhen: isKeyInUnappliedDraft,
    },
  );

  // Add an event listener for a message from the iFrame that a user used hot keys for undo/redo
  // while inside the iFrame.
  useEffect(() => {
    function dispatchUndoRedo(event: MessageEvent) {
      if (event.data === 'dispatchUndo') {
        dispatchUndo();
      }
      if (event.data === 'dispatchRedo') {
        dispatchRedo();
      }
    }
    window.addEventListener('message', dispatchUndoRedo);
    return () => {
      window.removeEventListener('message', dispatchUndoRedo);
    };
  });

  return (
    <>
      <Button
        variant="ghost"
        color="gray"
        size="1"
        className={styles.topBarButton}
        onClick={() => dispatchUndo()}
        disabled={!isUndoable}
        aria-label="Undo"
      >
        <ResetIcon height="16" width="auto" />
      </Button>
      <Button
        variant="ghost"
        color="gray"
        size="1"
        className={styles.topBarButton}
        onClick={() => dispatchRedo()}
        disabled={!isRedoable}
        aria-label="Redo"
      >
        <ResetIcon
          height="16"
          width="auto"
          style={{ transform: 'scaleX(-1)' }}
        />
      </Button>
    </>
  );
};

export default UndoRedo;
