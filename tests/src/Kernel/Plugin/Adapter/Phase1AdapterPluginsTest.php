<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\Plugin\Adapter;

// cspell:ignore Aalert Cevil Fjavascript

use Drupal\canvas\EventSubscriber\CanvasOutputExpirySubscriber;
use Drupal\canvas\Exception\AdapterInputException;
use Drupal\canvas\Plugin\Adapter\Adapter;
use Drupal\canvas\Plugin\Adapter\AdapterInterface;
use Drupal\canvas\Plugin\Adapter\BuildUrlAdapter;
use Drupal\canvas\Plugin\Adapter\CalculateAdapter;
use Drupal\canvas\Plugin\Adapter\CombineAdapter;
use Drupal\canvas\Plugin\Adapter\CompareAdapter;
use Drupal\canvas\Plugin\Adapter\ContainsAdapter;
use Drupal\canvas\Plugin\Adapter\DateConditionAdapter;
use Drupal\canvas\Plugin\Adapter\DayCountAdapter;
use Drupal\canvas\Plugin\Adapter\DeferredInput;
use Drupal\canvas\Plugin\Adapter\EqualsAdapter;
use Drupal\canvas\Plugin\Adapter\FallbackAdapter;
use Drupal\canvas\Plugin\Adapter\FormatDateAdapter;
use Drupal\canvas\Plugin\Adapter\FormatNumberAdapter;
use Drupal\canvas\Plugin\Adapter\IfSetAdapter;
use Drupal\canvas\Plugin\Adapter\IsSetAdapter;
use Drupal\canvas\Plugin\Adapter\MappingAdapter;
use Drupal\canvas\Plugin\Adapter\PluralAdapter;
use Drupal\canvas\Plugin\AdapterManager;
use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\canvas\PropSource\AdaptedPropSource;
use Drupal\canvas\PropSource\PropSource;
use Drupal\canvas\PropSource\StaticPropSource;
use Drupal\Component\Datetime\Time;
use Drupal\Core\Cache\Cache;
use Drupal\Core\Datetime\DateFormatterInterface;
use Drupal\Core\Datetime\Entity\DateFormat;
use Drupal\Core\Http\Exception\CacheableAccessDeniedHttpException;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Drupal\field\Entity\FieldConfig;
use Drupal\field\Entity\FieldStorageConfig;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\Tests\user\Traits\UserCreationTrait;
use Drupal\user\Entity\User;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;

/**
 * Tests the Phase 1 adapter catalog.
 *
 * Each adapter is exercised through the real
 * `PropSource::parse()->evaluate()` path, i.e. exactly as stored component
 * trees evaluate it.
 *
 * @see https://www.drupal.org/project/canvas/issues/3464003
 */
#[CoversClass(IsSetAdapter::class)]
#[CoversClass(FormatDateAdapter::class)]
#[CoversClass(FallbackAdapter::class)]
#[CoversClass(EqualsAdapter::class)]
#[CoversClass(ContainsAdapter::class)]
#[CoversClass(MappingAdapter::class)]
#[CoversClass(CombineAdapter::class)]
#[CoversClass(CompareAdapter::class)]
#[CoversClass(DateConditionAdapter::class)]
#[CoversClass(IfSetAdapter::class)]
#[CoversClass(FormatNumberAdapter::class)]
#[CoversClass(PluralAdapter::class)]
#[CoversClass(CalculateAdapter::class)]
#[CoversClass(BuildUrlAdapter::class)]
#[CoversClass(DayCountAdapter::class)]
#[Group('canvas')]
#[Group('canvas_data_model')]
#[RunTestsInSeparateProcesses]
final class Phase1AdapterPluginsTest extends CanvasKernelTestBase {

  use UserCreationTrait;

  /**
   * {@inheritdoc}
   */
  protected static $modules = ['field'];

  /**
   * Builds the array representation of a static string prop source.
   */
  private static function staticString(string $value): array {
    return [
      'sourceType' => 'static:field_item:string',
      'value' => $value,
      'expression' => 'ℹ︎string␟value',
    ];
  }

  /**
   * Builds the array representation of a static integer prop source.
   */
  private static function staticInteger(int $value): array {
    return [
      'sourceType' => 'static:field_item:integer',
      'value' => $value,
      'expression' => 'ℹ︎integer␟value',
    ];
  }

  /**
   * Builds the array representation of a static number prop source.
   */
  private static function staticNumber(float $value): array {
    return [
      'sourceType' => 'static:field_item:float',
      'value' => $value,
      'expression' => 'ℹ︎float␟value',
    ];
  }

  /**
   * Builds the array representation of a static date-only prop source.
   */
  private static function staticDate(string $value): array {
    return [
      'sourceType' => 'static:field_item:datetime',
      'value' => $value,
      'expression' => 'ℹ︎datetime␟value',
      'sourceTypeSettings' => ['storage' => ['datetime_type' => 'date']],
    ];
  }

  /**
   * Builds the array representation of a static boolean prop source.
   */
  private static function staticBoolean(bool $value): array {
    return [
      'sourceType' => 'static:field_item:boolean',
      'value' => $value,
      'expression' => 'ℹ︎boolean␟value',
    ];
  }

  /**
   * @param array<string, mixed> $adapter_inputs
   */
  #[DataProvider('providerAdapt')]
  public function testAdapt(string $adapter_id, array $adapter_inputs, mixed $expected): void {
    $source = PropSource::parse([
      'sourceType' => "adapter:$adapter_id",
      'adapterInputs' => $adapter_inputs,
    ]);
    $this->assertInstanceOf(AdaptedPropSource::class, $source);
    // Prove serialization round-trips.
    $this->assertSame($source->toArray(), PropSource::parse(\json_decode((string) $source, TRUE))->toArray());
    $this->assertSame($expected, $source->evaluate(NULL, is_required: FALSE)->value);
  }

  public static function providerAdapt(): \Generator {
    // Is set / not set.
    yield 'is_set: set' => ['is_set', ['value' => self::staticString('hello')], TRUE];
    yield 'is_set: empty string' => ['is_set', ['value' => self::staticString('')], FALSE];
    yield 'is_set: negated' => ['is_set', ['value' => self::staticString(''), 'negate' => self::staticBoolean(TRUE)], TRUE];

    // Prefix / suffix.

    // Fallback.
    yield 'fallback: value present' => ['fallback', ['value' => self::staticString('actual'), 'default' => self::staticString('default')], 'actual'];
    yield 'fallback: value empty' => ['fallback', ['value' => self::staticString(''), 'default' => self::staticString('default')], 'default'];

    // Equals: the "Free instead of $0.00" scenario, with loose comparison
    // because the UI enters comparison values as text.
    yield 'equals: match' => ['equals', ['value' => self::staticInteger(0), 'comparison' => self::staticString('0'), 'then' => self::staticString('Free'), 'else' => self::staticString('Paid')], 'Free'];
    yield 'equals: no match' => ['equals', ['value' => self::staticInteger(99), 'comparison' => self::staticString('0'), 'then' => self::staticString('Free'), 'else' => self::staticString('Paid')], 'Paid'];
    yield 'equals: no match, no else' => ['equals', ['value' => self::staticInteger(99), 'comparison' => self::staticString('0'), 'then' => self::staticString('Free')], NULL];
    yield 'equals: negated' => ['equals', ['value' => self::staticInteger(0), 'comparison' => self::staticString('0'), 'negate' => self::staticBoolean(TRUE), 'then' => self::staticString('Free'), 'else' => self::staticString('Paid')], 'Paid'];
    // Equals: two texts match only when identical, even if both look numeric.
    yield 'equals: identical text' => ['equals', ['value' => self::staticString('00123'), 'comparison' => self::staticString('00123'), 'then' => self::staticString('y'), 'else' => self::staticString('n')], 'y'];
    yield 'equals: numeric-looking text, leading zeros' => ['equals', ['value' => self::staticString('00123'), 'comparison' => self::staticString('123'), 'then' => self::staticString('y'), 'else' => self::staticString('n')], 'n'];
    yield 'equals: numeric-looking text, exponent' => ['equals', ['value' => self::staticString('1e3'), 'comparison' => self::staticString('1000'), 'then' => self::staticString('y'), 'else' => self::staticString('n')], 'n'];
    // Equals: a boolean matches the text an author would enter for it.
    yield 'equals: TRUE vs "true"' => ['equals', ['value' => self::staticBoolean(TRUE), 'comparison' => self::staticString('true'), 'then' => self::staticString('y'), 'else' => self::staticString('n')], 'y'];
    yield 'equals: TRUE vs "1"' => ['equals', ['value' => self::staticBoolean(TRUE), 'comparison' => self::staticString('1'), 'then' => self::staticString('y'), 'else' => self::staticString('n')], 'y'];
    yield 'equals: TRUE vs "false"' => ['equals', ['value' => self::staticBoolean(TRUE), 'comparison' => self::staticString('false'), 'then' => self::staticString('y'), 'else' => self::staticString('n')], 'n'];
    yield 'equals: FALSE vs "false"' => ['equals', ['value' => self::staticBoolean(FALSE), 'comparison' => self::staticString('false'), 'then' => self::staticString('y'), 'else' => self::staticString('n')], 'y'];
    yield 'equals: FALSE vs "0"' => ['equals', ['value' => self::staticBoolean(FALSE), 'comparison' => self::staticString('0'), 'then' => self::staticString('y'), 'else' => self::staticString('n')], 'y'];
    yield 'equals: FALSE vs "true"' => ['equals', ['value' => self::staticBoolean(FALSE), 'comparison' => self::staticString('true'), 'then' => self::staticString('y'), 'else' => self::staticString('n')], 'n'];
    yield 'equals: TRUE vs unrelated text' => ['equals', ['value' => self::staticBoolean(TRUE), 'comparison' => self::staticString('yes'), 'then' => self::staticString('y'), 'else' => self::staticString('n')], 'n'];

    // Contains, with all three match positions and negation.
    yield 'contains: default position' => ['contains', ['text' => self::staticString('hello world'), 'needle' => self::staticString('lo wo'), 'then' => self::staticString('y'), 'else' => self::staticString('n')], 'y'];
    yield 'contains: starts_with' => ['contains', ['text' => self::staticString('hello world'), 'needle' => self::staticString('hello'), 'position' => self::staticString('starts_with'), 'then' => self::staticString('y'), 'else' => self::staticString('n')], 'y'];
    yield 'contains: ends_with, no match' => ['contains', ['text' => self::staticString('hello world'), 'needle' => self::staticString('hello'), 'position' => self::staticString('ends_with'), 'then' => self::staticString('y'), 'else' => self::staticString('n')], 'n'];
    yield 'contains: negated' => ['contains', ['text' => self::staticString('hello world'), 'needle' => self::staticString('xyz'), 'negate' => self::staticBoolean(TRUE), 'then' => self::staticString('y'), 'else' => self::staticString('n')], 'y'];

    // Mapping: the "option value drives a component variant" scenario. A
    // case and its output are a pair of inputs with the same number.
    $pairs = [
      'case_1' => self::staticString('blue'),
      'output_1' => self::staticString('primary'),
      'case_2' => self::staticString('red'),
      'output_2' => self::staticString('danger'),
    ];
    yield 'mapping: match' => ['mapping', ['value' => self::staticString('blue')] + $pairs + ['default' => self::staticString('neutral')], 'primary'];
    yield 'mapping: second pair matches' => ['mapping', ['value' => self::staticString('red')] + $pairs + ['default' => self::staticString('neutral')], 'danger'];
    yield 'mapping: unmatched value falls back to default' => ['mapping', ['value' => self::staticString('green')] + $pairs + ['default' => self::staticString('neutral')], 'neutral'];
    yield 'mapping: unmatched value without default' => ['mapping', ['value' => self::staticString('green')] + $pairs, NULL];
    yield 'mapping: empty value falls back to default' => ['mapping', ['value' => self::staticString('')] + $pairs + ['default' => self::staticString('neutral')], 'neutral'];
    // The numbers in use can have gaps, up to the last pair.
    yield 'mapping: pair numbers with gaps' => ['mapping', ['value' => self::staticString('red'), 'case_3' => self::staticString('blue'), 'output_3' => self::staticString('primary'), 'case_20' => self::staticString('red'), 'output_20' => self::staticString('danger')], 'danger'];
    // The first matching case wins, in the order of the pair numbers:
    // whatever the order in which the inputs are stored.
    yield 'mapping: a repeated case, the first pair wins' => ['mapping', ['value' => self::staticString('blue'), 'case_7' => self::staticString('blue'), 'output_7' => self::staticString('later'), 'case_2' => self::staticString('blue'), 'output_2' => self::staticString('first')], 'first'];
    // A case is text, compared with the text of the value.
    yield 'mapping: a number matches its text' => ['mapping', ['value' => self::staticInteger(3), 'case_1' => self::staticString('3'), 'output_1' => self::staticString('Only 3 left')], 'Only 3 left'];
    yield 'mapping: a text matches only when identical' => ['mapping', ['value' => self::staticString('03'), 'case_1' => self::staticString('3'), 'output_1' => self::staticString('three'), 'default' => self::staticString('other')], 'other'];
    // An output is a value of the prop's own shape, not text.
    yield 'mapping: an integer output' => ['mapping', ['value' => self::staticString('blue'), 'case_1' => self::staticString('blue'), 'output_1' => self::staticInteger(100)], 100];
    yield 'mapping: a boolean output' => ['mapping', ['value' => self::staticString('blue'), 'case_1' => self::staticString('blue'), 'output_1' => self::staticBoolean(FALSE), 'default' => self::staticBoolean(TRUE)], FALSE];
    // A case can map to an empty text.
    yield 'mapping: an empty output' => ['mapping', ['value' => self::staticString('blue'), 'case_1' => self::staticString('blue'), 'output_1' => self::staticString(''), 'default' => self::staticString('neutral')], ''];
    // A boolean matches the same case texts as in Equals.
    $yes_no = fn (string $true, string $false): array => [
      'case_1' => self::staticString($true),
      'output_1' => self::staticString('yes'),
      'case_2' => self::staticString($false),
      'output_2' => self::staticString('no'),
    ];
    yield 'mapping: TRUE matches "true"' => ['mapping', ['value' => self::staticBoolean(TRUE)] + $yes_no('true', 'false'), 'yes'];
    yield 'mapping: FALSE matches "false"' => ['mapping', ['value' => self::staticBoolean(FALSE)] + $yes_no('true', 'false'), 'no'];
    yield 'mapping: TRUE matches "1"' => ['mapping', ['value' => self::staticBoolean(TRUE)] + $yes_no('1', '0'), 'yes'];
    yield 'mapping: FALSE matches "0"' => ['mapping', ['value' => self::staticBoolean(FALSE)] + $yes_no('1', '0'), 'no'];

    // Combine: the "first name + last name" scenario; empty inputs are
    // skipped along with their separator.
    yield 'combine: single input' => ['combine', ['text_1' => self::staticString('John')], 'John'];
    yield 'combine: two inputs, default separator' => ['combine', ['text_1' => self::staticString('John'), 'text_2' => self::staticString('Doe')], 'John Doe'];
    yield 'combine: empty input skipped' => ['combine', ['text_1' => self::staticString('John'), 'text_2' => self::staticString(''), 'text_3' => self::staticString('Doe')], 'John Doe'];
    yield 'combine: custom separator' => ['combine', ['text_1' => self::staticString('a'), 'text_2' => self::staticString('b'), 'separator' => self::staticString(' | ')], 'a | b'];
    // A plain text input displays a number as text.
    yield 'combine: a number is text' => ['combine', ['text_1' => self::staticString('From $'), 'text_2' => self::staticInteger(390), 'separator' => self::staticString('')], 'From $390'];
    yield 'contains: a number is text' => ['contains', ['text' => self::staticInteger(2027), 'needle' => self::staticString('20'), 'position' => self::staticString('starts_with'), 'then' => self::staticString('y'), 'else' => self::staticString('n')], 'y'];
    yield 'combine: all inputs empty' => ['combine', ['text_1' => self::staticString(''), 'text_2' => self::staticString('')], NULL];
    // Combine with a pattern: the placeholders `{1}` … `{10}` are replaced by
    // the values of the text slots, in the order of the pattern.
    yield 'combine: pattern' => ['combine', ['text_1' => self::staticString('John'), 'text_2' => self::staticString('Doe'), 'pattern' => self::staticString('{2}, {1}')], 'Doe, John'];
    yield 'combine: pattern, multibyte text' => ['combine', ['text_1' => self::staticString('Zürich'), 'text_2' => self::staticString('68 000'), 'pattern' => self::staticString('{1} · €{2} – né')], 'Zürich · €68 000 – né'];
    yield 'combine: pattern, a slot used twice' => ['combine', ['text_1' => self::staticString('a'), 'pattern' => self::staticString('{1}{1} = 2 × {1}')], 'aa = 2 × a'];
    yield 'combine: pattern, the last slot' => ['combine', ['text_1' => self::staticString('a'), 'text_10' => self::staticString('j'), 'pattern' => self::staticString('{10}{1}')], 'ja'];
    yield 'combine: pattern, a number is text' => ['combine', ['text_1' => self::staticInteger(390), 'pattern' => self::staticString('From ${1}')], 'From $390'];
    // A placeholder whose value is empty is replaced by nothing: the text
    // around it stays, unlike a separator.
    yield 'combine: pattern, an empty value leaves nothing behind' => ['combine', ['text_1' => self::staticString('John'), 'text_2' => self::staticString(''), 'text_3' => self::staticString('Doe'), 'pattern' => self::staticString('{1} ({2}) {3}')], 'John () Doe'];
    // The text of the pattern only decorates the values.
    yield 'combine: pattern, all values empty' => ['combine', ['text_1' => self::staticString(''), 'text_2' => self::staticString(''), 'pattern' => self::staticString('From ${1} to ${2}')], NULL];
    // A doubled brace is a literal brace. The pattern is read from left to
    // right.
    yield 'combine: pattern, literal braces' => ['combine', ['text_1' => self::staticString('x'), 'pattern' => self::staticString('{{{1}}} is not {{1}}, }}{{')], '{x} is not {1}, }{'];
    yield 'combine: pattern, a brace in a value is text' => ['combine', ['text_1' => self::staticString('{2}'), 'pattern' => self::staticString('{1}')], '{2}'];

    // Compare numbers: the "low stock when fewer than 5 units" scenario.
    $low_stock = fn (array $inputs): array => $inputs + ['then' => self::staticString('Low stock'), 'else' => self::staticString('In stock')];
    yield 'compare: less_than' => ['compare', $low_stock(['value' => self::staticInteger(3), 'operator' => self::staticString('less_than'), 'comparison' => self::staticInteger(5)]), 'Low stock'];
    yield 'compare: less_than, equal numbers' => ['compare', $low_stock(['value' => self::staticInteger(5), 'operator' => self::staticString('less_than'), 'comparison' => self::staticInteger(5)]), 'In stock'];
    yield 'compare: at_most, equal numbers' => ['compare', $low_stock(['value' => self::staticInteger(5), 'operator' => self::staticString('at_most'), 'comparison' => self::staticInteger(5)]), 'Low stock'];
    // The boundary of a decimal threshold: "guest favorite" from 4.8.
    yield 'compare: at_least, equal decimal numbers' => ['compare', $low_stock(['value' => self::staticNumber(4.8), 'operator' => self::staticString('at_least'), 'comparison' => self::staticNumber(4.8)]), 'Low stock'];
    yield 'compare: greater_than, no match, no else' => ['compare', ['value' => self::staticInteger(3), 'operator' => self::staticString('greater_than'), 'comparison' => self::staticNumber(3.5), 'then' => self::staticString('y')], NULL];
    // Numeric text is compared as a number: `14.50` is not greater than `9.99`
    // as text.
    yield 'compare: numeric text' => ['compare', $low_stock(['value' => self::staticString('9.99'), 'operator' => self::staticString('less_than'), 'comparison' => self::staticString('14.50')]), 'Low stock'];
    // An unknown number is not "low stock"; zero is a number.
    yield 'compare: empty value' => ['compare', $low_stock(['value' => self::staticString(''), 'operator' => self::staticString('less_than'), 'comparison' => self::staticInteger(5)]), 'In stock'];
    yield 'compare: zero' => ['compare', $low_stock(['value' => self::staticInteger(0), 'operator' => self::staticString('less_than'), 'comparison' => self::staticInteger(5)]), 'Low stock'];

    // If set: the "Sale price or Price label" scenario.
    yield 'if_set: set' => ['if_set', ['value' => self::staticString('19.99'), 'then' => self::staticString('Sale price'), 'else' => self::staticString('Price')], 'Sale price'];
    yield 'if_set: empty string' => ['if_set', ['value' => self::staticString(''), 'then' => self::staticString('Sale price'), 'else' => self::staticString('Price')], 'Price'];
    yield 'if_set: empty string, no else' => ['if_set', ['value' => self::staticString(''), 'then' => self::staticString('Sale price')], NULL];
    yield 'if_set: negated' => ['if_set', ['value' => self::staticString(''), 'negate' => self::staticBoolean(TRUE), 'then' => self::staticString('No sale'), 'else' => self::staticString('Sale')], 'No sale'];
    // An unchecked checkbox and the number 0 are values: they are set.
    yield 'if_set: FALSE is set' => ['if_set', ['value' => self::staticBoolean(FALSE), 'then' => self::staticString('set'), 'else' => self::staticString('not set')], 'set'];
    yield 'if_set: 0 is set' => ['if_set', ['value' => self::staticInteger(0), 'then' => self::staticString('set'), 'else' => self::staticString('not set')], 'set'];

    // Format number.
    yield 'format_number: defaults, whole number' => ['format_number', ['number' => self::staticInteger(68000)], '68,000'];
    yield 'format_number: defaults, own decimals' => ['format_number', ['number' => self::staticNumber(1234.5)], '1,234.5'];
    yield 'format_number: fixed decimals' => ['format_number', ['number' => self::staticInteger(5), 'decimals' => self::staticInteger(1)], '5.0'];
    yield 'format_number: rounds to the decimals' => ['format_number', ['number' => self::staticNumber(4.86), 'decimals' => self::staticInteger(0)], '5'];
    // With a decimal comma the thousands separator defaults to a period.
    yield 'format_number: decimal comma, prefix' => ['format_number', ['number' => self::staticNumber(1234.5), 'decimals' => self::staticInteger(2), 'decimal_separator' => self::staticString('comma'), 'prefix' => self::staticString('€')], '€1.234,50'];
    // The space is a no-break space.
    yield 'format_number: space, suffix' => ['format_number', ['number' => self::staticNumber(1234567.891), 'decimals' => self::staticInteger(2), 'thousands_separator' => self::staticString('space'), 'decimal_separator' => self::staticString('comma'), 'suffix' => self::staticString(' kr')], "1\u{00A0}234\u{00A0}567,89 kr"];
    yield 'format_number: no thousands separator' => ['format_number', ['number' => self::staticInteger(-1234), 'decimals' => self::staticInteger(2), 'thousands_separator' => self::staticString('none')], '-1234.00'];
    // Numeric text keeps the decimals it is written with.
    yield 'format_number: numeric text' => ['format_number', ['number' => self::staticString('14.50'), 'prefix' => self::staticString('$')], '$14.50'];
    yield 'format_number: empty number' => ['format_number', ['number' => self::staticString(''), 'prefix' => self::staticString('$')], NULL];

    // Singular or plural.
    $reviews = ['singular' => self::staticString('@count review'), 'plural' => self::staticString('@count reviews')];
    yield 'plural: one' => ['plural', ['count' => self::staticInteger(1)] + $reviews, '1 review'];
    yield 'plural: many' => ['plural', ['count' => self::staticInteger(128)] + $reviews, '128 reviews'];
    yield 'plural: zero' => ['plural', ['count' => self::staticInteger(0)] + $reviews, '0 reviews'];
    // Without the placeholder the output is only the word.
    yield 'plural: without @count' => ['plural', ['count' => self::staticInteger(3), 'singular' => self::staticString('night'), 'plural' => self::staticString('nights')], 'nights'];

    // Calculate.
    yield 'calculate: add, without floating point noise' => ['calculate', ['a' => self::staticNumber(0.1), 'operation' => self::staticString('add'), 'b' => self::staticNumber(0.2)], 0.3];
    yield 'calculate: subtract' => ['calculate', ['a' => self::staticInteger(120), 'operation' => self::staticString('subtract'), 'b' => self::staticInteger(50)], 70.0];
    yield 'calculate: multiply' => ['calculate', ['a' => self::staticInteger(3), 'operation' => self::staticString('multiply'), 'b' => self::staticNumber(2.5)], 7.5];
    yield 'calculate: divide, rounded' => ['calculate', ['a' => self::staticInteger(10), 'operation' => self::staticString('divide'), 'b' => self::staticInteger(3)], 3.333333];
    yield 'calculate: divide by zero' => ['calculate', ['a' => self::staticInteger(10), 'operation' => self::staticString('divide'), 'b' => self::staticInteger(0)], NULL];
    yield 'calculate: minimum, numeric text' => ['calculate', ['a' => self::staticInteger(7), 'operation' => self::staticString('minimum'), 'b' => self::staticString('3.50')], 3.5];
    yield 'calculate: maximum' => ['calculate', ['a' => self::staticInteger(7), 'operation' => self::staticString('maximum'), 'b' => self::staticNumber(3.5)], 7.0];
    yield 'calculate: percent_difference' => ['calculate', ['a' => self::staticInteger(200), 'operation' => self::staticString('percent_difference'), 'b' => self::staticInteger(150)], 25.0];
    yield 'calculate: percent_difference of zero' => ['calculate', ['a' => self::staticInteger(0), 'operation' => self::staticString('percent_difference'), 'b' => self::staticInteger(150)], NULL];
    yield 'calculate: empty operand' => ['calculate', ['a' => self::staticInteger(7), 'operation' => self::staticString('maximum'), 'b' => self::staticString('')], NULL];

    // Build URL: the value is percent-encoded, the literal parts are not.
    yield 'build_url: absolute URL' => ['build_url', ['value' => self::staticString('AB 12/x?&=#'), 'prefix' => self::staticString('https://example.com/cart/add?sku='), 'suffix' => self::staticString('&qty=1')], 'https://example.com/cart/add?sku=AB%2012%2Fx%3F%26%3D%23&qty=1'];
    yield 'build_url: path, number' => ['build_url', ['value' => self::staticInteger(42), 'prefix' => self::staticString('/reviews/')], '/reviews/42'];
    // The value can neither leave the path, nor name another scheme or host.
    yield 'build_url: hostile value' => ['build_url', ['value' => self::staticString('/\\evil.example/../javascript:alert(1)'), 'prefix' => self::staticString('/')], '/%2F%5Cevil.example%2F..%2Fjavascript%3Aalert%281%29'];
    yield 'build_url: empty value' => ['build_url', ['value' => self::staticString(''), 'prefix' => self::staticString('/reviews/')], NULL];

    // Date conversion: empty and unparseable input adapt to nothing.
    yield 'format_date: empty date' => ['format_date', ['date' => self::staticString(''), 'format' => self::staticString('relative')], NULL];
    yield 'format_date: unparseable date' => ['format_date', ['date' => self::staticString('not a date'), 'format' => self::staticString('relative')], NULL];
  }

  /**
   * Date conversion, absolute mode: formats via date format config entities.
   */
  public function testFormatDateAbsolute(): void {
    DateFormat::create([
      'id' => 'canvas_test_format',
      'label' => 'Canvas test format',
      'pattern' => 'M j, Y',
    ])->save();

    $source = PropSource::parse([
      'sourceType' => 'adapter:format_date',
      'adapterInputs' => [
        'date' => self::staticString('2024-05-06T12:00:00'),
        'format' => self::staticString('canvas_test_format'),
      ],
    ]);
    $result = $source->evaluate(NULL, is_required: FALSE);
    $this->assertSame('May 6, 2024', $result->value);
    // The output depends on the date format config entity, whose cache tag is
    // core's coarse `rendered` tag: changing a date format invalidates all
    // rendered output.
    // @see \Drupal\Core\Datetime\Entity\DateFormat::getCacheTagsToInvalidate()
    $this->assertContains('rendered', $result->getCacheTags());
    // A date with a time of day is displayed in the current time zone.
    $this->assertContains('timezone', $result->getCacheContexts());
    // The date format named by the literal `format` input is a dependency.
    $this->assertContains('core.date_format.canvas_test_format', $source->calculateDependencies()['config'] ?? []);

    // A date-only value has no time of day, so it is not converted to the
    // current time zone: a negative UTC offset must not shift it to the
    // previous day. Its output hence does not vary by time zone either.
    \date_default_timezone_set('America/Los_Angeles');
    $source = PropSource::parse([
      'sourceType' => 'adapter:format_date',
      'adapterInputs' => [
        'date' => self::staticString('2024-05-06'),
        'format' => self::staticString('canvas_test_format'),
      ],
    ]);
    $result = $source->evaluate(NULL, is_required: FALSE);
    $this->assertSame('May 6, 2024', $result->value);
    $this->assertNotContains('timezone', $result->getCacheContexts());

    // An unknown date format adapts to nothing rather than failing the render.
    $source = PropSource::parse([
      'sourceType' => 'adapter:format_date',
      'adapterInputs' => [
        'date' => self::staticString('2024-05-06T12:00:00'),
        'format' => self::staticString('nonexistent_format'),
      ],
    ]);
    $this->assertNull($source->evaluate(NULL, is_required: FALSE)->value);
    // Neither an unknown date format nor relative display is a dependency.
    $this->assertSame([], $source->calculateDependencies()['config'] ?? []);
    $source = PropSource::parse([
      'sourceType' => 'adapter:format_date',
      'adapterInputs' => [
        'date' => self::staticString('2024-05-06T12:00:00'),
        'format' => self::staticString(FormatDateAdapter::FORMAT_RELATIVE),
      ],
    ]);
    $this->assertSame([], $source->calculateDependencies()['config'] ?? []);
  }

  /**
   * Date conversion, relative mode: "2 days ago" and "in 2 days".
   */
  public function testFormatDateRelative(): void {
    // TRICKY: datetime field values are stored in UTC, and the adapter
    // parses them as UTC — so the test must generate the string in UTC too.
    $two_days_ago = \gmdate('Y-m-d\TH:i:s', \Drupal::time()->getRequestTime() - 2 * 86400 - 60);
    $source = PropSource::parse([
      'sourceType' => 'adapter:format_date',
      'adapterInputs' => [
        'date' => self::staticString($two_days_ago),
        'format' => self::staticString(FormatDateAdapter::FORMAT_RELATIVE),
      ],
    ]);
    $result = $source->evaluate(NULL, is_required: FALSE);
    $this->assertSame('2 days ago', $result->value);
    // A relative phrase goes stale as time passes, so it must carry a finite
    // max-age.
    $this->assertNotSame(Cache::PERMANENT, $result->getCacheMaxAge());

    $in_two_days = \gmdate('Y-m-d\TH:i:s', \Drupal::time()->getRequestTime() + 2 * 86400 + 60);
    $source = PropSource::parse([
      'sourceType' => 'adapter:format_date',
      'adapterInputs' => [
        'date' => self::staticString($in_two_days),
        'format' => self::staticString(FormatDateAdapter::FORMAT_RELATIVE),
      ],
    ]);
    $this->assertSame('in 2 days', $source->evaluate(NULL, is_required: FALSE)->value);

    // A date without a time of day is counted in days, from the current day
    // in the current time zone: today is not "17 hours ago".
    $today = new \DateTimeImmutable($this->container->get(DateFormatterInterface::class)->format(\Drupal::time()->getRequestTime(), 'custom', 'Y-m-d'));
    // Up to 13 days the difference is expressed in days, whatever the
    // granularity: a deadline in 13 days is not "in 1 week".
    $expectations = [
      ['+0 days', NULL, 'today'],
      ['+1 day', NULL, 'tomorrow'],
      ['-1 day', NULL, 'yesterday'],
      ['+3 days', NULL, 'in 3 days'],
      ['+13 days', NULL, 'in 13 days'],
      ['-13 days', NULL, '13 days ago'],
      ['+13 days', 2, 'in 13 days'],
      ['-14 days', NULL, '2 weeks ago'],
      ['+20 days', NULL, 'in 2 weeks'],
      ['+20 days', 2, 'in 2 weeks 6 days'],
    ];
    foreach ($expectations as [$offset, $granularity, $expected]) {
      $result = PropSource::parse([
        'sourceType' => 'adapter:format_date',
        'adapterInputs' => [
          'date' => self::staticString($today->modify($offset)->format('Y-m-d')),
          'format' => self::staticString(FormatDateAdapter::FORMAT_RELATIVE),
        ] + ($granularity === NULL ? [] : ['granularity' => self::staticInteger($granularity)]),
      ])->evaluate(NULL, is_required: FALSE);
      $this->assertSame($expected, $result->value);
      // Accurate until the day ends, in the current time zone. A day lasts
      // 25 hours when daylight saving time ends.
      $this->assertLessThanOrEqual(90000, $result->getCacheMaxAge());
      $this->assertContains('timezone', $result->getCacheContexts());
    }

    // The granularity is the number of units of the phrase. For a value with
    // a time of day it applies to any difference.
    $in_thirteen_days = \gmdate('Y-m-d\TH:i:s', \Drupal::time()->getRequestTime() + 13 * 86400 + 2 * 3600 + 60);
    $expectations = [1 => 'in 1 week', 2 => 'in 1 week 6 days', 3 => 'in 1 week 6 days 2 hours'];
    foreach ($expectations as $granularity => $expected) {
      $result = PropSource::parse([
        'sourceType' => 'adapter:format_date',
        'adapterInputs' => [
          'date' => self::staticString($in_thirteen_days),
          'format' => self::staticString(FormatDateAdapter::FORMAT_RELATIVE),
          'granularity' => self::staticInteger($granularity),
        ],
      ])->evaluate(NULL, is_required: FALSE);
      $this->assertSame($expected, $result->value);
    }

    // A date without a time of day is counted on the calendar. In New York
    // the clocks went back on November 3, 2024: that day had 25 hours, which
    // must neither turn 14 days into "1 week" nor add hours to the phrase.
    \date_default_timezone_set('America/New_York');
    $time = new class() extends Time {

      /**
       * The current time.
       */
      public int $now = 0;

      public function getRequestTime(): int {
        return $this->now;
      }

    };
    $this->container->set('datetime.time', $time);
    // The current day, the date, the granularity, the expected phrase.
    $expectations = [
      ['2024-10-25', '2024-11-08', NULL, 'in 2 weeks'],
      ['2024-10-25', '2024-11-08', 3, 'in 2 weeks'],
      ['2024-10-25', '2024-11-14', 3, 'in 2 weeks 6 days'],
      ['2024-11-08', '2024-10-25', NULL, '2 weeks ago'],
      ['2024-11-08', '2024-10-25', 3, '2 weeks ago'],
      ['2024-10-01', '2024-12-01', NULL, 'in 2 months'],
      // The clocks went forward on March 10, 2024: that day had 23 hours.
      ['2024-03-01', '2024-03-15', 3, 'in 2 weeks'],
      ['2024-03-15', '2024-03-01', 3, '2 weeks ago'],
    ];
    foreach ($expectations as [$current_day, $date, $granularity, $expected]) {
      $time->now = (new \DateTimeImmutable("$current_day 12:00:00", new \DateTimeZone('America/New_York')))->getTimestamp();
      $result = PropSource::parse([
        'sourceType' => 'adapter:format_date',
        'adapterInputs' => [
          'date' => self::staticString($date),
          'format' => self::staticString(FormatDateAdapter::FORMAT_RELATIVE),
        ] + ($granularity === NULL ? [] : ['granularity' => self::staticInteger($granularity)]),
      ])->evaluate(NULL, is_required: FALSE);
      $this->assertSame($expected, $result->value, "$current_day to $date");
    }

    // A value with a time of day is counted from the time service as well, not
    // from the request's REQUEST_TIME.
    // The result is accurate until the phrase changes: the count of its
    // smallest unit is rounded down, so that is less than one unit.
    $new_york = new \DateTimeZone('America/New_York');
    $cases = [
      ['2024-10-25 12:00:00', -3 * 3600 - 600, NULL, '3 hours ago', 3000],
      ['2024-10-25 12:00:00', 2 * 3600 + 600, NULL, 'in 2 hours', 601],
      ['2024-10-25 12:00:00', -2 * 86400 - 23 * 3600, NULL, '2 days ago', 3600],
      ['2024-10-25 12:00:00', -2 * 86400 - 23 * 3600, 2, '2 days 23 hours ago', 3600],
      ['2024-10-25 12:00:00', -10 * 86400, NULL, '1 week ago', 4 * 86400],
      // A month has no fixed length: "1 month" lasts until the day of the
      // month of the date, 15 days later.
      ['2024-06-10 12:00:00', (new \DateTimeImmutable('2024-04-25 12:00:00', $new_york))->getTimestamp() - (new \DateTimeImmutable('2024-06-10 12:00:00', $new_york))->getTimestamp(), NULL, '1 month ago', 15 * 86400],
      ['2024-10-25 12:00:00', 0, NULL, '0 seconds ago', 1],
    ];
    foreach ($cases as [$current_time, $offset, $granularity, $expected, $max_age]) {
      $time->now = (new \DateTimeImmutable($current_time, $new_york))->getTimestamp();
      $result = PropSource::parse([
        'sourceType' => 'adapter:format_date',
        'adapterInputs' => [
          'date' => self::staticString(\gmdate('Y-m-d\TH:i:s', $time->now + $offset)),
          'format' => self::staticString(FormatDateAdapter::FORMAT_RELATIVE),
        ] + ($granularity === NULL ? [] : ['granularity' => self::staticInteger($granularity)]),
      ])->evaluate(NULL, is_required: FALSE);
      $this->assertSame($expected, $result->value);
      $this->assertSame($max_age, $result->getCacheMaxAge(), $expected);
    }
  }

  /**
   * Compare date with now: every condition on both sides of each change.
   *
   * The result carries a max-age until it changes, and none when it never
   * changes again.
   */
  public function testDateCondition(): void {
    $now = \Drupal::time()->getRequestTime();
    $evaluate = function (string|int $date, string $condition, ?int $days): EvaluationResult {
      return PropSource::parse([
        'sourceType' => 'adapter:date_condition',
        'adapterInputs' => [
          'date' => \is_int($date) ? self::staticInteger($date) : self::staticString($date),
          'condition' => self::staticString($condition),
          'then' => self::staticString('yes'),
          'else' => self::staticString('no'),
        ] + ($days === NULL ? [] : ['days' => self::staticInteger($days)]),
      ])->evaluate(NULL, is_required: FALSE);
    };

    // A value with a time of day is a moment, compared with the current
    // time. One day is 24 hours.
    $hour = 3600;
    $day = 86400;
    // Seconds from now, condition, days, expected result, expected max-age.
    $moments = [
      [$hour, 'is_past', NULL, 'no', $hour],
      [0, 'is_past', NULL, 'yes', Cache::PERMANENT],
      [-$hour, 'is_past', NULL, 'yes', Cache::PERMANENT],
      [$hour, 'is_future', NULL, 'yes', $hour],
      [-$hour, 'is_future', NULL, 'no', Cache::PERMANENT],
      // "Closing soon": the deadline is at most 7 days ahead.
      [3 * $day, 'within_next', 7, 'yes', 3 * $day],
      [7 * $day, 'within_next', 7, 'yes', 7 * $day],
      [7 * $day + $hour, 'within_next', 7, 'no', $hour],
      [-$hour, 'within_next', 7, 'no', Cache::PERMANENT],
      // Without `days`, the window is 1 day.
      [$hour, 'within_next', NULL, 'yes', $hour],
      [2 * $day, 'within_next', NULL, 'no', $day],
      // "New": published at most 24 hours ago.
      [-$hour, 'within_last', NULL, 'yes', $day - $hour + 1],
      [-$day, 'within_last', NULL, 'yes', 1],
      [-$day - 1, 'within_last', NULL, 'no', Cache::PERMANENT],
      [$hour, 'within_last', NULL, 'no', $hour],
      [-$hour, 'within_last', 0, 'no', Cache::PERMANENT],
    ];
    foreach ($moments as [$offset, $condition, $days, $expected, $expected_max_age]) {
      $message = \sprintf('%s, %d seconds from now, %s days', $condition, $offset, $days ?? 'default');
      // As a datetime string (stored in UTC) and as a UNIX timestamp.
      foreach ([\gmdate('Y-m-d\TH:i:s', $now + $offset), $now + $offset] as $date) {
        $result = $evaluate($date, $condition, $days);
        $this->assertSame($expected, $result->value, $message);
        $this->assertSame($expected_max_age, $result->getCacheMaxAge(), $message);
        // A moment is the same moment in every time zone.
        $this->assertNotContains('timezone', $result->getCacheContexts(), $message);
      }
    }

    // A date without a time of day is compared in whole days with the
    // current day, in the current time zone. Today is neither past nor
    // future, and is part of both windows.
    $today = new \DateTimeImmutable($this->container->get(DateFormatterInterface::class)->format($now, 'custom', 'Y-m-d'));
    // Days from today, condition, days, expected result, and after how many
    // days the result changes (NULL: never).
    $dates = [
      [0, 'is_past', NULL, 'no', 1],
      [-1, 'is_past', NULL, 'yes', NULL],
      [2, 'is_past', NULL, 'no', 3],
      [0, 'is_future', NULL, 'no', NULL],
      [1, 'is_future', NULL, 'yes', 1],
      [-1, 'is_future', NULL, 'no', NULL],
      [0, 'within_next', 7, 'yes', 1],
      [7, 'within_next', 7, 'yes', 8],
      [8, 'within_next', 7, 'no', 1],
      [-1, 'within_next', 7, 'no', NULL],
      [1, 'within_next', NULL, 'yes', 2],
      [0, 'within_last', 7, 'yes', 8],
      [-7, 'within_last', 7, 'yes', 1],
      [-8, 'within_last', 7, 'no', NULL],
      [1, 'within_last', 7, 'no', 1],
    ];
    foreach ($dates as [$offset, $condition, $days, $expected, $changes_in_days]) {
      $message = \sprintf('%s, %d days from today, %s days', $condition, $offset, $days ?? 'default');
      $result = $evaluate($today->modify("$offset days")->format('Y-m-d'), $condition, $days);
      $this->assertSame($expected, $result->value, $message);
      // The result changes when a day starts in the current time zone, not
      // every day: a deadline next month does not expire the page daily.
      $expected_max_age = $changes_in_days === NULL ? Cache::PERMANENT : \strtotime("today +$changes_in_days days", $now) - $now;
      $this->assertSame($expected_max_age, $result->getCacheMaxAge(), $message);
      // The current day depends on the time zone, also for a final result.
      $this->assertContains('timezone', $result->getCacheContexts(), $message);
    }

    // These two time zones (UTC+14 and UTC-12) are never on the same day:
    // what is today in the first is tomorrow or later in the second.
    \date_default_timezone_set('Etc/GMT-14');
    $date = (new \DateTimeImmutable('@' . $now))->setTimezone(new \DateTimeZone('Etc/GMT-14'))->format('Y-m-d');
    $this->assertSame('no', $evaluate($date, 'is_future', NULL)->value);
    \date_default_timezone_set('Etc/GMT+12');
    $this->assertSame('yes', $evaluate($date, 'is_future', NULL)->value);

    // An empty or unparseable date selects the else branch, for good.
    foreach (['', 'not a date'] as $date) {
      $result = $evaluate($date, 'is_past', NULL);
      $this->assertSame('no', $result->value);
      $this->assertSame(Cache::PERMANENT, $result->getCacheMaxAge());
    }

    // As a later step of a chain, the date is the output of the previous
    // step, which has the type of the prop: text. That is not an error. Text
    // that is not a date selects the else branch, text that PHP reads as a
    // date is compared as that date.
    $previous_step = fn (string $output): array => [
      'sourceType' => 'adapter:fallback',
      'adapterInputs' => ['value' => self::staticString(''), 'default' => self::staticString($output)],
    ];
    $branches = ['then' => self::staticString('yes'), 'else' => self::staticString('no')];
    foreach (['Low stock' => 'no', 'January 1, 2000' => 'yes'] as $text => $expected) {
      $result = PropSource::parse([
        'sourceType' => 'adapter:date_condition',
        'adapterInputs' => ['date' => $previous_step($text), 'condition' => self::staticString('is_past')] + $branches,
      ])->evaluate(NULL, is_required: FALSE);
      $this->assertSame($expected, $result->value, $text);
      $this->assertSame(Cache::PERMANENT, $result->getCacheMaxAge(), $text);
    }
    // A transform that reads a number does report text as an error.
    try {
      PropSource::parse([
        'sourceType' => 'adapter:compare',
        'adapterInputs' => ['value' => $previous_step('Low stock'), 'operator' => self::staticString('less_than'), 'comparison' => self::staticInteger(5)] + $branches,
      ])->evaluate(NULL, is_required: FALSE);
      $this->fail('Text was accepted as a number.');
    }
    catch (\LogicException $e) {
      $this->assertSame('The `value` input must be a number.', $e->getMessage());
    }
  }

  /**
   * Count days: counts to the current day, with the matching cacheability.
   */
  public function testDayCount(): void {
    $evaluate = function (string $oldest, ?string $newest): EvaluationResult {
      return PropSource::parse([
        'sourceType' => 'adapter:day_count',
        'adapterInputs' => ['oldest' => self::staticDate($oldest)] + ($newest === NULL ? [] : ['newest' => self::staticDate($newest)]),
      ])->evaluate(NULL, is_required: FALSE);
    };

    // Two given dates do not depend on the clock. The count has no sign.
    foreach ([['2024-05-01', '2024-05-11'], ['2024-05-11', '2024-05-01']] as [$oldest, $newest]) {
      $result = $evaluate($oldest, $newest);
      $this->assertSame(10, $result->value);
      $this->assertSame(Cache::PERMANENT, $result->getCacheMaxAge());
      $this->assertNotContains('timezone', $result->getCacheContexts());
    }

    // Without a newest date, the days are counted to the current day in the
    // current time zone: the count is accurate until that day ends.
    $now = \Drupal::time()->getRequestTime();
    foreach (['Etc/GMT-14', 'Etc/GMT+12'] as $timezone) {
      \date_default_timezone_set($timezone);
      $today = (new \DateTimeImmutable('@' . $now))->setTimezone(new \DateTimeZone($timezone));
      foreach ([0, 10] as $days) {
        $result = $evaluate($today->modify("-$days days")->format('Y-m-d'), NULL);
        $this->assertSame($days, $result->value);
        $this->assertSame(\strtotime('today +1 day', $now) - $now, $result->getCacheMaxAge());
        $this->assertContains('timezone', $result->getCacheContexts());
      }
    }
  }

  /**
   * Build URL: the literal parts must fix the scheme and the host.
   *
   * Checked when the prop source is parsed (a template is saved or imported)
   * and again when the adapter receives its inputs (a template is rendered).
   */
  public function testBuildUrlLiterals(): void {
    $adapter_manager = $this->container->get(AdapterManager::class);
    \assert($adapter_manager instanceof AdapterManager);
    $build_url = fn (array $inputs): array => [
      'sourceType' => 'adapter:build_url',
      'adapterInputs' => ['value' => self::staticString('a b')] + $inputs,
    ];
    $assert_rejected = function (array $source, string $expected_message): void {
      try {
        PropSource::parse($source);
        $this->fail('Not rejected: ' . \json_encode($source));
      }
      catch (\LogicException $e) {
        $this->assertStringContainsString($expected_message, $e->getMessage(), (string) \json_encode($source));
      }
    };

    $accepted_prefixes = [
      '/',
      '/cart/add?sku=',
      'https://example.com/',
      'http://example.com?sku=',
      'https://example.com#',
      'HTTPS://example.com:8443/cart/add?sku=',
    ];
    foreach ($accepted_prefixes as $prefix) {
      $source = PropSource::parse($build_url(['prefix' => self::staticString($prefix)]));
      $this->assertSame($prefix . 'a%20b', $source->evaluate(NULL, is_required: FALSE)->value);
    }

    $rejected_prefixes = [
      // Another scheme.
      'javascript:alert(1)',
      'JavaScript:alert(1)//',
      'data:text/html,',
      'mailto:',
      'ftp://example.com/',
      // Another host, by a protocol-relative URL. Browsers read a backslash
      // as a slash.
      '//evil.example/',
      '/\\evil.example/',
      '\\\\evil.example/',
      'https:\\\\evil.example/',
      // A host that the value would extend or replace.
      'https://example.com',
      'https://',
      'https://user@example.com/',
      'https://example.com@evil.example/',
      'https:///path',
      'https:example.com/',
      'http:/example.com/',
      // Characters that browsers remove before they read the scheme.
      "java\tscript:alert(1)",
      "\njavascript:alert(1)",
      ' /path/',
      "/path\0/",
      '/pa th/',
      "/path/\x7F",
      // Not a root-relative path.
      'cart/',
      '?sku=',
      '#',
      '',
    ];
    foreach ($rejected_prefixes as $prefix) {
      $assert_rejected($build_url(['prefix' => self::staticString($prefix)]), 'The `prefix` input of the `build_url` adapter must');
      // The adapter does not rely on the prop source having been validated.
      $adapter = $adapter_manager->createInstance('build_url');
      \assert($adapter instanceof AdapterInterface);
      try {
        $adapter->addInput('prefix', $prefix);
        $this->fail('Not rejected at evaluation: ' . \json_encode($prefix));
      }
      catch (\LogicException $e) {
        $this->assertStringContainsString('The `prefix` input of the `build_url` adapter must', $e->getMessage());
      }
    }

    foreach (["\n", ' ', '\\', "&a=\tb"] as $suffix) {
      $assert_rejected(
        $build_url(['prefix' => self::staticString('/cart/'), 'suffix' => self::staticString($suffix)]),
        'The `suffix` input of the `build_url` adapter must not contain spaces, control characters or backslashes.',
      );
    }

    // Only a literal populates the prefix and the suffix: a field value could
    // name any scheme or host.
    $field = ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:user␝name␞␟value'];
    $nested = ['sourceType' => 'adapter:fallback', 'adapterInputs' => ['value' => $field, 'default' => self::staticString('/')]];
    foreach ([$field, $nested] as $not_literal) {
      $assert_rejected($build_url(['prefix' => $not_literal]), 'The `prefix` input of the `build_url` adapter must be a literal value.');
      $assert_rejected($build_url(['prefix' => self::staticString('/'), 'suffix' => $not_literal]), 'The `suffix` input of the `build_url` adapter must be a literal value.');
    }
    // Also when the transform is nested in another one.
    $assert_rejected(
      ['sourceType' => 'adapter:fallback', 'adapterInputs' => ['value' => $build_url(['prefix' => self::staticString('javascript:')]), 'default' => self::staticString('/')]],
      'The `prefix` input of the `build_url` adapter must',
    );
  }

  /**
   * A literal setting outside its values is rejected when parsing.
   *
   * Otherwise a template with such a setting can be saved or imported, and
   * fails each time an entity is rendered.
   *
   * @see \Drupal\canvas\Plugin\Adapter\AdapterBase::validateConfiguredInputs()
   */
  public function testSettingLiterals(): void {
    $then = ['then' => self::staticString('y')];
    $compare = ['value' => self::staticInteger(3), 'comparison' => self::staticInteger(5)] + $then;
    $date_condition = ['date' => self::staticString('2024-05-06')] + $then;
    $format_date = ['date' => self::staticString('2024-05-06'), 'format' => self::staticString(FormatDateAdapter::FORMAT_RELATIVE)];
    $number = ['number' => self::staticInteger(1234)];
    $operands = ['a' => self::staticInteger(1), 'b' => self::staticInteger(2)];
    $not_in_list = 'Does not have a value in the enumeration';
    // Adapter, inputs, the rejected setting, the reason.
    $rejected = [
      ['compare', $compare + ['operator' => self::staticString('equals')], 'operator', $not_in_list],
      // A required setting cannot be an empty text either.
      ['compare', $compare + ['operator' => self::staticString('')], 'operator', $not_in_list],
      ['date_condition', $date_condition + ['condition' => self::staticString('is_today')], 'condition', $not_in_list],
      ['date_condition', $date_condition + ['condition' => self::staticString('within_next'), 'days' => self::staticInteger(-5)], 'days', 'Must have a minimum value greater than or equal to 0'],
      ['date_condition', $date_condition + ['condition' => self::staticString('within_next'), 'days' => self::staticString('a week')], 'days', 'String value found, but an integer is required'],
      ['format_date', $format_date + ['granularity' => self::staticInteger(7)], 'granularity', 'Must have a maximum value less than or equal to 3'],
      ['format_date', $format_date + ['granularity' => self::staticInteger(0)], 'granularity', 'Must have a minimum value greater than or equal to 1'],
      ['format_number', $number + ['decimals' => self::staticInteger(9)], 'decimals', 'Must have a maximum value less than or equal to 6'],
      ['format_number', $number + ['thousands_separator' => self::staticString('tab')], 'thousands_separator', $not_in_list],
      ['format_number', $number + ['decimal_separator' => self::staticString('space')], 'decimal_separator', $not_in_list],
      ['calculate', $operands + ['operation' => self::staticString('power')], 'operation', $not_in_list],
      ['contains', ['text' => self::staticString('abc'), 'needle' => self::staticString('a'), 'position' => self::staticString('middle')] + $then, 'position', $not_in_list],
    ];
    foreach ($rejected as [$adapter_id, $adapter_inputs, $setting, $reason]) {
      $source = ['sourceType' => "adapter:$adapter_id", 'adapterInputs' => $adapter_inputs];
      // Also when the transform is nested in another one.
      $nested = ['sourceType' => 'adapter:fallback', 'adapterInputs' => ['value' => $source, 'default' => self::staticString('z')]];
      foreach ([$source, $nested] as $rejected_source) {
        try {
          PropSource::parse($rejected_source);
          $this->fail('Not rejected: ' . \json_encode($rejected_source));
        }
        catch (\LogicException $e) {
          $this->assertStringContainsString("The `$setting` input of the `$adapter_id` adapter does not accept its configured value: $reason", $e->getMessage());
        }
      }
    }

    // A literal can store a number as text: it evaluates to the number.
    $days_as_text = ['sourceType' => 'static:field_item:integer', 'value' => '7', 'expression' => 'ℹ︎integer␟value'];
    $source = PropSource::parse([
      'sourceType' => 'adapter:date_condition',
      'adapterInputs' => ['date' => self::staticInteger(\Drupal::time()->getRequestTime() + 3 * 86400), 'condition' => self::staticString('within_next'), 'days' => $days_as_text] + $then,
    ]);
    $this->assertSame('y', $source->evaluate(NULL, is_required: FALSE)->value);
    // An empty separator is a separator that is not set.
    $source = PropSource::parse([
      'sourceType' => 'adapter:format_number',
      'adapterInputs' => $number + ['thousands_separator' => self::staticString(''), 'decimal_separator' => self::staticString('')],
    ]);
    $this->assertSame('1,234', $source->evaluate(NULL, is_required: FALSE)->value);
    // A setting accepts any text unless it lists its values.
    $source = PropSource::parse([
      'sourceType' => 'adapter:format_number',
      'adapterInputs' => $number + ['prefix' => self::staticString(''), 'suffix' => self::staticString(' kr')],
    ]);
    $this->assertSame('1,234 kr', $source->evaluate(NULL, is_required: FALSE)->value);
  }

  /**
   * Adapter inputs populated by entity fields, on a REQUIRED target prop.
   *
   * The editor evaluates with `is_required: TRUE` when the targeted prop is
   * required. That describes the prop, not each adapter input: inputs whose
   * emptiness the adapter handles may be populated by empty optional fields.
   *
   * Also covers the fields that the suggester offers for adapter inputs
   * although the shape matcher does not match them: the key of a list field,
   * a decimal field as text, a URL as the text Contains searches, the
   * creation date of a referenced entity.
   *
   * @see \Drupal\canvas\PropSource\AdaptedPropSource::evaluate()
   * @see \Drupal\canvas\ShapeMatcher\PropSourceSuggester::buildAdapterSuggestions()
   * @see \Drupal\Tests\canvas\Kernel\ShapeMatcher\PropSourceSuggesterTest::testTimestampFieldCandidatesForDateSlots()
   */
  public function testFieldInputs(): void {
    $this->installEntitySchema('user');
    $this->installEntitySchema('path_alias');
    $editor = $this->setUpCurrentUser(permissions: ['access user profiles', 'administer users']);
    $fields = [
      'field_rating' => ['float', []],
      'field_stock' => ['integer', []],
      'field_plan' => ['list_string', ['allowed_values' => ['pro' => 'Professional', 'free' => 'Free plan']]],
      'field_exact_price' => ['decimal', ['precision' => 10, 'scale' => 2]],
      'field_website' => ['link', []],
      'field_manager' => ['entity_reference', ['target_type' => 'user']],
      'field_newsletter' => ['boolean', []],
    ];
    foreach ($fields as $field_name => [$field_type, $storage_settings]) {
      FieldStorageConfig::create(['field_name' => $field_name, 'entity_type' => 'user', 'type' => $field_type, 'settings' => $storage_settings])->save();
      FieldConfig::create(['field_name' => $field_name, 'entity_type' => 'user', 'bundle' => 'user'])->save();
    }
    // 2024-05-06 15:30:00 UTC: not midnight, in any timezone.
    $created = 1715009400;
    $manager = User::create(['name' => 'Jane Doe', 'status' => 1, 'created' => $created]);
    $manager->save();
    // The optional `mail`, `field_stock` and `field_newsletter` fields are
    // empty.
    $user = User::create([
      'name' => 'John Doe',
      'created' => $created,
      'field_rating' => 4.8,
      'field_plan' => 'pro',
      'field_exact_price' => '14.25',
      'field_website' => ['uri' => 'mailto:jobs@example.com'],
      'field_manager' => $manager->id(),
    ]);
    $user->save();
    // Evaluate what is stored, not what was just set.
    $user = User::load($user->id());
    \assert($user instanceof User);
    $mail_field = [
      'sourceType' => PropSource::EntityField->value,
      'expression' => 'ℹ︎␜entity:user␝mail␞␟value',
    ];

    // Fallback exists to bridge an empty optional field to a required prop.
    $source = PropSource::parse([
      'sourceType' => 'adapter:fallback',
      'adapterInputs' => ['value' => $mail_field, 'default' => self::staticString('No e-mail')],
    ]);
    $this->assertSame('No e-mail', $source->evaluate($user, is_required: TRUE)->value);

    // An empty field is "no value" for typed inputs too, not a schema
    // violation: nothing contains the needle, so `else` is selected.
    $source = PropSource::parse([
      'sourceType' => 'adapter:contains',
      'adapterInputs' => [
        'text' => $mail_field,
        'needle' => self::staticString('@example.com'),
        'then' => self::staticString('y'),
        'else' => self::staticString('n'),
      ],
    ]);
    $this->assertSame('n', $source->evaluate($user, is_required: TRUE)->value);

    // Literal text only decorates the fields it surrounds: without a value to
    // decorate there is nothing to display. A following Fallback handles it.
    $composed = [
      'sourceType' => 'adapter:combine',
      'adapterInputs' => ['text_1' => self::staticString('Write to '), 'text_2' => $mail_field, 'separator' => self::staticString('')],
    ];
    $this->assertNull(PropSource::parse($composed)->evaluate($user, is_required: FALSE)->value);
    $source = PropSource::parse([
      'sourceType' => 'adapter:fallback',
      'adapterInputs' => ['value' => $composed, 'default' => self::staticString('No e-mail')],
    ]);
    $this->assertSame('No e-mail', $source->evaluate($user, is_required: TRUE)->value);
    $composed['adapterInputs']['text_2'] = ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:user␝name␞␟value'];
    $this->assertSame('Write to John Doe', PropSource::parse($composed)->evaluate($user, is_required: FALSE)->value);
    // The same with a pattern, which holds the literal text: an empty field
    // leaves nothing to decorate, whatever other literals are configured.
    $name_field = ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:user␝name␞␟value'];
    $composed = [
      'sourceType' => 'adapter:combine',
      'adapterInputs' => ['text_1' => $mail_field, 'pattern' => self::staticString('Write to {1}')],
    ];
    $this->assertNull(PropSource::parse($composed)->evaluate($user, is_required: FALSE)->value);
    $source = PropSource::parse([
      'sourceType' => 'adapter:fallback',
      'adapterInputs' => ['value' => $composed, 'default' => self::staticString('No e-mail')],
    ]);
    $this->assertSame('No e-mail', $source->evaluate($user, is_required: TRUE)->value);
    $composed['adapterInputs'] += ['text_2' => self::staticString('now')];
    $composed['adapterInputs']['pattern'] = self::staticString('Write to {1} {2}');
    $this->assertNull(PropSource::parse($composed)->evaluate($user, is_required: FALSE)->value);
    // An empty field next to one with a value is replaced by nothing. The
    // number of a placeholder is not its position: for a required prop the
    // required input `text_1` holds a field that is never empty, wherever its
    // placeholder is.
    $composed = [
      'sourceType' => 'adapter:combine',
      'adapterInputs' => ['text_1' => $name_field, 'text_2' => $mail_field, 'pattern' => self::staticString('{2} <{1}>')],
    ];
    $this->assertSame(' <John Doe>', PropSource::parse($composed)->evaluate($user, is_required: TRUE)->value);
    // A nested transform populates a slot like a field does.
    $composed['adapterInputs']['text_2'] = ['sourceType' => 'adapter:fallback', 'adapterInputs' => ['value' => $mail_field, 'default' => self::staticString('no address')]];
    $this->assertSame('no address <John Doe>', PropSource::parse($composed)->evaluate($user, is_required: TRUE)->value);

    // So does a transform in a branch. This is what the editor stores when
    // the previous step of a chain feeds `then`, `else` or `default`: two
    // conditions are combined as "if A then (the other condition) else no",
    // or as "if A then yes else (the other condition)".
    $mail_or_none = ['sourceType' => 'adapter:fallback', 'adapterInputs' => ['value' => $mail_field, 'default' => self::staticString('No e-mail')]];
    $name_is = fn (string $name, array $then, array $else): array => [
      'sourceType' => 'adapter:equals',
      'adapterInputs' => ['value' => $name_field, 'comparison' => self::staticString($name), 'then' => $then, 'else' => $else],
    ];
    $this->assertSame('No e-mail', PropSource::parse($name_is('John Doe', $mail_or_none, self::staticString('Somebody else')))->evaluate($user, is_required: TRUE)->value);
    $this->assertSame('Somebody else', PropSource::parse($name_is('Jane Doe', $mail_or_none, self::staticString('Somebody else')))->evaluate($user, is_required: TRUE)->value);
    $this->assertSame('No e-mail', PropSource::parse($name_is('Jane Doe', self::staticString('Jane'), $mail_or_none))->evaluate($user, is_required: TRUE)->value);
    // A Mapping whose default is the result of another rule.
    $mapped = [
      'sourceType' => 'adapter:mapping',
      'adapterInputs' => ['value' => $name_field, 'case_1' => self::staticString('Jane Doe'), 'output_1' => self::staticString('Jane'), 'default' => $name_is('John Doe', $mail_or_none, self::staticString('Somebody else'))],
    ];
    $this->assertSame('No e-mail', PropSource::parse($mapped)->evaluate($user, is_required: TRUE)->value);

    // So is the empty array that an empty multi-value or object-shaped field
    // (e.g. an image field without an image) evaluates to.
    $roles_field = [
      'sourceType' => PropSource::EntityField->value,
      'expression' => 'ℹ︎␜entity:user␝roles␞␟target_id',
    ];
    $this->assertSame([], PropSource::parse($roles_field)->evaluate($user, is_required: FALSE)->value);
    $source = PropSource::parse([
      'sourceType' => 'adapter:contains',
      'adapterInputs' => [
        'text' => $roles_field,
        'needle' => self::staticString('editor'),
        'then' => self::staticString('y'),
        'else' => self::staticString('n'),
      ],
    ]);
    $this->assertSame('n', $source->evaluate($user, is_required: FALSE)->value);

    // Date conversion accepts integer timestamp fields as-is, and keeps their
    // time of day.
    DateFormat::create([
      'id' => 'canvas_test_time',
      'label' => 'Canvas test time',
      'pattern' => 'Y-m-d H:i',
    ])->save();
    $source = PropSource::parse([
      'sourceType' => 'adapter:format_date',
      'adapterInputs' => [
        'date' => [
          'sourceType' => PropSource::EntityField->value,
          'expression' => 'ℹ︎␜entity:user␝created␞␟value',
        ],
        'format' => self::staticString('canvas_test_time'),
      ],
    ]);
    $result = $source->evaluate($user, is_required: TRUE);
    $this->assertSame(
      $this->container->get(DateFormatterInterface::class)->format($created, 'canvas_test_time'),
      $result->value,
    );
    // A timestamp is displayed in the current time zone.
    $this->assertContains('timezone', $result->getCacheContexts());

    $field = fn (string $field_name): array => [
      'sourceType' => PropSource::EntityField->value,
      'expression' => "ℹ︎␜entity:user␝{$field_name}␞␟value",
    ];
    $evaluate = fn (string $adapter_id, array $adapter_inputs, bool $is_required): mixed => PropSource::parse([
      'sourceType' => "adapter:$adapter_id",
      'adapterInputs' => $adapter_inputs,
    ])->evaluate($user, $is_required)->value;

    // The conditions select `else` for an empty field, also for a required
    // prop: an unknown stock is not a low stock.
    $branches = ['then' => self::staticString('y'), 'else' => self::staticString('n')];
    $this->assertSame('n', $evaluate('compare', ['value' => $field('field_stock'), 'operator' => self::staticString('less_than'), 'comparison' => self::staticInteger(5)] + $branches, TRUE));
    $this->assertSame('n', $evaluate('compare', ['value' => $field('field_rating'), 'operator' => self::staticString('greater_than'), 'comparison' => $field('field_stock')] + $branches, TRUE));
    $this->assertSame('n', $evaluate('if_set', ['value' => $field('mail')] + $branches, TRUE));
    $this->assertSame('y', $evaluate('if_set', ['value' => $field('name')] + $branches, TRUE));
    // A stored decimal number equals the same number typed as the threshold.
    $this->assertSame('y', $evaluate('compare', ['value' => $field('field_rating'), 'operator' => self::staticString('at_least'), 'comparison' => self::staticNumber(4.8)] + $branches, TRUE));
    $this->assertSame('n', $evaluate('compare', ['value' => $field('field_rating'), 'operator' => self::staticString('greater_than'), 'comparison' => self::staticNumber(4.8)] + $branches, TRUE));

    // A timestamp field is a moment: the account was created in the past.
    $this->assertSame('y', $evaluate('date_condition', ['date' => $field('created'), 'condition' => self::staticString('is_past')] + $branches, TRUE));
    $this->assertSame('n', $evaluate('date_condition', ['date' => $field('created'), 'condition' => self::staticString('within_last'), 'days' => self::staticInteger(7)] + $branches, TRUE));

    // The formatting adapters have nothing to format for an empty field: the
    // literal settings around it do not make a value.
    $this->assertNull($evaluate('format_number', ['number' => $field('field_stock'), 'prefix' => self::staticString('$')], FALSE));
    $this->assertSame('4.80 / 5', $evaluate('format_number', ['number' => $field('field_rating'), 'decimals' => self::staticInteger(2), 'suffix' => self::staticString(' / 5')], TRUE));
    $this->assertNull($evaluate('plural', ['count' => $field('field_stock'), 'singular' => self::staticString('@count unit'), 'plural' => self::staticString('@count units')], FALSE));
    $this->assertNull($evaluate('calculate', ['a' => $field('field_rating'), 'operation' => self::staticString('maximum'), 'b' => $field('field_stock')], FALSE));
    $this->assertSame(9.6, $evaluate('calculate', ['a' => $field('field_rating'), 'operation' => self::staticString('multiply'), 'b' => self::staticInteger(2)], TRUE));

    // A composed text can hold several transforms: in the editor the pill of
    // the previous step and the transform pills. Each is evaluated by itself.
    // One that has nothing to format leaves nothing behind, with the text it
    // brings itself (the prefix of a number, the words of a plural): an empty
    // count is no text, not "0 units". For a required prop only `text_1` must
    // have a value: the other transforms may read a field that is empty.
    $rated = ['sourceType' => 'adapter:format_number', 'adapterInputs' => ['number' => $field('field_rating'), 'decimals' => self::staticInteger(1), 'prefix' => self::staticString('Rated ')]];
    $units = ['sourceType' => 'adapter:plural', 'adapterInputs' => ['count' => $field('field_stock'), 'singular' => self::staticString(' · @count unit'), 'plural' => self::staticString(' · @count units')]];
    $priced = ['sourceType' => 'adapter:format_number', 'adapterInputs' => ['number' => $field('field_exact_price'), 'prefix' => self::staticString(' · $')]];
    $this->assertSame('Rated 4.8 · $14.25', $evaluate('combine', ['pattern' => self::staticString('{1}{2}{3}'), 'text_1' => $rated, 'text_2' => $units, 'text_3' => $priced], TRUE));
    // The text of the pattern stays next to an empty transform, like next to
    // an empty field.
    $this->assertSame('Rated 4.8 (), $14.25', $evaluate('combine', ['pattern' => self::staticString('{1} ({2}),{3}'), 'text_1' => $rated, 'text_2' => $units, 'text_3' => ['sourceType' => 'adapter:format_number', 'adapterInputs' => ['number' => $field('field_exact_price'), 'prefix' => self::staticString(' $')]]], TRUE));
    // When every transform is empty, the text has nothing to decorate.
    $in_stock = ['sourceType' => 'adapter:format_number', 'adapterInputs' => ['number' => $field('field_stock'), 'suffix' => self::staticString(' in stock')]];
    $this->assertNull($evaluate('combine', ['pattern' => self::staticString('Stock: {1}{2}'), 'text_1' => $in_stock, 'text_2' => $units], FALSE));

    // Build URL has nothing to link to for an empty field. That is what a
    // following Fallback step is for.
    $this->assertNull($evaluate('build_url', ['value' => $field('mail'), 'prefix' => self::staticString('/contact?to=')], FALSE));
    $this->assertSame('/users/John%20Doe/reviews', $evaluate('build_url', ['value' => $field('name'), 'prefix' => self::staticString('/users/'), 'suffix' => self::staticString('/reviews')], TRUE));
    $this->assertSame('/users', $evaluate('fallback', [
      'value' => ['sourceType' => 'adapter:build_url', 'adapterInputs' => ['value' => $field('mail'), 'prefix' => self::staticString('/users/')]],
      'default' => self::staticString('/users'),
    ], TRUE));

    // A list field by its key: what a condition compares, whatever the label
    // of the option is. By its label: what is displayed.
    $plan_label = ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:user␝field_plan␞␟label'];
    $this->assertSame('y', $evaluate('equals', ['value' => $field('field_plan'), 'comparison' => self::staticString('pro')] + $branches, TRUE));
    $this->assertSame('n', $evaluate('equals', ['value' => $field('field_plan'), 'comparison' => self::staticString('Professional')] + $branches, TRUE));
    $this->assertSame('y', $evaluate('equals', ['value' => $plan_label, 'comparison' => self::staticString('Professional')] + $branches, TRUE));
    $this->assertSame('primary', $evaluate('mapping', ['value' => $field('field_plan'), 'case_1' => self::staticString('free'), 'output_1' => self::staticString('neutral'), 'case_2' => self::staticString('pro'), 'output_2' => self::staticString('primary')], FALSE));
    $this->assertSame('y', $evaluate('if_set', ['value' => $field('field_plan')] + $branches, TRUE));

    // A checkbox field is compared with the texts `true` and `false`: the
    // editor stores them for Yes and No.
    $newsletter_equals = fn (string $comparison, bool $negate = FALSE): string => $evaluate('equals', ['value' => $field('field_newsletter'), 'comparison' => self::staticString($comparison), 'negate' => self::staticBoolean($negate)] + $branches, TRUE);
    $newsletter_mapping = fn (): string => $evaluate('mapping', [
      'value' => $field('field_newsletter'),
      'case_1' => self::staticString('true'),
      'output_1' => self::staticString('checked'),
      'case_2' => self::staticString('false'),
      'output_2' => self::staticString('unchecked'),
      'default' => self::staticString('no value'),
    ], TRUE);
    // A checkbox that was never saved has no value: the field of an entity
    // that existed when the field was added. No value is not `false`: it
    // equals neither text, and a mapping uses its default. "Not `true`"
    // holds for it.
    $this->assertSame('n', $newsletter_equals('true'));
    $this->assertSame('n', $newsletter_equals('false'));
    $this->assertSame('y', $newsletter_equals('true', TRUE));
    $this->assertSame('no value', $newsletter_mapping());
    $this->assertSame('n', $evaluate('if_set', ['value' => $field('field_newsletter')] + $branches, TRUE));
    // An unchecked checkbox is a value: `false`.
    $user->set('field_newsletter', FALSE)->save();
    $this->assertSame('n', $newsletter_equals('true'));
    $this->assertSame('y', $newsletter_equals('false'));
    $this->assertSame('y', $newsletter_equals('true', TRUE));
    $this->assertSame('unchecked', $newsletter_mapping());
    $this->assertSame('y', $evaluate('if_set', ['value' => $field('field_newsletter')] + $branches, TRUE));
    $user->set('field_newsletter', TRUE)->save();
    $this->assertSame('y', $newsletter_equals('true'));
    $this->assertSame('n', $newsletter_equals('false'));
    $this->assertSame('checked', $newsletter_mapping());

    // A decimal field is text: the number as it is stored.
    $this->assertSame('$14.25', $evaluate('combine', ['text_1' => self::staticString('$'), 'text_2' => $field('field_exact_price'), 'separator' => self::staticString('')], FALSE));
    $this->assertSame('y', $evaluate('contains', ['text' => $field('field_exact_price'), 'needle' => self::staticString('.25'), 'position' => self::staticString('ends_with')] + $branches, TRUE));

    // A link field is the URI it stores: an email link starts with
    // `mailto:`.
    $website = ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:user␝field_website␞␟uri'];
    $this->assertSame('y', $evaluate('contains', ['text' => $website, 'needle' => self::staticString('mailto:'), 'position' => self::staticString('starts_with')] + $branches, TRUE));
    $this->assertSame('n', $evaluate('contains', ['text' => $website, 'needle' => self::staticString('.pdf'), 'position' => self::staticString('ends_with')] + $branches, TRUE));

    // The creation date of a referenced entity. Date conversion gets the
    // timestamp as-is and keeps its time of day.
    $manager_created = [
      'sourceType' => PropSource::EntityField->value,
      'expression' => 'ℹ︎␜entity:user␝field_manager␞␟entity␜␜entity:user␝created␞␟value',
    ];
    $this->assertSame(
      $this->container->get(DateFormatterInterface::class)->format($created, 'canvas_test_time'),
      $evaluate('format_date', ['date' => $manager_created, 'format' => self::staticString('canvas_test_time')], FALSE),
    );
    $this->assertSame('y', $evaluate('date_condition', ['date' => $manager_created, 'condition' => self::staticString('is_past')] + $branches, TRUE));
    // A slot that needs a date string gets it converted, to the date in UTC.
    $manager_created_date = $manager_created + ['adapter' => 'unix_to_date'];
    $this->assertSame('2024-05-06', $evaluate('fallback', ['value' => $manager_created_date, 'default' => self::staticDate('2000-01-01')], TRUE));
    // Reading it needs view access to the referenced entity. A denied date
    // is not an empty date: neither `else` nor a default replaces it. The
    // prop gets no value where the component is rendered. An account may
    // view itself, but not another account.
    // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase::getExplicitInput()
    $this->setCurrentUser($user);
    $denied = [
      ['date_condition', ['date' => $manager_created, 'condition' => self::staticString('is_past')] + $branches],
      ['fallback', ['value' => $manager_created_date, 'default' => self::staticDate('2000-01-01')]],
    ];
    foreach ($denied as [$adapter_id, $adapter_inputs]) {
      try {
        $evaluate($adapter_id, $adapter_inputs, TRUE);
        $this->fail("Not denied: $adapter_id");
      }
      catch (CacheableAccessDeniedHttpException $e) {
        $this->assertStringContainsString("The 'access user profiles' permission is required", $e->getMessage());
      }
    }
    // Only the branch that a transform selects is evaluated. A transform or
    // a field in `then`, `else`, an output of a mapping or a default that
    // the visitor may not view fails the prop only for an entity that takes
    // that branch.
    $denied_date = ['sourceType' => 'adapter:fallback', 'adapterInputs' => ['value' => $manager_created_date, 'default' => self::staticDate('2000-01-01')]];
    $own_name = self::staticString('Own account');
    $selects_denied = [
      'else' => $name_is('Jane Doe', $own_name, $denied_date),
      'then' => $name_is('John Doe', $denied_date, $own_name),
      'default of a fallback' => ['sourceType' => 'adapter:fallback', 'adapterInputs' => ['value' => $mail_field, 'default' => $denied_date]],
      'output of a mapping' => ['sourceType' => 'adapter:mapping', 'adapterInputs' => ['value' => $name_field, 'case_1' => self::staticString('John Doe'), 'output_1' => $denied_date]],
      'default of a mapping' => ['sourceType' => 'adapter:mapping', 'adapterInputs' => ['value' => $name_field, 'case_1' => self::staticString('Jane Doe'), 'output_1' => $own_name, 'default' => $denied_date]],
      // Also two levels deep: the selected branch selects a branch itself.
      'else of a transform in else' => $name_is('Jane Doe', $own_name, $name_is('Jane Doe', $own_name, $denied_date)),
    ];
    foreach ($selects_denied as $branch => $source) {
      try {
        PropSource::parse($source)->evaluate($user, is_required: TRUE);
        $this->fail("Not denied: $branch");
      }
      catch (CacheableAccessDeniedHttpException $e) {
        $this->assertStringContainsString("The 'access user profiles' permission is required", $e->getMessage(), $branch);
      }
    }
    $selects_other_branch = [
      'else' => $name_is('John Doe', $own_name, $denied_date),
      'then' => $name_is('Jane Doe', $denied_date, $own_name),
      'default of a fallback' => ['sourceType' => 'adapter:fallback', 'adapterInputs' => ['value' => $own_name, 'default' => $denied_date]],
      'output of a mapping' => ['sourceType' => 'adapter:mapping', 'adapterInputs' => ['value' => $name_field, 'case_1' => self::staticString('Jane Doe'), 'output_1' => $denied_date, 'case_2' => self::staticString('John Doe'), 'output_2' => $own_name]],
      'default of a mapping' => ['sourceType' => 'adapter:mapping', 'adapterInputs' => ['value' => $name_field, 'case_1' => self::staticString('John Doe'), 'output_1' => $own_name, 'default' => $denied_date]],
      'else of a transform in else' => $name_is('Jane Doe', $own_name, $name_is('John Doe', $own_name, $denied_date)),
    ];
    foreach ($selects_other_branch as $branch => $source) {
      $this->assertSame('Own account', PropSource::parse($source)->evaluate($user, is_required: TRUE)->value, $branch);
    }
    // What a transform tests is always evaluated: a denied value there is
    // not an empty value, whatever the branches hold.
    try {
      $evaluate('if_set', ['value' => $manager_created, 'then' => $own_name, 'else' => $own_name], TRUE);
      $this->fail('Not denied: the tested value');
    }
    catch (CacheableAccessDeniedHttpException $e) {
      $this->assertStringContainsString("The 'access user profiles' permission is required", $e->getMessage());
    }
    // A branch that cannot be evaluated fails the prop only when it is
    // selected: Format number of a text.
    $not_a_number = ['sourceType' => 'adapter:format_number', 'adapterInputs' => ['number' => $name_field]];
    $this->assertSame('Own account', PropSource::parse($name_is('John Doe', $own_name, $not_a_number))->evaluate($user, is_required: TRUE)->value);
    try {
      PropSource::parse($name_is('Jane Doe', $own_name, $not_a_number))->evaluate($user, is_required: TRUE);
      $this->fail('A text was formatted as a number.');
    }
    catch (AdapterInputException $e) {
      // The error names the transform in the branch.
      $this->assertSame('equals > else > format_number: The `number` input must be a number.', $e->getMessage());
      $this->assertSame(['equals', 'else', 'format_number', 'number'], $e->getLocation());
    }
    // The cacheability of a branch applies only when it is selected: a
    // relative date in the other branch does not limit the max-age. What
    // the transform tests always applies.
    $relative_date = ['sourceType' => 'adapter:format_date', 'adapterInputs' => ['date' => $field('created'), 'format' => self::staticString('relative')]];
    $result = PropSource::parse($name_is('John Doe', $own_name, $relative_date))->evaluate($user, is_required: TRUE);
    $this->assertSame('Own account', $result->value);
    $this->assertSame(Cache::PERMANENT, $result->getCacheMaxAge());
    $this->assertContains('user:' . $user->id(), $result->getCacheTags());
    // Nor does it expire the page that shows the result.
    // @see \Drupal\canvas\EventSubscriber\CanvasOutputExpirySubscriber
    $this->assertSame([], $result->attachments);
    $result = PropSource::parse($name_is('Jane Doe', $own_name, $relative_date))->evaluate($user, is_required: TRUE);
    $this->assertNotSame('Own account', $result->value);
    $this->assertNotSame(Cache::PERMANENT, $result->getCacheMaxAge());
    // The transform in the selected branch records when its result goes stale,
    // as an absolute time: the page that shows it expires then.
    $request_time = \Drupal::time()->getRequestTime();
    $this->assertSame(['http_header' => [[CanvasOutputExpirySubscriber::HEADER, (string) ($request_time + $result->getCacheMaxAge()), FALSE]]], $result->attachments);
    // What a condition adds itself applies whichever branch it selects: the
    // max-age until the result of a date condition changes.
    $user->set('created', $request_time + 3600)->save();
    $result = PropSource::parse(['sourceType' => 'adapter:date_condition', 'adapterInputs' => ['date' => $field('created'), 'condition' => self::staticString('is_past'), 'then' => $relative_date, 'else' => $name_field]])->evaluate($user, is_required: TRUE);
    $this->assertSame('John Doe', $result->value);
    $this->assertSame(3600, $result->getCacheMaxAge());
    $this->assertSame(['http_header' => [[CanvasOutputExpirySubscriber::HEADER, (string) ($request_time + 3600), FALSE]]], $result->attachments);
    // A transform with nested ones carries one time, the earliest.
    $nested = $name_is('John Doe', $relative_date, $own_name);
    $nested_expires = (int) PropSource::parse($nested)->evaluate($user, is_required: TRUE)->attachments['http_header'][0][1];
    $this->assertGreaterThan($request_time, $nested_expires);
    $result = PropSource::parse(['sourceType' => 'adapter:date_condition', 'adapterInputs' => ['date' => $field('created'), 'condition' => self::staticString('is_past'), 'then' => $own_name, 'else' => $nested]])->evaluate($user, is_required: TRUE);
    $this->assertSame(['http_header' => [[CanvasOutputExpirySubscriber::HEADER, (string) \min($nested_expires, $request_time + 3600), FALSE]]], $result->attachments);
    $user->set('created', $created)->save();
    // An empty optional field in the other branch is not evaluated either,
    // also for a required prop. The selected branch is evaluated as before,
    // with "required" handed down to it: without a value it is empty.
    $this->assertSame('Own account', PropSource::parse($name_is('Jane Doe', $mail_field, $own_name))->evaluate($user, is_required: TRUE)->value);
    $this->assertNull(PropSource::parse($name_is('John Doe', $mail_field, $own_name))->evaluate($user, is_required: FALSE)->value);

    $this->setCurrentUser($editor);
    // Without a referenced entity there is no date.
    $user->set('field_manager', NULL)->save();
    $this->assertSame('2000-01-01', $evaluate('fallback', ['value' => $manager_created_date, 'default' => self::staticDate('2000-01-01')], TRUE));
    $this->assertSame('n', $evaluate('date_condition', ['date' => $manager_created, 'condition' => self::staticString('is_past')] + $branches, TRUE));
  }

  /**
   * Parametric adapters match any target prop shape (design D3).
   *
   * @see \Drupal\canvas\Plugin\Adapter\Adapter::$outputMirrorsInputs
   * @see \Drupal\canvas\Plugin\AdapterManager::getDefinitionsByOutputSchema()
   */
  public function testParametricOutputMatching(): void {
    $adapter_manager = $this->container->get(AdapterManager::class);
    \assert($adapter_manager instanceof AdapterManager);
    $parametric = ['compare', 'contains', 'date_condition', 'equals', 'fallback', 'if_set', 'mapping'];

    $cases = [
      // A shape no adapter declares as its static output.
      [['type' => 'string', 'format' => 'uri'], []],
      [['type' => 'string'], ['combine', 'format_date', 'format_number', 'plural']],
      [['type' => 'boolean'], ['is_set']],
      [['type' => 'integer'], ['day_count']],
      [['type' => 'number'], ['calculate']],
      // A URL that may be relative: what Build URL outputs.
      [['type' => 'string', 'format' => 'uri-reference'], ['build_url']],
    ];
    foreach ($cases as [$schema, $expected_shape_specific]) {
      $matched = $adapter_manager->getDefinitionsByOutputSchema($schema);
      $matched_ids = \array_map(fn (AdapterInterface $a): string => $a->getPluginId(), $matched);
      foreach ($parametric as $parametric_id) {
        $this->assertContains($parametric_id, $matched_ids, \sprintf('Parametric adapter `%s` matches %s.', $parametric_id, \json_encode($schema)));
      }
      $this->assertSame($expected_shape_specific, \array_values(\array_diff($matched_ids, $parametric)), \sprintf('Shape-specific matches for %s.', \json_encode($schema)));
      // Every match self-reports as matching.
      foreach ($matched as $adapter) {
        $this->assertTrue($adapter->matchesOutputSchema($schema));
      }
    }

    // The parametric adapters bind their mirroring inputs.
    $equals = $adapter_manager->createInstance('equals');
    \assert($equals instanceof AdapterInterface);
    $this->assertSame(['then', 'else'], $equals->getOutputMirroringInputs());
    $unix_to_date = $adapter_manager->createInstance('unix_to_date');
    \assert($unix_to_date instanceof AdapterInterface);
    $this->assertSame([], $unix_to_date->getOutputMirroringInputs());

    // The inputs that are only evaluated when they are output: the branches
    // of a condition, the default of a fallback, the outputs and the default
    // of a mapping. Not what a transform tests: the `value` of a fallback
    // mirrors the output too, but the adapter reads it.
    $branch_inputs = function (string $adapter_id) use ($adapter_manager): array {
      $adapter = $adapter_manager->createInstance($adapter_id);
      \assert($adapter instanceof AdapterInterface);
      return $adapter->getBranchInputs();
    };
    foreach (['compare', 'contains', 'date_condition', 'equals', 'if_set'] as $condition) {
      $this->assertSame(['then', 'else'], $branch_inputs($condition), $condition);
    }
    $this->assertSame(['default'], $branch_inputs('fallback'));
    $this->assertCount(MappingAdapter::PAIR_COUNT + 1, $branch_inputs('mapping'));
    $this->assertContains('output_20', $branch_inputs('mapping'));
    $this->assertContains('default', $branch_inputs('mapping'));
    $this->assertSame([], $branch_inputs('unix_to_date'));
    $this->assertSame([], $branch_inputs('combine'));

    // Until a branch is output the adapter holds a placeholder for it. That
    // is not a value: an adapter that reads it as text fails loudly.
    try {
      $this->fail(\strval(new DeferredInput('then')));
    }
    catch (\LogicException $e) {
      $this->assertSame('The `then` input is a branch input: its value is not evaluated until the adapter outputs it.', $e->getMessage());
    }
  }

  /**
   * A required input that is not configured fails with a clear error.
   *
   * It is rejected when the prop source is parsed: the preview endpoint turns
   * this into a structured 422 error, validation into a violation, and
   * rendering a malformed stored tree fails loudly instead of reading
   * uninitialized adapter state.
   */
  public function testMissingRequiredInput(): void {
    $this->expectException(\LogicException::class);
    $this->expectExceptionMessage('The `equals` adapter requires the `then` input to be configured.');
    PropSource::parse([
      'sourceType' => 'adapter:equals',
      'adapterInputs' => [
        'value' => self::staticString('a'),
        'comparison' => self::staticString('a'),
        // The required `then` input is not configured.
      ],
    ]);
  }

  /**
   * The Adapter attribute rejects contradictory declarations.
   */
  public function testAdapterAttributeValidation(): void {
    $label = new TranslatableMarkup('Broken');
    $cases = [
      'The `broken` adapter must declare exactly one of `output` or `outputMirrorsInputs`.' => fn () => new Adapter(
        id: 'broken',
        label: $label,
        inputs: ['value' => []],
        requiredInputs: ['value'],
      ),
      'The `broken` adapter declares unknown input names in `inputCandidateSchemas`.' => fn () => new Adapter(
        id: 'broken',
        label: $label,
        inputs: ['value' => []],
        requiredInputs: ['value'],
        output: ['type' => 'string'],
        inputCandidateSchemas: ['nope' => []],
      ),
      // The candidates of a mirroring input are the fields that match the
      // targeted prop: no other shape can be listed.
      'The `broken` adapter lists shapes in `inputCandidateSchemas` for an input that mirrors the output.' => fn () => new Adapter(
        id: 'broken',
        label: $label,
        inputs: ['value' => [], 'then' => []],
        requiredInputs: ['value', 'then'],
        outputMirrorsInputs: ['then'],
        inputCandidateSchemas: ['then' => [['type' => 'string']]],
      ),
      // An adapter is only offered when a field can populate its primary
      // input, so that input cannot be a setting.
      'The `broken` adapter declares its primary input `value` as a setting.' => fn () => new Adapter(
        id: 'broken',
        label: $label,
        inputs: ['label' => ['type' => 'string'], 'value' => []],
        requiredInputs: ['value'],
        output: ['type' => 'string'],
        inputCandidateSchemas: ['value' => []],
      ),
      // A branch input is output as it is: it mirrors the output, and has no
      // shape of its own.
      'The `broken` adapter declares the branch input `value`, which does not mirror the output or declares a shape.' => fn () => new Adapter(
        id: 'broken',
        label: $label,
        inputs: ['value' => [], 'then' => []],
        requiredInputs: ['value', 'then'],
        outputMirrorsInputs: ['then'],
        branchInputs: ['value'],
      ),
      'The `broken` adapter declares the branch input `then`, which does not mirror the output or declares a shape.' => fn () => new Adapter(
        id: 'broken',
        label: $label,
        inputs: ['value' => [], 'then' => ['type' => 'string']],
        requiredInputs: ['value', 'then'],
        outputMirrorsInputs: ['then'],
        branchInputs: ['then'],
      ),
      'The `broken` adapter declares unknown input names in `branchInputs`.' => fn () => new Adapter(
        id: 'broken',
        label: $label,
        inputs: ['value' => [], 'then' => []],
        requiredInputs: ['value', 'then'],
        outputMirrorsInputs: ['then'],
        branchInputs: ['else'],
      ),
      'The `broken` adapter declares unknown input names in `translatableInputs`.' => fn () => new Adapter(
        id: 'broken',
        label: $label,
        inputs: ['value' => [], 'then' => []],
        requiredInputs: ['value', 'then'],
        outputMirrorsInputs: ['then'],
        translatableInputs: ['else'],
      ),
    ];
    foreach ($cases as $expected_message => $create) {
      try {
        $create();
        $this->fail("Expected: $expected_message");
      }
      catch (\LogicException $e) {
        $this->assertSame($expected_message, $e->getMessage());
      }
    }

    // A setting on an optional input, and other shapes for the primary input,
    // are fine.
    $adapter = new Adapter(
      id: 'fine',
      label: $label,
      inputs: ['value' => ['type' => 'string'], 'label' => ['type' => 'string']],
      requiredInputs: ['value'],
      output: ['type' => 'string'],
      inputCandidateSchemas: ['value' => [['type' => 'string', 'format' => 'uri']], 'label' => []],
    );
    $adapter->setClass(self::class);
    $definition = $adapter->get();
    \assert(\is_array($definition));
    $this->assertSame(['value' => [['type' => 'string', 'format' => 'uri']], 'label' => []], $definition['inputCandidateSchemas']);

    // So is a mirroring input that offers no field: a literal of the shape
    // of the targeted prop populates it.
    $adapter = new Adapter(
      id: 'fine',
      label: $label,
      inputs: ['value' => [], 'then' => []],
      requiredInputs: ['value', 'then'],
      outputMirrorsInputs: ['then'],
      inputCandidateSchemas: ['then' => []],
    );
    $adapter->setClass(self::class);
    $definition = $adapter->get();
    \assert(\is_array($definition));
    $this->assertSame(['then' => []], $definition['inputCandidateSchemas']);
  }

  /**
   * The literals that visitors read are translatable, nothing else.
   *
   * Comparisons, Mapping cases, operators, formats, numbers, URLs and booleans
   * are the same in every language.
   *
   * @see \Drupal\canvas\Plugin\Adapter\AdapterInterface::getTranslatableInputs()
   * @see \Drupal\canvas\PropSource\AdaptedPropSource::getTranslatableLiterals()
   */
  public function testTranslatableInputs(): void {
    $adapter_manager = $this->container->get(AdapterManager::class);
    $declared = [];
    foreach ($adapter_manager->getDefinitions() as $id => $definition) {
      $declared[$id] = $definition['translatableInputs'] ?? [];
    }
    \ksort($declared);
    $outputs = \array_map(static fn (int $number): string => "output_$number", \range(1, MappingAdapter::PAIR_COUNT));
    $texts = \array_map(static fn (int $number): string => "text_$number", \range(1, CombineAdapter::SLOT_COUNT));
    $this->assertSame([
      BuildUrlAdapter::PLUGIN_ID => [],
      CalculateAdapter::PLUGIN_ID => [],
      CombineAdapter::PLUGIN_ID => ['pattern', 'separator', ...$texts],
      CompareAdapter::PLUGIN_ID => ['then', 'else'],
      ContainsAdapter::PLUGIN_ID => ['then', 'else'],
      DateConditionAdapter::PLUGIN_ID => ['then', 'else'],
      DayCountAdapter::PLUGIN_ID => [],
      EqualsAdapter::PLUGIN_ID => ['then', 'else'],
      FallbackAdapter::PLUGIN_ID => ['default'],
      FormatDateAdapter::PLUGIN_ID => [],
      FormatNumberAdapter::PLUGIN_ID => ['prefix', 'suffix'],
      IfSetAdapter::PLUGIN_ID => ['then', 'else'],
      'image_apply_style' => [],
      'image_extract_url' => [],
      'image_url_rel_to_abs' => [],
      IsSetAdapter::PLUGIN_ID => [],
      MappingAdapter::PLUGIN_ID => [...$outputs, 'default'],
      PluralAdapter::PLUGIN_ID => ['singular', 'plural'],
      'unix_to_date' => [],
    ], $declared);

    // Only a non-empty literal holds something to translate, and a pattern of
    // placeholders only holds nothing: that is how a text without any field
    // is stored, as the literal `text_1`.
    $combine = $adapter_manager->createInstance(CombineAdapter::PLUGIN_ID);
    \assert($combine instanceof AdapterInterface);
    $this->assertSame(['pattern'], $combine->getTranslatableInputs(['pattern' => 'From {1} per night']));
    $this->assertSame(['text_1'], $combine->getTranslatableInputs(['pattern' => '{1}', 'text_1' => 'Read more']));
    $this->assertSame([], $combine->getTranslatableInputs(['pattern' => '{1}{2}', 'text_2' => '']));
    $this->assertSame(['separator'], $combine->getTranslatableInputs(['separator' => ' · ']));

    // The literals of a nested transform are translatable when its output
    // is shown: in a branch, in a pill, in the value of a Fallback. Not when
    // it is compared: the Contains in the value of the Mapping outputs the
    // text that the case `Digital` is compared with.
    $field = ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:user␝name␞␟value'];
    $source = PropSource::parse([
      'sourceType' => 'adapter:mapping',
      'adapterInputs' => [
        'value' => ['sourceType' => 'adapter:contains', 'adapterInputs' => ['text' => $field, 'needle' => self::staticString('download'), 'then' => self::staticString('Digital'), 'else' => $field]],
        'case_1' => self::staticString('Digital'),
        'output_1' => self::staticString('The link arrives by email.'),
        'default' => [
          'sourceType' => 'adapter:fallback',
          'adapterInputs' => [
            'value' => ['sourceType' => 'adapter:combine', 'adapterInputs' => ['pattern' => self::staticString('Ships to {1}'), 'text_1' => $field]],
            'default' => self::staticString('Ships soon'),
          ],
        ],
      ],
    ]);
    \assert($source instanceof AdaptedPropSource);
    $this->assertSame([
      'adapterInputs.output_1' => 'Output for “Digital”',
      'adapterInputs.default.adapterInputs.value.adapterInputs.pattern' => 'Pattern',
      'adapterInputs.default.adapterInputs.default' => 'Default',
    ], \array_combine(
      \array_map(static fn (array $literal): string => \implode('.', $literal['path']), $source->getTranslatableLiterals()),
      \array_map(static fn (array $literal): string => (string) $literal['input_label'], $source->getTranslatableLiterals()),
    ));

    // A Mapping output is named by its case.
    $mapping = $adapter_manager->createInstance(MappingAdapter::PLUGIN_ID);
    \assert($mapping instanceof AdapterInterface);
    $this->assertSame('Output for “sold_out”', (string) $mapping->getInputLabel('output_3', ['case_3' => 'sold_out', 'output_3' => 'Sold out']));
    $this->assertSame('Default', (string) $mapping->getInputLabel('default', []));
  }

  /**
   * Mapping: its cases and outputs are pairs of inputs.
   *
   * The rules for the pairs are checked when the prop source is parsed, so
   * when a template is saved or imported.
   *
   * @see \Drupal\canvas\Plugin\Adapter\MappingAdapter::validateConfiguredInputs()
   */
  public function testMappingPairs(): void {
    $field = ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:user␝name␞␟value'];
    $nested = ['sourceType' => 'adapter:fallback', 'adapterInputs' => ['value' => $field, 'default' => self::staticString('blue')]];
    $mapping = fn (array $inputs): array => [
      'sourceType' => 'adapter:mapping',
      'adapterInputs' => ['value' => $field] + $inputs,
    ];
    $pair = fn (int $number, string $case, array $output): array => [
      "case_$number" => self::staticString($case),
      "output_$number" => $output,
    ];
    $no_value = ['sourceType' => 'static:field_item:string', 'value' => NULL, 'expression' => 'ℹ︎string␟value'];
    $no_case = 'The `mapping` adapter requires at least one case with its output (`case_1` and `output_1`) to be configured.';
    // The inputs next to `value`, the reason.
    $rejected = [
      // A mapping without any case maps nothing.
      [[], $no_case],
      [['default' => self::staticString('neutral')], $no_case],
      // A case and its output are configured together.
      [$pair(1, 'blue', self::staticString('primary')) + ['case_2' => self::staticString('red')], 'The `case_2` input of the `mapping` adapter requires the `output_2` input to be configured.'],
      [$pair(1, 'blue', self::staticString('primary')) + ['output_2' => self::staticString('danger')], 'The `output_2` input of the `mapping` adapter requires the `case_2` input to be configured.'],
      // The output of another pair does not complete a pair.
      [['case_1' => self::staticString('blue'), 'output_2' => self::staticString('primary')], 'The `case_1` input of the `mapping` adapter requires the `output_1` input to be configured.'],
      // Only a literal populates a case, and it is text.
      [['case_1' => $field, 'output_1' => self::staticString('primary')], 'The `case_1` input of the `mapping` adapter must be a literal value.'],
      [$pair(1, 'blue', self::staticString('primary')) + ['case_3' => $nested, 'output_3' => self::staticString('danger')], 'The `case_3` input of the `mapping` adapter must be a literal value.'],
      [['case_1' => $no_value, 'output_1' => self::staticString('primary')], 'The `case_1` input of the `mapping` adapter must be text.'],
      [['case_1' => self::staticBoolean(TRUE), 'output_1' => self::staticString('primary')], 'The `case_1` input of the `mapping` adapter does not accept its configured value: Boolean value found, but a string is required.'],
      // There are twenty pairs.
      [$pair(21, 'blue', self::staticString('primary')), 'The `mapping` adapter does not have the input(s) `case_21`, `output_21`.'],
      [['cases' => self::staticString('{"blue":"primary"}')], 'The `mapping` adapter does not have the input(s) `cases`.'],
    ];
    foreach ($rejected as [$inputs, $expected_message]) {
      $source = $mapping($inputs);
      // Also when the transform is nested in another one.
      $in_fallback = ['sourceType' => 'adapter:fallback', 'adapterInputs' => ['value' => $source, 'default' => self::staticString('z')]];
      foreach ([$source, $in_fallback] as $rejected_source) {
        try {
          PropSource::parse($rejected_source);
          $this->fail('Not rejected: ' . \json_encode($rejected_source));
        }
        catch (\LogicException $e) {
          $this->assertStringContainsString($expected_message, $e->getMessage());
        }
      }
    }

    // A number is a literal for a case: it is compared as text.
    $source = PropSource::parse([
      'sourceType' => 'adapter:mapping',
      'adapterInputs' => [
        'value' => self::staticInteger(3),
        'case_1' => ['sourceType' => 'static:field_item:string', 'value' => 3, 'expression' => 'ℹ︎string␟value'],
        'output_1' => self::staticString('three'),
      ],
    ]);
    $this->assertSame('three', $source->evaluate(NULL, is_required: FALSE)->value);

    // Every literal output is a value the transform can output unchanged,
    // like its default: the preview validates each of them against the prop.
    $source = PropSource::parse($mapping(
      $pair(1, 'blue', self::staticString('primary'))
      + $pair(4, 'red', self::staticString('danger'))
      + $pair(20, 'gray', self::staticString(''))
      + ['default' => self::staticString('neutral')],
    ));
    \assert($source instanceof AdaptedPropSource);
    $this->assertSame(['primary', 'danger', '', 'neutral'], \array_map(fn (StaticPropSource $literal): mixed => $literal->getValue(), $source->getLiteralOutputs()));
    // The stored form keeps the pairs as they are: no renumbering.
    $this->assertSame(['value', 'case_1', 'output_1', 'case_4', 'output_4', 'case_20', 'output_20', 'default'], \array_keys($source->toArray()['adapterInputs']));

    // An output is not limited to a literal: it is a prop source of the
    // prop's shape, like `default`. The literals of a nested transform are
    // possible outputs too, and its dependencies are those of the mapping.
    $source = PropSource::parse($mapping(
      $pair(1, 'blue', $field)
      + $pair(2, 'red', ['sourceType' => 'adapter:fallback', 'adapterInputs' => ['value' => $field, 'default' => self::staticString('danger')]]),
    ));
    \assert($source instanceof AdaptedPropSource);
    $this->assertSame(['danger'], \array_map(fn (StaticPropSource $literal): mixed => $literal->getValue(), $source->getLiteralOutputs()));
    $this->assertSame(['module' => ['canvas', 'user', 'user', 'canvas', 'user']], $source->calculateDependencies());
  }

  /**
   * Compose text: a pattern references exactly the configured text slots.
   *
   * The rules for the pattern are checked when the prop source is parsed, so
   * when a template is saved or imported.
   *
   * @see \Drupal\canvas\Plugin\Adapter\CombineAdapter::validateConfiguredInputs()
   */
  public function testCombinePattern(): void {
    $field = ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:user␝name␞␟value'];
    $nested = ['sourceType' => 'adapter:fallback', 'adapterInputs' => ['value' => $field, 'default' => self::staticString('blue')]];
    $no_value = ['sourceType' => 'static:field_item:string', 'value' => NULL, 'expression' => 'ℹ︎string␟value'];
    $brace = fn (string $brace): string => "The `pattern` input of the `combine` adapter does not accept its configured value: a `$brace` must be part of a placeholder (`{1}` to `{10}`) or doubled (`{{`, `}}`).";
    // The inputs, the reason.
    $rejected = [
      // The pattern references a slot that is not configured.
      [['text_1' => $field, 'pattern' => self::staticString('{1} and {2}')], 'The `pattern` input of the `combine` adapter references `{2}`, which requires the `text_2` input to be configured.'],
      [['text_1' => $field, 'pattern' => self::staticString('{10}{1}')], 'The `pattern` input of the `combine` adapter references `{10}`, which requires the `text_10` input to be configured.'],
      // A configured slot that the pattern does not reference: its value would
      // never be displayed.
      [['text_1' => $field, 'text_2' => $nested, 'pattern' => self::staticString('{1}')], 'The `text_2` input of the `combine` adapter requires the `pattern` input to reference it as `{2}`.'],
      [['text_1' => $field, 'text_2' => self::staticString('!'), 'pattern' => self::staticString('{2}')], 'The `text_1` input of the `combine` adapter requires the `pattern` input to reference it as `{1}`.'],
      [['text_1' => $field, 'pattern' => self::staticString('')], 'The `text_1` input of the `combine` adapter requires the `pattern` input to reference it as `{1}`.'],
      // An escaped placeholder is text, not a reference.
      [['text_1' => $field, 'pattern' => self::staticString('{{1}}')], 'The `text_1` input of the `combine` adapter requires the `pattern` input to reference it as `{1}`.'],
      // A brace is doubled, or part of a placeholder for one of the ten slots.
      [['text_1' => $field, 'pattern' => self::staticString('{1} {')], $brace('{')],
      [['text_1' => $field, 'pattern' => self::staticString('{1} }')], $brace('}')],
      [['text_1' => $field, 'pattern' => self::staticString('{1} {0}')], $brace('{')],
      [['text_1' => $field, 'pattern' => self::staticString('{1} {11}')], $brace('{')],
      [['text_1' => $field, 'pattern' => self::staticString('{1} {01}')], $brace('{')],
      [['text_1' => $field, 'pattern' => self::staticString('{1} { 1 }')], $brace('{')],
      [['text_1' => $field, 'pattern' => self::staticString('{1} {name}')], $brace('{')],
      [['text_1' => $field, 'pattern' => self::staticString('{1}}')], $brace('}')],
      // Only a literal populates the pattern, and it is text.
      [['text_1' => $field, 'pattern' => $field], 'The `pattern` input of the `combine` adapter must be a literal value.'],
      [['text_1' => $field, 'pattern' => $nested], 'The `pattern` input of the `combine` adapter must be a literal value.'],
      [['text_1' => $field, 'pattern' => $no_value], 'The `pattern` input of the `combine` adapter must be text.'],
      [['text_1' => $field, 'pattern' => self::staticBoolean(TRUE)], 'The `pattern` input of the `combine` adapter does not accept its configured value: Boolean value found, but a string is required.'],
      // The pattern holds the text between the parts: there is no separator.
      [['text_1' => $field, 'pattern' => self::staticString('{1}'), 'separator' => self::staticString('')], 'The `separator` input of the `combine` adapter cannot be configured together with the `pattern` input'],
      // The first slot stays required.
      [['text_2' => $field, 'pattern' => self::staticString('{2}')], 'The `combine` adapter requires the `text_1` input to be configured.'],
      [['pattern' => self::staticString('Only text')], 'The `combine` adapter requires the `text_1` input to be configured.'],
    ];
    foreach ($rejected as [$inputs, $expected_message]) {
      $source = ['sourceType' => 'adapter:combine', 'adapterInputs' => $inputs];
      // Also when the transform is nested in another one.
      $in_fallback = ['sourceType' => 'adapter:fallback', 'adapterInputs' => ['value' => $source, 'default' => self::staticString('z')]];
      foreach ([$source, $in_fallback] as $rejected_source) {
        try {
          PropSource::parse($rejected_source);
          $this->fail('Not rejected: ' . \json_encode($rejected_source));
        }
        catch (\LogicException $e) {
          $this->assertStringContainsString($expected_message, $e->getMessage());
        }
      }
    }

    // The numbers in use can have gaps, and the stored form keeps the inputs
    // as they are. The pattern is no output of its own: the composed text is
    // never one of the literals unchanged.
    $source = PropSource::parse([
      'sourceType' => 'adapter:combine',
      'adapterInputs' => ['pattern' => self::staticString('{4}: {1}'), 'text_4' => $nested, 'text_1' => $field],
    ]);
    \assert($source instanceof AdaptedPropSource);
    $this->assertSame(['pattern', 'text_4', 'text_1'], \array_keys($source->toArray()['adapterInputs']));
    $this->assertSame([], $source->getLiteralOutputs());
    $this->assertSame(['module' => ['canvas', 'canvas', 'user', 'user']], $source->calculateDependencies());

    // Without a pattern nothing changes: the parts are joined, and a brace in
    // a literal part is text.
    $source = PropSource::parse([
      'sourceType' => 'adapter:combine',
      'adapterInputs' => ['text_1' => self::staticString('{1}'), 'text_2' => self::staticString('{'), 'separator' => self::staticString('')],
    ]);
    $this->assertSame('{1}{', $source->evaluate(NULL, is_required: FALSE)->value);

    // A literal can populate a slot of a pattern too: the editor stores a text
    // without any field that way.
    $source = PropSource::parse([
      'sourceType' => 'adapter:combine',
      'adapterInputs' => ['text_1' => self::staticString('All {sizes}'), 'pattern' => self::staticString('{1}')],
    ]);
    $this->assertSame('All {sizes}', $source->evaluate(NULL, is_required: TRUE)->value);
  }

  /**
   * Adapters declare which inputs are settings, and the fields to offer.
   *
   * @see \Drupal\canvas\Plugin\Adapter\Adapter::$inputCandidateSchemas
   */
  public function testInputCandidateSchemas(): void {
    $adapter_manager = $this->container->get(AdapterManager::class);
    \assert($adapter_manager instanceof AdapterManager);
    $settings = [];
    $listed_shapes = [];
    foreach (\array_keys($adapter_manager->getDefinitions()) as $adapter_id) {
      $adapter = $adapter_manager->createInstance($adapter_id);
      \assert($adapter instanceof AdapterInterface);
      foreach (\array_keys($adapter->getInputs()) as $input_name) {
        $candidate_schemas = $adapter->getInputCandidateSchemas($input_name);
        if ($candidate_schemas === []) {
          $settings[$adapter_id][] = $input_name;
        }
        elseif ($candidate_schemas !== NULL) {
          $listed_shapes[$adapter_id][$input_name] = $candidate_schemas;
        }
      }
    }
    \ksort($settings);
    // One adapter lists the shapes of the fields to offer for an input: the
    // text Contains searches can be a URL too.
    $this->assertSame([
      'contains' => [
        'text' => [
          ['type' => 'string'],
          ['type' => 'integer'],
          ['type' => 'number'],
          ['type' => 'string', 'format' => 'email'],
          ['type' => 'string', 'format' => 'uri-reference'],
        ],
      ],
    ], $listed_shapes);
    $this->assertSame([
      'build_url' => ['prefix', 'suffix'],
      'calculate' => ['operation'],
      'combine' => ['separator', 'pattern'],
      'compare' => ['operator'],
      'contains' => ['position'],
      'date_condition' => ['condition', 'days'],
      'format_date' => ['format', 'granularity'],
      'format_number' => ['decimals', 'thousands_separator', 'decimal_separator', 'prefix', 'suffix'],
      // Every case and every output: a case is text to compare with, and no
      // field is offered for an output either.
      'mapping' => \array_merge(...\array_map(fn (int $number): array => ["case_$number", "output_$number"], \range(1, MappingAdapter::PAIR_COUNT))),
      'plural' => ['singular', 'plural'],
    ], $settings);
  }

}
