import { useParams } from 'react-router';

import ContentPreviewSelector from '@/components/templates/ContentPreviewSelector';
import useEditorNavigation from '@/hooks/useEditorNavigation';
import {
  useGetContentTemplatesQuery,
  useGetPreviewContentEntitiesQuery,
} from '@/services/componentAndLayout';

/**
 * "Preview with: <entity>" for the content template being edited.
 *
 * Lists the bundle's content entities and switches the template editor's
 * preview entity. Render it only in the template editor.
 */
const TemplatePreviewEntitySelector = () => {
  const { entityType, bundle, previewEntityId } = useParams();
  const { setTemplatePreviewEntityId } = useEditorNavigation();
  const { data: previewEntities = {}, isLoading } =
    useGetPreviewContentEntitiesQuery(
      {
        entityTypeId: entityType || '',
        bundle: bundle || '',
      },
      {
        skip: !entityType || !bundle,
      },
    );

  // The bundle's name, for "No Article content to preview".
  const { data: templates } = useGetContentTemplatesQuery(undefined, {
    skip: !entityType,
  });
  const bundleLabel =
    entityType && bundle
      ? templates?.[entityType]?.bundles?.[bundle]?.label
      : undefined;

  // Not "No content" before the list has loaded.
  if (isLoading) {
    return null;
  }

  return (
    <ContentPreviewSelector
      items={previewEntities}
      selectedItemId={previewEntityId}
      onSelectionChange={setTemplatePreviewEntityId}
      emptyLabel={
        bundleLabel
          ? `No ${bundleLabel} content to preview`
          : 'No content to preview'
      }
    />
  );
};

export default TemplatePreviewEntitySelector;
