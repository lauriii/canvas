import { useParams } from 'react-router';
import { Box, Separator } from '@radix-ui/themes';

import { useAppSelector } from '@/app/hooks';
import SidebarNode from '@/components/sidePanel/SidebarNode';
import PageVariantLayer from '@/features/layout/layers/PageVariantLayer';
import RegionLayer from '@/features/layout/layers/RegionLayer';
import {
  selectContentRegion,
  selectIsPerContentMode,
  selectLayout,
  selectPerContentTemplateInfo,
} from '@/features/layout/layoutModelSlice';
import { useEditedItemLabel } from '@/hooks/useEditedItemLabel';
import useEditorNavigation from '@/hooks/useEditorNavigation';
import useExpandParentsOnSelection from '@/hooks/useExpandParentsOnSelection';
import useSyncCollapsedLayersLocalStorage from '@/hooks/useSyncCollapsedLayersLocalStorage';

import type React from 'react';

interface LayersProps {}

const Layers: React.FC<LayersProps> = () => {
  const contentRegion = useAppSelector(selectContentRegion);
  const layout = useAppSelector(selectLayout);
  useSyncCollapsedLayersLocalStorage();
  useExpandParentsOnSelection();

  // Per-content editing: surface the content template this entity follows at the
  // top of the layers, as a shortcut to editing it with this entity as the
  // preview. The server adds the edit-form link only when the user may edit
  // the template.
  const isPerContentMode = useAppSelector(selectIsPerContentMode);
  const { urlForTemplateEditor } = useEditorNavigation();
  const { entityId } = useParams();
  const contentTemplate = useAppSelector(selectPerContentTemplateInfo);
  // The single content region holds the edited item's whole tree, so it is
  // named after that item rather than the theme region, like in the preview.
  // @see \Drupal\canvas\Controller\ApiLayoutController::buildRegion()
  const editedItem = useEditedItemLabel();

  return (
    <Box>
      {isPerContentMode && contentTemplate?.links?.['edit-form'] && (
        <>
          <SidebarNode
            variant="template"
            title={`${contentTemplate.viewModeLabel} template`}
            to={urlForTemplateEditor({
              ...contentTemplate,
              suggestedPreviewEntityId: entityId,
            })}
            data-testid="layers-content-template"
          />
          <Separator orientation="horizontal" size="4" my="2" />
        </>
      )}
      {/* The variant renders the chrome around the content: it is the
          outermost layer, read-only here, and edited separately. In per-content
          mode the content is one region per exposed slot, all of which show,
          even when empty. */}
      <PageVariantLayer>
        {isPerContentMode ? (
          layout.map((region) => (
            <RegionLayer key={region.id} region={region} />
          ))
        ) : (
          <RegionLayer
            region={contentRegion}
            label={editedItem.label}
            icon={<editedItem.Icon />}
          />
        )}
      </PageVariantLayer>
    </Box>
  );
};

export default Layers;
