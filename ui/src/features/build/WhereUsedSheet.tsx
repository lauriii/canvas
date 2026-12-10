import { useState } from 'react';
import { Link as RouterLink } from 'react-router';
import {
  Cross2Icon,
  FileTextIcon,
  InfoCircledIcon,
} from '@radix-ui/react-icons';
import {
  Box,
  Button,
  Dialog,
  Flex,
  IconButton,
  Text,
  Tooltip,
} from '@radix-ui/themes';

import EmptyStateCallout from '@/components/EmptyStateCallout';
import {
  ItemRow,
  ItemRows,
  ItemRowsSkeleton,
  ShowMoreButton,
} from '@/features/build/BuildItemPage';
import { LoadError } from '@/features/build/BuildSectionPage';
import { getBuildSection } from '@/features/build/shell/buildSections';
import {
  useWorkspaceReturn,
  withFrom,
} from '@/features/build/shell/workspaceReturn';
import {
  count,
  getUsageItemPath,
  groupComponentUsage,
  summarizeComponentUsage,
} from '@/features/build/usage';
import { useGetComponentsQuery } from '@/services/componentAndLayout';
import { PAGE_VARIANT_ENTITY_TYPE } from '@/services/pageVariants';

import type { ReactNode } from 'react';
import type { ColorComponentUse } from '@/features/brandKit/colorUsage';
import type { ComponentUsageDetailsResponse } from '@/services/componentAndLayout';

import styles from './BuildSection.module.css';

// How many entries of a group show before "Show N more": a few on an item
// page, under its header, and more in a sheet, which has the room.
const MAX_ENTRIES = 5;
const MAX_SHEET_ENTRIES = 15;

// Each group's icon: pages, then the icons of the Build sections that list
// the others.
const GROUP_ICONS: Record<string, ReactNode> = {
  content: <FileTextIcon />,
  [PAGE_VARIANT_ENTITY_TYPE]: getBuildSection('page-templates')?.icon,
  page_region: getBuildSection('page-templates')?.icon,
  content_template: getBuildSection('content-templates')?.icon,
  pattern: getBuildSection('patterns')?.icon,
};

interface WhereUsedListProps {
  usage: ComponentUsageDetailsResponse | null | undefined;
  isLoading: boolean;
  isError?: boolean;
  // Asks for the usage again, after an error.
  onRetry?: () => void;
  // What the empty state says under "Not used yet".
  emptyDescription?: string;
}

interface WhereUsedListOptions {
  // How many entries of a group show before "Show N more".
  maxEntries?: number;
}

/**
 * What a "Where it's used" card's header says, once the usage is in: how
 * many places use the item, and how many of each kind when there is more
 * than one, e.g. "12 pages · 1 pattern". A single kind is named by its
 * group's label.
 */
export const summarizeWhereUsed = (
  usage: ComponentUsageDetailsResponse | null | undefined,
): { count: number; breakdown?: string } => {
  const groups = groupComponentUsage(usage);
  return {
    count: groups.reduce((sum, group) => sum + group.items.length, 0),
    breakdown: groups.length > 1 ? summarizeComponentUsage(usage) : undefined,
  };
};

/**
 * Where an item is used, grouped as the usage response lists it.
 *
 * Each entry is a row that links: pages open in Edit, templates and patterns
 * in Build. Long groups show their first entries and "Show N more". The item
 * page's card and the sheet show the same list, with the same loading, error
 * and empty states.
 *
 * @see getUsageItemPath()
 */
export const WhereUsedList = ({
  usage,
  isLoading,
  isError = false,
  onRetry,
  emptyDescription = 'No saved page, template or pattern uses it.',
  maxEntries = MAX_ENTRIES,
}: WhereUsedListProps & WhereUsedListOptions) => {
  const { from } = useWorkspaceReturn();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  if (isLoading) {
    return <ItemRowsSkeleton />;
  }
  if (isError) {
    return (
      <Box className={styles.usageState}>
        <LoadError message="Couldn't load where it's used." onRetry={onRetry} />
      </Box>
    );
  }
  const groups = groupComponentUsage(usage);
  if (groups.length === 0) {
    return (
      <Box className={styles.usageState}>
        <EmptyStateCallout
          title="Not used yet"
          description={emptyDescription}
        />
      </Box>
    );
  }

  return (
    <ItemRows testId="canvas-build-where-used">
      {groups.map((group) => {
        const isExpanded = !!expanded[group.key];
        const shown = isExpanded
          ? group.items
          : group.items.slice(0, maxEntries);
        const more = group.items.length - maxEntries;
        return (
          <div
            key={group.key}
            role="group"
            aria-label={group.label}
            className={styles.usageGroup}
          >
            <Text
              as="div"
              size="1"
              weight="medium"
              color="gray"
              className={styles.usageGroupLabel}
            >
              {group.label}
            </Text>
            {shown.map((item) => {
              const path = getUsageItemPath(group.key, item);
              const title = item.title || item.id;
              const isPage = group.key === 'content';
              return (
                <ItemRow
                  key={`${item.type ?? ''}:${item.id}`}
                  icon={GROUP_ICONS[group.key]}
                  title={title}
                  // Pages leave Build. Build's items keep the page Build was
                  // entered from.
                  to={path ? (isPage ? path : withFrom(path, from)) : undefined}
                  go={isPage ? 'Open in Edit' : 'Open'}
                  label={isPage ? `Open ${title} in Edit` : `Open ${title}`}
                />
              );
            })}
            {more > 0 && (
              <div className={styles.showMoreRow}>
                <ShowMoreButton
                  isExpanded={isExpanded}
                  label={`Show ${count(more, `more ${group.singular}`, `more ${group.plural}`)}`}
                  onToggle={() =>
                    setExpanded((current) => ({
                      ...current,
                      [group.key]: !isExpanded,
                    }))
                  }
                />
              </div>
            )}
          </div>
        );
      })}
    </ItemRows>
  );
};

interface SheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // The item's name, e.g. "Paragraph".
  name: string;
  // What takes focus when the sheet closes, e.g. the "⋯" button of the menu
  // that opened it: Radix gives it back to the menu item, which is gone.
  returnFocusTo?: HTMLElement | null;
  // The item's page, for "Overview" in the header. None on that page.
  itemPath?: string;
}

/**
 * A "Where <name> is used" sheet that slides in over the right side of the
 * page. Its header, with "Overview" when the item has a page, stays in view
 * while the list scrolls.
 */
const Sheet = ({
  open,
  onOpenChange,
  name,
  returnFocusTo,
  itemPath,
  summary,
  children,
}: SheetProps & { summary?: ReactNode; children: ReactNode }) => (
  <Dialog.Root open={open} onOpenChange={onOpenChange}>
    <Dialog.Content
      className={styles.sheet}
      data-testid="canvas-build-where-used-sheet"
      // The sheet itself takes focus, not its Close button, so Close doesn't
      // show its ring and tooltip as the sheet opens.
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        (event.currentTarget as HTMLElement | null)?.focus();
      }}
      onCloseAutoFocus={(event) => {
        if (returnFocusTo?.isConnected) {
          event.preventDefault();
          returnFocusTo.focus();
        }
      }}
      {...(summary ? {} : { 'aria-describedby': undefined })}
    >
      <Flex
        align="center"
        justify="between"
        gap="3"
        className={styles.sheetHeader}
      >
        <Box minWidth="0">
          <Dialog.Title size="3" weight="bold" mb="0">
            Where {name} is used
          </Dialog.Title>
          {summary && (
            <Dialog.Description size="1" color="gray" mt="1">
              {summary}
            </Dialog.Description>
          )}
        </Box>
        <Flex align="center" gap="3" flexShrink="0">
          {itemPath && (
            <Button size="1" variant="soft" color="gray" asChild>
              <RouterLink to={itemPath} onClick={() => onOpenChange(false)}>
                <InfoCircledIcon />
                Overview
              </RouterLink>
            </Button>
          )}
          <Tooltip content="Close">
            <Dialog.Close>
              <IconButton
                size="2"
                variant="ghost"
                color="gray"
                aria-label="Close"
              >
                <Cross2Icon />
              </IconButton>
            </Dialog.Close>
          </Tooltip>
        </Flex>
      </Flex>
      <div className={styles.sheetBody}>{children}</div>
    </Dialog.Content>
  </Dialog.Root>
);

/**
 * Where an item is used, in a sheet over the right side of the page.
 *
 * Opened from places that have no room for the list, such as a code
 * component's "⋯" menu.
 */
const WhereUsedSheet = ({
  usage,
  isLoading,
  isError,
  onRetry,
  emptyDescription,
  ...sheet
}: SheetProps & WhereUsedListProps) => (
  <Sheet
    {...sheet}
    summary={
      !isLoading && !isError && groupComponentUsage(usage).length > 0
        ? summarizeComponentUsage(usage)
        : undefined
    }
  >
    <WhereUsedList
      usage={usage}
      isLoading={isLoading}
      isError={isError}
      onRetry={onRetry}
      emptyDescription={emptyDescription}
      maxEntries={MAX_SHEET_ENTRIES}
    />
  </Sheet>
);

/**
 * Where a brand kit color is used: the components that use it, each with
 * where it does, e.g. "Card · 3 pages · 1 page template".
 *
 * Only saved pages and templates count.
 *
 * @see groupColorUsageByComponent()
 */
export const ColorWhereUsedSheet = ({
  uses,
  isLoading,
  isError = false,
  onRetry,
  ...sheet
}: SheetProps & {
  uses: ColorComponentUse[];
  isLoading: boolean;
  isError?: boolean;
  // Asks for the usage again, after an error.
  onRetry?: () => void;
}) => {
  const { data: components } = useGetComponentsQuery();
  let body: ReactNode;
  if (isLoading || isError || uses.length === 0) {
    body = (
      <WhereUsedList
        usage={null}
        isLoading={isLoading}
        isError={isError}
        onRetry={onRetry}
        emptyDescription="No saved page or template uses it."
      />
    );
  } else {
    body = uses.map(({ componentId, usage }) => {
      const componentName = components?.[componentId]?.name ?? componentId;
      return (
        <Box
          key={componentId}
          role="group"
          aria-label={componentName}
          className={styles.colorUse}
        >
          <Flex
            align="baseline"
            justify="between"
            gap="3"
            className={styles.colorUseHeader}
          >
            <Text size="2" weight="medium">
              {componentName}
            </Text>
            <Text size="1" color="gray">
              {summarizeComponentUsage(usage)}
            </Text>
          </Flex>
          <WhereUsedList
            usage={usage}
            isLoading={false}
            maxEntries={MAX_SHEET_ENTRIES}
          />
        </Box>
      );
    });
  }
  return (
    <Sheet
      {...sheet}
      summary={
        !isLoading &&
        !isError &&
        uses.length > 0 &&
        `Used in ${count(uses.length, 'component', 'components')}.`
      }
    >
      {body}
    </Sheet>
  );
};

export default WhereUsedSheet;
