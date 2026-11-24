<?php

declare(strict_types=1);

namespace Drupal\canvas\Entity\Storage;

use Drupal\canvas\Entity\AutoSaveDraftMarker;
use Drupal\Core\Entity\ContentEntityTypeInterface;
use Drupal\Core\Entity\Sql\SqlContentEntityStorageSchema;

/**
 * One marker per fallback-store key per workspace.
 *
 * Only the base table carries the key: the revision table holds one row per
 * revision of the same marker.
 *
 * @see \Drupal\canvas\AutoSave\Workspace\AutoSaveDraftMarkerManager::ensure()
 */
final class AutoSaveDraftMarkerStorageSchema extends SqlContentEntityStorageSchema {

  /**
   * {@inheritdoc}
   */
  protected function getEntitySchema(ContentEntityTypeInterface $entity_type, $reset = FALSE): array {
    $schema = parent::getEntitySchema($entity_type, $reset);
    $base_table = $entity_type->getBaseTable();
    \assert(\is_string($base_table));
    $schema[$base_table]['unique keys'][AutoSaveDraftMarker::ENTITY_TYPE_ID . '__target'] = [
      'draft_workspace',
      'target_key',
    ];
    return $schema;
  }

}
