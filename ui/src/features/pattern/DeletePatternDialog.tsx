import { useEffect } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import Dialog from '@/components/Dialog';
import { getSectionListPath } from '@/features/build/BuildSectionPage';
import { PATTERNS_PATH } from '@/features/build/sections/patterns';
import { useWorkspaceReturn } from '@/features/build/shell/workspaceReturn';
import {
  selectDialogOpen,
  setDialogWithDataClosed,
} from '@/features/ui/dialogSlice';
import useReturnTo from '@/hooks/useReturnTo';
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
  const navigate = useNavigate();
  const { from } = useWorkspaceReturn();
  const { returnToPage } = useReturnTo();
  // The open item page or editor, if the deleted pattern is shown in one.
  const openId = pathname.startsWith(`${PATTERNS_PATH}/`) ? itemId : patternId;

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
      if (openId && openId === id) {
        // The open pattern is gone: go back to the page Build was opened
        // from, else to Build's list. Its item page is gone too.
        if (from && patternId) {
          returnToPage();
        } else {
          navigate(getSectionListPath(PATTERNS_PATH, from));
        }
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
    from,
    patternId,
    returnToPage,
    navigate,
  ]);

  return (
    <Dialog
      open={open}
      onOpenChange={handleOpenChange}
      title="Delete pattern"
      description={`Are you sure you want to delete "${name}"? This action cannot be undone.`}
      error={
        isError
          ? {
              title: 'Failed to delete pattern',
              message: `An error ${
                'status' in error ? '(HTTP ' + error.status + ')' : ''
              } occurred while deleting the pattern. Please check the browser console for more details.`,
              resetButtonText: 'Try again',
              onReset: handleDelete,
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
