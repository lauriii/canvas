# @drupal-canvas/headless-next

Next.js adapter for the Drupal Canvas Headless SDK.

It gives a Next.js app draft preview bound to the editing user, in-place session
renewal inside the Canvas editor frame, and the component metadata endpoint
Drupal Canvas registers the app's components from.

## Installation

```bash
npm install @drupal-canvas/headless-next
```

Set the `CANVAS_SITE_URL` environment variable to your Drupal site URL.

## Usage

**1. next.config.ts** — the config wrapper generates the component manifest at
build time. It no longer sends a static CSP header; mount the request-time
helper in step 2 as well:

```ts
import { withCanvas } from '@drupal-canvas/headless-next/config';

export default withCanvas();
```

**2. Request-time CSP (required)** — create `proxy.ts` for Next.js 16, at the
same level as `app` or `pages` (inside `src` when applicable):

```ts
export { canvasMiddleware as default } from '@drupal-canvas/headless-next/middleware';
```

For **Next.js 15**, put the same export in **`middleware.ts`**. Use an
exports-aware TypeScript `moduleResolution` such as `bundler`, and follow
`pageExtensions` if customized. Without a matcher this runs on every request;
any matcher you add must cover all document/preview routes. Verify deployed
headers: omitting this setup means Canvas supplies no framing policy.

If the app already has middleware/proxy or a CSP, compose on the same response:

```ts
// proxy.ts (Next.js 16); name the file middleware.ts for Next.js 15.
import { NextResponse } from 'next/server';
import { applyCanvasHeaders } from '@drupal-canvas/headless-next/middleware';

import type { NextRequest } from 'next/server';

export default function handler(request: NextRequest) {
  const response = NextResponse.next();
  // Supply your COMPLETE existing CSP here, including any path-specific rules.
  response.headers.set('Content-Security-Policy', "default-src 'self'");
  return applyCanvasHeaders(request, response);
}
```

**Migration:** move your complete CSP from `next.config.headers()` onto the
response passed to `applyCanvasHeaders`. `withCanvas()` rejects static CSP rules
because header layers can replace, rather than merge, policies. Other static
headers and report-only CSP are unchanged. The helper preserves other directives
and leaves application-owned `frame-ancestors` authoritative. Do not overwrite
the result in a later handler. Reconcile hosting/CDN CSP separately: the helper
cannot see it, and multiple policies intersect.

By default, `frame-ancestors` admits `'self'`, the `CANVAS_SITE_URL` origin and
the draft-session editor origin. Set `CANVAS_EDITOR_ORIGINS` to a comma- or
whitespace-separated list of HTTP(S) URLs to replace both defaults. An empty or
entirely invalid list admits only `'self'`. Origins are normalized and
deduplicated; credentials, wildcards and literal IPv6 are rejected. For IPv6,
use a DNS hostname. This controls embedding, not draft authorization.

Both variables are read from server `process.env` per request. Restart
self-hosted `next start` with updated environment values; rebuilding is not
needed unless values are embedded, for example through `next.config.env`. For
hosts that embed environment settings, rebuild/redeploy and verify headers
rather than assuming a settings change updates the running deployment.

**3. Route files** — mount the handlers, one file per route:

```ts
// app/api/draft/route.ts
import { createDraftRouteHandlers } from '@drupal-canvas/headless-next';

export const GET = createDraftRouteHandlers().draft.GET;
```

```ts
// app/api/draft/renew/route.ts
import { createDraftRouteHandlers } from '@drupal-canvas/headless-next';

export const POST = createDraftRouteHandlers().draftRenew.POST;
```

```ts
// app/api/disable-draft/route.ts
import { createDraftRouteHandlers } from '@drupal-canvas/headless-next';

export const POST = createDraftRouteHandlers().disableDraft.POST;
```

```ts
// app/api/canvas/components/route.ts
import { createComponentMetadataHandler } from '@drupal-canvas/headless-next';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const { GET, OPTIONS } = createComponentMetadataHandler();
```

```tsx
// app/api/canvas/component-preview/page.tsx
export { default } from '@drupal-canvas/headless-next/ComponentPreviewPage';
```

```ts
// app/api/canvas/jsonapi/[[...path]]/route.ts
import { createDraftRouteHandlers } from '@drupal-canvas/headless-next';

export const { GET, HEAD, POST, PATCH, DELETE, OPTIONS } =
  createDraftRouteHandlers().jsonApiProxy;
```

The last route is the same-origin JSON:API proxy portable Code Components reach
Drupal through (see `@drupal-canvas/headless`); mount it at the path configured
by `CANVAS_JSONAPI_PROXY_PATH` (default `/api/canvas/jsonapi`).

**4. Root layout** — the `CanvasRuntime` server component supplies the request's
nonsecret JSON:API runtime configuration to every `CanvasComponentTree` below
it, so `useJsonApiClient()` works in registered components:

```tsx
// app/layout.tsx
import { CanvasRuntime } from '@drupal-canvas/headless-next/CanvasRuntime';

<CanvasRuntime>{children}</CanvasRuntime>;
```

`CanvasRuntime` resolves its configuration when it renders: it requires
`CANVAS_SITE_URL` and asks Drupal for the JSON:API prefix, falling back to the
configured prefix if Drupal is unreachable. In the root layout it also renders
for routes Next.js renders at build time, such as `/_not-found`, so the build
then requires `CANVAS_SITE_URL` and writes that configuration into those pages.
Rendering it around `CanvasComponentTree` in the Canvas routes instead limits
this to those routes. A Canvas route prerendered at build time still fetches
from Drupal during the build; a catch-all route whose `generateStaticParams()`
returns `[]` renders each page on its first request instead.

**5. Session banner** — a server component gathers the session state
(`getDraftData()`, `getDraftEditorOrigin()`, `isDraftSessionExpired()`) and
renders `<DraftSession>` from `@drupal-canvas/headless-next/client` with a
render prop that owns the banner markup.

**6. Component tree** — pass the json-render content returned by `fetchPage()`
to `<CanvasComponentTree>`:

```tsx
import { CanvasComponentTree } from '@drupal-canvas/headless-next/CanvasComponentTree';

<CanvasComponentTree
  tree={page.content}
  preview={page.isPreview}
  context={page.context}
/>;
```

`withCanvas()` generates a registry of every discovered component
implementation, and the renderer consumes it automatically. During development
the registry updates when components are added, removed, or renamed.

`CanvasComponentTree` keeps its `'use client'` boundary: registered components
render on the server for the initial HTML and hydrate in the browser, where
hooks and interactivity run. `context={page.context}` lets components read the
page and site data through `usePageContext()` and `useSiteContext()`; an
explicit `jsonApi` prop replaces the configuration `CanvasRuntime` supplies.

`page.context` also carries the translations of the components' interface
strings. To use the application's own dictionary instead, render
`TranslationsProvider` from `@drupal-canvas/headless-next` above the tree, and
around your component-preview page with a dictionary for the language you want
previews to show. See
[Interface translation](https://project.pages.drupalcode.org/canvas/headless/interface-translation).

### Server rendering and SWR

> **Required for SWR data in the initial HTML:** Server rendering a component
> does not run its SWR fetcher. In the server page, obtain a client with
> `await getClient()` and use it to prefetch the data. Pass that data as
> `fallback` to a client `SWRConfig` wrapper around `CanvasComponentTree`, using
> the same keys as the components' SWR hooks.

See the
[prefetch example in `@drupal-canvas/headless`](../headless/README.md#server-rendering-and-swr).
SWR fetches in the browser after hydration.

During server rendering the hook's client remains draft-aware so fallback data
renders and hydration matches, but **it performs no network requests in a draft
session**. Requests made through that client during server rendering fail with
`ServerRenderingDraftFetchError`; prefetch draft data with the SDK's
`getClient()` as described above. Public pages get a direct, unauthenticated
client.

## Data access

`getClient()` returns the draft-aware JSON:API client; `fetchPage()` fetches
Canvas-rendered content when available, plus route and document-head data, for a
path resolved through Drupal routing. Both are draft-session-aware. Render
`page.content` directly. Use `toNextMetadata(page.head)` from
`@drupal-canvas/headless-next` in `generateMetadata()`. Handle `PageRedirect`
before page rendering with `permanentRedirect()` for permanent redirects and
`redirect()` for other redirects.

Public requests leave caching to the route. `export const revalidate = 300` sets
the interval after which the next request triggers background regeneration
(Incremental Static Regeneration); it does not by itself make a route cached.
For on-demand ISR on a catch-all route that keeps Draft Mode, pair it with a
`generateStaticParams()` that returns `[]`: each public page is rendered on its
first request, then served from the cache.
`export const dynamic = 'force-dynamic'` renders every request. A route without
a dynamic segment that sets neither is prerendered once at build time. Draft
Mode requests always render per request, uncached.

The client's JSON:API prefix is resolved from the site's public site-data
endpoint (fetched once per server instance), so sites serving JSON:API from a
non-default prefix (e.g. `/api`) work without configuration. When that endpoint
is unreachable, the `CANVAS_JSONAPI_PREFIX` environment variable applies, then
the `/jsonapi` default; `CANVAS_JSONAPI_URL` sets a full upstream URL that takes
precedence over discovery. `getPublicClient()` and `getDraftClient()` are async
for the same reason: `await` them like `getClient()`. All three create the
shared `drupal-canvas` client (`createJsonApiClient()`), which deserializes
responses with `DefaultSerializer`.

`getJsonApiRuntimeConfig()` returns the nonsecret configuration browser clients
are created from; `CanvasRuntime` passes it down automatically, and
`handleJsonApiProxy(request)` is the proxy the `jsonApiProxy` route handlers
mount.

`fetchEntity({ type, id, viewMode })` renders one content entity without
page-level route or head data. Use it for embedded renders such as teaser cards,
passing `result.content` and `result.isPreview` to `<CanvasComponentTree>`.

`toNextMetadata()` maps the Canvas head entries that Next.js Metadata can
represent. It omits entries that Next.js Metadata cannot represent. Render
omitted entries as native head elements in the page or layout.
