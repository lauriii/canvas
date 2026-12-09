import { useState } from 'react';
import { Link } from 'react-router';
import TemplateIcon from '@assets/icons/template.svg?react';
import {
  ChevronRightIcon,
  Cross2Icon,
  FileTextIcon,
  LayoutIcon,
  SectionIcon,
} from '@radix-ui/react-icons';
import {
  Box,
  Button,
  Dialog,
  Flex,
  IconButton,
  Spinner,
  Text,
} from '@radix-ui/themes';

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

import type { ReactNode } from 'react';
import type { ColorComponentUse } from '@/features/brandKit/colorUsage';
import type { ComponentUsageDetailsResponse } from '@/services/componentAndLayout';

import styles from './BuildSection.module.css';

// How many entries of a group show before "+ N more".
const MAX_ENTRIES = 5;

const GROUP_ICONS: Record<string, ReactNode> = {
  content: <FileTextIcon />,
  page_variant: <LayoutIcon />,
  page_region: <LayoutIcon />,
  content_template: <TemplateIcon width="15" height="15" />,
  pattern: <SectionIcon />,
};

interface WhereUsedListProps {
  usage: ComponentUsageDetailsResponse | null | undefined;
  isLoading: boolean;
  isError?: boolean;
}

/**
 * Where an item is used, grouped as the usage response lists it.
 *
 * Each entry is a link: pages open in Edit, templates and patterns in Build.
 * Long groups show their first entries and "+ N more".
 *
 * @see getUsageItemPath()
 */
export const WhereUsedList = ({
  usage,
  isLoading,
  isError = false,
}: WhereUsedListProps) => {
  const { from } = useWorkspaceReturn();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  if (isLoading) {
    return (
      <Flex align="center" gap="2" py="2">
        <Spinner size="1" />
        <Text size="2" color="gray">
          Checking where it is used…
        </Text>
      </Flex>
    );
  }
  if (isError) {
    return (
      <Text as="p" size="2" color="gray">
        Could not check where it is used.
      </Text>
    );
  }
  const groups = groupComponentUsage(usage);
  if (groups.length === 0) {
    return (
      <Text as="p" size="2" color="gray">
        Not used on any saved page, template or pattern yet.
      </Text>
    );
  }

  return (
    <Flex direction="column" data-testid="canvas-build-where-used">
      {groups.map((group) => {
        const isExpanded = !!expanded[group.key];
        const shown = isExpanded
          ? group.items
          : group.items.slice(0, MAX_ENTRIES);
        const more = group.items.length - shown.length;
        return (
          <Box key={group.key} role="group" aria-label={group.label}>
            <Text as="div" className={styles.usageGroupLabel}>
              {group.label} · {group.items.length}
            </Text>
            {shown.map((item) => {
              const path = getUsageItemPath(group.key, item);
              return (
                <Flex
                  key={`${item.type ?? ''}:${item.id}`}
                  className={styles.usageRow}
                >
                  {GROUP_ICONS[group.key]}
                  <Text size="2" truncate>
                    {item.title || item.id}
                  </Text>
                  {path && (
                    <Link
                      className={styles.usageGo}
                      // Pages leave Build. Build's items keep the page Build
                      // was entered from.
                      to={group.key === 'content' ? path : withFrom(path, from)}
                    >
                      {group.key === 'content' ? 'Open in Edit' : 'Open'}
                      <ChevronRightIcon />
                    </Link>
                  )}
                </Flex>
              );
            })}
            {more > 0 && (
              <Button
                size="1"
                variant="ghost"
                color="gray"
                my="1"
                onClick={() =>
                  setExpanded((current) => ({ ...current, [group.key]: true }))
                }
              >
                + {more} more {group.plural}
              </Button>
            )}
          </Box>
        );
      })}
    </Flex>
  );
};

interface SheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // The item's name, e.g. "Paragraph".
  name: string;
}

/**
 * A "Where <name> is used" sheet over the right side of the page.
 */
const Sheet = ({
  open,
  onOpenChange,
  name,
  summary,
  children,
}: SheetProps & { summary?: ReactNode; children: ReactNode }) => (
  <Dialog.Root open={open} onOpenChange={onOpenChange}>
    <Dialog.Content
      className={styles.sheet}
      aria-describedby={undefined}
      data-testid="canvas-build-where-used-sheet"
    >
      <Flex justify="between" align="start" gap="3" mb="1">
        <Dialog.Title size="4" mb="0">
          Where {name} is used
        </Dialog.Title>
        <Dialog.Close>
          <IconButton size="1" variant="ghost" color="gray" aria-label="Close">
            <Cross2Icon />
          </IconButton>
        </Dialog.Close>
      </Flex>
      {summary && (
        <Text as="p" size="2" color="gray" mb="3">
          {summary}
        </Text>
      )}
      {children}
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
  ...sheet
}: SheetProps & WhereUsedListProps) => (
  <Sheet
    {...sheet}
    summary={!isLoading && !isError && summarizeComponentUsage(usage)}
  >
    <WhereUsedList usage={usage} isLoading={isLoading} isError={isError} />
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
  ...sheet
}: SheetProps & {
  uses: ColorComponentUse[];
  isLoading: boolean;
  isError?: boolean;
}) => {
  const { data: components } = useGetComponentsQuery();
  let body: ReactNode;
  if (isLoading || isError || uses.length === 0) {
    body = (
      <WhereUsedList usage={null} isLoading={isLoading} isError={isError} />
    );
  } else {
    body = (
      <Flex direction="column" gap="4">
        {uses.map(({ componentId, usage }) => {
          const componentName = components?.[componentId]?.name ?? componentId;
          return (
            <Box
              key={componentId}
              role="group"
              aria-label={componentName}
              className={styles.colorUse}
            >
              <Flex align="baseline" justify="between" gap="3">
                <Text size="2" weight="medium">
                  {componentName}
                </Text>
                <Text size="1" color="gray">
                  {summarizeComponentUsage(usage)}
                </Text>
              </Flex>
              <WhereUsedList usage={usage} isLoading={false} />
            </Box>
          );
        })}
      </Flex>
    );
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
