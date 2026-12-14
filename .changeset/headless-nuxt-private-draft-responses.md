---
"@drupal-canvas/headless-nuxt": patch
---

Send draft responses with `Cache-Control: private, no-store`. The Nuxt module's
response hook and Nitro error handler now mark the responses they process when
the request carries a draft cookie or the response sets one, including thrown
errors, expired or invalid sessions, and draft activation and exit.
