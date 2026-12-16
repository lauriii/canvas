# Contributing to Drupal Canvas AI

This guide provides instructions for setting up a local development environment for the Drupal Canvas AI module.

Contributing to Drupal Canvas AI requires a full development setup for the main Drupal Canvas module. This guide assumes you have already followed the [Drupal Canvas CONTRIBUTING.md](../../CONTRIBUTING.md) and have a working local environment.

We strongly recommend using [DDEV](https://ddev.com/get-started/) (version 1.24.0 or later) for a consistent and straightforward setup.

## Useful links
1. [Issue queue](https://www.drupal.org/project/issues/canvas?text=&status=Open&priorities=All&categories=All&version=All&component=AI)

## Development Workflow & Best Practices
Once your local environment is installed, please follow these best practices during development to ensure a smooth and efficient workflow.

1. Ensuring a Clean State:- Re-install After Branch Changes. Whenever you check out a new branch or pull significant changes, it's a good practice to reinstall the canvas_ai module.
This ensures that any changes to configuration, schemas, or dependencies are correctly applied.
```shell
# Use this command to re-install the module
ddev drush pmu canvas_ai && ddev drush en -y canvas_ai && ddev drush cr
```
2. Use Canvas module in hot reload mode to dynamically load changes made in Canvas AI module's frontend. Please make sure that you have `canvas_vite` module enabled.
```shell
# Use the below commands to run Canvas in hot reload mode.
cd web/modules/contrib/canvas/ui
npm install
npm run build
npm run drupaldev
```

## Stable system prompt
Keep per-hop and per-turn state out of an agent's system prompt. Providers cache a prompt prefix only while it stays the same, so anything that changes between requests ends the cached part of the prompt. Per-turn state, such as the selection, the page title and description, and the page agent's current layout, goes into the `<context>` block of the user message that opens the turn, through `CanvasAiPageBuilderHelper::formatMessageWithContext()`. The page agent's system prompt is then its instructions plus the component catalog only, the same on every hop of every turn. The component agent reads the open code component and its required props from the same block, through `CanvasAiPageBuilderHelper::describeOpenCodeComponent()`, so its system prompt is the same whether a component is open or not. `CanvasBuilder::trimKeptHistory()` drops the current layout of earlier turns from the kept history, so a resumed conversation carries one layout. An agent that still has per-turn state in its system prompt puts it after the component catalog. For the same reason, `PageAgentRunCounterSubscriber` removes the loop-count line ("This is the first time that this agent has been run.") that the AI Agents module adds to the system prompts of the agents this module ships.

## Read shape equals write shape
Show the agent the page in the same shape its tools accept, so it can copy what it reads into a tool call without translating it. `CanvasAiPageBuilderHelper::printLayoutForAgent()` prints the current layout, which the page agent reads in the `<current_layout>` block of the latest user message, in the shape `place_components` takes: region and slot names as keys, a list of `<component_id>: {props, slots}` mappings under each, and a media ID, or a list of them for a multi-value prop, instead of the image object it resolves to. Keys the tools cannot write, such as `uuid` and `linked`, are marked read-only in the printed layout. An instance's style selection prints under `styles` only when styles are active and the current user may use them, the same gate `get_component_details` applies to the styles it lists. `place_components` and `edit_components` take `styles` in the same shape, and refuse a style value that would not be saved or rendered as given, with the reason and the values the component offers. When a tool's input changes, change the printed layout with it. The layout prints as YAML, which is shorter, while the tools take the same shape as JSON.

## Tool arguments are JSON
`place_components` and `edit_components` take components, props and styles as JSON values, not as YAML text inside a string, so the agent has no quoting rules to follow and the tools have no parse errors to explain. A component's props differ per component, so these values are objects that declare no keys: `ObjectContextDefinition` and `CanvasAiHooks::aiToolsPropertyAlter()` type a `map` argument as an object, which the AI module would type as a string. The AI module's providers send tools with strict mode off, so an object without declared keys is accepted. Some providers reduce a list item to its type, so use these objects only inside a `ComplexToolItems` item, never as a top-level argument.

## Managing AI Components via the UI
The AI Agents framework provides a powerful user interface for managing and testing your AI components directly within Drupal.

1. Configure Providers: Your AI provider (e.g., OpenAI, Gemini) credentials and model settings can be managed at: Path: `/admin/config/ai/providers`.

2. Add/Edit Agents: You can create new agents or modify the configuration of existing ones (like changing their instructions or assigned tools) at: `/admin/config/ai/agents`.

3. Test Tools in Isolation: To debug or test individual tools (the functions your agent can call) without running a full prompt, you can use the Tools Explorer at: `/admin/config/ai/explorers`. This requires enabling the AI API Explorer (`ai_api_explorer`) module.

