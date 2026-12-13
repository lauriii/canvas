# Page variants

A page variant is a named, theme-independent, full-page component tree. It
renders the whole page: the route's main content is injected where a "Page
content" marker is placed in the tree. Pages and content templates select which
variant renders them; anything without a selection uses the site default
(`canvas.settings:default_page_variant`).

The UI calls page variants "page templates"; machine names, config, and the
HTTP API keep `page_variant`.

Page variants replace the previous "global regions" model (one `PageRegion`
config entity per theme region). See ADR 0019.

## Editing

Variants are managed and edited entirely in the editor:

- The "Page templates" section of the Templates panel lists all variants and
  supports create, rename, duplicate, enable/disable, delete, and
  set-as-default. Clicking a
  variant opens its tree in the editor at `/canvas/editor/page_variant/{id}`,
  served by the same layout API as other entities
  (`/canvas/api/v0/layout/page_variant/{id}`).
- In the variant editor, the "Page content" marker renders as a visible
  placeholder. It can be repositioned but never deleted, duplicated, or copied;
  empty slots render as labeled drop targets. Edits auto-save and publish
  through the same review flow as all Canvas changes. Empty regions render only
  here: live pages and the page editor skip them, like core block layout.
- While editing a page, the resolved variant renders the chrome read-only. The
  Layers tree nests the page's content under the variant's layer, and both that
  layer and the topbar chip jump to editing the variant.
- A slot's menu in the Layers panel, and the "Slots" submenu of a component's
  menu, expose the slot to content templates ("Let content templates fill"),
  relabel it, and detach it ("Stop content templates filling"). Exposing asks
  for a label and a machine name. Deleting a component that hosts an exposed
  slot asks for confirmation. The slot that holds the "Page content" marker
  cannot be exposed, and the editor refuses to move the marker, or a component
  that holds it, into an exposed slot.
- The content template editor fills the exposed slots of the page variant that
  the template selects explicitly. Each slot is a region of its own, labeled
  with the slot's label, in the Layers panel and in the preview where the slot
  renders. Components dropped there may link props to the template's fields. A
  slot whose component does not mark its slots in the preview, such as a region
  of a theme page template component, is listed in the Layers panel only. The
  Layers panel lists kept fills that no exposed slot renders, and suggests
  selecting a page template while the template follows the site default.

## Selecting

- Pages select their variant in the collapsed "Page template" section of the
  "Page data" form (the `page_variant` base field is an options list of the
  existing variants; empty means the site default, shown as "Site default").
  The section also links to editing the currently resolved variant.
- Content templates select theirs from the "Page template" submenu in the
  Templates panel, backed by `pageVariant` on the content template config HTTP
  API.

## Concepts

- **`page_variant` config entity** (`\Drupal\canvas\Entity\PageVariant`): id,
  label, description, a component tree, and exposed slots. Deployed through
  configuration management like any Canvas config entity. Has no `theme`
  dependency, so a variant survives a theme switch.
- **Exposed slots** (`exposed_slots`, ADR 0038): slots of the variant's
  components that content templates fill. Each entry is keyed by a slot machine
  name and holds `component_uuid`, `slot_name` and `label`, the shape of a
  content template's exposed slots (ADR 0022). No field backs them. The
  components already in an exposed slot are its default content. Validation
  shares the content template rules (the component and slot exist, no slot is
  exposed twice, exposed slots do not nest), and rejects an exposed slot whose
  subtree contains the "Page content" marker, because a fill would replace it.
  Saving drops an exposed slot whose host component is gone. The config HTTP
  API and the layout API (`exposedSlots` on GET, `exposed_slots` on POST) carry
  them as for content templates.
- **The "Page content" marker**: a component of the dedicated `marker`
  ComponentSource (`marker.page_content`). It is intrinsic to every variant,
  never listed in the component library, and cannot be deleted (only
  repositioned). A variant must contain exactly one; validation enforces this.
  At render time the marker is replaced with the route's main content. The
  theme's `html.html.twig` renders a "Skip to main content" link targeting
  `#main-content`; core's `page.html.twig` used to provide that anchor. If the
  rendered page has no `id="main-content"` (for example a variant that does not
  use the theme page template component), the marker's position gains an
  `<a id="main-content">` anchor. If one is already present (the theme page
  template component renders the theme's `page.html.twig`, which ships with it),
  no second anchor is added.
- **The default variant** is read and set through
  `/canvas/api/v0/settings/default-page-variant` (the generic config entity API
  cannot write simple config). A staged config update can also change
  `canvas.settings:default_page_variant` directly, the same way the homepage is
  set. The default variant cannot be deleted or disabled while it is the
  default, and a disabled variant cannot be made the default.
- **Disabled variants** keep rendering wherever they are already selected (a
  page must always render something), but cannot be selected anew: they are
  omitted from the page's template options and from the content template
  picker.
- **Config import checks**: config import runs no validation constraints, so
  `\Drupal\canvas\EventSubscriber\PageVariantConfigImportValidator` blocks an
  import that would create, update or rename a variant without exactly one
  "Page content" marker. It also blocks an import whose site default variant
  is absent from the imported configuration, or disabled in it. The default is
  checked only when the import changes `canvas.settings` or that variant,
  including a rename of it. The error names the configuration; fix the variant
  in the editor and export again.

## Rendering

When a variant resolves for a request (entity selection, then content template
selection, then the site default), the `canvas` display variant renders the
variant's tree through the bare `canvas_page_variant` template, replacing the
theme's `page.html.twig`. The theme's `html.html.twig` (head, body attributes,
page top and bottom, for example the admin toolbar) still wraps the output.
Canvas leaves core block layout in place for admin routes and whenever theme
negotiation selects a separately configured admin theme. When no variant
resolves, enabled legacy global regions for the active theme render as a
backward-compatibility fallback. Core block layout renders the page when no
such regions exist.

The route's main content renders where the "Page content" marker sits. The
headless content API does the same for a Canvas-managed entity: in a preview,
the content keeps its editable content region wrapper.

A variant can still lack a marker that receives the main content. Examples are
a variant imported before config import checked markers, one written straight
to config storage, and one whose marker component is missing. Both renderers
then render the main content after the variant's own output, so no page loses
its content, and log a warning on the `canvas` channel that names the variant.
Add the marker to that variant in the editor to fix it. A marker in a slot that
its parent component never prints still counts as received, so this fallback
does not cover it. The variant editor's own preview renders the variant itself,
not a route's main content, so the fallback never applies there.

### Exposed slots

`PageVariant::getFilledComponentTree()` returns the variant's tree with fills
injected into its exposed slots, keyed by slot machine name. A fill replaces
the slot's default content. A slot without a fill, or with an empty fill,
keeps its default. A fill for a slot the variant does not expose renders
nothing. A fill whose component instance UUIDs collide with the variant's tree
is not merged: the slot keeps its default and an error is logged on the
`canvas` channel. The fills come from the route entity's full view mode content
template (`variant_slot_fills`), and only when that template is enabled and
selects the variant explicitly (ADR 0038). Its fields bind to the route's
entity. Both renderers fill the slots: the `canvas` display variant receives
the template as its `content_template` context, and the headless content API
uses the template it resolved. A template that follows the site default fills
nothing, so its pages render each exposed slot's default content.

### The route's entity

When the route has an entity (a node, a Canvas page, a user and so on), the
`canvas` display variant receives it as its `entity` context. In a preview, it
is the entity's auto-saved draft. The headless content API uses the entity it
renders. Host prop sources in the variant's tree evaluate against the entity.
The variant itself stays the tree's parent.

A variant's tree can link a URL prop to `host-entity-url`, offered as
"Absolute URL" or "Relative URL" in the editor's link menu. It evaluates to the
URL of the page being viewed, for example for a share link. Only this prop
source works for every entity type, so it is the only non-static source a
variant allows. Field values of the page come through a content template
instead. Configuration validation rejects `entity-field`, `host-entity`,
`dynamic` and `adapter` in a variant.

On a route without an entity, such as `/user/login`, `host-entity-url` has no
value:

- An optional prop that uses it is omitted, so the component renders without
  it.
- A component whose required prop uses it does not render, and neither do the
  components in its slots. When the "Page content" marker is in one of those
  slots, the main content renders after the variant's output instead, and a
  warning is logged on each such request. So do not place the marker inside a
  component whose required prop uses `host-entity-url`.

In the variant editor, the host is an unsaved, empty Canvas page, so the URL is
the front page URL.

The URL carries its own cacheability, as in content templates. The variant
adds no cache tag for the route's entity. Static prop values, and the entities
they reference, use the negotiated content language, like the rest of the page.
They do not use the language of the route's entity, which differs when the
entity has no translation in that language.

## The `canvas_page_template_component` module

This optional submodule exposes each installed theme's page template as a
component whose slots are the theme's regions (each wrapped through the theme's
`region` template). Placing it in a page variant reproduces the theme's original
page- and region-level markup. It powers the markup-identical upgrade path, and
sites that want their theme's page markup inside variants can enable and keep it.
It cannot be uninstalled while a variant uses one of its components.

## Upgrading from global regions (BREAKING)

Running database updates on a site that used page regions:

- Installs the `page_variant` entity type, the `page_variant` selection field on
  `canvas_page`, the marker component, and `canvas.settings`.
- Enables `canvas_page_template_component` and converts the default theme's
  enabled page regions into one page variant, `theme_{theme}`: the theme page
  template component with the marker in its `content` slot and each region's
  components in the matching slot, so the upgraded site renders markup
  identical to before. That variant becomes the site default.
- Converts no other theme's regions and no disabled regions. If the default
  theme has no enabled regions, it creates no variant and sets no site default,
  so core block layout keeps rendering the page.
- Deletes each enabled region that the default theme no longer declares. Such a
  stale region cannot render.

Review the generated variant afterward: the conversion preserves content and the
theme's markup, but restructuring it into plain Canvas components (dropping the
theme page template component) is how you fully decouple a variant from its
theme.

The upgrade does not force `canvas_page_template_component` to stay enabled:
it is required only while a variant still contains one of its components. To
turn it off, edit each variant that uses a theme page template component,
rebuild its layout with plain components (moving each slot's components out
before deleting the theme page template instance), and publish. Once no
variant uses one, the module can be uninstalled.

Consumers updated for page variants: `canvas_translate` (config translation),
`canvas_oauth` (a `canvas_page_variant` OAuth scope), and `canvas_ai` (agents
place components only in the `content` region).

### Deploying to more than one environment

A site that deploys configuration with config sync updates one environment
first:

1. Deploy the new code and run the database updates (`drush updatedb`).
2. Export the configuration (`drush config:export`) and commit it with the code.

On every other environment, deploy that code and configuration, then run
`drush deploy`. It runs the database updates, then imports the exported
configuration.

The database updates convert the regions again on each environment, with the
same identifiers as on the first one. When the sync directory holds the
exported variant, the conversion reuses its UUIDs. Otherwise it derives them
from the variant ID. So the import does not recreate the variant, and each
environment keeps:

- the site default variant (`canvas.settings:default_page_variant`);
- the translations of region components, which become translations of the
  variant;
- the pending region drafts, which become one draft of the variant. The draft
  survives the import only when the environment's region configuration matches
  the exported one. Otherwise the import replaces the variant's tree with the
  exported one and discards the draft, as for any other configuration change.

### Environments updated with Canvas 1.12.0

Canvas 1.12.0 converted the regions with random identifiers. A site that ran
that update on more than one environment has a different variant UUID on each
of them. Importing one environment's export on another environment recreates
the variant there:

- the variant's draft on that environment is discarded;
- each page's explicit selection of the variant is cleared, also in pages'
  drafts. Those pages render with the site default variant.

Before that import, on each environment that receives it:

- Note the variant's pending changes. Make them on the environment you export
  from and publish them there before you export, or redo them after the import.
- List the pages that select the variant, and select it again on those pages
  after the import. Replace `theme_olivero` with the variant ID. The command
  does not list selections that exist only in pages' drafts.

```bash
drush php:eval "print implode(PHP_EOL, \Drupal::entityTypeManager()->getStorage('canvas_page')->getQuery()->accessCheck(FALSE)->condition('page_variant', 'theme_olivero')->execute()) . PHP_EOL;"
```
