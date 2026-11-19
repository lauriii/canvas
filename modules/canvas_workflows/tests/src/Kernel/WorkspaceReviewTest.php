<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas_workflows\Kernel;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\AutoSave\Workspace\AutoSaveWorkspace;
use Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave;
use Drupal\canvas\Entity\JavaScriptComponent;
use Drupal\canvas_workflows\Plugin\WorkflowType\WorkspaceReviewWorkflowType;
use Drupal\canvas_workflows\WorkspaceReview;
use Drupal\canvas_workflows\WorkspaceReviewAccessException;
use Drupal\canvas_workflows\WorkspaceReviewPermissions;
use Drupal\canvas_workflows\WorkspaceScheduledPublish;
use Drupal\Component\Datetime\TimeInterface;
use Drupal\Core\Access\CsrfRequestHeaderAccessCheck;
use Drupal\Core\Access\CsrfTokenGenerator;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Session\AccountProxyInterface;
use Drupal\Core\Session\SessionConfigurationInterface;
use Drupal\Core\Url;
use Drupal\entity_test\Entity\EntityTestMulRevPub;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\Tests\canvas\Kernel\Traits\RequestTrait;
use Drupal\Tests\user\Traits\UserCreationTrait;
use Drupal\user\Entity\User;
use Drupal\workflows\Entity\Workflow;
use Drupal\workspaces\Entity\Workspace;
use Drupal\workspaces\WorkspaceManagerInterface;
use Drupal\workspaces\WorkspacePublishException;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\ConflictHttpException;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

/**
 * The workspace review workflow and scheduled publishing.
 *
 * @coversDefaultClass \Drupal\canvas_workflows\WorkspaceReview
 */
#[Group('canvas')]
#[Group('canvas_workflows')]
final class WorkspaceReviewTest extends CanvasKernelTestBase {

  use RequestTrait;
  use UserCreationTrait;

  protected static $modules = [
    'field',
    'entity_test',
    'workflows',
    // A workflow type that is not the workspace review type.
    'workflow_type_test',
    'canvas_workflows',
  ];

  protected function setUp(): void {
    parent::setUp();
    // The shipped review workflow.
    $this->installConfig(['canvas_workflows']);
    // Entity saves inside a workspace need path_alias storage.
    $this->installEntitySchema('path_alias');
    $this->installEntitySchema('user');
    $this->installEntitySchema('entity_test_mulrevpub');

    $admin = $this->createUser([
      'administer workspaces',
      self::transitionPermission('submit_for_review'),
      self::transitionPermission('approve'),
      self::transitionPermission('send_back'),
      // Scheduled publish runs the pipeline's update access checks as this
      // user.
      'administer entity_test content',
    ]);
    self::assertInstanceOf(User::class, $admin);
    $this->setCurrentUser($admin);

    Workspace::create([
      'id' => 'campaign',
      'label' => 'Campaign',
      'uid' => (int) $admin->id(),
    ])->save();
  }

  private static function transitionPermission(string $transition_id): string {
    return WorkspaceReviewPermissions::transitionPermission(WorkspaceReviewWorkflowType::DEFAULT_WORKFLOW_ID, $transition_id);
  }

  private function review(): WorkspaceReview {
    $review = $this->container->get(WorkspaceReview::class);
    self::assertInstanceOf(WorkspaceReview::class, $review);
    return $review;
  }

  private function campaign(): Workspace {
    $workspace = $this->container->get(EntityTypeManagerInterface::class)->getStorage('workspace')->loadUnchanged('campaign');
    self::assertInstanceOf(Workspace::class, $workspace);
    return $workspace;
  }

  /**
   * Named workspaces are reviewed by default; other providers' never are.
   */
  public function testReviewWorkflowDefaults(): void {
    $main = Workspace::load(AutoSaveWorkspace::ID);
    self::assertNotNull($main);
    self::assertTrue($main->get('canvas_review_workflow')->isEmpty());
    self::assertFalse($this->review()->requiresReview($main));
    self::assertFalse($this->review()->isPublishBlocked($main));
    // Main has no edit form, so its review is off whatever a value says.
    $main->set('canvas_review_workflow', WorkspaceReviewWorkflowType::DEFAULT_WORKFLOW_ID);
    self::assertFalse($this->review()->requiresReview($main));
    self::assertNull($this->review()->getWorkflow($main));
    self::assertFalse($this->review()->isPublishBlocked($main));

    $named = Workspace::create(['id' => 'implicit', 'label' => 'Implicit']);
    $named->save();
    self::assertSame(WorkspaceReviewWorkflowType::DEFAULT_WORKFLOW_ID, $named->get('canvas_review_workflow')->target_id);
    self::assertTrue($this->review()->requiresReview($named));
    self::assertTrue($this->review()->isPublishBlocked($named));
    self::assertEntityIsValid($named);

    // The field only accepts workflows of the review type.
    Workflow::create(['id' => 'other_type', 'label' => 'Other type', 'type' => 'workflow_type_test'])->save();
    $named->set('canvas_review_workflow', 'other_type');
    self::assertSame(['canvas_review_workflow.0.target_id'], \array_map(static fn ($violation): string => $violation->getPropertyPath(), \iterator_to_array($named->validate())));
    $named->set('canvas_review_workflow', WorkspaceReviewWorkflowType::DEFAULT_WORKFLOW_ID);

    // A workspace without a review workflow needs no review: it has no review
    // state and no transitions, and publishing is not gated.
    $no_review = Workspace::create(['id' => 'no_review', 'label' => 'No review', 'canvas_review_workflow' => NULL]);
    $no_review->save();
    self::assertFalse($this->review()->requiresReview($no_review));
    self::assertNull($this->review()->getStatus($no_review));
    self::assertNull($this->review()->getStatusLabel($no_review));
    self::assertFalse($this->review()->isApproved($no_review));
    self::assertTrue($this->review()->isInitialState($no_review));
    self::assertFalse($this->review()->isPublishBlocked($no_review));
    $admin = $this->container->get(AccountProxyInterface::class);
    self::assertSame([], $this->review()->getAvailableTransitions($no_review, $admin));
    try {
      $this->review()->transition($no_review, 'submit_for_review', $admin);
      $this->fail('A workspace without a review workflow has no transitions.');
    }
    catch (\InvalidArgumentException $e) {
      self::assertSame('This workspace has no review workflow.', $e->getMessage());
    }

    // Core grants edit and publish access to a workspace together, so
    // choosing the review workflow needs its own permission. Without it a new
    // workspace keeps the default. Entity form displays hide a field the
    // user may not edit.
    // @see \Drupal\Core\Entity\Entity\EntityFormDisplay::buildForm()
    $editor = $this->createUser(['create workspace', 'edit any workspace']);
    self::assertInstanceOf(User::class, $editor);
    $review_admin = $this->createUser(['edit any workspace', WorkspaceReview::ADMIN_PERMISSION]);
    self::assertInstanceOf(User::class, $review_admin);
    self::assertTrue($named->access('update', $editor));
    self::assertFalse($named->get('canvas_review_workflow')->access('edit', $editor));
    self::assertFalse(Workspace::create()->get('canvas_review_workflow')->access('edit', $editor));
    self::assertTrue($named->get('canvas_review_workflow')->access('edit', $review_admin));
    self::assertFalse(WorkspaceReview::canSetWorkflow($named, $editor));
    self::assertTrue(WorkspaceReview::canSetWorkflow($named, $review_admin));
    self::assertFalse(WorkspaceReview::canSetWorkflow($main, $review_admin));

    // A workspace a module keeps for its own purpose, such as an automated
    // sync, uses its own provider. Like Main, it is outside the review
    // process: it gets no default workflow, ignores a stored one, and its
    // workflow cannot be chosen. Core saves it without the provider being
    // registered.
    $sync = Workspace::create(['id' => 'sync', 'label' => 'Sync', 'provider' => 'test']);
    $sync->save();
    self::assertFalse(WorkspaceReview::isReviewable($sync));
    self::assertTrue(WorkspaceReview::isReviewable($named));
    self::assertTrue($sync->get('canvas_review_workflow')->isEmpty());
    $sync->set('canvas_review_workflow', WorkspaceReviewWorkflowType::DEFAULT_WORKFLOW_ID);
    self::assertFalse($this->review()->requiresReview($sync));
    self::assertNull($this->review()->getWorkflow($sync));
    self::assertNull($this->review()->getStatus($sync));
    self::assertFalse($this->review()->isPublishBlocked($sync));
    self::assertSame([], $this->review()->getAvailableTransitions($sync, $admin));
    self::assertFalse($sync->get('canvas_review_workflow')->access('edit', $review_admin));
    self::assertFalse(WorkspaceReview::canSetWorkflow($sync, $review_admin));
    foreach ([
      fn () => $this->review()->transition($sync, 'submit_for_review', $admin),
      fn () => $this->review()->setWorkflow($sync, NULL, $review_admin),
    ] as $call) {
      try {
        $call();
        $this->fail('A workspace outside the review process is refused.');
      }
      catch (\InvalidArgumentException $e) {
        self::assertSame('This workspace is outside the review process.', $e->getMessage());
      }
    }
    // The fields only this module writes are editable by no one, so an entity
    // API cannot approve a workspace or schedule a publish as another user.
    foreach ([
      'canvas_workspace_status',
      'canvas_scheduled_publish_at',
      'canvas_scheduled_publish_by',
      'canvas_scheduled_publish_error',
    ] as $field_name) {
      self::assertFalse($named->get($field_name)->access('edit', $editor), $field_name);
      self::assertFalse($named->get($field_name)->access('edit', $review_admin), $field_name);
    }
    // Core's own fields are not restricted.
    self::assertTrue($named->get('uid')->access('edit', $editor));

    // A site that deleted the shipped workflow reviews new workspaces in the
    // first workflow that remains, and in none when there is no workflow.
    self::assertSame(WorkspaceReviewWorkflowType::DEFAULT_WORKFLOW_ID, $this->review()->getDefaultWorkflowId());
    foreach (['zebra', 'legal'] as $id) {
      Workflow::create(['id' => $id, 'label' => $id, 'type' => WorkspaceReviewWorkflowType::PLUGIN_ID])->save();
    }
    self::assertSame(['canvas_workspace_review', 'legal', 'zebra'], \array_keys($this->review()->getWorkflows()));
    $workflow_storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage('workflow');
    $workflow_storage->load(WorkspaceReviewWorkflowType::DEFAULT_WORKFLOW_ID)?->delete();
    self::assertSame('legal', $this->review()->getDefaultWorkflowId());
    self::assertSame('legal', Workspace::create(['id' => 'later'])->get('canvas_review_workflow')->target_id);
    $workflow_storage->delete($workflow_storage->loadMultiple(['legal', 'zebra']));
    self::assertNull($this->review()->getDefaultWorkflowId());
    self::assertTrue(Workspace::create(['id' => 'latest'])->get('canvas_review_workflow')->isEmpty());

    // A workspace whose review workflow no longer exists cannot be approved,
    // so it cannot be published until it is given another workflow, or none.
    $orphan = $this->campaign();
    self::assertTrue($this->review()->requiresReview($orphan));
    self::assertNull($this->review()->getWorkflow($orphan));
    self::assertNull($this->review()->getStatus($orphan));
    self::assertTrue($this->review()->isPublishBlocked($orphan));
    try {
      $orphan->publish();
      $this->fail('A workspace whose review workflow is gone must not publish.');
    }
    catch (WorkspacePublishException $e) {
      self::assertStringContainsString('its review workflow "canvas_workspace_review" no longer exists', $e->getMessage());
    }
    $this->review()->setWorkflow($orphan, NULL, $review_admin);
    self::assertFalse($this->review()->isPublishBlocked($this->campaign()));
  }

  /**
   * Transitions are permission-gated and follow the workflow's state machine.
   */
  public function testTransitions(): void {
    $review = $this->review();
    $submitter = $this->createUser([self::transitionPermission('submit_for_review')]);
    $approver = $this->createUser([
      self::transitionPermission('approve'),
      self::transitionPermission('send_back'),
    ]);
    self::assertInstanceOf(User::class, $submitter);
    self::assertInstanceOf(User::class, $approver);

    // The Main workspace is outside the review process.
    $main = Workspace::load(AutoSaveWorkspace::ID);
    self::assertNotNull($main);
    self::assertSame([], $review->getAvailableTransitions($main, $submitter));
    try {
      $review->transition($main, 'submit_for_review', $submitter);
      $this->fail('Main cannot be sent for review.');
    }
    catch (\InvalidArgumentException) {
    }

    // A transition the workflow does not define is rejected.
    try {
      $review->transition($this->campaign(), 'promote', $approver);
      $this->fail('An unknown transition must be rejected.');
    }
    catch (\InvalidArgumentException) {
    }

    // "approve" does not apply to the draft state.
    try {
      $review->transition($this->campaign(), 'approve', $approver);
      $this->fail('draft → approved must be rejected.');
    }
    catch (\InvalidArgumentException) {
    }

    // Available transitions are filtered by permission.
    self::assertSame(['submit_for_review'], \array_keys($review->getAvailableTransitions($this->campaign(), $submitter)));
    self::assertSame([], \array_keys($review->getAvailableTransitions($this->campaign(), $approver)));
    try {
      $review->transition($this->campaign(), 'submit_for_review', $approver);
      $this->fail('Submitting without the transition permission must be rejected.');
    }
    catch (WorkspaceReviewAccessException) {
    }
    $review->transition($this->campaign(), 'submit_for_review', $submitter);
    self::assertSame(WorkspaceReview::STATUS_IN_REVIEW, $review->getStatus($this->campaign()));
    self::assertSame('In review', $review->getStatusLabel($this->campaign()));

    // Approving requires the approve transition's permission.
    try {
      $review->transition($this->campaign(), 'approve', $submitter);
      $this->fail('Approving without the transition permission must be rejected.');
    }
    catch (WorkspaceReviewAccessException) {
    }
    $review->transition($this->campaign(), 'approve', $approver);
    self::assertSame(WorkspaceReview::STATUS_APPROVED, $review->getStatus($this->campaign()));
    self::assertTrue($review->isApproved($this->campaign()));
    self::assertFalse($review->isPublishBlocked($this->campaign()));

    // Leaving the approved state cancels the schedule.
    $workspace = $this->campaign();
    $workspace->set('canvas_scheduled_publish_at', \time() + 1000);
    $workspace->save();
    $review->transition($this->campaign(), 'send_back', $approver);
    self::assertSame(WorkspaceReview::STATUS_DRAFT, $review->getStatus($this->campaign()));
    self::assertNull($this->campaign()->get('canvas_scheduled_publish_at')->value);
  }

  /**
   * A site-defined workflow of the review type drives the review process.
   */
  public function testCustomWorkflow(): void {
    Workflow::create([
      'id' => 'legal',
      'label' => 'Legal review',
      'type' => WorkspaceReviewWorkflowType::PLUGIN_ID,
      'type_settings' => [
        'states' => [
          'open' => ['label' => 'Open', 'weight' => 0, 'approved_for_publish' => FALSE],
          'signed_off' => ['label' => 'Signed off', 'weight' => 1, 'approved_for_publish' => TRUE],
        ],
        'transitions' => [
          'sign_off' => ['label' => 'Sign off', 'from' => ['open'], 'to' => 'signed_off', 'weight' => 0],
          'reopen' => ['label' => 'Reopen', 'from' => ['signed_off'], 'to' => 'open', 'weight' => 1],
        ],
        'initial_state' => 'open',
      ],
    ])->save();
    // "legal" shares the "approved" state ID with the shipped workflow, but
    // not its meaning.
    $legal = Workflow::load('legal');
    self::assertInstanceOf(Workflow::class, $legal);
    $legal->getTypePlugin()->addState('approved', 'Approved by marketing');
    $legal->save();

    $review = $this->review();
    $review_admin = $this->createUser(['edit any workspace', WorkspaceReview::ADMIN_PERMISSION]);
    self::assertInstanceOf(User::class, $review_admin);
    $editor = $this->createUser(['edit any workspace']);
    self::assertInstanceOf(User::class, $editor);

    // Choosing a workspace's review workflow needs the admin permission, and
    // a workflow of the review type.
    try {
      $review->setWorkflow($this->campaign(), 'legal', $editor);
      $this->fail('Choosing a review workflow needs the admin permission.');
    }
    catch (WorkspaceReviewAccessException) {
    }
    Workflow::create(['id' => 'other_type', 'label' => 'Other type', 'type' => 'workflow_type_test'])->save();
    foreach (['nope', 'other_type'] as $not_a_review_workflow) {
      try {
        $review->setWorkflow($this->campaign(), $not_a_review_workflow, $review_admin);
        $this->fail("$not_a_review_workflow is not a review workflow.");
      }
      catch (\InvalidArgumentException) {
      }
    }
    $main = Workspace::load(AutoSaveWorkspace::ID);
    self::assertNotNull($main);
    try {
      $review->setWorkflow($main, 'legal', $review_admin);
      $this->fail('Main has no review workflow.');
    }
    catch (\InvalidArgumentException) {
    }
    self::assertSame(WorkspaceReviewWorkflowType::DEFAULT_WORKFLOW_ID, WorkspaceReview::getWorkflowId($this->campaign()));

    // An approved, scheduled workspace starts over when its workflow changes:
    // the approval was given in the other workflow.
    $workspace = $this->campaign();
    $workspace->set('canvas_workspace_status', WorkspaceReview::STATUS_APPROVED);
    $workspace->set('canvas_scheduled_publish_at', \time() + 1000);
    $workspace->set('canvas_scheduled_publish_by', 1);
    $workspace->save();
    self::assertTrue($review->isApproved($this->campaign()));
    $review->setWorkflow($this->campaign(), 'legal', $review_admin);
    self::assertSame('legal', WorkspaceReview::getWorkflowId($this->campaign()));
    self::assertTrue($this->campaign()->get('canvas_workspace_status')->isEmpty());
    self::assertNull($this->campaign()->get('canvas_scheduled_publish_at')->value);
    self::assertNull($this->campaign()->get('canvas_scheduled_publish_by')->target_id);
    self::assertSame('open', $review->getStatus($this->campaign()));
    self::assertTrue($review->isInitialState($this->campaign()));
    self::assertSame('Open', $review->getStatusLabel($this->campaign()));
    self::assertTrue($review->isPublishBlocked($this->campaign()));

    $signer = $this->createUser([WorkspaceReviewPermissions::transitionPermission('legal', 'sign_off')]);
    self::assertInstanceOf(User::class, $signer);
    $review->transition($this->campaign(), 'sign_off', $signer);
    self::assertSame('signed_off', $review->getStatus($this->campaign()));
    self::assertSame('Signed off', $review->getStatusLabel($this->campaign()));
    self::assertTrue($review->isApproved($this->campaign()));
    self::assertFalse($review->isPublishBlocked($this->campaign()));

    // A staged-write demotion returns to the custom workflow's initial state.
    $review->demoteOnStagedWrite($this->campaign());
    self::assertSame('open', $review->getStatus($this->campaign()));
  }

  /**
   * A workflow or state a workspace uses cannot be deleted.
   */
  public function testWorkflowInUseCannotBeDeleted(): void {
    $settings = [
      'states' => [
        'open' => ['label' => 'Open', 'weight' => 0, 'approved_for_publish' => FALSE],
        'signed_off' => ['label' => 'Signed off', 'weight' => 1, 'approved_for_publish' => TRUE],
      ],
      'transitions' => [
        'sign_off' => ['label' => 'Sign off', 'from' => ['open'], 'to' => 'signed_off', 'weight' => 0],
      ],
      'initial_state' => 'open',
    ];
    foreach (['legal', 'unused'] as $id) {
      Workflow::create([
        'id' => $id,
        'label' => $id,
        'type' => WorkspaceReviewWorkflowType::PLUGIN_ID,
        'type_settings' => $settings,
      ])->save();
    }
    $workflow_storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage('workflow');
    $shipped = $workflow_storage->load(WorkspaceReviewWorkflowType::DEFAULT_WORKFLOW_ID);
    $legal = $workflow_storage->load('legal');
    $unused = $workflow_storage->load('unused');
    self::assertInstanceOf(Workflow::class, $shipped);
    self::assertInstanceOf(Workflow::class, $legal);
    self::assertInstanceOf(Workflow::class, $unused);

    // New named workspaces use the shipped workflow.
    self::assertTrue($shipped->getTypePlugin()->workflowHasData($shipped));
    self::assertFalse($legal->getTypePlugin()->workflowHasData($legal));
    self::assertFalse($unused->getTypePlugin()->workflowHasData($unused));

    $workspace = $this->campaign();
    $workspace->set('canvas_review_workflow', 'legal');
    $workspace->save();
    self::assertFalse($shipped->getTypePlugin()->workflowHasData($shipped));
    $workspace->set('canvas_workspace_status', 'signed_off');
    $workspace->save();
    self::assertTrue($legal->getTypePlugin()->workflowHasData($legal));
    self::assertFalse($unused->getTypePlugin()->workflowHasData($unused));
    $plugin = $legal->getTypePlugin();
    self::assertTrue($plugin->workflowStateHasData($legal, $plugin->getState('signed_off')));
    self::assertFalse($plugin->workflowStateHasData($legal, $plugin->getState('open')));

    // A workspace in a shipped state keeps that state in use.
    $workspace = $this->campaign();
    $workspace->set('canvas_review_workflow', WorkspaceReviewWorkflowType::DEFAULT_WORKFLOW_ID);
    $workspace->save();
    $workspace->set('canvas_workspace_status', WorkspaceReview::STATUS_IN_REVIEW);
    $workspace->save();
    $plugin = $shipped->getTypePlugin();
    self::assertTrue($plugin->workflowStateHasData($shipped, $plugin->getState(WorkspaceReview::STATUS_IN_REVIEW)));
    self::assertFalse($plugin->workflowStateHasData($shipped, $plugin->getState(WorkspaceReview::STATUS_APPROVED)));
  }

  /**
   * A staged write demotes the workspace and cancels its schedule.
   */
  public function testDemoteOnStagedWrite(): void {
    $entity = EntityTestMulRevPub::create(['name' => 'live', 'status' => TRUE]);
    $entity->save();

    $workspace = $this->campaign();
    $workspace->set('canvas_workspace_status', WorkspaceReview::STATUS_APPROVED);
    $workspace->set('canvas_scheduled_publish_at', \time() + 1000);
    $workspace->save();

    /** @var \Drupal\workspaces\WorkspaceManagerInterface $workspace_manager */
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);
    $workspace_manager->executeInWorkspace('campaign', function () use ($entity): void {
      $draft = clone $entity;
      $draft->set('name', 'campaign draft');
      $auto_save_manager = $this->container->get(AutoSaveManager::class);
      self::assertInstanceOf(AutoSaveManager::class, $auto_save_manager);
      $auto_save_manager->saveEntity($draft);
    });

    self::assertSame(WorkspaceReview::STATUS_DRAFT, $this->review()->getStatus($this->campaign()));
    self::assertNull($this->campaign()->get('canvas_scheduled_publish_at')->value);

    // A write that stages the same content again does not demote: the editor
    // sends one when another client (a reviewer, a reload) opens the draft.
    $workspace = $this->campaign();
    $workspace->set('canvas_workspace_status', WorkspaceReview::STATUS_APPROVED);
    $workspace->set('canvas_scheduled_publish_at', \time() + 1000);
    $workspace->save();
    $workspace_manager->executeInWorkspace('campaign', function () use ($entity): void {
      $same_draft = clone $entity;
      $same_draft->set('name', 'campaign draft');
      $auto_save_manager = $this->container->get(AutoSaveManager::class);
      self::assertInstanceOf(AutoSaveManager::class, $auto_save_manager);
      $auto_save_manager->saveEntity($same_draft, 'another-client');
    });
    self::assertSame(WorkspaceReview::STATUS_APPROVED, $this->review()->getStatus($this->campaign()));
    self::assertNotNull($this->campaign()->get('canvas_scheduled_publish_at')->value);

    // Changed content from that client demotes again.
    $workspace_manager->executeInWorkspace('campaign', function () use ($entity): void {
      $changed_draft = clone $entity;
      $changed_draft->set('name', 'campaign draft, edited');
      $auto_save_manager = $this->container->get(AutoSaveManager::class);
      self::assertInstanceOf(AutoSaveManager::class, $auto_save_manager);
      $auto_save_manager->saveEntity($changed_draft, 'another-client');
    });
    self::assertSame(WorkspaceReview::STATUS_DRAFT, $this->review()->getStatus($this->campaign()));
    self::assertNull($this->campaign()->get('canvas_scheduled_publish_at')->value);

    // Discarding the draft changes what the workspace publishes, so it
    // demotes too.
    $workspace = $this->campaign();
    $workspace->set('canvas_workspace_status', WorkspaceReview::STATUS_APPROVED);
    $workspace->set('canvas_scheduled_publish_at', \time() + 1000);
    $workspace->save();
    $discard = function () use ($entity): void {
      $auto_save_manager = $this->container->get(AutoSaveManager::class);
      self::assertInstanceOf(AutoSaveManager::class, $auto_save_manager);
      $auto_save_manager->delete($entity);
    };
    $workspace_manager->executeInWorkspace('campaign', $discard);
    self::assertSame(WorkspaceReview::STATUS_DRAFT, $this->review()->getStatus($this->campaign()));
    self::assertNull($this->campaign()->get('canvas_scheduled_publish_at')->value);

    // With no draft left, a discard changes nothing and does not demote.
    $workspace = $this->campaign();
    $workspace->set('canvas_workspace_status', WorkspaceReview::STATUS_APPROVED);
    $workspace->set('canvas_scheduled_publish_at', \time() + 1000);
    $workspace->save();
    $workspace_manager->executeInWorkspace('campaign', $discard);
    self::assertSame(WorkspaceReview::STATUS_APPROVED, $this->review()->getStatus($this->campaign()));

    // A save made outside Canvas, such as from an entity form, demotes
    // through hook_entity_presave().
    $workspace_manager->executeInWorkspace('campaign', function () use ($entity): void {
      $outside_canvas = $this->container->get(EntityTypeManagerInterface::class)->getStorage('entity_test_mulrevpub')->load((string) $entity->id());
      self::assertInstanceOf(EntityTestMulRevPub::class, $outside_canvas);
      $outside_canvas->set('name', 'saved outside Canvas')->save();
    });
    self::assertSame(WorkspaceReview::STATUS_DRAFT, $this->review()->getStatus($this->campaign()));
    self::assertNull($this->campaign()->get('canvas_scheduled_publish_at')->value);

    // A config entity draft goes to the fallback store, not through entity
    // presave, and demotes too.
    $component = JavaScriptComponent::create([
      'machineName' => 'hero',
      'name' => 'Hero',
      'status' => TRUE,
      'props' => [],
      'slots' => [],
      'js' => ['original' => 'console.log("live")', 'compiled' => 'console.log("live")'],
      'css' => ['original' => '', 'compiled' => ''],
      'dataDependencies' => [],
    ]);
    $component->save();
    $workspace = $this->campaign();
    $workspace->set('canvas_workspace_status', WorkspaceReview::STATUS_APPROVED);
    $workspace->set('canvas_scheduled_publish_at', \time() + 1000);
    $workspace->save();
    $workspace_manager->executeInWorkspace('campaign', function () use ($component): void {
      $config_draft = clone $component;
      $config_draft->set('js', ['original' => 'console.log("draft")', 'compiled' => 'console.log("draft")']);
      $auto_save_manager = $this->container->get(AutoSaveManager::class);
      self::assertInstanceOf(AutoSaveManager::class, $auto_save_manager);
      $auto_save_manager->saveEntity($config_draft);
    });
    self::assertSame(WorkspaceReview::STATUS_DRAFT, $this->review()->getStatus($this->campaign()));
    self::assertNull($this->campaign()->get('canvas_scheduled_publish_at')->value);
    // Publishing refuses pending config drafts, so discard this one.
    $workspace_manager->executeInWorkspace('campaign', function () use ($component): void {
      $auto_save_manager = $this->container->get(AutoSaveManager::class);
      self::assertInstanceOf(AutoSaveManager::class, $auto_save_manager);
      $auto_save_manager->delete($component);
    });

    // Publish-time staging is not an editorial write: it does not demote, and
    // the approved workspace still publishes.
    $workspace = $this->campaign();
    $workspace->set('canvas_workspace_status', WorkspaceReview::STATUS_APPROVED);
    $workspace->save();
    $workspace_auto_save = $this->container->get(WorkspaceAutoSave::class);
    self::assertInstanceOf(WorkspaceAutoSave::class, $workspace_auto_save);
    $workspace_manager->executeInWorkspace('campaign', function () use ($entity, $workspace_auto_save): void {
      $workspace_auto_save->executePublishTimeStaging(function () use ($entity): void {
        $draft = clone $entity;
        $draft->set('name', 'staged at publish time');
        $auto_save_manager = $this->container->get(AutoSaveManager::class);
        self::assertInstanceOf(AutoSaveManager::class, $auto_save_manager);
        $auto_save_manager->saveEntity($draft);
        $storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage('entity_test_mulrevpub');
        $outside_canvas = $storage->load((string) $entity->id());
        self::assertInstanceOf(EntityTestMulRevPub::class, $outside_canvas);
        $outside_canvas->set('name', 'saved during publish-time staging')->save();
      });
    });
    self::assertSame(WorkspaceReview::STATUS_APPROVED, $this->review()->getStatus($this->campaign()));
    $this->campaign()->publish();
    $live = $this->container->get(EntityTypeManagerInterface::class)->getStorage('entity_test_mulrevpub')->loadUnchanged((string) $entity->id());
    self::assertInstanceOf(EntityTestMulRevPub::class, $live);
    self::assertSame('saved during publish-time staging', $live->get('name')->value);

    // A workspace that does not require review has no approval to protect,
    // but an edit still drops its schedule. Its state is unchanged.
    Workspace::create([
      'id' => 'relaxed',
      'label' => 'Relaxed',
      'uid' => (int) $this->container->get(AccountProxyInterface::class)->id(),
      'canvas_review_workflow' => NULL,
    ])->save();
    $relaxed = function (): Workspace {
      $workspace = $this->container->get(EntityTypeManagerInterface::class)->getStorage('workspace')->loadUnchanged('relaxed');
      self::assertInstanceOf(Workspace::class, $workspace);
      return $workspace;
    };
    $schedule = function () use ($relaxed): void {
      $workspace = $relaxed();
      $workspace->set('canvas_scheduled_publish_at', \time() + 1000);
      $workspace->set('canvas_scheduled_publish_by', $this->container->get(AccountProxyInterface::class)->id());
      $workspace->save();
    };
    $assert_scheduled = function (bool $expected, string $message) use ($relaxed): void {
      self::assertSame($expected, $relaxed()->get('canvas_scheduled_publish_at')->value !== NULL, $message);
      self::assertSame($expected, $relaxed()->get('canvas_scheduled_publish_by')->target_id !== NULL, $message);
      self::assertTrue($this->review()->isInitialState($relaxed()), $message);
    };
    $relaxed_entity = EntityTestMulRevPub::create(['name' => 'relaxed live', 'status' => TRUE]);
    $relaxed_entity->save();
    $stage = function (string $name, bool $publish_time = FALSE) use ($relaxed_entity, $workspace_manager, $workspace_auto_save): void {
      $workspace_manager->executeInWorkspace('relaxed', function () use ($relaxed_entity, $name, $publish_time, $workspace_auto_save): void {
        $write = function () use ($relaxed_entity, $name): void {
          $draft = clone $relaxed_entity;
          $draft->set('name', $name);
          $auto_save_manager = $this->container->get(AutoSaveManager::class);
          self::assertInstanceOf(AutoSaveManager::class, $auto_save_manager);
          $auto_save_manager->saveEntity($draft);
        };
        $publish_time ? $workspace_auto_save->executePublishTimeStaging($write) : $write();
      });
    };
    $schedule();
    $stage('relaxed draft');
    $assert_scheduled(FALSE, 'An edit drops the schedule of a workspace that needs no review.');

    // A discard of a real draft drops it too.
    $schedule();
    $workspace_manager->executeInWorkspace('relaxed', function () use ($relaxed_entity): void {
      $auto_save_manager = $this->container->get(AutoSaveManager::class);
      self::assertInstanceOf(AutoSaveManager::class, $auto_save_manager);
      $auto_save_manager->delete($relaxed_entity);
    });
    $assert_scheduled(FALSE, 'Discarding a draft drops the schedule.');

    // Publish-time staging keeps it.
    $schedule();
    $stage('relaxed publish-time draft', TRUE);
    $assert_scheduled(TRUE, 'Publish-time staging keeps the schedule.');
  }

  /**
   * Cron publishes due approved workspaces; failures cancel the schedule.
   */
  public function testScheduledPublish(): void {
    $entity = EntityTestMulRevPub::create(['name' => 'live', 'status' => TRUE]);
    $entity->save();
    /** @var \Drupal\workspaces\WorkspaceManagerInterface $workspace_manager */
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);
    $workspace_manager->executeInWorkspace('campaign', function () use ($entity): void {
      $draft = clone $entity;
      $draft->set('name', 'scheduled draft');
      $auto_save_manager = $this->container->get(AutoSaveManager::class);
      self::assertInstanceOf(AutoSaveManager::class, $auto_save_manager);
      $auto_save_manager->saveEntity($draft);
    });

    $scheduler = $this->container->get(WorkspaceScheduledPublish::class);
    self::assertInstanceOf(WorkspaceScheduledPublish::class, $scheduler);

    // Not scheduled: nothing publishes.
    self::assertSame(0, $scheduler->publishDue());

    // Request time in kernel tests is the process start time, not the wall
    // clock.
    $due = $this->container->get(TimeInterface::class)->getRequestTime() - 10;

    // Scheduled but in draft: the gate cancels the schedule and records the
    // error.
    $workspace = $this->campaign();
    $workspace->set('canvas_scheduled_publish_at', $due);
    $workspace->set('canvas_scheduled_publish_by', $this->container->get(AccountProxyInterface::class)->id());
    $workspace->save();
    self::assertSame(0, $scheduler->publishDue());
    self::assertNull($this->campaign()->get('canvas_scheduled_publish_at')->value);
    self::assertNotNull($this->campaign()->get('canvas_scheduled_publish_error')->value);

    // Approved and due, but the scheduling user may not publish the
    // workspace at cron time: the schedule is cancelled, the error is
    // recorded and nothing is published.
    $without_publish_access = $this->createUser();
    self::assertInstanceOf(User::class, $without_publish_access);
    $workspace = $this->campaign();
    $workspace->set('canvas_workspace_status', WorkspaceReview::STATUS_APPROVED);
    $workspace->set('canvas_scheduled_publish_at', $due);
    $workspace->set('canvas_scheduled_publish_by', $without_publish_access->id());
    $workspace->save();
    self::assertSame(0, $scheduler->publishDue());
    self::assertNull($this->campaign()->get('canvas_scheduled_publish_at')->value);
    self::assertNull($this->campaign()->get('canvas_scheduled_publish_by')->target_id);
    self::assertSame('You do not have permission to publish the "campaign" workspace.', $this->campaign()->get('canvas_scheduled_publish_error')->value);
    self::assertTrue($this->review()->isApproved($this->campaign()));
    $unpublished = $this->container->get(EntityTypeManagerInterface::class)->getStorage('entity_test_mulrevpub')->loadUnchanged((string) $entity->id());
    self::assertInstanceOf(EntityTestMulRevPub::class, $unpublished);
    self::assertSame('live', $unpublished->get('name')->value);

    // Approved and due, but the schedule records no user or a blocked one:
    // cron does not fall back to another account.
    $blocked = $this->createUser(['administer workspaces', 'administer entity_test content']);
    self::assertInstanceOf(User::class, $blocked);
    $blocked->block()->save();
    foreach ([
      [NULL, 'The schedule does not record the user who created it.'],
      [$blocked->id(), \sprintf('The scheduling user %d is blocked.', $blocked->id())],
    ] as [$scheduled_by, $expected_error]) {
      $workspace = $this->campaign();
      $workspace->set('canvas_scheduled_publish_at', $due);
      $workspace->set('canvas_scheduled_publish_by', $scheduled_by);
      $workspace->save();
      self::assertSame(0, $scheduler->publishDue());
      self::assertNull($this->campaign()->get('canvas_scheduled_publish_at')->value);
      self::assertSame($expected_error, $this->campaign()->get('canvas_scheduled_publish_error')->value);
      $unpublished = $this->container->get(EntityTypeManagerInterface::class)->getStorage('entity_test_mulrevpub')->loadUnchanged((string) $entity->id());
      self::assertInstanceOf(EntityTestMulRevPub::class, $unpublished);
      self::assertSame('live', $unpublished->get('name')->value);
    }

    // Approved and due: publishes and consumes the schedule.
    $workspace = $this->campaign();
    $workspace->set('canvas_workspace_status', WorkspaceReview::STATUS_APPROVED);
    $workspace->set('canvas_scheduled_publish_at', $due);
    $workspace->set('canvas_scheduled_publish_by', $this->container->get(AccountProxyInterface::class)->id());
    $workspace->save();
    self::assertSame(1, $scheduler->publishDue());
    $live = $this->container->get(EntityTypeManagerInterface::class)->getStorage('entity_test_mulrevpub')->loadUnchanged((string) $entity->id());
    self::assertInstanceOf(EntityTestMulRevPub::class, $live);
    self::assertSame('scheduled draft', $live->get('name')->value);
    // A published named workspace is kept: its approval and schedule are
    // consumed, so the next cron run does not publish it again.
    self::assertFalse($this->review()->isApproved($this->campaign()));
    self::assertNull($this->campaign()->get('canvas_scheduled_publish_at')->value);
    self::assertNull($this->campaign()->get('canvas_scheduled_publish_by')->target_id);
    self::assertNull($this->campaign()->get('canvas_scheduled_publish_error')->value);
    self::assertSame(0, $scheduler->publishDue());
  }

  /**
   * The status, schedule and unschedule routes.
   *
   * @legacy-covers \Drupal\canvas_workflows\Controller\ApiWorkspaceReviewController
   */
  public function testApi(): void {
    $status_url = Url::fromRoute('canvas_workflows.api.workspaces.status', ['workspace' => 'campaign'])->toString();
    $schedule_url = Url::fromRoute('canvas_workflows.api.workspaces.schedule', ['workspace' => 'campaign'])->toString();
    $future = $this->container->get(TimeInterface::class)->getRequestTime() + 86400;

    $editor = $this->createUser([
      JavaScriptComponent::ADMIN_PERMISSION,
      'view any workspace',
      'edit any workspace',
      self::transitionPermission('submit_for_review'),
    ]);
    self::assertInstanceOf(User::class, $editor);
    $this->setCurrentUser($editor);

    // Transitions: the body, the state machine and the permission.
    $this->assertRefused(BadRequestHttpException::class, 'POST', $status_url, []);
    $this->assertRefused(ConflictHttpException::class, 'POST', $status_url, ['transition' => 'approve']);
    $this->assertRefused(ConflictHttpException::class, 'POST', $status_url, ['transition' => 'nope']);
    $response = $this->request($this->jsonRequest('POST', $status_url, ['transition' => 'submit_for_review']));
    self::assertSame(Response::HTTP_OK, $response->getStatusCode());
    $normalized = self::decodeResponse($response);
    self::assertSame(WorkspaceReview::STATUS_IN_REVIEW, $normalized['status']);
    self::assertSame('In review', $normalized['statusLabel']);
    self::assertFalse($normalized['statusIsApproved']);
    self::assertSame([], $normalized['availableTransitions']);
    self::assertSame(WorkspaceReview::STATUS_IN_REVIEW, $this->review()->getStatus($this->campaign()));
    $this->assertRefused(AccessDeniedHttpException::class, 'POST', $status_url, ['transition' => 'approve']);

    // Scheduling: the body, and the same review gate as publishing.
    $this->assertRefused(BadRequestHttpException::class, 'POST', $schedule_url, []);
    $this->assertRefused(BadRequestHttpException::class, 'POST', $schedule_url, ['publishAt' => (string) $future]);
    $this->assertRefused(BadRequestHttpException::class, 'POST', $schedule_url, ['publishAt' => $future - 2 * 86400]);
    $this->assertRefused(ConflictHttpException::class, 'POST', $schedule_url, ['publishAt' => $future]);
    self::assertNull($this->campaign()->get('canvas_scheduled_publish_at')->value);

    $workspace = $this->campaign();
    $workspace->set('canvas_workspace_status', WorkspaceReview::STATUS_APPROVED);
    $workspace->set('canvas_scheduled_publish_error', 'An earlier failure.');
    $workspace->save();
    $response = $this->request($this->jsonRequest('POST', $schedule_url, ['publishAt' => $future]));
    self::assertSame(Response::HTTP_OK, $response->getStatusCode());
    $normalized = self::decodeResponse($response);
    self::assertSame($future, $normalized['scheduledPublishAt']);
    self::assertNull($normalized['scheduledPublishError']);
    self::assertSame((string) $editor->id(), (string) $this->campaign()->get('canvas_scheduled_publish_by')->target_id);

    // Cancelling the schedule also clears the error of the last failed publish.
    $workspace = $this->campaign();
    $workspace->set('canvas_scheduled_publish_error', 'A failure.');
    $workspace->save();
    $response = $this->request($this->jsonRequest('DELETE', $schedule_url, NULL));
    self::assertSame(Response::HTTP_OK, $response->getStatusCode());
    $normalized = self::decodeResponse($response);
    self::assertNull($normalized['scheduledPublishAt']);
    self::assertNull($normalized['scheduledPublishError']);
    self::assertNull($this->campaign()->get('canvas_scheduled_publish_at')->value);
    self::assertNull($this->campaign()->get('canvas_scheduled_publish_by')->target_id);
    self::assertNull($this->campaign()->get('canvas_scheduled_publish_error')->value);

    // The Main workspace is outside the review process: it cannot be sent
    // for review, and it can be scheduled without approval.
    $main_status_url = Url::fromRoute('canvas_workflows.api.workspaces.status', ['workspace' => AutoSaveWorkspace::ID])->toString();
    $main_schedule_url = Url::fromRoute('canvas_workflows.api.workspaces.schedule', ['workspace' => AutoSaveWorkspace::ID])->toString();
    $this->assertRefused(ConflictHttpException::class, 'POST', $main_status_url, ['transition' => 'submit_for_review']);
    $response = $this->request($this->jsonRequest('POST', $main_schedule_url, ['publishAt' => $future]));
    self::assertSame(Response::HTTP_OK, $response->getStatusCode());
    $this->request($this->jsonRequest('DELETE', $main_schedule_url, NULL));

    // Choosing the review workflow: the list, the body, and the permission.
    $workflows_url = Url::fromRoute('canvas_workflows.api.review_workflows.list')->toString();
    $workflow_url = Url::fromRoute('canvas_workflows.api.workspaces.review_workflow', ['workspace' => 'campaign'])->toString();
    $main_workflow_url = Url::fromRoute('canvas_workflows.api.workspaces.review_workflow', ['workspace' => AutoSaveWorkspace::ID])->toString();
    $expected_workflows = [
      'data' => [['id' => WorkspaceReviewWorkflowType::DEFAULT_WORKFLOW_ID, 'label' => 'Workspace review']],
      'default' => WorkspaceReviewWorkflowType::DEFAULT_WORKFLOW_ID,
    ];
    self::assertSame($expected_workflows + ['canChoose' => FALSE], self::decodeResponse($this->request($this->jsonRequest('GET', $workflows_url, NULL))));
    self::assertFalse(self::decodeResponse($this->request($this->jsonRequest('DELETE', $schedule_url, NULL)))['canSetReviewWorkflow']);
    $this->assertRefused(AccessDeniedHttpException::class, 'POST', $workflow_url, ['workflow' => NULL]);
    $review_admin = $this->createUser([
      JavaScriptComponent::ADMIN_PERMISSION,
      'view any workspace',
      'edit any workspace',
      WorkspaceReview::ADMIN_PERMISSION,
    ]);
    self::assertInstanceOf(User::class, $review_admin);
    $this->setCurrentUser($review_admin);
    self::assertSame($expected_workflows + ['canChoose' => TRUE], self::decodeResponse($this->request($this->jsonRequest('GET', $workflows_url, NULL))));
    $this->assertRefused(BadRequestHttpException::class, 'POST', $workflow_url, []);
    $this->assertRefused(BadRequestHttpException::class, 'POST', $workflow_url, ['workflow' => '']);
    $this->assertRefused(BadRequestHttpException::class, 'POST', $workflow_url, ['workflow' => 'nope']);
    $this->assertRefused(ConflictHttpException::class, 'POST', $main_workflow_url, ['workflow' => NULL]);
    $normalized = self::decodeResponse($this->request($this->jsonRequest('POST', $workflow_url, ['workflow' => NULL])));
    self::assertNull($normalized['reviewWorkflow']);
    self::assertFalse($normalized['requireReview']);
    self::assertTrue($normalized['canSetReviewWorkflow']);
    self::assertNull($normalized['status']);
    self::assertNull($normalized['statusLabel']);
    self::assertSame([], $normalized['availableTransitions']);
    self::assertFalse(WorkspaceReview::requiresReview($this->campaign()));
    // A workspace without a review workflow has no transitions.
    $this->assertRefused(ConflictHttpException::class, 'POST', $status_url, ['transition' => 'submit_for_review']);
    $normalized = self::decodeResponse($this->request($this->jsonRequest('POST', $workflow_url, ['workflow' => WorkspaceReviewWorkflowType::DEFAULT_WORKFLOW_ID])));
    self::assertSame(WorkspaceReviewWorkflowType::DEFAULT_WORKFLOW_ID, $normalized['reviewWorkflow']);
    self::assertTrue($normalized['requireReview']);
    self::assertSame(WorkspaceReview::STATUS_DRAFT, $normalized['status']);
    $workspace = $this->campaign();
    $workspace->set('canvas_workspace_status', WorkspaceReview::STATUS_APPROVED);
    $workspace->save();
    $this->setCurrentUser($editor);

    // Scheduling and cancelling a schedule need publish access to the workspace;
    // a transition needs view access.
    $viewer = $this->createUser([JavaScriptComponent::ADMIN_PERMISSION, 'view any workspace']);
    self::assertInstanceOf(User::class, $viewer);
    $this->setCurrentUser($viewer);
    $this->assertRefused(AccessDeniedHttpException::class, 'POST', $schedule_url, ['publishAt' => $future]);
    $this->assertRefused(AccessDeniedHttpException::class, 'DELETE', $schedule_url, NULL);
    $no_view = $this->createUser([JavaScriptComponent::ADMIN_PERMISSION, self::transitionPermission('send_back')]);
    self::assertInstanceOf(User::class, $no_view);
    $this->setCurrentUser($no_view);
    $this->assertRefused(AccessDeniedHttpException::class, 'POST', $status_url, ['transition' => 'send_back']);
    self::assertTrue($this->review()->isApproved($this->campaign()));
  }

  /**
   * Asserts that the API refuses a request with the given HTTP exception.
   *
   * @param class-string<\Symfony\Component\HttpKernel\Exception\HttpExceptionInterface> $expected_exception
   *   The expected exception class.
   * @param string $method
   *   The HTTP method.
   * @param string $url
   *   The URL.
   * @param array|null $body
   *   The JSON body, if any.
   */
  private function assertRefused(string $expected_exception, string $method, string $url, ?array $body): void {
    try {
      $this->request($this->jsonRequest($method, $url, $body));
      self::fail("Expected $expected_exception.");
    }
    catch (HttpExceptionInterface $e) {
      self::assertInstanceOf($expected_exception, $e);
    }
  }

  /**
   * Builds a JSON request with a session cookie and a CSRF token.
   */
  private function jsonRequest(string $method, string $uri, ?array $body): Request {
    $request = Request::create($uri, $method, server: ['CONTENT_TYPE' => 'application/json'], content: $body === NULL ? NULL : \json_encode($body, JSON_THROW_ON_ERROR));
    $session_configuration = $this->container->get(SessionConfigurationInterface::class)->getOptions($request);
    $request->cookies->set($session_configuration['name'], 'ABCD');
    $request->headers->set('X-CSRF-Token', $this->container->get(CsrfTokenGenerator::class)->get(CsrfRequestHeaderAccessCheck::TOKEN_KEY));
    return $request;
  }

  /**
   * The review gate stops core publish of an unapproved workspace.
   */
  public function testCoreWorkspacePublishGatedOnReview(): void {
    $workspace = Workspace::create([
      'id' => 'gated',
      'label' => 'Gated',
    ]);
    $workspace->save();

    $entity = EntityTestMulRevPub::create(['name' => 'live', 'status' => TRUE]);
    $entity->save();
    /** @var \Drupal\workspaces\WorkspaceManagerInterface $workspace_manager */
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);
    $auto_save_manager = $this->container->get(AutoSaveManager::class);
    self::assertInstanceOf(AutoSaveManager::class, $auto_save_manager);
    $workspace_manager->executeInWorkspace('gated', function () use ($entity, $auto_save_manager): void {
      $draft = clone $entity;
      $draft->set('name', 'gated draft');
      $auto_save_manager->saveEntity($draft);
    });

    try {
      $workspace->publish();
      $this->fail('Publishing an unapproved review-required workspace must throw.');
    }
    catch (WorkspacePublishException $e) {
      self::assertStringContainsString('requires review', $e->getMessage());
    }
    $live = $this->container->get(EntityTypeManagerInterface::class)->getStorage('entity_test_mulrevpub')->loadUnchanged((string) $entity->id());
    self::assertInstanceOf(EntityTestMulRevPub::class, $live);
    self::assertSame('live', $live->get('name')->value);

    // Approving unlocks the same publish.
    $workspace->set('canvas_workspace_status', 'approved');
    $workspace->save();
    $workspace->publish();
    $live = $this->container->get(EntityTypeManagerInterface::class)->getStorage('entity_test_mulrevpub')->loadUnchanged((string) $entity->id());
    self::assertInstanceOf(EntityTestMulRevPub::class, $live);
    self::assertSame('gated draft', $live->get('name')->value);
    // A published named workspace is kept, still requires review, and is
    // back in the workflow's initial state: the approval is consumed.
    $published = $this->container->get(EntityTypeManagerInterface::class)->getStorage('workspace')->loadUnchanged('gated');
    self::assertInstanceOf(Workspace::class, $published);
    self::assertTrue(WorkspaceReview::requiresReview($published));
    self::assertFalse($this->review()->isApproved($published));
  }

}
