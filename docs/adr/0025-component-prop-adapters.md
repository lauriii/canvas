# 25. Component prop adapters: expose the dormant adapter layer via parametric matching and server-evaluated preview

Date: 2026-07-17

Issue: <https://www.drupal.org/project/canvas/issues/3464003>

## Status

Accepted

## Context

Component props bind to structured data only when a field's shape matches the
prop's shape exactly, so any display logic (formatting a date, combining first
and last name, showing "Free" instead of "$0.00") had to be baked into each
component, coupling components to one content model.

Canvas already shipped the complete back-end plumbing for transforms:
`AdaptedPropSource` (multi-input evaluation, chaining, cacheability
propagation, dependency calculation), the `Adapter` plugin system, and config
export of adapted sources inside component tree inputs. But the layer was
dormant: `PropSourceSuggester::structureSuggestionsForResponse()` computed
adapter matches and then dropped them, `AdaptedPropSource` was not
`LinkablePropSourceInterface`, no endpoint evaluated a candidate source for
preview, and only five adapters existed (two date, three image). Adapter
matching required an exact declared output schema, which cannot express
adapters whose output is "whatever the target prop needs" (fallback,
conditionals).

An alternative — a new "formatter" layer or client-side transforms in
JavaScript — was evaluated and rejected: it would duplicate evaluation logic
in the browser, break server rendering parity, and bypass the existing
shape-matching machinery.

## Decision

Build on the existing Adapter plugin system (adopt, not build):

1. **Phase 1 catalog as seven small plugins**: `is_set`, `format_date`,
   `fallback`, `equals`, `contains`, `mapping`, `combine`.
   `equals`/`contains` model if/then/else (their `then`/`else` inputs are prop
   sources themselves); `mapping` is the multi-case switch; `combine`
   ("Compose text") puts up to ten text inputs into one text — its literal
   text also covers prefix/suffix wrapping, so no separate prefix/suffix
   adapter exists.
2. **Parametric output schemas instead of plugin derivers**: an adapter may
   declare `outputMirrorsInputs: ['then', 'else']` (instead of `output`) in
   its `Adapter` attribute, meaning its output shape mirrors those inputs.
   Such adapters match *any* target prop shape; the suggestion API binds the
   mirroring inputs to the targeted prop's shape. Derivers enumerating one
   plugin variant per prop shape were rejected: they would enumerate an
   open-ended shape space and bloat the plugin list.
3. **"Any"-shaped inputs**: an input declared with an empty (`[]`) schema
   accepts any value (no JSON Schema validation); its field candidates are
   the union of fields matching the primitive shapes (string, integer,
   number, boolean).
4. **Extend the existing suggestions response, no catalog endpoint**: adapter
   suggestions are appended after all direct matches, each carrying id,
   label, and per-input slots (schema, required, mirrorsOutput, field
   candidates, and a `StaticPropSource` template for literal values). The
   client never needs adapters detached from a target prop shape. What the
   slots have in common is sent once, see decision 15. What the editor
   needs to know about an adapter besides its slots is a catalog in the same
   response, not an endpoint of its own (decision 36).
5. **Server-evaluated preview endpoint**
   (`POST /canvas/api/v0/ui/content_template/prop-source-preview/{entity_type_id}/{entity}`):
   evaluates a candidate prop source through `PropSource::parse()->evaluate()`
   against a host entity. One source of truth for transform semantics; no
   JavaScript reimplementation. Its errors say where they are in the tree of
   transforms (decision 28).
6. **The UI writes the nested `adapter:<id>` form uniformly**, even for
   single-input transforms that could use the flat `EntityFieldPropSource`
   `adapter` key (which remains read-supported). Multiple transforms on one
   prop are presented as a list of steps and serialized as nested
   `AdaptedPropSource`s; arbitrary graphs stay a data-model capability, not a
   UI surface. Amended by decisions 16, 18 and 19: the list was strictly
   linear at first, with the previous step always in the primary input of
   the next and no other transform in a step.
7. **`AdaptedPropSource` implements `LinkablePropSourceInterface`**, so an
   adapted prop renders as a "linked" prop in the component instance form,
   with a label contextualized by its first linkable input (e.g. "Date
   conversion: Authored on").
8. **Type-aware offering and required-prop safety**: an adapter is only
   suggested when its primary input (the first required input — the data
   being transformed) has at least one field candidate, and when every
   other required input is bindable (no Date Conversion on bundles without
   date fields). For a required target prop, inputs declared in the adapter's
   `requiredInputsWhenOutputRequired` (a conditional's `else`, a mapping's
   `default`) become required, and required inputs not declared
   `emptyToleratingInputs` offer only required fields as candidates — the
   same rule direct field matches follow. For the primary input every
   candidate counts toward offering the adapter, also one that can be
   empty: a later step of a chain can handle the empty value. Parsing independently validates
   the structure of an adapted prop source (existing adapter, declared input
   names, configured required inputs, parsable nested sources), so a
   malformed one is a validation error when a component tree is saved, and a
   misconfigured stored tree fails loudly instead of silently emptying a
   required prop.
9. **No storage or config-schema structure changes**: adapted prop sources
   already serialize into component tree inputs, which live in exportable
   config entities, so deployability comes for free. One validation change
   was required: the `ComponentTreeMeetRequirements` constraint on content
   template component trees no longer lists `adapter` as a forbidden prop
   source type. Other config-owned trees (patterns, page regions) continue
   to forbid it, because they also forbid the `entity-field` sources that
   adapter inputs may nest. The stored structure is unchanged by
   translation too: the config schema of a translatable prop describes the
   stored keys of its adapted prop source (decision 24).

10. **Catalog extension from building five realistic templates**: the
    conditions `compare` (numbers), `date_condition` (a date compared with
    now) and `when_set` (decision 35) use the same `then`/`else` shape as
    `equals` and `contains`; `format_number`, `plural` and `calculate`
    cover number display with closed lists of options and no formula
    language;
    `build_url` composes a link from a fixed prefix and an encoded field
    value. Each is a separate small plugin: an operator on `equals` was
    rejected, because its comparison rules (text, booleans) do not apply to
    numbers.
    - Amended: `date_condition`, the relative display of `format_date` (now
      `relative_date`) and the count of `day_count` to the current day (now
      `days_from_today`) are in an optional submodule (decision 29).
    - Amended: `calculate` and `build_url` are in another optional
      submodule, written with the adapter API only (decision 44).
11. **Settings are declared, not inferred**: `inputCandidateSchemas` on the
    `Adapter` attribute says which fields are offered for an input. An empty
    list makes the input a setting that only a literal populates (an
    operator, a date format, a separator). One parameter covers both "no
    fields" and "other fields than the schema implies". An input that
    mirrors the output can only be declared without fields: its literal then
    has the shape of the targeted prop.
12. **Rules for every entity are checked when parsing**:
    `AdapterInterface::validateConfiguredInputs()` lets an adapter reject a
    configuration that evaluating one entity cannot prove safe. Every adapter
    validates the literal value of a setting against the schema of its input
    there: a content template is validated without a host entity, so an
    operator outside its list would otherwise be detected only when an entity
    is rendered. `build_url` also uses it to require a literal prefix that
    fixes the scheme (`http`, `https`, or none for a root-relative path) and
    the host. The field value is percent-encoded, so no field content can
    change either.
13. **Time-based results carry their own lifetime**: `date_condition`,
    `relative_date` and `days_from_today` (decision 29) take the current time
    from `TimeInterface` and return a max-age until the result changes, with
    the `timezone` cache context when the current day matters. A result that never changes again stays
    permanently cacheable. The Internal Page Cache ignores a max-age (core
    issue 2352009), so a page served to anonymous visitors kept a stale
    result until one of its cache tags was invalidated. Canvas expires the
    pages that show a time-based result when it goes stale (decision 26).
14. **Input candidates are curated in the suggester, direct matches are
    not**: the shape matcher keeps deciding which fields match a prop. For
    the inputs of an adapter the suggester adds what a transform needs and
    the matcher cannot express — the stored key of a list field next to its
    label, decimal fields as text, the creation date of a referenced entity
    — and leaves out what a transform does not need: revision metadata,
    image dimensions, file size and status, and fields that an anonymous
    visitor may not view. The last rule asks core's field access for the
    anonymous user instead of listing field names. Direct field matches are
    unchanged, so a prop can be linked to a field that no adapter input
    offers.
15. **The suggestions response sends what the input slots share once**: the
    response is `{props, candidates, candidateSets, staticTemplates}`.
    - A slot refers to a candidate set and to a static template by an ID.
      Each candidate, each ordered list of candidates and each template is
      sent once. Input slots that repeat (the pairs of `mapping`, the text
      inputs of `combine`) are described once, with the number of times
      they repeat.
    - A component instance form of a content template carries the same
      structure once, next to its HTML, instead of the suggestions of a
      prop in the HTML of every label of that prop.
    - A candidate says what its value is like: the shape of the value,
      whether it is never empty, and the options of a list field. A slot
      that only offers fields that are never empty refers to the list with
      every candidate and says so, instead of getting a shorter list. A
      client can then also offer the optional fields, where a later step
      of a chain handles an empty value. The editor does: it applies the
      rule by which `AdaptedPropSource::evaluate()` hands "required" down a
      chain. It also offers the values of a checkbox or a list field to
      compare with, in place of typed text.
    - A static template names the property that holds the typed text of a
      value that is stored as several field properties. The editor has no
      table of field types.
    - The editor expands the response in one function. The transform panel
      and the serialization of a transform keep working on slots that hold
      their candidates.
    - The first format repeated the full candidate list in every slot of
      every adapter of every prop. The suggestions of a 54-prop component
      were 2.6 MB of JSON, and are 290 KB now.
    - The adapters still come per prop (decision 4). A catalog of adapters,
      detached from the props, would remove the rest of the repetition. It
      was not built: the editor would have to bind the inputs that mirror a
      prop itself, and to decide itself whether an adapter is offered. The
      type-awareness rules of decision 8 would then exist twice.
    - Amended by decision 36: what does not depend on a prop (labels,
      defaults, operators, conversions) is sent once per response, as a
      catalog of the adapters. The slots and the offering stay per prop.

16. **The previous step can feed a branch, and one rule says which nested
    transform is the previous step.** Building five realistic templates
    showed that a strictly linear list cannot combine two conditions, nor
    give a Mapping a default that is itself a rule. Both are a transform in
    `then`, `else` or `default`, which the stored model always allowed.
    - No `all_of` or `any_of` adapter was added. AND is "if A then (previous
      step) else no", OR is "if A then yes else (previous step)". The editor
      lets the author put the previous step into any input that mirrors the
      prop, instead of only the primary input. The primary input is then
      bound to a field or a value. This needs no change on the server.
    - The stored value does not say which nested transform is the previous
      step, and the format was not extended with a marker:
      `AdaptedPropSource` normalizes a source to its adapter and its inputs.
      The order in which the inputs are stored was rejected as a marker too:
      a JSON object has no order that every writer keeps. Instead the editor
      reads by a fixed rule: the previous step is the nested transform in
      the first input that holds one, the primary input before the inputs
      that mirror the prop, those in declaration order, and the text inputs
      of Compose text by number. Every other nested transform belongs to its
      step.
    - The editor only writes what the rule reads back the same way, so a
      transform reopens with the steps it was built with. The price is an
      asymmetry: the previous step in `else` excludes another transform in
      `then`. The same tree is then built the other way round.
    - A typed primary input (a number, a date) cannot take the output of a
      previous step of another type. For an adapter that has an input that
      mirrors the prop, the previous step starts in `then` there.
    - See "The chain link rule" in `docs/prop-adapters.md`.
17. **Only the branch that an adapter selects is evaluated.** Every input
    was evaluated before `adapt()`, also the branch that the adapter does
    not output. With a transform in a branch (decision 16) that became
    visible: a transform in the branch that is not selected could fail the
    prop (an access error, a value its adapter rejects), and its
    cacheability applied. A relative date in `else` gave every entity a
    max-age.
    - An adapter declares its branches (`branchInputs` on the `Adapter`
      attribute): the mirroring inputs that it outputs as they are, without
      reading them. `AdaptedPropSource` gives the adapter a placeholder for
      a branch and evaluates only the one that `adapt()` returns.
    - A method that names the selected branch was considered in place of
      the placeholder. It would compute the condition twice, or move the
      cacheability that a condition adds itself (`date_condition`) out of
      `adapt()`.
    - Deriving the branches from `outputMirrorsInputs` was rejected:
      `fallback` reads its mirroring `value`. A branch is declared.
    - The required-prop rule is unchanged for the value that is output: the
      selected branch is evaluated as required. An empty field in the other
      branch no longer fails the prop.
    - The live preview evaluates one entity, so it only checks the branch
      that this entity takes. Literals are still validated in every branch.
18. **A branch of a step can hold a transform of its own, one level deep.**
    Decision 16 gives a step one nested transform. Two cases need a second
    one: a condition on the output of a transform that selects another
    transform, and a condition on a field that selects between two
    transforms.
    - The editor shows the transform of a `then`, `else` or `default` in a
      box inside the row of that input, edited in place. A drill-down view
      was not built: the box fits the width of the panel, and the step
      stays readable as a whole.
    - It is one transform: no list of steps, and no transform in its own
      inputs. The stored model nests without limit, and the editor keeps
      what is nested deeper as it is stored.
    - A branch has the shape of the prop, so the transforms offered for the
      prop are offered for it. No request and no new suggestion data are
      needed.
    - The chain link rule of decision 16 stays as it is: the first nested
      transform of a step is the previous step. A transform in a branch is
      therefore only built after an input that holds a transform. The first
      step has none. The author adds that transform as a step before and
      picks "Previous step" in the branch, which stores the same tree. A
      marker in the stored value was rejected again: only two editor forms
      of one tree would need it.
19. **A Compose text step can hold transforms as pills.** A text with two
    formatted values (`€68,000 – €85,000`, two dates, two counts with their
    singular or plural) needs two transforms in one Compose text. The
    stored model allowed it: a text input holds any prop source.
    - A transform pill is a transform in a text input, shown as a pill in
      the text and edited in a box under the pill editor. It is one
      transform, one level deep, by the rules of decision 18. The
      transforms offered for the prop are offered for it: Compose text only
      targets a text prop.
    - The chain link rule of decision 16 stays as it is: the nested
      transform in the text input with the lowest number is the previous
      step. A rule by count ("a Compose text with more than one nested
      transform shows all of them as pills") was rejected: removing one
      pill would turn the other one into a step. So only a Compose text
      that has a previous step holds transform pills, and the first
      transform of a text is added as a step before it. The number of a
      text input is not its position in the text, so the pills can be in
      any order.
    - No server change. The server evaluates only `text_1` as required,
      which the editor gives to a part that is never empty, so a transform
      pill may read a field that can be empty. `plural`, `format_number`
      and `format_date` output nothing for an empty input.
    - The text around an empty pill stays: the rule that literal text only
      decorates applies to the whole value. Text that must go with a value
      is put into the transform (the prefix of Format number, the texts of
      Singular or plural, a Compose text as the pill). A list of steps
      inside a pill was not built. An optional date with text of its own is
      therefore built as steps of the list.

20. **The prop-link menu is field first.** Authors know the field they
    want ("show this notice when Sponsor is set"); the menu asked for the
    mechanism first ("Transform ›", then Is set, then the field). It now
    lists the fields that can populate the prop, and the transform follows
    from the field that is picked.
    - A field that does not fit the prop as it is is listed with an implied
      conversion: Fallback for an optional field, Date conversion and
      Format number for a text prop, Equals (a list field) and Is set (any
      field that can be empty) for a boolean prop, Mapping for a prop with
      allowed values. The menu already did this for Fallback and Date
      conversion; the other four extend the same mechanism, in one table
      in the editor (`FIELD_CONVERSIONS`). Amended by decision 36: each
      transform declares its conversion, and the table is gone.
    - A conversion is stored as the transform that exists for it. No
      stored format and no server change: the fields of a conversion are
      the candidates that the suggestions already send for the primary
      input of its transform, with what decides between them (`required`,
      `options`, `requiredCandidatesOnly`). A conversion that needs no
      value from the author is applied at once, the other ones open the
      panel with the field bound. A date conversion of a date text opens
      the panel too: the field may store a date only, which the suggestions
      do not say, and the default format would add a time of `00:00`.
    - A field is listed once, with the first conversion that applies. A
      list field is offered by its keys for Equals and Mapping, which keep
      working when an option label is edited, and by its labels for Is
      set.
    - The mechanism stays reachable: "Use a transform" lists every
      transform, and "Edit transform" is the first item while the prop
      holds one. A stored value that no field of the menu stands for is
      edited there, unchanged. Amended by decision 46: "Edit transform" is
      gone, and the badge opens the panel.
    - The field that the prop reads is checked, whichever transform reads
      it, and picking it opens that transform. A pick replaces a stored
      transform only when it is another field: one click on the field that
      the badge names must not overwrite a chain or a condition.
    - The badge of a linked prop names the field and gives the transform as
      a hint. It is read from the label of the stored source, which names
      the transforms on the way to the first field. A label of its own in
      the response was not added: the label is already sent with the form.
    - Menu hygiene follows the label: the fields of the bundle first, a
      field with a path under "More fields", a search field from 8 fields
      on. A relevance filter on the server can still drop fields that no
      author needs.
    - Built on this: one condition row with an operator picker (decision
      21), and field tokens inside a text prop (decision 23). They change
      where a transform is edited, not what is stored. The settings of a
      transform stay in the menu of the prop and the panel (decision 22).

21. **A condition is one row with an operator, stored as the separate
    transforms.** Six transforms test a value: Is set, If set, Equals,
    Contains, Compare numbers and Compare date with now. An author had to
    know which of them has the test they want, and which of its inputs
    (`negate`, `position`, `operator`, `condition`) say it. The panel now
    shows each of them as one row (If · field · operator, then the value to
    compare with, `then` and `else`), and the menus list them as one
    "Condition" entry.
    - The operators follow the kind of the field, as the suggestions
      describe it (decision 15): any field is set or not set; a text, a URL
      and a list field equal, contain, start or end with; a number is
      compared; a date, also a timestamp, is past, future, or within N
      days; a checkbox is on or off. An operator is only listed when its
      transform is offered for the prop and offers the field.
    - Each operator is stored as a transform that exists, with its settings,
      from one table in the editor (`CONDITION_OPERATORS`). No adapter, no
      stored format and no server change. Amended by decision 36: each
      transform declares its operators, and the table is gone. One "If…" adapter with an
      operator input was rejected: it would repeat the evaluation, the
      validation and the cache lifetime (decision 13) of five adapters, and
      the stored values of the separate ones would need an update path.
    - The operator of a stored condition is read from its transform and its
      settings. A condition that keeps its operator is written back as it
      was stored, and so is a setting that keeps its value when the operator
      changes. A stored condition that no operator describes (a `negate`
      bound to a field) is shown with its inputs, as before.
    - Another operator converts the step and keeps the field, the previous
      step, `then`, `else`, and the value to compare with where the other
      transform takes it. Is set has no branches: for a boolean prop it
      stands for `then` true and `else` false, and If set for any other
      branches.
    - "is on" and "is off" are Equals with the texts `true` and `false` that
      the choice of Yes and No stores. A checkbox without a value is
      neither, as before. "does not equal" Yes is offered for a checkbox for
      that case.
    - The badge keeps the label of the stored transform. Naming the
      operator there needs the kind of the field, which the badge has, and
      is left for later (settled by decision 42).

22. **The settings of a transform stay in the menu of the prop and the
    panel, not under the prop.** A floating panel for every transform hides
    the one setting that most props have (the operator, the cases, the date
    format) behind a menu and a popover. Settings under the badge of a prop
    that holds one transform were built: collapsed to one line that said
    what they were, expanded on click, with the controls of the panel and
    an Apply that waited for the preview. They were removed on product
    feedback, which asked for no settings below the field: edits stay in
    the contextual menu of the prop and the panel that it opens.
    - The badge is one button that opens the panel, and the panel holds
      both the field and the transform: its field row opens the field menu
      of the prop. Two earlier shapes were rejected on product feedback:
      the whole badge opening the panel, with the field changed only from
      the link icon, made changing the field too hard to find; a badge with
      two targets (the field opened the menu, the transform the panel)
      sent the author to two places depending on where they clicked. The
      badge names the field and gives the transform as a hint (decision
      20).
    - The panel and the input with field tokens of a text prop (decision
      23) share one editor (`AdapterStepsEditor`): the controls, the rules
      and the live preview are the same. The input shows no settings of a
      transform token either: inserting one, or clicking its pill, opens
      the panel with the text. Amended by decision 46: "Advanced…" is gone,
      and a pill of a field opens the panel too.
    - An edit is applied with Apply, which waits for the preview, in both.
      Applying every change as it is made was rejected: a text typed letter
      by letter would store incomplete values, each one a step of undo, and
      the form is rendered anew after every stored change. Amended by
      decision 49 for the input: it stores an edit as the other inputs do.

23. **A text prop takes field tokens in its own input.** Compose text was a
    mode: an author picked a transform, then built "Paid for by [Sponsor]"
    in a floating panel. The input of a text prop now holds the text with
    its fields, and transforms, as tokens.
    - The input is the pill editor of the panel, in a variant that edits one
      text: one editor in both places, with the same rules for numbers,
      required parts and transform pills.
    - The text is stored as the transforms that exist. Text alone is the
      static value of the prop. Text with fields is a Compose text. A text
      with a transform token is that transform as the step before a Compose
      text, with the pill of the previous step where the token is: the
      chain link rule reads it back as it was built, because the previous
      step has the lowest number among the nested transforms. A token inside
      the Compose text that is the first step was rejected: the chain link
      rule would read it as the previous step, and a stored format change
      was out of scope.
    - Inserting the first token into the plain input (amended by decision
      46: from the field menu of "+ Add field", whose separate insert menu
      is gone) stores the text at once when it is complete: it holds no
      value that the author must still set. A transform token, and a text
      whose fields can all be empty for a required prop, open the panel
      instead. After that, edits are applied with Apply, as in the panel
      (decision 22): the form is rendered anew after every stored change,
      which would lose the caret. Amended by decision 49: edits are stored
      as the author types.
    - Removing the last token stores the plain text again, not a Compose
      text of literal text: the prop is back to the value it had before
      tokens, and its own input.
    - Amended by decision 47: a text of one field or one transform and no
      text is stored as that field linked as it is, or that transform
      alone, and a field or a transform that the input can show is shown
      there, not with the badge.
    - A stored value that the input would write otherwise (a chain of more
      steps, a separator, a transform that the panel cannot show) keeps the
      badge, is edited through "Edit transform", and is not changed.
    - Rich text props take no tokens: Compose text outputs plain text, which
      the shape matcher does not offer for HTML, and inserting a field into
      markup would need escaping that no transform does.

24. **The literals of a transform are translated with config translation.**
    A multilingual site needs the text that a transform outputs (a button
    label, a note, a Mapping output) in each language.
    - `t()` was rejected: a literal is content of the template, typed by an
      author, like the static value of a prop. It deploys with the template
      and is translated with it, through config translation and TMGMT.
    - Each literal is a translatable value of its own, at its own key
      (`inputs.<prop>.adapterInputs.then.value`). This extends the
      value-based translatability of
      [ADR 0010](0010-dynamic-config-schema-for-component-tree-translatability.md)
      into the inputs of an adapted prop source: the config schema of a prop
      populated by one is generated from its stored keys, instead of
      `type: ignore` for the whole prop. A translation of the whole
      prop would have copied the fields and settings of the transform into
      every language, and hidden later edits of them.
    - The adapter declares which inputs are translatable
      (`translatableInputs` on the attribute), not a list in the schema
      generator: the author of an adapter knows which literal visitors read.
      Comparisons and Mapping cases are not translatable: they are compared
      with the value of a field, which is the same in every language.
      Choices from a list, numbers, booleans and parts of a URL are not
      translatable either. The separators of a number follow the language
      of the page instead (decision 37).
    - A literal is translatable only in a prop that is translatable, by the
      rule for the static value of a prop: the `then` text of a transform on
      a tone prop is not, and a Mapping output of a link is, like a static
      link. Only a transform whose output reaches the prop holds
      translatable literals: one whose output is compared (in the `value` of
      a Mapping) would no longer match its comparison once translated.
    - A Compose text is translated as its pattern, one string (see "Compose
      text" below). Without any field it has the pattern `{1}` and the
      literal `text_1`: the literal is translated then, and the pattern,
      which holds no text, is not offered. Storing such a text as a pattern
      without placeholders was rejected: `text_1` is required.
    - The translation form names each literal by its input and its
      transform, and the prop by its transform. It validates the translated
      literals as the adapter validates its inputs (the placeholders of a
      pattern), and no translation that the adapter rejects is stored.
    - Translations of nested keys must not outlive the transform. A
      component version update keeps exactly the translated literals that
      were merged (not a rejected one, whose merged value is the default
      text), and
      Canvas leaves out the translation of a key that a draft no longer has
      wherever it merges a translation into a draft (the preview, the
      validation before publishing), as core does when the draft is
      published. A key that a draft keeps with another meaning (a Mapping
      row number used again, a step that moves into the place of another
      one) is handled by decision 25. An identity per literal that the
      translation would refer to was rejected: it is a stored format change,
      and config translation has no way to refer to anything but keys.

25. **A translated literal is kept while it keeps its context, and only
    when its transform accepts it.** A key of a translated literal can come
    to hold another literal: a Mapping row number is reused for the next
    row after a row is removed, and adding or removing the last step of a
    chain can put `then` of a Contains where `then` of an Equals was. Its
    translation would then show for another case.
    - Ignoring a translation when it is applied (at render time) was
      rejected: a reused row has the same key and the same shape as the
      removed one. Only a save that replaces the one with the other has
      both versions. Translations are pruned when a content template is
      saved, by any path (`AdaptedPropTranslationPruner`, a config save
      subscriber next to core's own pruning of removed keys). A draft is
      compared with the stored template wherever a translation is merged
      into it (the preview, the validation, component updates), and
      staged translations are pruned at publish, before they replace the
      stored ones.
    - The context of a literal is the transforms on the way to it, the
      label of each input on that way (a Mapping output is labeled with its
      case) and what its own transform reads (fields and nested transforms,
      not literals, and not its branches, which are output, not read).
      Literal values are not part of it: a changed text,
      comparison or setting keeps the translations, as a changed static
      value of a prop keeps its translation in core. Comparing the whole
      transform was rejected: adding a Mapping row would drop the
      translations of every other row.
    - A translated literal must be accepted by its transform: a translated
      Compose text pattern has the placeholders of the source and no
      other one (a doubled brace is a brace). The form and TMGMT already
      refuse others (decision 24). For one written past Canvas, the
      validation of the template reports it at the key of the literal,
      the page renders the literal of the default translation instead of
      failing the component, and the next save removes it.
    - A translation of a prop as a whole, stored while the prop had a
      static value, is dropped once the prop has a transform: it would
      replace the transform in that language.
    - Comparisons and Mapping cases stay untranslated (decision 24): they
      are compared with a field value, the same in every language; a list
      field is compared by its key, which the suggestions offer next to its
      label. The editor UI's own strings stay in English: it has no
      interface translation yet.

26. **A page expires when the output of a transform in it goes stale.**
    The Internal Page Cache stores a page until a cache tag is invalidated
    and ignores its max-age, but honors its `Expires` header. Proxies and
    browsers follow `Cache-Control`, whose max-age is a site setting.
    Leaving this to site configuration and documenting it was rejected: a
    posting kept "Closing soon" after its deadline, which is the
    contradiction the transform is for.
    - Each time-based transform records when its result goes stale, as an
      absolute time: the request time plus the max-age that its adapter sets
      (`CurrentTimeTrait::timeBasedResult()`, decision 29). A max-age is
      relative to the moment it was computed, and a render cache or Dynamic
      Page Cache hit repeats it unchanged, so a page computed from the
      response's max-age could expire up to that max-age late. A transform
      with nested ones carries the time of each, and the subscriber takes
      the earliest.
    - The time travels as an internal HTTP header attachment
      (`X-Canvas-Output-Expires`) of the evaluated prop: attachments are the
      only part of rendered output that render cache and Dynamic Page Cache
      hits keep, and `http_header` is the kind that the attachments
      processor of an HTML response turns into a header and that no
      attachments processor rejects. `CanvasOutputExpirySubscriber` removes it, and for
      a response that the Internal Page Cache may store, sets `Expires` to
      the earliest time and lowers a `Cache-Control` max-age that lasts
      longer. It runs after `FinishResponseSubscriber`, which overwrites
      `Expires` when the site's maximum age is 0, and never raises what
      core set: the lifetime is the shorter of the two.
    - Only the max-age that a transform adds itself counts. A max-age that
      is finite for another reason, of a component, a block (a Views block
      with time-based caching) or a field that a transform reads, does not
      change the headers of the page: that is core's behavior, and core
      issue 2352009 is where it changes. The subscriber is a polyfill for
      that issue, marked with a `@todo` to remove it.
    - A max-age of 0 is left to core: an `Expires` that is not in the
      future makes the Internal Page Cache store the page permanently, and
      stopping it with the kill switch would end page caching for every
      Canvas page with an uncached block.
    - A response policy that denies the Internal Page Cache for a page with
      a finite max-age was rejected: such pages would never be stored,
      while most results stay accurate for hours or days.
    - Amended: at first each component instance that Canvas rendered
      recorded the max-age of everything rendered in it, so within Canvas
      output every max-age counted, also one that was not a transform's.
      That changed HTTP caching for every Canvas page with such a block, a
      site-wide change that a page builder should not make, and its time
      was late by up to the max-age of a part with a render cache entry of
      its own. The time of a transform is exact: it is computed where the
      adapter returns its max-age.
    - Amended again (decision 29): the subscriber is part of the optional
      module of the time-based transforms, and their adapters attach the
      time themselves. `AdaptedPropSource` attached it for the max-age of
      any adapter before.
27. **The editor's shortcuts leave the keys of a control to it.** The
    shortcuts listen on the document and skipped form fields only, so
    Backspace on a button of a prop (its link icon, its badge, a pill)
    deleted the selected component. Each control of a prop stopped the keys
    itself, and the transform panel swallowed them: every new button
    brought the bug back, in Canvas and in contrib widgets.
    - Delete, copy and paste skip a key pressed in the Settings panel
      (`data-canvas-skip-component-shortcuts`), in a dialog or popover, in
      a menu or in the options of a select
      (`ui/src/utils/editorShortcuts.ts`). The panel edits the selected
      component and does not act on it. The canvas, the layers and the page
      keep the shortcuts, and so does the context menu of a component
      (`data-canvas-component-menu`): its items act on the component and
      show the same shortcuts.
    - Undo and redo still apply in the Settings panel, as in its form
      fields, but skip an element that holds an edit that is not applied
      yet (`data-canvas-unapplied-draft`): the transform panel, and the input
      with field tokens of a text prop while it differs from the stored
      value. An undo there would change the layout under the edit, or render
      the prop anew and drop the edit without a word. The browser's own undo
      of a text input applies there instead. The selects, menus and
      popovers of such an edit are portaled out of its element, so undo and
      redo also skip a key pressed in a dialog, a menu or the options of a
      select while an edit that is not applied is open.
    - A focus that drops to the page still reaches the shortcuts, as
      a click on the canvas does: a control that removes itself, or a prop
      that is rendered anew, still gives the focus to the prop or the
      panel.
    - Scoping the shortcuts to the canvas and the layers (react-hotkeys-hook
      scopes) was rejected: the shortcuts must keep working with the focus
      on the page, where a click in the preview can leave it.
28. **The error of a transform says where it is in the tree.** A preview
    error did not say which step, pill or branch failed, and the controller
    told the errors of a configuration from server faults by their class
    names, including a bare `\Exception` for a value that does not match
    an input's schema. Some messages were a placeholder (`…`).
    - Adapters throw `AdapterInputException` (a `\LogicException`) with
      their plugin ID and the input. `AdaptedPropSource::parse()` and
      `::evaluate()` prefix its path with each transform that holds the
      failing one and the input that holds it, outermost first:
      `fallback > value > format_date`. Any other `\LogicException` that an
      adapter or a nested prop source throws becomes one, for the input it
      was thrown for. A contrib adapter that throws a plain
      `\LogicException` is therefore still reported inline, with a path.
      Except the `\OutOfRangeException` of a nested input that
      must have a value and has none: it keeps its type, because the client
      model omits a required prop on exactly that type and leaves the error
      to validation.
    - The preview endpoint catches types, not class names: an
      `AdapterInputException` is a `422` with
      `{errors: [{message, path}]}`, where the path is the location of the
      error (adapter IDs and input names alternate, the failing input last).
      Other configuration errors (`\LogicException`, an unknown plugin, no
      host entity) and the errors of the targeted prop have an empty path.
      A success also returns `maxAge`, the max-age the value was evaluated
      with. Both are in `openapi.yml`.
    - The message of a nested transform's error starts with its path, so
      validation errors and logs that show only the message keep the
      context that the message wrapping "is not a valid prop source" gave
      before. The preview sends the message without it, next to the path.
      A component that fails to render logs the path too.
    - The editor names the step, the pill or the transform in a branch from
      the path, by comparing each input's source with the serialized steps.
      It does not mark them in the panel yet.
    - Which branches the preview evaluated (`evaluatedBranches`) is not part
      of the response: the preview checks only the branch the entity takes
      (decision 17), and showing the others is the multi-entity preview's
      task.

29. **The transforms whose output depends on the current time are an
    optional submodule.** Compare date with now (`date_condition`), Relative
    date (`relative_date`), Count days from today (`days_from_today`) and
    the page expiry of decision 26 are in Drupal Canvas Time-Based
    Transforms (`canvas_adapters_time`, `modules/canvas_adapters_time`). It
    is a submodule of Canvas, not a contrib project.
    - Showing such a result correctly to anonymous visitors needs the page
      expiry, which changes the `Expires` and `Cache-Control` headers of the
      pages that show it, as a polyfill for core issue 2352009. A site
      builder enables that knowingly. Without the module, Canvas changes no
      HTTP cache header, and every adapter of Canvas outputs a result that
      does not depend on the current time.
    - `format_date` with the `format` `relative` became the adapter
      `relative_date`, and `day_count` without a `newest` date became
      `days_from_today`: `format_date` keeps the absolute formats and
      `day_count` requires both dates. A mode that is a literal value inside
      a core adapter cannot move to a module without a change of the stored
      format, a plugin ID can: its provider is a config dependency of the
      template. The split was made before release, so no update path is
      needed.
    - The adapters attach the time when their result goes stale themselves
      (`CurrentTimeTrait::timeBasedResult()`), not `AdaptedPropSource`.
      Attaching it in `AdaptedPropSource` for the max-age of any adapter was
      rejected: without the module, nothing would remove that internal
      header from the response, and core would need a hook for the module.
      An adapter of another module expires pages only when it attaches its
      time the same way. A prop with nested time-based transforms carries
      one time per transform, and the subscriber takes the earliest.
    - A transform that uses one of these adapters makes the content
      template depend on the module, as every adapter makes it depend on its
      provider. Uninstalling the module removes the transforms that use
      them (`ContentTemplate::onDependencyRemoval()`), as deleting a date
      format removes the transforms that name it. What holds each of them
      reacts by decision 38: a prop is reset to its default value only when
      the transform at its top goes.
    - The editor still names `date_condition` in the tables of the
      condition row and `relative_date` in the format select of Date
      conversion, but only offers what the server suggests, and the server
      only suggests installed adapters. Without the module the date
      operators are not listed and the format select has no "Relative".
      With it, "Relative" turns a Date conversion step into a Relative date
      step of the same date, and a Relative date step shows the same select
      to turn it back (`convertDateFormatStep()`), so authors keep one
      "date format" choice. Moving these tables into the adapter
      declarations is the catalog step of the follow-up program.
    - The JSON responses of Drupal Canvas Headless are not expired, and
      this is documented as a known limitation. They copy only the
      cacheability of the rendered output, and the props of an external
      component pass on only their cacheability, so the internal header is
      dropped and the response has the site's maximum age. Carrying the
      header onto them was not part of this split: it changes what
      `canvas_headless` does with the attachments of every component, and
      the external component path in `JsComponent`. The Dynamic Page Cache
      honors the max-age, and the Internal Page Cache does not store these
      responses.
    - The module uses the `@internal` adapter API of Canvas, as part of the
      same project. Proving the API for third parties is left to a later
      submodule for `calculate` and `build_url` (decision 44).

30. **The interactions of the editor are covered by component tests.** The
    link icon, the badge, the input with field tokens and the transform
    panel had no component tests: three Playwright tests covered them,
    slowly, and these interactions change with every round of product
    feedback.
    - Vitest and React Testing Library tests sit next to the components
      (`PropLinker.test.tsx`, `LinkedFieldBox.test.tsx`,
      `TokenTextField.test.tsx`, `AdapterConfigPanel.test.tsx`). They query
      the controls by role and accessible name, so the names are tested
      too.
    - They render the props of a form with a harness
      (`ui/tests/vitest/components/PropAdapterForm.tsx`) in place of the
      form that the server sends. A prop is rendered anew when its stored
      source changes, as the server renders the form anew, so the focus
      that a new link icon or text run takes is tested.
    - The server is mocked at the hooks that reach it: the preview mutation,
      the thunk that links a prop, `usePatchProp()` and the list of
      components (`propAdapterMocks.ts`). A test holds a preview or an
      update back to see the state while it is in flight. Fake timers that
      advance with the clock skip the debounce of the preview. Mocking
      `fetch` was rejected: the update of a prop goes through the
      component instance form endpoint and the preview of the layout, which
      the tests do not need.
    - The suggestions are a pooled fixture
      (`ui/tests/vitest/fixtures/propSources.ts`) of a component in a story
      template, with a field linked as it is, Is set, a Date conversion, a
      Compose text, a plain text, a Mapping and a transform that the panel
      cannot show. The unit tests share its literal templates.
    - Playwright keeps the journeys that need the server: configuring a
      transform, saving and rendering.

31. **The props of a form share their links through one React context.**
    The link icon, the badge and the input with field tokens of a prop are
    rendered apart, from the form that the server sends. They talked
    through events on the document, keyed by the prop name only, whose
    cancellation was the only answer. One open panel, and where the focus
    goes once a prop is rendered anew, lived in module variables that
    expired after ten seconds. A panel opened from a menu item waited
    150 ms for the menu to close.
    - `PropLinkControllerProvider`
      (`ui/src/components/form/components/drupal/PropLinkController.tsx`)
      holds the open panel (prop, component and steps), the open field
      menu, a focus request and the prop that keeps the focus. It is
      provided once, above the form in `ComponentInstanceForm.tsx`: the
      form is mounted anew on every undo and redo, and the state outlives
      it. Each part names its component. The panel and the menu close when
      another component is selected.
    - It is a small external store read with `useSyncExternalStore`, so a
      prop renders again only when its own part changes, and the badge gets
      a synchronous answer: `openTransform()` returns whether the panel
      opened, else the badge opens the menu. There is room for one panel,
      so one panel at a time holds by construction.
    - A focus request is taken in an effect of the element that is rendered
      anew, keyed by the component and the prop. It moves only a focus that
      is lost, and lasts until it is taken, replaced, or the author
      clicks. Nothing expires after a time: a click
      or a focus that the author placed elsewhere ends it.
    - A menu item opens the panel from `onCloseAutoFocus` of its menu, once
      the menu is gone, in place of a timer.
    - While a panel is open, the Undo and Redo buttons of the editor are
      disabled and the undo and redo keys do nothing outside it. The
      controller mirrors that a panel is open to the editor's store
      (`ui.unappliedEditOpen`), because the buttons are in the top bar,
      outside the form. An undo while the panel is open changed the stored
      value under the draft, which Apply then overwrote. Seeding the draft
      anew from the undone value was rejected: it drops what was edited.
    - Keeping the whole state in the editor's Redux store was rejected: the
      steps of a draft and the focus requests are local to the form and
      need no undo history.
    - The menu and the panel name the link icon that opened them, by its
      position among the link icons of the prop in the form. A prop of
      several values has its link icon twice (with its label and in the
      header of the table of its values): keyed by the prop only, both
      opened their menu and their panel at once. An ID of the
      `PropLinker` instance was rejected: the instance is mounted anew
      with the form, and the open panel would close.
    - Amended by decision 46: the open field menu also records whether it
      inserts at the cursor, so that its mode outlives a remount. The input
      with field tokens registers an insert handle with the controller,
      which is not state. The link icon is now "+ Add field".

32. **The editor code is split by domain, without a change of behavior.**
    `adapterSource.ts` held the logic of the editor in about 4,400 lines,
    `AdapterConfigPanel.tsx` its panel in about 2,400, and one test file the
    unit tests in about 7,500.
    - The logic is in one module per domain under
      `ui/src/components/form/components/drupal/adapters/model/` (the chain
      and its codec, Compose text, Mapping, the condition row, the field
      menu and others). `adapterSource.ts` re-exports them, so the code
      that imports it did not change. No module imports React or the
      editor's state, so the codec can move to a package that the CLI also
      imports.
    - The parts of the panel are one component per file under `adapters/`.
      `AdapterConfigPanel.tsx` keeps the floating panel shell.
    - The unit tests are one file per module, with a shared fixture.
    - Each split is a commit that only moves code. The code had no other
      change: a helper that another module now uses gained `export`, and
      imports were added. Splitting the steps editor into a step card, an
      input row and a condition row was left for later: they read the
      state of the steps editor, so that split changes code.

33. **Each input is declared in one place, with an `AdapterInput`.** The
    `Adapter` attribute held eight parallel lists keyed by input name:
    `inputs` (the schemas), `requiredInputs`, `outputMirrorsInputs`,
    `branchInputs`, `requiredInputsWhenOutputRequired`,
    `emptyToleratingInputs`, `inputCandidateSchemas` and
    `translatableInputs`. A branch input was named in five of them, and the
    attribute needed cross-checks for names that one list had and another
    did not.
    - `inputs` maps each input name to an `AdapterInput` with `schema`,
      `required`, `requiredWhenOutputRequired`, `toleratesEmpty`,
      `mirrorsOutput`, `branch`, `setting`, `candidateSchemas` and
      `translatable`. `output` and `literalsOnlyDecorate` stay on the
      attribute: they are about the adapter, not one input.
    - A setting is `setting: TRUE`, no longer an empty list of candidate
      shapes. An adapter is parametric when an input mirrors the output.
    - `AdapterInterface::getInputs()` returns the declarations. The methods
      that read one list each (`inputIsRequired()`, `getBranchInputs()`,
      `getOutputMirroringInputs()`, `getInputCandidateSchemas()` and
      others) were removed.
    - The input names, their order and the stored IDs did not change: the
      suggestions are the same, byte for byte, for the components and
      bundles of the showcase.
    - Labels and descriptions of inputs and of enum values were left for the
      catalog that the editor reads (decision 36).
    - The API stays `@internal` until an adapter outside Canvas proves it.
      Amended: it is `@api` (decision 45).

34. **Adaptation is pure.** An adapter received each input with
    `addInput()`, which set a property of the same name, and `adapt()` read
    those properties. Every input name had to be a typed property, the
    numbered inputs of Compose text and Mapping needed overrides that
    collected them into arrays, and an instance carried the inputs of its
    last evaluation.
    - `processInput($input, $value)` checks and converts the value of one
      input and returns it. `adapt(array $inputs)` gets the value of every
      declared input, `NULL` when an input is not configured or has no
      value, and returns the output. Neither keeps anything: an instance can
      evaluate any number of prop sources.
    - Two methods, not one `adapt()` that also checks: an error that
      `processInput()` throws is reported for that input without the
      adapter naming it.
    - An adapter whose typed property could not hold `NULL` had its output
      set to nothing by `AdaptedPropSource`, which caught the `TypeError`.
      Each such adapter (`day_count`, `unix_to_date`, the image adapters,
      `days_from_today`) now returns nothing for a missing value itself. An
      empty `imageStyle` of `image_apply_style` now falls back to the
      original image, as its documentation says, instead of giving nothing.
    - An array, not a typed object of input values: the names are the
      stored keys, and the declarations already describe each value.

35. **The conditional "is set" is `when_set`.** It was `if_set`, one letter
    from `is_set`, which outputs a boolean. Adapter IDs are stored in
    content templates, so they were settled before release. `when_set`
    reads as what it does (then/else when the value is set) and differs from
    `is_set` by a word. Its label, "If set", did not change. The other IDs
    and the input names stayed as they were.

36. **The editor reads what it knows about an adapter from its
    declarations, sent once as a catalog.** The editor held its own copy of
    what each built-in adapter means: the conversions of the field menu
    (`FIELD_CONVERSIONS`), the operators of the condition row
    (`CONDITION_OPERATORS` and four tables next to it), the defaults and
    the conditional inputs of single inputs (`INPUT_PANEL_RULES`), checks
    for the IDs `combine`, `mapping`, `format_date`, `relative_date`,
    `date_condition` and `is_set`, the date formats of Drupal core, and
    labels made from machine names. An adapter of another module got only
    the generic panel.
    - `AdapterInput` declares `label`, `description`, `enumLabels`,
      `default`, `defaultWhen`, `appliesWhen` and `configEntityType`. The
      attribute declares `condition` (an `AdapterCondition` of
      `ConditionOperator`s with their labels, settings, operand and field
      kinds), `fieldConversion` (a `FieldConversion`), `editor` (`pattern`,
      `pairs`) and `choiceOf`. The attribute rejects declarations that do
      not fit the inputs.
    - The suggestions response gets `adapters`: every installed adapter,
      once, with these declarations, labels translated, and the date formats
      of the site as the choices of Date conversion's format
      (`AdapterCatalog`). The editor adds it to each adapter of a prop when
      it expands the response, and knows no adapter ID. The CLI reads only
      `props`.
    - Per-prop offering stays on the server (decision 15): the catalog does
      not depend on a prop. A separate catalog endpoint was rejected: the
      editor needs both at once, and the form of a content template would
      need a second request.
    - Values, not functions: a conversion names closed lists of props and
      fields (`forProp`, `fields`), an operator closed kinds of fields. How
      the editor tells them apart stays code of the editor, as do the words
      of the condition row ("If", "Value") and the input names that the
      `pattern` and `pairs` editors and the condition row need (`then`,
      `else`), which the attribute checks. One rule (a checkbox turns "is
      set" into "is on") still names operator keys of Canvas.
    - A declared default must be what `adapt()` uses. The adapters keep
      their own `??` defaults, and a kernel test checks that the two agree,
      rather than `AdaptedPropSource` filling the defaults in: that would
      have changed what `adapt()` receives (decision 34).
    - Input labels are translatable, also in the translation form. Declaring
      them changed the context of the translations of existing literals
      (decision 25): the feature is unreleased.
    - The `pattern` and `pairs` editors count the numbered inputs that the
      adapter declares (`text_N`; `case_N` with `output_N`), up to the first
      missing number, and write no more. They had Canvas's own counts (10
      pills, 20 rows): an adapter of another module with fewer inputs got
      rows that the server rejected, and one with more was capped. A
      stored input above the count is read, not dropped.
    - An input that `appliesWhen` or `defaultWhen` depends on counts as
      holding its declared `default` while it is not stored: the panel does
      not store a default, so an input that applies for the default value
      of another one was hidden and never configured.
    - Proven by a test module: `canvas_test_adapters` declares a condition,
      `text_length`, and a component test edits it in the condition row,
      with its operators, labels and description, without code of its own.
      A kernel test covers the catalog.

37. **Plural texts have the plural forms of each language, and number
    separators follow the language of the page.** Two stored formats could
    not be translated correctly, and would have needed update paths once
    released. `plural` stored two texts, `singular` and `plural`: Polish,
    Russian or Arabic, with three or more forms, could not be translated.
    `format_number` stored separators chosen by the author, so `1,000.50`
    stayed so in German.
    - `plural` has one input, `forms`: the text in each plural form of its
      language, joined by U+0003 (`PoItem::DELIMITER`). This is how Drupal
      core stores a plural label (`plural_label`) and a translated plural
      interface text, so the generated config schema types the literal as
      `plural_label`, and config translation uses core's element for it:
      one field per plural form of the translation language. The number of
      forms belongs to a language, not to the template, which is why the
      forms are one translatable string. A list of texts was rejected: a
      translation can only translate keys that the source has, and English
      has fewer forms than Polish. The form is picked as core does for an
      interface text: the first for 1, then the plural formula of the
      language of the page (Locale's `locale_get_plural()`), the second
      form as the fallback.
    - `AdapterInput` declares `pluralForms`. The catalog sends the labels of
      the plural forms of the site's default language, and the editor shows
      a text field per form. The attribute allows it only on a translatable
      text setting. Every form must hold text.
    - `format_number`'s separators get the value `language`, the default of
      both: the separators of the current interface language from ICU (the
      PHP intl extension), else a period and a comma. A separator that the
      template sets stays the same in every language, and the other one
      defaults to the other of a period and a comma, as before: both ways,
      so each separator declares a `defaultWhen` on the other. A separator
      that follows the language is never the same character as the one that
      the template sets: it is then the other of a period and a comma. Without
      that, a thousands comma set in English gave `1,234,5` on a German page,
      and the author's preview did not show it. Two separators that the
      template sets to the same character stay so.
    - The separators stay not translatable (decision 24). Making them
      translatable was rejected: a translation can only change a separator
      that the template stores, so the default (the common case) could not
      be translated, and the literal of a list in an adapter input has no
      field widget that lists its values in the translation form. Following
      the language covers the default. A table of separators per language in
      Canvas was rejected: ICU is the source that PHP offers, and Drupal
      core has none.
    - The output of both depends on the language of the page: it varies by
      `languages:language_interface` when it does.

38. **Removing a dependency removes only the inputs that depend on it.**
    A template depends on the fields that its transforms read, the modules
    of their adapters and the date formats that their literals name. The
    whole prop was reset when any of them was removed: deleting a field used
    only in `else` dropped the transform and its translations.
    - `AdaptedPropSource::onDependencyRemoval()` walks the tree. An input
      cannot stay when its source or its literal depends on the removed item,
      or when its nested transform went. An optional input is removed. A
      branch that the transform cannot do without outputs the default value
      of the prop, while every step on the way mirrors the output. Any other
      input that it cannot do without makes the transform go as a whole, and
      its holder reacts by the same rules, up to the prop, which gets its
      default value as before. A transform also goes when its adapter's
      module is uninstalled, or when what is left is not valid. So does one
      whose literals only decorate the fields (`literalsOnlyDecorate`,
      Compose text) when only literals are left: they would be output on
      every page, where they were output only next to a field.
    - The adapter says which inputs go together, with
      `AdapterInterface::onInputDependencyRemoval()`. `AdapterBase` reads
      the declarations (`required`, `requiredWhenOutputRequired` while the
      output is required). `mapping` removes the case of a removed output.
      The literal that names a dependency is found by leaving each literal
      out of `calculateInputDependencies()` in turn, so adapters need no
      second declaration of it.
    - Each change is logged as a warning when the template is saved: the
      template, the component instance, the prop, the removed item, and the
      input that went or now outputs the default value, or that the prop was
      reset. Nothing else tells a site builder why a template changed. The
      log waits for the save because the config system also calls
      `onDependencyRemoval()` to list what a removal would change, for
      example on the confirmation form of a field deletion.
    - The context of a translated literal no longer includes the branches
      of its transform (decision 25). A branch is output, not read: what it
      holds does not change what `then` means when `else` changes. Without
      this, removing a field from `else` would have pruned the translation of
      `then`.
    - Rejected: rewriting a Compose text pattern without the removed pill,
      and replacing a Fallback by its `default` when its `value` goes. Both
      move or change a translatable literal, so its translations would be
      lost or no longer match; the transform goes as a whole instead. Also
      rejected: an empty literal for a lost branch. A literal of the shape of
      the prop cannot be built without a field type, and the default value of
      the prop is the value that a reset prop already shows.

39. **The server describes a linked source part by part.** The badge of a
    linked prop named its field and its transforms by splitting the label of
    the source on `: `. A translation can punctuate that label otherwise, a
    field label can contain `: `, and the label followed the inputs in the
    order in which they were stored, which two writers can choose
    differently.
    - `AdaptedPropSource::describe()` lists the transforms on the way to the
      field, each with its ID, label, `hint` and path of input names, and
      the field with its label, source and path. `LinkedProp` renders it
      with the badge, as JSON. The badge reads nothing else.
    - Each transform leads to the next by its first input, in the order in
      which the adapter declares them, that holds a field or a transform.
      `label()` follows the same inputs, so the label is the same for two
      stored orders. The field menu marks the same field
      (`linkedFieldSource()` reads the inputs in the order of the catalog).
    - The `hint` of a condition without branches is the label of the
      operator that it stores ("Is not set"). The server finds it from the
      declared operators, as the badge did before.
    - Rejected: a client that parses the label with a separator that each
      translation must keep, and sending the stored source only, which
      leaves the client to find the field and the labels of the transforms
      again.

40. **The server implements the chain link rule, and both
    implementations run the same cases.** The rule (decision 16) existed
    only in the editor. A transform written by other code (a recipe, an
    agent, the CLI) could parse and still reopen in the panel with other
    steps than its author meant, and nothing checked that the editor and the
    documentation agreed.
    - `AdaptedPropSource::getChainInputNames()` and
      `getChainLinkInputName()` read a stored source by the rule. The
      server does not use them to evaluate: a stored tree is evaluated as it
      is, whatever its steps.
    - `tests/fixtures/prop-adapters/chain-link.json` holds the cases: a
      stored source and its steps. A kernel test and a Vitest test read the
      same file. It lists the declarations of the adapters that its cases
      use, which the kernel test compares with the plugins: the editor test
      reads the cases with the declarations that the server has.
    - The agents context of the CLI (`prop-transforms.json`) lists the
      transforms offered for each prop, the catalog and the rule. It
      dropped every suggestion without a `source`, so agents saw no
      transform at all.
    - `tests/fixtures/prop-adapters/combine-pattern.json` holds how a
      Compose text pattern is read, which both `CombineAdapter` and the
      editor implement. A kernel test and a Vitest test read it too.
    - Rejected: sending the steps of each stored source in a response. The
      editor reads the steps itself from the source and the catalog, and the
      rule is about what a writer stores, not about what the server sends.
    - Deferred: moving the editor's codec (`sourceToSteps()`,
      `stepsToSource()`, the Compose text pattern) into a package that the
      CLI imports (decision 32 made that possible). The codec works on the
      editor's steps: each step holds the input slots and field candidates
      of the suggestions response, which the CLI does not build, and the CLI
      builds no transforms: it pushes the templates that an author or an
      agent wrote, as they are. It moves when a writer outside the editor
      needs it. Until then the fixtures, the server methods and the rule in
      the agents context keep writers in line.
    - Deferred: shared cases for when the output of a step must have a value
      (the editor's `stepMustHaveValue()`, the server's handing down of
      "required"), and cases that evaluate a source against an entity. The
      editor decides the former from the candidates of the suggestions
      response, not from the stored source, so a case needs a suggestions
      response too. The editor evaluates nothing: the preview asks the
      server.

41. **A stored transform is stored API, and a change of it ships with an
    update.** The feature is unreleased, so stored formats changed without
    update paths so far. From the first release on, a content template and
    its translations hold transforms that a site cannot rebuild by hand.
    - Stored API: the shape `{sourceType: "adapter:<ID>", adapterInputs}`,
      adapter IDs, input names (also the numbered ones), enum values, the
      forms of literals that an adapter reads (the `{N}` of a pattern, plural
      forms), what an input means (schema, required, default), and the
      order of the required and mirroring inputs, which decides the primary
      input and the chain link rule (decision 40).
    - Also stored API, settled after a review of decision 45: the
      declarations that decide how a stored transform is read or what it
      outputs. These are `literalsOnlyDecorate` (literals output nothing
      without the fields around them), `editor` (with `pattern` the text
      inputs hold the previous step, with `pairs` the cases and outputs do
      not), and an input's `requiredWhenOutputRequired`, `toleratesEmpty`,
      `branch`, `mirrorsOutput` and `pluralForms`. What only decides what
      the editor offers and shows is not: `condition`, `fieldConversion`,
      `choiceOf`, and an input's `setting`, `candidateSchemas`,
      `appliesWhen` and `configEntityType`.
    - Not stored API: labels, the catalog, the badge description, the
      suggestions. Canvas sends them with the editor of the same version.
    - A change that keeps the meaning of every stored source needs no
      update. A rename or a removal ships with a `hook_post_update_NAME()`
      that rewrites the content templates (`ConfigEntityUpdater`) and the
      input paths of their config translations. A new required input or a
      changed default writes the old meaning into the stored sources.
    - Rejected: a version number in each stored transform. The adapter ID
      already names what reads it, and an update can rewrite stored sources
      in place as other Canvas updates do.
42. **The transform panel reads as one statement about one field.** A review
    found that the panel asked for the field twice (the Field row and the
    field of the first step), showed engine values (`false`), started a
    checkbox condition with "is set", and dropped a changed draft on
    Escape without a word. The usability study that the review proposed
    was not run: the panel changes below keep the vocabulary (transform,
    step, condition) and only remove words of the engine from its strings.
    - One field control: the Field row changes the field of the first step
      in place, keeping its operator, value, branches and settings, and
      lists the other fields that this step can read. The step names the
      field without a picker. A field that the step cannot read still
      replaces the steps or links the field, as before. The stored format
      does not change.
    - The title says what the prop will show (`Visible: Sponsor is set`),
      built from the steps. The accessible name of the panel stays
      `Transform <Prop>`, so it does not change while the author edits; the
      title describes it.
    - The preview says what a value means for the prop: Shown or Hidden
      for a prop whose name says that it shows or hides something, else On
      or Off, and an allowed value by the component's label (`meta:enum`,
      which the suggestions add to the schema of the inputs that mirror the
      prop). The stored value stays available as a tooltip and to
      assistive technology. In the panel, the message of the preview
      (not its label, not "Evaluating…") is a polite live region. The
      input with field tokens does not announce its preview, which runs
      anew at every pause in typing. While a preview is pending, the last
      result stays, dimmed, instead of "Evaluating…". An edit of the
      literal text of a Compose text shows its value at once, from the
      values of the pills in the last result; the server confirms it.
    - A new condition starts with the operator for the kind of its field.
      Each operator declares the kinds it is the default for
      (`ConditionOperator::$defaultFor`): "is on" (checkbox), "is in the
      past" (date, only with the Time-based Transforms module), "is greater
      than" (number). The editor keeps no table of operator keys for it.
      Rejected: inferring the default from operators declared for one kind
      only, which would make the test module's `text_length` the default
      for every text.
    - Escape, Cancel and the close button ask in the panel before they
      discard a changed draft ("Keep editing" takes the focus; Escape
      keeps editing). A draft is changed when it no longer stores what the
      panel opened with. Rejected: `window.confirm()`, which blocks the
      editor and cannot be styled or tested as part of the panel. Apply is
      described by the reason it is disabled.
    - The badge names the operator of the condition that reads the field,
      branches or not, and what it compares the field with (`Published`
      with `Is on`), as the title does. This settles what decision 21 left
      for later: the editor reads the stored source as steps with the
      catalog, which knows the kind of the field; the server's `hint`
      (decision 39) stays for a source that the editor cannot show.
    - The input with field tokens of a text prop is described by the whole
      text, with each pill as its name in brackets (`Paid for by
      [Sponsor]`): its text runs and pills are separate controls, and a
      screen reader did not read the text that they compose.
43. **The adapter API is what an adapter of any module needs, and nothing
    more.** Decision 33 kept the API `@internal` until an adapter outside
    Canvas proves it. Each class under `src/Plugin/Adapter/`, and each class
    that an adapter touches, was sorted by whether such an adapter needs it.
    - Public (the adapter API): the `#[Adapter]` attribute, `AdapterInput`,
      `AdapterCondition`, `ConditionOperator`, `FieldConversion`,
      `AdapterInterface`, `AdapterBase` (with `validateInputValue()`,
      `numericInputValue()` and `isEmptyValue()` for an adapter, and the
      methods it overrides), `EvaluationResult`, `AdapterInputException`,
      the plugin type (discovery in `Plugin\Adapter`, derivers, the alter
      hook of the definitions) and the stored form (decision 41).
    - Internal: `AdapterManager`, `DeferredInput` (an adapter returns a
      branch input as it is and never names its class), `DateInputTrait`,
      `EntityTypeManagerDependentAdapterTrait`, `CurrentTimeTrait` of the
      Time-Based Transforms module, the adapters of Canvas (plugins), and the
      helpers in the public classes that only Canvas calls
      (`AdapterBase::numberAsText()`,
      `AdapterBase::validateConformanceToJsonSchemaType()`,
      `AdapterBase::getOutputSchema()`, `AdapterInput::getEnumLabels()`,
      `AdapterInput::getCandidateSchemas()`,
      `AdapterInputException::prefixPath()` and `::find()`), which carry
      `@internal` of their own.
    - No seam had to be added: an adapter of another module needs nothing
      internal. A time-based adapter of another module cannot make a page
      expire: `timeBasedResult()` stays internal with its module, and this
      is a documented limitation.
    - `AdapterManager` discovered annotations of a class that does not
      exist (`Drupal\canvas\Annotation\Adapter`). It discovers the
      attribute only.
    - Proven by the test module `canvas_test_adapters`: `truncate` (Shorten
      text) is a transform written with the adapter API only, with labels,
      the labels of an allowed value, a default and a pure `adapt()`.
      Kernel tests cover its discovery, the catalog, its offering for a text
      prop, its evaluation in a rendered content template and in the
      preview endpoint (with the validation of its settings), its declared
      default, and the dependency of a content template on its module: an
      uninstall removes only the `else` that holds it (decision 38).
    - The classes keep `@internal` until `calculate` and `build_url` move to
      a submodule that uses only this API. Then the list above is marked
      `@api`. Rejected: marking it `@api` now, before Canvas depends on it
      from outside its own module.
    - Amended: `calculate` and `build_url` moved (decision 44), and the
      list is marked `@api` (decision 45).
44. **Calculate and Build URL are an optional submodule that uses the
    adapter API only.** They are in Drupal Canvas Extra Transforms
    (`canvas_adapters_extra`, `modules/canvas_adapters_extra`), a submodule
    of Canvas set up as Time-Based Transforms is (decision 29).
    - Why these two: they serve narrow cases (props of exactly `type:
      number`, or exactly `format: uri-reference`), and `build_url` carries
      URL validation that Canvas would otherwise maintain in its own module.
      They are the first adapters that Canvas ships outside its own module
      and writes as another module would, so they prove the API of decision
      43 with code that ships, not only with a test module.
    - Their adapter IDs, input names, enum values and stored form did not
      change (decision 41). A stored source keeps its meaning when the
      module is enabled. Their behavior and their messages did not change.
    - They use the `#[Adapter]` attribute, `AdapterInput`, `AdapterBase`
      (`processInput()`, `validateConfiguredInputs()`, `numericInputValue()`
      and `isEmptyValue()`), `EvaluationResult` and `AdapterInputException`.
      No public seam had to be added. `ExtraAdaptersTest` fails when the
      code of the module names another class of Canvas, or of another
      submodule, or calls a method that decision 43 keeps internal. It reads
      names in the code: a service fetched by its ID is not seen (a
      documented limitation).
    - A content template that uses them depends on the module, as on the
      provider of any adapter. Uninstalling the module removes the
      transforms that use them by decision 38: a kernel test resets a
      required URL prop whose top transform is Build URL to its default
      value and keeps the other props. A template that depends on the
      module cannot be imported into a site without it.
    - Canvas named neither adapter outside their classes and tests: the
      editor reads them from the catalog (decision 36), and the CLI and the
      shared fixtures do not name them. The tests of Canvas expect no
      adapter for `type: number` and `format: uri-reference` props of their
      own; the catalog test, the content template test and a case of the
      suggester test enable the module. The suggester test checks that
      Calculate is offered for a number prop and Build URL for a URL prop,
      and that their settings offer a literal only.
      The editor's catalog fixture keeps both entries, as the catalog of a
      site with the module.
    - Rejected: a contrib project. The submodule ships and is tested with
      Canvas, and is moved out only if its maintenance asks for it.
      Rejected: keeping them in Canvas and proving the API with the test
      module only, which does not ship.
45. **The adapter API is public.** Decisions 43 and 44 proved it with an
    adapter of a test module and with a submodule that ships. Its classes
    are now marked `@api`, and it follows the backwards compatibility policy
    of Drupal core for `@api` code.
    - Marked `@api`: the `#[Adapter]` attribute, `AdapterInput`,
      `AdapterCondition`, `ConditionOperator`, `FieldConversion`,
      `AdapterInterface`, `AdapterBase`, `EvaluationResult` and
      `AdapterInputException`, the list of decision 43. The helpers in them
      that only Canvas calls keep their own `@internal`.
    - Marked `@internal` where they were not: each adapter plugin of Canvas
      and of its submodules, and the expiry subscriber of Time-Based
      Transforms. A plugin's ID, input names and enum values stay stored API
      (decision 41); its class is not API. `AdapterManager`,
      `AdapterCatalog`, `AdaptedPropSource`, `DeferredInput` and the traits
      were `@internal` already.
    - The policy: nothing of the API is removed or renamed within a major
      version, only deprecated. The arguments of the declaration classes
      are passed by name: their names are API, their order is not, and a
      minor version can add an optional argument. A minor version can add a
      method to `AdapterInterface` with its implementation in `AdapterBase`,
      and a method to `AdapterBase`. A module therefore extends
      `AdapterBase` and does not implement the interface alone.
    - Excluded from the API:
      - The catalog, the suggestions and the editor's code: the editor of
        the same version of Canvas reads them. A module declares what the
        editor shows; it adds no widget or script of its own (the guide
        says so, and no longer says that no UI work is needed).
      - `AdapterManager` and the other services: a module does not call
        them. Tests of a module may, and may need a change in a minor
        version.
      - A seam for page expiry. An adapter of another module can set a
        max-age, which the render cache and the Dynamic Page Cache honor,
        but it cannot expire a page in the Internal Page Cache:
        `CurrentTimeTrait::timeBasedResult()` stays internal, a documented
        limitation. Rejected: making it public. It is part of the polyfill
        for core issue #2352009, which is removed when that issue is fixed,
        and no module has asked for it.
    - `hook_canvas_adapter_manager_info_alter()` is documented in
      `canvas.api.php`. An alter may change labels, the condition row and
      the field menu entries, and the class, and may remove an adapter that
      no content template uses. It may not change what is stored API
      (decision 41, with `literalsOnlyDecorate` and `editor`), nor the
      provider that templates depend on. The attribute's checks do not
      run again after an alter, a documented limitation. The test module
      `canvas_test_adapters_alter` and `AdapterCatalogTest::testAlter()`
      cover a relabel, a swapped class and a removed adapter.
    - `ExtraAdaptersTest::testDeclarations()` fails when the set of classes
      marked `@api` differs from the list, or when a helper of the list or an
      adapter plugin of Canvas is not marked `@internal`.
    - "Adding an adapter" in the docs is now "Writing an adapter", a guide
      for the author of another module.
46. **A prop has one field entry point: "+ Add field".** A product review
    found two entry points confusing: a link icon in the label row, and,
    for a text with field tokens, "Insert field", "Insert transform" and
    "Advanced…" under the input, with a second "+" icon next to the link
    icon of a plain text that is not linked. A prop now shows "+ Add field"
    at the end of its label row, the same on every prop that can be
    linked. It opens one field menu, which works in one of two modes,
    decided when it opens and named by a header line at the top of the
    menu.
    - "Replaces the value": every prop that takes no field token, and a
      plain text that is empty, fully selected or its example value. The
      menu is the field-first menu of decision 20, and a pick links the
      whole prop, as before.
    - "Inserted at the cursor": a plain text with other text in it, and a
      text that the input with field tokens shows. The menu is the one that
      the "+" icon had: the fields of the text inputs of Compose text and
      "Insert transform". A pick inserts a token at the caret, at the end
      when the caret was never placed. Into a plain text, the first token
      is stored as decision 23 says. Into the input with field tokens, the
      token goes into the text as it is edited, through a handle that the
      input registers with the prop link controller (decision 31), and is
      applied with Apply. Once the text holds as many tokens as Compose
      text can, the items cannot be picked, and the menu says why.
    - The mode is decided from the text, not picked: a menu with both
      lists, or a choice of mode, would be two entry points again. A text
      that holds its example value is a value to replace, not a text to
      complete: a new component shows its examples.
    - Amends decision 20: "Edit transform" leaves the menu. The badge opens
      the panel, also for a stored value that no field of the menu stands
      for, and picking the field that a transform reads still opens it.
    - Amends decision 22: "Advanced…" goes from the input with field
      tokens. A pill of a field opens the transform panel with the text as
      it is edited, as a pill of a transform already did. The panel keeps
      "Insert field" and "Insert transform" in its Compose text step.
    - Amends decision 23: the separate insert menu merges into the field
      menu. The input with field tokens shows no insert buttons.
    - No stored format and no server change. The badge stays for a prop
      that is linked as a whole (amended by decision 47).

47. **For text, a link is a text that holds one pill.** A product review
    asked why a text prop linked to a text field shows the badge, while the
    same field inserted into a text shows a pill: two designs for one
    thing. A text prop that takes field tokens (Compose text is offered for
    it) now shows a field linked as it is, and one transform that a pill
    can hold, as a pill in its input with field tokens, not as the badge.
    - The input shows, besides a Compose text: a field that is one of the
      plain text fields of the text inputs of Compose text, as one field
      pill, and one
      transform that a pill can hold (a Fallback, a Date conversion, a
      condition, Format number), as one transform pill. The badge stays for
      every other value: a prop that is not a text, a rich text, a field
      that Compose text does not offer (a field of the host entity, a list
      field by its keys), and a chain that the input cannot write back.
    - A text of one pill and no text is stored as that pill stands for: the
      field linked as it is, as picking the field stores it, or the
      transform alone, as the panel stores it. Everything else is stored
      as decision 23 says. A field whose value is no plain text (a number,
      an email address) is offered in the text inputs of Compose text, not
      for the prop: one pill of it stays a Compose text of one pill, which
      the prop takes. The panel stores a Compose text of one field pill and
      no text as the input does. Storing it as a Compose text of one pill was
      rejected: the stored value of a link would depend on where the field
      was picked.
    - An earlier version stored a text of one pill as a Compose text whose
      pattern is `{1}`, with the field, or with the transform as the step
      before it. It shows as the same pill. The input compares the edited
      text with what the stored text is written as, not with the stored
      source, so such a value is not an edit, and is written anew only when
      the author applies one. Rewriting it on read was rejected: a stored
      value that nobody edited would change.
    - The pill works as the badge did. Clicking it opens the panel with the
      transform that the text is written as, or with the field row only,
      whichever form is stored. A removal that leaves the whole text empty
      stores it at once, as the unlink button of the badge does; with
      other text left it edits the text.
      Text typed next to the pill is stored as a Compose text.
      "+ Add field" inserts at the cursor: another transform takes the
      place of the stored one from the field row of the panel.
    - Amends decision 23: a field and one transform are stored as they are
      when the text holds nothing else, and the badge stays only for a
      stored value that the input cannot show.
    - Amends decision 46: the badge is no longer shown for a text prop
      that is linked as a whole to a field or to one transform that the
      input can show; "+ Add field" inserts at the cursor there.
    - No stored format and no server change. A pill of a field or of a
      transform keeps its look.

48. **"+ Add field" shows only where a field can be added.** A product
    review asked why a prop linked as a whole still offers to add a field.
    On a prop that shows the badge, a pick of the menu could only replace
    the field, so "+ Add field" is hidden there: the badge is the control.
    It opens the panel (with its field row), or the field menu when the
    panel cannot show the value, and its unlink button removes the field,
    after which "+ Add field" shows again. A text prop keeps the button,
    also when it holds one pill: there a pick inserts another token
    (decision 47).
    - The hidden button stays in its place, invisible (`visibility:
      hidden`), as the anchor of the field menu that the badge opens and
      of the panel. The badge takes the focus that the button would take:
      after the panel or that menu closes, and after a link or an undo.
    - Showing "+ Add field" on every prop and replacing the value from it
      was rejected: its label says "add" where nothing can be added.
    - Amends decision 46: the button is no longer the same on every prop.
    - Amends decision 20: the field menu of a prop with a stored transform
      opens only from its badge, and only when the panel cannot show the
      value, so picking the field that the transform reads there changes
      nothing. The panel, which the badge opens otherwise, edits the
      transform.

49. **The input with field tokens stores an edit as the other inputs do.**
    A product review asked why the input showed a preview, "Not applied",
    Reset and Apply under a text that the author typed. No other input of
    the form has them. The input now stores the text once it has not
    changed for the debounce of the form (400 ms), or at once when the
    focus leaves it. The component preview shows the result.
    - The reasons of decision 22 do not hold for this input. The editor
      keeps the input when the text is stored, with its focus and caret
      (checked in the editor). A field pill is complete when it is
      inserted, and a transform pill gets its settings in the panel, which
      keeps its own Apply. A text that the server rejects shows why under
      the input. Each pause in typing is one step of undo, as in the plain
      input of the prop.
    - Amends decisions 22 and 23 for the input. The panel keeps Apply and
      its preview: it edits a chain, whose steps are incomplete while the
      author builds them.

Resolved design questions:

- Absolute date formats use Drupal date format config entities (already
  config, localizable); relative display is the `relative_date` adapter
  (decision 29; first the special `format` value `relative`), rendered via
  `DateFormatterInterface::formatDiff()` from the current time of the time
  service (`formatTimeDiffSince()` counts from the request's `REQUEST_TIME`
  instead), with granularity 1 by default (e.g. "2 days ago", "in 3
  hours") and cacheable until the phrase changes. The
  `FormattedDateDiff` max-age is the length of the phrase's smallest unit,
  while the phrase, rounded down, changes sooner: "3 hours ago" for 3 hours
  50 minutes changes after 10 minutes. The adapter finds that moment by
  formatting the phrase again at later times (bisection, at most that unit
  ahead). An optional `granularity` input (1 to 3) adds units. A date
  without a time of day is counted in days up to 13 days ("in 13 days", not
  "in 1 week").
- `combine` ("Compose text") stores its literal text as one `pattern`, in
  which `{1}` … `{10}` stand for the values of `text_1` … `text_10`; a
  literal brace is doubled. The editor always writes this form, so a
  sentence is one string (`From {1} per night`) that is translatable as a
  whole (decision 24). The form built first, text runs as separate literal inputs
  between the fields, was rejected before release: a translation would
  have received the sentence in fragments, in a fixed order. The number of a
  placeholder is not its position, so the required `text_1` can hold the
  value that is never empty, and a pill keeps its number when another one is
  added or removed. A placeholder whose value is empty is replaced by
  nothing. A pattern must reference exactly the configured text inputs,
  which is checked when parsing. Without a pattern the adapter still joins
  its inputs with `separator` and skips empty ones together with their
  separator: that form stays for sources written outside the editor, which
  converts it to a pattern on Apply.
- The preview evaluates against the preview entity already selected in the
  content template editor (the same entity used for the canvas preview).
- The `mapping` adapter's variable-length case/output table is stored as
  twenty optional pairs of inputs (`case_1` and `output_1` … `case_20` and
  `output_20`); the editor UI presents them as rows. A case is a literal
  text. An output is an ordinary prop source of the targeted prop's shape,
  so it is validated against the prop like any other literal the transform
  can output, and it is translatable per case (decision 24). One JSON object
  inside a single static string input was built first and rejected before
  release: its outputs were untyped text that nothing validated, and a
  translation would have replaced the whole table. A list-valued input was
  considered too: it has no cap, but its positions shift when a row is
  removed. The number of a pair is therefore the identity of its row: a row
  keeps its number when another row is removed, and nothing renumbers the
  pairs. This avoids inventing a new prop source kind for maps, at the cost
  of a cap of twenty cases. No field is offered for an output, and the
  editor writes literal outputs. When this was decided, forty more slots
  would each have repeated the candidates of the targeted prop. The
  response now sends a list of candidates once (decision 15), and the rows
  editor still has no field picker.

## Consequences

- Easier: no-code display logic in templates; several CMS fields feeding one
  prop; conditional then/else values; deployable transforms with zero schema
  work.
- Suggestion noise: parametric adapters match every prop, and text-output
  adapters match every plain-text prop. Mitigated by a field-first prop
  picker (decision 20): it lists fields, the ones that fit the prop as they
  are first, and puts the transforms behind one "Use a transform" item,
  where the six conditions are one entry (decision 21). The settings of a
  transform are edited in the panel that the badge opens (decision 22).
- Suggestion responses grow with every adapter and every prop: each adapter
  suggestion describes its input slots. The slots refer to their field
  candidates and their literal templates, which are sent once (decision
  15), and candidate computation is memoized per shape within a request.
- The preview endpoint adds server load while configuring. Mitigated by
  client-side debouncing and evaluating only the single prop being edited.
- Rollback caveat: content saved with new adapter IDs fails to parse if the
  module is downgraded; standard module-downgrade caveat, documented.
- `ComponentInputs::getPropSourcesUsingExpressionClass()` now recurses into
  adapter inputs (it previously threw once adapted sources were "actually
  used").
- Deleting a field, uninstalling a module or deleting a date format keeps
  the parts of a transform that do not depend on it (decision 38). A
  branch that the transform needs can show the example value of the
  component to visitors.
- Literal text inside adapter inputs is translatable (decision 24). A
  translation refers to a literal by its key, and is pruned when a save
  gives that key another literal (decision 25). Each save of a translated
  content template parses its transforms to compare them; so does each
  render of a content template in a language with a translation.
- A time-based result expires the page that shows it, in the Internal Page
  Cache and in proxies (decision 26), on sites that install the module of
  the time-based transforms (decision 29). Pages with a relative date are
  rendered again as often as the phrase changes: every hour for "3 hours
  ago", every day for "2 days ago".
