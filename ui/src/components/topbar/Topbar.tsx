import clsx from 'clsx';
import { useLocation, useNavigate, useParams } from 'react-router';
import DropIcon from '@assets/icons/drop.svg?react';
import { CardStackPlusIcon, PersonIcon } from '@radix-ui/react-icons';
import * as Menubar from '@radix-ui/react-menubar';
import { Box, Button, Flex, Grid, Tooltip } from '@radix-ui/themes';

import { useAppSelector } from '@/app/hooks';
import AIToggleButton from '@/components/aiExtension/AiToggleButton';
import FrontendSelect from '@/components/frontendSelect/FrontendSelect';
import LanguageSelect from '@/components/languageSelect/LanguageSelect';
import PreviewControls from '@/components/PreviewControls';
import UnpublishedChanges from '@/components/review/UnpublishedChanges';
import ContentPreviewSelector from '@/components/templates/ContentPreviewSelector';
import UndoRedo from '@/components/UndoRedo';
import NotificationBell from '@/features/notifications/NotificationBell';
import PreviewWidthSelector from '@/features/pagePreview/PreviewWidthSelector';
import {
  EditorFrameContext,
  selectEditorFrameContext,
} from '@/features/ui/uiSlice';
import { useCanvasHeadlessSettings } from '@/hooks/useCanvasHeadlessSettings';
import useEditorNavigation from '@/hooks/useEditorNavigation';
import {
  useGetContentTemplatesQuery,
  useGetPreviewContentEntitiesQuery,
} from '@/services/componentAndLayout';
import { getCanvasSettings } from '@/utils/drupal-globals';
import { getCreateContentUrl } from '@/utils/route-utils';

import PageInfo from '../pageInfo/PageInfo';
import { isPreviewPath } from './topbarPreviewMode';

import styles from './Topbar.module.css';

const PREVIOUS_URL_STORAGE_KEY = 'CanvasPreviousURL';

const Topbar = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { entityType, bundle, viewMode, previewEntityId } = useParams();
  const isPreview = isPreviewPath(location.pathname);
  const isEditor = location.pathname.includes('/editor');
  const isSegments = location.pathname.includes('/segments');
  const isHeadlessFrontends = location.pathname.startsWith('/headless');
  const editorFrameContext = useAppSelector(selectEditorFrameContext);
  const isTemplateEditorContext =
    editorFrameContext === EditorFrameContext.TEMPLATE;
  const isPatternEditorContext =
    editorFrameContext === EditorFrameContext.PATTERN;
  const { setTemplatePreviewEntityId } = useEditorNavigation();

  let hasAiExtensionAvailable = false;
  let hasPersonalizeExtensionAvailable = false;

  const canvasSettings = getCanvasSettings();
  const headlessSettings = useCanvasHeadlessSettings();
  const isPagePreview = location.pathname.startsWith('/preview/');
  const isFrontendEmbedded =
    headlessSettings !== undefined &&
    Boolean(entityType) &&
    (isEditor || isTemplateEditorContext || isPagePreview);

  const isTranslationEnabled =
    canvasSettings?.contentTranslationEnabled ||
    canvasSettings?.configTranslationEnabled;

  if (
    canvasSettings?.aiExtensionAvailable &&
    canvasSettings.permissions?.useCanvasAi === true
  ) {
    hasAiExtensionAvailable = true;
  }
  if (canvasSettings?.personalizationExtensionAvailable) {
    hasPersonalizeExtensionAvailable = true;
  }

  // Fetch preview content entities for template routes
  const { data: previewEntities = {} } = useGetPreviewContentEntitiesQuery(
    {
      entityTypeId: entityType || '',
      bundle: bundle || '',
    },
    {
      skip: !isTemplateEditorContext || !entityType || !bundle,
    },
  );

  // The bundle label for the sample content notice; the template editor has
  // already loaded the templates list.
  const { data: templatesData } = useGetContentTemplatesQuery(undefined, {
    skip: !isTemplateEditorContext,
  });
  const bundleLabel =
    (entityType && bundle
      ? templatesData?.[entityType]?.bundles?.[bundle]?.label
      : undefined) ?? bundle;

  // Creates content of the template's bundle, then returns to the template
  // editor without a preview entity, which selects the suggested one.
  const handleCreateContent = () => {
    window.location.href = getCreateContentUrl(
      entityType,
      bundle,
      `/template/${entityType}/${bundle}/${viewMode}`,
    );
  };

  // Handle preview entity selection change
  const handlePreviewEntityChange = (selectedEntityId: string) => {
    setTemplatePreviewEntityId(selectedEntityId);
  };

  const backHref =
    window.sessionStorage.getItem(PREVIOUS_URL_STORAGE_KEY) ?? '/';

  const exitButton = (
    <Tooltip content="Exit Drupal Canvas">
      <a
        href={backHref}
        aria-labelledby="back-to-previous-label"
        className={clsx(styles.topBarButton, styles.exitButton)}
      >
        <span className="visually-hidden" id="back-to-previous-label">
          Exit Drupal Canvas
        </span>
        <DropIcon className={styles.drupalLogo} height="24" width="auto" />
      </a>
    </Tooltip>
  );

  return (
    <Menubar.Root data-testid="canvas-topbar" asChild>
      <Box
        className={clsx(styles.root, styles.topBar, {
          [styles.inPreview]: isPreview,
        })}
        pr="4"
      >
        {isPreview ? (
          <div className={styles.previewLayout}>
            <div className={styles.previewLeft}>
              {exitButton}
              <div className={clsx(styles.verticalDivider)}></div>
              <PreviewWidthSelector />
              {isFrontendEmbedded && (
                <FrontendSelect settings={headlessSettings} />
              )}
            </div>
            <div className={styles.previewCenter}>
              <PageInfo />
            </div>
            <div className={styles.previewRight}>
              <NotificationBell />
              {isTranslationEnabled && !isPatternEditorContext && (
                <LanguageSelect />
              )}
              <PreviewControls isPreview={isPreview} />
              <UnpublishedChanges />
            </div>
          </div>
        ) : (
          <Grid columns="1fr 1fr 1fr" gap="0" width="100%" height="100%">
            <Flex align="center" gap="2">
              {exitButton}
              {hasAiExtensionAvailable && (
                <>
                  <div className={clsx(styles.verticalDivider)}></div>
                  <AIToggleButton />
                </>
              )}
              {hasPersonalizeExtensionAvailable && (
                <>
                  <Button
                    variant={isEditor ? 'soft' : 'ghost'}
                    color={isEditor ? 'blue' : 'gray'}
                    onClick={() => navigate('/editor')}
                  >
                    <CardStackPlusIcon />
                    <span className={isEditor ? '' : 'visually-hidden'}>
                      Builder
                    </span>
                  </Button>
                  <Button
                    variant={isSegments ? 'soft' : 'ghost'}
                    color={isSegments ? 'blue' : 'gray'}
                    onClick={() => navigate('/segments')}
                  >
                    <PersonIcon />
                    <span className={isSegments ? '' : 'visually-hidden'}>
                      Segments
                    </span>
                  </Button>
                </>
              )}
              <div className={clsx(styles.verticalDivider)}></div>
              {!isHeadlessFrontends && <UndoRedo />}
              {isFrontendEmbedded && (
                <FrontendSelect settings={headlessSettings} />
              )}
            </Flex>
            <Flex align="center" justify="center" gap="2">
              <PageInfo />
              {isTemplateEditorContext && (
                <ContentPreviewSelector
                  items={previewEntities}
                  selectedItemId={previewEntityId}
                  onSelectionChange={handlePreviewEntityChange}
                  bundleLabel={bundleLabel}
                  onCreateContent={handleCreateContent}
                />
              )}
            </Flex>
            <Flex align="center" justify="end" gap="2">
              <NotificationBell />
              {isTranslationEnabled && !isPatternEditorContext && (
                <LanguageSelect />
              )}
              <PreviewControls isPreview={isPreview} />
              <UnpublishedChanges />
            </Flex>
          </Grid>
        )}
      </Box>
    </Menubar.Root>
  );
};

export default Topbar;
