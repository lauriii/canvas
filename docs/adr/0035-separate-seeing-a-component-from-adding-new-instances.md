# 35. Separate seeing a component from adding new instances of it

Date: 2026-12-07

Issue: <https://git.drupalcode.org/project/canvas/-/work_items/3638650>

## Status

Proposed

## Context

A component tree can contain instances of a component that the current user may not add: a Site Builder disabled it after it was placed, so that only existing content keeps using it, or a module restricts who may add it. Those existing instances must keep working: they render, their props can be edited, and they can be moved and deleted.

The Canvas UI got a component's name, slots, and props form only from the component list: the HTTP API that lists the components to choose from when adding one, which the Canvas CLI and OAuth clients also use. It listed only the components the current user may see, and disabled components may not be seen. So Layers showed a generic name for their instances, slots showed machine names, and the props form lacked the right inputs.

Drupal core combines the results of access hooks with the entity type's own access result so that ALLOWED from either wins over NEUTRAL, and FORBIDDEN wins over both.

Terms used in this ADR:

- To **add** a component is to create a new instance of it in a component tree: by inserting it, by duplicating, copying, or pasting an instance, or by inserting a pattern that contains it.
- An **existing instance** is an instance that a component tree already contains.
- A component is **in use** when any component tree contains an instance of it: any revision of a content entity, in any of its component tree fields, a config entity's component tree, or an auto-save.

## Decision

### 1. `view` means "may see", `use` means "may add"

`view` is unchanged: it is allowed for enabled components, to users with access to the Canvas UI. The new `use` operation is allowed when `view` is allowed and the component is enabled. For a disabled component it is FORBIDDEN, not NEUTRAL, so that no access hook can make a disabled component addable: whether a component is enabled is the Site Builder's curation. A module restricts adding a component by returning FORBIDDEN for `use`. A module that forbids `view` hides the component entirely, and so also forbids `use`. `view label` is unchanged.

### 2. The component list lists what may be added, and nothing more

The component list (`/canvas/api/v0/config/component`) lists the components with `use` access, instead of `view` access. Without a module that restricts components, its output does not change. It gains no disabled components and no new keys, because its clients use it to choose components for new content.

### 3. An internal list of what may be seen, but not added

An HTTP API that only the Canvas UI uses (`/canvas/api/v0/ui/components/disabled`) lists, keyed by component ID, the components that the current user may not add, but whose existing instances may appear in content that the user edits. It considers the same components as the component list, and each entry is the entry that the component list would have for that component if the user could add it, preview included.

| Component | `view` | Listed |
|---|---|---|
| Enabled, `use` forbidden by a module | ALLOWED | Always, also when not in use |
| Disabled | NEUTRAL | Only when in use |
| Disabled | FORBIDDEN by a module | Never |
| Marker component | any | Never |

Restricted components are listed even when not in use, because another user may add an instance at any time. Disabled components are listed only when in use, because new content is not expected to contain them. The Canvas UI already knows marker components.

### 4. The Canvas UI offers components to add only from the component list

Everything in the Canvas UI that offers components to add, such as the Library and AI, reads only the component list. Everything that concerns existing instances, such as their names in Layers and elsewhere, slot titles, and the props form, looks the component up in both lists, and the component list wins. Layers marks an existing instance of a component from the internal list with a lock that says it can be edited, but not added. If the internal list fails to load, existing instances of its components show as unavailable, and everything else keeps working.

### 5. The internal list does not vary by usage

The internal list varies like the access results it is computed from, and changes whenever any component changes, but not when usage changes: that would make it change with every save of any component tree or auto-save, so it would hardly ever be served from cache. Until any component changes next, a disabled component whose last instance is removed therefore stays listed, which is harmless, and one that gains its first instance after it was disabled is missing, so that instance shows as unavailable. Disabling a component changes it, and the Library never offers a disabled component, but importing content or config, other clients, and a Canvas UI opened before the component was disabled, whose Library still offers it, add such instances unnoticed. Expected to be revisited if stale entries turn out to matter.

### 6. Preventing every way of adding is out of scope

The Canvas UI still lets users duplicate, copy, and paste existing instances of components they may not add, and insert patterns that contain them. Nothing on the server refuses new instances either, not even of disabled components. Expected to be decided by a separate ADR, because both need a definition of which instances already existed, across drafts, revisions, translations, and exposed slots. Refusing new instances on the server would also close the gap in decision 5.

### 7. Rejected alternatives

1. Listing disabled and restricted components in the component list, with a flag that says whether each may be added: every client would have to learn the flag, and one that does not would offer them for new content.
2. Merging both lists into the one that the Canvas UI offers components to add from, with that flag: every way of adding in the Canvas UI would have to check it, and each one that does not would offer these components.
3. Making `view` independent of whether the component is enabled: everything that checks `view` to decide what to offer would start offering disabled components.
4. NEUTRAL instead of FORBIDDEN for disabled components in `use`: an access hook that allows `use` would make a disabled component addable.
5. A new operation name such as `place`: `use` is what Drupal core already calls deciding whether something may be chosen, for example a text format.
6. Listing only the components that the edited content uses: that needs a request per edited entity and per change, and misses restricted components that another user adds later.
7. Entries without previews: that saves rendering markup that is never shown, but needs a second way to represent components for the client, which must be kept consistent with the first.
8. Varying the internal list by usage: see decision 5.

## Consequences

1. `+B` Existing instances of disabled and restricted components keep their name, slot titles, and props form, so content that uses them stays editable (decisions 3 and 4).
2. `+T` A module can restrict adding a component without hiding its existing instances, by forbidding `use`, and a module that forbids `view` also prevents adding (decision 1).
3. `≃T` Clients of the component list, such as the Canvas CLI and OAuth clients, get the same list as before on sites without a module that restricts components (decision 2).
4. `-B` Users without `use` access to a component can still add it by duplicating, copying, or pasting existing instances, or by inserting a pattern that contains it, and a client that ignores both lists can add it in any way (decision 6).
5. `-T` The Canvas UI receives every restricted component, including the schemas and default values of its props, even when no content uses it. To keep a component from a user entirely, a module must forbid `view` (decision 3).
6. `-O` A disabled component can stay listed after its last instance is removed, and its first instance added after it was disabled can show as unavailable, until any component changes next (decision 5).
7. `-T` Computing the internal list without a cached copy searches every component tree and auto-save once, for all disabled components, and renders the previews of all listed components, which are never shown (decisions 3 and 5).
8. `-T` The Canvas UI makes one more request when it loads (decision 4).
