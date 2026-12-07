/**
 * Builds Astro's inline hydration setup and Canvas's island element together.
 * Vite hashes the final classic script and CSS and emits their native manifest.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const root = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(root, 'dist');
const manifestPath = path.join(outDir, '.vite', 'manifest.json');
const astroManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const html = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gm)]
  .map((match) => match[1].trim())
  .join('\n');

await build({
  root,
  configFile: false,
  publicDir: false,
  plugins: [
    {
      name: 'canvas-astro-hydration-setup',
      resolveId(id) {
        if (id === 'virtual:astro-hydration') {
          return '\0virtual:astro-hydration';
        }
      },
      load(id) {
        if (id === '\0virtual:astro-hydration') {
          return scripts;
        }
      },
    },
  ],
  build: {
    outDir,
    emptyOutDir: false,
    manifest: true,
    lib: {
      entry: path.join(root, 'src/hydration.ts'),
      formats: ['iife'],
      name: 'CanvasHydration',
      cssFileName: 'hydration',
    },
    // Drupal loads this script synchronously in the header, before any island
    // markup or module scripts. Keep Astro's setup and Canvas's subclass in one
    // classic script, in their source import order.
    // Library builds use unhashed filenames by default, so set these explicitly.
    rolldownOptions: {
      output: {
        entryFileNames: '[name]-[hash].js',
        assetFileNames: '[name]-[hash][extname]',
      },
    },
  },
});

// Both builds emit Vite's native manifest schema. Retain Astro's entries when
// adding the classic hydration entry and its extracted stylesheet.
const hydrationManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
fs.writeFileSync(
  manifestPath,
  JSON.stringify({ ...astroManifest, ...hydrationManifest }, null, 2),
);
