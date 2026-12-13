<?php

declare(strict_types=1);

namespace Drupal\canvas\Entity;

use Drupal\canvas\JsonSchemaInterpreter\JsonSchemaType;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemListInstantiatorTrait;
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
        // Styles are a mapping in config, and omitted when empty, so exports
        // do not change for unstyled instances.
        // @see `type: canvas.component_tree_node`
        if (\array_key_exists('styles', $component_instance)) {
          $styles = \is_string($component_instance['styles']) ? Json::decode($component_instance['styles']) : $component_instance['styles'];
          if (empty($styles)) {
            unset($component_instance['styles']);
          }
          else {
            if (\is_array($styles) && !array_is_list($styles)) {
              ksort($styles);
            }
            $component_instance['styles'] = $styles;
          }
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
      $value = self::componentTreeSequenceForConfig($value);
    }
    return parent::set($property_name, $value);
  }

  /**
   * Transforms a component tree sequence into its config representation.
   *
   * Inputs become arrays, and explicit NULL placement properties, which
   * typed-data mutations can leave behind, are omitted: config represents them
   * by omitting the optional keys.
   *
   * @param array $component_tree_sequence
   *   A component tree sequence.
   *
   * @return array
   *   The same sequence, with the same keys, in its config representation.
   *
   * @see ::componentTreeInstancesInputsMustBeArrays()
   */
  protected static function componentTreeSequenceForConfig(array $component_tree_sequence): array {
    $value = self::componentTreeInstancesInputsMustBeArrays($component_tree_sequence);
    foreach ($value as $sequence_key => $component_instance) {
      foreach (['parent_uuid', 'slot'] as $placement_property) {
        if (\array_key_exists($placement_property, $component_instance) && $component_instance[$placement_property] === NULL) {
          unset($value[$sequence_key][$placement_property]);
        }
      }
    }
    return $value;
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

      $changed = $this->inlineColor($color_id, self::literalColorValue($color)) || $changed;
    }

    return parent::onDependencyRemoval($dependencies) || $changed;
  }

  /**
   * Replaces references to a Brand Kit Color with a literal color value.
   *
   * @param string $color_id
   *   The ID of the Color being removed.
   * @param string $literal
   *   The literal color value to inline.
   *
   * @return bool
   *   Whether a reference was replaced.
   *
   * @see ::onDependencyRemoval()
   */
  protected function inlineColor(string $color_id, string $literal): bool {
    $tree = $this->getComponentTree();
    if (!$tree->replacePropValue(JsonSchemaType::COLOR_SCHEMA_REF, ColorPropReferences::reference($color_id), $literal)) {
      return FALSE;
    }
    // TRICKY: ::getComponentTree() hands back a list, but an already-translated
    // component tree is stored keyed by component instance UUID — those keys
    // are what a config translation targets. Restore them here rather than
    // letting ::setComponentTree() do it, which it only does while raising a
    // deprecation.
    $values = $tree->getValue();
    if (\count($this->getTranslationLanguages(include_default: FALSE)) > 0) {
      $values = self::asDeterministicallyAndTranslatableKeyedComponentTreeSequence($values);
    }
    $this->setComponentTree($values);
    return TRUE;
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
    $this->set('component_tree', self::componentTreeSequenceKeyedForStorage($this->get('component_tree') ?? []));
  }

  /**
   * Keys a component tree sequence by component instance UUID, for storage.
   *
   * @param array $component_tree
   *   A component tree sequence, keyed by delta, by UUID, or by
   *   position-encoded keys.
   *
   * @return ComponentTreeItemKeyedSequence
   *   The same component instances, keyed by UUID.
   */
  protected static function componentTreeSequenceKeyedForStorage(array $component_tree): array {
    // Config install and update paths bypass the sync import transformer, so
    // recover the intended order from the position-encoded keys here, before
    // they are re-keyed by UUID.
    // @see \Drupal\canvas\EventSubscriber\ComponentTreeConfigEntityTransformer::import()
    if (self::componentTreeSequenceIsPositionEncoded($component_tree)) {
      \uksort($component_tree, self::comparePositionEncodedSequenceKeys(...));
    }
    return self::asDeterministicallyAndTranslatableKeyedComponentTreeSequence(\array_values($component_tree));
  }

  /**
   * Compares two position-encoded component tree sequence keys.
   *
   * Only the position is compared: a trailing component instance UUID is
   * ignored. Otherwise a parent whose UUID starts with a later character than
   * its slot name would sort after its children: `0:content:0:…` before
   * `0:f0a23758-…`. A natural-order comparison keeps whole-number segments in
   * numeric order (`10` sorts after `9`, not before `2`) and sorts a parent's
   * position (`0`) before its children's (`0:the_body:0`).
   *
   * @param int|string $a
   *   A sequence key: a position (`0:the_body:1`), optionally followed by a
   *   component instance UUID (`0:the_body:1:93af433a-…`).
   * @param int|string $b
   *   Another sequence key.
   *
   * @return int
   *   Less than, equal to or greater than zero, as for strnatcmp().
   *
   * @internal
   *
   * @see \Drupal\canvas\EventSubscriber\ComponentTreeConfigEntityTransformer
   */
  public static function comparePositionEncodedSequenceKeys(int|string $a, int|string $b): int {
    return \strnatcmp(
      \implode(':', self::positionSegmentsOfSequenceKey($a)),
      \implode(':', self::positionSegmentsOfSequenceKey($b)),
    );
  }

  /**
   * Whether position-encoded sequence keys are listed in a valid tree order.
   *
   * A valid tree order lists each component instance after its parent, and the
   * component instances at the top level, or in the same slot, in the order of
   * their deltas, starting at 0. Rendering depends on nothing else: the order
   * of the component instances in different slots does not matter. Every order
   * the UI or a database update saves is valid, but it does not necessarily
   * sort the slots as ::comparePositionEncodedSequenceKeys() does: the UI
   * lists a component's slots in their definition order, for example.
   *
   * @param list<int|string> $keys
   *   Position-encoded sequence keys, in sequence order.
   *
   * @return bool
   *   TRUE if the keys are in a valid tree order.
   *
   * @internal
   *
   * @see \Drupal\canvas\EventSubscriber\ComponentTreeConfigEntityTransformer
   */
  public static function positionEncodedSequenceKeysAreInTreeOrder(array $keys): bool {
    $seen_positions = [];
    $next_delta_per_level = [];
    foreach ($keys as $key) {
      $segments = self::positionSegmentsOfSequenceKey($key);
      $position = \implode(':', $segments);
      $delta = \array_pop($segments);
      // The parent's position plus the slot name, or '' at the top level.
      $level = \implode(':', $segments);
      if ($segments !== [] && !\array_key_exists(\implode(':', \array_slice($segments, 0, -1)), $seen_positions)) {
        return FALSE;
      }
      if ($delta !== (string) ($next_delta_per_level[$level] ?? 0)) {
        return FALSE;
      }
      $next_delta_per_level[$level] = (int) $delta + 1;
      $seen_positions[$position] = TRUE;
    }
    return TRUE;
  }

  /**
   * Returns the position segments of a position-encoded sequence key.
   *
   * @param int|string $key
   *   A sequence key: a position (`0:the_body:1`), optionally followed by a
   *   component instance UUID (`0:the_body:1:93af433a-…`).
   *
   * @return non-empty-list<string>
   *   The position segments: a top-level delta, then a slot name and a delta
   *   per level (`['0', 'the_body', '1']`).
   */
  private static function positionSegmentsOfSequenceKey(int|string $key): array {
    $segments = \explode(':', (string) $key);
    // A position has an odd number of segments: a top-level delta, then a slot
    // name and a delta per level. A trailing UUID makes it even.
    if (\count($segments) % 2 === 0) {
      \array_pop($segments);
    }
    return $segments;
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
   *
   * @internal
   *
   * @see \Drupal\canvas\EventSubscriber\ComponentTreeConfigEntityTransformer::import()
   */
  public static function componentTreeSequenceIsPositionEncoded(array $component_tree_sequence): bool {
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
    $override = $this->getTranslation($langcode)->getData();
    $merged = NestedArray::mergeDeepArray([$base, $override], TRUE);
    $tree = $this->createDanglingComponentTreeItemList($this);
    $tree->setValue(\array_values($merged['component_tree'] ?? []));
    return $tree;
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
