import { useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import { ExclamationTriangleIcon, PlusIcon } from '@radix-ui/react-icons';
import { Button, Flex, Text } from '@radix-ui/themes';

import { useAppDispatch } from '@/app/hooks';
import { AddTemplateButton } from '@/components/templates/AddTemplateButton';
import {
  EditorFrameContext,
  setEditorFrameContext,
  unsetEditorFrameContext,
} from '@/features/ui/uiSlice';
import useEditorNavigation from '@/hooks/useEditorNavigation';
import { useGetContentTemplatesQuery } from '@/services/componentAndLayout';
import { getBaseUrl } from '@/utils/drupal-globals';
import { hasPermission } from '@/utils/permissions';

import styles from './TemplateRoot.module.css';

const TemplateRoot = () => {
  const navigate = useNavigate();
  const { urlForTemplateEditor } = useEditorNavigation();
  const { entityType, bundle, viewMode } = useParams();
  const dispatch = useAppDispatch();

  const { data: templatesData, isSuccess } = useGetContentTemplatesQuery();
  const location = useLocation();
  const [showNoTemplateError, setShowNoTemplateError] = useState(false);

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

      if (suggestedEntityId) {
        // Keep the query string, such as the page Build was opened from.
        navigate(
          {
            pathname: urlForTemplateEditor({
              entityType,
              bundle,
              viewMode,
              suggestedPreviewEntityId: suggestedEntityId,
            }),
            search: location.search,
          },
          { replace: true },
        );
      }
    }
  }, [
    isSuccess,
    templatesData,
    entityType,
    bundle,
    viewMode,
    navigate,
    urlForTemplateEditor,
    location.search,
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
  const baseUrl = getBaseUrl();

  const handleCreateContent = () => {
    // Navigate to Drupal's content creation page
    // Add Drupal destination to return to Canvas UI after creating content.
    const createUrl = `${baseUrl}${entityType}/add/${bundle}?destination=/canvas${location.pathname}${location.search}`;
    window.location.href = createUrl;
  };

  const NoTemplateMessage = () => {
    return (
      <>
        <ExclamationTriangleIcon width="16" height="16" />
        <Text size="1" weight="bold">
          Template for {bundleLabel} not found.
        </Text>
        {hasPermission('contentTemplates') && (
          <Flex mt="2">
            <AddTemplateButton
              initial={{ entityType, bundle, viewMode }}
              testId="canvas-template-not-found-add-button"
            />
          </Flex>
        )}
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
