import { useId, useMemo, useState } from 'react';
import { EyeNoneIcon, EyeOpenIcon } from '@radix-ui/react-icons';
import {
  Button,
  Card,
  Flex,
  Heading,
  ScrollArea,
  Text,
  TextField,
} from '@radix-ui/themes';

import { usesOnlyComponents } from '@/components/list/PatternList';
import {
  canChooseEditModeKit,
  describeItemInEditMode,
  HIDDEN_IN_EDIT_MODE,
  HIDE_IN_EDIT_MODE,
  isNeverInEditMode,
  SHOW_IN_EDIT_MODE,
  useSetHiddenInEditMode,
} from '@/features/build/editModeKit';
import { useActiveFrontendComponentIds } from '@/hooks/useActiveFrontendComponentIds';
import {
  filterLibraryComponents,
  useLibraryComponentVisibility,
} from '@/hooks/useLibraryComponentVisibility';
import {
  useGetComponentsQuery,
  useGetFoldersQuery,
} from '@/services/componentAndLayout';
import { useGetPatternsQuery } from '@/services/patterns';

import type React from 'react';
import type { FolderData } from '@/components/list/FolderList';
import type {
  EditModeKitItem,
  EditModeKitKind,
  ItemInEditMode,
} from '@/features/build/editModeKit';

interface KitItem extends EditModeKitItem {
  name: string;
  // Where a component comes from, e.g. "Blocks".
  source?: string;
}

interface LabeledKitItem extends KitItem {
  // The name, plus the source when another item shares the name.
  label: string;
  // Resolved with the item's folder and its source's default.
  inEditMode: ItemInEditMode;
}

interface KitGroup {
  kind: EditModeKitKind;
  // Lowercase: "component".
  singular: string;
  // Lowercase: "components".
  noun: string;
  heading: string;
  items: LabeledKitItem[];
  isLoading: boolean;
}

// How many hidden items the card names before it says "and N more".
const HIDDEN_NAMES_LIMIT = 5;

/**
 * Sorts items by name, and labels them so that each one can be told apart.
 *
 * An item that shares its name with another one of its group is labeled with
 * its source too, e.g. "Footer (Blocks)". Items that are never offered on a
 * page are left out: there is nothing to choose.
 */
const labelItems = (
  kind: EditModeKitKind,
  allItems: KitItem[],
  folders: FolderData | undefined,
): LabeledKitItem[] => {
  const items = allItems.filter((item) => !isNeverInEditMode(item));
  const counts = new Map<string, number>();
  items.forEach((item) =>
    counts.set(item.name, (counts.get(item.name) ?? 0) + 1),
  );
  return [...items]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((item) => ({
      ...item,
      label:
        (counts.get(item.name) ?? 0) > 1 && item.source
          ? `${item.name} (${item.source})`
          : item.name,
      inEditMode: describeItemInEditMode(kind, item, folders),
    }));
};

/**
 * Lists the first few labels, e.g. "Hero, Promo and 3 more".
 */
const listLabels = (labels: string[]): string =>
  labels.length > HIDDEN_NAMES_LIMIT
    ? `${labels.slice(0, HIDDEN_NAMES_LIMIT).join(', ')} and ${labels.length - HIDDEN_NAMES_LIMIT} more`
    : labels.join(', ');

/**
 * Says how many items of a group editors are offered, e.g. "18 of 20".
 */
const summarize = ({ singular, noun, items }: KitGroup): string => {
  const total = items.length;
  const offered = items.filter((item) => !item.inEditMode.hidden).length;
  if (total === 0) {
    return `no ${noun}`;
  }
  if (offered === total) {
    return total === 1 ? `the only ${singular}` : `all ${total} ${noun}`;
  }
  return `${offered} of ${total} ${total === 1 ? singular : noun}`;
};

/**
 * One item of the list: its name, and a button that hides or shows it.
 */
const KitRow: React.FC<{
  kind: EditModeKitKind;
  item: LabeledKitItem;
}> = ({ kind, item }) => {
  const setHiddenInEditMode = useSetHiddenInEditMode();
  const offered = !item.inEditMode.hidden;
  const { label } = item;
  const action = offered ? HIDE_IN_EDIT_MODE : SHOW_IN_EDIT_MODE;
  return (
    <Flex
      asChild
      align="center"
      justify="between"
      gap="2"
      py="1"
      data-testid="canvas-edit-mode-kit-item"
    >
      <li>
        <Flex align="center" gap="2" minWidth="0">
          {offered ? (
            <EyeOpenIcon aria-hidden="true" />
          ) : (
            <EyeNoneIcon aria-hidden="true" color="var(--gray-10)" />
          )}
          <Text size="2" truncate color={offered ? undefined : 'gray'}>
            {label}
          </Text>
          {!offered && (
            <Text size="1" color="gray">
              Hidden
            </Text>
          )}
        </Flex>
        <Button
          size="1"
          variant="ghost"
          // Starts with the visible text, so voice control can match it.
          aria-label={`${action}: ${label}`}
          // Flipping an item back to what its folder gives it clears its own
          // setting.
          onClick={() =>
            void setHiddenInEditMode(kind, item.id, item.inEditMode.next)
          }
        >
          {action}
        </Button>
      </li>
    </Flex>
  );
};

/**
 * The Build home's "What editors can add" card: the Edit-mode kit.
 *
 * Summarizes which components and patterns Edit's Library offers, and lets
 * users who manage them hide or show each one. Hidden items stay in Build's
 * Library, which can also hide or show them.
 *
 * @see ui/src/features/build/editModeKit.ts
 */
const EditModeKitCard: React.FC = () => {
  const listId = useId();
  const [isChoosing, setIsChoosing] = useState(false);
  const [search, setSearch] = useState('');
  const canChooseComponents = canChooseEditModeKit('component');
  const canChoosePatterns = canChooseEditModeKit('pattern');
  const { visibility, externalComponentsOnly } =
    useLibraryComponentVisibility();
  const { componentIds: frontendComponentIds } =
    useActiveFrontendComponentIds();
  const { data: components, isLoading: isComponentsLoading } =
    useGetComponentsQuery(undefined, { skip: !canChooseComponents });
  const { data: patterns, isLoading: isPatternsLoading } = useGetPatternsQuery(
    undefined,
    { skip: !canChoosePatterns },
  );
  const { data: folders, isLoading: isFoldersLoading } = useGetFoldersQuery();

  // The same items the Library lists.
  const groups = useMemo(() => {
    const result: KitGroup[] = [];
    if (canChooseComponents) {
      result.push({
        kind: 'component',
        singular: 'component',
        noun: 'components',
        heading: 'Components',
        items: labelItems(
          'component',
          Object.values(
            filterLibraryComponents(
              components ?? {},
              visibility,
              frontendComponentIds,
            ),
          ),
          folders,
        ),
        isLoading: isComponentsLoading || isFoldersLoading,
      });
    }
    if (canChoosePatterns) {
      result.push({
        kind: 'pattern',
        singular: 'pattern',
        noun: 'patterns',
        heading: 'Patterns',
        items: labelItems(
          'pattern',
          Object.values(patterns ?? {}).filter(
            (pattern) =>
              !externalComponentsOnly ||
              !frontendComponentIds ||
              usesOnlyComponents(
                pattern.layoutModel.layout,
                frontendComponentIds,
              ),
          ),
          folders,
        ),
        isLoading: isPatternsLoading || isFoldersLoading,
      });
    }
    return result;
  }, [
    canChooseComponents,
    canChoosePatterns,
    components,
    externalComponentsOnly,
    folders,
    frontendComponentIds,
    isComponentsLoading,
    isFoldersLoading,
    isPatternsLoading,
    patterns,
    visibility,
  ]);

  if (groups.length === 0) {
    return null;
  }

  const isLoading = groups.some((group) => group.isLoading);
  const hidden = groups.flatMap((group) =>
    group.items.filter((item) => item.inEditMode.hidden),
  );
  const term = search.trim().toLowerCase();

  return (
    <Card size="2" asChild>
      <section aria-labelledby={`${listId}-heading`}>
        <Flex direction="column" gap="2">
          <Flex align="center" gap="2">
            <EyeOpenIcon />
            <Heading as="h3" size="3" id={`${listId}-heading`}>
              What editors can add
            </Heading>
          </Flex>
          <Text size="2" color="gray">
            Edit mode offers these in Add and in &ldquo;Start from a
            pattern&rdquo;, for everyone. Hidden items stay in Build&rsquo;s
            Library, and pages that use them keep them.
          </Text>
          <Text size="2" data-testid="canvas-edit-mode-kit-summary">
            {isLoading
              ? 'Loading…'
              : `Editors can add: ${groups.map(summarize).join(', ')}.`}
          </Text>
          {!isLoading && hidden.length > 0 && (
            <Text size="2" color="gray">
              {HIDDEN_IN_EDIT_MODE}:{' '}
              {listLabels(hidden.map((item) => item.label))}
            </Text>
          )}
          <Button
            variant="soft"
            onClick={() => setIsChoosing(!isChoosing)}
            aria-expanded={isChoosing}
            aria-controls={`${listId}-list`}
            disabled={isLoading}
            style={{ alignSelf: 'flex-start' }}
          >
            {isChoosing ? 'Done choosing' : 'Choose what editors can add'}
          </Button>
          {isChoosing && (
            <Flex direction="column" gap="3" id={`${listId}-list`}>
              <TextField.Root
                size="2"
                placeholder="Search"
                aria-label="Search components and patterns"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <ScrollArea
                type="auto"
                scrollbars="vertical"
                style={{ maxHeight: 320 }}
              >
                <Flex direction="column" gap="3" pr="3">
                  {groups.map((group) => {
                    const items = group.items.filter((item) =>
                      item.name.toLowerCase().includes(term),
                    );
                    return (
                      <Flex key={group.kind} direction="column" gap="1" asChild>
                        <section aria-label={group.heading}>
                          <Heading as="h4" size="2">
                            {group.heading}
                          </Heading>
                          {items.length > 0 ? (
                            <ul
                              style={{
                                listStyle: 'none',
                                margin: 0,
                                padding: 0,
                              }}
                            >
                              {items.map((item) => (
                                <KitRow
                                  key={item.id}
                                  kind={group.kind}
                                  item={item}
                                />
                              ))}
                            </ul>
                          ) : (
                            <Text size="2" color="gray">
                              {term
                                ? `No ${group.noun} match.`
                                : `No ${group.noun} yet.`}
                            </Text>
                          )}
                        </section>
                      </Flex>
                    );
                  })}
                </Flex>
              </ScrollArea>
            </Flex>
          )}
        </Flex>
      </section>
    </Card>
  );
};

export default EditModeKitCard;
