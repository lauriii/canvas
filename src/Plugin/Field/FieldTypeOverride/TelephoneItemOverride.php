<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Field\FieldTypeOverride;

use Drupal\canvas\Plugin\Validation\Constraint\StringSemanticsConstraint;
use Drupal\canvas\Plugin\Validation\Constraint\UriConstraint;
use Drupal\canvas\Plugin\Validation\Constraint\UriSchemeConstraint;
use Drupal\canvas\TypedData\TelephoneUri;
use Drupal\Core\Field\FieldStorageDefinitionInterface;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Drupal\Core\TypedData\DataDefinition;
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
    // ⚠️ Do not mark `value` as the source for `tel_uri`: that would prevent
    // `value` from populating `type: string` props.
    // @see \Drupal\canvas\ShapeMatcher\EntityFieldPropSourceMatcher::matchEntityPropsForScalar()
    // @todo Remove in favor of an adapter in https://www.drupal.org/i/3563960. ⚠️ TRICKY: switching to adapters will require an update path for ALL component trees where this field property is being consumed.
    $properties['tel_uri'] = DataDefinition::create('uri')
      // ⚠️ This label is visible in the UI.
      ->setLabel(new TranslatableMarkup('Telephone URI'))
      ->setDescription(new TranslatableMarkup('The telephone number as a <code>tel:</code> URI, that can be used to start a call.'))
      ->setComputed(TRUE)
      ->setReadOnly(TRUE)
      // Never required, even though `value` is: a telephone number without
      // digits (for example "Ask at the reception") has no `tel:` URI.
      // @see \Drupal\canvas\TypedData\TelephoneUri::getValue()
      ->setRequired(FALSE)
      // The TelephoneUri data type generates an absolute `tel:` URI, which
      // allows matching `type: string, format: uri, x-allowed-schemes: [tel]`.
      ->addConstraint(UriConstraint::PLUGIN_ID, ['allowReferences' => FALSE])
      ->addConstraint(UriSchemeConstraint::PLUGIN_ID, [
        'allowedSchemes' => ['tel'],
      ])
      ->setClass(TelephoneUri::class);
    return $properties;
  }

}
