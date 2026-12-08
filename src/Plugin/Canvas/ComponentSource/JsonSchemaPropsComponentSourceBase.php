<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Canvas\ComponentSource;

use Drupal\canvas\ComponentSource\ComponentSourceBase;
use Drupal\canvas\ComponentSource\ComponentSourceWithSlotsInterface;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\ContentTemplate;
use Drupal\canvas\Entity\EmptyTargetEntityProviderInterface;
use Drupal\canvas\Entity\Pattern;
use Drupal\canvas\InvalidComponentInputsPropSourceException;
use Drupal\canvas\MissingHostEntityException;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItem;
use Drupal\canvas\Plugin\Validation\Constraint\ValidNoCodeComponentConstraint;
use Drupal\canvas\PropExpressions\Component\ComponentPropExpression;
use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\canvas\PropExpressions\StructuredData\FieldTypePropExpression;
use Drupal\canvas\PropExpressions\StructuredData\ObjectPropExpressionInterface;
use Drupal\canvas\PropExpressions\StructuredData\ReferencePropExpressionInterface;
use Drupal\canvas\PropExpressions\StructuredData\StructuredDataPropExpression;
use Drupal\canvas\PropShape\PropShape;
use Drupal\canvas\PropShape\PropShapeRepositoryInterface;
use Drupal\canvas\PropShape\StorablePropShape;
use Drupal\canvas\PropSource\ComponentPropSource;
use Drupal\canvas\PropSource\DefaultRelativeUrlPropSource;
use Drupal\canvas\PropSource\EntityFieldPropSource;
use Drupal\canvas\PropSource\LinkablePropSourceInterface;
use Drupal\canvas\PropSource\PropSource;
use Drupal\canvas\PropSource\PropSourceBase;
use Drupal\canvas\PropSource\StaticPropSource;
use Drupal\canvas\ShapeMatcher\EntityFieldPropSourceMatcher;
use Drupal\canvas\ShapeMatcher\PropSourceSuggester;
use Drupal\canvas\Utility\ColorResolver;
use Drupal\canvas\Utility\ComponentMetadataHelper;
use Drupal\canvas\Utility\TypedDataHelper;
use Drupal\Component\Assertion\Inspector;
use Drupal\Component\Plugin\DependentPluginInterface;
use Drupal\Component\Utility\NestedArray;
use Drupal\Component\Utility\Unicode;
use Drupal\Core\Cache\CacheableMetadata;
use Drupal\Core\Entity\EntityInterface;
use Drupal\Core\Entity\FieldableEntityInterface;
use Drupal\Core\Entity\Plugin\DataType\EntityAdapter;
use Drupal\Core\Field\WidgetPluginManager;
use Drupal\Core\Form\FormStateInterface;
use Drupal\Core\Http\Exception\CacheableAccessDeniedHttpException;
use Drupal\Core\Logger\LoggerChannelInterface;
use Drupal\Core\Plugin\Component as ComponentPlugin;
use Drupal\Core\Plugin\ContainerFactoryPluginInterface;
use Drupal\Core\Render\BubbleableMetadata;
use Drupal\Core\Render\Component\Exception\ComponentNotFoundException;
use Drupal\Core\Render\Component\Exception\InvalidComponentException;
use Drupal\Core\Render\Element;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Drupal\Core\Theme\Component\ComponentMetadata;
use Drupal\Core\Theme\Component\ComponentValidator;
use Symfony\Component\DependencyInjection\ContainerInterface;
use Symfony\Component\HttpKernel\Exception\NotAcceptableHttpException;
use Symfony\Component\Validator\ConstraintViolation;
use Symfony\Component\Validator\ConstraintViolationList;
use Symfony\Component\Validator\ConstraintViolationListInterface;

/**
 * Explicit input UX generated from SDC metadata, using field types and widgets.
 *
 * Canvas ComponentSource plugins that do not have their own (native) explicit
 * input UX only need to map their explicit information to SDC metadata and can
 * then get an automatically generated field widget explicit UX, whose values
 * are stored in conjured fields, by mapping schema to field types.
 *
 * @see \Drupal\Core\Theme\Component\ComponentMetadata
 * @see \Drupal\canvas\JsonSchemaInterpreter\JsonSchemaType::computeStorablePropShape()
 *
 * They can *also* be populated using structured data whose shape matches the
 * shape specified in the SDC metadata.
 *
 * @see \Drupal\canvas\ShapeMatcher\EntityFieldPropSourceMatcher
 *
 * Component Source plugins included in the Drupal Canvas module using it:
 * - "SDC"
 * - "code components"
 *
 * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\SingleDirectoryComponent
 * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent
 *
 * @phpstan-import-type PropSourceArray from \Drupal\canvas\PropSource\PropSourceBase
 * @phpstan-import-type OptimizedExplicitInput from \Drupal\canvas\Plugin\DataType\ComponentInputs
 * @phpstan-import-type OptimizedSingleComponentInputArray from \Drupal\canvas\Plugin\DataType\ComponentInputs
 *
 * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentDiscoveryBase
 *
 * @internal
 */
abstract class JsonSchemaPropsComponentSourceBase extends ComponentSourceBase implements ComponentSourceWithSlotsInterface, ContainerFactoryPluginInterface {

  public const EXPLICIT_INPUT_NAME = 'props';

  /**
   * @var array<string, \Drupal\canvas\PropSource\StaticPropSource>
   */
  protected array $defaultStaticPropSources = [];

  /**
   * @var array<string, \Drupal\canvas\PropSource\DefaultRelativeUrlPropSource>
   */
  protected array $defaultRelativeUrlPropSources = [];
  protected ?ComponentPlugin $componentPlugin = NULL;
  protected ?ComponentMetadata $metadata;

  public function __construct(
    array $configuration,
    string $plugin_id,
    array $plugin_definition,
    protected ComponentValidator $componentValidator,
    protected WidgetPluginManager $fieldWidgetPluginManager,
    protected PropSourceSuggester $propSourceSuggester,
    protected LoggerChannelInterface $logger,
    protected PropShapeRepositoryInterface $propShapeRepository,
    protected ColorResolver $colorResolver,
  ) {
    \assert(\array_key_exists('local_source_id', $configuration));
    parent::__construct($configuration, $plugin_id, $plugin_definition);
  }

  /**
   * {@inheritdoc}
   */
  public static function create(ContainerInterface $container, array $configuration, $plugin_id, $plugin_definition) {
    // @phpstan-ignore-next-line
    return new static(
      $configuration,
      $plugin_id,
      $plugin_definition,
      $container->get(ComponentValidator::class),
      $container->get('plugin.manager.field.widget'),
      $container->get(PropSourceSuggester::class),
      $container->get('logger.channel.canvas'),
      $container->get(PropShapeRepositoryInterface::class),
      $container->get(ColorResolver::class),
    );
  }

  /**
   * {@inheritdoc}
   */
  public function __sleep(): array {
    // The caches are built again after unserialization.
    return \array_diff(parent::__sleep(), ['defaultStaticPropSources', 'defaultRelativeUrlPropSources']);
  }

  /**
   * When validating explicit inputs, an SDC plugin instance is needed.
   *
   * This is imposed by the SDC validation infrastructure provided by Drupal
   * core.
   *
   * @see ::validateComponentInput()
   * @see \Drupal\Core\Theme\Component\ComponentValidator::validateProps()
   * @todo Deprecate and then remove this once ComponentValidator::validateProps() accepts a plugin ID + component metadata
   */
  abstract protected function getComponentPlugin(): ComponentPlugin;

  /**
   * The crucial metadata: describes the explicit inputs and slots.
   *
   * @return \Drupal\Core\Theme\Component\ComponentMetadata
   */
  public function getMetadata(): ComponentMetadata {
    if (!isset($this->metadata)) {
      $this->metadata = $this->getComponentPlugin()->metadata;
    }
    return $this->metadata;
  }

  /**
   * {@inheritdoc}
   */
  public function calculateDependencies(): array {
    \assert(\array_key_exists('prop_field_definitions', $this->configuration));
    \assert(\is_array($this->configuration['prop_field_definitions']));
    $dependencies = [];
    foreach ($this->configuration['prop_field_definitions'] as $prop_name => [
      'field_type' => $field_type,
      'field_widget' => $field_widget,
    ]) {
      $field_widget_definition = $this->fieldWidgetPluginManager->getDefinition($field_widget);
      $dependencies['module'][] = $field_widget_definition['provider'];
      $prop_source = $this->getDefaultStaticPropSource($prop_name, FALSE);
      $dependencies = NestedArray::mergeDeep($dependencies, \array_diff_key($prop_source->calculateDependencies(), \array_flip(['plugin'])));
    }

    ksort($dependencies);
    return \array_map(static function ($values) {
      $values = array_unique($values);
      sort($values);
      return $values;
    }, $dependencies);
  }

  /**
   * Build the default prop source for a prop.
   *
   * @param string $prop_name
   *   The prop name.
   * @param bool $validate_prop_name
   *   TRUE to validate the prop name against the current version of the SDC
   *   plugin. For past versions pass FALSE as a prop field definition may no
   *   longer exist.
   *
   * @return \Drupal\canvas\PropSource\StaticPropSource
   *   The prop source object.
   *
   * @internal
   */
  public function getDefaultStaticPropSource(string $prop_name, bool $validate_prop_name): StaticPropSource {
    if ($validate_prop_name && !\array_key_exists($prop_name, $this->getMetadata()->schema['properties'] ?? [])) {
      throw new \OutOfRangeException(\sprintf("'%s' is not a prop on the code powering the component '%s'.", $prop_name, $this->getComponentDescription()));
    }

    if (\array_key_exists($prop_name, $this->defaultStaticPropSources)) {
      return $this->defaultStaticPropSources[$prop_name];
    }

    \assert(isset($this->configuration['prop_field_definitions']));
    $propFieldDefinitions = $this->configuration['prop_field_definitions'];
    \assert(\is_array($propFieldDefinitions));
    if (!\array_key_exists($prop_name, $propFieldDefinitions)) {
      throw new \OutOfRangeException(\sprintf("'%s' is not a prop on this version of the Component '%s'.", $prop_name, $this->getComponentDescription()));
    }

    $propFieldDefinition = $propFieldDefinitions[$prop_name];
    $sdc_prop_source = [
      'sourceType' => 'static:field_item:' . $propFieldDefinition['field_type'],
      'value' => $propFieldDefinition['default_value'],
      'expression' => $propFieldDefinition['expression'],
    ];
    if (\array_key_exists('field_storage_settings', $propFieldDefinition)) {
      $sdc_prop_source['sourceTypeSettings']['storage'] = $propFieldDefinition['field_storage_settings'];
    }
    if (\array_key_exists('field_instance_settings', $propFieldDefinition)) {
      $sdc_prop_source['sourceTypeSettings']['instance'] = $propFieldDefinition['field_instance_settings'];
    }
    if (\array_key_exists('cardinality', $propFieldDefinition)) {
      $sdc_prop_source['sourceTypeSettings']['cardinality'] = $propFieldDefinition['cardinality'];
    }

    $static_prop_source = StaticPropSource::parse($sdc_prop_source);
    $this->defaultStaticPropSources[$prop_name] = $static_prop_source;
    return $static_prop_source;
  }

  private function getDefaultRelativeUrlPropSource(string $component_id, string $prop_name): DefaultRelativeUrlPropSource {
    if (\array_key_exists($prop_name, $this->defaultRelativeUrlPropSources)) {
      return $this->defaultRelativeUrlPropSources[$prop_name];
    }
    \assert(\array_key_exists(0, $this->getMetadata()->schema['properties'][$prop_name]['examples'] ?? []));
    $default_relative_url_prop_source = new DefaultRelativeUrlPropSource(
    // @phpstan-ignore-next-line offsetAccess.notFound
      value: $this->getMetadata()->schema['properties'][$prop_name]['examples'][0],
      // @phpstan-ignore-next-line offsetAccess.notFound
      jsonSchema: PropShape::normalize($this->getMetadata()->schema['properties'][$prop_name])->resolvedSchema,
      componentId: $component_id,
    );
    $this->defaultRelativeUrlPropSources[$prop_name] = $default_relative_url_prop_source;
    return $default_relative_url_prop_source;
  }

  public function getSlotDefinitions(): array {
    return $this->getMetadata()->slots;
  }

  /**
   * {@inheritdoc}
   *
   * @return array{'required': string[], 'shapes': array<string, array>}
   */
  public function getExplicitInputDefinitions(): array {
    // Use the referenced Component version to determine required props.
    $required = \array_keys(\array_filter($this->configuration['prop_field_definitions'], static fn (array $definition) => $definition['required'] ?? FALSE));
    $prop_shapes = self::getComponentInputsForMetadata($this->getSourceSpecificComponentId(), $this->getMetadata());

    return [
      'required' => $required,
      'shapes' => array_combine(
        \array_map(fn (string $cpe) => ComponentPropExpression::fromString($cpe)->propName, \array_keys($prop_shapes)),
        \array_map(fn (PropShape $shape) => $shape->schema, $prop_shapes),
      ),
    ];
  }

  /**
   * @param string $plugin_id
   * @param \Drupal\Core\Theme\Component\ComponentMetadata $metadata
   *
   * @return array<string, \Drupal\canvas\PropShape\PropShape>
   */
  public static function getComponentInputsForMetadata(string $plugin_id, ComponentMetadata $metadata): array {
    $prop_shapes = [];
    foreach (ComponentMetadataHelper::getNonAttributeComponentProperties($metadata) as $prop_name => $prop_schema) {
      $component_prop_expression = new ComponentPropExpression($plugin_id, $prop_name);
      $prop_shapes[(string) $component_prop_expression] = PropShape::standardize($prop_schema);
    }
    return $prop_shapes;
  }

  /**
   * Whether an explicit input ("prop") of this component version translates.
   *
   * Single source of truth for prop translatability, used both to generate the
   * config schema mapping for a component instance's inputs (see
   * JsonSchemaPropsComponentInstanceInputsConfigSchemaGenerator) and to extract
   * TMGMT translatables (see ComponentInputsTranslatablesExtractor), so the two
   * never disagree — a disagreement would make TMGMT offer an input the config
   * schema rejects on save, or vice versa.
   *
   * Derived exclusively from this component *version's* stored
   * `prop_field_definitions` — never from the live implementation's JSON
   * Schema, which cannot describe past versions:
   * - the prop's shape held translatable text when this version was created —
   *   derived from the retained `string_shape`, see
   *   \Drupal\canvas\PropShape\PropShape::getTranslatableStringShape();
   * - AND the prop is not populated by an entity reference — derived from the
   *   prop's field type prop `expression`. E.g. an image `src` stored as
   *   `['target_id' => 1]` is a reference: not author-entered text, there is
   *   nothing to translate, config translations may only hold translatable
   *   strings (see ADR 0010), and storing a (necessarily empty) translation
   *   breaks rendering. (A literal URL `src` is not a reference, so it remains
   *   translatable.)
   *
   * Component versions created before `string_shape` was retained never have
   * it: their props are treated as not translatable. Component instances
   * become translatable when they are updated to the active version, which
   * automatic component instance updating takes care of.
   * (See `type: canvas.json_schema_props`.)
   *
   * @internal
   */
  public function isExplicitInputTranslatable(string $prop_name): bool {
    $prop_field_definition = $this->configuration['prop_field_definitions'][$prop_name] ?? NULL;
    if (!\is_array($prop_field_definition) || !isset($prop_field_definition['derived_schema_metadata']['string_shape'])) {
      return FALSE;
    }
    try {
      $static_prop_source = $this->getDefaultStaticPropSource($prop_name, FALSE);
    }
    catch (\OutOfRangeException) {
      return FALSE;
    }
    return !$static_prop_source->expression instanceof ReferencePropExpressionInterface;
  }

  /**
   * {@inheritdoc}
   *
   * The per-prop `derived_schema_metadata` retained in
   * `prop_field_definitions` is version-specific *derived* metadata, not part
   * of a component version's identity: it is fully derived from data already
   * in the hash (the explicit-input `schema`). Strip it, so that recomputing
   * or backfilling it never changes existing component version ids.
   * (See `type: canvas.json_schema_props`.)
   *
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentDiscoveryBase::getPropsForComponentPlugin()
   */
  protected function settingsAffectingVersionHash(mixed $settings): mixed {
    if (\is_array($settings) && \is_array($settings['prop_field_definitions'] ?? NULL)) {
      foreach ($settings['prop_field_definitions'] as &$prop_field_definition) {
        if (\is_array($prop_field_definition)) {
          unset($prop_field_definition['derived_schema_metadata']);
        }
      }
      unset($prop_field_definition);
    }
    return $settings;
  }

  /**
   * @return array<string, string|\Drupal\Core\StringTranslation\TranslatableMarkup>
   *
   * @see \canvas_load_allowed_values_for_component_prop()
   * @todo Ensure that when Canvas adds translation support, that SDC
   *   `meta:enum`s are loaded from interface translation, and those for code
   *   components from config translation.
   */
  public function getOptionsForExplicitInputEnumProp(string $prop_name): array {
    $explicit_input_definitions = $this->getExplicitInputDefinitions();
    if (!\array_key_exists($prop_name, $explicit_input_definitions['shapes'])) {
      throw new \LogicException("`$prop_name` is not an explicit input prop on `{$this->getPluginId()}.{$this->getSourceSpecificComponentId()}`.");
    }

    // Retrieve the JSON schema for this explicit input prop.
    $schema = (new PropShape($explicit_input_definitions['shapes'][$prop_name]))->resolvedSchema;

    // For array types, enum is inside items; for non-array types,
    // enum is at root.
    $get_enum_schema = static function (array $search_schema): array {
      $is_array_type = ($search_schema['type'] ?? NULL) === 'array';
      if ($is_array_type) {
        \assert(\array_key_exists('items', $search_schema), 'Array type props must have an items schema.');
        return $search_schema['items'];
      }
      return $search_schema;
    };

    $enum_schema = $get_enum_schema($schema);

    if (!\array_key_exists('enum', $enum_schema)) {
      throw new \LogicException("`enum` is missing for schema of `$prop_name` explicit input prop of `{$this->getPluginId()}.{$this->getSourceSpecificComponentId()}`.");
    }
    // @todo Simplify in https://www.drupal.org/project/canvas/issues/3518247
    $raw_schema = $this->getMetadata()->schema['properties'][$prop_name] ?? [];
    $raw_enum_schema = $get_enum_schema($raw_schema);

    if (!\array_key_exists('meta:enum', $enum_schema)) {
      if (!\array_key_exists('meta:enum', $raw_enum_schema)) {
        throw new \LogicException("`meta:enum` is missing for schema of `$prop_name` explicit input prop of `{$this->getPluginId()}.{$this->getSourceSpecificComponentId()}`.");
      }
      else {
        $enum_schema['meta:enum'] = $raw_enum_schema['meta:enum'];
      }
    }

    return $enum_schema['meta:enum'];
  }

  /**
   * {@inheritdoc}
   */
  public function getResolvedExplicitInput(string $uuid, ComponentTreeItem $item, ?FieldableEntityInterface $host_entity = NULL): array {
    $hydrated_inputs = parent::getResolvedExplicitInput($uuid, $item, $host_entity);
    \assert(\array_key_exists(self::EXPLICIT_INPUT_NAME, $hydrated_inputs));
    return $hydrated_inputs[self::EXPLICIT_INPUT_NAME];
  }

  /**
   * {@inheritdoc}
   */

  /**
   * Resolves the fieldable host entity a component instance evaluates against.
   *
   * Prop sources can only evaluate structured data from fieldable entities, but
   * a component tree may be contained by a config entity. Prioritize the given
   * host entity; otherwise use the component instance's tree root entity if it
   * is fieldable; otherwise none (no DynamicPropSource can be evaluated). It is
   * up to the code using/rendering a config entity to provide a fieldable host
   * entity if EntityFieldPropSources are used, which currently is only the case
   * for ContentTemplate component trees.
   *
   * @param \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItem $item
   *   The component instance.
   * @param \Drupal\Core\Entity\FieldableEntityInterface|null $host_entity
   *   The host entity provided by the caller, if any.
   *
   * @return \Drupal\Core\Entity\FieldableEntityInterface|null
   *   The fieldable host entity, or NULL when neither the given host nor the
   *   tree root is a fieldable entity.
   *
   * @see \Drupal\canvas\PropSource\PropSourceBase::evaluate()
   */
  protected function getFieldableHostEntity(ComponentTreeItem $item, ?FieldableEntityInterface $host_entity): ?FieldableEntityInterface {
    $root = $item->getRoot();
    return match (TRUE) {
      $host_entity instanceof FieldableEntityInterface => $host_entity,
      $root instanceof EntityAdapter && $root->getEntity() instanceof FieldableEntityInterface => $root->getEntity(),
      default => NULL,
    };
  }

  public function getExplicitInput(string $uuid, ComponentTreeItem $item, ?FieldableEntityInterface $host_entity = NULL): array {
    if (!$this->requiresExplicitInput()) {
      return [
        'resolved' => [],
        'source' => [],
      ];
    }

    $fieldable_host_entity = $this->getFieldableHostEntity($item, $host_entity);

    $values = $item->getInputs() ?? [];

    // Populate missing multivalue properties as empty arrays
    if (isset($this->configuration['prop_field_definitions'])) {
      foreach ($this->configuration['prop_field_definitions'] as $prop_name => $definition) {
        // Skip if already present in inputs
        if (\array_key_exists($prop_name, $values)) {
          continue;
        }
        // Check if this is a multivalue field.
        $cardinality = $definition['cardinality'] ?? 1;
        if ($cardinality === -1 || $cardinality > 1) {
          // Represent the absence of values as an empty array.
          $values[$prop_name] = $this->getDefaultStaticPropSource($prop_name, FALSE)->toArray();
          $values[$prop_name]['value'] = [];
        }
      }
    }

    $resolved_values = [];
    foreach ($values as $prop => $input) {
      $values[$prop] = $this->uncollapse($input, $prop)->toArray();
      try {
        $prop_source = PropSource::parse($values[$prop]);
        $resolved_values[$prop] = $prop_source instanceof ComponentPropSource && !ComponentPropSource::isEvaluatingInstance()
          ? $this->evaluateComponentPropExample($prop_source, $item, $prop)
          : $prop_source->evaluate($fieldable_host_entity, is_required: FALSE);
      }
      catch (CacheableAccessDeniedHttpException $e) {
        $this->logger->warning('Access denied when evaluating prop source for prop %prop of component instance %uuid with input `%input`. Original error: %error', [
          '%prop' => $prop,
          '%input' => json_encode($input),
          '%uuid' => $uuid,
          '%error' => $e->getMessage(),
        ]);
        $resolved_values[$prop] = new EvaluationResult(NULL, $e);
      }
    }

    // @phpstan-ignore staticMethod.alreadyNarrowedType
    \assert(Inspector::assertAllObjects($resolved_values, EvaluationResult::class));
    return [
      'source' => $values,
      'resolved' => $resolved_values,
    ];
  }

  /**
   * Evaluates a linked prop while its synced pattern renders by itself.
   *
   * As in the pattern editor: the pattern previews with the examples of its
   * props. An input whose link is not valid, such as after the linked prop's
   * type changed, previews with its default value instead, as if unlinked,
   * because the prop's example would not be a valid value for it. Publishing
   * the pattern reports the link.
   *
   * @see \Drupal\canvas\PropSource\ComponentPropSource::evaluateExample()
   * @see \Drupal\canvas\Plugin\Validation\Constraint\ValidNoCodeComponentConstraintValidator
   */
  private function evaluateComponentPropExample(ComponentPropSource $prop_source, ComponentTreeItem $item, string $input_name): EvaluationResult {
    $root = $item->getRoot();
    $pattern = $root instanceof EntityAdapter ? $root->getEntity() : NULL;
    if (!$pattern instanceof Pattern || !$pattern->isSynced()) {
      return new EvaluationResult(NULL);
    }
    try {
      $prop_shape = Pattern::getNormalizedPropShapes($pattern->getProps())[$prop_source->prop] ?? NULL;
    }
    catch (InvalidComponentException) {
      $prop_shape = NULL;
    }
    $definitions = $this->getExplicitInputDefinitions();
    $input_shape = $definitions['shapes'][$input_name] ?? NULL;
    if ($prop_shape === NULL || $input_shape === NULL || !Pattern::canLinkInputToProp(
      $input_shape,
      \in_array($input_name, $definitions['required'], TRUE),
      $prop_shape,
      \in_array($prop_source->prop, $pattern->getRequired(), TRUE),
    )) {
      return $this->getDefaultStaticPropSource($input_name, FALSE)->evaluate(NULL, is_required: FALSE);
    }
    return $prop_source->evaluateExample($pattern->getProps(), $pattern);
  }

  /**
   * {@inheritdoc}
   */
  public function hydrateComponent(array $explicit_input, array $slot_definitions, array $active_required_explicit_inputs): array {
    $hydrated[self::EXPLICIT_INPUT_NAME] = $explicit_input['resolved'];
    \assert(Inspector::assertAllObjects($explicit_input['resolved'], EvaluationResult::class));

    // Omit optional props whose value evaluated to NULL. Otherwise, an SDC
    // validation error is triggered.
    // @see \Drupal\Core\Theme\Component\ComponentValidator::validateProps()
    $prop_field_definitions = $this->configuration['prop_field_definitions'];
    foreach ($hydrated[self::EXPLICIT_INPUT_NAME] as $prop => $resolved_value) {
      // The stored inputs SHOULD match the live schema, but mid-development or
      // due to a botched release, that is impossible to guarantee.
      // @see https://en.wikipedia.org/wiki/Robustness_principle
      if (!\array_key_exists($prop, $prop_field_definitions)) {
        continue;
      }
      $is_required = $prop_field_definitions[$prop]['required'];
      if (!$is_required && $resolved_value->value === NULL) {
        unset($hydrated[self::EXPLICIT_INPUT_NAME][$prop]);
        continue;
      }
      // Special case: optional `type: object`-shaped props if all key-value
      // pairs evaluated to NULL (which is only possible/allowed because the
      // entire object is optional).
      $prop_expression = StructuredDataPropExpression::fromString($prop_field_definitions[$prop]['expression']);
      if (!$is_required && $prop_expression instanceof ObjectPropExpressionInterface && empty(array_filter($resolved_value->value))) {
        unset($hydrated[self::EXPLICIT_INPUT_NAME][$prop]);
      }
    }
    // The live implementation may have new required props; automatically
    // populate those using their default values.
    // This might look like a responsibility that
    // ComponentInstanceUpdaterInterface::update(bc_breaks_only: TRUE) should
    // take care of… but there is no point of complicating that interface:
    // 1) this already provides everything we need,
    // 2) and we always render the live version of a component.
    // @see \Drupal\canvas\Entity\Component::ACTIVE_VERSION
    foreach (\array_diff_key($active_required_explicit_inputs, $hydrated[self::EXPLICIT_INPUT_NAME]) as $prop => $prop_source) {
      $hydrated[self::EXPLICIT_INPUT_NAME][$prop] = $this->evaluateActiveDefaultInput((string) $prop, $prop_source);
    }

    if (!empty($slot_definitions)) {
      // Use the first example defined in SDC metadata, if it exists. Otherwise,
      // fall back to `"#plain_text => ''`, which is accepted by SDC's rendering
      // logic but still results in an empty slot.
      // @see https://www.drupal.org/node/3391702
      // @see \Drupal\Core\Render\Element\ComponentElement::generateComponentTemplate()
      $hydrated['slots'] = \array_map(fn($slot) => $slot['examples'][0] ?? '', $slot_definitions);
    }

    return $hydrated;
  }

  /**
   * Evaluates the default input of a required prop of the live implementation.
   *
   * The instance has no value for the prop, as when the prop is new in the
   * active version. It resolves to what a freshly placed component instance
   * has: an example that cannot be stored in the field type powering the prop,
   * such as an image URL, is evaluated as a DefaultRelativeUrlPropSource.
   *
   * @param string $prop_name
   *   The prop name.
   * @param array $prop_source
   *   The prop's default input in the active version.
   *
   * @phpstan-param PropSourceArray $prop_source
   *
   * @see ::getFreshInstanceInput()
   */
  private function evaluateActiveDefaultInput(string $prop_name, array $prop_source): EvaluationResult {
    $is_empty = \in_array($prop_source['value'] ?? NULL, [NULL, []], TRUE);
    if ($is_empty && \array_key_exists(0, $this->getMetadata()->schema['properties'][$prop_name]['examples'] ?? [])) {
      $component_id = $this->getPluginDefinition()['discovery']::getComponentConfigEntityId($this->getSourceSpecificComponentId());
      return $this->getDefaultRelativeUrlPropSource($component_id, $prop_name)->evaluate(NULL, is_required: TRUE);
    }
    return PropSource::parse($prop_source)->evaluate(NULL, is_required: TRUE);
  }

  /**
   * @param array<string, EvaluationResult> $props_evaluation_results
   * @param array<string, mixed>|null $prop_schemas
   *
   * @return array{0: array<string, mixed>, 1: \Drupal\Core\Render\BubbleableMetadata}
   *   The resolved prop values and their combined bubbleable metadata: the
   *   cacheability plus the `#attached` assets a value needs to render.
   */
  public function getResolvedPropsAndBubbleableMetadata(array $props_evaluation_results, ?array $prop_schemas = NULL): array {
    \assert(Inspector::assertAllObjects($props_evaluation_results, EvaluationResult::class));
    $props_bubbleable_metadata = new BubbleableMetadata();
    $props = [];
    foreach ($props_evaluation_results as $prop_name => $evaluation_result) {
      $value = $evaluation_result->value;

      // Color is stored and validated as a string, but made available to
      // templates as a rich object.
      // @see \Drupal\canvas\Utility\ColorResolver::resolve()
      // @todo Revisit in https://www.drupal.org/i/3592467, which reassesses why color props reach templates as an object although their schema says `type: string`. That issue also covers a hook_canvas_prop_value_alter() to transform resolved prop values by schema shape, instead of handling well-known $ref shapes inline here.
      if (\is_string($value)
        && ($prop_schemas[$prop_name]['$ref'] ?? NULL) === 'json-schema-definitions://canvas.module/color') {
        [$value, $evaluation_result] = $this->colorResolver->resolve($value);
      }

      // BubbleableMetadata::createFromObject() reads both cacheability and, via
      // AttachmentsInterface, the assets the value needs. merge() returns a new
      // object, so reassign to accumulate across props.
      $props_bubbleable_metadata = $props_bubbleable_metadata->merge(BubbleableMetadata::createFromObject($evaluation_result));

      $props[$prop_name] = $value;
    }
    return [$props, $props_bubbleable_metadata];
  }

  /**
   * Returns props safe for validateProps() converting to string.
   *
   * Color props are stored as strings and resolved to rich objects by
   * getResolvedPropsAndBubbleableMetadata(). The component schema declares them
   * as type: string, so substitute back before asserting validation. Optional
   * color props that resolved to NULL are omitted.
   *
   * @todo Revisit in https://www.drupal.org/i/3592467, which reassesses why color props reach templates as an object although their schema says `type: string`.
   *
   * @param array<string, mixed> $props
   *   The resolved props array.
   * @param array<string, mixed> $prop_schemas
   *   The component's prop schemas from metadata (schema['properties']).
   *
   * @return array<string, mixed>
   *   Props with color arrays replaced by their cssColorValue strings.
   *
   * @see \Drupal\Core\Theme\Component\ComponentValidator::validateProps()
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent::renderComponent()
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\SingleDirectoryComponent::renderComponent()
   */
  protected function substituteColorPropsForValidation(array $props, array $prop_schemas): array {
    $props_for_validation = $props;
    foreach ($props_for_validation as $prop_name => $value) {
      if (($prop_schemas[$prop_name]['$ref'] ?? NULL) !== 'json-schema-definitions://canvas.module/color') {
        continue;
      }
      // Unresolved optional color props (deleted Color entity or unpopulated)
      // are omitted, mirroring the base-class pattern before validateProps().
      if ($value === NULL) {
        unset($props_for_validation[$prop_name]);
        continue;
      }
      // ColorResolver::resolve() always populates cssColorValue on success.
      // Assert the invariant to fail loudly if violated.
      \assert(\is_array($value) && \array_key_exists('cssColorValue', $value));
      $props_for_validation[$prop_name] = $value['cssColorValue'];
    }
    return $props_for_validation;
  }

  /**
   * {@inheritdoc}
   */
  public function inputToClientModel(array $explicit_input): array {
    // @see PropSourceComponent type-script definition.
    // @see EvaluatedComponentModel type-script definition.
    \assert(\is_array($explicit_input['resolved']));
    \assert(Inspector::assertAllObjects($explicit_input['resolved'], EvaluationResult::class));
    $model = [
      'source' => $explicit_input['source'],
      // The client model doesn't need cacheability metadata.
      'resolved' => \array_map(fn (EvaluationResult $r) => $r->value, $explicit_input['resolved']),
    ];
    \assert(Inspector::assertAll(fn ($r) => !$r instanceof EvaluationResult, $model['resolved']));

    foreach ($explicit_input['resolved'] as $prop_name => $evaluation_result) {
      // Undo what ::clientModelToInput() and ::getExplicitInput() did: restore
      // the `source` to pass the necessary information to the client that
      // \Drupal\canvas\Form\ComponentInstanceForm expects (and hence
      // also ::buildConfigurationForm()).
      // Note this only changes `source`, not `resolved`, because the `resolved`
      // value must still be what the `DefaultRelativeUrlPropSource` evaluated
      // to in order to correctly render the component instance.
      // Also note that this will NOT run anymore for a given prop once the
      // Content Creator has specified a value in the generated field widget.
      if (PropSource::tryFrom($model['source'][$prop_name]['sourceType']) === PropSource::DefaultRelativeUrl) {
        // TRICKY: use the default static prop source as-is, with its default
        // value, because:
        // - the server side can ONLY store a `StaticPropSource` if it actually
        //   contains a valid storable value (that also means not considered
        //   empty by the field type)
        // - the server side MUST fall back to a `DefaultRelativeUrlPropSource`
        //   to be able to render the component at all
        $model['source'][$prop_name] = $this->getDefaultStaticPropSource($prop_name, FALSE)
          ->toArray();
      }
      // Remove 'value' from source when it matches resolved value, unless NULL.
      // NULL values must be preserved to indicate explicit user deletion.
      // TRICKY: it's thanks to the condition in this if-branch NOT being met
      // that it's possible for the preview ('resolved') to not match the input
      // ('source'): the source will retain its own value, even if that is the
      // empty array in for example the case of a default image.
      if (
        \array_key_exists('value', $model['source'][$prop_name]) &&
        $evaluation_result->value === $model['source'][$prop_name]['value'] &&
        $evaluation_result->value !== NULL
      ) {
        unset($model['source'][$prop_name]['value']);
      }
    }

    return $model;
  }

  /**
   * {@inheritdoc}
   */
  public function requiresExplicitInput(): bool {
    return !empty($this->configuration['prop_field_definitions']);
  }

  /**
   * {@inheritdoc}
   */
  public function getDefaultExplicitInput(bool $only_required = FALSE): array {
    $inputs = [];
    foreach ($this->configuration['prop_field_definitions'] as $prop_name => $def) {
      // A not-yet-upgraded instance's definition may lack `required`; treat a
      // missing flag as not-required, matching ::getExplicitInputDefinitions().
      if (($def['required'] ?? FALSE) === FALSE && $only_required) {
        continue;
      }
      \assert(\is_string($prop_name));
      $inputs[$prop_name] = $this->getDefaultStaticPropSource($prop_name, validate_prop_name: FALSE)->toArray();
    }
    return $inputs;
  }

  /**
   * Replaces the inputs a content-defined tree may not hold with static values.
   *
   * Each such prop source is evaluated for the host entity and its result is
   * stored as the value of a StaticPropSource. A result that cannot be stored
   * in the field type powering the prop (for example the URL of an image) falls
   * back to what a freshly placed component instance has, such as the example
   * value. An optional prop with an empty result is omitted.
   *
   * @param \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItem $item
   *   The component instance, using this component source.
   * @param \Drupal\Core\Entity\FieldableEntityInterface $host_entity
   *   The entity to evaluate the replaced prop sources for.
   *
   * @return OptimizedSingleComponentInputArray
   *   The stored inputs of the component instance, without any prop source of
   *   a type in ComponentTreeItem::PROP_SOURCE_TYPES_FORBIDDEN_IN_CONTENT.
   *
   * @see \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItem::PROP_SOURCE_TYPES_FORBIDDEN_IN_CONTENT
   */
  public function replaceInputsWithStaticValues(ComponentTreeItem $item, FieldableEntityInterface $host_entity): array {
    $inputs = $item->getInputs() ?? [];
    $required_props = $this->getExplicitInputDefinitions()['required'];
    foreach ($inputs as $prop_name => $input) {
      if (!\is_array($input) || !\array_key_exists('sourceType', $input)) {
        continue;
      }
      $source = PropSource::parse($input);
      if (!\in_array(PropSource::getTypePrefix($source), ComponentTreeItem::PROP_SOURCE_TYPES_FORBIDDEN_IN_CONTENT, TRUE)) {
        continue;
      }

      \assert(\is_string($prop_name));
      unset($inputs[$prop_name]);
      if (!\array_key_exists($prop_name, $this->configuration['prop_field_definitions'])) {
        continue;
      }
      try {
        $value = $source->evaluate($host_entity, is_required: FALSE)->value;
      }
      catch (CacheableAccessDeniedHttpException) {
        // Never copy a value the current user may not access.
        $value = NULL;
      }
      $has_value = $value !== NULL && $value !== [] && $value !== '';
      if (!$has_value && !\in_array($prop_name, $required_props, TRUE)) {
        continue;
      }
      $snapshot = $has_value ? $this->snapshotAsStaticPropSource($prop_name, $value, $host_entity) : NULL;
      $replacement = $snapshot !== NULL
        ? $this->collapse($snapshot, $prop_name)
        : $this->getFreshInstanceInput($item->getComponentId(), $prop_name);
      if ($replacement !== NULL && $replacement !== []) {
        $inputs[$prop_name] = $replacement;
      }
    }
    return $inputs;
  }

  /**
   * Gets the input a freshly placed component instance has for a prop.
   *
   * @param string $component_id
   *   The ID of the Component config entity.
   * @param string $prop_name
   *   The prop name; must be a prop on this version of the component.
   *
   * @return OptimizedExplicitInput|PropSourceArray
   *   The stored input.
   *
   * @see ::clientModelToInput()
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentInstanceUpdater::update()
   *
   * @internal
   */
  public function getFreshInstanceInput(string $component_id, string $prop_name): mixed {
    if ($this->hasDefaultRelativeUrlExample($prop_name)) {
      return $this->getDefaultRelativeUrlPropSource($component_id, $prop_name)->toArray();
    }
    return $this->collapse($this->getDefaultStaticPropSource($prop_name, validate_prop_name: FALSE), $prop_name);
  }

  /**
   * Whether the prop's example is stored as a DefaultRelativeUrlPropSource.
   *
   * That is the case for an example that cannot be stored in the field type
   * powering the prop's StaticPropSource.
   *
   * @see ::exampleValueRequiresEntity()
   */
  private function hasDefaultRelativeUrlExample(string $prop_name): bool {
    // TRICKY: the definition is always set, *except* in the case of an
    // auto-saved code component that just gained a new prop.
    $default_source_value = $this->configuration['prop_field_definitions'][$prop_name]['default_value'] ?? NULL;
    return $default_source_value === [] && \array_key_exists(0, $this->getMetadata()->schema['properties'][$prop_name]['examples'] ?? []);
  }

  /**
   * Stores an evaluated prop value in a StaticPropSource, if that is lossless.
   *
   * @param string $prop_name
   *   The prop name.
   * @param mixed $value
   *   The evaluated prop value; not empty.
   * @param \Drupal\Core\Entity\FieldableEntityInterface $host_entity
   *   The entity to evaluate the resulting prop source for.
   *
   * @return \Drupal\canvas\PropSource\StaticPropSource|null
   *   A StaticPropSource evaluating to exactly the given value, or NULL when
   *   the given value cannot be stored in the field type powering the prop.
   */
  private function snapshotAsStaticPropSource(string $prop_name, mixed $value, FieldableEntityInterface $host_entity): ?StaticPropSource {
    $value = self::stringifyMarkup($value);
    try {
      $snapshot = $this->getDefaultStaticPropSource($prop_name, validate_prop_name: FALSE)->withValue($value);
    }
    catch (\LogicException) {
      // The field type powering the prop considers the value empty.
      return NULL;
    }
    return self::stringifyMarkup($snapshot->evaluate($host_entity, is_required: FALSE)->value) === $value
      ? $snapshot
      : NULL;
  }

  /**
   * Casts processed text, which evaluates to a new object each time, to string.
   */
  private static function stringifyMarkup(mixed $value): mixed {
    return match (TRUE) {
      $value instanceof \Stringable => (string) $value,
      \is_array($value) => \array_map(self::stringifyMarkup(...), $value),
      default => $value,
    };
  }

  /**
   * {@inheritdoc}
   */
  public function validateComponentInput(array $inputValues, string $component_instance_uuid, ?FieldableEntityInterface $entity): ConstraintViolationListInterface {
    $violations = new ConstraintViolationList();
    $prop_field_definitions = $this->configuration['prop_field_definitions'];

    // Check for unexpected props (garbage values).
    try {
      foreach ($inputValues as $prop_name => $prop_value) {
        if (!\array_key_exists($prop_name, $prop_field_definitions)) {
          $violations->add(
            new ConstraintViolation(
              \sprintf("Component `%s`: the `%s` prop is not defined.", $component_instance_uuid, $prop_name),
              NULL,
              [],
              $entity,
              "inputs.$component_instance_uuid.$prop_name",
              $prop_value,
              code: ComponentTreeItem::VIOLATION_CODE_GARBAGE_INPUT,
            )
          );
          // No point in further validating the value of a non-existent prop.
          unset($inputValues[$prop_name]);
        }
      }
    }
    catch (ComponentNotFoundException) {
      // The violation for a missing component will be added in the validation
      // of the tree structure.
      // @see \Drupal\canvas\Plugin\Validation\Constraint\ComponentTreeStructureConstraintValidator
    }

    // Derive required props directly from prop_field_definitions to avoid
    // calling getExplicitInputDefinitions() which internally calls
    // getMetadata() → getComponentPlugin(), which throws a
    // ComponentNotFoundException when the component plugin is missing/broken.
    // @see ::getExplicitInputDefinitions()
    $required_props = \array_keys(\array_filter($prop_field_definitions, static fn (array $definition) => $definition['required'] ?? FALSE));
    // Inputs linked to a no-code component's props have no value of their own:
    // the instance's value is validated against the no-code component's prop,
    // whose shape the pattern's validation requires to match.
    // @see \Drupal\canvas\Plugin\Validation\Constraint\ValidNoCodeComponentConstraintValidator
    $component_prop_linked_props = [];
    foreach ($inputValues as $component_prop_name => $raw_prop_source) {
      $source = $this->uncollapse($raw_prop_source, $component_prop_name);
      if ($source instanceof ComponentPropSource) {
        $component_prop_linked_props[] = $component_prop_name;
        unset($inputValues[$component_prop_name]);
        continue;
      }
      $raw_prop_source = $source->toArray();
      // Store the expanded prop source with all the values populated from the
      // composite field type.
      $inputValues[$component_prop_name] = $raw_prop_source;

      if (str_starts_with($raw_prop_source['sourceType'], 'static:')) {
        \assert($source instanceof StaticPropSource);
        try {
          \assert(\array_key_exists('expression', $raw_prop_source) && \array_key_exists('value', $raw_prop_source) && \array_key_exists('sourceType', $raw_prop_source));
          StaticPropSource::isMinimalRepresentation($raw_prop_source);
        }
        catch (\LengthException $e) {
          // During previews, empty values are intentionally allowed. Those must
          // be filtered away when validating, which then in turn MAY trigger an
          // error from ComponentValidator::validateProps() — if this is for a
          // required prop.
          // In other words: let a prop source being emptier than it portrays
          // result in the appropriate validation errors at the component level.
          // @see \Drupal\canvas\PropSource\StaticPropSource::withValue(allow_empty: TRUE)
          // If a StaticPropSource's field item list is empty, consider it not
          // set at all.
          // Note: this catch only fires when value contains items the field
          // type considers empty (e.g. [10, NULL, 20]). A fully empty array
          // (value: []) never reaches here — isMinimalRepresentation() passes
          // it unchanged (before and after filterEmptyItems() both equal 0),
          // so [] flows through to ComponentValidator and is validated against
          // the JSON Schema directly.
          if ($source->isEmpty()) {
            unset($inputValues[$component_prop_name]);
            continue;
          }
        }
        catch (\LogicException $e) {
          $violations->add(new ConstraintViolation(
            \sprintf("For component `%s`, prop `%s`, an invalid field property value was detected: %s.",
              $component_instance_uuid,
              $component_prop_name,
              $e->getMessage()),
            NULL,
            [],
            $entity,
            "inputs.$component_instance_uuid.$component_prop_name",
            $raw_prop_source,
          ));
        }
      }
    }
    try {
      $resolvedInputValues = \array_map(
      // @phpstan-ignore-next-line
        fn(array $prop_source): mixed => PropSource::parse($prop_source)
          ->evaluate($entity, is_required: FALSE)->value,
        $inputValues,
      );
    }
    catch (MissingHostEntityException $e) {
      // EntityFieldPropSources cannot be validated in isolation, only in the
      // context of a host content entity.
      if ($entity === NULL) {
        // This case can only be hit when using a EntityFieldPropSource
        // inappropriately, which is validated elsewhere.
        // @see \Drupal\canvas\Plugin\Validation\Constraint\ComponentTreeMeetsRequirementsConstraintValidator
        return $violations;
      }
      // Some component inputs (SDC props) may not be resolvable yet because\
      // required fields do not yet have values specified.
      // @see https://www.drupal.org/project/drupal/issues/2820364
      // @see \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItem::postSave()
      elseif ($entity->isNew()) {
        // Silence this exception until the required field is populated.
        return $violations;
      }
      else {
        // The required field must be populated now (this branch can only be
        // hit when the entity already exists and hence all required fields
        // must have values already), so do not silence the exception.
        throw $e;
      }
    }

    try {
      // Omit optional props whose value evaluated to NULL before validation.
      // Otherwise, ComponentValidator will throw an error like "NULL value
      // found, but an object is required" for optional object props.
      // @see \Drupal\Core\Theme\Component\ComponentValidator::validateProps()
      foreach ($resolvedInputValues as $prop => $resolved_value) {
        if ($resolved_value === NULL && !\in_array($prop, $required_props, TRUE)) {
          unset($resolvedInputValues[$prop]);
        }
      }

      $this->componentValidator->validateProps($resolvedInputValues, $this->getComponentPlugin());
    }
    catch (ComponentNotFoundException) {
      // The violation for a missing component will be added in the validation
      // of the tree structure.
      // @see \Drupal\canvas\Plugin\Validation\Constraint\ComponentTreeStructureConstraintValidator
    }
    catch (InvalidComponentException $e) {
      // Deconstruct the multi-part exception message constructed by SDC.
      // @see \Drupal\Core\Theme\Component\ComponentValidator::validateProps()
      $errors = explode("\n", $e->getMessage());
      foreach ($errors as $error) {
        // An example error:
        // phpcs:disable Drupal.Files.LineLength.TooLong
        // @code
        // [style] Does not have a value in the enumeration ["primary","secondary"]
        // @endcode
        // phpcs:enable
        // In that string, `[style]` is the bracket-enclosed SDC prop name for
        // which an error occurred. This string must be parsed.
        $sdc_prop_name_closing_bracket_pos = strpos($error, ']', 1);
        \assert($sdc_prop_name_closing_bracket_pos !== FALSE);
        // This extracts `style` and the subsequent error message from the
        // example string above.
        $prop_name = substr($error, 1, $sdc_prop_name_closing_bracket_pos - 1);
        $prop_error_message = substr($error, $sdc_prop_name_closing_bracket_pos + 2);

        if (\str_contains($prop_name, '/')) {
          [, $prop_name] = \explode('/', $prop_name);
        }
        if (\in_array($prop_name, $component_prop_linked_props, TRUE)) {
          continue;
        }
        // Name the input and the component instead of the machine name in
        // the validator's "The property … is required" message.
        if (\in_array($prop_name, $required_props, TRUE) && ($resolvedInputValues[$prop_name] ?? NULL) === NULL) {
          $metadata = $this->getMetadata();
          $prop_error_message = \sprintf('"%s" in %s is required.', $metadata->schema['properties'][$prop_name]['title'] ?? $prop_name, $metadata->name);
        }
        $violations->add(
          new ConstraintViolation(
            $prop_error_message,
            NULL,
            [],
            $entity,
            "inputs.$component_instance_uuid.$prop_name",
            $resolvedInputValues[$prop_name] ?? NULL,
          )
        );
      }
    }

    return $violations;
  }

  /**
   * {@inheritdoc}
   */
  public function buildComponentInstanceForm(
    array $form,
    FormStateInterface $form_state,
    Component $component,
    string $component_instance_uuid = '',
    array $inputValues = [],
    ?EntityInterface $entity = NULL,
    array $settings = [],
  ): array {
    $transforms = [];
    $component_schema = $this->getMetadata()->schema ?? [];

    // @todo Uncomment this once it is guaranteed that the POST request to add
    // the component instance happens first.
    // phpcs:disable Drupal.Files.LineLength.TooLong
    // \assert(!\is_null(\Drupal::service(ComponentTreeLoader::class)->load($entity)->getComponentTreeItemByUuid($component_instance_uuid)), 'The passed $entity does not contain the component instance being edited.');
    // phpcs:enable
    // Some field widgets need an entity object. Provide such a "parent" entity.
    // @see \Drupal\Core\Field\FieldItemListInterface::getEntity()
    // @see \Drupal\canvas\PropSource\StaticPropSource::formTemporaryRemoveThisExclamationExclamationExclamation()
    $entity_object_for_field_widget = match (TRUE) {
      $entity instanceof FieldableEntityInterface => $entity,
      // Config entities hosting component trees (content templates, page
      // variants) provide an empty stand-in entity.
      $entity instanceof EmptyTargetEntityProviderInterface => $entity->createEmptyTargetEntity(),
      $entity instanceof Pattern => Pattern::createEmptyHostEntity(),
      default => throw new \LogicException(),
    };

    // Allow form alterations specific to Canvas component instance forms
    // (currently only "static prop sources").
    $form_state->set('is_canvas_static_prop_source', TRUE);

    \assert(isset($settings['prop_field_definitions']));
    $prop_field_definitions = $settings['prop_field_definitions'];

    // The Component config entity's prop_field_definitions:
    // - contains all the metadata needed to construct a static prop source
    // - tracks for each whether it is required
    // Hence this method (in the critical path for Canvas' UI) is relying only
    // on a config load.
    // (⚠️And for the very special, test-only "all-props" Component, it already
    // does not include props that Canvas does not yet know to store. For any
    // other component, not knowing how to store >=1 prop would result in no
    // Component config entity being created!)

    // Get suggested non-static prop sources for component instances on
    // content templates.
    $suggestions = NULL;
    $component_prop_shapes = [];
    if ($entity instanceof ContentTemplate) {
      $suggestions = PropSourceSuggester::structureSuggestionsForHierarchicalResponse($this->propSourceSuggester->suggest(
        $this->getSourceSpecificComponentId(),
        $this->getMetadata(),
        $entity->getTargetEntityDataDefinition(),
      ));
    }
    // Inside a no-code component, suggest the component's own props.
    elseif ($entity instanceof Pattern && $entity->isSynced()) {
      try {
        $component_prop_shapes = Pattern::getNormalizedPropShapes($entity->getProps());
      }
      catch (InvalidComponentException) {
        // Props that are not valid yet, as while they are being defined, cannot
        // be linked to.
        $component_prop_shapes = [];
      }
      $suggestions = $this->suggestComponentProps($entity, $component_prop_shapes);
    }

    foreach ($prop_field_definitions as $sdc_prop_name => $static_prop_source_field_definition) {
      // Uncollapse if set; otherwise fall back to the default static prop
      // source, but *made empty* instead of the default value.
      // Note that ::clientModelToInput() guarantees $inputValues contains a
      // value for every required prop, even when a required property is allowed
      // to be empty during editing for improved usability.
      // @see ::getDefaultExplicitInput()
      // @see ::clientModelToInput()
      // @see https://www.drupal.org/i/3529788
      \assert(\array_key_exists($sdc_prop_name, $inputValues) || !\in_array($sdc_prop_name, $this->getExplicitInputDefinitions()['required'], TRUE));
      $source = $this->uncollapse($inputValues[$sdc_prop_name] ?? NULL, $sdc_prop_name);
      // Any component instance with props populated with a StaticPropSource
      // MUST use the StaticPropSource shape stored in the Component version. If
      // it does not, it is corrupt. Rather than building a potentially broken
      // form, abort and inform the user.
      $default_static_source = $this->getDefaultStaticPropSource($sdc_prop_name, FALSE);
      if ($source instanceof StaticPropSource && !$source->hasSameShapeAs($default_static_source)) {
        // This should never occur: ignore this use of a HTTP-level exception.
        // @phpstan-ignore-next-line phpat.jsonSchemaPropsComponentSourceBase
        throw new NotAcceptableHttpException(\sprintf(
          "Corrupted component instance detected: an instance of the %s Component (version %s) is being populated using a deviating storage shape for the %s prop. Manually recreate this component in the UI to resolve this.",
          $component->id(),
          $component->getActiveVersion(),
          $sdc_prop_name,
        ));
      }
      $disabled = FALSE;
      $linkable_prop_source = $source instanceof LinkablePropSourceInterface ? $source : NULL;
      if (!$source instanceof StaticPropSource) {
        // @todo Build EntityFieldPropSource UX in https://www.drupal.org/i/3541037. Related: https://www.drupal.org/project/canvas/issues/3459234
        // @todo Design is undefined for the AdaptedPropSource UX.
        // Fall back to the static version, disabled for now where the design is
        // undefined.
        $disabled = !$source instanceof DefaultRelativeUrlPropSource;
        $source = $default_static_source;
        // Evaluate a copy of the default, as ::clientModelToInput() does for
        // static inputs, so the field type normalizes the value for its widget.
        // For example, a scheme-less link URI gains the `internal:` scheme.
        // @see \Drupal\canvas\TypedData\LinkUrl::getValue()
        if (!$source->fieldItemList->isEmpty()) {
          $source = $source->withValue($source->fieldItemList->getValue());
          $source->evaluate($entity_object_for_field_widget, is_required: FALSE);
        }
      }

      $field_widget_plugin_id = $static_prop_source_field_definition['field_widget'];
      $label = $component_schema['properties'][$sdc_prop_name]['title'] ?? Unicode::ucfirst($sdc_prop_name);
      $description = $component_schema['properties'][$sdc_prop_name]['description'] ?? NULL;
      // Read x-canvas-color-picker directly from the raw component schema,
      // since PropShape::standardize() strips it before it's stored.
      $field_widget_settings = [];
      if ($field_widget_plugin_id === 'canvas_color_picker') {
        $mode = $component_schema['properties'][$sdc_prop_name]['x-canvas-color-picker'] ?? NULL;
        if ($mode !== NULL) {
          $field_widget_settings = ['mode' => $mode];
        }
        $folders = $component_schema['properties'][$sdc_prop_name]['x-canvas-color-folders'] ?? NULL;
        if (!empty($folders) && \is_array($folders)) {
          $field_widget_settings['folders'] = $folders;
        }
      }
      $widget = $source->getWidget($component->id(), $component->getLoadedVersion(), $sdc_prop_name, $label, $field_widget_plugin_id, $description, $field_widget_settings);
      $is_required = $static_prop_source_field_definition['required'];
      // For array props: JSON Schema `required: [prop]` means "the key must be
      // present" — it does NOT enforce ≥1 items. Only `minItems: 1` does that.
      // Drupal's setRequired(TRUE) enforces ≥1 value (displaying the required
      // asterisk and preventing the user from removing the last item in the
      // UI). Passing $is_required=TRUE for a required array without minItems: 1
      // would over-enforce: the user couldn't remove all items even though the
      // JSON Schema allows an empty array. So only mark array props as
      // Drupal-required when minItems: 1 is explicitly set.
      // @see https://www.drupal.org/project/canvas/issues/3516754
      $prop_schema = $component_schema['properties'][$sdc_prop_name] ?? [];
      if ($is_required && ($prop_schema['type'] ?? NULL) === 'array' && ($prop_schema['minItems'] ?? 0) < 1) {
        $is_required = FALSE;
      }
      $form[$sdc_prop_name] = $source->formTemporaryRemoveThisExclamationExclamationExclamation($widget, $sdc_prop_name, $is_required, $entity_object_for_field_widget, $form, $form_state);
      $form[$sdc_prop_name]['#disabled'] = $disabled;

      if ($suggestions !== NULL) {
        $could_use_dynamic_prop_source = !empty($suggestions[$sdc_prop_name]);

        // If the prop is already linked, replace the widget entirely. The
        // replacement will show the linker by the field label, and replace the
        // form elements with a linked field badge.
        if ($linkable_prop_source) {
          // This full replacement of the widget ensures that the resulting form
          // has consistent and valid html, regardless of field type and widget.
          $form[$sdc_prop_name]['widget'] = [
            '#type' => 'linked_prop',
            '#sdc_prop_name' => $sdc_prop_name,
            '#sdc_prop_label' => $label,
            '#prop_source' => $linkable_prop_source,
            '#entity_data_definition' => $entity instanceof ContentTemplate ? $entity->getTargetEntityDataDefinition() : NULL,
            '#prop_source_label' => $linkable_prop_source instanceof ComponentPropSource && $entity instanceof Pattern
              ? ($entity->getProps()[$linkable_prop_source->prop]['title'] ?? $linkable_prop_source->prop)
              : NULL,
            '#field_link_suggestions' => $suggestions[$sdc_prop_name] ?? [],
            '#description' => $component_schema['properties'][$sdc_prop_name]['description'] ?? NULL,
            '#is_required' => $is_required,
            '#warning' => $linkable_prop_source instanceof ComponentPropSource && $entity instanceof Pattern
              ? $this->getComponentPropLinkWarning($entity, $component_prop_shapes, $sdc_prop_name, $linkable_prop_source->prop, $label, (string) $component->label())
              : NULL,
          ];
        }
        // If the prop can be linked, but isn't yet, add attributes that will
        // result in the prop linker appearing next to the field label.
        elseif ($could_use_dynamic_prop_source) {
          $form[$sdc_prop_name]['widget']['#prop_link_data'] = [
            'linked' => FALSE,
            'prop_name' => $form[$sdc_prop_name]['widget']['#field_name'],
            'description' => $component_schema['properties'][$sdc_prop_name]['description'] ?? NULL,
            'suggestions' => $suggestions[$sdc_prop_name],
          ];
        }
      }

      $widget_definition = $this->fieldWidgetPluginManager->getDefinition($widget->getPluginId());
      if (\array_key_exists('canvas', $widget_definition) && \array_key_exists('transforms', $widget_definition['canvas'])) {
        $transforms[$sdc_prop_name] = \array_map(
          static fn (array $transform): array =>
          [
            ...$transform,
            'multiple' => $default_static_source->getCardinality() !== 1,
          ],
          $widget_definition['canvas']['transforms']);
      }
      else {
        throw new \LogicException(\sprintf(
          "Drupal Canvas determined the `%s` field widget plugin must be used to populate the `%s` prop on the `%s` component. However, no `canvas.transforms` metadata is defined on the field widget plugin definition. This makes it impossible for this widget to work. Please define the missing metadata. See %s for guidance.",
          $field_widget_plugin_id,
          $this->getSourceSpecificComponentId(),
          $sdc_prop_name,
          'https://git.drupalcode.org/project/canvas/-/raw/0.x/canvas.api.php?ref_type=heads',
        ));
      }
    }
    $form['#attached']['canvas-transforms'] = $transforms;
    if ($suggestions !== NULL) {
      $form['#after_build'][] = [static::class, 'moveSuggestionsToLabel'];
    }
    return $form;
  }

  /**
   * Suggests the props of a no-code component to link this instance's props to.
   *
   * A component prop is suggested for every prop of this component with the
   * same shape, if it is required or this component's prop is optional. An
   * optional component prop with the same shape as a required prop of this
   * component is suggested too, with the reason it cannot be linked yet, so the
   * linker can explain it. So is a draft list prop with other options than a
   * list prop of this component of the same type. A published list prop keeps
   * its options, so it is not suggested then.
   *
   * Every input that a new prop can be made for also gets a last suggestion
   * without a source, but with `newProp`: the definition of a prop in the code
   * component format that the input can be linked to. The linker offers to
   * create and link it, so inputs can be linked before a prop exists.
   *
   * @param \Drupal\canvas\Entity\Pattern $pattern
   *   The synced pattern.
   * @param array<string, array<string, mixed>> $component_shapes
   *   The standardized shapes of the pattern's props.
   *
   * @return array<string, list<array{id: string, label: string, source?: array{sourceType: string, prop: string}, disabledReason?: string, newProp?: array{prop: array<string, mixed>, required: bool}}>>
   *   The suggestions, keyed by prop name of this component.
   *
   * @see \Drupal\canvas\PropSource\ComponentPropSource
   * @see \Drupal\canvas\Entity\Pattern::getNormalizedPropShapes()
   * @see ui/src/components/form/components/drupal/PropLinker.tsx
   */
  private function suggestComponentProps(Pattern $pattern, array $component_shapes): array {
    $suggestions = [];
    $definitions = $this->getExplicitInputDefinitions();
    $published_props = \array_keys(Component::load(NoCodeDiscovery::getComponentConfigEntityId((string) $pattern->id()))?->getSettings()['prop_field_definitions'] ?? []);
    foreach ($definitions['shapes'] as $prop_name => $shape) {
      $is_required = \in_array($prop_name, $definitions['required'], TRUE);
      foreach ($component_shapes as $name => $component_shape) {
        $prop_required = \in_array((string) $name, $pattern->getRequired(), TRUE);
        $disabled_reason = match (TRUE) {
          Pattern::canLinkInputToProp($shape, $is_required, $component_shape, $prop_required) => NULL,
          Pattern::canLinkInputToProp($shape, FALSE, $component_shape, FALSE) => new TranslatableMarkup('Make this prop required to link it.'),
          Pattern::hasOtherOptions($shape, $component_shape) && !\in_array((string) $name, $published_props, TRUE) => new TranslatableMarkup('Use the options @options to link it.', [
            '@options' => \implode(', ', \array_map('strval', $shape['enum'] ?? $shape['items']['enum'] ?? [])),
          ]),
          default => FALSE,
        };
        if ($disabled_reason === FALSE) {
          continue;
        }
        $suggestion = [
          'id' => (string) $name,
          'label' => (string) ($pattern->getProps()[$name]['title'] ?? $name),
          'source' => (new ComponentPropSource((string) $name))->toArray(),
        ];
        if ($disabled_reason !== NULL) {
          $suggestion['disabledReason'] = (string) $disabled_reason;
        }
        $suggestions[$prop_name][] = $suggestion;
      }
      $new_prop = $this->getNewPropForInput($prop_name, $shape, $is_required);
      if ($new_prop !== NULL) {
        $suggestions[$prop_name][] = [
          // Prop names cannot contain a hyphen, so this cannot clash.
          'id' => 'new-prop',
          'label' => (string) new TranslatableMarkup('New prop from this setting'),
          'newProp' => $new_prop,
        ];
      }
    }
    return $suggestions;
  }

  /**
   * Defines a no-code component prop that an input can be linked to.
   *
   * The prop has the input's shape, label, option labels, and example, in the
   * code component prop format. A required input needs a required prop.
   *
   * @param string $input_name
   *   The name of this component's input.
   * @param array<string, mixed> $shape
   *   The standardized shape of the input.
   * @param bool $is_required
   *   Whether the input is required.
   *
   * @return array{prop: array<string, mixed>, required: bool}|null
   *   The prop, and whether it is required, or NULL if no prop with the input's
   *   shape can be defined.
   *
   * @see \Drupal\canvas\Entity\Pattern::getNormalizedPropShapes()
   */
  private function getNewPropForInput(string $input_name, array $shape, bool $is_required): ?array {
    $schema = $this->getMetadata()->schema['properties'][$input_name] ?? [];
    $prop = $shape + ['title' => (string) ($schema['title'] ?? $input_name)];
    // SDC option labels are translatable markup.
    if (isset($shape['enum'], $schema['meta:enum'])) {
      $prop['meta:enum'] = \array_map('strval', $schema['meta:enum']);
    }
    if (isset($shape['items']['enum'], $schema['items']['meta:enum'])) {
      $prop['items']['meta:enum'] = \array_map('strval', $schema['items']['meta:enum']);
    }
    if (isset($schema['examples'][0])) {
      $prop['examples'] = [$schema['examples'][0]];
    }
    try {
      $prop_shape = Pattern::getNormalizedPropShapes([$input_name => $prop])[$input_name] ?? NULL;
    }
    catch (InvalidComponentException) {
      return NULL;
    }
    if ($prop_shape === NULL || !Pattern::canLinkInputToProp($shape, $is_required, $prop_shape, $is_required)) {
      return NULL;
    }
    return ['prop' => $prop, 'required' => $is_required];
  }

  /**
   * Explains why an input in a no-code component cannot use its linked prop.
   *
   * A link that was valid can stop being valid when the prop changes, such as
   * when it is made optional. The pattern cannot be published until the link
   * is fixed, so the linked field box says so right away.
   *
   * @param \Drupal\canvas\Entity\Pattern $pattern
   *   The synced pattern.
   * @param array<string, array<string, mixed>> $component_shapes
   *   The standardized shapes of the pattern's props.
   * @param string $input_name
   *   The name of this component's input.
   * @param string $prop
   *   The name of the pattern's prop that the input is linked to.
   * @param string $input_label
   *   The label of the input.
   * @param string $component_label
   *   The label of this component.
   *
   * @return \Drupal\Core\StringTranslation\TranslatableMarkup|null
   *   The warning, or NULL if the link is valid.
   *
   * @see \Drupal\canvas\Plugin\Validation\Constraint\ValidNoCodeComponentConstraintValidator
   */
  private function getComponentPropLinkWarning(Pattern $pattern, array $component_shapes, string $input_name, string $prop, string $input_label, string $component_label): ?TranslatableMarkup {
    $constraint = new ValidNoCodeComponentConstraint();
    $definitions = $this->getExplicitInputDefinitions();
    if (!\array_key_exists($prop, $pattern->getProps())) {
      $message = $constraint->unknownPropMessage;
    }
    elseif (!\array_key_exists($prop, $component_shapes) || !\array_key_exists($input_name, $definitions['shapes'])) {
      // Props that are not valid yet are reported by the props UI.
      return NULL;
    }
    else {
      $message = $constraint->getLinkMessage(
        $definitions['shapes'][$input_name],
        \in_array($input_name, $definitions['required'], TRUE),
        $component_shapes[$prop],
        \in_array($prop, $pattern->getRequired(), TRUE),
      );
    }
    // phpcs:ignore Drupal.Semantics.FunctionT.NotLiteralString
    return $message === NULL ? NULL : new TranslatableMarkup($message, [
      '@input' => $input_label,
      '@component' => $component_label,
      '@prop' => (string) ($pattern->getProps()[$prop]['title'] ?? $prop),
    ]);
  }

  public static function moveSuggestionsToLabel(array $element, FormStateInterface $form_state): array {
    // Recursively traverse elements and add prop_link_data to title attributes
    static::processElementTreeLinkerLabels($element);
    return $element;
  }

  /**
   * Recursively processes the element so labels get link suggestion data.
   *
   * @param array $element
   *   The form element to process.
   * @param array $propLinkData
   *   Prop link data from a parent element to pass down.
   */
  public static function processElementTreeLinkerLabels(array &$element, array $propLinkData = []): void {
    // If this element has prop_link_data, use it for this subtree
    if (!empty($element['#prop_link_data'])) {
      $propLinkData = $element['#prop_link_data'];
    }

    // If we have prop link data and this element has a title display, add the
    // data to label attributes.
    if (!empty($propLinkData) && isset($element['#title_display'])) {
      $element['#label_attributes']['prop_link_data'] = $propLinkData;
    }

    // Make the prop link data available to wrappers that render their own
    // label UI instead of the standard form element label template.
    $wrappers = $element['#theme_wrappers'] ?? [];
    if (!empty($propLinkData) && (\in_array('fieldset', $wrappers, TRUE) || \in_array('datetime_wrapper', $wrappers, TRUE))) {
      $element['#prop_link_data'] = $propLinkData;
    }

    foreach (Element::children($element) as $key) {
      static::processElementTreeLinkerLabels($element[$key], $propLinkData);
    }
  }

  /**
   * {@inheritdoc}
   */
  public function getClientSideInfo(Component $component): array {
    $prop_field_definitions = $component->getSettings()['prop_field_definitions'];
    // The client needs the actual JSON Schema for client-side validation. Hence
    // it needs richer information than what "prop field definitions" can offer.
    // Note: the results of this method end up being cached in Dynamic Page
    // Cache, for the `/canvas/api/v0/config/component` route; this expense is
    // incurred only when Components change.
    // @see \Drupal\Tests\canvas\Functional\CanvasConfigEntityHttpApiTest::testComponent()
    $prop_shapes = JsonSchemaPropsComponentSourceBase::getComponentInputsForMetadata($component->id(), $this->getMetadata());

    $field_data = [];
    $default_props_for_default_markup = [];
    $unpopulated_props_for_default_markup = [];
    $transforms = [];
    foreach ($prop_field_definitions as $prop_name => $static_prop_source_field_definition) {
      $component_prop_expression = new ComponentPropExpression($component->id(), $prop_name);
      $prop_shape = $prop_shapes[(string) $component_prop_expression];
      $storable_prop_shape = $this->propShapeRepository->getStorablePropShape($prop_shape);
      \assert($storable_prop_shape instanceof StorablePropShape);

      // Determine the default:
      // - resolved value (used for the preview of the component)
      // - source value (used to populate
      // Typically, they are different representations of the same value:
      // - resolved: value conforming to an SDC prop shape
      // - source: value as stored by the corresponding storable prop shape, so
      //   in an instance of a field type, which can either be a single field
      //   prop (for field types with a single property) or an array of field
      //   props (for field types with >1 properties)
      // @see \Drupal\canvas\PropShape\PropShape
      // @see \Drupal\canvas\PropShape\StorablePropShape
      // @see \Drupal\Core\Field\FieldItemInterface::propertyDefinitions()
      // @see ::exampleValueRequiresEntity()

      // Inspect the Component config entity to check for the presence of a
      // default value.
      // Defaults are guaranteed to exist for required props, may exist for
      // optional props. When an optional prop has no default value, the value
      // stored as the default in the Component config entity is NULL.
      // @see \Drupal\canvas\ComponentMetadataRequirementsChecker
      \assert(self::exampleValueRequiresEntity($storable_prop_shape) === ($this->configuration['prop_field_definitions'][$prop_name]['default_value'] === []));
      $default_source_value = $static_prop_source_field_definition['default_value'];
      $has_default_source_value = match ($default_source_value) {
        // NULL is stored to signal this is an optional SDC prop without an
        // example value.
        NULL => FALSE,
        // The empty array is stored to signal this is an SDC prop (optional or
        // required) whose example value would need an entity to be created,
        // which is not allowed.
        // @see ::exampleValueRequiresEntity()
        [] => FALSE,
        // In all other cases, a default value is present.
        default => TRUE,
      };

      // Compute the default 'resolved' value, which will be used to:
      // - generate the preview of the component
      // - populate the client-side (data) `model`
      // … which in both cases boils down to: "this value is passed directly
      // into the SDC".
      $default_resolved = new EvaluationResult(NULL);
      // Use the stored default, if any. This is required for all required SDC
      // props, optional for all optional SDC props.
      $default_static_prop_source = $this->getDefaultStaticPropSource($prop_name, TRUE);
      if ($has_default_source_value) {
        $default_resolved = $default_static_prop_source->evaluate(NULL, is_required: FALSE);
      }
      // One special case: example values that require a Drupal entity to
      // exist. In these cases (for either required or optional SDC props),
      // fall back to the literal example value in the SDC.
      elseif (self::exampleValueRequiresEntity($storable_prop_shape)) {
        // An example may be present in the SDC metadata, it just cannot be
        // mapped to a default value in the prop source.
        if (isset($this->getMetadata()->schema['properties'][$prop_name]['examples'][0])) {
          $default_resolved = new EvaluationResult(
            $this->getMetadata()->schema['properties'][$prop_name]['examples'][0],
            (new CacheableMetadata())->setCacheTags($this->getPluginDefinition()['discoveryCacheTags']),
          );
        }
      }

      // Collect the 'resolved' values for all SDC props, to generate a preview
      // ("default markup").
      if ($default_resolved->value !== NULL) {
        $default_props_for_default_markup[$prop_name] = $default_resolved;
      }
      // Track those SDC props without a 'resolved' value (because an example
      // value is missing, which is allowed for optional SDC props), because it
      // will still be necessary to generate the necessary 'source' information
      // for them (to send to ComponentInstanceForm).
      else {
        $unpopulated_props_for_default_markup[$prop_name] = NULL;
      }

      // Gather the information that the client will pass to the server to
      // generate a form.
      // @see \Drupal\canvas\Form\ComponentInstanceForm
      $field_data[$prop_name] = [
        'required' => \in_array($prop_name, $this->getMetadata()->schema['required'] ?? [], TRUE),
        'jsonSchema' => self::simplifySchemaForAjvClient($prop_shape->resolvedSchema),
      ] + \array_diff_key($default_static_prop_source->toArray(), \array_flip(['value']));
      if ($default_resolved->value !== NULL) {
        $field_data[$prop_name]['default_values']['source'] = $default_source_value;
        $field_data[$prop_name]['default_values']['resolved'] = $default_resolved->value;
      }

      // Now that the JSON schema is available, generate the final resolved
      // example value (with relative URLs rewritten), if needed for this prop.
      if (self::exampleValueRequiresEntity($storable_prop_shape) && $default_resolved->value !== NULL) {
        $default_props_for_default_markup[$prop_name] = (new DefaultRelativeUrlPropSource(
          value: $default_resolved->value,
          jsonSchema: $field_data[$prop_name]['jsonSchema'],
          componentId: $component->id(),
        ))->evaluate(NULL, is_required: FALSE);
        $field_data[$prop_name]['default_values']['resolved'] = $default_props_for_default_markup[$prop_name]->value;
      }

      // Build transforms from widget metadata.
      $field_widget_plugin_id = $prop_field_definitions[$prop_name]['field_widget'];
      $widget_definition = $this->fieldWidgetPluginManager->getDefinition($field_widget_plugin_id);
      if (!(\array_key_exists('canvas', $widget_definition) && \array_key_exists('transforms', $widget_definition['canvas']))) {
        throw new \LogicException(\sprintf(
          "Drupal Canvas determined the `%s` field widget plugin must be used to populate the `%s` prop on the `%s` component. However, no `canvas.transforms` metadata is defined on the field widget plugin definition. This makes it impossible for this widget to work. Please define the missing metadata. See %s for guidance.",
          $field_widget_plugin_id,
          $component->getComponentSource()->getSourceSpecificComponentId(),
          $prop_name,
          'https://git.drupalcode.org/project/canvas/-/raw/1.x/canvas.api.php?ref_type=heads',
        ));
      }
    }

    return [
      'source' => (string) $this->getSourceLabel(),
      'build' => $this->renderComponent(
        [self::EXPLICIT_INPUT_NAME => $default_props_for_default_markup],
        $component->getSlotDefinitions(),
        $component->uuid(),
        TRUE
      ),
      // Additional data only needed for SDCs.
      // @todo UI does not use any other metadata - should `slots` move to top level?
      'metadata' => ['slots' => $this->getSlotDefinitions()],
      'propSources' => $field_data,
      'transforms' => $transforms,
    ];
  }

  /**
   * Returns the source label for this component.
   *
   * @return \Drupal\Core\StringTranslation\TranslatableMarkup
   *   The source label.
   */
  abstract protected function getSourceLabel(): TranslatableMarkup;

  /**
   * Whether this storable prop shape needs a (referenceable) entity created.
   *
   * TRICKY: SDCs whose storable prop shape uses an entity reference CAN NOT
   * ever have a default value specified in their corresponding Component
   * config entity.
   *
   * It is in fact possible to transform the example value in the SDC into a
   * corresponding real (saved) entity in Drupal, but that would pollute the
   * data stored in Drupal (the nodes, the media, …) with what would be
   * perceived as a nonsensical value.
   *
   * To avoid this pollution, we allow such SDC props to not specify a default
   * value for its StorablePropShape stored in the Component config entity.
   * To offer an equivalently smooth experience, with the specified example
   * value, Canvas instead is able to generate valid values for rendering the
   * SDC using a transformed-at-runtime relative URL.
   *
   * Typical examples:
   * - an SDC prop accepting an image, i.e.
   *   `json-schema-definitions://canvas.module/image`. But other
   * - an SDC prop accepting a URL for a link, i.e.
   *   `type: string, format: uri-reference`
   *
   * This is only necessary for URL-shaped props, because URLs must be
   * resolvable (by the browser), and for a relative URL to be resolvable it
   * must be rewritten for the current site. By contrast, other prop shapes
   * work in isolation.
   *
   * @see \Drupal\canvas\PropSource\DefaultRelativeUrlPropSource
   * @see \Drupal\canvas\ComponentSource\UrlRewriteInterface
   */
  public static function exampleValueRequiresEntity(StorablePropShape $storable_prop_shape): bool {
    if ($storable_prop_shape->fieldTypeProp instanceof ReferencePropExpressionInterface) {
      return TRUE;
    }

    if ($storable_prop_shape->fieldTypeProp instanceof FieldTypePropExpression) {
      return self::fieldTypePropExpressionExampleRequiresEntity($storable_prop_shape->fieldTypeProp) ?? FALSE;
    }

    \assert($storable_prop_shape->fieldTypeProp instanceof ObjectPropExpressionInterface);
    foreach ($storable_prop_shape->fieldTypeProp->getObjectExpressions() as $sub_expr) {
      if ($sub_expr instanceof ReferencePropExpressionInterface) {
        return TRUE;
      }

      // If this is a field property that computes the combination of
      // multiple other field properties, then this property may actually
      // also be relying on a (referenced) entity.
      // @see \Drupal\canvas\Plugin\DataType\ComputedUrlWithQueryString
      // @todo Consider dropping this in favor of adding adapter support in https://www.drupal.org/project/canvas/issues/3464003
      \assert($sub_expr instanceof FieldTypePropExpression);
      $indirectly_uses_entity = self::fieldTypePropExpressionExampleRequiresEntity($sub_expr);
      if ($indirectly_uses_entity === NULL) {
        continue;
      }
      if ($indirectly_uses_entity === TRUE) {
        return TRUE;
      }
    }
    return FALSE;
  }

  private static function fieldTypePropExpressionExampleRequiresEntity(FieldTypePropExpression $field_type_prop): ?bool {
    $property = TypedDataHelper::conjureFieldItemObject($field_type_prop->fieldType)->getProperties(TRUE)[$field_type_prop->propName] ?? NULL;
    \assert($property !== NULL);
    // Detect if this is a field property relying on other properties.
    if (!$property instanceof DependentPluginInterface) {
      return NULL;
    }
    return EntityFieldPropSourceMatcher::propertyDependsOnReferencedEntity($property->getDataDefinition());
  }

  /**
   * {@inheritdoc}
   */
  public function clientModelToInput(string $component_instance_uuid, Component $component, array $client_model, ?FieldableEntityInterface $host_entity, ?ConstraintViolationListInterface $violations = NULL): array {
    $props = [];

    $required_props = $this->getExplicitInputDefinitions()['required'];
    foreach (($client_model['source'] ?? []) as $prop => $prop_source) {
      $is_required_prop = \in_array($prop, $required_props, TRUE);
      // The client should always provide a resolved value when providing a
      // corresponding source but may not.
      $prop_value = $client_model['resolved'][$prop] ?? NULL;
      $is_static_prop_source = str_starts_with($prop_source['sourceType'] ?? '', PropSource::getTypePrefix(StaticPropSource::class));
      try {
        // Valueless prop, for the case where an example is provided that cannot
        // be be expressed as/stored in the field type in the matched
        // `StaticPropSource`. This is true for any example values that must be
        // transformed into browser-resolvable URLs, rather than component
        // -relative URLs: links, image URLs, video URLs, etc.
        // These example values are used both in Canvas's preview and when
        // rendering the live site. The Content Author must be given the
        // opportunity to specify a value different from the example. But both
        // are powered by different prop sources:
        // - actual values specified by the Content Creator are represented in
        //   `StaticPropSource`s
        // - example values (of this very specific nature that a URL rewrite is
        //   needed) specified by the Component Developer are represented in
        //   `DefaultRelativeUrlPropSource`s
        // Note: example values that *can* be stored in the field type powering
        // the `StaticPropSource`, are and must be stored in there — those would
        // never hit this edge case.
        // This happens when the Content Creator instantiates a component with a
        // video/image prop (required or optional) that has a default value, and
        // no value is specified in the generated field widget, when either:
        // - the component is freshly instantiated; no value was specified yet
        // - the prop's field widget has had its value erased by the Content
        //   Creator (e.g. removed the image picked from the media library)
        // In the first case, fall back to `DefaultRelativeUrlPropSource`.
        // In the second case (user explicitly removed the value), respect user
        // intent and do NOT fall back to the default for optional props.
        // @see \Drupal\canvas\PropSource\DefaultRelativeUrlPropSource
        // @see ::exampleValueRequiresEntity()
        if ($is_static_prop_source && $this->hasDefaultRelativeUrlExample($prop)) {
          // Detect 2 possible `resolved` values from the client model:
          // 1. the empty array
          // 2. an exact match for what's in the client-side info
          // Ignore these and fall back fall back to the example value stored
          // in the component itself, but again: only if the user intent is to
          // populate this using a StaticPropSource: otherwise the default URL
          // would override the (potentially empty!) resolved value of a
          // DynamicPropSource.
          // @see ::getClientSideInfo()
          $client_side_info = $this->getClientSideInfo($component);
          \assert(isset($client_side_info['propSources'][$prop]['jsonSchema']));
          // When the client sends an explicit `value` key in the prop source
          // that does not match the default `source` value in the client-side
          // info,it indicates user intent (either setting or removing a
          // value).
          // If the value is empty AND the prop is optional AND the client
          // explicitly sent a value key, respect the user's deletion intent
          // and do NOT fall back to the default example value.
          $user_explicitly_set_value = \array_key_exists('value', $prop_source) && $prop_source['value'] !== $client_side_info['propSources'][$prop]['default_values']['resolved'];
          if ($user_explicitly_set_value && (!$is_required_prop) && empty($prop_value)) {
            // User explicitly removed the value from an optional prop.
            // Store the empty StaticPropSource value to persist the user's
            // deletion intent across page reloads. This ensures the default
            // image doesn't reappear after refresh/publish.
            $empty_static_prop_source = $this->getDefaultStaticPropSource($prop, FALSE);
            \assert($empty_static_prop_source->fieldItemList->isEmpty());
            $props[$prop] = $this->collapse($empty_static_prop_source, $prop);
            \assert($props[$prop] === NULL);
            continue;
          }
          elseif (empty($prop_value) || $prop_value == $client_side_info['propSources'][$prop]['default_values']['resolved']) {
            $props[$prop] = $this->getDefaultRelativeUrlPropSource($component->id(), $prop)->toArray();
            continue;
          }
        }

        // @see PropSourceComponent type-script definition.
        // @see EvaluatedComponentModel type-script definition.
        // For static props undo what ::inputToClientModel() did: restore the
        // omitted `'value'` in cases where it is the same as the source value.
        if ($is_static_prop_source && !\array_key_exists('value', $prop_source)) {
          $prop_source['value'] = $prop_value;
        }
        // Required integer/float static props must never be stored with a NULL
        // value: the numeric input in the UI defaults 0 when the value is
        // empty and the prop is required. Mirror that behavior here so that
        // rendering always receives a valid numeric value instead of NULL,
        // which would cause an InvalidComponentException.
        // @see https://www.drupal.org/project/canvas/issues/3583639
        if ($is_required_prop && ($prop_source['value'] ?? NULL) === NULL && $is_static_prop_source) {
          $field_type = $this->configuration['prop_field_definitions'][$prop]['field_type'] ?? NULL;
          if (\in_array($field_type, ['integer', 'float'], TRUE)) {
            $prop_source['value'] = 0;
          }
        }
        $source = PropSource::parse($prop_source);
        if ($source instanceof EntityFieldPropSource) {
          if ($host_entity === NULL) {
            throw new \InvalidArgumentException('A host entity is required to set entity field prop sources.');
          }
          $source->expression->validateSupport($host_entity);
          $props[$prop] = $this->collapse($source, $prop);
          continue;
        }
        // Make sure we can evaluate this prop source with the passed values.
        // Cacheability does not matter here: requests containing a client model
        // do not need cached responses: the client model changes rapidly.
        $evaluated = $source->evaluate($host_entity, $is_required_prop)->value;

        // Optional component props that evaluate to nothing can be omitted:
        // storing these would be a waste of storage space.
        if ($source instanceof StaticPropSource) {
          $prop_evaluates_to_nothing = match ($source->getCardinality()) {
            // Nothing for single-cardinality prop: NULL evaluation result.
            1 => $evaluated === NULL,
            // Nothing for multi-cardinality prop: empty result.
            default => $source->isEmpty(),
          };
          if (!$is_required_prop && $prop_evaluates_to_nothing) {
            continue;
          }
        }

        // Required string component props that are completely free-form (so:
        // without a non-zero `minLength`, without a `format` or `pattern`) that
        // evaluate to '' must be retained: while the empty string is NOT
        // considered a valid value, this is the fallback behavior Canvas opts
        // for to enhance the user experience: it allows a component to render
        // even at the point in time where a Content Author has *emptied* the
        // string input, as they're thinking about what string they do want.
        // ⚠️ This won't work for components whose logic specifically checks for
        // an empty string and refuses to render then.
        if ($is_required_prop && $evaluated === '' && PropShape::isPlainOrRichProse($this->getExplicitInputDefinitions()['shapes'][$prop])) {
          // Confirm that *if* this weren't special-cased, that this would
          // indeed enter the next branch, which would cause it to be skipped.
          // @todo Consider adding a new `GracefulDegradationPropSource` to
          // encapsulate this similarly to `DefaultRelativeUrlPropSource`.
          \assert(!$source instanceof StaticPropSource || ($source->fieldItemList->count() > 0 && $source->fieldItemList->isEmpty()));
        }
        // 💡 Automatically inform developers of missing client-side transforms,
        // which is the most likely explanation for a value sent by the Canvas
        // UI not being accepted by the field type. However, gracefully degrade
        // and log a deprecation error.
        // @see https://en.wikipedia.org/wiki/Robustness_principle
        elseif ($source instanceof StaticPropSource && $source->fieldItemList->count() > 0 && $source->fieldItemList->isEmpty()) {
          // @todo Investigate in https://www.drupal.org/project/canvas/issues/3535024, and preferably add extra guardrails and convert this to an exception
          // @phpcs:ignore Drupal.Semantics.FunctionTriggerError.TriggerErrorTextLayoutRelaxed
          @trigger_error(\sprintf('Client-side transformation for the `%s` prop failed: `%s` provided, but the %s data type logic considers it to be empty, hence indicating a mismatch.', $prop, json_encode($prop_value), $source->getSourceType()), E_USER_DEPRECATED);
          continue;
        }
      }
      catch (\OutOfRangeException) {
        // If this is a required property without a value, we can leave
        // subsequent validation to bubble up any errors.
        // @see \Drupal\canvas\PropExpressions\StructuredData\Evaluator::doEvaluate()
        continue;
      }
      $props[$prop] = $this->collapse($source, $prop);
    }

    // Uphold the guarantee that every required prop appears in the result
    // when the UI removes the prop key from 'source' entirely (e.g. via a
    // "Remove" action), so the foreach loop above never processes it.
    // Without this, ::buildComponentInstanceForm() would fail with an
    // assertion error and return a 500 instead of gracefully rendering the
    // form so that validation can surface a proper user-facing error message.
    // For integer/float field types the stored value is 0 (not NULL) to
    // mirror what the numeric UI input produces and avoid an
    // InvalidComponentException during preview rendering.
    // Note: the case where the client sends value=null for a required
    // integer/float prop is handled earlier in this method, before parsing.
    // @see ::buildComponentInstanceForm()
    // @see https://www.drupal.org/project/canvas/issues/3583639
    foreach ($required_props as $required_prop) {
      if (
        !\array_key_exists($required_prop, $props)
        && \array_key_exists($required_prop, $this->configuration['prop_field_definitions'] ?? [])
        && \in_array(
          $this->configuration['prop_field_definitions'][$required_prop]['field_type'] ?? NULL,
          ['integer', 'float'],
          TRUE
        )
      ) {
        // Default to 0 so rendering receives a valid numeric value.
        $props[$required_prop] = $this->collapse($this->uncollapse(0, $required_prop), $required_prop);
      }
    }

    return $props;
  }

  public function optimizeExplicitInput(array $values): array {
    foreach ($values as $prop => $input) {
      // Every input for a component instance of this ComponentSource plugin
      // base class MUST be a PropSourceBase, which all are stored as arrays.
      // @see \Drupal\canvas\PropSource\PropSourceBase::toArray()
      if (!\is_array($input) || !\array_key_exists('sourceType', $input)) {
        // The inputs have already been stored collapsed. Prove using assertions
        // (which does not have a production performance impact).
        \assert($this->uncollapse($input, $prop) instanceof StaticPropSource);
        \assert($this->uncollapse($input, $prop)->hasSameShapeAs($this->getDefaultStaticPropSource($prop, FALSE)));
        continue;
      }
      // phpcs:ignore
      /** @var PropSourceArray $input */
      $source = PropSource::parse($input);

      // For static prop sources, the requirements are more strict: to ensure it
      // is technically viable to provide update paths for component instances
      // that are populated by StaticPropSources, require every
      // instance to comply with the default static prop source for the version
      // of the Component entity that this component instance uses.
      // @see https://www.drupal.org/i/3463996
      if ($source instanceof StaticPropSource) {
        $default_source = $this->getDefaultStaticPropSource($prop, FALSE);
        if (!$source->hasSameShapeAs($default_source)) {
          throw new InvalidComponentInputsPropSourceException(\sprintf(
            "The shape of prop %s of component %s has the following shape: '%s', but must match the default, which is '%s'.",
            $prop,
            $this->getPluginId() . '.' . $this->getSourceSpecificComponentId(),
            json_encode(array_diff_key($source->toArray(), array_flip(['value']))),
            json_encode(array_diff_key($default_source->toArray(), array_flip(['value']))),
          ));
        }
      }
      $values[$prop] = $this->collapse($source, $prop);
    }
    return $values;
  }

  /**
   * Collapse prop source for storage whenever possible.
   *
   * StaticPropSources are conjured fields, which require a lot of metadata to
   * be known: field type, storage settings, instance settings and expression.
   *
   * When a StaticPropSource is being stored (to populate some component prop),
   * it MUST match the metadata in the `prop_field_definitions` for this
   * component instance's referenced version of the Component config entity.
   * This significantly reduces the amount of data stored, and increases
   * consistency, simplifying update paths.
   *
   * @param \Drupal\canvas\PropSource\PropSourceBase $source
   *
   * @return OptimizedExplicitInput|PropSourceArray
   *   Either:
   *   - the collapsed prop source storage representation, which means either a
   *     scalar or an array without a `sourceType` key
   *   - the uncollapsed prop source storage representation, which means this
   *     will be an array with a `sourceType` key.
   *   Note that EVERY `StaticPropSource` must be collapsed, only other types of
   *   prop sources (such as `DynamicPropSource` and `HostEntityUrlPropSource`)
   *   are allowed to be the latter.
   *
   * @see ::uncollapse()
   */
  private function collapse(PropSourceBase $source, string $prop_name): mixed {
    // @todo Simplify this to just `if ($source instanceof StaticPropSource && $source->hasSameShapeAs($this->getDefaultStaticPropSource($prop_name))) { return $source->getValue(); }` in https://www.drupal.org/project/canvas/issues/3532414
    if ($source instanceof StaticPropSource) {
      try {
        $default_source = $this->getDefaultStaticPropSource($prop_name, FALSE);
        if (!$source->hasSameShapeAs($default_source)) {
          throw new \LogicException(\sprintf(
            "The prop %s of component %s has the following static prop source: '%s', but must match the default, which is '%s'. This prop source should be just: '%s'.",
            $prop_name,
            $this->getPluginId() . '.' . $this->getSourceSpecificComponentId(),
            json_encode(array_diff_key($source->toArray(), array_flip(['value']))),
            json_encode(array_diff_key($default_source->toArray(), array_flip(['value']))),
            json_encode($source->getValue()),
          ));
        }
        return $source->getValue();
      }
      catch (\OutOfRangeException) {
        // TRICKY: https://www.drupal.org/node/3500386 and its test coverage
        // assume that even auto-saves of code components can have their props
        // appear. This never really made sense, but especially no longer since
        // we introduced component versions. It never made sense though, because
        // no entry would exist in `prop_field_definitions` for the code
        // component, meaning no widget would ever have appeared.
        return $source->toArray();
      }
    }
    return $source->toArray();
  }

  /**
   * Simplify JSON Schema keys recursively from a schema array.
   *
   * Keys like `meta:enum` and `x-translation-context` are valid JSON Schema
   * extensions in SDC component definitions, $id is valid JSON Schema, but
   * be remove them before sending the schema to the client, as we don't want
   * to expose our canvas/schema.json (or other module defined ones) to the UI.
   *
   * @param array<string, mixed> $schema
   *
   * @return array<string, mixed>
   */
  protected static function simplifySchemaForAjvClient(array $schema): array {
    // Strip `id`/`$id` injected by justinrainbow/json-schema when resolving
    // schema `$ref`s. It would cause duplicate definitions, as Ajv has no
    // way to resolve json-schema-definitions:// based on modules defined
    // schema.json files.
    // @see \Drupal\canvas\PropShape\PropShape::normalizePropSchema()
    // @see ui/src/utils/ajv.ts
    $keys_to_remove = ['meta:enum', 'x-translation-context', 'id', '$id'];
    $schema = array_diff_key($schema, array_flip($keys_to_remove));
    foreach ($schema as $key => $value) {
      if (\is_array($value)) {
        $schema[$key] = self::simplifySchemaForAjvClient($value);
      }
    }
    return $schema;
  }

  /**
   * Uncollapses a (collapsed or not) prop source.
   *
   * @param OptimizedExplicitInput|PropSourceArray $value
   * @param string $prop_name
   *
   * @return \Drupal\canvas\PropSource\PropSourceBase
   *
   * @see ::collapse()
   */
  private function uncollapse(mixed $value, string $prop_name): PropSourceBase {
    if (!\is_array($value) || !\array_key_exists('sourceType', $value)) {
      return $this->getDefaultStaticPropSource($prop_name, validate_prop_name: FALSE)->withValue($value, allow_empty: TRUE);
    }
    // phpcs:ignore
    /** @var PropSourceArray $value */
    return PropSource::parse($value);
  }

}
