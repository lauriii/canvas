<?php

declare(strict_types=1);

namespace Drupal\canvas\PropSource;

use Drupal\canvas\Exception\AdapterInputException;
use Drupal\canvas\Plugin\Adapter\AdapterCondition;
use Drupal\canvas\Plugin\Adapter\AdapterInput;
use Drupal\canvas\Plugin\Adapter\AdapterInterface;
use Drupal\canvas\Plugin\Adapter\DeferredInput;
use Drupal\canvas\Plugin\AdapterManager;
use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Component\Plugin\Definition\PluginDefinitionInterface;
use Drupal\Component\Plugin\Exception\PluginException;
use Drupal\Component\Serialization\Json;
use Drupal\Component\Utility\NestedArray;
use Drupal\Component\Utility\Unicode;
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
    foreach ($adapter_instance->getInputs() as $input_name => $declaration) {
      if ($declaration->required && !\array_key_exists($input_name, $adapter_inputs)) {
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
   *   The exception, e.g. thrown by ::processInput() or ::adapt().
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
   */
  public function evaluate(?FieldableEntityInterface $host_entity, bool $is_required): EvaluationResult {
    // Fail with a clear error when a required input is not configured, rather
    // than letting the adapter read an uninitialized property.
    $declarations = $this->adapter_instance->getInputs();
    foreach ($declarations as $input_name => $declaration) {
      if ($declaration->required && !\array_key_exists($input_name, $this->adapter_inputs)) {
        throw new AdapterInputException(\sprintf('The `%s` adapter requires the `%s` input to be configured.', $this->adapter_instance->getPluginId(), $input_name), $this->adapter_instance->getPluginId(), $input_name);
      }
    }

    $inputs_cacheability = new CacheableMetadata();
    if ($host_entity !== NULL) {
      $inputs_cacheability->addCacheableDependency($host_entity);
    }
    $inputs_attachments = [];
    // The value of every declared input: NULL for one that is not configured.
    $input_values = \array_fill_keys(\array_keys($declarations), NULL);
    $has_non_literal_input = FALSE;
    $has_non_literal_value = FALSE;
    foreach (\array_keys($this->adapter_inputs) as $input_name) {
      // A branch input is evaluated only when the adapter outputs it: the
      // adapter does not read its value, and gets a placeholder for it. A
      // branch that is not selected can therefore not fail the prop, and its
      // cacheability (e.g. the max-age of a relative date) does not apply.
      if ($declarations[$input_name]->branch) {
        $input_values[$input_name] = new DeferredInput($input_name);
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
      $input_value = $input->value === [] && $declarations[$input_name]->schema !== [] ? NULL : $input->value;
      if (!$value_object instanceof StaticPropSource) {
        $has_non_literal_input = TRUE;
        $has_non_literal_value = $has_non_literal_value || !\in_array($input_value, [NULL, '', []], TRUE);
      }
      try {
        $input_values[$input_name] = $this->adapter_instance->processInput($input_name, $input_value);
      }
      catch (\LogicException $e) {
        throw $this->adapterException($e, $input_name);
      }
    }

    // Literals that only decorate the other inputs have nothing to decorate.
    // @see \Drupal\canvas\Plugin\Adapter\Adapter::$literalsOnlyDecorate
    $adaptable = !($has_non_literal_input && !$has_non_literal_value && $this->adapter_instance->literalsOnlyDecorate());

    try {
      $adapted = $adaptable ? $this->adapter_instance->adapt($input_values) : new EvaluationResult(NULL);
    }
    catch (\LogicException $e) {
      throw $this->adapterException($e);
    }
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

    return new EvaluationResult(
      $adapted,
      $inputs_cacheability,
      $inputs_attachments,
    );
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
    $declaration = $this->adapter_instance->getInputs()[$input_name];
    return $is_required
      && ($declaration->required || $declaration->requiredWhenOutputRequired)
      && !$declaration->toleratesEmpty;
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
    $declarations = $this->adapter_instance->getInputs();
    foreach (\array_keys($this->adapter_inputs) as $input_name) {
      if (!$declarations[$input_name]->mirrorsOutput) {
        continue;
      }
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
   * @return list<array{path: list<string>, literal: \Drupal\canvas\PropSource\StaticPropSource, input_label: \Drupal\Core\StringTranslation\TranslatableMarkup, owner: self, plural_forms: bool}>
   *   In the order of the inputs, depth first:
   *   - path: the keys of the literal's static prop source in ::toArray(),
   *     e.g. `['adapterInputs', 'then']`
   *   - literal: the static prop source
   *   - input_label: the label of its input
   *   - owner: the adapted prop source whose input it populates
   *   - plural_forms: whether it holds a text in each plural form of its
   *     language (see AdapterInput::$pluralForms)
   *
   * @see \Drupal\canvas\Plugin\Adapter\AdapterInterface::getTranslatableInputs()
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentInstanceInputsConfigSchemaGenerator::describeAdaptedPropSource()
   */
  public function getTranslatableLiterals(): array {
    $static_input_values = $this->getStaticInputValues();
    $translatable_inputs = $this->adapter_instance->getTranslatableInputs($static_input_values);
    $declarations = $this->adapter_instance->getInputs();
    $literals = [];
    foreach (\array_keys($this->adapter_inputs) as $input_name) {
      $input_source = $this->getInputPropSource($input_name);
      $is_shown = $declarations[$input_name]->translatable || $declarations[$input_name]->mirrorsOutput;
      if ($input_source instanceof self && $is_shown) {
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
          'plural_forms' => $declarations[$input_name]->pluralForms,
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
   *   transforms, not its literals, nor its branches: a branch is output as
   *   it is, not read, so another field or no field there does not change
   *   what the other literals mean.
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
      $owner_declarations = $owner->adapter_instance->getInputs();
      $reads = $owner->toArray();
      $reads['adapterInputs'] = \array_filter(
        $reads['adapterInputs'],
        static fn (string $input_name): bool => !$owner_declarations[$input_name]->branch,
        ARRAY_FILTER_USE_KEY,
      );
      $contexts[\implode('.', $path)] = Json::encode([
        'steps' => $steps,
        'reads' => self::withoutLiterals($reads),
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
    $adapter_label = $this->getAdapterLabel();
    // Contextualize the adapter label with the first linkable input, e.g.
    // "Date conversion: Authored on". Inputs that are themselves adapted
    // recurse, describing a chain outermost-first.
    $input_name = $this->getLinkedInputName();
    if ($input_name !== NULL) {
      $input_source = $this->getInputPropSource($input_name);
      \assert($input_source instanceof LinkablePropSourceInterface);
      return new TranslatableMarkup('@adapter: @input', [
        '@adapter' => $adapter_label,
        '@input' => $input_source->label($host_entity_data_definition),
      ]);
    }
    return new TranslatableMarkup('@adapter', ['@adapter' => $adapter_label]);
  }

  /**
   * Gets the input that names what this source reads: its linked input.
   *
   * It is the first input, in the order in which the adapter declares its
   * inputs, that is populated by a linkable prop source: a field, or a nested
   * transform. The order in which the inputs are stored does not count: two
   * writers can store them in another order.
   *
   * @return string|null
   *   The input name, or NULL when only literals populate the inputs.
   *
   * @see ::label()
   * @see ::describe()
   */
  private function getLinkedInputName(): ?string {
    foreach (\array_keys($this->adapter_instance->getInputs()) as $input_name) {
      if (\array_key_exists($input_name, $this->adapter_inputs) && $this->getInputPropSource($input_name) instanceof LinkablePropSourceInterface) {
        return $input_name;
      }
    }
    return NULL;
  }

  /**
   * Describes this source as the badge of a linked prop names it.
   *
   * The label (see ::label()) joins the same parts into one text, which a
   * client cannot split reliably: a translation can punctuate it otherwise,
   * and a field label can contain the separator. This describes each part.
   *
   * The linked input of each transform (see ::getLinkedInputName()) leads to
   * the next one, down to the field that the last one reads.
   *
   * @param \Drupal\Core\Entity\TypedData\EntityDataDefinitionInterface $host_entity_data_definition
   *   The host entity type and bundle, for the label of the field.
   *
   * @return array{transforms: non-empty-list<array{id: string, label: string, hint: string|null, path: list<string>}>, field: array{label: string, source: array<string, mixed>, path: list<string>}|null}
   *   - transforms: the transforms on the way to the field, the outermost one
   *     (this source) first. Each with the ID and the label of its adapter,
   *     a `hint` that says what it does better than that label (the operator
   *     of a condition without branches: "Is not set"), or NULL, and its
   *     `path`: the input names that lead to it from this source.
   *   - field: what the last transform reads, with its label, its stored
   *     source and its path. NULL when no field populates it (a Compose text
   *     of literals only).
   *   Labels are in the current interface language.
   *
   * @see \Drupal\canvas\Element\LinkedProp
   * @see ui/src/components/form/components/drupal/adapters/model/fieldMenu.ts
   */
  public function describe(EntityDataDefinitionInterface $host_entity_data_definition): array {
    $transforms = [];
    $path = [];
    $current = $this;
    while (TRUE) {
      $transforms[] = [
        'id' => $current->adapter_instance->getPluginId(),
        'label' => (string) $current->getAdapterLabel(),
        'hint' => $current->getOperatorHint(),
        'path' => $path,
      ];
      $input_name = $current->getLinkedInputName();
      if ($input_name === NULL) {
        return ['transforms' => $transforms, 'field' => NULL];
      }
      $path[] = $input_name;
      $input_source = $current->getInputPropSource($input_name);
      if (!$input_source instanceof self) {
        \assert($input_source instanceof LinkablePropSourceInterface);
        return [
          'transforms' => $transforms,
          'field' => [
            'label' => (string) $input_source->label($host_entity_data_definition),
            'source' => $input_source->toArray(),
            'path' => $path,
          ],
        ];
      }
      $current = $input_source;
    }
  }

  /**
   * Gets the label of the operator that this source stores, if it tells more.
   *
   * Only for a condition without branches (Is set / not set): it outputs
   * whether its operator holds, which the operator says better than the
   * label of the adapter ("Is not set"). An operator holds when each of its
   * settings is stored, or is the declared default of its input.
   *
   * @return string|null
   *   The label of the operator, with a capital, or NULL.
   */
  private function getOperatorHint(): ?string {
    $definition = $this->adapter_instance->getPluginDefinition();
    \assert(\is_array($definition));
    $condition = $definition['condition'] ?? NULL;
    $declarations = $this->adapter_instance->getInputs();
    if (!$condition instanceof AdapterCondition || \array_filter($declarations, static fn (AdapterInput $input): bool => $input->mirrorsOutput) !== []) {
      return NULL;
    }
    $static_input_values = $this->getStaticInputValues();
    foreach ($condition->operators as $operator) {
      foreach ($operator->settings as $input_name => $value) {
        $stored = $static_input_values[$input_name] ?? $declarations[$input_name]->default;
        // A stored boolean can be its text.
        if (($declarations[$input_name]->schema['type'] ?? NULL) === 'boolean') {
          $stored = $stored === TRUE || $stored === '1' || $stored === 1;
        }
        if ($stored !== $value) {
          continue 2;
        }
      }
      return Unicode::ucfirst((string) $operator->label);
    }
    return NULL;
  }

  /**
   * Gets the inputs that can hold the previous step of a chain.
   *
   * This is the first part of the chain link rule: a stored transform is a
   * tree, and the editor shows it as a list of steps. Only these inputs can
   * hold the previous step, in this order:
   * - for an adapter with the `pattern` editor (Compose text): its text
   *   inputs, in the order of their numbers;
   * - else the primary input (the first required input, or the first input
   *   when none is required), then the inputs that mirror the output in the
   *   order in which the adapter declares them (`then` before `else`). The
   *   cases and outputs of the `pairs` editor (Mapping) are not among them:
   *   its rows hold literals.
   *
   * @return list<string>
   *
   * @see ::getChainLinkInputName()
   * @see docs/prop-adapters.md
   * @see ui/src/components/form/components/drupal/adapters/model/chain.ts
   */
  public function getChainInputNames(): array {
    $definition = $this->adapter_instance->getPluginDefinition();
    \assert(\is_array($definition));
    $editor = $definition['editor'] ?? NULL;
    $declarations = $this->adapter_instance->getInputs();
    if ($editor === 'pattern') {
      $numbers = [];
      foreach (\array_keys($declarations) as $input_name) {
        if (\preg_match('/^text_(\d+)$/', $input_name, $matches)) {
          $numbers[] = (int) $matches[1];
        }
      }
      \sort($numbers);
      return \array_map(static fn (int $number): string => "text_$number", $numbers);
    }
    $required = \array_keys(\array_filter($declarations, static fn (AdapterInput $input): bool => $input->required));
    $primary = $required[0] ?? \array_key_first($declarations);
    $names = $primary === NULL ? [] : [$primary];
    foreach ($declarations as $input_name => $input) {
      if ($input->mirrorsOutput && $input_name !== $primary && !($editor === 'pairs' && \preg_match('/^(?:case|output)_\d+$/', $input_name))) {
        $names[] = $input_name;
      }
    }
    return $names;
  }

  /**
   * Gets the input that holds the previous step of a chain.
   *
   * This is the chain link rule: the previous step is the nested transform
   * in the first of the inputs that can hold it (see ::getChainInputNames())
   * that holds one. Nothing else counts: not the order in which the inputs
   * are stored, and not the kind of the nested transform. Every other nested
   * transform belongs to this step.
   *
   * A writer of a stored source that the editor is to show as the steps it
   * was built with keeps to it: it puts the previous step there, and no
   * other transform into an input that the rule reads before that one.
   *
   * @return string|null
   *   The input name, or NULL when none of those inputs holds a transform:
   *   this source is the first step of its chain.
   *
   * @see tests/fixtures/prop-adapters/chain-link.json
   */
  public function getChainLinkInputName(): ?string {
    foreach ($this->getChainInputNames() as $input_name) {
      if (\array_key_exists($input_name, $this->adapter_inputs) && $this->getInputPropSource($input_name) instanceof self) {
        return $input_name;
      }
    }
    return NULL;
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
   * Gets this source without what depends on a removed dependency.
   *
   * Called when something that this source depends on is removed: a field is
   * deleted, a module uninstalled, a date format deleted. Only the inputs
   * that depend on it go, at any depth, by these rules:
   * - a nested transform keeps what does not depend on it, by these same
   *   rules, or goes as a whole;
   * - an input that goes, because it or its literal depends on it (see
   *   AdapterInterface::calculateInputDependencies()), or its transform
   *   went:
   *   - is removed when it is optional (e.g. the `else` of a condition
   *     whose output is optional): that branch outputs nothing;
   *   - is a branch that the transform cannot do without (e.g. `then`, or
   *     `else` when the output is required): it outputs $output_literal,
   *     the default value of the targeted prop, when it has the shape of
   *     the prop;
   *   - else the adapter decides, with
   *     AdapterInterface::onInputDependencyRemoval(): by default, the
   *     transform goes as a whole when the input is required (e.g. the
   *     primary input).
   * - the transform goes as a whole when the module that provides its
   *   adapter is uninstalled, when what is left is not valid (e.g. a
   *   Compose text pattern that references the removed pill), or when what
   *   is left are only literals that decorate inputs that went (see
   *   AdapterInterface::literalsOnlyDecorate()): they would be output for
   *   every host entity.
   *
   * @param array<string, list<string>> $dependencies
   *   The removed dependencies, keyed by type (`config`, `module` …): the
   *   names, as ::calculateDependencies() returns them.
   * @param bool $output_required
   *   Whether the output must have a value.
   * @param \Drupal\canvas\PropSource\StaticPropSource|null $output_literal
   *   The literal that a branch outputs in place of a source that goes and
   *   that the transform cannot do without: the default value of the
   *   targeted prop. NULL when there is none.
   *
   * @return self|null
   *   This source when nothing in it depends on the removed dependencies, a
   *   new source without what does, or NULL when it goes as a whole.
   *
   * @see \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItem::updatePropSourcesOnDependencyRemoval()
   */
  public function onDependencyRemoval(array $dependencies, bool $output_required, ?StaticPropSource $output_literal = NULL): ?self {
    $plugin_definition = $this->adapter_instance->getPluginDefinition();
    $provider = match (TRUE) {
      $plugin_definition instanceof PluginDefinitionInterface => $plugin_definition->getProvider(),
      \is_array($plugin_definition) => $plugin_definition['provider'] ?? NULL,
      default => NULL,
    };
    if (\in_array($provider, $dependencies['module'] ?? [], TRUE)) {
      return NULL;
    }

    $declarations = $this->adapter_instance->getInputs();
    $adapter_inputs = $this->adapter_inputs;
    $changed = FALSE;
    // The inputs that cannot stay as they are.
    $gone = [];
    foreach (\array_keys($this->adapter_inputs) as $input_name) {
      $input_source = $this->getInputPropSource($input_name);
      if ($input_source instanceof self) {
        $kept = $input_source->onDependencyRemoval(
          $dependencies,
          $this->inputMustHaveValue($input_name, $output_required),
          // An input that mirrors the output has the shape of the prop.
          $declarations[$input_name]->mirrorsOutput ? $output_literal : NULL,
        );
        if ($kept === NULL) {
          $gone[] = $input_name;
        }
        elseif ($kept !== $input_source) {
          $adapter_inputs[$input_name] = $kept->toArray();
          $changed = TRUE;
        }
      }
      elseif (self::dependsOnAny($input_source->calculateDependencies(), $dependencies)) {
        $gone[] = $input_name;
      }
    }

    // A literal can name what is removed (e.g. a date format): the inputs
    // without which the adapter no longer depends on it go.
    $static_input_values = \array_diff_key($this->getStaticInputValues(), \array_flip($gone));
    if (self::dependsOnAny($this->adapter_instance->calculateInputDependencies($static_input_values), $dependencies)) {
      foreach (\array_keys($static_input_values) as $input_name) {
        $without = \array_diff_key($static_input_values, [$input_name => TRUE]);
        if (!self::dependsOnAny($this->adapter_instance->calculateInputDependencies($without), $dependencies)) {
          $gone[] = $input_name;
        }
      }
      $without_gone = \array_diff_key($static_input_values, \array_flip($gone));
      if (self::dependsOnAny($this->adapter_instance->calculateInputDependencies($without_gone), $dependencies)) {
        return NULL;
      }
    }

    if ($gone === [] && !$changed) {
      return $this;
    }

    // A branch that the transform cannot do without outputs the default
    // value of the prop instead.
    $to_remove = [];
    foreach ($gone as $input_name) {
      $declaration = $declarations[$input_name];
      $is_needed = $declaration->required || ($output_required && $declaration->requiredWhenOutputRequired);
      if ($is_needed && $declaration->branch && $output_literal !== NULL) {
        $adapter_inputs[$input_name] = $output_literal->toArray();
      }
      else {
        $to_remove[] = $input_name;
      }
    }
    if ($to_remove !== []) {
      $removed = $this->adapter_instance->onInputDependencyRemoval($to_remove, \array_keys($this->adapter_inputs), $output_required);
      if ($removed === NULL) {
        return NULL;
      }
      \assert(\array_diff($to_remove, $removed) === []);
      $adapter_inputs = \array_diff_key($adapter_inputs, \array_flip($removed));
    }
    try {
      $kept = self::parse(['sourceType' => $this->getSourceType(), 'adapterInputs' => $adapter_inputs]);
    }
    catch (\LogicException) {
      return NULL;
    }
    // Literals that only decorate the other inputs output nothing without
    // them, unless no input is left that they decorate: then they would be
    // output unconditionally (e.g. "Sponsored by" without the sponsor).
    // @see ::evaluate()
    if ($this->adapter_instance->literalsOnlyDecorate() && $this->hasNonLiteralInput() && !$kept->hasNonLiteralInput()) {
      return NULL;
    }
    return $kept;
  }

  /**
   * Whether an input that is read, not a branch, holds a non-literal source.
   *
   * @see ::evaluate()
   */
  private function hasNonLiteralInput(): bool {
    $declarations = $this->adapter_instance->getInputs();
    foreach (\array_keys($this->adapter_inputs) as $input_name) {
      if (!$declarations[$input_name]->branch && !$this->getInputPropSource($input_name) instanceof StaticPropSource) {
        return TRUE;
      }
    }
    return FALSE;
  }

  /**
   * Whether dependencies include any of the given ones.
   *
   * @param array<string, array<string>> $dependencies
   *   Dependencies, keyed by type.
   * @param array<string, array<string>> $any
   *   The dependencies to look for, keyed by type.
   */
  private static function dependsOnAny(array $dependencies, array $any): bool {
    foreach ($any as $type => $names) {
      if (\array_intersect($names, $dependencies[$type] ?? []) !== []) {
        return TRUE;
      }
    }
    return FALSE;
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
