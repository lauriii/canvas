<?php

declare(strict_types=1);

namespace Drupal\canvas_test_string_semantics\Hook;

use Drupal\canvas_test_string_semantics\Plugin\Field\FieldType\StringSemanticsTestItem;
use Drupal\Core\Entity\EntityTypeInterface;
use Drupal\Core\Field\BaseFieldDefinition;
use Drupal\Core\Hook\Attribute\Hook;
use Drupal\Core\Hook\Order\Order;
use Drupal\Core\StringTranslation\TranslatableMarkup;

/**
 * @see \Drupal\Tests\canvas\Kernel\ShapeMatcher\EntityFieldPropSourceMatcherTest::testDeclaredStringSemantics()
 */
final class CanvasTestStringSemanticsHooks {

  /**
   * Implements hook_field_info_alter().
   */
  #[Hook('field_info_alter')]
  public static function fieldInfoAlter(array &$info): void {
    // Declaring string semantics needs no code from Canvas: this uses string
    // literals instead of the constants on StringSemanticsConstraint.
    // @see \Drupal\canvas\Plugin\Validation\Constraint\StringSemanticsConstraint::FIELD_TYPE_DEFINITION_KEY
    $info[StringSemanticsTestItem::PLUGIN_ID]['canvas_string_semantics'] = [
      'label' => 'prose',
      // Not applied: the field type defines string semantics for it itself.
      'pinned' => 'prose',
      // Ignored: the field type has no such property.
      'does_not_exist' => 'prose',
    ];
  }

  /**
   * Implements hook_entity_base_field_info().
   */
  #[Hook('entity_base_field_info')]
  public static function entityBaseFieldInfo(EntityTypeInterface $entity_type): array {
    if ($entity_type->id() !== 'node') {
      return [];
    }
    return [
      'string_semantics_base' => BaseFieldDefinition::create(StringSemanticsTestItem::PLUGIN_ID)
        ->setLabel(new TranslatableMarkup('String semantics base field')),
    ];
  }

  /**
   * Implements hook_entity_bundle_field_info_alter().
   *
   * Runs before Canvas's implementation, to prove that string semantics added
   * to a particular field win over those declared for its field type.
   *
   * @see \Drupal\canvas\Hook\ShapeMatchingHooks::entityBundleFieldInfoAlter()
   */
  #[Hook('entity_bundle_field_info_alter', order: Order::First)]
  public static function entityBundleFieldInfoAlter(array &$fields, EntityTypeInterface $entity_type, string $bundle): void {
    if (isset($fields['field_structured_label'])) {
      $fields['field_structured_label']->addPropertyConstraints('label', [
        'StringSemantics' => ['semantic' => 'structured'],
      ]);
    }
  }

}
