import { useLocation, useNavigate } from 'react-router';
import { EyeOpenIcon } from '@radix-ui/react-icons';
import { Button, Flex, Text, Tooltip } from '@radix-ui/themes';

import usePreviewAsEditor from '@/hooks/usePreviewAsEditor';
import useReturnTo from '@/hooks/useReturnTo';
import { canBuild } from '@/hooks/useWorkspaceMode';

import type React from 'react';
import type { KeepPanelNavigationState } from '@/features/ui/primaryPanelSlice';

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
 * "See as editors" in Build's Library header.
 *
 * Turns on "Preview as editor" and returns to the page, where the Library
 * that stays open is Edit's: exactly what editors can add there. The
 * Library then offers the way back (see ViewingAsEditorNotice).
 *
 * Renders nothing for users who can't reach Build, who can't preview Edit as
 * an editor, and while no page is known to return to.
 *
 * @see usePreviewAsEditor()
 */
export const SeeAsEditorsButton: React.FC = () => {
  const { setPreviewAsEditor } = usePreviewAsEditor();
  const { returnTo, returnToPageWithState } = useReturnTo();
  const { pathname, search } = useLocation();
  if (!canBuild() || !returnTo) {
    return null;
  }
  return (
    <Tooltip content={SEE_AS_EDITORS_TOOLTIP}>
      <Button
        size="1"
        variant="ghost"
        color="gray"
        highContrast
        onClick={() => {
          setPreviewAsEditor(true);
          returnToPageWithState({
            canvasSeeAsEditorsFrom: `${pathname}${search}`,
          } satisfies SeeAsEditorsState);
        }}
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
          navigate(from, {
            state: {
              canvasKeepPanel: true,
            } satisfies KeepPanelNavigationState,
          });
        }}
      >
        Back to Build
      </Button>
    </Flex>
  );
};
