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

  protected int|float|null $value = NULL;

  protected ?string $operator = NULL;

  protected int|float|null $comparison = NULL;

  protected mixed $then = NULL;

  protected mixed $else = NULL;

  public function addInput(string $input, mixed $value): AdapterBase {
    // Numeric text is accepted next to the declared `number` shape.
    // @see \Drupal\canvas\Plugin\Adapter\AdapterBase::numericInputValue()
    if ($input === 'value' || $input === 'comparison') {
      $this->$input = static::numericInputValue($input, $value);
      return $this;
    }
    return parent::addInput($input, $value);
  }

  public function adapt(): EvaluationResult {
    if ($this->value === NULL || $this->comparison === NULL) {
      return new EvaluationResult($this->else);
    }
    $matches = match ($this->operator) {
      'greater_than' => $this->value > $this->comparison,
      'at_least' => $this->value >= $this->comparison,
      'less_than' => $this->value < $this->comparison,
      'at_most' => $this->value <= $this->comparison,
      default => FALSE,
    };
    return new EvaluationResult($matches ? $this->then : $this->else);
  }

}
