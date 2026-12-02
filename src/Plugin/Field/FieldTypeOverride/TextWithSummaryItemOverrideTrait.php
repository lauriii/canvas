<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Field\FieldTypeOverride;

use Drupal\canvas\Plugin\Validation\Constraint\StringSemanticsConstraint;
use Drupal\Core\Field\FieldStorageDefinitionInterface;

/**
 * @todo Fix upstream.
 *
 * Adds StringSemantics constraint to the 'processed' property to handle rich
 * text content with proper semantic typing.
 *
 * Shared by the overrides of both classes that provide the `text_with_summary`
 * field type.
 *
 * @see \Drupal\canvas\Plugin\Field\FieldTypeOverride\TextWithSummaryItemOverride
 * @see \Drupal\canvas\Plugin\Field\FieldTypeOverride\TextWithSummaryModuleItemOverride
 */
trait TextWithSummaryItemOverrideTrait {

  use CoreBugFixTextItemBaseDefaultValueTrait;
  use CoreBugFixTextItemBaseGenerateSampleValueTrait;

  /**
   * {@inheritdoc}
   */
  public static function propertyDefinitions(FieldStorageDefinitionInterface $field_definition): array {
    $properties = parent::propertyDefinitions($field_definition);

    // Override the processed property with our extended version.
    $properties['processed']
      // It is computed from the required `value` property, so this value can be
      // considered required, too.
      ->setRequired(TRUE)
      ->addConstraint('StringSemantics', [
        'semantic' => StringSemanticsConstraint::MARKUP,
      ]);

    // Also override the summary_processed property.
    $properties['summary_processed']
      ->addConstraint('StringSemantics', [
        'semantic' => StringSemanticsConstraint::MARKUP,
      ]);

    // Convey to schema-matching systems like Drupal Canvas to deduce that
    // only `processed` contains actually relevant information for humans.
    $properties['format']->setSetting('is source for', 'processed');
    $properties['value']->setSetting('is source for', 'processed');
    $properties['summary']->setSetting('is source for', 'summary_processed');

    return $properties;
  }

}
