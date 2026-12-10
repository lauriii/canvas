# Drupal Canvas settings

This lists every setting that Canvas and its submodules store in simple
configuration (`config_object` in config schema), and how each one is changed.
Config entities (page variants, components, …) are not listed here: see
[`Canvas Config Management`](config-management.md).

Every key path in a config schema must have a table row in this file, under the
heading of its config object, with the key path as the first cell.
`\Drupal\Tests\canvas\Unit\DxRouteConsistencyTest::testSettingsRoster()`
fails when one is missing. When you add a setting, add a row here.

Any setting can also be changed with Drush, for example
`drush config:set canvas_ai.settings file_upload_size 4`, or by importing
configuration.

## `canvas.settings`

Module: `canvas`. Defaults: `config/install/canvas.settings.yml`.

| Key | Purpose | How to change it | Experimental |
|-----|---------|------------------|--------------|
| `default_page_variant` | The page variant that renders every page without its own selection. `null` means core block layout renders pages. | The "Set as default" action in the Page variants panel of the Canvas UI, or `PATCH /canvas/api/v0/settings/default-page-variant` (permission: `administer page template`), which the CLI uses on push. Canvas also sets it when it migrates the default theme's regions, and clears it when Canvas is disabled for that theme. See [Page variants](page-variants.md). | No |
| `experimental.styles` | Turns on component styles on the core Style API. Has no effect unless the core Style API or the `canvas_style_polyfill` module provides a style source. Omitted when not set. | No UI or API: `drush config:set canvas.settings experimental.styles true`. See [ADR 0027](adr/0027-component-styles-on-the-core-style-api.md) and the [Styles user guide](user/src/content/docs/code-components/styles.mdx). | Yes |

## `canvas_ai.settings`

Module: `canvas_ai`. Defaults: `modules/canvas_ai/config/install/canvas_ai.settings.yml`, plus `main_agent` and
`tools` from `canvas_ai_install()`, because they name agents the module ships.

| Key | Purpose | How to change it | Experimental |
|-----|---------|------------------|--------------|
| `http_client_options.timeout` | HTTP request timeout, in seconds, for calls to the AI provider. | No UI: Drush or config import. | No |
| `file_upload_size` | Maximum image upload size, in MB. | `/admin/config/ai/canvas-ai-settings` (permission: `use Drupal Canvas AI`). | No |
| `chat_history_max_messages` | Number of earlier messages sent to the AI as history. `-1` sends the full history, `0` sends none. | `/admin/config/ai/canvas-ai-settings`. | No |
| `main_agent` | The `ai_agent` that answers a chat turn when no Tool is active. | `/admin/config/ai/canvas-ai-agent-selection` (permission: `use Drupal Canvas AI`). | No |
| `tools` | The `ai_agent` IDs offered as Tools in the chat. | `/admin/config/ai/canvas-ai-agent-selection`. | No |
| `keep_tool_calls_in_history` | Keeps tool calls and results in the history of the next turn. `chat_history_max_messages` has no effect while this is on. | `/admin/config/ai/canvas-ai-agent-selection`. | No |
| `history_token_budget` | While `keep_tool_calls_in_history` is on: the estimated number of tokens the kept history may hold. A turn that ends over it compacts the history: the chat with structured response provider summarizes it, or, without that provider or when that fails, the oldest messages are dropped. `0` never compacts. | `/admin/config/ai/canvas-ai-agent-selection`. | No |

## `canvas_ai.component_description.settings`

Module: `canvas_ai`. No install defaults.

| Key | Purpose | How to change it | Experimental |
|-----|---------|------------------|--------------|
| `component_context` | Per component source (`sdc`, `js`, `block`): whether its components are offered to the AI, and their descriptions as YAML. | `/admin/config/ai/canvas-ai-component-description-settings` (permission: `administer components`). Canvas AI also adds and removes components here when the component list changes. See the [AI assistant user guide](user/src/content/docs/ai-assistant/index.mdx). | No |

## `canvas_headless.settings`

Module: `canvas_headless`. Defaults: `modules/canvas_headless/config/install/canvas_headless.settings.yml`.

| Key | Purpose | How to change it | Experimental |
|-----|---------|------------------|--------------|
| `frontends` | The ordered list of headless frontends: each `url`, and the external code components (`components`) that frontend manages. The first entry is the editor's default preview frontend. | The headless frontends page of the Canvas UI (`/canvas/headless`), the CLI's `headless:add` and `headless:remove` commands, or `/canvas/api/v0/headless/frontends` (permission: `administer canvas headless frontends`). Component sync writes `components`. See the [headless setup guide](user/src/content/docs/headless/setup.mdx). | No |
| `assertion_expiration` | Lifetime, in seconds (10–300), of the single-use preview assertion a frontend exchanges for a token. | No UI: Drush or config import. | No |
