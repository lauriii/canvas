<?php

declare(strict_types=1);

namespace Drupal\canvas\Workspace;

use Drupal\canvas\Controller\ErrorCodesEnum;
use Symfony\Component\HttpKernel\Exception\ConflictHttpException;

/**
 * Thrown when the workspace a request resolves to or names can't be used.
 *
 * Mapped to a 409 with `source.pointer: workspace` and the error code, so the
 * client can tell a deleted workspace from a switched one without parsing
 * the message.
 *
 * @todo Workspaces MR 14: Move this class to Drupal\canvas\Exception\Workspace, the folder Canvas keeps its exceptions in. https://git.drupalcode.org/project/canvas/-/work_items/3592246
 *
 * @see \Drupal\canvas\EventSubscriber\ApiExceptionSubscriber
 * @see \Drupal\canvas\Workspace\WorkspaceEntityLockedException
 */
final class WorkspaceConflictException extends ConflictHttpException {

  public function __construct(
    public readonly ErrorCodesEnum $errorCode,
    string $message,
  ) {
    parent::__construct($message);
  }

  public static function noLongerExists(string $workspace_id): self {
    return new self(ErrorCodesEnum::WorkspaceNoLongerExists, \sprintf('The workspace "%s" no longer exists.', $workspace_id));
  }

  /**
   * The named workspace isn't the one this session's writes stage into.
   */
  public static function notActive(string $named_id, string $active_id): self {
    return new self(ErrorCodesEnum::ActiveWorkspaceMismatch, \sprintf('The "%s" workspace is no longer the active one; this session is now on "%s".', $named_id, $active_id));
  }

}
