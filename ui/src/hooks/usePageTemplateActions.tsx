import { useEffect, useMemo, useState } from 'react';
import parse from 'html-react-parser';
import { toast } from 'sonner';
import {
  AlertDialog,
  Box,
  Button,
  Flex,
  TextArea,
  TextField,
} from '@radix-ui/themes';

import Dialog, { DialogFieldLabel } from '@/components/Dialog';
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
const VariantFormDialog = ({
  open,
  title,
  confirmText,
  initialValues,
  isSubmitting,
  isConfirmDisabled = false,
  error,
  onSubmit,
  onOpenChange,
}: {
  open: boolean;
  title: string;
  confirmText: string;
  initialValues: VariantFormValues;
  isSubmitting: boolean;
  isConfirmDisabled?: boolean;
  error?: string;
  onSubmit: (values: VariantFormValues) => void;
  onOpenChange: (open: boolean) => void;
}) => {
  const [label, setLabel] = useState(initialValues.label);
  const [description, setDescription] = useState(initialValues.description);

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
        error
          ? {
              title: 'Something went wrong',
              message: parse(error),
            }
          : undefined
      }
      footer={{
        cancelText: 'Cancel',
        confirmText,
        isConfirmDisabled: isConfirmDisabled || !label.trim(),
        isConfirmLoading: isSubmitting,
        onConfirm: () =>
          onSubmit({ label: label.trim(), description: description.trim() }),
      }}
    >
      <Flex direction="column" gap="2" mb="2">
        <Box>
          <DialogFieldLabel htmlFor="page-variant-label">Name</DialogFieldLabel>
        </Box>
        <TextField.Root
          id="page-variant-label"
          data-testid="canvas-page-variant-label-input"
          value={label}
          placeholder="Template name"
          size="1"
          onChange={(event) => setLabel(event.target.value)}
        />
        <Box mt="2">
          <DialogFieldLabel htmlFor="page-variant-description">
            Description
          </DialogFieldLabel>
        </Box>
        <TextArea
          id="page-variant-description"
          data-testid="canvas-page-variant-description-input"
          value={description}
          placeholder="Optional description"
          size="1"
          onChange={(event) => setDescription(event.target.value)}
        />
      </Flex>
    </Dialog>
  );
};

const emptyFormValues: VariantFormValues = { label: '', description: '' };

interface PageTemplateActionsOptions {
  // Called once a page template is created, e.g. to open it.
  onCreated?: (variant: PageVariant) => void;
  // Called once a page template is deleted, e.g. to leave its page.
  onDeleted?: (variant: PageVariant) => void;
}

/**
 * Returns the page templates, what can be done to them, and the dialogs
 * that needs.
 *
 * The Templates panel and Build's Page templates section offer the same
 * actions: create, rename, duplicate, set as default, enable or disable, and
 * delete after a confirmation. The default page template can be neither
 * disabled nor deleted. The component that uses this renders `dialogs`.
 */
const usePageTemplateActions = ({
  onCreated,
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
  const [deleteVariant] = useDeletePageVariantMutation();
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
   * Duplicates a page template.
   *
   * @return
   *   Why it failed, or null.
   */
  const duplicate = async (variant: PageVariant): Promise<string | null> => {
    try {
      await createVariant(
        buildDuplicateVariantPayload({ source: variant, existingIds }),
      ).unwrap();
      return null;
    } catch (error) {
      return String(extractErrorMessageFromApiResponse(error));
    }
  };

  const handleDelete = async (variant: PageVariant) => {
    const result = await deleteVariant(variant.id);
    if (result && !result.error) {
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

  const dialogs = (
    <>
      {isCreateOpen && (
        <VariantFormDialog
          open={isCreateOpen}
          title="New page template"
          confirmText="Create template"
          initialValues={emptyFormValues}
          isSubmitting={isCreating}
          error={
            createError
              ? extractErrorMessageFromApiResponse(createError)
              : undefined
          }
          onSubmit={handleCreate}
          onOpenChange={setIsCreateOpen}
        />
      )}
      {renameTarget && (
        <VariantFormDialog
          open={!!renameTarget}
          title="Rename page template"
          confirmText="Save changes"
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
          onSubmit={handleRename}
          onOpenChange={(open) => {
            if (!open) {
              resetUpdate();
              setRenameTarget(null);
            }
          }}
        />
      )}
      <AlertDialog.Root
        open={!!deleteTarget}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
      >
        {deleteTarget && (
          <AlertDialog.Content>
            <AlertDialog.Title>
              Delete {deleteTarget.label || deleteTarget.id}
            </AlertDialog.Title>
            <AlertDialog.Description size="2">
              This action will permanently delete the page template. This action
              cannot be undone.
            </AlertDialog.Description>
            <Flex gap="3" mt="4" justify="end">
              <AlertDialog.Cancel>
                <Button variant="soft" color="gray">
                  Cancel
                </Button>
              </AlertDialog.Cancel>
              <AlertDialog.Action>
                <Button
                  variant="solid"
                  color="red"
                  onClick={() => void handleDelete(deleteTarget)}
                >
                  Delete template
                </Button>
              </AlertDialog.Action>
            </Flex>
          </AlertDialog.Content>
        )}
      </AlertDialog.Root>
    </>
  );

  /**
   * Makes a page template the site default.
   */
  const setDefault = async (variant: PageVariant) => {
    try {
      await setDefaultVariant(variant.id).unwrap();
    } catch {
      toast.error('Could not set the default page template. Try again.');
    }
  };

  /**
   * Enables or disables a page template.
   */
  const setEnabled = async (variant: PageVariant, status: boolean) => {
    try {
      await updateVariant({ id: variant.id, status }).unwrap();
    } catch {
      toast.error(
        `Could not ${status ? 'enable' : 'disable'} the page template. Try again.`,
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
