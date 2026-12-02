# 25. Headless SDK: one frontend for several Drupal backends

Date: 2026-11-30

Issue: <https://git.drupalcode.org/project/canvas/-/work_items/3592072>

## Status

Proposed

## Context

A Canvas Headless app reads from one Drupal site, configured as `CANVAS_SITE_URL`. Every operation of the headless
SDK uses that site: page fetches, server-side JSON:API clients, the same-origin JSON:API proxy that browser code
calls, draft preview activation and renewal
([ADR-0014](0014-headless-draft-preview-user-bound-tokens-via-jwt-assertion-grant.md),
[ADR-0015](0015-headless-draft-preview-session-renewal-re-anchored-in-drupal-session.md)), component previews, and the
component metadata endpoint Drupal syncs the app's components from.

Organizations that run several Drupal sites want to serve them from one deployed frontend codebase: one app, several
brands. The sites may be separate installs or separate domains of one install. The SDK therefore has to choose a
Drupal backend per request. Five properties of the existing design and of the supported frameworks shape how.

**Requests carry different information.** A public page request has a page URL. A request from browser code to the
JSON:API proxy has no page URL. Draft activation and component sync arrive from the Canvas editor with a
Drupal-signed assertion. After activation, a preview page request looks like any public page request.

**Preview URLs from different sites collide.** Drupal builds a preview URL from the first frontend URL on its
**Headless frontends** list, `/api/draft`, and an assertion whose `path` claim holds the entry path. The entry path is
a Drupal path: the entity's alias when it has one, its canonical route path, such as `/node/1`, otherwise, and `/` for
page variants. Two sites that share a frontend produce identical page URLs for paths such as `/node/1` or `/about`.
Nothing in a preview page request identifies the site whose editor opened it, except the draft session cookie
written at activation.

**Assertions are verified only by the site that signed them.** The app verifies an assertion by redeeming it. Before
redemption, its claims are unverified input: they may choose where the app redeems it, but they authenticate nothing.
The `renewUrl` claim is the absolute URL of the signing site's renewal route as the editor's browser reaches it,
including the install path and, when the editor works in a language with a path prefix, that prefix. The `iss` claim
is the site UUID.

**Tokens do not travel between installs.** The draft session is plain JSON in a partitioned cookie
([ADR-0016](0016-headless-draft-preview-embedded-draft-state-in-partitioned-cookies.md)), which the browser's owner
can edit. Simple OAuth treats an access token missing from its own database as revoked, even when its signature
verifies. A token issued by one install is therefore rejected by every other install, and a token presented to
another domain of the same install grants the same user the same access.

**Frameworks expose the page URL differently.** Next.js server components have no request URL. Nuxt, TanStack Start,
and Angular load page data through a separate server request, such as an API route or a server function, whose URL
is not the page URL. Behind a reverse proxy, the public hostname reaches the app only in the `Host` header or in
forwarded headers set by the proxy, and which of these a framework trusts is deployment configuration.

## Decision

### Summary

1. An app with one backend keeps `CANVAS_SITE_URL` and needs no new code.
2. An app with several backends lists them in a **catalog** keyed by stable ids. The app never contacts a backend
   that is not in the catalog.
3. For public pages, an app-provided **provider** maps the page URL to a catalog id.
4. Rendered component trees carry their backend id, and browser data requests send it to the JSON:API proxy, which
   looks it up in the catalog.
5. Flows the Canvas editor starts are matched to a catalog entry by the assertion's `renewUrl` claim.
6. Previews follow the draft session, which records the backend that issued it. The provider is not consulted.

| Request                                        | Backend comes from                                        |
| ---------------------------------------------- | --------------------------------------------------------- |
| Page render without a draft session            | The provider, given the page URL                          |
| Page render in draft mode with a bound session | The draft session                                         |
| Component preview                              | The draft session                                         |
| JSON:API proxy request                         | The backend id in the request, looked up in the catalog   |
| Draft activation                               | The CMS that signed the assertion, matched in the catalog |
| Component metadata request                     | The CMS that signed the assertion, matched in the catalog |
| Session renewal                                | The draft session                                         |

### Example

An app serves `brand-a` from `https://cms-a.example` and `brand-b` from `https://cms-b.example`. Both Drupal sites
register `https://app.example` as their frontend. The provider returns `brand-b` for paths under `/brand-b/` and
`undefined` otherwise, and `brand-a` is the default.

- A visitor opens `https://app.example/brand-b/news`. The provider returns `brand-b`, so the page is fetched from
  `cms-b.example`, and the rendered tree carries the id `brand-b`.
- A code component on that page calls `useJsonApiClient()` and fetches articles. The request goes to
  `/api/canvas/jsonapi/node/article?_canvas_backend=brand-b`, and the proxy forwards it to `cms-b.example`.
- A brand-b editor opens a preview of node 1. Drupal B loads `https://app.example/api/draft?assertion=…`. The
  assertion's `renewUrl` starts with `https://cms-b.example`, so the app redeems it at `cms-b.example` and writes a
  draft session that records `brand-b`. The app then redirects to `/node/1`.
- For `/node/1`, the provider would return the default, `brand-a`. Draft mode is on, so the page uses the session's
  backend instead and shows brand-b's draft. Visitors to `/node/1` still see brand-a's page.

### Configuration

#### One backend

An app with one backend keeps the existing configuration: `CANVAS_SITE_URL` and the optional `CANVAS_JSONAPI_PREFIX`,
`CANVAS_JSONAPI_URL`, and `CANVAS_JSONAPI_SITE_URL`. Catalogs, providers, and backend ids do not apply to it. The rest
of this decision describes apps with several backends unless it says otherwise.

#### The catalog

The catalog lists every Drupal backend the app may contact:

```ts
export const drupalBackends = {
  'brand-a': { baseUrl: 'https://cms-a.example' },
  'brand-b': { baseUrl: 'https://cms-b.example', apiPrefix: 'api' },
};
```

An entry has these fields:

- `baseUrl` (required): where the app's server reaches the Drupal site, as origin plus install path. It is the only
  address the SDK sends requests to for that backend.
- `apiPrefix`, `jsonApiUrl`, and `jsonApiSiteUrl` (optional): the JSON:API settings that the `CANVAS_JSONAPI_*`
  environment variables provide for one backend. The JSON:API prefix is still discovered from each backend's
  site-data endpoint and cached per backend, with `apiPrefix` as the fallback.
- `editorUrls` (optional): where editors' browsers reach the Drupal site. An entry lists them only when they differ
  from `baseUrl`, typically because the app's server uses an internal address. Editor URLs identify flows the editor
  starts and default framing origins. They are never a destination.

Ids are written into rendered pages and draft sessions and looked up again on later requests. They consist of
lowercase letters, digits, hyphens, and underscores, start with a letter or a digit, and are expected to stay stable
across deployments.

Nothing from the environment is merged into catalog entries. With a catalog registered, the SDK ignores
`CANVAS_SITE_URL`, which other tools such as the Canvas CLI may still read, and registration fails when any
`CANVAS_JSONAPI_*` variable is set. An app that wants backend URLs per environment reads its own variables while
building the catalog. The JSON:API proxy path, `CANVAS_JSONAPI_PROXY_PATH`, is a frontend setting rather than a
backend setting and stays in the environment.

Consider defining the catalog in shared JSON configuration, such as a `sites` object in `canvas.config.json` or a
separate `canvas.sites.json`, so the CLI can also use it to manage code components across multiple sites, including
non-headless setups. The storage format remains an implementation consideration, not a requirement of this decision.

#### The provider

The provider is app code that selects the backend for a public page. It receives the page URL and returns a catalog
id or `undefined`:

```ts
type DrupalBackendProvider = (context: {
  url: URL;
}) => string | undefined | Promise<string | undefined>;

export const drupalBackendProvider: DrupalBackendProvider = ({ url }) => {
  if (url.hostname === 'brand-b.example') {
    return 'brand-b';
  }
  if (url.pathname === '/brand-b' || url.pathname.startsWith('/brand-b/')) {
    return 'brand-b';
  }
  return undefined;
};
```

It receives nothing else: no request headers and no cookies. The rule is the app's: the hostname, a path prefix, or
both. Because a proxy that terminates TLS hides the original scheme, rules should not depend on it.

| Provider returns                    | Result                                                       |
| ----------------------------------- | ------------------------------------------------------------ |
| An id in the catalog                | That backend serves the request.                             |
| `undefined`, with a default backend | The default backend serves the request.                      |
| `undefined`, without a default      | Configuration error. Nothing is contacted.                   |
| An id that is not in the catalog    | Configuration error, never a fallback. Nothing is contacted. |
| The provider throws                 | The request fails.                                           |

#### Registration

The app registers the catalog and the provider in one call:

```ts
setDrupalBackendProvider(drupalBackendProvider, {
  backends: drupalBackends,
  // Optional.
  defaultBackend: 'brand-a',
});
```

`setDrupalBackendProvider()` is exported from `@drupal-canvas/headless/server` and re-exported by every framework
adapter. The registration is per server process: every process, worker, and replica calls it in startup code before
handling requests. [Framework integration](#framework-integration) lists the startup location for each framework.
Calling it again replaces the registration.

Registration validates the whole configuration and throws on the first problem, so a server never runs with a
partial catalog:

- Every id has the id format, and `defaultBackend`, when given, names an entry.
- Every `baseUrl` and editor URL is an absolute `http:` or `https:` URL without credentials, query, or fragment. It is
  normalized to origin plus install path without a trailing slash. Ports and IP literals are allowed.
- No two entries have editor URLs that could match the same renew URL (see
  [Recognizing the CMS](#recognizing-the-cms)).
- No `CANVAS_JSONAPI_*` environment variable is set.

For one backend, the same URL validation and normalization apply to `CANVAS_SITE_URL`.

### Public pages

#### The page URL

The provider's input is the page URL: the origin of the request the server is handling, plus the path of the page
being rendered. The origin always comes from the server's own request, so its hostname is whatever the framework and
the hosting deliver. The path comes from the page route. Where page data is loaded in a separate request, the page
path travels to that request as data, and the server combines it with that request's origin. Data requests from the
browser are same-origin, so their origin is the page's origin.

Page-level SDK calls (`fetchPage()`, `fetchEntity()`, `getClient()`, and `getJsonApiRuntimeConfig()`) take the page
URL as a `url` option. An adapter whose request is the page request fills it in. Otherwise the app passes it, and a
call without it fails rather than falling back to the default backend.

#### Rendered trees carry the backend id

The JSON:API runtime configuration gains a `backend` field holding the id of the backend the tree was rendered from.
Each tree receives the runtime configuration produced together with its page data. A runtime configuration supplied
once by a layout or a root route could keep the previous backend's id after client-side navigation, so with several
backends the page passes it to its tree.

The browser JSON:API client adds the reserved query parameter `_canvas_backend=<id>` to every proxy request. The id
goes in the URL rather than a header, so shared caches key public responses by backend without `Vary`. Code
components never see the id.

#### The JSON:API proxy

The proxy:

1. Reads `_canvas_backend` and removes it from the query forwarded upstream.
2. Rejects a missing id or an id that is not in the catalog with `400 Bad Request` before contacting anything. It
   never falls back to the default backend and never runs the provider.
3. Forwards the request to that entry's JSON:API base URL.
4. Attaches the draft session's token only when draft mode is on, the session is bound, and the session's backend is
   the requested id. Otherwise it forwards the request without credentials.

Caching is unchanged: responses to requests carrying a token are `private, no-store`, and public responses keep the
upstream cache headers. With one backend, the proxy removes `_canvas_backend` when present and otherwise ignores it.

A backend id in a request is routing data, not authentication. Anyone can send any id, but an id only names a backend
the app already trusts, and it carries no credential. Whether a token is sent is decided by the draft session.

### Editor flows

#### Recognizing the CMS

Draft activation and component metadata requests find their backend from the assertion's `renewUrl` claim:

1. An entry's editor URLs are its `editorUrls` when it lists any, and its `baseUrl` otherwise. A listed `editorUrls`
   replaces `baseUrl` for matching. One entry may list several editor URLs, for one install reachable at several
   addresses.
2. An editor URL matches when it is a prefix of the renew URL that ends at a path segment boundary. The remainder may
   include a language prefix.
3. When no entry matches, the request is rejected before the app contacts anything.
4. For component metadata requests, the `Origin` header must equal the matched editor URL's origin. Otherwise the
   request is rejected before redemption.
5. The assertion is redeemed at the matched entry's `baseUrl`, which verifies it. A new draft session records the
   entry.

| Editor URL              | Renew URL in the assertion                       | Result                                |
| ----------------------- | ------------------------------------------------ | ------------------------------------- |
| `https://cms-b.example` | `https://cms-b.example/canvas-headless/renew`    | Matches                               |
| `https://cms-b.example` | `https://cms-b.example/de/canvas-headless/renew` | Matches, with a language prefix       |
| `https://cms.example/b` | `https://cms.example/b/canvas-headless/renew`    | Matches, with an install path         |
| `https://cms.example/b` | `https://cms.example/bb/canvas-headless/renew`   | No match: not a path segment boundary |
| None                    | `https://other.example/canvas-headless/renew`    | Rejected, nothing contacted           |

A catalog in which one entry's editor URL is a path prefix of another entry's on the same origin, such as
`https://cms.example` and `https://cms.example/b`, could match both. Registration rejects it.

With one backend, assertions are redeemed at that backend, as before.

#### Previews follow the draft session

A draft session records the backend that issued it: the normalized `baseUrl` always, and the catalog id when the app
has several backends. A session is bound when its recorded backend still exists with the recorded `baseUrl`:

- With one backend, the recorded `baseUrl` equals the normalized `CANVAS_SITE_URL`.
- With several backends, the recorded id is in the catalog, and that entry's `baseUrl` equals the recorded one.

A session that is not bound, including one written without these fields, is treated as no session. The editor opens
the preview again to start a new one.

While draft mode is on and the session is bound, page renders and component previews use the session's backend, and
the provider is not consulted. This holds while the session's token is expired, so the renewal prompt appears on the
backend the editor is previewing. Renewal is continuation: the renewal assertion is redeemed at the session's backend.

A preview page's tree carries the session's backend id, so its data requests reach the same backend. A token is only
ever sent to the backend that issued it.

### Deployment rules

**Framing.** `CANVAS_EDITOR_ORIGINS` remains the explicit framing policy. When it is not set, the `frame-ancestors`
default of an app with several backends allows `'self'`, the origin of every catalog entry's editor URLs, and the
draft session's editor origin. The default for one backend is unchanged.

**Frontend URLs.** Each Drupal site registers a frontend URL that the app serves at its own base path. Sites may
register the same URL or different hostnames. They must not register the same hostname with different paths, such as
`https://app.example/brand-a` and `https://app.example/brand-b`. Drupal opens previews at the registered URL plus
`/api/draft` and treats the URL's path as the app's base path, while the app serves its draft routes at one base
path only.

**Public URLs.** Drupal paths, including entry paths, redirects, menu links, and links in formatted text, pass through
the SDK unchanged, so a page's public URL is a frontend host plus a Drupal path. One public URL maps to one backend:
whatever the provider returns for it. Each backend's public pages are expected to be distinguishable by the provider,
by hostname or by aliases under a distinct path prefix. Paths without an alias, such as `/node/1` and the front page
`/`, resolve to whichever backend the provider returns for them. Previews are not affected, because they follow the
draft session.

**Language domains.** Drupal's URL domain language negotiation remains unsupported for Canvas Headless. Backend
selection is a feature of the SDK and does not change how Drupal negotiates language.

### Framework integration

Draft activation, renewal, component metadata, component previews, and the JSON:API proxy run inside the SDK's
shared handlers, which each adapter already mounts. They select their backend from the assertion, the session, or
the request's backend id, with no app code. What differs per framework is where the app registers the catalog, where
the page URL comes from, and how each tree receives its runtime configuration.

| Framework      | Registration                        | Page URL                                                       | Runtime configuration   |
| -------------- | ----------------------------------- | -------------------------------------------------------------- | ----------------------- |
| Next.js        | `instrumentation.ts`                | Built by the page from `Host` and its route parameters         | Passed by the page      |
| Astro          | `src/middleware.ts`                 | The page request, filled in by the adapter                     | Read per page render    |
| Nuxt           | A Nitro plugin in `server/plugins/` | Built by the page data route from its origin and the path      | Returned with page data |
| TanStack Start | `src/server.ts`                     | Built by the page server function from its origin and the path | Returned with page data |
| Angular        | `src/server.ts`                     | Built by the Canvas page endpoint, filled in by the adapter    | Not applicable          |

#### Next.js

The catalog is registered in `register()` in `instrumentation.ts`. Next.js runs it once per server process before
handling requests, and not during `next build`. Registration is limited to the Node.js runtime:

```ts
// instrumentation.ts
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { setDrupalBackendProvider } = await import('@drupal-canvas/headless-next');
    const { drupalBackends, drupalBackendProvider } = await import('./drupal-backends');
    setDrupalBackendProvider(drupalBackendProvider, {
      backends: drupalBackends,
      defaultBackend: 'brand-a',
    });
  }
}
```

Server components have no request URL, so the catch-all page builds the page URL from the `Host` header and its own
route parameters. Client-side navigation requests the page's server components at the page's own URL, so `Host` is
the page's host there too. `generateMetadata()` and the page share one cached load, and the page passes the runtime
configuration to its tree, because the root layout is not rendered again on client-side navigation:

```tsx
// app/[[...slug]]/page.tsx
const loadPage = cache(async (path: string) => {
  const url = new URL(path, `https://${(await headers()).get('host')}`);
  const [page, jsonApi] = await Promise.all([
    fetchPage(path, { url }),
    getJsonApiRuntimeConfig({ url }),
  ]);
  return { page, jsonApi };
});

export default async function CatchAllPage({ params }: CatchAllPageProps) {
  const { page, jsonApi } = await loadPage(await getPath(params));
  // Not-found and redirect handling are unchanged.
  return <CanvasComponentTree tree={page.content} context={page.context} jsonApi={jsonApi} />;
}
```

The scheme in that URL is a placeholder, which is one reason provider rules do not depend on it. The SDK's Next.js
proxy copies the request URL into an internal header for preview context. That header is not used for selection,
because on routes outside the proxy's matcher a client can set it, and a page rendered from the wrong backend could
then be cached under its URL.

On self-hosted Next.js, `Host` carries the hostname the client sent, and client-sent `X-Forwarded-Host` headers pass
through unchecked, so the adapter reads `Host` only. Hosting that delivers the public hostname in `Host` is the app's
responsibility.

#### Astro

The catalog is registered at module scope in the app's `src/middleware.ts`, which Astro loads before rendering any
page:

```ts
// src/middleware.ts
import { setDrupalBackendProvider } from '@drupal-canvas/headless-astro';
import { drupalBackendProvider, drupalBackends } from './drupal-backends';

setDrupalBackendProvider(drupalBackendProvider, {
  backends: drupalBackends,
  defaultBackend: 'brand-a',
});
```

Astro renders every page in its own server request, and `Astro.url` is that request's URL. The adapter fills in `url`
from the context the page already passes, so page code is unchanged:

```astro
---
// src/pages/[...slug].astro
const page = await fetchPage(Astro, path);
const jsonApi = await getJsonApiRuntimeConfig(Astro);
---
```

`Astro.url` contains the `Host` hostname only when that hostname is listed in Astro's `security.allowedDomains`.
Otherwise Astro reports `localhost`. Apps whose provider uses the hostname list their public hostnames there.

#### Nuxt

The catalog is registered in a Nitro plugin, which runs once when the server starts:

```ts
// server/plugins/drupal-backends.ts
import { setDrupalBackendProvider } from '@drupal-canvas/headless-nuxt/server';
import { drupalBackendProvider, drupalBackends } from '../drupal-backends';

export default defineNitroPlugin(() => {
  setDrupalBackendProvider(drupalBackendProvider, {
    backends: drupalBackends,
    defaultBackend: 'brand-a',
  });
});
```

Pages load their data with `useFetch()` from a Nitro route that receives the page path as a query parameter, both
during server rendering and on client-side navigation. That route's URL is the data route's own, so it builds the
page URL from its origin and the `path` parameter, and returns the runtime configuration with the page:

```ts
// server/api/page.get.ts
export default defineEventHandler(async (event) => {
  const path = getQuery(event).path;
  // Path validation is unchanged.
  const url = new URL(path, getRequestURL(event));
  const [page, jsonApi] = await Promise.all([
    fetchPage(event, path, { url }),
    getJsonApiRuntimeConfig(event, { url }),
  ]);
  return { page, jsonApi };
});
```

Browser clients are built from that `jsonApi`. The session state route, which the session banner calls, is not tied
to a page, so with several backends it no longer returns a runtime configuration.

`getRequestURL()` uses the `Host` header, and `X-Forwarded-Host` only when the app enables it for a trusted proxy.

#### TanStack Start

The catalog is registered at module scope in the server entry, `src/server.ts`:

```ts
// src/server.ts
import { setDrupalBackendProvider } from '@drupal-canvas/headless-tanstack-start';
import { drupalBackendProvider, drupalBackends } from './drupal-backends';

setDrupalBackendProvider(drupalBackendProvider, {
  backends: drupalBackends,
  defaultBackend: 'brand-a',
});
```

Route loaders run on the server for the first render and in the browser on client-side navigation, so they load
page data through a server function and pass it the page path. The server function's request URL is the server
function endpoint, so it builds the page URL from that request's origin and the path:

```ts
// src/server/canvas.functions.ts
export const getPageForPath = createServerFn()
  .validator((path: string) => path)
  .handler(async ({ data: path }) => {
    const url = new URL(path, getRequest().url);
    const [page, jsonApi] = await Promise.all([
      fetchPage(path, { url }),
      getJsonApiRuntimeConfig({ url }),
    ]);
    return { page, jsonApi };
  });
```

The catch-all route passes `jsonApi` to its tree. The runtime configuration from the root route's loader is used only
with one backend.

The request URL uses the `Host` header, and `X-Forwarded-Host` only when trusted proxy hops are configured.

#### Angular

The catalog is registered in `src/server.ts` before the Canvas handler is created:

```ts
// src/server.ts
setDrupalBackendProvider(drupalBackendProvider, {
  backends: drupalBackends,
  defaultBackend: 'brand-a',
});

const canvas = createCanvasHandler({ manifest });
```

The Canvas handler serves page data at `/api/canvas/page?path=…`, for server rendering and for the route resolver on
client-side navigation alike. It builds the page URL from the request's origin and the page path, so the app passes
nothing. The request's origin comes from the host allowlist the Angular server validates requests against. The
Angular adapter has no browser JSON:API client or proxy, so its trees carry no runtime configuration.

## Alternatives considered

- **A provider that returns arbitrary site settings and reads request headers and cookies.** It makes any URL a
  potential destination and spreads backend settings across code paths. A fixed catalog keeps every destination in
  one reviewable list, and a provider over the page URL covers hostname and path rules.
- **Selecting previews with the provider.** Preview page URLs from different sites collide, and a preview page
  request carries nothing that identifies the editor's site except the draft session.
- **The proxy runs the provider again on a page URL sent by the browser.** That URL is as client-controlled as an id,
  reaches the same set of backends, and adds a provider call to every data request.
- **The backend id in a request header.** Public proxy responses would need `Vary` on that header or `no-store`, which
  would stop shared caching.
- **Matching editor flows on the `iss` claim.** The site UUID would remove `editorUrls` and simplify matching. It
  cannot tell apart catalog entries that are domains of one install, clones of one install share it, and the app has
  no way to learn each backend's UUID without a new Drupal endpoint.
- **Authenticating the draft session with a signed cookie or a server-side store.** An edited session can only name
  another catalog backend, which rejects a token it did not issue, or another domain of the same install, which grants
  nothing new. Either mechanism would add a shared secret or a shared store to every app that previews.
- **Selecting the backend in Next.js from the internal header the SDK's proxy sets.** On routes outside the proxy's
  matcher a client can set that header, and the SDK cannot tell it from one the proxy set.
- **Per-site path registrations, such as `https://app.example/brand-b`.** The app would have to serve its draft
  routes under every site path and translate paths in both directions.
- **Merging environment variables into catalog entries.** Settings would apply to entries without appearing in the
  catalog.

## Consequences

- Apps with one backend need no configuration change. Draft sessions written before sessions recorded their backend
  are treated as no session, so editors open the preview again once.
- In Next.js, Nuxt, and TanStack Start, apps with several backends change their page loading to pass the page URL and
  to hand each tree its runtime configuration. Astro and Angular page code is unchanged.
- Hostname-based provider rules depend on hosting and framework settings that deliver the public hostname. Path-based
  rules do not.
- Renaming or removing a backend id breaks the data requests of pages opened before the deployment until they reload,
  and ends draft sessions bound to it. Changing an entry's `baseUrl` also ends its sessions.
- The provider runs on every public page load and is expected to be fast and free of side effects.
- All backends share one component codebase, and each backend syncs the same component list.
- Editors of two backends on the same registrable domain share one cookie partition in a browser, so one preview
  session replaces the other. The replaced preview shows drafts again after the editor reopens it.
- While a top-level tab of the app is in draft mode, every page it opens renders from the session's backend until the
  editor exits draft mode.
- Anyone can address any catalog backend through the proxy by id. The proxy adds credentials only from a bound draft
  session, and only for that session's backend.
