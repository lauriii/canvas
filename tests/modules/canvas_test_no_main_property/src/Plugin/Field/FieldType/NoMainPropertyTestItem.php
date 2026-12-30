<?php

declare(strict_types=1);

namespace Drupal\canvas_test_no_main_property\Plugin\Field\FieldType;

use Drupal\Core\Field\Attribute\FieldType;
use Drupal\Core\Field\EntityReferenceFieldItemList;
use Drupal\Core\Field\FieldStorageDefinitionInterface;
use Drupal\Core\Field\Plugin\Field\FieldType\EntityReferenceItem;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Drupal\Core\TypedData\DataDefinition;

/**
 * An entity reference field type without a main property.
 *
 * Core allows a field type to have no main property. Core's `map` field type
 * has none, but Canvas ignores it. This fixture has a computed `entity`
 * reference and an extra `enabled` boolean property.
 *
 * @see \Drupal\Core\Field\FieldItemInterface::mainPropertyName()
 * @see \Drupal\Core\Field\Plugin\Field\FieldType\MapItem::mainPropertyName()
 */
#[FieldType(
  id: self::PLUGIN_ID,
  label: new TranslatableMarkup("Canvas test: no main property"),
  category: "test",
  no_ui: TRUE,
  list_class: EntityReferenceFieldItemList::class,
)]
final class NoMainPropertyTestItem extends EntityReferenceItem {

  public const PLUGIN_ID = 'canvas_test_no_main_property';

  /**
   * {@inheritdoc}
   */
  public static function propertyDefinitions(FieldStorageDefinitionInterface $field_definition) {
    $properties = parent::propertyDefinitions($field_definition);
    $properties['enabled'] = DataDefinition::create('boolean')
      ->setLabel(new TranslatableMarkup('Enabled'));
    return $properties;
  }

  /**
   * {@inheritdoc}
   */
  public static function mainPropertyName() {
    return NULL;
  }

  /**
   * {@inheritdoc}
   */
  public static function schema(FieldStorageDefinitionInterface $field_definition) {
    $schema = parent::schema($field_definition);
    $schema['columns']['enabled'] = [
      'type' => 'int',
      'size' => 'tiny',
    ];
    return $schema;
  }

}
