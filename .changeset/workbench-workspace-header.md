---
"@drupal-canvas/workbench": minor
---

Send the `X-Canvas-Workspace: live` header with content template draft previews and content entity reference previews, so that previews show published site content instead of unpublished Canvas drafts.

- Canvas module versions that require the header answer 400 to requests without it. Older versions ignore it.
