<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Canvas\ComponentSource;

use Drupal\canvas\ComponentSource\ComponentInstanceInputsConfigSchemaGeneratorInterface;
use Drupal\canvas\ComponentSource\ComponentSourceInterface;
use Drupal\canvas\ConfigTranslation\CanvasAdaptedPropSourceFormElement;
use Drupal\canvas\ConfigTranslation\CanvasStaticPropSourceFieldWidget;
use Drupal\canvas\PropSource\AdaptedPropSource;
use Drupal\canvas\PropSource\PropSource;
use Drupal\canvas\PropSource\StaticPropSource;
use Drupal\Component\Utility\NestedArray;
use Drupal\config_translation\FormElement\PluralVariants;
use Drupal\Core\StringTranslation\TranslatableMarkup;

/**
 * @internal
 */
final readonly class JsonSchemaPropsComponentInstanceInputsConfigSchemaGenerator implements ComponentInstanceInputsConfigSchemaGeneratorInterface {

  /**
   * {@inheritdoc}
   */
  public function getConfigSchemaMapping(ComponentSourceInterface $component_source): array {
    \assert($component_source instanceof JsonSchemaPropsComponentSourceBase);
    // Build the mapping exclusively from the *versioned* prop field
    // definitions — never from the live implementation's JSON Schema
    // (`::getMetadata()`), which cannot describe past component versions. A
    // prop removed from (or modified in) the live implementation keeps its
    // schema mapping entry for the versions its instances reference —
    // otherwise their previously-valid stored inputs would become "'…' is not
    // a supported key".
    $prop_field_definitions = $component_source->getConfiguration()['prop_field_definitions'] ?? [];

    $mapping_definition = [];
    foreach ($prop_field_definitions as $prop_name => $prop_field_definition) {
      $mapping_definition[$prop_name] = [
        'type' => 'ignore',
      ];
      if (!($prop_field_definition['required'] ?? FALSE)) {
        $mapping_definition[$prop_name]['requiredKey'] = FALSE;
      }
      if ($component_source->isExplicitInputTranslatable($prop_name)) {
        $mapping_definition[$prop_name]['translatable'] = TRUE;
        // The label is cosmetic — unlike the mapping structure above, it may
        // come from the live metadata: a prop that no longer exists there
        // safely falls back to its name, and a stale title cannot invalidate
        // stored config.
        $mapping_definition[$prop_name]['label'] = $component_source->getMetadata()->schema['properties'][$prop_name]['title'] ?? $prop_name;
        // Reuse Canvas field widgets rather than core's config_translation
        // Textfield/TextFormat form element classes. This single class handles
        // all field types — both single-property (StringItem) and
        // multi-property (TextLongItem, LinkItem) — by conjuring the same
        // field widget that the Canvas UI uses.
        $mapping_definition[$prop_name]['form_element_class'] = CanvasStaticPropSourceFieldWidget::class;
      }
    }

    return $mapping_definition;
  }

  /**
   * {@inheritdoc}
   */
  public function refineForInstance(array $mapping, array $actual_inputs, string $component_id, string $component_version): array {
    // A populated input without a field definition in this component version —
    // e.g. a prop whose shape is not storable — must still validate, but only
    // when populated by a non-static prop source (structured data, such as a
    // DynamicPropSource). It is not translatable here; its value may be
    // translated at its source (e.g. the entity field it evaluates). A static
    // prop source for an unknown prop remains unsupported: that is
    // author-entered data for a prop this component version cannot store.
    foreach (\array_keys($actual_inputs) as $key) {
      if (!\array_key_exists($key, $mapping) && !self::isStaticPropSource($actual_inputs[$key])) {
        $mapping[$key] = [
          'type' => 'ignore',
          'requiredKey' => FALSE,
        ];
      }
    }

    // Only user input provided by the Content Author (so: StaticPropSource) is
    // translatable. Structured data is not. An adapted prop source can hold
    // such input too: the literals in its inputs that visitors read (e.g. the
    // `then` text of a condition). Each of them is described as a translatable
    // value of its own, in a prop that is translatable.
    // @see \Drupal\canvas\PropSource\AdaptedPropSource::getTranslatableLiterals()
    foreach (\array_keys($mapping) as $key) {
      if (\array_key_exists($key, $actual_inputs) && isset($mapping[$key]['translatable'])) {
        $adapted = self::describeAdaptedPropSource($actual_inputs[$key], static fn (StaticPropSource $literal, array $raw_literal, TranslatableMarkup $label, bool $plural_forms): array => [
          // The plural forms of a text are translated as core's plural labels:
          // one text field per plural form of the translation language.
          'type' => $plural_forms ? 'plural_label' : 'ignore',
          'label' => (string) $label,
          'translatable' => TRUE,
          'form_element_class' => $plural_forms ? PluralVariants::class : CanvasStaticPropSourceFieldWidget::class,
          // The literal has a shape of its own: not always the one of the prop
          // (e.g. the plain text of a plural on a prop that limits its length).
          '_canvas_config_translation_form_element_context' => [
            'component_id' => $component_id,
            'component_version' => $component_version,
            'prop_name' => $key,
            'static_prop_source' => ['value' => NULL] + $raw_literal,
            'plural_forms' => $plural_forms,
          ],
        ]);
        if ($adapted !== NULL) {
          $mapping[$key] = $adapted + [
            'label' => $mapping[$key]['label'] ?? $key,
            'form_element_class' => CanvasAdaptedPropSourceFormElement::class,
          ] + \array_intersect_key($mapping[$key], \array_flip(['requiredKey']));
          continue;
        }
      }
      if (\array_key_exists($key, $actual_inputs) && !self::isStaticPropSource($actual_inputs[$key])) {
        // TRICKY: `translatable: false` is not respected by TMGMT!
        // @see \Drupal\tmgmt_config\DefaultConfigProcessor::extractTranslatables()
        unset($mapping[$key]['translatable']);
        unset($mapping[$key]['form_element_class']);
      }
    }

    // Inject component context into translatable prop definitions so that
    // \Drupal\canvas\ConfigTranslation\CanvasStaticPropSourceFieldWidget can
    // conjure the correct field widget at config translation time.
    // TRICKY: the component source plugin does not have access to its
    // corresponding Component config entity ID/version. Those are not
    // present in the instantiated source plugin's configuration array.
    foreach (\array_keys($mapping) as $key) {
      if (\array_key_exists('form_element_class', $mapping[$key])) {
        $mapping[$key]['_canvas_config_translation_form_element_context'] = [
          'component_id' => $component_id,
          'component_version' => $component_version,
          'prop_name' => $key,
        ];
      }
    }

    // @todo Consider adding alter hook to allow a specific SDC or code component's prop to be translatable (rather than all props of that shape) in https://drupal.org/i/3584178

    return $mapping;
  }

  /**
   * Describes an adapted prop source with a translatable value per literal.
   *
   * Public yet internal, to allow Canvas' TMGMT logic to reuse this.
   *
   * @param mixed $value
   *   The stored value of an explicit input.
   * @param callable(\Drupal\canvas\PropSource\StaticPropSource, array<string, mixed>, \Drupal\Core\StringTranslation\TranslatableMarkup, bool): ?array<string, mixed> $describe_literal
   *   Describes the `value` of a translatable literal, given its static prop
   *   source, the stored array of that source, a label that names its input
   *   and its adapter, and whether it holds a text in each plural form of its
   *   language. NULL makes it not translatable.
   *
   * @return array<string, mixed>|null
   *   A `type: mapping` definition with exactly the stored keys. Every value
   *   is `type: ignore`, except the path to the `value` of each translatable
   *   literal. NULL when the value is not an adapted prop source, cannot be
   *   parsed (validation reports it), or holds no translatable literal.
   *
   * @internal
   *
   * @see \Drupal\canvas\PropSource\AdaptedPropSource::getTranslatableLiterals()
   * @see \Drupal\canvas\Tmgmt\ComponentInputsTranslatablesExtractor::extractTranslatables()
   */
  public static function describeAdaptedPropSource(mixed $value, callable $describe_literal): ?array {
    if (!\is_array($value) || !\is_string($value['sourceType'] ?? NULL) || !\str_starts_with($value['sourceType'], PropSource::Adapter->value . AdaptedPropSource::SOURCE_TYPE_PREFIX_SEPARATOR)) {
      return NULL;
    }
    try {
      $source = PropSource::parse($value);
    }
    catch (\LogicException) {
      return NULL;
    }
    \assert($source instanceof AdaptedPropSource);
    // The definitions of the literals, keyed by the path to their `value`.
    $leaves = [];
    foreach ($source->getTranslatableLiterals() as $translatable_literal) {
      [
        'path' => $path,
        'literal' => $literal,
        'input_label' => $input_label,
        'owner' => $owner,
        'plural_forms' => $plural_forms,
      ] = $translatable_literal;
      $raw_literal = NestedArray::getValue($value, $path);
      \assert(\is_array($raw_literal) && \array_key_exists('value', $raw_literal));
      $leaf = $describe_literal($literal, \array_diff_key($raw_literal, ['value' => TRUE]), new TranslatableMarkup('@input (@adapter)', [
        '@input' => $input_label,
        '@adapter' => $owner->getAdapterLabel(),
      ]), $plural_forms);
      if ($leaf !== NULL) {
        $leaves[\implode('.', [...$path, 'value'])] = $leaf;
      }
    }
    if ($leaves === []) {
      return NULL;
    }
    return [
      'type' => 'mapping',
      'mapping' => self::describeStoredKeys($value, [], $leaves),
    ];
  }

  /**
   * Describes stored keys as `type: ignore`, except the paths to the leaves.
   *
   * @param array<int|string, mixed> $value
   *   The stored value at $path.
   * @param list<string> $path
   *   The keys from the explicit input to $value.
   * @param array<string, array<string, mixed>> $leaves
   *   The definitions of the leaves, keyed by their dot-separated path.
   *
   * @return array<int|string, array<string, mixed>>
   *   The `mapping` of a `type: mapping` definition.
   */
  private static function describeStoredKeys(array $value, array $path, array $leaves): array {
    $mapping = [];
    foreach ($value as $key => $nested_value) {
      $nested_path = [...$path, (string) $key];
      $dotted = \implode('.', $nested_path);
      if (isset($leaves[$dotted])) {
        $mapping[$key] = $leaves[$dotted];
        continue;
      }
      $leads_to_leaf = \is_array($nested_value) && \array_filter(\array_keys($leaves), static fn (string $leaf_path): bool => \str_starts_with($leaf_path, "$dotted.")) !== [];
      $mapping[$key] = $leads_to_leaf
        ? ['type' => 'mapping', 'mapping' => self::describeStoredKeys($nested_value, $nested_path, $leaves)]
        : ['type' => 'ignore'];
    }
    return $mapping;
  }

  /**
   * Checks if the given value for an explicit input is a static prop source.
   *
   * Public yet internal, to allow Canvas' TMGMT logic to reuse this.
   *
   * @internal
   */
  public static function isStaticPropSource(mixed $value): bool {
    // Detect an optimized explicit input.
    // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase::optimizeExplicitInputs()
    // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase::collapse()
    if (!\is_array($value) || !\array_key_exists('sourceType', $value)) {
      return TRUE;
    }
    try {
      return PropSource::parse($value)->getSourceType() === PropSource::Static->value;
    }
    catch (\LogicException) {
      // A prop source that cannot be parsed is not a static prop source. It
      // is validation's responsibility, not this method's.
      // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase::validateComponentInput()
      return FALSE;
    }
  }

}
