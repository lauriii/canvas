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
  ],
  requiredInputs: ['date', 'format'],
  output: ['type' => 'string'],
  // The format is a setting (a date format ID): no field is offered for it.
  inputCandidateSchemas: ['format' => []],
)]
final class FormatDateAdapter extends AdapterBase implements ContainerFactoryPluginInterface {

  public const string PLUGIN_ID = 'format_date';

  /**
   * The `format` input value that selects relative display.
   */
  public const string FORMAT_RELATIVE = 'relative';

  protected string|int|null $date = NULL;

  protected ?string $format = NULL;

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
    // Datetime strings occur as both JSON Schema `format: date` (e.g.
    // `2024-05-06`) and `format: date-time` (e.g. `2024-05-06T10:00:00`),
    // depending on the field type and its settings. Accept both instead of
    // strictly validating the declared `date-time` format, so that e.g.
    // date-only fields and chained `unix_to_date` output remain adaptable.
    // Integer UNIX timestamps (created/changed/timestamp fields) are accepted
    // too, which keeps their time of day.
    if ($input === 'date') {
      if ($value !== NULL && !\is_string($value) && !\is_int($value)) {
        throw new \LogicException('The `date` input must be a datetime string or a UNIX timestamp.');
      }
      $this->date = $value;
      return $this;
    }
    return parent::addInput($input, $value);
  }

  public function adapt(): EvaluationResult {
    if (static::isEmptyValue($this->date) || static::isEmptyValue($this->format)) {
      return new EvaluationResult(NULL);
    }
    \assert(\is_string($this->format) && $this->format !== '');

    if (\is_int($this->date)) {
      $timestamp = $this->date;
    }
    else {
      try {
        // TRICKY: date-only strings ("Y-m-d") get a midnight UTC time;
        // datetime field values are stored in UTC, which \DateTimeImmutable
        // defaults to only if no timezone is embedded in the string.
        $timestamp = (new \DateTimeImmutable($this->date, new \DateTimeZone('UTC')))->getTimestamp();
      }
      catch (\Exception) {
        // Unparseable input: adapt to nothing rather than failing the render.
        return new EvaluationResult(NULL);
      }
    }

    $is_date_only = \is_string($this->date) && \preg_match('/^\d{4}-\d{2}-\d{2}$/', $this->date) === 1;
    if ($this->format === self::FORMAT_RELATIVE && $is_date_only) {
      return $this->adaptDateOnlyToRelative($timestamp);
    }
    if ($this->format === self::FORMAT_RELATIVE) {
      $now = $this->time->getRequestTime();
      $options = ['granularity' => 1, 'return_as_object' => TRUE];
      $diff = $timestamp > $now
        ? $this->dateFormatter->formatTimeDiffUntil($timestamp, $options)
        : $this->dateFormatter->formatTimeDiffSince($timestamp, $options);
      \assert($diff instanceof FormattedDateDiff);
      $value = $timestamp > $now
        ? (string) $this->t('in @time', ['@time' => $diff->getString()])
        : (string) $this->t('@time ago', ['@time' => $diff->getString()]);
      // A relative phrase goes stale as time passes; FormattedDateDiff knows
      // for how long it remains accurate.
      return new EvaluationResult($value, CacheableMetadata::createFromObject($diff));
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
   * Adapts a date without a time of day to a relative phrase, counted in days.
   *
   * A day has no time: counting from the current time to its midnight would
   * call today "17 hours ago" and tomorrow "in 6 hours".
   *
   * @param int $date_timestamp
   *   Midnight UTC of the date.
   */
  private function adaptDateOnlyToRelative(int $date_timestamp): EvaluationResult {
    // The current day, in the current time zone, as midnight UTC: both
    // timestamps are then a whole number of days apart.
    $now = $this->time->getRequestTime();
    $today = (new \DateTimeImmutable($this->dateFormatter->format($now, 'custom', 'Y-m-d'), new \DateTimeZone('UTC')))->getTimestamp();
    $days = \intdiv($date_timestamp - $today, 86400);
    $value = match (TRUE) {
      $days === 0 => $this->t('today'),
      $days === 1 => $this->t('tomorrow'),
      $days === -1 => $this->t('yesterday'),
      $days > 0 => $this->t('in @time', ['@time' => $this->dateFormatter->formatDiff($today, $date_timestamp, ['granularity' => 1])]),
      default => $this->t('@time ago', ['@time' => $this->dateFormatter->formatDiff($date_timestamp, $today, ['granularity' => 1])]),
    };
    // The phrase is accurate until the day ends in the current time zone.
    $seconds_today = (int) $this->dateFormatter->format($now, 'custom', 'G') * 3600 + (int) $this->dateFormatter->format($now, 'custom', 'i') * 60;
    return new EvaluationResult(
      (string) $value,
      (new CacheableMetadata())->setCacheMaxAge(\max(60, 86400 - $seconds_today))->addCacheContexts(['timezone']),
    );
  }

}
