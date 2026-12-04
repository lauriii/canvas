---
"@drupal-canvas/cli": patch
---

`canvas agents-context content-templates` also writes `prop-transforms.json`: the transforms that Drupal Canvas offers for each prop of a content template component, with the fields and the literal templates that their inputs take, the catalog of the adapters, and how a transform is stored, including the chain link rule by which the editor reads a stored transform as a list of steps. `prop-sources.json` still lists the fields only.
