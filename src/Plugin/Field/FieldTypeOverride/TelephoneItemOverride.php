<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Field\FieldTypeOverride;

use Drupal\canvas\Plugin\Validation\Constraint\StringSemanticsConstraint;
use Drupal\Core\Field\FieldStorageDefinitionInterface;
use Drupal\telephone\Plugin\Field\FieldType\TelephoneItem;

/**
 * @todo Fix upstream.
 */
class TelephoneItemOverride extends TelephoneItem {

  /**
   * {@inheritdoc}
   */
  public static function propertyDefinitions(FieldStorageDefinitionInterface $field_definition) {
    $properties = parent::propertyDefinitions($field_definition);
    // A telephone number is shown to humans verbatim, in whatever format the
    // content author entered it. JSON Schema has no `format` for telephone
    // numbers, and schema.org's `telephone` is plain text. So it can populate
    // any `type: string` prop.
    // @see https://schema.org/telephone
    // @see https://www.drupal.org/i/3556503
    $properties['value']->addConstraint('StringSemantics', [
      'semantic' => StringSemanticsConstraint::PROSE,
    ]);
    return $properties;
  }

}
