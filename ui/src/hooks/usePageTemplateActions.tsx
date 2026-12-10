import { useEffect, useMemo, useState } from 'react';
import parse from 'html-react-parser';
import { Flex, Strong, TextArea, TextField } from '@radix-ui/themes';

import Dialog, { DialogField } from '@/components/Dialog';
import { buildToast, buildToastError } from '@/features/build/toast';
import { extractErrorMessageFromApiResponse } from '@/features/error-handling/error-handling';
import { useGetComponentsQuery } from '@/services/componentAndLayout';
import {
  buildCreateVariantPayload,
  buildDuplicateVariantPayload,
  getPageContentMarkerVersion,
  useCreatePageVariantMutation,
  useDeletePageVariantMutation,
  useGetDefaultPageVariantQuery,
  useGetPageVariantsQuery,
  useSetDefaultPageVariantMutation,
  useUpdatePageVariantMutation,
} from '@/services/pageVariants';

import type { PageVariant } from '@/types/PageVariant';

/**
 * Why the default page template can't be disabled or deleted.
 *
 * The server blocks both, so menus say why rather than firing a request
 * that will fail.
 */
export const SET_ANOTHER_DEFAULT_FIRST = 'Set another default first.';

interface VariantFormValues {
  label: string;
  description: string;
}

// Shared create / rename dialog. `onSubmit` receives the trimmed field values.
// Enter in the name field submits.
const VariantFormDialog = ({
  open,
  title,
  confirmText,
  initialValues,
  isSubmitting,
  isConfirmDisabled = false,
  error,
  errorTitle,
  onSubmit,
  onOpenChange,
}: {
  open: boolean;
  title: string;
  confirmText: string;
  initialValues: VariantFormValues;
  isSubmitting: boolean;
  isConfirmDisabled?: boolean;
  // What the server said, if the save failed.
  error?: string;
  // The failed save, in one sentence, e.g. "Couldn't rename Stark theme.
  // Try again."
  errorTitle: string;
  onSubmit: (values: VariantFormValues) => void;
  onOpenChange: (open: boolean) => void;
}) => {
  const [label, setLabel] = useState(initialValues.label);
  const [description, setDescription] = useState(initialValues.description);
  // A rename that changes nothing has nothing to save.
  const isUnchanged =
    label.trim() === initialValues.label &&
    description.trim() === initialValues.description;
  const canSubmit =
    !isConfirmDisabled && !!label.trim() && !isUnchanged && !isSubmitting;
  const submit = () => {
    if (canSubmit) {
      onSubmit({ label: label.trim(), description: description.trim() });
    }
  };

  // Reset the fields whenever the dialog is (re)opened for a new target.
  useEffect(() => {
    if (open) {
      setLabel(initialValues.label);
      setDescription(initialValues.description);
    }
  }, [open, initialValues.label, initialValues.description]);

  return (
    <Dialog
      open={open}
      title={title}
      onOpenChange={onOpenChange}
      error={
        error !== undefined
          ? {
              title: errorTitle,
              // The server's validation messages say what to change.
              message: error ? parse(error) : undefined,
            }
          : undefined
      }
      footer={{
        cancelText: 'Cancel',
        confirmText,
        isConfirmDisabled: isConfirmDisabled || !label.trim() || isUnchanged,
        isConfirmLoading: isSubmitting,
        onConfirm: submit,
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Flex direction="column" gap="3">
          <DialogField label="Name" htmlFor="page-variant-label">
            <TextField.Root
              id="page-variant-label"
              data-testid="canvas-page-variant-label-input"
              autoComplete="off"
              value={label}
              size="1"
              onChange={(event) => setLabel(event.target.value)}
            />
          </DialogField>
          <DialogField
            label="Description"
            htmlFor="page-variant-description"
            optional
          >
            <TextArea
              id="page-variant-description"
              data-testid="canvas-page-variant-description-input"
              value={description}
              size="1"
              onChange={(event) => setDescription(event.target.value)}
              onKeyDown={(event) => {
                // ⌘Enter (Ctrl Enter) submits from the description too.
                if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                  event.preventDefault();
                  submit();
                }
              }}
            />
          </DialogField>
        </Flex>
      </form>
    </Dialog>
  );
};

const emptyFormValues: VariantFormValues = { label: '', description: '' };

interface PageTemplateActionsOptions {
  // Called once a page template is created, e.g. to open it.
  onCreated?: (variant: PageVariant) => void;
  // Opens a page template, from the toast that says a duplicate was made.
  onOpenCreated?: (variant: PageVariant) => void;
  // Called once a page template is deleted, e.g. to leave its page.
  onDeleted?: (variant: PageVariant) => void;
}

/**
 * Returns the page templates, what can be done to them, and the dialogs
 * that needs.
 *
 * Build's Page templates section and its item pages offer these actions:
 * create, rename, duplicate, set as default, enable or disable, and delete
 * after a confirmation. The default page template can be neither
 * disabled nor deleted. The component that uses this renders `dialogs`.
 */
const usePageTemplateActions = ({
  onCreated,
  onOpenCreated,
  onDeleted,
}: PageTemplateActionsOptions = {}) => {
  const { data: variants, error: variantsError } = useGetPageVariantsQuery();
  const { data: defaultVariant } = useGetDefaultPageVariantQuery();
  const { data: components } = useGetComponentsQuery();

  const [
    createVariant,
    { isLoading: isCreating, error: createError, reset: resetCreate },
  ] = useCreatePageVariantMutation();
  const [
    updateVariant,
    { isLoading: isUpdating, error: updateError, reset: resetUpdate },
  ] = useUpdatePageVariantMutation();
  const [
    deleteVariant,
    { isLoading: isDeleting, error: deleteError, reset: resetDelete },
  ] = useDeletePageVariantMutation();
  const [setDefaultVariant] = useSetDefaultPageVariantMutation();

  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<PageVariant | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PageVariant | null>(null);

  const existingIds = useMemo(
    () => (variants ? Object.keys(variants) : []),
    [variants],
  );
  const markerVersion = getPageContentMarkerVersion(components);
  const defaultId = defaultVariant?.default_page_variant ?? null;

  const handleCreate = async ({ label, description }: VariantFormValues) => {
    if (!markerVersion) {
      return;
    }
    try {
      const created = await createVariant(
        buildCreateVariantPayload({
          label,
          description,
          existingIds,
          markerVersion,
        }),
      ).unwrap();
      setIsCreateOpen(false);
      onCreated?.(created);
    } catch {
      // The dialog surfaces `createError`; keep it open so the user can retry.
    }
  };

  /**
   * Duplicates a page template, and says so, with a way to open the copy.
   *
   * @param name
   *   The page template's name, as the list shows it.
   */
  const duplicate = async (variant: PageVariant, name: string) => {
    try {
      const created = await createVariant(
        buildDuplicateVariantPayload({ source: variant, existingIds }),
      ).unwrap();
      buildToast(
        `${created.label || created.id} created`,
        onOpenCreated && {
          label: 'Open',
          onClick: () => onOpenCreated(created),
        },
      );
    } catch (error) {
      console.error(
        'Failed to duplicate the page template:',
        extractErrorMessageFromApiResponse(error),
      );
      buildToastError(`Couldn't duplicate ${name}. Try again.`);
    }
  };

  const handleDelete = async (variant: PageVariant) => {
    const result = await deleteVariant(variant.id);
    if (result && !result.error) {
      setDeleteTarget(null);
      resetDelete();
      buildToast(`${variant.label || variant.id} deleted`);
      onDeleted?.(variant);
    }
  };

  const handleRename = async ({ label, description }: VariantFormValues) => {
    if (!renameTarget) {
      return;
    }
    try {
      await updateVariant({
        id: renameTarget.id,
        label,
        description,
      }).unwrap();
      setRenameTarget(null);
    } catch {
      // The dialog surfaces `updateError`; keep it open so the user can retry.
    }
  };

  const deleteName = deleteTarget?.label || deleteTarget?.id;
  const dialogs = (
    <>
      {isCreateOpen && (
        <VariantFormDialog
          open={isCreateOpen}
          title="New page template"
          confirmText="Create"
          initialValues={emptyFormValues}
          isSubmitting={isCreating}
          error={
            createError
              ? extractErrorMessageFromApiResponse(createError)
              : undefined
          }
          errorTitle="Couldn't create the page template. Try again."
          onSubmit={handleCreate}
          onOpenChange={setIsCreateOpen}
        />
      )}
      {renameTarget && (
        <VariantFormDialog
          open={!!renameTarget}
          title="Rename page template"
          confirmText="Rename"
          initialValues={{
            label: renameTarget.label ?? '',
            description: renameTarget.description ?? '',
          }}
          isSubmitting={isUpdating}
          error={
            updateError
              ? extractErrorMessageFromApiResponse(updateError)
              : undefined
          }
          errorTitle={`Couldn't rename ${renameTarget.label || renameTarget.id}. Try again.`}
          onSubmit={handleRename}
          onOpenChange={(open) => {
            if (!open) {
              resetUpdate();
              setRenameTarget(null);
            }
          }}
        />
      )}
      {deleteTarget && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) {
              resetDelete();
              setDeleteTarget(null);
            }
          }}
          title="Delete page template"
          description={
            <>
              <Strong>{deleteName}</Strong> will be deleted. You can't undo
              this.
            </>
          }
          error={
            deleteError
              ? { title: `Couldn't delete ${deleteName}. Try again.` }
              : undefined
          }
          footer={{
            cancelText: 'Cancel',
            confirmText: 'Delete',
            isDanger: true,
            isConfirmLoading: isDeleting,
            onConfirm: () => void handleDelete(deleteTarget),
          }}
        />
      )}
    </>
  );

  /**
   * Makes a page template the site default.
   */
  const setDefault = async (variant: PageVariant) => {
    try {
      await setDefaultVariant(variant.id).unwrap();
    } catch (error) {
      console.error('Failed to set the default page template:', error);
      buildToastError(
        `Couldn't make ${variant.label || variant.id} the default. Try again.`,
      );
    }
  };

  /**
   * Enables or disables a page template.
   */
  const setEnabled = async (variant: PageVariant, status: boolean) => {
    try {
      await updateVariant({ id: variant.id, status }).unwrap();
    } catch (error) {
      console.error('Failed to change the page template status:', error);
      buildToastError(
        `Couldn't ${status ? 'enable' : 'disable'} ${variant.label || variant.id}. Try again.`,
      );
    }
  };

  return {
    variants,
    variantsError,
    defaultId,
    // A new page template starts with the "Page content" marker, whose
    // version comes with the components.
    canCreate: !!markerVersion,
    openCreate: () => {
      resetCreate();
      setIsCreateOpen(true);
    },
    openRename: setRenameTarget,
    duplicate,
    setDefault,
    setEnabled,
    // Asks to confirm, then deletes.
    confirmDelete: setDeleteTarget,
    dialogs,
  };
};

export default usePageTemplateActions;
