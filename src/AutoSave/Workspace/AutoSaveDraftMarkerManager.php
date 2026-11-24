<?php

declare(strict_types=1);

namespace Drupal\canvas\AutoSave\Workspace;

use Drupal\canvas\Entity\AutoSaveDraftMarker;
use Drupal\canvas\Entity\StagedLanguageConfigOverride;
use Drupal\Core\Config\Entity\ConfigEntityInterface;
use Drupal\Core\Database\IntegrityConstraintViolationException;
use Drupal\Core\Entity\EntityInterface;
use Drupal\Core\Entity\EntityLastInstalledSchemaRepositoryInterface;
use Drupal\Core\Entity\EntityStorageException;
use Drupal\Core\Entity\EntityStorageInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\workspaces\WorkspaceManagerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * Manages the tracked AutoSaveDraftMarker entity for each config draft.
 *
 * Markers only make config drafts visible to core's workspace screens. The
 * cross-workspace lock reads fallback rows, not markers.
 *
 * Creates a marker inside the workspace on the first fallback-store write and
 * deletes it outside any workspace when the draft is discarded, published, or
 * its workspace is deleted. Only during an interrupted publish can markers
 * briefly outlive their fallback rows; the next publish or workspace delete
 * clears them.
 *
 * @see \Drupal\canvas\Entity\AutoSaveDraftMarker
 * @see \Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave::getOwningWorkspaceId()
 * @see \Drupal\canvas\EventSubscriber\AutoSave\AutoSaveWorkspacePublishSubscriber
 */
final class AutoSaveDraftMarkerManager {

  public function __construct(
    private readonly EntityTypeManagerInterface $entityTypeManager,
    private readonly AutoSaveFallbackStore $store,
    private readonly EntityLastInstalledSchemaRepositoryInterface $entityLastInstalledSchemaRepository,
    // Nullable only so the container compiles on a site updating from 1.x
    // before canvas_update_11201() enables Workspaces.
    // @see ::workspaceManager()
    #[Autowire(service: 'workspaces.manager')]
    private readonly ?WorkspaceManagerInterface $workspaceManager,
  ) {}

  /**
   * Creates the marker for a draft unless one exists.
   *
   * Must run inside the workspace that holds the draft, so core tracks the
   * marker there.
   */
  public function ensure(string $workspace_id, EntityInterface $target, int $owner): void {
    $key = AutoSaveFallbackStore::targetKey($target);
    if ($this->findIds($workspace_id, $key) !== []) {
      return;
    }
    // Unpublished: core gives a new unpublished entity one default revision,
    // tracked as the workspace's initial revision. A published one would get
    // a second, pending revision.
    try {
      $this->storage()->create([
        'draft_workspace' => $workspace_id,
        'target_key' => $key,
        'target_entity_type_id' => $target->getEntityTypeId(),
        'target_entity_id' => (string) $target->id(),
        'target_langcode' => $target->language()->getId(),
        'uid' => $owner,
        'status' => FALSE,
      ])->save();
    }
    catch (EntityStorageException $e) {
      // A concurrent auto-save of the same draft inserted the marker after the
      // check above; the unique key keeps one, which is all that is needed.
      // @see \Drupal\canvas\Entity\Storage\AutoSaveDraftMarkerStorageSchema
      if (!$e->getPrevious() instanceof IntegrityConstraintViolationException) {
        throw $e;
      }
    }
  }

  /**
   * Deletes the marker of one draft, if any.
   */
  public function delete(string $workspace_id, string $key): void {
    $this->deleteIds($this->findIds($workspace_id, $key));
  }

  /**
   * Deletes every marker of one workspace.
   */
  public function deleteWorkspace(string $workspace_id): void {
    $ids = $this->storage()->getQuery()
      ->accessCheck(FALSE)
      ->condition('draft_workspace', $workspace_id)
      ->execute();
    $this->deleteIds(\array_values(\array_map('strval', $ids)));
  }

  /**
   * Compares the fallback store's config drafts with the markers.
   *
   * Every config draft has a marker, and every marker has a draft. The marker
   * table's unique key allows no second marker for a draft.
   * A staged config translation is part of its config entity's draft and has
   * no marker, and content drafts are tracked revisions.
   *
   * Two windows break the rule without being a defect: a draft that predates
   * its marker has none until its next auto-save, and a publish that stopped
   * after staging some drafts leaves their markers without rows until the
   * next publish or workspace delete.
   *
   * @return array{drafts: int, missing: list<string>, orphaned: list<string>}
   *   The number of config drafts, and the `{workspace}:{key}` of each draft
   *   without a marker and each marker without a draft.
   *
   * @see \Drupal\canvas\Health\Doctor
   */
  public function audit(): array {
    $result = ['drafts' => 0, 'missing' => [], 'orphaned' => []];
    // Before canvas_update_11203() the marker table does not exist.
    if ($this->entityLastInstalledSchemaRepository->getLastInstalledDefinition(AutoSaveDraftMarker::ENTITY_TYPE_ID) === NULL) {
      return $result;
    }
    $markers = [];
    foreach ($this->storage()->loadMultiple() as $marker) {
      \assert($marker instanceof AutoSaveDraftMarker);
      $markers[$marker->getWorkspaceId()][$marker->getTargetKey()] = TRUE;
    }
    foreach ($this->store->workspaceIds() as $workspace_id) {
      foreach ($this->store->getAllDrafts($workspace_id) as $key => $row) {
        if (!$this->hasMarker((string) $row['entity_type'])) {
          continue;
        }
        $key = (string) $key;
        $result['drafts']++;
        if (!isset($markers[$workspace_id][$key])) {
          $result['missing'][] = $workspace_id . ':' . $key;
        }
        unset($markers[$workspace_id][$key]);
      }
    }
    foreach ($markers as $workspace_id => $keys) {
      foreach (\array_keys($keys) as $key) {
        $result['orphaned'][] = $workspace_id . ':' . $key;
      }
    }
    return $result;
  }

  /**
   * Whether drafts of an entity type get a marker.
   *
   * @see \Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave::retainFallbackDraft()
   */
  private function hasMarker(string $entity_type_id): bool {
    return $entity_type_id !== StagedLanguageConfigOverride::ENTITY_TYPE_ID
      && $this->entityTypeManager->hasDefinition($entity_type_id)
      && $this->entityTypeManager->getDefinition($entity_type_id)->entityClassImplements(ConfigEntityInterface::class);
  }

  /**
   * @return list<string>
   */
  private function findIds(string $workspace_id, string $key): array {
    $ids = $this->storage()->getQuery()
      ->accessCheck(FALSE)
      ->condition('draft_workspace', $workspace_id)
      ->condition('target_key', $key)
      ->execute();
    return \array_values(\array_map('strval', $ids));
  }

  /**
   * @param list<string> $ids
   */
  private function deleteIds(array $ids): void {
    if ($ids === []) {
      return;
    }
    $storage = $this->storage();
    $this->workspaceManager()->executeOutsideWorkspace(static function () use ($storage, $ids): void {
      $storage->delete($storage->loadMultiple($ids));
    });
  }

  private function workspaceManager(): WorkspaceManagerInterface {
    // Every caller is a WorkspaceAutoSave method that has already resolved a
    // workspace ID through the manager, or runs from a Workspaces event or
    // hook. Drafts, and so markers, cannot exist without the module.
    \assert($this->workspaceManager !== NULL);
    return $this->workspaceManager;
  }

  private function storage(): EntityStorageInterface {
    return $this->entityTypeManager->getStorage(AutoSaveDraftMarker::ENTITY_TYPE_ID);
  }

}
