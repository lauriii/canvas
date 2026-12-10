---
'@drupal-canvas/cli': patch
---

Keep a page template prop that links to the URL of the page being viewed
(`{"sourceType": "host-entity-url"}`) when pulling, and accept it when
validating and pushing. Before, `pull` dropped it, so a later `push` removed the
link.
