<?php

declare(strict_types=1);

namespace Drupal\canvas\Workspace;

use Drupal\workspaces\WorkspaceManagerInterface;

/**
 * For services that take `workspaces.manager` as an optional dependency.
 *
 * The service is NULL on a site updating from 1.x until canvas_update_11201()
 * installs Workspaces. The using class declares the nullable
 * `$workspaceManager` property this trait reads.
 */
trait OptionalWorkspaceManagerTrait {

  private function workspaceManager(): WorkspaceManagerInterface {
    return $this->workspaceManager ?? throw new \LogicException('The Workspaces module is not installed.');
  }

  /**
   * Runs $callable against Live.
   *
   * Without Workspaces, or with no active workspace, the callable just runs.
   *
   * @param callable $callable
   *   The callable.
   *
   * @return mixed
   *   Its return value.
   */
  private function executeOutsideWorkspace(callable $callable): mixed {
    if ($this->workspaceManager === NULL || !$this->workspaceManager->hasActiveWorkspace()) {
      return $callable();
    }
    return $this->workspaceManager->executeOutsideWorkspace($callable);
  }

}
