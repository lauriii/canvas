<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Adapter;

use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Core\StringTranslation\TranslatableMarkup;

/**
 * Adapts two numbers to one, with an operation from a closed list.
 *
 * The `operation` input is one of `add`, `subtract`, `multiply`, `divide`,
 * `minimum`, `maximum` or `percent_difference` (how many percent `b` is below
 * `a`: `(a - b) / a * 100`). There is deliberately no formula language.
 *
 * An empty operand adapts to nothing, and so does a division by zero. The
 * result is rounded to 6 decimals, which hides binary floating point noise
 * (`0.1 + 0.2`).
 */
#[Adapter(
  id: self::PLUGIN_ID,
  label: new TranslatableMarkup('Calculate'),
  inputs: [
    'a' => new AdapterInput(schema: ['type' => 'number'], required: TRUE),
    // The operation is a setting: no field is offered for it.
    'operation' => new AdapterInput(
      schema: [
        'type' => 'string',
        'enum' => ['add', 'subtract', 'multiply', 'divide', 'minimum', 'maximum', 'percent_difference'],
      ],
      required: TRUE,
      setting: TRUE,
    ),
    'b' => new AdapterInput(schema: ['type' => 'number'], required: TRUE),
  ],
  output: ['type' => 'number'],
)]
final class CalculateAdapter extends AdapterBase {

  public const string PLUGIN_ID = 'calculate';

  /**
   * The number of decimals the result is rounded to.
   */
  private const int PRECISION = 6;

  protected int|float|null $a = NULL;

  protected ?string $operation = NULL;

  protected int|float|null $b = NULL;

  public function addInput(string $input, mixed $value): AdapterBase {
    // Numeric text is accepted next to the declared `number` shape.
    // @see \Drupal\canvas\Plugin\Adapter\AdapterBase::numericInputValue()
    if ($input === 'a' || $input === 'b') {
      $this->$input = static::numericInputValue($input, $value);
      return $this;
    }
    return parent::addInput($input, $value);
  }

  public function adapt(): EvaluationResult {
    if ($this->a === NULL || $this->b === NULL) {
      return new EvaluationResult(NULL);
    }
    $a = (float) $this->a;
    $b = (float) $this->b;
    $result = match ($this->operation) {
      'add' => $a + $b,
      'subtract' => $a - $b,
      'multiply' => $a * $b,
      'divide' => $b === 0.0 ? NULL : $a / $b,
      'minimum' => \min($a, $b),
      'maximum' => \max($a, $b),
      'percent_difference' => $a === 0.0 ? NULL : ($a - $b) / $a * 100,
      default => NULL,
    };
    if ($result === NULL || !\is_finite($result)) {
      return new EvaluationResult(NULL);
    }
    return new EvaluationResult(\round($result, self::PRECISION));
  }

}
