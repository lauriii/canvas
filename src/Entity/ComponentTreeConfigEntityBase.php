<?php

declare(strict_types=1);

namespace Drupal\canvas\Entity;

use Drupal\canvas\JsonSchemaInterpreter\JsonSchemaType;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemListInstantiatorTrait;
use Drupal\canvas\PropSource\AdaptedPropSource;
use Drupal\canvas\PropSource\PropSource;
use Drupal\canvas\PropSource\PropSourceBase;
use Drupal\canvas\Utility\ColorPropReferences;
use Drupal\canvas\Utility\ColorResolver;
use Drupal\Component\Serialization\Json;
use Drupal\Component\Utility\NestedArray;
use Drupal\Core\Config\Entity\ConfigEntityBase;
use Drupal\Core\Config\Entity\ConfigEntityInterface;
use Drupal\Core\Entity\EntityStorageInterface;
use Drupal\language\Config\LanguageConfigOverride;
use Drupal\language\ConfigurableLanguageManagerInterface;

/**
 * @internal
 *
 * @see \Drupal\canvas\EventSubscriber\ComponentTreeConfigEntityTransformer
 *
 * @phpstan-import-type ComponentTreeItemArray from \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList
 * @phpstan-import-type ComponentTreeItemListArray from \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList
 * @phpstan-type ComponentTreeItemKeyedSequence array<string, ComponentTreeItemArray>
 * @phpstan-type LanguageCode string
 */
abstract class ComponentTreeConfigEntityBase extends ConfigEntityBase implements ComponentTreeEntityInterface {

  use ComponentTreeItemListInstantiatorTrait;
  use ConfigUpdaterAwareEntityTrait;

  /**
   * The component tree.
   *
   * @var ?array<string, ComponentTreeItemArray>
   */
  protected ?array $component_tree;

  /**
   * An array of entity translation metadata.
   *
   * An associative array keyed by translation language code. Every value is a
   * translation object (StagedLanguageConfigOverride). Populated lazily.
   *
   * Repeated calls for the same langcode return the same instance, so in-memory
   * mutations live as long as this object lives.
   *
   * @var array<LanguageCode, \Drupal\canvas\Entity\StagedLanguageConfigOverride>
   *
   * @see ::getTranslation()
   * @see \Drupal\Core\Entity\ContentEntityBase::$translations
   */
  protected array $stagedOverrides = [];

  /**
   * Transforms a component tree sequence to have no JSON strings as inputs.
   *
   * Canvas reuses ComponentTreeItem(List) for config-defined component trees at
   * run time: for rendering, validating, et cetera.
   *
   * This means that ComponentTreeItem's `inputs` field property may be used in
   * some ::set() or ::setComponentTree() calls to this class, which represents
   * the explicit inputs as a JSON string. Config-defined component
   * Config-defined component trees must be translatable though, and only a
   * subset of each component instance's explicit inputs may be translatable.
   *
   * @see \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItem::propertyDefinitions()
   * @see \Drupal\canvas\Plugin\DataType\ComponentInputs::$value
   * @see \Drupal\canvas\Plugin\DataType\ComponentInputs::setValue()
   *
   * Hence config schema is generated on-the-fly for each config-defined
   * component instance: based on the referenced Component config entity (and
   * its version). This enables Drupal's config_translation module to
   * automatically handle translated explicit inputs (think: block labels, and
   * string/HTML SDC props).
   *
   * @see \Drupal\canvas\Config\Schema\ComponentInputsMapping
   *
   * This in turn means that when config entities with component trees are:
   * - validated, `inputs` will be validated by by Drupal's ValidKeysConstraint
   * - saved, `inputs` will be validated by Drupal's ConfigSchemaChecker
   * In both cases, `inputs` being a JSON string would trigger an error.
   *
   * Note that the inverse direction (converting `inputs`' key-value pairs to
   * blobs) is not necessary because `ComponentInputs::setValue()` transparently
   * handles that already for DX reasons.
   *
   * @internal
   */
  public static function componentTreeInstancesInputsMustBeArrays(array $component_tree_sequence): array {
    return \array_map(
      function (array $component_instance): array {
        \assert(\array_key_exists('inputs', $component_instance));
        if (\is_string($component_instance['inputs'])) {
          $component_instance['inputs'] = Json::decode($component_instance['inputs']);
        }
        return $component_instance;
      },
      $component_tree_sequence,
    );
  }

  /**
   * {@inheritdoc}
   */
  public static function preCreate(EntityStorageInterface $storage, array &$values) {
    if (\array_key_exists('component_tree', $values)) {
      $values['component_tree'] = self::componentTreeInstancesInputsMustBeArrays($values['component_tree']);
    }
    parent::preCreate($storage, $values);
  }

  /**
   * {@inheritdoc}
   */
  public function set($property_name, $value) {
    // Reset statically cached config translations: when this config entity is
    // modified, its translations may have been modified in tandem.
    $this->stagedOverrides = [];
    if ($property_name === 'component_tree') {
      $value = self::componentTreeInstancesInputsMustBeArrays($value);
      // Typed-data mutations can leave explicit NULL placement properties.
      // Config represents these by omitting the optional keys.
      foreach ($value as $sequence_key => $component_instance) {
        foreach (['parent_uuid', 'slot'] as $placement_property) {
          if (\array_key_exists($placement_property, $component_instance) && $component_instance[$placement_property] === NULL) {
            unset($value[$sequence_key][$placement_property]);
          }
        }
      }
    }
    return parent::set($property_name, $value);
  }

  /**
   * Transforms a component tree sequence to have translation-targetable keys.
   *
   * @param ComponentTreeItemKeyedSequence|ComponentTreeItemListArray $component_tree_sequence
   *   The raw component tree sequence, which may have string keys (typically if
   *   importing an exported config entity or loading a saved config entity), or
   *   integer keys (if constructing a config-defined component tree initially).
   *
   * @return ComponentTreeItemKeyedSequence
   *   The same sequence (the same values in the same order), but now
   *   deterministic keys that uniquely identify the component instance using
   *   its instance UUID (to allow symmetrical config translations to target a
   *   given component instance even when that instance is moved).
   *
   * @internal
   */
  public static function asDeterministicallyAndTranslatableKeyedComponentTreeSequence(array $component_tree_sequence): array {
    return \array_combine(
      \array_column($component_tree_sequence, 'uuid'),
      \array_values($component_tree_sequence),
    );
  }

  public function setComponentTree(array $values): static {
    // TRICKY: a config entity with a translated component tree has sequence
    // keys: those are essential for config translation. Omitting them would
    // cause validation to fail.
    if (\array_is_list($values) && !$this->isNew() && count($this->getTranslationLanguages(include_default: FALSE)) > 0) {
      // @phpcs:ignore Drupal.Semantics.FunctionTriggerError.TriggerErrorTextLayoutRelaxed
      @trigger_error(\sprintf("Changing a config entity with an already-translated component tree requires sequence keys, not delta integers. Auto-fixing using the component instance UUIDs."), E_USER_DEPRECATED);
      $values = self::asDeterministicallyAndTranslatableKeyedComponentTreeSequence($values);
    }
    $this->set('component_tree', $values);
    return $this;
  }

  /**
   * {@inheritdoc}
   *
   * Rewrites references to removed Brand Kit Colors to that Color's literal
   * value, so the component tree keeps rendering the same design.
   *
   * Returning TRUE is essential: config entities whose ::onDependencyRemoval()
   * returns FALSE are *deleted* by the config system when something they
   * depend on is removed. Deleting an entire Pattern because one color it uses
   * was deleted would be catastrophic.
   *
   * @see \Drupal\Core\Config\Entity\ConfigEntityBase::preDelete()
   * @see \Drupal\canvas\Plugin\DataType\ComponentInputs::calculateDependencies()
   */
  public function onDependencyRemoval(array $dependencies): bool {
    $changed = FALSE;

    foreach ($dependencies['config'] ?? [] as $dependency) {
      $color = $dependency instanceof Color ? $dependency : NULL;
      $config_name = $dependency instanceof ConfigEntityInterface
        ? $dependency->getConfigDependencyName()
        : $dependency;
      if (!\is_string($config_name)) {
        continue;
      }
      $color_prefix = 'canvas.' . Color::ENTITY_TYPE_ID . '.';
      if (!\str_starts_with($config_name, $color_prefix)) {
        continue;
      }
      $color_id = \substr($config_name, \strlen($color_prefix));
      // ::preDelete() runs before the Color leaves storage, so its value is
      // still readable when only the config name was passed.
      $color ??= $this->entityTypeManager()->getStorage(Color::ENTITY_TYPE_ID)->load($color_id);
      if (!$color instanceof Color) {
        // Nothing left to inline; leave the reference for the config health
        // check to report rather than silently substituting a wrong color.
        continue;
      }

      $tree = $this->getComponentTree();
      if ($tree->replacePropValue(
        JsonSchemaType::COLOR_SCHEMA_REF,
        ColorPropReferences::reference($color_id),
        self::literalColorValue($color),
      )) {
        // TRICKY: ::getComponentTree() hands back a list, but an
        // already-translated component tree is stored keyed by component
        // instance UUID — those keys are what a config translation targets.
        // Restore them here rather than letting ::setComponentTree() do it,
        // which it only does while raising a deprecation.
        $values = $tree->getValue();
        if (\count($this->getTranslationLanguages(include_default: FALSE)) > 0) {
          $values = self::asDeterministicallyAndTranslatableKeyedComponentTreeSequence($values);
        }
        $this->setComponentTree($values);
        $changed = TRUE;
      }
    }

    return parent::onDependencyRemoval($dependencies) || $changed;
  }

  /**
   * Returns the literal value to inline in place of a Color reference.
   *
   * TRICKY: a color prop stores only `#rrggbb`, `#rrggbbaa`, `hsl(…)`,
   * `hsla(…)` or a Brand Kit reference — never `rgb()`/`rgba()`. So a
   * translucent sRGB color must be inlined as 8-digit hex: the `rgba()` that
   * ::computeCssColorValue() returns for it would fail validation on this
   * entity's next save and resolve to nothing at render time. `Color::
   * getCssValue()` answers the neighboring question — a CSS value for
   * rendering, where `rgba()` is fine — and cannot be reused here.
   *
   * @see \Drupal\canvas\Validation\JsonSchema\CanvasColorStringConstraint::check()
   * @see \Drupal\canvas\Utility\ColorResolver::resolve()
   * @see \Drupal\canvas\Entity\Color::getCssValue()
   */
  private static function literalColorValue(Color $color): string {
    $value = $color->getValue();
    $alpha = $value['alpha'] ?? NULL;

    if ($value['colorSpace'] === 'srgb') {
      // The stored hex is always 6-digit, so alpha is appended rather than
      // assumed to be part of it.
      // @see config/schema/canvas.schema.yml
      $hex = $value['hex'] ?? \sprintf(
        '#%02x%02x%02x',
        (int) \round($value['components'][0] * 255),
        (int) \round($value['components'][1] * 255),
        (int) \round($value['components'][2] * 255),
      );
      // Alpha quantizes to 1/255 here, which is what 8-digit hex can express.
      return ($alpha === NULL || $alpha === 1.0)
        ? $hex
        : $hex . \sprintf('%02x', (int) \round($alpha * 255));
    }

    // `hsl()`/`hsla()` are themselves literal values a color prop accepts.
    return ColorResolver::computeCssColorValue($value);
  }

  /**
   * {@inheritdoc}
   *
   * @todo Works around Typed Data static caching bugs in core's EntityBase, remove after https://www.drupal.org/project/drupal/issues/3571532 is fixed.
   */
  public function createDuplicate() {
    $duplicate = parent::createDuplicate();
    // Assign NULL instead of unsetting the property, because
    // EntityBase::getTypedData() may read it without isset().
    // @phpstan-ignore-next-line assign.propertyType
    $duplicate->typedData = NULL;
    return $duplicate;
  }

  /**
   * {@inheritdoc}
   */
  public function preSave(EntityStorageInterface $storage) {
    parent::preSave($storage);
    self::getConfigUpdater()->updateConfigEntityWithComponentTreeInputs($this);
    self::getConfigUpdater()->updateConfigEntityWithComponentTreeInputsAsArrays($this);
    self::getConfigUpdater()->updateConfigEntityBlockLabelDisplay($this);
    // TRICKY: do not use ::setComponentTree() here because it expects integer
    // keys ("deltas") for component instances. Config-defined component trees
    // do not have deltas but sequence keys. Manipulate the config entity
    // property directly.
    // @see \Drupal\canvas\CanvasConfigUpdater::needsConfigEntityWithComponentTreeSequenceKeysUpdate()
    $component_tree = $this->get('component_tree') ?? [];
    // Config install and update paths bypass the sync import transformer, so
    // recover the intended order from the position-encoded keys here, before
    // they are re-keyed by UUID.
    // @see \Drupal\canvas\EventSubscriber\ComponentTreeConfigEntityTransformer::import()
    if (self::componentTreeSequenceIsPositionEncoded($component_tree)) {
      // Natural-order sort so whole-number segments compare numerically (`10`
      // sorts after `9`, not before `2`) and a parent's bare-delta key (`0`)
      // precedes its children (`0:the_body:0`).
      \uksort($component_tree, \strnatcmp(...));
    }
    $this->set('component_tree', self::asDeterministicallyAndTranslatableKeyedComponentTreeSequence(\array_values($component_tree)));
  }

  /**
   * Whether a component tree sequence still uses non-UUID (position) keys.
   *
   * @param array<int|string, array{uuid?: string}> $component_tree_sequence
   *   The raw component tree sequence.
   *
   * @return bool
   *   TRUE if any key is not its item's UUID — i.e. the sequence is keyed by
   *   position deltas or position-encoded sequence keys, not yet by UUID.
   */
  private static function componentTreeSequenceIsPositionEncoded(array $component_tree_sequence): bool {
    foreach ($component_tree_sequence as $key => $item) {
      if ($key !== ($item['uuid'] ?? NULL)) {
        return TRUE;
      }
    }
    return FALSE;
  }

  /**
   * {@inheritdoc}
   *
   * @todo Works around Typed Data static caching bugs in core's EntityBase, remove after https://www.drupal.org/project/drupal/issues/3571532 is fixed.
   */
  public function postSave(EntityStorageInterface $storage, $update = TRUE): void {
    // Assign NULL instead of unsetting the property, because
    // EntityBase::getTypedData() may read it without isset().
    // @phpstan-ignore-next-line assign.propertyType
    $this->typedData = NULL;
    parent::postSave($storage, $update);
  }

  /**
   * Drops what a translation holds for a transform that no longer has it.
   *
   * The translation of a prop populated by an adapted prop source holds the
   * values of its literals, at nested keys:
   * `inputs.<prop>.adapterInputs.then.value`. A key alone does not tell
   * whether it still holds the literal that was translated: the default
   * translation can change the transform after the translation was made. Of
   * the translation of such a prop, only the value of each translatable
   * literal is kept, and only when:
   * - the literal has the same context as in the default translation that
   *   the translation was made for: the same transforms on the way to it, the
   *   same input labels (a Mapping output is labeled with its case) and the
   *   same fields read by its transform. A Mapping row number that is reused
   *   for another case, or a step of a chain that moved, loses its
   *   translation;
   * - the adapters accept the translated value: a translated Compose text
   *   pattern must have the placeholders of the default translation.
   * Everything else is dropped, including a translation of the prop as a
   * whole made before it got its transform. A literal without a translation
   * is in the language of the default translation.
   *
   * Canvas applies this wherever a translation meets a default translation:
   * when the default translation is saved (the stored translations are
   * pruned), when a translation is merged into a draft (the live preview, the
   * validation before publishing, component updates) and when a template is
   * rendered in a language.
   *
   * @param array<string, array<string, mixed>> $base_component_tree
   *   The component tree that the translation is merged into, keyed by UUID.
   * @param array<string, mixed> $override
   *   The translation (a sparse config override).
   * @param array<string, array<string, mixed>>|null $translated_component_tree
   *   The component tree that the translation was made for, keyed by UUID:
   *   the stored default translation. NULL when it is $base_component_tree.
   * @param array<string, string> $rejected
   *   Receives the translated literals that the adapters do not accept: the
   *   message of the adapter, keyed by the key of the literal's value in the
   *   translation.
   *
   * @return array<string, mixed>
   *   The translation, without what the transforms do not have anymore,
   *   without the arrays that are left empty.
   *
   * @see \Drupal\canvas\PropSource\AdaptedPropSource::getTranslatableLiteralContexts()
   * @see \Drupal\Core\Config\ConfigFactoryOverrideBase::filterNestedArray()
   * @see \Drupal\canvas\EventSubscriber\AdaptedPropTranslationPruner
   * @see \Drupal\canvas\Plugin\Validation\Constraint\CanvasConfigEntityTranslationsAreValidConstraintValidator::validate()
   *
   * @internal
   */
  public static function filterTranslationOfAdaptedProps(array $base_component_tree, array $override, ?array $translated_component_tree = NULL, array &$rejected = []): array {
    $adapter_prefix = PropSource::Adapter->value . PropSourceBase::SOURCE_TYPE_PREFIX_SEPARATOR;
    foreach ($override['component_tree'] ?? [] as $uuid => $component_instance) {
      if (!\is_array($component_instance) || !\is_array($component_instance['inputs'] ?? NULL)) {
        continue;
      }
      foreach ($component_instance['inputs'] as $prop_name => $translated) {
        if (!\array_key_exists($prop_name, $base_component_tree[$uuid]['inputs'] ?? [])) {
          continue;
        }
        $base = $base_component_tree[$uuid]['inputs'][$prop_name];
        if (\is_array($base) && \str_starts_with((string) ($base['sourceType'] ?? ''), $adapter_prefix)) {
          $translated_for = $translated_component_tree === NULL ? $base : ($translated_component_tree[$uuid]['inputs'][$prop_name] ?? NULL);
          $filtered = self::filterTranslationOfAdaptedProp($base, $translated, $translated_for, $rejected_literals);
          foreach ($rejected_literals as $dotted_path => $message) {
            $rejected["component_tree.$uuid.inputs.$prop_name.$dotted_path.value"] = $message;
          }
        }
        elseif (\is_array($translated) && \array_key_exists('adapterInputs', $translated)) {
          $filtered = \is_array($base) ? self::filterNestedArray($base, $translated) : [];
        }
        else {
          continue;
        }
        if ($filtered === []) {
          unset($override['component_tree'][$uuid]['inputs'][$prop_name]);
        }
        else {
          $override['component_tree'][$uuid]['inputs'][$prop_name] = $filtered;
        }
      }
      if ($override['component_tree'][$uuid]['inputs'] === []) {
        unset($override['component_tree'][$uuid]['inputs']);
      }
      if ($override['component_tree'][$uuid] === []) {
        unset($override['component_tree'][$uuid]);
      }
    }
    if (($override['component_tree'] ?? NULL) === []) {
      unset($override['component_tree']);
    }
    return $override;
  }

  /**
   * Keeps the translated literals of one prop populated by a transform.
   *
   * @param array<string, mixed> $base
   *   The adapted prop source that the translation is merged into.
   * @param mixed $translated
   *   The translation of the prop.
   * @param mixed $translated_for
   *   The prop source that the translation was made for.
   * @param array<string, string>|null $rejected
   *   Receives the messages of the adapters for the translated literals that
   *   they do not accept, keyed by the dot-separated path of the literal.
   *
   * @return array<string, mixed>
   *   The translation of the prop: only the values of the translatable
   *   literals that are kept.
   *
   * @see ::filterTranslationOfAdaptedProps()
   */
  private static function filterTranslationOfAdaptedProp(array $base, mixed $translated, mixed $translated_for, ?array &$rejected): array {
    $rejected = [];
    if (!\is_array($translated)) {
      return [];
    }
    try {
      $source = PropSource::parse($base);
    }
    catch (\LogicException) {
      // An invalid draft: its validation reports it.
      return self::filterNestedArray($base, $translated);
    }
    \assert($source instanceof AdaptedPropSource);
    $contexts = $source->getTranslatableLiteralContexts();
    $contexts_translated_for = $contexts;
    if ($translated_for !== $base) {
      try {
        $source_translated_for = \is_array($translated_for) ? PropSource::parse($translated_for) : NULL;
        $contexts_translated_for = $source_translated_for instanceof AdaptedPropSource ? $source_translated_for->getTranslatableLiteralContexts() : [];
      }
      catch (\LogicException) {
        $contexts_translated_for = [];
      }
    }

    $kept = [];
    foreach ($contexts as $dotted_path => $context) {
      $key = [...\explode('.', $dotted_path), 'value'];
      $value = NestedArray::getValue($translated, $key, $key_exists);
      if ($key_exists && ($contexts_translated_for[$dotted_path] ?? NULL) === $context) {
        $kept[$dotted_path] = $value;
      }
    }

    // A translated literal that the adapters do not accept would make the prop
    // fail to render in that language.
    $merge = static function (array $literals): array {
      $translation = [];
      foreach ($literals as $dotted_path => $value) {
        NestedArray::setValue($translation, [...\explode('.', $dotted_path), 'value'], $value);
      }
      return $translation;
    };
    $rejection = static function (array $literals) use ($base, $merge): ?string {
      try {
        PropSource::parse(NestedArray::mergeDeepArray([$base, $merge($literals)], TRUE));
        return NULL;
      }
      catch (\LogicException $e) {
        return $e->getMessage();
      }
    };
    if ($kept !== [] && $rejection($kept) !== NULL) {
      foreach ($kept as $dotted_path => $value) {
        $rejected[$dotted_path] = $rejection([$dotted_path => $value]);
      }
      $rejected = \array_filter($rejected);
      $kept = \array_diff_key($kept, $rejected);
      // Literals that are accepted one by one but not together.
      if ($kept !== [] && ($message = $rejection($kept)) !== NULL) {
        $rejected += \array_fill_keys(\array_keys($kept), $message);
        $kept = [];
      }
    }
    return $merge($kept);
  }

  /**
   * Keeps the keys of a translation that the default translation has.
   *
   * @param array<int|string, mixed> $base
   *   The default translation.
   * @param array<int|string, mixed> $translated
   *   The translation.
   *
   * @return array<int|string, mixed>
   *   The translation without the keys that $base has not, and without an
   *   array where $base has none.
   *
   * @see \Drupal\Core\Config\ConfigFactoryOverrideBase::filterNestedArray()
   */
  private static function filterNestedArray(array $base, array $translated): array {
    foreach ($translated as $key => $value) {
      if (!isset($base[$key]) || (\is_array($value) && !\is_array($base[$key]))) {
        unset($translated[$key]);
      }
      elseif (\is_array($value)) {
        $translated[$key] = self::filterNestedArray($base[$key], $value);
        if ($translated[$key] === []) {
          unset($translated[$key]);
        }
      }
    }
    return $translated;
  }

  /**
   * Builds the full translated component tree for the given language.
   *
   * Merges the base config's component_tree with the sparse
   * LanguageConfigOverride for $langcode and returns a dangling
   * ComponentTreeItemList containing the merged result. The entity's own
   * component_tree property is still the V1 (pre-update) base at call time, so
   * the returned tree is the V1 translated tree ready for the updater to run.
   *
   * @return \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList
   *   A dangling ComponentTreeItemList containing the merged (base + override)
   *   component tree, not yet updated.
   *
   * @internal
   */
  public function getTranslatedComponentTree(string $langcode): ComponentTreeItemList {
    $base = $this->toArray();
    // A LanguageConfigOverride always targets component instances by their UUID
    // sequence key. The base component_tree, however, may still be delta-keyed:
    // e.g. an auto-save draft created before any translation existed, since
    // ::setComponentTree() only converts to sequence keys once a translation is
    // present. Re-key the base by UUID so the two align on merge; otherwise
    // NestedArray::mergeDeepArray() would treat them as disjoint and emit
    // phantom, instance-less entries (an override's sparse inputs with no
    // component_id or UUID).
    $base['component_tree'] = self::asDeterministicallyAndTranslatableKeyedComponentTreeSequence(
      \array_values($base['component_tree'] ?? []),
    );
    $merged = NestedArray::mergeDeepArray([$base, $this->getMergedTranslation($langcode, $base['component_tree'])], TRUE);
    $tree = $this->createDanglingComponentTreeItemList($this);
    $tree->setValue(\array_values($merged['component_tree'] ?? []));
    return $tree;
  }

  /**
   * Gets the part of a translation that is merged into the component tree.
   *
   * That is the translation without what the transforms of the component tree
   * do not have or do not accept.
   *
   * @param string $langcode
   *   The non-default language code of the translation.
   * @param array<string, ComponentTreeItemArray>|null $base_component_tree
   *   The component tree of this entity keyed by UUID, if already computed.
   *
   * @return array<string, mixed>
   *   The sparse translation that ::getTranslatedComponentTree() merges.
   *
   * @see ::filterTranslationOfAdaptedProps()
   *
   * @internal
   */
  public function getMergedTranslation(string $langcode, ?array $base_component_tree = NULL): array {
    $base_component_tree ??= self::asDeterministicallyAndTranslatableKeyedComponentTreeSequence(
      \array_values($this->toArray()['component_tree'] ?? []),
    );
    return self::filterTranslationOfAdaptedProps($base_component_tree, $this->getTranslation($langcode)->getData(), $this->getStoredComponentTree());
  }

  /**
   * Gets the component tree as stored: without a draft and untranslated.
   *
   * A translation is made for the stored default translation, while this
   * entity can be a draft.
   *
   * @return array<string, ComponentTreeItemArray>|null
   *   The stored component tree keyed by UUID, or NULL when this entity is not
   *   stored.
   *
   * @see ::filterTranslationOfAdaptedProps()
   *
   * @internal
   */
  public function getStoredComponentTree(): ?array {
    $stored = \Drupal::config($this->getConfigDependencyName())->getOriginal('component_tree', FALSE);
    if (!\is_array($stored)) {
      return NULL;
    }
    return self::asDeterministicallyAndTranslatableKeyedComponentTreeSequence(\array_values($stored));
  }

  /**
   * Returns languages for which a non-empty LanguageConfigOverride exists.
   *
   * Analogous to TranslatableInterface::getTranslationLanguages(), but for
   * config entities. Only returns languages that have an existing (non-new)
   * override record, since config entity "translations" are sparse: a missing
   * override means the base config applies unchanged for that language.
   *
   * @param bool $include_default
   *   Whether to include the default language. Defaults to TRUE, but callers
   *   that want to iterate only non-default translations should pass FALSE.
   *
   * @return \Drupal\Core\Language\LanguageInterface[]
   *   Language objects keyed by langcode.
   *
   * @todo Remove when https://www.drupal.org/project/drupal/issues/3203918 is done.
   * @todo Move to interface + trait, to allow any config entity type to be able to benefit from auto-saved-config-translation-changes in Canvas. For now, Canvas only allows translating config entities with component trees, so not yet relevant.
   *
   * @internal
   */
  public function getTranslationLanguages(bool $include_default = TRUE): array {
    $language_manager = \Drupal::languageManager();
    if (!$language_manager instanceof ConfigurableLanguageManagerInterface) {
      return [];
    }
    $default_langcode = $language_manager->getDefaultLanguage()->getId();
    $config_name = $this->getConfigDependencyName();
    $languages = [];
    foreach ($language_manager->getLanguages() as $langcode => $language) {
      if (!$include_default && $langcode === $default_langcode) {
        continue;
      }
      if ($langcode === $default_langcode) {
        $languages[$langcode] = $language;
        continue;
      }
      $override = $language_manager->getLanguageConfigOverride($langcode, $config_name);
      if (!$override->isNew()) {
        $languages[$langcode] = $language;
      }
    }
    return $languages;
  }

  /**
   * Returns a StagedLanguageConfigOverride for the given langcode.
   *
   * Analogous to TranslatableInterface::getTranslation(), but returns a
   * StagedLanguageConfigOverride entity rather than a translated entity object.
   * The same instance is returned on repeated calls for the same langcode,
   * so in-memory mutations (e.g. from component instance updating) survive
   * across calls.
   *
   * Throws if called with the default language's langcode, since the default
   * translation is the base config — not an override.
   *
   * @return \Drupal\canvas\Entity\StagedLanguageConfigOverride
   *   Either
   *   - a stored StagedLanguageConfigOverride if one exists (note this object
   *     can be modified by reference), ::isNew() will return FALSE
   *   - a new one, constructed from LanguageConfigOverride (which itself could
   *     be empty/new), ::isNew() will return TRUE
   *
   * @todo Remove when https://www.drupal.org/project/drupal/issues/3203918 is done.
   * @todo Move to interface + trait, to allow any config entity type to be able to benefit from auto-saved-config-translation-changes in Canvas. For now, Canvas only allows translating config entities with component trees, so not yet relevant.
   *
   * @internal
   */
  public function getTranslation(string $langcode): StagedLanguageConfigOverride {
    if ($langcode === $this->langcode) {
      throw new \InvalidArgumentException(\sprintf('getTranslation() must not be called with the langcode of the default translation ("%s").', $this->langcode));
    }

    $language_manager = self::languageManager();
    if (!$language_manager instanceof ConfigurableLanguageManagerInterface) {
      throw new \InvalidArgumentException(\sprintf('getTranslation() must not be called on monolingual sites.'));
    }

    if (isset($this->stagedOverrides[$langcode])) {
      return $this->stagedOverrides[$langcode];
    }

    $override = $language_manager->getLanguageConfigOverride($langcode, $this->getConfigDependencyName());
    \assert($override instanceof LanguageConfigOverride);
    // fromLanguageConfigOverride() returns the pending auto-save draft when one
    // exists (via StagedLanguageConfigOverride::load()), so reconciliation,
    // validation and publishing operate on what will actually be published, not
    // on the last-published live override.
    $this->stagedOverrides[$langcode] = StagedLanguageConfigOverride::fromLanguageConfigOverride($override);
    return $this->stagedOverrides[$langcode];
  }

}
