<?php

declare(strict_types=1);

namespace Drupal\canvas_test_string_semantics\Plugin\Field\FieldType;

use Drupal\Core\Field\Attribute\FieldType;
use Drupal\Core\Field\FieldItemBase;
use Drupal\Core\Field\FieldStorageDefinitionInterface;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Drupal\Core\TypedData\DataDefinition;

/**
 * A field type with string properties, like many contributed field types.
 *
 * Canvas does not override this field type's class, so its string properties
 * only get the string semantics declared in its field type plugin definition.
 *
 * @see \Drupal\canvas_test_string_semantics\Hook\CanvasTestStringSemanticsHooks::fieldInfoAlter()
 */
#[FieldType(
  id: self::PLUGIN_ID,
  label: new TranslatableMarkup("Canvas test: string semantics"),
  category: "test",
  no_ui: TRUE,
)]
final class StringSemanticsTestItem extends FieldItemBase {

  public const PLUGIN_ID = 'canvas_test_string_semantics';

  /**
   * {@inheritdoc}
   */
  public static function propertyDefinitions(FieldStorageDefinitionInterface $field_definition) {
    $properties['label'] = DataDefinition::create('string')
      ->setLabel(new TranslatableMarkup('Label'));
    $properties['code'] = DataDefinition::create('string')
      ->setLabel(new TranslatableMarkup('Code'));
    // String semantics defined by the field type itself win over declared ones.
    $properties['pinned'] = DataDefinition::create('string')
      ->setLabel(new TranslatableMarkup('Pinned'))
      ->addConstraint('StringSemantics', ['semantic' => 'structured']);
    return $properties;
  }

  /**
   * {@inheritdoc}
   */
  public static function mainPropertyName(): string {
    return 'label';
  }

  /**
   * {@inheritdoc}
   */
  public static function schema(FieldStorageDefinitionInterface $field_definition) {
    return [
      'columns' => [
        'label' => [
          'type' => 'varchar',
          'length' => 255,
        ],
        'code' => [
          'type' => 'varchar',
          'length' => 255,
        ],
        'pinned' => [
          'type' => 'varchar',
          'length' => 255,
        ],
      ],
    ];
  }

}
