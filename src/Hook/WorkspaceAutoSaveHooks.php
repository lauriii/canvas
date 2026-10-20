<?php

declare(strict_types=1);

namespace Drupal\canvas\Hook;

use Drupal\Core\Config\Entity\ConfigEntityTypeInterface;
use Drupal\Core\Hook\Attribute\Hook;
use Drupal\workspaces\Entity\Handler\IgnoredWorkspaceHandler;

/**
 * Workspace-related entity type alterations.
 *
 * @see \Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave
 */
final class WorkspaceAutoSaveHooks {

  /**
   * Implements hook_entity_type_build().
   */
  #[Hook('entity_type_build')]
  public static function entityTypeBuild(array &$entity_types): void {
    if (!\class_exists(IgnoredWorkspaceHandler::class)) {
      return;
    }
    // Canvas config entities are staged by the fallback store, not
    // Workspaces; without this core refuses to save them while a workspace is
    // active.
    // @see \Drupal\workspaces\Provider\WorkspaceProviderBase::entityPresave()
    foreach ($entity_types as $entity_type) {
      if (!$entity_type instanceof ConfigEntityTypeInterface || $entity_type->hasHandlerClass('workspace')) {
        continue;
      }
      $provider = $entity_type->getProvider();
      if ($provider === 'canvas' || \str_starts_with($provider, 'canvas_')) {
        $entity_type->setHandlerClass('workspace', IgnoredWorkspaceHandler::class);
      }
    }
  }

}
