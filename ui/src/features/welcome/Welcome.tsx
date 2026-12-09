import { useEffect, useState } from 'react';
import { useErrorBoundary } from 'react-error-boundary';
import { Link as RouterLink, useNavigate } from 'react-router';
import {
  Cross2Icon,
  FileTextIcon,
  InfoCircledIcon,
  LayersIcon,
  PlusIcon,
} from '@radix-ui/react-icons';
import {
  Badge,
  Button,
  Callout,
  Flex,
  Heading,
  IconButton,
  Link,
  Spinner,
  Text,
} from '@radix-ui/themes';

import { usesOnlyComponents } from '@/components/list/PatternList';
import { resolveInEditMode } from '@/features/build/editModeKit';
import { useActiveFrontendComponentIds } from '@/hooks/useActiveFrontendComponentIds';
import useEditorNavigation from '@/hooks/useEditorNavigation';
import usePreviewAsEditor from '@/hooks/usePreviewAsEditor';
import { BUILD_HOME_PATH, canBuild } from '@/hooks/useWorkspaceMode';
import { useGetFoldersQuery } from '@/services/componentAndLayout';
import {
  useCreateContentMutation,
  useGetContentListQuery,
} from '@/services/content';
import { useGetPatternsQuery } from '@/services/patterns';
import { getCanvasSettings, getCurrentUserId } from '@/utils/drupal-globals';
import { getLayoutItem, setLayoutItem } from '@/utils/layoutStorage';

import type React from 'react';

const RECENT_PAGES_LIMIT = 5;
const PATTERNS_LIMIT = 6;

// Kept per user: localStorage outlives a logout, and the next user in the
// same browser must still see the link.
const setupLinkDismissedKey = (): string => {
  const uid = getCurrentUserId();
  return uid ? `Canvas.setupLinkDismissed.${uid}` : 'Canvas.setupLinkDismissed';
};

/**
 * A quiet link to the Build home, for builders, that they can dismiss.
 *
 * It asks for no choice: the Edit home works the same without it. Dismissing
 * it is remembered in this browser, if storage is available.
 */
const SetupLink: React.FC = () => {
  const [isDismissed, setIsDismissed] = useState(
    () => getLayoutItem(setupLinkDismissedKey()) === '1',
  );
  if (isDismissed) {
    return null;
  }
  return (
    <Flex align="center" gap="2" data-testid="canvas-welcome-setup-link">
      <Text size="1" color="gray">
        Setting up the site?{' '}
        <Link size="1" asChild>
          <RouterLink to={BUILD_HOME_PATH}>
            Templates, components, brand kit →
          </RouterLink>
        </Link>
      </Text>
      <IconButton
        size="1"
        variant="ghost"
        color="gray"
        aria-label="Dismiss"
        onClick={() => {
          setLayoutItem(setupLinkDismissedKey(), '1');
          setIsDismissed(true);
        }}
      >
        <Cross2Icon />
      </IconButton>
    </Flex>
  );
};

/**
 * The Edit home: the screen shown when no page is open in the editor.
 *
 * Offers the next steps the current user is allowed to take: create a page
 * (the first one, on a site without pages), start a page from a pattern, or
 * open a recently edited page. When the user can do none of these, it says
 * whom to ask.
 *
 * Builders also get a quiet, dismissible link to the Build home. Builders who
 * have nothing to do in Edit (e.g. those who may not create or edit pages) are
 * offered the Build home instead of whom to ask. Previewing Edit as an editor
 * shows neither.
 *
 * @see useHomePath()
 */
const Welcome: React.FC = () => {
  const { showBoundary } = useErrorBoundary();
  const navigate = useNavigate();
  const { navigateToEditor } = useEditorNavigation();
  const { isPreviewingAsEditor } = usePreviewAsEditor();
  const isBuilder = canBuild() && !isPreviewingAsEditor;
  const canCreatePages =
    !!getCanvasSettings()?.contentEntityCreateOperations?.canvas_page
      ?.canvas_page;

  // The list is sorted by most recent revision first.
  const {
    data: pageList,
    isLoading: isPagesLoading,
    error: pagesError,
  } = useGetContentListQuery({ entityType: 'canvas_page' });
  // A 403 means the user may not edit pages: that is no pages, not a failure.
  const isPagesError =
    !!pagesError && !('status' in pagesError && pagesError.status === 403);
  const { data: patterns } = useGetPatternsQuery(undefined, {
    skip: !canCreatePages,
  });
  // A pattern follows its folder in Edit, unless it has its own setting.
  const { data: folders, isLoading: isFoldersLoading } = useGetFoldersQuery(
    undefined,
    { skip: !canCreatePages },
  );
  // Null when no headless frontend restricts which components can render.
  const { componentIds: frontendComponentIds, isLoading: isFrontendsLoading } =
    useActiveFrontendComponentIds();
  const [createContent, { data: created, error: createError, isLoading }] =
    useCreateContentMutation();

  useEffect(() => {
    if (created) {
      navigateToEditor(created.entity_type, created.entity_id);
    }
  }, [created, navigateToEditor]);

  useEffect(() => {
    if (createError) {
      showBoundary(createError);
    }
  }, [createError, showBoundary]);

  // The listing includes pages that an access hook forbids editing; only
  // editable ones have an edit link.
  const recentPages = (pageList?.items ?? [])
    .filter((page) => page.links['edit-form'])
    .slice(0, RECENT_PAGES_LIMIT);
  // Same restrictions as Edit's Library: patterns hidden in Edit mode are
  // left out, and the active headless frontend can only render patterns built
  // from its own components.
  const patternList =
    isFrontendsLoading || isFoldersLoading
      ? []
      : Object.values(patterns ?? {})
          .filter(
            (pattern) =>
              !resolveInEditMode('pattern', pattern, folders).hidden &&
              (!frontendComponentIds ||
                usesOnlyComponents(
                  pattern.layoutModel.layout,
                  frontendComponentIds,
                )),
          )
          .slice(0, PATTERNS_LIMIT);
  const hasNothingToDo =
    !canCreatePages &&
    !isPagesLoading &&
    !isPagesError &&
    recentPages.length === 0;
  // The site has no pages at all, not only none the user may edit.
  const hasNoPages = !!pageList && pageList.items.length === 0;

  return (
    // The editor area does not scroll: scroll here, so short windows don't
    // clip the actions. Auto margins center the content when it fits.
    <Flex width="100%" height="100%" p="5" overflowY="auto">
      <Flex direction="column" gap="5" maxWidth="480px" width="100%" m="auto">
        <Flex direction="column" gap="1">
          <Heading as="h2" size="5">
            Pages
          </Heading>
          <Text color="gray" size="2">
            Create and update the pages on your site.
          </Text>
        </Flex>

        {canCreatePages && hasNoPages && (
          <Flex direction="column" gap="1">
            <Heading as="h3" size="2">
              No pages yet
            </Heading>
            <Text color="gray" size="2">
              Start with a blank page, or from a pattern.
            </Text>
          </Flex>
        )}

        {canCreatePages && (
          <Button
            size="3"
            onClick={() => createContent({ entity_type: 'canvas_page' })}
            disabled={isLoading}
          >
            <Spinner loading={isLoading}>
              <PlusIcon />
            </Spinner>
            {hasNoPages ? 'Create your first page' : 'Create a blank page'}
          </Button>
        )}

        {canCreatePages && patternList.length > 0 && (
          <Flex direction="column" gap="2" asChild>
            <section aria-labelledby="canvas-welcome-patterns">
              <Heading as="h3" size="2" id="canvas-welcome-patterns">
                Start from a pattern
              </Heading>
              <Flex gap="2" wrap="wrap">
                {patternList.map((pattern) => (
                  <Button
                    key={pattern.id}
                    variant="soft"
                    disabled={isLoading}
                    onClick={() =>
                      createContent({
                        entity_type: 'canvas_page',
                        pattern: pattern.id,
                      })
                    }
                  >
                    <LayersIcon />
                    {pattern.name}
                  </Button>
                ))}
              </Flex>
            </section>
          </Flex>
        )}

        {recentPages.length > 0 && (
          <Flex direction="column" gap="2" asChild>
            <section aria-labelledby="canvas-welcome-recent">
              <Heading as="h3" size="2" id="canvas-welcome-recent">
                Recent pages
              </Heading>
              <Flex direction="column" gap="1">
                {recentPages.map((page) => (
                  <Button
                    key={page.id}
                    variant="ghost"
                    color="gray"
                    highContrast
                    style={{ justifyContent: 'flex-start' }}
                    onClick={() => navigateToEditor('canvas_page', page.id)}
                  >
                    <FileTextIcon />
                    {page.autoSaveLabel || page.title}
                    {!page.status && (
                      <Badge color="gray" size="1">
                        Draft
                      </Badge>
                    )}
                  </Button>
                ))}
              </Flex>
            </section>
          </Flex>
        )}

        {isPagesError && (
          <Callout.Root color="red">
            <Callout.Icon>
              <InfoCircledIcon />
            </Callout.Icon>
            <Callout.Text>
              Your pages could not be loaded. Reload to try again.
            </Callout.Text>
          </Callout.Root>
        )}

        {hasNothingToDo && isBuilder && (
          <Flex direction="column" gap="3" align="start">
            <Callout.Root color="gray">
              <Callout.Icon>
                <InfoCircledIcon />
              </Callout.Icon>
              <Callout.Text>
                There are no pages for you to edit yet. You can set up the
                templates, components and brand kit that pages use.
              </Callout.Text>
            </Callout.Root>
            <Button onClick={() => navigate(BUILD_HOME_PATH)}>
              Set up the site
            </Button>
          </Flex>
        )}

        {hasNothingToDo && !isBuilder && (
          <Callout.Root color="gray">
            <Callout.Icon>
              <InfoCircledIcon />
            </Callout.Icon>
            <Callout.Text>
              There are no pages for you to edit yet, and you can't create
              pages. Ask your site administrator for the "Create Canvas Page"
              permission.
            </Callout.Text>
          </Callout.Root>
        )}

        {isBuilder && !hasNothingToDo && <SetupLink />}
      </Flex>
    </Flex>
  );
};

export default Welcome;
