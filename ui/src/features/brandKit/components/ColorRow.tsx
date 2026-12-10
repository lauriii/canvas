import { useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import parse from 'html-react-parser';
import { useDraggable } from '@dnd-kit/core';
import { DotsHorizontalIcon } from '@radix-ui/react-icons';
import {
  ContextMenu,
  DropdownMenu,
  Flex,
  Text,
  TextField,
} from '@radix-ui/themes';

import { useAppDispatch } from '@/app/hooks';
import UnifiedMenu from '@/components/UnifiedMenu';
import { groupColorUsageByComponent } from '@/features/brandKit/colorUsage';
import ColorFormPopover from '@/features/brandKit/components/ColorFormPopover';
import FindColorInstancesPopover from '@/features/brandKit/components/FindColorInstancesPopover';
import { count } from '@/features/build/usage';
import { ColorWhereUsedSheet } from '@/features/build/WhereUsedSheet';
import { extractErrorMessageFromApiResponse } from '@/features/error-handling/error-handling';
import { setDialogWithDataOpen } from '@/features/ui/dialogSlice';
import {
  useGetColorUsageDetailsQuery,
  useUpdateColorMutation,
} from '@/services/brandKit';
import { getColorHex, getCssColorValue } from '@/utils/brandKitColor';

import type { Measurable } from '@radix-ui/rect';
import type { BrandKitColor } from '@/types/CodeComponent';

import styles from './ColorRow.module.css';

interface ColorRowProps {
  color: BrandKitColor;
}

/**
 * A brand kit color: its swatch, its name, and how many components use it.
 *
 * "Used in N components" opens where each of them uses it.
 */
const ColorRow = ({ color }: ColorRowProps) => {
  const dispatch = useAppDispatch();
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
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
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
  const [isFindInstancesPopoverOpen, setIsFindInstancesPopoverOpen] =
    useState(false);
  const [, setIsMenuOpen] = useState(false);

  // Tracks whether a popover open is pending so the DropdownMenu's
  // onCloseAutoFocus can suppress focus-return (which would immediately
  // close the popover via an interact-outside event).
  const openingPopoverRef = useRef(false);

  // Anchor ref — all three popovers anchor to the dots button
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

  const menuItems = (
    <>
      <UnifiedMenu.Item
        onClick={() => {
          // Ensure the edit popover is closed before entering rename mode so it
          // can't remain open and cover the rename input.
          setIsEditPopoverOpen(false);
          setIsRenaming(true);
        }}
        data-testid="canvas-color-row-rename"
      >
        Rename
      </UnifiedMenu.Item>
      <UnifiedMenu.Item
        onClick={() => {
          // Close the edit popover so only one popover is open at a time.
          setIsEditPopoverOpen(false);
          openingPopoverRef.current = true;
          setIsFindInstancesPopoverOpen(true);
        }}
        data-testid="canvas-color-row-find-instances"
      >
        Find instances
      </UnifiedMenu.Item>
      <UnifiedMenu.Separator />
      <UnifiedMenu.Item
        onClick={handleDeleteClick}
        color="red"
        data-testid="canvas-color-row-delete"
      >
        Delete
      </UnifiedMenu.Item>
    </>
  );

  const row = (
    <Flex
      align="center"
      className={clsx(styles.colorRow, {
        [styles.isDragging]: isDragging,
      })}
      data-popover-open={
        isEditPopoverOpen || isFindInstancesPopoverOpen ? true : undefined
      }
      data-is-renaming={isRenaming ? true : undefined}
      data-has-inline-error={renameErrorMessage ? true : undefined}
      data-testid={`canvas-color-row-${color.name}`}
      onClick={() => {
        // A direct click on the row opens the edit popover. While renaming,
        // clicks inside the rename input must not open the popover.
        if (!isRenaming) {
          setIsEditPopoverOpen(true);
        }
      }}
    >
      {/* Color swatch */}
      <div
        className={styles.swatch}
        style={{
          width: '16px',
          height: '16px',
          borderRadius: 'var(--radius-1)',
          backgroundColor: getCssColorValue(color.value),
          border: '1px solid var(--gray-6)',
          flexShrink: 0,
        }}
      />

      {/* Name or rename input */}
      <Flex flexGrow="1" px="2" overflow="hidden" direction="column">
        {isRenaming ? (
          <>
            <TextField.Root
              ref={inputRef}
              value={colorName}
              onChange={(e) => setColorName(e.target.value)}
              onBlur={handleBlur}
              onKeyDown={handleKeyDown}
              size="1"
              style={{ width: '100%' }}
              data-testid="canvas-color-row-rename-input"
            />
            {renameErrorMessage && (
              <Text size="1" color="red" style={{ marginTop: '2px' }}>
                {parse(renameErrorMessage)}
              </Text>
            )}
          </>
        ) : (
          <>
            <Text size="1" truncate style={{ flex: 1 }}>
              {colorName}
            </Text>
            {!isPending && !isLoadingUsage && !isUsageError && (
              <Text size="1" color="gray" className={styles.usage}>
                {uses.length > 0 ? (
                  <button
                    type="button"
                    className={styles.usedIn}
                    onClick={(event) => {
                      // Not the row's edit popover.
                      event.stopPropagation();
                      setIsWhereUsedOpen(true);
                    }}
                    data-testid="canvas-color-row-used-in"
                  >
                    Used in {count(uses.length, 'component', 'components')}
                  </button>
                ) : (
                  'Not used yet'
                )}
              </Text>
            )}
          </>
        )}
      </Flex>

      {!isRenaming && (
        <Text size="1" className={styles.hexCode} style={{ color: '#646464' }}>
          {(() => {
            const format =
              color.displayFormat ??
              (color.value.colorSpace === 'hsl' ? 'hsl' : 'hex');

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
                return (
                  color.value.hex ?? getColorHex(color.value)
                ).toUpperCase();
            }
          })()}
        </Text>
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
            <button
              ref={dotsButtonRef as React.RefObject<HTMLButtonElement>}
              aria-label="Open contextual menu"
              className={styles.colorRowDots}
              onClick={(e) => e.stopPropagation()}
            >
              <DotsHorizontalIcon />
            </button>
          </DropdownMenu.Trigger>
          <UnifiedMenu.Content
            menuType="dropdown"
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
    </Flex>
  );

  return (
    <>
      <div ref={setNodeRef} {...attributes} {...listeners}>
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
          <UnifiedMenu.Content menuType="context" align="start" side="right">
            {menuItems}
          </UnifiedMenu.Content>
        </ContextMenu.Root>
      </div>

      {/* Anchored popovers — each owns its Popover.Root and anchors to the
          dots button. They are opened programmatically and manage dismissal
          manually. */}
      <ColorFormPopover
        operation="edit"
        color={color}
        anchorRef={dotsButtonRef}
        open={isEditPopoverOpen}
        onOpenChange={setIsEditPopoverOpen}
      />
      <FindColorInstancesPopover
        color={color}
        anchorRef={dotsButtonRef}
        open={isFindInstancesPopoverOpen}
        onOpenChange={setIsFindInstancesPopoverOpen}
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
