import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizePath } from 'vite';

/**
 * Public aliases mapped to package specifiers or local build entry modules.
 *
 * Use a dynamic import in src/components/Stub.jsx to emit each target's chunk.
 * Add specifiers that Code Component builds should leave bare to
 * DRUPAL_CANVAS_EXTERNALS in packages/vite-compat/src/index.ts.
 */
export const publicImports = {
  preact: 'preact',
  'preact/hooks': 'preact/hooks',
  'react/jsx-runtime': './src/lib/jsx-runtime-default.js',
  react: 'preact/compat',
  'react-dom': 'preact/compat',
  'react-dom/client': 'preact/compat',
  clsx: 'clsx',
  'class-variance-authority': 'class-variance-authority',
  'tailwind-merge': 'tailwind-merge',
  'drupal-jsonapi-params': './src/lib/jsonapi-params.ts',
  swr: './src/lib/swr.ts',
  '@tailwindcss/typography': '@tailwindcss/typography',
  'drupal-canvas': 'drupal-canvas',
  'drupal-canvas/react': 'drupal-canvas/react',
  // Backward compatibility for exports moved into the drupal-canvas package.
  '@/lib/FormattedText': 'drupal-canvas/FormattedText',
  'next-image-standalone': 'drupal-canvas/next-image-standalone',
  '@/lib/utils': 'drupal-canvas/utils',
  '@drupal-api-client/json-api-client': 'drupal-canvas/jsonapi-client',
  '@/lib/jsonapi-utils': 'drupal-canvas/jsonapi-utils',
  '@/lib/drupal-utils': 'drupal-canvas/drupal-utils',
};

/**
 * Shared Canvas runtime modules that Code Components must not externalize.
 *
 * @see docs/adr/0024-import-map-entries-for-canvas-own-use.md
 */
export const internalImports = {
  '@drupal-canvas/astro-hydration/hydration-data':
    './src/lib/hydration-data.ts',
};

/**
 * Emits browser import-map targets from actual client chunks.
 *
 * Resolved Drupal package subpaths also supply the externalizer's aliases, so
 * relative sibling imports preserve the public import map's module instances.
 */
export const emitImportMap = ({
  sources = { ...publicImports, ...internalImports },
  root = fileURLToPath(new URL('../', import.meta.url)),
  importer = path.join(root, 'src/components/Stub.jsx'),
  drupalCanvasImportMapSpecifiers = new Map(),
} = {}) => {
  const resolvedSources = new Map();
  return {
    name: 'canvas-import-map',
    applyToEnvironment: (environment) => environment.name === 'client',
    async buildStart() {
      resolvedSources.clear();
      drupalCanvasImportMapSpecifiers.clear();
      for (const [specifier, source] of Object.entries(sources)) {
        const resolved = await this.resolve(
          source.startsWith('.') ? path.resolve(root, source) : source,
          importer,
        );
        if (!resolved || resolved.external) {
          this.error(
            `Import-map entry "${specifier}" does not resolve to a bundled module.`,
          );
        }
        resolvedSources.set(specifier, normalizePath(resolved.id));
        if (source === 'drupal-canvas' || source.startsWith('drupal-canvas/')) {
          drupalCanvasImportMapSpecifiers.set(
            normalizePath(resolved.id),
            specifier,
          );
        }
      }
    },
    generateBundle(_options, bundle) {
      const chunks = new Map(
        Object.values(bundle)
          .filter((output) => output.type === 'chunk')
          .map((chunk) => [
            chunk.facadeModuleId && normalizePath(chunk.facadeModuleId),
            chunk,
          ]),
      );
      const imports = {};
      for (const [specifier, source] of resolvedSources) {
        const chunk = chunks.get(source);
        if (!chunk) {
          this.error(
            `Import-map entry "${specifier}" has no emitted JavaScript entry chunk.`,
          );
        }
        // Only expose generated JavaScript inside dist. Reject traversal,
        // absolute paths, package installation paths, and URL suffixes.
        const segments = chunk.fileName.split('/');
        if (
          !chunk.fileName.endsWith('.js') ||
          segments.some(
            (segment) =>
              segment === 'node_modules' ||
              !/^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(segment),
          )
        ) {
          this.error(
            `Import-map entry "${specifier}" has an invalid output path "${chunk.fileName}".`,
          );
        }
        imports[specifier] = `./${chunk.fileName}`;
      }
      this.emitFile({
        type: 'asset',
        fileName: 'import-map.json',
        source: JSON.stringify({ imports }, null, 2),
      });
    },
  };
};
