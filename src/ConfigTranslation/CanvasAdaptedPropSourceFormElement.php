<?php

declare(strict_types=1);

namespace Drupal\canvas\ConfigTranslation;

use Drupal\canvas\Entity\ContentTemplate;
use Drupal\canvas\PropSource\AdaptedPropSource;
use Drupal\canvas\PropSource\PropSource;
use Drupal\canvas\PropSource\StaticPropSource;
use Drupal\Component\Gettext\PoItem;
use Drupal\Component\Utility\NestedArray;
use Drupal\config_translation\Form\ConfigTranslationFormBase;
use Drupal\config_translation\FormElement\ElementInterface;
use Drupal\Core\Config\Config;
use Drupal\Core\Entity\TypedData\EntityDataDefinitionInterface;
use Drupal\Core\Form\FormStateInterface;
use Drupal\Core\Language\LanguageInterface;
use Drupal\Core\StringTranslation\StringTranslationTrait;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Drupal\Core\TypedData\DataDefinition;
use Drupal\Core\TypedData\TraversableTypedDataInterface;
use Drupal\Core\TypedData\TypedDataInterface;
use Drupal\language\Config\LanguageConfigOverride;

/**
 * Config translation form element for a prop populated by an adapter.
 *
 * The literals that visitors read are nested in the inputs of the adapted
 * prop source, possibly in nested adapted prop sources (e.g. the `then` text
 * of a condition, a Mapping output). Compared to ListElement, this:
 * - lists every translatable literal of the prop at one level, instead of a
 *   group per level of the stored structure
 * - labels each literal with its input and its transform (e.g. "Then (Equals:
 *   Availability)"), and the prop with its transform
 * - validates the translated literals as the adapter validates its inputs
 *   (e.g. the placeholders of a Compose text pattern), and does not store a
 *   translation that the adapter does not accept (TMGMT saves without
 *   validating)
 * - replaces a translation of the prop as a whole: one made before the prop
 *   got its transform cannot hold the translation of a literal.
 *
 * Each literal is translated by its own form element, so it is stored at its
 * own key: `…inputs.<prop>.adapterInputs.then.value`. A text in each plural
 * form (Singular or plural) is translated by core's element for plural
 * labels: one text field per plural form of the translation language.
 *
 * @internal
 *
 * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentInstanceInputsConfigSchemaGenerator::describeAdaptedPropSource()
 * @see \Drupal\canvas\ConfigTranslation\CanvasStaticPropSourceFieldWidget
 * @see \Drupal\canvas\ConfigTranslation\CanvasComponentTreeItemInputsMappingFormElement::getTranslationBuild()
 */
final class CanvasAdaptedPropSourceFormElement implements ElementInterface {

  use StringTranslationTrait;

  public function __construct(
    private readonly TraversableTypedDataInterface $element,
  ) {}

  /**
   * {@inheritdoc}
   */
  public static function create(TypedDataInterface $schema) {
    \assert($schema instanceof TraversableTypedDataInterface);
    return new self($schema);
  }

  /**
   * {@inheritdoc}
   */
  public function getTranslationBuild(LanguageInterface $source_language, LanguageInterface $translation_language, $source_config, $translation_config, array $parents, $base_key = NULL) {
    $source = $this->getAdaptedPropSource();
    $host_entity_data_definition = $this->getHostEntityDataDefinition();
    $labels = [];
    if ($source !== NULL && $host_entity_data_definition !== NULL) {
      foreach ($source->getTranslatableLiterals() as ['path' => $path, 'input_label' => $input_label, 'owner' => $owner]) {
        $labels[\implode('.', [...$path, 'value'])] = $this->t('@input (@transform)', [
          '@input' => $input_label,
          '@transform' => $owner->label($host_entity_data_definition),
        ]);
      }
    }

    $build = [];
    $literals = [];
    foreach ($this->getLiteralElements() as $dotted_path => $literal_element) {
      $path = \explode('.', $dotted_path);
      $definition = $literal_element->getDataDefinition();
      if (isset($labels[$dotted_path]) && $definition instanceof DataDefinition) {
        // Core translates a schema label: give it the translated string.
        // @see \Drupal\config_translation\FormElement\FormElementBase::getSourceElement()
        $definition->setLabel((string) $labels[$dotted_path]);
      }
      $form_element = ConfigTranslationFormBase::createFormElement($literal_element);
      if ($form_element === NULL) {
        continue;
      }
      $build[$dotted_path] = $form_element->getTranslationBuild(
        $source_language,
        $translation_language,
        \is_array($source_config) ? NestedArray::getValue($source_config, $path) : NULL,
        \is_array($translation_config) ? NestedArray::getValue($translation_config, $path) : NULL,
        [...$parents, ...$path],
        self::nestedKey($base_key, $dotted_path),
      );
      $literals[$dotted_path] = [
        'parents' => ['translation', ...$parents, ...$path],
        'static_prop_source' => $this->getLiteralStaticPropSourceArray($literal_element),
        'plural_forms' => self::holdsPluralForms($literal_element),
      ];
    }
    if ($build === []) {
      return [];
    }

    // The group of the prop is titled by its parent: name the transform. As a
    // string: ListElement::getGroupTitle() reads every key as an array.
    // @see \Drupal\canvas\ConfigTranslation\CanvasComponentTreeItemInputsMappingFormElement::getTranslationBuild()
    if ($source !== NULL && $host_entity_data_definition !== NULL) {
      $build['#canvas_group_heading'] = (string) $this->t('@prop (@transform)', [
        '@prop' => $this->element->getDataDefinition()->getLabel(),
        '@transform' => $source->label($host_entity_data_definition),
      ]);
    }
    $build['#element_validate'][] = [self::class, 'validateTranslatedLiterals'];
    $build['#canvas_adapted_prop_source'] = $this->element->getValue();
    $build['#canvas_literals'] = $literals;
    return $build;
  }

  /**
   * {@inheritdoc}
   */
  public function setConfig(Config $base_config, LanguageConfigOverride $config_translation, $config_values, $base_key = NULL) {
    // A translation of the prop as a whole, made before the prop got its
    // transform, replaces the transform in that language. It cannot hold the
    // translation of a literal: these translations replace it.
    if ($base_key !== NULL) {
      $prior = $config_translation->get($base_key);
      if ($prior !== NULL && !\is_array($prior)) {
        $config_translation->clear($base_key);
      }
    }
    $source = $this->element->getValue();
    foreach ($this->getLiteralElements() as $dotted_path => $literal_element) {
      $form_element = ConfigTranslationFormBase::createFormElement($literal_element);
      if ($form_element === NULL) {
        continue;
      }
      $value = \is_array($config_values) ? NestedArray::getValue($config_values, \explode('.', $dotted_path)) : NULL;
      $key = self::nestedKey($base_key, $dotted_path);
      $plural_forms = self::holdsPluralForms($literal_element);
      if ($plural_forms) {
        // The form submits one text per plural form, TMGMT the forms joined.
        // Without any text there is no translation.
        $value = self::toPluralForms($value);
        if ($value === NULL) {
          $config_translation->clear($key);
          continue;
        }
      }
      // A translation that the adapter does not accept would make the prop
      // fail to render in that language. The config translation form reports
      // it before it is saved, but TMGMT saves without validating: keep the
      // literal of the source language instead.
      // @see ::validateTranslatedLiterals()
      if (\is_array($source)) {
        try {
          PropSource::parse(self::withTranslatedLiteral($source, $dotted_path, $this->getLiteralStaticPropSourceArray($literal_element), $value, $plural_forms));
        }
        catch (\LogicException) {
          $config_translation->clear($key);
          continue;
        }
      }
      $form_element->setConfig($base_config, $config_translation, $value, $key);
    }
    // Clearing the translation of a literal leaves the arrays that held it.
    if ($base_key !== NULL && \is_array($config_translation->get($base_key))) {
      $remaining = self::withoutEmptyArrays($config_translation->get($base_key));
      if ($remaining === []) {
        $config_translation->clear($base_key);
      }
      else {
        $config_translation->set($base_key, $remaining);
      }
    }
  }

  /**
   * Removes the empty arrays from an array, at any depth.
   *
   * @param array<int|string, mixed> $value
   *   The array.
   *
   * @return array<int|string, mixed>
   *   The array without empty arrays, and without arrays that held only those.
   */
  private static function withoutEmptyArrays(array $value): array {
    foreach ($value as $key => $nested_value) {
      if (\is_array($nested_value)) {
        $value[$key] = self::withoutEmptyArrays($nested_value);
        if ($value[$key] === []) {
          unset($value[$key]);
        }
      }
    }
    return $value;
  }

  /**
   * Validates the translated literals as the adapters validate their inputs.
   *
   * A translation is rejected when the adapted prop source with the translated
   * literals cannot be parsed: e.g. a Compose text pattern that leaves out or
   * adds a placeholder.
   *
   * @param array $element
   *   The form element built by ::getTranslationBuild().
   * @param \Drupal\Core\Form\FormStateInterface $form_state
   *   The form state.
   *
   * @see \Drupal\canvas\PropSource\AdaptedPropSource::parse()
   */
  public static function validateTranslatedLiterals(array &$element, FormStateInterface $form_state): void {
    $translated = $element['#canvas_adapted_prop_source'];
    if (!\is_array($translated)) {
      return;
    }
    foreach ($element['#canvas_literals'] as $dotted_path => $literal) {
      ['parents' => $parents, 'static_prop_source' => $static_prop_source, 'plural_forms' => $plural_forms] = $literal;
      $translated = self::withTranslatedLiteral($translated, $dotted_path, $static_prop_source, $form_state->getValue($parents), $plural_forms);
    }
    try {
      PropSource::parse($translated);
    }
    catch (\LogicException $e) {
      $form_state->setError($element, new TranslatableMarkup('The translation of %label is not valid: @message', [
        '%label' => $element['#title'] ?? '',
        '@message' => $e->getMessage(),
      ]));
    }
  }

  /**
   * Puts the translation of a literal into an adapted prop source.
   *
   * @param array<string, mixed> $source
   *   The stored adapted prop source.
   * @param string $dotted_path
   *   The path to the `value` of the literal.
   * @param array<string, mixed>|null $static_prop_source
   *   The stored static prop source of the literal, without its value.
   * @param mixed $submitted
   *   The values submitted by the field widget of the literal (or the plain
   *   value that TMGMT submits).
   * @param bool $plural_forms
   *   Whether the literal holds a text in each plural form of its language:
   *   the form submits one text per form.
   *
   * @return array<string, mixed>
   *   The adapted prop source with the translated literal. Unchanged when the
   *   translation is empty, which is no translation: the literal of the
   *   source language is used. Unchanged too when the field widget does not
   *   accept the value: it reports that itself.
   */
  private static function withTranslatedLiteral(array $source, string $dotted_path, ?array $static_prop_source, mixed $submitted, bool $plural_forms = FALSE): array {
    if ($plural_forms) {
      $forms = self::toPluralForms($submitted);
      if ($forms !== NULL) {
        NestedArray::setValue($source, \explode('.', $dotted_path), \implode(PoItem::DELIMITER, $forms));
      }
      return $source;
    }
    if ($static_prop_source === NULL) {
      return $source;
    }
    try {
      $literal = PropSource::parse($static_prop_source);
      \assert($literal instanceof StaticPropSource);
      $value = CanvasStaticPropSourceFieldWidget::toStoredValue($literal, $submitted);
    }
    catch (\LogicException) {
      return $source;
    }
    if ($value !== NULL) {
      NestedArray::setValue($source, \explode('.', $dotted_path), $value);
    }
    return $source;
  }

  /**
   * Reads the translated plural forms of a text.
   *
   * @param mixed $submitted
   *   One text per plural form, as the config translation form submits them,
   *   or the forms joined by PoItem::DELIMITER, as TMGMT submits them.
   *
   * @return list<string>|null
   *   One text per plural form. NULL when none holds text: that is no
   *   translation.
   *
   * @see \Drupal\config_translation\FormElement\PluralVariants
   */
  private static function toPluralForms(mixed $submitted): ?array {
    $forms = match (TRUE) {
      \is_string($submitted) => \explode(PoItem::DELIMITER, $submitted),
      \is_array($submitted) => \array_values(\array_map(\strval(...), \array_filter($submitted, \is_scalar(...)))),
      default => [],
    };
    return \array_filter($forms, static fn (string $form): bool => \trim($form) !== '') === [] ? NULL : $forms;
  }

  /**
   * Whether a literal holds a text in each plural form of its language.
   *
   * @see \Drupal\canvas\Plugin\Adapter\AdapterInput::$pluralForms
   */
  private static function holdsPluralForms(TypedDataInterface $literal_element): bool {
    $definition = $literal_element->getDataDefinition();
    return $definition instanceof DataDefinition
      && ($definition->toArray()['_canvas_config_translation_form_element_context']['plural_forms'] ?? FALSE) === TRUE;
  }

  /**
   * Gets the elements of the translatable literals, keyed by their path.
   *
   * @return array<string, \Drupal\Core\TypedData\TypedDataInterface>
   *   The elements, keyed by the dot-separated path from the prop to the
   *   `value` of each literal.
   *
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentInstanceInputsConfigSchemaGenerator::describeAdaptedPropSource()
   */
  private function getLiteralElements(): array {
    $literal_elements = [];
    $walk = static function (TraversableTypedDataInterface $element, array $path) use (&$walk, &$literal_elements): void {
      foreach ($element as $key => $child) {
        \assert($child instanceof TypedDataInterface);
        $child_path = [...$path, (string) $key];
        if (($child->getDataDefinition()['translatable'] ?? FALSE) === TRUE) {
          $literal_elements[\implode('.', $child_path)] = $child;
        }
        elseif ($child instanceof TraversableTypedDataInterface) {
          $walk($child, $child_path);
        }
      }
    };
    $walk($this->element, []);
    return $literal_elements;
  }

  /**
   * Gets the stored static prop source of a literal, without its value.
   *
   * @return array<string, mixed>|null
   *   The static prop source, or NULL if its form element does not need one.
   */
  private function getLiteralStaticPropSourceArray(TypedDataInterface $literal_element): ?array {
    $definition = $literal_element->getDataDefinition();
    if (!$definition instanceof DataDefinition) {
      return NULL;
    }
    $static_prop_source = $definition->toArray()['_canvas_config_translation_form_element_context']['static_prop_source'] ?? NULL;
    return \is_array($static_prop_source) ? $static_prop_source : NULL;
  }

  /**
   * Parses the adapted prop source that this element describes.
   */
  private function getAdaptedPropSource(): ?AdaptedPropSource {
    $value = $this->element->getValue();
    if (!\is_array($value) || !\is_string($value['sourceType'] ?? NULL)) {
      return NULL;
    }
    try {
      $source = PropSource::parse($value);
    }
    catch (\LogicException) {
      return NULL;
    }
    return $source instanceof AdaptedPropSource ? $source : NULL;
  }

  /**
   * Gets the definition of the entity that the content template renders.
   *
   * It names the fields that a transform reads. Only content templates hold
   * adapted prop sources.
   */
  private function getHostEntityDataDefinition(): ?EntityDataDefinitionInterface {
    $config_name = $this->element->getRoot()->getName();
    $prefix = 'canvas.' . ContentTemplate::ENTITY_TYPE_ID . '.';
    if (!\is_string($config_name) || !\str_starts_with($config_name, $prefix)) {
      return NULL;
    }
    return ContentTemplate::load(\substr($config_name, \strlen($prefix)))?->getTargetEntityDataDefinition();
  }

  /**
   * Appends a dot-separated path to a config key.
   */
  private static function nestedKey(?string $base_key, string $dotted_path): string {
    return $base_key === NULL ? $dotted_path : "$base_key.$dotted_path";
  }

}
