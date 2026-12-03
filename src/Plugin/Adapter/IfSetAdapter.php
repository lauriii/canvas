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
 */
#[Adapter(
  id: self::PLUGIN_ID,
  label: new TranslatableMarkup('If set'),
  inputs: [
    // An empty value is exactly what this adapter tests.
    'value' => new AdapterInput(required: TRUE, toleratesEmpty: TRUE),
    'negate' => new AdapterInput(schema: ['type' => 'boolean'], toleratesEmpty: TRUE),
    // Only the selected branch is evaluated. Its text is read by visitors.
    'then' => new AdapterInput(required: TRUE, mirrorsOutput: TRUE, branch: TRUE, translatable: TRUE),
    // Without an else branch, an empty value yields an empty output.
    'else' => new AdapterInput(requiredWhenOutputRequired: TRUE, mirrorsOutput: TRUE, branch: TRUE, translatable: TRUE),
  ],
)]
final class IfSetAdapter extends AdapterBase {

  public const string PLUGIN_ID = 'if_set';

  protected mixed $value = NULL;

  protected ?bool $negate = NULL;

  protected mixed $then = NULL;

  protected mixed $else = NULL;

  public function adapt(): EvaluationResult {
    $is_set = !static::isEmptyValue($this->value);
    if ($this->negate) {
      $is_set = !$is_set;
    }
    return new EvaluationResult($is_set ? $this->then : $this->else);
  }

}
