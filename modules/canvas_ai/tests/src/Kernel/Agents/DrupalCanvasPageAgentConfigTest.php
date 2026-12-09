<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas_ai\Kernel\Agents;

use Drupal\ai\Service\FunctionCalling\ExecutableFunctionCallInterface;
use Drupal\ai_agents\Event\BuildSystemPromptEvent;
use Drupal\Component\Serialization\Yaml;
use Drupal\Core\Config\Entity\ConfigEntityInterface;
use Drupal\Core\Config\TypedConfigManagerInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use Symfony\Component\EventDispatcher\EventDispatcherInterface;

/**
 * Tests the drupal_canvas_page_agent config entity and its tools.
 */
#[Group('canvas_ai')]
#[RunTestsInSeparateProcesses]
final class DrupalCanvasPageAgentConfigTest extends CanvasKernelTestBase {

  private const AGENT_ID = 'drupal_canvas_page_agent';

  private const AGENT_CONFIG_NAME = 'ai_agents.ai_agent.drupal_canvas_page_agent';

  /**
   * The tools the agent must have enabled.
   */
  private const AGENT_TOOLS = [
    'canvas_ai:place_components',
    'canvas_ai:edit_components',
    'canvas_ai:get_component_details',
    'canvas_ai:set_page_value',
  ];

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'ai',
    'ai_agents',
    'canvas_ai',
  ];

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    $this->installConfig(['canvas_ai']);
  }

  /**
   * Tests the shipped agent entity's wiring.
   */
  public function testAgentEntityWiring(): void {
    $agent = $this->container->get(EntityTypeManagerInterface::class)
      ->getStorage('ai_agent')
      ->load(self::AGENT_ID);
    $this->assertInstanceOf(ConfigEntityInterface::class, $agent, 'The page builder agent entity exists.');

    $this->assertSame('Drupal Canvas Page Agent', (string) $agent->label());
    $this->assertSame(50, $agent->get('max_loops'));
    // The system prompt holds no per-turn tokens: the selection, title and
    // description reach the agent in the latest user message's context block,
    // so the prompt stays the same between turns and providers can cache it.
    // @see \Drupal\canvas_ai\Controller\CanvasBuilder::getAgentExtraContext()
    $this->assertStringNotContainsString('[canvas_ai:', $agent->get('system_prompt'));
    $this->assertFalse($agent->get('orchestration_agent'));
    $this->assertFalse($agent->get('triage_agent'));

    $tools = \array_keys(array_filter($agent->get('tools')));
    sort($tools);
    $expected = self::AGENT_TOOLS;
    sort($expected);
    $this->assertSame($expected, $tools);

    // Only one place_components call is allowed per model response.
    $place_settings = $agent->get('tool_settings')['canvas_ai:place_components'];
    $this->assertNotEmpty($place_settings['restrict_multiple_calls']);
    $this->assertSame('This tool can only be called once to place multiple components at multiple places, provide different operation lists.', $place_settings['multiple_call_error_message']);
    foreach (['canvas_ai:edit_components', 'canvas_ai:get_component_details', 'canvas_ai:set_page_value'] as $tool_id) {
      $this->assertEmpty($agent->get('tool_settings')[$tool_id]['restrict_multiple_calls']);
    }

    // The catalog is the only default information tool, and it has no
    // `available_on_loop` configured. The current layout changes from turn to
    // turn, so it reaches the agent in the latest user message's context block
    // instead of the system prompt.
    // @see \Drupal\canvas_ai\Controller\CanvasBuilder::prepareAgent()
    $information_tools = Yaml::decode($agent->get('default_information_tools'));
    $this->assertSame(['available_components'], \array_keys($information_tools));
    $catalog = $information_tools['available_components'];
    $this->assertSame('canvas_ai:get_component_context', $catalog['tool']);
    $this->assertSame(['catalog_only' => TRUE], $catalog['parameters']);
    $this->assertArrayNotHasKey('available_on_loop', $catalog);
  }

  /**
   * Tests that every tool the agent wires resolves to a function call plugin.
   */
  public function testToolPluginsAreRegistered(): void {
    $manager = $this->container->get('plugin.manager.ai.function_calls');
    $information_tools = ['canvas_ai:get_component_context', 'canvas_ai:get_current_layout'];
    foreach ([...self::AGENT_TOOLS, ...$information_tools] as $plugin_id) {
      $tool = $manager->createInstance($plugin_id);
      $this->assertInstanceOf(ExecutableFunctionCallInterface::class, $tool, "Tool $plugin_id resolves.");
    }

    // The catalog switch the agent's information tool relies on.
    $context_definitions = $manager->getDefinition('canvas_ai:get_component_context')['context_definitions'];
    $this->assertArrayHasKey('catalog_only', $context_definitions);
    $this->assertSame('boolean', $context_definitions['catalog_only']->getDataType());
    $this->assertFalse($context_definitions['catalog_only']->isRequired());
  }

  /**
   * Tests the shipped agent config validates against the ai_agents schema.
   */
  public function testAgentConfigSchemaValidates(): void {
    $data = $this->config(self::AGENT_CONFIG_NAME)->get();
    $violations = $this->container->get(TypedConfigManagerInterface::class)
      ->createFromNameAndData(self::AGENT_CONFIG_NAME, $data)
      ->validate();
    $this->assertCount(0, $violations, (string) $violations);
  }

  /**
   * Tests that the loop-count line is stripped for Canvas AI agents only.
   *
   * @see \Drupal\canvas_ai\EventSubscriber\PageAgentRunCounterSubscriber
   */
  public function testLoopCountLineIsStrippedForCanvasAgentsOnly(): void {
    $prompt = "Agent instructions.\n\nThis is the 4th time that this agent has been run. \nThe component catalog.";
    $dispatcher = $this->container->get(EventDispatcherInterface::class);

    $event = new BuildSystemPromptEvent($prompt, self::AGENT_ID, []);
    $dispatcher->dispatch($event, BuildSystemPromptEvent::EVENT_NAME);
    $this->assertSame("Agent instructions.\n\nThe component catalog.", $event->getSystemPrompt());

    $event = new BuildSystemPromptEvent($prompt, 'some_other_agent', []);
    $dispatcher->dispatch($event, BuildSystemPromptEvent::EVENT_NAME);
    $this->assertSame($prompt, $event->getSystemPrompt());
  }

}
