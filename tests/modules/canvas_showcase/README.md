# Canvas showcase

Realistic content templates that show what prop adapters ("transforms") are
for. One generic component kit, five content models:

| Vertical | Bundle | What the transforms do |
|---|---|---|
| Events | `event` | Ticket status drives badge, tone, button label and disabled state; early-bird price wins over the regular price; online events get a location fallback; livestream notice when a link is set |
| Products | `product` | Sale price wins; a SKU prefix marks downloads; availability drives the buy box; restock and release dates in relative form |
| Jobs | `job` | Salary range, posting status, deadline countdown, remote policy notices, apply link fallback |
| Stories | `story` | Article type to badge and tone, sponsored and correction notices, "Updated 2 hours ago", reading time |
| Stays | `stay` | Offer rate wins, singular and plural counts, availability states, host line |

The components (`components/*`) know nothing about these content models. They
take presentational props: a tone, a label, a `visible` or `disabled` flag.
Transforms bridge the fields to those props.

## Build

The module contains no config: `build.php` creates bundles, fields, sample
content and the content template from a spec (`specs/<vertical>.php`).

The module lives under `tests/modules`, so the site must scan test
extensions: add `$settings['extension_discovery_scan_tests'] = TRUE;` to
`settings.php` first.

```bash
drush en canvas_showcase
drush php:script <module path>/build.php -- event
drush php:script <module path>/build.php -- product
# … job, story, stay
```

Then open `/showcase`.

Dates in the sample content are relative to the build time. Build again right
before a demo so that phrases such as "Updated 25 minutes ago" are fresh.

Other commands (see the header of `build.php`):

```bash
# What the editor offers for one prop: direct fields, and per transform the
# field candidates of every input slot.
drush php:script <module path>/build.php -- event suggest page-hero badge_tone
# Evaluate every transform of the template against every node.
drush php:script <module path>/build.php -- event report
```

## How a spec binds props

```php
C('page-hero', [
  'heading' => F('Title'),
  'eyebrow' => A('combine', [F('Event type'), L(' · '), A('fallback', ['value' => F('City'), 'default' => L('Online')])]),
  'badge_tone' => A('mapping', ['value' => F('Ticket status'), 'cases' => L(['Sold out' => 'critical']), 'default' => L('positive')]),
])
```

`F()` is a field, named by the label the editor shows. `L()` is a literal.
`A()` is a transform. Every `F()` is resolved against the suggestions the
editor offers for that exact prop or input slot, so a template that builds can
also be built by hand in the editor.

## Findings

- [GAPS.md](GAPS.md): what a site builder wanted to do and could not.
- [PLAN.md](PLAN.md): what to address, in which order.

## Images

The sample photos come from https://picsum.photos (Unsplash license).
