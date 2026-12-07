# 26. Use bundler-generated content hashes and asset manifests

Date: 2026-11-23

## Status

Accepted

## Context

The release-wide query strings described in
[ADR-0008](0008-astro-hydration-bundled-dependencies-as-external.md) only version
asset URLs assembled by Drupal. A relative import such as `./chunk.js` can still
load a cached chunk from a previous build because its URL stays the same. A new
release also changes the URLs of assets whose contents stay the same.

Content hashes address both cache problems, but the generated filenames are
only known after the build. Drupal needs build metadata to find library assets
and their dependencies and to map bare import specifiers to emitted files.

## Decision

- Use Vite-generated content-hashed filenames for Canvas-shipped UI and Astro
  hydration assets. Let the bundler write references between generated files.
- Ship a native Vite `.vite/manifest.json` in each output directory. Resolve
  Drupal library assets by their source keys and use the manifest's dependency
  lists for module preloads.
- Generate `import-map.json` during the Astro hydration build to map bare
  specifiers to paths relative to the build output. Drupal converts those paths
  to site URLs and applies overrides. Keep imports that need overrides as bare
  specifiers. Register shared modules in SSR under their browser URLs so the
  import map and relative imports work on the server too.
- Preserve URLs supplied through import-map alter hooks unchanged. Hook
  implementations should manage asset cache invalidation using content-hashed
  filenames or version query strings.

## Consequences

- Changed files get new URLs. Files with stable hashes can stay cached across
  releases.
- Release artifacts must include the generated files and their manifests from
  the same build.
