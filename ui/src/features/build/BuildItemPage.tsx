import { useEffect, useState } from 'react';
import clsx from 'clsx';
import { Link as RouterLink } from 'react-router';
import {
  ArrowLeftIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  CopyIcon,
} from '@radix-ui/react-icons';
import {
  Badge,
  Box,
  Button,
  DataList,
  Flex,
  Heading,
  IconButton,
  Select,
  Skeleton,
  Text,
  Tooltip,
  VisuallyHidden,
} from '@radix-ui/themes';

import {
  BuildEmptyState,
  BuildSectionHeader,
  ChangeCell,
  getSectionListPath,
  LoadError,
  TruncatedText,
} from '@/features/build/BuildSectionPage';
import {
  NO_FOLDER_LABEL,
  useMoveToFolder,
  useMoveToFolderAction,
} from '@/features/build/itemActions';
import ItemActionsMenu from '@/features/build/ItemActionsMenu';
import { getBuildSection } from '@/features/build/shell/buildSections';
import { useWorkspaceReturn } from '@/features/build/shell/workspaceReturn';

import type { ComponentProps, ReactNode } from 'react';
import type {
  BuildItemAction,
  BuildItemChoice,
  MovableItem,
} from '@/features/build/itemActions';
import type { BuildSectionId } from '@/features/build/shell/buildSections';
import type { PendingChange } from '@/services/pendingChangesApi';

import styles from './BuildSection.module.css';

/**
 * Build's item pages: what an item is, where it is used, and whether editors
 * can see it, on one page.
 *
 * A header (icon tile, name, exceptional-state badges, machine name with a
 * copy button, "⋯" and the primary action, e.g. "Edit code"), then two
 * columns: the item's own cards on the left ("Where it's used" first), a
 * Details card on the right. There is no preview: the editor shows the item
 * live.
 *
 * The cards share one row, ItemRow, so every list on an item page has the
 * same height, left edge, link style and trailing text. Details is a Radix
 * DataList: each fact is one value line, at most one description line, and
 * at most one row of buttons.
 *
 * @see features/build/sections/components.tsx
 */

// What an item of a section is called, for "Couldn't find this <kind>"
const ITEM_KINDS: Partial<Record<BuildSectionId, string>> = {
  components: 'code component',
  patterns: 'pattern',
  'content-templates': 'content template',
  'page-templates': 'page template',
};

/**
 * A titled card on an item page, e.g. "Where it's used" or "Props".
 *
 * A card that lists things has their count after its title, unless there
 * are none: its body says so. A breakdown of the count, e.g. "11 pages · 1
 * pattern", goes in its description.
 *
 * Its body is one of ItemRows, ItemCardEmpty or ItemCardBody, or a table.
 */
export const ItemCard = ({
  title,
  count,
  action,
  description,
  children,
  testId,
}: {
  title: string;
  // How many things the card lists, as a badge after the title. None for 0.
  count?: number;
  // A button on the right of the header, e.g. "Change".
  action?: ReactNode;
  // A line under the title, e.g. what the card's rows mean.
  description?: ReactNode;
  children: ReactNode;
  testId?: string;
}) => (
  <section className={styles.card} aria-label={title} data-testid={testId}>
    <div className={styles.cardHeader}>
      <Flex direction="column" gap="1" minWidth="0">
        <Flex align="center" gap="2">
          <Heading as="h2" size="2">
            {title}
          </Heading>
          {!!count && (
            <Badge size="1" color="gray" variant="soft" radius="full">
              {count}
            </Badge>
          )}
        </Flex>
        {description && (
          <Text as="p" size="1" color="gray">
            {description}
          </Text>
        )}
      </Flex>
      {action && (
        <Flex align="center" gap="3" flexShrink="0">
          {action}
        </Flex>
      )}
    </div>
    {children}
  </section>
);

/**
 * A card's body with padding, for content that isn't rows or a table.
 */
export const ItemCardBody = ({ children }: { children: ReactNode }) => (
  <div className={styles.cardBody}>{children}</div>
);

/**
 * A card's body when it has nothing to list: one gray sentence, e.g. "No
 * props."
 */
export const ItemCardEmpty = ({ children }: { children: ReactNode }) => (
  <Text as="p" size="2" color="gray" className={styles.cardEmpty}>
    {children}
  </Text>
);

/**
 * A card's rows: ItemRow elements, with a little room above and below.
 */
export const ItemRows = ({
  children,
  testId,
}: {
  children: ReactNode;
  testId?: string;
}) => (
  <div className={styles.rows} data-testid={testId}>
    {children}
  </div>
);

/**
 * A row of an item page's card: a 16px icon, a title (with a machine name
 * after it) and quiet text or a badge on the right.
 *
 * With `to`, the whole row is the link. Its `go` label, "Open" or "Open in
 * Edit", shows with a chevron on the right while the row has the pointer or
 * focus, like a list row's "Edit". It takes the place of the quiet text, in
 * the same right-aligned slot, so nothing shifts and every row's right edge
 * lines up.
 */
export const ItemRow = ({
  icon,
  title,
  meta,
  trailing,
  to,
  go = 'Open',
  label,
}: {
  // A 15px icon, in a 16px box, so every row's title starts at one edge.
  icon?: ReactNode;
  title: string;
  // E.g. a machine name, in monospace after the title.
  meta?: string;
  // Quiet text or a badge on the right, e.g. "3 components".
  trailing?: ReactNode;
  // Where the row leads.
  to?: string;
  // What following the row does, shown on hover: "Open" for Build's items,
  // "Open in Edit" for pages.
  go?: 'Open' | 'Open in Edit';
  // The link's accessible name, when its text isn't enough, e.g. "Open Home
  // in Edit".
  label?: string;
}) => {
  const content = (
    <>
      {icon && (
        <span className={styles.itemRowIcon} aria-hidden="true">
          {icon}
        </span>
      )}
      <span className={styles.itemRowText}>
        <TruncatedText size="2">{title}</TruncatedText>
        {meta && (
          <Text
            size="1"
            color="gray"
            truncate
            className={clsx(styles.mono, styles.itemRowMeta)}
          >
            {meta}
          </Text>
        )}
      </span>
      {(trailing || to) && (
        <span className={styles.itemRowEnd}>
          {trailing && (
            <span className={styles.itemRowTrailing}>{trailing}</span>
          )}
          {to && (
            <Text
              size="1"
              color="gray"
              className={styles.itemRowGo}
              aria-hidden="true"
            >
              {go}
              <ChevronRightIcon />
            </Text>
          )}
        </span>
      )}
    </>
  );
  return to ? (
    <RouterLink
      to={to}
      aria-label={label}
      className={clsx(styles.itemRow, styles.itemRowLink)}
    >
      {content}
    </RouterLink>
  ) : (
    <div className={styles.itemRow}>{content}</div>
  );
};

/**
 * Three gray rows the height of ItemRow, while a card's rows load.
 */
export const ItemRowsSkeleton = () => (
  <ItemRows>
    {['70%', '55%', '62%'].map((width) => (
      <div key={width} className={styles.itemRow} aria-hidden="true">
        <Skeleton width="16px" height="16px" />
        <Skeleton width={width} height="12px" />
      </div>
    ))}
  </ItemRows>
);

/**
 * "Show 7 more pages", or "Show fewer" once shown: under a long list.
 */
export const ShowMoreButton = ({
  isExpanded,
  label,
  onToggle,
}: {
  isExpanded: boolean;
  // E.g. "Show 7 more pages".
  label: string;
  onToggle: () => void;
}) => (
  <Button
    size="1"
    variant="ghost"
    aria-expanded={isExpanded}
    onClick={onToggle}
    className={styles.showMore}
  >
    {isExpanded ? 'Show fewer' : label}
    {isExpanded ? <ChevronUpIcon /> : <ChevronDownIcon />}
  </Button>
);

/**
 * A fact in an item page's Details: a value line, at most one gray
 * description line ending with a period, and buttons under it.
 */
export const Fact = ({
  label,
  description,
  actions,
  children,
}: {
  label: string;
  description?: ReactNode;
  // E.g. "Set as default": size 1 soft buttons.
  actions?: ReactNode;
  children: ReactNode;
}) => (
  <DataList.Item>
    <DataList.Label>{label}</DataList.Label>
    <DataList.Value>
      <Flex direction="column" gap="1" align="start" width="100%" minWidth="0">
        <Text as="div" size="2" className={styles.factValue}>
          {children}
        </Text>
        {description && (
          <Text as="p" size="1" color="gray">
            {description}
          </Text>
        )}
        {actions && (
          <Flex gap="2" mt="1" wrap="wrap">
            {actions}
          </Flex>
        )}
      </Flex>
    </DataList.Value>
  </DataList.Item>
);

/**
 * The "Changes" fact: a Draft badge with who changed it and when, as the
 * section lists say it, or "Published".
 */
export const ChangesFact = ({ change }: { change: PendingChange | null }) => (
  <Fact label="Changes">
    {change ? <ChangeCell change={change} /> : 'Published'}
  </Fact>
);

// The value of choosing none in a select: Radix's Select can't hold "".
const NONE = '__none__';

/**
 * A fact that holds one of a few values, e.g. the folder or the page
 * template: a select in the Details card, opening below it.
 *
 * It offers the same choice as the item's "⋯" submenu (see BuildItemChoice):
 * "none", when it can be chosen, first and set apart. Without a choice, e.g.
 * for users who may not change it, it shows the value's name.
 */
export const ChoiceFact = ({
  label,
  choice,
  value,
  description,
}: {
  label: string;
  choice: BuildItemChoice | null;
  // The value's name, shown without a choice. Gray when it is none.
  value?: { label: string; isNone?: boolean };
  description?: ReactNode;
}) => (
  <Fact label={label} description={description}>
    {choice ? (
      <Select.Root
        size="2"
        value={choice.value ?? NONE}
        onValueChange={(next) => choice.onChange(next === NONE ? null : next)}
      >
        <Select.Trigger
          variant="surface"
          aria-label={label}
          style={{ width: '100%' }}
        />
        <Select.Content position="popper" sideOffset={4}>
          {choice.noneLabel && (
            <>
              <Select.Item value={NONE}>{choice.noneLabel}</Select.Item>
              {choice.options.length > 0 && <Select.Separator />}
            </>
          )}
          {choice.options.map((option) => (
            <Select.Item key={option.value} value={option.value}>
              {option.label}
            </Select.Item>
          ))}
        </Select.Content>
      </Select.Root>
    ) : (
      <Text color={value?.isNone ? 'gray' : undefined}>{value?.label}</Text>
    )}
  </Fact>
);

/**
 * The "Folder" fact: a select that moves the item to another folder of its
 * type, or out of its folder, as the "⋯" menu's Move to folder does.
 *
 * Users who may not change folders see the folder's name. Without a folder
 * of the item's type, there is no fact.
 */
export const FolderFact = ({ item }: { item: MovableItem }) => {
  const { foldersOf } = useMoveToFolder();
  const [move] = useMoveToFolderAction()(item);
  if (foldersOf(item.type).length === 0) {
    return null;
  }
  return (
    <ChoiceFact
      label="Folder"
      choice={move?.choice ?? null}
      value={{
        label: item.folder?.name || NO_FOLDER_LABEL,
        isNone: !item.folder,
      }}
    />
  );
};

/**
 * Copies a text, e.g. a machine name: navigator.clipboard where the page is
 * secure, a hidden text area otherwise, e.g. on a plain http site.
 */
const copyText = async (text: string): Promise<boolean> => {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    const copied = document.execCommand('copy');
    area.remove();
    return copied;
  }
};

/**
 * Copies the machine name, and says so in its tooltip for a moment.
 */
const CopyButton = ({ value }: { value: string }) => {
  const [isCopied, setIsCopied] = useState(false);
  useEffect(() => {
    if (!isCopied) {
      return;
    }
    const timer = window.setTimeout(() => setIsCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [isCopied]);
  return (
    <>
      <Tooltip content={isCopied ? 'Copied' : 'Copy machine name'}>
        <IconButton
          size="1"
          variant="ghost"
          color={isCopied ? 'green' : 'gray'}
          aria-label="Copy machine name"
          className={clsx(styles.copy, isCopied && styles.isCopied)}
          onClick={async () => setIsCopied(await copyText(value))}
        >
          {isCopied ? <CheckIcon /> : <CopyIcon />}
        </IconButton>
      </Tooltip>
      {/* Screen readers hear "Copied" too, not only those who see the
          tooltip. */}
      <VisuallyHidden aria-live="polite">
        {isCopied ? 'Copied' : ''}
      </VisuallyHidden>
    </>
  );
};

interface BuildItemPageProps {
  section: BuildSectionId;
  icon: ReactNode;
  name: string;
  machineName?: string;
  // Exceptional states only, in this order: Draft, Code only, Disabled,
  // Default. Size 1 soft badges.
  badges?: ReactNode;
  // E.g. "Edit code", with its icon.
  action?: ReactNode;
  // The actions of the "⋯" menu, without the page's own: no Overview, and
  // no Edit, which is the primary action.
  actions?: BuildItemAction[];
  isLoading?: boolean;
  // Set when the section's items couldn't be loaded.
  isError?: boolean;
  // Loads the section's items again, after an error.
  onRetry?: () => void;
  // Set when the item doesn't exist, e.g. it was deleted.
  isMissing?: boolean;
  // The left column: ItemCard elements.
  children: ReactNode;
  // The Details card's facts: Fact elements, in this order: Changes, the
  // state (Library, Status, Default), Shown in Edit, Folder, then the
  // reference facts.
  facts: ReactNode;
}

/**
 * The page's two columns: the cards, and Details.
 */
const Columns = ({
  children,
  details,
}: {
  children: ReactNode;
  details: ReactNode;
}) => (
  <div className={styles.itemColumns}>
    <div className={styles.itemMain}>{children}</div>
    <div className={styles.itemFacts}>{details}</div>
  </div>
);

/**
 * A card while the page loads: its header with a gray title, and gray rows.
 */
const ItemCardSkeleton = ({ titleWidth }: { titleWidth: string }) => (
  <div className={styles.card}>
    <div className={styles.cardHeader}>
      <Skeleton width={titleWidth} height="14px" />
    </div>
    <ItemRowsSkeleton />
  </div>
);

/**
 * The page while the section's items load: its header and cards in gray,
 * where they will be, as cards with headers and rows.
 */
const ItemPageSkeleton = () => (
  <Box role="status" aria-busy="true" aria-label="Loading">
    <header className={styles.itemHeader}>
      <Skeleton className={styles.itemIcon} />
      <Flex align="center" className={styles.itemTitle}>
        <Skeleton width="200px" height="24px" />
      </Flex>
      <Flex align="center" className={styles.itemMeta}>
        <Skeleton width="120px" height="14px" />
      </Flex>
    </header>
    <Columns details={<ItemCardSkeleton titleWidth="56px" />}>
      <ItemCardSkeleton titleWidth="110px" />
      <ItemCardSkeleton titleWidth="48px" />
    </Columns>
  </Box>
);

/**
 * A Build item's page, /build/<section>/<id>.
 *
 * While the section's items load, the page in gray. When they can't be
 * loaded, an error with "Try again". When the item isn't among them, e.g.
 * it was deleted or the URL is mistyped, "Couldn't find this <kind>" and a
 * way back to the section, laid out as NoSectionAccess.
 */
const BuildItemPage = ({
  section,
  icon,
  name,
  machineName,
  badges,
  action,
  actions = [],
  isLoading = false,
  isError = false,
  onRetry,
  isMissing = false,
  children,
  facts,
}: BuildItemPageProps) => {
  const { from } = useWorkspaceReturn();
  const buildSection = getBuildSection(section);

  let body: ReactNode;
  if (isLoading) {
    body = <ItemPageSkeleton />;
  } else if (isError) {
    body = <LoadError section={section} onRetry={onRetry} />;
  } else if (isMissing) {
    // As a section the user may not use: the section's title, then a card.
    body = (
      <>
        <BuildSectionHeader section={section} />
        <BuildEmptyState
          icon={buildSection?.icon ?? icon}
          title={`Couldn't find this ${ITEM_KINDS[section] ?? 'item'}`}
          description="It may have been deleted, or the link is wrong."
          action={
            buildSection && (
              <Button asChild size="2" variant="soft">
                <RouterLink to={getSectionListPath(buildSection.path, from)}>
                  <ArrowLeftIcon />
                  Back to {buildSection.label}
                </RouterLink>
              </Button>
            )
          }
        />
      </>
    );
  } else {
    body = (
      <>
        <header className={styles.itemHeader}>
          <span className={styles.itemIcon} aria-hidden="true">
            {icon}
          </span>
          <Flex align="center" gap="2" wrap="wrap" className={styles.itemTitle}>
            <Heading as="h1" size="5" weight="bold" className={styles.itemName}>
              {name}
            </Heading>
            {badges}
          </Flex>
          {machineName && (
            <Flex align="center" gap="1" className={styles.itemMeta}>
              <Text size="1" color="gray" className={styles.mono}>
                {machineName}
              </Text>
              <CopyButton value={machineName} />
            </Flex>
          )}
          <Flex gap="2" align="center" className={styles.itemActions}>
            <ItemActionsMenu trigger="header" label={name} actions={actions} />
            {action}
          </Flex>
        </header>
        <Columns
          details={
            <ItemCard title="Details">
              <DataList.Root
                orientation="vertical"
                size="2"
                className={styles.facts}
              >
                {facts}
              </DataList.Root>
            </ItemCard>
          }
        >
          {children}
        </Columns>
      </>
    );
  }

  return (
    <Box className={styles.page} data-testid={`canvas-build-item-${section}`}>
      <Box className={styles.content}>{body}</Box>
    </Box>
  );
};

/**
 * A size 1 soft badge for an item page's header, e.g. "Draft".
 */
export const HeaderBadge = ({
  color,
  children,
}: {
  // Gray for a fact, e.g. "Default", as the lists show it; amber for
  // "Draft".
  color: ComponentProps<typeof Badge>['color'];
  children: ReactNode;
}) => (
  <Badge size="1" variant="soft" color={color}>
    {children}
  </Badge>
);

export default BuildItemPage;
