<?php

declare(strict_types=1);

namespace Drupal\canvas_ai\Form;

use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Form\ConfigFormBase;
use Drupal\Core\Form\FormStateInterface;
use Symfony\Component\DependencyInjection\ContainerInterface;

/**
 * Selects the main agent and the Tools offered in the Canvas AI chat.
 */
final class CanvasAiAgentSelectionForm extends ConfigFormBase {

  /**
   * The ai_agent IDs that may be selected.
   *
   * CanvasDevAiHooks reads this to decide which Tools are available, so every
   * ID here except the Canvas agent is described to it whether or not it is
   * enabled. The canvas_ai.settings defaults must name only IDs from this
   * list: a stored value outside it is silently replaced when the form saves.
   */
  public const SELECTABLE_AGENTS = [
    'canvas_agent',
    'canvas_component_agent',
    'drupal_canvas_page_agent',
  ];

  /**
   * Creates a new CanvasAiAgentSelectionForm instance.
   *
   * @param \Drupal\Core\Entity\EntityTypeManagerInterface $entityTypeManager
   *   The entity type manager.
   */
  public function __construct(
    protected EntityTypeManagerInterface $entityTypeManager,
  ) {
  }

  /**
   * {@inheritdoc}
   */
  public static function create(ContainerInterface $container): static {
    return new static(
      $container->get(EntityTypeManagerInterface::class),
    );
  }

  /**
   * {@inheritdoc}
   */
  public function getFormId(): string {
    return 'canvas_ai_agent_selection';
  }

  /**
   * {@inheritdoc}
   */
  protected function getEditableConfigNames(): array {
    return ['canvas_ai.settings'];
  }

  /**
   * {@inheritdoc}
   */
  public function buildForm(array $form, FormStateInterface $form_state): array {
    $config = $this->config('canvas_ai.settings');
    $options = $this->agentOptions();

    $form['main_agent'] = [
      '#type' => 'select',
      '#title' => $this->t('Main agent'),
      '#description' => $this->t('The agent that answers a chat turn when no Tool is active.'),
      '#options' => $options,
      '#default_value' => $config->get('main_agent'),
      '#required' => TRUE,
    ];

    $form['tools'] = [
      '#type' => 'checkboxes',
      '#title' => $this->t('Tools'),
      '#description' => $this->t('The agents offered as Tools in the chat.'),
      '#options' => $options,
      '#default_value' => $config->get('tools') ?? [],
    ];

    $form['keep_tool_calls_in_history'] = [
      '#type' => 'checkbox',
      '#title' => $this->t('Keep tool calls and results in the chat history'),
      '#description' => $this->t('The agent normally remembers only the text of past messages. With this on it also remembers which tools it ran and what they returned, so it repeats less work on follow-up requests, at a higher token cost per request. When this is enabled, the <strong>Maximum chat history messages</strong> setting has no effect, and the <strong>Chat history token budget</strong> below bounds the kept history instead.'),
      '#default_value' => (bool) $config->get('keep_tool_calls_in_history'),
    ];

    $form['history_token_budget'] = [
      '#type' => 'number',
      '#title' => $this->t('Chat history token budget'),
      '#description' => $this->t('When the kept chat history grows past this estimated number of tokens, it is compacted at the end of the turn: the AI provider set for chat with structured response summarizes the older messages, which costs one extra request. Without that provider, or when summarizing fails, the oldest messages are dropped instead. Set it well below the context window of your model. 0 never compacts the history.'),
      '#min' => 0,
      '#step' => 1,
      '#default_value' => (int) $config->get('history_token_budget'),
      '#states' => [
        'visible' => [
          ':input[name="keep_tool_calls_in_history"]' => ['checked' => TRUE],
        ],
      ],
    ];

    return parent::buildForm($form, $form_state);
  }

  /**
   * {@inheritdoc}
   */
  public function validateForm(array &$form, FormStateInterface $form_state): void {
    $main_agent = $form_state->getValue('main_agent');
    $tools = array_filter((array) $form_state->getValue('tools'));
    if ($main_agent && isset($tools[$main_agent])) {
      $form_state->setErrorByName('tools', $this->t('The main agent cannot also be offered as a Tool.'));
    }
    parent::validateForm($form, $form_state);
  }

  /**
   * {@inheritdoc}
   */
  public function submitForm(array &$form, FormStateInterface $form_state): void {
    $tools = array_values(array_filter((array) $form_state->getValue('tools')));
    $this->config('canvas_ai.settings')
      ->set('main_agent', $form_state->getValue('main_agent'))
      ->set('tools', $tools)
      ->set('keep_tool_calls_in_history', (bool) $form_state->getValue('keep_tool_calls_in_history'))
      ->set('history_token_budget', (int) $form_state->getValue('history_token_budget'))
      ->save();
    parent::submitForm($form, $form_state);
  }

  /**
   * Builds the selectable agent options, keyed by agent ID.
   *
   * @return array<string, string>
   *   Agent labels keyed by ID.
   */
  private function agentOptions(): array {
    $options = [];
    $storage = $this->entityTypeManager->getStorage('ai_agent');
    foreach ($storage->loadMultiple(self::SELECTABLE_AGENTS) as $id => $agent) {
      $options[$id] = (string) $agent->label();
    }
    return $options;
  }

}
