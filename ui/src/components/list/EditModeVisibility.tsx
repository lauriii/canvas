import { useId } from 'react';
import { EyeNoneIcon, EyeOpenIcon } from '@radix-ui/react-icons';
import {
  Box,
  Button,
  Flex,
  IconButton,
  Switch,
  Text,
  Tooltip,
  VisuallyHidden,
} from '@radix-ui/themes';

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
  toastInEditModeChange,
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
 * Shown in Edit's Library to users who choose the Edit-mode kit there (see
 * choosesEditModeKitInEdit()). Flipping an item back to what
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
 * A folder's "N of M in Edit" in Build's Editors' library, with a switch.
 *
 * The switch shows or hides the folder's items in Edit, except those with a
 * setting of their own, and items put in the folder later follow it. Each
 * change says so in a toast with Undo. A hidden folder with nothing Edit can
 * offer says that items added later follow it. The switch is only enabled for users
 * who may change folders.
 *
 * @see describeFolderInEditMode()
 */
export const FolderInEditSwitch: React.FC<{
  folder: Pick<FolderInList, 'id' | 'name' | 'hiddenInEditMode'>;
  items: EditModeKitItem[];
}> = ({ folder, items }) => {
  const countId = useId();
  const setFolderHiddenInEditMode = useSetFolderHiddenInEditMode();
  const inEditMode = describeFolderInEditMode(folder, items);
  const change = async () => {
    const previous = folder.hiddenInEditMode ?? null;
    if (await setFolderHiddenInEditMode(folder.id, inEditMode.next)) {
      toastInEditModeChange(
        folder.name,
        !inEditMode.hidden,
        () => void setFolderHiddenInEditMode(folder.id, previous),
      );
    }
  };
  return (
    <Flex align="center" gap="2">
      <Switch
        size="1"
        aria-label={`Show ${folder.name} folder in Edit`}
        aria-describedby={countId}
        checked={!inEditMode.hidden}
        disabled={!canChooseFolderInEditMode()}
        onCheckedChange={() => void change()}
      />
      <Text
        size="2"
        weight={inEditMode.total > 0 ? 'medium' : undefined}
        color={inEditMode.total > 0 ? undefined : 'gray'}
        id={countId}
        wrap="nowrap"
        data-testid="canvas-folder-in-edit-mode"
      >
        {inEditMode.total > 0
          ? `${inEditMode.shown} of ${inEditMode.total} in Edit`
          : inEditMode.hidden
            ? 'Hidden · items added later follow the folder'
            : 'Shown'}
      </Text>
    </Flex>
  );
};

/**
 * Returns a function that changes an item's own setting, and says so in a
 * toast with Undo, as Build does for every change to what editors can add.
 *
 * @param kind
 *   The kind of item.
 * @param item
 *   The item, as listed.
 * @param name
 *   The item's name, for the toast: "Search form hidden from editors".
 * @param inEditMode
 *   Whether Edit offers the item now, which the change turns around.
 */
const useChangeItemInEditMode = (
  kind: EditModeKitKind,
  item: EditModeKitItem,
  name: string,
  inEditMode: ItemInEditMode,
) => {
  const setHiddenInEditMode = useSetHiddenInEditMode();
  return async (hidden: boolean | null) => {
    const previous = item.hiddenInEditMode ?? null;
    // Flipping the switch and resetting to the folder both turn it around.
    if (await setHiddenInEditMode(kind, item.id, hidden)) {
      toastInEditModeChange(
        name,
        !inEditMode.hidden,
        () => void setHiddenInEditMode(kind, item.id, previous),
      );
    }
  };
};

/**
 * Whether Edit offers an item, as a switch, with where that comes from.
 *
 * Build's section lists, item pages and Editors' library show it: "Shown" or
 * "Hidden", then "from folder", "overrides folder", "by default" or "Only in
 * page templates". An item that overrides its folder (or, outside a folder,
 * its default) offers "Reset to folder" ("Reset to default"), which clears
 * its own setting. The switch flips the item's own setting, as the Library's
 * menu item does, and is disabled for users who may not manage that kind of
 * item and for items that are never offered in Edit. Each change says so in
 * a toast with Undo.
 *
 * @param props.name
 *   The item's name, for the switch's accessible name: "Show <name> in Edit".
 * @param props.detailed
 *   Whether to say it as an item page's fact: the value, then where it
 *   comes from and what editors get, in full sentences, e.g. "Set by the
 *   Forms folder. Editors don't see it in Add." or "By default, editors find
 *   it in Add.", then "Reset to folder" on its own line.
 */
export const ShownInEditSwitch: React.FC<{
  kind: EditModeKitKind;
  item: EditModeKitItem;
  name: string;
  detailed?: boolean;
}> = ({ kind, item, name, detailed = false }) => {
  const provenanceId = useId();
  const { data: folders } = useGetFoldersQuery();
  const inEditMode = describeItemInEditMode(kind, item, folders);
  const change = useChangeItemInEditMode(kind, item, name, inEditMode);
  const folder = getItemFolder(kind, item.id, folders);
  const { from } = resolveInEditMode(kind, item, folders);
  const mayChange = !inEditMode.never && canChooseEditModeKit(kind);
  const reset = inEditMode.overrides && mayChange && (
    <Button
      size="1"
      variant="ghost"
      style={{ flexShrink: 0 }}
      onClick={() => void change(null)}
      aria-label={`Reset ${name} to ${inEditMode.overrides}`}
    >
      Reset to {inEditMode.overrides}
    </Button>
  );
  const toggle = (
    <Text as="label" size="2">
      <Flex gap="2" align="center">
        <Switch
          size="1"
          aria-label={`Show ${name} in Edit`}
          aria-describedby={provenanceId}
          checked={!inEditMode.hidden}
          disabled={!mayChange}
          onCheckedChange={() => void change(inEditMode.next)}
        />
        {inEditMode.hidden ? 'Hidden' : 'Shown'}
      </Flex>
    </Text>
  );

  // On an item page: the value, one sentence on where it comes from and
  // what editors get, and "Reset to folder" on its own line.
  if (detailed) {
    const sees = inEditMode.hidden
      ? "editors don't see it in Add."
      : 'editors find it in Add.';
    let source: string;
    if (inEditMode.never) {
      source = `${NEVER_IN_EDIT_MODE}.`;
    } else if (inEditMode.overrides) {
      source = `Overrides ${inEditMode.overrides}.`;
    } else if (from === 'folder' && folder) {
      source = `Set by the ${folder.name} folder.`;
    } else {
      source = '';
    }
    let effect: string;
    if (inEditMode.never) {
      effect = '';
    } else if (source) {
      effect = ` ${sees[0].toUpperCase()}${sees.slice(1)}`;
    } else {
      effect = `By default, ${sees}`;
    }
    return (
      <Flex direction="column" align="start" gap="1" minWidth="0">
        {toggle}
        <Text as="p" size="1" color="gray" id={provenanceId}>
          {source}
          {effect}
        </Text>
        {reset && <Box mt="1">{reset}</Box>}
      </Flex>
    );
  }

  let provenance: string;
  if (inEditMode.never) {
    provenance = NEVER_IN_EDIT_MODE;
  } else if (inEditMode.overrides) {
    provenance = `overrides ${inEditMode.overrides}`;
  } else if (from === 'folder' && folder) {
    provenance = 'from folder';
  } else {
    provenance = 'by default';
  }
  // In a list, "by default" goes without saying: it is read, not shown.
  const isQuiet = provenance === 'by default';
  return (
    <Flex direction="row" align="center" gap="2" minWidth="0">
      {toggle}
      {/* In a list's cell, one line: where it comes from truncates. */}
      <Flex align="center" gap="1" wrap="nowrap" minWidth="0">
        {isQuiet ? (
          <VisuallyHidden id={provenanceId}>{provenance}</VisuallyHidden>
        ) : (
          <Text size="1" color="gray" id={provenanceId} truncate>
            {provenance}
          </Text>
        )}
        {reset && (
          <>
            <Text size="1" color="gray" aria-hidden="true">
              ·
            </Text>
            {reset}
          </>
        )}
      </Flex>
    </Flex>
  );
};
