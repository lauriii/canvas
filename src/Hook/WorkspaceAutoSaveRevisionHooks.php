<?php

declare(strict_types=1);

namespace Drupal\canvas\Hook;

use Drupal\canvas\AutoSave\Workspace\AutoSaveWorkspace;
use Drupal\Core\Access\AccessResult;
use Drupal\Core\Access\AccessResultInterface;
use Drupal\Core\Hook\Attribute\Hook;
use Drupal\workspaces\WorkspaceInterface;

/**
 * Keeps the Main workspace in place.
 *
 * @see \Drupal\canvas\AutoSave\Workspace\AutoSaveWorkspace
 */
final class WorkspaceAutoSaveRevisionHooks {

  /**
   * Implements hook_ENTITY_TYPE_predelete() for workspace entities.
   *
   * Access denial covers the UI and API; this covers programmatic deletes of
   * the Main workspace.
   */
  #[Hook('workspace_predelete')]
  public static function workspacePredelete(WorkspaceInterface $workspace): void {
    if ((string) $workspace->id() === AutoSaveWorkspace::ID) {
      throw new \LogicException(\sprintf('The "%s" workspace is the %s and cannot be deleted until the Canvas module is uninstalled.', AutoSaveWorkspace::ID, AutoSaveWorkspace::LABEL));
    }
  }

  /**
   * Implements hook_ENTITY_TYPE_access() for workspace entities.
   *
   * Forbids deleting Main.
   */
  #[Hook('workspace_access')]
  public static function workspaceAccess(WorkspaceInterface $workspace, string $operation): AccessResultInterface {
    if ($operation === 'delete' && (string) $workspace->id() === AutoSaveWorkspace::ID) {
      return AccessResult::forbidden(\sprintf('The %s cannot be deleted until the Canvas module is uninstalled.', AutoSaveWorkspace::LABEL))->addCacheableDependency($workspace);
    }
    return AccessResult::neutral();
  }

}
