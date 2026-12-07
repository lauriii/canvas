# 35. Separate seeing a component from adding new instances of it

Date: 2026-12-07

## Status

Proposed

## Context

A component tree can contain instances of a component that the current user
may not add. A Site Builder may have disabled the component after it was
placed. Disabling means that existing content keeps using the component, while
new content must use the components that are still enabled. Or a module may
restrict which users may add a component, for example by role.

Such existing instances must keep working for the users who edit that content:
they must render, and the user must be able to edit their props, move them,
and delete them. Only adding new instances is disallowed.

The Canvas UI needs a component's metadata to work with its instances: its
name, its slots, the sources and schemas of its props, and the transforms its
props form uses. It got that metadata only from the component list: the HTTP
API that lists the components to choose from when adding one. That list
contained only the components the current user could see, and seeing a
disabled component was not allowed. So the Canvas UI had no metadata for
instances of disabled components, and none for components a module hid from
the current user: Layers showed a generic name, slots showed machine names,
and the props form could not offer the right inputs.

The component list is also used outside the Canvas UI: by the Canvas CLI and by
OAuth clients, to choose components for new content.

Drupal core combines the results of access hooks with the entity type's own
access result so that ALLOWED from either wins over NEUTRAL, and FORBIDDEN wins
over both.

Terms used in this ADR:

- To **add** a component is to create a new instance of it in a component
  tree: by inserting it, by duplicating, copying, or pasting an instance, or by
  inserting a pattern that contains it. Overriding an exposed slot that a
  content template provides is not adding, although it copies the slot's
  default content into the content entity's own component tree: the copy is
  what the content entity already shows. Refusing it would also make it
  impossible to add anything else to that slot, because adding to an inherited
  slot overrides it first.
- An **existing instance** is an instance that a component tree already
  contains.
- A component is **in use** when any component tree contains an instance of
  it: any revision of a content entity, in any of its component tree fields, a
  config entity's component tree, or an auto-save.

## Decision

### 1. `view` means "may see", `use` means "may add"

Components have two entity access operations for content creators:

- `view`: may see the component. This is unchanged: it is allowed for enabled
  components, to users with access to the Canvas UI.
- `use`: may add the component. It is allowed when `view` is allowed and the
  component is enabled. For a disabled component it is FORBIDDEN, not NEUTRAL:
  given how Drupal core combines access results, only FORBIDDEN keeps an access
  hook that allows `use` from making a disabled component addable. Whether a
  component is enabled is the Site Builder's curation, which no module
  overrides.

A module restricts adding a component by returning FORBIDDEN for `use` from an
access hook. A module that forbids `view` hides the component entirely, and so
also forbids `use`, without having to know about `use`. Holding the admin
permission of components does not grant `use`. `view label` is unchanged.

### 2. The component list lists what may be added, and nothing more

The component list (`/canvas/api/v0/config/component`) lists the components
with `use` access, instead of those with `view` access. Without a module that
restricts components, the two are the same, so its output does not change. It
gains no disabled components and no new keys: its clients use it to choose
components for new content, and an entry they may not add would mislead them.

### 3. An internal list for existing instances

A separate HTTP API that only the Canvas UI uses
(`/canvas/api/v0/ui/components/disabled`) lists, keyed by component ID, the
components that the current user may not add, but whose existing instances may
appear in content that the user edits:

| Component | `view` | Listed |
|---|---|---|
| Enabled, `use` forbidden by a module | ALLOWED | Always, also when not in use |
| Disabled | NEUTRAL | Only when in use |
| Disabled | FORBIDDEN by a module | Never |
| Enabled or disabled marker component | any | Never |

Restricted components are listed whether or not they are in use, because
another user may add an instance at any time. Disabled components are listed
only when in use, because their instances only arise from content created
before they were disabled. Marker components are never listed: the Canvas UI
knows them, and never offers them for adding.

It considers the same components as the component list, so it never lists a
component that the component list omits for other reasons than access, such as
components of an installed theme that is not the default theme.

### 4. Entries are metadata only

An entry of the internal list has the same keys and values as the component's
entry in the component list would have, except for the preview:
`default_markup`, `css`, `js_header`, and `js_footer` are absent. The preview
exists only to add a component without an extra request, and these components
are never added.

Producing an entry never builds or renders the component. Building some
components runs their own code, which may be slow, have side effects, or
depend on the current user, such as a block that queries the database. So
`broken` states only what the component's source knows about its health,
without trying to render it.

### 5. The internal list does not vary by usage

The internal list varies like the access results it is computed from, and
changes whenever any component changes. It deliberately does not change when
usage changes: that would make it change with every save of any content
entity, any config entity with a component tree, or any auto-save, so it would
hardly ever be served from cache.

This sets a ceiling on its accuracy, in two ways:

- A disabled component whose last instance is removed stays listed until any
  component changes next. That is harmless, because entries are metadata only.
- A disabled component that gains its first instance after it was disabled is
  missing until any component changes next. Its instances then show as
  unavailable components. Disabling a component changes it, and an up-to-date
  Canvas UI never adds disabled components. But usage is still added without
  changing the list by importing content or config, by a client that adds
  instances of disabled components anyway, and by a Canvas UI that was opened
  before the component was disabled: it does not reload the component list on
  its own, so it still offers that component for adding.

Expected to be revisited if stale entries turn out to matter, for example on
sites that disable many components that content no longer uses.

### 6. Refusing new instances on the server is out of scope

This ADR decides what the server offers for adding, not what it accepts.
Nothing on the server refuses a new instance of a component that may not be
added, not even of a disabled one, because the HTTP API that saves drafts does
not validate them. Expected to be decided by a separate ADR, because refusing
new instances needs a definition of which instances already existed, across
drafts, revisions, translations, and exposed slots. Refusing them would also
close the gap in decision 5 that a Canvas UI opened before a component was
disabled leaves.

### 7. Rejected alternatives

1. Listing disabled and restricted components in the component list, with a
   per-user flag that says whether each may be added: every client of the
   component list would have to learn the flag, and a client that does not
   would offer them for new content. The list would also grow by every disabled
   component, each with a preview to render, including blocks that core
   provides disabled.
2. Making `view` independent of whether the component is enabled: every place
   that checks `view` to decide what to offer would start offering disabled
   components, including the component list.
3. NEUTRAL instead of FORBIDDEN for disabled components in `use`: an access
   hook that allows `use` would then make a disabled component addable.
4. A new operation name such as `place`: `use` is what Drupal core already
   calls the operation that decides whether something can be chosen, for
   example a text format.
5. Listing only the components that the edited content uses, per edited
   entity: that needs a request per edited entity and per change, and still
   misses restricted components that another user adds later.
6. Varying the internal list by usage: see decision 5.
7. Keeping previews in the internal list: rendering them is the cost that
   decision 4 avoids, for markup that is never shown.

## Consequences

1. `+B` Existing instances of disabled and restricted components keep their
   name, slot titles, and props form in the Canvas UI, so content that uses them
   stays editable (decisions 3 and 4).
2. `+T` A module can restrict adding a component without hiding its existing
   instances, by forbidding `use`. A module that forbids `view` keeps working,
   and also prevents adding (decision 1).
3. `≃T` Clients of the component list, such as the Canvas CLI and OAuth
   clients, get the same list as before on sites without a module that
   restricts components (decision 2).
4. `-T` Nothing on the server refuses new instances of components that may not
   be added yet: a client that ignores both lists can still add them
   (decision 6).
5. `-T` The Canvas UI receives the metadata of every restricted component,
   including the schemas and default values of its props, even when no content
   uses it. To keep a component from a user entirely, a module must forbid
   `view` (decision 3).
6. `-O` A disabled component can stay listed after its last instance is removed,
   and its first instance added after it was disabled can show as an
   unavailable component, until any component changes next (decision 5).
7. `-T` Computing the internal list without a cached copy searches every
   component tree field, every config entity component tree, and every
   auto-save, once for all disabled components (decisions 3 and 5).
8. `-T` The Canvas UI makes one more request to get the metadata of all the
   components it may encounter (decision 3).
