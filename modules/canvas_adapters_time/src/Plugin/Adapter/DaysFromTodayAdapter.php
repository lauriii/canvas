<?php

declare(strict_types=1);

namespace Drupal\canvas_adapters_time\Plugin\Adapter;

use Drupal\canvas\Plugin\Adapter\Adapter;
use Drupal\canvas\Plugin\Adapter\AdapterBase;
use Drupal\canvas\Plugin\Adapter\AdapterInput;
use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Component\Datetime\TimeInterface;
use Drupal\Core\Cache\CacheableMetadata;
use Drupal\Core\Plugin\ContainerFactoryPluginInterface;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Symfony\Component\DependencyInjection\ContainerInterface;

/**
 * Adapts a date to the number of days between it and the current day.
 *
 * The number has no sign: it does not tell whether the date is past or
 * future. The current day is the one in the current time zone: the result
 * varies by the `timezone` cache context and is accurate until that day ends.
 * The page that shows it expires then.
 *
 * @see \Drupal\canvas\Plugin\Adapter\DayCountAdapter
 * @see \Drupal\canvas_adapters_time\EventSubscriber\CanvasOutputExpirySubscriber
 *
 * @internal
 *   A plugin: its ID, input names and setting values are stored API, its
 *   class is not. See "The adapter API" in docs/prop-adapters.md.
 */
#[Adapter(
  id: self::PLUGIN_ID,
  label: new TranslatableMarkup('Count days from today'),
  inputs: [
    'date' => new AdapterInput(
      label: new TranslatableMarkup('Date'),
      schema: ['type' => 'string', 'format' => 'date'],
      required: TRUE,
    ),
  ],
  output: ['type' => 'integer'],
)]
final class DaysFromTodayAdapter extends AdapterBase implements ContainerFactoryPluginInterface {

  use CurrentTimeTrait;

  public const string PLUGIN_ID = 'days_from_today';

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

  public function adapt(array $inputs): EvaluationResult {
    // Without a date there is nothing to count.
    if (!\is_string($inputs['date'] ?? NULL)) {
      return new EvaluationResult(NULL);
    }
    // The `!` resets the time of day: without it the parsed date gets the
    // time of the request, and the count depends on the clock.
    $date = \DateTimeImmutable::createFromFormat('!Y-m-d', $inputs['date'], new \DateTimeZone('UTC'));
    // Note: $date is already guaranteed to be valid, so this assertion exists
    // only to satisfy PHPStan.
    \assert($date !== FALSE);
    // The count changes when the day does, and the day depends on the time
    // zone.
    $today = $this->getCurrentDay();
    return $this->timeBasedResult(
      $today->diff($date)->days,
      (new CacheableMetadata())
        ->setCacheMaxAge($this->getSecondsUntilDayStarts($today->modify('+1 day')))
        ->addCacheContexts(['timezone']),
    );
  }

}
