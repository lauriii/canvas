import { shallowEqual } from 'react-redux';
import { useParams } from 'react-router';
import { InfoCircledIcon } from '@radix-ui/react-icons';
import { Box, Callout, Separator } from '@radix-ui/themes';

import { useAppSelector } from '@/app/hooks';
import SidebarNode from '@/components/sidePanel/SidebarNode';
import PageVariantLayer from '@/features/layout/layers/PageVariantLayer';
import RegionLayer from '@/features/layout/layers/RegionLayer';
import {
  selectContentRegion,
  selectIsInitialized,
  selectIsPerContentMode,
  selectLayout,
  selectPerContentTemplateInfo,
  selectRegionStructure,
} from '@/features/layout/layoutModelSlice';
import { useDefaultLanguageName } from '@/hooks/useDefaultLanguageName';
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

  // The server locks the structure of a region that all translations share,
  // in a non-default translation: its components cannot be added, moved or
  // removed there. Name the locked regions, and the language to change them
  // in. Before the layout loads, every region counts as locked, so wait.
  const regions = isPerContentMode ? layout : [contentRegion];
  const isInitialized = useAppSelector(selectIsInitialized);
  const lockedRegionNames = useAppSelector(
    (state) =>
      regions
        .filter((region) => !selectRegionStructure(state, region.id))
        // Like its layer, the content region is named after the edited item.
        .map((region) => (isPerContentMode ? region.name : editedItem.label)),
    shallowEqual,
  );
  const lockedRegionList = new Intl.ListFormat('en', {
    type: 'conjunction',
  }).format(lockedRegionNames);
  const defaultLanguageName = useDefaultLanguageName();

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
      {isInitialized && lockedRegionNames.length > 0 && (
        <Callout.Root
          size="1"
          color="gray"
          variant="surface"
          mb="2"
          data-testid="canvas-layers-structure-locked"
        >
          <Callout.Icon>
            <InfoCircledIcon />
          </Callout.Icon>
          <Callout.Text>
            {lockedRegionNames.length === 1
              ? `The layout of ${lockedRegionList} is shared by all languages. Change it in ${defaultLanguageName}.`
              : `The layouts of ${lockedRegionList} are shared by all languages. Change them in ${defaultLanguageName}.`}
          </Callout.Text>
        </Callout.Root>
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
