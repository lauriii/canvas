<?php

declare(strict_types=1);

namespace Drupal\canvas_workflows\Hook;

use Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave;
use Drupal\canvas_workflows\Form\WorkspaceReviewTransitionForm;
use Drupal\canvas_workflows\Plugin\EntityReferenceSelection\WorkspaceReviewWorkflowSelection;
use Drupal\canvas_workflows\WorkspaceReview;
use Drupal\Core\Access\AccessResult;
use Drupal\Core\Access\AccessResultInterface;
use Drupal\Core\Entity\ContentEntityInterface;
use Drupal\Core\Entity\Display\EntityViewDisplayInterface;
use Drupal\Core\Entity\EntityInterface;
use Drupal\Core\Entity\EntityTypeInterface;
use Drupal\Core\Field\BaseFieldDefinition;
use Drupal\Core\Field\FieldDefinitionInterface;
use Drupal\Core\Field\FieldItemListInterface;
use Drupal\Core\Form\FormStateInterface;
use Drupal\Core\Hook\Attribute\Hook;
use Drupal\Core\Hook\Order\OrderAfter;
use Drupal\Core\Session\AccountInterface;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Drupal\workspaces\Hook\EntityOperations;
use Drupal\workspaces\WorkspaceInformationInterface;
use Drupal\workspaces\WorkspaceInterface;
use Drupal\workspaces\WorkspaceManagerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * Hook implementations for the Canvas Workflows module.
 *
 * Adds the review and scheduling base fields to workspaces, restricts who may
 * choose a workspace's review workflow, exposes review state in the workspace
 * API, demotes review state on staged writes, resets it when the review
 * workflow changes, and adds the review state and transitions to the core
 * Workspaces UI.
 *
 * @see \Drupal\canvas_workflows\WorkspaceReview
 * @see \Drupal\canvas_workflows\WorkspaceScheduledPublish
 */
final class CanvasWorkflowsHooks {

  public function __construct(
    private readonly WorkspaceReview $workspaceReview,
    private readonly AccountInterface $currentUser,
    #[Autowire(service: 'workspaces.manager')]
    private readonly WorkspaceManagerInterface $workspaceManager,
    #[Autowire(service: 'workspaces.information')]
    private readonly WorkspaceInformationInterface $workspaceInformation,
    private readonly WorkspaceAutoSave $workspaceAutoSave,
  ) {}

  /**
   * Implements hook_entity_presave().
   *
   * Demotes the active workspace when a save made outside Canvas stages work
   * in it (node forms, workspace_config rows). Canvas's own staged writes
   * demote via hook_canvas_workspace_staged_write() instead, which is only
   * invoked when the staged content changed.
   *
   * Runs after Workspaces has marked the save as a pending revision.
   *
   * @see \Drupal\canvas_workflows\WorkspaceReview::demoteOnStagedWrite()
   * @see ::workspaceStagedWrite()
   */
  #[Hook('entity_presave', order: new OrderAfter(classesAndMethods: [[EntityOperations::class, 'entityPresave']]))]
  public function demoteReviewStateOnStagedWrite(EntityInterface $entity): void {
    // Demotion saves the workspace itself, which re-enters this hook.
    if ($entity instanceof WorkspaceInterface) {
      return;
    }
    if (!$entity instanceof ContentEntityInterface || $entity->isSyncing()) {
      return;
    }
    if ($this->workspaceAutoSave->isStagingWriteOf($entity)) {
      return;
    }
    if (!$this->workspaceManager->hasActiveWorkspace()) {
      return;
    }
    // Only writes the workspace captures: tracked entity types and
    // workspace_config rows.
    if (!$this->workspaceInformation->isEntitySupported($entity)
      && $entity->getEntityTypeId() !== 'workspace_config') {
      return;
    }
    /** @var \Drupal\workspaces\WorkspaceInterface $active */
    $active = $this->workspaceManager->getActiveWorkspace();
    $this->workspaceStagedWrite($active);
  }

  /**
   * Implements hook_canvas_workspace_normalize_alter().
   *
   * Adds the review workflow and state, the current user's available
   * transitions, and the schedule. A workspace without a review workflow has
   * no state: `status` and `statusLabel` are NULL.
   *
   * @param array<string, mixed> $normalized
   *   The normalized workspace.
   */
  #[Hook('canvas_workspace_normalize_alter')]
  public function workspaceNormalizeAlter(array &$normalized, WorkspaceInterface $workspace): void {
    $scheduled_at = $workspace->get('canvas_scheduled_publish_at')->value;
    $normalized += [
      'status' => $this->workspaceReview->getStatus($workspace),
      'statusLabel' => $this->workspaceReview->getStatusLabel($workspace),
      'statusIsApproved' => $this->workspaceReview->isApproved($workspace),
      'statusIsInitial' => $this->workspaceReview->isInitialState($workspace),
      'requireReview' => WorkspaceReview::requiresReview($workspace),
      'reviewWorkflow' => WorkspaceReview::getWorkflowId($workspace),
      'canSetReviewWorkflow' => WorkspaceReview::canSetWorkflow($workspace, $this->currentUser),
      'availableTransitions' => \array_values(\array_map(
        static fn ($transition): array => [
          'id' => (string) $transition->id(),
          'label' => (string) $transition->label(),
        ],
        $this->workspaceReview->getAvailableTransitions($workspace, $this->currentUser),
      )),
      'scheduledPublishAt' => $scheduled_at !== NULL ? (int) $scheduled_at : NULL,
      'scheduledPublishError' => $workspace->get('canvas_scheduled_publish_error')->value,
    ];
  }

  /**
   * Implements hook_canvas_workspace_staged_write().
   *
   * Any Canvas staged write or discard demotes the workspace: an approval
   * covers what was reviewed, not later edits.
   *
   * @see \Drupal\canvas_workflows\WorkspaceReview::demoteOnStagedWrite()
   * @see hook_canvas_workspace_staged_write()
   */
  #[Hook('canvas_workspace_staged_write')]
  public function workspaceStagedWrite(WorkspaceInterface $workspace): void {
    // The base fields are missing mid-install.
    if ($workspace->hasField('canvas_workspace_status')) {
      $this->workspaceReview->demoteOnStagedWrite($workspace);
    }
  }

  /**
   * Implements hook_entity_base_field_info().
   *
   * @return array<string, \Drupal\Core\Field\BaseFieldDefinition>
   */
  #[Hook('entity_base_field_info')]
  public static function entityBaseFieldInfo(EntityTypeInterface $entity_type): array {
    if ($entity_type->id() !== 'workspace') {
      return [];
    }
    $fields = [];
    // No stored defaults: a workspace row only holds values this module
    // wrote, so a workspace outside the review process stores no review data.
    // Values that are stored do not block the uninstall: core moves them
    // aside and purges them.
    // @see \Drupal\Core\Field\FieldStorageDefinitionListener::onFieldStorageDefinitionDelete()
    //
    // A state ID of the workspace's review workflow; a plain string because
    // the workflow defines the valid values. Empty resolves to the initial
    // state.
    // @see \Drupal\canvas_workflows\WorkspaceReview::getStatus()
    $fields['canvas_workspace_status'] = BaseFieldDefinition::create('string')
      ->setLabel(new TranslatableMarkup('Review state'))
      ->setDescription(new TranslatableMarkup('The Canvas review state of the workspace.'));

    // Empty means the workspace needs no review.
    // @see \Drupal\canvas_workflows\WorkspaceReview::requiresReview()
    $fields['canvas_review_workflow'] = BaseFieldDefinition::create('entity_reference')
      ->setLabel(new TranslatableMarkup('Review workflow'))
      ->setDescription(new TranslatableMarkup('The workflow the workspace must be approved in before it can be published. Select "None" to publish without review. Changing the workflow resets the review state and cancels a scheduled publish.'))
      ->setSetting('target_type', 'workflow')
      ->setSetting('handler', WorkspaceReviewWorkflowSelection::PLUGIN_ID)
      ->setDefaultValueCallback(static::class . '::defaultReviewWorkflow')
      ->setDisplayOptions('form', [
        'type' => 'options_select',
        'weight' => 20,
      ])
      ->setDisplayConfigurable('form', TRUE);

    $fields['canvas_scheduled_publish_at'] = BaseFieldDefinition::create('timestamp')
      ->setLabel(new TranslatableMarkup('Scheduled publish time'))
      ->setDescription(new TranslatableMarkup('When set, cron publishes the workspace at this time.'));

    $fields['canvas_scheduled_publish_by'] = BaseFieldDefinition::create('entity_reference')
      ->setLabel(new TranslatableMarkup('Scheduled by'))
      ->setDescription(new TranslatableMarkup('The user who scheduled the publish; cron publishes on their behalf.'))
      ->setSetting('target_type', 'user');

    $fields['canvas_scheduled_publish_error'] = BaseFieldDefinition::create('string_long')
      ->setLabel(new TranslatableMarkup('Last scheduled publish error'))
      ->setDescription(new TranslatableMarkup('The failure that cancelled the most recent scheduled publish.'));

    return $fields;
  }

  /**
   * Implements hook_entity_field_access().
   *
   * Core grants workspace `update` and `publish` access through the same
   * permissions, so every user who may publish a workspace may also edit it.
   * Editing `canvas_review_workflow` therefore needs its own permission;
   * without it the field keeps its default. It is never editable on a
   * workspace outside the review process.
   *
   * The other fields this module adds are never editable: only this module
   * writes them, after its own access checks. Otherwise a write-enabled entity
   * API would let any workspace editor approve a workspace or schedule a
   * publish as another user.
   *
   * @see ::defaultReviewWorkflow()
   * @see \Drupal\workspaces\Provider\WorkspaceProviderBase::checkAccess()
   */
  #[Hook('entity_field_access')]
  public static function entityFieldAccess(string $operation, FieldDefinitionInterface $field_definition, AccountInterface $account, ?FieldItemListInterface $items = NULL): AccessResultInterface {
    if ($operation !== 'edit' || $field_definition->getTargetEntityTypeId() !== 'workspace') {
      return AccessResult::neutral();
    }
    $field_name = $field_definition->getName();
    if (\in_array($field_name, [
      'canvas_workspace_status',
      'canvas_scheduled_publish_at',
      'canvas_scheduled_publish_by',
      'canvas_scheduled_publish_error',
    ], TRUE)) {
      return AccessResult::forbidden('Only canvas_workflows writes this field.');
    }
    if ($field_name !== 'canvas_review_workflow') {
      return AccessResult::neutral();
    }
    $workspace = $items?->getEntity();
    if ($workspace instanceof WorkspaceInterface && !WorkspaceReview::isReviewable($workspace)) {
      return AccessResult::forbidden('This workspace is outside the review process.')
        ->addCacheableDependency($workspace);
    }
    return AccessResult::forbiddenIf(!$account->hasPermission(WorkspaceReview::ADMIN_PERMISSION), \sprintf("The '%s' permission is required.", WorkspaceReview::ADMIN_PERMISSION))
      ->cachePerPermissions();
  }

  /**
   * Implements hook_ENTITY_TYPE_view() for workspaces.
   *
   * Adds the review form. The page needs only `view` access, so reviewers who
   * may not publish can use it.
   *
   * @param array<string, mixed> $build
   *   The render array of the workspace.
   *
   * @see \Drupal\canvas_workflows\Form\WorkspaceReviewTransitionForm
   */
  #[Hook('workspace_view')]
  public static function workspaceView(array &$build, WorkspaceInterface $workspace, EntityViewDisplayInterface $display, string $view_mode): void {
    if ($view_mode !== 'full' || !WorkspaceReview::requiresReview($workspace)) {
      return;
    }
    $build[WorkspaceReviewTransitionForm::ELEMENTS_KEY] = [
      '#lazy_builder' => [WorkspaceReviewTransitionForm::class . '::lazyBuilder', [(string) $workspace->id()]],
      '#create_placeholder' => TRUE,
      '#weight' => -10,
    ];
  }

  /**
   * Implements hook_form_FORM_ID_alter() for core's workspace publish form.
   *
   * Adds the review elements, and disables the publish button while the
   * review gate blocks publishing.
   *
   * @param array<string, mixed> $form
   *   The form.
   *
   * @see \Drupal\workspaces\Form\WorkspacePublishForm
   * @see \Drupal\canvas_workflows\Form\WorkspaceReviewTransitionForm::attachTo()
   * @see \Drupal\canvas_workflows\EventSubscriber\WorkspaceReviewPublishSubscriber::onPrePublish()
   */
  #[Hook('form_workspace_publish_form_alter')]
  public function workspacePublishFormAlter(array &$form, FormStateInterface $form_state): void {
    $workspace = $form_state->getBuildInfo()['args'][0] ?? NULL;
    if (!$workspace instanceof WorkspaceInterface) {
      return;
    }
    // An initial-state workspace without changes needs no review UI: the form
    // already says there is nothing to publish.
    WorkspaceReviewTransitionForm::attachTo($form, $workspace, $this->workspaceReview, $this->currentUser, quiet_when_initial: TRUE);
    if (!$this->workspaceReview->isPublishBlocked($workspace) || !$this->workspaceReview->hasChanges($workspace)) {
      return;
    }
    $form['actions']['submit']['#disabled'] = TRUE;
    // A missing review workflow has its own message.
    if ($this->workspaceReview->getWorkflow($workspace) !== NULL) {
      $form[WorkspaceReviewTransitionForm::ELEMENTS_KEY]['blocked'] = [
        '#type' => 'html_tag',
        '#tag' => 'p',
        '#value' => new TranslatableMarkup('This workspace requires review: it must be approved before it can be published.'),
      ];
    }
  }

  /**
   * Implements hook_ENTITY_TYPE_presave() for workspaces.
   *
   * A review state belongs to the workflow it was reached in, and two
   * workflows can share a state ID. So a workspace whose review workflow
   * changes starts over in the new workflow's initial state. Its schedule is
   * cancelled: the approval it relied on is gone.
   */
  #[Hook('workspace_presave')]
  public static function resetReviewOnWorkflowChange(WorkspaceInterface $workspace): void {
    $original = $workspace->getOriginal();
    // The base fields are missing mid-install.
    if (!$original instanceof WorkspaceInterface || !$workspace->hasField('canvas_review_workflow')) {
      return;
    }
    if ($workspace->get('canvas_review_workflow')->target_id === $original->get('canvas_review_workflow')->target_id) {
      return;
    }
    $workspace->set('canvas_workspace_status', NULL);
    $workspace->set('canvas_scheduled_publish_at', NULL);
    $workspace->set('canvas_scheduled_publish_by', NULL);
  }

  /**
   * Default value callback for `canvas_review_workflow`.
   *
   * Workspaces in the review process are reviewed in the default workflow;
   * other workspaces, such as the Main workspace, never are. The install hook
   * gives the workspaces in the review process that already exist the same
   * default, since they store no value.
   *
   * Referenced by name in the field definition.
   *
   * @return array<int, array<string, string>>
   *
   * @see \Drupal\canvas_workflows\WorkspaceReview::getDefaultWorkflowId()
   */
  // @phpstan-ignore shipmonk.deadMethod
  public static function defaultReviewWorkflow(WorkspaceInterface $workspace): array {
    // A workspace outside the review process stores nothing. The provider is
    // set first: it is a core base field, and the fields this module adds
    // come after it.
    // @see \Drupal\canvas_workflows\WorkspaceReview::isReviewable()
    if (!WorkspaceReview::isReviewable($workspace)) {
      return [];
    }
    $workflow_id = \Drupal::service(WorkspaceReview::class)->getDefaultWorkflowId();
    return $workflow_id === NULL ? [] : [['target_id' => $workflow_id]];
  }

}
