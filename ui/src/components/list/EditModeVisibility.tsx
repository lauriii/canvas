import { useId } from 'react';
import { EyeNoneIcon, EyeOpenIcon } from '@radix-ui/react-icons';
import { Flex, IconButton, Switch, Text, Tooltip } from '@radix-ui/themes';

import UnifiedMenu from '@/components/UnifiedMenu';
import {
  canChooseEditModeKit,
  canChooseFolderInEditMode,
  describeFolderInEditMode,
  describeItemInEditMode,
  getItemFolder,
  HIDDEN_IN_EDIT_MODE,
  HIDE_IN_EDIT_MODE,
  NEVER_IN_EDIT_MODE,
  OVERRIDES_DEFAULT,
  OVERRIDES_FOLDER,
  resolveInEditMode,
  SHOW_IN_EDIT_MODE,
  useSetFolderHiddenInEditMode,
  useSetHiddenInEditMode,
} from '@/features/build/editModeKit';
import { useGetFoldersQuery } from '@/services/componentAndLayout';

import type React from 'react';
import type {
  EditModeKitItem,
  EditModeKitKind,
  ItemInEditMode,
} from '@/features/build/editModeKit';
import type { FolderInList } from '@/types/Component';

interface EditModeVisibilityProps {
  kind: EditModeKitKind;
  id: string;
  inEditMode: ItemInEditMode;
}

/**
 * A Library row menu item: "Hide in Edit mode" or "Show in Edit mode".
 *
 * Shown in Build's Library, and in Edit's to users who choose the Edit-mode
 * kit there (see choosesEditModeKitInEdit()). Flipping an item back to what
 * its folder gives it clears its own setting, so it follows its folder again.
 *
 * Renders nothing for users who may not manage that kind of item, and for
 * items that are never offered in Edit.
 *
 * @see ui/src/features/build/editModeKit.ts
 */
export const EditModeVisibilityMenuItem: React.FC<EditModeVisibilityProps> = ({
  kind,
  id,
  inEditMode,
}) => {
  const setHiddenInEditMode = useSetHiddenInEditMode();
  if (!canChooseEditModeKit(kind) || inEditMode.never) {
    return null;
  }
  return (
    <>
      <UnifiedMenu.Separator />
      <UnifiedMenu.Item
        onClick={(e: React.MouseEvent<HTMLDivElement>) => {
          e.stopPropagation();
          void setHiddenInEditMode(kind, id, inEditMode.next);
        }}
      >
        {inEditMode.hidden ? SHOW_IN_EDIT_MODE : HIDE_IN_EDIT_MODE}
      </UnifiedMenu.Item>
    </>
  );
};

/**
 * Marks a Library row whose item editors are not offered in Edit mode.
 *
 * A native title, because the row already has the preview tooltip.
 */
export const HiddenInEditModeIndicator: React.FC = () => (
  <span
    role="img"
    aria-label={HIDDEN_IN_EDIT_MODE}
    title={HIDDEN_IN_EDIT_MODE}
    data-testid="canvas-hidden-in-edit-mode"
    style={{ display: 'flex', color: 'var(--gray-10)' }}
  >
    <EyeNoneIcon aria-hidden="true" />
  </span>
);

/**
 * The end of a Library row where the Edit-mode kit is chosen.
 *
 * Says when the item's own setting overrides its folder (or, outside a folder,
 * its default), and marks it when Edit doesn't offer it. Items that are never
 * offered say "Only in page templates" instead, as nothing can show them.
 */
export const ItemInEditModeStatus: React.FC<{ inEditMode: ItemInEditMode }> = ({
  inEditMode,
}) => {
  const note = inEditMode.never
    ? NEVER_IN_EDIT_MODE
    : inEditMode.overrides === 'folder'
      ? OVERRIDES_FOLDER
      : inEditMode.overrides === 'default'
        ? OVERRIDES_DEFAULT
        : null;
  if (!inEditMode.hidden && !note) {
    return null;
  }
  return (
    <Flex align="center" gap="1" flexShrink="0">
      {note && (
        <Text
          size="1"
          color="gray"
          data-testid={
            inEditMode.never
              ? 'canvas-never-in-edit-mode'
              : 'canvas-overrides-in-edit-mode'
          }
          style={{ whiteSpace: 'nowrap' }}
        >
          {note}
        </Text>
      )}
      {inEditMode.hidden && !inEditMode.never && <HiddenInEditModeIndicator />}
    </Flex>
  );
};

/**
 * A Library folder row's "N of M in Edit", and its eye toggle.
 *
 * The count says how many of the folder's items Edit offers, out of those it
 * can offer: items that are only in page templates are not counted. The
 * toggle hides or shows the folder's items in Edit, except those with a
 * setting of their own, and is only there for users who may change folders.
 * Items put in the folder later follow it too.
 *
 * @see describeFolderInEditMode()
 */
export const FolderInEditModeToggle: React.FC<{
  folder: Pick<FolderInList, 'id' | 'name' | 'hiddenInEditMode'>;
  items: EditModeKitItem[];
}> = ({ folder, items }) => {
  const setFolderHiddenInEditMode = useSetFolderHiddenInEditMode();
  const inEditMode = describeFolderInEditMode(folder, items);
  const label = `${inEditMode.hidden ? 'Show' : 'Hide'} ${folder.name} folder in Edit`;
  return (
    <Flex align="center" gap="1" flexShrink="0">
      {/* With nothing Edit can offer there is nothing to count, but new items
          follow the folder. */}
      {inEditMode.total > 0 && (
        <Text
          size="1"
          color="gray"
          data-testid="canvas-folder-in-edit-mode"
          style={{ whiteSpace: 'nowrap' }}
        >
          {inEditMode.shown} of {inEditMode.total} in Edit
        </Text>
      )}
      {canChooseFolderInEditMode() && (
        <Tooltip content={label}>
          <IconButton
            size="1"
            variant="ghost"
            color="gray"
            aria-label={label}
            // The row is draggable: a press on the toggle must not start a
            // drag.
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              void setFolderHiddenInEditMode(folder.id, inEditMode.next);
            }}
          >
            {inEditMode.hidden ? <EyeNoneIcon /> : <EyeOpenIcon />}
          </IconButton>
        </Tooltip>
      )}
    </Flex>
  );
};

/**
 * Whether Edit offers an item, as a switch, with where that comes from.
 *
 * Build's section lists and item pages show it: "Shown" or "Hidden", then
 * "from folder", "overrides folder", "by default" or "Only in page
 * templates". The switch flips the item's own setting, as the Library's menu
 * item does, and is disabled for users who may not manage that kind of item
 * and for items that are never offered in Edit.
 *
 * @param props.name
 *   The item's name, for the switch's accessible name: "Show <name> in Edit".
 * @param props.detailed
 *   Whether to name the folder and say what editors get, as an item page
 *   does.
 */
export const ShownInEditSwitch: React.FC<{
  kind: EditModeKitKind;
  item: EditModeKitItem;
  name: string;
  detailed?: boolean;
}> = ({ kind, item, name, detailed = false }) => {
  const provenanceId = useId();
  const { data: folders } = useGetFoldersQuery();
  const setHiddenInEditMode = useSetHiddenInEditMode();
  const inEditMode = describeItemInEditMode(kind, item, folders);
  const folder = getItemFolder(kind, item.id, folders);
  const { from } = resolveInEditMode(kind, item, folders);
  let provenance: string;
  if (inEditMode.never) {
    provenance = NEVER_IN_EDIT_MODE;
  } else if (inEditMode.overrides) {
    provenance = `overrides ${inEditMode.overrides}`;
  } else if (from === 'folder' && folder) {
    provenance = detailed ? `from folder "${folder.name}"` : 'from folder';
  } else {
    provenance = 'by default';
  }
  return (
    <Flex
      direction={detailed ? 'column' : 'row'}
      align={detailed ? 'start' : 'center'}
      gap={detailed ? '1' : '2'}
    >
      <Text as="label" size="2">
        <Flex gap="2" align="center">
          <Switch
            size="1"
            aria-label={`Show ${name} in Edit`}
            aria-describedby={provenanceId}
            checked={!inEditMode.hidden}
            disabled={inEditMode.never || !canChooseEditModeKit(kind)}
            onCheckedChange={() =>
              void setHiddenInEditMode(kind, item.id, inEditMode.next)
            }
          />
          {inEditMode.hidden ? 'Hidden' : 'Shown'}
        </Flex>
      </Text>
      <Text size="1" color="gray" id={provenanceId}>
        {provenance}
        {detailed &&
          (inEditMode.hidden
            ? " · editors don't see it in Add"
            : ' · editors find it in Add')}
      </Text>
    </Flex>
  );
};
