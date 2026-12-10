import { useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import parse from 'html-react-parser';
import { useSearchParams } from 'react-router';
import FolderIcon from '@assets/icons/folder.svg?react';
import { useDraggable } from '@dnd-kit/core';
import {
  CursorTextIcon,
  DotsHorizontalIcon,
  FileTextIcon,
  Pencil1Icon,
  TrashIcon,
} from '@radix-ui/react-icons';
import {
  ContextMenu,
  DropdownMenu,
  Flex,
  IconButton,
  Link,
  Skeleton,
  Text,
  TextField,
} from '@radix-ui/themes';

import { useAppDispatch } from '@/app/hooks';
import UnifiedMenu from '@/components/UnifiedMenu';
import { groupColorUsageByComponent } from '@/features/brandKit/colorUsage';
import ColorFormPopover from '@/features/brandKit/components/ColorFormPopover';
import { COLOR_PARAM } from '@/features/brandKit/constants';
import { TruncatedText } from '@/features/build/BuildSectionPage';
import { NO_FOLDER_LABEL, useMoveToFolder } from '@/features/build/itemActions';
import { count } from '@/features/build/usage';
import { ColorWhereUsedSheet } from '@/features/build/WhereUsedSheet';
import { extractErrorMessageFromApiResponse } from '@/features/error-handling/error-handling';
import { setDialogWithDataOpen } from '@/features/ui/dialogSlice';
import {
  useGetColorUsageDetailsQuery,
  useUpdateColorMutation,
} from '@/services/brandKit';
import { useGetFoldersQuery } from '@/services/componentAndLayout';
import { getColorHex, getCssColorValue } from '@/utils/brandKitColor';
import { hasPermission } from '@/utils/permissions';

import type { ReactNode } from 'react';
import type { Measurable } from '@radix-ui/rect';
import type { BrandKitColor } from '@/types/CodeComponent';

import menuStyles from '@/features/build/ItemActionsMenu.module.css';
import styles from './ColorRow.module.css';

interface ColorRowProps {
  color: BrandKitColor;
}

/**
 * Returns a color's value as it was entered: hex, rgb() or hsl().
 */
const formatColorValue = (color: BrandKitColor): string => {
  const format =
    color.displayFormat ?? (color.value.colorSpace === 'hsl' ? 'hsl' : 'hex');
  switch (format) {
    case 'hsl':
      return `hsl(${Math.round(color.value.components[0])}, ${Math.round(color.value.components[1])}%, ${Math.round(color.value.components[2])}%)`;
    case 'rgb': {
      const r = Math.round(color.value.components[0] * 255);
      const g = Math.round(color.value.components[1] * 255);
      const b = Math.round(color.value.components[2] * 255);
      return `rgb(${r}, ${g}, ${b})`;
    }
    case 'hex':
    default:
      return (color.value.hex ?? getColorHex(color.value)).toUpperCase();
  }
};

/**
 * A brand kit color: its swatch, its name, how many components use it, and
 * its value.
 *
 * The row is a button that edits the color. "Used in N components" opens
 * where each of them uses it, as "Where it's used" in its menu does. Its
 * menu ("⋯", or a right click) has the color's other actions, among them
 * "Move to folder", which does with the keyboard what dragging the row
 * does with the pointer.
 */
/**
 * Returns a ref for a color's row, and whether the row is pointed at.
 *
 * A link to Brand kit with ?color=<id>, e.g. from Search Build, scrolls to
 * that color's row and lights it up for a second. The parameter is then
 * dropped, so going back doesn't do it again.
 */
const usePointedAtRow = (id: string) => {
  const [searchParams, setSearchParams] = useSearchParams();
  const ref = useRef<HTMLDivElement>(null);
  const [isPointedAt, setIsPointedAt] = useState(false);
  const isTarget = searchParams.get(COLOR_PARAM) === id;
  useEffect(() => {
    if (!isTarget) {
      return;
    }
    ref.current?.scrollIntoView({ block: 'nearest' });
    setIsPointedAt(true);
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete(COLOR_PARAM);
        return next;
      },
      { replace: true },
    );
  }, [isTarget, setSearchParams]);
  useEffect(() => {
    if (!isPointedAt) {
      return;
    }
    const timer = window.setTimeout(() => setIsPointedAt(false), 1000);
    return () => window.clearTimeout(timer);
  }, [isPointedAt]);
  return { ref, isPointedAt };
};

const ColorRow = ({ color }: ColorRowProps) => {
  const dispatch = useAppDispatch();
  const pointedAt = usePointedAtRow(color.id);
  // A color being added has no usage yet.
  const isPending = color.id.startsWith('pending-');
  const {
    data: usageDetails,
    isLoading: isLoadingUsage,
    isError: isUsageError,
    refetch: refetchUsage,
  } = useGetColorUsageDetailsQuery(color.id, { skip: isPending });
  const uses = useMemo(
    () => groupColorUsageByComponent(usageDetails),
    [usageDetails],
  );
  const [isWhereUsedOpen, setIsWhereUsedOpen] = useState(false);
  // Moved to a folder by dragging, or from its menu, with the keyboard too.
  const { data: folderData } = useGetFoldersQuery();
  const { foldersOf, move } = useMoveToFolder();
  const folders = foldersOf('color');
  const folderId = folderData?.componentIndexedFolders[color.id] ?? null;
  const folder = folders.find(({ id }) => id === folderId) ?? null;
  const { listeners, setNodeRef, isDragging } = useDraggable({
    id: color.id,
    data: {
      origin: 'library',
      type: 'color',
      item: color,
      name: color.name,
    },
  });

  // RTK mutation
  const [
    updateColor,
    {
      isLoading: isRenamingLoading,
      isError: isRenameError,
      error: renameError,
      reset: resetRename,
    },
  ] = useUpdateColorMutation();

  // Rename state
  const [isRenaming, setIsRenaming] = useState(false);
  const [colorName, setColorName] = useState(color.name);
  const [renameErrorMessage, setRenameErrorMessage] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const isSubmittingRef = useRef(false);

  // Popover state
  const [isEditPopoverOpen, setIsEditPopoverOpen] = useState(false);
  const [, setIsMenuOpen] = useState(false);

  // Tracks whether a popover open is pending so the DropdownMenu's
  // onCloseAutoFocus can suppress focus-return (which would immediately
  // close the popover via an interact-outside event).
  const openingPopoverRef = useRef(false);

  // The edit popover anchors to the dots button.
  const dotsButtonRef = useRef<Measurable>(null);

  // Focus and select when entering rename mode
  useEffect(() => {
    if (isRenaming && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [isRenaming]);

  // Sync colorName when color prop changes (e.g., after successful rename)
  useEffect(() => {
    if (!isRenaming) {
      setColorName(color.name);
    }
  }, [color.name, isRenaming]);

  // Handle rename success/error
  useEffect(() => {
    if (!isRenaming) {
      return;
    }

    if (!isRenamingLoading && !isRenameError && isSubmittingRef.current) {
      setIsRenaming(false);
      isSubmittingRef.current = false;
      setRenameErrorMessage('');
    }

    if (isRenameError && renameError) {
      setRenameErrorMessage(extractErrorMessageFromApiResponse(renameError));
      isSubmittingRef.current = false;
      if (inputRef.current) {
        inputRef.current.focus();
      }
    }
  }, [isRenaming, isRenamingLoading, isRenameError, renameError]);

  const handleRenameSubmit = async () => {
    if (isSubmittingRef.current) {
      return;
    }

    const trimmedName = colorName.trim();

    if (!trimmedName || trimmedName === color.name) {
      setIsRenaming(false);
      setColorName(color.name);
      return;
    }

    isSubmittingRef.current = true;
    setRenameErrorMessage('');

    try {
      await updateColor({
        id: color.id,
        changes: { name: trimmedName },
      }).unwrap();
    } catch (err) {
      console.error('Failed to rename color:', err);
    }
  };

  const handleRenameCancel = () => {
    setIsRenaming(false);
    setColorName(color.name);
    isSubmittingRef.current = false;
    setRenameErrorMessage('');
    resetRename();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleRenameSubmit();
    } else if (e.key === 'Escape') {
      handleRenameCancel();
    }
  };

  const handleBlur = () => {
    if (isSubmittingRef.current) {
      return;
    }
    handleRenameCancel();
  };

  const handleDeleteClick = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    setIsEditPopoverOpen(false);
    dispatch(
      setDialogWithDataOpen({
        operation: 'deleteColorConfirm',
        data: color,
      }),
    );
  };

  const canMove = !isPending && hasPermission('folders') && folders.length > 0;
  // The same actions in the "⋯" menu and the right-click menu, each with an
  // icon in one column, grouped as Build's other item menus: go, manage,
  // then delete. A separator never sets off a lone action: Rename joins the
  // go group when it can't move, as Edit color… joins the manage group while
  // the color is pending.
  // @see ItemActionsMenu
  const menuItems = (
    <>
      <UnifiedMenu.Item
        className={menuStyles.item}
        onClick={() => {
          openingPopoverRef.current = true;
          setIsEditPopoverOpen(true);
        }}
        data-testid="canvas-color-row-edit"
      >
        <Pencil1Icon />
        Edit color…
      </UnifiedMenu.Item>
      {!isPending && (
        <UnifiedMenu.Item
          className={menuStyles.item}
          onClick={() => {
            setIsEditPopoverOpen(false);
            setIsWhereUsedOpen(true);
          }}
          data-testid="canvas-color-row-where-used"
        >
          <FileTextIcon />
          Where it&apos;s used
        </UnifiedMenu.Item>
      )}
      {canMove && <UnifiedMenu.Separator />}
      <UnifiedMenu.Item
        className={menuStyles.item}
        onClick={() => {
          // Ensure the edit popover is closed before entering rename mode so it
          // can't remain open and cover the rename input.
          setIsEditPopoverOpen(false);
          openingPopoverRef.current = true;
          setIsRenaming(true);
        }}
        data-testid="canvas-color-row-rename"
      >
        <CursorTextIcon />
        Rename
      </UnifiedMenu.Item>
      {canMove && (
        // As Build's other item menus: the folders, the current one checked.
        // @see ItemActionsMenu
        <UnifiedMenu.Sub>
          <UnifiedMenu.SubTrigger
            className={clsx(menuStyles.item, menuStyles.sub)}
            data-testid="canvas-color-row-move"
          >
            <FolderIcon width="15" height="15" />
            Move to folder
            <span className={menuStyles.current}>
              {folder?.name || NO_FOLDER_LABEL}
            </span>
          </UnifiedMenu.SubTrigger>
          <UnifiedMenu.SubContent className={menuStyles.subContent}>
            <UnifiedMenu.RadioGroup
              value={folder?.id ?? ''}
              onValueChange={(value) =>
                void move(
                  {
                    type: 'color',
                    itemId: color.id,
                    name: color.name,
                    folder,
                  },
                  value || null,
                )
              }
            >
              <UnifiedMenu.RadioItem value="">
                <span className={menuStyles.choiceLabel}>
                  {NO_FOLDER_LABEL}
                </span>
              </UnifiedMenu.RadioItem>
              <UnifiedMenu.Separator />
              {folders.map((option) => (
                <UnifiedMenu.RadioItem key={option.id} value={option.id}>
                  <span className={menuStyles.choiceLabel} title={option.name}>
                    {option.name}
                  </span>
                </UnifiedMenu.RadioItem>
              ))}
            </UnifiedMenu.RadioGroup>
          </UnifiedMenu.SubContent>
        </UnifiedMenu.Sub>
      )}
      <UnifiedMenu.Separator />
      <UnifiedMenu.Item
        className={menuStyles.item}
        onClick={handleDeleteClick}
        color="red"
        data-testid="canvas-color-row-delete"
      >
        <TrashIcon />
        Delete…
      </UnifiedMenu.Item>
    </>
  );

  // Under the name, always, so the row's height never changes: how many
  // components use the color, or a placeholder while that loads.
  let usage: ReactNode;
  if (isPending) {
    usage = (
      <Text size="1" color="gray">
        Not used yet
      </Text>
    );
  } else if (isLoadingUsage) {
    usage = <Skeleton width="96px" height="12px" />;
  } else if (isUsageError) {
    usage = (
      <Text size="1" color="gray">
        Usage unavailable
      </Text>
    );
  } else if (uses.length > 0) {
    usage = (
      <Link asChild size="1" underline="hover" className={styles.usedIn}>
        <button
          type="button"
          onClick={() => setIsWhereUsedOpen(true)}
          data-testid="canvas-color-row-used-in"
        >
          Used in {count(uses.length, 'component', 'components')}
        </button>
      </Link>
    );
  } else {
    usage = (
      <Text size="1" color="gray">
        Not used yet
      </Text>
    );
  }

  const row = (
    <div
      ref={pointedAt.ref}
      className={clsx(styles.colorRow, {
        [styles.isDragging]: isDragging,
      })}
      data-pointed-at={pointedAt.isPointedAt || undefined}
      data-popover-open={isEditPopoverOpen ? true : undefined}
      data-is-renaming={isRenaming ? true : undefined}
      data-has-inline-error={renameErrorMessage ? true : undefined}
      data-testid={`canvas-color-row-${color.name}`}
      onClick={(event) => {
        // A click on the name, under which the row's button lies, edits the
        // color too; one on the row's own controls doesn't.
        if (
          !isRenaming &&
          !(event.target as Element).closest(
            `button:not(.${styles.rowButton}), input`,
          )
        ) {
          setIsEditPopoverOpen(true);
        }
      }}
    >
      {/* The whole row edits the color: this button covers it, under the
          name, which shows in full on hover, and the row's controls. */}
      {!isRenaming && (
        <button
          type="button"
          className={styles.rowButton}
          aria-label={`Edit ${colorName}`}
          aria-haspopup="dialog"
          aria-expanded={isEditPopoverOpen}
        />
      )}
      <span
        className={styles.swatch}
        style={{ backgroundColor: getCssColorValue(color.value) }}
        data-testid="canvas-color-row-swatch"
        aria-hidden="true"
      />
      <Flex
        direction="column"
        justify="center"
        minWidth="0"
        flexGrow="1"
        className={styles.text}
      >
        {isRenaming ? (
          <>
            <TextField.Root
              ref={inputRef}
              value={colorName}
              onChange={(e) => setColorName(e.target.value)}
              onBlur={handleBlur}
              onKeyDown={handleKeyDown}
              size="1"
              aria-label={`Rename ${color.name}`}
              data-testid="canvas-color-row-rename-input"
            />
            {renameErrorMessage && (
              <Text size="1" color="red" mt="1">
                {parse(renameErrorMessage)}
              </Text>
            )}
          </>
        ) : (
          <>
            <TruncatedText size="2" weight="medium">
              {colorName}
            </TruncatedText>
            <span className={styles.usage}>{usage}</span>
          </>
        )}
      </Flex>
      {!isRenaming && (
        <TruncatedText
          size="1"
          className={styles.value}
          data-testid="canvas-color-row-value"
        >
          {formatColorValue(color)}
        </TruncatedText>
      )}
      {!isRenaming && (
        <DropdownMenu.Root
          onOpenChange={(open) => {
            setIsMenuOpen(open);
            // Close the edit popover when the dots menu opens so they can't
            // both be open at once.
            if (open) {
              setIsEditPopoverOpen(false);
            }
          }}
        >
          <DropdownMenu.Trigger>
            <IconButton
              ref={dotsButtonRef as React.RefObject<HTMLButtonElement>}
              size="1"
              variant="ghost"
              color="gray"
              aria-label={`More for ${color.name}`}
              className={styles.actions}
            >
              <DotsHorizontalIcon />
            </IconButton>
          </DropdownMenu.Trigger>
          <UnifiedMenu.Content
            menuType="dropdown"
            align="end"
            className={menuStyles.content}
            onCloseAutoFocus={(e: Event) => {
              if (openingPopoverRef.current) {
                e.preventDefault();
                openingPopoverRef.current = false;
              }
            }}
          >
            {menuItems}
          </UnifiedMenu.Content>
        </DropdownMenu.Root>
      )}
    </div>
  );

  return (
    <>
      {/* Dragged into a folder with the pointer only (see App.tsx), so the
          wrapper is not a focusable "button" of its own around the row's
          controls. */}
      <div ref={setNodeRef} {...listeners}>
        <ContextMenu.Root
          onOpenChange={(open) => {
            setIsMenuOpen(open);
            // Close the edit popover when the context menu opens so they
            // can't both be open at once.
            if (open) {
              setIsEditPopoverOpen(false);
            }
          }}
        >
          <ContextMenu.Trigger>{row}</ContextMenu.Trigger>
          <UnifiedMenu.Content
            menuType="context"
            align="start"
            side="right"
            className={menuStyles.content}
            onCloseAutoFocus={(e: Event) => {
              if (openingPopoverRef.current) {
                e.preventDefault();
                openingPopoverRef.current = false;
              }
            }}
          >
            {menuItems}
          </UnifiedMenu.Content>
        </ContextMenu.Root>
      </div>

      {/* Opened from the row or its menu, anchored to the dots button. */}
      <ColorFormPopover
        operation="edit"
        color={color}
        anchorRef={dotsButtonRef}
        open={isEditPopoverOpen}
        onOpenChange={setIsEditPopoverOpen}
      />
      <ColorWhereUsedSheet
        open={isWhereUsedOpen}
        onOpenChange={setIsWhereUsedOpen}
        name={color.name}
        uses={uses}
        isLoading={isLoadingUsage}
        isError={isUsageError}
        onRetry={() => void refetchUsage()}
      />
    </>
  );
};

export default ColorRow;
