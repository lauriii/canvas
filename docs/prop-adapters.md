# Component prop adapters

Adapters are Canvas' no-code transformation layer between structured data and
component props. An adapter accepts one or more named inputs — each of which is
itself a prop source (a static value, an entity field expression, or another
adapter) — and produces a single output value assigned to a component prop.
Evaluation happens server-side through the regular prop source evaluation path
(`PropSource::parse()->evaluate()`), and the result carries the merged
cacheability metadata of every input.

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
| Date conversion | `format_date` | `date` (datetime string or UNIX timestamp), `format` (string) | text: the formatted date |
| Fallback | `fallback` | `value`, `default` (mirror the prop shape) | the value, or the default when the value is empty |
| Equals | `equals` | `value`, `comparison` (any), `then`, `else` (mirror the prop shape), `negate` (boolean) | `then` when the value equals the comparison, `else` otherwise |
| Contains | `contains` | `text`, `needle` (strings), `position` (`contains`/`starts_with`/`ends_with`), `negate` (boolean), `then`, `else` (mirror the prop shape) | `then` when the text matches, `else` otherwise |
| Mapping | `mapping` | `value` (any), `cases` (JSON object as string), `default` (mirrors the prop shape) | the configured output for the matched case, or the default |
| Compose text | `combine` | `text_1` … `text_10` (strings, only `text_1` is required), `separator` (string, defaults to a space) | text: the non-empty inputs joined by the separator |

Notes:

- `format_date`'s `format` input is either the ID of a date format config
  entity (`short`, `medium`, `long`, or a custom one — localizable site
  configuration) or the special value `relative`, which renders phrases such
  as "2 days ago" or "in 3 hours" with time-bounded cacheability. Integer
  timestamps (e.g. a node's created/changed fields) are accepted as-is, which
  keeps their time of day: the suggester offers them as `date`-input
  candidates, so the editor treats them like any other date field. (The
  pre-existing `unix_to_date` adapter outputs a date-only string. It is only
  used where a `format: date` string is needed.)
- `relative` counts a date-only value (`2024-05-06`) in days from the
  current day: `today`, `tomorrow`, `yesterday`, `in 3 days`, `2 weeks ago`.
  A value with a time of day is counted from the current time. A timestamp
  converted by `unix_to_date` is a date in UTC, so near midnight its day can
  differ from the visitor's: bind the timestamp to `format_date` directly.
- `format_date` displays absolute dates in the current time zone, so that
  output varies by the `timezone` cache context. Date-only values
  (`2024-05-06`, e.g. a date field without a time) are the exception: they
  are never converted to another time zone, so they cannot shift by a day.
- A date format named by a literal `format` input is a config dependency of
  the content template (`core.date_format.<id>`): the template cannot be
  deployed without it, and deleting the date format resets the props using it
  to their default value. A date format that does not exist adapts to nothing
  and creates no dependency.
- `equals` compares the way an author expects, because the compared value
  typically comes from a typed field while the comparison is entered as text:
  - a number equals a numeric text with the same value (integer `0` equals
    `"0"`)
  - a boolean equals `"true"` or `"1"` when true and `"false"`, `"0"` or an
    empty text when false, ignoring case; it equals no other text
  - two texts are equal only when identical (`"00123"` does not equal
    `"123"`)
- `combine` skips empty inputs together with their separator, so combining a
  first name with an empty last name does not leave a dangling separator.
  Literal text runs mixed with the inputs cover prefix/suffix wrapping, so
  there is no separate prefix/suffix adapter.
- Literal text in `combine` only decorates the fields it surrounds: when
  every part that is a field or the previous step is empty, the composed
  value is empty too. `From $` + an empty price is nothing, not `From $`, and
  a following `fallback` step can supply a replacement (`Free`). Adapters opt
  into this with `literalsOnlyDecorate` on the `Adapter` attribute.
  `AdaptedPropSource::evaluate()` applies it. Text without any field part is
  static content.
- `mapping`'s case/output table is stored as a JSON object inside a single
  static string input; the editor UI presents it as case/output rows. A boolean
  value matches the case `1` or `true` when true, `0` or `false` when false.
- A plain text input (`type: string` without a format: the `combine` parts,
  `contains`' `text` and `needle`) also accepts numbers and displays them as
  text. The suggester offers integer and number fields for these inputs, so a
  price or a count can be composed into text (`From $` + price).

## Parametric adapters

`fallback`, `equals`, `contains`, and `mapping` output "whatever the target
prop needs". Instead of a declared `output` schema, their `Adapter` attribute
declares `outputMirrorsInputs` — the names of the inputs whose shape mirrors
the output. Such adapters match any target prop shape
(`AdapterBase::matchesOutputSchema()` returns TRUE), and the prop-source
suggestion API binds the mirroring input slots to the targeted prop's shape.

An input declared with an empty schema (`[]`) accepts any value; no JSON
Schema validation is applied to it, and its suggested field candidates are the
union of fields matching the primitive shapes (string, integer, number,
boolean) and the shapes of the fields an author checks or compares most: URLs
(link fields, and image fields by their URL) and dates. This is what makes
"show this notice when the livestream link is set" possible.

## Type awareness

Suggestions are type-aware in three ways:

- An adapter is only offered when its primary input — the first required
  input, which carries the data being transformed — has at least one matching
  field on the bundle. Date conversion is not offered when the bundle has no
  date fields.
- Every required input must be bindable, by a field candidate or a literal
  value, or the adapter is not offered.
- When the targeted prop is required, the transform must not produce an empty
  value: inputs listed in the adapter's `requiredInputsWhenOutputRequired`
  (Equals/Contains: `else`; Mapping: `default`) become required, and required
  inputs not listed in `emptyToleratingInputs` offer only required fields as
  candidates — the same rule direct field matches follow. Inputs whose
  emptiness is the adapter's business (Fallback's `value`, a conditional's
  compared `value`) keep offering optional fields.

Independently of the editor, `AdaptedPropSource::parse()` validates the
structure of an adapted prop source: the adapter must exist, `adapterInputs`
must be a mapping, every input name must be one the adapter declares, every
required input must be configured, and every input must itself be a parsable
prop source (nested adapters are checked recursively). A malformed source is
rejected at write time:

- validating a component tree (e.g. saving or importing a content template)
  reports a validation error on the prop, wherever the prop is listed;
- a layout update whose model contains one gets a `422` response;
- the preview endpoint returns it as a `422` error.

A malformed stored tree that bypassed validation fails loudly when rendered,
instead of silently emptying a required prop.

## Editor UI

In the content template editor, the prop picker (the link icon next to a prop
label) lists adapter suggestions in a "Transform" submenu after all direct
field matches. The bridging adapters' field candidates (an optional field
needing a fallback, a date field needing a format) are listed inline with the
direct matches, deduplicated; picking one opens the panel to collect only the
adapter's remaining inputs. Selecting a transform opens the transform
configuration panel:

- Each transform is a step; steps chain linearly (step N's primary input is
  step N-1's output). Composition is deliberately a linear list, not a
  free-form graph.
- Each input slot binds to a field (shape-matched candidates), a literal
  value, or the previous step. A slot that accepts a literal opens on the
  literal editor when it has no field candidates, when it is a boolean, and
  for Mapping's `cases`; every other slot opens on the field picker. Date
  conversion's `format` also opens on the literal editor (the list of date
  formats), although any text field matches its shape.
- A transform is only offered when it can be completed in the panel: every
  required slot needs field candidates or a literal editor, and Mapping needs
  a prop whose values can be typed as text (not an object or array shape). An
  optional slot that nothing can populate is not shown.
- In a Compose text step that follows another step, the previous step's
  output is a movable pill among the text runs and field pills — remove and
  re-insert it to decide where the value lands (e.g. `Authored by: [Name] on
  [previous]`). Stored trees keep the position: the chain link is whichever
  text input holds the nested adapter source.
- A Compose text step for a required prop needs at least one field part
  that is never empty — a required field, or the previous step's output —
  before it can be applied. Optional fields are offered as pills, but a value
  made of optional fields only is empty for an entity that has none of them,
  whatever literal text surrounds them. Text without any field part is fine.
  This does not apply when another step follows (e.g. a Fallback), which
  handles the empty value.
- After applying, the prop's linked-field badge names the transform(s) and
  the linked field, e.g. `Fallback: Alternative text`; its tooltip holds the
  full label (`Fallback: Image / Alternative text`).
- A live preview shows the evaluated output for the currently selected
  preview entity while configuring, debounced, via
  `POST /canvas/api/v0/ui/content_template/prop-source-preview/{entity_type_id}/{entity}`
  — the exact same evaluation code path used when rendering. The request also
  names the targeted component prop (`target`: `component_id`,
  `component_version`, `prop_name`), so the evaluated value is validated
  against that prop with the same validation used when storing the component
  tree. A value the prop rejects (a Mapping output that is not in the prop's
  enum, text for an integer prop, no value for a required prop) is reported
  as an error instead of a preview. The same validation runs on every literal
  the transform can output unchanged (Fallback's `default`, a conditional's
  `then` and `else`, Mapping's `default`), whatever the preview entity
  evaluates to: a literal that is not a valid URL for a URL prop is reported
  even when the preview entity uses the other branch. Apply is enabled only
  once the preview of the current configuration succeeded.

The preview endpoint responds with:

- `200` and `{"value": …}`. An evaluated entity is represented by its label,
  or by `null` when the current user may not view that label.
- `422` and `{"errors": […]}` when the prop source cannot be parsed or
  evaluated, or when the targeted prop does not accept the evaluated value.
- `403` when evaluation reads an entity or field the current user may not
  view.
- `500` with a generic message for any other failure. The actual error is
  logged, not sent to the client.

The panel closes only after the layout update succeeds. When the server
rejects the update, the panel stays open with the configuration and shows the
server's message. Closing the panel returns focus to the prop's link icon.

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

## Adding an adapter

Create a plugin in `src/Plugin/Adapter/` with the `#[Adapter(...)]` attribute:
declare `inputs` (name → JSON schema; `[]` means any), `requiredInputs`, and
either `output` (a JSON schema) or `outputMirrorsInputs` (parametric). Extend
`AdapterBase` and implement `adapt()`. The plugin is picked up by
`AdapterManager` and offered automatically wherever its output shape matches;
no UI work is needed.

When a literal input value names something the template then depends on (as
`format_date`'s date format ID does), override
`calculateInputDependencies()` to report it.
`AdaptedPropSource::calculateDependencies()` merges the result into the
dependencies of the config entity that owns the component tree.

## Known limitations

- The Compose text pill editor neither shows nor edits the `separator` input.
  A step created in the panel writes an empty separator, so the parts
  concatenate directly. The separator of a stored source the panel did not
  author (a config import, an API client) is written back unchanged on Apply —
  a missing one keeps meaning the default single space — but the pill editor
  still displays the parts as adjacent. The live preview shows the real
  output.
- For a required prop, a Compose text whose first part (`text_1`) is an
  optional field cannot be applied while the previewed entity has that field
  empty, even if another part makes the value non-empty: `text_1` is evaluated
  as a required input when the layout is updated. Start the value with literal
  text or a required field instead.
- The linked-field badge finds the transform name(s) by the `: ` that
  `AdaptedPropSource::label()` puts after each adapter label. A translation of
  that label without `: ` shows only the last path segment of a nested field,
  and a nested field whose own first label contains `: ` keeps the text
  before it. The tooltip always holds the full label.
- A list field (`list_string`) is offered by the label of its selected
  option, not by its key: that is how the shape matcher exposes list fields.
  `equals` and `mapping` therefore compare against the label (`Sold out`, not
  `sold_out`). Editing or translating an option label breaks the comparison.
- Literal text inside adapter inputs is not translatable. Config translation
  (and TMGMT) only expose a prop populated directly by a static prop source:
  `JsonSchemaPropsComponentInstanceInputsConfigSchemaGenerator::refineForInstance()`
  drops `translatable` for every prop whose top-level source is not static.
  A prop populated by an adapter is therefore not translatable as a whole,
  including the literals nested in its inputs: `equals`/`contains`
  `then`/`else`, `fallback`'s `default`, `combine`'s literal text runs and
  separator, and the outputs in `mapping`'s `cases`. Such text renders
  identically in every language. Values that come from entity fields are
  still translated at their source.
- Write-time validation of an adapted prop source in a content template is
  structural only. A content template has no host entity when it is validated,
  so evaluating the props of a component instance stops at the first entity
  field prop source. An input whose value the adapter rejects (for example a
  field whose value does not match the input's schema) is detected when
  rendering or previewing, not when saving.
- Adapter suggestions repeat the full list of field candidates in every input
  slot, for every adapter, for every prop. The suggestions are returned by the
  suggestions endpoint and are also embedded in each component instance form
  of a content template. Measured on an article bundle with 12 fields: the
  suggestions of a 5-prop component are 213 KB of JSON (5 KB compressed),
  those of the 61-prop all-props test component 1.7 MB (34 KB compressed).
  Emitting each distinct candidate list once and referencing it per slot
  requires a response format change (`openapi.yml` and the editor UI).
- The live preview validates the value for the selected preview entity, and
  the literals the transform can output unchanged. A value computed for
  another entity is not covered: for example a Mapping case whose output is
  not a valid value of the prop, for a field value the preview entity does not
  have. Such a value is only detected when that entity is rendered.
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
