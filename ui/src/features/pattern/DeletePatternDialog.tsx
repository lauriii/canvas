import { useEffect } from 'react';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import Dialog from '@/components/Dialog';
import { getComponentInUseText } from '@/features/pattern/savePatternDialogText';
import {
  selectDialogOpen,
  setDialogWithDataClosed,
} from '@/features/ui/dialogSlice';
import {
  useDeletePatternMutation,
  useGetPatternUsageQuery,
} from '@/services/patterns';

const DeletePatternDialog = () => {
  const dispatch = useAppDispatch();
  const { deletePatternConfirm } = useAppSelector(selectDialogOpen);
  const { open, data } = deletePatternConfirm;
  const [deletePattern, { isLoading, isSuccess, isError, error, reset }] =
    useDeletePatternMutation();
  const { name, id, synced } = data;
  // A synced pattern is a no-code component.
  const noun = synced ? 'component' : 'pattern';
  // The server forbids deleting a component that pages or other components
  // use: they would lose it. It is asked before the user confirms.
  const { data: usage, isFetching: isUsageFetching } = useGetPatternUsageQuery(
    id ?? '',
    { skip: !open || !synced || !id },
  );
  const isInUse =
    synced &&
    (usage?.deletable === false ||
      (isError && 'status' in error && error.status === 403));

  const handleDelete = async () => {
    if (!id) {
      return;
    }
    await deletePattern({ id, synced });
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
    }
    if (isError) {
      console.error('Failed to delete pattern:', error);
    }
  }, [isSuccess, isError, dispatch, error]);

  return (
    <Dialog
      open={open}
      onOpenChange={handleOpenChange}
      title={`Delete ${noun}`}
      description={
        isInUse
          ? getComponentInUseText(name ?? '', usage?.usages)
          : synced
            ? `Are you sure you want to delete "${name}"? This action cannot be undone.`
            : `Delete "${name}"? Pages that already have a copy keep it. This cannot be undone.`
      }
      error={
        isError && !isInUse
          ? {
              title: `Failed to delete ${noun}`,
              message: 'Try again, or contact your site administrator.',
            }
          : undefined
      }
      footer={
        isInUse
          ? { cancelText: 'Close' }
          : {
              cancelText: 'Cancel',
              confirmText: 'Delete',
              onConfirm: handleDelete,
              isConfirmDisabled: isUsageFetching,
              isConfirmLoading: isLoading,
              isDanger: true,
            }
      }
    />
  );
};

export default DeletePatternDialog;
