<?php

declare(strict_types=1);

namespace Drupal\canvas\PropSource;

use Drupal\canvas\EventSubscriber\CanvasOutputExpirySubscriber;
use Drupal\canvas\Exception\AdapterInputException;
use Drupal\canvas\Plugin\Adapter\AdapterInterface;
use Drupal\canvas\Plugin\Adapter\DeferredInput;
use Drupal\canvas\Plugin\AdapterManager;
use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Component\Plugin\Definition\PluginDefinitionInterface;
use Drupal\Component\Plugin\Exception\PluginException;
use Drupal\Component\Serialization\Json;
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
   * The parsed inputs, keyed by input name.
   *
   * @var array<string, \Drupal\canvas\PropSource\PropSourceBase>
   *
   * @see ::getInputPropSource()
   */
  private array $inputPropSources = [];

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
   * Parses and validates the structure of an adapted prop source.
   *
   * The adapter must exist, every input name must be one the adapter declares,
   * every required input must be present, and every input must itself be a
   * parsable prop source. Inputs are parsed here, recursively, rather than on
   * first use: a malformed (nested) input is detected when the tree is
   * validated, not when it is rendered. The adapter then validates how its
   * inputs are configured.
   *
   * @param AdaptedPropSourceArray $sdc_prop_source
   *
   * @throws \LogicException
   *   When the structure is invalid. Once the adapter is known, this is an
   *   \Drupal\canvas\Exception\AdapterInputException with the path to
   *   the failing transform.
   *
   * @see \Drupal\canvas\Plugin\Adapter\AdapterInterface::validateConfiguredInputs()
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase::validateComponentInput()
   */
  // @phpstan-ignore-next-line method.childParameterType
  public static function parse(array $sdc_prop_source): static {
    // `sourceType = adapter:*` requires adapterInputs to be specified.
    $missing = array_diff(['adapterInputs'], \array_keys($sdc_prop_source));
    if (!empty($missing)) {
      throw new \LogicException(\sprintf('Missing the keys %s.', implode(',', $missing)));
    }
    \assert(\array_key_exists('adapterInputs', $sdc_prop_source));
    $adapter_inputs = $sdc_prop_source['adapterInputs'];
    if (!\is_array($adapter_inputs)) {
      throw new \LogicException('The adapter inputs must be a mapping of input names to prop sources.');
    }

    $adapter_id = explode(self::SOURCE_TYPE_PREFIX_SEPARATOR, $sdc_prop_source['sourceType'], 2)[1] ?? '';
    $adapter_manager = \Drupal::service(AdapterManager::class);
    \assert($adapter_manager instanceof AdapterManager);
    try {
      $adapter_instance = $adapter_manager->createInstance($adapter_id);
    }
    catch (PluginException $e) {
      throw new \LogicException(\sprintf('The `%s` adapter does not exist.', $adapter_id), previous: $e);
    }
    \assert($adapter_instance instanceof AdapterInterface);

    $declared_input_names = \array_keys($adapter_instance->getInputs());
    $unknown_input_names = array_diff(\array_keys($adapter_inputs), $declared_input_names);
    if (!empty($unknown_input_names)) {
      throw new AdapterInputException(\sprintf('The `%s` adapter does not have the input(s) `%s`.', $adapter_id, implode('`, `', $unknown_input_names)), $adapter_id, \count($unknown_input_names) === 1 ? (string) \reset($unknown_input_names) : NULL);
    }
    foreach ($declared_input_names as $input_name) {
      if ($adapter_instance->inputIsRequired($input_name) && !\array_key_exists($input_name, $adapter_inputs)) {
        throw new AdapterInputException(\sprintf('The `%s` adapter requires the `%s` input to be configured.', $adapter_id, $input_name), $adapter_id, $input_name);
      }
    }

    $source = new AdaptedPropSource($adapter_instance, $adapter_inputs);
    foreach ($adapter_inputs as $input_name => $input) {
      if (!\is_array($input) || !\is_string($input['sourceType'] ?? NULL)) {
        throw new AdapterInputException(\sprintf('The `%s` input of the `%s` adapter must be a prop source.', $input_name, $adapter_id), $adapter_id, $input_name);
      }
      try {
        $source->getInputPropSource($input_name);
      }
      catch (\LogicException $e) {
        throw $source->inputException($e, $input_name, 'The `%2$s` input of the `%1$s` adapter is not a valid prop source: %3$s');
      }
    }
    // Rules an adapter has for how its inputs are configured, e.g. a literal
    // that must be safe for every host entity.
    $static_input_values = [];
    $other_input_names = [];
    foreach (\array_keys($adapter_inputs) as $input_name) {
      $input_source = $source->getInputPropSource($input_name);
      if ($input_source instanceof StaticPropSource) {
        $static_input_values[$input_name] = $input_source->getValue();
      }
      else {
        $other_input_names[] = $input_name;
      }
    }
    try {
      $adapter_instance->validateConfiguredInputs($static_input_values, $other_input_names);
    }
    catch (\LogicException $e) {
      throw $source->adapterException($e);
    }
    return $source;
  }

  /**
   * Gets the error of a transform for an exception that an input threw.
   *
   * @param \LogicException $e
   *   The exception thrown while parsing or evaluating the prop source of
   *   the input.
   * @param string $input_name
   *   The input.
   * @param string $message_format
   *   The message of an exception that is not the error of a transform:
   *   `%1$s` is the adapter ID, `%2$s` the input name and `%3$s` the message
   *   of the exception.
   *
   * @return \Drupal\canvas\Exception\AdapterInputException
   *   The error of the transform in the input, with this transform and the
   *   input prefixed to its path, or else an error of this adapter for the
   *   input.
   */
  private function inputException(\LogicException $e, string $input_name, string $message_format = '%3$s'): AdapterInputException {
    $adapter_id = $this->adapter_instance->getPluginId();
    return $e instanceof AdapterInputException
      ? $e->prefixPath($adapter_id, $input_name)
      : new AdapterInputException(\sprintf($message_format, $adapter_id, $input_name, $e->getMessage()), $adapter_id, $input_name, $e);
  }

  /**
   * Gets the error of this transform for an exception that its adapter threw.
   *
   * @param \LogicException $e
   *   The exception, e.g. thrown by ::addInput() or ::adapt().
   * @param string|null $input_name
   *   The input it was thrown for, if any.
   *
   * @return \Drupal\canvas\Exception\AdapterInputException
   *   The exception if it is the error of a transform, else an error of this
   *   adapter for the input, or for the adapter as a whole.
   */
  private function adapterException(\LogicException $e, ?string $input_name = NULL): AdapterInputException {
    return $e instanceof AdapterInputException
      ? $e
      : new AdapterInputException($e->getMessage(), $this->adapter_instance->getPluginId(), $input_name, $e);
  }

  /**
   * {@inheritdoc}
   *
   * @throws \Drupal\canvas\Exception\AdapterInputException
   *   When a transform of the tree cannot use one of its inputs: its path
   *   says which transform it is. Other exceptions (e.g. access denied to a
   *   field) pass through as they are.
   * @throws \OutOfRangeException
   *   When an input of a transform of the tree must have a value and its prop
   *   source has none. It passes through as it is, without a path.
   *
   * @see \Drupal\canvas\PropExpressions\StructuredData\Evaluator::doEvaluate()
   * @see \Drupal\canvas\EventSubscriber\CanvasOutputExpirySubscriber
   */
  public function evaluate(?FieldableEntityInterface $host_entity, bool $is_required): EvaluationResult {
    // Fail with a clear error when a required input is not configured, rather
    // than letting the adapter read an uninitialized property.
    foreach (\array_keys($this->adapter_instance->getInputs()) as $input_name) {
      if ($this->adapter_instance->inputIsRequired($input_name) && !\array_key_exists($input_name, $this->adapter_inputs)) {
        throw new AdapterInputException(\sprintf('The `%s` adapter requires the `%s` input to be configured.', $this->adapter_instance->getPluginId(), $input_name), $this->adapter_instance->getPluginId(), $input_name);
      }
    }

    $inputs_cacheability = new CacheableMetadata();
    if ($host_entity !== NULL) {
      $inputs_cacheability->addCacheableDependency($host_entity);
    }
    $inputs_attachments = [];
    $adaptable = TRUE;
    $has_non_literal_input = FALSE;
    $has_non_literal_value = FALSE;
    $branch_inputs = $this->adapter_instance->getBranchInputs();
    foreach (\array_keys($this->adapter_inputs) as $input_name) {
      // A branch input is evaluated only when the adapter outputs it: the
      // adapter does not read its value, and gets a placeholder for it. A
      // branch that is not selected can therefore not fail the prop, and its
      // cacheability (e.g. the max-age of a relative date) does not apply.
      if (\in_array($input_name, $branch_inputs, TRUE)) {
        $this->adapter_instance->addInput($input_name, new DeferredInput($input_name));
        continue;
      }
      try {
        $value_object = $this->getInputPropSource($input_name);
        $input = $value_object->evaluate($host_entity, $this->inputMustHaveValue($input_name, $is_required));
      }
      catch (\OutOfRangeException $e) {
        // A required value without data: not an error of this transform.
        // Callers catch exactly this type, e.g. to leave a required prop to
        // validation.
        // @see \Drupal\canvas\PropExpressions\StructuredData\Evaluator::doEvaluate()
        // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase::clientModelToInput()
        throw $e;
      }
      catch (\LogicException $e) {
        throw $this->inputException($e, $input_name);
      }
      $inputs_cacheability->addCacheableDependency($input);
      $inputs_attachments = BubbleableMetadata::mergeAttachments($inputs_attachments, $input->attachments);
      // An empty object-shaped field (e.g. an image field without an image)
      // evaluates to an empty array. For an input with a declared shape that
      // is the absence of a value, not a value of that shape.
      $input_value = $input->value === [] && $this->adapter_instance->getInputs()[$input_name] !== [] ? NULL : $input->value;
      if (!$value_object instanceof StaticPropSource) {
        $has_non_literal_input = TRUE;
        $has_non_literal_value = $has_non_literal_value || !\in_array($input_value, [NULL, '', []], TRUE);
      }
      try {
        $this->adapter_instance->addInput($input_name, $input_value);
      }
      catch (\TypeError $e) {
        if ($input_value !== NULL) {
          throw $e;
        }
        // The adapter cannot represent the absence of this input (e.g. an
        // empty optional field populating `unix_to_date`'s `int $unix`):
        // there is nothing to adapt.
        // @see \Drupal\canvas\PropSource\EntityFieldPropSource::evaluate()
        $adaptable = FALSE;
      }
      catch (\LogicException $e) {
        throw $this->adapterException($e, $input_name);
      }
    }

    // Literals that only decorate the other inputs have nothing to decorate.
    // @see \Drupal\canvas\Plugin\Adapter\Adapter::__construct()
    if ($has_non_literal_input && !$has_non_literal_value && $this->adapter_instance->literalsOnlyDecorate()) {
      $adaptable = FALSE;
    }

    try {
      $adapted = $adaptable ? $this->adapter_instance->adapt() : new EvaluationResult(NULL);
    }
    catch (\LogicException $e) {
      throw $this->adapterException($e);
    }
    // The max-age that the adapter returned itself, e.g. until a date
    // condition changes. Only this one expires the page that shows the
    // result: a max-age of an input or of the component is left to core.
    $own_max_age = $adapted->getCacheMaxAge();
    // The adapter outputs one of its branches: evaluate that one. What the
    // adapter adds itself (e.g. the max-age until a date condition changes)
    // still applies.
    if ($adapted->value instanceof DeferredInput) {
      $branch_input_name = $adapted->value->inputName;
      try {
        $branch = $this->getInputPropSource($branch_input_name)->evaluate($host_entity, $this->inputMustHaveValue($branch_input_name, $is_required));
      }
      catch (\OutOfRangeException $e) {
        // As for the other inputs: a required value without data.
        throw $e;
      }
      catch (\LogicException $e) {
        throw $this->inputException($e, $branch_input_name);
      }
      $adapted = new EvaluationResult($branch, $adapted, $adapted->attachments);
    }

    $result = new EvaluationResult(
      $adapted,
      $inputs_cacheability,
      $inputs_attachments,
    );
    // Record when the result goes stale as an absolute time, so that the page
    // that shows it can expire then, also when the render cache or the Dynamic
    // Page Cache repeats the result later. A max-age of 0 is left to core, as
    // anywhere else: the Internal Page Cache cannot store a page for less than
    // a second, and Canvas does not stop it from storing a page.
    // @todo Remove when https://www.drupal.org/node/2352009 is fixed.
    $attachments = CanvasOutputExpirySubscriber::addExpiry(
      $result->attachments,
      $own_max_age > 0 ? \Drupal::time()->getRequestTime() + $own_max_age : NULL,
    );
    return $attachments === $result->attachments
      ? $result
      : new EvaluationResult($result->value, $result, $attachments);
  }

  /**
   * Whether an input must have a value when the targeted prop is required.
   *
   * `$is_required` describes the targeted prop, not each input: only an input
   * whose emptiness propagates to the output must be non-empty. Inputs the
   * adapter tolerates being empty (e.g. Fallback's `value`) are exactly what
   * the adapter exists to handle.
   *
   * @see \Drupal\canvas\ShapeMatcher\PropSourceSuggester::buildAdapterSuggestions()
   */
  private function inputMustHaveValue(string $input_name, bool $is_required): bool {
    return $is_required
      && ($this->adapter_instance->inputIsRequired($input_name) || \in_array($input_name, $this->adapter_instance->getRequiredInputsWhenOutputRequired(), TRUE))
      && !$this->adapter_instance->inputToleratesEmpty($input_name);
  }

  /**
   * Gets the literal inputs that this prop source can output unchanged.
   *
   * An adapter whose output mirrors some of its inputs (e.g. Fallback's
   * `default`, Equals' `then` and `else`) outputs the value of such an input
   * as-is. A literal there is a possible value of the targeted prop for some
   * host entity, even when the entity at hand evaluates to another input.
   *
   * @return \Drupal\canvas\PropSource\StaticPropSource[]
   */
  public function getLiteralOutputs(): array {
    $literal_outputs = [];
    foreach (\array_intersect($this->adapter_instance->getOutputMirroringInputs(), \array_keys($this->adapter_inputs)) as $input_name) {
      $input = $this->getInputPropSource($input_name);
      if ($input instanceof StaticPropSource) {
        $literal_outputs[] = $input;
      }
      elseif ($input instanceof self) {
        $literal_outputs = [...$literal_outputs, ...$input->getLiteralOutputs()];
      }
    }
    return $literal_outputs;
  }

  /**
   * Gets the literals of this source that visitors read, at any depth.
   *
   * A literal is translatable when the adapter declares its input
   * translatable and it holds something to translate. The literals of nested
   * adapted sources are included, with their path, when their output can
   * reach the output of this one: through an input that is declared
   * translatable or that mirrors the output (e.g. `then`, a Compose text
   * pill, the `value` of a Fallback). A nested source whose output is only
   * compared or tested (e.g. in the `value` of a Mapping or an Equals) is
   * not shown to visitors: a translation of its literals would no longer
   * match what it is compared with.
   *
   * @return list<array{path: list<string>, literal: \Drupal\canvas\PropSource\StaticPropSource, input_label: \Drupal\Core\StringTranslation\TranslatableMarkup, owner: self}>
   *   In the order of the inputs, depth first:
   *   - path: the keys of the literal's static prop source in ::toArray(),
   *     e.g. `['adapterInputs', 'then']`
   *   - literal: the static prop source
   *   - input_label: the label of its input
   *   - owner: the adapted prop source whose input it populates
   *
   * @see \Drupal\canvas\Plugin\Adapter\AdapterInterface::getTranslatableInputs()
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentInstanceInputsConfigSchemaGenerator::describeAdaptedPropSource()
   */
  public function getTranslatableLiterals(): array {
    $static_input_values = $this->getStaticInputValues();
    $translatable_inputs = $this->adapter_instance->getTranslatableInputs($static_input_values);
    $definition = $this->adapter_instance->getPluginDefinition();
    \assert(\is_array($definition));
    $shown_inputs = [
      ...($definition['translatableInputs'] ?? []),
      ...$this->adapter_instance->getOutputMirroringInputs(),
    ];
    $literals = [];
    foreach (\array_keys($this->adapter_inputs) as $input_name) {
      $input_source = $this->getInputPropSource($input_name);
      if ($input_source instanceof self && \in_array($input_name, $shown_inputs, TRUE)) {
        foreach ($input_source->getTranslatableLiterals() as $literal) {
          $literal['path'] = ['adapterInputs', $input_name, ...$literal['path']];
          $literals[] = $literal;
        }
      }
      elseif ($input_source instanceof StaticPropSource && \in_array($input_name, $translatable_inputs, TRUE)) {
        $literals[] = [
          'path' => ['adapterInputs', $input_name],
          'literal' => $input_source,
          'input_label' => $this->adapter_instance->getInputLabel($input_name, $static_input_values),
          'owner' => $this,
        ];
      }
    }
    return $literals;
  }

  /**
   * Gets what the translation of each translatable literal is made for.
   *
   * A translation is stored at the key of its literal, and a key can come to
   * hold another literal: a Mapping row number is reused after a row is
   * removed, and adding or removing the last step of a chain moves the other
   * steps. The context of a literal tells them apart. It is made of:
   * - each transform on the way to the literal, with the label of the input
   *   that leads to it (the label of a Mapping output names its case);
   * - what the transform that holds the literal reads: its fields and nested
   *   transforms, not its literals.
   * The values of literals are not part of it: a changed text or comparison
   * keeps the translation, as a changed static value of a prop keeps its own.
   *
   * @return array<string, string>
   *   The context of each literal of ::getTranslatableLiterals(), keyed by
   *   the dot-separated path of its static prop source, e.g.
   *   `adapterInputs.then`. Two literals have the same context when their
   *   strings are identical.
   */
  public function getTranslatableLiteralContexts(): array {
    $contexts = [];
    foreach ($this->getTranslatableLiterals() as ['path' => $path, 'owner' => $owner]) {
      $steps = [];
      $source = $this;
      foreach (\array_chunk($path, 2) as [, $input_name]) {
        $label = $source->adapter_instance->getInputLabel($input_name, $source->getStaticInputValues());
        $steps[] = [$source->getSourceType(), $input_name, $label->getUntranslatedString(), $label->getArguments()];
        $next = $source->getInputPropSource($input_name);
        if (!$next instanceof self) {
          break;
        }
        $source = $next;
      }
      $contexts[\implode('.', $path)] = Json::encode([
        'steps' => $steps,
        'reads' => self::withoutLiterals($owner->toArray()),
      ]);
    }
    return $contexts;
  }

  /**
   * Removes the static prop sources from a prop source, at any depth.
   *
   * @param array<string, mixed> $prop_source
   *   A prop source, as stored.
   *
   * @return array<string, mixed>|null
   *   The prop source without its literals, or NULL for a static one.
   */
  private static function withoutLiterals(array $prop_source): ?array {
    $source_type = (string) ($prop_source['sourceType'] ?? '');
    if (\str_starts_with($source_type, PropSource::Static->value . self::SOURCE_TYPE_PREFIX_SEPARATOR)) {
      return NULL;
    }
    if (!\is_array($prop_source['adapterInputs'] ?? NULL)) {
      return $prop_source;
    }
    $inputs = \array_map(
      static fn (mixed $input): ?array => \is_array($input) ? self::withoutLiterals($input) : NULL,
      $prop_source['adapterInputs'],
    );
    return [
      'sourceType' => $source_type,
      'adapterInputs' => \array_filter($inputs, static fn (?array $input): bool => $input !== NULL),
    ];
  }

  /**
   * Gets the stored values of the inputs populated by static prop sources.
   *
   * @return array<string, mixed>
   *   Keyed by input name.
   */
  private function getStaticInputValues(): array {
    $static_input_values = [];
    foreach (\array_keys($this->adapter_inputs) as $input_name) {
      $input_source = $this->getInputPropSource($input_name);
      if ($input_source instanceof StaticPropSource) {
        $static_input_values[$input_name] = $input_source->getValue();
      }
    }
    return $static_input_values;
  }

  /**
   * Gets the label of the adapter, without the fields it reads.
   *
   * @see ::label()
   */
  public function getAdapterLabel(): TranslatableMarkup {
    $definition = $this->adapter_instance->getPluginDefinition();
    \assert(\is_array($definition) && $definition['label'] instanceof TranslatableMarkup);
    return $definition['label'];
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
    return $this->inputPropSources[$input_name] ??= PropSource::parse($this->adapter_inputs[$input_name]);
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
