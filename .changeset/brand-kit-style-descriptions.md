---
'@drupal-canvas/cli': patch
'@drupal-canvas/workbench': patch
---

Accept a style's `description` and its options' `descriptions` under `styles`
in `canvas.brand-kit.json`, so `canvas pull` and `canvas push` round-trip the
usage guidance a site sets in Brand kit > Styles.
