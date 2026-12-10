import { useCallback, useMemo, useRef, useState } from 'react';
import parse from 'html-react-parser';
import FolderIcon from '@assets/icons/folder.svg?react';
import {
  ChevronDownIcon,
  ColorWheelIcon,
  MagnifyingGlassIcon,
} from '@radix-ui/react-icons';
import {
  Button,
  DropdownMenu,
  Flex,
  Spinner,
  Text,
  TextField,
} from '@radix-ui/themes';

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
import { BuildEmptyState, LoadError } from '@/features/build/BuildSectionPage';
import { extractErrorMessageFromApiResponse } from '@/features/error-handling/error-handling';
import { useGetFoldersQuery } from '@/services/componentAndLayout';

import type { FormEvent } from 'react';
import type { Measurable } from '@radix-ui/rect';
import type { BrandKitColor } from '@/types/CodeComponent';
import type { FolderInList } from '@/types/Component';

import menuStyles from '@/features/build/ItemActionsMenu.module.css';

const BrandKitColorsSection = () => {
  const [searchTerm, setSearchTerm] = useState('');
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
  const isEmpty = !isLoading && !hasFolders && !hasTopLevel;

  if (isLoading) {
    return (
      <Flex width="100%" justify="center" py="6">
        <Spinner />
      </Flex>
    );
  }

  const openAddColor = (folderId?: string) => {
    setAddColorFolderId(folderId);
    setIsAddColorPopoverOpen(true);
  };

  return (
    <Flex direction="column">
      <Flex direction="row" gap="2" mb="3">
        <form
          style={{ flexGrow: '1' }}
          onSubmit={(event: FormEvent<HTMLFormElement>) => {
            event.preventDefault();
          }}
        >
          <TextField.Root
            autoComplete="off"
            placeholder="Search colors…"
            aria-label="Search colors"
            size="2"
            value={searchTerm}
            onChange={(e) => {
              setSearchTerm(e.target.value);
            }}
          >
            <TextField.Slot>
              <MagnifyingGlassIcon aria-hidden />
            </TextField.Slot>
          </TextField.Root>
        </form>

        <DropdownMenu.Root>
          <DropdownMenu.Trigger>
            <Button
              ref={newButtonRef as React.RefObject<HTMLButtonElement>}
              variant="soft"
              size="2"
              data-testid="canvas-brand-kit-colors-new-button"
            >
              New
              <ChevronDownIcon aria-hidden />
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Content
            align="end"
            className={menuStyles.content}
            onCloseAutoFocus={handleMenuCloseAutoFocus}
          >
            <DropdownMenu.Item
              className={menuStyles.item}
              onClick={() => {
                suppressAutoFocusRef.current = true;
                openAddColor();
              }}
              data-testid="canvas-brand-kit-colors-new-color-button"
            >
              <ColorWheelIcon />
              Color…
            </DropdownMenu.Item>
            <DropdownMenu.Item
              className={menuStyles.item}
              onClick={handleAddFolderClick}
              data-testid="canvas-brand-kit-colors-new-folder-button"
            >
              <FolderIcon width="15" height="15" />
              Folder
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      </Flex>

      {isCreatingFolder && (
        <FolderNameInput
          type="color"
          onSuccess={() => setIsCreatingFolder(false)}
          onCancel={() => setIsCreatingFolder(false)}
        />
      )}

      {(errorMessage || foldersError) && (
        <LoadError
          message={
            errorMessage ||
            (foldersError &&
              parse(extractErrorMessageFromApiResponse(foldersError)))
          }
        />
      )}

      {isEmpty &&
        !errorMessage &&
        (searchTerm ? (
          <Text as="p" size="2" color="gray" my="4">
            No colors match.
          </Text>
        ) : (
          <BuildEmptyState
            compact
            title="No colors yet"
            description="Add colors to use them in components."
            action={
              <Button size="2" variant="soft" onClick={() => openAddColor()}>
                New color…
              </Button>
            }
          />
        ))}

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
                  openAddColor(folder.id);
                }}
                data-testid="canvas-brand-kit-colors-folder-add-color-button"
              >
                Add color…
              </UnifiedMenu.Item>
            }
          >
            <Flex direction="column" pl="4">
              {Object.values(
                folder.items as unknown as Record<string, BrandKitColor>,
              ).map((color) => (
                <ColorRow key={color.id} color={color} />
              ))}
            </Flex>
          </FolderList>
        ))}

      {/* Render top-level colors not in folders */}
      <UncategorizedDropZone itemType="color" hasItems={hasTopLevel}>
        {filteredTopLevel.map((color) => (
          <ColorRow key={color.id} color={color} />
        ))}
      </UncategorizedDropZone>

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
