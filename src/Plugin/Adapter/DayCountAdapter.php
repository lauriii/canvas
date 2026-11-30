<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Adapter;

use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Component\Datetime\TimeInterface;
use Drupal\Core\Cache\CacheableMetadata;
use Drupal\Core\Plugin\ContainerFactoryPluginInterface;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Symfony\Component\DependencyInjection\ContainerInterface;

/**
 * Adapts two dates to the number of days between them.
 *
 * The number has no sign: it does not tell which date is the oldest. Without
 * a `newest` date, the days are counted to the current day in the current
 * time zone. The result then varies by the `timezone` cache context and is
 * cacheable until that day ends.
 */
#[Adapter(
  id: self::PLUGIN_ID,
  label: new TranslatableMarkup('Count days'),
  inputs: [
    'oldest' => ['type' => 'string', 'format' => 'date'],
    'newest' => ['type' => 'string', 'format' => 'date'],
  ],
  requiredInputs: ['oldest'],
  output: ['type' => 'integer'],
)]
final class DayCountAdapter extends AdapterBase implements ContainerFactoryPluginInterface {

  use DateInputTrait;

  public const string PLUGIN_ID = 'day_count';
  protected string $oldest;
  protected ?string $newest = NULL;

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

  public function adapt(): EvaluationResult {
    $utc = new \DateTimeZone("UTC");
    // The `!` resets the time of day: without it the parsed dates get the
    // time of the request, and the count depends on the clock.
    $oldest = \DateTimeImmutable::createFromFormat('!Y-m-d', $this->oldest, $utc);
    $cacheability = new CacheableMetadata();
    if ($this->newest) {
      $newest = \DateTimeImmutable::createFromFormat('!Y-m-d', $this->newest, $utc);
    }
    else {
      // Counting to the current day: the count changes when the day does,
      // and the day depends on the time zone.
      $newest = $this->getCurrentDay();
      $cacheability
        ->setCacheMaxAge($this->getSecondsUntilDayStarts($newest->modify('+1 day')))
        ->addCacheContexts(['timezone']);
    }
    // Note: $oldest and $newest are already guaranteed to be valid, so this
    // assertion exists only to satisfy PHPStan.
    \assert($oldest !== FALSE && $newest !== FALSE);
    return new EvaluationResult($newest->diff($oldest)->days, $cacheability);
  }

}
