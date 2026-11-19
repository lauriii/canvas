<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas_workflows\Functional;

use Drupal\canvas\Entity\JavaScriptComponent;
use Drupal\canvas_workflows\Plugin\WorkflowType\WorkspaceReviewWorkflowType;
use Drupal\canvas_workflows\WorkspaceReview;
use Drupal\canvas_workflows\WorkspaceReviewPermissions;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Url;
use Drupal\Tests\canvas\Functional\HttpApiTestBase;
use Drupal\Tests\canvas\Traits\ContribStrictConfigSchemaTestTrait;
use Drupal\user\UserInterface;
use Drupal\workspaces\Entity\Workspace;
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

}
