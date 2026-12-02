<?php

declare(strict_types=1);

namespace Drupal\canvas\Validation\JsonSchema;

use Drupal\canvas\JsonSchemaInterpreter\JsonSchemaType;
use JsonSchema\Constraints\TypeConstraint;
use JsonSchema\Entity\JsonPointer;

/**
 * JSON Schema type constraint that accepts resolved color objects.
 *
 * Color props are stored as strings but resolved as objects in templates.
 * This ensures they pass core's prop validation after Drupal 11.5 removed the
 * implicit object type from component metadata.
 *
 * Canvas validates stored props with the same validator. A stored color value
 * never reaches the validator as an object or array, because color props use
 * the `string` field type. That field type treats a key-value array as empty,
 * and resolves a list to its first string.
 *
 * @todo Revisit in https://www.drupal.org/i/3592467, which reassesses why color props reach templates as an object although their schema says `type: string`.
 *
 * @see https://www.drupal.org/i/3554720
 * @see \Drupal\canvas\Validation\JsonSchema\CanvasColorStringConstraint
 *
 * @internal
 */
final class CanvasColorTypeConstraint extends TypeConstraint {

  /**
   * {@inheritdoc}
   */
  public function check(&$value = NULL, $schema = NULL, ?JsonPointer $path = NULL, $i = NULL): void {
    // While validating, the JSON Schema library appends `#` to the `$ref` of
    // the self-referential color definition.
    // @see \Drupal\canvas\Plugin\ComponentPluginManager::resolveJsonSchemaReferences()
    if (\is_object($schema)
      && \is_string($schema->{'$ref'} ?? NULL)
      && \rtrim($schema->{'$ref'}, '#') === JsonSchemaType::COLOR_SCHEMA_REF
      && (\is_object($value) || \is_array($value))) {
      return;
    }
    parent::check($value, $schema, $path, $i);
  }

}
