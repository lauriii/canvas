---
"@drupal-canvas/headless-next": patch
---

Document caching of public pages. Routes that fetch public content are no
longer forced into dynamic rendering: a route can set `revalidate` to cache
public pages, or `dynamic = 'force-dynamic'` to render every request. For
dynamic routes using this setup, also provide `generateStaticParams()`. A route
without a dynamic segment that sets neither is prerendered at build time. A
root-layout `CanvasRuntime` also renders for build-time prerendered routes such
as `/_not-found`, which then need `CANVAS_SITE_URL` at build time.
