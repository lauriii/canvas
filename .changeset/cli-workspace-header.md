---
"@drupal-canvas/cli": minor
---

Send the `X-Canvas-Workspace: live` header on every request, so that the CLI reads and writes the published site instead of unpublished Canvas drafts.

- Canvas module versions that require the header answer 400 to requests without it. Older versions ignore it.
