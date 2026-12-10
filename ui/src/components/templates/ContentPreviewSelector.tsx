import { useRef, useState } from 'react';
import { useParams } from 'react-router';
import {
  CheckIcon,
  ChevronDownIcon,
  DotsHorizontalIcon,
  ExternalLinkIcon,
  FileTextIcon,
} from '@radix-ui/react-icons';
import {
  Box,
  Button,
  DropdownMenu,
  Flex,
  IconButton,
  Popover,
  Text,
  Tooltip,
} from '@radix-ui/themes';

import { buildContentEditActions } from '@/features/navigator/templatedContent';
import useEditorNavigation from '@/hooks/useEditorNavigation';

import type React from 'react';
import type { KeyboardEvent } from 'react';

import styles from './ContentPreviewSelector.module.css';

interface ContentItem {
  id: string;
  label: string;
  editUrl?: string | null;
  manageFieldsUrl?: string | null;
}

interface ContentPreviewSelectorProps {
  items?: { [key: string]: ContentItem };
  selectedItemId?: string;
  onSelectionChange?: (entityId: string) => void;
  // What is said without content to preview, e.g. "No Article content to
  // preview".
  emptyLabel?: string;
}

/**
 * Moves focus within the list with the arrow keys: up and down between rows,
 * right to a row's "..." and left back. Home and End go to the first and last
 * row. Each row keeps its column.
 */
const handleListKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
  const target = event.target as HTMLElement;
  const row = target.closest<HTMLElement>('[data-preview-row]');
  if (!row) {
    return;
  }
  const rows = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>('[data-preview-row]'),
  );
  const index = rows.indexOf(row);
  const column = target.matches('[data-preview-options]')
    ? '[data-preview-options]'
    : '[data-preview-option]';
  const focusRow = (next: HTMLElement | undefined) =>
    (
      next?.querySelector<HTMLElement>(column) ??
      next?.querySelector<HTMLElement>('[data-preview-option]')
    )?.focus();
  switch (event.key) {
    case 'ArrowDown':
      focusRow(rows[(index + 1) % rows.length]);
      break;
    case 'ArrowUp':
      focusRow(rows[(index - 1 + rows.length) % rows.length]);
      break;
    case 'Home':
      focusRow(rows[0]);
      break;
    case 'End':
      focusRow(rows[rows.length - 1]);
      break;
    case 'ArrowRight':
      row.querySelector<HTMLElement>('[data-preview-options]')?.focus();
      break;
    case 'ArrowLeft':
      row.querySelector<HTMLElement>('[data-preview-option]')?.focus();
      break;
    default:
      return;
  }
  event.preventDefault();
};

const ContentPreviewSelector: React.FC<ContentPreviewSelectorProps> = ({
  items = {},
  selectedItemId,
  onSelectionChange,
  emptyLabel = 'No content to preview',
}) => {
  const itemsArray = Object.values(items);
  const itemsCount = itemsArray.length;
  const [open, setOpen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  // Default to first item if no selection and items are available
  const effectiveSelectedId =
    selectedItemId || (itemsCount > 0 ? itemsArray[0].id : undefined);
  const selectedItem = itemsArray.find(
    (item) => item.id === effectiveSelectedId,
  );

  // Cross-nav per entity: edit its exposed slots in Canvas, its content in the
  // CMS, or the bundle's fields. Each action is permission-gated by the server
  // (it omits URLs the user cannot use).
  const { entityType } = useParams();
  const { navigateToEditor } = useEditorNavigation();

  const handleItemSelect = (itemId: string) => {
    onSelectionChange?.(itemId);
    setOpen(false);
  };

  // A chip like the page chip in Edit's top bar: the content's icon, its
  // title, shortened, and a chevron. The eye is the top bar's Preview.
  const triggerContent = (
    <Flex gap="2" align="center" minWidth="0">
      <FileTextIcon className={styles.triggerIcon} />
      <span className={styles.triggerLabel}>
        {selectedItem?.label ?? 'Select content to preview'}
      </span>
      <ChevronDownIcon className={styles.triggerIcon} />
    </Flex>
  );
  const label = (
    <Text size="1" color="gray" className={styles.label} aria-hidden="true">
      Preview with:
    </Text>
  );

  // Nothing to pick: one quiet line says so, not a label and a disabled
  // chip that read as a broken sentence.
  if (itemsCount === 0) {
    return (
      <Text
        size="1"
        color="gray"
        truncate
        className={styles.empty}
        data-testid="select-content-preview-item"
      >
        {emptyLabel}
      </Text>
    );
  }

  // Mirrors the page navigator (PageInfo): a popover listing entities, each row
  // opening the entity in preview on click, with a "..." contextual menu for
  // the edit actions rather than a submenu.
  return (
    <Flex align="center" gap="2" minWidth="0">
      {label}
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Tooltip
          content={
            selectedItem
              ? `Preview with: ${selectedItem.label}`
              : 'Preview content'
          }
          side="bottom"
        >
          <Popover.Trigger>
            <Button
              variant="soft"
              color="gray"
              size="1"
              className={styles.trigger}
              aria-label={
                selectedItem
                  ? `Preview with: ${selectedItem.label}`
                  : 'Preview content'
              }
              data-testid="select-content-preview-item"
            >
              {triggerContent}
            </Button>
          </Popover.Trigger>
        </Tooltip>
        {/* Shrink-wrap to the longest label (like the DropdownMenu this
          replaced), at least as wide as the trigger, capped so a long label
          truncates instead of stretching the popover. */}
        <Popover.Content
          size="1"
          width="max-content"
          minWidth="var(--radix-popover-trigger-width)"
          maxWidth="360px"
          align="center"
          // Focus starts on the content previewed now.
          onOpenAutoFocus={(event) => {
            const current = listRef.current?.querySelector<HTMLElement>(
              '[data-preview-option][aria-current]',
            );
            if (current) {
              event.preventDefault();
              current.focus();
            }
          }}
        >
          {/* Plain overflow Box, not Radix ScrollArea: the ScrollArea viewport
            wraps its children in a display:table element that shrink-wraps to
            content width, so a long label widens the row past the popover and
            clips each row's "..." menu off the right edge. A block Box lets the
            labels truncate (min-width:0 below) and keeps the "..." reachable. */}
          <Box className={styles.list}>
            {/* One tab stop: the arrow keys move between the rows, and to
                a row's "...". The current row has a check. */}
            <Flex
              ref={listRef}
              direction="column"
              gap="1"
              width="100%"
              style={{ minWidth: 0 }}
              role="list"
              aria-label="Preview with"
              onKeyDown={handleListKeyDown}
            >
              {itemsArray.map((item) => {
                const editActions = buildContentEditActions(
                  navigateToEditor,
                  entityType,
                  item,
                );
                const isCurrent = item.id === effectiveSelectedId;
                return (
                  <Flex
                    key={item.id}
                    align="center"
                    className={styles.item}
                    role="listitem"
                    data-preview-row
                  >
                    <button
                      type="button"
                      className={styles.itemLabel}
                      onClick={() => handleItemSelect(item.id)}
                      tabIndex={isCurrent ? 0 : -1}
                      title={item.label}
                      data-preview-option
                      data-testid={`preview-item-${item.id}`}
                      data-selected={isCurrent ? true : undefined}
                      aria-current={isCurrent ? true : undefined}
                    >
                      <span className={styles.check} aria-hidden="true">
                        {isCurrent && <CheckIcon />}
                      </span>
                      <Text size="1" truncate>
                        {item.label}
                      </Text>
                    </button>
                    {editActions.length > 0 && (
                      <DropdownMenu.Root>
                        <DropdownMenu.Trigger>
                          <IconButton
                            variant="ghost"
                            color="gray"
                            size="1"
                            tabIndex={-1}
                            aria-label={`Options for ${item.label}`}
                            data-preview-options
                            data-testid={`preview-item-options-${item.id}`}
                          >
                            <DotsHorizontalIcon />
                          </IconButton>
                        </DropdownMenu.Trigger>
                        <DropdownMenu.Content>
                          {editActions.map((action) => (
                            <DropdownMenu.Item
                              key={action.key}
                              onSelect={() => {
                                // Close the selector before the action runs, so
                                // the popover is not left open after navigating
                                // or launching an external link.
                                setOpen(false);
                                action.run();
                              }}
                              data-testid={`preview-${action.key}-${item.id}`}
                            >
                              <Flex gap="2" align="center">
                                {action.label}
                                {action.external && <ExternalLinkIcon />}
                              </Flex>
                            </DropdownMenu.Item>
                          ))}
                        </DropdownMenu.Content>
                      </DropdownMenu.Root>
                    )}
                  </Flex>
                );
              })}
            </Flex>
          </Box>
        </Popover.Content>
      </Popover.Root>
    </Flex>
  );
};

export default ContentPreviewSelector;
export type { ContentItem, ContentPreviewSelectorProps };
