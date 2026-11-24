<?php

declare(strict_types=1);

namespace Drupal\canvas\Workspace;

use Symfony\Component\HttpKernel\Exception\ConflictHttpException;

/**
 * Thrown when a staged write targets an entity another workspace owns.
 *
 * Core allows one workspace per content entity, and Canvas one workspace per
 * config draft. Mapped to a 409 naming the owning workspace so the client can
 * offer to switch.
 *
 * @todo Workspaces MR 14: Move this class to Drupal\canvas\Exception\Workspace, the folder Canvas keeps its exceptions in. https://git.drupalcode.org/project/canvas/-/work_items/3592246
 *
 * @see \Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave::persistStagedEntity()
 * @see \Drupal\canvas\EventSubscriber\ApiExceptionSubscriber
 */
final class WorkspaceEntityLockedException extends ConflictHttpException {

  public function __construct(
    public readonly string $workspaceId,
    public readonly string $workspaceLabel,
  ) {
    parent::__construct(\sprintf('This content has pending changes in the "%s" workspace. Publish or discard them there first, or switch to that workspace to continue editing.', $workspaceLabel));
  }

}
