import { defineConfig } from 'astro/config';
import preact from '@astrojs/preact';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { esmExternalRequirePlugin } from 'rolldown/plugins';
import { normalizePath } from 'vite';
import { emitImportMap, internalImports } from './build/import-map.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(import.meta.url);
const pkg = require('./package.json');

// The import-map plugin resolves these package modules before client bundling.
// Reuse its public aliases when package-internal sibling imports stay external.
const drupalCanvasImportMapSpecifiers = new Map();

/**
 * Resolves a `drupal-canvas` package-internal relative import to its bare
 * import map specifier.
 *
 * @param {string} source
 *   The import specifier, e.g. `./drupal-utils.js`.
 * @param {string | undefined} importer
 *   The importing module's resolved path.
 *
 * @return {string | null}
 *   The bare specifier, or `null` when this is not a `drupal-canvas`
 *   cross-subpath import.
 */
const resolveDrupalCanvasSubpath = (source, importer) => {
  // Only rewrite relative imports originating from within the drupal-canvas
  // package.
  if (!importer || !source.startsWith('.') || !importer.includes('/drupal-canvas/dist/')) {
    return null;
  }
  const resolved = normalizePath(path.resolve(path.dirname(importer), source));
  const specifier = drupalCanvasImportMapSpecifiers.get(resolved);
  // Don't rewrite a file to its own specifier; only rewrite cross-subpath
  // imports. Internal chunks not listed above (e.g. `migration-*.js`) stay
  // relative: they are not import map entries.
  if (!specifier || importer === resolved) {
    return null;
  }
  return specifier;
};


// Import map entries for Canvas's own use, not for Code Components, which
// the island client renderer imports by these specifiers. The generated
// import map and externalizer share the same declarations.
// @see docs/adr/0024-import-map-entries-for-canvas-own-use.md
// @see \Drupal\canvas\GlobalImports::getImportMap()
const internalImportMapSpecifiers = new Set(Object.keys(internalImports));

/**
 * Keeps import map libraries external in Astro's client build.
 */
const externalizeImportMapLibraries = () => ({
  name: 'canvas-externalize-import-map',
  options(options) {
    // Only externalize in the client build; the server/prerender builds must
    // bundle these so Astro can render the island markup.
    if (this.environment?.name !== 'client') {
      return null;
    }
        // @see src/features/code-editor/Preview.tsx
        // @see src/Plugin/Canvas/ComponentSource/JsComponent.php
        const isExternal = (id, parent) => {
          // @see docs/adr/0008-astro-hydration-bundled-dependencies-as-external.md
          // Libraries in the import map need special handling when imported from
          // nested dependencies. Without this, Rollup creates shared chunks with
          // relative imports (e.g., ./clsx.js) that bypass import-map overrides.
          // Marking them external keeps their bare specifiers.
          const buildOnly = pkg.canvas?.buildOnly ?? [];
          const importMapLibraries = Object.keys(pkg.dependencies)
            .filter(dep => !buildOnly.includes(dep));

          // Check if id matches an import map library. Handle:
          // - Bare specifiers: "clsx", "preact"
          // - Subpath imports: "preact/hooks", "drupal-canvas/utils"
          // - Full paths: ".../node_modules/clsx/dist/clsx.mjs"
          const matchedLibrary = importMapLibraries.find(lib =>
            id === lib ||
            id.startsWith(`${lib}/`) ||
            id.includes(`/node_modules/${lib}/`)
          );

          if (matchedLibrary) {
            // The island client renderer must share the page's `drupal-canvas`
            // and `preact` module instances with Code Components, so its
            // imports stay bare and resolve through the import map.
            if (parent?.includes(path.resolve(__dirname, 'src/lib/canvas-client.ts'))) {
              return true;
            }
            // Bundle if imported directly from astro-hydration source.
            if (parent?.includes(path.resolve(__dirname, 'src/'))) {
              return false;
            }
            // Preact subpaths are separate output chunks (each with its own
            // import map entry). Their internal imports must use bare specifiers
            // so they share the import map's module instances. This applies to:
            // - Cross-subpath imports within preact itself (e.g., hooks → preact)
            // - The @astrojs/preact client directive importing preact
            // Without this, relative imports (e.g., ./preact.module.js) bypass
            // import-map overrides and can load a separate Preact instance.
            if (matchedLibrary === 'preact' &&
                (parent?.includes('/node_modules/preact/') || parent?.includes('/node_modules/@astrojs/preact/')) &&
                (id === 'preact' || id === 'preact/hooks' || id === 'preact/compat')) {
              return true;
            }
            // Bundle if it's an internal import within the same package (e.g.,
            // swr/dist/_internal imported by swr/dist/index).
            if (parent?.includes(`/node_modules/${matchedLibrary}/`)) {
              return false;
            }
            // Bundle if imported from a build-only package (e.g., astro
            // importing a shared dependency).
            if (buildOnly.some(pkg => parent?.includes(`/node_modules/${pkg}/`))) {
              return false;
            }
            // Bundle if parent is a Vite/Rollup wrapper (e.g., ?commonjs-es-import).
            if (parent?.includes('?')) {
              return false;
            }
            // Mark as external so it uses the import map.
            return true;
          }

          return false;
        };
    options.external = isExternal;
    return options;
  },
  resolveId: {
    // Run before the default resolver so the specifier stays bare.
    order: 'pre',
    handler(source, importer) {
      if (this.environment?.name !== 'client') {
        return null;
      }
      // Skip virtual modules.
      if (source.startsWith('\0')) {
        return null;
      }
      if (internalImportMapSpecifiers.has(source)) {
        return { id: source, external: true };
      }
      const specifier = resolveDrupalCanvasSubpath(source, importer);
      return specifier ? { id: specifier, external: true } : null;
    },
  },
});

/**
 * Converts `require()` of import-mapped specifiers into ESM imports, keeping
 * them external so they resolve through the import map. Needed since
 * Rolldown bundles CJS dependencies (e.g. `use-sync-external-store`, a `swr`
 * dependency) by wrapping them with a runtime `require()`.
 */
const esmExternalRequireImportMapSpecifiers = () => {
  const plugin = esmExternalRequirePlugin({
    // React is kept external so Astro's bundler doesn't bundle it. This way if a
    // module (e.g., lib/astro-hydration/src/lib/swr.ts) imports React, our import
    // maps will handle the module resolution, which will take care of aliasing to
    // `preact/compat`. This ensures that imports in the code of code components as
    // well as in bundled packages can be mapped to the same module. (An alternative
    // would be to use the `compat` option of the @astrojs/preact plugin, but it
    // doesn't produce a bundle that can work in both code components and bundled
    // packages.)
    external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'],
  });
  plugin.applyToEnvironment = (environment) => environment.name === 'client';
  return plugin;
};

/**
 * Emits Vite's native asset manifest for Drupal's library and import-map lookup.
 */
const enableClientManifest = () => ({
  name: 'canvas-asset-manifest',
  configEnvironment(name) {
    // Astro reconstructs the client build options, so enable its manifest in
    // this hook after Astro has applied that configuration.
    if (name === 'client') {
      return { build: { manifest: true } };
    }
  },
});

// https://astro.build/config
export default defineConfig({
  cacheDir: '../../.cache/astro',

  // Enable Preact to support Preact JSX components.
  integrations: [preact()],
  vite: {
    plugins: [enableClientManifest(), emitImportMap({ drupalCanvasImportMapSpecifiers }), externalizeImportMapLibraries(), esmExternalRequireImportMapSpecifiers()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, 'src/'),
      },
    },
  },
});
