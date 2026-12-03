<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Adapter;

use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Core\StringTranslation\TranslatableMarkup;

/**
 * Adapts a count to its singular or plural text: "1 review", "128 reviews".
 *
 * `@count` in either text is replaced by the number. Without `@count` the
 * output is only the word, for use in a following Compose text step. There
 * are two forms: the singular text is used for exactly 1, the plural text for
 * every other count (0, 2, -1). The plural rules of other languages are not
 * applied.
 */
#[Adapter(
  id: self::PLUGIN_ID,
  label: new TranslatableMarkup('Singular or plural'),
  inputs: [
    'count' => new AdapterInput(schema: ['type' => 'integer'], required: TRUE),
    // The two texts are settings: no field is offered for them. They are read
    // by visitors.
    'singular' => new AdapterInput(schema: ['type' => 'string'], required: TRUE, setting: TRUE, translatable: TRUE),
    'plural' => new AdapterInput(schema: ['type' => 'string'], required: TRUE, setting: TRUE, translatable: TRUE),
  ],
  output: ['type' => 'string'],
)]
final class PluralAdapter extends AdapterBase {

  public const string PLUGIN_ID = 'plural';

  /**
   * The placeholder that the count replaces in the singular and plural text.
   */
  public const string COUNT_PLACEHOLDER = '@count';

  protected ?int $count = NULL;

  protected ?string $singular = NULL;

  protected ?string $plural = NULL;

  public function adapt(): EvaluationResult {
    if ($this->count === NULL) {
      return new EvaluationResult(NULL);
    }
    $text = $this->count === 1 ? $this->singular : $this->plural;
    if (static::isEmptyValue($text)) {
      return new EvaluationResult(NULL);
    }
    \assert(\is_string($text));
    return new EvaluationResult(\str_replace(self::COUNT_PLACEHOLDER, (string) $this->count, $text));
  }

}
