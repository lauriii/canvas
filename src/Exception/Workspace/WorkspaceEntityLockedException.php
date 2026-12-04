<?php

declare(strict_types=1);

namespace Drupal\canvas\Exception\Workspace;

use Symfony\Component\HttpKernel\Exception\ConflictHttpException;

/**
 * Thrown when a staged write targets an entity another workspace owns.
 *
 * Core allows one workspace per content entity, and Canvas one workspace per
 * config draft. Mapped to a 409 naming the owning workspace so the client can
 * offer to switch.
 *
 * @see \Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave::persistStagedEntity()
 * @see \Drupal\canvas\EventSubscriber\ApiExceptionSubscriber
 */
final class WorkspaceEntityLockedException extends ConflictHttpException {

  public function __construct(
    public readonly string $workspaceId,
    public readonly string $workspaceLabel,
    bool $can_switch = TRUE,
  ) {
    $message = $can_switch
      ? \sprintf('This content has pending changes in the "%s" workspace. Publish or discard them there first, or switch to that workspace to continue editing.', $workspaceLabel)
      : \sprintf('This content has pending changes in the "%s" workspace. Publish or discard them there first to continue editing.', $workspaceLabel);
    parent::__construct($message);
  }

}
