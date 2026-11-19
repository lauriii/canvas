<?php

declare(strict_types=1);

namespace Drupal\canvas_workflows\EventSubscriber;

use Drupal\canvas_workflows\WorkspaceReview;
use Drupal\workspaces\Event\WorkspacePostPublishEvent;
use Drupal\workspaces\Event\WorkspacePrePublishEvent;
use Symfony\Component\EventDispatcher\EventSubscriberInterface;

/**
 * Enforces the review gate and resets the workspace after a publish.
 *
 * Core dispatches the pre-publish event across all publish paths, ensuring
 * the review gate cannot be bypassed. Because workspaces persist after
 * publishing, the post-publish event clears the approval and schedule so the
 * next round of edits starts fresh in the initial workflow state.
 *
 * @see \Drupal\canvas\EventSubscriber\AutoSave\AutoSaveWorkspacePublishSubscriber
 * @see \Drupal\workspaces\WorkspacePublisher::publish()
 */
final class WorkspaceReviewPublishSubscriber implements EventSubscriberInterface {

  public function __construct(
    private readonly WorkspaceReview $workspaceReview,
  ) {}

  public static function getSubscribedEvents(): array {
    return [
      // stopPublishing() doesn't stop propagation and workspace_config applies
      // staged config at priority 0 regardless, so the gate must run first.
      WorkspacePrePublishEvent::class => ['onPrePublish', 100],
      WorkspacePostPublishEvent::class => 'onPostPublish',
    ];
  }

  public function onPrePublish(WorkspacePrePublishEvent $event): void {
    $workspace = $event->getWorkspace();
    if (!$this->workspaceReview->isPublishBlocked($workspace)) {
      return;
    }
    $event->stopPublishing();
    $status_label = $this->workspaceReview->getStatusLabel($workspace);
    $event->setPublishingStoppedReason($status_label === NULL
      ? \sprintf(
        'The "%s" workspace requires review, but its review workflow "%s" no longer exists. Choose another review workflow for the workspace.',
        (string) $workspace->label(),
        (string) WorkspaceReview::getWorkflowId($workspace),
      )
      : \sprintf(
        'The "%s" workspace requires review: it must be approved before it can be published. Its current review state is "%s".',
        (string) $workspace->label(),
        $status_label,
      ));
  }

  public static function onPostPublish(WorkspacePostPublishEvent $event): void {
    $workspace = $event->getWorkspace();
    if (!$workspace->hasField('canvas_workspace_status')) {
      return;
    }
    // Empty resolves to the workflow's initial state.
    // @see \Drupal\canvas_workflows\WorkspaceReview::getStatus()
    $workspace->set('canvas_workspace_status', NULL);
    $workspace->set('canvas_scheduled_publish_at', NULL);
    $workspace->set('canvas_scheduled_publish_by', NULL);
    $workspace->set('canvas_scheduled_publish_error', NULL);
    $workspace->save();
  }

}
