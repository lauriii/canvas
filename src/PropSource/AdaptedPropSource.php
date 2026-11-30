<?php

declare(strict_types=1);

namespace Drupal\canvas\PropSource;

use Drupal\canvas\Plugin\Adapter\AdapterInterface;
use Drupal\canvas\Plugin\AdapterManager;
use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Component\Plugin\Definition\PluginDefinitionInterface;
use Drupal\Component\Utility\NestedArray;
use Drupal\Core\Cache\CacheableMetadata;
use Drupal\Core\Entity\FieldableEntityInterface;
use Drupal\Core\Entity\TypedData\EntityDataDefinitionInterface;
use Drupal\Core\Field\FieldItemListInterface;
use Drupal\Core\Render\BubbleableMetadata;
use Drupal\Core\StringTranslation\TranslatableMarkup;

/**
 * Adapted prop sources allow combining multiple prop sources, and chaining.
 *
 * Computes a single evaluation result from:
 * - Multiple prop sources, of any kind (see the PropSource enum)
 * - Potentially even chained AdaptedPropSources
 *
 * This comes with incredible potential, but also with significant risks:
 * - UX could easily be overwhelmingly complex
 * - ensuring sufficient guardrails to guarantee validity is extremely difficult
 *
 * @see \Drupal\canvas\PropSource\PropSource
 *
 * @phpstan-import-type AdaptedPropSourceArray from PropSource
 * @internal
 */
final class AdaptedPropSource extends PropSourceBase implements LinkablePropSourceInterface {

  /**
   * @param \Drupal\canvas\Plugin\Adapter\AdapterInterface $adapter_instance
   * @param array<string, mixed> $adapter_inputs
   */
  public function __construct(
    private readonly AdapterInterface $adapter_instance,
    private readonly array $adapter_inputs,
  ) {}

  /**
   * {@inheritdoc}
   */
  public function getSourceType(): string {
    return parent::getSourceType() . self::SOURCE_TYPE_PREFIX_SEPARATOR . $this->adapter_instance->getPluginId();
  }

  /**
   * {@inheritdoc}
   *
   * @phpstan-return AdaptedPropSourceArray
   */
  public function toArray(): array {
    return [
      'sourceType' => $this->getSourceType(),
      'adapterInputs' => array_combine(
        \array_keys($this->adapter_inputs),
        \array_map(
          fn (PropSourceBase $source): array => $source->toArray(),
          \array_map(
            fn (string $input_name): PropSourceBase => $this->getInputPropSource($input_name),
            \array_keys($this->adapter_inputs)
          )
        ),
      ),
    ];
  }

  /**
   * @param AdaptedPropSourceArray $sdc_prop_source
   */
  // @phpstan-ignore-next-line method.childParameterType
  public static function parse(array $sdc_prop_source): static {
    $adapter_manager = \Drupal::service(AdapterManager::class);
    \assert($adapter_manager instanceof AdapterManager);
    $adapter_instance = $adapter_manager->createInstance(explode(self::SOURCE_TYPE_PREFIX_SEPARATOR, $sdc_prop_source['sourceType'])[1]);
    \assert($adapter_instance instanceof AdapterInterface);

    // `sourceType = adapter:*` requires adapterInputs to be specified.
    $missing = array_diff(['adapterInputs'], \array_keys($sdc_prop_source));
    if (!empty($missing)) {
      throw new \LogicException(\sprintf('Missing the keys %s.', implode(',', $missing)));
    }
    \assert(\array_key_exists('adapterInputs', $sdc_prop_source));

    return new AdaptedPropSource($adapter_instance, $sdc_prop_source['adapterInputs']);
  }

  /**
   * {@inheritdoc}
   */
  public function evaluate(?FieldableEntityInterface $host_entity, bool $is_required): EvaluationResult {
    // Fail with a clear error when a required input is not configured, rather
    // than letting the adapter read an uninitialized property.
    foreach (\array_keys($this->adapter_instance->getInputs()) as $input_name) {
      if ($this->adapter_instance->inputIsRequired($input_name) && !\array_key_exists($input_name, $this->adapter_inputs)) {
        throw new \LogicException(\sprintf('The `%s` adapter requires the `%s` input to be configured.', $this->adapter_instance->getPluginId(), $input_name));
      }
    }

    $inputs_cacheability = new CacheableMetadata();
    if ($host_entity !== NULL) {
      $inputs_cacheability->addCacheableDependency($host_entity);
    }
    $inputs_attachments = [];
    $adaptable = TRUE;
    $inputs_required_when_output_required = $this->adapter_instance->getRequiredInputsWhenOutputRequired();
    foreach ($this->adapter_inputs as $input_name => $input) {
      $value_object = $this->getInputPropSource($input_name);
      // `$is_required` describes the targeted prop, not each input: only an
      // input whose emptiness propagates to the output must be non-empty.
      // Inputs the adapter tolerates being empty (e.g. Fallback's `value`)
      // are exactly what the adapter exists to handle.
      // @see \Drupal\canvas\ShapeMatcher\PropSourceSuggester::buildAdapterSuggestions()
      $input_is_required = $is_required
        && ($this->adapter_instance->inputIsRequired($input_name) || \in_array($input_name, $inputs_required_when_output_required, TRUE))
        && !$this->adapter_instance->inputToleratesEmpty($input_name);
      $input = $value_object->evaluate($host_entity, $input_is_required);
      $inputs_cacheability->addCacheableDependency($input);
      $inputs_attachments = BubbleableMetadata::mergeAttachments($inputs_attachments, $input->attachments);
      try {
        $this->adapter_instance->addInput($input_name, $input->value);
      }
      catch (\TypeError $e) {
        if ($input->value !== NULL) {
          throw $e;
        }
        // The adapter cannot represent the absence of this input (e.g. an
        // empty optional field populating `unix_to_date`'s `int $unix`):
        // there is nothing to adapt.
        // @see \Drupal\canvas\PropSource\EntityFieldPropSource::evaluate()
        $adaptable = FALSE;
      }
    }

    return new EvaluationResult(
      $adaptable ? $this->adapter_instance->adapt() : NULL,
      $inputs_cacheability,
      $inputs_attachments,
    );
  }

  public function asChoice(): string {
    return $this->adapter_instance->getPluginId();
  }

  /**
   * {@inheritdoc}
   */
  public function label(EntityDataDefinitionInterface $host_entity_data_definition): TranslatableMarkup {
    $definition = $this->adapter_instance->getPluginDefinition();
    \assert(\is_array($definition));
    $adapter_label = $definition['label'];
    // Contextualize the adapter label with the first linkable input, e.g.
    // "Date conversion: Authored on". Inputs that are themselves adapted
    // recurse, describing a chain outermost-first.
    foreach (\array_keys($this->adapter_inputs) as $input_name) {
      $input_source = $this->getInputPropSource($input_name);
      if ($input_source instanceof LinkablePropSourceInterface) {
        return new TranslatableMarkup('@adapter: @input', [
          '@adapter' => $adapter_label,
          '@input' => $input_source->label($host_entity_data_definition),
        ]);
      }
    }
    return new TranslatableMarkup('@adapter', ['@adapter' => $adapter_label]);
  }

  public function getInputPropSource(string $input_name) : PropSourceBase {
    return PropSource::parse($this->adapter_inputs[$input_name]);
  }

  /**
   * @return list<string>
   */
  public function getInputNames(): array {
    return \array_keys($this->adapter_inputs);
  }

  /**
   * {@inheritdoc}
   */
  public function calculateDependencies(FieldableEntityInterface|FieldItemListInterface|null $host_entity = NULL): array {
    $dependencies = [];
    $plugin_definition = $this->adapter_instance->getPluginDefinition();
    $dependencies['module'][] = match (TRUE) {
      $plugin_definition instanceof PluginDefinitionInterface => $plugin_definition->getProvider(),
      \is_array($plugin_definition) => $plugin_definition['provider'],
      default => NULL,
    };
    $static_input_values = [];
    foreach ($this->adapter_inputs as $input_name => $input) {
      $input_source = $this->getInputPropSource($input_name);
      $dependencies = NestedArray::mergeDeep($dependencies, $input_source->calculateDependencies($host_entity));
      if ($input_source instanceof StaticPropSource) {
        $static_input_values[$input_name] = $input_source->getValue();
      }
    }
    // Some adapters reference config from a literal input value (e.g. a date
    // format ID) rather than from a prop source, so the input prop sources
    // alone cannot report it.
    return NestedArray::mergeDeep($dependencies, $this->adapter_instance->calculateInputDependencies($static_input_values));
  }

}
