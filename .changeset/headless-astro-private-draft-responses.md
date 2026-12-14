---
"@drupal-canvas/headless-astro": patch
---

Send draft responses with `Cache-Control: private, no-store`. The middleware
registered by `canvas()` now marks the responses it processes when the request
carries a draft cookie or the response sets one, including expired or invalid
sessions and draft activation and exit.
