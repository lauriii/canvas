import { useParams } from 'react-router';
import { Box, Separator } from '@radix-ui/themes';

import { useAppSelector } from '@/app/hooks';
import { useEditedBuildItem } from '@/features/build/shell/BuildItemCrumbs';
import LockedTemplateLayer from '@/features/layout/layers/LockedTemplateLayer';
import PageVariantLayer from '@/features/layout/layers/PageVariantLayer';
import RegionLayer from '@/features/layout/layers/RegionLayer';
import {
  selectContentRegion,
  selectIsPerContentMode,
  selectLayout,
  selectPerContentTemplateInfo,
} from '@/features/layout/layoutModelSlice';
import useEditorNavigation from '@/hooks/useEditorNavigation';
import useExpandParentsOnSelection from '@/hooks/useExpandParentsOnSelection';
import usePreviewAsEditor from '@/hooks/usePreviewAsEditor';
import useSyncCollapsedLayersLocalStorage from '@/hooks/useSyncCollapsedLayersLocalStorage';
import { getBundleName } from '@/hooks/useTemplateCaption';
import { useGetContentTemplatesQuery } from '@/services/componentAndLayout';

import type React from 'react';

interface LayersProps {}

const Layers: React.FC<LayersProps> = () => {
  const contentRegion = useAppSelector(selectContentRegion);
  const layout = useAppSelector(selectLayout);
  // In Build's editors, the root row is the item being edited, not a page.
  const buildItem = useEditedBuildItem();
  useSyncCollapsedLayersLocalStorage();
  useExpandParentsOnSelection();

  // Per-content editing: the content template this entity follows owns
  // everything outside its exposed slots. A locked row at the top says so, and
  // users who may edit templates get a drill-down that previews this entity.
  const isPerContentMode = useAppSelector(selectIsPerContentMode);
  const templateInfo = useAppSelector(selectPerContentTemplateInfo);
  const { entityId } = useParams();
  const { urlForTemplateEditor } = useEditorNavigation();
  // Previewing Edit as an editor shows the row as editors see it.
  const { hasPermission } = usePreviewAsEditor();
  const { data: templatesData } = useGetContentTemplatesQuery(undefined, {
    skip: !isPerContentMode || !templateInfo,
  });
  const bundleName = templateInfo
    ? getBundleName(templatesData, templateInfo.entityType, templateInfo.bundle)
    : '';

  return (
    <Box>
      {isPerContentMode && templateInfo && (
        <>
          <LockedTemplateLayer
            title={`${bundleName} template`}
            description={`Part of the ${bundleName} template. Every ${bundleName} shares this.`}
            edit={
              hasPermission('contentTemplates')
                ? {
                    label: `Edit ${bundleName} template`,
                    heading: `Change for every ${bundleName}`,
                    to: urlForTemplateEditor({
                      ...templateInfo,
                      // Preview the template with this entity, so there is no
                      // preview content to pick.
                      suggestedPreviewEntityId: entityId,
                    }),
                  }
                : undefined
            }
            data-testid="layers-content-template"
          />
          <Separator orientation="horizontal" size="4" my="2" />
        </>
      )}
      {/* The variant renders the chrome around the content: it is the
          outermost layer, locked here, and edited separately. In per-content
          mode the content is one region per exposed slot, all of which show,
          even when empty. */}
      <PageVariantLayer>
        {isPerContentMode ? (
          layout.map((region) => (
            <RegionLayer key={region.id} region={region} />
          ))
        ) : (
          <RegionLayer region={contentRegion} item={buildItem} />
        )}
      </PageVariantLayer>
    </Box>
  );
};

export default Layers;
