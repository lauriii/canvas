import { useEffect, useState } from 'react';
import parse from 'html-react-parser';
import { useNavigate, useParams } from 'react-router';
import { TextField } from '@radix-ui/themes';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import Dialog, { DialogField } from '@/components/Dialog';
import {
  useWorkspaceReturn,
  withFrom,
} from '@/features/build/shell/workspaceReturn';
import { setCodeComponentProperty } from '@/features/code-editor/codeEditorSlice';
import getStarterComponentTemplate from '@/features/code-editor/starterComponentTemplate';
import { getTranslatableStringsPayload } from '@/features/code-editor/utils/utils';
import { extractErrorMessageFromApiResponse } from '@/features/error-handling/error-handling';
import {
  closeAllDialogs,
  selectDialogStates,
} from '@/features/ui/codeComponentDialogSlice';
import { validateCodeMachineNameClientSide } from '@/features/validation/validation';
import useEditorNavigation from '@/hooks/useEditorNavigation';
import {
  useCreateCodeComponentMutation,
  useGetCodeComponentsQuery,
} from '@/services/componentAndLayout';

import type { FetchBaseQueryError } from '@reduxjs/toolkit/query';

/**
 * Returns the machine name a code component's name gives.
 */
const toMachineName = (name: string) => name.toLowerCase().replace(/\s+/g, '_');

const AddCodeComponentDialog = () => {
  const [componentName, setComponentName] = useState('');
  const [
    createCodeComponent,
    { isLoading, isSuccess, isError, error, reset, data },
  ] = useCreateCodeComponentMutation();
  const { urlForCodeEditor } = useEditorNavigation();
  const navigate = useNavigate();
  // Build's list keeps the page it was opened from; so does the editor.
  const { from } = useWorkspaceReturn();
  const dispatch = useAppDispatch();
  const { isAddDialogOpen } = useAppSelector(selectDialogStates);
  const { entityId, entityType } = useParams();
  // The code components there are: a name one of them has is taken.
  const { data: codeComponents } = useGetCodeComponentsQuery(undefined, {
    skip: !isAddDialogOpen,
  });

  const machineName = toMachineName(componentName.trim());
  const taken = machineName ? codeComponents?.[machineName] : undefined;
  // The server says a name is taken with a 409, e.g. for a component made
  // since the list loaded.
  const isConflict =
    isError &&
    !!error &&
    'status' in error &&
    (error as FetchBaseQueryError).status === 409;
  // What is wrong with the name, under its field: trying again won't help.
  let validationError = componentName.trim()
    ? validateCodeMachineNameClientSide(componentName)
    : '';
  if (!validationError && (taken || isConflict)) {
    validationError = `A code component named ${taken?.name ?? componentName.trim()} already exists.`;
  }

  const handleSave = async () => {
    if (validationError) {
      return;
    }

    const sourceCodeJs = getStarterComponentTemplate(componentName);
    await createCodeComponent({
      name: componentName,
      machineName: toMachineName(componentName),
      // Mark this code component as "internal": do not make it available to Content Creators yet.
      // @see docs/config-management.md, section 3.2.1
      status: false,
      sourceCodeJs,
      sourceCodeCss: '',
      compiledJs: '',
      compiledCss: '',
      importedJsComponents: [],
      dataDependencies: {},
      ...getTranslatableStringsPayload(sourceCodeJs),
    });
  };

  const handleOpenChange = (open: boolean) => {
    if (!open) {
      setComponentName('');
      reset();
      dispatch(closeAllDialogs());
    }
  };

  useEffect(() => {
    if (isSuccess && data?.machineName) {
      dispatch(setCodeComponentProperty(['name', componentName]));
      setComponentName('');
      dispatch(closeAllDialogs());
      navigate(withFrom(urlForCodeEditor(data.machineName), from));
      reset();
    }
  }, [
    isSuccess,
    data?.machineName,
    dispatch,
    navigate,
    urlForCodeEditor,
    from,
    componentName,
    reset,
    entityType,
    entityId,
  ]);

  useEffect(() => {
    if (isError) {
      console.error('Failed to create code component:', error);
    }
  }, [isError, error]);

  const handleOnChange = (newName: string) => {
    setComponentName(newName);
    // A failed request was for the name as it was.
    if (isError) {
      reset();
    }
  };

  return (
    <Dialog
      open={isAddDialogOpen}
      onOpenChange={handleOpenChange}
      title="New code component"
      error={
        isError && !isConflict
          ? {
              title: "Couldn't create the code component. Try again.",
              // The server's validation messages say what to change.
              message: parse(extractErrorMessageFromApiResponse(error)),
            }
          : undefined
      }
      footer={{
        cancelText: 'Cancel',
        confirmText: 'Create',
        onConfirm: handleSave,
        isConfirmDisabled: !componentName.trim() || !!validationError,
        isConfirmLoading: isLoading,
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (componentName.trim() && !validationError) {
            handleSave();
          }
        }}
      >
        <DialogField
          label="Name"
          htmlFor="componentName"
          error={validationError}
        >
          <TextField.Root
            autoComplete="off"
            id="componentName"
            value={componentName}
            onChange={(e) => handleOnChange(e.target.value)}
            size="1"
          />
        </DialogField>
      </form>
    </Dialog>
  );
};

export default AddCodeComponentDialog;
