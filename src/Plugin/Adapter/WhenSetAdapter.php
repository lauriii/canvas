<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Adapter;

use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Core\StringTranslation\TranslatableMarkup;

/**
 * Adapts any value conditionally: if it is set (non-empty), then/else results.
 *
 * The conditional sibling of `is_set`, which outputs a boolean. With
 * `negate`, this also covers "if not set". A value is set unless it is
 * absent, an empty text or an empty list: an unchecked checkbox (FALSE) and
 * the number 0 are set. Parametric: the output shape mirrors the `then` and
 * `else` inputs, so this adapter can populate a prop of any shape.
 *
 * @see \Drupal\canvas\Plugin\Adapter\IsSetAdapter
 *
 * @internal
 *   A plugin: its ID, input names and setting values are stored API, its
 *   class is not. See "The adapter API" in docs/prop-adapters.md.
 */
#[Adapter(
  id: self::PLUGIN_ID,
  label: new TranslatableMarkup('If set'),
  inputs: [
    // An empty value is exactly what this adapter tests.
    'value' => new AdapterInput(label: new TranslatableMarkup('Value'), required: TRUE, toleratesEmpty: TRUE),
    'negate' => new AdapterInput(
      label: new TranslatableMarkup('Negate'),
      default: FALSE,
      schema: ['type' => 'boolean'],
      toleratesEmpty: TRUE,
    ),
    // Only the selected branch is evaluated. Its text is read by visitors.
    'then' => new AdapterInput(
      label: new TranslatableMarkup('Then'),
      required: TRUE,
      mirrorsOutput: TRUE,
      branch: TRUE,
      translatable: TRUE,
    ),
    // Without an else branch, an empty value yields an empty output.
    'else' => new AdapterInput(
      label: new TranslatableMarkup('Else'),
      requiredWhenOutputRequired: TRUE,
      mirrorsOutput: TRUE,
      branch: TRUE,
      translatable: TRUE,
    ),
  ],
  // The condition row of the editor shows it with these operators.
  condition: new AdapterCondition(
    operators: [
      'is_set' => new ConditionOperator(label: new TranslatableMarkup('is set'), settings: ['negate' => FALSE]),
      'is_not_set' => new ConditionOperator(label: new TranslatableMarkup('is not set'), settings: ['negate' => TRUE]),
    ],
    weight: -50,
  ),
)]
final class WhenSetAdapter extends AdapterBase {

  public const string PLUGIN_ID = 'when_set';

  public function adapt(array $inputs): EvaluationResult {
    $is_set = !static::isEmptyValue($inputs['value'] ?? NULL);
    if ($inputs['negate'] ?? NULL) {
      $is_set = !$is_set;
    }
    return new EvaluationResult($is_set ? ($inputs['then'] ?? NULL) : ($inputs['else'] ?? NULL));
  }

}
