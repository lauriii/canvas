<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Adapter;

use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Core\StringTranslation\TranslatableMarkup;

#[Adapter(
  id: self::PLUGIN_ID,
  label: new TranslatableMarkup('UNIX timestamp to date'),
  inputs: [
    'unix' => new AdapterInput(schema: ['type' => 'integer'], required: TRUE),
  ],
  output: ['type' => 'string', 'format' => 'date'],
)]
final class UnixTimestampToDateAdapter extends AdapterBase {

  public const string PLUGIN_ID = 'unix_to_date';

  protected int $unix;

  public function adapt(): EvaluationResult {
    // @todo Ensure that the `unix` input is constrained to the appropriate range.
    $datetime = \DateTime::createFromFormat('U', (string) $this->unix);
    \assert($datetime !== FALSE);
    return new EvaluationResult($datetime->format('Y-m-d'));
  }

}
