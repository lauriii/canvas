import { useEffect } from 'react';
import { useErrorBoundary } from 'react-error-boundary';
import {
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
  Spinner,
  Text,
} from '@radix-ui/themes';

import useEditorNavigation from '@/hooks/useEditorNavigation';
import {
  useCreateContentMutation,
  useGetContentListQuery,
} from '@/services/content';
import { useGetPatternsQuery } from '@/services/patterns';
import { getCanvasSettings } from '@/utils/drupal-globals';

import type React from 'react';

const RECENT_PAGES_LIMIT = 5;
const PATTERNS_LIMIT = 6;

/**
 * The screen shown when no page is open in the editor.
 *
 * Offers the next steps the current user is allowed to take: create a page,
 * start a page from a pattern, or open a recently edited page. When the user
 * can do none of these, it says whom to ask.
 */
const Welcome: React.FC = () => {
  const { showBoundary } = useErrorBoundary();
  const { navigateToEditor } = useEditorNavigation();
  const canCreatePages =
    !!getCanvasSettings()?.contentEntityCreateOperations?.canvas_page
      ?.canvas_page;

  // The list is sorted by most recent revision first.
  const { data: pageList, isLoading: isPagesLoading } = useGetContentListQuery({
    entityType: 'canvas_page',
  });
  const { data: patterns } = useGetPatternsQuery(undefined, {
    skip: !canCreatePages,
  });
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

  const recentPages = (pageList?.items ?? []).slice(0, RECENT_PAGES_LIMIT);
  const patternList = Object.values(patterns ?? {}).slice(0, PATTERNS_LIMIT);
  const hasNothingToDo =
    !canCreatePages && !isPagesLoading && recentPages.length === 0;

  return (
    <Flex align="center" justify="center" width="100%" p="5">
      <Flex direction="column" gap="5" maxWidth="480px" width="100%">
        <Flex direction="column" gap="1">
          <Heading as="h2" size="5">
            Welcome to Canvas
          </Heading>
          <Text color="gray" size="2">
            Build pages by arranging components and patterns, then preview and
            publish your changes.
          </Text>
        </Flex>

        {canCreatePages && (
          <Button
            size="3"
            onClick={() => createContent({ entity_type: 'canvas_page' })}
            disabled={isLoading}
          >
            <Spinner loading={isLoading}>
              <PlusIcon />
            </Spinner>
            Create a blank page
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

        {hasNothingToDo && (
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
      </Flex>
    </Flex>
  );
};

export default Welcome;
