<?php

declare(strict_types=1);

namespace Drupal\canvas\Audit;

use Drupal\canvas\Entity\ComponentTreeEntityInterface;
use Drupal\canvas\JsonSchemaInterpreter\JsonSchemaType;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItem;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList;
use Drupal\Core\Config\Entity\ConfigEntityInterface;
use Drupal\Core\Entity\ContentEntityInterface;
use Drupal\Core\Entity\Query\ConditionInterface;
use Drupal\Core\Entity\Query\QueryInterface;
use Drupal\Core\Theme\Entity\DesignToken;

/**
 * Audits usage of design values in component trees.
 *
 * Design value and color props store a value as its `{path}` reference. Such
 * a reference is checked by syntax only, so it is no config dependency: config
 * entities are searched like content, by their component trees.
 *
 * @see \Drupal\canvas\Audit\ColorAudit
 */
final class DesignTokenAudit extends ConfigAuditBase {

  /**
   * {@inheritdoc}
   */
  protected function addContentFieldConditions(QueryInterface $query, ConditionInterface $or_group, string $field_name, ConfigEntityInterface $target, array $version_ids): void {
    $or_group->condition(\sprintf('%s.inputs', $field_name), self::reference($target), 'CONTAINS');
  }

  /**
   * {@inheritdoc}
   */
  protected function componentTreeUsesAuditTarget(ComponentTreeItemList $tree, ConfigEntityInterface $target, array $version_ids = []): bool {
    $reference = self::reference($target);
    $refs = [JsonSchemaType::COLOR_SCHEMA_REF, ...\array_keys(JsonSchemaType::DESIGN_VALUE_REFS)];
    foreach ($tree as $item) {
      \assert($item instanceof ComponentTreeItem);
      foreach ($refs as $ref) {
        if ($item->getPropNamesWithValue($ref, $reference) !== []) {
          return TRUE;
        }
      }
    }
    return FALSE;
  }

  /**
   * {@inheritdoc}
   */
  protected function contentEntityUsesAuditTarget(ContentEntityInterface $entity, ConfigEntityInterface $target): bool {
    // Any translation may use it: the entity query matches them all.
    foreach (\array_keys($entity->getTranslationLanguages()) as $langcode) {
      $translation = $entity->getTranslation($langcode);
      foreach ($translation->getFieldDefinitions() as $field_name => $definition) {
        $field = $translation->get($field_name);
        if ($definition->getType() === ComponentTreeItem::PLUGIN_ID && $field instanceof ComponentTreeItemList && $this->componentTreeUsesAuditTarget($field, $target)) {
          return TRUE;
        }
      }
    }
    return FALSE;
  }

  /**
   * How many pages, templates, patterns, regions and drafts use a value.
   *
   * Each counts once, by its default and latest revisions and its auto-save.
   */
  public function usageCount(DesignToken $target): int {
    // ponytail: loads every config entity with a component tree; query by
    // reference if sites have thousands.
    $users = [];
    foreach ($this->getComponentTreeConfigEntityTypeIds() as $entity_type_id) {
      foreach ($this->entityTypeManager->getStorage($entity_type_id)->loadMultiple() as $id => $entity) {
        if ($entity instanceof ComponentTreeEntityInterface && $this->componentTreeUsesAuditTarget($entity->getComponentTree(), $target)) {
          $users["$entity_type_id:$id"] = TRUE;
        }
      }
    }
    foreach ([RevisionAuditEnum::Default, RevisionAuditEnum::Latest] as $which) {
      foreach ($this->getContentRevisionsUsingAuditTarget($target, which_revisions: $which) as $entity) {
        $users[$entity->getEntityTypeId() . ':' . $entity->id()] = TRUE;
      }
    }
    foreach ($this->getAutoSavesUsingAuditTarget($target) as $entity_type_id => $ids) {
      foreach ($ids as $id) {
        $users["$entity_type_id:$id"] = TRUE;
      }
    }
    return \count($users);
  }

  /**
   * The value a prop holds while it uses the design value.
   */
  private static function reference(ConfigEntityInterface $target): string {
    \assert($target instanceof DesignToken);
    return '{' . $target->get('path') . '}';
  }

}
