// @vitest-environment node
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { build } from 'vite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { emitImportMap, publicImports } from './import-map.js';

const execute = promisify(execFile);
const project = path.resolve(import.meta.dirname, '..');
const astroCli = path.join(
  path.dirname(fileURLToPath(import.meta.resolve('astro/package.json'))),
  'bin/astro.mjs',
);

async function buildAstro(projectCopy) {
  await execute(process.execPath, [astroCli, 'build'], { cwd: projectCopy });
  await execute(process.execPath, ['extract-hydration-script.js'], {
    cwd: projectCopy,
  });
  const dist = path.join(projectCopy, 'dist');
  const readJson = async (file) =>
    JSON.parse(await fs.readFile(path.join(dist, file), 'utf8'));
  const { imports } = await readJson('import-map.json');
  const manifest = await readJson('.vite/manifest.json');
  return { dist, imports, manifest };
}

it('ships matching manifests and updates affected URLs when an Astro dependency changes', async () => {
  // Keep the copy under the workspace so it resolves the same dependencies.
  const cache = path.join(project, '.cache');
  await fs.mkdir(cache, { recursive: true });
  const scratch = await fs.mkdtemp(path.join(cache, 'asset-build-'));
  try {
    const projectCopy = path.join(scratch, 'packages/astro-hydration');
    await fs.mkdir(path.join(projectCopy, 'build'), { recursive: true });
    await fs.copyFile(
      path.resolve(project, '../../tsconfig.json'),
      path.join(scratch, 'tsconfig.json'),
    );
    await Promise.all(
      [
        'astro.config.mjs',
        'build/import-map.js',
        'extract-hydration-script.js',
        'package.json',
        'src',
        'tsconfig.json',
      ].map((file) =>
        fs.cp(path.join(project, file), path.join(projectCopy, file), {
          recursive: true,
        }),
      ),
    );

    const { dist, imports, manifest } = await buildAstro(projectCopy);
    const hydrationData = '@drupal-canvas/astro-hydration/hydration-data';
    expect(Object.keys(imports)).toEqual(
      expect.arrayContaining([
        'preact',
        'preact/hooks',
        'react/jsx-runtime',
        'react',
        'react-dom',
        'react-dom/client',
        'clsx',
        'class-variance-authority',
        'tailwind-merge',
        'drupal-jsonapi-params',
        'swr',
        '@tailwindcss/typography',
        'drupal-canvas',
        'drupal-canvas/react',
        '@/lib/FormattedText',
        'next-image-standalone',
        '@/lib/utils',
        '@drupal-api-client/json-api-client',
        '@/lib/jsonapi-utils',
        '@/lib/drupal-utils',
        hydrationData,
      ]),
    );
    expect(publicImports).not.toHaveProperty(hydrationData);
    expect(imports['react-dom']).toBe(imports.react);
    expect(imports['react-dom/client']).toBe(imports.react);
    expect(imports[hydrationData]).toBe(
      `./${manifest['src/lib/hydration-data.ts'].file}`,
    );

    const files = new Set(Object.values(manifest).map(({ file }) => file));
    for (const url of Object.values(imports)) {
      expect(url).toMatch(/^\.\/.+[.-][\w-]{8,}\.js$/);
      expect(files).toContain(url.slice(2));
    }
    for (const [key, extension] of [
      ['src/lib/canvas-client.ts', 'js'],
      ['src/lib/preact-render-to-string.ts', 'js'],
      ['src/hydration.ts', 'js'],
      ['style.css', 'css'],
    ]) {
      expect(manifest[key]?.file, key).toMatch(
        new RegExp(`[.-][\\w-]{8,}\\.${extension}$`),
      );
    }
    await Promise.all(
      [...files].map((file) => fs.access(path.join(dist, file))),
    );

    const variant = await fs.readFile(
      path.join(dist, imports['class-variance-authority']),
      'utf8',
    );
    expect(variant).toMatch(/\bfrom\s*['"]clsx['"]/);

    await fs.appendFile(
      path.join(projectCopy, 'src/lib/hydration-data.ts'),
      '\nexport const buildTestRevision = 1;\n',
    );
    const rebuilt = await buildAstro(projectCopy);
    expect(rebuilt.imports[hydrationData]).toBe(
      `./${rebuilt.manifest['src/lib/hydration-data.ts'].file}`,
    );
    expect(rebuilt.imports[hydrationData]).not.toBe(imports[hydrationData]);
    expect(rebuilt.imports.preact).toBe(imports.preact);

    const stub = rebuilt.manifest['src/components/Stub.jsx'].file;
    expect(stub).not.toBe(manifest['src/components/Stub.jsx'].file);
    expect(await fs.readFile(path.join(dist, stub), 'utf8')).toContain(
      path.basename(rebuilt.imports[hydrationData]),
    );
  } finally {
    await fs.rm(scratch, { recursive: true, force: true });
  }
}, 60_000);

let root;

beforeEach(async () => {
  root = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), 'canvas-import-map-')),
  );
  await fs.writeFile(
    path.join(root, 'entry.js'),
    "globalThis.component = import('./component.js');",
  );
  await fs.writeFile(
    path.join(root, 'component.js'),
    'export const value = 42;',
  );
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

const buildImportMap = (sources, plugins = []) =>
  build({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [
      ...plugins,
      emitImportMap({ sources, root, importer: path.join(root, 'entry.js') }),
    ],
    build: {
      write: false,
      rolldownOptions: {
        input: path.join(root, 'entry.js'),
      },
    },
  });

describe('import map plugin', () => {
  it('maps aliases to the same emitted hashed chunk using only dist-relative URLs', async () => {
    const result = await buildImportMap({
      example: './component.js',
      alias: './component.js',
    });
    const importMap = result.output.find(
      (output) => output.fileName === 'import-map.json',
    );
    const { imports } = JSON.parse(importMap.source);
    expect(imports).toEqual({
      example: expect.stringMatching(/^\.\/assets\/component-[\w-]+\.js$/),
      alias: imports.example,
    });
    expect(result.output).toContainEqual(
      expect.objectContaining({
        type: 'chunk',
        fileName: imports.example.slice(2),
        facadeModuleId: path.join(root, 'component.js'),
      }),
    );
  });

  it('fails when an alias resolves to a module that the build did not emit', async () => {
    await fs.writeFile(path.join(root, 'unused.js'), 'export const value = 1;');
    await expect(buildImportMap({ missing: './unused.js' })).rejects.toThrow(
      'Import-map entry "missing" has no emitted JavaScript entry chunk.',
    );
  });

  it('fails when an alias cannot resolve to a bundled module', async () => {
    await expect(buildImportMap({ missing: './missing.js' })).rejects.toThrow(
      'Import-map entry "missing" does not resolve to a bundled module.',
    );
  });

  it.each([
    '../outside.js',
    '/absolute.js',
    'https://example.com/external.js',
    'node_modules/package.js',
    'assets/../outside.js',
    'assets\\outside.js',
    'module.js?version=1.js',
    'module.js#fragment.js',
    'component.css',
  ])('rejects invalid emitted target %s', async (fileName) => {
    const changeChunkPath = {
      name: 'test-invalid-output-path',
      generateBundle(_options, bundle) {
        const chunk = Object.values(bundle).find(
          (output) =>
            output.type === 'chunk' &&
            output.facadeModuleId === path.join(root, 'component.js'),
        );
        chunk.fileName = fileName;
      },
    };
    await expect(
      buildImportMap({ example: './component.js' }, [changeChunkPath]),
    ).rejects.toThrow('Import-map entry "example" has an invalid output path');
  });
});
