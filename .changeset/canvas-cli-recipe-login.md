---
'@drupal-canvas/cli': minor
---

`canvas login` has new defaults for the client ID and scopes.

- **Client ID** defaults to `cli-login` (default consumer provided by the Canvas CLI OAuth Setup recipe), unless
  `--client-id`, `CANVAS_CLIENT_ID`, or site discovery supplies a client ID.
- **Scopes** default to the Authorization Code scopes configured on the consumer, unless
  `--scope`, `CANVAS_SCOPE`, or site discovery supplies a scope list.

On sites configured with the Canvas CLI OAuth Setup recipe, you can sign in with
`canvas login --site-url <url>` and use the recipe's defaults.
