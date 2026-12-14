---
"@drupal-canvas/headless-tanstack-start": patch
---

Send draft responses with `Cache-Control: private, no-store`. `cspMiddleware`
now marks the responses it processes when the request carries a draft cookie or
the response sets one, including expired or invalid sessions, draft activation
and exit, and the headers of draft-related errors thrown past it.
