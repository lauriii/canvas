import { useEffect, useState } from 'react';
import { useErrorBoundary } from 'react-error-boundary';
import { NavLink, useLocation, useParams } from 'react-router';
import TemplateIcon from '@assets/icons/template.svg?react';
import {
  ChevronLeftIcon,
  CodeIcon,
  Component1Icon,
  FileTextIcon,
  GlobeIcon,
  HomeIcon,
  SectionIcon,
  StackIcon,
} from '@radix-ui/react-icons';
import { Button, ChevronDownIcon, Flex, Popover } from '@radix-ui/themes';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import ErrorCard from '@/components/error/ErrorCard';
import Navigation from '@/components/navigation/Navigation';
import PageStatus from '@/components/pageStatus/PageStatus';
import Panel from '@/components/Panel';
import { selectCodeComponentProperty } from '@/features/code-editor/codeEditorSlice';
import {
  extractHomepagePathFromStagedConfig,
  selectHomepagePath,
  selectHomepageStagedConfigExists,
  setHomepagePath,
} from '@/features/configuration/configurationSlice';
import {
  EditorFrameContext,
  selectEditorFrameContext,
} from '@/features/ui/uiSlice';
import useEditorNavigation from '@/hooks/useEditorNavigation';
import { useEntityTitle } from '@/hooks/useEntityTitle';
import { usePaginatedContentList } from '@/hooks/usePaginatedContentList';
import { useReturnLocation } from '@/hooks/useReturnableLocation';
import { useSmartRedirect } from '@/hooks/useSmartRedirect';
import { useTemplateCaption } from '@/hooks/useTemplateCaption';
import { useTemplateRef } from '@/hooks/useTemplateRef';
import { componentAndLayoutApi } from '@/services/componentAndLayout';
import {
  useCreateContentMutation,
  useDeleteContentMutation,
  useGetStagedConfigQuery,
  useSetStagedConfigMutation,
  useUpdateContentMutation,
} from '@/services/content';
import { pageDataFormApi } from '@/services/pageDataForm';
import {
  PAGE_VARIANT_ENTITY_TYPE,
  useGetPageVariantQuery,
} from '@/services/pageVariants';
import { useGetPatternsQuery } from '@/services/patterns';
import { getCanvasSettings } from '@/utils/drupal-globals';
import { getQueryErrorMessage } from '@/utils/error-handling';

import type { ReactElement } from 'react';
import type { ContentStub } from '@/types/Content';

import styles from './PageInfo.module.css';

interface PageType {
  [key: string]: ReactElement;
}

const iconMap: PageType = {
  Page: <FileTextIcon />,
  ContentType: <StackIcon />,
  ComponentName: <CodeIcon />,
  GlobalPatternName: <SectionIcon />,
  NoCodeComponent: <Component1Icon />,
  Homepage: <HomeIcon />,
  Template: <TemplateIcon />,
  PageVariant: <TemplateIcon />,
};

const canvasSettings = getCanvasSettings();

export const HOMEPAGE_CONFIG_ID = 'canvas_set_homepage';

const PageInfo = () => {
  const { showBoundary } = useErrorBoundary();
  const { navigateToEditor } = useEditorNavigation();
  const { redirectToNextBestPage } = useSmartRedirect();
  const { entityType, entityId, patternId } = useParams();
  const { pathname } = useLocation();
  const codeComponentName = useAppSelector(selectCodeComponentProperty('name'));
  const isCodeEditor = codeComponentName !== '';
  const editorFrameContext = useAppSelector(selectEditorFrameContext);
  const isPatternContext = editorFrameContext === EditorFrameContext.PATTERN;
  // Show the name of the pattern being edited. Sourced from the patterns list
  // (not the layout) so it stays current after a rename.
  const { data: patterns } = useGetPatternsQuery(undefined, {
    skip: !isPatternContext,
  });
  const pattern = patternId ? patterns?.[patternId] : undefined;
  // Show no name, rather than a generic one, until the list loads.
  // A pattern missing from the list is shown as the kind its editor path names.
  const isComponent = pattern?.synced ?? pathname.startsWith('/component/');
  const patternName = patterns
    ? pattern?.name || (isComponent ? 'Component' : 'Pattern')
    : '';
  const previouslyEdited = useReturnLocation();
  const dispatch = useAppDispatch();
  const title = useEntityTitle();

  const { isTemplateContext, isTemplatePreviewRoute } = useTemplateRef();
  const isTemplateRoute = isTemplateContext || isTemplatePreviewRoute;
  const templateCaption = useTemplateCaption();

  const isPageVariantRoute = entityType === PAGE_VARIANT_ENTITY_TYPE;
  const { data: pageVariant } = useGetPageVariantQuery(entityId ?? '', {
    skip: !isPageVariantRoute || !entityId,
  });

  const [searchTerm, setSearchTerm] = useState<string>('');
  // @todo: https://www.drupal.org/i/3513566 this needs to be generalized to check all content entity types.
  const canCreatePages =
    !!canvasSettings.contentEntityCreateOperations?.canvas_page?.canvas_page;
  // @todo Generalize in https://www.drupal.org/i/3498525
  const {
    items: pageItems,
    isLoading: isPageItemsLoading,
    error: pageItemsError,
    isSuccess: isGetPageItemsSuccess,
    hasMore,
    handleLoadMore,
  } = usePaginatedContentList('canvas_page', searchTerm);

  const [
    createContent,
    {
      data: createContentData,
      error: createContentError,
      isSuccess: isCreateContentSuccess,
    },
  ] = useCreateContentMutation();
  const homepagePath = useAppSelector(selectHomepagePath);
  const homepageStagedConfigExists = useAppSelector(
    selectHomepageStagedConfigExists,
  );
  const { data: homepageConfig, isSuccess: isGetStagedUpdateSuccess } =
    useGetStagedConfigQuery(HOMEPAGE_CONFIG_ID, {
      // Only fetch the homepage staged config if it exists to avoid
      // unnecessary API calls that return 404s.
      skip: !homepageStagedConfigExists,
    });
  const [isCurrentPageHomepage, setIsCurrentPageHomepage] =
    useState<boolean>(false);
  const [popoverOpen, setPopoverOpen] = useState<boolean>(false);

  useEffect(() => {
    if (isGetPageItemsSuccess) {
      // Check if the current page is the homepage.
      const homepage = pageItems?.find(
        (page) => page.internalPath === homepagePath,
      );
      setIsCurrentPageHomepage(
        entityType === 'canvas_page' && entityId === String(homepage?.id),
      );
    }
  }, [entityId, entityType, homepagePath, isGetPageItemsSuccess, pageItems]);

  useEffect(() => {
    if (isGetStagedUpdateSuccess) {
      dispatch(
        setHomepagePath(extractHomepagePathFromStagedConfig(homepageConfig)),
      );
    }
  }, [dispatch, homepageConfig, isGetStagedUpdateSuccess]);

  function handleNewPage() {
    createContent({
      entity_type: 'canvas_page',
    });
    setPopoverOpen(false);
  }

  const [deleteContent, { error: deleteContentError }] =
    useDeleteContentMutation();
  const [updateContent, { error: updateContentError }] =
    useUpdateContentMutation();
  const [setHomepage, { error: setHomepageError }] =
    useSetStagedConfigMutation();

  async function handleDeletePage(item: ContentStub) {
    const pageToDeleteId = String(item.id);
    await deleteContent({
      entityType: 'canvas_page',
      entityId: pageToDeleteId,
    });

    if (entityType === 'canvas_page' && entityId === pageToDeleteId) {
      redirectToNextBestPage(pageToDeleteId);
    }

    // Keep local storage tidy and clear out the array of collapsed layers for the deleted item.
    window.localStorage.removeItem(
      `Canvas.collapsedLayers.canvas_page.${pageToDeleteId}`,
    );
  }

  function handleDuplication(item: ContentStub) {
    createContent({
      entity_type: 'canvas_page',
      entity_id: String(item.id),
    });
    setPopoverOpen(false);
  }

  async function handleUnpublishPage(item: ContentStub) {
    const pageToUnpublishId = String(item.id);
    await updateContent({
      entityType: 'canvas_page',
      entityId: pageToUnpublishId,
      status: false,
    });

    // If the current page is being unpublished, invalidate the layout cache to refetch with updated hasUnsavedStatusChange
    if (entityType === 'canvas_page' && entityId === pageToUnpublishId) {
      dispatch(componentAndLayoutApi.util.invalidateTags([{ type: 'Layout' }]));
    }
  }

  async function handlePublishPage(item: ContentStub) {
    const pageToPublishId = String(item.id);
    await updateContent({
      entityType: 'canvas_page',
      entityId: pageToPublishId,
      status: true,
    });

    // If the current page is being published, invalidate the layout cache to refetch with updated hasUnsavedStatusChange
    if (entityType === 'canvas_page' && entityId === pageToPublishId) {
      dispatch(componentAndLayoutApi.util.invalidateTags([{ type: 'Layout' }]));
    }
  }

  function handleSetHomepage(item: ContentStub) {
    const { internalPath } = item;
    dispatch(setHomepagePath(internalPath));
    setHomepage({
      data: {
        id: HOMEPAGE_CONFIG_ID,
        label: 'Update homepage',
        target: 'system.site',
        actions: [
          {
            name: 'simpleConfigUpdate',
            input: {
              'page.front': internalPath,
            },
          },
        ],
      },
      autoSaves: '',
    });
  }

  useEffect(() => {
    if (isCreateContentSuccess) {
      setPopoverOpen(false);
      navigateToEditor(
        createContentData.entity_type,
        createContentData.entity_id,
      );
    }
  }, [isCreateContentSuccess, createContentData, navigateToEditor]);

  useEffect(() => {
    if (createContentError) {
      showBoundary(createContentError);
    }
  }, [createContentError, showBoundary]);

  useEffect(() => {
    if (deleteContentError) {
      showBoundary(deleteContentError);
    }
  }, [deleteContentError, showBoundary]);

  useEffect(() => {
    if (setHomepageError) {
      showBoundary(setHomepageError);
    }
  }, [setHomepageError, showBoundary]);

  useEffect(() => {
    if (updateContentError) {
      showBoundary(updateContentError);
    }
  }, [updateContentError, showBoundary]);

  const isHeadlessFrontends = location.pathname.startsWith('/headless');

  return (
    <Flex gap="2" align="center" minWidth="0">
      {(isCodeEditor || isPatternContext) && previouslyEdited ? (
        <NavLink
          to={{
            pathname: previouslyEdited.path,
          }}
          aria-label={`Back`}
          title={`${previouslyEdited.name}`}
          onClick={() => {
            // Fetch a new version of the page data form as it has been
            // unmounted and the cached versions won't reflect any AJAX updates
            // to the form.
            dispatch(
              pageDataFormApi.util.invalidateTags([
                { type: 'PageDataForm', id: 'FORM' },
              ]),
            );
          }}
        >
          <Button color="sky" variant="soft" size="1">
            <ChevronLeftIcon />
            Back
          </Button>
        </NavLink>
      ) : null}
      <Popover.Root open={popoverOpen} onOpenChange={setPopoverOpen}>
        <Popover.Trigger>
          <Button
            color="gray"
            variant="soft"
            size="1"
            data-testid="canvas-navigation-button"
            className={styles.trigger}
          >
            <Flex gap="2" align="center" minWidth="0">
              {isHeadlessFrontends ? (
                <>
                  <GlobeIcon />
                  <span className={styles.pageTitle} title="Headless frontends">
                    Headless frontends
                  </span>
                </>
              ) : isCodeEditor ? (
                <>
                  <CodeIcon />
                  <span className={styles.pageTitle} title={codeComponentName}>
                    {codeComponentName}
                  </span>
                </>
              ) : isPatternContext ? (
                <>
                  {patterns &&
                    (isComponent
                      ? iconMap['NoCodeComponent']
                      : iconMap['GlobalPatternName'])}
                  <span className={styles.pageTitle} title={patternName}>
                    {patternName}
                  </span>
                </>
              ) : isTemplateRoute ? (
                <>
                  {iconMap['Template']}
                  <span
                    className={styles.pageTitle}
                    title={templateCaption || 'Template'}
                  >
                    {templateCaption || 'Template'}
                  </span>
                </>
              ) : isPageVariantRoute ? (
                <>
                  {iconMap['PageVariant']}
                  <span
                    className={styles.pageTitle}
                    title={pageVariant?.label || entityId}
                  >
                    {pageVariant?.label || entityId}
                  </span>
                </>
              ) : (
                <>
                  {isCurrentPageHomepage
                    ? iconMap['Homepage']
                    : iconMap['Page']}
                  <span
                    className={styles.pageTitle}
                    title={
                      title !== undefined
                        ? title || 'Untitled page'
                        : 'No page selected'
                    }
                  >
                    {title !== undefined
                      ? title || 'Untitled page'
                      : 'No page selected'}
                  </span>
                </>
              )}
              <ChevronDownIcon />
            </Flex>
          </Button>
        </Popover.Trigger>
        <Popover.Content
          size="2"
          width="100vw"
          maxWidth="400px"
          asChild
          align="center"
        >
          <Panel className="canvas-app" mt="4">
            {!pageItemsError && (
              <Navigation
                loading={isPageItemsLoading}
                items={pageItems || []}
                showNew={canCreatePages}
                onNewPage={handleNewPage}
                onSearch={setSearchTerm}
                onSelect={() => setPopoverOpen(false)}
                onDuplicate={handleDuplication}
                onSetHomepage={handleSetHomepage}
                onUnpublish={handleUnpublishPage}
                onPublish={handlePublishPage}
                onDelete={handleDeletePage}
                hasMore={hasMore}
                onLoadMore={handleLoadMore}
              />
            )}
            {pageItemsError && (
              <ErrorCard
                title="An unexpected error has occurred while loading pages."
                error={getQueryErrorMessage(pageItemsError)}
              />
            )}
          </Panel>
        </Popover.Content>
      </Popover.Root>

      {(entityId || patternId) && <PageStatus />}
    </Flex>
  );
};

export default PageInfo;
