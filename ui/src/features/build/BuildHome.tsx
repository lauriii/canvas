import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import BrandKitIcon from '@assets/icons/brand-kit.svg?react';
import HeadlessIcon from '@assets/icons/headless.svg?react';
import TemplateIcon from '@assets/icons/template.svg?react';
import {
  ArrowRightIcon,
  CodeIcon,
  InfoCircledIcon,
  SectionIcon,
} from '@radix-ui/react-icons';
import {
  Button,
  Callout,
  Card,
  Flex,
  Grid,
  Heading,
  Text,
} from '@radix-ui/themes';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import {
  brandKitLocation,
  useBrandKitPreviewPage,
} from '@/features/brandKit/useBrandKitTask';
import EditorsAddCard from '@/features/build/EditorsAddCard';
import { setActivePanel, setLibraryTab } from '@/features/ui/primaryPanelSlice';
import {
  forgetPath,
  selectLastBuildPart,
  selectReturnTo,
} from '@/features/ui/uiSlice';
import { useCanvasHeadlessSettings } from '@/hooks/useCanvasHeadlessSettings';
import useEditorNavigation from '@/hooks/useEditorNavigation';
import { getBundleName } from '@/hooks/useTemplateCaption';
import {
  BUILD_HOME_PATH,
  canBuild,
  getPageExtension,
  isBrandKitTask,
} from '@/hooks/useWorkspaceMode';
import {
  useGetCodeComponentsQuery,
  useGetContentTemplatesQuery,
} from '@/services/componentAndLayout';
import {
  PAGE_VARIANT_ENTITY_TYPE,
  useGetPageVariantsQuery,
} from '@/services/pageVariants';
import { useGetPatternsQuery } from '@/services/patterns';
import { getCanvasSettings } from '@/utils/drupal-globals';
import { hasPermission } from '@/utils/permissions';

import type React from 'react';
import type { ReactNode } from 'react';

// The code components of the page shown before "+N more".
const CODE_COMPONENT_LINKS_LIMIT = 3;

interface PartLink {
  key: string;
  icon: ReactNode;
  label: string;
  to: string;
}

interface BuildCard {
  key: string;
  icon: ReactNode;
  title: string;
  description: string;
  action: string;
  onClick: () => void;
  disabled?: boolean;
}

/**
 * Returns whether the part that "Continue" leads to still exists.
 *
 * The part may have been deleted elsewhere: by someone else, or in another
 * tab. It is looked up in the lists that the Build tools load, which RTK Query
 * caches. Null while that is not known, e.g. while a list loads or when it
 * fails to load.
 *
 * The brand kit always exists. "Continue" opens it the way the Brand kit card
 * does, not over the page it was last open over, which may be gone.
 *
 * @param path
 *   The location "Continue" leads to, or null.
 */
export const useContinuePartExists = (path: string | null): boolean | null => {
  const [pathname = '', search = ''] = (path ?? '').split('?');
  const [, root, first, second, third] = pathname.split('/');
  const codeComponentId =
    root === 'code-editor' && first === 'component' ? second : '';
  const patternId = root === 'pattern' ? first : '';
  const pageVariantId =
    root === 'editor' && first === PAGE_VARIANT_ENTITY_TYPE ? second : '';
  const isTemplate = root === 'template';

  const { data: codeComponents } = useGetCodeComponentsQuery(undefined, {
    skip: !codeComponentId,
  });
  const { data: patterns } = useGetPatternsQuery(undefined, {
    skip: !patternId,
  });
  const { data: pageVariants } = useGetPageVariantsQuery(undefined, {
    skip: !pageVariantId,
  });
  const { data: templatesData } = useGetContentTemplatesQuery(undefined, {
    skip: !isTemplate,
  });

  if (!path) {
    return null;
  }
  if (isBrandKitTask(search)) {
    return true;
  }
  if (codeComponentId) {
    return codeComponents ? codeComponentId in codeComponents : null;
  }
  if (patternId) {
    return patterns ? patternId in patterns : null;
  }
  if (pageVariantId) {
    return pageVariants ? pageVariantId in pageVariants : null;
  }
  if (isTemplate) {
    return templatesData
      ? !!templatesData[first]?.bundles?.[second]?.viewModes?.[third]
      : null;
  }
  if (root === 'app') {
    return !!getPageExtension(pathname);
  }
  return true;
};

/**
 * Shown on the Build home to users who may not build.
 */
const NotABuilder = () => {
  const navigate = useNavigate();
  return (
    <Flex width="100%" height="100%" p="5" overflowY="auto">
      <Flex direction="column" gap="3" maxWidth="480px" width="100%" m="auto">
        <Callout.Root color="gray">
          <Callout.Icon>
            <InfoCircledIcon />
          </Callout.Icon>
          <Callout.Text>
            Build is for people who set up templates and components.
          </Callout.Text>
        </Callout.Root>
        <Button onClick={() => navigate('/editor')}>Go to pages</Button>
      </Flex>
    </Flex>
  );
};

/**
 * The Build home: where the Build segment of the mode switch leads.
 *
 * It leads with the shortest ways back to work: "Continue" (the part last
 * opened in Build) and "From <page>" (the shared parts the page to return to
 * uses). Below are cards that open each Build tool the user may use, and
 * "What editors see in Add": a summary of the components and patterns Edit
 * offers, with the ways to choose and check them.
 */
const BuildHome: React.FC = () => {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const { urlForEditor, urlForTemplateEditor, urlForCodeEditor } =
    useEditorNavigation();
  const returnTo = useAppSelector(selectReturnTo);
  const lastBuildPart = useAppSelector(selectLastBuildPart);
  const { previewPage: brandKitPreviewPage, isLoading: isPreviewPageLoading } =
    useBrandKitPreviewPage();
  const continuePartExists = useContinuePartExists(lastBuildPart?.path ?? null);
  const [showAllCodeComponents, setShowAllCodeComponents] = useState(false);
  const headlessSettings = useCanvasHeadlessSettings();
  // With a headless frontend, code components are not edited in Canvas.
  const canEditCode =
    hasPermission('codeComponents') &&
    (headlessSettings?.frontends.length ?? 0) === 0;
  const canEditTemplates = hasPermission('contentTemplates');
  const canEditPageTemplates = hasPermission('pageVariants');

  const parts = returnTo?.parts;
  const { data: codeComponents } = useGetCodeComponentsQuery(undefined, {
    skip: !canEditCode || !parts?.codeComponents.length,
  });
  const { data: pageVariants } = useGetPageVariantsQuery(undefined, {
    skip: !canEditPageTemplates || !parts?.pageVariant,
  });
  const { data: templatesData } = useGetContentTemplatesQuery(undefined, {
    skip: !canEditTemplates || !parts?.contentTemplate,
  });

  // Forget a part that was deleted, so "Continue" never leads to an error.
  useEffect(() => {
    if (lastBuildPart && continuePartExists === false) {
      dispatch(forgetPath(lastBuildPart.path.split('?')[0]));
    }
  }, [dispatch, lastBuildPart, continuePartExists]);

  if (!canBuild()) {
    return <NotABuilder />;
  }

  // The shared parts of the page to return to.
  const partLinks: PartLink[] = [];
  if (returnTo && parts?.contentTemplate && canEditTemplates) {
    const { entityType, bundle, viewMode } = parts.contentTemplate;
    partLinks.push({
      key: 'template',
      icon: <TemplateIcon />,
      label: `${getBundleName(templatesData, entityType, bundle)} template`,
      // Preview the template with the page itself.
      to: urlForTemplateEditor({
        entityType,
        bundle,
        viewMode,
        suggestedPreviewEntityId: returnTo.path.split('/')[3],
      }),
    });
  }
  if (parts?.pageVariant && canEditPageTemplates) {
    partLinks.push({
      key: 'page-template',
      icon: <TemplateIcon />,
      label: pageVariants?.[parts.pageVariant]?.label || 'Page template',
      to: urlForEditor(PAGE_VARIANT_ENTITY_TYPE, parts.pageVariant),
    });
  }
  // A page may use many code components: show the first few, so the cards
  // below stay in view.
  const pageCodeComponents = canEditCode ? (parts?.codeComponents ?? []) : [];
  const hiddenCodeComponentCount = showAllCodeComponents
    ? 0
    : Math.max(0, pageCodeComponents.length - CODE_COMPONENT_LINKS_LIMIT);
  pageCodeComponents
    .slice(0, pageCodeComponents.length - hiddenCodeComponentCount)
    .forEach((machineName) => {
      partLinks.push({
        key: `code-${machineName}`,
        icon: <CodeIcon />,
        label: codeComponents?.[machineName]?.name || machineName,
        to: urlForCodeEditor(machineName),
      });
    });

  const openBrandKit = () =>
    navigate(brandKitLocation(BUILD_HOME_PATH, '', brandKitPreviewPage));
  const isContinueBrandKit =
    !!lastBuildPart && isBrandKitTask(lastBuildPart.path.split('?')[1] ?? '');

  const cards: BuildCard[] = [];
  if (canEditCode) {
    cards.push({
      key: 'components',
      icon: <CodeIcon />,
      title: 'Components',
      description: 'Write the code components that pages are built from.',
      action: 'Open components',
      onClick: () => dispatch(setActivePanel('code')),
    });
  }
  if (canEditTemplates || canEditPageTemplates) {
    cards.push({
      key: 'templates',
      icon: <TemplateIcon />,
      title: 'Templates',
      description:
        'Lay out content types, and the header, footer and sidebars around pages.',
      action: 'Open templates',
      onClick: () => dispatch(setActivePanel('templates')),
    });
  }
  if (hasPermission('patterns')) {
    cards.push({
      key: 'patterns',
      icon: <SectionIcon />,
      title: 'Patterns',
      description: 'Groups of components that people add to pages.',
      action: 'Open patterns',
      onClick: () => {
        // Opening the Library forgets its tab, so choose it afterwards.
        dispatch(setActivePanel('library'));
        dispatch(setLibraryTab('patterns'));
      },
    });
  }
  if (hasPermission('brandKit')) {
    cards.push({
      key: 'brand-kit',
      icon: <BrandKitIcon />,
      title: 'Brand kit',
      description: 'Colors and fonts used across the site.',
      action: 'Open brand kit',
      onClick: openBrandKit,
      // Wait for the page to preview the brand kit on.
      disabled: isPreviewPageLoading,
    });
  }
  if (getCanvasSettings()?.canAdministerHeadlessFrontends) {
    cards.push({
      key: 'headless',
      icon: <HeadlessIcon />,
      title: 'Headless',
      description: 'Connect frontends that render the site outside Drupal.',
      action: 'Open headless frontends',
      onClick: () => navigate('/headless'),
    });
  }

  return (
    // The editor area does not scroll: scroll here, so short windows don't
    // clip the cards.
    <Flex width="100%" height="100%" p="5" overflowY="auto">
      <Flex
        direction="column"
        gap="5"
        maxWidth="720px"
        width="100%"
        mx="auto"
        my="auto"
        data-testid="canvas-build-home"
      >
        <Flex direction="column" gap="1">
          <Heading as="h2" size="5">
            Build your site
          </Heading>
          <Text color="gray" size="2">
            Change templates, code components, patterns and the brand kit. Each
            one shows how far its changes reach.
          </Text>
        </Flex>

        {lastBuildPart && continuePartExists && (
          <Button
            size="3"
            onClick={
              isContinueBrandKit
                ? openBrandKit
                : () => navigate(lastBuildPart.path)
            }
            disabled={isContinueBrandKit && isPreviewPageLoading}
            style={{ alignSelf: 'flex-start' }}
          >
            Continue: {lastBuildPart.label}
            <ArrowRightIcon />
          </Button>
        )}

        {returnTo && partLinks.length > 0 && (
          <Flex direction="column" gap="2" asChild>
            <section aria-labelledby="canvas-build-from-page">
              <Heading as="h3" size="2" id="canvas-build-from-page">
                From {returnTo.label}
              </Heading>
              <Flex gap="2" wrap="wrap">
                {partLinks.map((link) => (
                  <Button
                    key={link.key}
                    variant="soft"
                    onClick={() => navigate(link.to)}
                  >
                    {link.icon}
                    {link.label}
                  </Button>
                ))}
                {hiddenCodeComponentCount > 0 && (
                  <Button
                    variant="ghost"
                    color="gray"
                    onClick={() => setShowAllCodeComponents(true)}
                    aria-label={`+${hiddenCodeComponentCount} more code components`}
                    style={{ alignSelf: 'center' }}
                  >
                    +{hiddenCodeComponentCount} more
                  </Button>
                )}
              </Flex>
            </section>
          </Flex>
        )}

        <Grid columns={{ initial: '1', sm: '2' }} gap="3">
          {cards.map((card) => (
            <Card key={card.key} size="2">
              <Flex direction="column" gap="2" height="100%">
                <Flex align="center" gap="2">
                  {card.icon}
                  <Heading as="h3" size="3">
                    {card.title}
                  </Heading>
                </Flex>
                <Text size="2" color="gray">
                  {card.description}
                </Text>
                <Button
                  variant="soft"
                  onClick={card.onClick}
                  disabled={card.disabled}
                  style={{ alignSelf: 'flex-start', marginTop: 'auto' }}
                >
                  {card.action}
                </Button>
              </Flex>
            </Card>
          ))}
          <EditorsAddCard />
        </Grid>
      </Flex>
    </Flex>
  );
};

export default BuildHome;
