import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { toast } from 'sonner';
import { Flex, Text, TextField } from '@radix-ui/themes';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import Dialog, { DialogFieldLabel } from '@/components/Dialog';
import {
  selectDialogOpen,
  setDialogWithDataClosed,
} from '@/features/ui/dialogSlice';
import { useGetComponentsQuery } from '@/services/componentAndLayout';
import { useConvertPatternToComponentMutation } from '@/services/patterns';
import { useGetAllPendingChangesQuery } from '@/services/pendingChangesApi';
import {
  waitForComponentUpdates,
  waitForPreviewRequests,
} from '@/services/preview';
import { findInChanges } from '@/utils/function-utils';

import {
  getComponentNameForPattern,
  getPatternErrorMessage,
  PATTERN_NAME_MAX_LENGTH,
} from './savePatternDialogText';
import useComponentNameWarning, {
  getAvailableComponentName,
} from './useComponentNameWarning';

/**
 * Confirms converting a pattern to a no-code component.
 *
 * @see docs/adr/0031-no-code-components-are-synced-patterns.md
 */
const ConvertPatternDialog = () => {
  const dispatch = useAppDispatch();
  const { patternId } = useParams();
  const { convertPatternToComponentConfirm } = useAppSelector(selectDialogOpen);
  const { open, data } = convertPatternToComponentConfirm;
  const [convertPattern, { isLoading, isError, error, reset }] =
    useConvertPatternToComponentMutation();
  const { name: patternName, id } = data;
  const [name, setName] = useState('');
  const [isNameSuggested, setIsNameSuggested] = useState(false);
  const [isWaiting, setIsWaiting] = useState(false);
  // Closing clears the dialog data, so the closing dialog shows the name it
  // was opened with.
  const [shownPatternName, setShownPatternName] = useState(patternName);
  if (open && patternName !== undefined && patternName !== shownPatternName) {
    setShownPatternName(patternName);
  }
  const { data: components } = useGetComponentsQuery(undefined, {
    skip: !open,
  });
  const nameWarning = useComponentNameWarning(name, open);
  // Converting keeps an unpublished draft of the pattern as a draft, so pages
  // show the published layout until it is published.
  const { data: pendingChanges } = useGetAllPendingChangesQuery(undefined, {
    skip: !open,
  });
  const hasDraft =
    !!pendingChanges && findInChanges(pendingChanges, id, 'pattern');

  // Suggests a name once per opening, when the components have loaded. The
  // list changes again when the conversion succeeds.
  useEffect(() => {
    if (!open) {
      setIsNameSuggested(false);
      return;
    }
    if (isNameSuggested || !components) {
      return;
    }
    setIsNameSuggested(true);
    setName(
      getAvailableComponentName(
        components,
        getComponentNameForPattern(patternName ?? ''),
      ),
    );
  }, [open, isNameSuggested, components, patternName]);

  const handleConvert = async () => {
    if (!id || !isNameSuggested || !name.trim() || isLoading || isWaiting) {
      return;
    }
    // The open pattern editor may still be saving a change to this pattern.
    if (id === patternId) {
      setIsWaiting(true);
      await waitForComponentUpdates();
      await waitForPreviewRequests();
      setIsWaiting(false);
    }
    try {
      await convertPattern({ id, name: name.trim() }).unwrap();
    } catch (convertError) {
      // The dialog shows the error.
      console.error('Failed to convert pattern:', convertError);
      return;
    }
    dispatch(setDialogWithDataClosed('convertPatternToComponentConfirm'));
    reset();
    // The pattern editor hides the component it edits from the library.
    toast.success(
      id === patternId
        ? `"${name.trim()}" is now a component.`
        : `"${name.trim()}" is now a component. Find it in the Library under Components.`,
      // The default toast width fits only short status messages, and the
      // toaster is narrower than this one.
      { style: { width: 'max-content', paddingInline: 'var(--space-3)' } },
    );
  };

  const handleOpenChange = (open: boolean) => {
    if (!open) {
      reset();
      dispatch(setDialogWithDataClosed('convertPatternToComponentConfirm'));
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={handleOpenChange}
      title="Convert to component"
      description={`"${shownPatternName}" moves to Components. Publishing a change to it updates every page that uses it. Pages that already have a copy keep it. This cannot be undone.`}
      error={
        isError
          ? {
              title: 'Failed to convert pattern',
              message: getPatternErrorMessage(error),
            }
          : undefined
      }
      footer={{
        cancelText: 'Cancel',
        confirmText: 'Convert',
        onConfirm: handleConvert,
        isConfirmDisabled: !isNameSuggested || !name.trim(),
        isConfirmLoading: isLoading || isWaiting,
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          handleConvert();
        }}
      >
        <Flex direction="column" gap="2">
          {hasDraft && (
            <Text size="2">
              Unpublished changes stay a draft. Publish them to update pages.
            </Text>
          )}
          <label>
            <DialogFieldLabel htmlFor="convertedComponentName">
              Component name
            </DialogFieldLabel>
            <TextField.Root
              autoComplete="off"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Enter a name"
              id="convertedComponentName"
              name="convertedComponentName"
              size="1"
              maxLength={PATTERN_NAME_MAX_LENGTH}
              disabled={isLoading || isWaiting}
              aria-describedby={
                nameWarning ? 'convertedComponentNameWarning' : undefined
              }
            />
          </label>
          {nameWarning && (
            <Text id="convertedComponentNameWarning" color="amber" size="1">
              {nameWarning}
            </Text>
          )}
        </Flex>
      </form>
    </Dialog>
  );
};

export default ConvertPatternDialog;
