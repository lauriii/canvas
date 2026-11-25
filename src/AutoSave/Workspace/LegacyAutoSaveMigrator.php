<?php

declare(strict_types=1);

namespace Drupal\canvas\AutoSave\Workspace;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\Exception\Workspace\WorkspaceEntityLockedException;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItem;
use Drupal\Core\Config\Entity\ConfigEntityTypeInterface;
use Drupal\Core\Database\Connection;
use Drupal\Core\Entity\ContentEntityInterface;
use Drupal\Core\Entity\EntityInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Entity\TranslatableInterface;
use Drupal\Core\KeyValueStore\KeyValueFactoryInterface;
use Drupal\workspaces\Provider\DefaultWorkspaceProvider;
use Drupal\workspaces\WorkspaceInterface;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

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
    #[Autowire(service: 'logger.channel.canvas')]
    private readonly LoggerInterface $logger,
  ) {}

  /**
   * Migrates one key-value row and removes it.
   *
   * Malformed rows and rows whose entity or language is gone are removed too,
   * with their form violation row. A draft that is not staged into Main takes
   * its component instance form violation rows with it.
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
      // A locked entity can be staged in the workspace that locks it only
      // when that workspace is editable, meaning it uses core's provider.
      $owning_id = $this->workspaceAutoSave->getOwningWorkspaceId($entity);
      if ($owning_id !== NULL && !$this->isDefaultProviderWorkspace($owning_id)) {
        $this->logger->warning('Dropped the 1.x auto-save draft @key: the entity is tracked in the @workspace workspace (provider @provider), which Canvas cannot stage into.', [
          '@key' => $key,
          '@workspace' => $owning_id,
          '@provider' => $this->getWorkspaceProviderId($owning_id),
        ]);
        $this->drop($key, self::componentInstanceUuids($entity, $entry));
        return;
      }
      $this->stageContentRow($key, $entity, $entry, $owning_id);
    });
  }

  /**
   * Re-keys a 1.x form violation row under the Main workspace.
   *
   * Keys already carrying a workspace prefix are skipped, so a re-run after
   * a failed `updb` does not prefix them again. When the prefixed key
   * already exists, the newer row wins and the bare 1.x row is deleted,
   * matching the migration's staged-draft-wins rule.
   *
   * @see canvas_post_update_0031_migrate_auto_save_to_workspace()
   */
  public function rekeyViolation(string $collection, string $key): void {
    if ($this->hasWorkspacePrefix($collection, $key)) {
      return;
    }
    $store = $this->keyValueFactory->get($collection);
    $prefixed_key = AutoSaveWorkspace::ID . ':' . $key;
    if ($store->has($prefixed_key)) {
      $store->delete($key);
      return;
    }
    $store->set($prefixed_key, $store->get($key));
    $store->delete($key);
  }

  /**
   * Moves a violation row to another workspace's prefix.
   *
   * Used when a 1.x draft is staged into the workspace that locks its
   * entity, instead of Main. The row is moved before the post-update re-keys
   * the remaining bare keys under Main.
   *
   * @param string $collection
   *   The violation store: AutoSaveManager::FORM_VIOLATIONS_STORE or
   *   AutoSaveManager::COMPONENT_INSTANCE_FORM_VIOLATIONS_STORE.
   * @param string $key
   *   The bare 1.x key: an auto-save key or a component instance UUID.
   * @param string $workspace_id
   *   The workspace the draft is staged into.
   *
   * @see canvas_post_update_0031_migrate_auto_save_to_workspace()
   */
  private function rekeyViolationToWorkspace(string $collection, string $key, string $workspace_id): void {
    $store = $this->keyValueFactory->get($collection);
    $violations = $store->get($key);
    if ($violations === NULL) {
      return;
    }
    $prefixed_key = $workspace_id . ':' . $key;
    if ($store->has($prefixed_key)) {
      $store->delete($key);
      return;
    }
    $store->set($prefixed_key, $violations);
    $store->delete($key);
  }

  /**
   * The component instance UUIDs in a 1.x draft row.
   *
   * 1.x keyed component instance form violations by these UUIDs alone, so
   * they are the only link from a draft to those rows.
   *
   * @param \Drupal\Core\Entity\ContentEntityInterface $entity
   *   The entity the row is a draft of.
   * @param array<string, mixed> $entry
   *   The key-value row.
   *
   * @return list<string>
   *   The UUIDs of the component instances in the draft's component trees.
   *
   * @see \Drupal\canvas\AutoSave\AutoSaveManager::saveComponentInstanceFormViolations()
   */
  private static function componentInstanceUuids(ContentEntityInterface $entity, array $entry): array {
    $uuids = [];
    foreach ($entity->getFieldDefinitions() as $field_name => $definition) {
      if ($definition->getType() !== ComponentTreeItem::PLUGIN_ID || !\is_array($entry['data'][$field_name] ?? NULL)) {
        continue;
      }
      foreach ($entry['data'][$field_name] as $item) {
        if (\is_array($item) && \is_string($item['uuid'] ?? NULL)) {
          $uuids[] = $item['uuid'];
        }
      }
    }
    return \array_values(\array_unique($uuids));
  }

  /**
   * Whether a violation row key already carries a workspace prefix.
   */
  private function hasWorkspacePrefix(string $collection, string $key): bool {
    // Component instance violation keys are bare component UUIDs, which
    // never contain a workspace prefix.
    if ($collection === AutoSaveManager::COMPONENT_INSTANCE_FORM_VIOLATIONS_STORE) {
      return \str_contains($key, ':');
    }
    // A workspace ID can equal an entity type ID, so treat a key as prefixed
    // only when its first segment is an existing workspace ID and its second
    // is an entity type ID.
    [$first, $second] = \array_pad(\explode(':', $key, 3), 2, NULL);
    if ($first === NULL || $second === NULL || !$this->entityTypeManager->hasDefinition($second)) {
      return FALSE;
    }
    return $this->entityTypeManager->getStorage('workspace')->load($first) !== NULL;
  }

  /**
   * Stages a content row into the given workspace and deletes the 1.x row.
   *
   * The row is dropped and logged when another workspace locks the entity
   * after the ownership check.
   *
   * @param string|null $workspace_id
   *   The workspace to stage into, NULL for the active one (Main).
   */
  private function stageContentRow(string $key, ContentEntityInterface $entity, array $entry, ?string $workspace_id): void {
    $persist = function () use ($key, $entity, $entry, $workspace_id): void {
      $transaction = $this->database->startTransaction();
      try {
        $this->workspaceAutoSave->importLegacyArray($entity, $entry);
        $this->keyValueFactory->get(AutoSaveManager::AUTO_SAVE_STORE)->delete($key);
        if ($workspace_id !== NULL && $workspace_id !== AutoSaveWorkspace::ID) {
          $this->rekeyViolationToWorkspace(AutoSaveManager::FORM_VIOLATIONS_STORE, $key, $workspace_id);
          foreach (self::componentInstanceUuids($entity, $entry) as $uuid) {
            $this->rekeyViolationToWorkspace(AutoSaveManager::COMPONENT_INSTANCE_FORM_VIOLATIONS_STORE, $uuid, $workspace_id);
          }
          $this->logger->info('Staged the 1.x auto-save draft @key in the @workspace workspace that locks its entity.', [
            '@key' => $key,
            '@workspace' => $workspace_id,
          ]);
        }
      }
      catch (WorkspaceEntityLockedException $e) {
        // The lock moved between the ownership check and the write. The
        // post-update runs once and nothing reads a row left in the 1.x store,
        // so drop the row with its violation rows instead of keeping it.
        $transaction->rollBack();
        $this->logger->warning('Dropped the 1.x auto-save draft @key: the entity became tracked in the @workspace workspace while the draft was being staged.', [
          '@key' => $key,
          '@workspace' => $e->workspaceId,
        ]);
        $this->drop($key, self::componentInstanceUuids($entity, $entry));
        return;
      }
      catch (\Throwable $e) {
        $transaction->rollBack();
        throw $e;
      }
    };
    if ($workspace_id === NULL || $workspace_id === AutoSaveWorkspace::ID) {
      $persist();
      return;
    }
    $this->workspaceAutoSave->executeInWorkspaceUnchecked($workspace_id, $persist);
  }

  /**
   * Whether a workspace uses core's default workspace provider.
   */
  private function isDefaultProviderWorkspace(string $workspace_id): bool {
    return $this->getWorkspaceProviderId($workspace_id) === DefaultWorkspaceProvider::getId();
  }

  /**
   * The provider ID of a workspace, or 'unknown' when it is gone.
   */
  private function getWorkspaceProviderId(string $workspace_id): string {
    $workspace = $this->entityTypeManager->getStorage('workspace')->load($workspace_id);
    if (!$workspace instanceof WorkspaceInterface) {
      return 'unknown';
    }
    return $workspace->getProvider()::getId();
  }

  /**
   * Removes a 1.x row the migration does not stage, with its violation rows.
   *
   * The violation rows still have their bare 1.x keys: the post-update re-keys
   * the rows under the Main workspace only after the last row is migrated.
   *
   * @param string $key
   *   The 1.x auto-save key.
   * @param list<string> $component_instance_uuids
   *   The component instances in the draft, whose form violation rows are
   *   removed too. Empty when the draft cannot be read.
   *
   * @see canvas_post_update_0031_migrate_auto_save_to_workspace()
   */
  private function drop(string $key, array $component_instance_uuids = []): void {
    // @todo Workspaces MR 20: log the dropped row, so the site owner can tell which 1.x drafts the update did not keep. https://git.drupalcode.org/project/canvas/-/work_items/3592305
    $this->keyValueFactory->get(AutoSaveManager::AUTO_SAVE_STORE)->delete($key);
    $this->keyValueFactory->get(AutoSaveManager::FORM_VIOLATIONS_STORE)->delete($key);
    $this->keyValueFactory->get(AutoSaveManager::COMPONENT_INSTANCE_FORM_VIOLATIONS_STORE)->deleteMultiple($component_instance_uuids);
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
