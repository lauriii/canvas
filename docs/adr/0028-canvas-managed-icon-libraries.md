# 28. Canvas-managed icon libraries

Date: 2026-12-17

## Status

Accepted

## Context

ADR 27 makes every icon pack of the core Icon API available to icon props. Core discovers packs only from the
`*.icons.yml` files of installed modules and themes, so a site cannot add a pack without deploying code. Teams that
work in a local codebase with the Canvas CLI already push fonts and colors as part of the brand kit, and want to push
their icon sets the same way.

Core lets modules alter the discovered pack definitions (`hook_icon_pack_alter()`). Pack ids must match `[a-z0-9_]+`.
Plugin derivatives cannot provide packs, because a derivative id contains a colon, which the pack id validation
rejects and which collides with the separator of a full icon id.

An icon is SVG markup inlined into HTML pages without escaping. An SVG file is XML, but the browser parses the inlined
markup as HTML, which reads some of it differently: some element names leave the SVG and become HTML elements, the
contents of `<desc>` and `<title>` are parsed as HTML, and comments and CDATA sections are tokenized differently.
Managing the brand kit is a permission that site owners give to roles that cannot otherwise add markup or code to
pages.

## Decision

### 1. An icon library is a config entity registered as an icon pack

An icon library is a config entity with an id, a label, an optional description, and its assets: one entry per SVG
file, with the file name, the managed file URI under `public://canvas/icons/<library id>/`, and a content hash. Canvas
appends one complete pack definition per icon library in `hook_icon_pack_alter()`, so that pickers, rendering and
Twig cannot tell an icon library from a pack provided by a module. Only the files in the asset list are icons: a file
in the library's directory that the entity does not reference is never an icon. An icon library whose id a pack of an
installed extension also uses is not registered: the extension's pack wins.

### 2. Icon libraries are part of the brand kit

Managing icon libraries requires the brand kit administration permission, and the CLI syncs them with the brand kit,
declared in `canvas.brand-kit.json` under `icons.libraries`.

### 3. The pack template is fixed

When an icon of an icon library is rendered through core's `icon` render element, as for SDCs and in Twig, one
template defined in code inlines the SVG contents and sets the width and height from the `size` render setting (24
when it is not set), replacing the size of the source file. Code components receive the SVG markup with the source
file's own attributes, so the template does not apply to them. Clients cannot set a template: a
template is Twig that runs on every page that shows the icon, so it is trusted code and belongs in an extension's
`*.icons.yml`.

### 4. An uploaded SVG file is accepted only when it is inert in both parsers

The upload is the trust boundary. A file is rejected, never rewritten, unless it contains only:

- elements from an allowlist of SVG elements, in the SVG namespace and without a prefix, none of which leaves the SVG
  when parsed as HTML;
- text, and nothing else, inside `<desc>` and `<title>`;
- no CDATA sections inside the `<svg>` element, and no comment there whose text starts with `>` or `->`, which an
  HTML parser ends earlier than an XML parser;
- no processing instructions or DOCTYPE anywhere in the file;
- no script: no event handler attributes, `javascript:` or `data:text/html` URLs;
- references (`href`, `src`, `url()`) to fragments of the same file only, and no `image-set()` or `src()`;
- no `<style>` element, because CSS in an inlined SVG is not scoped to the icon.

The rejection message names the cause and how to fix it, typically by exporting the icon as plain SVG. The CLI checks
the same rules locally before it writes anything to the site, without parsing the file as XML: the site's check is
the only authoritative one.

### 5. A declared set of icon libraries is authoritative

When `canvas.brand-kit.json` declares an `icons.libraries` list, a brand kit push makes the site's icon libraries
match it: it creates and updates the declared libraries and deletes the others, also when the list is empty. A
declared library that fails the checks of decision 4 is never deleted. Without that list, a push never deletes an
icon library.

### 6. Uploads replace files in place

An upload replaces the file with the same name, so its URI stays stable across pushes. A file whose content hash
matches the hash stored in the icon library is not uploaded again. A push that fails after some uploads leaves the
replaced files of existing icons showing their new content, and reports how many files were uploaded; the next push
reconciles them by hash.

To be revisited when uploads can be staged and promoted when the icon library is saved, which makes a push atomic.

### 7. Rejected alternatives

1. Provide icon libraries through plugin derivatives: derivative ids contain a colon (see Context).
2. Ship generated modules: a push from the CLI cannot install code.
3. Sanitize by stripping or rewriting files: the stored file would differ from the reviewed file, and scoping CSS
   would mean rewriting selectors.
4. Deny only known dangerous elements: an HTML parser turns many harmless-looking elements into HTML, so a denylist
   cannot be complete.
5. Let clients set a Twig template per library: it gives the brand kit permission the power to add any markup or
   script to every page that shows an icon.
6. A separate permission for icon libraries: icon libraries are part of the brand kit, and the trust boundary is the
   file check, not the permission.
7. Delete undeclared libraries only with an explicit flag, as for colors: a declared `icons.libraries` list already
   expresses that the file is the full set, and pulled projects declare every library.

## Consequences

In order of importance, with the following markers:
- positives (`+`) vs negatives (`-`) vs status quo (`≃`)
- impact types: technical (`T`) vs operational (`O`) vs business (`B`)

1. `+B` Teams add their own icon sets without deploying code (decisions 1 and 2).
2. `+T` Roles with the brand kit permission cannot add script or markup to pages through icons (decisions 3 and 4).
3. `-O` Icon files from design tools that contain editor metadata elements in other namespaces or `<style>` elements
   are rejected until they are exported as plain SVG (decision 4).
4. `+O` Icon libraries are config entities, deployable with configuration management, and their files are managed
   files with usage tracking (decision 1).
5. `-T` Canvas, not core, must build complete pack definitions, because the alter hook runs after core's own pack
   processing, and must clear the icon caches when an icon library or its files change, because core caches the
   discovered packs (decision 1).
6. `-O` Removing a library from the `icons.libraries` list deletes it from the site on the next push (decision 5).
7. `-O` A failed push can leave some existing icons showing new artwork until the next push (decision 6).
8. `-B` Custom icon markup needs a module or theme (decision 3).
