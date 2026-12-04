<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Adapter;

use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Core\StringTranslation\TranslatableMarkup;

/**
 * Converts a UNIX timestamp to a date.
 *
 * @internal
 *   A plugin: its ID, input names and setting values are stored API, its
 *   class is not. See "The adapter API" in docs/prop-adapters.md.
 */
#[Adapter(
  id: self::PLUGIN_ID,
  label: new TranslatableMarkup('UNIX timestamp to date'),
  inputs: [
    'unix' => new AdapterInput(
      label: new TranslatableMarkup('Timestamp'),
      schema: ['type' => 'integer'],
      required: TRUE,
    ),
  ],
  output: ['type' => 'string', 'format' => 'date'],
)]
final class UnixTimestampToDateAdapter extends AdapterBase {

  public const string PLUGIN_ID = 'unix_to_date';

  public function adapt(array $inputs): EvaluationResult {
    // Without a timestamp there is nothing to convert.
    if (!\is_int($inputs['unix'] ?? NULL)) {
      return new EvaluationResult(NULL);
    }
    // @todo Ensure that the `unix` input is constrained to the appropriate range.
    $datetime = \DateTime::createFromFormat('U', (string) $inputs['unix']);
    \assert($datetime !== FALSE);
    return new EvaluationResult($datetime->format('Y-m-d'));
  }

}
