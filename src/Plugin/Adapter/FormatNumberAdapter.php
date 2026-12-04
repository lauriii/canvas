<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Adapter;

use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Core\Cache\CacheableMetadata;
use Drupal\Core\Language\LanguageManagerInterface;
use Drupal\Core\Plugin\ContainerFactoryPluginInterface;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Symfony\Component\DependencyInjection\ContainerInterface;

/**
 * Adapts a number to formatted text: `68,000`, `4.0`, `€1.250,00`.
 *
 * By default the separators follow the language of the page: `1,234.5` in
 * English, `1.234,5` in German, `1 234,5` in French. They are those of the
 * PHP intl extension (ICU) for the language, else a period and a comma. A
 * template can set them instead, the same for every language. The two never
 * come out as the same character: a separator that follows the language and
 * would be the same as the one the template sets is the other of a period
 * and a comma (a decimal comma in English: `1.234,5`).
 *
 * - `decimals`: the number of decimals, 0 to 6. Not set: a whole number gets
 *   none, any other number keeps its own (at most 6). A numeric text keeps
 *   the decimals it is written with: `14.50` stays `14.50`.
 * - `thousands_separator`: `language` (default), `comma`, `period`, `space`
 *   (a no-break space), `apostrophe` or `none`. Not set while the decimal
 *   separator is set to a comma or a period: the other one of those two.
 * - `decimal_separator`: `language` (default), `period` or `comma`. Not set
 *   while the thousands separator is set to a comma or a period: the other
 *   one of those two.
 * - `prefix` and `suffix`: literal text around the number, e.g. a currency
 *   sign or a unit. They are translatable.
 *
 * @internal
 *   A plugin: its ID, input names and setting values are stored API, its
 *   class is not. See "The adapter API" in docs/prop-adapters.md.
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
    // The separators are a choice from a list. By default they follow the
    // language of the page: they are not translated.
    'thousands_separator' => new AdapterInput(
      label: new TranslatableMarkup('Thousands separator'),
      description: new TranslatableMarkup('Per language: the separator of the language of the page.'),
      enumLabels: [
        self::LANGUAGE => new TranslatableMarkup('Per language'),
        'comma' => new TranslatableMarkup('Comma'),
        'period' => new TranslatableMarkup('Period'),
        'space' => new TranslatableMarkup('Space'),
        'apostrophe' => new TranslatableMarkup('Apostrophe'),
        'none' => new TranslatableMarkup('None'),
      ],
      default: self::LANGUAGE,
      defaultWhen: ['decimal_separator' => ['comma' => 'period', 'period' => 'comma']],
      schema: ['type' => 'string', 'enum' => [self::LANGUAGE, 'comma', 'period', 'space', 'apostrophe', 'none']],
      setting: TRUE,
    ),
    'decimal_separator' => new AdapterInput(
      label: new TranslatableMarkup('Decimal separator'),
      description: new TranslatableMarkup('Per language: the separator of the language of the page.'),
      enumLabels: [
        self::LANGUAGE => new TranslatableMarkup('Per language'),
        'period' => new TranslatableMarkup('Period'),
        'comma' => new TranslatableMarkup('Comma'),
      ],
      default: self::LANGUAGE,
      defaultWhen: ['thousands_separator' => ['comma' => 'period', 'period' => 'comma']],
      schema: ['type' => 'string', 'enum' => [self::LANGUAGE, 'period', 'comma']],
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
final class FormatNumberAdapter extends AdapterBase implements ContainerFactoryPluginInterface {

  public const string PLUGIN_ID = 'format_number';

  /**
   * The separator setting that follows the language of the page.
   */
  public const string LANGUAGE = 'language';

  public function __construct(
    array $configuration,
    $plugin_id,
    $plugin_definition,
    private readonly LanguageManagerInterface $languageManager,
  ) {
    parent::__construct($configuration, $plugin_id, $plugin_definition);
  }

  public static function create(ContainerInterface $container, array $configuration, $plugin_id, $plugin_definition): static {
    return new static(
      $configuration,
      $plugin_id,
      $plugin_definition,
      $container->get(LanguageManagerInterface::class),
    );
  }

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
    // line, the editor shows them as the selected separators. Never default
    // to the same character for both separators.
    $decimal_separator = $inputs['decimal_separator'] ?? match ($inputs['thousands_separator'] ?? NULL) {
      'comma' => 'period',
      'period' => 'comma',
      default => self::LANGUAGE,
    };
    $thousands_separator = $inputs['thousands_separator'] ?? match ($decimal_separator) {
      'comma' => 'period',
      'period' => 'comma',
      default => self::LANGUAGE,
    };
    $decimals = $inputs['decimals'] ?? self::countDecimals($raw_number, $number);
    \assert(\is_int($decimals));
    $cacheability = new CacheableMetadata();
    $language_separators = ['.', ','];
    if ($decimal_separator === self::LANGUAGE || $thousands_separator === self::LANGUAGE) {
      $language_separators = $this->getLanguageSeparators();
      $cacheability->addCacheContexts(['languages:language_interface']);
    }
    $decimal = match ($decimal_separator) {
      'comma' => ',',
      'period' => '.',
      default => $language_separators[0],
    };
    $thousands = match ($thousands_separator) {
      'comma' => ',',
      'period' => '.',
      // A no-break space: a number must not wrap between its digit groups.
      'space' => "\u{00A0}",
      'apostrophe' => "'",
      'none' => '',
      default => $language_separators[1],
    };
    // A separator that follows the language is never the same character as
    // the one the template sets: it is then the other of a period and a
    // comma. Both set to the same character stay so: the template asks for
    // it.
    if ($decimal === $thousands) {
      if ($thousands_separator === self::LANGUAGE && $decimal_separator !== self::LANGUAGE) {
        $thousands = $decimal === '.' ? ',' : '.';
      }
      elseif ($decimal_separator === self::LANGUAGE && $thousands_separator !== self::LANGUAGE) {
        $decimal = $thousands === '.' ? ',' : '.';
      }
    }
    $formatted = \number_format((float) $number, $decimals, $decimal, $thousands);
    return new EvaluationResult(($inputs['prefix'] ?? '') . $formatted . ($inputs['suffix'] ?? ''), $cacheability);
  }

  /**
   * Gets the separators of the language of the page.
   *
   * @return array{string, string}
   *   The decimal separator and the thousands separator: those of the PHP
   *   intl extension (ICU) for the current interface language, else a period
   *   and a comma. Only the characters follow the language: the digits are
   *   grouped by three from 1,000 on, also in a language whose numbers are
   *   grouped otherwise (Spanish leaves 1234 ungrouped, Hindi groups by two
   *   above 1,000).
   */
  private function getLanguageSeparators(): array {
    if (!\class_exists(\NumberFormatter::class)) {
      return ['.', ','];
    }
    try {
      $formatter = \NumberFormatter::create($this->languageManager->getCurrentLanguage()->getId(), \NumberFormatter::DECIMAL);
    }
    catch (\ValueError | \IntlException) {
      // A language code that ICU does not accept.
      $formatter = NULL;
    }
    if ($formatter === NULL) {
      return ['.', ','];
    }
    $decimal = $formatter->getSymbol(\NumberFormatter::DECIMAL_SEPARATOR_SYMBOL);
    $thousands = $formatter->getSymbol(\NumberFormatter::GROUPING_SEPARATOR_SYMBOL);
    return [
      \is_string($decimal) && $decimal !== '' ? $decimal : '.',
      \is_string($thousands) ? $thousands : ',',
    ];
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
