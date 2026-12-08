import { useCallback, useEffect, useState } from 'react';
import { Flex, Text, TextField } from '@radix-ui/themes';

import { useAppDispatch, useAppSelector, useAppStore } from '@/app/hooks';
import Dialog, { DialogFieldLabel } from '@/components/Dialog';
import { selectLayout, selectModel } from '@/features/layout/layoutModelSlice';
import {
  findComponentByUuid,
  recurseNodes,
} from '@/features/layout/layoutUtils';
import {
  selectDialogOpen,
  setDialogClosed,
  setDialogOpen,
} from '@/features/ui/dialogSlice';
import { selectSelectedComponentUuid } from '@/features/ui/uiSlice';
import useGetComponentName from '@/hooks/useGetComponentName';
import { useSavePatternMutation } from '@/services/patterns';
import { waitForComponentUpdates } from '@/services/preview';

import {
  EMPTY_NAME_MESSAGE,
  getPatternErrorMessage,
} from './savePatternDialogText';

import type React from 'react';
import type { SerializedError } from '@reduxjs/toolkit';
import type { FetchBaseQueryError } from '@reduxjs/toolkit/query/react';
import type {
  ComponentModels,
  ComponentNode,
} from '@/features/layout/layoutModelSlice';

/**
 * Gets the message of a validation error (422) about the name, if any.
 *
 * The server derives the pattern ID from the name, so errors about either are
 * shown next to the name field.
 */
function getNameErrorMessage(
  error: FetchBaseQueryError | SerializedError | undefined,
): string | null {
  if (!error || !('status' in error) || error.status !== 422) {
    return null;
  }
  const errors = (
    error.data as {
      errors?: { detail?: string; source?: { pointer?: string } }[];
    }
  )?.errors;
  const messages = (Array.isArray(errors) ? errors : [])
    .filter(({ source }) => ['label', 'id'].includes(source?.pointer ?? ''))
    .map(({ detail }) => detail)
    .filter(Boolean);
  return messages.length > 0 ? messages.join(' ') : null;
}

/**
 * Gets the models of a component and its descendants.
 */
function getSubtreeModels(
  node: ComponentNode,
  model: ComponentModels,
): ComponentModels {
  const subtreeModels: ComponentModels = {};
  if (model[node.uuid]) {
    subtreeModels[node.uuid] = model[node.uuid];
  }
  recurseNodes(node, (descendant) => {
    if (model[descendant.uuid]) {
      subtreeModels[descendant.uuid] = model[descendant.uuid];
    }
  });
  return subtreeModels;
}

/**
 * Saves the selected component and its descendants to the library as a
 * pattern, which is copied on insert.
 */
const SavePatternDialog: React.FC = () => {
  const dialogKey = 'saveAsPattern';
  const isOpen = useAppSelector(selectDialogOpen)[dialogKey];
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const selectedComponent = useAppSelector(selectSelectedComponentUuid);
  const layout = useAppSelector(selectLayout);
  // The selection when the dialog opened. A change to the selection or the
  // model while the dialog is open must not change what the dialog says or
  // saves, or replace the typed name. It is kept after closing, so the closing
  // dialog does not change either, and cleared when it opens again.
  const [subject, setSubject] = useState<{
    uuid: string;
    name: string;
  } | null>(null);
  const subjectUuid = subject?.uuid ?? selectedComponent;
  const selectedNode = findComponentByUuid(layout, subjectUuid || '');
  const selectedComponentName = useGetComponentName(selectedNode);
  const subjectName = subject?.name ?? selectedComponentName;
  const [patternName, setPatternName] = useState('');
  // Whether the user has edited the name or tried to save, so an empty name
  // gets a message only after that.
  const [isNameTouched, setIsNameTouched] = useState(false);
  // Busy from the click until the dialog closes: waiting for the form and
  // saving are separate steps.
  const [isBusy, setIsBusy] = useState(false);
  const [savePattern, { isError, error, reset }] = useSavePatternMutation();
  const [wasOpen, setWasOpen] = useState(isOpen);
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) {
      setSubject(null);
      setPatternName('');
      setIsNameTouched(false);
      setIsBusy(false);
    }
  }

  const handleOpenChange = useCallback(
    (open: boolean) => {
      open
        ? dispatch(setDialogOpen(dialogKey))
        : dispatch(setDialogClosed(dialogKey));
      if (!open) {
        reset();
      }
    },
    [dialogKey, dispatch, reset],
  );

  // Captures the selection and suggests a name once per opening. This waits
  // for the components to load, because the selection's label comes from
  // them.
  useEffect(() => {
    if (!isOpen || subject || !selectedComponent || !selectedComponentName) {
      return;
    }
    setSubject({ uuid: selectedComponent, name: selectedComponentName });
    setPatternName(`${selectedComponentName} pattern`);
  }, [isOpen, subject, selectedComponent, selectedComponentName]);

  const handleSaveClick = useCallback(async () => {
    if (!subject || !patternName.trim()) {
      setIsNameTouched(true);
      return;
    }

    // Save what the form shows, including a change it has not saved yet.
    setIsBusy(true);
    await waitForComponentUpdates();
    const state = store.getState();
    const thisNode = findComponentByUuid(selectLayout(state), subject.uuid);
    if (!thisNode) {
      setIsBusy(false);
      return;
    }
    const modelsToSave = getSubtreeModels(thisNode, selectModel(state));

    // A grid child's placement belongs to its place in the grid, not to the
    // pattern. Nested placements stay, because their grid comes along.
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { placement, ...root } = thisNode;

    try {
      await savePattern({
        layout: [root],
        model: modelsToSave,
        name: patternName,
      }).unwrap();
    } catch {
      // The dialog shows the error.
      setIsBusy(false);
      return;
    }

    dispatch(setDialogClosed(dialogKey));
    reset();
  }, [savePattern, subject, patternName, dispatch, store, dialogKey, reset]);

  const handleInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setPatternName(event.target.value);
    setIsNameTouched(true);
    // A server error about the old name no longer applies.
    if (isError) {
      reset();
    }
  };

  useEffect(() => {
    if (isError) {
      console.error('Save failed', error);
    }
  }, [isError, error]);

  if (!subjectUuid) {
    return null;
  }

  const inputId = 'patternName';
  const serverNameError = isError ? getNameErrorMessage(error) : null;
  const nameError =
    isNameTouched && !patternName.trim() ? EMPTY_NAME_MESSAGE : serverNameError;
  const nameMessageId = nameError ? `${inputId}Error` : undefined;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={handleOpenChange}
      title="Create pattern"
      description={`Saves "${subjectName}" in Patterns. Each insert is a copy, so changing the pattern later does not change pages.`}
      error={
        isError && !serverNameError
          ? {
              title: 'Failed to save pattern',
              message: getPatternErrorMessage(error),
            }
          : undefined
      }
      footer={{
        cancelText: 'Cancel',
        confirmText: 'Create pattern',
        onConfirm: handleSaveClick,
        isConfirmDisabled: !subject || !patternName.trim(),
        isConfirmLoading: isBusy,
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!isBusy) {
            handleSaveClick();
          }
        }}
      >
        <Flex direction="column" gap="2">
          <label>
            <DialogFieldLabel htmlFor={inputId}>Pattern name</DialogFieldLabel>
            <TextField.Root
              autoComplete="off"
              value={patternName}
              onChange={handleInputChange}
              placeholder="Enter a name"
              id={inputId}
              name={inputId}
              size="1"
              disabled={isBusy}
              aria-invalid={nameError ? true : undefined}
              aria-describedby={nameMessageId}
            />
          </label>
          {nameError && (
            <Text id={`${inputId}Error`} color="red" size="1">
              {nameError}
            </Text>
          )}
        </Flex>
      </form>
    </Dialog>
  );
};

export default SavePatternDialog;
