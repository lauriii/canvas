<?php

declare(strict_types=1);

namespace Drupal\canvas\Controller;

/**
 * Error codes the Canvas HTTP API sends alongside an error message.
 *
 * Codes 1 to 3 belonged to the 1.x per-item publish and 7 to the workspace
 * review gate that moves to the canvas_workflows sub-module in
 * https://git.drupalcode.org/project/canvas/-/work_items/3592209. Retired
 * numbers are not reused.
 *
 * @see \Drupal\canvas\EventSubscriber\ApiExceptionSubscriber
 */
enum ErrorCodesEnum: int {

  case ItemEntityUpdatedExternally = 4;
  case NoActiveConflictMatchingConflictId = 5;
  case AutoSaveItemNotFound = 6;
  case EntityLockedInAnotherWorkspace = 8;
  case WorkspaceNoLongerExists = 9;
  case ActiveWorkspaceMismatch = 10;
  case PendingChangesOutdated = 11;

  public function getMessage(): string {
    return match($this) {
      self::ItemEntityUpdatedExternally => 'Conflict detected.',
      // Race condition for resolving the conflict: somebody else resolved the
      // conflict, but the auto-save still exists.
      self::NoActiveConflictMatchingConflictId => 'No active conflict matching this conflict id found.',
      // Race condition for auto-save item being removed if:
      // - somebody else resolved the conflict + published the auto-save
      // - somebody else deleted the auto-save
      self::AutoSaveItemNotFound => 'No auto-save item found to resolve a conflict on.',
      self::EntityLockedInAnotherWorkspace => 'This entity is being edited in another workspace.',
      self::WorkspaceNoLongerExists => 'The workspace no longer exists.',
      self::ActiveWorkspaceMismatch => 'The active workspace is not the one the request names.',
      self::PendingChangesOutdated => 'The pending changes differ from the ones reviewed.',
    };
  }

}
