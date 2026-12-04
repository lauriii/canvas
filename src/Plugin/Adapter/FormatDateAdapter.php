<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Adapter;

use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Core\Cache\CacheableMetadata;
use Drupal\Core\Datetime\DateFormatterInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Plugin\ContainerFactoryPluginInterface;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Symfony\Component\DependencyInjection\ContainerInterface;

/**
 * Adapts a datetime string or a UNIX timestamp to human-readable text.
 *
 * The `format` input is a date format config entity ID (e.g. `medium`): the
 * date is displayed with the site's (localizable) date format configuration.
 * The output does not depend on the current time. Relative display ("2 days
 * ago") is the `relative_date` adapter of the optional Canvas Time-Based
 * Transforms module, whose output does.
 *
 * Integer UNIX timestamps (e.g. an entity's created/changed fields) are
 * accepted as-is. They must not be routed through the `unix_to_date` adapter
 * first: that one outputs a date-only string, which loses the time of day.
 *
 * The date is displayed in the current time zone, so the output varies by the
 * `timezone` cache context. Date-only strings (`2024-05-06`) are the
 * exception: a date without a time of day is never converted to another time
 * zone.
 *
 * @see \Drupal\canvas\Plugin\Adapter\UnixTimestampToDateAdapter
 * @see \Drupal\canvas\ShapeMatcher\PropSourceSuggester::getTimestampSlotCandidates()
 * @see \Drupal\canvas_adapters_time\Plugin\Adapter\RelativeDateAdapter
 *
 * @internal
 *   A plugin: its ID, input names and setting values are stored API, its
 *   class is not. See "The adapter API" in docs/prop-adapters.md.
 */
#[Adapter(
  id: self::PLUGIN_ID,
  label: new TranslatableMarkup('Date conversion'),
  inputs: [
    'date' => new AdapterInput(
      label: new TranslatableMarkup('Date'),
      schema: ['type' => 'string', 'format' => 'date-time'],
      required: TRUE,
    ),
    // The format (a date format ID) is a setting: no field is offered for it.
    'format' => new AdapterInput(
      label: new TranslatableMarkup('Format'),
      configEntityType: 'date_format',
      schema: ['type' => 'string'],
      required: TRUE,
      setting: TRUE,
    ),
  ],
  output: ['type' => 'string'],
  // The field menu of a text prop lists a date with it. A timestamp always has
  // a time of day: it is stored at once. A date may be a date only, which the
  // suggestions do not tell apart from a date with a time: the panel opens
  // for the author to pick the format.
  fieldConversion: new FieldConversion(
    forProp: FieldConversion::PROP_TEXT,
    literals: ['format' => 'medium'],
    opensPanel: TRUE,
    appliesAtOnceFor: ['number'],
    weight: -50,
  ),
)]
final class FormatDateAdapter extends AdapterBase implements ContainerFactoryPluginInterface {

  use DateInputTrait;

  public const string PLUGIN_ID = 'format_date';

  public function __construct(
    array $configuration,
    string $plugin_id,
    mixed $plugin_definition,
    // TRICKY: not private readonly: PluginBase uses
    // DependencySerializationTrait, which supports neither.
    protected DateFormatterInterface $dateFormatter,
    protected EntityTypeManagerInterface $entityTypeManager,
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
    $format = $inputs['format'] ?? NULL;
    if (static::isEmptyValue($date) || static::isEmptyValue($format)) {
      return new EvaluationResult(NULL);
    }
    \assert(\is_string($format) && $format !== '');
    \assert(\is_string($date) || \is_int($date));

    $parsed = static::parseDateInput($date);
    if ($parsed === NULL) {
      // Unparseable input: adapt to nothing rather than failing the render.
      return new EvaluationResult(NULL);
    }
    [$timestamp, $is_date_only] = $parsed;
    $date_format = $this->entityTypeManager->getStorage('date_format')->load($format);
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
      $this->dateFormatter->format($timestamp, $format, '', $is_date_only ? 'UTC' : NULL),
      $cacheability,
    );
  }

  /**
   * {@inheritdoc}
   */
  public function calculateInputDependencies(array $static_input_values): array {
    $format = $static_input_values['format'] ?? NULL;
    if (!\is_string($format) || $format === '') {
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

}
