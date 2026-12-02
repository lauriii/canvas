import { useCallback, useMemo, useRef, useState } from 'react';
import parse from 'html-react-parser';
import FolderIcon from '@assets/icons/folder.svg?react';
import {
  ChevronDownIcon,
  ColorWheelIcon,
  MagnifyingGlassIcon,
  PlusIcon,
} from '@radix-ui/react-icons';
import {
  Button,
  DropdownMenu,
  Flex,
  Spinner,
  Text,
  TextField,
} from '@radix-ui/themes';

import EmptyStateCallout from '@/components/EmptyStateCallout';
import FolderList, {
  folderfyComponents,
  sortFolderList,
} from '@/components/list/FolderList';
import UncategorizedDropZone from '@/components/list/UncategorizedDropZone';
import UnifiedMenu from '@/components/UnifiedMenu';
import ColorFormPopover from '@/features/brandKit/components/ColorFormPopover';
import ColorRow from '@/features/brandKit/components/ColorRow';
import FolderNameInput from '@/features/brandKit/components/FolderNameInput';
import { useBrandKitColors } from '@/features/brandKit/hooks/useBrandKitColors';
import {
  ThemeTokensSection,
  useThemeTokens,
} from '@/features/brandKit/ThemeTokensSection';
import { extractErrorMessageFromApiResponse } from '@/features/error-handling/error-handling';
import { useGetFoldersQuery } from '@/services/componentAndLayout';

import type { FormEvent } from 'react';
import type { Measurable } from '@radix-ui/rect';
import type { BrandKitColor } from '@/types/CodeComponent';
import type { FolderInList } from '@/types/Component';

import tokenStyles from '@/features/brandKit/components/ThemeTokens.module.css';

const BrandKitColorsSection = () => {
  const [searchTerm, setSearchTerm] = useState('');
  const themeColors = useThemeTokens('colors', searchTerm);
  const {
    colors,
    errorMessage,
    isLoading: isLoadingColors,
  } = useBrandKitColors();
  const {
    data: folders,
    error: foldersError,
    isLoading: isLoadingFolders,
  } = useGetFoldersQuery();

  // Folder creation state
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);

  // Suppresses the menus' onCloseAutoFocus focus-return in two cases:
  //   1. A popover is being opened (focus-return would fire interact-outside
  //      and close it, or blur the field the user is already editing)
  //   2. The folder name input is being shown (it should receive focus instead)
  const suppressAutoFocusRef = useRef(false);
  const handleMenuCloseAutoFocus = (e: Event) => {
    if (suppressAutoFocusRef.current) {
      e.preventDefault();
      suppressAutoFocusRef.current = false;
    }
  };

  // Add color popover state
  const [isAddColorPopoverOpen, setIsAddColorPopoverOpen] = useState(false);
  const [addColorFolderId, setAddColorFolderId] = useState<string | undefined>(
    undefined,
  );

  // Anchor ref for the add-color popover — attached to the "New" button
  const newButtonRef = useRef<Measurable>(null);

  // Convert colors array to map for folderfyComponents
  const colorsById = Object.fromEntries(colors.map((c) => [c.id, c]));

  // Build folder structure
  const { topLevelComponents, folderComponents } = folderfyComponents(
    colorsById,
    folders,
    isLoadingColors || isLoadingFolders,
    false,
    'color',
  );

  const folderEntries = sortFolderList(folderComponents);

  const filterBySearch = useCallback(
    (item: BrandKitColor) => {
      if (!searchTerm) return true;
      return item.name?.toLowerCase().includes(searchTerm.toLowerCase());
    },
    [searchTerm],
  );

  // Filter folder contents by search
  const filteredFolderEntries = useMemo(
    () =>
      folderEntries
        .map((folder: FolderInList) => {
          const filteredArray = Object.values(
            folder.items as unknown as Record<string, BrandKitColor>,
          )
            .filter(filterBySearch)
            .sort((a, b) => a.name.localeCompare(b.name));
          return {
            ...folder,
            items: Object.fromEntries(
              filteredArray.map((item) => [item.id, item]),
            ) as unknown as FolderInList['items'],
          };
        })
        .filter((folder: FolderInList) =>
          searchTerm ? Object.keys(folder.items).length > 0 : true,
        ),
    [folderEntries, filterBySearch, searchTerm],
  );

  // Filter top-level colors
  const filteredTopLevel = useMemo(() => {
    const topLevelArray = Object.values(
      topLevelComponents || {},
    ) as BrandKitColor[];
    return topLevelArray
      .filter(filterBySearch)
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [topLevelComponents, filterBySearch]);

  const handleAddFolderClick = () => {
    suppressAutoFocusRef.current = true;
    setIsCreatingFolder(true);
  };

  const isLoading = isLoadingColors || isLoadingFolders;
  const hasFolders = filteredFolderEntries.length > 0;
  const hasTopLevel = filteredTopLevel.length > 0;
  const noSiteColors = !isLoading && !hasFolders && !hasTopLevel;
  // With theme colors listed below, an empty site list needs no callout.
  const showCallout = noSiteColors && themeColors.length === 0;

  if (isLoading) {
    return (
      <Flex width="100%" justify="center" py="6">
        <Spinner size="3" loading={true} />
      </Flex>
    );
  }

  return (
    <Flex direction="column">
      <Flex direction="row" gap="2" mb="2">
        <form
          style={{ flexGrow: '1' }}
          onSubmit={(event: FormEvent<HTMLFormElement>) => {
            event.preventDefault();
          }}
        >
          <TextField.Root
            autoComplete="off"
            placeholder="Search…"
            radius="medium"
            aria-label="Search colors"
            size="1"
            value={searchTerm}
            onChange={(e) => {
              setSearchTerm(e.target.value);
            }}
          >
            <TextField.Slot>
              <MagnifyingGlassIcon height="16" width="16" />
            </TextField.Slot>
          </TextField.Root>
        </form>

        <DropdownMenu.Root>
          <DropdownMenu.Trigger>
            <Button
              ref={newButtonRef as React.RefObject<HTMLButtonElement>}
              variant="soft"
              size="1"
              data-testid="canvas-brand-kit-colors-new-button"
            >
              <PlusIcon />
              New
              <ChevronDownIcon />
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Content onCloseAutoFocus={handleMenuCloseAutoFocus}>
            <DropdownMenu.Item
              onClick={() => {
                suppressAutoFocusRef.current = true;
                setAddColorFolderId(undefined);
                setIsAddColorPopoverOpen(true);
              }}
              data-testid="canvas-brand-kit-colors-new-color-button"
            >
              <ColorWheelIcon />
              Color
            </DropdownMenu.Item>
            <DropdownMenu.Item
              onClick={handleAddFolderClick}
              data-testid="canvas-brand-kit-colors-new-folder-button"
            >
              <FolderIcon />
              Folder
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      </Flex>

      {themeColors.length > 0 && !(noSiteColors && searchTerm) && (
        <div className={tokenStyles.heading}>Site colors</div>
      )}
      {themeColors.length > 0 && noSiteColors && !searchTerm && (
        <Text size="1" className={tokenStyles.empty}>
          None yet. Add your own with New.
        </Text>
      )}

      {isCreatingFolder && (
        <FolderNameInput
          type="color"
          onSuccess={() => setIsCreatingFolder(false)}
          onCancel={() => setIsCreatingFolder(false)}
        />
      )}

      {(errorMessage || foldersError) && (
        <Text color="red" size="2">
          {errorMessage ||
            (foldersError &&
              parse(extractErrorMessageFromApiResponse(foldersError)))}
        </Text>
      )}

      {showCallout && (
        <EmptyStateCallout
          my="3"
          title={
            searchTerm
              ? 'No results match your search.'
              : 'No colors added yet.'
          }
          description={
            searchTerm
              ? ''
              : 'Add colors to generate reusable CSS custom properties for the global brand kit.'
          }
        />
      )}

      {/* Render folders with filtered colors inside */}
      {hasFolders &&
        filteredFolderEntries.map((folder: FolderInList) => (
          <FolderList
            key={folder.id}
            folder={folder}
            deleteWarning="Cannot delete folder containing colors"
            onMenuCloseAutoFocus={handleMenuCloseAutoFocus}
            extraMenuItems={
              <UnifiedMenu.Item
                onClick={() => {
                  suppressAutoFocusRef.current = true;
                  setAddColorFolderId(folder.id);
                  setIsAddColorPopoverOpen(true);
                }}
                data-testid="canvas-brand-kit-colors-folder-add-color-button"
              >
                Add color
              </UnifiedMenu.Item>
            }
          >
            <Flex direction="column" pl="5">
              {Object.values(
                folder.items as unknown as Record<string, BrandKitColor>,
              ).map((color) => (
                <ColorRow key={color.id} color={color} />
              ))}
            </Flex>
          </FolderList>
        ))}

      {/* Render top-level colors not in folders */}
      {/* With no site colors at all, there is nothing to drop. */}
      {!noSiteColors && (
        <UncategorizedDropZone itemType="color" hasItems={hasTopLevel}>
          {filteredTopLevel.map((color) => (
            <ColorRow key={color.id} color={color} />
          ))}
        </UncategorizedDropZone>
      )}

      <ThemeTokensSection tokens={themeColors} title="Theme colors" />

      {/* Add color popover */}
      <ColorFormPopover
        operation="add"
        folderId={addColorFolderId}
        anchorRef={newButtonRef}
        align="start"
        open={isAddColorPopoverOpen}
        onOpenChange={setIsAddColorPopoverOpen}
      />
    </Flex>
  );
};

export default BrandKitColorsSection;
