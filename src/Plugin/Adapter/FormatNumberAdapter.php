<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Adapter;

use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Core\StringTranslation\TranslatableMarkup;

/**
 * Adapts a number to formatted text: `68,000`, `4.0`, `€1.250,00`.
 *
 * The separators are explicit settings of the template. They do not follow
 * the language of the page, like the number field formatter of Drupal core.
 *
 * - `decimals`: the number of decimals, 0 to 6. Not set: a whole number gets
 *   none, any other number keeps its own (at most 6). A numeric text keeps
 *   the decimals it is written with: `14.50` stays `14.50`.
 * - `thousands_separator`: `comma` (default), `period`, `space` (a no-break
 *   space), `apostrophe` or `none`. Not set while the decimal separator is a
 *   comma: `period`.
 * - `decimal_separator`: `period` (default) or `comma`.
 * - `prefix` and `suffix`: literal text around the number, e.g. a currency
 *   sign or a unit.
 */
#[Adapter(
  id: self::PLUGIN_ID,
  label: new TranslatableMarkup('Format number'),
  inputs: [
    'number' => new AdapterInput(label: new TranslatableMarkup('Number'), schema: ['type' => 'number'], required: TRUE),
    // Everything but the number is a setting: no field is offered for it.
    'decimals' => new AdapterInput(
      label: new TranslatableMarkup('Decimals'),
      description: new TranslatableMarkup(
        'The number of digits after the decimal separator. Empty: as many as the number has.',
      ),
      schema: ['type' => 'integer', 'minimum' => 0, 'maximum' => 6],
      setting: TRUE,
    ),
    // The separators are a choice from a list.
    'thousands_separator' => new AdapterInput(
      label: new TranslatableMarkup('Thousands separator'),
      enumLabels: [
        'comma' => new TranslatableMarkup('Comma'),
        'period' => new TranslatableMarkup('Period'),
        'space' => new TranslatableMarkup('Space'),
        'apostrophe' => new TranslatableMarkup('Apostrophe'),
        'none' => new TranslatableMarkup('None'),
      ],
      default: 'comma',
      defaultWhen: ['decimal_separator' => ['comma' => 'period']],
      schema: ['type' => 'string', 'enum' => ['comma', 'period', 'space', 'apostrophe', 'none']],
      setting: TRUE,
    ),
    'decimal_separator' => new AdapterInput(
      label: new TranslatableMarkup('Decimal separator'),
      enumLabels: ['period' => new TranslatableMarkup('Period'), 'comma' => new TranslatableMarkup('Comma')],
      default: 'period',
      schema: ['type' => 'string', 'enum' => ['period', 'comma']],
      setting: TRUE,
    ),
    // The prefix and the suffix (a currency, a unit) are read by visitors.
    'prefix' => new AdapterInput(
      label: new TranslatableMarkup('Prefix'),
      schema: ['type' => 'string'],
      setting: TRUE,
      translatable: TRUE,
    ),
    'suffix' => new AdapterInput(
      label: new TranslatableMarkup('Suffix'),
      schema: ['type' => 'string'],
      setting: TRUE,
      translatable: TRUE,
    ),
  ],
  output: ['type' => 'string'],
  // The field menu of a text prop lists a number with it.
  fieldConversion: new FieldConversion(forProp: FieldConversion::PROP_TEXT, weight: -40),
)]
final class FormatNumberAdapter extends AdapterBase {

  public const string PLUGIN_ID = 'format_number';

  /**
   * The highest number of decimals.
   */
  private const int MAX_DECIMALS = 6;

  public function processInput(string $input, mixed $value): mixed {
    // Numeric text is accepted next to the declared `number` shape. It is
    // kept as it is: the decimals it is written with count.
    // @see \Drupal\canvas\Plugin\Adapter\AdapterBase::numericInputValue()
    // @see ::adapt()
    if ($input === 'number') {
      return static::numericInputValue($input, $value) === NULL ? NULL : $value;
    }
    // An empty separator means "not set".
    if (($input === 'thousands_separator' || $input === 'decimal_separator') && static::isEmptyValue($value)) {
      return NULL;
    }
    return parent::processInput($input, $value);
  }

  /**
   * {@inheritdoc}
   */
  public function validateConfiguredInputs(array $static_input_values, array $other_input_names): void {
    // An empty separator means "not set".
    // @see ::processInput()
    foreach (['thousands_separator', 'decimal_separator'] as $input) {
      if (static::isEmptyValue($static_input_values[$input] ?? NULL)) {
        unset($static_input_values[$input]);
      }
    }
    parent::validateConfiguredInputs($static_input_values, $other_input_names);
  }

  public function adapt(array $inputs): EvaluationResult {
    $raw_number = $inputs['number'] ?? NULL;
    $number = static::numericInputValue('number', $raw_number);
    if ($number === NULL || (\is_float($number) && !\is_finite($number))) {
      return new EvaluationResult(NULL);
    }
    // The declared defaults of the separators say the same: keep them in
    // line, the editor shows them as the selected separators.
    $decimal_separator = $inputs['decimal_separator'] ?? 'period';
    // Never default to the same character for both separators.
    $thousands_separator = $inputs['thousands_separator'] ?? ($decimal_separator === 'comma' ? 'period' : 'comma');
    $decimals = $inputs['decimals'] ?? self::countDecimals($raw_number, $number);
    \assert(\is_int($decimals));
    $formatted = \number_format(
      (float) $number,
      $decimals,
      $decimal_separator === 'comma' ? ',' : '.',
      match ($thousands_separator) {
        'period' => '.',
        // A no-break space: a number must not wrap between its digit groups.
        'space' => "\u{00A0}",
        'apostrophe' => "'",
        'none' => '',
        default => ',',
      },
    );
    return new EvaluationResult(($inputs['prefix'] ?? '') . $formatted . ($inputs['suffix'] ?? ''));
  }

  /**
   * Counts the decimals a number is written with.
   *
   * @param mixed $raw
   *   The received input value: a number or a numeric text.
   * @param int|float $number
   *   That value as a number.
   */
  private static function countDecimals(mixed $raw, int|float $number): int {
    // A numeric text (an exact decimal number) keeps its trailing zeros.
    if (\is_string($raw) && \preg_match('/^\s*[+-]?\d*\.(\d+)\s*$/', $raw, $matches) === 1) {
      return \min(self::MAX_DECIMALS, \strlen($matches[1]));
    }
    if (\is_int($number) || !\is_finite($number)) {
      return 0;
    }
    $fraction = \explode('.', \number_format($number, self::MAX_DECIMALS, '.', ''))[1] ?? '';
    return \strlen(\rtrim($fraction, '0'));
  }

}
