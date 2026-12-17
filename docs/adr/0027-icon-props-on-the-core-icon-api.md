# 27. Icon props on the core Icon API

Date: 2026-12-17

## Status

Accepted

## Context

Component authors need icons: a prop whose value is one icon, picked visually by content creators. Before this
decision, code component authors pasted SVG markup into their source, and content creators could not browse or swap
icons.

Drupal core ships a stable Icon API. Modules and themes define icon packs in `*.icons.yml` files. Extractor plugins
(`path`, `svg`, `svg_sprite`) turn a pack's sources into icons. The icon pack plugin manager lists packs and icons, and
the `icon` render element renders one icon through its pack's Twig template. A full icon id is `pack_id:icon_id`. The
contrib `ui_icons` module, where the core API originated, adds Form API autocomplete widgets, a field type, and more
extractors.

Canvas props are declared in JSON Schema, both by Single-Directory Components (SDCs) and by code components, and the
editor maps each prop shape to a field type and a widget. Code components also render on pages where the editor
infrastructure is not loaded.

An icon is SVG markup inlined into the page. Pack templates and pack sources are therefore part of the page's trusted
markup.

## Decision

### 1. Build on the core Icon API, without `ui_icons`

Every icon pack that the core icon pack plugin manager discovers is available in Canvas without further
configuration. Canvas adds no format for icon packs that extensions provide: for them it adds only the icon prop
shape, the picker widget, a listing of installed packs, and their resolution at render time. Icon libraries that
Canvas stores itself are decided in ADR 28.

### 2. An icon prop stores the full icon id as a string

The stored value of an icon prop is the core full icon id, `pack_id:icon_id`. A prop is an icon prop when its schema
references `json-schema-definitions://canvas.module/icon`, or, once that reference is resolved, constrains its string
only with the icon definition's own pattern or with a pack limit. A prop can be limited to some packs with a `pattern`
anchored to their ids, for example `^(phosphor|heroicons):.+$`, so plain JSON Schema validation enforces the limit on
the server and in the editor. Once resolved, a string schema that also restricts its value in another way (`format`,
`enum`, length limits, another `$ref`) is never an icon prop, even when its `pattern` looks like a pack limit.

To be revisited when the icon reference survives schema resolution for SDCs: then only the reference identifies an
icon prop (consequence 6).

### 3. Icon props are a shared field type

Every icon prop maps to one field type, `canvas_icon`, which stores a string, and to the icon picker widget. Both
component sources share it, so SDCs and code components get the same picker and store the same value. Nothing about
icons is specific to code components.

### 4. Icons are resolved at render time, never at evaluation time

The evaluated prop value stays the stored id, so validation on save and on render sees a string. Only the value
handed to the renderer is resolved:

| Component source                | Value handed to the renderer                                          |
|---------------------------------|-----------------------------------------------------------------------|
| SDC                             | the core `icon` render element, rendered through the pack's template  |
| Code component, Drupal-rendered | `{id, svg}` or `{id, url}`, which the code component renders          |
| Code component, external        | the same value, in the props Canvas hands to the external application |

A stored id whose pack or icon no longer exists renders nothing, as core's own icon render element does. For code
components, Canvas also logs a warning. The editor preview resolves ids the same way, so a preview matches the
rendered page.

### 5. The site-wide pack allow-list decides what is offered, not what is valid

The `icons.allowed_packs` list in `canvas.settings` names the packs that content creators are offered. An empty list
offers every pack. The listing of installed packs returns every installed pack that has icons, and marks whether each
is offered:

- the picker offers only offered packs, intersected with the prop's own pack limit, so a prop limited to packs that
  are not offered offers no icons;
- stored values resolve against every installed pack, in the editor and on the rendered page.

The prop's `pattern` stays the only validation of a stored value.

### 6. Rejected alternatives

1. Depend on `ui_icons`: it adds a dependency, and its autocomplete widgets do not provide the visual picker, which
   Canvas must build anyway. Its extra extractors work through the same core API when installed.
2. Store `{pack, icon}` objects: heavier storage and field mapping for no gain over the full icon id.
3. Limit packs with a custom keyword such as `x-icon-packs`: needs a validator extension, where `pattern` works in
   every JSON Schema validator.
4. Enumerate every allowed icon id: packs hold thousands of icons, which bloats every component's config.
5. Resolve icons inside the code component source only: limits icons to code components, and duplicates the logic as
   soon as an SDC needs an icon prop.
6. Resolve icons in a computed field property: schema validation would then receive the resolved object instead of
   the stored string.
7. Filter the listing by the allow-list: the editor then cannot show or preview a stored value from a pack that is
   not offered, although the page still renders it.

## Consequences

In order of importance, with the following markers:
- positives (`+`) vs negatives (`-`) vs status quo (`≃`)
- impact types: technical (`T`) vs operational (`O`) vs business (`B`)

1. `+B` Content creators pick icons visually, and component authors no longer embed SVG markup (decisions 2 and 4).
2. `+T` Packs from modules and themes work in Canvas without Canvas-specific configuration, and core Icon API
   improvements reach Canvas without Canvas changes (decision 1).
3. `+T` Pack limits use plain JSON Schema, so every validator enforces them without extensions (decision 2).
4. `+T` SDCs and code components share one field type and one widget, and resolve the same stored id (decisions 3
   and 4).
5. `≃O` Changing the allow-list never invalidates stored content or changes rendered pages (decision 5).
6. `-T` A string prop whose only constraint is a pack-like `pattern` is treated as an icon prop, because resolving an
   SDC's schema references removes the icon reference before the prop shape is computed (decision 2).
7. `-T` The `svg` extractor reads every icon file when a pack is listed, so the first listing after a cache clear is
   slow for very large packs (decision 1).
