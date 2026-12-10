import { useEffect, useState } from 'react';
import parse from 'html-react-parser';
import { useNavigate, useParams } from 'react-router';
import { Flex, Text, TextField } from '@radix-ui/themes';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import Dialog, { DialogFieldLabel } from '@/components/Dialog';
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
import { useCreateCodeComponentMutation } from '@/services/componentAndLayout';

const AddCodeComponentDialog = () => {
  const [componentName, setComponentName] = useState('');
  const [validationError, setValidationError] = useState('');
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

  const handleSave = async () => {
    if (validationError) {
      return;
    }

    const sourceCodeJs = getStarterComponentTemplate(componentName);
    await createCodeComponent({
      name: componentName,
      machineName: componentName.toLowerCase().replace(/\s+/g, '_'),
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
      setValidationError('');
      reset();
      dispatch(closeAllDialogs());
    }
  };

  useEffect(() => {
    if (isSuccess && data?.machineName) {
      dispatch(setCodeComponentProperty(['name', componentName]));
      setComponentName('');
      setValidationError('');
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
    setValidationError(
      newName.trim() ? validateCodeMachineNameClientSide(newName) : '',
    );
  };

  return (
    <Dialog
      open={isAddDialogOpen}
      onOpenChange={handleOpenChange}
      title="Create new code component"
      error={
        isError
          ? {
              title: `Couldn't create ${componentName.trim()}. Try again.`,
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
        <Flex direction="column" gap="2">
          <DialogFieldLabel htmlFor={'componentName'}>
            Component name
          </DialogFieldLabel>
          <TextField.Root
            autoComplete="off"
            id={'componentName'}
            value={componentName}
            onChange={(e) => handleOnChange(e.target.value)}
            placeholder="Enter a name"
            size="1"
          />
          {validationError && (
            <Text size="1" color="red" weight="medium">
              {validationError}
            </Text>
          )}
        </Flex>
      </form>
    </Dialog>
  );
};

export default AddCodeComponentDialog;
