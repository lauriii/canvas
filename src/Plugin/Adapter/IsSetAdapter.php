<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Adapter;

use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Core\StringTranslation\TranslatableMarkup;

/**
 * Adapts any value to a boolean: whether the value is set (non-empty).
 *
 * @internal
 *   A plugin: its ID, input names and setting values are stored API, its
 *   class is not. See "The adapter API" in docs/prop-adapters.md.
 */
#[Adapter(
  id: self::PLUGIN_ID,
  label: new TranslatableMarkup('Is set / not set'),
  inputs: [
    // An empty value is exactly what this adapter reports on: the output is
    // always a boolean.
    'value' => new AdapterInput(label: new TranslatableMarkup('Value'), required: TRUE, toleratesEmpty: TRUE),
    'negate' => new AdapterInput(
      label: new TranslatableMarkup('Negate'),
      default: FALSE,
      schema: ['type' => 'boolean'],
      toleratesEmpty: TRUE,
    ),
  ],
  output: ['type' => 'boolean'],
  // The condition row of the editor shows it with these operators.
  condition: new AdapterCondition(
    operators: [
      'is_set' => new ConditionOperator(label: new TranslatableMarkup('is set'), settings: ['negate' => FALSE]),
      'is_not_set' => new ConditionOperator(label: new TranslatableMarkup('is not set'), settings: ['negate' => TRUE]),
    ],
    weight: -60,
  ),
  // The field menu of a boolean prop lists any field that can be empty with
  // it.
  fieldConversion: new FieldConversion(
    forProp: FieldConversion::PROP_BOOLEAN,
    fields: FieldConversion::FIELDS_OPTIONAL,
    hint: new TranslatableMarkup('Is set'),
    weight: -20,
  ),
)]
final class IsSetAdapter extends AdapterBase {

  public const string PLUGIN_ID = 'is_set';

  public function adapt(array $inputs): EvaluationResult {
    $is_set = !static::isEmptyValue($inputs['value'] ?? NULL);
    return new EvaluationResult(($inputs['negate'] ?? NULL) ? !$is_set : $is_set);
  }

}
