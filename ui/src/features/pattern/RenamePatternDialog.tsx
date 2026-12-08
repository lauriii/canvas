import { useEffect, useState } from 'react';
import { Flex, Text, TextField } from '@radix-ui/themes';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import Dialog, { DialogFieldLabel } from '@/components/Dialog';
import { NO_CODE_COMPONENT_PREFIX } from '@/features/pattern/noCodeComponentId';
import { PATTERN_NAME_MAX_LENGTH } from '@/features/pattern/savePatternDialogText';
import useComponentNameWarning from '@/features/pattern/useComponentNameWarning';
import {
  selectDialogOpen,
  setDialogWithDataClosed,
} from '@/features/ui/dialogSlice';
import { useUpdatePatternMutation } from '@/services/patterns';

const RenamePatternDialog = () => {
  const dispatch = useAppDispatch();
  const { renamePatternConfirm } = useAppSelector(selectDialogOpen);
  const { open, data } = renamePatternConfirm;
  const { name, id, synced } = data;
  const [patternName, setPatternName] = useState('');
  const [updatePattern, { isLoading, isSuccess, isError, error, reset }] =
    useUpdatePatternMutation();
  const isEmptyOrUnchanged = !patternName.trim() || patternName === name;
  // A synced pattern is a no-code component.
  const noun = synced ? 'component' : 'pattern';
  const nameWarning = useComponentNameWarning(
    patternName,
    Boolean(open && synced),
    `${NO_CODE_COMPONENT_PREFIX}${id}`,
  );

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
    await updatePattern({ id, name: patternName, synced });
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
      title={`Rename ${noun}`}
      error={
        isError
          ? {
              title: `Failed to rename ${noun}`,
              message: 'Try again, or contact your site administrator.',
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
        <Flex direction="column" gap="2">
          <DialogFieldLabel htmlFor="patternRenameInput">
            {synced ? 'Component name' : 'Pattern name'}
          </DialogFieldLabel>
          <TextField.Root
            autoComplete="off"
            id="patternRenameInput"
            value={patternName}
            onChange={(e) => setPatternName(e.target.value)}
            placeholder="Enter a new name"
            size="1"
            maxLength={PATTERN_NAME_MAX_LENGTH}
            aria-describedby={
              nameWarning ? 'patternRenameInputWarning' : undefined
            }
          />
          {nameWarning && (
            <Text id="patternRenameInputWarning" color="amber" size="1">
              {nameWarning}
            </Text>
          )}
        </Flex>
      </form>
    </Dialog>
  );
};

export default RenamePatternDialog;
