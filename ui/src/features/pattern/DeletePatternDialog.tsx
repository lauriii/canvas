import { useEffect } from 'react';
import { useLocation, useParams } from 'react-router';
import { Strong } from '@radix-ui/themes';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import Dialog from '@/components/Dialog';
import { useLeaveDeletedItem } from '@/features/build/BuildSectionPage';
import { getBuildSectionPath } from '@/features/build/shell/buildSections';
import { buildToast } from '@/features/build/toast';
import {
  selectDialogOpen,
  setDialogWithDataClosed,
} from '@/features/ui/dialogSlice';
import { isBuildPath } from '@/hooks/useWorkspaceMode';
import { useDeletePatternMutation } from '@/services/patterns';

const DeletePatternDialog = () => {
  const dispatch = useAppDispatch();
  const { deletePatternConfirm } = useAppSelector(selectDialogOpen);
  const { open, data } = deletePatternConfirm;
  const [deletePattern, { isLoading, isSuccess, isError, error, reset }] =
    useDeletePatternMutation();
  const { name, id } = data;
  const { patternId, itemId } = useParams();
  const { pathname } = useLocation();
  // The open item page or editor, if the deleted pattern is shown in one.
  const openId = pathname.startsWith(`${getBuildSectionPath('patterns')}/`)
    ? itemId
    : patternId;
  const leaveDeleted = useLeaveDeletedItem('patterns', !!patternId);

  const handleDelete = async () => {
    if (!id) {
      return;
    }
    await deletePattern(id);
  };

  const handleOpenChange = (open: boolean) => {
    if (!open) {
      reset();
      dispatch(setDialogWithDataClosed('deletePatternConfirm'));
    }
  };

  useEffect(() => {
    if (isSuccess) {
      dispatch(setDialogWithDataClosed('deletePatternConfirm'));
      reset();
      // Build says what it deleted; Edit's library shows it gone.
      if (isBuildPath(pathname)) {
        buildToast(`${name} deleted`);
      }
      if (openId && openId === id) {
        leaveDeleted();
      }
    }
    if (isError) {
      console.error('Failed to delete pattern:', error);
    }
  }, [
    isSuccess,
    isError,
    dispatch,
    error,
    reset,
    openId,
    id,
    leaveDeleted,
    pathname,
    name,
  ]);

  return (
    <Dialog
      open={open}
      onOpenChange={handleOpenChange}
      title="Delete pattern"
      description={
        <>
          <Strong>{name}</Strong> will be deleted. You can't undo this.
        </>
      }
      error={
        isError
          ? {
              title: `Couldn't delete ${name}. Try again.`,
            }
          : undefined
      }
      footer={{
        cancelText: 'Cancel',
        confirmText: 'Delete',
        onConfirm: handleDelete,
        isConfirmDisabled: false,
        isConfirmLoading: isLoading,
        isDanger: true,
      }}
    />
  );
};

export default DeletePatternDialog;
