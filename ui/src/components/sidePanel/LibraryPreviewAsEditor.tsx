import { useLocation, useNavigate } from 'react-router';
import { EyeOpenIcon } from '@radix-ui/react-icons';
import { Button, Flex, Text, Tooltip } from '@radix-ui/themes';

import { useAppDispatch } from '@/app/hooks';
import { resolveEditReturnPath } from '@/features/build/shell/workspaceReturn';
import { setActivePanel } from '@/features/ui/primaryPanelSlice';
import usePreviewAsEditor from '@/hooks/usePreviewAsEditor';
import useReturnTo from '@/hooks/useReturnTo';
import { canBuild } from '@/hooks/useWorkspaceMode';

import type React from 'react';

export const SEE_AS_EDITORS_TOOLTIP =
  'See the Library of the page as people who only edit pages see it.';

/**
 * Navigation state that says where "See as editors" was pressed.
 */
interface SeeAsEditorsState {
  canvasSeeAsEditorsFrom: string;
}

const getSeeAsEditorsFrom = (state: unknown): string | null =>
  state && typeof state === 'object'
    ? ((state as Partial<SeeAsEditorsState>).canvasSeeAsEditorsFrom ?? null)
    : null;

/**
 * Returns the "See as editors" action, or null where it is not offered.
 *
 * The action turns on "Preview as editor", opens the Library and returns to
 * the page, where the Library that is open is Edit's: exactly what editors can
 * add there. The Library then offers the way back to where it was pressed
 * (see ViewingAsEditorNotice).
 *
 * Null for users who can't reach Build, who can't preview Edit as an editor,
 * and while no page is known to return to: neither the Build location's
 * ?from= nor the stored page, as Build's "← <page>" crumb resolves it.
 *
 * @see usePreviewAsEditor()
 */
export const useSeeAsEditors = (): (() => void) | null => {
  const dispatch = useAppDispatch();
  const { setPreviewAsEditor } = usePreviewAsEditor();
  const { returnTo, returnToPageWithState } = useReturnTo();
  const { pathname, search } = useLocation();
  if (!canBuild() || !resolveEditReturnPath(search, returnTo)) {
    return null;
  }
  return () => {
    setPreviewAsEditor(true);
    dispatch(setActivePanel('library'));
    returnToPageWithState({
      canvasSeeAsEditorsFrom: `${pathname}${search}`,
    } satisfies SeeAsEditorsState);
  };
};

/**
 * "See as editors" in the header of Build's Add panel, while a template or
 * pattern is open. Build's Editors' library shows Edit's Add panel in a sheet
 * instead.
 *
 * @see useSeeAsEditors()
 * @see SeeAsEditorsSheet
 */
export const SeeAsEditorsButton: React.FC = () => {
  const seeAsEditors = useSeeAsEditors();
  if (!seeAsEditors) {
    return null;
  }
  return (
    <Tooltip content={SEE_AS_EDITORS_TOOLTIP}>
      <Button
        size="1"
        variant="ghost"
        color="gray"
        highContrast
        onClick={seeAsEditors}
      >
        <EyeOpenIcon aria-hidden="true" />
        See as editors
      </Button>
    </Tooltip>
  );
};

/**
 * Says that Edit's Library shows what editors get, with the way back.
 *
 * Shown at the top of Edit's Library after "See as editors", while previewing
 * Edit as an editor. "Back to Build" stops the preview and returns to where
 * "See as editors" was pressed, where the Library stays open to go on
 * choosing. Once that is no longer known, for example after selecting a
 * component on the page, or when the preview was started from the top bar,
 * the top bar's "Stop previewing" is the way out instead.
 *
 * @see SeeAsEditorsButton
 */
export const ViewingAsEditorNotice: React.FC = () => {
  const { isPreviewingAsEditor, setPreviewAsEditor } = usePreviewAsEditor();
  const navigate = useNavigate();
  const from = getSeeAsEditorsFrom(useLocation().state);
  if (!isPreviewingAsEditor || !from) {
    return null;
  }
  return (
    <Flex
      align="center"
      justify="between"
      gap="2"
      mb="3"
      px="2"
      py="1"
      data-testid="canvas-library-viewing-as-editor"
      style={{
        borderRadius: 'var(--radius-2)',
        backgroundColor: 'var(--gray-a3)',
      }}
    >
      <Text size="1" color="gray">
        What editors can add here
      </Text>
      <Button
        size="1"
        variant="ghost"
        color="gray"
        highContrast
        onClick={() => {
          setPreviewAsEditor(false);
          // The Library stays open there, to go on choosing.
          navigate(from);
        }}
      >
        Back to Build
      </Button>
    </Flex>
  );
};
