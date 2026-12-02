<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Validation\Constraint;

use Drupal\Core\StringTranslation\TranslatableMarkup;
use Drupal\Core\Validation\Attribute\Constraint;
use Symfony\Component\Validator\Constraint as SymfonyConstraint;

/**
 * Validates a slot's machine name.
 */
#[Constraint(
  id: 'ValidSlotName',
  label: new TranslatableMarkup('Validates a slot name', [], ['context' => 'Validation']),
)]
final class ValidSlotNameConstraint extends SymfonyConstraint {

  /**
   * The regular expression used to validate a slot name.
   *
   * Slot names become Twig identifiers, which can't contain dashes or start
   * with a digit. Core's component metadata schema enforces the same since
   * Drupal 11.5. This pattern is stricter than core's: it also requires at
   * least 3 characters, and no leading or trailing underscore.
   *
   * Valid examples: valid, valid_name, validName, valid2.
   * Invalid examples: a, aa, -, _, valid-name, 0slot, _invalid, invalid_.
   *
   * @see https://www.drupal.org/i/3465228
   * @see core/assets/schemas/v1/metadata.schema.json
   */
  public const string VALID_NAME = '/^[a-zA-Z][a-zA-Z0-9_]+[a-zA-Z0-9]$/';

}
