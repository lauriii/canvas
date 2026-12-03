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
    'number' => new AdapterInput(schema: ['type' => 'number'], required: TRUE),
    // Everything but the number is a setting: no field is offered for it.
    'decimals' => new AdapterInput(schema: ['type' => 'integer', 'minimum' => 0, 'maximum' => 6], setting: TRUE),
    // The separators are a choice from a list.
    'thousands_separator' => new AdapterInput(
      schema: ['type' => 'string', 'enum' => ['comma', 'period', 'space', 'apostrophe', 'none']],
      setting: TRUE,
    ),
    'decimal_separator' => new AdapterInput(schema: ['type' => 'string', 'enum' => ['period', 'comma']], setting: TRUE),
    // The prefix and the suffix (a currency, a unit) are read by visitors.
    'prefix' => new AdapterInput(schema: ['type' => 'string'], setting: TRUE, translatable: TRUE),
    'suffix' => new AdapterInput(schema: ['type' => 'string'], setting: TRUE, translatable: TRUE),
  ],
  output: ['type' => 'string'],
)]
final class FormatNumberAdapter extends AdapterBase {

  public const string PLUGIN_ID = 'format_number';

  /**
   * The highest number of decimals.
   */
  private const int MAX_DECIMALS = 6;

  protected int|float|null $number = NULL;

  /**
   * The number of decimals the received number is written with.
   */
  protected int $ownDecimals = 0;

  protected ?int $decimals = NULL;

  protected ?string $thousandsSeparator = NULL;

  protected ?string $decimalSeparator = NULL;

  protected ?string $prefix = NULL;

  protected ?string $suffix = NULL;

  public function addInput(string $input, mixed $value): AdapterBase {
    // Numeric text is accepted next to the declared `number` shape.
    // @see \Drupal\canvas\Plugin\Adapter\AdapterBase::numericInputValue()
    if ($input === 'number') {
      $this->number = static::numericInputValue($input, $value);
      $this->ownDecimals = $this->number === NULL ? 0 : self::countDecimals($value, $this->number);
      return $this;
    }
    // These input names are not valid property names per the coding
    // standards.
    if ($input === 'thousands_separator' || $input === 'decimal_separator') {
      $value = static::isEmptyValue($value) ? NULL : $value;
      if ($value !== NULL) {
        $this->validateInputValue($input, $this->getInputs()[$input]->schema, $value);
      }
      if ($input === 'thousands_separator') {
        $this->thousandsSeparator = $value;
      }
      else {
        $this->decimalSeparator = $value;
      }
      return $this;
    }
    return parent::addInput($input, $value);
  }

  /**
   * {@inheritdoc}
   */
  public function validateConfiguredInputs(array $static_input_values, array $other_input_names): void {
    // An empty separator means "not set".
    // @see ::addInput()
    foreach (['thousands_separator', 'decimal_separator'] as $input) {
      if (static::isEmptyValue($static_input_values[$input] ?? NULL)) {
        unset($static_input_values[$input]);
      }
    }
    parent::validateConfiguredInputs($static_input_values, $other_input_names);
  }

  public function adapt(): EvaluationResult {
    if ($this->number === NULL || (\is_float($this->number) && !\is_finite($this->number))) {
      return new EvaluationResult(NULL);
    }
    // The transform panel shows these defaults as the selected separators:
    // keep `INPUT_PANEL_RULES` in adapters/model/slots.ts in line with them.
    // @see ui/src/components/form/components/drupal/adapters/model/slots.ts
    $decimal_separator = $this->decimalSeparator ?? 'period';
    // Never default to the same character for both separators.
    $thousands_separator = $this->thousandsSeparator ?? ($decimal_separator === 'comma' ? 'period' : 'comma');
    $formatted = \number_format(
      (float) $this->number,
      $this->decimals ?? $this->ownDecimals,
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
    return new EvaluationResult(($this->prefix ?? '') . $formatted . ($this->suffix ?? ''));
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
