---
"@drupal-canvas/create": minor
---

Infer the Drupal site URL from the `DRUPAL_URI` and `DDEV_PRIMARY_URL` environment variables.

- `--site-url` and `CANVAS_SITE_URL` still take precedence, in that order.
- An invalid `DRUPAL_URI` or `DDEV_PRIMARY_URL` value is skipped.
- Interactive runs that find no site URL prompt with `http://localhost` filled in.
