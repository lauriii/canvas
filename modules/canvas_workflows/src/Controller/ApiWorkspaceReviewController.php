<?php

declare(strict_types=1);

namespace Drupal\canvas_workflows\Controller;

use Drupal\canvas\Workspace\WorkspaceNormalizer;
use Drupal\canvas_workflows\WorkspaceReview;
use Drupal\canvas_workflows\WorkspaceReviewAccessException;
use Drupal\Component\Datetime\TimeInterface;
use Drupal\Core\Session\AccountInterface;
use Drupal\workspaces\WorkspaceInterface;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\ConflictHttpException;

/**
 * Review workflow, transition and schedule endpoints for the Canvas UI.
 *
 * Responses use the Canvas workspace representation plus this module's
 * review and schedule keys.
 *
 * @see \Drupal\canvas\Controller\ApiWorkspaceController
 * @see \Drupal\canvas_workflows\Hook\CanvasWorkflowsHooks::workspaceNormalizeAlter()
 *
 * @internal This HTTP API is intended only for the Canvas UI. These
 *   controllers and associated routes may change at any time.
 */
final class ApiWorkspaceReviewController {

  public function __construct(
    private readonly WorkspaceReview $workspaceReview,
    private readonly WorkspaceNormalizer $normalizer,
    private readonly AccountInterface $currentUser,
    private readonly TimeInterface $time,
  ) {}

  /**
   * Executes a review workflow transition on the workspace.
   *
   * The body's "transition" is a transition ID of the workspace's review
   * workflow.
   */
  public function status(WorkspaceInterface $workspace, Request $request): JsonResponse {
    $body = \json_decode($request->getContent(), TRUE);
    $transition_id = \is_array($body) ? (string) ($body['transition'] ?? '') : '';
    if ($transition_id === '') {
      throw new BadRequestHttpException('A non-empty "transition" is required.');
    }
    if (!$workspace->access('view', $this->currentUser)) {
      throw new AccessDeniedHttpException('You do not have permission to act on this workspace.');
    }
    try {
      $this->workspaceReview->transition($workspace, $transition_id, $this->currentUser);
    }
    catch (WorkspaceReviewAccessException $e) {
      throw new AccessDeniedHttpException($e->getMessage(), $e);
    }
    catch (\InvalidArgumentException $e) {
      throw new ConflictHttpException($e->getMessage(), $e);
    }
    return $this->workspaceResponse($workspace);
  }

  /**
   * Schedules the workspace to publish at a given time.
   */
  public function schedule(WorkspaceInterface $workspace, Request $request): JsonResponse {
    if (!$workspace->access('publish', $this->currentUser)) {
      throw new AccessDeniedHttpException('You do not have permission to publish this workspace.');
    }
    $body = \json_decode($request->getContent(), TRUE);
    $publish_at = \is_array($body) ? $body['publishAt'] ?? NULL : NULL;
    if (!\is_int($publish_at)) {
      throw new BadRequestHttpException('An integer "publishAt" timestamp is required.');
    }
    if ($publish_at <= $this->time->getRequestTime()) {
      throw new BadRequestHttpException('The "publishAt" timestamp must be in the future.');
    }
    // Scheduling goes through the same review gate as publishing now.
    if ($this->workspaceReview->isPublishBlocked($workspace)) {
      $status_label = $this->workspaceReview->getStatusLabel($workspace);
      throw new ConflictHttpException($status_label === NULL
        ? 'The review workflow of this workspace no longer exists, so it cannot be approved or scheduled.'
        : \sprintf('The workspace must be approved before it can be scheduled; its review state is "%s".', $status_label));
    }
    $workspace->set('canvas_scheduled_publish_at', $publish_at);
    $workspace->set('canvas_scheduled_publish_by', $this->currentUser->id());
    $workspace->set('canvas_scheduled_publish_error', NULL);
    $workspace->save();
    return $this->workspaceResponse($workspace);
  }

  /**
   * Cancels the workspace's scheduled publish.
   *
   * Also clears the error of the last failed scheduled publish.
   */
  public function unschedule(WorkspaceInterface $workspace): JsonResponse {
    if (!$workspace->access('publish', $this->currentUser)) {
      throw new AccessDeniedHttpException('You do not have permission to publish this workspace.');
    }
    $workspace->set('canvas_scheduled_publish_at', NULL);
    $workspace->set('canvas_scheduled_publish_by', NULL);
    $workspace->set('canvas_scheduled_publish_error', NULL);
    $workspace->save();
    return $this->workspaceResponse($workspace);
  }

  /**
   * Lists the review workflows a workspace can be given.
   *
   * `canChoose` says whether the user may choose the review workflow of a
   * workspace they can edit, so the UI only offers it then. `default` is the
   * workflow a new workspace gets.
   */
  public function reviewWorkflows(): JsonResponse {
    $data = [];
    foreach ($this->workspaceReview->getWorkflows() as $workflow) {
      $data[] = [
        'id' => (string) $workflow->id(),
        'label' => (string) $workflow->label(),
      ];
    }
    return new JsonResponse(data: [
      'data' => $data,
      'default' => $this->workspaceReview->getDefaultWorkflowId(),
      'canChoose' => $this->currentUser->hasPermission(WorkspaceReview::ADMIN_PERMISSION),
    ], status: Response::HTTP_OK);
  }

  /**
   * Sets the workflow the workspace must be approved in, or none.
   *
   * The body's "workflow" is the ID of a workspace review workflow, or NULL
   * when the workspace needs no review.
   */
  public function setReviewWorkflow(WorkspaceInterface $workspace, Request $request): JsonResponse {
    $body = \json_decode($request->getContent(), TRUE);
    if (!\is_array($body) || !\array_key_exists('workflow', $body)) {
      throw new BadRequestHttpException('A "workflow" is required: a workflow ID, or null for no review.');
    }
    $workflow_id = $body['workflow'];
    if ($workflow_id !== NULL && (!\is_string($workflow_id) || $workflow_id === '')) {
      throw new BadRequestHttpException('The "workflow" must be a workflow ID, or null for no review.');
    }
    if ($workflow_id !== NULL && $this->workspaceReview->loadWorkflow($workflow_id) === NULL) {
      throw new BadRequestHttpException(\sprintf('"%s" is not a workspace review workflow.', $workflow_id));
    }
    try {
      $this->workspaceReview->setWorkflow($workspace, $workflow_id, $this->currentUser);
    }
    catch (WorkspaceReviewAccessException $e) {
      throw new AccessDeniedHttpException($e->getMessage(), $e);
    }
    catch (\InvalidArgumentException $e) {
      throw new ConflictHttpException($e->getMessage(), $e);
    }
    return $this->workspaceResponse($workspace);
  }

  private function workspaceResponse(WorkspaceInterface $workspace): JsonResponse {
    return new JsonResponse(
      data: $this->normalizer->normalize($workspace, $this->normalizer->activeWorkspaceId()),
      status: Response::HTTP_OK,
    );
  }

}
