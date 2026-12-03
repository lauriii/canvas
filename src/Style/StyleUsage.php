<?php

declare(strict_types=1);

namespace Drupal\canvas\Style;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\Entity\ComponentTreeConfigEntityBase;
use Drupal\canvas\Entity\ComponentTreeEntityInterface;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItem;
use Drupal\Component\Serialization\Json;
use Drupal\Core\Database\Connection;
use Drupal\Core\Entity\EntityFieldManagerInterface;
use Drupal\Core\Entity\EntityInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Entity\Sql\DefaultTableMapping;
use Drupal\Core\Entity\Sql\SqlContentEntityStorage;

/**
 * Counts uses of each style option.
 *
 * For the brand kit, and to refuse removing options content uses.
 *
 * A part's choice counts toward its style. Counts what renders now and what
 * would after publishing: the current revision of content, component trees in
 * config (page regions, content templates, patterns), and unpublished drafts
 * (auto-saves) of either. Each choice counts once: translations share
 * styles, and a draft that keeps the published choice adds nothing.
 * Forward revisions are not counted.
 *
 * Ponytail: one pass over every component tree table, uncached; it runs only
 * when a site builder opens the brand kit's Styles tab or a style library is
 * validated. Cache it with the entity list tags if that becomes slow.
 *
 * @see \Drupal\canvas\Health\Doctor::runComponentStylesCheck()
 * @see \Drupal\canvas\Controller\ApiStyleUsageController
 */
final class StyleUsage {

  public function __construct(
    private readonly EntityTypeManagerInterface $entityTypeManager,
    private readonly EntityFieldManagerInterface $entityFieldManager,
    private readonly Connection $database,
    private readonly AutoSaveManager $autoSaveManager,
  ) {}

  /**
   * Uses per option: style ID, then option ID.
   *
   * @return array<string, array<string, int>>
   */
  public function counts(): array {
    $counts = [];
    $seen = [];
    $count = static function (string $instance, array $styles) use (&$counts, &$seen): void {
      foreach ($styles as $key => $value) {
        // A part's choice (`heading.text_size`) uses the style's options.
        $style_id = ComponentStyles::splitKey((string) $key)[1];
        // An option used at several breakpoints of one instance counts once.
        foreach (\array_unique(ComponentStyles::breakpointValues($value)) as $option_id) {
          $seen_key = "$instance:$key:$option_id";
          if (!isset($seen[$seen_key])) {
            $seen[$seen_key] = TRUE;
            $counts[$style_id][$option_id] = ($counts[$style_id][$option_id] ?? 0) + 1;
          }
        }
      }
    };
    $countTree = static function (EntityInterface $entity, iterable $tree) use ($count): void {
      foreach ($tree as $item) {
        \assert($item instanceof ComponentTreeItem);
        $count($entity->getEntityTypeId() . ':' . $entity->id() . ':' . $item->getUuid(), $item->getStyles());
      }
    };

    foreach ($this->entityFieldManager->getFieldMapByFieldType(ComponentTreeItem::PLUGIN_ID) as $entity_type_id => $fields) {
      $storage = $this->entityTypeManager->getStorage($entity_type_id);
      if (!$storage instanceof SqlContentEntityStorage) {
        continue;
      }
      $mapping = $storage->getTableMapping();
      \assert($mapping instanceof DefaultTableMapping);
      $definitions = $this->entityFieldManager->getFieldStorageDefinitions($entity_type_id);
      foreach (\array_keys($fields) as $field_name) {
        if (!isset($definitions[$field_name])) {
          continue;
        }
        $column = static fn (string $property): string => $mapping->getFieldColumnName($definitions[$field_name], $property);
        $rows = $this->database->select($mapping->getDedicatedDataTableName($definitions[$field_name]), 't')
          ->fields('t', ['entity_id', $column('uuid'), $column('styles')])
          ->isNotNull($column('styles'))
          ->execute() ?? [];
        foreach ($rows as $row) {
          $count(
            $entity_type_id . ':' . $row->entity_id . ':' . $row->{$column('uuid')},
            (array) (Json::decode((string) $row->{$column('styles')}) ?? []),
          );
        }
      }
    }

    foreach ($this->entityTypeManager->getDefinitions() as $entity_type_id => $definition) {
      if (is_subclass_of($definition->getClass(), ComponentTreeConfigEntityBase::class)) {
        foreach ($this->entityTypeManager->getStorage($entity_type_id)->loadMultiple() as $entity) {
          \assert($entity instanceof ComponentTreeEntityInterface);
          $countTree($entity, $entity->getComponentTree());
        }
      }
    }

    foreach ($this->autoSaveManager->getAllAutoSaveList(with_entities: TRUE, with_conflicts: FALSE) as $entry) {
      if ($entry['entity'] instanceof ComponentTreeEntityInterface) {
        $countTree($entry['entity'], $entry['entity']->getComponentTree());
      }
    }
    return $counts;
  }

}
