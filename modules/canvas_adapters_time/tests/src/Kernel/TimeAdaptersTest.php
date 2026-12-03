<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas_adapters_time\Kernel;

use Drupal\canvas\Plugin\Adapter\AdapterInput;
use Drupal\canvas\Plugin\Adapter\AdapterInterface;
use Drupal\canvas\Plugin\AdapterManager;
use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\canvas\PropSource\PropSource;
use Drupal\canvas_adapters_time\EventSubscriber\CanvasOutputExpirySubscriber;
use Drupal\canvas_adapters_time\Plugin\Adapter\DateConditionAdapter;
use Drupal\canvas_adapters_time\Plugin\Adapter\DaysFromTodayAdapter;
use Drupal\canvas_adapters_time\Plugin\Adapter\RelativeDateAdapter;
use Drupal\Component\Datetime\Time;
use Drupal\Core\Cache\Cache;
use Drupal\Core\Datetime\DateFormatterInterface;
use Drupal\Core\Http\Exception\CacheableAccessDeniedHttpException;
use Drupal\field\Entity\FieldConfig;
use Drupal\field\Entity\FieldStorageConfig;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\Tests\user\Traits\UserCreationTrait;
use Drupal\user\Entity\User;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;

/**
 * Tests the transforms whose output depends on the current time.
 *
 * Each adapter is exercised through the real
 * `PropSource::parse()->evaluate()` path, i.e. exactly as stored component
 * trees evaluate it.
 *
 * @see \Drupal\Tests\canvas\Kernel\Plugin\Adapter\Phase1AdapterPluginsTest
 */
#[CoversClass(DateConditionAdapter::class)]
#[CoversClass(DaysFromTodayAdapter::class)]
#[CoversClass(RelativeDateAdapter::class)]
#[Group('canvas')]
#[Group('canvas_data_model')]
#[RunTestsInSeparateProcesses]
final class TimeAdaptersTest extends CanvasKernelTestBase {

  use UserCreationTrait;

  /**
   * {@inheritdoc}
   */
  protected static $modules = ['canvas_adapters_time', 'field'];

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
   * The adapters, how they match prop shapes, and what depends on them.
   *
   * @see \Drupal\canvas\PropSource\AdaptedPropSource::calculateDependencies()
   */
  public function testDeclarations(): void {
    $adapter_manager = $this->container->get(AdapterManager::class);
    \assert($adapter_manager instanceof AdapterManager);
    $ids = [DateConditionAdapter::PLUGIN_ID, DaysFromTodayAdapter::PLUGIN_ID, RelativeDateAdapter::PLUGIN_ID];
    foreach ($ids as $id) {
      $this->assertSame('canvas_adapters_time', $adapter_manager->getDefinition($id)['provider'], $id);
    }
    // Compare date with now is parametric: it matches any prop shape. The
    // other two match text and integer props.
    $matched_ids = fn (array $schema): array => \array_values(\array_intersect(
      \array_map(fn (AdapterInterface $a): string => $a->getPluginId(), $adapter_manager->getDefinitionsByOutputSchema($schema)),
      $ids,
    ));
    $this->assertSame(['date_condition', 'relative_date'], $matched_ids(['type' => 'string']));
    $this->assertSame(['date_condition', 'days_from_today'], $matched_ids(['type' => 'integer']));
    $this->assertSame(['date_condition'], $matched_ids(['type' => 'boolean']));

    $adapter = function (string $id) use ($adapter_manager): AdapterInterface {
      $instance = $adapter_manager->createInstance($id);
      \assert($instance instanceof AdapterInterface);
      return $instance;
    };
    // Only the selected branch is evaluated, and visitors read the text of
    // both branches. Settings offer no field.
    $declared = function (string $id, string $property) use ($adapter): array {
      return \array_keys(\array_filter($adapter($id)->getInputs(), static fn (AdapterInput $input): bool => $input->$property));
    };
    $this->assertSame(['then', 'else'], $declared('date_condition', 'branch'));
    $this->assertSame(['then', 'else'], $declared('date_condition', 'translatable'));
    $this->assertSame([], $declared('relative_date', 'translatable'));
    $this->assertSame([], $declared('days_from_today', 'translatable'));
    $this->assertSame(['condition', 'days'], $declared('date_condition', 'setting'));
    $this->assertSame(['granularity'], $declared('relative_date', 'setting'));
    $this->assertSame([], $adapter('relative_date')->getInputs()['granularity']->getCandidateSchemas());

    // A transform that uses one of them depends on this module, also when it
    // is nested: uninstalling the module removes what cannot be evaluated
    // without it.
    $relative_date = ['sourceType' => 'adapter:relative_date', 'adapterInputs' => ['date' => self::staticString('2024-05-06')]];
    $this->assertContains('canvas_adapters_time', PropSource::parse($relative_date)->calculateDependencies()['module']);
    $dependencies = PropSource::parse([
      'sourceType' => 'adapter:fallback',
      'adapterInputs' => ['value' => $relative_date, 'default' => self::staticString('soon')],
    ])->calculateDependencies();
    $this->assertContains('canvas', $dependencies['module']);
    $this->assertContains('canvas_adapters_time', $dependencies['module']);
    // Count days does not: it is the adapter of Canvas whose output does not
    // depend on the current time.
    $this->assertNotContains('canvas_adapters_time', PropSource::parse([
      'sourceType' => 'adapter:day_count',
      'adapterInputs' => ['oldest' => self::staticDate('2024-05-01'), 'newest' => self::staticDate('2024-05-11')],
    ])->calculateDependencies()['module']);
  }

  /**
   * Relative date: "2 days ago" and "in 2 days".
   *
   * The result records when it goes stale, so that the page that shows it
   * expires then.
   */
  public function testRelativeDate(): void {
    // TRICKY: datetime field values are stored in UTC, and the adapter
    // parses them as UTC — so the test must generate the string in UTC too.
    $two_days_ago = \gmdate('Y-m-d\TH:i:s', \Drupal::time()->getRequestTime() - 2 * 86400 - 60);
    $source = PropSource::parse([
      'sourceType' => 'adapter:relative_date',
      'adapterInputs' => [
        'date' => self::staticString($two_days_ago),
      ],
    ]);
    $result = $source->evaluate(NULL, is_required: FALSE);
    $this->assertSame('2 days ago', $result->value);
    // A relative phrase goes stale as time passes, so it must carry a finite
    // max-age. It records when, as an absolute time: the page that shows it
    // expires then.
    $this->assertNotSame(Cache::PERMANENT, $result->getCacheMaxAge());
    $this->assertSame(CanvasOutputExpirySubscriber::attachments(\Drupal::time()->getRequestTime() + $result->getCacheMaxAge()), $result->attachments);

    $in_two_days = \gmdate('Y-m-d\TH:i:s', \Drupal::time()->getRequestTime() + 2 * 86400 + 60);
    $source = PropSource::parse([
      'sourceType' => 'adapter:relative_date',
      'adapterInputs' => [
        'date' => self::staticString($in_two_days),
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
        'sourceType' => 'adapter:relative_date',
        'adapterInputs' => [
          'date' => self::staticString($today->modify($offset)->format('Y-m-d')),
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
        'sourceType' => 'adapter:relative_date',
        'adapterInputs' => [
          'date' => self::staticString($in_thirteen_days),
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
        'sourceType' => 'adapter:relative_date',
        'adapterInputs' => [
          'date' => self::staticString($date),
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
        'sourceType' => 'adapter:relative_date',
        'adapterInputs' => [
          'date' => self::staticString(\gmdate('Y-m-d\TH:i:s', $time->now + $offset)),
        ] + ($granularity === NULL ? [] : ['granularity' => self::staticInteger($granularity)]),
      ])->evaluate(NULL, is_required: FALSE);
      $this->assertSame($expected, $result->value);
      $this->assertSame($max_age, $result->getCacheMaxAge(), $expected);
      $this->assertSame(CanvasOutputExpirySubscriber::attachments($time->now + $max_age), $result->attachments, $expected);
    }

    // An empty or unparseable date adapts to nothing, for good.
    foreach (['', 'not a date'] as $date) {
      $result = PropSource::parse([
        'sourceType' => 'adapter:relative_date',
        'adapterInputs' => ['date' => self::staticString($date)],
      ])->evaluate(NULL, is_required: FALSE);
      $this->assertNull($result->value);
      $this->assertSame(Cache::PERMANENT, $result->getCacheMaxAge());
      $this->assertSame([], $result->attachments);
    }
  }

  /**
   * Compare date with now: every condition on both sides of each change.
   *
   * The result carries a max-age until it changes, and none when it never
   * changes again. Only a result that changes expires the page.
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
        // A result that changes records when: the page that shows it expires
        // then. A final one does not expire the page.
        $this->assertSame($expected_max_age === Cache::PERMANENT ? [] : CanvasOutputExpirySubscriber::attachments($now + $expected_max_age), $result->attachments, $message);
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
   * Count days from today: counts to the current day, in the current time zone.
   */
  public function testDaysFromToday(): void {
    // The count is accurate until the current day ends.
    $now = \Drupal::time()->getRequestTime();
    foreach (['Etc/GMT-14', 'Etc/GMT+12'] as $timezone) {
      \date_default_timezone_set($timezone);
      $today = (new \DateTimeImmutable('@' . $now))->setTimezone(new \DateTimeZone($timezone));
      // The count has no sign.
      foreach (['-0 days' => 0, '-10 days' => 10, '+3 days' => 3] as $offset => $days) {
        $result = PropSource::parse([
          'sourceType' => 'adapter:days_from_today',
          'adapterInputs' => ['date' => self::staticDate($today->modify($offset)->format('Y-m-d'))],
        ])->evaluate(NULL, is_required: FALSE);
        $this->assertSame($days, $result->value);
        $max_age = \strtotime('today +1 day', $now) - $now;
        $this->assertSame($max_age, $result->getCacheMaxAge());
        $this->assertContains('timezone', $result->getCacheContexts());
        $this->assertSame(CanvasOutputExpirySubscriber::attachments($now + $max_age), $result->attachments);
      }
    }
  }

  /**
   * A literal setting outside its values is rejected when parsing.
   *
   * @see \Drupal\canvas\Plugin\Adapter\AdapterBase::validateConfiguredInputs()
   */
  public function testSettingLiterals(): void {
    $then = ['then' => self::staticString('y')];
    $date_condition = ['date' => self::staticString('2024-05-06')] + $then;
    $relative_date = ['date' => self::staticString('2024-05-06')];
    // Adapter, inputs, the rejected setting, the reason.
    $rejected = [
      ['date_condition', $date_condition + ['condition' => self::staticString('is_today')], 'condition', 'Does not have a value in the enumeration'],
      ['date_condition', $date_condition + ['condition' => self::staticString('within_next'), 'days' => self::staticInteger(-5)], 'days', 'Must have a minimum value greater than or equal to 0'],
      ['date_condition', $date_condition + ['condition' => self::staticString('within_next'), 'days' => self::staticString('a week')], 'days', 'String value found, but an integer is required'],
      ['relative_date', $relative_date + ['granularity' => self::staticInteger(7)], 'granularity', 'Must have a maximum value less than or equal to 3'],
      ['relative_date', $relative_date + ['granularity' => self::staticInteger(0)], 'granularity', 'Must have a minimum value greater than or equal to 1'],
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
  }

  /**
   * Fields as inputs, and the expiry of a transform in a branch.
   *
   * @see \Drupal\canvas\PropSource\AdaptedPropSource::evaluate()
   * @see \Drupal\Tests\canvas\Kernel\Plugin\Adapter\Phase1AdapterPluginsTest::testFieldInputs()
   */
  public function testFieldInputs(): void {
    $this->installEntitySchema('user');
    $this->installEntitySchema('path_alias');
    $editor = $this->setUpCurrentUser(permissions: ['access user profiles', 'administer users']);
    FieldStorageConfig::create(['field_name' => 'field_manager', 'entity_type' => 'user', 'type' => 'entity_reference', 'settings' => ['target_type' => 'user']])->save();
    FieldConfig::create(['field_name' => 'field_manager', 'entity_type' => 'user', 'bundle' => 'user'])->save();
    // 2024-05-06 15:30:00 UTC: not midnight, in any timezone.
    $created = 1715009400;
    $manager = User::create(['name' => 'Jane Doe', 'status' => 1, 'created' => $created]);
    $manager->save();
    $user = User::create(['name' => 'John Doe', 'created' => $created, 'field_manager' => $manager->id()]);
    $user->save();
    // Evaluate what is stored, not what was just set.
    $user = User::load($user->id());
    \assert($user instanceof User);

    $field = fn (string $field_name): array => [
      'sourceType' => PropSource::EntityField->value,
      'expression' => "ℹ︎␜entity:user␝{$field_name}␞␟value",
    ];
    $evaluate = fn (string $adapter_id, array $adapter_inputs, bool $is_required): mixed => PropSource::parse([
      'sourceType' => "adapter:$adapter_id",
      'adapterInputs' => $adapter_inputs,
    ])->evaluate($user, $is_required)->value;
    $branches = ['then' => self::staticString('y'), 'else' => self::staticString('n')];

    // A timestamp field is a moment: the account was created in the past.
    $this->assertSame('y', $evaluate('date_condition', ['date' => $field('created'), 'condition' => self::staticString('is_past')] + $branches, TRUE));
    $this->assertSame('n', $evaluate('date_condition', ['date' => $field('created'), 'condition' => self::staticString('within_last'), 'days' => self::staticInteger(7)] + $branches, TRUE));
    // The creation date of a referenced entity, as a timestamp.
    $manager_created = [
      'sourceType' => PropSource::EntityField->value,
      'expression' => 'ℹ︎␜entity:user␝field_manager␞␟entity␜␜entity:user␝created␞␟value',
    ];
    $this->assertSame('y', $evaluate('date_condition', ['date' => $manager_created, 'condition' => self::staticString('is_past')] + $branches, TRUE));
    $this->assertMatchesRegularExpression('/ ago$/', $evaluate('relative_date', ['date' => $manager_created], FALSE));
    // Reading it needs view access to the referenced entity. A denied date
    // is not an empty date: the else branch does not replace it. An account
    // may view itself, but not another account.
    $this->setCurrentUser($user);
    try {
      $evaluate('date_condition', ['date' => $manager_created, 'condition' => self::staticString('is_past')] + $branches, TRUE);
      $this->fail('Not denied');
    }
    catch (CacheableAccessDeniedHttpException $e) {
      $this->assertStringContainsString("The 'access user profiles' permission is required", $e->getMessage());
    }
    $this->setCurrentUser($editor);

    // The expiry of a branch applies only when it is selected: a relative
    // date in the other branch neither limits the max-age nor expires the
    // page. What the transform tests always applies.
    $name_field = $field('name');
    $own_name = self::staticString('Own account');
    $name_is = fn (string $name, array $then, array $else): array => [
      'sourceType' => 'adapter:equals',
      'adapterInputs' => ['value' => $name_field, 'comparison' => self::staticString($name), 'then' => $then, 'else' => $else],
    ];
    $relative_date = ['sourceType' => 'adapter:relative_date', 'adapterInputs' => ['date' => $field('created')]];
    $result = PropSource::parse($name_is('John Doe', $own_name, $relative_date))->evaluate($user, is_required: TRUE);
    $this->assertSame('Own account', $result->value);
    $this->assertSame(Cache::PERMANENT, $result->getCacheMaxAge());
    $this->assertContains('user:' . $user->id(), $result->getCacheTags());
    $this->assertSame([], $result->attachments);
    $result = PropSource::parse($name_is('Jane Doe', $own_name, $relative_date))->evaluate($user, is_required: TRUE);
    $this->assertNotSame('Own account', $result->value);
    $this->assertNotSame(Cache::PERMANENT, $result->getCacheMaxAge());
    // The transform in the selected branch records when its result goes
    // stale, as an absolute time: the page that shows it expires then.
    $request_time = \Drupal::time()->getRequestTime();
    $this->assertSame(CanvasOutputExpirySubscriber::attachments($request_time + $result->getCacheMaxAge()), $result->attachments);
    // What a condition adds itself applies whichever branch it selects: the
    // max-age until the result of a date condition changes.
    $user->set('created', $request_time + 3600)->save();
    $result = PropSource::parse(['sourceType' => 'adapter:date_condition', 'adapterInputs' => ['date' => $field('created'), 'condition' => self::staticString('is_past'), 'then' => $relative_date, 'else' => $name_field]])->evaluate($user, is_required: TRUE);
    $this->assertSame('John Doe', $result->value);
    $this->assertSame(3600, $result->getCacheMaxAge());
    $this->assertSame(CanvasOutputExpirySubscriber::attachments($request_time + 3600), $result->attachments);
    // A transform with nested ones carries the time of each: the page
    // expires at the earliest one.
    $nested = $name_is('John Doe', $relative_date, $own_name);
    $nested_headers = PropSource::parse($nested)->evaluate($user, is_required: TRUE)->attachments['http_header'];
    $this->assertCount(1, $nested_headers);
    $this->assertGreaterThan($request_time, (int) $nested_headers[0][1]);
    $result = PropSource::parse(['sourceType' => 'adapter:date_condition', 'adapterInputs' => ['date' => $field('created'), 'condition' => self::staticString('is_past'), 'then' => $own_name, 'else' => $nested]])->evaluate($user, is_required: TRUE);
    $this->assertEqualsCanonicalizing(
      [...$nested_headers, ...CanvasOutputExpirySubscriber::attachments($request_time + 3600)['http_header']],
      $result->attachments['http_header'],
    );
    $user->set('created', $created)->save();

    // Without a referenced entity there is no date.
    $user->set('field_manager', NULL)->save();
    $this->assertSame('n', $evaluate('date_condition', ['date' => $manager_created, 'condition' => self::staticString('is_past')] + $branches, TRUE));
    $this->assertNull($evaluate('relative_date', ['date' => $manager_created], FALSE));
  }

}
