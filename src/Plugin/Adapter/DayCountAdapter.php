<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Adapter;

use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Core\StringTranslation\TranslatableMarkup;

/**
 * Adapts two dates to the number of days between them.
 *
 * The number has no sign: it does not tell which date is the oldest. The
 * output does not depend on the current time. Counting to the current day is
 * the `days_from_today` adapter of the optional Canvas Time-Based Transforms
 * module, whose output does.
 *
 * @see \Drupal\canvas_adapters_time\Plugin\Adapter\DaysFromTodayAdapter
 *
 * @internal
 *   A plugin: its ID, input names and setting values are stored API, its
 *   class is not. See "The adapter API" in docs/prop-adapters.md.
 */
#[Adapter(
  id: self::PLUGIN_ID,
  label: new TranslatableMarkup('Count days'),
  inputs: [
    'oldest' => new AdapterInput(
      label: new TranslatableMarkup('Oldest'),
      schema: ['type' => 'string', 'format' => 'date'],
      required: TRUE,
    ),
    'newest' => new AdapterInput(
      label: new TranslatableMarkup('Newest'),
      schema: ['type' => 'string', 'format' => 'date'],
      required: TRUE,
    ),
  ],
  output: ['type' => 'integer'],
)]
final class DayCountAdapter extends AdapterBase {

  public const string PLUGIN_ID = 'day_count';

  public function adapt(array $inputs): EvaluationResult {
    // Without both dates there is nothing to count.
    if (!\is_string($inputs['oldest'] ?? NULL) || !\is_string($inputs['newest'] ?? NULL)) {
      return new EvaluationResult(NULL);
    }
    $utc = new \DateTimeZone("UTC");
    // The `!` resets the time of day: without it the parsed dates get the
    // time of the request, and the count depends on the clock.
    $oldest = \DateTimeImmutable::createFromFormat('!Y-m-d', $inputs['oldest'], $utc);
    $newest = \DateTimeImmutable::createFromFormat('!Y-m-d', $inputs['newest'], $utc);
    // Note: $oldest and $newest are already guaranteed to be valid, so this
    // assertion exists only to satisfy PHPStan.
    \assert($oldest !== FALSE && $newest !== FALSE);
    return new EvaluationResult($newest->diff($oldest)->days);
  }

}
