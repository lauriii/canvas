import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { parse } from '@babel/parser';
import { Flex, ScrollArea, Spinner } from '@radix-ui/themes';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import ErrorCard from '@/components/error/ErrorCard';
import { resolveIconValue } from '@/components/icons/iconScope';
import { buildColorStyles } from '@/features/brandKit/colorCss';
import {
  buildFontFaceStyles,
  getFontPreloadDefinitions,
} from '@/features/brandKit/fontCss';
import {
  clearDataFetches,
  selectBrandKit,
  selectCodeComponentProperty,
  selectGlobalAssetLibraryProperty,
  selectPreviewCompiledJsForSlots,
  selectStatus,
  setCodeComponentProperty,
} from '@/features/code-editor/codeEditorSlice';
import {
  getDataDependenciesFromAst,
  getImportsFromAst,
} from '@/features/code-editor/utils/ast-utils';
import {
  getPropMachineName,
  getPropValuesForPreview,
  getSlotNamesForPreview,
  getTranslatableStrings,
} from '@/features/code-editor/utils/utils';
import { useGetCodeComponentsQuery } from '@/services/componentAndLayout';
import { useIconPacksForResolution } from '@/services/icons';
import {
  getCanvasSettings,
  getDrupal,
  getDrupalSettings,
} from '@/utils/drupal-globals';

import MissingDefaultExportMessage, {
  CodeBlock,
  TextBlock,
} from './errors/MissingDefaultExportMessage';

import type { File } from '@babel/types';
import type {
  BrandKit,
  CodeComponentPropPreviewValue,
} from '@/types/CodeComponent';

import styles from './Preview.module.css';

const Drupal = getDrupal();
const previewScriptUrl = getCanvasSettings()?.codeEditorPreviewUrl;

const Preview = ({ isLoading = false }: { isLoading?: boolean }) => {
  const dispatch = useAppDispatch();
  const componentId = useAppSelector(
    selectCodeComponentProperty('machineName'),
  );
  const sourceCodeJs = useAppSelector(
    selectCodeComponentProperty('sourceCodeJs'),
  );
  const compiledJs = useAppSelector(selectCodeComponentProperty('compiledJs'));
  const compiledCss = useAppSelector(
    selectCodeComponentProperty('compiledCss'),
  );
  const compiledGlobalCss = useAppSelector(
    selectGlobalAssetLibraryProperty(['css', 'compiled']),
  );
  const brandKitFonts = useAppSelector((state) =>
    selectBrandKit<BrandKit['fonts']>(state, 'fonts'),
  );
  const brandKitColors = useAppSelector((state) =>
    selectBrandKit<BrandKit['colors']>(state, 'colors'),
  );
  const previewCompiledJsForSlots = useAppSelector(
    selectPreviewCompiledJsForSlots,
  );
  const { compilationError } = useAppSelector(selectStatus);
  const props = useAppSelector(selectCodeComponentProperty('props'));
  const slots = useAppSelector(selectCodeComponentProperty('slots'));
  const [isDefaultExportMissingError, setIsDefaultExportMissingError] =
    useState(false);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const parentRef = useRef<HTMLDivElement>(null);
  const { data: codeComponents } = useGetCodeComponentsQuery();
  const importedJsComponents = useAppSelector(
    selectCodeComponentProperty('importedJsComponents'),
  );
  const jsImportNameWithError = importedJsComponents.find(
    (importName) => !codeComponents?.[importName],
  );
  const isJsImportError = jsImportNameWithError !== undefined;
  // Only fetch the installed icon packs when an icon prop needs resolving.
  const iconPacks = useIconPacksForResolution({
    skip: !props.some((prop) => prop.derivedType === 'icon'),
  });

  const [iframeSrcDoc, setIframeSrcDoc] = useState('');
  const translatableStrings = getTranslatableStrings(sourceCodeJs);
  // Source code that cannot be parsed is reported by the compiler, which runs
  // after a delay: until then, the preview keeps showing the last result.
  const translatableStringErrors =
    'errors' in translatableStrings && !translatableStrings.syntaxError
      ? translatableStrings.errors
      : [];

  // Copy import maps from the main window, adding preview-specific entries.
  const importMapTags = useMemo(() => {
    const importMapEls = document.querySelectorAll('script[type="importmap"]');
    const previewImportMapAdditions = {
      '@/components/': Drupal.url('canvas/api/v0/auto-saves/js/js_component/'),
    };
    return Array.from(importMapEls)
      .map((el) => {
        try {
          const importMap = JSON.parse(el.textContent || '{}');
          if (importMap.imports) {
            importMap.imports = {
              ...importMap.imports,
              ...previewImportMapAdditions,
            };
          }
          return `<script type="importmap">${JSON.stringify(importMap)}</script>`;
        } catch {
          return el.outerHTML;
        }
      })
      .join('\n');
  }, []);

  const getIframeSrc = useCallback(
    ({
      previewGlobalCss,
      previewGlobalColorCss,
      previewGlobalFontCss,
      previewGlobalFontPreloads,
      previewCss,
      previewJsData,
    }: {
      previewCss: string;
      previewGlobalCss: string;
      previewGlobalColorCss: string;
      previewGlobalFontCss: string;
      previewGlobalFontPreloads: string;
      previewJsData: string;
    }) => `
    <html>
      <head>
        ${importMapTags}
        ${previewGlobalFontPreloads}
        <style>${previewGlobalFontCss}</style>
        <style>${previewGlobalColorCss}</style>
        <style>${previewGlobalCss}</style>
        ${
          // Add CSS for all code components except the current one.
          // @todo Make this more efficient by introducing better backend support.
          // @see https://drupal.org/i/3520867
          codeComponents
            ? Object.keys(codeComponents)
                .filter(
                  (componentName) =>
                    codeComponents[componentName].machineName !== componentId,
                )
                .map(
                  (componentName) =>
                    `<link rel="stylesheet" href="${Drupal.url(`canvas/api/v0/auto-saves/css/js_component/${componentName}`)}" />`,
                )
                .join('\n')
            : ''
        }
        <style>${previewCss}</style>
        <script id="canvas-code-editor-preview-data" type="application/json">
          ${previewJsData}
        </script>
        <script type="module" src="${previewScriptUrl}"></script>
      </head>
      <body>
        <div id="canvas-code-editor-preview-root"></div>
        <script>
          document.addEventListener('click', function (e) {
            const anchor = e.target.closest('a');
            if (anchor) {
              e.preventDefault();
              e.stopPropagation();
            }
          });
        </script>
      </body>
    </html>`,
    [codeComponents, componentId, importMapTags],
  );

  // Verifies that the component's JS code has a default export.
  const hasDefaultExport = (ast: File) => {
    for (const node of ast.program.body) {
      if (node.type === 'ExportDefaultDeclaration') {
        // Case when JS is a function default export.
        if (node.declaration.type === 'FunctionDeclaration') {
          return true;
        } else if ('name' in node.declaration) {
          // Case when JS is an arrow function default export.
          return true;
        }
      }
    }
    return false;
  };

  // Collects all the JS components imported in the component's JS code. This
  // must depend only on the source code: the dispatched values trigger an
  // auto-save, so running it when the list of code components is refetched
  // sends an auto-save with no changes.
  const collectImportedJsComponents = useCallback(
    (ast: File) => {
      // Returns an array of all the imports that start with '@/components/'.
      // ex. [ 'my_button', 'my_heading']
      const scope = '@/components/';
      const imports = getImportsFromAst(ast, scope);
      const dataDependencies = getDataDependenciesFromAst(ast);
      dispatch(clearDataFetches());
      dispatch(setCodeComponentProperty(['importedJsComponents', imports]));
      dispatch(
        setCodeComponentProperty(['dataDependencies', dataDependencies]),
      );
    },
    [dispatch],
  );

  useEffect(() => {
    if (!sourceCodeJs) {
      return;
    }
    try {
      const ast = parse(sourceCodeJs, {
        sourceType: 'module',
        plugins: ['jsx', 'typescript'],
      });
      collectImportedJsComponents(ast);
      if (hasDefaultExport(ast)) {
        setIsDefaultExportMissingError(false);
      } else {
        setIsDefaultExportMissingError(true);
      }
    } catch (error) {
      // This error will also be caught by the JavaScript compiler, and
      // `previewCompilationError` will be set to true in the code editor
      // Redux slice.
      console.error('Error parsing source code:', error);
    }
  }, [sourceCodeJs, collectImportedJsComponents]);

  useEffect(() => {
    if (!compiledJs) {
      return;
    }
    // The following data is going to be embedded in the iframe as a JSON
    // object. It is used by a script that we load inside the iframe to render
    // the component. The script is loaded via an `src` attribute instead of
    // being added to the iframe inline because of Content Security Policy (CSP)
    // restrictions.
    // @see ui/lib/code-editor-preview.js
    const propValues = getPropValuesForPreview(props, brandKitColors ?? null);
    // Resolve icon props into renderable values (inline SVG or URL) using the
    // installed icon packs, mirroring the server-side resolution at render
    // time. An empty or unresolvable value becomes null; a multi-value prop
    // resolves item by item.
    // @see \Drupal\canvas\Icon\IconResolver
    // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase::resolveIconProps()
    props
      .filter((prop) => prop.name && prop.derivedType === 'icon')
      .forEach((prop) => {
        const machineName = getPropMachineName(prop.name);
        const value = propValues[machineName];
        propValues[machineName] = Array.isArray(value)
          ? // @todo Add `(CodeComponentPropIconPreviewValue | null)[]` to CodeComponentPropPreviewValue and drop this cast.
            (value.map((id) =>
              resolveIconValue(id, iconPacks),
            ) as unknown as CodeComponentPropPreviewValue)
          : resolveIconValue(value, iconPacks);
      });
    const slotNames = getSlotNamesForPreview(slots);
    const previewGlobalColorCss = buildColorStyles(brandKitColors ?? []);
    const previewGlobalFontCss = buildFontFaceStyles(brandKitFonts ?? []);
    const previewGlobalFontPreloads = getFontPreloadDefinitions(
      brandKitFonts ?? [],
    )
      .map(
        ({ href, type }) =>
          `<link rel="preload" as="font" type="${type}" href="${href}" crossorigin="anonymous" />`,
      )
      .join('\n');
    // Remove the `canvas` and `canvasExtension` properties from `drupalSettings`.
    // They are only added for the Canvas UI, and are not available normally.
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { canvas, canvasExtension, ...drupalSettings } = getDrupalSettings();
    const previewJsData = JSON.stringify({
      compiledJsUrl: URL.createObjectURL(
        new Blob([compiledJs], { type: 'text/javascript' }),
      ),
      compiledJsForSlotsUrl: URL.createObjectURL(
        new Blob([previewCompiledJsForSlots], { type: 'text/javascript' }),
      ),
      propValues,
      slotNames,
      drupalSettings,
    });
    setIframeSrcDoc(
      getIframeSrc({
        previewCss: compiledCss,
        previewGlobalCss: compiledGlobalCss,
        previewGlobalColorCss,
        previewGlobalFontCss,
        previewGlobalFontPreloads,
        previewJsData,
      }),
    );
  }, [
    compiledCss,
    compiledGlobalCss,
    compiledJs,
    getIframeSrc,
    brandKitFonts,
    brandKitColors,
    iconPacks,
    previewCompiledJsForSlots,
    props,
    slots,
  ]);

  const renderCompileError = () => (
    <ErrorCard
      title="Error: There was an error compiling your code."
      error="Check your browser's developer console for more details."
    />
  );

  const renderExportMissingError = () => (
    <ErrorCard
      title="Error: Component is missing a default export."
      asChild={true}
    >
      <MissingDefaultExportMessage />
    </ErrorCard>
  );

  const renderImportError = () => {
    const title = `Error: Could not import JS component of id: ${jsImportNameWithError}`;
    return (
      <ErrorCard title={title} asChild={true}>
        <Flex direction="column" gap="3">
          <TextBlock>
            An auto-saved version of this component doesn't exist yet or your
            import statement is using the wrong component id.
          </TextBlock>
          <CodeBlock>import Heading from '@/components/component_id'</CodeBlock>
          <TextBlock>
            To find the correct id for the component you are trying to import,
            open the code editor for that component, and it will be in your
            browser's URL.
          </TextBlock>
        </Flex>
      </ErrorCard>
    );
  };

  const renderTranslatableStringsError = () => (
    <ErrorCard
      title="Error: The translatable strings could not be determined."
      asChild={true}
    >
      <Flex direction="column" gap="1">
        <TextBlock>
          Until these errors are fixed, the strings of this component are not
          translated. Strings passed to <code>t()</code> and{' '}
          <code>formatPlural()</code> must not be empty, and a context must
          contain at most 255 ASCII characters.
        </TextBlock>
        {translatableStringErrors.map(({ message, line, column }) => (
          <TextBlock key={`${line}:${column}:${message}`}>
            Line {line}, column {column}: {message}
          </TextBlock>
        ))}
      </Flex>
    </ErrorCard>
  );

  const errorComponents = {
    isCompileError: renderCompileError(),
    isDefaultExportMissingError: renderExportMissingError(),
    isJsImportError: renderImportError(),
    isTranslatableStringsError: renderTranslatableStringsError(),
  };

  const activeErrors = Object.entries({
    isCompileError: compilationError,
    isDefaultExportMissingError,
    isJsImportError,
    isTranslatableStringsError:
      !compilationError && translatableStringErrors.length > 0,
  })
    .filter(([_, hasError]) => hasError)
    .map(([key]) => key);

  return (
    <Spinner loading={isLoading}>
      <div className={styles.iframeContainer} ref={parentRef}>
        {activeErrors.length > 0 && (
          <ScrollArea>
            <div className={styles.errorContainer}>
              {activeErrors.map(
                (key) => errorComponents[key as keyof typeof errorComponents],
              )}
            </div>
          </ScrollArea>
        )}
        {activeErrors.length === 0 && (
          <iframe
            className={styles.iframe}
            title="Canvas Code Editor Preview"
            ref={iframeRef}
            height="100%"
            width="100%"
            srcDoc={iframeSrcDoc}
            data-canvas-iframe="canvas-code-editor-preview"
            // @todo: Remove 'allow-same-origin' in https://www.drupal.org/i/3527515.
            sandbox="allow-scripts allow-same-origin"
          />
        )}
      </div>
    </Spinner>
  );
};

export default Preview;
