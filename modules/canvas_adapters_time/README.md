# Drupal Canvas Time-Based Transforms

`canvas_adapters_time` adds the transforms whose output depends on the
current time to the content templates of Canvas:

- **Compare date with now** (`date_condition`): one value while a date is
  past, future, or within a number of days, another one otherwise.
  "Closing soon", "New".
- **Relative date** (`relative_date`): a date relative to now, such as
  "2 days ago" or "in 3 hours".
- **Count days from today** (`days_from_today`): the number of days between a
  date and the current day.

A page that shows such a result expires when the result changes, also in the
Internal Page Cache, in proxies and in browsers. To do that, the module sets
the `Expires` header of those pages and lowers their `Cache-Control` max-age.
This is a polyfill for core issue
[#2352009](https://www.drupal.org/project/drupal/issues/2352009). Pages
without such a transform keep the headers of Drupal core. The JSON responses
of Drupal Canvas Headless are not expired: see "Known limitations" in
`docs/prop-adapters.md`.

## How to use

1. Enable `canvas_adapters_time` (Extend page, or
   `drush en canvas_adapters_time`).
2. In the template editor, the transforms are offered with the others. A
   condition on a date offers the operators "is in the past", "is in the
   future", "is within the next … days" and "was within the last … days".
   Date conversion offers the format "Relative".

A content template that uses one of these transforms depends on the module.
Uninstalling the module resets the props that use them to their default
values.

See [Time-based transforms](../../docs/prop-adapters.md#time-based-transforms)
and ADR 0025 decisions 26 and 29 in `docs/adr`.

## Tests

Canvas's `composer run phpunit` runs this module's tests with its own. To run
only these, run them by path, for example
`composer run phpunit -- modules/canvas_adapters_time/tests/src/Kernel/TimeAdaptersTest.php`.
