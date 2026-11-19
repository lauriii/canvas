<?php

declare(strict_types=1);

namespace Drupal\canvas_workflows\Plugin\WorkflowType;

use Drupal\canvas_workflows\Form\WorkspaceReviewStateForm;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Entity\Query\QueryInterface;
use Drupal\Core\Plugin\ContainerFactoryPluginInterface;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Drupal\workflows\Attribute\WorkflowType;
use Drupal\workflows\Plugin\WorkflowTypeBase;
use Drupal\workflows\StateInterface;
use Drupal\workflows\WorkflowInterface;
use Symfony\Component\DependencyInjection\ContainerInterface;

/**
 * The workflow type driving the Canvas workspace review process.
 *
 * States carry an "approved for publishing" flag and one is the initial state
 * staged writes demote to. Canvas ships a draft → in review → approved
 * default.
 *
 * @see \Drupal\canvas_workflows\WorkspaceReview
 */
#[WorkflowType(
  id: 'canvas_workspace_review',
  label: new TranslatableMarkup('Canvas workspace review'),
  forms: [
    'state' => WorkspaceReviewStateForm::class,
  ],
)]
final class WorkspaceReviewWorkflowType extends WorkflowTypeBase implements ContainerFactoryPluginInterface {

  public const string PLUGIN_ID = 'canvas_workspace_review';

  /**
   * The ID of the workflow Canvas ships, the default of new named workspaces.
   *
   * @see \Drupal\canvas_workflows\WorkspaceReview::getDefaultWorkflowId()
   */
  public const string DEFAULT_WORKFLOW_ID = 'canvas_workspace_review';

  /**
   * The entity type manager.
   */
  protected EntityTypeManagerInterface $entityTypeManager;

  /**
   * @param array<mixed> $configuration
   * @param string $plugin_id
   * @param mixed $plugin_definition
   */
  public function __construct(array $configuration, $plugin_id, $plugin_definition, EntityTypeManagerInterface $entity_type_manager) {
    parent::__construct($configuration, $plugin_id, $plugin_definition);
    $this->entityTypeManager = $entity_type_manager;
  }

  /**
   * {@inheritdoc}
   */
  public static function create(ContainerInterface $container, array $configuration, $plugin_id, $plugin_definition) {
    $entity_type_manager = $container->get(EntityTypeManagerInterface::class);
    \assert($entity_type_manager instanceof EntityTypeManagerInterface);
    return new static($configuration, $plugin_id, $plugin_definition, $entity_type_manager);
  }

  /**
   * {@inheritdoc}
   */
  public function defaultConfiguration() {
    return parent::defaultConfiguration() + [
      'states' => [],
      'initial_state' => 'draft',
    ];
  }

  /**
   * Whether a state counts as approved for publishing.
   */
  public function isApprovedState(string $state_id): bool {
    return !empty($this->configuration['states'][$state_id]['approved_for_publish']);
  }

  /**
   * The state staged writes demote to, and the state new workspaces start in.
   */
  public function getInitialStateId(): string {
    $initial = $this->configuration['initial_state'] ?? 'draft';
    if (\is_string($initial) && $this->hasState($initial)) {
      return $initial;
    }
    // A misconfigured workflow falls back to its first state.
    $first = \array_key_first($this->getStates());
    return $first === NULL ? 'draft' : (string) $first;
  }

  /**
   * {@inheritdoc}
   */
  // @phpstan-ignore shipmonk.deadMethod (called by the workflows UI forms)
  public function deleteState($state_id) {
    parent::deleteState($state_id);
    unset($this->configuration['states'][$state_id]);
    if (($this->configuration['initial_state'] ?? NULL) === $state_id) {
      $this->configuration['initial_state'] = NULL;
    }
    return $this;
  }

  /**
   * {@inheritdoc}
   */
  public function workflowHasData(WorkflowInterface $workflow) {
    return $this->workspaceUsing($workflow)->count()->execute() > 0;
  }

  /**
   * {@inheritdoc}
   */
  public function workflowStateHasData(WorkflowInterface $workflow, StateInterface $state) {
    return $this->workspaceUsing($workflow)
      ->condition('canvas_workspace_status', $state->id())
      ->count()
      ->execute() > 0;
  }

  /**
   * A query for the workspaces that use a workflow.
   */
  private function workspaceUsing(WorkflowInterface $workflow): QueryInterface {
    return $this->entityTypeManager->getStorage('workspace')->getQuery()
      ->accessCheck(FALSE)
      ->condition('canvas_review_workflow', $workflow->id());
  }

}
