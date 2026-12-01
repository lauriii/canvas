## Drupal Canvas AI
Drupal Canvas AI is an experimental module that integrates a suite of AI-powered agents directly into the Drupal Canvas UI.
It acts as an "assistant" for front-end developers and site builders, allowing you to create/edit components based on a textual prompt or/and an image, create/edit page, create title and metadata.

The UI is powered by [Deepchat](https://deepchat.dev/), providing an intuitive and interactive chat interface for your commands. The backend leverages the powerful and extensible AI Agents framework for Drupal.

## Requirements
  1. [AI Agents](https://www.drupal.org/project/ai_agents) framework (^1.3.3 or higher).
  2. An AI Provider module that supports function calling. You can find the list of providers [here](https://www.drupal.org/project/ai/)
  3. A valid API key for your chosen AI provider, configured within Drupal.
  4. A current-generation chat model. The page builder agent decides whether a request fixes the outcome (act on it) or leaves it to the agent (propose a plan and wait for approval); that judgement, and the approval stop itself, depend on the model following the instruction: GPT-5.2 and GPT-5.6 Luna both do, while older or lightweight models (for example GPT-4o or Gemini 3.5 Flash) may act directly. GPT-5.6 Luna builds pages well at a lower cost per turn than the larger models, which makes it a sensible default. If you need a plan for a specific request, ask for one in the message.

## Installation
1. Setup Canvas according to the [Contribution Guide](../../CONTRIBUTING.md)
2. Install the Drupal Canvas AI module `drush pm:en canvas_ai`.
3. Configure providers at `/admin/config/ai/providers`.
4. Configure core AI settings at `/admin/config/ai/settings`.

## Canvas AI Legacy
Sites that had Canvas AI installed before the switch to the new client-side orchestrated chat keep the previous orchestrator-based chat through the deprecated [Canvas AI Legacy](modules/canvas_ai_legacy/README.md) submodule (`canvas_ai_legacy`). `drush updb` enables it on those sites, so their chat keeps working unchanged. It receives bug fixes only.

While it is installed, Canvas shows the legacy chat. To switch to the new chat, uninstall it with `drush pm:uninstall canvas_ai_legacy`. This deletes the legacy agents, including any changes made to them. On sites that deploy configuration, export the configuration after `drush updb` and again after uninstalling, otherwise the next import reverts the change. See the [change record](https://www.drupal.org/node/3628747) for details.

## Contribution
See the [CONTRIBUTING.md](CONTRIBUTING.md) for contribution.
