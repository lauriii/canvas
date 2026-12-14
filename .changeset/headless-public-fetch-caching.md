---
"@drupal-canvas/headless": minor
---

Leave caching of public requests to the runtime. `fetchPage()`,
`fetchEntity()`, and the site-data lookup behind `getClient()` no longer send
anonymous requests with `cache: 'no-store'`; requests carrying a draft session's
token still do. The preview context is read from the request URL only while a
draft session is live, so public renders no longer use request-time APIs.
