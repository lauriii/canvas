<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Adapter;

/**
 * Shared handling of date inputs for date adapters.
 *
 * @see \Drupal\canvas_adapters_time\Plugin\Adapter\CurrentTimeTrait
 *
 * @internal
 *   For the date adapters of Canvas and of its submodules, not part of the
 *   adapter API: an adapter of another module parses its dates itself.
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

}
