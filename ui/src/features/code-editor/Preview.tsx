import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { parse } from '@babel/parser';
import { Flex, ScrollArea, Spinner } from '@radix-ui/themes';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import ErrorCard from '@/components/error/ErrorCard';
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
  buildPreviewDocument,
  getPreviewImportMapTags,
} from '@/features/code-editor/utils/previewDocument';
import {
  getPropValuesForPreview,
  getSlotNamesForPreview,
  getTranslatableStrings,
} from '@/features/code-editor/utils/utils';
import { useGetCodeComponentsQuery } from '@/services/componentAndLayout';

import MissingDefaultExportMessage, {
  CodeBlock,
  TextBlock,
} from './errors/MissingDefaultExportMessage';

import type { File } from '@babel/types';
import type { BrandKit } from '@/types/CodeComponent';

import styles from './Preview.module.css';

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

  const [iframeSrcDoc, setIframeSrcDoc] = useState('');
  const translatableStrings = getTranslatableStrings(sourceCodeJs);
  // Source code that cannot be parsed is reported by the compiler, which runs
  // after a delay: until then, the preview keeps showing the last result.
  const translatableStringErrors =
    'errors' in translatableStrings && !translatableStrings.syntaxError
      ? translatableStrings.errors
      : [];

  // Copy import maps from the main window, adding preview-specific entries.
  const importMapTags = useMemo(() => getPreviewImportMapTags(), []);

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
    // The preview script in the iframe renders the component with this data.
    // @see ui/lib/code-editor-preview.js
    setIframeSrcDoc(
      buildPreviewDocument({
        importMapTags,
        codeComponents,
        componentId,
        componentCss: compiledCss,
        globalCss: compiledGlobalCss,
        brandKitColors,
        brandKitFonts,
        compiledJsUrl: URL.createObjectURL(
          new Blob([compiledJs], { type: 'text/javascript' }),
        ),
        compiledJsForSlotsUrl: URL.createObjectURL(
          new Blob([previewCompiledJsForSlots], { type: 'text/javascript' }),
        ),
        propValues: getPropValuesForPreview(props, brandKitColors ?? null),
        slotNames: getSlotNamesForPreview(slots),
      }),
    );
  }, [
    codeComponents,
    componentId,
    compiledCss,
    compiledGlobalCss,
    compiledJs,
    importMapTags,
    brandKitFonts,
    brandKitColors,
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
