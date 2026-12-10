import { useEffect, useState } from 'react';
import { TextField } from '@radix-ui/themes';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import Dialog, { DialogField } from '@/components/Dialog';
import {
  selectDialogOpen,
  setDialogWithDataClosed,
} from '@/features/ui/dialogSlice';
import { useUpdatePatternMutation } from '@/services/patterns';

const RenamePatternDialog = () => {
  const dispatch = useAppDispatch();
  const { renamePatternConfirm } = useAppSelector(selectDialogOpen);
  const { open, data } = renamePatternConfirm;
  const { name, id } = data;
  const [patternName, setPatternName] = useState('');
  const [updatePattern, { isLoading, isSuccess, isError, error, reset }] =
    useUpdatePatternMutation();
  const isEmptyOrUnchanged = !patternName.trim() || patternName === name;

  // Prefill the input with the current name whenever the dialog opens for a
  // pattern.
  useEffect(() => {
    if (open) {
      setPatternName(name ?? '');
    }
  }, [open, name]);

  const handleRename = async () => {
    if (!id || isEmptyOrUnchanged) {
      return;
    }
    await updatePattern({ id, name: patternName });
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      reset();
      dispatch(setDialogWithDataClosed('renamePatternConfirm'));
    }
  };

  useEffect(() => {
    if (isSuccess) {
      dispatch(setDialogWithDataClosed('renamePatternConfirm'));
    }
    if (isError) {
      console.error('Failed to rename pattern:', error);
    }
  }, [isSuccess, isError, dispatch, error]);

  return (
    <Dialog
      open={open}
      onOpenChange={handleOpenChange}
      title="Rename pattern"
      error={
        isError
          ? {
              title: `Couldn't rename ${name}. Try again.`,
            }
          : undefined
      }
      footer={{
        cancelText: 'Cancel',
        confirmText: 'Rename',
        onConfirm: handleRename,
        isConfirmDisabled: isEmptyOrUnchanged,
        isConfirmLoading: isLoading,
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleRename();
        }}
      >
        <DialogField label="Name" htmlFor="patternRenameInput">
          <TextField.Root
            autoComplete="off"
            id="patternRenameInput"
            value={patternName}
            onChange={(e) => setPatternName(e.target.value)}
            size="1"
          />
        </DialogField>
      </form>
    </Dialog>
  );
};

export default RenamePatternDialog;
