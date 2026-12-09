import { useMemo, useState } from 'react';
import { useParams } from 'react-router';
import { PlusIcon } from '@radix-ui/react-icons';
import {
  Badge,
  Box,
  Button,
  ContextMenu,
  Flex,
  HoverCard,
  Skeleton,
  Text,
} from '@radix-ui/themes';

import EmptyStateCallout from '@/components/EmptyStateCallout';
import ErrorCard from '@/components/error/ErrorCard';
import SidebarNode from '@/components/sidePanel/SidebarNode';
import UnifiedMenu from '@/components/UnifiedMenu';
import { extractErrorMessageFromApiResponse } from '@/features/error-handling/error-handling';
import useEditorNavigation from '@/hooks/useEditorNavigation';
import usePageTemplateActions from '@/hooks/usePageTemplateActions';
import { useSmartRedirect } from '@/hooks/useSmartRedirect';
import { PAGE_VARIANT_ENTITY_TYPE } from '@/services/pageVariants';

import type { PageVariant } from '@/types/PageVariant';

// Menu content shared by the per-variant dropdown and right-click context menu.
const VariantMenuContent = ({
  variant,
  isDefault,
  onEdit,
  onRename,
  onDuplicate,
  onSetDefault,
  onToggleStatus,
  onDelete,
}: {
  variant: PageVariant;
  isDefault: boolean;
  onEdit: (variant: PageVariant) => void;
  onRename: (variant: PageVariant) => void;
  onDuplicate: (variant: PageVariant) => void;
  onSetDefault: (variant: PageVariant) => void;
  onToggleStatus: (variant: PageVariant) => void;
  onDelete: (variant: PageVariant) => void;
}) => (
  <>
    <UnifiedMenu.Label>{variant.label || variant.id}</UnifiedMenu.Label>
    <UnifiedMenu.Separator />
    <UnifiedMenu.Item
      onClick={(event) => event.stopPropagation()}
      onSelect={() => onEdit(variant)}
    >
      Edit
    </UnifiedMenu.Item>
    <UnifiedMenu.Item
      onClick={(event) => event.stopPropagation()}
      onSelect={() => onRename(variant)}
    >
      Rename
    </UnifiedMenu.Item>
    <UnifiedMenu.Item
      onClick={(event) => event.stopPropagation()}
      onSelect={() => onDuplicate(variant)}
    >
      Duplicate
    </UnifiedMenu.Item>
    {!isDefault && variant.status && (
      <UnifiedMenu.Item
        onClick={(event) => event.stopPropagation()}
        onSelect={() => onSetDefault(variant)}
      >
        Set as default
      </UnifiedMenu.Item>
    )}
    {isDefault ? (
      // The server blocks disabling the site default variant, so surface why
      // rather than firing a request that will fail.
      <UnifiedMenu.Item
        color="gray"
        disabled
        onClick={(event) => event.stopPropagation()}
      >
        <HoverCard.Root>
          <HoverCard.Trigger onClick={(event) => event.stopPropagation()}>
            <Text as="span">Disable</Text>
          </HoverCard.Trigger>
          <HoverCard.Content>
            <Text as="p">
              Cannot disable the default template. Set another template as the
              default first.
            </Text>
          </HoverCard.Content>
        </HoverCard.Root>
      </UnifiedMenu.Item>
    ) : (
      <UnifiedMenu.Item
        onClick={(event) => event.stopPropagation()}
        onSelect={() => onToggleStatus(variant)}
      >
        {variant.status ? 'Disable' : 'Enable'}
      </UnifiedMenu.Item>
    )}
    <UnifiedMenu.Separator />
    {isDefault ? (
      // The server blocks deleting the site default variant, so surface why
      // rather than firing a request that will fail.
      <UnifiedMenu.Item
        color="gray"
        disabled
        onClick={(event) => event.stopPropagation()}
      >
        <HoverCard.Root>
          <HoverCard.Trigger onClick={(event) => event.stopPropagation()}>
            <Text as="span">Delete</Text>
          </HoverCard.Trigger>
          <HoverCard.Content>
            <Text as="p">
              Cannot delete the default template. Set another template as the
              default first.
            </Text>
          </HoverCard.Content>
        </HoverCard.Root>
      </UnifiedMenu.Item>
    ) : (
      <UnifiedMenu.Item
        color="red"
        onClick={(event) => event.stopPropagation()}
        onSelect={() => onDelete(variant)}
      >
        Delete
      </UnifiedMenu.Item>
    )}
  </>
);

const VariantListItem = ({
  variant,
  isDefault,
  onEdit,
  onRename,
  onDuplicate,
  onSetDefault,
  onToggleStatus,
  onDelete,
}: {
  variant: PageVariant;
  isDefault: boolean;
  onEdit: (variant: PageVariant) => void;
  onRename: (variant: PageVariant) => void;
  onDuplicate: (variant: PageVariant) => void;
  onSetDefault: (variant: PageVariant) => void;
  onToggleStatus: (variant: PageVariant) => void;
  onDelete: (variant: PageVariant) => void;
}) => {
  const { urlForEditor } = useEditorNavigation();
  const { entityType, entityId } = useParams();
  const isBeingEdited =
    entityType === PAGE_VARIANT_ENTITY_TYPE && entityId === variant.id;
  const menuContent = (
    <VariantMenuContent
      variant={variant}
      isDefault={isDefault}
      onEdit={onEdit}
      onRename={onRename}
      onDuplicate={onDuplicate}
      onSetDefault={onSetDefault}
      onToggleStatus={onToggleStatus}
      onDelete={onDelete}
    />
  );

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger>
        <div data-testid={`canvas-page-variant-${variant.id}`}>
          <SidebarNode
            title={variant.label || variant.id}
            variant="template"
            selected={isBeingEdited}
            to={urlForEditor(PAGE_VARIANT_ENTITY_TYPE, variant.id)}
            trailingContent={
              // The default is always enabled, so the badges are mutually
              // exclusive.
              isDefault || !variant.status ? (
                <Badge
                  size="1"
                  variant="soft"
                  color={isDefault ? 'green' : 'gray'}
                  // On the active (solid) row the soft badge is illegible;
                  // use a translucent white chip instead.
                  style={
                    isBeingEdited
                      ? { background: 'rgb(255 255 255 / 20%)', color: '#fff' }
                      : undefined
                  }
                >
                  {isDefault ? 'Default' : 'Disabled'}
                </Badge>
              ) : undefined
            }
            dropdownMenuContent={
              <UnifiedMenu.Content menuType="dropdown">
                {menuContent}
              </UnifiedMenu.Content>
            }
          />
        </div>
      </ContextMenu.Trigger>
      <UnifiedMenu.Content menuType="context" align="start" side="right">
        {menuContent}
      </UnifiedMenu.Content>
    </ContextMenu.Root>
  );
};

const PageVariants = () => {
  const { navigateToEditor } = useEditorNavigation();
  const { entityType, entityId } = useParams();
  const { redirectToNextBestPage } = useSmartRedirect();
  const [duplicateError, setDuplicateError] = useState<string | null>(null);
  const {
    variants,
    variantsError,
    defaultId,
    canCreate,
    openCreate,
    openRename,
    duplicate,
    setDefault,
    setEnabled,
    confirmDelete,
    dialogs,
  } = usePageTemplateActions({
    // Deleting the variant that is open in the editor leaves the editor on a
    // dead route; move to the next best page, as template deletion does.
    onDeleted: (variant) => {
      if (entityType === PAGE_VARIANT_ENTITY_TYPE && entityId === variant.id) {
        redirectToNextBestPage();
      }
    },
  });

  const variantList = useMemo(
    () => (variants ? Object.values(variants) : []),
    [variants],
  );

  const handleDuplicate = async (variant: PageVariant) => {
    setDuplicateError(null);
    // Duplicate fires from a menu with no dialog, so report in the panel.
    setDuplicateError(await duplicate(variant));
  };

  return (
    <div data-testid="canvas-page-variants-panel">
      <Flex direction="column" mb="4">
        <Button
          data-testid="canvas-page-variant-new-button"
          variant="soft"
          size="1"
          disabled={!canCreate}
          onClick={openCreate}
        >
          <PlusIcon />
          New page template
        </Button>
      </Flex>

      {/* Show the skeleton only until there is something to render (a list or an
          error). Deriving from the data/error, rather than the query's
          `isLoading` flag, keeps a remount that already has the variants cached
          from getting stuck on the skeleton. */}
      <Skeleton
        height="1.2rem"
        loading={!variants && !variantsError}
        width="100%"
        my="3"
      >
        <Box>
          {variantsError && (
            <ErrorCard
              title="An unexpected error has occurred while loading page templates."
              error={String(extractErrorMessageFromApiResponse(variantsError))}
            />
          )}
          {duplicateError && (
            <ErrorCard
              title="An unexpected error has occurred while duplicating the page template."
              error={duplicateError}
              resetErrorBoundary={() => setDuplicateError(null)}
              resetButtonText="Dismiss"
            />
          )}
          {!variantsError && variantList.length === 0 && (
            <EmptyStateCallout
              data-testid="canvas-page-variant-list"
              title="No page templates found"
              variant="surface"
            />
          )}
          {!variantsError && variantList.length > 0 && (
            <Flex
              data-testid="canvas-page-variant-list"
              direction="column"
              gap="1"
            >
              {variantList.map((variant) => (
                <VariantListItem
                  key={variant.id}
                  variant={variant}
                  isDefault={variant.id === defaultId}
                  onEdit={(item) =>
                    navigateToEditor(PAGE_VARIANT_ENTITY_TYPE, item.id)
                  }
                  onRename={openRename}
                  onDuplicate={handleDuplicate}
                  onSetDefault={setDefault}
                  onToggleStatus={(item) => setEnabled(item, !item.status)}
                  onDelete={confirmDelete}
                />
              ))}
            </Flex>
          )}
        </Box>
      </Skeleton>

      {dialogs}
    </div>
  );
};

export default PageVariants;
