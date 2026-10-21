<?php

declare(strict_types=1);

namespace Drupal\canvas\Hook;

use Drupal\canvas\AutoSave\Workspace\AutoSaveFallbackStore;
use Drupal\canvas\AutoSave\Workspace\AutoSaveWorkspace;
use Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave;
use Drupal\Core\Access\AccessResult;
use Drupal\Core\Access\AccessResultInterface;
use Drupal\Core\Entity\EntityInterface;
use Drupal\Core\Hook\Attribute\Hook;
use Drupal\Core\Hook\Order\OrderAfter;
use Drupal\workspaces\Hook\EntityOperations;
use Drupal\workspaces\WorkspaceInterface;

/**
 * Reacts to entity saves that stage work into the active workspace.
 *
 * Fixes revision metadata on staged content saves and keeps Canvas staging
 * in step with workspace deletion and bookkeeping switches.
 */
final class WorkspaceAutoSaveRevisionHooks {

  public function __construct(
    private readonly WorkspaceAutoSave $workspaceAutoSave,
  ) {}

  /**
   * Runs after workspaces sets ::setNewRevision(TRUE) on pending saves.
   */
  #[Hook('entity_presave', order: new OrderAfter(classesAndMethods: [[EntityOperations::class, 'entityPresave']]))]
  public function stampRevisionMetadataForAutoSaveWorkspace(EntityInterface $entity): void {
    $this->workspaceAutoSave->stampAutoSaveWorkspaceRevisionMetadata($entity);
  }

  /**
   * Implements hook_ENTITY_TYPE_presave() for workspace entities.
   *
   * The per-workspace key-value collection name embeds the workspace ID.
   *
   * @see \Drupal\canvas\AutoSave\Workspace\AutoSaveFallbackStore
   */
  #[Hook('workspace_presave')]
  public static function workspacePresave(WorkspaceInterface $workspace): void {
    AutoSaveFallbackStore::assertWorkspaceIdLength((string) $workspace->id());
  }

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
   * Implements hook_ENTITY_TYPE_delete() for workspace entities.
   *
   * Drops the workspace's staged Canvas data so a later workspace with the
   * same ID doesn't inherit it.
   */
  #[Hook('workspace_delete')]
  public function workspaceDelete(WorkspaceInterface $workspace): void {
    $this->workspaceAutoSave->clearWorkspaceStores((string) $workspace->id());
  }

  /**
   * Implements hook_ENTITY_TYPE_access() for workspace entities.
   *
   * Forbids deleting Main, and grants the view access core needs while a
   * bookkeeping switch is entering a workspace.
   *
   * @see ::workspacePredelete()
   * @see \Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave::executeInWorkspaceUnchecked()
   */
  #[Hook('workspace_access')]
  public function workspaceAccess(WorkspaceInterface $workspace, string $operation): AccessResultInterface {
    if ($operation === 'delete' && (string) $workspace->id() === AutoSaveWorkspace::ID) {
      return AccessResult::forbidden(\sprintf('The %s cannot be deleted until the Canvas module is uninstalled.', AutoSaveWorkspace::LABEL))->addCacheableDependency($workspace);
    }
    if ($operation === 'view' && $this->workspaceAutoSave->isUncheckedSwitchInto((string) $workspace->id())) {
      return AccessResult::allowed()->setCacheMaxAge(0);
    }
    return AccessResult::neutral();
  }

}
