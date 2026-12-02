<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas_workflows\Functional;

use Drupal\canvas\Entity\JavaScriptComponent;
use Drupal\canvas_workflows\Plugin\WorkflowType\WorkspaceReviewWorkflowType;
use Drupal\canvas_workflows\WorkspaceReview;
use Drupal\canvas_workflows\WorkspaceReviewPermissions;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Extension\ModuleInstallerInterface;
use Drupal\Core\Url;
use Drupal\node\Entity\Node;
use Drupal\Tests\canvas\Functional\HttpApiTestBase;
use Drupal\Tests\canvas\Traits\ContribStrictConfigSchemaTestTrait;
use Drupal\user\UserInterface;
use Drupal\workspaces\Entity\Workspace;
use Drupal\workspaces\WorkspaceManagerInterface;
use GuzzleHttp\RequestOptions;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use Psr\Http\Message\ResponseInterface;

/**
 * Tests what the review panel receives when a review request is refused.
 *
 * The Kernel tests call the HTTP kernel without catching exceptions, so they
 * never run the exception subscribers. This test makes real HTTP requests, to
 * guarantee the status, the content type and the body shape the UI branches
 * on: the panel reads the HTTP status, and shows the first error as text.
 *
 * @see \Drupal\canvas\EventSubscriber\ApiExceptionSubscriber
 * @legacy-covers \Drupal\canvas_workflows\Controller\ApiWorkspaceReviewController
 */
#[Group('canvas')]
#[Group('canvas_workflows')]
#[RunTestsInSeparateProcesses]
class WorkspaceReviewHttpApiTest extends HttpApiTestBase {

  use ContribStrictConfigSchemaTestTrait;

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'block',
    'canvas',
    'canvas_workflows',
    'node',
    // @todo Remove once ComponentSourceInterface is a public API, i.e. after https://www.drupal.org/i/3520484#stable is done.
    'canvas_dev_mode',
  ];

  /**
   * {@inheritdoc}
   */
  protected $defaultTheme = 'stark';

  protected function setUp(): void {
    parent::setUp();
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
  }

  private static function transitionPermission(string $transition_id): string {
    return WorkspaceReviewPermissions::transitionPermission(WorkspaceReviewWorkflowType::DEFAULT_WORKFLOW_ID, $transition_id);
  }

  /**
   * Sends a JSON request as the logged in user.
   */
  private function send(string $method, string $route_name, string $workspace_id, ?array $body, bool $with_csrf_token = TRUE): ResponseInterface {
    $options = [
      RequestOptions::HEADERS => [
        'Content-Type' => 'application/json',
      ],
    ];
    if ($with_csrf_token) {
      $options[RequestOptions::HEADERS]['X-CSRF-Token'] = $this->drupalGet('session/token');
    }
    if ($body !== NULL) {
      $options[RequestOptions::JSON] = $body;
    }
    return $this->makeApiRequest($method, Url::fromRoute($route_name, ['workspace' => $workspace_id]), $options);
  }

  /**
   * Asserts a refusal the way the UI reads it.
   *
   * @return list<mixed>
   *   The `errors` list. Empty for a 404, which carries no message: the UI
   *   only reads its status.
   */
  private static function assertRefusal(ResponseInterface $response, int $expected_status): array {
    $body = (string) $response->getBody();
    self::assertSame($expected_status, $response->getStatusCode(), $body);
    self::assertStringStartsWith('application/json', $response->getHeaderLine('Content-Type'), 'The UI cannot read an HTML error page: ' . \substr($body, 0, 80));
    $json = \json_decode($body, TRUE, 512, JSON_THROW_ON_ERROR);
    self::assertIsArray($json);
    if ($expected_status === 404) {
      self::assertSame([], $json);
      return [];
    }
    self::assertArrayHasKey('errors', $json);
    self::assertIsArray($json['errors']);
    return \array_values($json['errors']);
  }

  /**
   * Every refusal the review panel explains is JSON with a readable status.
   */
  public function testRefusalsAreJsonWithTheStatusTheUiReads(): void {
    $user = $this->createUser([
      JavaScriptComponent::ADMIN_PERMISSION,
      'view any workspace',
      'edit any workspace',
      'administer workspaces',
      self::transitionPermission('submit_for_review'),
    ]);
    \assert($user instanceof UserInterface);
    $this->drupalLogin($user);
    $status = 'canvas_workflows.api.workspaces.status';
    $schedule = 'canvas_workflows.api.workspaces.schedule';
    $unschedule = 'canvas_workflows.api.workspaces.unschedule';
    $review_workflow = 'canvas_workflows.api.workspaces.review_workflow';

    // A transition that does not apply to the current state (a stale panel):
    // 409, with the reason as the first error.
    $errors = $this->assertRefusal($this->send('POST', $status, 'campaign', ['transition' => 'approve']), 409);
    self::assertSame('The "approve" transition does not apply to the "draft" state.', $errors[0]);

    // An unknown transition is a conflict as well.
    $this->assertRefusal($this->send('POST', $status, 'campaign', ['transition' => 'nope']), 409);

    // The Main workspace is outside the review process.
    $errors = $this->assertRefusal($this->send('POST', $status, 'canvas_default', ['transition' => 'submit_for_review']), 409);
    self::assertSame('This workspace is outside the review process.', $errors[0]);

    // A malformed request.
    $this->assertRefusal($this->send('POST', $status, 'campaign', []), 400);

    // Choosing the review workflow needs its own permission: 403.
    $errors = $this->assertRefusal($this->send('POST', $review_workflow, 'campaign', ['workflow' => NULL]), 403);
    self::assertSame('You do not have permission to choose the review workflow of this workspace.', $errors[0]);
    // A workflow that is not a review workflow: 400.
    $errors = $this->assertRefusal($this->send('POST', $review_workflow, 'campaign', ['workflow' => 'nope']), 400);
    self::assertSame('"nope" is not a workspace review workflow.', $errors[0]);

    // A mutating request without a CSRF token is refused before the
    // controller runs: 403, on all three routes.
    $this->assertRefusal($this->send('POST', $status, 'campaign', ['transition' => 'submit_for_review'], FALSE), 403);
    $this->assertRefusal($this->send('POST', $schedule, 'campaign', ['publishAt' => \time() + 86400], FALSE), 403);
    $this->assertRefusal($this->send('DELETE', $unschedule, 'campaign', NULL, FALSE), 403);

    // Scheduling an unapproved workspace: 409, with the state in the message.
    $errors = $this->assertRefusal($this->send('POST', $schedule, 'campaign', ['publishAt' => \time() + 86400]), 409);
    self::assertSame('The workspace must be approved before it can be scheduled; its review state is "Draft".', $errors[0]);

    // A time in the past: 400, which the panel shows as "Choose a time in the
    // future."
    $errors = $this->assertRefusal($this->send('POST', $schedule, 'campaign', ['publishAt' => \time() - 60]), 400);
    self::assertSame('The "publishAt" timestamp must be in the future.', $errors[0]);

    // A workspace that no longer exists: 404, so the panel can reload.
    $this->assertRefusal($this->send('POST', $status, 'deleted_workspace', ['transition' => 'submit_for_review']), 404);
    $this->assertRefusal($this->send('POST', $schedule, 'deleted_workspace', ['publishAt' => \time() + 86400]), 404);
    $this->assertRefusal($this->send('DELETE', $unschedule, 'deleted_workspace', NULL), 404);

    // A missing transition permission: 403.
    $limited = $this->createUser([
      JavaScriptComponent::ADMIN_PERMISSION,
      'view any workspace',
    ]);
    \assert($limited instanceof UserInterface);
    $this->drupalLogin($limited);
    $this->assertRefusal($this->send('POST', $status, 'campaign', ['transition' => 'submit_for_review']), 403);
    $this->assertRefusal($this->send('POST', $schedule, 'campaign', ['publishAt' => \time() + 86400]), 403);
    $this->assertRefusal($this->send('DELETE', $unschedule, 'campaign', NULL), 403);
  }

  /**
   * The workspace form offers the review workflows, and "None".
   */
  public function testWorkspaceFormReviewWorkflowSelect(): void {
    $edit_path = '/admin/config/workflow/workspaces/manage/campaign/edit';
    $campaign = function (): Workspace {
      $workspace = $this->container->get(EntityTypeManagerInterface::class)->getStorage('workspace')->loadUnchanged('campaign');
      \assert($workspace instanceof Workspace);
      return $workspace;
    };
    self::assertSame(WorkspaceReviewWorkflowType::DEFAULT_WORKFLOW_ID, WorkspaceReview::getWorkflowId($campaign()));

    // Without the permission the field is not on the form.
    $editor = $this->createUser(['administer workspaces']);
    \assert($editor instanceof UserInterface);
    $this->drupalLogin($editor);
    $this->drupalGet($edit_path);
    $this->assertSession()->statusCodeEquals(200);
    $this->assertSession()->fieldNotExists('canvas_review_workflow');

    $review_admin = $this->createUser(['administer workspaces', WorkspaceReview::ADMIN_PERMISSION]);
    \assert($review_admin instanceof UserInterface);
    $this->drupalLogin($review_admin);
    $this->drupalGet($edit_path);
    $select = $this->assertSession()->selectExists('canvas_review_workflow');
    self::assertSame(WorkspaceReviewWorkflowType::DEFAULT_WORKFLOW_ID, $select->getValue());
    $options = [];
    foreach ($select->findAll('css', 'option') as $option) {
      $options[(string) $option->getAttribute('value')] = $option->getText();
    }
    self::assertSame(['_none' => '- None -', WorkspaceReviewWorkflowType::DEFAULT_WORKFLOW_ID => 'Workspace review'], $options);

    $this->submitForm(['canvas_review_workflow' => '_none'], 'Save');
    self::assertNull(WorkspaceReview::getWorkflowId($campaign()));
    $this->drupalGet($edit_path);
    $this->submitForm(['canvas_review_workflow' => WorkspaceReviewWorkflowType::DEFAULT_WORKFLOW_ID], 'Save');
    self::assertSame(WorkspaceReviewWorkflowType::DEFAULT_WORKFLOW_ID, WorkspaceReview::getWorkflowId($campaign()));
  }

  /**
   * The core Workspaces UI shows the review state and executes transitions.
   *
   * @legacy-covers \Drupal\canvas_workflows\Form\WorkspaceReviewTransitionForm
   * @legacy-covers \Drupal\canvas_workflows\Hook\CanvasWorkflowsHooks::workspaceView
   * @legacy-covers \Drupal\canvas_workflows\Hook\CanvasWorkflowsHooks::workspacePublishFormAlter
   */
  public function testReviewInCoreWorkspacesUi(): void {
    // Core's publish form is only reachable with the Workspaces UI module.
    $this->container->get(ModuleInstallerInterface::class)->install(['workspaces_ui']);
    $this->rebuildContainer();
    $manage_path = '/admin/config/workflow/workspaces/manage/campaign';
    $publish_path = "$manage_path/publish";
    $review = fn (): WorkspaceReview => $this->container->get(WorkspaceReview::class);
    $campaign = function (): Workspace {
      $workspace = $this->container->get(EntityTypeManagerInterface::class)->getStorage('workspace')->loadUnchanged('campaign');
      \assert($workspace instanceof Workspace);
      return $workspace;
    };
    $assert_state = function (string $label): void {
      $this->assertSession()->elementTextContains('css', '.form-item-review-state', 'Review state');
      $this->assertSession()->elementTextContains('css', '.form-item-review-state', $label);
    };

    // A reviewer who may not publish uses the workspace page.
    $reviewer = $this->createUser([
      'view any workspace',
      self::transitionPermission('submit_for_review'),
    ]);
    \assert($reviewer instanceof UserInterface);
    $this->drupalLogin($reviewer);
    $this->drupalGet($publish_path);
    $this->assertSession()->statusCodeEquals(403);

    // A workspace without changes has nothing to review: no transitions.
    $this->drupalGet($manage_path);
    $assert_state('Draft');
    $this->assertSession()->pageTextContains('This workspace has no changes to review.');
    $this->assertSession()->buttonNotExists('Send for review');

    // Something to review and publish.
    $this->drupalCreateContentType(['type' => 'page']);
    $this->container->get(WorkspaceManagerInterface::class)->executeInWorkspace('campaign', function (): void {
      Node::create(['type' => 'page', 'title' => 'Staged'])->save();
    });
    self::assertSame(WorkspaceReview::STATUS_DRAFT, $review()->getStatus($campaign()));

    $this->drupalGet($manage_path);
    $this->assertSession()->statusCodeEquals(200);
    $assert_state('Draft');
    $this->assertSession()->pageTextNotContains('This workspace has no changes to review.');
    $this->assertSession()->buttonExists('Send for review');
    $this->assertSession()->buttonNotExists('Approve');
    $this->submitForm([], 'Send for review');
    $this->assertSession()->statusMessageContains('The review state of the Campaign workspace is now In review.', 'status');
    $this->assertSession()->addressEquals($manage_path);
    $assert_state('In review');
    // The reviewer may not use any transition from this state.
    $this->assertSession()->buttonNotExists('Send for review');
    $this->assertSession()->buttonNotExists('Send back to draft');
    self::assertSame(WorkspaceReview::STATUS_IN_REVIEW, $review()->getStatus($campaign()));

    // The publish form: blocked until approved, and it can approve.
    $publisher = $this->createUser([
      'administer workspaces',
      // Canvas validates the staged items as the publisher.
      'bypass node access',
      self::transitionPermission('approve'),
      self::transitionPermission('send_back'),
    ]);
    \assert($publisher instanceof UserInterface);
    $this->drupalLogin($publisher);
    $this->drupalGet($publish_path, ['query' => ['destination' => '/admin/config/workflow/workspaces']]);
    $assert_state('In review');
    $this->assertSession()->pageTextContains('This workspace requires review: it must be approved before it can be published.');
    self::assertTrue($this->assertSession()->buttonExists('Publish 1 item to Live')->hasAttribute('disabled'));

    // A state change behind the form's back refuses the submission.
    $review()->transition($campaign(), 'send_back', $publisher);
    $this->submitForm([], 'Approve');
    $this->assertSession()->statusMessageContains('The review state of this workspace changed after this page was loaded.', 'error');
    self::assertSame(WorkspaceReview::STATUS_DRAFT, $review()->getStatus($campaign()));
    $assert_state('Draft');
    $this->assertSession()->buttonNotExists('Approve');
    $workspace = $campaign();
    $workspace->set('canvas_workspace_status', WorkspaceReview::STATUS_IN_REVIEW)->save();

    $this->drupalGet($publish_path, ['query' => ['destination' => '/admin/config/workflow/workspaces']]);
    $this->submitForm([], 'Approve');
    // The transition stays on the publish form, despite the destination.
    $this->assertSession()->addressEquals($publish_path);
    $this->assertSession()->statusMessageContains('The review state of the Campaign workspace is now Approved.', 'status');
    $assert_state('Approved');
    $this->assertSession()->pageTextNotContains('This workspace requires review');
    self::assertFalse($this->assertSession()->buttonExists('Publish 1 item to Live')->hasAttribute('disabled'));
    $this->assertSession()->buttonExists('Send back to draft');
    $this->submitForm([], 'Publish 1 item to Live');
    $this->assertSession()->statusMessageContains('Successful publication.', 'status');
    self::assertSame(WorkspaceReview::STATUS_DRAFT, $review()->getStatus($campaign()));
    // The publish emptied the workspace: no transitions again. Core's publish
    // form says there is nothing to publish, so it shows no review UI.
    $this->drupalGet($publish_path);
    $this->assertSession()->pageTextContains('There are no changes that can be published');
    $this->assertSession()->pageTextNotContains('Review state');
    $this->assertSession()->pageTextNotContains('This workspace has no changes to review.');
    $this->assertSession()->pageTextNotContains('This workspace requires review');

    // Past the initial state, a workspace without changes keeps its
    // transitions, on the publish form too.
    $workspace = $campaign();
    $workspace->set('canvas_workspace_status', WorkspaceReview::STATUS_IN_REVIEW)->save();
    $this->drupalGet($publish_path);
    $assert_state('In review');
    $this->assertSession()->pageTextContains('This workspace has no changes to review.');
    $this->assertSession()->buttonExists('Send back to draft');
    // No publish-block message while there is nothing to publish; the missing
    // changes, not the review, is what stops it.
    $this->assertSession()->pageTextNotContains('This workspace requires review');

    // A first change behind the form's back refuses the submission too. The
    // staged write demotes the workspace; restore the state to isolate this.
    $this->container->get(WorkspaceManagerInterface::class)->executeInWorkspace('campaign', function (): void {
      Node::create(['type' => 'page', 'title' => 'Staged later'])->save();
    });
    $workspace = $campaign();
    $workspace->set('canvas_workspace_status', WorkspaceReview::STATUS_IN_REVIEW)->save();
    $this->submitForm([], 'Send back to draft');
    $this->assertSession()->statusMessageContains('The review state of this workspace changed after this page was loaded.', 'error');
    $assert_state('In review');
    self::assertTrue($this->assertSession()->buttonExists('Publish 1 item to Live')->hasAttribute('disabled'));

    // A workspace without a review workflow shows no review UI.
    $workspace = $campaign();
    $workspace->set('canvas_review_workflow', NULL)->save();
    foreach ([$manage_path, $publish_path] as $path) {
      $this->drupalGet($path);
      $this->assertSession()->statusCodeEquals(200);
      $this->assertSession()->pageTextNotContains('Review state');
    }

    // A workspace whose review workflow no longer exists blocks publishing,
    // and says so, even with nothing to publish: the message explains the
    // block.
    $workspace = $campaign();
    $workspace->set('canvas_review_workflow', 'gone')->save();
    foreach ([$manage_path, $publish_path] as $path) {
      $this->drupalGet($path);
      $this->assertSession()->pageTextContains('The review workflow gone of this workspace no longer exists.');
      $this->assertSession()->buttonNotExists('Send for review');
    }
    self::assertTrue($this->assertSession()->buttonExists('Publish')->hasAttribute('disabled'));
  }

}
