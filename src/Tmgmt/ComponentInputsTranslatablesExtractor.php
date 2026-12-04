<?php

declare(strict_types=1);

namespace Drupal\canvas\Tmgmt;

use Drupal\canvas\Config\Schema\ComponentInputsMapping;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\ComponentInterface;
use Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentInstanceInputsConfigSchemaGenerator;
use Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase;
use Drupal\canvas\PropSource\StaticPropSource;
use Drupal\Component\Utility\NestedArray;
use Drupal\Core\Config\Schema\ConfigSchemaDiscovery;
use Drupal\Core\Config\Schema\Mapping;
use Drupal\Core\Config\Schema\Sequence;
use Drupal\Core\Config\Schema\TypedConfigInterface;
use Drupal\Core\Config\StorageInterface;
use Drupal\Core\Config\TypedConfigManagerInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Extension\ModuleHandlerInterface;
use Drupal\Core\Field\TypedData\FieldItemDataDefinitionInterface;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Drupal\Core\TypedData\DataDefinitionInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * Extracts translatable data from component inputs for TMGMT.
 *
 * Translates component inputs into typed config and leverages translation
 * meta-data from config schema to identify translatable data.
 */
final class ComponentInputsTranslatablesExtractor {

  /**
   * Internal placeholder for component inputs that are empty in the source.
   *
   * TMGMT's Data::flatten() strips empty strings, so the extracted #text for
   * an empty optional input must be non-empty for the input to be offered for
   * translation at all. The sentinel is never shown to translators: the
   * review form blanks it on output, and if a translator plugin passes it
   * through as a "translation", the field processor discards it instead of
   * storing it.
   *
   * @see \Drupal\canvas\Hook\TmgmtHooks::tmgmtDataItemTextOutputAlter()
   * @see \Drupal\canvas\Tmgmt\ComponentTreeFieldProcessor::setTranslations()
   */
  public const string EMPTY_SENTINEL = '∅';

  /**
   * Config schema definitions as discovered and altered, but not resolved.
   *
   * @var array<string, array<string, mixed>>|null
   *
   * @see ::getUnresolvedSchemaDefinition()
   */
  private ?array $unresolvedSchemaDefinitions = NULL;

  public function __construct(
    private readonly TypedConfigManagerInterface $typedConfigManager,
    private readonly EntityTypeManagerInterface $entityTypeManager,
    #[Autowire(service: 'config.storage.schema')]
    private readonly StorageInterface $schemaStorage,
    private readonly ModuleHandlerInterface $moduleHandler,
  ) {
  }

  /**
   * Gets a config schema definition as specified, before type resolution.
   *
   * TypedConfigManager::getDefinitions() cannot be used for this: core
   * rewrites a definition in place the first time its type is resolved (the
   * base type's definition is merged in and the `type` key is removed). So
   * `field.value.text` reads as `type: text_format` only until anything in
   * the request has resolved it; afterwards it has no `type` at all, and a
   * definition without a `type` builds a Mapping with a plain DataDefinition.
   *
   * This repeats what TypedConfigManager::findDefinitions() does before
   * resolution: discovery plus the `config_schema_info` alter, so alters such
   * as ConfigTranslationHooks::configSchemaInfoAlter() are honored.
   *
   * @param string $type
   *   The config schema type name, e.g. `field.value.text`.
   *
   * @return array<string, mixed>|null
   *   The definition as specified in config schema YAML and altered by
   *   hook_config_schema_info_alter(), or NULL if there is none.
   *
   * @see \Drupal\Core\Config\TypedConfigManager::getDefinitionWithReplacements()
   * @see \Drupal\canvas\Hook\ConfigTranslationHooks::configSchemaInfoAlter()
   */
  private function getUnresolvedSchemaDefinition(string $type): ?array {
    if ($this->unresolvedSchemaDefinitions === NULL) {
      $definitions = (new ConfigSchemaDiscovery($this->schemaStorage))->getDefinitions();
      $this->moduleHandler->alter('config_schema_info', $definitions);
      $this->unresolvedSchemaDefinitions = $definitions;
    }
    return $this->unresolvedSchemaDefinitions[$type] ?? NULL;
  }

  /**
   * {@inheritdoc}
   */
  public function extractTranslatables(TypedConfigInterface|Mapping|Sequence $schema, array $config_data, string $base_key = ''): array {
    if (!$schema instanceof ComponentInputsMapping) {
      return $this->extractTranslatablesOptionallyIncludingEmpty($schema, $config_data, $base_key, include_empty: FALSE);
    }

    // Per `type: canvas.component_tree_node`, some keys must definitely exist,
    // assert the ones that this class needs.
    $parent = $schema->getParent();
    $component_instance = $parent?->getValue();
    \assert(\is_array($component_instance)
      && \array_key_exists('component_id', $component_instance)
      && \array_key_exists('component_version', $component_instance)
      && \array_key_exists('inputs', $component_instance));
    $component_id = $component_instance['component_id'];
    $component_version = $component_instance['component_version'];

    $component = $this->entityTypeManager->getStorage(Component::ENTITY_TYPE_ID)->load($component_id);
    if (!$component instanceof ComponentInterface) {
      return $this->extractTranslatablesOptionallyIncludingEmpty($schema, $config_data, $base_key, include_empty: FALSE);
    }
    $component_source = $component->loadVersion($component_version)->getComponentSource();
    if (!$component_source instanceof JsonSchemaPropsComponentSourceBase) {
      $translatables = $this->extractTranslatablesOptionallyIncludingEmpty($schema, $config_data, $base_key, include_empty: FALSE);
      // The parent logic is brittle: it accepts anything translatable and
      // assumes it contains a single string. That's not true for a translatable
      // `type: ignore`, for example. This then crashes TMGMT later. Work around
      // that naïve, brittle logic in TMGMT.
      // @todo Remove after fixing upstream in https://www.drupal.org/project/tmgmt/issues/3601246
      $translatables = NestedArray::filter($translatables, function ($needle) {
        if (!\is_array($needle)) {
          return TRUE;
        }
        if (!\array_key_exists('#text', $needle)) {
          return TRUE;
        }
        return !\is_array($needle['#text']);
      });
      return $translatables;
    }

    // TRICKY: note that $schema is a ComponentInputsMapping, which this then
    // essentially ignores. This generates a different `type: mapping`
    // definition: one that corresponds to the concrete `field.value.*`s used
    // by the props populated by StaticPropSources in the default translation
    // (and `type: ignore`s for any props populated by any other kind of prop
    // source).
    // The prop set comes from the *versioned* prop field definitions — like
    // the generated config schema mapping, never from the live
    // implementation's JSON Schema, which cannot describe the component
    // version this instance references. Any populated input without a field
    // definition still gets a (non-translatable) `type: ignore` entry.
    // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentInstanceInputsConfigSchemaGenerator::getConfigSchemaMapping()
    $concrete_schema = [
      'type' => 'mapping',
    ];
    $prop_field_definitions = $component_source->getConfiguration()['prop_field_definitions'] ?? [];
    foreach (\array_keys($prop_field_definitions + $config_data) as $prop_name) {
      $value = $config_data[$prop_name] ?? NULL;
      // The literals of an adapted prop source that visitors read, in a prop
      // that is translatable: the same as in the generated config schema.
      // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentInstanceInputsConfigSchemaGenerator::refineForInstance()
      if (\array_key_exists($prop_name, $prop_field_definitions) && $component_source->isExplicitInputTranslatable($prop_name)) {
        $adapted = JsonSchemaPropsComponentInstanceInputsConfigSchemaGenerator::describeAdaptedPropSource(
          $value,
          fn (StaticPropSource $literal, array $raw_literal, TranslatableMarkup $label): array => $this->buildConcreteSchemaFromStaticPropSource($literal, TRUE, (string) $label),
        );
        if ($adapted !== NULL) {
          $concrete_schema['mapping'][$prop_name] = $adapted + [
            'label' => $component_source->getMetadata()->schema['properties'][$prop_name]['title'] ?? $prop_name,
          ];
          continue;
        }
      }
      if (!JsonSchemaPropsComponentInstanceInputsConfigSchemaGenerator::isStaticPropSource($value)) {
        // No need to translate non-static prop sources.
        $concrete_schema['mapping'][$prop_name] = [
          'type' => 'ignore',
          'label' => $component_source->getMetadata()->schema['properties'][$prop_name]['title'] ?? $prop_name,
        ];
        continue;
      }
      $concrete_schema['mapping'][$prop_name] = $this->buildConcreteSchemaFromPropSource($prop_name, $component_source);
    }

    // Ensure optional component inputs not populated in the default translation
    // are still present with a NULL value in $config_data. This is necessary
    // because TypedConfig's ArrayElement::getAllKeys() only returns keys
    // present in the data, silently skipping schema-defined keys with no
    // corresponding data.
    // @see \Drupal\canvas\ConfigTranslation\CanvasComponentTreeItemInputsMappingFormElement::ensureOmittedOptionalInputsAreTranslatable()
    // @see \Drupal\Core\Config\Schema\ArrayElement::getAllKeys()
    foreach ($concrete_schema['mapping'] ?? [] as $prop_name => $prop_schema) {
      if (\array_key_exists($prop_name, $config_data)) {
        continue;
      }
      // Pretend this config property path is populated by NULL, to allow
      // generating a TMGMT translatable.
      $config_data[$prop_name] = NULL;
    }

    $name = $schema->getName();
    if (\is_int($name)) {
      $name = (string) $name;
    }
    $concrete_element = $this->typedConfigManager->create($this->typedConfigManager->buildDataDefinition($concrete_schema, $config_data, $name, $parent), $config_data, $name, $parent);
    \assert($concrete_element instanceof TypedConfigInterface);
    return $this->extractTranslatablesOptionallyIncludingEmpty($concrete_element, $config_data, $base_key);
  }

  /**
   * Build a concrete config schema from a static prop source.
   *
   * @param string $prop_name
   *   Prop name.
   * @param \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase $component_source
   *   Component source.
   *
   * @return array
   *   Concrete schema definition for the prop.
   */
  private function buildConcreteSchemaFromPropSource(string $prop_name, JsonSchemaPropsComponentSourceBase $component_source): array {
    $label = $component_source->getMetadata()->schema['properties'][$prop_name]['title'] ?? $prop_name;
    try {
      $static_prop_source = $component_source->getDefaultStaticPropSource($prop_name, FALSE);
    }
    catch (\OutOfRangeException) {
      return [
        'type' => 'ignore',
        'label' => $label,
      ];
    }
    // A single stored property collapses to a scalar value. Decide whether it
    // is translatable with the SAME rule the config schema generator uses —
    // derived from this component *version's* stored prop field definitions,
    // not the live implementation — so TMGMT never offers an input the
    // generated config schema would reject on save (and vice versa).
    // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase::isExplicitInputTranslatable()
    return $this->buildConcreteSchemaFromStaticPropSource($static_prop_source, $component_source->isExplicitInputTranslatable($prop_name), $label);
  }

  /**
   * Build a concrete config schema for the value of a static prop source.
   *
   * @param \Drupal\canvas\PropSource\StaticPropSource $static_prop_source
   *   The static prop source: the default one of a prop, or a literal in an
   *   input of an adapted prop source.
   * @param bool $is_translatable
   *   Whether a value that collapses to a scalar is translatable.
   * @param string $label
   *   The label.
   *
   * @return array
   *   Concrete schema definition for the value.
   */
  private function buildConcreteSchemaFromStaticPropSource(StaticPropSource $static_prop_source, bool $is_translatable, string $label): array {
    $concrete_schema = [
      'type' => 'ignore',
      'label' => $label,
    ];
    $field_type = $static_prop_source->fieldItemList->getFieldDefinition()->getType();
    $cardinality = $static_prop_source->getCardinality();
    // Use the unresolved definition, this preserves the originally specified
    // config schema type, such as `type: text_format`. That is necessary to
    // set #format on a TMGMT translatable when appropriate to trigger the
    // loading of CKEditor 5 in a TMGMT job item form.
    $prop_field_definition_raw = $this->getUnresolvedSchemaDefinition(\sprintf('field.value.%s', $field_type));
    if ($prop_field_definition_raw === NULL) {
      return $concrete_schema;
    }

    // The number of non-computed stored properties on the field item — not the
    // count of `field.value.*` mapping keys — determines the runtime shape of
    // the stored value. StaticPropSource::denormalizeValue() collapses a
    // single-property field item to a scalar and keeps a multi-property one as
    // a mapping, so the generated schema must follow the stored-property count.
    // @see \Drupal\canvas\PropSource\StaticPropSource::denormalizeValue()
    $item_definition = $static_prop_source->fieldItemList->getItemDefinition();
    \assert($item_definition instanceof FieldItemDataDefinitionInterface);
    $stored_prop_count = \count(\array_filter(
      $item_definition->getPropertyDefinitions(),
      fn(DataDefinitionInterface $def) => !$def->isComputed(),
    ));

    if ($stored_prop_count === 1) {
      // A single stored property collapses to a scalar value. A
      // single-stored-property field reachable by a translatable shape is
      // always a plain string — rich text (value+format) and URI-esque strings
      // (link: uri+title+options) are multi-property field types — hence the
      // collapsed scalar is `type: label`.
      // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase::collapse()
      if (!$is_translatable) {
        // Leave $concrete_schema as `type: ignore`: not translatable.
        return $concrete_schema;
      }
      // `type: label` is translatable; cardinality decides scalar vs sequence.
      if ($cardinality === 1) {
        $concrete_schema['type'] = 'label';
        return $concrete_schema;
      }
      $concrete_schema['type'] = 'sequence';
      $concrete_schema['sequence']['type'] = 'label';
      return $concrete_schema;
    }

    // Multiple stored properties keep the raw `field.value.*` definition, so
    // per-property `translatable` flags (e.g. a link's `uri`, a text field's
    // `value` vs `format`) and richer types (e.g. `text_format`) are preserved.
    if ($cardinality === 1) {
      return $prop_field_definition_raw;
    }
    // Multi-cardinality AND multiple stored properties.
    $concrete_schema['type'] = 'sequence';
    $concrete_schema['sequence'] = $prop_field_definition_raw;
    return $concrete_schema;
  }

  /**
   * Extracts translatables, including unpopulated optional component inputs.
   *
   * Unlike DefaultConfigProcessor::extractTranslatables(), this does NOT skip
   * values where empty($config_data[$key]) is TRUE. This allows optional props
   * that are not populated in the default translation to still be presented to
   * the translator — because a translation may legitimately want to provide a
   * value even when the source language leaves it empty.
   *
   * This ensures optional props that are not populated in the default
   * translation (e.g. English) can still receive a translation (e.g. French).
   *
   * @param \Drupal\Core\Config\Schema\TypedConfigInterface|\Drupal\Core\Config\Schema\Mapping|\Drupal\Core\Config\Schema\Sequence $schema
   *   The schema element.
   * @param array $config_data
   *   The configuration data.
   * @param string $base_key
   *   The base key.
   *
   * @return array
   *   The extracted translatable data structure.
   */
  private function extractTranslatablesOptionallyIncludingEmpty(TypedConfigInterface|Mapping|Sequence $schema, array $config_data, string $base_key = '', bool $include_empty = TRUE): array {
    $data = [];
    foreach (self::getElementsInDefinitionOrder($schema) as $key => $element) {
      // @phpstan-ignore-next-line isset.variable
      $element_key = isset($base_key) ? "$base_key.$key" : $key;
      $definition = $element->getDataDefinition();
      if ($element instanceof Mapping || $element instanceof Sequence) {
        $sub_data = $this->extractTranslatables($element, $config_data[$key] ?? [], $element_key);
        if ($sub_data) {
          $data[$key] = $sub_data;
          $data[$key]['#label'] = $definition->getLabel();
        }
      }
      else {
        // TRICKY: Forcing TMGMT to allow translating an unpopulated optional
        // Canvas component input in the default translation's component
        // instance is a complex undertaking.
        // 1. Falling back to the empty string for an unpopulated component
        //    input does correctly generate a TMGMT translatable.
        // 2. But then the TMGMT UI omits it anyway, due to how TMGMT's
        //    flattening strips empty strings.
        // Only viable solution: generate a TMGMT translatable that is NOT the
        // empty string. This code opts for `∅`, which is the Unicode character
        // for "empty set".
        // @see \Drupal\tmgmt_config\DefaultConfigProcessor::extractTranslatables()
        // @see \Drupal\tmgmt_config\Plugin\tmgmt\Source\ConfigSource::getData()
        // @see \Drupal\tmgmt\Data::flatten()
        // @see \Drupal\tmgmt_config\DefaultConfigProcessor::extractTranslatables()
        // @phpstan-ignore-next-line offsetAccess.nonOffsetAccessible
        if (!isset($definition['translatable']) || !isset($definition['type']) && !$include_empty && empty($config_data[$key])) {
          continue;
        }
        if (empty($config_data[$key])) {
          if (self::isComponentInstanceInputs($schema)) {
            // Customized behavior, to allow translating optional component
            // props not populated in the default translation.
            $config_data[$key] = self::EMPTY_SENTINEL;
          }
          else {
            // Same behavior as the parent implementation.
            continue;
          }
        }
        $data[$key] = [
          '#label' => $definition['label'],
          '#text' => $config_data[$key],
          '#translate' => TRUE,
        ];
        // TMGMT's DefaultConfigProcessor never sets `#format`, only TMGMT's
        // DefaultFieldProcessor does. Hence TMGMT's config translation support
        // never shows a CKEditor 5 instance when appropriate. This fixes that,
        // by setting the `#format` that TMGMT's job item form looks for.
        // @see \Drupal\tmgmt\Form\JobItemForm::buildTranslation()
        // @see \Drupal\canvas\Hook\ConfigTranslationHooks::configSchemaInfoAlter()
        // @todo Remove after fixing upstream in https://www.drupal.org/project/tmgmt/issues/3601476
        if ($schema->getDataDefinition()->getDataType() === 'text_format') {
          \assert(\array_key_exists('format', $config_data));
          $data[$key]['#format'] = $config_data['format'];
        }
      }
    }
    return $data;
  }

  /**
   * Gets the elements of a schema element, in config schema order.
   *
   * Iterating a Mapping yields its elements in the order of the keys in its
   * data. For component inputs that is the order the database returns them
   * in, which varies by database: MySQL's `JSON` and PostgreSQL's `jsonb`
   * columns do not preserve the order of object keys. Follow the order in
   * which the mapping defines its keys instead, which for a component
   * instance's inputs is the order in which the component defines its props.
   * Keys in the data but not in the definition keep their order, at the end.
   *
   * @param \Drupal\Core\Config\Schema\TypedConfigInterface|\Drupal\Core\Config\Schema\Mapping|\Drupal\Core\Config\Schema\Sequence $schema
   *   The schema element.
   *
   * @return array<int|string, \Drupal\Core\TypedData\TypedDataInterface>
   *   The elements, keyed by key.
   */
  private static function getElementsInDefinitionOrder(TypedConfigInterface|Mapping|Sequence $schema): array {
    $elements = $schema->getElements();
    if (!$schema instanceof Mapping) {
      return $elements;
    }
    $definition = $schema->getDataDefinition();
    \assert($definition instanceof \ArrayAccess);
    $defined_keys = \array_keys($definition['mapping'] ?? []);
    return \array_replace(\array_intersect_key(\array_flip($defined_keys), $elements), $elements);
  }

  private static function isComponentInstanceInputs(TypedConfigInterface $data): bool {
    // A component instance's inputs are translatable directly under a
    // `canvas.component_tree_node`. This holds both for the concrete
    // `type: mapping` generated from a JsonSchemaPropsComponentSource AND for
    // the raw ComponentInputsMapping handled by the fallback paths in
    // ::extractTranslatables() (a Component that fails to load, or whose source
    // is not a JsonSchemaPropsComponentSourceBase, e.g. a block). In both cases
    // an empty but translatable input must still be offered for translation via
    // the `∅` placeholder: a value can legitimately be empty in the source
    // language yet translated to a non-empty value in the target language.
    // @see ::extractTranslatables()
    return $data->getParent()?->getDataDefinition()->getDataType() === 'canvas.component_tree_node';
  }

}
