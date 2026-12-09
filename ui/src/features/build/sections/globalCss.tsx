import { useEffect, useMemo, useState } from 'react';
import { Box, Flex, Heading, Select, Spinner, Text } from '@radix-ui/themes';

import { useAppSelector } from '@/app/hooks';
import ErrorCard from '@/components/error/ErrorCard';
import { BRAND_KIT_ID } from '@/features/brandKit/constants';
import {
  ChangeCell,
  useBuildListParams,
  usePendingChanges,
} from '@/features/build/BuildSectionPage';
import { getBuildSectionPath } from '@/features/build/shell/buildSections';
import { selectGlobalAssetLibraryProperty } from '@/features/code-editor/codeEditorSlice';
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
import { useGetBrandKitQuery } from '@/services/brandKit';
import { useGetCodeComponentsQuery } from '@/services/componentAndLayout';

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

  return (
    <Spinner loading={!srcDoc}>
      <iframe
        className={styles.globalCssFrame}
        title={`${sample.name} with this global CSS`}
        srcDoc={srcDoc}
        data-testid="canvas-build-global-css-preview"
        // As the code editor's preview: the component imports its working copy
        // from this site.
        // @todo: Remove 'allow-same-origin' in https://www.drupal.org/i/3527515.
        sandbox="allow-scripts allow-same-origin"
      />
    </Spinner>
  );
};

/**
 * The preview column: "Preview with: <component> ▾" over the sample.
 */
const GlobalCssPreview = () => {
  const { data: codeComponents, isLoading } = useGetCodeComponentsQuery();
  const { searchParams, setParam } = useBuildListParams();
  const samples = getSamples(codeComponents);
  const sample =
    samples.find(
      (component) => component.machineName === searchParams.get(SAMPLE_PARAM),
    ) ?? samples[0];

  if (isLoading) {
    return (
      <Flex align="center" justify="center" height="100%">
        <Spinner />
      </Flex>
    );
  }
  if (!sample) {
    return (
      <Flex align="center" justify="center" height="100%" p="5">
        <Text size="2" color="gray">
          Create a code component to preview global CSS on it.
        </Text>
      </Flex>
    );
  }
  return (
    <Flex direction="column" height="100%">
      <Flex align="center" gap="2" px="4" py="2" className={styles.previewBar}>
        <Text size="1" color="gray" id="canvas-global-css-sample">
          Preview with:
        </Text>
        <Select.Root
          size="1"
          value={sample.machineName}
          onValueChange={(value) => setParam(SAMPLE_PARAM, value)}
        >
          <Select.Trigger
            variant="ghost"
            aria-labelledby="canvas-global-css-sample"
          />
          <Select.Content position="popper">
            {samples.map((component) => (
              <Select.Item
                key={component.machineName}
                value={component.machineName}
              >
                {component.name}
              </Select.Item>
            ))}
          </Select.Content>
        </Select.Root>
      </Flex>
      <Box flexGrow="1" minHeight="0" position="relative">
        <SamplePreview sample={sample} />
      </Box>
    </Flex>
  );
};

/**
 * Build's Global CSS section.
 */
export const GlobalCssSection = () => {
  const { isLoading, error } = useGlobalCssEditor();
  const change = usePendingChanges('asset_library')[GLOBAL_ASSET_LIBRARY_ID];

  return (
    <Flex
      direction="column"
      height="100%"
      data-testid="canvas-build-section-global-css"
    >
      <Flex justify="between" align="end" gap="4" px="5" pt="5" pb="4">
        <Box>
          <Heading as="h1" size="6" mb="1">
            Global CSS
          </Heading>
          <Text as="p" size="2" color="gray">
            Styles loaded on every page, before component styles.
          </Text>
        </Box>
        {change && <ChangeCell change={change} />}
      </Flex>
      {error ? (
        <Box px="5">
          <ErrorCard
            title="Global CSS could not be loaded."
            error="Reload the page to try again."
          />
        </Box>
      ) : (
        <Flex flexGrow="1" minHeight="0" className={styles.globalCssBody}>
          <Box
            className={styles.globalCssEditor}
            data-testid="canvas-build-global-css-editor"
          >
            {isLoading ? (
              <Flex align="center" justify="center" height="100%">
                <Spinner />
              </Flex>
            ) : (
              <GlobalCssEditor isLoading={false} />
            )}
          </Box>
          <Box className={styles.globalCssPreview}>
            <GlobalCssPreview />
          </Box>
        </Flex>
      )}
    </Flex>
  );
};
