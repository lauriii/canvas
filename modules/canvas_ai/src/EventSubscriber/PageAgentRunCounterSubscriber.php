<?php

declare(strict_types=1);

namespace Drupal\canvas_ai\EventSubscriber;

use Drupal\ai_agents\Event\BuildSystemPromptEvent;
use Symfony\Component\EventDispatcher\EventSubscriberInterface;

/**
 * Removes the run counter from the system prompts of the Canvas AI agents.
 *
 * The ai_agents module adds "This is the first|second|third|Nth time that this
 * agent has been run." to the system prompt, at the start of the default
 * information tools section, between the agent instructions and the component
 * catalog. The ordinal changes on every loop. Providers cache requests on an
 * exact prefix, so the counter ends the cached prefix and the component
 * catalog and chat history after it are sent uncached on every loop. No Canvas
 * AI agent reads the loop count, so this subscriber removes the line from the
 * agents this module ships, the page agent included.
 *
 * Keep per-hop state out of the system prompt, and put per-turn state after
 * the component catalog.
 *
 * @see \Drupal\ai_agents\PluginBase\AiAgentEntityWrapper::getDefaultInformationTools()
 * @todo Remove once the required drupal/ai_agents release includes https://git.drupalcode.org/project/ai_agents/-/work_items/3586083
 *
 * @internal
 */
final class PageAgentRunCounterSubscriber implements EventSubscriberInterface {

  /**
   * The IDs of the agents shipped by this module.
   *
   * @var string[]
   */
  private const AGENT_IDS = [
    'canvas_agent',
    'canvas_component_agent',
    'drupal_canvas_page_agent',
  ];

  /**
   * {@inheritdoc}
   */
  public static function getSubscribedEvents(): array {
    return [
      BuildSystemPromptEvent::EVENT_NAME => 'onBuildSystemPrompt',
    ];
  }

  /**
   * Removes the run counter sentence from a Canvas AI agent's system prompt.
   *
   * @param \Drupal\ai_agents\Event\BuildSystemPromptEvent $event
   *   The event.
   */
  public static function onBuildSystemPrompt(BuildSystemPromptEvent $event): void {
    if (!\in_array($event->getAgentId(), self::AGENT_IDS, TRUE)) {
      return;
    }
    $system_prompt = $event->getSystemPrompt();
    $event->setSystemPrompt(\preg_replace(
      '/This is the \S+ time that this agent has been run\. *\n/',
      '',
      $system_prompt,
    ) ?? $system_prompt);
  }

}
