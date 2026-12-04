# Drupal Canvas Extra Transforms

`canvas_adapters_extra` adds two transforms to the content templates of
Canvas:

- **Calculate** (`calculate`): two numbers to one, with an operation from a
  closed list: add, subtract, multiply, divide, minimum, maximum and percent
  difference. "The lower of two prices".
- **Build URL** (`build_url`): a link from a fixed prefix, a percent-encoded
  field value and a fixed suffix. `https://example.com/cart/add?sku=` + a
  SKU.

The module uses only the adapter API of Canvas, as an adapter of another
module would. It shows that a module can add transforms that the editor
offers, previews and stores like those of Canvas.

## How to use

1. Enable `canvas_adapters_extra` (Extend page, or
   `drush en canvas_adapters_extra`).
2. In the template editor, Calculate is offered for number props and Build
   URL for link props whose shape accepts a path (`format: uri-reference`).

A content template that uses one of these transforms depends on the module.
Uninstalling the module removes the transforms that use them: a prop whose
transform at its top goes is reset to its default value.

See [Calculate and Build URL](../../docs/prop-adapters.md#calculate-and-build-url),
[Writing an adapter](../../docs/prop-adapters.md#writing-an-adapter),
[The adapter API](../../docs/prop-adapters.md#the-adapter-api) and ADR 0025
decisions 44 and 45 in `docs/adr`.

## Tests

Canvas's `composer run phpunit` runs this module's tests with its own. To run
only these, run them by path, for example
`composer run phpunit -- modules/canvas_adapters_extra/tests/src/Kernel/ExtraAdaptersTest.php`.

Canvas's `PropSourceSuggesterTest::testTimestampFieldCandidatesForDateSlots()`
enables the module and checks which props and fields the two transforms are
offered for.
