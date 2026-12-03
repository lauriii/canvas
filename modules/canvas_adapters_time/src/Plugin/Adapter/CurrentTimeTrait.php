<?php

declare(strict_types=1);

namespace Drupal\canvas_adapters_time\Plugin\Adapter;

use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\canvas_adapters_time\EventSubscriber\CanvasOutputExpirySubscriber;
use Drupal\Core\Cache\CacheableMetadata;

/**
 * Shared handling of "now" for the adapters whose output depends on it.
 *
 * The class using this trait must have a `$time` property that holds the
 * `\Drupal\Component\Datetime\TimeInterface` service.
 *
 * @internal
 */
trait CurrentTimeTrait {

  /**
   * Gets the current day in the current time zone, as midnight UTC.
   *
   * A date without a time of day is parsed as midnight UTC too, so the two
   * are a whole number of days apart.
   *
   * @see \Drupal\canvas\Plugin\Adapter\DateInputTrait::parseDateInput()
   */
  protected function getCurrentDay(): \DateTimeImmutable {
    $now = (new \DateTimeImmutable('@' . $this->time->getRequestTime()))
      ->setTimezone(new \DateTimeZone(\date_default_timezone_get()));
    return new \DateTimeImmutable($now->format('Y-m-d'), new \DateTimeZone('UTC'));
  }

  /**
   * Gets noon of a day in the current time zone.
   *
   * Noon of two days is a whole number of calendar days apart in the current
   * time zone, also when the clocks change in between. Noon, not midnight: a
   * day starts at 01:00 where the clocks go forward at midnight.
   *
   * @param int $day_timestamp
   *   Midnight UTC of the day.
   *
   * @return int
   *   The UNIX timestamp of 12:00 on that day in the current time zone.
   */
  protected static function getNoonInCurrentTimeZone(int $day_timestamp): int {
    return (new \DateTimeImmutable(\gmdate('Y-m-d', $day_timestamp) . ' 12:00:00', new \DateTimeZone(\date_default_timezone_get())))->getTimestamp();
  }

  /**
   * Gets the seconds from now until a day starts in the current time zone.
   *
   * This is for how long a result that depends on the current day remains
   * accurate. Such a result also varies by the `timezone` cache context.
   *
   * @param \DateTimeImmutable $day
   *   A future day.
   *
   * @return int
   *   The number of seconds, at least 1.
   */
  protected function getSecondsUntilDayStarts(\DateTimeImmutable $day): int {
    $start = new \DateTimeImmutable($day->format('Y-m-d') . ' 00:00:00', new \DateTimeZone(\date_default_timezone_get()));
    return \max(1, $start->getTimestamp() - $this->time->getRequestTime());
  }

  /**
   * Creates the result of an adapter whose output depends on the current time.
   *
   * A result with a max-age also records when it goes stale, as an absolute
   * time, so that the page that shows it expires then. Also when the render
   * cache or the Dynamic Page Cache repeats the result later. Only the max-age
   * that the adapter sets itself counts: one of an input is left to core.
   * The same holds for a max-age of 0, as anywhere else: the Internal Page
   * Cache cannot store a page for less than a second, and Canvas does not stop
   * it from storing a page.
   *
   * @param mixed $value
   *   The output.
   * @param \Drupal\Core\Cache\CacheableMetadata $cacheability
   *   The cacheability of the output: until when it is accurate.
   *
   * @todo Remove the expiry when https://www.drupal.org/node/2352009 is fixed.
   *
   * @see \Drupal\canvas_adapters_time\EventSubscriber\CanvasOutputExpirySubscriber
   */
  protected function timeBasedResult(mixed $value, CacheableMetadata $cacheability): EvaluationResult {
    $max_age = $cacheability->getCacheMaxAge();
    return new EvaluationResult(
      $value,
      $cacheability,
      $max_age > 0 ? CanvasOutputExpirySubscriber::attachments($this->time->getRequestTime() + $max_age) : [],
    );
  }

}
