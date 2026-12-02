<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Adapter;

use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Component\Datetime\TimeInterface;
use Drupal\Core\Cache\CacheableMetadata;
use Drupal\Core\Datetime\DateFormatterInterface;
use Drupal\Core\Datetime\FormattedDateDiff;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Plugin\ContainerFactoryPluginInterface;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Symfony\Component\DependencyInjection\ContainerInterface;

/**
 * Adapts a datetime string or a UNIX timestamp to human-readable text.
 *
 * Supports two modes, controlled by the `format` input:
 * - a date format config entity ID (e.g. `medium`): absolute display, using
 *   the site's (localizable) date format configuration
 * - the special value `relative`: relative display, e.g. "2 days ago"
 *
 * Relative display takes an optional `granularity` (1 to 3, default 1): the
 * number of units in the phrase, e.g. "1 week 6 days" for 2. A date without a
 * time of day is counted in days: "today", "tomorrow", and a number of days up
 * to 13 days ("in 13 days", not "in 1 week"), whatever the granularity.
 *
 * Integer UNIX timestamps (e.g. an entity's created/changed fields) are
 * accepted as-is. They must not be routed through the `unix_to_date` adapter
 * first: that one outputs a date-only string, which loses the time of day.
 *
 * Absolute display uses the current time zone, so its output varies by the
 * `timezone` cache context. Date-only strings (`2024-05-06`) are the
 * exception: a date without a time of day is never converted to another time
 * zone.
 *
 * @see \Drupal\canvas\Plugin\Adapter\UnixTimestampToDateAdapter
 * @see \Drupal\canvas\ShapeMatcher\PropSourceSuggester::getTimestampSlotCandidates()
 */
#[Adapter(
  id: self::PLUGIN_ID,
  label: new TranslatableMarkup('Date conversion'),
  inputs: [
    'date' => ['type' => 'string', 'format' => 'date-time'],
    'format' => ['type' => 'string'],
    'granularity' => ['type' => 'integer', 'minimum' => 1, 'maximum' => 3],
  ],
  requiredInputs: ['date', 'format'],
  output: ['type' => 'string'],
  // The format (a date format ID) and the granularity are settings: no field
  // is offered for them.
  inputCandidateSchemas: ['format' => [], 'granularity' => []],
)]
final class FormatDateAdapter extends AdapterBase implements ContainerFactoryPluginInterface {

  use DateInputTrait;

  public const string PLUGIN_ID = 'format_date';

  /**
   * The `format` input value that selects relative display.
   */
  public const string FORMAT_RELATIVE = 'relative';

  /**
   * The largest difference that a date-only value expresses in days.
   *
   * A deadline in 13 days reads "in 13 days", not "in 1 week": the phrase
   * stands next to an absolute date and must not contradict it.
   */
  private const int DATE_ONLY_MAX_DAYS = 13;

  protected string|int|null $date = NULL;

  protected ?string $format = NULL;

  protected ?int $granularity = NULL;

  public function __construct(
    array $configuration,
    string $plugin_id,
    mixed $plugin_definition,
    // TRICKY: not private readonly: PluginBase uses
    // DependencySerializationTrait, which supports neither.
    protected DateFormatterInterface $dateFormatter,
    protected EntityTypeManagerInterface $entityTypeManager,
    protected TimeInterface $time,
  ) {
    parent::__construct($configuration, $plugin_id, $plugin_definition);
  }

  public static function create(ContainerInterface $container, array $configuration, $plugin_id, $plugin_definition): static {
    return new static(
      $configuration,
      $plugin_id,
      $plugin_definition,
      $container->get(DateFormatterInterface::class),
      $container->get(EntityTypeManagerInterface::class),
      $container->get(TimeInterface::class),
    );
  }

  public function addInput(string $input, mixed $value): AdapterBase {
    // A date is accepted in more forms than the declared `date-time` format.
    // @see \Drupal\canvas\Plugin\Adapter\DateInputTrait::validateDateInput()
    if ($input === 'date') {
      $this->date = static::validateDateInput($input, $value);
      return $this;
    }
    return parent::addInput($input, $value);
  }

  public function adapt(): EvaluationResult {
    if (static::isEmptyValue($this->date) || static::isEmptyValue($this->format)) {
      return new EvaluationResult(NULL);
    }
    \assert(\is_string($this->format) && $this->format !== '');

    $parsed = static::parseDateInput($this->date);
    if ($parsed === NULL) {
      // Unparseable input: adapt to nothing rather than failing the render.
      return new EvaluationResult(NULL);
    }
    [$timestamp, $is_date_only] = $parsed;
    if ($this->format === self::FORMAT_RELATIVE && $is_date_only) {
      return $this->adaptDateOnlyToRelative($timestamp);
    }
    if ($this->format === self::FORMAT_RELATIVE) {
      $now = $this->time->getRequestTime();
      $value = $this->formatRelative($timestamp, $now, $unit);
      // A relative phrase goes stale as time passes.
      return new EvaluationResult(
        $value,
        (new CacheableMetadata())->setCacheMaxAge($this->getSecondsUntilRelativeChanges($timestamp, $now, $value, $unit)),
      );
    }

    $date_format = $this->entityTypeManager->getStorage('date_format')->load($this->format);
    if ($date_format === NULL) {
      // An unknown date format config entity: adapt to nothing rather than
      // failing the render.
      return new EvaluationResult(NULL);
    }
    $cacheability = (new CacheableMetadata())->addCacheableDependency($date_format);
    // A date without a time of day has no time zone conversion: format it in
    // the time zone it was parsed in, or a negative UTC offset would shift it
    // to the previous day. Everything else is displayed in the current time
    // zone, which may differ per user.
    // @see \Drupal\datetime\Plugin\Field\FieldFormatter\DateTimeFormatterBase::setTimeZone()
    // @see \Drupal\Core\Field\Plugin\Field\FieldFormatter\TimestampFormatter::viewElements()
    if (!$is_date_only) {
      $cacheability->addCacheContexts(['timezone']);
    }
    return new EvaluationResult(
      $this->dateFormatter->format($timestamp, $this->format, '', $is_date_only ? 'UTC' : NULL),
      $cacheability,
    );
  }

  /**
   * {@inheritdoc}
   */
  public function calculateInputDependencies(array $static_input_values): array {
    $format = $static_input_values['format'] ?? NULL;
    if (!\is_string($format) || $format === '' || $format === self::FORMAT_RELATIVE) {
      return [];
    }
    // Only an existing date format can be depended upon; an unknown one
    // adapts to nothing.
    // @see ::adapt()
    $date_format = $this->entityTypeManager->getStorage('date_format')->load($format);
    return $date_format === NULL
      ? []
      : [$date_format->getConfigDependencyKey() => [$date_format->getConfigDependencyName()]];
  }

  /**
   * Formats a date with a time of day as a relative phrase.
   *
   * @param int $timestamp
   *   The date.
   * @param int $now
   *   The current time.
   * @param int|null $unit
   *   Receives the length in seconds of the smallest unit of the phrase.
   *
   * @return string
   *   The phrase, e.g. "3 hours ago" or "in 2 days".
   */
  private function formatRelative(int $timestamp, int $now, ?int &$unit = NULL): string {
    $options = ['granularity' => $this->granularity ?? 1, 'return_as_object' => TRUE];
    // Not ::formatTimeDiffSince() or ::formatTimeDiffUntil(): they count from
    // the request's REQUEST_TIME, not from the time service.
    $diff = $timestamp > $now
      ? $this->dateFormatter->formatDiff($now, $timestamp, $options)
      : $this->dateFormatter->formatDiff($timestamp, $now, $options);
    \assert($diff instanceof FormattedDateDiff);
    $unit = $diff->getCacheMaxAge();
    return $timestamp > $now
      ? (string) $this->t('in @time', ['@time' => $diff->getString()])
      : (string) $this->t('@time ago', ['@time' => $diff->getString()]);
  }

  /**
   * Gets the number of seconds until a relative phrase changes.
   *
   * The max-age of FormattedDateDiff is the length of the smallest unit of the
   * phrase, not the time until the phrase changes: the count of that unit is
   * rounded down, so "3 hours ago" for a date 3 hours 50 minutes ago changes
   * after 10 minutes, not an hour. Months and years have no fixed length. So
   * the phrase is formatted again at later times, by bisection: the time
   * between the two dates only grows (a past date) or shrinks (a future
   * one), so a phrase that changed does not come back.
   *
   * @param int $timestamp
   *   The date.
   * @param int $now
   *   The current time.
   * @param string $value
   *   The phrase at the current time.
   * @param int $unit
   *   The length in seconds of the smallest unit of the phrase: the phrase
   *   changes within that time, or about then for a month or a year.
   *
   * @return int
   *   The number of seconds, at least 1 and at most $unit.
   */
  private function getSecondsUntilRelativeChanges(int $timestamp, int $now, string $value, int $unit): int {
    // The phrase is the same after $unchanged seconds, and not after $changed.
    $unchanged = 0;
    $changed = \max(1, $unit);
    if ($this->formatRelative($timestamp, $now + $changed) === $value) {
      // A month or a year that is longer than the unit: expire early.
      return $changed;
    }
    while ($changed - $unchanged > 1) {
      $middle = \intdiv($unchanged + $changed, 2);
      if ($this->formatRelative($timestamp, $now + $middle) === $value) {
        $unchanged = $middle;
      }
      else {
        $changed = $middle;
      }
    }
    return $changed;
  }

  /**
   * Adapts a date without a time of day to a relative phrase, counted in days.
   *
   * A day has no time: counting from the current time to its midnight would
   * call today "17 hours ago" and tomorrow "in 6 hours".
   *
   * @param int $date_timestamp
   *   Midnight UTC of the date.
   */
  private function adaptDateOnlyToRelative(int $date_timestamp): EvaluationResult {
    // Both timestamps are midnight UTC: a whole number of days apart.
    $current_day = $this->getCurrentDay();
    $today = $current_day->getTimestamp();
    $days = \intdiv($date_timestamp - $today, 86400);
    $count = \abs($days);
    if ($count <= 1) {
      $value = match ($days) {
        1 => $this->t('tomorrow'),
        -1 => $this->t('yesterday'),
        default => $this->t('today'),
      };
    }
    else {
      // A short difference is counted in days. A longer one uses the units
      // of every other relative phrase (weeks, months, years).
      // TRICKY: the date formatter counts those units on the calendar of the
      // current time zone. There, midnight UTC of two days is an hour more or
      // less than whole days apart when the clocks change in between: 14 days
      // would read "1 week", or "1 week 6 days 23 hours". Noon of both days
      // is whole days apart.
      $time = $count <= self::DATE_ONLY_MAX_DAYS
        ? $this->formatPlural($count, '1 day', '@count days')
        : $this->dateFormatter->formatDiff(
          static::getNoonInCurrentTimeZone(\min($today, $date_timestamp)),
          static::getNoonInCurrentTimeZone(\max($today, $date_timestamp)),
          ['granularity' => $this->granularity ?? 1],
        );
      $value = $days > 0
        ? $this->t('in @time', ['@time' => $time])
        : $this->t('@time ago', ['@time' => $time]);
    }
    // The phrase is accurate until the day ends in the current time zone.
    return new EvaluationResult(
      (string) $value,
      (new CacheableMetadata())
        ->setCacheMaxAge($this->getSecondsUntilDayStarts($current_day->modify('+1 day')))
        ->addCacheContexts(['timezone']),
    );
  }

}
