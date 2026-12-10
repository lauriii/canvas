import { useCallback, useState } from 'react';
import { Strong } from '@radix-ui/themes';

import Dialog from '@/components/Dialog';
import { buildToast, buildToastError } from '@/features/build/toast';
import {
  useDeleteContentTemplateMutation,
  useUpdateContentTemplateMutation,
} from '@/services/componentAndLayout';
import { useGetPageVariantsQuery } from '@/services/pageVariants';
import { hasPermission } from '@/utils/permissions';

import type { TemplateViewMode } from '@/services/componentAndLayout';
import type { PageVariant } from '@/types/PageVariant';

interface ContentTemplateActionsOptions {
  // Called once a template is deleted, e.g. to leave its page.
  onDeleted?: (template: TemplateViewMode) => void;
}

/**
 * Returns what can be done to a content template, and the dialog it needs.
 *
 * Build's Content templates section and its item pages offer these actions:
 * choose the page template around it, enable or disable it, and delete it
 * after a confirmation. The component that uses this renders
 * `dialogs`.
 */
const useContentTemplateActions = ({
  onDeleted,
}: ContentTemplateActionsOptions = {}) => {
  const [deleteTarget, setDeleteTarget] = useState<TemplateViewMode | null>(
    null,
  );
  // The name the confirmation uses, e.g. Build's "Article · Teaser".
  const [deleteName, setDeleteName] = useState<string | null>(null);
  const [deleteContentTemplate, { isLoading, isError, reset }] =
    useDeleteContentTemplateMutation();
  const [updateContentTemplate] = useUpdateContentTemplateMutation();
  // The flag that gates Build's Page templates section (pageVariants).
  // Without it the variants query returns 403, the choice would offer only
  // "Site default" (hiding the current selection), and choosing it would
  // silently clear the template's assigned variant.
  const canChoosePageTemplates = hasPermission('pageVariants');
  const { data: pageVariants } = useGetPageVariantsQuery(undefined, {
    skip: !canChoosePageTemplates,
  });

  /**
   * Whether the page template around a content template can be chosen.
   *
   * Only full content is shown as a page, so only its template has one.
   */
  const canChoosePageTemplate = useCallback(
    (template: TemplateViewMode) =>
      canChoosePageTemplates && template.viewMode === 'full',
    [canChoosePageTemplates],
  );

  /**
   * Returns the page templates a content template can be given.
   *
   * Disabled page templates keep rendering where already chosen, but cannot
   * be chosen anew.
   */
  const pageTemplateOptions = useCallback(
    (template: TemplateViewMode): PageVariant[] =>
      Object.values(pageVariants ?? {}).filter(
        (variant) => variant.status || variant.id === template.pageVariant,
      ),
    [pageVariants],
  );

  /**
   * Gives a content template a page template, or the site default (null).
   */
  const setPageTemplate = useCallback(
    (template: TemplateViewMode, pageVariant: string | null) =>
      updateContentTemplate({ id: template.id, pageVariant }),
    [updateContentTemplate],
  );

  /**
   * Enables or disables a content template.
   *
   * @param name
   *   The name a failure names it by, e.g. Build's "Article · Teaser".
   *   Defaults to the template's label.
   */
  const setEnabled = useCallback(
    async (template: TemplateViewMode, status: boolean, name?: string) => {
      try {
        await updateContentTemplate({ id: template.id, status }).unwrap();
      } catch (error) {
        console.error('Failed to change the template status:', error);
        buildToastError(
          `Couldn't ${status ? 'enable' : 'disable'} ${name ?? template.label}. Try again.`,
        );
      }
    },
    [updateContentTemplate],
  );

  /**
   * Asks to confirm, then deletes a content template.
   *
   * @param name
   *   The name the confirmation uses. Defaults to the template's label.
   */
  const confirmDelete = useCallback(
    (template: TemplateViewMode, name?: string) => {
      setDeleteTarget(template);
      setDeleteName(name ?? null);
    },
    [],
  );

  const handleDelete = async () => {
    if (!deleteTarget) {
      return;
    }
    try {
      const result = await deleteContentTemplate(deleteTarget.id);

      // If the mutation completed without error, treat it as success.
      // This is handled here rather than in an effect, as the component that
      // listed the template may unmount when the list is fetched again.
      if (result && !result.error) {
        setDeleteTarget(null);
        reset();
        buildToast(`${deleteName ?? deleteTarget.label} deleted`);
        onDeleted?.(deleteTarget);
      } else {
        console.error('Failed to delete template:', result.error);
      }
    } catch (deleteError) {
      console.error('Failed to delete template:', deleteError);
    }
  };

  const dialogs = deleteTarget && (
    <Dialog
      onOpenChange={(open) => {
        if (!open) {
          reset();
          setDeleteTarget(null);
        }
      }}
      open
      title="Delete content template"
      description={
        <>
          <Strong>{deleteName ?? deleteTarget.label}</Strong> will be deleted.
          You can't undo this.
        </>
      }
      error={
        isError
          ? {
              title: `Couldn't delete ${deleteName ?? deleteTarget.label}. Try again.`,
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
        onCancel: () => {
          reset();
          setDeleteTarget(null);
        },
      }}
    />
  );

  return {
    canChoosePageTemplate,
    pageTemplateOptions,
    setPageTemplate,
    setEnabled,
    confirmDelete,
    dialogs,
  };
};

export default useContentTemplateActions;
