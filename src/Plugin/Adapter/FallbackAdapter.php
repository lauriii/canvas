<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Adapter;

use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Core\StringTranslation\TranslatableMarkup;

/**
 * Adapts an optional value to a required one by providing a default.
 *
 * Parametric: the output shape mirrors the `value` and `default` inputs, so
 * this adapter can populate a prop of any shape.
 *
 * @internal
 *   A plugin: its ID, input names and setting values are stored API, its
 *   class is not. See "The adapter API" in docs/prop-adapters.md.
 */
#[Adapter(
  id: self::PLUGIN_ID,
  label: new TranslatableMarkup('Fallback'),
  inputs: [
    // An empty value is this adapter's purpose: the default catches it.
    'value' => new AdapterInput(
      label: new TranslatableMarkup('Value'),
      required: TRUE,
      toleratesEmpty: TRUE,
      mirrorsOutput: TRUE,
    ),
    // The default is evaluated only when the value is empty. Its text is read
    // by visitors.
    'default' => new AdapterInput(
      label: new TranslatableMarkup('Default'),
      required: TRUE,
      mirrorsOutput: TRUE,
      branch: TRUE,
      translatable: TRUE,
    ),
  ],
  // The field menu lists a field that can be empty with it.
  fieldConversion: new FieldConversion(fields: FieldConversion::FIELDS_OPTIONAL, opensPanel: TRUE, weight: -60),
)]
final class FallbackAdapter extends AdapterBase {

  public const string PLUGIN_ID = 'fallback';

  public function adapt(array $inputs): EvaluationResult {
    $value = $inputs['value'] ?? NULL;
    return new EvaluationResult(static::isEmptyValue($value) ? ($inputs['default'] ?? NULL) : $value);
  }

}
