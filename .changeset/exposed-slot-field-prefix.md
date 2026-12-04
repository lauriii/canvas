---
"@drupal-canvas/cli": patch
"@drupal-canvas/workbench": patch
---

Require the `canvas_slot_` prefix for every exposed slot field name in a content template spec, as Drupal Canvas does. Validation rejects an `exposedSlots` key without the prefix.
