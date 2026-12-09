import { useEffect, useState } from 'react';
import { useLocation, useParams } from 'react-router';
import { ExclamationTriangleIcon, PlusIcon } from '@radix-ui/react-icons';
import { Button, Flex, Text } from '@radix-ui/themes';

import { useAppDispatch } from '@/app/hooks';
import {
  EditorFrameContext,
  setEditorFrameContext,
  unsetEditorFrameContext,
} from '@/features/ui/uiSlice';
import useEditorNavigation from '@/hooks/useEditorNavigation';
import { useGetContentTemplatesQuery } from '@/services/componentAndLayout';
import { getCreateContentUrl } from '@/utils/route-utils';

import styles from './TemplateRoot.module.css';

const TemplateRoot = () => {
  const { navigateToTemplateEditor } = useEditorNavigation();
  const { entityType, bundle, viewMode } = useParams();
  const dispatch = useAppDispatch();

  const { data: templatesData, isSuccess } = useGetContentTemplatesQuery();
  const location = useLocation();
  const [showNoTemplateError, setShowNoTemplateError] = useState(false);
  // The server suggests the `sample` preview entity for a bundle without
  // content, so this message only shows when it suggests none at all.
  const [showNoContentError, setShowNoContentError] = useState(false);

  useEffect(() => {
    if (isSuccess && templatesData && entityType && bundle && viewMode) {
      const entityTemplates = templatesData[entityType];
      const bundleData = entityTemplates?.bundles?.[bundle];
      const viewModeData = bundleData?.viewModes?.[viewMode];
      // If there's no template created for the specified view mode, show the no template error.
      if (!viewModeData) {
        setShowNoTemplateError(true);
      } else {
        setShowNoTemplateError(false);
      }

      const suggestedEntityId = viewModeData?.suggestedPreviewEntityId;
      setShowNoContentError(!!viewModeData && !suggestedEntityId);

      if (suggestedEntityId) {
        navigateToTemplateEditor(
          {
            entityType,
            bundle,
            viewMode,
            suggestedPreviewEntityId: suggestedEntityId,
          },
          {
            replace: true,
          },
        );
      }
    }
  }, [
    isSuccess,
    templatesData,
    entityType,
    bundle,
    viewMode,
    navigateToTemplateEditor,
  ]);

  useEffect(() => {
    dispatch(setEditorFrameContext(EditorFrameContext.TEMPLATE));
    return () => {
      dispatch(unsetEditorFrameContext());
    };
  }, [dispatch]);

  // Get entity type and bundle names for the button
  const getEntityInfo = () => {
    if (!templatesData || !entityType || !bundle) {
      return { entityLabel: 'content', bundleLabel: 'item' };
    }

    const entityTemplates = templatesData[entityType];
    const bundleData = entityTemplates?.bundles?.[bundle];

    return {
      entityLabel: entityTemplates?.label || entityType,
      bundleLabel: bundleData?.label || bundle,
    };
  };

  const { bundleLabel } = getEntityInfo();

  const handleCreateContent = () => {
    // Return to this route after creating content.
    window.location.href = getCreateContentUrl(
      entityType,
      bundle,
      `${location.pathname}${location.search}`,
    );
  };

  const NoTemplateMessage = () => {
    return (
      <>
        <ExclamationTriangleIcon width="16" height="16" />
        <Text size="1" weight="bold">
          Template for {bundleLabel} not found.
        </Text>
        <Text size="1">
          To add a template, use the <strong>Add new template</strong> button in
          Templates menu.
        </Text>
      </>
    );
  };

  const NoContentMessage = () => {
    return (
      <>
        <ExclamationTriangleIcon width="16" height="16" />
        <Text size="1" weight="bold">
          No preview content is available
        </Text>
        <Text size="1">
          To build a template, you must have at least one{' '}
          <strong>{bundleLabel}</strong>.
        </Text>
        <Button onClick={handleCreateContent} size="1" variant="solid" mt="2">
          <PlusIcon /> Add new {bundleLabel}
        </Button>
      </>
    );
  };

  if (!showNoTemplateError && !showNoContentError) {
    return null;
  }

  return (
    <>
      <Flex
        className={styles.noContentNotice}
        align="center"
        justify="center"
        direction="column"
        gap="2"
        pr="calc(var(--sidebar-left-width) + var(--side-menu-width))"
      >
        {showNoTemplateError ? <NoTemplateMessage /> : <NoContentMessage />}
      </Flex>
    </>
  );
};

export default TemplateRoot;
