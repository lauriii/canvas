import { useParams } from 'react-router';

import ContentPreviewSelector from '@/components/templates/ContentPreviewSelector';
import useEditorNavigation from '@/hooks/useEditorNavigation';
import { useGetPreviewContentEntitiesQuery } from '@/services/componentAndLayout';

/**
 * "Preview with: <entity>" for the content template being edited.
 *
 * Lists the bundle's content entities and switches the template editor's
 * preview entity. Render it only in the template editor.
 */
const TemplatePreviewEntitySelector = () => {
  const { entityType, bundle, previewEntityId } = useParams();
  const { setTemplatePreviewEntityId } = useEditorNavigation();
  const { data: previewEntities = {} } = useGetPreviewContentEntitiesQuery(
    {
      entityTypeId: entityType || '',
      bundle: bundle || '',
    },
    {
      skip: !entityType || !bundle,
    },
  );

  return (
    <ContentPreviewSelector
      items={previewEntities}
      selectedItemId={previewEntityId}
      onSelectionChange={setTemplatePreviewEntityId}
    />
  );
};

export default TemplatePreviewEntitySelector;
