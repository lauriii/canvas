import { EyeOpenIcon } from '@radix-ui/react-icons';
import { Button, Card, Flex, Heading, Text } from '@radix-ui/themes';

import { useAppDispatch } from '@/app/hooks';
import { usesOnlyComponents } from '@/components/list/PatternList';
import { useSeeAsEditors } from '@/components/sidePanel/LibraryPreviewAsEditor';
import {
  canChooseEditModeKit,
  isNeverInEditMode,
  resolveInEditMode,
} from '@/features/build/editModeKit';
import { setActivePanel } from '@/features/ui/primaryPanelSlice';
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
} from '@/features/build/editModeKit';

const NOUNS: Record<EditModeKitKind, [singular: string, plural: string]> = {
  component: ['component', 'components'],
  pattern: ['pattern', 'patterns'],
};

/**
 * Says in one sentence or two what Edit's Add offers editors.
 *
 * For example "Editors can add 18 of 19 components and 1 pattern. Drupal
 * system blocks are hidden by default." Items that are never offered on a page,
 * such as page template components, are not counted. The second sentence is
 * only there while a block is hidden by its default.
 *
 * @param groups
 *   The items of each kind the user chooses, as the Library lists them.
 * @param folders
 *   The Library's folders, which items follow unless set themselves.
 */
export const summarizeEditorsAdd = (
  groups: Array<{ kind: EditModeKitKind; items: EditModeKitItem[] }>,
  folders: FolderData | undefined,
): string => {
  let isHiddenByDefault = false;
  const counts = groups.map(({ kind, items }) => {
    const offerable = items.filter((item) => !isNeverInEditMode(item));
    const resolved = offerable.map((item) =>
      resolveInEditMode(kind, item, folders),
    );
    isHiddenByDefault ||= resolved.some(
      (visibility) => visibility.hidden && visibility.from === 'default',
    );
    const total = offerable.length;
    const shown = resolved.filter((visibility) => !visibility.hidden).length;
    const [singular, plural] = NOUNS[kind];
    const noun = total === 1 ? singular : plural;
    if (total === 0) {
      return `no ${plural}`;
    }
    return shown === total
      ? `${total} ${noun}`
      : `${shown} of ${total} ${noun}`;
  });
  return [
    `Editors can add ${counts.join(' and ')}.`,
    isHiddenByDefault ? 'Drupal system blocks are hidden by default.' : '',
  ]
    .filter(Boolean)
    .join(' ');
};

/**
 * The Build home's "What editors see in Add" card.
 *
 * Sums up which components and patterns Edit's Add offers, resolved the way
 * the Library resolves them. "Choose in Library" opens Build's Library, where
 * they are chosen folder by folder. "See as editors" shows the result on the
 * page to return to, as in the Library's header.
 *
 * Renders nothing for users who choose neither components nor patterns.
 *
 * @see ui/src/features/build/editModeKit.ts
 * @see useSeeAsEditors()
 */
const EditorsAddCard: React.FC = () => {
  const dispatch = useAppDispatch();
  const seeAsEditors = useSeeAsEditors();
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

  if (!canChooseComponents && !canChoosePatterns) {
    return null;
  }

  // The same items the Library lists.
  const groups: Array<{ kind: EditModeKitKind; items: EditModeKitItem[] }> = [];
  if (canChooseComponents) {
    groups.push({
      kind: 'component',
      items: Object.values(
        filterLibraryComponents(
          components ?? {},
          visibility,
          frontendComponentIds,
        ),
      ),
    });
  }
  if (canChoosePatterns) {
    groups.push({
      kind: 'pattern',
      items: Object.values(patterns ?? {}).filter(
        (pattern) =>
          !externalComponentsOnly ||
          !frontendComponentIds ||
          usesOnlyComponents(pattern.layoutModel.layout, frontendComponentIds),
      ),
    });
  }
  const isLoading =
    isFoldersLoading ||
    (canChooseComponents && isComponentsLoading) ||
    (canChoosePatterns && isPatternsLoading);

  return (
    <Card size="2" asChild>
      <section aria-labelledby="canvas-build-editors-add">
        <Flex direction="column" gap="2" height="100%">
          <Flex align="center" gap="2">
            <EyeOpenIcon />
            <Heading as="h3" size="3" id="canvas-build-editors-add">
              What editors see in Add
            </Heading>
          </Flex>
          <Text size="2" color="gray" data-testid="canvas-editors-add-summary">
            {isLoading ? 'Loading…' : summarizeEditorsAdd(groups, folders)}
          </Text>
          <Flex gap="3" align="center" wrap="wrap" mt="auto">
            <Button
              variant="soft"
              onClick={() => dispatch(setActivePanel('library'))}
            >
              Choose in Library
            </Button>
            {seeAsEditors && (
              <Button variant="ghost" onClick={seeAsEditors}>
                See as editors
              </Button>
            )}
          </Flex>
        </Flex>
      </section>
    </Card>
  );
};

export default EditorsAddCard;
