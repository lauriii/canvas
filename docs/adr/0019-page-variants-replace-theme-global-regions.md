# 19. Page variants replace theme-global regions

Date: 2026-07-10

Issue: https://git.drupalcode.org/project/canvas/-/work_items/3591806

## Status

Accepted

## Context

Canvas builds the page around the main content with one component tree per theme region, stored as one config entity per theme and region. The `content` region is reserved for the main content of the matched route. This model is global: a theme has exactly one set of region layouts, shared by every page rendered with that theme.

Site builders need multiple reusable full-page layouts, selectable per page: a marketing layout without navigation, a documentation layout with a sidebar, a default layout. The region model cannot express this. It is also coupled to theme `.info.yml` regions, a concept Canvas otherwise abstracts away from site builders, and it forces the editor to maintain a multi-region layout model with region-scoped focus, overlays, and access checks.

Many other page builders have chosen a different model: a page template is itself a page built from components, containing a marker element that designates where each page's own content appears, and every page selects which template renders it.

## Decision

Replace theme-global regions with page variants.

- A page variant is a config entity holding a single named, theme-independent, full-page component tree with a label and description. It has no relationship to theme regions.
- Where the page's content appears is a "Page content" marker: a component of a dedicated marker component source (not a block), intrinsic to every page variant. It is never offered in the component library, every variant is auto-seeded with exactly one, and it cannot be deleted or duplicated (only repositioned). At render time the route's main content is injected where the marker sits. The marker source is the seam for future markers (for example an exposed-slot marker), which reuse the same hidden-from-library, intrinsic handling.
- The marker is its own component source rather than core's main content block for two reasons. First, a marker is a position in the tree that a renderer resolves, not markup a plugin produces, so a source dedicated to markers is what later exposed-slot markers build on; expressing that through blocks would mean giving blocks a second, block-unlike meaning. Second, the headless SDK (`packages/headless`) can only render JavaScript components: blocks and SDCs have no counterpart in a decoupled JavaScript app and would have to be reimplemented there. A marker carries no markup, so a decoupled frontend can honor it by rendering its own content in that position, which a main content block would not allow.
- A Canvas page and a content template can each select the variant that renders them. An unset selection falls back to the site default variant, recorded in the module settings. A selection referencing a missing variant falls back to the default at render time. Deleting a variant removes the selection from config entities that reference it rather than cascade-deleting them; the default variant cannot be deleted while it is the default. If no default is configured, pages render through core block layout.
- At render time, the selected variant's tree renders as the full page with the route's main content injected at the marker. This applies to every non-admin-theme route, including routes that are not Canvas entities. Page title and status message blocks placed in a variant receive the route's title and messages.
- The variant replaces the theme's page-level template: when a variant renders, the page body markup comes entirely from the variant's component tree through a module-provided bare page template, and the theme's page template with its region wrappers does not participate. The theme's html-level template keeps wrapping the output, so head markup, body attributes, and page top and bottom (for example the administration toolbar) are unchanged. When no variant resolves, the theme's page template renders as before.
- Page variants follow the same editing lifecycle as all Canvas edits: continuously auto-saved, previewable composed with other pending changes, published explicitly and validated per item. They are managed entirely in the editor (create, rename, duplicate, delete, set default) with no Drupal admin forms.
- While editing a page, the resolved variant's components are visible but locked, with a single affordance to jump to editing the variant itself.
- An optional companion submodule exposes each theme's page template as a component: the theme's regions become the component's slots, its output renders through the theme's own page template, and each slot's content renders through the theme's region template, preserving both page-level and region-level markup. The component is placeable only in page variants. The module powers the markup-identical upgrade path, and sites that want their theme's page markup inside variants may enable and keep it independently of any upgrade. It cannot be uninstalled while a variant uses one of its components; sites that never need it never enable it.
- Existing region config is migrated, but only for the default front-end theme and only its enabled regions: on the live site the front end always rendered through the active (default) theme's enabled regions, so a non-default theme's regions and any disabled regions were dormant and are deliberately left behind (a site can restructure them into a variant by hand, or re-enable Canvas for that theme through the theme settings form). The default theme's enabled regions convert into one variant containing that theme's page template component, with each region's tree placed in the matching slot and the content marker in the `content` slot, so the upgraded site renders markup identical to before, and that variant becomes the site default. Component instances and their config translation overrides carry over unchanged. Pending region drafts are preserved: they are converted by the same slot placement (draft tree where a region has one, published tree otherwise) into one auto-saved draft on the new variant, so the live site keeps rendering the published state and the draft remains publishable through the normal flow. OAuth scopes gain a variant equivalent. Permissions need no migration at all: page variants deliberately reuse the permission page regions used, because they are the same authority under the name the UI already gives both ("page template"), and a role that could administer the page template before the upgrade must keep that ability after it. Sites whose default theme never used regions are untouched. The region entity type's HTTP API endpoints and admin form are removed. The `PageRegion` entity class itself remains only to power this migration and the theme settings form; it and every API built on it are marked `@deprecated` (removal in 2.0.0) so no new functionality — human- or AI-authored — gets built on regions.

## Consequences

Easier:

- Multiple page layouts per site, reusable and selectable per page or per content template, deployable through configuration management.
- A simpler editor model: one editable tree per editing context instead of a multi-region layout, removing region focus routing, region overlays, and per-region access checks.
- Theme independence: variants survive theme switches, and page building no longer depends on theme-declared regions.

More difficult or riskier:

- Breaking change: region-based sites must run the migration. The upgrade renders identical markup through the theme page template component, but variants using that component stay coupled to their theme; that coupling is acceptable for sites that choose it and is removed by restructuring with plain components. Draft conversion adds upgrade-path complexity: client-format auto-save data must be transformed and merged, and because drafts may be invalid by design the conversion cannot rely on validation to catch mistakes.
- Every non-admin route flows through the default variant, so variant validation and fallback behavior are load-bearing for the whole site, matching the blast radius regions had.
- The name "page variant" coexists with Drupal core's display variant concept; documentation must keep the two distinct.
- Consumers of the region entity (config translation, OAuth scopes, AI region descriptions, the CLI) must migrate to the variant entity in the same release.

## Amendments

### 2026-12-09: Stable identifiers for the migrated variant

A site with more than one environment runs the migration on each of them: `drush deploy` runs the database updates, then imports the configuration exported from the first environment. When the migrated variant's UUID differs from the exported one, that import recreates the variant, which discards the draft built from pending region drafts and clears the page selections of the variant. So the identifiers the migration generates (the variant's UUID, and the UUIDs of the theme page template instance and the "Page content" marker instance) are now stable. When the sync directory holds this variant built around the same theme page template component, the migration reuses its three UUIDs, and never its tree content. Otherwise it derives them from the variant ID, so every environment with the same regions produces the same configuration and the import changes nothing. Drafts survive the import only when the environments' region configuration matches; otherwise the import changes the tree and the draft is discarded, as for any other config change.

### 2026-12-09: Variants receive the route's entity as context

Variant chrome could not show anything about the page being viewed, such as a share link with the page's URL. The variant renderer now receives the route's entity (in a preview, its auto-saved draft) as the `entity` context of core's context-aware display variant interface. Host prop sources in the variant's component tree evaluate against that entity; the variant stays the tree's parent, so static prop values keep the negotiated content language and the tree keeps the variant's cacheability. The headless content API uses the entity it renders in the same way.

Only prop sources that work for every host entity are allowed in a variant: `host-entity-url`, the URL of the route's entity. A variant renders on routes of every entity type and bundle, so field-bound sources (`entity-field`, `host-entity`) stay forbidden, and chrome that shows field values comes from the content template instead. On a route without an entity, an optional prop populated by `host-entity-url` is omitted and a component whose required prop it populates is not rendered. This silent handling is limited to variant trees: a missing host stays an error in every other tree. The variant adds no cache tag for the route's entity; the URL carries its own cacheability. In the variant editor, the host is an unsaved, empty Canvas page, whose URL is the front page URL.

### 2026-12-09: Variants expose slots that content templates fill

A variant may expose named slots of its components, next to the "Page content" marker, with the entry shape of a content template's exposed slots (see ADR 0022). The components already in an exposed slot are its default content. A content template that selects the variant explicitly fills its exposed slots, and a fill replaces the default. An exposed slot must not contain the "Page content" marker. ADR 0038 records the decision in full.
