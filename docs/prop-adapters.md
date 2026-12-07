# Component prop adapters

Adapters are Canvas' no-code transformation layer between structured data and
component props. An adapter accepts one or more named inputs — each of which is
itself a prop source (a static value, an entity field expression, or another
adapter) — and produces a single output value assigned to a component prop.
Evaluation happens server-side through the regular prop source evaluation path
(`PropSource::parse()->evaluate()`), and the result carries the merged
cacheability metadata of every input that was evaluated: a branch that the
adapter does not select is not (see
[Parametric adapters](#parametric-adapters)).

Adapted prop sources serialize into component tree `inputs`. They are allowed
only in the component trees of content templates, which are exportable config
entities: adapter configuration deploys through standard configuration
synchronization with no additional steps.

See [ADR 0025](adr/0025-component-prop-adapters.md) for the decision record and
[shape-matching](shape-matching.md) for how prop sources are matched to prop
shapes in general.

## The Phase 1 catalog

| Adapter | ID | Inputs | Output |
|---|---|---|---|
| Is set / not set | `is_set` | `value` (any), `negate` (boolean) | boolean: whether the value is non-empty |
| If set | `when_set` | `value` (any), `negate` (boolean), `then`, `else` (mirror the prop shape) | `then` when the value is non-empty, `else` otherwise |
| Date conversion | `format_date` | `date` (datetime string or UNIX timestamp), `format` (string: a date format ID) | text: the formatted date |
| Fallback | `fallback` | `value`, `default` (mirror the prop shape) | the value, or the default when the value is empty |
| Equals | `equals` | `value`, `comparison` (any), `then`, `else` (mirror the prop shape), `negate` (boolean) | `then` when the value equals the comparison, `else` otherwise |
| Compare numbers | `compare` | `value` (number), `operator` (`greater_than`/`at_least`/`less_than`/`at_most`), `comparison` (number), `then`, `else` (mirror the prop shape) | `then` when the comparison holds, `else` otherwise |
| Contains | `contains` | `text`, `needle` (strings), `position` (`contains`/`starts_with`/`ends_with`), `negate` (boolean), `then`, `else` (mirror the prop shape) | `then` when the text matches, `else` otherwise |
| Mapping | `mapping` | `value` (any), `case_1` … `case_20` (strings), `output_1` … `output_20`, `default` (mirror the prop shape) | the output of the first case that matches the value, or the default |
| Compose text | `combine` | `text_1` … `text_10` (strings, only `text_1` is required), and either `pattern` (string) or `separator` (string, defaults to a space) | text: the pattern with `{1}` … `{10}` replaced by the inputs. Without a pattern: the non-empty inputs joined by the separator |
| Format number | `format_number` | `number` (number), `decimals` (integer 0–6), `thousands_separator` (`language`/`comma`/`period`/`space`/`apostrophe`/`none`), `decimal_separator` (`language`/`period`/`comma`), `prefix`, `suffix` (strings) | text: the formatted number |
| Singular or plural | `plural` | `count` (integer), `forms` (string: a text in each plural form of its language, joined by U+0003) | text: the form for the count, by the plural formula of the language of the page |

The output of these transforms does not depend on the current time. The
transforms whose output does (Compare date with now, Relative date and Count
days from today) are in an optional module, see
[Time-based transforms](#time-based-transforms). Calculate and Build URL are
in another optional module, see [Calculate and Build URL](#calculate-and-build-url).

Some inputs are settings: only a literal value populates them, and no field
is offered for them. These are `format_date`'s `format`, `compare`'s
`operator`,
`contains`' `position`, `mapping`'s cases (`case_1` … `case_20`),
`combine`'s `pattern` and `separator`, everything but the `number` of
`format_number`,
and `plural`'s `forms`. No field is offered for the outputs of
`mapping` (`output_1` … `output_20`) either, see
[Mapping](#mapping). See [Writing an adapter](#writing-an-adapter).

Notes:

- `format_date`'s `format` input is the ID of a date format config entity
  (`short`, `medium`, `long`, or a custom one — localizable site
  configuration). Integer timestamps (e.g. a node's created/changed fields)
  are accepted as-is, which keeps their time of day: the suggester offers
  them as `date`-input candidates, so the editor treats them like any other
  date field. (The pre-existing `unix_to_date` adapter outputs a date-only
  string. It is only used where a `format: date` string is needed.)
- `compare` compares two numbers. `value` and `comparison` accept integers,
  decimal numbers and numeric text (`"14.50"`); any other text is an error.
  An empty value or comparison selects `else` — an unknown stock is not a
  low stock — while `0` is a number. `comparison` can be a field too, for
  "the sale price is less than the price". There is no "between" operator. A
  range needs two conditions: a second `compare` as the `then` of the first.
  The editor builds that as two steps, with the previous step in `then` (see
  [Editor UI](#editor-ui)).
- `when_set` is the conditional sibling of `is_set`: it outputs `then` or
  `else` instead of a boolean, so it also fits props that are not boolean
  (the label `Sale price` or `Price`, depending on whether a sale price
  exists). Both use the same test: a value is set unless it is absent, an
  empty text or an empty list. An unchecked checkbox and the number `0` are
  set. To test a checkbox, use `equals` with the comparison `true`: the
  editor offers Yes and No for it (see [Editor UI](#editor-ui)).
- `format_number` formats with the separators of the language of the page,
  by default: `1,234.5` in English, `1.234,5` in German, `1 234,5` in French
  (a narrow no-break space). They are those of the PHP intl extension (ICU)
  for the current interface language, else a period and a comma. A template
  can set either separator instead, the same in every language.
  - Without `decimals`, a whole number gets none and any other number keeps
    its own, at most 6: `1234.5` gives `1,234.5`. With `decimals`, the number
    is rounded to exactly that many: `5` with 1 decimal gives `5.0`.
  - Both separators default to `language`. `thousands_separator` defaults
    to `period` when `decimal_separator` is set to `comma`, and to `comma`
    when it is set to `period`. `decimal_separator` defaults the same way
    when only `thousands_separator` is set to `comma` or `period`. `space` is
    output as a no-break space, so the number does not wrap.
  - A separator that follows the language is never the same character as
    the one that the template sets: it is then the other of a period and a
    comma. A decimal comma with the thousands separator of the language
    gives `1.234,5` in English. Both separators set to the same character
    stay so (see [Known limitations](#known-limitations)).
  - A result with a separator of the language varies by the
    `languages:language_interface` cache context.
  - `number` also accepts numeric text, which keeps the decimals it is
    written with: `"14.50"` stays `14.50`.
  - `prefix` and `suffix` are literal text around the number (`€`, ` kr`).
    An empty number adapts to nothing, whatever the prefix and suffix.
- `plural` stores a text in each plural form of its language as one string,
  the forms joined by U+0003 (`PoItem::DELIMITER`), as Drupal core stores a
  plural label and a translated plural interface text: two forms for
  English (`@count review`, `@count reviews`), three for Polish, one for
  Japanese.
  - The form follows the plural formula of the language of the page, as
    for an interface text (`PluralTranslatableMarkup`): the first form for
    exactly 1, the form that the formula gives for any other count, the
    second form when the text has no such form or no formula is known. The
    Locale module stores the formulas: without it, the second form is used
    for every count but 1, as in English. The result then varies by the
    `languages:language_interface` cache context.
  - Every form must hold text: a text with an empty form is rejected when
    the template is saved.
  - `@count` in a form is replaced by the number, as it is written (`1204`,
    not `1,204`). Without `@count` the output is only the word, for a
    following Compose text step. An empty count adapts to nothing.
- The pre-existing `day_count` adapter ("Count days", for integer props)
  outputs the number of days between two dates, without a sign. Both dates
  are required: counting to the current day is `days_from_today`, see
  [Time-based transforms](#time-based-transforms).
- `format_date` displays absolute dates in the current time zone, so that
  output varies by the `timezone` cache context. Date-only values
  (`2024-05-06`, e.g. a date field without a time) are the exception: they
  are never converted to another time zone, so they cannot shift by a day.
- A date format named by a literal `format` input is a config dependency of
  the content template (`core.date_format.<id>`): the template cannot be
  deployed without it. Deleting the date format removes the transforms that
  use it, and what holds each of them reacts as described in
  [When a field, a module or a date format is removed](#when-a-field-a-module-or-a-date-format-is-removed):
  a prop is reset to its default value only when the transform at its top
  goes. A date format that does not exist adapts to nothing and creates no
  dependency.
- `equals` compares the way an author expects, because the compared value
  typically comes from a typed field while the comparison is entered as text:
  - a number equals a numeric text with the same value (integer `0` equals
    `"0"`)
  - a boolean equals `"true"` or `"1"` when true and `"false"`, `"0"` or an
    empty text when false, ignoring case; it equals no other text
  - two texts are equal only when identical (`"00123"` does not equal
    `"123"`)
  - no value equals none of these: a checkbox field without a stored value
    is neither `"true"` nor `"false"`, see
    [Known limitations](#known-limitations)
- `combine` stores its literal text as one pattern with placeholders, or
  joins its inputs with a separator, see [Compose text](#compose-text).
  Literal text around the inputs covers prefix/suffix wrapping, so there is
  no separate prefix/suffix adapter.
- Literal text in `combine` only decorates the fields it surrounds: when
  every part that is a field or the previous step is empty, the composed
  value is empty too. `From $` + an empty price is nothing, not `From $`, and
  a following `fallback` step can supply a replacement (`Free`). Adapters opt
  into this with `literalsOnlyDecorate` on the `Adapter` attribute.
  `AdaptedPropSource::evaluate()` applies it. Text without any field part is
  static content.
- `mapping` stores its case/output table as pairs of inputs, see
  [Mapping](#mapping).
- A plain text input (`type: string` without a format: the `combine` parts,
  `contains`' `text` and `needle`, `build_url`'s `value`) also accepts
  numbers and displays them as text. The suggester offers integer and number
  fields for these inputs, so a price or a count can be composed into text
  (`From $` + price). It also offers email fields and decimal fields: a
  decimal field evaluates to the text it stores (`14.50`), so no number
  conversion is involved.
- `contains`' `text` input also offers URLs: a link field, an image by its
  URL. A link field evaluates to the URI it stores (`mailto:jobs@example.com`,
  `internal:/about`, `entity:node/1`), so "starts with `mailto:`" finds an
  email link. Its "Resolved URL" is the address a visitor gets: use that one
  for "ends with `.pdf`". Dates are not offered: `date_condition` compares
  dates (see [Time-based transforms](#time-based-transforms)).

## Mapping

`mapping` looks a value up in a list of cases. Adapter inputs are a fixed,
declared dictionary, so the list is stored as up to twenty pairs of inputs:
`case_1` with `output_1`, … `case_20` with `output_20`. The editor UI
presents the pairs as case/output rows.

```json
{
  "sourceType": "adapter:mapping",
  "adapterInputs": {
    "value": {"sourceType": "entity-field", "expression": "ℹ︎␜entity:node:event␝field_ticket_status␞␟value"},
    "case_1": {"sourceType": "static:field_item:string", "value": "few_left", "expression": "ℹ︎string␟value"},
    "output_1": {"sourceType": "static:field_item:string", "value": "Get one of the last tickets", "expression": "ℹ︎string␟value"},
    "case_3": {"sourceType": "static:field_item:string", "value": "sold_out", "expression": "ℹ︎string␟value"},
    "output_3": {"sourceType": "static:field_item:string", "value": "Join the waiting list", "expression": "ℹ︎string␟value"},
    "default": {"sourceType": "static:field_item:string", "value": "Get tickets", "expression": "ℹ︎string␟value"}
  }
}
```

- **A case** is a setting: literal text. It is compared with the text of the
  value: a number matches its text (`3`), and two texts match only when
  identical. A boolean value matches the case `1` or `true` when true, `0`
  or `false` when false.
- **An output** mirrors the targeted prop, like `default`. It is a prop
  source of the prop's own shape: for an integer prop a static integer, for
  an enum prop a static list value. It is not text that is converted when
  the mapping is evaluated. So the live preview validates every literal
  output against the prop (see [Editor UI](#editor-ui)).
- **The number of a pair is the identity of its row.** A row keeps its
  number when another row is removed, so the numbers in use can have gaps
  (`case_1`, `case_3`). Nothing renumbers the pairs: whatever refers to
  `output_3` keeps referring to the same case. The editor gives a new row
  the number after the highest one in use. Only when that is past
  `case_20`, it uses the lowest free number.
- **The first matching case wins**, in the order of the pair numbers,
  whatever the order in which the inputs are stored. The editor does not
  accept a case that is listed twice.
- A value that matches no case, or no value at all, yields `default`.

`AdaptedPropSource::parse()` rejects a mapping with a case that has no output
or an output that has no case, with a case that is not a literal, and without
any pair (`MappingAdapter::validateConfiguredInputs()`).

An output may be a field or another transform in a stored tree: it evaluates
like `default` does. The suggestions offer no field for an output and the
editor writes literal outputs only: the rows editor has no field picker.
The editor keeps an output that is
not a literal, or whose stored value it has no text for, as it is and shows
it read-only (see [Editor UI](#editor-ui)). For an output from a field,
use `equals` (its `then` and `else` offer fields), or put the field in
`default`.

## Compose text

`combine` puts up to ten values into one text. Adapter inputs are a fixed,
declared dictionary, so the values are ten optional inputs, `text_1` …
`text_10`, of which `text_1` is required. The editor UI presents them as
pills among text runs. A source has one of two forms.

### With a pattern

```json
{
  "sourceType": "adapter:combine",
  "adapterInputs": {
    "pattern": {"sourceType": "static:field_item:string", "value": "{2} · from ${1} per night", "expression": "ℹ︎string␟value"},
    "text_2": {"sourceType": "entity-field", "expression": "ℹ︎␜entity:node:stay␝field_location␞␟value"},
    "text_1": {"sourceType": "entity-field", "expression": "ℹ︎␜entity:node:stay␝field_price␞␟value"}
  }
}
```

- **The pattern** is a setting: literal text. It holds all the literal text
  of the value, as one sentence. `{1}` … `{10}` are placeholders: each is
  replaced by the value of `text_1` … `text_10`.
- **The text inputs** hold what the pattern refers to: fields and nested
  transforms (in the editor: the previous step and the transform pills). A
  value is inserted as it is: a brace in a value is text, not a
  placeholder.
- **A literal brace is doubled**: `{{` is `{`, and `}}` is `}`. The pattern
  is read from left to right: `{{1}}` is the text `{1}`, and `{{{1}}}` is
  the value of `text_1` between braces. Any other brace is rejected: a
  single `{` or `}`, and `{0}`, `{11}`, `{01}`, `{ 1 }` or `{name}`.
- **The number of a placeholder is not its position.** `{2} · {1}` is valid,
  a placeholder can occur more than once, and the numbers in use can have
  gaps (`text_1` and `text_4`). `text_1` stays required. When the targeted
  prop is required, `text_1` is evaluated as a required input, so it holds a
  value that is never empty, wherever its placeholder is.
- **An empty value is replaced by nothing.** The text around its placeholder
  stays: `{1} ({2})` with an empty `text_2` is `John ()`. Nothing is left
  out, unlike with a separator. When every value is empty, the output is
  empty: the text of the pattern only decorates the values.
- **There is no separator.** The pattern holds the text between the values.

`AdaptedPropSource::parse()` rejects a pattern that is not a literal text, a
pattern with a brace that is neither doubled nor part of a placeholder, a
placeholder whose text input is not configured, a configured text input that
the pattern does not reference, and a pattern together with a `separator`
(`CombineAdapter::validateConfiguredInputs()`).

A text input of a pattern can hold a literal too. The editor stores text
without any pill that way, because `text_1` is required: the pattern is
`{1}` and the text is the literal of `text_1`, where braces are not doubled.

### Without a pattern

The non-empty inputs are joined in the order of their numbers, with the
`separator` between them: a literal, a single space when it is not
configured. An empty input is skipped together with its separator, so a
first name with an empty last name does not leave a dangling separator.
Literal text is an input like any other, so with a separator it is a part
too: `From $` and a price joined by ` · ` read `From $ · 14.50`.

This form is for sources written outside the editor (an API client, a config
import): a list of fields in which an empty field leaves no separator behind
(`Department · Location`), which a pattern cannot express. The editor does
not write it, and converts it when it is applied, see
[Editor UI](#editor-ui).

## Parametric adapters

`fallback`, `equals`, `compare`, `contains`, `when_set` and `mapping` (and
`date_condition`, see [Time-based transforms](#time-based-transforms))
output "whatever the target prop needs". Instead of a declared
`output` schema, their `Adapter` attribute declares `mirrorsOutput` on the
inputs whose shape mirrors the output. Such adapters match
any target prop shape (`AdapterBase::matchesOutputSchema()` returns TRUE),
and the prop-source suggestion API binds the mirroring input slots to the
targeted prop's shape.

An input declared with an empty schema (`[]`) accepts any value; no JSON
Schema validation is applied to it, and its suggested field candidates are the
union of fields matching the primitive shapes (string, integer, number,
boolean) and the shapes of the fields an author checks or compares most: URLs
(link fields, and image fields by their URL), dates and email addresses. This
is what makes "show this notice when the livestream link is set" possible. A
list field is offered there by its label and by its key, see
[Which fields an input offers](#which-fields-an-input-offers).

### Only the selected branch is evaluated

A parametric adapter outputs the value of one of its mirroring inputs as it
is. The inputs that it does not read to decide are its branches, declared
with `branch`: `then` and `else` of the conditions, `default` of `fallback`,
and the outputs and `default` of `mapping`. The `value` of `fallback` mirrors
the output too, but the adapter tests it: it is not a branch.

`AdaptedPropSource::evaluate()` evaluates a branch only when the adapter
outputs it:

- It evaluates every other input and hands its value to the adapter. For a
  branch the adapter gets a placeholder (`DeferredInput`).
- When `adapt()` returns such a placeholder, the input that it stands for is
  evaluated, and that value is the output.
- A branch that is not selected is not evaluated. It cannot fail the prop: a
  field that the visitor may not view, or a transform whose input the adapter
  rejects, only matters for an entity that takes that branch.
- Its cacheability does not apply either. A relative date in `else` gives the
  value a max-age only for the entities that take `else`. What the adapter
  tests always applies, and so does what it adds itself (the max-age of
  `date_condition`).
- For a required prop the selected branch is evaluated as required, as
  before. An empty field in the branch that is not selected no longer fails
  the prop.

What the tree of a prop can output for some entity is still validated as a
whole where that is possible without evaluating: the structure when the
template is saved, and every literal a transform can output unchanged in the
live preview (see [Editor UI](#editor-ui)).

### When a field, a module or a date format is removed

A content template depends on what its transforms use: the fields that they
read, the modules that provide their adapters, the date formats that a
literal names. Deleting one of these (a field in the field UI, a module
uninstalled, a date format deleted) updates the template instead of
deleting it. Only what depends on the removed item goes, at any depth
(`AdaptedPropSource::onDependencyRemoval()`):

- An input whose source depends on it, or whose literal names it, or whose
  nested transform went, cannot stay.
- An optional input is removed: the `else` of a condition for an optional
  prop, an output of a Mapping (with its case). That branch then outputs
  nothing.
- A branch that the transform cannot do without (`then`, the `default` of
  a Fallback, the `else` of a condition for a required prop) outputs the
  default value of the prop instead: the value that the component gives the
  prop when it is added. This applies while each step from the prop to the
  branch mirrors the output, so the branch has the shape of the prop.
- Any other input that the transform cannot do without (a required input,
  such as the primary input, or the format of a Date conversion) makes the
  transform go as a whole. What holds it reacts in turn: the input of
  another transform cannot stay either, and a prop gets the default value
  of its component, or none, as a prop linked to a deleted field does.
- A transform goes as a whole when the module that provides its adapter is
  uninstalled, or when what is left is not valid: a Compose text pattern
  that references the removed pill. It also goes when only literals are
  left of an adapter whose literals only decorate the fields (Compose
  text): "Sponsored by" without the sponsor field would show on every page.

The adapter decides which inputs go with the ones that cannot stay
(`AdapterInterface::onInputDependencyRemoval()`): `AdapterBase` removes an
optional input and refuses a required one, and `mapping` removes the case
of a removed output. The translations of the literals that stay are kept
(see [When the transform changes](#when-the-transform-changes)): deleting
the field of an `else` keeps the translation of `then`.

Each change is logged as a warning on the `canvas` channel, when the
template is saved: the template, the component instance, the prop, the
removed item, and either the input (as a path of input names, `else > value`)
that was removed or that now outputs the default value of the prop, or that
the prop was reset (`ContentTemplate::onDependencyRemoval()`). Listing what
a removal would change, as the confirmation form of a field deletion does,
logs nothing.

Only content templates hold transforms: the component trees of the other
config entities (patterns, page regions) and of content entities do not
accept them.

## Type awareness

Suggestions are type-aware in three ways:

- An adapter is only offered when its primary input — the first required
  input, which carries the data being transformed — has at least one matching
  field on the bundle. Date conversion is not offered when the bundle has no
  date fields. A field that can be empty counts, also for a required prop
  (see the third rule).
- Every other required input must be bindable, by a field candidate it
  offers or a literal value, or the adapter is not offered.
- When the targeted prop is required, the transform must not produce an empty
  value: inputs declared `requiredWhenOutputRequired` (Equals/Contains:
  `else`; Mapping: `default`) become required, and required inputs not
  declared `toleratesEmpty` offer only required fields as candidates — the
  same rule direct field matches follow. Such an input
  slot is marked `requiredCandidatesOnly` in
  [the suggestions response](#the-suggestions-response). Inputs whose
  emptiness is the adapter's business (Fallback's `value`, a conditional's
  compared `value`) keep offering optional fields. The formatting adapters
  (`format_number`, `plural`, `calculate`, `build_url`) adapt an empty input
  to nothing, so their data inputs offer only required fields for a required
  prop. Such an adapter is offered all the same when every matching field
  can be empty: Format number for a required text prop of a bundle whose
  number fields are all optional. Its primary input then offers no field,
  until a later step of a chain handles the empty value (see below).

The third rule describes a transform whose output is the value of the prop.
An input of a nested transform is only evaluated as required when every
transform around it passes an empty value on: `AdaptedPropSource::evaluate()`
hands "required" down through the inputs that are not declared
`toleratesEmpty`. An optional field can therefore populate
`format_number` inside the `value` of a `fallback`. The editor offers it
there, see [Editor UI](#editor-ui). The other way round, a transform inside
the `then`, `else` or `default` of a required prop is evaluated as required:
those inputs must not be empty, so its own required inputs must not be
either. This holds for the branch that the adapter selects: the other one is
not evaluated (see
[Only the selected branch is evaluated](#only-the-selected-branch-is-evaluated)).

### Which fields an input offers

The field candidates of an input follow from its shape: an input that mirrors
the output offers the fields that match the targeted prop, any other input
the fields that match its own schema. The suggester
(`PropSourceSuggester::buildAdapterSuggestions()`) adds these rules:

- **Settings and listed shapes.** An adapter can declare an input a
  `setting`, or list the shapes to match for it (`candidateSchemas`, see
  [Writing an adapter](#writing-an-adapter)). A setting offers no field, and
  its literal editor still follows the input's own schema. A list replaces
  the shapes that follow from the schema: `contains` lists URLs for its
  `text` input, next to text, numbers and email addresses.
- **List fields by key.** A list field (`list_string`) is offered by the
  label of its selected option (`Sold out`): the text to display. An input
  that accepts any value — the `value` of `is_set`, `when_set`, `equals` and
  `mapping`, and the `comparison` of `equals` — also offers the stored key
  (`sold_out`), labelled `Availability (key)`, right after the label. A
  condition on the key does not change when the label is edited or
  translated. Only a single-value list field of the host entity gets a key
  candidate.
- **Decimal fields as text.** The shape matcher never matches a decimal
  field, because JSON has no exact decimal number. A plain text input offers
  the single-value decimal fields of the host entity with the number fields.
  The value is the text the database returns (`14.50`); some databases drop
  trailing zeros (`14.5`). Number inputs and inputs that accept any value do
  not offer decimal fields: a condition would compare the stored text, and
  `0.00` is not the text `0`.
- **Email fields.** Plain text inputs and inputs that accept any value offer
  email fields (`format: email`).
- **The creation date of a referenced entity.** A date input — the `date` of
  `format_date`, `relative_date` and `date_condition`, the inputs of
  `day_count` and `days_from_today`, an input
  that mirrors a `format: date` prop — also offers the creation date of the
  entity that a single-value reference field of the host entity points to,
  one level deep: `Authored by → User → Created`, for "Member since 2019". A
  reference can be empty. For a required prop the date is therefore only
  offered where the adapter handles an empty date (`date_condition`), or
  when the reference field is required. An input that accepts any value does
  not offer it. Reading the date needs view access to the referenced entity,
  which the suggester cannot ask without an entity. A new site does not let
  anonymous visitors view a user account, so `Authored by → User → Created`
  gets no value for them, see below.
- **Fields a transform does not need.** An input never offers:
  - the revision user and the revision creation time, of the host entity and
    of a referenced entity (the author and the created and changed dates
    cover those needs)
  - the width and height of an image, and the size and status of a file
  - a field that an anonymous visitor may not view. Core denies the status,
    the roles, the last access and login time and the initial email address
    of a user account to everyone without the "Administer users" permission,
    and the email address to everyone without "View user email addresses".
    The suggester asks the field access of the anonymous user when the
    suggestions are requested.

  The author's name and picture stay offered. These rules only apply to the
  inputs of a transform. A prop can still be linked to such a field
  directly, and a stored transform that uses one keeps evaluating: the panel
  lists it as "Currently bound value".

A field of a referenced user (a byline: the author's name or picture, the
date the account was created) needs more than field access: the visitor must
be allowed to view the user entity, which is the "View user information"
permission for anonymous visitors. The Standard installation profile does
not grant it. Without it, evaluating the prop is denied. The prop then gets
no value, a warning is logged, and a component whose required prop is left
without a value is not rendered. No step handles this, because a denied
value is not an empty value: a `fallback` step does not supply its default,
and `date_condition` does not select `else`, although both are offered for a
required prop. The live preview does not show this, because it evaluates as
the editor. Check a page with such a transform as an anonymous visitor.

Independently of the editor, `AdaptedPropSource::parse()` validates the
structure of an adapted prop source: the adapter must exist, `adapterInputs`
must be a mapping, every input name must be one the adapter declares, every
required input must be configured, and every input must itself be a parsable
prop source (nested adapters are checked recursively). The adapter then
validates how its inputs are configured
(`AdapterInterface::validateConfiguredInputs()`):

- The literal value of a setting must match the schema of its input. An
  operator, a condition, an operation, a position or a separator that is not
  in the list is rejected, and so is a number outside its range (`days: -5`,
  `granularity: 7`, `decimals: 9`).
- `build_url` rejects an unsafe prefix or suffix, and a prefix or suffix
  that is not a literal.
- `mapping` and `combine` check the rules across their numbered inputs, see
  [Mapping](#mapping) and [Compose text](#compose-text).

A malformed source is rejected at write time:

- validating a component tree (e.g. saving or importing a content template)
  reports a validation error on the prop, wherever the prop is listed;
- a layout update whose model contains one gets a `422` response;
- the preview endpoint returns it as a `422` error.

A malformed stored tree that bypassed validation fails loudly when rendered,
instead of silently emptying a required prop.

## The suggestions response

`GET /canvas/api/v0/ui/content_template/suggestions/prop-sources/{entity_type_id}/{bundle}/{component_id}`
responds with the suggestions for every prop of a component. A component
instance form of a content template carries the same structure once, as
`propSourceSuggestions` next to `html` and `transforms`: the prop linkers in
the HTML only name their prop. `openapi.yml` describes the structure
(`PropSourceSuggestions`).

```json
{
  "props": {
    "heading": [
      {"id": "256dc2b8dcec7355", "label": "Title", "source": {"sourceType": "entity-field", "expression": "ℹ︎␜entity:node:article␝title␞␟value"}},
      {"id": "1e0f4b1c7a0a4d6b", "label": "Fallback", "adapter": {"id": "fallback", "inputs": [
        {"name": "value", "required": true, "mirrorsOutput": true, "schema": {"type": "string"}, "candidates": "s1", "static": "t1"},
        {"name": "default", "required": true, "mirrorsOutput": true, "schema": {"type": "string"}, "candidates": "s1", "requiredCandidatesOnly": true, "static": "t1"}
      ]}}
    ]
  },
  "candidates": {
    "256dc2b8dcec7355": {"label": "Title", "source": {"sourceType": "entity-field", "expression": "ℹ︎␜entity:node:article␝title␞␟value"}, "schema": {"type": "string"}, "required": true},
    "41d0eef544f546ef": {"label": "Image → Alternative text", "source": {"sourceType": "entity-field", "expression": "ℹ︎␜entity:node:article␝field_image␞␟alt"}, "schema": {"type": "string"}, "required": false}
  },
  "candidateSets": {
    "s1": ["256dc2b8dcec7355", "41d0eef544f546ef"]
  },
  "staticTemplates": {
    "t1": {"source": {"sourceType": "static:field_item:string", "value": null, "expression": "ℹ︎string␟value"}, "textProperty": null}
  },
  "adapters": {
    "fallback": {"label": "Fallback", "inputs": {"value": {"label": "Value"}, "default": {"label": "Default", "branch": true}},
      "fieldConversion": {"weight": -60, "forProp": "any", "fields": "optional", "opensPanel": true}},
    "…": "…"
  }
}
```

- **`props`** holds the suggestions by prop name: first the direct field
  matches, as a hierarchy by the parts of their labels, then one item for
  every adapter that is offered. An adapter item lists the input slots of the
  adapter, in the order in which the adapter declares them.
- **An input that mirrors the prop has the schema of the prop**, with the
  labels of its allowed values when the component gives them: `meta:enum`,
  by value, translated as the component form translates them
  (`PropChoiceOptionsResolver`). The editor shows a value of the prop by
  that label: in the preview, and in the value select of such an input.
- **An input slot does not carry its field candidates.** Many slots offer
  the same fields: for every adapter, for every prop. `candidates` of a slot
  is the ID of a candidate set, or `null` when the slot offers no field.
- **`candidateSets`** holds each distinct list of candidates once: the IDs
  of the candidates, in the order in which they are offered. The ID of a
  candidate set only has a meaning within one response.
- **`candidates`** holds each distinct candidate once, by its ID: the label
  and the prop source to store when it is picked, and what its value is
  like:
  - `schema` is the shape of the value, as a JSON schema with only `type`
    and `format`: `{"type": "boolean"}`, `{"type": "integer"}`,
    `{"type": "number"}`, `{"type": "string"}` for text, and a string with
    the format `date-time`, `date`, `uri-reference` or `email`. A field has
    one shape, whichever slot lists it: the first of the shapes of an input
    that accepts any value (see [Parametric adapters](#parametric-adapters))
    that it matches. An integer field is an `integer`, also where a number
    or a text input lists it. A date field is a `date-time`, whether or not
    it stores a time of day: the shape matcher matches it for both formats.
    A created or changed date is an `integer`, a UNIX timestamp, and a
    `date` where a slot gets it converted. A decimal field is a `string`. A
    field that matches none of those shapes has the type of the shape it is
    listed for: `object` for an image, `array` for a list.
  - `required` says whether the value is never empty. These are the fields
    the shape matcher matches for a required prop, plus the created and
    changed dates.
  - `options` is only present for a list field: the values the candidate
    can evaluate to, in the order of the options, each with the label of
    its option. For `Availability` these values are the labels
    (`{"value": "Sold out", "label": "Sold out"}`), for `Availability (key)`
    the stored keys (`{"value": "sold_out", "label": "Sold out"}`). The
    labels are in the language of the request.
- **`requiredCandidatesOnly`** is present, and `true`, on a slot that only
  offers the candidates that are never empty: one whose empty value would
  leave a required prop without a value (see
  [Type awareness](#type-awareness)). Its candidate set still lists the
  optional fields, so such a slot usually refers to the same set as a slot
  that offers all of them. A client offers the candidates with `required`,
  and may offer the other ones where a later step of a chain handles an
  empty value. A slot without the key offers every candidate of its set.
  The primary input of an offered adapter can be such a slot without any
  candidate with `required`: the adapter then takes a field only in a chain
  whose later step handles an empty value.
- The same field can be two candidates, when what is said about it differs.
  A created date is never empty where it is listed as a date, but the shape
  matcher does not match it for a required number prop. The second candidate
  then has an ID of its own.
- **Nor does an input slot carry the template of a literal value.** `static`
  of a slot is the ID of a static template, or `null` when the shape of the
  slot is not storable. **`staticTemplates`** holds each distinct template
  once: `source` is the array representation of an empty `StaticPropSource`,
  whose `value` the client fills in. Its ID only has a meaning within one
  response too.
- **`textProperty`** of a static template names the property that holds the
  text a human types, for a value that is stored as an object of field
  properties: `uri` for a URL (stored as a link, `{"uri": "https://…",
  "options": []}`), `value` for HTML (`{"value": "…", "format": "…"}`),
  `target_id` for a file. It is the main property of the field type
  (`StaticPropSource::getMainPropertyNameOfMultiPropertyValue()`). It is
  `null` for a value that is stored as it is typed: a text, a number, a
  boolean.
- **Input slots that repeat are described once.** An adapter with a
  variable number of values declares numbered inputs (see
  [Writing an adapter](#writing-an-adapter)). When a group of consecutive
  slots whose names end in the same number is followed by the same slots
  with the next number, and they differ in nothing else, the slots of the
  first group stand for all of them:

  ```json
  {"id": "mapping", "inputs": [
    {"name": "value", "…": "…"},
    {"repeat": 20, "inputs": [{"name": "case_1", "…": "…"}, {"name": "output_1", "…": "…"}]},
    {"name": "default", "…": "…"}
  ]}
  ```

  The adapter has the slots of `inputs` `repeat` times, in this order, with
  the number counting up: `case_1`, `output_1`, `case_2`, `output_2`, …
  `case_20`, `output_20`. `combine` gets `text_2` with `"repeat": 9`:
  `text_1` is required, so it is described by itself.
- **`adapters`** is the catalog of the installed adapters, by ID, each
  once, whether or not a prop of the component is offered it. It holds what
  an editor needs to know about an adapter besides the fields its inputs
  offer for a prop, as its plugin declares it (see
  [Writing an adapter](#writing-an-adapter)): its label; every input with its
  `label`, and, where declared, its `description`, the `enumLabels` of its
  allowed values, its `default`, `defaultWhen`, `appliesWhen`, its
  `choices`, whether it is a `branch`, and its `pluralForms`; its
  `condition` (operand,
  operators), its `fieldConversion`, its `editor` (`pattern` or `pairs`) and
  `choiceOf`. The labels are in the language of the request. The `choices`
  of Date conversion's `format` are the date formats of the site that are
  not locked, by label, after the adapters that are a choice of it
  (Relative date). The `pluralForms` of Singular or plural's `forms` are the
  labels of the plural forms of the site's default language, in which a
  content template is written ("Singular form", "First plural form"): two
  without the Locale module. `AdapterCatalog::build()` builds it.
  - Which adapters are offered for a prop stays decided on the server, in
    `props`: the catalog does not depend on a prop, so it says nothing
    about which shapes an adapter matches or which fields it offers.
  - It is about 10 KB of JSON (2 KB compressed) with the adapters of Canvas
    and of Time-based Transforms.

`PropSourceSuggester::structureSuggestionsForHierarchicalResponse()` builds
this structure. The editor expands it in one place,
`expandPropSuggestions()` in `adapters/model/suggestions.ts`: every input slot is then
listed and holds the candidates of its candidate set and its literal
template again, and the adapter and its slots hold what the catalog
declares about them (`withAdapterCatalog()` in `adapters/model/catalog.ts`).
The rest of the editor does not know the response. A
slot keeps `requiredCandidatesOnly`: which candidates it offers depends on
the place of its step in the chain (`offeredCandidates()`). The transform
panel reads `required`, a `boolean` `schema` and `options` of a candidate,
see [Editor UI](#editor-ui).

## Editor UI

In the content template editor, each prop has one field entry point:
"+ Add field" at the end of its label row (`PropLinker`), the same button
on every prop that can be linked, text or not. A prop that shows the badge
(a field linked as a whole that is not shown as a pill) hides it: the badge
is its control, which opens the panel or the field menu, and its unlink
button removes the field, after which "+ Add field" shows again. The badge
takes the focus that the button would (ADR 0025 decision 48). The label
of the prop is cut short before the button is, keeps its required marker,
and shows in full on hover. The button is named `Add field to <label>`,
by the label of the prop next to it (else by its machine name). It opens
one field menu, which works in one of two modes, decided when it opens. A
header line at the top of the menu, which takes no focus, names the mode
and describes the menu (`aria-describedby`) (ADR 0025 decision 46):

| Mode | For | The menu lists | A pick |
|---|---|---|---|
| Replaces the value | every prop that takes no field token (not a text, a rich text, a text with a badge); a plain text that is empty, fully selected, or its example value | the fields, field first (below), "More fields" and "Use a transform" | links the whole prop |
| Inserted at the cursor | a plain text with other text in it; a text that the input with field tokens shows, also a field or a transform of a linked text prop as one pill | the fields of the text inputs of Compose text, and "Insert transform" | inserts a token at the caret, at the end if the caret was never placed (see [Field tokens in a text prop](#field-tokens-in-a-text-prop)) |

The menu that replaces the value is the prop picker: a menu of fields. It
lists the fields that can populate the prop: the ones that fit it as they
are, and the ones that fit through a conversion that the menu applies when
the field is picked. A field is not picked by choosing a transform first.

- **The fields that fit the prop come first**, in the order of the
  suggestions. Then the fields that fit through a conversion, conversion by
  conversion, by weight. Each transform declares its conversion (its
  `fieldConversion`, see [Writing an adapter](#writing-an-adapter)); the
  editor knows none of them by its ID (`fieldMenuEntries()` in
  `adapters/model/fieldMenu.ts`):

  | Conversion | For a prop that is | For the fields | On pick |
  |---|---|---|---|
  | Fallback | any | that can be empty (`required` is not `true`) | the panel opens for the `default` |
  | Date conversion | a plain text | of its `date` input: dates, timestamps | a timestamp: applied, with the format `medium`; a date text: the panel opens with the format `medium`, to pick the format |
  | Format number | a plain text | of its `number` input | applied, with the default settings |
  | Equals | a boolean | with options (list fields) | the panel opens with `then` true and `else` false, for the compared value |
  | Is set | a boolean | that can be empty | applied |
  | Mapping | a list of allowed values | with options, and checkboxes | the panel opens for the cases (a checkbox starts with Yes and No) |

  The fields of a conversion are the candidates that the primary input of
  its transform offers for the prop (`offeredCandidates()`): for a required
  prop, Date conversion and Format number offer only the fields that are
  never empty, which is why Fallback is the conversion for the other ones.
  A conversion is only listed when the server suggests its transform for
  the prop and the panel can configure it.
- **A field is listed once.** A field that fits the prop as it is is not
  listed with a conversion, and a field is listed with the first conversion
  that applies. Fields are told apart by their labels. A list field is a
  candidate twice, by the labels of its options and by its keys (see
  [The suggestions response](#the-suggestions-response)). Is set lists it
  by its labels, Equals and Mapping by its keys
  (`Availability (key)`): a condition on a key keeps working when an
  option label is edited.
- **Each field shows what picking it does**: the icon of its kind of value
  (text, number, checkbox, date, link, list, image), and, for a conversion,
  the name of the transform on the right (`Is set`, `Date conversion`). An
  ellipsis (`Fallback…`, `Mapping…`) says that the panel opens. A date
  conversion shows a date icon also for a timestamp, which the server
  describes as a number. The accessible name of an item holds both:
  `Sponsor, Is set`.
- **A conversion is stored as the transform that exists for it**, with the
  field in its primary input: `{"sourceType": "adapter:is_set",
  "adapterInputs": {"value": …}}`. Nothing is stored that the panel could
  not have built. One that is applied at once and that the server rejects
  opens the panel with the transform, which shows why.
- **The fields of the bundle come first.** A field whose label is a path
  (a field of a referenced entity, `Authored by → User → Name`, or a part
  of a field, `Image → Alternative text`) is listed under "More fields",
  in submenus by the parts of its path. When the bundle has no field of its
  own that can be picked, the other ones are listed in their place.
- **A search field** is shown from 8 fields on. It takes the focus when the
  menu opens, filters by every word typed, in any case, and lists the
  matching fields with their full paths, the fields of the bundle first.
  The down arrow moves into the list.
- **The field that the prop reads is checked**, at the end of its item,
  after the hint. No column is kept for the check, so that the items line
  up with the search field. It is the field it is linked to,
  or the field that its transform reads, whichever transform that is (the
  field that the badge names, `linkedFieldSource()`, which reads the
  inputs in the order of the catalog as the server does). A list field stored
  by its labels is checked as the field that the menu lists by its keys,
  and a timestamp as the date of the same label: the suggestions describe
  one field in two shapes. Picking it again changes nothing for a field
  linked as it is. For a transform it opens the stored transform in the
  panel, and does not replace it (`fieldMenuEntryIsLinked()`). Picking
  another field applies the conversion of that field.
- **Every transform stays available.** "Use a transform" lists the
  transforms that are offered for the prop, and opens the panel with the
  one that is picked. The transforms that test a value are one entry there,
  "Condition" (see [One condition row](#one-condition-row)). A stored
  transform is edited from the badge of the prop, or from the pill of a
  text of one pill, which open the panel, also one that no field of the
  menu stands for (a chain, a Compose text that the input with field tokens
  cannot show). The menu has no "Edit transform" item. The "Add field"
  menu of a text prop whose input shows the stored value inserts at the
  cursor: another transform takes the place of the stored one from the
  field row of the panel, whose "Use a transform" replaces the steps.
- **The settings of a transform are edited in the transform panel**: the
  operator of a condition, the cases of a Mapping, the format of a date.
  The badge is one button: it opens the panel. The field row at the top of
  the panel ("Field") opens the field menu of the prop, with the field that
  the steps read first checked (`stepsFieldSource()`).
  - The field row is the one control of that field. The input of the first
    step that reads it (the field of a condition, the primary input of
    another transform) names the field, and shows no picker of its own
    (`fieldAbove` of `AdapterStepsEditor`). The other inputs keep their
    pickers. A field that is picked in the picker of that input, while the
    field row names none, moves to the field row: the name of the field
    takes the focus.
  - Next to the fields of the menu, the field row lists the other fields
    that the first step can read there (`firstStepFieldCandidates()`): a
    field that is never empty for a condition of a boolean prop, a
    checkbox for a Mapping.
  - A field that the first step can read replaces its field, and keeps
    everything else: the operator, the value to compare with, `then` and
    `else`, the settings (`withFirstStepFieldReplaced()`; a condition picks
    it as its field row does, see `pickConditionField()`). The key and the
    label of a list field are two fields there. Otherwise a field with a
    conversion replaces the steps of the panel, and a field without one is
    linked as it is, and closes the panel. All of it is stored on Apply,
    except a field linked as it is.
  - A field that is linked as it is opens the panel with its field row and
    "Add transform", which adds a transform that reads that field
    (`withFirstStepField()`): a condition tests it with the operator that a
    new condition has for its kind, "is on" for a checkbox (see
    [One condition row](#one-condition-row)).

  The panel floats to the side of the form, at the
  start of the label row of the prop, so it does not cover the form.
  Nothing is shown under the badge. One panel is open at a time:
  opening the panel of another prop closes the open one, as Cancel does.
- **The title of the panel says what the prop will show**, from the steps
  (`stepsOutcome()`): `Visible: Sponsor is set`, `Price: Price is greater
  than 5`, `Heading: Updated, Date conversion`. A first condition says its
  field, its operator and what it compares the field with (a text in
  quotes, an option or a checkbox value by its label); any other first step
  says its field and its label, and later steps add their labels. Without a
  step, or for a condition without a field, the title is the label of the
  prop. The panel keeps its accessible name (`Transform Visible`) while the
  steps change: the title is its description.
- **Escape, Cancel and the close button ask before they discard a changed
  draft.** A draft is changed when it no longer stores what the panel
  opened with (an edit that was undone by hand is not a change). The
  footer then asks "Discard the changes to Visible?", with "Keep editing",
  which takes the focus, and "Discard". Escape keeps editing. An unchanged
  draft closes at once.
- **A text prop takes fields as tokens in its own input**: "Paid for by
  [Sponsor]" is typed and inserted there, and stored as a Compose text (see
  [Field tokens in a text prop](#field-tokens-in-a-text-prop)).

Selecting a transform, or a conversion that needs more, opens the transform
configuration panel:

- Each transform is a step, and the steps are an ordered list: one input of
  step N holds the output of step N-1. By default that is the primary input
  of step N. Composition is deliberately a list of steps, not a free-form
  graph. A step can hold one more transform in each of its branches, one
  level deep, and a Compose text step can hold transforms as pills (see
  below).
- Each input slot binds to a field (shape-matched candidates), a literal
  value, or the previous step. A switch chooses between the field picker
  ("Field"), the literal editor ("Value") and, in a step after the first,
  "Previous step". A branch can also be populated by a transform of its
  own.
  - A setting, such as Date conversion's `format` (the list of date
    formats) or the `operator` of Compare numbers, offers no field: it shows
    only its literal editor, without the switch.
  - Date conversion's `format` lists the date formats of the site that are
    not locked, by label ("Default medium date"), and Custom… (any other
    date format ID): the input declares that its literal names a
    `date_format` config entity. Where the server suggests Relative date
    (the module of [Time-based transforms](#time-based-transforms) is
    installed) it lists "Relative" first, because Relative date declares
    that it is a choice of that input: picking it turns the step into a
    Relative date step of the same date (`convertChoiceStep()`). A Relative
    date step shows the same select as its Format, without Custom…, and
    another format turns it back into Date conversion.
  - A slot that accepts a literal opens on the literal editor when it is a
    boolean, and when it holds what a condition tests against: the
    `comparison` of Equals and of Compare numbers, the `needle` of Contains.
    Such a value is usually typed. The panel finds these slots by what the
    condition declares as its `operand` (`isConditionOperandSlot()`). Every
    other slot opens on the field picker.
- **The previous step can feed `then`, `else` or `default`.** In a step
  after the first, the primary input and every input that mirrors the prop
  offer "Previous step": the `then` and `else` of a condition, the `default`
  of Mapping and of Fallback. Exactly one input of the step holds the
  previous step. When another input than the primary input does, the primary
  input is bound like in a first step: to a field or a value.
  - This is how conditions are combined. AND is "if A then (previous step)
    else no": step 1 tests B, step 2 tests A and has the previous step as
    its `then`. OR is "if A then yes else (previous step)". A third
    condition is a third step.
  - A Mapping can take its `default` from another rule: step 1 is that
    rule, step 2 the Mapping with "Previous step" as its `default`. "Critical
    when breaking, else the tone of the article type" is a Mapping of the
    article type, then Equals with the previous step as its `else`.
  - A step whose primary input holds a field offers the values of that
    field to compare with, as in the first step (see below).
  - Picking Field or Value for the input that holds the previous step takes
    the previous step out of the step. The step says so, and Apply is
    disabled until "Previous step" is picked for an input again. The binding
    that an input had before it held the previous step is kept, and comes
    back when the previous step moves on.
  - An adapter with a single input for the previous step (Is set, Date
    conversion, Format number) shows it as before: a "Previous step" label
    without a choice.
  - **A primary input of another type than the prop starts with the
    previous step in `then`.** The output of the previous step has the shape
    of the prop. The `value` of Compare numbers and the `date` of Compare
    date with now cannot take the text of a text prop, and the `text` of
    Contains cannot take a boolean. Such a step is a condition on a field
    that selects between the previous step and another value: the previous
    step starts in `then`, can be moved to `else`, and is not offered for
    the primary input. The panel compares the type and the format of the
    primary input with those of an input that mirrors the prop
    (`defaultChainInputName()`). A plain text input also takes a number.
  - For a required prop, `then`, `else` and `default` must not be empty.
    The previous step in one of them must therefore have a value, like a
    field there: its inputs offer only the fields that are never empty (see
    "A field whose value can be empty" below). The previous step in an
    input that tolerates an empty value (the `value` of Fallback, the tested
    value of a condition) may be empty.
  - Which nested transform of a stored source is the previous step is
    decided by [the chain link rule](#the-chain-link-rule).
- **A branch can hold a transform of its own.** In a step after the first,
  a `then`, `else` or `default` that comes after the input with the previous
  step shows "Use a transform" under its field picker or literal editor. It
  lists the transforms that are offered for the prop: a branch has the shape
  of the prop. The picked transform is edited in place, in a box inside the
  row of its input, with the same controls as a step.
  - This is a second transform in one step. `Now $279` for a product on
    sale and `From $38` for every other one is Format number of the sale
    price, then Fallback with a Compose text of its own as `default`. A
    condition on a field can select between two transforms: the previous
    step in `then`, and a transform of its own in `else`. A condition on
    the previous step can have a transform in both branches, and a Mapping
    of the previous step can take its `default` from a transform.
  - The transform is a single one, one level deep. It has no previous step
    and no steps of its own, and its inputs are bound to a field or a
    value: "Use a transform" is not offered inside it.
  - The first transform of a step is always the previous step. So the first
    step of the list holds no transform in a branch, and a step whose
    previous step is in `else` holds none in `then`. Build these the other
    way round: add the transform as a step before, and pick "Previous step"
    in the branch. This is what
    [the chain link rule](#the-chain-link-rule) requires for a transform to
    reopen as it was built.
  - While a branch holds a transform, it shows no choice of another source,
    and "Previous step" is not offered for the inputs after it. The box has
    a button that removes the transform: the input then shows the field or
    the value that it held before.
  - When a step is moved to the first place, or the previous step is taken
    out of the input before the branch, the transform in the branch is no
    longer after another one. The branch says so, and Apply is disabled
    until the step is moved back, "Previous step" is picked for an input
    before the branch, or the transform is removed.
  - For a required prop the transform in a `then`, `else` or `default` must
    have a value, like the previous step there: its inputs offer only the
    fields that are never empty, and a Compose text in it needs a part that
    is never empty. When a later step handles an empty value of the step,
    the transform may be empty (`nestedTransformMustHaveValue()`).
  - A stored transform in a branch that the panel cannot show, and one that
    is nested deeper, is kept as it is stored and shown read-only.
- **The compared value of a checkbox or a list field is picked, not typed.**
  When the `value` of Equals is bound to a checkbox field, the `comparison`
  is a choice between Yes and No, with Yes preset. It stores the texts
  `true` and `false`, which Equals compares with a boolean. When it is bound
  to a list field, the `comparison` lists the options of that field by
  their labels. It stores the label for `Availability`, and the key
  (`sold_out`) for `Availability (key)`. The cases of a Mapping are picked
  the same way, and an option that another case uses cannot be picked
  again. A Mapping of a checkbox field starts with the two cases Yes and No.
  In the condition row a checkbox is "on" or "off" instead, which stores
  the same texts, and "does not equal" offers the choice of Yes and No (see
  [One condition row](#one-condition-row)).
  - The values come from the candidate: a `boolean` `schema`, or `options`
    (see [The suggestions response](#the-suggestions-response)).
  - No is an unchecked checkbox. It is not a checkbox without a value,
    which matches neither Yes nor No, see
    [Known limitations](#known-limitations).
  - Any other field is compared with free text. So is the output of the
    previous step, when that is what a later step compares, and a bound
    source that is not one of the candidates ("Currently bound value").
  - A stored text that is none of the values stays a text field, and is
    written back as it is: Equals also matches a checkbox with `1` or
    `TRUE`, and an option can have been removed. Clearing the text brings
    the choice back.
  - Picking a checkbox or a list field for `value` carries the `comparison`
    of Equals and the cases of a Mapping over to the values of that field.
    A text that fits none of them would never match, without an error.
    - A text that is one of the values stays.
    - A text is carried over by the label it was shown with. `Availability`
      and `Availability (key)` share the labels of their options, so
      switching between them turns `Sold out` into `sold_out` and back. A
      label that two options share stands for neither.
    - For a checkbox, `1` becomes Yes and `0` becomes No.
    - Any other `comparison` is replaced: by Yes for a checkbox, and by no
      value for a list field, so one is picked.
    - Any other case of a Mapping is cleared and keeps its output. Apply is
      disabled until a case is picked for it or its row is removed. A row
      that is left without case and output is removed.

    Picking a field of another kind keeps the texts.
- **A field whose value can be empty is offered where an empty value is
  handled.** An input slot that only offers the fields that are never empty
  (`requiredCandidatesOnly`) offers every field of its candidate set when a
  later step handles an empty value: when the input that receives the
  step's output, or the input that receives the output of a step after
  that, tolerates an empty value (the `value` of Fallback, of a condition,
  of Mapping). The input that receives it is the one that holds the
  previous step: a `then`, `else` or `default` does not tolerate an empty
  value for a required prop. This is the
  rule by which the server evaluates a chain (`stepMustHaveValue()` and
  `AdaptedPropSource::evaluate()`). For a required text prop, Format number
  offers only required number fields; with a Fallback step after it, it
  also offers `Sale price`. When that later step is removed or moved, the
  slot says that its field can be empty, and Apply is disabled until
  another field is picked or a step handles the empty value again.
  - When every field of the primary input can be empty, the transform is
    offered too. Its primary input opens on the field picker, which offers
    no field and says that a step that handles an empty value, such as
    Fallback, must be added first. The fields are offered once that step is
    there.
- An input that only applies to some configurations is shown only then.
  Compare date with now shows `days` for the conditions `within_next` and
  `within_last`, and requires it there: the panel does not rely on the
  adapter's default of 1 day. For another condition `days` is not shown and
  not written. The input declares this (`appliesWhen`).
- An optional setting whose default the panel knows is shown with that
  default selected, instead of behind a button: the two separators of Format
  number (`language`, shown as "Per language"; `period` for thousands once
  the decimal separator is `comma`, and `comma` once it is `period`, and the
  same for the decimal separator once thousands is set). A
  default is not stored. Picking another value stores it, picking the
  default again removes it. The inputs declare their defaults (`default`, `defaultWhen`),
  and a kernel test checks that `adapt()` computes the same output without
  them (`Phase1AdapterPluginsTest::testDeclaredDefaults()`). The panel
  shows a declared default this way for an input with a list of allowed
  values only.
- An input is labeled by its declared `label`, and the values of a list by
  their `enumLabels` (`inputLabel()`, `enumValueLabel()`). An input of an
  adapter that the catalog does not describe is labeled by its name in
  words. A declared `description` is shown under the input.
- An input with `pluralForms` (the text of Singular or plural) shows a text
  field per plural form of the site's default language, labeled "Singular
  form", "First plural form" …, and stores the forms joined by U+0003
  (`model/pluralForms.ts`). A stored text with more forms shows each of
  them. Apply needs a text in every form: a form of spaces only is none,
  while a space at the start of a form is kept (` · @count review`).
- A literal is edited as the text that was typed, also when the server
  stores it in the form of its field type: the URL of a URL prop is stored
  as `{"uri": "https://…", "options": []}`, the text of an HTML prop as
  `{"value": "…", "format": "…"}`, and the file of an image URL prop as
  `{"target_id": …}`. The panel shows the URL, the text or the file ID. A
  literal that is not edited is written back as it was stored. An edit
  replaces only that one property, so the rest of the stored value (link
  options, the text format) is kept. A stored literal whose value has
  another form is shown as "Currently bound value" and is kept as it is. This
  holds for every literal slot and for the outputs of a Mapping. The server
  names the property with the literal template of a slot (`textProperty`,
  see [The suggestions response](#the-suggestions-response)).
- A transform is only offered when it can be completed in the panel: every
  required slot needs field candidates or a literal editor, and Mapping needs
  a prop whose values can be typed as text (not an object or array shape). An
  optional slot that nothing can populate is not shown.
- A Mapping step shows its pairs as case/output rows instead of one row per
  input. An output is typed by the prop: a list of the allowed values for an
  enum prop, true or false for a boolean prop, a number input for a number
  prop. A row without case and output is not stored. An output needs a
  case: a row with an output only disables Apply. A case needs an output,
  except for a text prop, where an empty output maps the case to an empty
  text. A case can be listed only once. Removing a row does not renumber the
  rows after it (see [Mapping](#mapping)). A mapping holds as many rows as
  its adapter declares pairs: 20 for Mapping. A stored pair above them is
  read, not dropped.
- A Compose text step is edited as text runs and pills, in order, and is
  stored as a pattern (see [Compose text](#compose-text)): the text runs
  with a placeholder at the position of each pill, and one text input for
  each pill. A brace typed in a text run is doubled in the pattern.
  - A pill is inserted where the caret was last in the text, and replaces
    the text that was selected there (`insertCombinePart()`). Without a
    caret, it is added at the end. After a field, the caret is in the text
    after the pill; after a transform, the box of the pill takes the focus.
  - A pill that was read from a stored source keeps the number of its text
    input. Adding or removing another pill does not change the placeholders
    that stay. A new pill gets the lowest free number. The pill of the
    previous step keeps its number when it is removed and inserted again,
    also when its step is moved to the first place and back.
  - `text_1` is required. When its pill is removed, or is an optional field
    while the prop is required, the first pill that is never empty (else
    the first pill) becomes `text_1` and gives its own number to the pill
    that held `text_1`.
  - A field that is used twice is stored once, with two placeholders. A
    value holds as many different pills as its adapter declares text
    inputs: 10 for Compose text. Text runs do not count.
  - The text inputs are written in the order in which the pills appear,
    after the pattern.
  - A stored source without a pattern opens with its separator as text
    between the parts. Apply stores it as a pattern and numbers the pills
    anew. The pattern keeps the separator next to a field that is empty,
    which the stored source left out. Opening without Apply changes
    nothing. A literal in a text input of a stored pattern becomes part of
    the pattern on Apply. A source whose separator is not a literal cannot
    be edited in the panel.
- In a Compose text step that follows another step, the previous step's
  output is a movable pill among the text runs and field pills — remove and
  re-insert it to decide where the value lands (e.g. `Authored by: [Name] on
  [previous]`). That pill is named after the previous step, with "(previous
  step)": `Format number (previous step)`. The chain link is the text input
  with the lowest number that holds a nested adapter source (see
  [the chain link rule](#the-chain-link-rule)). Its placeholder in the
  pattern is the position.
- **A Compose text step can hold transform pills.** A Compose text step
  that follows another step shows "Insert transform" next to "Insert
  field". It lists the transforms that are offered for the prop: Compose
  text is only offered for a text prop, so these are the transforms that
  output text. The picked transform becomes a pill among the text runs, and
  its output is placed in the text there. Its inputs are edited in a box
  under the pill editor, with the same controls as a step. One text can
  hold several: `€68,000 – €85,000` is two Format number pills,
  `Sleeps 4 · 2 bedrooms · 1 bath` two Singular or plural pills.
  - The transform of a pill is a single one, one level deep, like the
    transform in a branch. It has no previous step and no steps of its own,
    its inputs are bound to a field or a value, and a Compose text in a
    pill holds no transform pill.
  - A pill is named by its transform and, once its primary input is bound,
    by that field: `Format number: Salary to`. Two pills with the same name
    (before their fields are picked, and always for Compose text) are
    numbered in the order of the text: `Compose text (1)`, `Compose text
    (2)`. The pill, its buttons and its box carry that
    name. The pill moves the focus to its box. A pill is removed like a
    field pill, and its box goes with it.
  - The first transform of a step is always the previous step. So a Compose
    text that is the first step of the list does not offer "Insert
    transform": add the first transform as a step before it, which gives
    the Compose text its pill, and insert the other ones as transform
    pills. The pill of the previous step and the transform pills can be in
    any order in the text. This is what
    [the chain link rule](#the-chain-link-rule) requires for a transform to
    reopen as it was built.
  - When a Compose text step with a transform pill is moved to the first
    place, or the step before it is removed, the step says that it cannot
    hold the pill, and Apply is disabled until it is a later step again or
    the pill is removed.
  - The output of a transform pill may be empty, also for a required prop:
    its inputs offer every field of their candidate sets. The server
    evaluates only `text_1` as a required input, and the editor never
    stores a transform pill there: the pill of the previous step is never
    empty. A transform pill is therefore not a part that is never empty
    (see below).
  - **An empty pill leaves nothing behind, but the text next to it stays.**
    `{1} · Apply by {2}` with an empty second pill ends with ` · Apply by `.
    Put that text into the pill, so that it is empty with its field: the
    `prefix` and `suffix` of Format number (` – €`), the texts of Singular
    or plural (` · @count review`, ` · @count reviews`: an empty count
    gives no text), or a Compose text as the pill (` · {1}` with one
    field). Date conversion has no such input. For an optional date, make
    the date with its text the steps of the list (Date conversion, then
    Compose text ` · Apply by [previous]`, which is empty without a date),
    and add a last Compose text step that takes it as its previous step
    and holds the other date as a transform pill.
  - Two transform pills that are configured alike are stored as one text
    input with two placeholders, like a field that is used twice. They
    reopen as two pills, and each is edited by itself.
  - A pill counts as one of the 10 text inputs of the value.
  - A stored transform in a text input that the panel cannot show, one in a
    Compose text that is the first step, and one inside the transform of a
    pill or of a branch, is kept as it is stored and shown as a pill named
    "Field".
- A Compose text step for a required prop needs at least one field part
  that is never empty — a field whose candidate has `required`, or the
  previous step's output — before it can be applied. Optional fields are
  offered as pills, but a value made of optional fields only is empty for an
  entity that has none of them, whatever literal text surrounds them. Text
  without any field part is fine. This does not apply when a later step
  handles the empty value (e.g. a Fallback, see above). The part that is
  never empty can be anywhere in the value: it is stored as `text_1`.
- **The badge of a linked prop names the field**, with the icon of its
  kind of value. For a transform it adds the transform as a hint:
  `Sponsor` with `Is set`, not `Is set / not set: Sponsor`. A chain names
  its transforms in the order in which they apply: `Sale price` with
  `Format number, Fallback`. The hint gives way before the name of the
  field when the badge is narrow. The tooltip holds the full label of the
  source (`Fallback: Image / Alternative text`).
  - The field and the transforms come from the server, which renders a
    description of the stored source with the badge
    (`AdaptedPropSource::describe()`, sent as JSON in the attribute
    `source-description` of the badge; `linkedSourceBadge()` reads it).
    It lists the transforms, the outermost one first, each with its ID, its
    label, a `hint` and its path of input names, and the field that the
    last one reads, with its label, its source and its path:

    ```json
    {
      "transforms": [
        {"id": "fallback", "label": "Fallback", "hint": null, "path": []},
        {"id": "format_number", "label": "Format number", "hint": null, "path": ["value"]}
      ],
      "field": {"label": "Sale price", "source": {"sourceType": "entity-field", "expression": "…"}, "path": ["value", "number"]}
    }
    ```

    Each transform leads to the next one by its first input, in the order
    in which its adapter declares them, that holds a field or a transform.
    The order in which the inputs are stored does not count.
    `AdaptedPropSource::label()` follows the same inputs: the label of a
    transform is the labels of its transforms, outermost first, and the
    label of the field (`Fallback: Format number: Sale price`), which is the
    tooltip. The badge does not read the label: a translation can punctuate
    it otherwise, and a field label can contain `: `. A transform that
    reads no field (a Compose text of literal text) has no `field`, and the
    badge shows its label. A condition without branches has the label of
    the operator that it stores as its `hint`: Is set says `Is not set`
    when it is negated. A field that is linked as it is has no transform.
  - The transform that reads the field says what it tests when the panel
    shows it as a condition row, branches or not: `Published` with
    `Is on`, `Section` with `Equals “News”`, as the title of the panel
    does (`conditionHint()`, passed to `linkedSourceBadge()`). The editor
    reads the stored source as steps for it, with the catalog; when it
    cannot, the badge keeps the `hint` or the label from the server.
  - The type icon is that of the field candidate with the same source in
    the suggestions, else, for a field that is linked as it is, that of the
    prop (`linkedFieldKind()`). A field that a date conversion reads shows
    a date icon, like in the menu.
  - The badge is one button, named `<prop>: <field>, <transform>. Edit the
    link`. It opens the transform panel, whose field row changes the
    field; when the panel cannot show the stored transform, it opens the
    menu of "Add field" instead. The badge and "Add field" are rendered
    apart, from the form that the server sends: they share which panel and
    which menu are open through the prop link controller (see
    [The prop link controller](#the-prop-link-controller)). Hovering the
    badge darkens it.
  - The button that unlinks the prop is named `Unlink <prop>`.
  - A text prop whose stored value the input of the prop can show has no
    badge: the input shows it (see
    [Field tokens in a text prop](#field-tokens-in-a-text-prop)). That is
    a Compose text, and also a field of the text inputs of Compose text
    linked as it is, or one transform that a pill can hold, each as a text
    of one pill (ADR 0025 decision 47).
- A live preview shows the evaluated output for the currently selected
  preview entity while configuring, debounced, via
  `POST /canvas/api/v0/ui/content_template/prop-source-preview/{entity_type_id}/{entity}`
  — the exact same evaluation code path used when rendering. The request also
  names the targeted component prop (`target`: `component_id`,
  `component_version`, `prop_name`), so the evaluated value is validated
  against that prop with the same validation used when storing the component
  tree. A value the prop rejects (a value that is not in the prop's enum,
  text for an integer prop, no value for a required prop) is reported as an
  error instead of a preview. The same validation runs on every literal the
  transform can output unchanged (Fallback's `default`, a conditional's
  `then` and `else`, every output of a Mapping and its `default`), whatever
  the preview entity evaluates to: a literal that is not a valid URL for a
  URL prop is reported even when the preview entity uses the other branch or
  matches another case. This includes the literals of a transform in a
  branch. The output of a transform pill is part of a text, so it is only
  checked as part of that text. A branch that the preview entity does not take is not evaluated,
  so a field or a transform in it is only checked for an entity that takes
  it. Apply is enabled only once the preview of the current configuration
  succeeded. Apply is described (`aria-describedby`) by why it is disabled:
  no transform, inputs to complete, a preview in flight, or the preview
  error.
- In the panel, the message of the preview row is a polite live region
  (`role="status"`): a screen reader announces the value, the error, or
  why there is none, once per change. The label "Preview" and
  "Evaluating…" are outside of it, so they are not read with every value.
  While the preview of an edit is debounced or in flight, the last value or
  error stays, dimmed and `aria-busy`; "Evaluating…" shows only while there
  is no result yet. The row does not jump at every pause in typing. When
  only the literal text of a Compose text changed, the value is shown at
  once, not dimmed: the literal text of the last pattern gives the value of
  each pill (`optimisticCombineValue()`). A value that the literal text
  splits in more than one way is not guessed. Apply still waits for the
  server.
  The preview of the input with field tokens of a text prop is not
  announced: it runs anew at every pause in typing. The preview row shows
  the value as the author reads it (`propValueText()`): a boolean by what
  it means for the prop, Shown or Hidden for a prop whose name says that it
  shows or hides something (`visible`, `showBadge`, `isHidden`), else On or
  Off; an allowed value of the prop by the label that the component gives
  it (`meta:enum`); a text as it is. The value as it is stored is the
  tooltip, and follows the text for assistive technology: `Shown (true)`.

The preview endpoint responds with:

- `200` and `{"value": …, "maxAge": …}`. An evaluated entity is represented
  by its label, or by `null` when the current user may not view that label.
  `maxAge` is the number of seconds the value stays accurate (the max-age it
  was evaluated with, for example until a relative date changes), or `null`
  when it does not expire.
- `422` and `{"errors": [{"message": …, "path": […]}]}` when the prop source
  cannot be parsed or evaluated, or when the targeted prop does not accept
  the evaluated value. `path` says where the error is in the tree of
  transforms, outermost first: adapter IDs and input names alternate, and the
  input that failed ends it, for example
  `["fallback", "value", "combine", "text_2", "format_number", "number"]`.
  It ends with an adapter ID when the error is about that transform as a
  whole (a rule across its inputs). It is empty when the error is about the
  value as a whole: the adapter does not exist, or the targeted prop does not
  accept the value. The message does not repeat the path.
- `403` when evaluation reads an entity or field the current user may not
  view.
- `500` with a generic message for any other failure. The actual error is
  logged, not sent to the client.

The preview row of the panel puts the part of the steps that failed before
the message (`previewErrorLocation()`): the step (`Step 2 (Format date)`), a
transform pill of a Compose text (`Step 1 (Compose text), pill “Format
number”`) or the transform in a branch (`Step 2 (Equals), the transform of
Else (Format date)`). An error of the only step, about one of its own
inputs, is not prefixed: the message names the input. The location is
computed from the current steps, so a path that they no longer match (the
author edited the steps while the preview was in flight) names nothing.

The errors of transforms are `AdapterInputException`s
(`src/Exception/AdapterInputException.php`, a `\LogicException`). An adapter
throws one with its plugin ID and the input. Each transform that holds the
failing one prefixes the path with its own adapter ID and the input that
holds it, while the exception passes through `AdaptedPropSource::parse()` or
`::evaluate()`. Any other `\LogicException` that an adapter or a nested prop
source throws becomes one there, for the input it was thrown for (or for the
adapter as a whole), except the `\OutOfRangeException` of an input
that must have a value and has none (`Evaluator::doEvaluate()`): it passes
through as it is, without a path, because callers catch exactly that type
(`clientModelToInput()` omits the prop and leaves the required-prop error to
validation). The message of a nested transform's error starts with
the path to that transform, so a validation error or a log line that shows
only the message still says where it is: it starts with
`equals > then > combine: ` for an error of the Compose text in the `then`
of an Equals. A component that fails to render logs the full path too:
`… (transform: fallback > value > format_number > number)`.

The panel closes only after the layout update succeeds. When the server
rejects the update, the panel stays open with the configuration and shows the
server's message. Closing the panel returns focus to "Add field" of the prop.
Linking a prop, applying a transform and unlinking render the form element
of the prop anew: its new "Add field" takes the focus (a focus request of the
prop link controller), so that it does not drop to the page.
A control that removes itself keeps the focus in the panel, where Backspace
and Delete do not delete the selected component: "Use a transform" moves it
to the box of the transform, removing that transform to the row of its
input, removing a pill to the text where the pill was, clearing an input to
the button that shows it again, and removing a step to "Add step".
The editor's shortcuts that act on the selected component (delete, copy,
paste) skip a key pressed in the Settings panel, in a dialog such as the
panel, and in a menu (`ui/src/utils/editorShortcuts.ts`, ADR 0025 decision
27): Backspace and Delete on "Add field" of a prop, the
items of its menus, its badge, the unlink button or a pill do not delete
the component. Undo and redo skip the panel, which holds an edit that is not
applied (`data-canvas-unapplied-draft`): an undo would change the layout
under the edit, or render the prop anew and close the panel. Its selects
and menus are portaled out of the panel: while it is open, undo and redo
also skip a key pressed in any dialog, menu or select. A text input of the
panel keeps the browser's own undo. While a panel is open, the Undo and
Redo buttons of the editor are disabled, and the undo and redo keys do
nothing anywhere else either (`ui.unappliedEditOpen`, see `UndoRedo.tsx`):
Apply or Cancel first.

The field menus are named by what they list: "Fields for heading" for the
menu of "Add field" that replaces the value and for the menu of the field
row, "Fields to insert into note" for the menu of "Add field" that inserts
at the cursor. A Radix menu is otherwise named by its trigger
(`aria-labelledby`), so the menus set `aria-labelledby` to nothing.

Component tests (Vitest and React Testing Library) cover these interactions,
next to the components in `ui/src/components/form/components/drupal/`:
`PropLinker.test.tsx` ("Add field" in the label row, the two modes of the
field menu, the field row, one panel at a time, "Add field" of a prop of
several values, the panel and the menu when another component is selected,
the first field token, a transform inserted into a plain text, a focus that
the author moved),
`LinkedFieldBox.test.tsx` (the badge, which props keep it, unlinking),
`AdapterConfigPanel.test.tsx` (the preview and Apply, the title, the
preview of a boolean and of an allowed value, why Apply is disabled, the
question before Cancel, the close button and Escape discard a changed
draft, the preview error, Undo and Redo disabled while it is open, the
date format, moving a step, the rows of a Mapping) and `TokenTextField.test.tsx` (pills, a token of the field menu
inserted at the caret, the pills that open the panel, Apply and Reset, a
text of one pill, the focus that stays in the prop when its stored value
changes). They render the props of a component instance form with
`ui/tests/vitest/components/PropAdapterForm.tsx`: each prop has its label
with its "Add field" button, and its badge or its plain input, and is rendered anew
when its stored source changes, as the server renders the form anew (a test
can turn that off, so that the elements of the prop get the new source). The
suggestions and the stored sources are a fixture of a component in a story
template (`ui/tests/vitest/fixtures/propSources.ts`, whose literal templates
the unit tests in `ui/tests/vitest/unit/adapters/` share). The server is mocked in
`ui/tests/vitest/components/propAdapterMocks.ts`: the preview, the update of
a prop, and the list of components. The Playwright tests in
`tests/src/Playwright/tests/isolatedPerTest/propAdapters.spec.ts` cover what
needs the server: configuring a transform, saving and rendering the page.

Applying writes an `AdaptedPropSource` into the component tree:

```json
{
  "sourceType": "adapter:equals",
  "adapterInputs": {
    "value": {"sourceType": "entity-field", "expression": "ℹ︎␜entity:node:article␝field_price␞␟value"},
    "comparison": {"sourceType": "static:field_item:string", "expression": "ℹ︎string␟value", "value": "0"},
    "then": {"sourceType": "static:field_item:string", "expression": "ℹ︎string␟value", "value": "Free"},
    "else": {"sourceType": "entity-field", "expression": "ℹ︎␜entity:node:article␝field_price_display␞␟value"}
  }
}
```

The flat `adapter` key on `EntityFieldPropSource` (a single-input shortcut,
e.g. the hard-coded created/changed → `unix_to_date` suggestions) remains
read-supported, but the UI always writes the nested form above.

### Where the editor code lives

The editor code is in `ui/src/components/form/components/drupal/`.
`PropLinker.tsx`, `LinkedFieldBox.tsx`, `TokenTextField.tsx`,
`PropLinkController.tsx` and the panel shell `AdapterConfigPanel.tsx` sit
next to the other form elements. The rest is in `adapters/`:

- `adapters/model/` holds the logic, without React or the editor's state.
  `adapterSource.ts` re-exports all of it, and its header describes the
  chain link rule. One module per domain:

  | Module | Holds |
  |---|---|
  | `types.ts` | The suggestions as sent and as used, the catalog, the steps, bindings and parts |
  | `catalog.ts` | What the catalog declares, added to an adapter; labels of inputs and values |
  | `suggestions.ts` | `expandPropSuggestions()`, labels, the menu tree of field candidates |
  | `literals.ts` | Literal values as edited and as stored |
  | `pluralForms.ts` | A text in each plural form: its fields, as stored, and whether every form holds text |
  | `slots.ts` | What an input offers and needs, its declared default and `appliesWhen` |
  | `mapping.ts` | The rows of a Mapping |
  | `combine.ts` | The pills and the pattern of Compose text |
  | `chain.ts` | The chain link rule, `stepsToSource()` and `sourceToSteps()` |
  | `steps.ts` | Creating steps, the menus that add them, completeness |
  | `values.ts` | The values a compared value or a case is picked from |
  | `fieldMenu.ts` | The field-first menu and its conversions, the choices of an input, the badge |
  | `condition.ts` | The condition row, from the declared operators |
  | `previewErrors.ts` | The step, pill or branch that a preview error names |
  | `textTokens.ts` | Field tokens in a text prop |

- The panel's parts, one component per file: `AdapterStepsEditor.tsx` (the
  steps, also used by the input with field tokens), `AdapterPreview.tsx`
  (`useAdapterPreview()` and the preview row), `MappingRowsEditor.tsx`,
  `CombinePillEditor.tsx` and `InputChoiceSelect.tsx`.

The unit tests of the logic are in `ui/tests/vitest/unit/adapters/`, one
file per module, and share the suggestions of
`ui/tests/vitest/fixtures/adapterSuggestions.ts` and the catalog of
`ui/tests/vitest/fixtures/adapterCatalog.ts`. That catalog is what the
server sends, and includes the adapters of the test module
`canvas_test_adapters`: `text_length`, a condition of another module, which
a component test edits in the panel without code of its own, and
`truncate`, a transform.

### The prop link controller

The "Add field" button of a prop (`PropLinker`), its badge
(`LinkedFieldBox`) and its input with field tokens (`TokenTextField`) are
rendered apart, from the form that the server sends. They share state through one React context,
`PropLinkControllerProvider`
(`ui/src/components/form/components/drupal/PropLinkController.tsx`). It is
provided once, above the form in `ComponentInstanceForm.tsx`, so it outlives
the form, which is mounted anew on every undo and redo. It holds:

- **The open transform panel**: the prop, its component and the steps it
  opened with. There is room for one, so opening the panel of another prop
  closes the open one, as its Cancel would. The badge, and the pill of a
  stored text of one pill (see
  [Field tokens in a text prop](#field-tokens-in-a-text-prop)), call
  `openStoredLink()`. It opens the panel through `openTransform()`, which
  tells whether the panel opened: it keeps the draft of a panel of the same
  prop that is open, and returns false when the panel cannot show the
  stored transform. `openStoredLink()` then opens the field menu. The other
  pills of the input with field tokens and the menu items call
  `openTransformWith()` with their steps.
- **The open field menu** of an "Add field" button, which the badge also
  opens, and its mode: whether it inserts at the cursor (`inserts`). The
  mode is decided when the menu opens, and is kept while the form is
  mounted anew, whose plain input shows the stored text again. The badge
  opens the menu that replaces the value.
- **The input with field tokens** of a prop, while it is rendered: it
  registers a handle (`registerTokenInput()`, `TokenInputHandle`) through
  which the field menu inserts a token into the text as it is edited, at
  its caret, and reads whether the text holds as many tokens as it can
  (`tokenInput()`). The handle is not state: nothing renders from it.
- **A focus request**: the element of a prop that takes the focus once it
  is rendered anew, once: its "Add field" button after a link, an Apply or an
  unlink, a text run of its input with field tokens after the first field
  token or an Apply there. It is taken in an effect of the element that is
  rendered (anew) for that prop and component: "Add field" when it mounts
  or its linked state changes, the input with field tokens when it mounts or
  its stored value changes. It moves only a focus that is lost (on the page,
  or on an element that is gone): an author who moved the focus while the
  update was stored keeps it there. An update that fails drops the request.
- **The prop that keeps the focus**: set when the stored value of a prop
  changes while the focus is in its input with field tokens (an undo, a
  redo). Each time its "Add field" button or input is rendered anew while
  the focus is lost, the last text run takes it, else "Add field".

The menu and the panel are those of one "Add field" button. A prop of
several values has the button twice: with its label, and in the header of
the table of its values
(`canvas_stark_preprocess_field_multiple_value_form()`). Each `PropLinker`
knows which button of the prop it renders, by its position among them in
the form (`usePropLinkerIndex()`), and the state names it. Only the button
that was clicked opens its menu and its panel; the badge and the input with
field tokens open those of the first one. The position, not an ID of the
instance, names it, so the panel stays open when the form is mounted anew.
So does the field menu: the button mounted anew shows
it open, and the field picked in it is linked, also when the form is
mounted anew between the press and the release of the item
(`PropLinker.test.tsx`).

A request lasts until it is taken, until another request replaces it, or
until the next click (`pointerdown`): a click decides where the focus goes.
The prop that keeps the focus is also dropped once the focus moves out of
its "Add field" button and input. No request expires after a time. Each part of the
state names its component, and the props of another component do not read
it. The panel and the menu close when another component is selected, not
while no component is selected, so that a selection that is cleared for a
moment does not close them.

A menu item that opens the panel opens it once its menu has closed: from
`onCloseAutoFocus` of the menu, which then does not give the focus back to
its trigger, as the panel takes it. A panel that opened while the menu
closed would take the dismissal of the menu as its own and close at once.
An item in the field row of an open panel changes its steps at once: the
field of the first step, or the steps as a whole, with a conversion or with
a transform of "Use a transform" (see [Editor UI](#editor-ui)). The panel
keeps what it opened with, so that
Escape still asks before it discards the change.

### One condition row

Is set, If set, Equals, Contains, Compare numbers and Compare date with now
all test a value. Compare date with now is only offered when the module of
[Time-based transforms](#time-based-transforms) is installed: without it,
the date operators are not listed. The panel shows each of them as one condition row, and
every menu that adds a transform ("Use a transform", "Add step", "Use a
transform" in a branch, "Insert transform" in a Compose text) lists them as
one entry, "Condition" (`transformMenuItems()`). A condition is stored as one
of these transforms: the row is a way of editing them, not a transform of
its own.

- **The row reads: If · field · operator.** What the field is compared with
  ("Value", or "Days"), `then` and `else` follow as rows of their own, with
  the same controls as before (a field or a value, the previous step, a
  transform in a branch). The field and the operator wrap under each other in
  a narrow panel. The step is named "Condition".
- **The field** lists every field that one of the six transforms offers for
  its primary input, each once (`conditionFieldCandidates()`). A field is
  picked, not typed. In a later step the field can be the previous step
  instead. The suggestions can describe one field in two shapes, with the
  same label: a created date is a date where any value is taken, and a
  number (a timestamp) in the date input of Compare date with now. The row
  lists it once, and each transform tests it in the shape that it takes.
- **The operators follow the kind of the field**
  (`conditionOperatorChoices()`):

  | Field | Operators |
  |---|---|
  | any | is set, is not set |
  | text, URL, list | equals, does not equal, contains, does not contain, starts with, ends with |
  | number | equals, does not equal, is greater than, is at least, is less than, is at most |
  | date, timestamp | is in the past, is in the future, is within the next … days, was within the last … days (where Compare date with now is offered) |
  | checkbox | is on, is off, does not equal (in place of equals) |

  Each operator declares the kinds of fields it is for (`fieldKinds`), and
  the kinds for which a new condition starts with it (`defaultFor`). A
  field that a condition offers for a primary input that takes a date
  (Compare date with now) is a date, also a timestamp. An
  operator is only listed when its transform is offered for the prop and
  offers the field. The previous step has the kind of the prop, and only the
  transforms that take it in their primary input are listed (see
  `defaultChainInputName()`). Before a field is picked, every operator that
  needs no kind of field is listed. The operator of the step is always
  listed, also when the kind of the field does not offer it.
- **Each operator is stored as a transform with its settings.** Each
  transform declares its operators (its `condition`, see
  [Writing an adapter](#writing-an-adapter)), and the operator list joins
  those of the transforms that are offered (`conditionOperatorDefinitions()`
  in `adapters/model/condition.ts`):

  | Operator | Stored as |
  |---|---|
  | is set, is not set | `is_set` (a boolean prop), or `when_set`; `negate` true for "not" |
  | equals, does not equal | `equals`; `negate` true for "not" |
  | is on, is off | `equals` with the `comparison` `true` or `false` |
  | contains, starts with, ends with, and "does not" | `contains` with `position`; `negate` true for "does not" |
  | is greater than, is at least, is less than, is at most | `compare` with `operator` |
  | is in the past, is in the future, is within the next or last … days | `date_condition` with `condition`, and `days` |

  A setting at the default of its transform (`negate` false, `position`
  `contains`) is not stored. "does not start with" and "does not end with"
  are only listed for a condition that stores them: they are not offered
  for a new one.
- **Another operator converts the step** (`convertConditionStep()`). A step
  that is one of the transforms of the operator stays that transform and
  only changes its settings. Otherwise it becomes the transform of the
  operator, and keeps the field, the previous step, `then`, `else`, and what
  the field is compared with where the other transform takes it: a typed
  text as a text, as a number for Compare numbers.
  - Is set has no `then` and `else`. For a boolean prop it is the transform
    of "is set" when `then` is true and `else` false; with other branches,
    If set is. From Is set, another operator starts with `then` true and
    `else` false.
  - An operator whose transform does not offer the field, or cannot hold
    the previous step where the step holds it, is not listed.
- **Picking another field** keeps the transform when it offers the field
  (what the field is compared with is aligned with a checkbox or a list
  field, as before). Otherwise the step becomes the first operator for the
  kind of the field: "is on" for a checkbox, else "is set"
  (`pickConditionField()`). A checkbox that replaces the field of "is set"
  or "is not set" becomes "is on" or "is off": an unchecked box holds
  `false`, which Is set and If set count as a value.
- **A new condition starts with the operator for the kind of its field.**
  When the first field is picked for a condition that still has the
  operator that it starts with, the condition gets the operator that
  declares itself the default for the kind of the field (`defaultFor` of
  `ConditionOperator`, sent in the catalog): "is on" for a checkbox, "is in
  the past" for a date where the Time-based Transforms module is on, "is
  greater than" for a number where Compare numbers is offered. Any other
  kind keeps "is set". "Add transform" on a prop linked to a field picks
  that field this way.
- **A stored condition opens with its operator**
  (`conditionOperatorOf()`), read from its transform and its settings, and
  for "is on" and "is off" from a checkbox field compared with `true` or
  `false`. Opening and applying without a change writes it back as it was
  stored, and so does a setting that keeps its value when the operator
  changes. A stored condition that no operator describes is shown with its
  inputs, as any other transform: a `negate` bound to a field, a `position`
  that is none of the three, a typed value in place of the field.
- A new condition is Is set where it is offered (a boolean prop), else the
  first of If set, Equals, Contains, Compare numbers and Compare date with
  now that is offered (`createConditionStep()`).
- The operator keeps the focus when it converts the step. The badge of the
  prop names the operator and what the field is compared with, as the
  title of the panel does (`Is on`, `Equals “News”`).

### Field tokens in a text prop

A plain text prop takes fields in its own input: the author types the text
and inserts fields, and transforms, as tokens where they go. "This article
was paid for by [Sponsor] and produced by our partnerships team." is one
input, not a transform that is picked first. The text with its tokens is
stored as the transforms that exist, and nothing else
(`textTokensSource()`, `textTokensToSteps()`):

| The text | Is stored as |
|---|---|
| Text only | The plain text of the prop, its static value |
| One field, no text | The field, linked as it is, as picking it in the menu that replaces the value links it |
| One transform, no text | The transform alone, as picking it in the panel stores it |
| Text and fields | A Compose text: the text as its pattern, a field in a text input |
| Text, fields and transforms | The transform of the first transform token as the step before a Compose text, whose pill of the previous step stands where that token is. The other transform tokens are transform pills |

- **Tokens are inserted from "Add field".** For a text prop for which
  Compose text is offered, the field menu of "Add field" inserts at the
  cursor when the text holds other text than its example value, and when
  the input with field tokens shows it (see [Editor UI](#editor-ui)). It
  lists the fields of the text inputs of Compose text, and "Insert
  transform". An empty text, a fully selected one and the example value are
  replaced instead: the menu links the whole prop, as for any other prop.
- **The first token goes into the plain input.** The field is inserted at
  the caret of the input (a selected text is replaced), at the end when the
  author never placed the caret, and the text is stored as a Compose text
  at once (`textWithToken()`). The prop then shows the input with
  tokens, with the caret after the token. A text that is not complete with
  its token (for a required prop, a text whose fields can all be empty) and
  a transform token open the transform panel with the text, because a
  transform needs its settings first.
- **The input with tokens** (`TokenTextField`) is the pill editor of
  Compose text, as the panel shows it: text runs, field pills and
  transform pills. It has no insert buttons of its own (ADR 0025 decision
  46): the field menu of "Add field" inserts a token into the text as it is
  edited, at the caret where it was last, else at the end, and the text is
  applied with Apply. Once the text holds as many fields and transforms as
  Compose text can, the items of the menu cannot be picked, and the menu
  says why, in a line that also describes it. A token has no settings under the input (ADR 0025 decision
  22): inserting a transform, or clicking a pill of a field or of a
  transform, opens the transform panel with the text as it is edited,
  where the settings are. The panel keeps "Insert field" and "Insert
  transform" in its Compose text step.
- **The transform tokens.** The chain link rule reads the nested transform
  in the text input with the lowest number as the previous step. A text
  with transform tokens is therefore stored with its first transform token
  by number (`textTokenAnchorIndex()`) as the step before the Compose text,
  and reopens the same way. For a required prop that token must have a
  value, like the previous step (`textTokenMustHaveValue()`): its field
  picker offers only the fields that are never empty. The other transform
  tokens may be empty, as transform pills.
- **What the input shows** (`textTokenStep()`): a Compose text, and a
  Compose text after one transform, when the editor writes it back exactly
  as it is stored. For a prop that takes tokens (Compose text is offered
  for it, `textTokensCombineSuggestion()`), also a field linked as it is
  that is one of the plain text fields of the text inputs of Compose text,
  and one
  transform that a pill can hold (a Fallback, a Date conversion, a
  condition), each as a text of one pill: for text, a link is a text that
  holds one pill (ADR 0025 decision 47). A longer chain, a transform that
  holds another transform, a stored transform that the panel cannot show, a
  separator that is not a literal, a source without a pattern, a field that
  Compose text does not offer (a field of the host entity, a list field by
  its keys), and every value of a prop that takes no tokens (not a text, a
  rich text) are shown with the badge, are edited in the panel that the
  badge opens, and stay as they are stored.
- **A text of one pill** (one field or one transform, and no text) works
  as the badge did:
  - Its pill opens the transform panel with the stored transform, or with
    the field row of the field and "Add transform"
    (`storedPanelSteps()`, `openStoredLink()` of the prop link
    controller). The panel opens the source that the text is written as
    (`textTokensSource()`), also for a Compose text of one pill that an
    earlier version stored. Apply there stores what the panel stores,
    except that a Compose text of one field pill and no text is stored as
    that field linked as it is, as the input stores it.
  - Its remove button stores the empty text at once, which stores the
    default value of the prop, as the unlink button of the badge does, and
    "Add field" takes the focus. Any removal that leaves the whole text
    empty does so, also of a pill whose text the author cleared first.
    With other text left, removing a pill edits the text, which waits for
    Apply.
  - Text typed next to the pill edits the text: Apply stores a Compose
    text. Text is typed after the pill: the text runs of a text start with
    a pill, not with a text run. A Compose text that is edited down to one
    pill is stored as that pill stands for.
  - A field whose value is no plain text (a number, an email address) is
    linked to a text prop through Compose text only: the server offers it
    in the text inputs of Compose text, not for the prop. One pill of such
    a field is stored as a Compose text of that field (the pattern `{1}`),
    and is read back as the same pill.
  - "Add field" inserts at the cursor.
  - A Compose text of one pill that an earlier version stored (the pattern
    `{1}` with the field, or with the transform as the step before it)
    shows as the same pill, and is not an edit: the input compares the
    text with what the stored text is written as, not with the stored
    source. It is written anew only when the author applies an edit.
- **Removing the last token turns the text back into plain text.** Applied,
  a text without tokens is stored as the static value of the prop, and the
  prop shows its plain input again, with "Add field" focused. An empty
  text stores the default value of the prop, as unlinking does: a removal
  that leaves the whole text empty stores it at once, without Apply. The form
  keeps the value that the plain input had before the prop held tokens:
  Apply clears it, so that the plain input shows the stored text.
- **An edit is applied like in the transform panel**: Apply and Reset
  show once the text differs from the stored value, with "Not applied".
  Apply is enabled once the preview of the edited text succeeded, so a text
  that is not complete is never stored. A text without tokens needs no
  preview. After Apply the last text run takes the focus, and after Reset
  too. A pill opens the transform panel with the text as it is edited, as
  two steps when it holds a transform token, or, for a text of one
  transform pill, as that transform alone. An edited text of one field
  pill opens as the Compose text of that field, which the panel stores as
  the field.
- **Focus and keys.** Backspace and Delete in the input do not reach the
  editor's shortcuts, as nowhere in the Settings panel, and neither do
  undo and redo while an edit is not applied (`data-canvas-unapplied-draft`). An undo or a redo with the focus in the input renders it anew:
  its last text run takes the focus, or "Add field" of the prop when the
  stored value is no text with tokens any more, such as the plain text. The
  prop takes the focus back again when the form of the component is
  rendered anew a moment later, but only while the focus is on the page
  (the prop that keeps the focus, see
  [The prop link controller](#the-prop-link-controller)). The input is a group named `Text of <prop>`, its
  text runs are named `<prop>: text 1`, `<prop>: text 2`, the buttons
  of the pills `Show the settings of <field>` and `Remove <field>`. The group is described by the whole text
  as it is edited, with each pill as its name in brackets: `Paid for by
  [Sponsor]` (`combinePartsText()`), so a screen reader also reads the text
  that its inputs split up. The buttons wrap in a narrow Settings panel.
- **Rich text props take no tokens.** Compose text outputs plain text,
  which the shape matcher does not offer for a prop with
  `contentMediaType: text/html`, so the field menu of such a prop always
  replaces its value. A value
  inserted into HTML would need escaping, and a field of formatted text
  would bring markup of its own. A rich text prop is linked to a field of
  formatted text as a whole, or to a condition, a Mapping or a Fallback.

### The chain link rule

A stored transform is a tree: any input of an adapter can hold another
transform, and nothing in the stored value says which of them is "the
previous step". The editor shows a list of steps, so it reads a stored
transform by one rule, and it only writes what that rule reads back the same
way. A transform therefore reopens with the steps it was built with.

1. **Only some inputs can hold the previous step**: the primary input and
   the inputs that mirror the prop (`then`, `else`, `default`). The outputs
   of a Mapping are not among them: its rows hold literals. For Compose
   text these are its text inputs.
2. **The previous step is the nested transform in the first of those inputs
   that holds one.** The primary input comes before the inputs that mirror
   the prop, and those are read in the order in which the adapter declares
   them (`then` before `else`). The text inputs of Compose text are read in
   the order of their numbers. Nothing else counts: not the order in which
   the inputs are stored, not the kind of the nested transform, and not
   whether the panel can show it.
3. **Every other nested transform belongs to its step.** It is not a step
   of the list.
   - In a `then`, `else` or `default` it is the transform of that branch,
     and the panel shows it in a box, edited in place. It is necessarily
     read after the input with the first transform. A transform inside it is
     kept as it is stored.
   - In a text input of a Compose text step that has a previous step it is
     a transform pill, and the panel shows it in a box under the pill
     editor, edited in place. Its text input has a higher number than the
     one with the previous step. A transform inside it is kept as it is
     stored.
   - Anywhere else, and when the panel cannot show it, the panel keeps it as
     it is stored and shows it read-only: "Currently bound value" in an
     input slot or a Mapping row, a pill named "Field" in a Compose text.
     A Compose text that is the first step has no previous step: every
     transform in its text inputs is such a pill.
4. **The list ends at a transform that the panel cannot show**: an adapter
   that is not offered for the prop, or a Compose text whose pattern or
   separator is not a literal. That transform is kept as it is too, and no
   transform in a later input is read in its place.

```json
{
  "sourceType": "adapter:equals",
  "adapterInputs": {
    "value": {"sourceType": "entity-field", "expression": "ℹ︎␜entity:node:story␝field_story_breaking␞␟value"},
    "comparison": {"sourceType": "static:field_item:string", "expression": "ℹ︎string␟value", "value": "true"},
    "then": {"sourceType": "static:field_item:string", "expression": "ℹ︎string␟value", "value": "Breaking"},
    "else": {"sourceType": "adapter:mapping", "adapterInputs": {"…": "…"}}
  }
}
```

This source opens as two steps: the Mapping, then Equals with "Previous
step" in `else`. With a second transform in `then`, that one would be the
previous step and the Mapping would be the transform of the branch `else`.

What the editor writes never has a nested transform in an input that the
rule reads before the one that holds the previous step:

- The panel puts the previous step into an input, and a transform of its
  own into a branch that is read after an input that holds a transform
  (`canHoldNestedTransform()`). A branch before the previous step gets
  none. In the first step, only a branch after a stored transform that the
  panel keeps as it is stored gets one.
- "Previous step" is not offered for an input while an input that is read
  before it holds a transform of the step itself. Remove or replace that
  transform first.
- A step whose transform in a branch is no longer after another transform
  cannot be applied.
- In a Compose text, the pill of the previous step gets a lower number than
  every other pill that holds a transform: a transform pill, and one that
  is kept as it is stored. A new transform pill gets the lowest free
  number above that of the previous step. The pill of the previous step
  trades numbers with another pill only when no such number is free (the
  previous step in `text_10`), or for a stored source that the editor did
  not write. The position of a pill in the text is its placeholder in the
  pattern, so the pills can be in any order.
- Only a Compose text step that has a previous step gets a transform pill
  (`combineCanHoldTransformPills()`). A step whose transform pill is no
  longer after a previous step cannot be applied.

```json
{
  "sourceType": "adapter:combine",
  "adapterInputs": {
    "pattern": {"sourceType": "static:field_item:string", "expression": "ℹ︎string␟value", "value": "{2} – {1}"},
    "text_2": {"sourceType": "adapter:format_number", "adapterInputs": {"…": "…"}},
    "text_1": {"sourceType": "adapter:format_number", "adapterInputs": {"…": "…"}}
  }
}
```

This source opens as two steps: the Format number of `text_1`, then a
Compose text whose text is a transform pill (`text_2`), ` – ` and the pill
of the previous step.

The rule is implemented by `chainInputNames()`, `chainLinkInputName()`,
`chainInputBlockedBy()`, `canHoldNestedTransform()` and
`combineCanHoldTransformPills()` in `adapters/model/chain.ts` and
`adapters/model/combine.ts`. Code that lets an author put another transform into a
step must keep to it. The same tree can always be built the other way
round: with the transform of the earlier input as the steps of the list.

The server implements how the rule reads a stored source too, for code
that writes transforms outside the editor (a recipe, a migration, an
agent): `AdaptedPropSource::getChainInputNames()` lists the inputs that can
hold the previous step, in the order in which the rule reads them, and
`AdaptedPropSource::getChainLinkInputName()` names the one that holds it.
Both implementations run the same cases,
`tests/fixtures/prop-adapters/chain-link.json`: each is a stored source and
its steps, the first step first, with the input of each step that holds the
previous one. `AdaptedPropSourceTest::testChainLinkRule()` checks them
against the server, and the declarations of the adapters that the file
lists against the plugins. `chain.test.ts` reads them with those
declarations into steps (`sourceToSteps()`) and writes the steps back
(`stepsToSource()`) unchanged. A case that one implementation reads
otherwise fails in its test. The same holds for how a Compose text pattern
is read (`tests/fixtures/prop-adapters/combine-pattern.json`):
`CombineAdapter::parsePattern()` and the editor's `parseCombinePattern()`
split each pattern into the same text and placeholders, and the server
rejects the patterns with a single brace.

The code that reads and writes steps (`sourceToSteps()`, `stepsToSource()`
and the Compose text pattern) is the editor's own: the CLI does not import
it. A writer outside the editor follows the rule as documented here and in
the CLI's agents context, and can check its trees against the server's
`getChainLinkInputName()`.

`canvas agents-context content-templates` of the CLI writes what an agent
needs to write a transform to `prop-transforms.json`: the transforms offered
for each prop with the fields and the literal templates of their inputs,
the catalog of the adapters, and how a transform is stored, with this rule
(`TRANSFORMS_ABOUT` in `packages/cli/src/utils/agents-context-providers/content-templates.ts`).

## Translation

The literals of a transform that visitors read are translated with the
content template, through config translation: the "Translate" tab of the
content template, or TMGMT. A literal is content of the template, like the
static value of a prop, so it is not passed through `t()`.

### What is translatable

An adapter declares `translatable` on the inputs whose literal visitors
read:

| Adapter | Translatable literals | Not translatable |
|---|---|---|
| `equals`, `contains`, `compare`, `date_condition`, `when_set` | `then`, `else` | the compared text or number, `position`, `operator`, `condition`, `days`, `negate` |
| `fallback` | `default` | — |
| `mapping` | `output_1` … `output_20`, `default` | the cases |
| `combine` | `pattern`, `separator`, a literal `text_N` | — |
| `plural` | `forms`, in the plural forms of the translation language | — |
| `format_number` | `prefix`, `suffix` | `decimals`, the separators (by default they follow the language of the page) |
| `format_date`, `relative_date`, `build_url`, `calculate`, `is_set`, `day_count`, `days_from_today`, the image and date adapters | — | the date format, the granularity, the parts of a URL, the operation |

Comparisons and Mapping cases are not translated: they are compared with the
value of a field, which is the same in every language. A translated case
would stop matching in that language, and the entity would get the
`default` there and the case's output elsewhere. Compare a list field by its
key, not by the label of its option, which can be translated: the
suggestions offer the key of a list field next to its label (see
[Which fields an input offers](#which-fields-an-input-offers)).

A literal is translatable when:

- it is a literal: a field is translated at its source, in the entity;
- the targeted prop is translatable, by the same rule as the static value of
  a prop: plain text, rich text and URLs are, a list of choices (a tone, a
  variant), a number and a boolean are not. The `then` and `else` of a
  transform on a tone prop are not translatable;
- it holds something to translate (`AdapterInterface::getTranslatableInputs()`):
  it is not empty, and a `combine` pattern holds text, not only placeholders.

A literal is translatable at any depth, in a transform whose output reaches
the prop: in a branch, in a transform pill of a Compose text, in the `value`
of a Fallback, in an earlier step whose output a later step shows
(`AdaptedPropSource::getTranslatableLiterals()`). The literals of a transform
whose output is only compared or tested are not translatable: a Contains in
the `value` of a Mapping outputs `Digital` for the case `Digital` to match,
and a translation would no longer match it.

A literal of a URL prop (a Mapping output or a Fallback `default` on a link)
is translatable like the static URL of that prop: a translation can link to
a page in its language. The parts of a URL that `build_url` composes are
settings, and are not.

A Compose text is translated as one string, its pattern: `From {1} per
night`. A Compose text without any field is stored by the editor as the
literal `text_1` with the pattern `{1}`: `text_1` is the translatable literal
then, and the pattern, which holds no text, is not offered.

The text of Singular or plural is translated in the plural forms of the
translation language: the template holds the two forms of English, a Polish
translation three. A page in Polish picks one of the three by the plural
formula of Polish. The separators of Format number are not translated: by
default they follow the language of the page, and a separator that the
template sets is the same in every language (see
[The Phase 1 catalog](#the-phase-1-catalog)).

### How a translation is stored

The generated config schema of a component instance's inputs describes a
prop populated by an adapted prop source as a `type: mapping` of its stored
keys
(`JsonSchemaPropsComponentInstanceInputsConfigSchemaGenerator::describeAdaptedPropSource()`).
Every key is `type: ignore`, except the `value` of each translatable literal,
which is translatable and uses the form element of the static value of a
prop, `CanvasStaticPropSourceFieldWidget`, with the field widget of the
literal's own shape. A text in each plural form (`AdapterInput::$pluralForms`)
is `type: plural_label`, as a plural label of Drupal core, and uses core's
form element for it, `PluralVariants`. A translation therefore stores each
literal at its own key:

```yaml
# language/es/canvas.content_template.node.article.full.yml
component_tree:
  e1f6fbca-e331-4506-9dba-5734194c1e59:
    inputs:
      heading:
        adapterInputs:
          output_1:
            value: '¡GRATIS!'
      subheading:
        adapterInputs:
          then:
            adapterInputs:
              pattern:
                value: '{1} gratis'
```

A page in that language is rendered from the template with its translation
merged in, as every translated configuration: it varies by the
`languages:language_interface` cache context. The live preview of the editor
merges the translation into the draft in the same way.

### The translation form

`CanvasAdaptedPropSourceFormElement` lists the literals of a prop as one
group, titled with the prop and its transform (`Heading (Mapping: Status)`),
with one field per literal, labeled with its input and the transform it
belongs to (`Output for “sold_out” (Mapping: Status)`, `Else (Equals:
Title)`). A Mapping output is named by its case (`AdapterInterface::getInputLabel()`).
TMGMT extracts the same literals, labeled without the fields
(`Output for “sold_out” (Mapping)`). The text of Singular or plural has a
field per plural form of the translation language ("Singular form", "First
plural form", "2. plural form" for Polish), next to the forms of the source.
TMGMT extracts it as one text, the forms joined by U+0003, as it does
Drupal core's plural labels.

The form validates the translated literals as the adapter validates its
inputs: a translated pattern must hold the placeholders of the source, each
one once or more, and no other one. A doubled brace is a brace, not a
placeholder: `{{1}}` is the text `{1}`. Every plural form must hold text;
a text left empty in every form is no translation. A translation that the adapter does
not accept is not stored by any other path either (TMGMT saves without
validating): the literal of the default language is used.

A translation written past Canvas (`drush config:set`, a config import) is
checked too:

- the validation of the content template reports each translated literal
  that its transform does not accept, at the key of the literal:
  `[fr] [component_tree.<uuid>.inputs.heading.adapterInputs.pattern.value]
  The translation is not accepted by its transform: The text_1 input of the
  combine adapter requires the pattern input to reference it as {1}.` It
  blocks publishing, as every invalid translation does;
- a page renders the literal of the default language instead of it, and the
  component still renders (`ContentTemplate::build()`);
- saving the content template removes it from the stored translation.

### When the transform changes

A translation is stored at the key of its literal, but a key can come to
hold another literal: the number of a removed Mapping row is given to the
next row added, and adding or removing the last step of a chain moves the
other steps, so that `then` of an Equals can become `then` of a Contains.
A translation is therefore kept only while its literal keeps its
**context** (`AdaptedPropSource::getTranslatableLiteralContexts()`):

- the transforms on the way to the literal, and the label of each input on
  that way: a Mapping output is labeled with its case, so a row number
  reused for another case is another literal;
- what the transform that holds the literal reads: its fields and its
  nested transforms, not its literals, nor its branches. A Compose text
  pattern whose pills change is another literal. A branch is output as it
  is, not read: another field in `else`, or none, keeps the translation of
  `then`.

The text of a literal, its comparison and its settings are not part of its
context: editing them keeps the translations, as editing the static value of
a prop keeps the translation of that value.

Canvas applies this rule
(`ComponentTreeConfigEntityBase::filterTranslationOfAdaptedProps()`):

- when a content template is saved, by any path: the stored translations
  lose the literals whose context the save changed, or which the transforms
  no longer have (`AdaptedPropTranslationPruner`, next to core, which
  removes the keys that are gone). Staged translations, which a component
  update created, are pruned the same way when the template is published;
- where it merges a translation into a draft: the live preview, the
  validation before publishing and component updates compare the draft with
  the stored template, which the translation was made for;
- in each case, a translation of a prop as a whole, stored while the prop
  had a static value, is dropped when the prop gets a transform.

The translation is pruned, not checked when it is applied: a reused row
number has the same key and the same shape as the removed row, so only the
save that replaces one by the other can tell them apart. A pruned literal is
shown in the language of the default translation until it is translated
again.

A component version update rewrites the translation of a component instance.
For a prop populated by a transform it keeps exactly the translated literals
that were merged, not the merged transform
(`ComponentSourceManager::updateConfigEntityTranslation()`). A translated
literal that its transform rejects, and a translation of the prop as a whole,
are left out of the rewritten translation: their merged value is the text of
the default language, which must not be published as a translation.

## Time-based transforms

The transforms whose output depends on the current time are in the optional
module Drupal Canvas Time-Based Transforms (`canvas_adapters_time`, in
`modules/canvas_adapters_time`). Enable it on the Extend page, or with
`drush en canvas_adapters_time`. Showing such a result correctly to
anonymous visitors needs the expiry of the pages that show it (see
[Pages with time-based results](#pages-with-time-based-results)), which
changes the `Expires` and `Cache-Control` headers of those pages. A site
enables that knowingly. Without the module Canvas changes no HTTP cache
header.

| Adapter | ID | Inputs | Output |
|---|---|---|---|
| Compare date with now | `date_condition` | `date` (datetime string, date-only string or UNIX timestamp), `condition` (`is_past`/`is_future`/`within_next`/`within_last`), `days` (integer, for the two `within_*` conditions, defaults to 1), `then`, `else` (mirror the prop shape) | `then` when the condition holds now, `else` otherwise |
| Relative date | `relative_date` | `date` (datetime string, date-only string or UNIX timestamp), `granularity` (integer 1–3) | text: the date relative to now, e.g. "2 days ago" |
| Count days from today | `days_from_today` | `date` (date-only string) | integer: the number of days between the date and the current day, without a sign |

`date_condition`'s `condition` and `days` and `relative_date`'s
`granularity` are settings. Without the module:

- The editor offers neither these transforms nor the date operators of the
  condition row, and Date conversion's format list has no "Relative" (see
  [Editor UI](#editor-ui)). The server only suggests installed adapters.
- `format_date` formats absolute dates only, and `day_count` counts the days
  between two dates only.

A transform that uses one of these adapters makes its content template
depend on the module (`AdaptedPropSource::calculateDependencies()` adds the
provider of each adapter). Uninstalling the module removes the transforms
that use these adapters, as deleting a date format removes the transforms
that name it. What holds each of them reacts as described in
[When a field, a module or a date format is removed](#when-a-field-a-module-or-a-date-format-is-removed):
an optional `else` that holds one is removed, for example, and a prop is
reset to its default value only when the transform at its top goes. The
other props of the template are kept.

- `relative_date` renders phrases such as "2 days ago" or "in 3 hours". Its
  `date` accepts the same values as `format_date`'s. It counts a date-only
  value (`2024-05-06`) in days from the current day: `today`, `tomorrow`,
  `yesterday`, `in 3 days`, `2 weeks ago`.
  The days are counted on the calendar, so the phrase never has hours, and a
  change to or from daylight saving time between the two days does not
  change it: 14 days are `2 weeks`.
  A value with a time of day is counted from the current time. A timestamp
  converted by `unix_to_date` is a date in UTC, so near midnight its day can
  differ from the visitor's: bind the timestamp to `relative_date` directly.
- A relative phrase is cacheable until it changes. Its count is rounded
  down: `3 hours ago` for a date 3 hours 50 minutes ago becomes `4 hours ago`
  10 minutes later, not an hour later. The date formatter's own max-age is
  the length of the smallest unit of the phrase (an hour), so the adapter
  formats the phrase again at later times to find when it changes, at most
  that length ahead. A date-only value changes when a day starts in the
  current time zone.
- `granularity` is the number of units in a relative phrase: 1 (the
  default) gives `in 1 week`, 2 gives `in 1 week 6 days`, 3 gives `in 1 week
  6 days 2 hours`. More units make the phrase go stale sooner, so the max-age
  of the result is shorter. A date-only value up to 13 days away is always
  expressed in days, whatever the granularity: a deadline in 13 days reads
  `in 13 days`, not `in 1 week`. From 14 days on it uses the same units as
  every other phrase (`in 2 weeks`, or `in 2 weeks 6 days` with granularity
  2).
- `date_condition` compares a date with the current time. The `date` input
  accepts the same values as `format_date`'s.
  - A value with a time of day is a moment. `is_past` holds from that moment
    on, `is_future` before it. `within_next` holds when the moment is ahead
    by at most `days` × 24 hours, `within_last` when it passed at most
    `days` × 24 hours ago.
  - A date-only value is compared in whole days with the current day in the
    current time zone. Today is neither past nor future: a deadline of today
    has not passed. Both `within_*` conditions include today, and count
    `days` calendar days.
  - An empty or unparseable date selects `else`.
  - The result is cacheable until the moment it changes: `is_past` for a
    deadline next month has a max-age until that deadline, and none (it is
    cacheable permanently) once the deadline has passed. A date-only value
    changes when a day starts in the current time zone, so its result also
    varies by the `timezone` cache context. A page that shows the result
    expires when it changes, see
    [Pages with time-based results](#pages-with-time-based-results).
  - `days` has two meanings, by the kind of value: periods of 24 hours for a
    value with a time of day, calendar days for a date-only value. There is
    no hours unit.
- `days_from_today` counts to the current day in the current time zone.
  Its result varies by the `timezone` cache context and is cacheable until
  the day ends. A page that shows it expires then.

### Pages with time-based results

The result of a time-based transform has a max-age. The render cache and the
Dynamic Page Cache expire it then. The module expires the page that shows it
at the same time, for the Internal Page Cache, proxies and browsers:

- Each of its transforms records when its result goes stale: the time of the
  request plus the max-age that the adapter sets itself
  (`CurrentTimeTrait::timeBasedResult()`). This applies wherever a transform
  is rendered: content templates, also as a teaser in a list on another
  page. A transform with nested ones carries the time of each of them.
- Only these transforms expire a page. A max-age that is finite for another
  reason does not change the headers of a page, as anywhere else in Drupal:
  a component or block with one (a Views block with time-based caching, for
  example), a field that a transform reads, or an adapter of another module
  that does not record its time the same way.
- The time is absolute: a render cache or Dynamic Page Cache hit repeats a
  max-age as it was computed, without the time that has passed since. It is
  attached to the evaluated prop as an internal `X-Canvas-Output-Expires`
  header, so cached output keeps it.
- `CanvasOutputExpirySubscriber` of the module removes that header from the
  main response. When the Internal Page Cache may store the response (an
  anonymous `GET` or `HEAD` without a session, and no response policy denies
  it):
  - It sets `Expires` to the earliest of those times. The Internal Page
    Cache ignores a max-age, but stores a page until its `Expires` (core
    issue [#2352009](https://www.drupal.org/project/drupal/issues/2352009)).
    An earlier `Expires` in the future is kept.
  - It lowers a `Cache-Control` `max-age` or `s-maxage` that lasts longer,
    so proxies and browsers do not keep the page after that time either.
    The site's "Browser and proxy cache maximum age" applies when it is
    shorter. A response that may not be cached (`no-cache, private`, which
    is what a maximum age of 0 sends) stays that way.
- A page without a time-based transform keeps the headers of Drupal core.
  The Internal Page Cache stores it until a cache tag is invalidated. So
  does every page while the module is not installed.
- The JSON responses of Drupal Canvas Headless (`canvas_headless`) are not
  expired. They keep the cacheability of the rendered output but not its
  attachments, so the internal header never reaches them. The Dynamic Page
  Cache honors the max-age of the result, and the Internal Page Cache does
  not store these responses, but proxies, browsers and the cache of the
  headless application follow the site's "Browser and proxy cache maximum
  age". See [Known limitations](#known-limitations).
- This is a polyfill for core issue
  [#2352009](https://www.drupal.org/project/drupal/issues/2352009). It is
  removed when that issue is fixed.

A posting with "Closing soon" expires when its deadline comes, and "Posted 3
hours ago" expires within an hour. For example, with a maximum age of one
day:

```
Cache-Control: max-age=3600, public
Expires: Wed, 02 Dec 2026 04:01:09 GMT
```

## Calculate and Build URL

Calculate and Build URL are in the optional module Drupal Canvas Extra
Transforms (`canvas_adapters_extra`, in `modules/canvas_adapters_extra`).
Enable it on the Extend page, or with `drush en canvas_adapters_extra`. The
module uses only [the adapter API](#the-adapter-api), as an adapter of
another module would: it is the proof that a module can add transforms that
the editor offers, previews and stores like those of Canvas.

| Adapter | ID | Inputs | Output |
|---|---|---|---|
| Calculate | `calculate` | `a` (number), `operation` (`add`/`subtract`/`multiply`/`divide`/`minimum`/`maximum`/`percent_difference`), `b` (number) | number: the result |
| Build URL | `build_url` | `value` (string), `prefix` (string), `suffix` (string) | URL (`format: uri-reference`): the prefix, the percent-encoded value, the suffix |

`calculate`'s `operation` and `build_url`'s `prefix` and `suffix` are
settings. The IDs, the input names and the enum values are those that
Canvas had for these adapters, so a stored source keeps its meaning.

A transform that uses one of these adapters makes its content template
depend on the module. Uninstalling the module removes the transforms that
use them, as described in
[When a field, a module or a date format is removed](#when-a-field-a-module-or-a-date-format-is-removed):
a prop is reset to its default value only when the transform at its top
goes. Without the module, the editor does not offer them: the server only
suggests installed adapters, and the editor knows no adapter ID.

- `calculate` has a closed list of operations; there is no formula language.
  `percent_difference` is how many percent `b` is below `a`:
  `(a - b) / a * 100`. `a` and `b` accept numeric text too. An empty operand
  adapts to nothing for every operation, and so do a division by zero and a
  `percent_difference` from 0. The result is rounded to 6 decimals, which
  hides binary floating point noise (`0.1 + 0.2` is `0.3`).
- `build_url` builds a URL that is safe for every entity:
  - `prefix` and `suffix` must be literals. A source that populates one of
    them with a field or another transform is rejected.
  - `prefix` is either a path that starts with a single `/`
    (`/search?q=`), or an absolute `http://` or `https://` URL whose host is
    complete, that is, followed by `/`, `?` or `#`
    (`https://example.com/cart/add?sku=`). Everything else is rejected:
    other schemes (`javascript:`, `data:`, `mailto:`), protocol-relative
    URLs (`//host`), a URL with user information, a host that the value
    could extend (`https://example.com`), and a path without a leading
    slash. Neither `prefix` nor `suffix` may contain spaces, control
    characters or backslashes, which browsers remove or reinterpret.
  - `value` is percent-encoded (RFC 3986), including `/`: the value `a/b`
    becomes `a%2Fb`. It can change neither the scheme,
    the host nor the structure of the URL.
  - These rules are checked when the prop source is parsed — so when a
    template is saved or imported — and again when it is evaluated.
  - An empty value adapts to nothing; a following `fallback` step can supply
    a URL.

## Writing an adapter

Any module can add a transform. This guide is for the author of such a
module. It follows two examples that are written as another module would
write them, with [the adapter API](#the-adapter-api) only:

- `truncate` (Shorten text) of the test module `canvas_test_adapters`: text
  in, two settings, text out. Kernel tests cover its discovery, the catalog,
  its offering for a text prop, its evaluation in a rendered content
  template and in the preview endpoint, the declared default of its
  setting, and the dependency of a content template on its module, also
  after an uninstall. The same module holds `text_length` (Text length), a
  condition that the condition row offers with its own operators.
- Calculate and Build URL of the module Drupal Canvas Extra Transforms
  (`canvas_adapters_extra`, see
  [Calculate and Build URL](#calculate-and-build-url)), which ships with
  Canvas. Build URL shows the rules that an adapter checks itself: it
  overrides `processInput()` and `validateConfiguredInputs()`, and throws
  an `AdapterInputException` that names its input.

An adapter needs:

1. A class in the `Plugin\Adapter` namespace of the module
   (`src/Plugin/Adapter/`), with the `#[Adapter(...)]` attribute, that
   extends `AdapterBase`.
2. A declaration of each input, an `AdapterInput`, and either an `output`
   schema or inputs that mirror the output (a parametric adapter).
3. Labels for the editor and for translators, in the declarations.
4. An `adapt()` that computes the output from the input values.
5. Overrides of `AdapterBase` only for what the declarations cannot say: a
   rule that every entity must meet, a literal that names config, a literal
   that is translated in another way.

Canvas does the rest: `AdapterManager` discovers the plugin, the
suggestions offer it wherever its output shape fits a prop, the editor
shows it from its declarations (see
[What the editor reads](#what-the-editor-reads)), and the content template
that uses it depends on the module. The editor has no code for an adapter:
a module adds no JavaScript, and it gets only what the declarations can
say (see [What the editor cannot show](#what-the-editor-cannot-show)).

### The class

```php
namespace Drupal\canvas_test_adapters\Plugin\Adapter;

use Drupal\canvas\Plugin\Adapter\Adapter;
use Drupal\canvas\Plugin\Adapter\AdapterBase;
use Drupal\canvas\Plugin\Adapter\AdapterInput;
use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Component\Utility\Unicode;
use Drupal\Core\StringTranslation\TranslatableMarkup;

#[Adapter(
  id: 'truncate',
  label: new TranslatableMarkup('Shorten text'),
  inputs: [
    'text' => new AdapterInput(label: new TranslatableMarkup('Text'), schema: ['type' => 'string'], required: TRUE),
    'length' => new AdapterInput(
      label: new TranslatableMarkup('Maximum length'),
      description: new TranslatableMarkup('In characters, including the ending.'),
      schema: ['type' => 'integer', 'minimum' => 1],
      required: TRUE,
      setting: TRUE,
    ),
    'ending' => new AdapterInput(
      label: new TranslatableMarkup('Ending'),
      schema: ['type' => 'string', 'enum' => ['ellipsis', 'none']],
      enumLabels: ['ellipsis' => new TranslatableMarkup('Ellipsis (…)'), 'none' => new TranslatableMarkup('None')],
      default: 'ellipsis',
      setting: TRUE,
    ),
  ],
  output: ['type' => 'string'],
)]
final class TruncateAdapter extends AdapterBase {

  public function adapt(array $inputs): EvaluationResult {
    $text = $inputs['text'];
    $length = $inputs['length'];
    if (!\is_string($text) || $text === '' || !\is_int($length)) {
      return new EvaluationResult(NULL);
    }
    $ellipsis = ($inputs['ending'] ?? 'ellipsis') === 'ellipsis';
    return new EvaluationResult(Unicode::truncate($text, $length, wordsafe: TRUE, add_ellipsis: $ellipsis));
  }

}
```

- **The ID** is stored in every content template that uses the adapter, as
  `adapter:<ID>`. It cannot change after a release without an update (see
  [Compatibility](#compatibility)). Pick one that no other module uses: of two
  adapters with the same ID, one replaces the other. The adapters of Canvas
  have short IDs; an adapter of another module is best prefixed with the
  name of its module (`my_module_truncate`).
- **The label** names the transform in the editor's menus, the panel and
  the badge.
- **Pass the arguments by name**, as above: their names are API, their
  order is not.
- **Make the class final.** It is a plugin: other modules use its ID, not
  its class.
- **A service** comes from the container through
  `ContainerFactoryPluginInterface`, as for any plugin. Do not use the
  traits of Canvas's own adapters, which are internal.
- **The output** is a JSON schema (`output`), and the adapter is offered for
  the props whose shape the output fits. An adapter that has the shape of
  whatever prop it targets — a condition that outputs its `then` or `else`,
  a fallback — declares no `output`, but inputs that mirror the output
  (`mirrorsOutput`): it is parametric, and offered for every prop.
- **Literals that only decorate** (`literalsOnlyDecorate: TRUE`): the
  transform outputs nothing when every input that is not a literal (a
  field, the previous step) is empty, without calling `adapt()`. Compose
  text declares it, so `From $` and an empty price output nothing. Declare
  it when literal text around a field means nothing without the field. It
  decides what a stored transform outputs: it is stored API.

### The inputs

An `AdapterInput` declares everything about one input:

| Property | Meaning |
|---|---|
| `schema` | The JSON schema of its values. `[]` (the default) accepts any value. |
| `required` | It must be configured. The first required input is the primary input: the data being transformed. |
| `requiredWhenOutputRequired` | It must also be configured for a required prop (the `else` of a condition, the `default` of a Mapping). |
| `toleratesEmpty` | Its empty value does not make the output empty (the tested `value` of a condition). |
| `mirrorsOutput` | It has the shape of the output. The adapter then declares no `output`. |
| `branch` | `adapt()` outputs its value as it is, without reading it. |
| `setting` | No field is offered for it, only a literal. |
| `candidateSchemas` | The shapes of the fields offered for it, in place of the ones its schema gives. |
| `translatable` | Visitors read its literal, as text that differs per language. |
| `pluralForms` | Its literal holds a text in each plural form of its language, joined by U+0003, as a plural label of Drupal core. Only for a translatable text setting. |
| `label`, `description`, `enumLabels`, `defaultWhen`, `appliesWhen`, `configEntityType` | What the editor shows, see [What the editor reads](#what-the-editor-reads). |
| `default` | The value of an optional input that a stored source leaves out, so it is stored API (see [What is stored API](#what-is-stored-api)). The editor also shows it first. |

The attribute rejects declarations that contradict each other when the
plugins are discovered, with a message that names the adapter and the input.

```php
#[Adapter(
  id: 'compare',
  label: new TranslatableMarkup('Compare numbers'),
  inputs: [
    'value' => new AdapterInput(schema: ['type' => 'number'], required: TRUE, toleratesEmpty: TRUE),
    'operator' => new AdapterInput(
      schema: ['type' => 'string', 'enum' => ['greater_than', 'less_than']],
      required: TRUE,
      setting: TRUE,
    ),
    'comparison' => new AdapterInput(schema: ['type' => 'number'], required: TRUE, toleratesEmpty: TRUE),
    'then' => new AdapterInput(required: TRUE, mirrorsOutput: TRUE, branch: TRUE, translatable: TRUE),
    'else' => new AdapterInput(requiredWhenOutputRequired: TRUE, mirrorsOutput: TRUE, branch: TRUE, translatable: TRUE),
  ],
)]
```

A parametric adapter also declares its branches with `branch`: the
mirroring inputs whose value `adapt()` returns as it is, without reading it
(`then` and `else`, a `default`). Only the branch that `adapt()` returns is
evaluated, see
[Only the selected branch is evaluated](#only-the-selected-branch-is-evaluated).
Until then `adapt()` gets an object that stands for the value of such an
input: do not compare it, test it for emptiness, convert it or name its
class; return it. A mirroring input that the adapter does read (the `value`
of `fallback`) is not a branch, and is evaluated before `adapt()` like
every other input. A branch input declares no `schema`.

An input that is a setting — an operator, a format, a separator, a fixed
text — is declared with `setting: TRUE`. It offers no field, so only a
literal value populates it. `candidateSchemas` says which fields are offered
for any other input: the fields that match the listed shapes, instead of the
shapes derived from the input's own schema, for example
`[['type' => 'string'], ['type' => 'string', 'format' => 'uri-reference']]`
to also offer URLs for a text input. List every shape to offer: a plain text
input that lists shapes no longer gets number and email fields on its own
(`contains` lists them). An input without either keeps its default
candidates, see
[Which fields an input offers](#which-fields-an-input-offers). Both only
affect what is offered. They do not
change which values the input accepts, and a stored source that populates a
setting with a field still evaluates. The candidates of an input that
mirrors the output are the fields that match the targeted prop: no other
shape can be listed for it. As a setting it offers no field, and its literal
has the shape of the targeted prop (the outputs of `mapping`). The first
required input cannot be a setting: an adapter is only offered when a field
can populate that input.

Adapter inputs are a fixed dictionary. An adapter with a variable number of
inputs declares a fixed number of optional, numbered inputs (`combine`:
`text_1` … `text_10`; `mapping`: `case_1`, `output_1` … `case_20`,
`output_20`), reads them by their names in `adapt()`, and checks the rules
across them in `validateConfiguredInputs()`. The suggestions describe such
numbered inputs once when they are declared one after the other and differ
in nothing but their number (see
[The suggestions response](#the-suggestions-response)). The `pattern` and
`pairs` editors write as many numbered inputs as the adapter declares,
counted from 1 up to the first number that is missing (for `pairs`, the
first number that lacks its `case_N` or its `output_N`): an adapter that
declares `text_1` … `text_3` holds three pills.

The adapter ID, the input names, their order and the enum values are
stored: they are stored API (see [Compatibility](#compatibility)). What the
panel shows is declared next to them (see below).

### What the editor reads

The suggestions response sends a catalog of the installed adapters once
(see [The suggestions response](#the-suggestions-response)). It holds what
these declarations say, and the editor reads nothing else about an adapter:
it knows no adapter ID.

| `AdapterInput` | The editor |
|---|---|
| `label` | names the input with it, and so does the translation form. Without it: the input name in words, not translated. |
| `description` | shows it under the input. |
| `enumLabels` | names the allowed values with them. Without: the value in words, not translated. |
| `default`, `defaultWhen` | shows the default as the selected value of a list, and does not store it. `adapt()` must use the same default: `Phase1AdapterPluginsTest::testDeclaredDefaults()` checks the adapters of Canvas and of the test module. |
| `appliesWhen` | shows and requires the input only while another input holds one of the listed literals. An input that is not stored counts as holding its declared `default`, and so does it for `defaultWhen`: the panel does not store a default. |
| `configEntityType` | lists the config entities of that type to pick from, by label, and takes a typed ID. Only for a setting. |
| `pluralForms` | shows a text field per plural form of the site's default language, and stores them as one text. Config translation shows one per plural form of the translation language. |

| `#[Adapter]` | The editor |
|---|---|
| `condition` | shows the adapter as a condition row: its `operators` (each a `ConditionOperator` with a `label`, the literal `settings` it stores, the `operandValue` it decides, the `fieldKinds` it is for, the field kinds it is the `defaultFor` in a new condition), its `operand` (named "Value", typed first), its `weight` (the lightest is a new condition). |
| `fieldConversion` | lists fields that do not fit a prop with this adapter in the field menu (a `FieldConversion`: which props, which fields, the literals it sets, whether the panel opens, its `weight`). |
| `editor` | edits numbered inputs as `pattern` (a text with pills) or `pairs` (rows of a case and an output). It also decides which inputs can hold the previous step, see [the chain link rule](#the-chain-link-rule): it is stored API, unlike the rest of this table. |
| `choiceOf` | offers this adapter as a choice of another adapter's setting: Relative date is a choice of the format of Date conversion. |

```php
#[Adapter(
  id: 'text_length',
  label: new TranslatableMarkup('Text length'),
  inputs: [
    'text' => new AdapterInput(label: new TranslatableMarkup('Text'), schema: ['type' => 'string'], required: TRUE, toleratesEmpty: TRUE),
    'comparison' => new AdapterInput(
      label: new TranslatableMarkup('Comparison'),
      schema: ['type' => 'string', 'enum' => ['shorter_than', 'longer_than']],
      enumLabels: ['shorter_than' => new TranslatableMarkup('Shorter than'), 'longer_than' => new TranslatableMarkup('Longer than')],
      default: 'shorter_than',
      setting: TRUE,
    ),
    'length' => new AdapterInput(label: new TranslatableMarkup('Number of characters'), schema: ['type' => 'integer', 'minimum' => 0], required: TRUE, toleratesEmpty: TRUE),
    'then' => new AdapterInput(label: new TranslatableMarkup('Then'), required: TRUE, mirrorsOutput: TRUE, branch: TRUE, translatable: TRUE),
    'else' => new AdapterInput(label: new TranslatableMarkup('Else'), requiredWhenOutputRequired: TRUE, mirrorsOutput: TRUE, branch: TRUE, translatable: TRUE),
  ],
  condition: new AdapterCondition(
    operand: 'length',
    operators: [
      'shorter_than' => new ConditionOperator(label: new TranslatableMarkup('is shorter than'), settings: ['comparison' => 'shorter_than'], fieldKinds: ['text']),
      'longer_than' => new ConditionOperator(label: new TranslatableMarkup('is longer than'), settings: ['comparison' => 'longer_than'], fieldKinds: ['text']),
    ],
  ),
)]
```

A few rules hold the declarations together, and the attribute rejects what
breaks them when the plugins are discovered:

- An operator stores literals of settings or of boolean inputs only. An
  operator that several conditions declare (Is set and If set both store
  `is_set`) has the same key: the editor lists it once, with the label of
  the lightest condition, and stores the lightest one that keeps what the
  step holds.
- A condition with branches names them `then` and `else`: the condition row
  carries them over when the operator changes the transform.
- `pattern` needs the inputs `pattern` and `text_1` …, `pairs` the inputs
  `case_1`, `output_1` … and `default`.
- The field kinds are `text`, `number`, `boolean`, `date`, `link`, `list`,
  `image` and `other`: the editor tells a field's kind from the shape the
  suggestions give it. An operator is only the `defaultFor` kinds that it
  is offered for (`fieldKinds`). Where two operators are the default for
  one kind, the first in the order of the operator list is.

### What the editor cannot show

The editor shows every adapter with the same controls. A module cannot add
an editor widget of its own, nor any JavaScript for its adapter. What it
declares chooses among these:

- The literal of an input is a list for allowed values (`enum`, with
  `enumLabels`) and for config entities (`configEntityType`), a switch for a
  boolean, a number field for a number, a text field per plural form
  (`pluralForms`), and a text field of one line for everything else. A
  literal that needs another control (a long text, a color, a media item, an
  object) gets none of its own.
- Numbered inputs are edited as `pattern` or `pairs` only, with the input
  names those editors need. Any other adapter shows each of its inputs.
- The condition row, the field kinds of its operators and the props and
  fields of a field conversion are closed lists of the editor.
- The editor checks no rule of an adapter beyond its declarations (the
  required inputs, the allowed values): the live preview shows what the
  server reports (see [Errors](#errors)).

See [Known limitations](#known-limitations) for the details.

### Adapting the inputs

Adaptation is pure: an adapter keeps no state between calls, so one instance
can evaluate any number of prop sources.

- `AdaptedPropSource::evaluate()` evaluates each configured input and passes
  its value to `processInput()`, which checks it and returns the value that
  `adapt()` gets. `AdapterBase` validates the value against the input's
  `schema`, and turns a number into text for a plain text input. Override it
  for an input that accepts more than its schema: `compare` accepts a numeric
  text for its numbers (`numericInputValue()`), `format_date` a date in
  several forms.
- `adapt(array $inputs)` then gets the value of every declared input, keyed
  by input name: `NULL` for an input that is not configured or has no value
  (an empty optional field). It returns an `EvaluationResult`. Handle `NULL`
  for every input, also a required one: a required input that a field
  populates is empty when the field is. `isEmptyValue()` says what Canvas
  counts as empty.
- An input with a declared `default` gets `NULL` when it is not configured:
  `adapt()` uses the same default (`$inputs['ending'] ?? 'ellipsis'`). The
  editor shows the declared one and does not store it.
- Return `new EvaluationResult(NULL)` when there is nothing to output, for
  example for an empty text. An exception is an error, which the preview
  shows (see [Errors](#errors)).

### Errors

`AdaptedPropSource::parse()` calls `validateConfiguredInputs()` with the
literal input values and the names of the other configured inputs, so a
configuration is checked when a component tree is validated: when a content
template is saved or imported. `AdapterBase` validates the literal value of
every setting against the schema of its input there: declare the allowed
values (`enum`) and the range (`minimum`, `maximum`) in `inputs`, and a
literal outside them is rejected without more code. When another rule must
hold for every entity, not only for the one that is evaluated — a literal
that must be safe whatever the fields contain, an input that only a literal
may populate — override `validateConfiguredInputs()`, call the parent and
throw an `AdapterInputException`:

```php
public function validateConfiguredInputs(array $static_input_values, array $other_input_names): void {
  parent::validateConfiguredInputs($static_input_values, $other_input_names);
  if (\in_array('prefix', $other_input_names, TRUE)) {
    throw new AdapterInputException('The `prefix` input of the `build_url` adapter must be a literal value.', 'build_url', 'prefix');
  }
}
```

- The exception takes the message, the plugin ID of the adapter and the
  input that the problem is about. Leave out the input for a rule across
  inputs.
- Throw the same exception from `processInput()` and `adapt()`.
  `validateInputValue()` checks a value against a schema and throws it with
  a message that names the input. A plain `\LogicException` is reported for
  the input being processed, or for the adapter as a whole.
- Canvas adds where the transform is: each transform that holds the
  failing one prefixes the path with its own ID and the input that holds
  it (`fallback > value > build_url > prefix`). The preview endpoint
  returns that path, and the panel names the step, pill or branch that
  failed (see the preview endpoint in [Editor UI](#editor-ui)). A saved
  template that fails validation shows the message, which starts with the
  path of a nested transform. `getReason()`, `getPath()` and
  `getLocation()` read the exception in a test.
- Parsing is also part of rendering: keep the check cheap, and check again
  in `processInput()` or `adapt()` what must never be trusted.

### Cacheability and time

`adapt()` returns its output as an `EvaluationResult`. Canvas adds the
cacheability of every input that it evaluated (the cache tags of the entity
that a field is read from, for example). The adapter adds the cacheability
of what it reads itself, as a `CacheableMetadata` passed to the result:

- a config entity that it loads: `format_date` adds the date format;
- a cache context for what the output varies by: `format_date` adds
  `timezone`, `format_number` adds `languages:language_interface` for
  separators that follow the language of the page;
- a max-age for an output that depends on the current time: how long the
  output stays accurate.

Pass the `#attached` assets that the output needs as the attachments of the
result.

Take the current time from `TimeInterface` (the `datetime.time` service),
never from the system clock. The render cache and the Dynamic Page Cache
honor the max-age of the result. The Internal Page Cache, proxies and
browsers do not: only the transforms of the module
[Time-based transforms](#time-based-transforms) expire the pages that show
them, with `CurrentTimeTrait::timeBasedResult()` of that module, which is
internal. A page with a time-based result of another module's adapter stays
in the Internal Page Cache until a cache tag is invalidated (see
[Known limitations](#known-limitations)). The date formatter's
`formatTimeDiffSince()` and `formatTimeDiffUntil()` count from the request's
`REQUEST_TIME`: pass the current time to `formatDiff()` instead. The max-age
of its result is the length of the smallest unit of the phrase, not the
time until the phrase changes: see how `relative_date` computes that time.

### Dependencies

A content template that uses an adapter depends on the module that provides
it, at any depth of the transform, and on what its inputs read: the fields,
the config of their sources. Canvas computes both. When a literal input
value names config that the template then depends on (as `format_date`'s
date format ID does), override `calculateInputDependencies()` to report it.
`AdaptedPropSource::calculateDependencies()` merges the result into the
dependencies of the config entity that owns the component tree.

When a field, a module or config that some inputs depend on is removed,
`onInputDependencyRemoval()` says which inputs go with them, or that the
transform cannot do without them (see
[When a field, a module or a date format is removed](#when-a-field-a-module-or-a-date-format-is-removed)).
`AdapterBase` removes optional inputs. Override it when other inputs mean
nothing without one (`mapping` removes the case of an output). A literal
that names config (`calculateInputDependencies()`) is found by leaving each
literal out in turn. Uninstalling the module of the adapter removes the
transforms that use it: a prop is reset to its default value only when the
transform at its top goes.

### Translatable literals

An input whose literal visitors read as text — the `then` and `else` of a
condition, a `default`, the forms of a plural, a prefix such as a currency —
is declared `translatable`. Its literal is then translatable with the
content template (see [Translation](#translation)). Do not list an input that
is compared (`comparison`, the cases of `mapping`), that is a choice from a
list, a number or a boolean, or that is part of a URL (the `prefix` of
`build_url`): its value is the same in every language. When a literal can
hold nothing to translate in a way that the schema does not show (a
`combine` pattern of placeholders only), override `getTranslatableInputs()`.
Override `getInputLabel()` when the input name alone does not tell a
translator what the literal is for (a `mapping` output is named by its case).
The label is part of the context of the literal: when it changes, the
translations of that literal are removed on the next save (see
[When the transform changes](#when-the-transform-changes)).

### Testing an adapter

A kernel test that enables the module covers what Canvas does with the
adapter: `ExtraAdaptersTest` of Extra Transforms is an example.

- Evaluate it as a stored transform is evaluated:
  `PropSource::parse(['sourceType' => 'adapter:my_module_truncate', 'adapterInputs' => […]])->evaluate(NULL, is_required: FALSE)`.
- Check that a literal that is wrong for every entity is rejected by
  `PropSource::parse()`, with the `AdapterInputException` that names the
  input.
- Check that the declared defaults are the ones that `adapt()` uses, as
  `Phase1AdapterPluginsTest::testDeclaredDefaults()` does for Canvas and the
  test module.

Such a test uses classes of Canvas that are not part of the adapter API
(`PropSource`, `AdapterManager`): it can need a change in a minor version of
Canvas, while the adapter itself does not.

### Altering the adapters of other modules

`hook_canvas_adapter_manager_info_alter()` alters the definitions of all
adapters: a site or a module can relabel an adapter or an input, take an
adapter out of the condition row or the field menu, swap its class for one
that adapts the same inputs, or remove an adapter that no content template
uses. It must not change what a stored transform means: the ID, the input
names and their order, their schemas and defaults, `literalsOnlyDecorate`
and `editor`. `canvas.api.php`
documents it with an example. The test module `canvas_test_adapters_alter`
implements it, and `AdapterCatalogTest::testAlter()` covers it.

### Compatibility

A module that provides an adapter keeps two promises, as Canvas does for
its own:

- **What it stores.** The adapter ID, the input names and their order, the
  enum values, the forms of a literal that `adapt()` reads, and what an
  input means are stored in every content template that uses the adapter,
  and in its translations. A change of them ships with an update that
  rewrites the stored transforms: see
  [What is stored API](#what-is-stored-api), which applies to the adapters
  of every module.
- **What it builds on.** The module uses the adapter API only, which
  changes only as described in [The adapter API](#the-adapter-api). The
  labels, the descriptions and the declarations that only decide what the
  editor offers and shows can change in any release: `condition`,
  `fieldConversion` and `choiceOf`, and an input's `setting`,
  `candidateSchemas`, `appliesWhen` and `configEntityType`. Not `editor`
  and `literalsOnlyDecorate`: they decide how a stored transform is read
  and what it outputs.

### The adapter API

What an adapter of any module may use is the adapter API. Its classes are
marked `@api`. Everything else in Canvas is internal, also when it is public
PHP, and is marked `@internal` where it touches adapters: it can change in
any release. The adapters of the module Extra Transforms (see
[Calculate and Build URL](#calculate-and-build-url)) use this API only.
`ExtraAdaptersTest::testDeclarations()` fails when the code of that module
names another class of Canvas or calls a method that is internal below,
when another class of Canvas is marked `@api`, and when an adapter of
Canvas or a method below is not marked `@internal`.

| Part of the adapter API | What an adapter does with it |
|---|---|
| `#[Adapter]` (`Plugin\Adapter\Adapter`) | Declares the adapter: every argument of its constructor. |
| `AdapterInput` | Declares an input: every argument of its constructor, and `getLabel()`. |
| `AdapterCondition`, `ConditionOperator` (with `FIELD_KINDS`) | Declare a condition for the condition row. |
| `FieldConversion` (with its constants) | Declares a conversion for the field menu. |
| `AdapterInterface` | What Canvas calls. Implement it by extending `AdapterBase`: a method can be added to the interface with an implementation in the base class. |
| `AdapterBase` | Extended by every adapter. An adapter implements `adapt()` and overrides, where its declarations cannot say it, `processInput()`, `validateConfiguredInputs()` (calling the parent), `calculateInputDependencies()`, `getTranslatableInputs()`, `getInputLabel()` and `onInputDependencyRemoval()`. It calls `validateInputValue()`, `numericInputValue()` and `isEmptyValue()`. The other methods implement the declarations: do not override them. |
| `EvaluationResult` | What `adapt()` returns: a value, with its cacheability and attachments. |
| `AdapterInputException` | Thrown with the adapter's plugin ID and the input that a problem is about. `getReason()`, `getPath()` and `getLocation()` read it, in a test for example. |
| The plugin type | Discovery of `#[Adapter]` classes in `Plugin\Adapter` (not annotations), derivers, and `hook_canvas_adapter_manager_info_alter()`. |
| The stored form | See [What is stored API](#what-is-stored-api). |

Internal, also in the classes above:

- `AdapterManager`, `AdapterCatalog`, `AdaptedPropSource`, the suggester and
  the controllers: a module does not call them. Canvas discovers, offers,
  describes, evaluates and previews adapters.
- `DeferredInput`: a configured branch input holds an object that stands for
  its value (see [Only the selected branch is evaluated](#only-the-selected-branch-is-evaluated)).
  An adapter returns it as it is or not at all: it does not create it, read
  it or name its class.
- `DateInputTrait` and `EntityTypeManagerDependentAdapterTrait`: helpers of
  the adapters of Canvas. An adapter of another module parses its dates
  itself, and gets services with `ContainerFactoryPluginInterface`.
- `CurrentTimeTrait` of the Time-Based Transforms module (see
  [Time-based transforms](#time-based-transforms)).
- In the classes of the adapter API: `AdapterBase::numberAsText()` (done by
  `processInput()`), `AdapterBase::validateConformanceToJsonSchemaType()`
  (call `validateInputValue()`, which names the input),
  `AdapterBase::getOutputSchema()`, `AdapterInput::getEnumLabels()` and
  `AdapterInput::getCandidateSchemas()` (for the catalog and the
  suggestions), `AdapterInputException::prefixPath()` (Canvas prefixes the
  path of a nested transform) and `AdapterInputException::find()`.
- The adapters of Canvas and of its submodules are plugins: their classes
  are final and internal, as for any Drupal plugin. Their IDs, input names
  and enum values are stored API.

The adapter API follows the backwards compatibility policy of Drupal core
for `@api` code:

- A class, method or argument of the adapter API is not removed or renamed
  within a major version of Canvas. It is deprecated first, with
  `@deprecated` and a deprecation error, and removed in the next major
  version.
- The arguments of `#[Adapter]`, `AdapterInput`, `AdapterCondition`,
  `ConditionOperator` and `FieldConversion` are passed by name: their names
  are API, their order is not. A minor version can add an optional
  argument at any position.
- A minor version can add a method to `AdapterInterface`, with its
  implementation in `AdapterBase`. An adapter that implements the interface
  without extending `AdapterBase` breaks then.
- A minor version can add a method to `AdapterBase`, as Drupal core adds
  methods to its base classes. An adapter with a method of the same name
  renames it.
- What a stored transform means is stored API, which a change keeps with
  an update (see [What is stored API](#what-is-stored-api)).

## What is stored API

A content template stores its transforms in config, and its translations
store their literals by input path. What a stored transform means is
therefore API from the first release that includes transforms on, for
Canvas and for every module that provides an adapter:

- **The shape of a stored transform**: `{"sourceType": "adapter:<ID>",
  "adapterInputs": {"<input name>": <prop source>}}`, at any depth.
- **The adapter ID** and **the input names**, also of the numbered inputs
  (`text_N`, `case_N`, `output_N`): they are the keys of the stored source
  and of the paths of its translations.
- **The enum values** of a setting (`greater_than`, `before`), and the forms
  of a literal that an adapter reads: the placeholders `{N}` of a Compose
  text pattern, the plural forms joined by U+0003, a date format by its ID.
- **What an input means**: its schema, whether it is required (also
  `requiredWhenOutputRequired`), whether its empty value leaves the output
  empty (`toleratesEmpty`), whether it is a branch or mirrors the output,
  whether its literal holds plural forms, and its default. A stored source
  that leaves out an optional input gets its default.
- **What the adapter outputs**: its `output` schema, and
  `literalsOnlyDecorate`. Turned off for Compose text, it would make
  `From $` and an empty price output `From $` instead of nothing, in every
  stored transform.
- **The order of the inputs that are required or mirror the output.** It
  is not stored, but it decides the primary input, the field that the badge
  names and [the chain link rule](#the-chain-link-rule): another order reads
  a stored tree as other steps. So does the `editor` of the adapter: with
  `pattern` its text inputs hold the previous step, with `pairs` its cases
  and outputs never do.

What the editor reads besides the stored value is not stored API: the
labels, the catalog, the description of the badge, the suggestions. They
are sent by the version of Canvas that renders the editor. The declarations
in the catalog that are listed above stay stored API: the catalog only
carries them to the editor.

A change of stored API after a release comes with an update, so that
stored transforms keep their meaning:

- A change that every stored source keeps its meaning under needs none:
  a new adapter, a new optional input whose default does what a source
  without it did, a new enum value, a new label.
- A rename (an adapter ID, an input, an enum value) or a removal ships with
  a `hook_post_update_NAME()` that rewrites the stored sources of every
  content template with `ConfigEntityUpdater`, at any depth, and the input
  paths of their config translations in each language. Until it has run,
  the old form keeps evaluating: the adapter accepts both, or a deprecated
  adapter keeps the old ID.
- A new required input, a changed default or a changed meaning of a value
  ships with an update that writes the old meaning into the stored sources
  (the old default as a literal, for example).
- A change of the order of the required or mirroring inputs, or of the
  `editor`, is a change of the chain link rule for that adapter: its
  update rewrites the stored sources so that they read as the same steps,
  and
  `tests/fixtures/prop-adapters/chain-link.json` gets a case for it.

A module that provides an adapter follows the same policy for its own
adapters, with its own updates.

## Known limitations

- When a field, a module or a date format is removed:
  - A branch that the transform cannot do without gets the default value of
    the prop, which is the example value of the component: visitors can see
    it. Without such a value (an optional prop without examples), the
    transform goes as a whole.
  - A Fallback whose `value` goes, goes as a whole, rather than becoming
    its `default`: that would move the literal to another key, and lose its
    translations.
  - A pill of a Compose text pattern whose field is deleted removes the
    whole transform: the pattern references the pill, and a pattern
    rewritten without it would no longer match its translations.
  - A Date conversion whose date format is deleted goes as a whole: the
    format is required, and no other format is picked for it.

- Pages with time-based results:
  - A max-age of 0 in Canvas output does not stop the Internal Page Cache,
    as anywhere else in Drupal: the Time-Based Transforms module only
    shortens a positive lifetime.
    (An `Expires` that is not in the future makes the Internal Page Cache
    store a page permanently.)
  - Only the transforms of the Time-Based Transforms module expire a page.
    A component, block or field whose own max-age is finite (a Views block
    with time-based caching, for example) leaves the page in the Internal
    Page Cache until a cache tag is invalidated, as anywhere else in Drupal
    (core issue 2352009). So does an adapter of another module that returns
    a max-age: `timeBasedResult()`, which records the time when a result goes
    stale, is in the internal `CurrentTimeTrait` of the Time-Based
    Transforms module, not in [the adapter API](#the-adapter-api).
  - Each time-based transform of a prop carries its own internal header: a
    prop with nested ones carries several. The subscriber takes the
    earliest.
  - The Internal Page Cache sends a stored page with the `Cache-Control`
    max-age computed when it was stored. A proxy that receives it later can
    keep it until up to that max-age after the result went stale: at most
    the site's "Browser and proxy cache maximum age".
  - The `Expires` in the future replaces the past one that Drupal core
    sends to keep HTTP/1.0 caches, which ignore `Vary`, from storing a
    page. Such a cache can store an anonymous page until it expires.
  - The JSON responses of Drupal Canvas Headless get no expiry. Its
    controllers (`CanvasEntityController`, `CanvasContentController`) copy
    only the cacheability of the rendered output into a
    `CacheableJsonResponse`, which has no attachments processor, so
    `X-Canvas-Output-Expires` is dropped. The resolved props of an external
    component, which the headless application renders, pass on their
    cacheability only as well (`JsComponent`). An anonymous response that
    shows "Posted 3 hours ago" is sent with the site's maximum age, and a
    proxy, a CDN or the application's own cache can keep it that long.
- Without the Time-Based Transforms module, a timestamp field (a created
  date) in a condition is a number: the condition row offers the number
  operators for it, where Compare numbers is offered, and no date operators.
- What the editor reads from the declarations of the adapters (see
  [What the editor reads](#what-the-editor-reads)) has these limits:
  - The editor still names the inputs that its editors and the condition
    row need: `then` and `else` of a condition, `pattern` and `text_1` … of
    the `pattern` editor, `case_1`, `output_1` … and `default` of the
    `pairs` editor. The attribute rejects an adapter that declares these
    editors or a condition with other names. It does not check that the
    numbered inputs have no gap: the editors use the ones up to the first
    missing number.
  - One rule names four operator keys of Canvas: a checkbox that replaces
    another field of "is set" or "is not set" makes them "is on" or "is
    off". A condition of another module that declares other keys does not
    get it.
  - The kinds of fields (`text`, `number`, `boolean`, `date`, `link`,
    `list`, `image`, `other`) and the props and fields a conversion can
    apply to (`forProp`, `fields`) are closed lists: how the editor tells
    them apart is code of the editor. A conversion for another kind of prop
    needs a change of Canvas.
  - An operator that several conditions declare has the label of the
    lightest one; the others are not checked against it.
  - A declared default is shown as the selected value only for an input
    with allowed values. A declared description is not shown for the field
    and the operator of a condition row.
  - The choices of a config entity type list the entities that are not
    locked: a locked date format (`html_date`) is typed as Custom….
  - The catalog lists every installed adapter in every suggestions response
    and every component instance form of a content template, also the ones
    that no prop of the component is offered: about 10 KB of JSON.
  - A label that is not declared (the numbered inputs, a value of a list
    without `enumLabels`) is the name in words, in English.
- A Compose text built in the editor cannot leave out the text next to an
  empty field: `{1} · {2}` with an empty second field ends with ` · `. Give
  such a field a value with a Fallback step first, keep it out of the
  text, or put the field with its text into a transform pill, which is
  empty when the field is (see [Editor UI](#editor-ui)). Only a source
  without a pattern skips an empty part with its separator, and the editor
  does not write that form: applying such a source in the panel converts it
  to a pattern.
- A Compose text holds at most 10 different fields and transforms.
- Field tokens in a text prop have these limits:
  - Each text run between two tokens is an input of one line. A long run
    does not wrap: it scrolls within its line in a narrow Settings panel.
  - "Add field", which inserts the tokens, is at the end of the label row
    of the prop, not inside its input. It takes the caret that the input
    had last. Which mode its menu opens in is decided from the text: to
    insert a field into a text that holds its example value, change the
    text first.
  - The menu that inserts at the cursor cannot link the whole prop. To
    replace the text with a field, empty or select the whole plain text
    first; a text with field tokens is turned back into plain text by
    removing its tokens.
  - Backspace at the edge of a token does not remove it: its button does.
  - A transform token, and a field token that leaves the text incomplete,
    open the transform panel from the plain input.
  - A stored Compose text without a field (the pattern `{1}` with a literal
    `text_1`, as the panel stores a text without pills) opens as a text
    without tokens. Applied after an edit, it is stored as the plain text of
    the prop.
  - The pill of a text of one pill that was edited and not applied (a
    Compose text whose text was deleted) opens the panel with the text as
    it is edited, as a Compose text step: only the stored text of one pill
    opens the panel as the badge does.
  - A text of one field pill is previewed as the Compose text of that
    field, while it is stored as the field linked as it is.
  - What is edited and not applied is lost when another component is
    selected, or when the stored value changes (an undo).
- A transform pill of a Compose text has these limits:
  - It is one transform, one level deep: not a list of steps, and without a
    transform in its own inputs. "Posted 3 days ago · Apply by December 21"
    with an optional deadline needs the text ` · Apply by ` to go with the
    date, and Date conversion has no input for such text. The date with its
    text is then built as steps of the list, and the other date as the
    pill (see [Editor UI](#editor-ui)): three steps for one line.
  - A Compose text that is the first step of the list holds none: by
    [the chain link rule](#the-chain-link-rule) the first transform of a
    step is its previous step. Add the first transform as a step before.
  - The transforms offered are the ones of the text prop. `calculate` is
    not among them, so "Save $70" still cannot be composed.
  - The panel shows the box of every transform pill of a step at once. A
    text with three pills is a long panel.
  - The linked-field badge names the first field of the last step and the
    transforms on the way to it (`Employment type` with `Compose text`),
    not the transforms of the pills.
- For a required prop, `text_1` of a Compose text is evaluated as a required
  input. A source written outside the editor whose `text_1` is an optional
  field does not evaluate for an entity that has that field empty, even if
  another part makes the value non-empty: the form of the component does
  not load while such an entity is previewed. The editor never writes this:
  it stores a part that is never empty as `text_1`. To correct such a
  source, preview an entity that has a value for the field and apply the
  transform in the panel.
- The badge reads the description that the server renders with the form.
  Between an Apply and the form that the server renders anew, the badge
  still names what was stored before, as the tooltip does.
- The badge names a list field by the label that the server gives the
  source: a Mapping of `Distinction (key)` shows `Distinction`, the label of
  the field. The menu says `Distinction (key)`.
- The transform panel asks before Escape, Cancel and its close button
  discard a changed draft, not before anything else closes it: a field
  picked in its field row that is linked as it is, the panel of another
  prop, another component that is selected.
- The panel says what a value means in English, by the words of the prop
  name: Shown or Hidden for `visible`, `show`, `display`, `hidden` and the
  like, else On or Off. A prop whose true value means something else
  (`reversed`) still reads On or Off. Only the inputs that mirror the prop
  have the labels of its allowed values: the badge, and a Mapping output
  of a list prop, show the values.
- The title of the panel names the first field and the labels of the later
  steps. It does not say what a later step does ("Updated, Date conversion,
  Fallback"), nor the number of days of "is within the next … days".
- The field row lists the fields that the first step can read without a
  hint of what picking them does: they change the field of the step. A
  field that the first step cannot read replaces the steps (a conversion)
  or links the field as it is: the operator and the branches are then not
  kept.
- A new condition gets the operator for the kind of its field only while
  it has the operator that it starts with and no field. A condition whose
  field is replaced keeps its operator, also when the new field is a date.
- The messages of the server that the preview row shows (an
  `AdapterInputException`) name adapters and inputs by their machine names
  (`The pattern input of the combine adapter …`).
- The component tests of the editor do not render the form that the server
  sends: `PropAdapterForm.tsx` stands in for it, and renders a prop anew
  when its stored source changes. A change of how the server renders the
  form anew (all props, or none) is only covered by the Playwright tests.
- While a transform panel is open, undo and redo are disabled in the whole
  editor, also for a change to another component: Apply or Cancel first.
  The panel does not close on a click outside it, so it can stay open while
  the author edits elsewhere.
- The Undo and Redo buttons of the editor still apply while the input with
  field tokens of a text prop holds an edit that is not applied: the edit
  is lost when the stored value changes (see above).
- The field-first menu has these limits:
  - It knows the conversions that the transforms declare: six in Canvas
    (see [Editor UI](#editor-ui)). Every other
    transform is picked under "Use a transform" first, and its field in the
    panel. A field is listed with one conversion: an optional list field on
    a boolean prop is offered with Equals, and Is set on it is built under
    "Use a transform".
  - A conversion that is applied at once is not previewed first: the
    server validates it when the layout is updated. Each one gives a valid
    value by its construction (a boolean, or a text of a field that the
    prop accepts), and a rejected one opens the panel.
  - A date conversion starts with the format `medium`, which has a time of
    day. A date field that stores a date only would show `00:00`, and the
    suggestions describe it as a date with a time (`format: date-time`), as
    every date field. So the panel opens for a date text, with the preview,
    for the author to pick the format; only a timestamp, which always has a
    time of day, is applied at once (`conversionOpensPanel()`). Another
    format is picked in the panel, which the badge or the pill opens.
  - Fields are told apart by their labels. Two candidates with the same
    label (a created date as a date and as a number) are listed once.
  - "More fields" is decided by the label: a field whose label is a path.
    A field of the bundle that fits only by one of its parts
    (`Image → Alternative text`) is listed there too.
  - The search filters the labels of the fields, not the names of the
    conversions or the transforms.
  - Opened from the badge, the menu is placed at "Add field" of the prop
    and can cover the badge.
  - Picking another field in the menu of "Add field" applies the
    conversion of that field anew: an operator, a value, `then` and `else`
    that were set are not kept. Change the field in the field row of the
    panel to keep them.
- The condition row has these limits:
  - The badge names the operator of the transform that reads the field
    only. A later step that tests the previous step is named by the label
    of its transform (`Fallback, Equals`).
  - "does not start with" and "does not end with" are not offered for a new
    condition. A stored one opens with its operator.
  - The number of days of "is within the next … days" is a row of its own
    under the field, not part of the first line.
  - "is set" on a checkbox tests whether it has a value, which an unchecked
    checkbox has. It is only what a checkbox is tested for when the author
    picks it from the operator list.
  - Changing the operator to one of another transform starts the value to
    compare with anew when the other transform cannot take it: a text that
    is no number for Compare numbers, a field that the other transform does
    not offer for it.
  - A stored condition that no operator describes (a `negate` bound to a
    field, an unknown `position`, a typed value in place of the field) is
    shown with the inputs of its transform, as before, and is written back
    as it was stored.
- `format_number`, `plural` and `calculate` have a typed primary input (a
  number) and no input that mirrors the prop. As a later step of a chain
  that input receives the previous step's output, which has the type of the
  prop, and the preview reports an error unless that output is a number.
  Use them as the first step, or as a transform pill of a Compose text.
  `compare` and `date_condition` have a typed
  primary input too, but they hold the previous step in `then` or `else`
  (see [Editor UI](#editor-ui)). A source stored outside the editor can
  still have a transform in their primary input. `compare` then reports an
  error unless its output is a number. `date_condition` reports no error: a
  text that is not a date selects `else` for every entity, a text that PHP
  reads as a date (`January 1, 2000`, `tomorrow`) is compared as that date,
  and an integer is read as a UNIX timestamp.
- Combining conditions with the previous step in `then` or `else` has these
  limits:
  - The value for "no" (AND) or "yes" (OR) is typed again in every step.
  - The steps read from top to bottom, while the last step is the outer
    condition: it is tested first.
  - The linked-field badge names the first field of the last step and the
    transforms on the way to it (`Breaking news` with `Equals`). It does not
    name the earlier steps when the previous step is in a branch, nor a
    transform in a branch.
- A transform in a branch of a step has these limits:
  - It is one transform, one level deep: not a list of steps, and without a
    transform in its own inputs. Deeper trees can be stored, and the panel
    shows what is nested deeper read-only.
  - The first step of the list holds none (unless an earlier input keeps a
    stored transform as it is stored), and a branch before the input with
    the previous step holds none: by
    [the chain link rule](#the-chain-link-rule) the first transform of a
    step is its previous step. A stored transform in `then` is read as the
    previous step before one in `else`. Such a tree is built the other way
    round.
  - The output of the previous step can go into one input of a step. "If
    the tone of the type is neutral then … else the tone of the type" needs
    it twice, and is built with the rule for the tone repeated in a branch.
  - The outputs of a Mapping hold no transform that the panel edits. A
    Compose text has no branch: it holds transforms as pills (see above).
- Only the branch that a transform selects is evaluated. A field or a
  transform in a branch is therefore only checked for the entities that
  take that branch: the live preview does not report a value there that the
  prop rejects, or an access error, while the preview entity takes another
  branch.
- Where a preview error is:
  - The preview row names the step, pill or transform in a branch that
    failed, in its text. It does not mark that step, pill or input in the
    panel.
  - An error of the targeted prop has an empty path: a literal that the
    transform can output (a `then`, an output of a Mapping, a `default`)
    and that the prop rejects is reported by its message only, not by its
    branch or row.
  - A transform that the panel does not edit (a tree deeper than the panel
    shows, written outside the editor) is named by the nearest step, pill
    or branch.
  - The preview response says for how long its value stays accurate
    (`maxAge`), but the panel does not show it.
- `format_number`, `plural` and `build_url` do not tolerate an empty primary
  input. For a required prop they need a required field, or a step after
  them that handles an empty value: Format number on an optional number,
  then Fallback. As a transform pill of a Compose text, `format_number` and
  `plural` offer every number field: an empty pill leaves nothing in the
  text. A `fallback` step by itself does not offer number fields for a text
  prop.
- The panel lets the same character be picked for both separators of Format
  number, as the adapter does when both are stored: `68,000,00`.
- `calculate` (Extra Transforms) is offered for props whose shape is
  exactly `type: number`. It is not offered for integer props, for number
  props with a `minimum` or `maximum`, or for text props: "Save $70" needs a
  calculated number inside composed text, and `calculate` is offered for a
  text prop neither as a step nor as a transform pill of a Compose text.
- `build_url` (Extra Transforms) is offered for props whose shape is
  exactly `type: string, format: uri-reference`. It is not offered for
  `format: uri` props, which reject a path, or for props that restrict the
  allowed schemes.
- The test that keeps the Extra Transforms module on the adapter API
  (`ExtraAdaptersTest::testDeclarations()`) reads the names of classes and
  methods in its code. It does not see a service of Canvas that the code
  would get from the container by its ID, and it tells methods apart by
  their name only. It finds what is marked `@api` by the text of the
  doc comments: a class-level `@api` is a line that is not indented, in the
  `src` of Canvas and of its submodules.
- `hook_canvas_adapter_manager_info_alter()` can change anything in the
  definitions. The attribute checks the declarations before the alter, and
  nothing checks them after it: neither that they still agree with each
  other, nor that the alter kept what is stored API (the ID, the input
  names, their schemas). A removed adapter or input makes the transforms
  that use it fail to parse. `canvas.api.php` says what an alter may change.
- `plural` picks the form by the plural formula of the language of the
  page, as Drupal core does for interface texts:
  - A text that is not translated into that language has the forms of the
    language of the template. Where the page's language has more forms, the
    second form stands in for the others ("5 reviews" on a Polish page); the
    formula of the page's language picks among the forms of another
    language.
  - The first form is used for exactly 1 in every language, as by core,
    also in a language whose formula gives 1 another form.
  - The Locale module stores the formulas. Without it, or for a language
    whose formula was not imported, the second form is used for every count
    but 1.
  - The editor shows the forms of the site's default language. Config
    translation shows the forms of each translation language, with core's
    labels ("2. plural form"), which do not say which counts a form is for.
  - TMGMT gets the forms as one text, joined by the character U+0003, as it
    gets Drupal core's plural labels.
- The separators of `format_number` follow the language of the page only
  with the PHP intl extension: without it they are a period and a comma in
  every language. Only the characters follow the language: digits are
  grouped by three from 1,000 on also in a language that groups them
  otherwise (Spanish leaves 1234 ungrouped, Hindi groups by two). The
  separators are not translatable: a separator that the template sets is
  the same in every language.
- The panel lists the values of a list field or a checkbox only for a field
  that a step compares itself. A later step whose primary input holds the
  previous step compares that output with typed text in Equals and Mapping,
  and a mistyped text selects `else` or `default` without an error. The
  options are the ones of the moment the form was loaded, with their labels
  in the language of the editor.
- A checkbox field without a stored value matches neither Yes (`true`) nor
  No (`false`): Equals selects `else`, and a Mapping its `default`. A field
  has no value for an entity that was last saved before the field was added
  to its bundle, and when it was set to no value by code. Saving the entity
  in its form stores the unchecked state. In the condition row, "is off"
  is Equals with `false`, so it does not match either. To treat "no value"
  as unchecked, test for Yes: "does not equal" Yes (Equals with Yes and
  `negate`) selects `then` for every entity whose checkbox is not checked,
  and a Mapping with the case Yes gives every other entity its `default`. The same holds for a list field
  without a selected option: it matches none of its options.
- After Apply, the linked-field badge reads the same for the key and for
  the label of a list field (`Equals: Availability`). A list field of a
  referenced entity, and a multi-value list field, are offered by label
  only. A condition on the label (`Sold out`) breaks when the label is
  edited or translated: compare the key.
- Decimal fields are only offered where a transform reads text. They are
  not offered for number props (the shape matcher does not match them, see
  [shape-matching](shape-matching.md)), nor for the number inputs of
  `compare`, `format_number` and `calculate`, although those inputs accept
  numeric text. A price stored as a decimal can be composed into text, but
  not compared or formatted. A decimal field of a referenced entity is not
  offered.
- The creation date of a referenced entity is offered one level deep, for
  every content entity type but files. `format_date` does not offer it for a
  required prop unless the reference field is required. Displaying only the
  year needs a date format with the pattern `Y`, which becomes a config
  dependency of the template.
- A value read from a referenced entity (the author's name, picture or
  account creation date) is offered whether or not visitors may view that
  entity. A visitor who may not gets no value for the prop, and a component
  whose required prop has no value is not rendered. On a site installed with
  the Standard profile this is every anonymous visitor, until the anonymous
  role gets the "View user information" permission. Neither `fallback` nor
  the `else` of a condition applies to such a value that the transform
  tests, and the live preview shows the value the editor may view. A value
  in a branch that the transform does not select is not read. See
  [Which fields an input offers](#which-fields-an-input-offers).
- The inputs of a transform offer fewer fields than the prop itself: a
  number prop can be linked directly to the width of an image, but
  `fallback` does not offer that width for the same prop. Text inputs still
  list the alternative text and the title of the author's picture.
- Which fields count as viewable by an anonymous visitor is decided when
  the suggestions are requested. A permission granted to the anonymous role
  later does not change a template. A site whose anonymous visitors may view
  email addresses of accounts gets those addresses offered.
- `contains` offers URLs but not dates.
- A translation is kept while its literal keeps its context (see
  [When the transform changes](#when-the-transform-changes)). Editing the
  text of a literal, a comparison or a setting (the operator of a Compare)
  keeps the translations of the transform, even when the edit reverses what
  a branch means (an Equals that now compares with `No`): check the
  translations after such an edit. Changing the field that a transform
  reads, the transform itself (an Equals that becomes a Contains) or the
  case of a Mapping row removes them.
- Moving a step of a chain removes the translations of the literals in the
  steps that move, even when a step is unchanged: their context includes
  the transforms on the way to them.
- The labels of the inputs in the translation form are their declared
  labels, translated. The numbered inputs of Compose text declare none: they
  are named in words, in English (`Text 1`). A Mapping output is named by
  its case.
- The editor UI itself is in English only: the transform panel, the
  prop-link menu and the words of the condition row ("If", "Value",
  "Condition") have no interface translation (`ui/src` has no `Drupal.t()`
  call). The labels of the adapters, of their inputs, of the values of a
  list and of the operators come from the server through `t()`.
- A literal is translated as a whole: a Compose text pattern in one piece,
  a Mapping output per case. A translated pattern can reorder its
  placeholders, but not leave one out: a field that a language does not
  show needs a transform of its own.
- Write-time validation of an adapted prop source in a content template
  covers its structure and the literal values of its settings only. A content
  template has no host entity when it is validated, so evaluating the props
  of a component instance stops at the first entity field prop source. Any
  other input whose value the adapter rejects (for example a field whose
  value does not match the input's schema, or a literal text where a number
  is read) is detected when rendering or previewing, not when saving.
- The suggestions describe the input slots of every offered adapter again
  for every prop: the name, the flags and the schema of each slot, and what
  it refers to. An input that mirrors the prop repeats the schema of the
  prop. This is about 5 KB of JSON for a prop. Measured through the
  suggestions endpoint, on an article bundle with 7 configurable fields:

  | Component | JSON | Compressed (gzip) |
  |---|---|---|
  | `js.hero`, 5 props | 42 KB | 3.1 KB |
  | `sdc.sdc_test_all_props.all-props`, 54 props | 290 KB | 10.9 KB |

  A component instance form of a content template carries the same
  structure once. Before each candidate, each list of candidates and each
  literal template was sent once, and before input slots that repeat were
  described once, these responses were 312 KB (9.0 KB compressed) and 2.6 MB
  (68.6 KB compressed), and a form repeated the suggestions of a prop in
  the HTML of each of its labels. What does not depend on a prop (labels,
  defaults, operators, conversions) is sent once, in the catalog, which
  these figures predate (about 10 KB more). The input slots stay per prop:
  sending them once too would have the editor bind the inputs that mirror
  the prop to the shape of a prop itself, and decide itself whether an
  adapter is offered for a prop.
- The live preview validates the value for the selected preview entity, and
  the literals the transform can output unchanged. A value computed for
  another entity is not covered: for example a field in a conditional's
  `else` whose value is not a valid value of the prop, when the preview
  entity evaluates to `then`. Such a value is only detected when that entity
  is rendered.
- An adapter with numbered inputs declares each of them with its own
  `AdapterInput`: `mapping` declares 42 inputs. Nothing declares that they
  repeat: the suggestions find it from their names and declarations (see
  [The suggestions response](#the-suggestions-response)), and the editor
  finds them by the declared `editor` and their names.
- A Mapping holds at most 20 cases. A second Mapping step does not add
  cases: it maps the output of the first one. In the editor an output is a
  literal: an output from a field can be stored, but not configured in the
  panel.
- The pre-existing single-purpose adapters are offered as transforms too, with
  the inputs the shape matcher finds for them. `unix_to_date` lists every
  integer field, not only timestamps (created and changed dates are offered
  directly as fields for date props instead). `image_apply_style` has no way
  to select the image style in the panel.
- In the Compose text editor, the arrow keys move between the text runs
  around a pill only when the text of the run follows the direction of the
  UI. A run that contains text of the other direction (for example Hebrew or
  Arabic text in a left-to-right UI) keeps the native caret movement; use Tab
  to move across the pill.
- `AdapterStepsEditor` is one large component. Its step card, input row and
  condition row are render functions inside it that read its state, so they
  cannot be tested or memoized apart, and every edit renders all steps
  again. They were left in place when the files were split, which only moved
  code.
