<?php

declare(strict_types=1);

namespace Drupal\canvas_adapters_extra\Plugin\Adapter;

use Drupal\canvas\Plugin\Adapter\Adapter;
use Drupal\canvas\Plugin\Adapter\AdapterBase;
use Drupal\canvas\Plugin\Adapter\AdapterInput;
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
 *
 * It uses the adapter API of Canvas only, as an adapter of another module
 * would: see "The adapter API" in docs/prop-adapters.md.
 *
 * @internal
 *   A plugin: its ID, input names and setting values are stored API, its
 *   class is not. See "The adapter API" in docs/prop-adapters.md.
 */
#[Adapter(
  id: self::PLUGIN_ID,
  label: new TranslatableMarkup('Calculate'),
  inputs: [
    'a' => new AdapterInput(label: new TranslatableMarkup('A'), schema: ['type' => 'number'], required: TRUE),
    // The operation is a setting: no field is offered for it.
    'operation' => new AdapterInput(
      label: new TranslatableMarkup('Operation'),
      enumLabels: [
        'add' => new TranslatableMarkup('Add'),
        'subtract' => new TranslatableMarkup('Subtract'),
        'multiply' => new TranslatableMarkup('Multiply'),
        'divide' => new TranslatableMarkup('Divide'),
        'minimum' => new TranslatableMarkup('Minimum'),
        'maximum' => new TranslatableMarkup('Maximum'),
        'percent_difference' => new TranslatableMarkup('Percent difference'),
      ],
      schema: [
        'type' => 'string',
        'enum' => ['add', 'subtract', 'multiply', 'divide', 'minimum', 'maximum', 'percent_difference'],
      ],
      required: TRUE,
      setting: TRUE,
    ),
    'b' => new AdapterInput(label: new TranslatableMarkup('B'), schema: ['type' => 'number'], required: TRUE),
  ],
  output: ['type' => 'number'],
)]
final class CalculateAdapter extends AdapterBase {

  public const string PLUGIN_ID = 'calculate';

  /**
   * The number of decimals the result is rounded to.
   */
  private const int PRECISION = 6;

  public function processInput(string $input, mixed $value): mixed {
    // Numeric text is accepted next to the declared `number` shape.
    // @see \Drupal\canvas\Plugin\Adapter\AdapterBase::numericInputValue()
    if ($input === 'a' || $input === 'b') {
      return static::numericInputValue($input, $value);
    }
    return parent::processInput($input, $value);
  }

  public function adapt(array $inputs): EvaluationResult {
    if (($inputs['a'] ?? NULL) === NULL || ($inputs['b'] ?? NULL) === NULL) {
      return new EvaluationResult(NULL);
    }
    $a = (float) $inputs['a'];
    $b = (float) $inputs['b'];
    $result = match ($inputs['operation'] ?? NULL) {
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
