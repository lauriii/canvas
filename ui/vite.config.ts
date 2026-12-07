import fs from 'fs';
import path from 'path';
import { defineConfig, loadEnv } from 'vite';
import svgr from 'vite-plugin-svgr';
import react from '@vitejs/plugin-react';

// https://vitejs.dev/config/

export default defineConfig(({ mode }) => {
  // https://vitejs.dev/config/#using-environment-variables-in-config
  const env = loadEnv(mode, process.cwd(), '');
  return {
    // Assets must resolve relative to the built files, including when Drupal
    // is installed in a subdirectory or the UI runs on its own.
    base: './',
    define: {
      __APP_ENV__: JSON.stringify(env.APP_ENV),
      // The browser-side translation extractor imports @babel/traverse, which
      // loads @babel/types and @babel/code-frame. Treat their environment flags
      // as unset in Vite dev/Cypress; client production builds also replace
      // process.env. Some flags are already compiled out of published Babel.
      'process.env.BABEL_8_BREAKING': 'undefined',
      'process.env.BABEL_TYPES_8_BREAKING': 'undefined',
      'process.env.FORCE_COLOR': 'undefined',
      'process.env.IS_PUBLISH': 'undefined',
    },
    plugins: [
      react(),
      svgr(),
      {
        name: 'copy-code-editor-preview',
        apply: 'build',
        buildStart() {
          // Preserve the iframe's bare imports while letting Vite hash the file
          // and record it in the manifest for Drupal.
          this.emitFile({
            type: 'asset',
            name: 'code-editor-preview.js',
            originalFileName: 'lib/code-editor-preview.js',
            source: fs.readFileSync(
              path.resolve(import.meta.dirname, 'lib/code-editor-preview.js'),
            ),
          });
        },
      },
    ],
    server: {
      // open: true,
      fs: {
        // Component tests using this vite config do not have this as a parent
        // directory. We disable strict so they can be served by Vite.
        strict: false,
      },
      origin: env.VITE_SERVER_ORIGIN || 'http://localhost:5173', // Origin for the generated asset URLs.
      headers: {
        // Allow the dev server to be accessed from any origin (unless it's
        // restricted by the VITE_SERVER_CORS_ALLOW_ORIGIN environment
        // variable), because development setups may vary.
        // These settings are insecure for production use.
        'Access-Control-Allow-Origin': env.VITE_SERVER_CORS_ALLOW_ORIGIN || '*',
        'Access-Control-Allow-Methods': 'GET',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Referrer-Policy': '*',
      },
    },
    build: {
      // Drupal resolves the UI entry point and its CSS through Vite's manifest.
      manifest: true,
      reportCompressedSize: false,
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, './src'),
        '@assets': path.resolve(import.meta.dirname, './assets'),
        '@experimental': path.resolve(import.meta.dirname, '../experimental'),
        '@tests': path.resolve(import.meta.dirname, './tests'),
        '@drupal-canvas/astro-hydration': path.resolve(
          import.meta.dirname,
          '../packages/astro-hydration',
        ),
      },
    },
  };
});
