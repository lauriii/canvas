---
'@drupal-canvas/cli': patch
---

`canvas push` now reports errors from the push lifecycle endpoints. If the CLI
can’t confirm completion, check the target site before retrying.
