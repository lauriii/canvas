---
"@drupal-canvas/cli": patch
---

`canvas agents-context content-templates` reads both forms of the prop source suggestions response. Drupal Canvas now sends the suggestions for the props of a component in the `props` key, next to the field candidates of the suggested adapters, each of which it sends once. An earlier Drupal Canvas sends the suggestions at the top level, and the command still reads that form. A response in any other form now fails the command with a message, instead of writing a `prop-sources.json` without suggestions.

Update the CLI before or together with the Drupal Canvas module: an earlier version of the CLI finds no suggestions in the new response. It writes an empty `prop-sources.json` and reports success.
