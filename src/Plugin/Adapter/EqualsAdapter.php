<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Adapter;

use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Core\StringTranslation\TranslatableMarkup;

/**
 * Adapts a value conditionally: if it equals a comparison, then/else results.
 *
 * With `negate`, this also covers "does not equal". Parametric: the output
 * shape mirrors the `then` and `else` inputs, so this adapter can populate a
 * prop of any shape.
 *
 * @internal
 *   A plugin: its ID, input names and setting values are stored API, its
 *   class is not. See "The adapter API" in docs/prop-adapters.md.
 */
#[Adapter(
  id: self::PLUGIN_ID,
  label: new TranslatableMarkup('Equals'),
  inputs: [
    // An empty compared value merely selects the else branch.
    'value' => new AdapterInput(label: new TranslatableMarkup('Value'), required: TRUE, toleratesEmpty: TRUE),
    'comparison' => new AdapterInput(label: new TranslatableMarkup('Comparison'), required: TRUE, toleratesEmpty: TRUE),
    // Only the selected branch is evaluated. Its text is read by visitors.
    'then' => new AdapterInput(
      label: new TranslatableMarkup('Then'),
      required: TRUE,
      mirrorsOutput: TRUE,
      branch: TRUE,
      translatable: TRUE,
    ),
    // Without an else branch, a non-matching value yields an empty output.
    'else' => new AdapterInput(
      label: new TranslatableMarkup('Else'),
      requiredWhenOutputRequired: TRUE,
      mirrorsOutput: TRUE,
      branch: TRUE,
      translatable: TRUE,
    ),
    'negate' => new AdapterInput(
      label: new TranslatableMarkup('Negate'),
      default: FALSE,
      schema: ['type' => 'boolean'],
      toleratesEmpty: TRUE,
    ),
  ],
  // The condition row of the editor shows it with these operators.
  condition: new AdapterCondition(
    operand: 'comparison',
    operators: [
      'is_on' => new ConditionOperator(
        label: new TranslatableMarkup('is on'),
        settings: ['negate' => FALSE],
        operandValue: 'true',
        fieldKinds: ['boolean'],
        defaultFor: ['boolean'],
      ),
      'is_off' => new ConditionOperator(
        label: new TranslatableMarkup('is off'),
        settings: ['negate' => FALSE],
        operandValue: 'false',
        fieldKinds: ['boolean'],
      ),
      'equals' => new ConditionOperator(
        label: new TranslatableMarkup('equals'),
        settings: ['negate' => FALSE],
        fieldKinds: ['text', 'link', 'list', 'number'],
      ),
      'not_equals' => new ConditionOperator(
        label: new TranslatableMarkup('does not equal'),
        settings: ['negate' => TRUE],
        fieldKinds: ['boolean', 'text', 'link', 'list', 'number'],
      ),
    ],
    weight: -40,
  ),
  // The field menu of a boolean prop lists a list field with it: true for the
  // option that is picked.
  fieldConversion: new FieldConversion(
    forProp: FieldConversion::PROP_BOOLEAN,
    fields: FieldConversion::FIELDS_LIST,
    prefersKeys: TRUE,
    literals: ['then' => TRUE, 'else' => FALSE],
    opensPanel: TRUE,
    weight: -30,
  ),
)]
final class EqualsAdapter extends AdapterBase {

  public const string PLUGIN_ID = 'equals';

  public function adapt(array $inputs): EvaluationResult {
    $matches = self::valuesAreEqual($inputs['value'] ?? NULL, $inputs['comparison'] ?? NULL);
    if ($inputs['negate'] ?? NULL) {
      $matches = !$matches;
    }
    return new EvaluationResult($matches ? ($inputs['then'] ?? NULL) : ($inputs['else'] ?? NULL));
  }

  /**
   * Compares two input values the way an author expects.
   *
   * The compared value typically comes from a typed field (e.g. integer 0 or
   * boolean TRUE) while the comparison value is entered as text in the UI
   * (e.g. "0" or "true"). Hence:
   * - two texts are equal only when identical: "00123" does not equal "123"
   * - a boolean equals the texts "true" and "1" (TRUE) or "false", "0" and
   *   the empty text (FALSE), ignoring case; it equals no other text
   * - anything else is compared loosely: integer 0 equals "0"
   *
   * @see \Drupal\canvas\Plugin\Adapter\MappingAdapter::adapt()
   */
  private static function valuesAreEqual(mixed $a, mixed $b): bool {
    if (\is_string($a) && \is_string($b)) {
      return $a === $b;
    }
    foreach ([[$a, $b], [$b, $a]] as [$boolean, $text]) {
      if (\is_bool($boolean) && \is_string($text)) {
        return $boolean === match (\strtolower(\trim($text))) {
          'true', '1' => TRUE,
          'false', '0', '' => FALSE,
          default => NULL,
        };
      }
    }
    // PHP 8 no longer considers unrelated string/number pairs equal: a number
    // equals a text only when that text is numeric and has the same value.
    // phpcs:ignore SlevomatCodingStandard.Operators.DisallowEqualOperators.DisallowedEqualOperator
    return $a == $b;
  }

}
