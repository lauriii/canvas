<?php

declare(strict_types=1);

namespace Drupal\canvas\AutoSave\Workspace;

use Drupal\Core\Entity\EntityInterface;
use Drupal\Core\Entity\EntityLastInstalledSchemaRepositoryInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Entity\TranslatableInterface;
use Drupal\Core\KeyValueStore\KeyValueFactoryInterface;
use Drupal\Core\KeyValueStore\KeyValueStoreInterface;

/**
 * Key-value stores for drafts and staging metadata, one per workspace.
 *
 * Two collections per workspace:
 * - drafts (`canvas.auto_save.{workspace}`): every config entity draft, since
 *   config has no workspace-aware storage, plus any content draft the storage
 *   layer rejected (those rows also carry `storage_error`). Rows keep the 1.x
 *   `canvas.auto_save` shape, so the 1.x store migrates by renaming its
 *   collection.
 * - metadata (`canvas.auto_save_meta.{workspace}`): what a workspace revision
 *   can't record: client instance, verbatim draft `path`, and the Live base
 *   hash conflict detection compares against.
 *
 * Keys are `{type}:{id}[:{langcode}]`; the collection is the workspace, so no
 * workspace prefix.
 *
 * @todo Stage config through the contrib Workspaces Config module instead of this store in https://git.drupalcode.org/project/canvas/-/work_items/3592208
 */
final class AutoSaveFallbackStore {

  public const string DRAFTS_COLLECTION_PREFIX = 'canvas.auto_save.';

  public const string METADATA_COLLECTION_PREFIX = 'canvas.auto_save_meta.';

  /**
   * Draft row key for the storage layer's error; absent on by-design rows.
   */
  public const string STORAGE_ERROR_KEY = 'storage_error';

  /**
   * Longest workspace ID that fits the 128-char key_value collection column.
   */
  public const int MAX_WORKSPACE_ID_LENGTH = 100;

  public function __construct(
    private readonly KeyValueFactoryInterface $keyValueFactory,
    private readonly EntityTypeManagerInterface $entityTypeManager,
    private readonly EntityLastInstalledSchemaRepositoryInterface $entityLastInstalledSchemaRepository,
  ) {}

  /**
   * The store key of an entity: `{type}:{id}[:{langcode}]`.
   */
  public static function targetKey(EntityInterface $entity): string {
    $key = $entity->getEntityTypeId() . ':' . $entity->id();
    if ($entity instanceof TranslatableInterface) {
      $key .= ':' . $entity->language()->getId();
    }
    return $key;
  }

  /**
   * Asserts a workspace ID fits the collection name.
   *
   * @throws \InvalidArgumentException
   */
  public static function assertWorkspaceIdLength(string $workspace_id): void {
    if (\strlen($workspace_id) > self::MAX_WORKSPACE_ID_LENGTH) {
      throw new \InvalidArgumentException(\sprintf('Workspace IDs are limited to %d characters; "%s" is %d.', self::MAX_WORKSPACE_ID_LENGTH, $workspace_id, \strlen($workspace_id)));
    }
  }

  public function drafts(string $workspace_id): KeyValueStoreInterface {
    self::assertWorkspaceIdLength($workspace_id);
    return $this->keyValueFactory->get(self::DRAFTS_COLLECTION_PREFIX . $workspace_id);
  }

  public function metadata(string $workspace_id): KeyValueStoreInterface {
    self::assertWorkspaceIdLength($workspace_id);
    return $this->keyValueFactory->get(self::METADATA_COLLECTION_PREFIX . $workspace_id);
  }

  /**
   * @return array<string, mixed>|null
   */
  public function getDraft(string $workspace_id, string $key): ?array {
    $row = $this->drafts($workspace_id)->get($key);
    return \is_array($row) && isset($row['entity_type'], $row['data']) ? $row : NULL;
  }

  /**
   * The drafts stored under the given keys; keys without a draft are omitted.
   *
   * @param list<string> $keys
   *
   * @return array<string, array<string, mixed>>
   */
  public function getDrafts(string $workspace_id, array $keys): array {
    return \array_filter(
      $this->drafts($workspace_id)->getMultiple($keys),
      static fn ($row): bool => \is_array($row) && isset($row['entity_type'], $row['data']),
    );
  }

  /**
   * @return array<string, array<string, mixed>>
   */
  public function getAllDrafts(string $workspace_id): array {
    return \array_filter(
      $this->drafts($workspace_id)->getAll(),
      static fn ($row): bool => \is_array($row) && isset($row['entity_type'], $row['data']),
    );
  }

  /**
   * @return array<string, mixed>
   */
  public function getMetadata(string $workspace_id, string $key): array {
    $row = $this->metadata($workspace_id)->get($key);
    return \is_array($row) ? $row : [];
  }

  /**
   * Merges values into a draft's metadata row.
   *
   * @param array<string, mixed> $values
   */
  public function mergeMetadata(string $workspace_id, string $key, array $values): void {
    $this->metadata($workspace_id)->set($key, $values + $this->getMetadata($workspace_id, $key));
  }

  /**
   * Removes a target's draft and metadata rows in one workspace.
   */
  public function deleteTarget(string $workspace_id, string $key): void {
    $this->drafts($workspace_id)->delete($key);
    $this->metadata($workspace_id)->delete($key);
  }

  /**
   * Removes every row of one workspace.
   */
  public function deleteWorkspace(string $workspace_id): void {
    $this->drafts($workspace_id)->deleteAll();
    $this->metadata($workspace_id)->deleteAll();
  }

  /**
   * The IDs of every workspace.
   *
   * Returns an empty array if the workspace entity type is defined in code but
   * its database schema is not yet installed (e.g., when module installation
   * clears plugin caches and triggers Canvas config saves before entity tables
   * are created).
   *
   * @return list<string>
   *
   * @see \Drupal\Core\Extension\ModuleInstaller::doInstall()
   */
  public function workspaceIds(): array {
    if (!$this->entityTypeManager->hasDefinition('workspace') || $this->entityLastInstalledSchemaRepository->getLastInstalledDefinition('workspace') === NULL) {
      return [];
    }
    $ids = $this->entityTypeManager->getStorage('workspace')->getQuery()->accessCheck(FALSE)->execute();
    return \array_values(\array_map(\strval(...), $ids));
  }

}
