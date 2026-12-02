<?php

declare(strict_types=1);

namespace Drupal\canvas_workflows;

use Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave;
use Drupal\canvas_workflows\Plugin\WorkflowType\WorkspaceReviewWorkflowType;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Session\AccountInterface;
use Drupal\workflows\TransitionInterface;
use Drupal\workflows\WorkflowInterface;
use Drupal\workspaces\Provider\DefaultWorkspaceProvider;
use Drupal\workspaces\WorkspaceInterface;
use Drupal\workspaces\WorkspaceOperationFactory;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * Manages the workspace review lifecycle via a core workflow type.
 *
 * Supports any `canvas_workspace_review` workflow where states define an
 * approval flag, a demotion target, and transition-specific permissions.
 * A workspace's `canvas_review_workflow` field names the workflow it must be
 * approved in. An empty field means the workspace needs no review: it has no
 * review state and no transitions. New named workspaces default to the
 * Draft → In review → Approved workflow Canvas ships.
 *
 * Only workspaces of core's default provider take part in review. The Main
 * workspace and workspaces that modules create for their own purposes, such
 * as an automated sync, use other providers and are exempt: no requirements,
 * transitions, or workflow choice. All publish mechanisms pass through the
 * review gate in WorkspaceReviewPublishSubscriber.
 *
 * @see \Drupal\canvas_workflows\Plugin\WorkflowType\WorkspaceReviewWorkflowType
 * @see \Drupal\canvas_workflows\EventSubscriber\WorkspaceReviewPublishSubscriber
 */
final class WorkspaceReview {

  /**
   * The state IDs of the workflow Canvas ships.
   */
  public const string STATUS_DRAFT = 'draft';
  public const string STATUS_IN_REVIEW = 'in_review';
  public const string STATUS_APPROVED = 'approved';

  /**
   * The permission to choose a workspace's review workflow, or none.
   */
  public const string ADMIN_PERMISSION = 'administer canvas workspace review';

  public function __construct(
    private readonly EntityTypeManagerInterface $entityTypeManager,
    private readonly WorkspaceAutoSave $workspaceAutoSave,
    #[Autowire(service: 'workspaces.operation_factory')]
    private readonly WorkspaceOperationFactory $workspaceOperationFactory,
  ) {}

  /**
   * Whether a workspace takes part in the review process.
   *
   * Only workspaces of core's default provider do: those are the ones people
   * create to stage work. The Main workspace and workspaces a module creates
   * for its own purpose use other providers, and never require review.
   *
   * Reads the stored provider ID rather than loading the provider, so it
   * works while the workspace is being created.
   *
   * @see \Drupal\workspaces\Provider\DefaultWorkspaceProvider
   * @see \Drupal\canvas\Workspace\CanvasMainWorkspaceProvider
   */
  public static function isReviewable(WorkspaceInterface $workspace): bool {
    return $workspace->get('provider')->value === DefaultWorkspaceProvider::getId();
  }

  /**
   * The ID of the workflow a workspace must be approved in, if any.
   *
   * Always NULL for a workspace outside the review process, whatever value is
   * stored.
   *
   * @see ::isReviewable()
   */
  public static function getWorkflowId(WorkspaceInterface $workspace): ?string {
    if (!self::isReviewable($workspace) || !$workspace->hasField('canvas_review_workflow')) {
      return NULL;
    }
    $workflow_id = $workspace->get('canvas_review_workflow')->target_id;
    return \is_string($workflow_id) && $workflow_id !== '' ? $workflow_id : NULL;
  }

  /**
   * The review workflow governing a workspace.
   *
   * NULL when the workspace needs no review, and when the workflow it names
   * no longer exists. The latter still blocks publishing.
   *
   * @see ::isPublishBlocked()
   */
  public function getWorkflow(WorkspaceInterface $workspace): ?WorkflowInterface {
    $workflow_id = self::getWorkflowId($workspace);
    return $workflow_id === NULL ? NULL : $this->loadWorkflow($workflow_id);
  }

  /**
   * Loads a workflow of the workspace review type.
   */
  public function loadWorkflow(string $workflow_id): ?WorkflowInterface {
    if (!$this->entityTypeManager->hasDefinition('workflow')) {
      return NULL;
    }
    $workflow = $this->entityTypeManager->getStorage('workflow')->load($workflow_id);
    if (!$workflow instanceof WorkflowInterface
      || $workflow->getTypePlugin()->getPluginId() !== WorkspaceReviewWorkflowType::PLUGIN_ID) {
      return NULL;
    }
    return $workflow;
  }

  /**
   * The workflows a workspace can be reviewed in.
   *
   * @return \Drupal\workflows\WorkflowInterface[]
   *   Workflows of the workspace review type, keyed and sorted by ID.
   */
  public function getWorkflows(): array {
    if (!$this->entityTypeManager->hasDefinition('workflow')) {
      return [];
    }
    /** @var \Drupal\workflows\WorkflowInterface[] $workflows */
    $workflows = $this->entityTypeManager->getStorage('workflow')->loadByProperties(['type' => WorkspaceReviewWorkflowType::PLUGIN_ID]);
    \ksort($workflows);
    return $workflows;
  }

  /**
   * The workflow new named workspaces are reviewed in.
   *
   * The workflow Canvas ships; when a site deleted it, the first remaining
   * review workflow, so new workspaces do not silently skip review.
   *
   * @return string|null
   *   A workflow ID, or NULL when the site has no review workflow.
   */
  public function getDefaultWorkflowId(): ?string {
    $workflows = $this->getWorkflows();
    if (isset($workflows[WorkspaceReviewWorkflowType::DEFAULT_WORKFLOW_ID])) {
      return WorkspaceReviewWorkflowType::DEFAULT_WORKFLOW_ID;
    }
    $first = \array_key_first($workflows);
    return $first === NULL ? NULL : (string) $first;
  }

  /**
   * The workflow type plugin for a workspace's review workflow.
   */
  private function getWorkflowType(WorkspaceInterface $workspace): ?WorkspaceReviewWorkflowType {
    $workflow = $this->getWorkflow($workspace);
    if ($workflow === NULL) {
      return NULL;
    }
    $type = $workflow->getTypePlugin();
    \assert($type instanceof WorkspaceReviewWorkflowType);
    return $type;
  }

  /**
   * The workspace's current review state ID.
   *
   * @return string|null
   *   A state ID of the workspace's review workflow; NULL when the workspace
   *   has no review workflow.
   */
  public function getStatus(WorkspaceInterface $workspace): ?string {
    $type = $this->getWorkflowType($workspace);
    if ($type === NULL) {
      return NULL;
    }
    $value = $workspace->get('canvas_workspace_status')->value;
    // An empty state, or one the workflow no longer defines, resolves to the
    // initial state, as in content_moderation.
    if (\is_string($value) && $value !== '' && $type->hasState($value)) {
      return $value;
    }
    return $type->getInitialStateId();
  }

  /**
   * The human-readable label of the workspace's current review state.
   *
   * @return string|null
   *   NULL when the workspace has no review workflow.
   */
  public function getStatusLabel(WorkspaceInterface $workspace): ?string {
    $status = $this->getStatus($workspace);
    if ($status === NULL) {
      return NULL;
    }
    return (string) $this->getWorkflowType($workspace)?->getState($status)->label();
  }

  /**
   * Whether the workspace must be approved before it can be published.
   *
   * TRUE when the workspace names a review workflow. Always FALSE for a
   * workspace outside the review process, whatever value is stored.
   */
  public static function requiresReview(WorkspaceInterface $workspace): bool {
    return self::getWorkflowId($workspace) !== NULL;
  }

  /**
   * Whether the workspace's current state counts as approved for publishing.
   *
   * FALSE when the workspace has no review workflow.
   */
  public function isApproved(WorkspaceInterface $workspace): bool {
    $status = $this->getStatus($workspace);
    return $status !== NULL && $this->getWorkflowType($workspace)?->isApprovedState($status) === TRUE;
  }

  /**
   * Whether the workspace sits in its workflow's initial state.
   *
   * TRUE when the workspace has no review workflow: there is no state to
   * demote.
   */
  public function isInitialState(WorkspaceInterface $workspace): bool {
    $type = $this->getWorkflowType($workspace);
    return $type === NULL || $this->getStatus($workspace) === $type->getInitialStateId();
  }

  /**
   * Whether the review gate currently blocks publishing this workspace.
   *
   * A workspace whose review workflow no longer exists cannot be approved,
   * so it stays blocked until it is given another workflow, or none.
   */
  public function isPublishBlocked(WorkspaceInterface $workspace): bool {
    return self::requiresReview($workspace) && !$this->isApproved($workspace);
  }

  /**
   * Whether the workspace has changes that a publish would apply.
   *
   * Counts what core's publish form counts.
   *
   * @see \Drupal\workspaces\Form\WorkspacePublishForm::buildForm()
   * @see \Drupal\canvas_workflows\Form\WorkspaceReviewTransitionForm::offeredTransitions()
   */
  public function hasChanges(WorkspaceInterface $workspace): bool {
    return $this->workspaceOperationFactory->getPublisher($workspace)->getNumberOfChangesOnSource() > 0;
  }

  /**
   * The transitions the account may execute from the current state.
   *
   * @return \Drupal\workflows\TransitionInterface[]
   *   Permitted transitions, keyed by transition ID.
   */
  public function getAvailableTransitions(WorkspaceInterface $workspace, AccountInterface $account): array {
    if (!self::isReviewable($workspace)) {
      return [];
    }
    $workflow = $this->getWorkflow($workspace);
    $type = $this->getWorkflowType($workspace);
    if ($workflow === NULL || $type === NULL) {
      return [];
    }
    $status = $this->getStatus($workspace);
    if ($status === NULL) {
      return [];
    }
    $transitions = $type->getTransitionsForState($status, TransitionInterface::DIRECTION_FROM);
    return \array_filter(
      $transitions,
      fn (TransitionInterface $transition): bool => $account->hasPermission(
        WorkspaceReviewPermissions::transitionPermission((string) $workflow->id(), (string) $transition->id()),
      ),
    );
  }

  /**
   * Executes a workflow transition, enforcing the state machine.
   *
   * @throws \InvalidArgumentException
   *   When the workspace is outside the review process or has no review
   *   workflow, or the transition is unknown or doesn't apply to the current
   *   state.
   * @throws \Drupal\canvas_workflows\WorkspaceReviewAccessException
   *   When the account lacks the transition's permission.
   */
  public function transition(WorkspaceInterface $workspace, string $transition_id, AccountInterface $account): void {
    if (!self::isReviewable($workspace)) {
      throw new \InvalidArgumentException('This workspace is outside the review process.');
    }
    $workflow = $this->getWorkflow($workspace);
    $type = $this->getWorkflowType($workspace);
    if ($workflow === NULL || $type === NULL) {
      throw new \InvalidArgumentException(self::requiresReview($workspace)
        ? 'The review workflow of this workspace no longer exists.'
        : 'This workspace has no review workflow.');
    }
    if (!$type->hasTransition($transition_id)) {
      throw new \InvalidArgumentException(\sprintf('There is no "%s" transition in the "%s" workflow.', $transition_id, (string) $workflow->id()));
    }
    $transition = $type->getTransition($transition_id);
    $status = $this->getStatus($workspace);
    $from_ids = \array_keys($transition->from());
    if (!\in_array($status, $from_ids, TRUE)) {
      throw new \InvalidArgumentException(\sprintf('The "%s" transition does not apply to the "%s" state.', $transition_id, $status));
    }
    if (!$account->hasPermission(WorkspaceReviewPermissions::transitionPermission((string) $workflow->id(), $transition_id))) {
      throw new WorkspaceReviewAccessException(\sprintf('You do not have permission to use the "%s" transition.', (string) $transition->label()));
    }
    $to_id = (string) $transition->to()->id();
    $workspace->set('canvas_workspace_status', $to_id);
    // Leaving an approved state cancels any schedule.
    if (!$type->isApprovedState($to_id)) {
      $workspace->set('canvas_scheduled_publish_at', NULL);
      $workspace->set('canvas_scheduled_publish_by', NULL);
    }
    $workspace->save();
  }

  /**
   * Whether the account may choose the workspace's review workflow.
   */
  public static function canSetWorkflow(WorkspaceInterface $workspace, AccountInterface $account): bool {
    return self::isReviewable($workspace)
      && $workspace->access('update', $account)
      && $workspace->get('canvas_review_workflow')->access('edit', $account);
  }

  /**
   * Sets the workflow a workspace must be approved in, or none.
   *
   * Changing the workflow resets the review state and cancels the schedule.
   *
   * @param \Drupal\workspaces\WorkspaceInterface $workspace
   *   The workspace.
   * @param string|null $workflow_id
   *   The ID of a workflow of the workspace review type; NULL when the
   *   workspace needs no review.
   * @param \Drupal\Core\Session\AccountInterface $account
   *   The account making the change.
   *
   * @throws \InvalidArgumentException
   *   When the workspace is outside the review process, or the workflow is
   *   not a review workflow.
   * @throws \Drupal\canvas_workflows\WorkspaceReviewAccessException
   *   When the account may not choose the workspace's review workflow.
   *
   * @see \Drupal\canvas_workflows\Hook\CanvasWorkflowsHooks::resetReviewOnWorkflowChange()
   */
  public function setWorkflow(WorkspaceInterface $workspace, ?string $workflow_id, AccountInterface $account): void {
    if (!self::isReviewable($workspace)) {
      throw new \InvalidArgumentException('This workspace is outside the review process.');
    }
    if (!self::canSetWorkflow($workspace, $account)) {
      throw new WorkspaceReviewAccessException('You do not have permission to choose the review workflow of this workspace.');
    }
    if ($workflow_id !== NULL && $this->loadWorkflow($workflow_id) === NULL) {
      throw new \InvalidArgumentException(\sprintf('"%s" is not a workspace review workflow.', $workflow_id));
    }
    $workspace->set('canvas_review_workflow', $workflow_id);
    $workspace->save();
  }

  /**
   * Demotes a workspace to its initial state after a staged write.
   *
   * Any staged write past the initial state resets it. Any staged write also
   * cancels a scheduled publish, since an approval covers what was reviewed,
   * not later edits, and a workspace that needs no review can be scheduled. No
   * permission check: the demotion is a side effect of the edit, not an
   * action of the editor.
   */
  public function demoteOnStagedWrite(WorkspaceInterface $workspace): void {
    // Publish-time staging isn't an editorial write and must not demote the
    // state the publish is gated on.
    if ($this->workspaceAutoSave->isPublishTimeStaging()) {
      return;
    }
    $changed = FALSE;
    $type = $this->getWorkflowType($workspace);
    if ($type !== NULL && !$this->isInitialState($workspace)) {
      $workspace->set('canvas_workspace_status', $type->getInitialStateId());
      $changed = TRUE;
    }
    // A schedule can exist without review (a workspace that needs none), so it
    // is cancelled whatever the state.
    foreach (['canvas_scheduled_publish_at', 'canvas_scheduled_publish_by'] as $field_name) {
      if (!$workspace->get($field_name)->isEmpty()) {
        $workspace->set($field_name, NULL);
        $changed = TRUE;
      }
    }
    if ($changed) {
      $workspace->save();
    }
  }

}
