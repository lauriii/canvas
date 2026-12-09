import { Link as RouterLink } from 'react-router';
import { ExclamationTriangleIcon } from '@radix-ui/react-icons';
import {
  Badge,
  Box,
  Button,
  Callout,
  Flex,
  Heading,
  Link,
  Spinner,
  Text,
} from '@radix-ui/themes';

import {
  describeChange,
  getSectionListPath,
} from '@/features/build/BuildSectionPage';
import ItemActionsMenu from '@/features/build/ItemActionsMenu';
import { getBuildSection } from '@/features/build/shell/buildSections';
import { useWorkspaceReturn } from '@/features/build/shell/workspaceReturn';
import { useGetAllPendingChangesQuery } from '@/services/pendingChangesApi';

import type { ReactNode } from 'react';
import type { BuildItemAction } from '@/features/build/itemActions';
import type { BuildSectionId } from '@/features/build/shell/buildSections';
import type { PendingChange } from '@/services/pendingChangesApi';

import styles from './BuildSection.module.css';

/**
 * Build's item pages: what an item is, where it is used, and whether editors
 * can see it, on one page.
 *
 * A header (icon, name, machine name, badges, "⋯" and the primary action,
 * e.g. "Edit code"), then two columns: the item's own sections on the left
 * ("Where it's used" first), a facts list on the right. There is no preview:
 * the editor shows the item live.
 *
 * @see features/build/sections/components.tsx
 */

/**
 * A titled card on an item page, e.g. "Where it's used" or "Props".
 */
export const ItemCard = ({
  title,
  aside,
  children,
  flush = false,
  testId,
}: {
  title: string;
  // Shown on the right of the title, e.g. "11 pages · 1 pattern".
  aside?: ReactNode;
  children?: ReactNode;
  // Whether the content fills the card, e.g. a table.
  flush?: boolean;
  testId?: string;
}) => (
  <section className={styles.card} aria-label={title} data-testid={testId}>
    <div className={styles.cardHeader}>
      <Heading as="h2" size="2">
        {title}
      </Heading>
      {aside && (
        <Text size="2" color="gray">
          {aside}
        </Text>
      )}
    </div>
    {children &&
      (flush ? children : <div className={styles.cardBody}>{children}</div>)}
  </section>
);

/**
 * A fact in an item page's facts list.
 */
export const Fact = ({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) => (
  <div>
    <dt>{label}</dt>
    <dd>{children}</dd>
  </div>
);

/**
 * The "Status" fact: "Draft · You · 4m ago", and where to publish it, or
 * "Published".
 */
export const StatusFact = ({ change }: { change: PendingChange | null }) => {
  const { data: changes } = useGetAllPendingChangesQuery();
  const changeCount = Object.keys(changes ?? {}).length;
  return (
    <Fact label="Status">
      {change ? (
        <Flex direction="column" gap="1">
          <Flex gap="2" align="center">
            <Badge color="amber">Draft</Badge>
            <Text size="2">{describeChange(change)}</Text>
          </Flex>
          <Text size="1" color="gray">
            Publish with &quot;Review {changeCount}{' '}
            {changeCount === 1 ? 'change' : 'changes'}&quot; in the top bar.
          </Text>
        </Flex>
      ) : (
        'Published'
      )}
    </Fact>
  );
};

/**
 * "Enabled" or "Disabled", as a badge: whether a template can be used.
 */
export const StatusBadge = ({ enabled }: { enabled: boolean }) =>
  enabled ? (
    <Badge color="green" size="1">
      Enabled
    </Badge>
  ) : (
    <Badge color="gray" size="1">
      Disabled
    </Badge>
  );

interface BuildItemPageProps {
  section: BuildSectionId;
  icon: ReactNode;
  name: string;
  machineName?: string;
  // E.g. "In Library", "Draft".
  badges?: ReactNode;
  // E.g. "Edit code".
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
  // The left column.
  children: ReactNode;
  // The facts list on the right: Fact elements.
  facts: ReactNode;
}

/**
 * A Build item's page, /build/<section>/<id>.
 *
 * While the section's items load, a spinner. When they can't be loaded, an
 * error with "Try again". When the item isn't among them, a link back to the
 * section.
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
    body = (
      <Flex justify="center" py="8">
        <Spinner />
      </Flex>
    );
  } else if (isError) {
    body = (
      <Callout.Root color="red" variant="surface" size="1">
        <Callout.Icon>
          <ExclamationTriangleIcon />
        </Callout.Icon>
        <Flex align="center" justify="between" gap="4">
          <Callout.Text>
            {`Couldn't load ${buildSection?.label.toLowerCase() ?? 'it'}.`}
          </Callout.Text>
          {onRetry && (
            <Button size="1" variant="soft" color="red" onClick={onRetry}>
              Try again
            </Button>
          )}
        </Flex>
      </Callout.Root>
    );
  } else if (isMissing) {
    body = (
      <Text as="p" size="2" color="gray">
        It no longer exists.{' '}
        {buildSection && (
          <Link asChild size="2">
            <RouterLink to={getSectionListPath(buildSection.path, from)}>
              Back to {buildSection.label}
            </RouterLink>
          </Link>
        )}
      </Text>
    );
  } else {
    body = (
      <>
        <Flex
          justify="between"
          align="start"
          gap="4"
          className={styles.itemHeader}
        >
          <Box minWidth="0">
            <Flex align="center" gap="2" wrap="wrap">
              <span className={styles.itemIcon}>{icon}</span>
              <Heading as="h1" className={styles.itemName}>
                {name}
              </Heading>
              {badges}
            </Flex>
            {machineName && (
              <Text as="p" size="2" color="gray" mt="1" className={styles.mono}>
                {machineName}
              </Text>
            )}
          </Box>
          <Flex gap="2" flexShrink="0">
            <ItemActionsMenu trigger="header" label={name} actions={actions} />
            {action}
          </Flex>
        </Flex>
        <div className={styles.itemColumns}>
          <div className={styles.itemMain}>{children}</div>
          <aside className={styles.itemFacts}>
            <ItemCard title="Details">
              <dl className={styles.facts}>{facts}</dl>
            </ItemCard>
          </aside>
        </div>
      </>
    );
  }

  return (
    <Box className={styles.page} data-testid={`canvas-build-item-${section}`}>
      <Box className={styles.content}>{body}</Box>
    </Box>
  );
};

export default BuildItemPage;
