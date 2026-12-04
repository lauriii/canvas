import { AlertDialog, Button, Flex } from '@radix-ui/themes';

import { formatRevisionDate } from '@/features/pageHistory/formatRevisionDate';

import type { RefObject } from 'react';
import type { PageDraft, PageRevision } from '@/services/content';

interface RestoreRevisionDialogProps {
  // The version to restore; the dialog is open while there is one.
  revision: Pick<PageRevision, 'id' | 'created'> | null;
  // The page's unpublished changes, which restoring replaces.
  draft: PageDraft | null;
  // Whether the page's unpublished changes are being checked again, so the
  // warning about them may be outdated.
  checking?: boolean;
  // What gets the focus back when the dialog closes. What opened it may be
  // gone by then, like a button in the closed history popover.
  returnFocusRef?: RefObject<HTMLElement | null>;
  // Whether the version is being restored. The dialog then stays open and
  // cannot be closed: it covers the editor, which must not change until the
  // restored version is loaded into it.
  restoring?: boolean;
  onCancel: () => void;
  onRestore: (revisionId: number) => void;
}

/**
 * Asks before restoring a revision, saying what it does and does not do.
 */
const RestoreRevisionDialog = ({
  revision,
  draft,
  checking = false,
  returnFocusRef,
  restoring = false,
  onCancel,
  onRestore,
}: RestoreRevisionDialogProps) => (
  <AlertDialog.Root
    open={revision !== null}
    onOpenChange={(open) => !open && !restoring && onCancel()}
  >
    <AlertDialog.Content
      maxWidth="450px"
      onCloseAutoFocus={(event) => {
        if (returnFocusRef?.current) {
          event.preventDefault();
          returnFocusRef.current.focus();
        }
      }}
    >
      <AlertDialog.Title>Restore this version?</AlertDialog.Title>
      <AlertDialog.Description size="2">
        The page goes back to how it was on{' '}
        {revision && formatRevisionDate(revision.created)}, as unpublished
        changes. Nothing goes live until you publish.
      </AlertDialog.Description>
      {draft && (
        <AlertDialog.Description size="2" mt="3" color="red">
          This replaces the page&rsquo;s unpublished changes, last saved by{' '}
          {draft.author ?? 'a deleted user'} on{' '}
          {formatRevisionDate(draft.updated)}. They can&rsquo;t be brought back.
        </AlertDialog.Description>
      )}
      <Flex gap="3" mt="4" justify="end">
        <AlertDialog.Cancel>
          <Button variant="soft" color="gray" disabled={restoring}>
            Cancel
          </Button>
        </AlertDialog.Cancel>
        {/* Not an AlertDialog.Action, which would close the dialog before
            the version is restored. */}
        <Button
          color={draft ? 'red' : undefined}
          loading={checking || restoring}
          onClick={() => revision && onRestore(revision.id)}
        >
          {draft ? 'Replace changes' : 'Restore'}
        </Button>
      </Flex>
    </AlertDialog.Content>
  </AlertDialog.Root>
);

export default RestoreRevisionDialog;
