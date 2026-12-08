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
  HIDDEN_IN_EDIT_MODE,
  HIDE_IN_EDIT_MODE,
  isOfferedInEditMode,
  SHOW_IN_EDIT_MODE,
  useSetHiddenInEditMode,
} from '@/features/build/editModeKit';
import { useActiveFrontendComponentIds } from '@/hooks/useActiveFrontendComponentIds';
import {
  filterLibraryComponents,
  useLibraryComponentVisibility,
} from '@/hooks/useLibraryComponentVisibility';
import { useGetComponentsQuery } from '@/services/componentAndLayout';
import { useGetPatternsQuery } from '@/services/patterns';

import type React from 'react';
import type { EditModeKitKind } from '@/features/build/editModeKit';

interface KitItem {
  id: string;
  name: string;
  hiddenInEditMode?: boolean;
  // Where a component comes from, e.g. "Blocks".
  source?: string;
}

interface KitGroup {
  kind: EditModeKitKind;
  // Lowercase: "component".
  singular: string;
  // Lowercase: "components".
  noun: string;
  heading: string;
  items: KitItem[];
  isLoading: boolean;
}

const byName = (a: KitItem, b: KitItem) => a.name.localeCompare(b.name);

/**
 * Says how many items of a group editors are offered, e.g. "18 of 20".
 */
const summarize = ({ singular, noun, items }: KitGroup): string => {
  const total = items.length;
  const offered = items.filter(isOfferedInEditMode).length;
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
  item: KitItem;
  // Another item has the same name: say where this one comes from.
  showSource: boolean;
}> = ({ kind, item, showSource }) => {
  const setHiddenInEditMode = useSetHiddenInEditMode();
  const offered = isOfferedInEditMode(item);
  const label =
    showSource && item.source ? `${item.name} (${item.source})` : item.name;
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
          aria-label={`${offered ? 'Hide' : 'Show'} ${label} in Edit mode`}
          onClick={() => void setHiddenInEditMode(kind, item.id, offered)}
        >
          {offered ? HIDE_IN_EDIT_MODE : SHOW_IN_EDIT_MODE}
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

  // The same items the Library lists.
  const groups = useMemo(() => {
    const result: KitGroup[] = [];
    if (canChooseComponents) {
      result.push({
        kind: 'component',
        singular: 'component',
        noun: 'components',
        heading: 'Components',
        items: Object.values(
          filterLibraryComponents(
            components ?? {},
            visibility,
            frontendComponentIds,
          ),
        ).sort(byName),
        isLoading: isComponentsLoading,
      });
    }
    if (canChoosePatterns) {
      result.push({
        kind: 'pattern',
        singular: 'pattern',
        noun: 'patterns',
        heading: 'Patterns',
        items: Object.values(patterns ?? {})
          .filter(
            (pattern) =>
              !externalComponentsOnly ||
              !frontendComponentIds ||
              usesOnlyComponents(
                pattern.layoutModel.layout,
                frontendComponentIds,
              ),
          )
          .sort(byName),
        isLoading: isPatternsLoading,
      });
    }
    return result;
  }, [
    canChooseComponents,
    canChoosePatterns,
    components,
    externalComponentsOnly,
    frontendComponentIds,
    isComponentsLoading,
    isPatternsLoading,
    patterns,
    visibility,
  ]);

  if (groups.length === 0) {
    return null;
  }

  const isLoading = groups.some((group) => group.isLoading);
  const hidden = groups.flatMap((group) =>
    group.items.filter((item) => !isOfferedInEditMode(item)),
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
              {hidden.map((item) => item.name).join(', ')}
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
                    const names = group.items.map((item) => item.name);
                    const isSharedName = (name: string) =>
                      names.indexOf(name) !== names.lastIndexOf(name);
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
                                  showSource={isSharedName(item.name)}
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
