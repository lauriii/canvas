<?php

namespace Drupal\canvas_ai\Plugin\AiFunctionCall;

use Drupal\ai\Attribute\FunctionCall;
use Drupal\ai\Base\FunctionCallBase;
use Drupal\ai\Service\FunctionCalling\ExecutableFunctionCallInterface;
use Drupal\ai\Service\FunctionCalling\FunctionCallInterface;
use Drupal\ai_agents\PluginInterfaces\AiAgentContextInterface;
use Drupal\canvas_ai\CanvasAiCurrentLayout;
use Drupal\canvas_ai\CanvasAiPermissions;
use Drupal\Core\Session\AccountProxyInterface;
use Symfony\Component\DependencyInjection\ContainerInterface;

/**
 * Function call plugin to get the current layout.
 *
 * This plugin retrieves the current layout the client sent with the request.
 * The layout information can be used by AI agents to understand and manipulate
 * the current page structure.
 *
 * @internal
 */
#[FunctionCall(
  id: 'canvas_ai:get_current_layout',
  function_name: 'get_current_layout',
  name: 'Get Current Layout',
  description: 'Gets the current layout stored in the system.',
  group: 'information_tools',
)]
final class GetCurrentLayout extends FunctionCallBase implements ExecutableFunctionCallInterface, AiAgentContextInterface {

  /**
   * The current layout the client sent with the request.
   *
   * @var \Drupal\canvas_ai\CanvasAiCurrentLayout
   */
  protected CanvasAiCurrentLayout $currentLayout;

  /**
   * The current user.
   *
   * @var \Drupal\Core\Session\AccountProxyInterface
   */
  protected AccountProxyInterface $currentUser;

  /**
   * Load from dependency injection container.
   */
  public static function create(ContainerInterface $container, array $configuration, $plugin_id, $plugin_definition): FunctionCallInterface | static {
    $instance = new static(
      $configuration,
      $plugin_id,
      $plugin_definition,
      $container->get('ai.context_definition_normalizer'),
    );
    $instance->currentLayout = $container->get(CanvasAiCurrentLayout::class);
    $instance->currentUser = $container->get(AccountProxyInterface::class);
    return $instance;
  }

  /**
   * {@inheritdoc}
   */
  public function execute(?object $object = NULL): void {
    // Make sure that the user has the right permissions.
    if (!$this->currentUser->hasPermission(CanvasAiPermissions::USE_CANVAS_AI)) {
      throw new \Exception('The current user does not have the right permissions to run this tool.');
    }
    $current_layout = $this->currentLayout->getCurrentLayout();
    $this->setOutput($current_layout !== '' ? $current_layout : 'No layout currently stored.');
  }

}
