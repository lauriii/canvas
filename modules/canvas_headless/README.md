# Drupal Canvas Headless

Introduces first-class headless frontend app support to [Drupal Canvas](https://www.drupal.org/project/canvas):
the editor embeds your decoupled frontend app, and editors preview their work rendered by the app itself.

The module is experimental (`lifecycle: experimental`): while the Canvas Headless milestone is in progress, its APIs,
hooks, and configuration may change without a deprecation path.

## Requirements

- [Simple OAuth module](https://www.drupal.org/project/simple_oauth) (>=6.1.0), with its RSA keypair configured (see
  `/admin/config/people/simple_oauth`). The same keypair signs preview assertions; no additional keys are needed.
- [Custom Elements module](https://www.drupal.org/project/custom_elements) (>= 3.5.0).
- A frontend app built on the Drupal Canvas Headless SDK. The SDK ships as the workspace package
  `@drupal-canvas/headless` (framework-agnostic core) plus one adapter per framework —
  `@drupal-canvas/headless-next` (Next.js), `@drupal-canvas/headless-astro` (Astro),
  `@drupal-canvas/headless-nuxt` (Nuxt), `@drupal-canvas/headless-tanstack-start` (TanStack Start),
  and `@drupal-canvas/headless-angular` (Angular) — with
  `@drupal-canvas/headless-react` as the shared React binding.

## Setup

1. Install the module. It provisions the OAuth consumer and scope it needs; there is nothing to create manually.
2. Grant `administer canvas headless frontends` to the roles that may manage the site-wide frontend list.
3. Grant `access canvas headless preview` to the editorial roles that should preview through a frontend app. The
   permission lets its holders mint preview credentials for themselves.
4. Open **Headless frontends** in Canvas, and add the frontend app URL, such as `http://localhost:3000`.

Opening an entity in the Canvas editor then loads the first frontend in the list with an active draft session.

To manage frontend URLs from the command line, enable `canvas_oauth` and follow the
[CLI frontend management guide](../../packages/cli/README.md#headless-frontend-management).
Registering a URL does not synchronize its components. For users with both permissions listed above, the Canvas editor synchronizes
the active frontend when the frontend selector loads and when the user switches to another frontend.

In cloned environments, regenerate the Simple OAuth keypair per environment; with shared keys, preview credentials
minted on one clone would redeem on another.

## Canonical route previews

The module embeds the first configured frontend on canonical entity pages
rendered by a Canvas component tree or an enabled `full` content template,
whether the entity is published or not. Any selected page variant must also be
headless-compatible.

Embedding requires a logged-in user with `access canvas headless preview` and
access to the Drupal route. An unpublished entity embeds only for users whom
Drupal already allows to view it. Other visitors and unsupported routes keep
Drupal's normal rendering.

Previews render saved content, templates, and page variants with the current
user's permissions. A canonical route renders the saved default revision,
without Canvas auto-saves. Drupal's toolbar, administration navigation, and
status messages remain visible around the iframe.

The iframe replaces Drupal's rendered entity, including controls that modules
render as part of it, such as Content Moderation's state form. Change the
moderation state from the entity's edit form instead.

Custom frontend Content Security Policies must allow the Drupal origin in
`frame-ancestors`.

### Navigation

Eligible links open outside the iframe: Drupal-resolved paths use their Drupal
URL, while unresolved paths and external links use their original URL.
`target="_blank"` opens a new tab.

### Entity previews and revisions

Entities with enabled Canvas content templates can embed the frontend on their
`entity.{entity_type}.preview`, `entity.{entity_type}.revision`, and
`entity.{entity_type}.latest_version` routes. This includes node form previews,
core revision routes, and Content Moderation's latest-version routes. Embedding
requires the authenticated access described above and an enabled Canvas template
for the selected view mode. Other requests keep Drupal's normal rendering.

Canvas currently enables content templates only for nodes. Other entity types
require a module that adds content template support.

Previews render the selected entity revision or unsaved form values with saved
Canvas templates and page variants. Canvas auto-saves do not replace them. Preview
responses and their rendered content cannot be cached.

The frontend must serve preview and revision paths through its Drupal content
route handler. The SDK catch-all route can handle these paths.

### Building the browser code

Build browser assets with `npm run packages:build` from the repository root.

## Browser support

- Chromium-based browsers: works over HTTPS, and without HTTPS on a plain-http `localhost` dev server.
- Firefox: works over HTTPS; fails over plain http, and under "block all third-party cookies" unless the user adds
  a per-site exception for the Drupal site.
- Safari: follows CHIPS availability (unavailable in 18.5–26.1).

## Declaring preview-safe permissions

A preview token carries the editor's own permissions, capped to those declared safe for a read-only preview. The
module's baseline covers core content viewing; if your module defines view permissions that draft previews need,
declare them:

```php
function my_module_canvas_headless_safe_permissions(): array {
  return ['view my_module widgets'];
}
```

An undeclared permission means a preview shows too little, never too much. See `canvas_headless.api.php` for the
hook documentation, including the site-policy `_alter` hook.

## Canvas content endpoint

`GET /canvas/content-api?requestUri={requestUri}` accepts a site-relative Drupal request URI. Query strings
are supported; fragments are rejected. File URLs in content responses are absolute so they resolve from the
headless frontend rather than from the Drupal origin implicitly.

The Headless SDK sends `Canvas-Client-Capabilities: json-render` to request json-render content.
The header accepts comma-separated, case-insensitive tokens. Without `json-render`, Canvas returns legacy Custom Elements JSON.
Canvas 2.0.0 will remove legacy output and return json-render by default.

### Read-only preview language

Canvas's language selector passes the selected language through the embedded
read-only draft session for pages, content templates, and page templates. The
SDK's `fetchPage()` forwards it only while the draft session is live. It does
not change the editable editor iframe or add a public frontend language option.

The content endpoint honors this `language` hint only for preview-scoped tokens.
When negotiation must change, it sends one private, non-cacheable HTTP 302 back
to the same-origin content endpoint with the language-specific `requestUri` and
preview context. `fetchPage()` follows this transport redirect with the same
credential; it is not a frontend navigation result. A fresh request uses the
site's language-switch URL/query negotiation before routing and rendering,
including translation access checks, per-language page auto-saves, and template
translation overrides merged onto draft trees. If negotiation still does not
match after that hop, the endpoint returns 404 rather than redirecting again. A configured language
without a translation retains Drupal's fallback; an unknown language returns 400
when minting an assertion and 404 from the content endpoint.

As with coupled previews, interface and content negotiation are expected to agree.
Cross-domain language negotiation is not supported for this internal preview hint.

### Pattern previews

Patterns are config entities without a canonical URL. Their editor preview
enters the frontend at `/?_canvas_pattern={id}`, as page variants enter at
`/?_canvas_pageVariant={id}`. With a preview-scoped token, the content
endpoint's `pattern` query parameter replaces the routed content with that
pattern's component tree. It renders the pattern's auto-save unless
`excludeAutoSave` is `true`. Library thumbnails exclude auto-saves to render the
saved pattern, which is what inserting it copies. The token's user needs view
access to the pattern.

In headless mode the Library lists only patterns built entirely from the active
frontend's components.

## Canvas entity endpoint

`GET /canvas/content-api/entity?type={entityType}&id={id}` renders one
content entity directly. Pass `viewMode={viewMode}` to render a specific
content-template view mode, for example
`/canvas/content-api/entity?type=node&id=1&viewMode=teaser`.
The capabilities header selects the same json-render or legacy Custom Elements
content format as the routed content endpoint.

### Entity response

```text
{
  "content": {...},
  "managedByCanvas": true,
  "entity": {
    "entityType": "node",
    "bundle": "article",
    "id": "1",
    "uuid": "773942c6-3660-4c50-9a8d-e25966a69bff",
    "langcode": "en"
  }
}
```

`content` is a json-render document or `null`. `managedByCanvas` is `false`
when Canvas does not manage the requested entity and view mode.

### Content response

This example requests French, but renders English because the French translation is unavailable.

```text
{
  "content": {...},
  "head": {
    "title": "Example page",
    "meta": [
      {
        "name": "description",
        "content": "Example description"
      },
      {
        "property": "og:title",
        "content": "Example page"
      }
    ],
    "script": [
      {
        "type": "application/ld+json",
        "textContent": {
          "@context": "https://schema.org",
          "@type": "WebPage",
          "name": "Example page"
        }
      }
    ]
  },
  "route": {
    "name": "entity.canvas_page.canonical",
    "requestUri": "/fr/page/1",
    "params": {
      "canvas_page": "1"
    },
    "managedByCanvas": true,
    "negotiatedLanguage": "fr",
    "translations": [
      { "langcode": "en", "name": "English", "nativeName": "English", "url": "/contact", "translationAvailable": true, "current": false, "external": false },
      { "langcode": "fr", "name": "French", "nativeName": "Français", "url": "/fr/page/1", "translationAvailable": false, "current": true, "external": false },
      { "langcode": "es", "name": "Spanish", "nativeName": "Español", "url": "/es/contact", "translationAvailable": true, "current": false, "external": false }
    ],
    "entity": {
      "entityType": "canvas_page",
      "bundle": "canvas_page",
      "id": "1",
      "uuid": "773942c6-3660-4c50-9a8d-e25966a69bff",
      "langcode": "en"
    }
  },
  "context": {
    "page": {...},
    "site": {...},
    "translations": {
      "strings": {
        "": {
          "Read more": "Lire la suite"
        }
      }
    }
  }
}
```

`content` is a json-render document or `null`. Multiple roots use a transparent `renderless-container` with the ordered
roots in its `children` field. Routes Canvas does not manage use `content: null`; empty managed trees use
`root: ""` and `elements: {}`. `route.managedByCanvas` remains `true` for an empty managed tree.

`context` is the page and site context that Code Components read. Both legacy and json-render responses
include the same component translations. `context.translations` holds the interface
translations of the strings that the rendered code components translate, in the request's interface language, keyed
by translation context (an empty string when none) and source string. It is absent when none of them is translated,
and includes `pluralFormula` when a plural string is translated and a formula is available.

`head` is compatible with the [Unhead](https://unhead.unjs.io/) package. It always contains `title` and may also
contain `meta`, `link`, and `script`. Canonical links are omitted because the frontend owns its public URLs.

`route.negotiatedLanguage` is the negotiated content-language ID. `route.translations` lists every enabled
language, matching Code Components' `getPageData().mainEntity.translations`: `langcode`, localized `name`,
`nativeName`, `url`, `translationAvailable`, and `current`. Missing and denied translations both report
`translationAvailable: false`, with the established Code Component fallback URL semantics, not a guarantee
of access. `current` follows `route.negotiatedLanguage`; `route.entity.langcode` identifies the rendered
language. Monolingual sites and routes without a canonical content entity return an empty list.

A non-external `url` is a site-relative Drupal request URI, with the installation base path removed and the
language prefix or query preserved. External URLs remain absolute and are **not valid `fetchPage` input**;
this does not add SDK support for domain negotiation. Frontends map entries to their own public URLs.
The headless-only `external` flag and URL processing support Drupal request URIs: configured negotiation
priority and explicit query-language selection are preserved, while editor-only preview settings are omitted.
See [multilingual examples](../../docs/user/src/content/docs/headless/multilingual-sites.mdx#translation-links).

### Redirect response

```json
{
  "redirect": {
    "external": false,
    "url": "/new-path",
    "statusCode": 301
  }
}
```

Redirect results use HTTP 200; `statusCode` is the status the frontend should use for the browser redirect.

### Error response

Errors use RFC 9457 Problem Details and the `application/problem+json` media type:

```json
{
  "type": "about:blank",
  "title": "Bad Request",
  "status": 400,
  "detail": "The requestUri query parameter must be a site-relative URI without a fragment."
}
```

`detail` is included when an additional explanation is available.

## Known limitations

- Canonical routes render the default revision. Use revision or latest-version
  paths with `fetchPage()` to render a published entity's forward revision.
- Core JSON:API filtered collections exclude unpublished content regardless of permissions; the example app avoids
  filtered collection queries for draft content.
- Content gated by a view permission not declared preview-safe is invisible in previews until the owning module
  declares it.
- Editors need view access to the entity they preview, not only edit access; without it the preview fails to start.
- The first URL in the site-wide frontend list is used for previews; reorder the list to change the active app.
  Enabling the module replaces the Drupal-rendered preview for every entity editing context. An entity without a
  canonical URL, or one the active app does not serve, shows a preview-start failure.

## Further reading

- A concept-level walkthrough of the auth design — OAuth roles, JWT anatomy, the validation chain, the RFC map:
  [docs/headless-preview-auth.md](docs/headless-preview-auth.md).
- The architectural decisions and their alternatives:
  ADRs [0014](../../docs/adr/0014-headless-draft-preview-user-bound-tokens-via-jwt-assertion-grant.md) (user-bound
  tokens via the assertion grant),
  [0015](../../docs/adr/0015-headless-draft-preview-session-renewal-re-anchored-in-drupal-session.md) (session
  renewal), and
  [0016](../../docs/adr/0016-headless-draft-preview-embedded-draft-state-in-partitioned-cookies.md) (embedded
  cookie transport, including the full browser matrix).
