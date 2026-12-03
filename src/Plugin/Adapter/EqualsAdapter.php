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
 */
#[Adapter(
  id: self::PLUGIN_ID,
  label: new TranslatableMarkup('Equals'),
  inputs: [
    // An empty compared value merely selects the else branch.
    'value' => new AdapterInput(required: TRUE, toleratesEmpty: TRUE),
    'comparison' => new AdapterInput(required: TRUE, toleratesEmpty: TRUE),
    // Only the selected branch is evaluated. Its text is read by visitors.
    'then' => new AdapterInput(required: TRUE, mirrorsOutput: TRUE, branch: TRUE, translatable: TRUE),
    // Without an else branch, a non-matching value yields an empty output.
    'else' => new AdapterInput(requiredWhenOutputRequired: TRUE, mirrorsOutput: TRUE, branch: TRUE, translatable: TRUE),
    'negate' => new AdapterInput(schema: ['type' => 'boolean'], toleratesEmpty: TRUE),
  ],
)]
final class EqualsAdapter extends AdapterBase {

  public const string PLUGIN_ID = 'equals';

  protected mixed $value = NULL;

  protected mixed $comparison = NULL;

  protected mixed $then = NULL;

  protected mixed $else = NULL;

  protected ?bool $negate = NULL;

  public function adapt(): EvaluationResult {
    $matches = self::valuesAreEqual($this->value, $this->comparison);
    if ($this->negate) {
      $matches = !$matches;
    }
    return new EvaluationResult($matches ? $this->then : $this->else);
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
