<?php

declare(strict_types=1);

namespace Drupal\canvas\Audit;

use Drupal\canvas\Entity\ComponentInterface;
use Drupal\canvas\Entity\ComponentTreeEntityInterface;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItem;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList;
use Drupal\Core\Config\Entity\ConfigEntityInterface;
use Drupal\Core\Entity\EntityInterface;
use Drupal\Core\Entity\FieldableEntityInterface;
use Drupal\Core\Entity\Query\ConditionInterface;
use Drupal\Core\Entity\Query\QueryInterface;

/**
 * Audits usage of Canvas Component entities in component trees.
 *
 * A component instance stores the component ID and version it uses, so the
 * entity query is exact and no confirmation step is needed.
 */
final class ComponentAudit extends ConfigAuditBase {

  /**
   * {@inheritdoc}
   */
  protected function addContentFieldConditions(QueryInterface $query, ConditionInterface $or_group, string $field_name, ConfigEntityInterface $target, array $version_ids): void {
    \assert($target instanceof ComponentInterface);
    if ($version_ids) {
      $and_group = $query->andConditionGroup();
      $and_group->condition(\sprintf('%s.component_id', $field_name), [$target->id()], 'IN');
      $and_group->condition(\sprintf('%s.component_version', $field_name), $version_ids, 'IN');
      $or_group->condition($and_group);
      return;
    }
    $or_group->condition(\sprintf('%s.component_id', $field_name), [$target->id()], 'IN');
  }

  /**
   * Filters the given Component IDs to those used by any component tree.
   *
   * Searches the same places as ::hasUsages() and
   * ::getAutoSavesUsingAuditTarget() together: all revisions of content
   * entities (all of their component tree fields, including exposed slot
   * fields), config entity component trees and auto-saves. Unlike those, it
   * searches once for all the given Components, rather than once for each.
   *
   * @param string[] $component_ids
   *   The Component IDs to look for.
   *
   * @return string[]
   *   The subset of $component_ids that is used, in the same order.
   */
  public function filterComponentIdsInUse(array $component_ids): array {
    if ($component_ids === []) {
      return [];
    }

    // The IDs not yet found to be used, as keys.
    $remaining = \array_fill_keys($component_ids, TRUE);

    // Check config entities first as the calculation is less expensive.
    foreach ($this->getComponentTreeConfigEntityTypeIds() as $entity_type_id) {
      foreach ($this->entityTypeManager->getStorage($entity_type_id)->loadMultiple() as $entity) {
        \assert($entity instanceof ComponentTreeEntityInterface);
        $remaining = \array_diff_key($remaining, \array_flip($entity->getComponentTree()->getComponentIdList()));
        if ($remaining === []) {
          return \array_values($component_ids);
        }
      }
    }

    // Find which of the remaining IDs content entity revisions use: an
    // aggregate entity query per component tree field, grouped by Component ID.
    foreach ($this->entityFieldManager->getFieldMapByFieldType(ComponentTreeItem::PLUGIN_ID) as $entity_type_id => $fields) {
      $is_revisionable = $this->entityTypeManager->getDefinition($entity_type_id)->isRevisionable();
      foreach (\array_keys($fields) as $field_name) {
        if ($remaining === []) {
          break 2;
        }
        $column = \sprintf('%s.component_id', $field_name);
        $query = $this->entityTypeManager->getStorage($entity_type_id)
          ->getAggregateQuery()
          ->accessCheck(FALSE)
          ->condition($column, \array_map('strval', \array_keys($remaining)), 'IN')
          ->groupBy($column);
        if ($is_revisionable) {
          $query->allRevisions();
        }
        // Each result row has only the grouped-by column, whose alias depends
        // on the storage.
        // @see \Drupal\Core\Entity\Query\QueryAggregateInterface::execute()
        foreach ($query->execute() as $row) {
          $values = (array) $row;
          unset($remaining[(string) \reset($values)]);
        }
      }
    }

    // Auto-saves are unsaved drafts, so they are invisible to entity queries:
    // scan them, once.
    if ($remaining !== []) {
      foreach ($this->autoSaveManager->getAllAutoSaveList(with_entities: TRUE, with_conflicts: FALSE) as $auto_save) {
        $entity = $auto_save['entity'];
        \assert($entity instanceof EntityInterface);
        $remaining = \array_diff_key($remaining, \array_flip(self::getComponentIdsInEntity($entity)));
      }
    }

    return \array_values(\array_filter($component_ids, static fn (string $id): bool => !\array_key_exists($id, $remaining)));
  }

  /**
   * Gets the IDs of the Components used by any component tree of an entity.
   *
   * @return string[]
   *   Component IDs.
   */
  private static function getComponentIdsInEntity(EntityInterface $entity): array {
    $ids = $entity instanceof ComponentTreeEntityInterface
      ? $entity->getComponentTree()->getComponentIdList()
      : [];
    // Fieldable entities may have more component tree fields, such as exposed
    // slot fields.
    if ($entity instanceof FieldableEntityInterface) {
      foreach ($entity->getFieldDefinitions() as $field_name => $field_definition) {
        if ($field_definition->getType() === ComponentTreeItem::PLUGIN_ID) {
          $field = $entity->get($field_name);
          \assert($field instanceof ComponentTreeItemList);
          $ids = [...$ids, ...$field->getComponentIdList()];
        }
      }
    }
    return \array_values(\array_unique($ids));
  }

  /**
   * {@inheritdoc}
   */
  protected function componentTreeUsesAuditTarget(ComponentTreeItemList $tree, ConfigEntityInterface $target, array $version_ids = []): bool {
    \assert($target instanceof ComponentInterface);
    if ($version_ids === []) {
      return \in_array($target->id(), $tree->getComponentIdList(), TRUE);
    }
    foreach ($tree->componentTreeItemsIterator() as $item) {
      if ($item->getComponentId() === $target->id() && \in_array($item->getComponentVersion(), $version_ids, TRUE)) {
        return TRUE;
      }
    }
    return FALSE;
  }

}
