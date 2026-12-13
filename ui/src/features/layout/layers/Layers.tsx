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
  selectUnmatchedVariantSlotFills,
  selectVariantSlots,
} from '@/features/layout/layoutModelSlice';
import {
  EditorFrameContext,
  selectEditorFrameContext,
} from '@/features/ui/uiSlice';
import { useDefaultLanguageName } from '@/hooks/useDefaultLanguageName';
import { useEditedItemLabel } from '@/hooks/useEditedItemLabel';
import useEditorNavigation from '@/hooks/useEditorNavigation';
import useExpandParentsOnSelection from '@/hooks/useExpandParentsOnSelection';
import useSyncCollapsedLayersLocalStorage from '@/hooks/useSyncCollapsedLayersLocalStorage';
import { useGetContentTemplatesQuery } from '@/services/componentAndLayout';
import { hasPermission } from '@/utils/permissions';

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
  const { entityId, entityType, bundle, viewMode } = useParams();
  const contentTemplate = useAppSelector(selectPerContentTemplateInfo);
  // The single content region holds the edited item's whole tree, so it is
  // named after that item rather than the theme region, like in the preview.
  // @see \Drupal\canvas\Controller\ApiLayoutController::buildRegion()
  const editedItem = useEditedItemLabel();

  // Content template editor: the template's fills for the slots of its page
  // template are regions after the content region. They exist only when the
  // template selects a page template explicitly. Fills that no slot renders are
  // kept, and listed here.
  const isTemplateEditor =
    useAppSelector(selectEditorFrameContext) === EditorFrameContext.TEMPLATE;
  const variantSlots = useAppSelector(selectVariantSlots);
  const unmatchedVariantSlotFills =
    useAppSelector(selectUnmatchedVariantSlotFills) ?? [];
  const canSelectVariant =
    isTemplateEditor && viewMode === 'full' && hasPermission('pageVariants');
  const { data: templates } = useGetContentTemplatesQuery(undefined, {
    skip: !canSelectVariant,
  });
  const followsSiteDefault =
    canSelectVariant &&
    !!templates &&
    !!entityType &&
    !!bundle &&
    !templates[entityType]?.bundles[bundle]?.viewModes[viewMode]?.pageVariant;

  // The server locks the structure of a region that all translations share,
  // in a non-default translation: its components cannot be added, moved or
  // removed there. Name the locked regions, and the language to change them
  // in. Before the layout loads, every region counts as locked, so wait.
  const regions = isPerContentMode
    ? layout
    : [contentRegion, ...layout.filter((region) => variantSlots?.[region.id])];
  const isInitialized = useAppSelector(selectIsInitialized);
  const lockedRegionNames = useAppSelector(
    (state) =>
      regions
        .filter((region) => !selectRegionStructure(state, region.id))
        // Like its layer, the content region is named after the edited item.
        .map((region) =>
          !isPerContentMode && region.id === contentRegion.id
            ? editedItem.label
            : region.name,
        ),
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
      {isInitialized && unmatchedVariantSlotFills.length > 0 && (
        <Callout.Root
          size="1"
          color="gray"
          variant="surface"
          mb="2"
          data-testid="canvas-layers-unmatched-variant-slot-fills"
        >
          <Callout.Icon>
            <InfoCircledIcon />
          </Callout.Icon>
          <Callout.Text>
            {`Content for these page template slots is kept, but does not show: ${new Intl.ListFormat(
              'en',
              { type: 'conjunction' },
            ).format(
              unmatchedVariantSlotFills,
            )}. It shows when this template selects a page template that exposes them.`}
          </Callout.Text>
        </Callout.Root>
      )}
      {isInitialized && followsSiteDefault && (
        <Callout.Root
          size="1"
          color="gray"
          variant="surface"
          mb="2"
          data-testid="canvas-layers-select-page-template-hint"
        >
          <Callout.Icon>
            <InfoCircledIcon />
          </Callout.Icon>
          <Callout.Text>
            To fill the slots of a page template, select that page template for
            this template.
          </Callout.Text>
        </Callout.Root>
      )}
      {/* The variant renders the chrome around the content: it is the
          outermost layer, read-only here, and edited separately. In per-content
          mode the content is one region per exposed slot, all of which show,
          even when empty. */}
      <PageVariantLayer>
        {isPerContentMode
          ? layout.map((region) => (
              <RegionLayer key={region.id} region={region} />
            ))
          : regions.map((region) =>
              region.id === contentRegion.id ? (
                <RegionLayer
                  key={region.id}
                  region={region}
                  label={editedItem.label}
                  icon={<editedItem.Icon />}
                />
              ) : (
                <RegionLayer key={region.id} region={region} />
              ),
            )}
      </PageVariantLayer>
    </Box>
  );
};

export default Layers;
