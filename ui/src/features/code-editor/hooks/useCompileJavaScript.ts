/**
 * @file
 *
 * Compiles Preact components' JavaScript/TypeScript code using the SWC compiler.
 *
 * @see https://swc.rs/docs/usage/wasm
 */

import { useCallback, useEffect, useState } from 'react';
import initSwc, { transformSync } from '@swc/wasm-web';
import swcWasmUrl from '@swc/wasm-web/wasm_bg.wasm?url&no-inline';

import { rewriteAssetImportsForCanvas } from '@/features/code-editor/utils/assetImports';

import type { Options as SwcOptions } from '@swc/wasm-web';

const SWC_OPTIONS: SwcOptions = {
  jsc: {
    parser: {
      syntax: 'typescript',
      tsx: true,
    },
    target: 'es2015',
    transform: {
      react: {
        pragmaFrag: 'Fragment',
        throwIfNamespace: true,
        development: false,
        runtime: 'automatic',
      },
    },
  },
  module: {
    type: 'es6',
  },
} as const;

const getFallbackCompiledJs = (fallbackContentMessage: string) =>
  `// @error
import { jsx as _jsx } from "react/jsx-runtime";
export default function() {
    return /*#__PURE__*/ _jsx("div", {
        dangerouslySetInnerHTML: {
            __html: '<!-- ${fallbackContentMessage} -->'
        }
    });
}
`;

const useCompileJavaScript = (): {
  isJavaScriptCompilerReady: boolean;
  compileJavaScript: (
    code: string,
    fallbackContentMessage?: string,
    options?: {
      componentId?: string;
      manifestAssetNames?: string[];
    },
  ) => { code: string; error?: string };
} => {
  const [isSwcInitialized, setIsSwcInitialized] = useState(false);

  useEffect(() => {
    const initializeSwc = async () => {
      try {
        // Vite resolves the WASM URL in development and hashes it in builds.
        await initSwc({ module_or_path: swcWasmUrl });
        setIsSwcInitialized(true);
      } catch (error) {
        console.error('Failed to initialize SWC:', error);
      }
    };
    initializeSwc();
  }, []);

  const compileJavaScript = useCallback(
    (
      code: string,
      fallbackContentMessage?: string,
      options?: {
        componentId?: string;
        manifestAssetNames?: string[];
      },
    ): { code: string; error?: string } => {
      if (!isSwcInitialized) {
        return { code: '', error: 'JavaScript compiler is not initialized' };
      }
      try {
        const { code: compiledCode } = transformSync(
          rewriteAssetImportsForCanvas(code, options),
          SWC_OPTIONS,
        );
        return { code: compiledCode };
      } catch (error) {
        console.error('Failed to compile:', error);
        return {
          code: fallbackContentMessage
            ? getFallbackCompiledJs(fallbackContentMessage)
            : '// @error',
          error: `Failed to compile: ${error}`,
        };
      }
    },
    [isSwcInitialized],
  );

  return { isJavaScriptCompilerReady: isSwcInitialized, compileJavaScript };
};

export default useCompileJavaScript;
