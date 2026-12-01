<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Adapter;

/**
 * Shared handling of date inputs and of "now" for date adapters.
 *
 * The class using this trait must have a `$time` property that holds the
 * `\Drupal\Component\Datetime\TimeInterface` service.
 *
 * @internal
 */
trait DateInputTrait {

  /**
   * Validates the value of an input that accepts a date in several forms.
   *
   * Datetime strings occur as both JSON Schema `format: date` (e.g.
   * `2024-05-06`) and `format: date-time` (e.g. `2024-05-06T10:00:00`),
   * depending on the field type and its settings. Both are accepted instead
   * of strictly validating a declared `date-time` format, so that e.g.
   * date-only fields and chained `unix_to_date` output remain adaptable.
   * Integer UNIX timestamps (created/changed/timestamp fields) are accepted
   * too, which keeps their time of day.
   *
   * @param string $input
   *   The input name, for the error message.
   * @param mixed $value
   *   The input value.
   *
   * @throws \LogicException
   *   When the value is neither empty, a string nor an integer.
   */
  protected static function validateDateInput(string $input, mixed $value): string|int|null {
    if ($value !== NULL && !\is_string($value) && !\is_int($value)) {
      throw new \LogicException(\sprintf('The `%s` input must be a datetime string or a UNIX timestamp.', $input));
    }
    return $value;
  }

  /**
   * Parses a date input value.
   *
   * @param string|int|null $date
   *   A datetime string, a date-only string or a UNIX timestamp.
   *
   * @return array{0: int, 1: bool}|null
   *   The UNIX timestamp, and whether the value is a date without a time of
   *   day: its timestamp is then midnight UTC of that day. NULL when the
   *   value is empty or cannot be parsed.
   */
  protected static function parseDateInput(string|int|null $date): ?array {
    if ($date === NULL || $date === '') {
      return NULL;
    }
    if (\is_int($date)) {
      return [$date, FALSE];
    }
    try {
      // TRICKY: date-only strings ("Y-m-d") get a midnight UTC time;
      // datetime field values are stored in UTC, which \DateTimeImmutable
      // defaults to only if no timezone is embedded in the string.
      $timestamp = (new \DateTimeImmutable($date, new \DateTimeZone('UTC')))->getTimestamp();
    }
    catch (\Exception) {
      return NULL;
    }
    return [$timestamp, \preg_match('/^\d{4}-\d{2}-\d{2}$/', $date) === 1];
  }

  /**
   * Gets the current day in the current time zone, as midnight UTC.
   *
   * A date without a time of day is parsed as midnight UTC too, so the two
   * are a whole number of days apart.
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

}
