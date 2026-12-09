import { useState } from 'react';
import NewTabIcon from '@assets/icons/new-tab.svg?react';
import { ContextMenu, Flex } from '@radix-ui/themes';

import SidebarFolder from '@/components/sidePanel/SidebarFolder';
import SidebarNode from '@/components/sidePanel/SidebarNode';
import UnifiedMenu from '@/components/UnifiedMenu';
import useContentTemplateActions from '@/hooks/useContentTemplateActions';
import useEditorNavigation from '@/hooks/useEditorNavigation';
import { useGetEditedTemplateId } from '@/hooks/useGetEditedTemplateId';
import { useSmartRedirect } from '@/hooks/useSmartRedirect';
import { getCanvasSettings } from '@/utils/drupal-globals';

import type {
  TemplateInBundle,
  TemplatesInBundle,
  TemplateViewMode,
} from '@/services/componentAndLayout';

import nodeStyles from '@/components/sidePanel/SidebarNode.module.css';

type TemplateListProps = {
  entityTypeId: string;
  // The bundles of one entity type, as returned by the content templates list.
  bundles: TemplatesInBundle;
};

type BundleListItemProps = {
  entityTypeId: string;
  bundleKey: string;
  bundle: TemplateInBundle;
};

const TemplateList = ({ entityTypeId, bundles }: TemplateListProps) => (
  <>
    {Object.entries(bundles)
      .filter(([, bundle]) => Object.keys(bundle.viewModes).length > 0)
      .map(([bundleKey, bundle]) => (
        <BundleListItem
          key={bundleKey}
          entityTypeId={entityTypeId}
          bundleKey={bundleKey}
          bundle={bundle}
        />
      ))}
  </>
);

const BundleListItem = ({
  entityTypeId,
  bundleKey,
  bundle,
}: BundleListItemProps) => {
  const [isOpen, setIsOpen] = useState(true);
  const menuItems = [];

  if (bundle.editFieldsUrl) {
    menuItems.push(
      <UnifiedMenu.Item
        key="edit-fields"
        onClick={() => window.open(bundle.editFieldsUrl, '_blank')}
      >
        Edit fields
        <Flex ml="auto" align="end">
          <NewTabIcon />
        </Flex>
      </UnifiedMenu.Item>,
    );
  }
  if (bundle.deleteUrl) {
    // Only bundles that are config entities have a delete URL, so their entity
    // type has a bundle label, such as "Content type" or "Vocabulary".
    const bundleLabel =
      getCanvasSettings()?.contentTemplateEntityTypes?.[entityTypeId]
        ?.bundleLabel;
    if (menuItems.length > 0) {
      menuItems.push(<UnifiedMenu.Separator key="pre-delete-separator" />);
    }

    menuItems.push(
      <UnifiedMenu.Item
        key="delete-bundle"
        color="red"
        onClick={() => window.open(bundle.deleteUrl, '_blank')}
      >
        {bundleLabel ? `Delete ${bundleLabel.toLowerCase()}` : 'Delete'}
        <Flex align="end">
          <NewTabIcon />
        </Flex>
      </UnifiedMenu.Item>,
    );
  }

  if (menuItems.length > 0) {
    menuItems.unshift(<UnifiedMenu.Separator key="bundle-label-separator" />);
    menuItems.unshift(
      <UnifiedMenu.Label key="bundle-label">{bundle.label}</UnifiedMenu.Label>,
    );
  }

  const listItems = (
    <Flex pl="0" direction="column">
      {Object.entries(bundle.viewModes).map(([key, viewMode]) => (
        <TemplateListItem key={`${viewMode.id}-${key}`} viewMode={viewMode} />
      ))}
    </Flex>
  );

  if (!bundle.label) {
    return listItems;
  }

  return (
    <SidebarFolder
      // Bundle labels are not unique across entity types.
      id={`${entityTypeId}.${bundleKey}`}
      name={bundle.label}
      menuItems={menuItems.length ? menuItems : undefined}
      isOpen={isOpen}
      onOpenChange={setIsOpen}
      className={nodeStyles.contextualAccordionVariant}
    >
      {listItems}
    </SidebarFolder>
  );
};

const TemplateListItem = ({ viewMode }: { viewMode: TemplateViewMode }) => {
  const selectedTemplateId = useGetEditedTemplateId();
  const { redirectToNextBestPage } = useSmartRedirect();
  const { urlForTemplateEditor } = useEditorNavigation();
  const {
    canChoosePageTemplate,
    pageTemplateOptions,
    setPageTemplate,
    confirmDelete,
    dialogs,
  } = useContentTemplateActions({ onDeleted: () => redirectToNextBestPage() });
  const canSelectVariant = canChoosePageTemplate(viewMode);

  const menuItems = (
    <>
      <UnifiedMenu.Label>{viewMode.viewModeLabel}</UnifiedMenu.Label>
      <UnifiedMenu.Separator />
      {canSelectVariant && (
        <>
          <UnifiedMenu.Sub>
            <UnifiedMenu.SubTrigger>Page template</UnifiedMenu.SubTrigger>
            <UnifiedMenu.SubContent>
              <UnifiedMenu.RadioGroup
                value={viewMode.pageVariant ?? ''}
                onValueChange={(value) =>
                  setPageTemplate(viewMode, value || null)
                }
              >
                <UnifiedMenu.RadioItem value="">
                  Site default
                </UnifiedMenu.RadioItem>
                {pageTemplateOptions(viewMode).map((variant) => (
                  <UnifiedMenu.RadioItem key={variant.id} value={variant.id}>
                    {variant.label || variant.id}
                  </UnifiedMenu.RadioItem>
                ))}
              </UnifiedMenu.RadioGroup>
            </UnifiedMenu.SubContent>
          </UnifiedMenu.Sub>
          <UnifiedMenu.Separator />
        </>
      )}
      <UnifiedMenu.Item color="red" onClick={() => confirmDelete(viewMode)}>
        Delete template
      </UnifiedMenu.Item>
    </>
  );

  return (
    <>
      <ContextMenu.Root key={viewMode.id}>
        <ContextMenu.Trigger>
          <SidebarNode
            key={viewMode.id}
            title={`${viewMode.viewModeLabel} template`}
            variant="template"
            dropdownMenuContent={
              <UnifiedMenu.Content menuType="dropdown">
                {menuItems}
              </UnifiedMenu.Content>
            }
            selected={selectedTemplateId === viewMode.id}
            indent={2.5}
            to={urlForTemplateEditor(viewMode)}
            data-testid={`template-list-item-${viewMode.bundle}-${viewMode.viewModeLabel}`}
          />
        </ContextMenu.Trigger>
        <UnifiedMenu.Content menuType="context" align="start" side="right">
          {menuItems}
        </UnifiedMenu.Content>
      </ContextMenu.Root>
      {dialogs}
    </>
  );
};

export default TemplateList;
