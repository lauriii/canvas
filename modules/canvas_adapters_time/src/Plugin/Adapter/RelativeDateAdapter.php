<?php

declare(strict_types=1);

namespace Drupal\canvas_adapters_time\Plugin\Adapter;

use Drupal\canvas\Plugin\Adapter\Adapter;
use Drupal\canvas\Plugin\Adapter\AdapterBase;
use Drupal\canvas\Plugin\Adapter\AdapterInput;
use Drupal\canvas\Plugin\Adapter\DateInputTrait;
use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Component\Datetime\TimeInterface;
use Drupal\Core\Cache\CacheableMetadata;
use Drupal\Core\Datetime\DateFormatterInterface;
use Drupal\Core\Datetime\FormattedDateDiff;
use Drupal\Core\Plugin\ContainerFactoryPluginInterface;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Symfony\Component\DependencyInjection\ContainerInterface;

/**
 * Adapts a datetime string or a UNIX timestamp to a relative phrase.
 *
 * The phrase counts from the current time: "2 days ago", "in 3 hours". The
 * optional `granularity` (1 to 3, default 1) is the number of units in the
 * phrase, e.g. "1 week 6 days" for 2. A date without a time of day is counted
 * in days: "today", "tomorrow", and a number of days up to 13 days ("in 13
 * days", not "in 1 week"), whatever the granularity.
 *
 * The date input accepts the same values as Date conversion. The result is
 * accurate until the phrase changes: it carries a max-age until then, and the
 * page that shows it expires then.
 *
 * @see \Drupal\canvas\Plugin\Adapter\FormatDateAdapter
 * @see \Drupal\canvas_adapters_time\EventSubscriber\CanvasOutputExpirySubscriber
 *
 * @internal
 *   A plugin: its ID, input names and setting values are stored API, its
 *   class is not. See "The adapter API" in docs/prop-adapters.md.
 */
#[Adapter(
  id: self::PLUGIN_ID,
  label: new TranslatableMarkup('Relative date'),
  inputs: [
    'date' => new AdapterInput(
      label: new TranslatableMarkup('Date'),
      schema: ['type' => 'string', 'format' => 'date-time'],
      required: TRUE,
    ),
    // The granularity is a setting: no field is offered for it.
    'granularity' => new AdapterInput(
      label: new TranslatableMarkup('Granularity'),
      description: new TranslatableMarkup('The number of units: 1 shows "2 days ago", 2 shows "2 days 3 hours ago".'),
      schema: ['type' => 'integer', 'minimum' => 1, 'maximum' => 3],
      setting: TRUE,
    ),
  ],
  output: ['type' => 'string'],
  // The date format select of Date conversion offers it.
  choiceOf: [
    'adapter' => 'format_date',
    'input' => 'format',
    'label' => new TranslatableMarkup('Relative ("2 days ago")'),
  ],
)]
final class RelativeDateAdapter extends AdapterBase implements ContainerFactoryPluginInterface {

  use CurrentTimeTrait;
  use DateInputTrait;

  public const string PLUGIN_ID = 'relative_date';

  /**
   * The largest difference that a date-only value expresses in days.
   *
   * A deadline in 13 days reads "in 13 days", not "in 1 week": the phrase
   * stands next to an absolute date and must not contradict it.
   */
  private const int DATE_ONLY_MAX_DAYS = 13;

  public function __construct(
    array $configuration,
    string $plugin_id,
    mixed $plugin_definition,
    // TRICKY: not private readonly: PluginBase uses
    // DependencySerializationTrait, which supports neither.
    protected DateFormatterInterface $dateFormatter,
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
      $container->get(TimeInterface::class),
    );
  }

  public function processInput(string $input, mixed $value): mixed {
    // A date is accepted in more forms than the declared `date-time` format.
    // @see \Drupal\canvas\Plugin\Adapter\DateInputTrait::validateDateInput()
    if ($input === 'date') {
      return static::validateDateInput($input, $value);
    }
    return parent::processInput($input, $value);
  }

  public function adapt(array $inputs): EvaluationResult {
    $date = $inputs['date'] ?? NULL;
    \assert($date === NULL || \is_string($date) || \is_int($date));
    $granularity = $inputs['granularity'] ?? 1;
    \assert(\is_int($granularity));
    $parsed = static::parseDateInput($date);
    if ($parsed === NULL) {
      // An empty or unparseable date: adapt to nothing rather than failing
      // the render.
      return new EvaluationResult(NULL);
    }
    [$timestamp, $is_date_only] = $parsed;
    if ($is_date_only) {
      return $this->adaptDateOnly($timestamp, $granularity);
    }
    $now = $this->time->getRequestTime();
    $value = $this->formatRelative($timestamp, $now, $granularity, $unit);
    // A relative phrase goes stale as time passes.
    return $this->timeBasedResult(
      $value,
      (new CacheableMetadata())->setCacheMaxAge($this->getSecondsUntilRelativeChanges($timestamp, $now, $granularity, $value, $unit)),
    );
  }

  /**
   * Formats a date with a time of day as a relative phrase.
   *
   * @param int $timestamp
   *   The date.
   * @param int $now
   *   The current time.
   * @param int $granularity
   *   The number of units in the phrase.
   * @param int|null $unit
   *   Receives the length in seconds of the smallest unit of the phrase.
   *
   * @return string
   *   The phrase, e.g. "3 hours ago" or "in 2 days".
   */
  private function formatRelative(int $timestamp, int $now, int $granularity, ?int &$unit = NULL): string {
    $options = ['granularity' => $granularity, 'return_as_object' => TRUE];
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
   * @param int $granularity
   *   The number of units in the phrase.
   * @param string $value
   *   The phrase at the current time.
   * @param int $unit
   *   The length in seconds of the smallest unit of the phrase: the phrase
   *   changes within that time, or about then for a month or a year.
   *
   * @return int
   *   The number of seconds, at least 1 and at most $unit.
   */
  private function getSecondsUntilRelativeChanges(int $timestamp, int $now, int $granularity, string $value, int $unit): int {
    // The phrase is the same after $unchanged seconds, and not after $changed.
    $unchanged = 0;
    $changed = \max(1, $unit);
    if ($this->formatRelative($timestamp, $now + $changed, $granularity) === $value) {
      // A month or a year that is longer than the unit: expire early.
      return $changed;
    }
    while ($changed - $unchanged > 1) {
      $middle = \intdiv($unchanged + $changed, 2);
      if ($this->formatRelative($timestamp, $now + $middle, $granularity) === $value) {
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
   * @param int $granularity
   *   The number of units in a phrase longer than a number of days.
   */
  private function adaptDateOnly(int $date_timestamp, int $granularity): EvaluationResult {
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
          ['granularity' => $granularity],
        );
      $value = $days > 0
        ? $this->t('in @time', ['@time' => $time])
        : $this->t('@time ago', ['@time' => $time]);
    }
    // The phrase is accurate until the day ends in the current time zone.
    return $this->timeBasedResult(
      (string) $value,
      (new CacheableMetadata())
        ->setCacheMaxAge($this->getSecondsUntilDayStarts($current_day->modify('+1 day')))
        ->addCacheContexts(['timezone']),
    );
  }

}
