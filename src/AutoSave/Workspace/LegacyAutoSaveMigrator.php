<?php

declare(strict_types=1);

namespace Drupal\canvas\AutoSave\Workspace;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\Core\Config\Entity\ConfigEntityTypeInterface;
use Drupal\Core\Database\Connection;
use Drupal\Core\Entity\ContentEntityInterface;
use Drupal\Core\Entity\EntityInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Entity\TranslatableInterface;
use Drupal\Core\KeyValueStore\KeyValueFactoryInterface;

/**
 * Migrates 1.x key-value auto-save entries into workspace staging.
 *
 * Each row is staged into the Main workspace (or moved as is into its
 * fallback store), then deleted. Keys are the 1.x `{type}:{id}[:{langcode}]`.
 *
 * @see canvas_post_update_0031_migrate_auto_save_to_workspace()
 */
final class LegacyAutoSaveMigrator {

  public function __construct(
    private readonly KeyValueFactoryInterface $keyValueFactory,
    private readonly EntityTypeManagerInterface $entityTypeManager,
    private readonly WorkspaceAutoSave $workspaceAutoSave,
    private readonly AutoSaveFallbackStore $fallbackStore,
    private readonly Connection $database,
  ) {}

  /**
   * Migrates one key-value row and removes it.
   *
   * Malformed rows and rows whose entity or language is gone are removed too,
   * with their form violation row.
   */
  public function migrate(string $key): void {
    $store = $this->keyValueFactory->get(AutoSaveManager::AUTO_SAVE_STORE);
    $entry = $store->get($key);
    $entity = \is_array($entry) && isset($entry['entity_type'], $entry['entity_id']) && \is_array($entry['data'] ?? NULL)
      ? $this->resolveTarget($entry)
      : NULL;
    if ($entity === NULL) {
      $this->drop($key);
      return;
    }

    // Not a user action, so ignore the updating account's workspace access.
    $this->workspaceAutoSave->executeInWorkspaceUnchecked(AutoSaveWorkspace::ID, function () use ($store, $key, $entity, $entry): void {
      // The staged draft wins over the 1.x row, violation row included.
      if ($this->workspaceAutoSave->hasWorkspaceStaging($entity)) {
        $this->drop($key);
        return;
      }
      // Config drafts keep their 1.x row; just move it.
      if (!$entity instanceof ContentEntityInterface) {
        $this->fallbackStore->drafts(AutoSaveWorkspace::ID)->set($key, $entry);
        $store->delete($key);
        return;
      }
      $transaction = $this->database->startTransaction();
      try {
        // @todo Workspaces MR 18: an entity tracked in another workspace throws WorkspaceEntityLockedException here, which aborts the post-update, so the later rows are never migrated. https://git.drupalcode.org/project/canvas/-/work_items/3592303
        $this->workspaceAutoSave->importLegacyArray($entity, $entry);
        $store->delete($key);
      }
      catch (\Throwable $e) {
        $transaction->rollBack();
        throw $e;
      }
    });
  }

  /**
   * Removes a 1.x row the migration does not stage, with its violation row.
   *
   * The violation row still has its bare 1.x key: the post-update re-keys the
   * rows under the Main workspace only after the last row is migrated.
   *
   * @see canvas_post_update_0031_migrate_auto_save_to_workspace()
   */
  private function drop(string $key): void {
    // @todo Workspaces MR 20: log the dropped row, so the site owner can tell which 1.x drafts the update did not keep. https://git.drupalcode.org/project/canvas/-/work_items/3592305
    $this->keyValueFactory->get(AutoSaveManager::AUTO_SAVE_STORE)->delete($key);
    $this->keyValueFactory->get(AutoSaveManager::FORM_VIOLATIONS_STORE)->delete($key);
  }

  /**
   * The entity (translation) a key-value row is a draft of.
   *
   * @param array<string, mixed> $entry
   *   The key-value row.
   */
  private function resolveTarget(array $entry): ?EntityInterface {
    if (!$this->entityTypeManager->hasDefinition($entry['entity_type'])) {
      return NULL;
    }
    $storage = $this->entityTypeManager->getStorage($entry['entity_type']);
    $entity = $storage->load($entry['entity_id']);
    if ($entity === NULL) {
      // Draft-only config (staged config translations) has no stored copy.
      if (!$storage->getEntityType() instanceof ConfigEntityTypeInterface) {
        return NULL;
      }
      $entity = $storage->create($entry['data']);
      $entity->enforceIsNew(FALSE);
      return $entity;
    }
    // The staged write keys by the entity object, so hand it the translation.
    if (!isset($entry['langcode']) || !$entity instanceof TranslatableInterface) {
      return $entity;
    }
    if ($entity->hasTranslation($entry['langcode'])) {
      return $entity->getTranslation($entry['langcode']);
    }
    // The row is a draft of a translation the stored entity does not have yet.
    // Add that translation, so the draft is staged as it and the stored
    // translations are kept.
    try {
      // Cloned so the new translation does not leak into the static entity
      // cache.
      return (clone $entity)->addTranslation($entry['langcode']);
    }
    catch (\InvalidArgumentException) {
      // The language is gone, or the entity is language neutral.
      return NULL;
    }
  }

}
