---
"@drupal-canvas/cli": patch
---

`canvas agents-context content-templates` reads the prop source suggestions from the `props` key of the suggestions response. Drupal Canvas now sends the suggestions for the props of a component next to the field candidates of the suggested adapters, each of which it sends once.
