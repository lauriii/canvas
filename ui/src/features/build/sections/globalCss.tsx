import { useEffect, useMemo, useRef, useState } from 'react';
import { Allotment } from 'allotment';
import { CodeIcon, PlusIcon } from '@radix-ui/react-icons';
import { Box, Button, Flex, Skeleton, Spinner, Text } from '@radix-ui/themes';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import { BRAND_KIT_ID } from '@/features/brandKit/constants';
import BuildPreviewBar, {
  BuildPaneBar,
} from '@/features/build/BuildPreviewBar';
import {
  BuildEditorSection,
  BuildEmptyState,
  LoadError,
  useBuildListParams,
  usePendingChanges,
} from '@/features/build/BuildSectionPage';
import { getBuildSectionPath } from '@/features/build/shell/buildSections';
import {
  selectGlobalAssetLibraryProperty,
  selectIsProcessing,
  selectStatus,
} from '@/features/code-editor/codeEditorSlice';
import GlobalCssEditor from '@/features/code-editor/editors/GlobalCssEditor';
import useCompileJavaScript from '@/features/code-editor/hooks/useCompileJavaScript';
import { GLOBAL_ASSET_LIBRARY_ID } from '@/features/code-editor/hooks/useGetGlobalCss';
import useGlobalCssEditor from '@/features/code-editor/hooks/useGlobalCssEditor';
import {
  buildPreviewDocument,
  getCodeComponentAutoSaveUrl,
  getPreviewImportMapTags,
} from '@/features/code-editor/utils/previewDocument';
import {
  deserializeCodeComponent,
  getJsForSlotsPreview,
  getPropValuesForPreview,
  getSlotNamesForPreview,
} from '@/features/code-editor/utils/utils';
import { openAddDialog } from '@/features/ui/codeComponentDialogSlice';
import { useGetBrandKitQuery } from '@/services/brandKit';
import { useGetCodeComponentsQuery } from '@/services/componentAndLayout';
import { hasPermission } from '@/utils/permissions';

import type { AllotmentHandle } from 'allotment';
import type { CodeComponentSerialized } from '@/types/CodeComponent';

import styles from '@/features/build/shell/BuildShell.module.css';

/**
 * Build's Global CSS section: the CSS loaded on every page, before component
 * styles.
 *
 * It is its own editor: the CSS on the left, a sample code component on the
 * right, styled with it as it is typed. It edits and saves the same global
 * asset library, through the same auto-save, as the code editor's "Global
 * CSS" tab.
 *
 * @see useGlobalCssEditor()
 * @see build-workspace spec section 3, "Global CSS"
 */

export const GLOBAL_CSS_PATH = getBuildSectionPath('global-css');

// The query parameter of the sample component.
const SAMPLE_PARAM = 'preview';

// Where the split between the CSS and the preview is kept, in this browser.
const SPLIT_KEY = 'canvas.build.globalCss.split';

// The CSS gets the most room, and each column keeps enough to be useful.
const DEFAULT_SPLIT = [3, 2];
const EDITOR_MIN_WIDTH = 360;
const PREVIEW_MIN_WIDTH = 280;

// The sample's card is never shorter, e.g. before the component renders.
const MIN_SAMPLE_HEIGHT = 120;

const readSplit = (): number[] => {
  try {
    const sizes = JSON.parse(localStorage.getItem(SPLIT_KEY) ?? 'null');
    return Array.isArray(sizes) &&
      sizes.length === 2 &&
      sizes.every((size) => typeof size === 'number' && size > 0)
      ? sizes
      : DEFAULT_SPLIT;
  } catch {
    return DEFAULT_SPLIT;
  }
};

const writeSplit = (sizes: number[]) => {
  try {
    localStorage.setItem(SPLIT_KEY, JSON.stringify(sizes));
  } catch {
    // Not kept: the next visit starts from the default split.
  }
};

/**
 * Returns the code components that can preview global CSS, by name: those in
 * the Library first.
 */
const getSamples = (
  codeComponents: Record<string, CodeComponentSerialized> | undefined,
): CodeComponentSerialized[] =>
  Object.values(codeComponents ?? {})
    .filter((component) => component.type !== 'external')
    .sort(
      (a, b) =>
        Number(b.status) - Number(a.status) || a.name.localeCompare(b.name),
    );

/**
 * A sample code component, styled with the global CSS being edited.
 *
 * It renders the component's working copy with its example props and slots,
 * as the code editor's preview does.
 */
const SamplePreview = ({ sample }: { sample: CodeComponentSerialized }) => {
  const { data: codeComponents } = useGetCodeComponentsQuery();
  const { data: brandKit } = useGetBrandKitQuery(BRAND_KIT_ID);
  const globalCss = useAppSelector(
    selectGlobalAssetLibraryProperty(['css', 'compiled']),
  );
  const { isJavaScriptCompilerReady, compileJavaScript } =
    useCompileJavaScript();
  const importMapTags = useMemo(() => getPreviewImportMapTags(), []);
  const { props, slots } = useMemo(
    () => deserializeCodeComponent(sample),
    [sample],
  );
  const [srcDoc, setSrcDoc] = useState('');
  const frameRef = useRef<HTMLIFrameElement>(null);
  // The component's height: the card is as tall as the component.
  const [contentHeight, setContentHeight] = useState(MIN_SAMPLE_HEIGHT);
  const observerRef = useRef<ResizeObserver | null>(null);
  const observeContentHeight = () => {
    observerRef.current?.disconnect();
    const frameWindow = frameRef.current?.contentWindow;
    const body = frameRef.current?.contentDocument?.body;
    if (!frameWindow || !body) {
      return;
    }
    const measure = () => {
      const { marginTop, marginBottom } = frameWindow.getComputedStyle(body);
      setContentHeight(
        Math.max(
          MIN_SAMPLE_HEIGHT,
          Math.ceil(
            body.getBoundingClientRect().height +
              parseFloat(marginTop) +
              parseFloat(marginBottom),
          ),
        ),
      );
    };
    // The component renders after the document loads: it is measured as it
    // changes.
    const observer = new (
      frameWindow as Window & typeof globalThis
    ).ResizeObserver(measure);
    observer.observe(body);
    observerRef.current = observer;
    measure();
  };
  useEffect(() => () => observerRef.current?.disconnect(), []);

  useEffect(() => {
    if (!isJavaScriptCompilerReady) {
      return;
    }
    const { code: slotsJs } = compileJavaScript(getJsForSlotsPreview(slots));
    const compiledJsForSlotsUrl = URL.createObjectURL(
      new Blob([slotsJs], { type: 'text/javascript' }),
    );
    setSrcDoc(
      buildPreviewDocument({
        importMapTags,
        codeComponents,
        componentCss: '',
        globalCss,
        brandKitColors: brandKit?.colors ?? null,
        brandKitFonts: brandKit?.fonts ?? null,
        compiledJsUrl: getCodeComponentAutoSaveUrl('js', sample.machineName),
        compiledJsForSlotsUrl,
        propValues: getPropValuesForPreview(props, brandKit?.colors ?? null),
        slotNames: getSlotNamesForPreview(slots),
      }),
    );
    // The next document gets its own, so this one is no longer needed.
    return () => URL.revokeObjectURL(compiledJsForSlotsUrl);
  }, [
    isJavaScriptCompilerReady,
    compileJavaScript,
    importMapTags,
    codeComponents,
    globalCss,
    brandKit,
    sample.machineName,
    props,
    slots,
  ]);

  // On a stage, as the brand kit's page: the component on a white card,
  // as tall as the component, with room around it. The spinner shows in
  // the card while the first document is built.
  return (
    <Box p="5" height="100%" className={styles.globalCssStageScroll}>
      <Box p="5" className={styles.globalCssCard}>
        <iframe
          ref={frameRef}
          className={styles.globalCssFrame}
          style={{ height: contentHeight }}
          title={`${sample.name} with this global CSS`}
          srcDoc={srcDoc}
          data-testid="canvas-build-global-css-preview"
          // As the code editor's preview: the component imports its working
          // copy from this site.
          // @todo: Remove 'allow-same-origin' in https://www.drupal.org/i/3527515.
          sandbox="allow-scripts allow-same-origin"
          onLoad={observeContentHeight}
        />
        {!srcDoc && (
          <Flex align="center" justify="center" className={styles.cover}>
            <Spinner />
          </Flex>
        )}
      </Box>
    </Box>
  );
};

/**
 * In place of the preview when there is no code component to preview on:
 * the way to create one, for users who may.
 */
const NoSample = () => {
  const dispatch = useAppDispatch();
  return (
    <BuildEmptyState
      variant="bare"
      icon={<CodeIcon />}
      title="No code components yet"
      description="Create one to preview your global CSS on it."
      action={
        hasPermission('codeComponents') && (
          <Button
            size="2"
            variant="soft"
            onClick={() => dispatch(openAddDialog())}
          >
            <PlusIcon aria-hidden />
            New code component
          </Button>
        )
      }
    />
  );
};

/**
 * The preview column: "Preview with <component> ▾" over the sample.
 */
const GlobalCssPreview = () => {
  const { data: codeComponents, isLoading } = useGetCodeComponentsQuery();
  const { searchParams, setParam } = useBuildListParams();
  const samples = getSamples(codeComponents);
  const sample =
    samples.find(
      (component) => component.machineName === searchParams.get(SAMPLE_PARAM),
    ) ?? samples[0];

  // The bar stays while the components load, and when there is none, so
  // the columns keep their shared top line.
  if (isLoading) {
    return (
      <Flex direction="column" height="100%">
        <BuildPaneBar>
          <Text size="1" color="gray">
            Preview with
          </Text>
          <Skeleton width="160px" height="24px" />
        </BuildPaneBar>
        <Flex flexGrow="1" align="center" justify="center">
          <Spinner />
        </Flex>
      </Flex>
    );
  }
  if (!sample) {
    return (
      <Flex direction="column" height="100%">
        <BuildPreviewBar
          label="Preview with"
          value=""
          items={[]}
          emptyLabel="No component"
          onChange={(value) => setParam(SAMPLE_PARAM, value)}
          testId="canvas-build-global-css-sample"
        />
        <Flex direction="column" flexGrow="1" p="5">
          <NoSample />
        </Flex>
      </Flex>
    );
  }
  return (
    <Flex direction="column" height="100%">
      <BuildPreviewBar
        label="Preview with"
        value={sample.machineName}
        items={samples.map((component) => ({
          value: component.machineName,
          label: component.name,
        }))}
        onChange={(value) => setParam(SAMPLE_PARAM, value)}
        testId="canvas-build-global-css-sample"
      />
      <Box flexGrow="1" minHeight="0" position="relative">
        <SamplePreview sample={sample} />
      </Box>
    </Flex>
  );
};

/**
 * Whether the CSS is saved, once it has been edited: "Saving…" while a
 * change is compiled and saved, then "Saved". Before the first edit it says
 * nothing: the header says whether the CSS is published.
 *
 * It keeps its width, so the bar doesn't shift.
 */
const SaveState = () => {
  const isProcessing = useAppSelector(selectIsProcessing);
  const { isSaving } = useAppSelector(selectStatus);
  const [hasEdited, setHasEdited] = useState(false);
  // An edit is saved; compiling the loaded CSS is not an edit.
  useEffect(() => {
    if (isSaving) {
      setHasEdited(true);
    }
  }, [isSaving]);
  return (
    <Flex
      align="center"
      justify="end"
      gap="1"
      className={styles.saveState}
      role="status"
    >
      {hasEdited && (
        <>
          {isProcessing && <Spinner size="1" />}
          <Text size="1" color="gray">
            {isProcessing ? 'Saving…' : 'Saved'}
          </Text>
        </>
      )}
    </Flex>
  );
};

// How far an arrow key moves the split.
const SPLIT_STEP = 16;

/**
 * The split's handle for the keyboard: a separator on the CSS column's
 * right edge, under the line that is dragged with the pointer. Left and
 * right arrows move the split.
 */
const SplitHandle = ({
  sizes,
  onResize,
}: {
  // The columns' widths, in pixels: the CSS's, then the preview's.
  sizes: number[] | null;
  onResize: (sizes: number[]) => void;
}) => {
  const [editor = 0, preview = 0] = sizes ?? [];
  const total = editor + preview;
  const percent = (width: number) =>
    total ? Math.round((width / total) * 100) : 0;
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label="Resize the CSS and the preview"
      aria-valuenow={percent(editor)}
      aria-valuemin={percent(EDITOR_MIN_WIDTH)}
      aria-valuemax={percent(total - PREVIEW_MIN_WIDTH)}
      className={styles.globalCssSplitHandle}
      onKeyDown={(event) => {
        const step = { ArrowLeft: -SPLIT_STEP, ArrowRight: SPLIT_STEP }[
          event.key
        ];
        if (!step || !total) {
          return;
        }
        event.preventDefault();
        const next = Math.min(
          Math.max(editor + step, EDITOR_MIN_WIDTH),
          total - PREVIEW_MIN_WIDTH,
        );
        onResize([next, total - next]);
      }}
    />
  );
};

/**
 * Build's Global CSS section.
 *
 * The CSS and the preview are side by side. The split between them can be
 * dragged, or moved with the arrow keys from its handle, and is kept in
 * this browser.
 */
export const GlobalCssSection = () => {
  const { isLoading, error, refetch } = useGlobalCssEditor();
  const change = usePendingChanges('asset_library')[GLOBAL_ASSET_LIBRARY_ID];
  const [defaultSizes] = useState(readSplit);
  const splitRef = useRef<AllotmentHandle>(null);
  const [sizes, setSizes] = useState<number[] | null>(null);

  return (
    <BuildEditorSection
      section="global-css"
      description="Styles loaded on every page, before component styles."
      change={change}
    >
      {error ? (
        <Box px="6" pt="5" width="100%">
          <LoadError
            message="Couldn't load the global CSS."
            onRetry={refetch}
          />
        </Box>
      ) : (
        <Allotment
          ref={splitRef}
          defaultSizes={defaultSizes}
          onChange={setSizes}
          onDragEnd={writeSplit}
          className={styles.globalCssSplit}
        >
          <Allotment.Pane minSize={EDITOR_MIN_WIDTH}>
            <SplitHandle
              sizes={sizes}
              onResize={(next) => {
                splitRef.current?.resize(next);
                writeSplit(next);
              }}
            />
            <Flex direction="column" height="100%">
              <BuildPaneBar end={<SaveState />}>
                <Text size="1" weight="medium">
                  CSS
                </Text>
              </BuildPaneBar>
              <Box
                flexGrow="1"
                minHeight="0"
                className={styles.globalCssEditor}
                data-testid="canvas-build-global-css-editor"
              >
                {isLoading ? (
                  <Flex align="center" justify="center" height="100%">
                    <Spinner />
                  </Flex>
                ) : (
                  <GlobalCssEditor isLoading={false} bare />
                )}
              </Box>
            </Flex>
          </Allotment.Pane>
          <Allotment.Pane
            minSize={PREVIEW_MIN_WIDTH}
            className={styles.globalCssStage}
          >
            <GlobalCssPreview />
          </Allotment.Pane>
        </Allotment>
      )}
    </BuildEditorSection>
  );
};
