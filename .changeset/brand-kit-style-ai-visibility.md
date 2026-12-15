---
'@drupal-canvas/cli': patch
'@drupal-canvas/workbench': patch
---

Accept a style's `ai` flag and its `ai_hidden` option IDs under `styles` in
`canvas.brand-kit.json`, so `canvas pull` and `canvas push` round-trip the
styles and options a site hides from the AI assistant in Brand kit > Styles.
