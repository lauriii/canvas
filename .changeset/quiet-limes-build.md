---
"@drupal-canvas/cli": patch
---

Remove the unused legacy CLI build pipeline and its `@swc/wasm` dependency,
and avoid installing a second copy of the already bundled
`tailwindcss-in-browser` to reduce the CLI's install size.
