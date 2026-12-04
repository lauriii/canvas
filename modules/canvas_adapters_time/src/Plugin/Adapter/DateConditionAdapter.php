<?php

declare(strict_types=1);

namespace Drupal\canvas_adapters_time\Plugin\Adapter;

use Drupal\canvas\Plugin\Adapter\Adapter;
use Drupal\canvas\Plugin\Adapter\AdapterBase;
use Drupal\canvas\Plugin\Adapter\AdapterCondition;
use Drupal\canvas\Plugin\Adapter\AdapterInput;
use Drupal\canvas\Plugin\Adapter\ConditionOperator;
use Drupal\canvas\Plugin\Adapter\DateInputTrait;
use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Component\Datetime\TimeInterface;
use Drupal\Core\Cache\CacheableMetadata;
use Drupal\Core\Plugin\ContainerFactoryPluginInterface;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Symfony\Component\DependencyInjection\ContainerInterface;

/**
 * Adapts a date conditionally: compared with the current time, then/else.
 *
 * The `condition` input is one of:
 * - `is_past`: the date has passed
 * - `is_future`: the date is still ahead
 * - `within_next`: the date is ahead, at most `days` days from now
 * - `within_last`: the date has passed, at most `days` days ago
 *
 * The `date` input accepts the same values as Date conversion: a datetime
 * string, a date-only string or a UNIX timestamp.
 * - A value with a time of day is compared as a moment with the current
 *   time. One day is 24 hours.
 * - A date-only value (`2024-05-06`) is compared in whole days with the
 *   current day in the current time zone. Today is neither past nor future,
 *   and both `within_*` conditions include today.
 *
 * An empty or unparseable date selects the else branch.
 *
 * The result carries the cacheability that keeps it correct: a max-age until
 * the moment the result changes (none when it never changes again), and for
 * a date-only value the `timezone` cache context. The page that shows it
 * expires then, also in the Internal Page Cache.
 *
 * Parametric: the output shape mirrors the `then` and `else` inputs, so this
 * adapter can populate a prop of any shape.
 *
 * @see \Drupal\canvas_adapters_time\EventSubscriber\CanvasOutputExpirySubscriber
 * @see docs/prop-adapters.md
 *
 * @internal
 *   A plugin: its ID, input names and setting values are stored API, its
 *   class is not. See "The adapter API" in docs/prop-adapters.md.
 */
#[Adapter(
  id: self::PLUGIN_ID,
  label: new TranslatableMarkup('Compare date with now'),
  inputs: [
    // An empty date merely selects the else branch.
    'date' => new AdapterInput(
      label: new TranslatableMarkup('Date'),
      schema: ['type' => 'string', 'format' => 'date-time'],
      required: TRUE,
      toleratesEmpty: TRUE,
    ),
    // The condition and its number of days are settings: no field is offered
    // for them.
    'condition' => new AdapterInput(
      label: new TranslatableMarkup('Condition'),
      enumLabels: [
        'is_past' => new TranslatableMarkup('In the past'),
        'is_future' => new TranslatableMarkup('In the future'),
        'within_next' => new TranslatableMarkup('Within the next … days'),
        'within_last' => new TranslatableMarkup('Within the last … days'),
      ],
      schema: ['type' => 'string', 'enum' => ['is_past', 'is_future', 'within_next', 'within_last']],
      required: TRUE,
      toleratesEmpty: TRUE,
      setting: TRUE,
    ),
    'days' => new AdapterInput(
      label: new TranslatableMarkup('Days'),
      appliesWhen: ['condition' => ['within_next', 'within_last']],
      schema: ['type' => 'integer', 'minimum' => 0],
      toleratesEmpty: TRUE,
      setting: TRUE,
    ),
    // Only the selected branch is evaluated. Its text is read by visitors.
    'then' => new AdapterInput(
      label: new TranslatableMarkup('Then'),
      required: TRUE,
      mirrorsOutput: TRUE,
      branch: TRUE,
      translatable: TRUE,
    ),
    // Without an else branch, a non-matching date yields an empty output.
    'else' => new AdapterInput(
      label: new TranslatableMarkup('Else'),
      requiredWhenOutputRequired: TRUE,
      mirrorsOutput: TRUE,
      branch: TRUE,
      translatable: TRUE,
    ),
  ],
  // The condition row of the editor shows it with these operators.
  condition: new AdapterCondition(
    operators: [
      'is_past' => new ConditionOperator(
        label: new TranslatableMarkup('is in the past'),
        settings: ['condition' => 'is_past'],
        fieldKinds: ['date'],
        defaultFor: ['date'],
      ),
      'is_future' => new ConditionOperator(
        label: new TranslatableMarkup('is in the future'),
        settings: ['condition' => 'is_future'],
        fieldKinds: ['date'],
      ),
      'within_next' => new ConditionOperator(
        label: new TranslatableMarkup('is within the next … days'),
        settings: ['condition' => 'within_next'],
        fieldKinds: ['date'],
      ),
      'within_last' => new ConditionOperator(
        label: new TranslatableMarkup('was within the last … days'),
        settings: ['condition' => 'within_last'],
        fieldKinds: ['date'],
      ),
    ],
    weight: -10,
  ),
)]
final class DateConditionAdapter extends AdapterBase implements ContainerFactoryPluginInterface {

  use CurrentTimeTrait;
  use DateInputTrait;

  public const string PLUGIN_ID = 'date_condition';

  /**
   * The number of days of the `within_*` conditions when `days` is not set.
   *
   * The transform panel does not rely on it: it shows `days` for the two
   * `within_*` conditions only, and requires a number there.
   *
   * @see ui/src/components/form/components/drupal/adapters/model/slots.ts
   */
  public const int DEFAULT_DAYS = 1;

  public function __construct(
    array $configuration,
    string $plugin_id,
    mixed $plugin_definition,
    // TRICKY: not private readonly: PluginBase uses
    // DependencySerializationTrait, which supports neither.
    protected TimeInterface $time,
  ) {
    parent::__construct($configuration, $plugin_id, $plugin_definition);
  }

  public static function create(ContainerInterface $container, array $configuration, $plugin_id, $plugin_definition): static {
    return new static(
      $configuration,
      $plugin_id,
      $plugin_definition,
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
    $condition = $inputs['condition'] ?? NULL;
    $parsed = static::parseDateInput($date);
    if ($parsed === NULL || !\is_string($condition)) {
      return new EvaluationResult($inputs['else'] ?? NULL);
    }
    [$timestamp, $is_date_only] = $parsed;
    $days = $inputs['days'] ?? self::DEFAULT_DAYS;
    \assert(\is_int($days));
    $cacheability = new CacheableMetadata();
    $matches = $is_date_only
      ? $this->dayMatches($condition, $timestamp, $days, $cacheability)
      : $this->momentMatches($condition, $timestamp, $days, $cacheability);
    return $this->timeBasedResult($matches ? ($inputs['then'] ?? NULL) : ($inputs['else'] ?? NULL), $cacheability);
  }

  /**
   * Tests the condition for a date with a time of day.
   *
   * @param string $condition
   *   The condition.
   * @param int $timestamp
   *   The moment to compare with the current time.
   * @param int $days
   *   The size of the `within_*` window, in periods of 24 hours.
   * @param \Drupal\Core\Cache\CacheableMetadata $cacheability
   *   Receives the max-age until the result changes.
   */
  private function momentMatches(string $condition, int $timestamp, int $days, CacheableMetadata $cacheability): bool {
    $now = $this->time->getRequestTime();
    $window = $days * 86400;
    // Per condition: whether it matches now, and the first moment at which
    // that changes.
    [$matches, $changes_at] = match ($condition) {
      'is_past' => [$timestamp <= $now, $timestamp],
      'is_future' => [$timestamp > $now, $timestamp],
      // Matches from `$window` before the moment until the moment.
      'within_next' => [
        $timestamp > $now && $timestamp - $window <= $now,
        $now < $timestamp - $window ? $timestamp - $window : $timestamp,
      ],
      // Matches from the moment until `$window` after it, inclusive.
      'within_last' => [
        $timestamp <= $now && $timestamp + $window >= $now,
        $now < $timestamp ? $timestamp : $timestamp + $window + 1,
      ],
      default => [FALSE, $now],
    };
    // Without a change ahead the result is final: it stays cacheable
    // permanently.
    if ($changes_at > $now) {
      $cacheability->setCacheMaxAge($changes_at - $now);
    }
    return $matches;
  }

  /**
   * Tests the condition for a date without a time of day.
   *
   * @param string $condition
   *   The condition.
   * @param int $date_timestamp
   *   Midnight UTC of the date.
   * @param int $days
   *   The size of the `within_*` window, in calendar days.
   * @param \Drupal\Core\Cache\CacheableMetadata $cacheability
   *   Receives the `timezone` cache context, and the max-age until the result
   *   changes.
   */
  private function dayMatches(string $condition, int $date_timestamp, int $days, CacheableMetadata $cacheability): bool {
    $today = $this->getCurrentDay();
    // The number of days from the current day to the date: 0 is today, 1 is
    // tomorrow, -1 is yesterday.
    $distance = \intdiv($date_timestamp - $today->getTimestamp(), 86400);
    // Per condition: whether it matches today, and the day on which that
    // changes, counted from the date (0: on the date, 1: the day after it).
    [$matches, $changes_on] = match ($condition) {
      'is_past' => [$distance < 0, 1],
      'is_future' => [$distance > 0, 0],
      // Matches from `$days` days before the date until the date, inclusive.
      'within_next' => [$distance >= 0 && $distance <= $days, $distance > $days ? -$days : 1],
      // Matches from the date until `$days` days after it, inclusive.
      'within_last' => [$distance <= 0 && $distance >= -$days, $distance > 0 ? 0 : $days + 1],
      default => [FALSE, -$distance],
    };
    // The current day depends on the time zone: a result computed in one time
    // zone must not be served in a time zone where the day differs, not even
    // when the result is final here.
    $cacheability->addCacheContexts(['timezone']);
    $days_until_change = $distance + $changes_on;
    if ($days_until_change > 0) {
      $cacheability->setCacheMaxAge($this->getSecondsUntilDayStarts($today->modify("+$days_until_change days")));
    }
    return $matches;
  }

}
