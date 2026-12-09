import clsx from 'clsx';
import { useLocation, useNavigate, useParams } from 'react-router';
import { CardStackPlusIcon, PersonIcon } from '@radix-ui/react-icons';
import * as Menubar from '@radix-ui/react-menubar';
import { Box, Button, Flex, Grid } from '@radix-ui/themes';

import { useAppSelector } from '@/app/hooks';
import AIToggleButton from '@/components/aiExtension/AiToggleButton';
import FrontendSelect from '@/components/frontendSelect/FrontendSelect';
import LanguageSelect from '@/components/languageSelect/LanguageSelect';
import PreviewControls from '@/components/PreviewControls';
import UnpublishedChanges from '@/components/review/UnpublishedChanges';
import TemplatePreviewEntitySelector from '@/components/templates/TemplatePreviewEntitySelector';
import ExitButton from '@/components/topbar/ExitButton';
import ModeSwitch from '@/components/topbar/ModeSwitch';
import UndoRedo from '@/components/UndoRedo';
import NotificationBell from '@/features/notifications/NotificationBell';
import PreviewWidthSelector from '@/features/pagePreview/PreviewWidthSelector';
import {
  EditorFrameContext,
  selectEditorFrameContext,
} from '@/features/ui/uiSlice';
import { useCanvasHeadlessSettings } from '@/hooks/useCanvasHeadlessSettings';
import { getCanvasSettings } from '@/utils/drupal-globals';

import PageInfo from '../pageInfo/PageInfo';
import { isPreviewPath } from './topbarPreviewMode';

import styles from './Topbar.module.css';

const Topbar = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { entityType } = useParams();
  const isPreview = isPreviewPath(location.pathname);
  const isEditor = location.pathname.includes('/editor');
  const isSegments = location.pathname.includes('/segments');
  const isHeadlessFrontends = location.pathname.startsWith('/headless');
  const editorFrameContext = useAppSelector(selectEditorFrameContext);
  const isTemplateEditorContext =
    editorFrameContext === EditorFrameContext.TEMPLATE;
  const isPatternEditorContext =
    editorFrameContext === EditorFrameContext.PATTERN;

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

  const exitButton = <ExitButton />;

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
                  {/* "Personalize", not "Builder": that would read like the
                      Edit/Build switch next to it. */}
                  <Button
                    variant={isEditor ? 'soft' : 'ghost'}
                    color={isEditor ? 'blue' : 'gray'}
                    onClick={() => navigate('/editor')}
                  >
                    <CardStackPlusIcon />
                    <span className={isEditor ? '' : 'visually-hidden'}>
                      Personalize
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
              <ModeSwitch />
              {!isHeadlessFrontends && <UndoRedo />}
              {isFrontendEmbedded && (
                <FrontendSelect settings={headlessSettings} />
              )}
            </Flex>
            <Flex align="center" justify="center" gap="2">
              <PageInfo />
              {isTemplateEditorContext && <TemplatePreviewEntitySelector />}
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
