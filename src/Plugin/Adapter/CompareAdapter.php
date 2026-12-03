<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Adapter;

use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Core\StringTranslation\TranslatableMarkup;

/**
 * Adapts a number conditionally: compared with another number, then/else.
 *
 * The `operator` input selects the comparison: `greater_than`, `at_least`,
 * `less_than` or `at_most`. An empty value or comparison selects the else
 * branch: an unknown count is not "low stock". Zero is a number, not empty.
 * Parametric: the output shape mirrors the `then` and `else` inputs, so this
 * adapter can populate a prop of any shape.
 */
#[Adapter(
  id: self::PLUGIN_ID,
  label: new TranslatableMarkup('Compare numbers'),
  inputs: [
    // An empty compared number merely selects the else branch.
    'value' => new AdapterInput(schema: ['type' => 'number'], required: TRUE, toleratesEmpty: TRUE),
    // The operator is a setting: no field is offered for it.
    'operator' => new AdapterInput(
      schema: ['type' => 'string', 'enum' => ['greater_than', 'at_least', 'less_than', 'at_most']],
      required: TRUE,
      toleratesEmpty: TRUE,
      setting: TRUE,
    ),
    'comparison' => new AdapterInput(schema: ['type' => 'number'], required: TRUE, toleratesEmpty: TRUE),
    // Only the selected branch is evaluated. Its text is read by visitors.
    'then' => new AdapterInput(required: TRUE, mirrorsOutput: TRUE, branch: TRUE, translatable: TRUE),
    // Without an else branch, a non-matching number yields an empty output.
    'else' => new AdapterInput(requiredWhenOutputRequired: TRUE, mirrorsOutput: TRUE, branch: TRUE, translatable: TRUE),
  ],
)]
final class CompareAdapter extends AdapterBase {

  public const string PLUGIN_ID = 'compare';

  public function processInput(string $input, mixed $value): mixed {
    // Numeric text is accepted next to the declared `number` shape.
    // @see \Drupal\canvas\Plugin\Adapter\AdapterBase::numericInputValue()
    if ($input === 'value' || $input === 'comparison') {
      return static::numericInputValue($input, $value);
    }
    return parent::processInput($input, $value);
  }

  public function adapt(array $inputs): EvaluationResult {
    $value = $inputs['value'] ?? NULL;
    $comparison = $inputs['comparison'] ?? NULL;
    if ($value === NULL || $comparison === NULL) {
      return new EvaluationResult($inputs['else'] ?? NULL);
    }
    $matches = match ($inputs['operator'] ?? NULL) {
      'greater_than' => $value > $comparison,
      'at_least' => $value >= $comparison,
      'less_than' => $value < $comparison,
      'at_most' => $value <= $comparison,
      default => FALSE,
    };
    return new EvaluationResult($matches ? ($inputs['then'] ?? NULL) : ($inputs['else'] ?? NULL));
  }

}
