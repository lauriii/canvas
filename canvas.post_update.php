<?php

declare(strict_types=1);

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\CanvasConfigUpdater;
use Drupal\canvas\ContentTranslation\ComponentTreeFieldSymmetricalTranslationSynchronizer;
use Drupal\canvas\Entity\BrandKit;
use Drupal\canvas\Entity\Color;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\ContentTemplate;
use Drupal\canvas\Entity\Folder;
use Drupal\canvas\Entity\Page;
use Drupal\canvas\Entity\PageRegion;
use Drupal\canvas\Entity\PageVariant;
use Drupal\canvas\Entity\Pattern;
use Drupal\canvas\Entity\StagedLanguageConfigOverride;
use Drupal\canvas\Entity\StyleLibrary;
use Drupal\canvas\Hook\PageHooks;
use Drupal\canvas\PageVariantMigration;
use Drupal\canvas\Plugin\Canvas\ComponentSource\BlockComponent;
use Drupal\canvas\Plugin\Canvas\ComponentSource\Marker;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItem;
use Drupal\canvas\RequiredConfig;
use Drupal\Component\Serialization\Json;
use Drupal\Core\Cache\CacheTagsInvalidatorInterface;
use Drupal\Core\Config\Entity\ConfigEntityUpdater;
use Drupal\Core\Entity\ContentEntityInterface;
use Drupal\Core\Entity\EntityDefinitionUpdateManagerInterface;
use Drupal\Core\Entity\EntityFieldManagerInterface;
use Drupal\Core\Entity\EntityInterface;
use Drupal\Core\Entity\EntityStorageInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Entity\RevisionableStorageInterface;
use Drupal\Core\Language\LanguageManagerInterface;
use Drupal\Core\Site\Settings;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Drupal\Core\TempStore\SharedTempStoreFactory;
use Drupal\field\Entity\FieldConfig;
use Drupal\image\Entity\ImageStyle;

/**
 * Track that props have the required flag in component config entities.
 */
function canvas_post_update_0001_track_props_have_required_flag_in_components(array &$sandbox): void {
  $canvasConfigUpdater = \Drupal::service(CanvasConfigUpdater::class);
  \assert($canvasConfigUpdater instanceof CanvasConfigUpdater);
  $canvasConfigUpdater->setDeprecationsEnabled(FALSE);
  \Drupal::classResolver(ConfigEntityUpdater::class)
    ->update($sandbox, Component::ENTITY_TYPE_ID, static fn(Component $component): bool => $canvasConfigUpdater->needsTrackingPropsRequiredFlag($component));
}

/**
 * @phpcs:ignore Drupal.Files.LineLength.TooLong
 * Update component dependencies after finding intermediate dependencies in patterns.
 * @phpcs:enable
 */
function canvas_post_update_0002_intermediate_component_dependencies_in_patterns(array &$sandbox): void {
  $canvasConfigUpdater = \Drupal::service(CanvasConfigUpdater::class);
  \assert($canvasConfigUpdater instanceof CanvasConfigUpdater);
  $canvasConfigUpdater->setDeprecationsEnabled(FALSE);
  \Drupal::classResolver(ConfigEntityUpdater::class)
    ->update($sandbox, Pattern::ENTITY_TYPE_ID, static fn(Pattern $pattern): bool => $canvasConfigUpdater->needsIntermediateDependenciesComponentUpdate($pattern));
}

/**
 * @phpcs:ignore Drupal.Files.LineLength.TooLong
 * Update component dependencies after finding intermediate dependencies in page regions.
 * @phpcs:enable
 */
function canvas_post_update_0002_intermediate_component_dependencies_in_page_regions(array &$sandbox): void {
  $canvasConfigUpdater = \Drupal::service(CanvasConfigUpdater::class);
  \assert($canvasConfigUpdater instanceof CanvasConfigUpdater);
  $canvasConfigUpdater->setDeprecationsEnabled(FALSE);
  \Drupal::classResolver(ConfigEntityUpdater::class)
    ->update($sandbox, PageRegion::ENTITY_TYPE_ID, static fn(PageRegion $region): bool => $canvasConfigUpdater->needsIntermediateDependenciesComponentUpdate($region));
}

/**
 * @phpcs:ignore Drupal.Files.LineLength.TooLong
 * Update component dependencies after finding intermediate dependencies in content templates.
 * @phpcs:enable
 */
function canvas_post_update_0002_intermediate_component_dependencies_in_content_templates(array &$sandbox): void {
  $canvasConfigUpdater = \Drupal::service(CanvasConfigUpdater::class);
  \assert($canvasConfigUpdater instanceof CanvasConfigUpdater);
  $canvasConfigUpdater->setDeprecationsEnabled(FALSE);
  \Drupal::classResolver(ConfigEntityUpdater::class)
    ->update($sandbox, ContentTemplate::ENTITY_TYPE_ID, static fn(ContentTemplate $template): bool => $canvasConfigUpdater->needsIntermediateDependenciesComponentUpdate($template));
}

/**
 * @phpcs:ignore Drupal.Files.LineLength.TooLong
 * Update component dependencies after finding intermediate dependencies in Canvas component tree instances' default values.
 * @phpcs:enable
 */
function canvas_post_update_0002_intermediate_component_dependencies_in_field_config_component_trees(array &$sandbox): void {
  $canvasConfigUpdater = \Drupal::service(CanvasConfigUpdater::class);
  \assert($canvasConfigUpdater instanceof CanvasConfigUpdater);
  $canvasConfigUpdater->setDeprecationsEnabled(FALSE);
  \Drupal::classResolver(ConfigEntityUpdater::class)
    ->update($sandbox, 'field_config', static fn(FieldConfig $field): bool => $canvasConfigUpdater->needsIntermediateDependenciesComponentUpdate($field));
}

/**
 * Rebuild the container after service rename.
 *
 * @see https://www.drupal.org/node/2960601
 * @see \Drupal\canvas\ShapeMatcher\PropSourceSuggester
 */
function canvas_post_update_0003_rename_service(): void {
  // Empty update to trigger container rebuild.
}

/**
 * Collapse component inputs for pattern entities.
 */
function canvas_post_update_0004_collapse_pattern_component_inputs(array &$sandbox): void {
  $canvasConfigUpdater = \Drupal::service(CanvasConfigUpdater::class);
  \assert($canvasConfigUpdater instanceof CanvasConfigUpdater);
  $canvasConfigUpdater->setDeprecationsEnabled(FALSE);
  \Drupal::classResolver(ConfigEntityUpdater::class)
    ->update($sandbox, Pattern::ENTITY_TYPE_ID, static fn(Pattern $pattern): bool => $canvasConfigUpdater->needsComponentInputsCollapsed($pattern));
}

/**
 * Collapse component inputs for page region entities.
 */
function canvas_post_update_0004_collapse_page_region_component_inputs(array &$sandbox): void {
  $canvasConfigUpdater = \Drupal::service(CanvasConfigUpdater::class);
  \assert($canvasConfigUpdater instanceof CanvasConfigUpdater);
  $canvasConfigUpdater->setDeprecationsEnabled(FALSE);
  \Drupal::classResolver(ConfigEntityUpdater::class)
    ->update($sandbox, PageRegion::ENTITY_TYPE_ID, static fn(PageRegion $region): bool => $canvasConfigUpdater->needsComponentInputsCollapsed($region));
}

/**
 * Collapse component inputs for content template entities.
 */
function canvas_post_update_0004_collapse_content_template_component_inputs(array &$sandbox): void {
  $canvasConfigUpdater = \Drupal::service(CanvasConfigUpdater::class);
  \assert($canvasConfigUpdater instanceof CanvasConfigUpdater);
  $canvasConfigUpdater->setDeprecationsEnabled(FALSE);
  \Drupal::classResolver(ConfigEntityUpdater::class)
    ->update($sandbox, ContentTemplate::ENTITY_TYPE_ID, static fn(ContentTemplate $template): bool => $canvasConfigUpdater->needsComponentInputsCollapsed($template));
}

/**
 * Collapse component inputs for field config entities.
 */
function canvas_post_update_0004_collapse_field_config_component_inputs(array &$sandbox): void {
  $canvasConfigUpdater = \Drupal::service(CanvasConfigUpdater::class);
  \assert($canvasConfigUpdater instanceof CanvasConfigUpdater);
  $canvasConfigUpdater->setDeprecationsEnabled(FALSE);
  \Drupal::classResolver(ConfigEntityUpdater::class)
    ->update($sandbox, 'field_config', static fn(FieldConfig $field): bool => $canvasConfigUpdater->needsComponentInputsCollapsed($field));
}

/**
 * Update component entities using text `value` to use `processed` instead.
 */
function canvas_post_update_0005_use_processed_for_text_props_in_components(array &$sandbox): void {
  $canvasConfigUpdater = \Drupal::service(CanvasConfigUpdater::class);
  \assert($canvasConfigUpdater instanceof CanvasConfigUpdater);
  $canvasConfigUpdater->setDeprecationsEnabled(FALSE);
  \Drupal::classResolver(ConfigEntityUpdater::class)
    ->update($sandbox, Component::ENTITY_TYPE_ID, static fn(Component $component): bool => $canvasConfigUpdater->needsUpdatingPropFieldDefinitionsUsingTextValue($component));
}

/**
 * Rebuilds the container after service gained a new argument.
 *
 * @see https://www.drupal.org/node/2960601
 * @see \Drupal\canvas\ShapeMatcher\JsonSchemaFieldInstanceMatcher
 */
function canvas_post_update_0006_add_service_argument(): void {
  // Empty update to trigger container rebuild.
}

/**
 * Ensures the right order of props in Component config entities.
 *
 * @see https://www.drupal.org/node/2960601
 * @see \Drupal\canvas\ShapeMatcher\JsonSchemaFieldInstanceMatcher
 */
function canvas_post_update_0007_respect_prop_ordering(array &$sandbox): void {
  $canvasConfigUpdater = \Drupal::service(CanvasConfigUpdater::class);
  \assert($canvasConfigUpdater instanceof CanvasConfigUpdater);
  $canvasConfigUpdater->setDeprecationsEnabled(FALSE);
  \Drupal::classResolver(ConfigEntityUpdater::class)
    ->update($sandbox, Component::ENTITY_TYPE_ID, static fn(Component $component): bool => $canvasConfigUpdater->needsPropReordering($component));
}

/**
 * Retrigger SDC component discovery.
 *
 * Two reasons:
 * 1. added support for well-known prop shape matching even if not referencing
 *    the well-known prop shape in the JSON schema for the SDC prop
 * 2. using a dot in a `meta:enum` key is no longer forbidden for SDCs
 *
 * @see https://www.drupal.org/node/2960601
 * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase::getComponentInputsForMetadata()
 * @see \Drupal\canvas\PropShape\PropShape::standardize()
 * @see \Drupal\canvas\ComponentMetadataRequirementsChecker)
 */
function canvas_post_update_0008_rediscover_sdcs(): void {
  // Empty update to trigger cache wipe, which will re-trigger SDC discovery.
}

/**
 * Remove "category" property from existing instances of Component entities.
 */
function canvas_post_update_0009_unset_category_property_on_components(array &$sandbox): void {
  $canvasConfigUpdater = \Drupal::service(CanvasConfigUpdater::class);
  \assert($canvasConfigUpdater instanceof CanvasConfigUpdater);
  $canvasConfigUpdater->setDeprecationsEnabled(FALSE);
  \Drupal::classResolver(ConfigEntityUpdater::class)
    ->update($sandbox, Component::ENTITY_TYPE_ID, static fn(Component $component): bool => $canvasConfigUpdater->unsetComponentCategoryProperty($component));
}

/**
 * Migrate auto-save data from tempstore to key-value store.
 */
function canvas_post_update_0010_migrate_auto_save(): void {
  $keyvalue_factory = \Drupal::service('keyvalue');
  $tempstore_factory = \Drupal::service(SharedTempStoreFactory::class);

  $collections = [
    AutoSaveManager::AUTO_SAVE_STORE,
    AutoSaveManager::FORM_VIOLATIONS_STORE,
    AutoSaveManager::COMPONENT_INSTANCE_FORM_VIOLATIONS_STORE,
  ];

  foreach ($collections as $collection) {
    $tempstore = $tempstore_factory->get($collection);
    $keyvalue_store = $keyvalue_factory->get($collection);

    // SharedTempStore doesn't expose getAll() publicly. Use reflection to
    // access the protected $storage property which has the getAll() method.
    // The underlying key-value expirable storage has getAll() but it's not
    // part of the SharedTempStore public API.
    $reflection = new \ReflectionObject($tempstore);
    $storage_property = $reflection->getProperty('storage');
    $tempstore_storage = $storage_property->getValue($tempstore);

    foreach ($tempstore_storage->getAll() as $key => $value) {
      if (\is_object($value) && isset($value->data)) {
        $data = $value->data;
        \assert(\property_exists($value, 'owner'));
        \assert(\property_exists($value, 'updated'));
        if ($collection === AutoSaveManager::AUTO_SAVE_STORE && isset($value->owner, $value->updated)) {
          $data['owner'] = (int) ($value->owner ?? 0);
          $data['updated'] = (int) ($value->updated ?? 0);
        }
        $keyvalue_store->set($key, $data);
      }
    }
  }
}

/**
 * Updates multi-bundle reference prop expressions to the improved format.
 *
 * (Also updates single-bundle reference prop expressions that are repeated in
 * every bundle of a multi-bundle reference prop, to keep things consistent.)
 *
 * @see https://www.drupal.org/node/3563451
 * @see \Drupal\canvas\CanvasConfigUpdater::expressionUsesDeprecatedReference()
 * @see \Drupal\canvas\Hook\ShapeMatchingHooks::mediaLibraryStorablePropShapeAlter()
 */
function canvas_post_update_0011_multi_bundle_reference_prop_expressions(array &$sandbox): void {
  $canvasConfigUpdater = \Drupal::service(CanvasConfigUpdater::class);
  \assert($canvasConfigUpdater instanceof CanvasConfigUpdater);
  $canvasConfigUpdater->setDeprecationsEnabled(FALSE);
  \Drupal::classResolver(ConfigEntityUpdater::class)
    ->update($sandbox, Component::ENTITY_TYPE_ID, static fn(Component $component): bool => $canvasConfigUpdater->needsMultiBundleReferencePropExpressionUpdate($component));
}

/**
 * Updates Canvas-provided image style to use AVIF with WebP fallback.
 */
function canvas_post_update_0012_canvas_image_style_avif(array &$sandbox): void {
  $image_style = ImageStyle::load('canvas_parametrized_width');
  $effect_id = '249b8926-f421-4d60-8453-fb5d9265c731';
  if (!$image_style) {
    return;
  }
  $effects = $image_style->getEffects();
  $effects_data = $image_style->get('effects');
  if ($effects->has($effect_id) && $effects->get($effect_id)->getPluginId() === 'image_convert') {
    $effects_data[$effect_id]['id'] = 'image_convert_avif';
    $image_style->set('effects', $effects_data);
    $image_style->save();
  }
}

/**
 * Updates content templates' DynamicPropSources to EntityFieldPropSources.
 */
function canvas_post_update_0013_update_dynamic_prop_sources_to_entity_field_prop_sources(array &$sandbox): void {
  $canvasConfigUpdater = \Drupal::service(CanvasConfigUpdater::class);
  \assert($canvasConfigUpdater instanceof CanvasConfigUpdater);
  $canvasConfigUpdater->setDeprecationsEnabled(FALSE);
  // Loading and re-saving automatically triggers a just-in-time update path.
  // @see \Drupal\canvas\PropSource\PropSource::parse()
  \Drupal::classResolver(ConfigEntityUpdater::class)
    // We might not need to update every single ContentTemplate, because
    // entity-field prop source presence is allowed, but not enforced via config
    // schema. But the chances a content template won't have an entity-field
    // prop source is quite low and irrelevant.
    ->update($sandbox, ContentTemplate::ENTITY_TYPE_ID, static fn(ContentTemplate $template): bool => TRUE);

}

/**
 * Creates the global brand kit config entity for updated sites.
 */
function canvas_post_update_0014_create_global_brand_kit(): void {
  $entity_definition_update_manager = \Drupal::service(EntityDefinitionUpdateManagerInterface::class);
  \assert($entity_definition_update_manager instanceof EntityDefinitionUpdateManagerInterface);
  $change_list = $entity_definition_update_manager->getChangeList();
  if (($change_list[BrandKit::ENTITY_TYPE_ID]['entity_type'] ?? NULL) === EntityDefinitionUpdateManagerInterface::DEFINITION_CREATED) {
    $entity_definition_update_manager->installEntityType(\Drupal::entityTypeManager()->getDefinition(BrandKit::ENTITY_TYPE_ID));
  }

  if (BrandKit::load(BrandKit::GLOBAL_ID) instanceof BrandKit) {
    return;
  }

  $brand_kit = BrandKit::create([
    'id' => BrandKit::GLOBAL_ID,
    'label' => 'Global brand kit',
    'dependencies' => [
      'enforced' => [
        'module' => ['canvas'],
      ],
    ],
  ]);
  $brand_kit->save();
}

/**
 * Remove incorrect dependency from config.
 */
function canvas_post_update_0015_remove_wrong_image_style_dependency_in_field_configs(array &$sandbox): void {
  \Drupal::classResolver(ConfigEntityUpdater::class)
    ->update($sandbox, 'field_config', static function (FieldConfig $field): bool {
      $dependencies = $field->getDependencies();
      return \in_array('image.style.canvas_parametrized_width', $dependencies['config'] ?? [], TRUE);
    });
}

/**
 * Pattern config entities' component trees' inputs must be arrays.
 */
function canvas_post_update_0016_pattern_component_inputs_must_be_arrays(array &$sandbox): void {
  $canvasConfigUpdater = \Drupal::service(CanvasConfigUpdater::class);
  \assert($canvasConfigUpdater instanceof CanvasConfigUpdater);
  $canvasConfigUpdater->setDeprecationsEnabled(FALSE);
  \Drupal::classResolver(ConfigEntityUpdater::class)
    ->update($sandbox, Pattern::ENTITY_TYPE_ID, static fn(Pattern $pattern): bool => $canvasConfigUpdater->needsConfigEntityWithComponentTreeInputsAsArrays($pattern));
}

/**
 * Page Region config entities' component trees' inputs must be arrays.
 */
function canvas_post_update_0016_page_region_component_inputs_must_be_arrays(array &$sandbox): void {
  $canvasConfigUpdater = \Drupal::service(CanvasConfigUpdater::class);
  \assert($canvasConfigUpdater instanceof CanvasConfigUpdater);
  $canvasConfigUpdater->setDeprecationsEnabled(FALSE);
  \Drupal::classResolver(ConfigEntityUpdater::class)
    ->update($sandbox, PageRegion::ENTITY_TYPE_ID, static fn(PageRegion $region): bool => $canvasConfigUpdater->needsConfigEntityWithComponentTreeInputsAsArrays($region));
}

/**
 * Content Template config entities' component trees' inputs must be arrays.
 */
function canvas_post_update_0016_content_template_component_inputs_must_be_arrays(array &$sandbox): void {
  $canvasConfigUpdater = \Drupal::service(CanvasConfigUpdater::class);
  \assert($canvasConfigUpdater instanceof CanvasConfigUpdater);
  $canvasConfigUpdater->setDeprecationsEnabled(FALSE);
  \Drupal::classResolver(ConfigEntityUpdater::class)
    ->update($sandbox, ContentTemplate::ENTITY_TYPE_ID, static fn(ContentTemplate $template): bool => $canvasConfigUpdater->needsConfigEntityWithComponentTreeInputsAsArrays($template));
}

/**
 * Component tree fields' default values' inputs must be arrays.
 */
function canvas_post_update_0016_component_tree_field_default_value_inputs(array &$sandbox): void {
  $canvasConfigUpdater = \Drupal::service(CanvasConfigUpdater::class);
  \assert($canvasConfigUpdater instanceof CanvasConfigUpdater);
  $canvasConfigUpdater->setDeprecationsEnabled(FALSE);
  \Drupal::classResolver(ConfigEntityUpdater::class)
    ->update($sandbox, 'field_config', static fn(FieldConfig $field): bool => $canvasConfigUpdater->needsConfigEntityWithComponentTreeInputsAsArrays($field));
}

/**
 * Pattern component trees must use UUID sequence keys.
 */
function canvas_post_update_0017_pattern_component_tree_sequence_keys(array &$sandbox): void {
  $canvasConfigUpdater = \Drupal::service(CanvasConfigUpdater::class);
  \assert($canvasConfigUpdater instanceof CanvasConfigUpdater);
  $canvasConfigUpdater->setDeprecationsEnabled(FALSE);
  \Drupal::classResolver(ConfigEntityUpdater::class)
    ->update($sandbox, Pattern::ENTITY_TYPE_ID, static fn(Pattern $pattern): bool => $canvasConfigUpdater->needsConfigEntityWithComponentTreeSequenceKeysUpdate($pattern));
}

/**
 * Page region component trees must use UUID sequence keys.
 */
function canvas_post_update_0017_page_region_component_tree_sequence_keys(array &$sandbox): void {
  $canvasConfigUpdater = \Drupal::service(CanvasConfigUpdater::class);
  \assert($canvasConfigUpdater instanceof CanvasConfigUpdater);
  $canvasConfigUpdater->setDeprecationsEnabled(FALSE);
  \Drupal::classResolver(ConfigEntityUpdater::class)
    ->update($sandbox, PageRegion::ENTITY_TYPE_ID, static fn(PageRegion $region): bool => $canvasConfigUpdater->needsConfigEntityWithComponentTreeSequenceKeysUpdate($region));
}

/**
 * Content template component trees must use UUID sequence keys.
 */
function canvas_post_update_0017_content_template_component_tree_sequence_keys(array &$sandbox): void {
  $canvasConfigUpdater = \Drupal::service(CanvasConfigUpdater::class);
  \assert($canvasConfigUpdater instanceof CanvasConfigUpdater);
  $canvasConfigUpdater->setDeprecationsEnabled(FALSE);
  \Drupal::classResolver(ConfigEntityUpdater::class)
    ->update($sandbox, ContentTemplate::ENTITY_TYPE_ID, static fn(ContentTemplate $template): bool => $canvasConfigUpdater->needsConfigEntityWithComponentTreeSequenceKeysUpdate($template));
}

/**
 * Update Folder config entities to declare their items as config dependencies.
 */
function canvas_post_update_0018_folder_component_dependencies(array &$sandbox): void {
  \Drupal::classResolver(ConfigEntityUpdater::class)
    ->update($sandbox, Folder::ENTITY_TYPE_ID, static fn(Folder $folder): bool => !empty($folder->get('items')));
}

/**
 * Recompute version hashes of components with a `list_float` prop default.
 */
function canvas_post_update_0019_recompute_list_float_component_version_hashes(array &$sandbox): void {
  $canvasConfigUpdater = \Drupal::service(CanvasConfigUpdater::class);
  \assert($canvasConfigUpdater instanceof CanvasConfigUpdater);
  $canvasConfigUpdater->setDeprecationsEnabled(FALSE);
  \Drupal::classResolver(ConfigEntityUpdater::class)
    ->update($sandbox, Component::ENTITY_TYPE_ID, static fn(Component $component): bool => $canvasConfigUpdater->updateListFloatComponentVersionHash($component));
}

/**
 * Installs the StagedLanguageConfigOverride config entity type.
 */
function canvas_post_update_0020_install_staged_language_config_override_entity_type(array &$sandbox): void {
  $entity_definition_update_manager = \Drupal::service(EntityDefinitionUpdateManagerInterface::class);
  \assert($entity_definition_update_manager instanceof EntityDefinitionUpdateManagerInterface);
  $change_list = $entity_definition_update_manager->getChangeList();
  if (($change_list[StagedLanguageConfigOverride::ENTITY_TYPE_ID]['entity_type'] ?? NULL) === EntityDefinitionUpdateManagerInterface::DEFINITION_CREATED) {
    $entity_definition_update_manager->installEntityType(\Drupal::entityTypeManager()->getDefinition(StagedLanguageConfigOverride::ENTITY_TYPE_ID));
  }
}

/**
 * Store each SDC/code component prop's `derived_schema_metadata`.
 */
function canvas_post_update_0021_store_prop_derived_schema_metadata(array &$sandbox): void {
  $canvasConfigUpdater = \Drupal::service(CanvasConfigUpdater::class);
  \assert($canvasConfigUpdater instanceof CanvasConfigUpdater);
  $canvasConfigUpdater->setDeprecationsEnabled(FALSE);
  \Drupal::classResolver(ConfigEntityUpdater::class)
    ->update($sandbox, Component::ENTITY_TYPE_ID, static fn(Component $component): bool => CanvasConfigUpdater::needsPropDerivedSchemaMetadata($component));
}

/**
 * Enforce symmetrical translation of the Canvas Page `components` base field.
 */
function canvas_post_update_0022_enforce_symmetrical_canvas_page_components_translation(): void {
  // Case 1. Sites without content_translation need no update: the override
  // gets created when content_translation gets installed.
  // @see \Drupal\canvas\Hook\ContentTranslationHooks::modulesInstalled()
  // @see \Drupal\Tests\canvas\Functional\Update\SymmetricalCanvasPageComponentsTranslationUpdateTest::testWithoutContentTranslation
  if (!\Drupal::moduleHandler()->moduleExists('content_translation')) {
    return;
  }
  // Case 2. Sites that used canvas_dev_translation and had invalid config are
  // forced into the only valid config.
  // @see \Drupal\Tests\canvas\Functional\Update\SymmetricalCanvasPageComponentsTranslationUpdateTest::testExistingOverrideWithUnsupportedSettings
  // Case 3. Sites that used canvas_dev_translation and had the right config:
  // an effective no-op.
  // @see \Drupal\Tests\canvas\Functional\Update\SymmetricalCanvasPageComponentsTranslationUpdateTest::testExistingOverrideWithValidSettings
  // Case 4. Sites with content_translation but no base field override yet get
  // it created.
  // @see \Drupal\Tests\canvas\Functional\Update\SymmetricalCanvasPageComponentsTranslationUpdateTest::testMissingOverride
  ComponentTreeFieldSymmetricalTranslationSynchronizer::ensureSymmetricalCanvasPageComponents();
}

/**
 * Convert legacy boolean block `label_display` inputs to strings in content.
 *
 * Core 11.3 (#3547808) made `block.settings` `label_display` a string enum
 * ('0' | 'visible'); data written under 11.2 could hold a boolean, which now
 * fails validation. Rewrite every block component instance whose
 * `label_display` input is a boolean, across all revisions and translations.
 * Config-entity trees and auto-save snapshots are covered by the sibling 0024
 * and 0025 updates.
 *
 * @see \Drupal\canvas\CanvasConfigUpdater::coerceBlockLabelDisplay()
 */
function canvas_post_update_0023_block_label_display_boolean_to_string(array &$sandbox): void {
  $entity_type_manager = \Drupal::entityTypeManager();

  // Build the work list once: every revision (or entity) id of every content
  // entity holding a component_tree field. Every revision must be fixed — the
  // data-health audit validates default, past and forward revisions separately.
  if (!isset($sandbox['items'])) {
    $entity_field_manager = \Drupal::service(EntityFieldManagerInterface::class);
    \assert($entity_field_manager instanceof EntityFieldManagerInterface);
    $sandbox['items'] = [];
    $sandbox['fields'] = [];
    foreach ($entity_field_manager->getFieldMapByFieldType(ComponentTreeItem::PLUGIN_ID) as $entity_type_id => $fields) {
      $sandbox['fields'][$entity_type_id] = \array_keys($fields);
      $query = $entity_type_manager->getStorage($entity_type_id)->getQuery()->accessCheck(FALSE);
      if ($entity_type_manager->getDefinition($entity_type_id)->isRevisionable()) {
        $query->allRevisions();
      }
      // allRevisions() keys the result by revision id, otherwise by entity id.
      foreach (\array_keys($query->execute()) as $id) {
        $sandbox['items'][] = [$entity_type_id, $id];
      }
    }
    $sandbox['total'] = \count($sandbox['items']);
    $sandbox['progress'] = 0;
  }

  $batch = \array_slice($sandbox['items'], $sandbox['progress'], (int) Settings::get('entity_update_batch_size', 50));
  foreach ($batch as [$entity_type_id, $id]) {
    $storage = $entity_type_manager->getStorage($entity_type_id);
    $revisionable = $entity_type_manager->getDefinition($entity_type_id)->isRevisionable();
    if ($revisionable) {
      \assert($storage instanceof RevisionableStorageInterface);
      $entity = $storage->loadRevision($id);
    }
    else {
      $entity = $storage->load($id);
    }
    if (!$entity instanceof ContentEntityInterface) {
      continue;
    }
    $changed = FALSE;
    // Inputs can differ per translation (asymmetric fields), so visit each.
    foreach ($entity->getTranslationLanguages() as $langcode => $language) {
      $translation = $entity->getTranslation($langcode);
      foreach ($sandbox['fields'][$entity_type_id] as $field_name) {
        \assert(\is_string($field_name));
        if (!$translation->hasField($field_name)) {
          continue;
        }
        foreach ($translation->get($field_name) as $item) {
          \assert($item instanceof ComponentTreeItem);
          $changed = CanvasConfigUpdater::coerceBlockLabelDisplay($item) || $changed;
        }
      }
    }
    if ($changed) {
      // Rewrite the revision in place; do not spawn a new one.
      if ($revisionable) {
        $entity->setNewRevision(FALSE);
      }
      $entity->save();
    }
  }

  $sandbox['progress'] += \count($batch);
  $sandbox['#finished'] = $sandbox['total'] == 0 ? 1 : ($sandbox['progress'] / $sandbox['total']);
}

/**
 * Cast boolean block `label_display` inputs to strings in Pattern trees.
 */
function canvas_post_update_0024_pattern_block_label_display_to_string(array &$sandbox): void {
  \Drupal::classResolver(ConfigEntityUpdater::class)
    ->update($sandbox, Pattern::ENTITY_TYPE_ID, static fn(Pattern $pattern): bool => CanvasConfigUpdater::needsBlockLabelDisplayCast($pattern));
}

/**
 * Cast boolean block `label_display` inputs to strings in Page Region trees.
 */
function canvas_post_update_0024_page_region_block_label_display_to_string(array &$sandbox): void {
  \Drupal::classResolver(ConfigEntityUpdater::class)
    ->update($sandbox, PageRegion::ENTITY_TYPE_ID, static fn(PageRegion $region): bool => CanvasConfigUpdater::needsBlockLabelDisplayCast($region));
}

/**
 * Cast boolean block `label_display` inputs to strings in Content Templates.
 */
function canvas_post_update_0024_content_template_block_label_display_to_string(array &$sandbox): void {
  \Drupal::classResolver(ConfigEntityUpdater::class)
    ->update($sandbox, ContentTemplate::ENTITY_TYPE_ID, static fn(ContentTemplate $template): bool => CanvasConfigUpdater::needsBlockLabelDisplayCast($template));
}

/**
 * Cast boolean block `label_display` inputs to strings in field default values.
 */
function canvas_post_update_0024_component_tree_field_default_value_block_label_display_to_string(array &$sandbox): void {
  \Drupal::classResolver(ConfigEntityUpdater::class)
    ->update($sandbox, 'field_config', static fn(FieldConfig $field): bool => CanvasConfigUpdater::needsBlockLabelDisplayCast($field));
}

/**
 * Cast boolean block `label_display` inputs to strings in auto-save snapshots.
 *
 * Auto-save drafts are stored as raw arrays in the `canvas.auto_save`
 * key-value collection and are never validated on load, so a boolean
 * `label_display` written under 11.2 would survive publishing and only fail
 * then. Rewrite every stored block instance whose `label_display` is bool.
 *
 * @todo Batch via $sandbox for very large auto-save stores.
 * @todo Verify the two stored `inputs` shapes (JSON string for content, array
 *   for config) against real 11.2 auto-save data, and whether the data-health
 *   audit re-hashes snapshots (if so, refresh the entry hash here).
 */
function canvas_post_update_0025_auto_save_block_label_display_to_string(array &$sandbox): void {
  $store = \Drupal::keyValue(AutoSaveManager::AUTO_SAVE_STORE);
  $changed_keys = [];
  foreach ($store->getAll() as $key => $entry) {
    if (!\is_array($entry) || !\array_key_exists('data', $entry) || !\is_array($entry['data'])) {
      continue;
    }
    if (_canvas_coerce_block_label_display_in_raw($entry['data'])) {
      $store->set($key, $entry);
      $changed_keys[] = $key;
    }
  }
  if ($changed_keys !== []) {
    \Drupal::service(CacheTagsInvalidatorInterface::class)->invalidateTags([AutoSaveManager::CACHE_TAG]);
  }
}

/**
 * Recursively coerces block `label_display` inputs in a raw auto-save array.
 *
 * A component instance is any associative array carrying both a `component_id`
 * (a "block.*" plugin ID) and an `inputs` member. `inputs` is a JSON string for
 * content-entity component-tree items and a decoded array for config-entity
 * trees; both are handled. Mutates $data by reference; returns TRUE if changed.
 */
function _canvas_coerce_block_label_display_in_raw(array &$data): bool {
  $changed = FALSE;
  if (
    isset($data['component_id']) && \is_string($data['component_id'])
    && \str_starts_with($data['component_id'], BlockComponent::SOURCE_PLUGIN_ID . '.')
    && \array_key_exists('inputs', $data)
  ) {
    $inputs = $data['inputs'];
    $was_string = \is_string($inputs);
    if ($was_string) {
      $inputs = Json::decode($inputs);
    }
    if (\is_array($inputs) && \array_key_exists('label_display', $inputs) && \is_bool($inputs['label_display'])) {
      $inputs['label_display'] = $inputs['label_display'] ? 'visible' : '0';
      $data['inputs'] = $was_string ? Json::encode($inputs) : $inputs;
      $changed = TRUE;
    }
  }
  foreach ($data as &$value) {
    if (\is_array($value)) {
      $changed = _canvas_coerce_block_label_display_in_raw($value) || $changed;
    }
  }
  return $changed;
}

/**
 * Rehash existing auto-save items with the strengthened normalization.
 *
 * Changes to AutoSaveManager::toStorableArray() and ::normalizeEntity() mean
 * the data and hashes stored in existing auto-save items may be stale. This
 * rebuilds data, data_hash, and original_hash in place — using the new
 * normalization — without touching any other auto-save item metadata
 * (owner, updated, label, …).
 *
 * @see \Drupal\canvas\AutoSave\AutoSaveManager::normalizeEntity()
 * @see \Drupal\canvas\AutoSave\AutoSaveManager::toStorableArray()
 */
function canvas_post_update_0026_rehash_auto_save_items(): void {
  $auto_save_store = \Drupal::service('keyvalue')->get(AutoSaveManager::AUTO_SAVE_STORE);
  $entity_type_manager = \Drupal::service(EntityTypeManagerInterface::class);

  // AutoSaveManager's normalization helpers are private static. Use reflection
  // to reach the necessary helpers without converting them to public.
  $normalize = new \ReflectionMethod(AutoSaveManager::class, 'normalizeEntity');
  $generate_hash = new \ReflectionMethod(AutoSaveManager::class, 'generateHash');
  $to_storable = new \ReflectionMethod(AutoSaveManager::class, 'toStorableArray');

  foreach ($auto_save_store->getAll() as $key => $item) {
    \assert(\is_array($item));
    \assert(isset($item['entity_type'], $item['data'], $item['entity_id']));
    $storage = $entity_type_manager->getStorage($item['entity_type']);
    \assert($storage instanceof EntityStorageInterface);

    // Reconstruct the entity from its stored snapshot and rehash with the
    // new normalization.
    try {
      $entity = $storage->create($item['data']);
      $entity->enforceIsNew(FALSE);
      $item['data'] = $to_storable->invoke(NULL, $entity);
      $item['data_hash'] = $generate_hash->invoke(NULL, $normalize->invoke(NULL, $entity));
    }
    catch (\Exception $e) {
      // Auto-saves may contain invalid data by design: only publishing
      // requires valid data. Normalizing invalid data can trigger assertions,
      // for example in optimizeExplicitInput(). With assertions disabled, as
      // they should be on production sites, this does not happen.
      // Canvas warns about enabled assertions before updates run, but that
      // warning is easy to miss or ignore: `drush updb -y` prints it and
      // continues. Hence this message repeats the advice.
      // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase::optimizeExplicitInput()
      // @see \Drupal\canvas\Hook\UpdateHooks::updateRequirements()
      if (\ini_get('zend.assertions') !== '1') {
        throw $e;
      }
      throw new \RuntimeException(\sprintf(
        'Auto-save item %s contains invalid data: %s Disable PHP assertions (zend.assertions) while running database updates per the https://www.drupal.org/docs/develop/drupal-apis/runtime-assertions best practices. Run `drush canvas:doctor --checks=auto_save --details` for details.',
        $key,
        $e->getMessage(),
      ), previous: $e);
    }

    // Recompute original_hash against the currently stored entity so conflict
    // detection stays correct after the normalization change.
    $stored = $storage->loadUnchanged($item['entity_id']);
    \assert($stored instanceof EntityInterface);
    $item[AutoSaveManager::AUTO_SAVE_STORED_ENTITY_HASH_KEY] = $generate_hash->invoke(NULL, $normalize->invoke(NULL, $stored));

    $auto_save_store->set($key, $item);
  }
}

/**
 * Installs the Color config entity type.
 */
function canvas_post_update_0027_install_color_entity_type(): void {
  $entity_definition_update_manager = \Drupal::service(EntityDefinitionUpdateManagerInterface::class);
  \assert($entity_definition_update_manager instanceof EntityDefinitionUpdateManagerInterface);
  $change_list = $entity_definition_update_manager->getChangeList();
  if (($change_list[Color::ENTITY_TYPE_ID]['entity_type'] ?? NULL) === EntityDefinitionUpdateManagerInterface::DEFINITION_CREATED) {
    $entity_definition_update_manager->installEntityType(\Drupal::entityTypeManager()->getDefinition(Color::ENTITY_TYPE_ID));
  }
}

/**
 * Install page variants: entity type, selection field, marker, and settings.
 */
function canvas_post_update_0028_install_page_variants(): void {
  $update_manager = \Drupal::service(EntityDefinitionUpdateManagerInterface::class);
  \assert($update_manager instanceof EntityDefinitionUpdateManagerInterface);
  $entity_type_manager = \Drupal::entityTypeManager();

  // 1. Install the page_variant config entity type.
  if ($update_manager->getEntityType(PageVariant::ENTITY_TYPE_ID) === NULL) {
    $update_manager->installEntityType($entity_type_manager->getDefinition(PageVariant::ENTITY_TYPE_ID));
  }

  // 2. Install the page_variant selection field on canvas_page.
  if ($update_manager->getFieldStorageDefinition('page_variant', 'canvas_page') === NULL) {
    $storage_definitions = \Drupal::service(EntityFieldManagerInterface::class)->getFieldStorageDefinitions('canvas_page');
    if (isset($storage_definitions['page_variant'])) {
      $update_manager->installFieldStorageDefinition('page_variant', 'canvas_page', 'canvas', $storage_definitions['page_variant']);
    }
  }

  // 3. Create the "Page content" marker component (shipped in config/install,
  // which existing sites do not import).
  // @see config/install/canvas.component.marker.page_content.yml
  PageVariantMigration::ensurePageContentMarker();

  // 4. Create the settings object holding the default page variant.
  $settings = \Drupal::configFactory()->getEditable('canvas.settings');
  if ($settings->isNew()) {
    $settings->set('default_page_variant', NULL)->save();
  }
}

/**
 * Convert the default theme's page regions into one page variant.
 *
 * Only the default theme is migrated, and only when it has enabled regions.
 * On the live site the front end always rendered through the active (default)
 * theme's regions, and only the enabled ones, so:
 * - a non-default theme's regions were dormant and become no variant, and
 * - a site whose default theme has no enabled regions was not using Canvas
 *   global regions at all, so nothing is migrated and rendering stays on core
 *   block layout.
 * A site can restructure a leftover theme's regions into a variant by hand, or
 * re-enable Canvas for that theme through the theme settings form. Role
 * permissions need no migration: page variants deliberately reuse the
 * permission page regions used, so a role that could administer the page
 * template keeps that ability over the variant it is converted into.
 *
 * @see \Drupal\canvas\Entity\PageRegion::loadForActiveTheme()
 * @see \Drupal\canvas\Hook\PageRegionHooks::formSystemThemeSettingsSubmit()
 * @see \Drupal\canvas\Entity\PageVariant::ADMIN_PERMISSION
 */
function canvas_post_update_0029_migrate_page_regions_to_variants(): void {
  PageVariantMigration::migrateDefaultTheme();
}

/**
 * Updates the canvas_page `page_variant` selection field to an options list.
 */
function canvas_post_update_0030_page_variant_selection_options(): void {
  $update_manager = \Drupal::entityDefinitionUpdateManager();
  if ($update_manager->getFieldStorageDefinition('page_variant', 'canvas_page') === NULL) {
    // Fresh installs (and sites upgraded by post_update 0028 running after
    // this code landed) already have the options-list definition.
    return;
  }
  // The stored values and column schema are unchanged (a machine name in a
  // varchar column); only the field type and its settings change.
  $storage_definitions = \Drupal::service(EntityFieldManagerInterface::class)->getFieldStorageDefinitions('canvas_page');
  $update_manager->updateFieldStorageDefinition($storage_definitions['page_variant']);
}

/**
 * Moves the canvas_page canonical URL metatag default from field to config.
 *
 * Pages stored `canonical_url: [canvas_page:url]` as a field value, which
 * overrode metatag's front page defaults on the homepage.
 *
 * @see \Drupal\canvas\Hook\PageHooks::ensureMetatagDefaults()
 * @see \Drupal\canvas\Hook\PageHooks::entityBaseFieldInfo()
 */
function canvas_post_update_0031_canvas_page_canonical_url_metatag_default(array &$sandbox): void {
  if (!\Drupal::moduleHandler()->moduleExists('metatag')) {
    $sandbox['#finished'] = 1;
    return;
  }
  $page_storage = \Drupal::entityTypeManager()->getStorage(Page::ENTITY_TYPE_ID);

  if (!isset($sandbox['ids'])) {
    // @phpstan-ignore canvas.noConfigCreatingHelpersInUpdateFunctions (ensureMetatagDefaults() is the only definition of this config. Fresh installs and later metatag installs also get it from there.)
    PageHooks::ensureMetatagDefaults(\Drupal::moduleHandler(), \Drupal::entityTypeManager());
    $sandbox['ids'] = \array_values($page_storage->getQuery()->accessCheck(FALSE)->execute());
    $sandbox['total'] = \count($sandbox['ids']);
    $sandbox['progress'] = 0;
  }

  $batch = \array_slice($sandbox['ids'], $sandbox['progress'], (int) Settings::get('entity_update_batch_size', 50));
  foreach ($page_storage->loadMultiple($batch) as $page) {
    \assert($page instanceof Page);
    $changed = FALSE;
    foreach ($page->getTranslationLanguages() as $langcode => $language) {
      $translation = $page->getTranslation($langcode);
      $tags = metatag_data_decode($translation->get('metatags')->value ?? '');
      // Only remove the untouched default: a customized value is intentional.
      if (($tags['canonical_url'] ?? NULL) === '[canvas_page:url]') {
        unset($tags['canonical_url']);
        $translation->set('metatags', Json::encode($tags));
        $changed = TRUE;
      }
    }
    if ($changed) {
      // Rewrite in place: no new revision, no `changed` timestamp bump.
      $page->setNewRevision(FALSE);
      $page->setSyncing(TRUE);
      $page->save();
    }
  }

  $sandbox['progress'] += \count($batch);
  $sandbox['#finished'] = $sandbox['total'] == 0 ? 1 : ($sandbox['progress'] / $sandbox['total']);
}

/**
 * Installs the empty slot marker component on existing sites.
 */
function canvas_post_update_0032_install_empty_slot_marker(): void {
  // config/install is only processed at module install time, but exposed
  // slots need the marker component to represent empty overrides.
  if (Component::load(Marker::EMPTY_SLOT_COMPONENT_ID)) {
    return;
  }

  // Do not read these values from config/install. That file can change in a
  // later release, and a site can skip releases when it updates.
  $langcode = \Drupal::service(LanguageManagerInterface::class)->getDefaultLanguage()->getId();
  Component::create([
    // Use the same language for the label and the langcode. Otherwise, locale
    // replaces its translation with the English label.
    // @see \Drupal\locale\LocaleConfigSubscriber::onConfigSave()
    'langcode' => $langcode,
    'label' => (string) new TranslatableMarkup('Empty slot', [], ['langcode' => $langcode]),
    'status' => FALSE,
    'dependencies' => ['enforced' => ['module' => ['canvas']]],
    'id' => Marker::EMPTY_SLOT_COMPONENT_ID,
    'provider' => 'canvas',
    'source' => Marker::SOURCE_PLUGIN_ID,
    'source_local_id' => Marker::EMPTY_SLOT_LOCAL_ID,
    'active_version' => '3b12c0b99a6caecc',
    'versioned_properties' => [
      'active' => [
        'settings' => [],
        'fallback_metadata' => ['slot_definitions' => []],
      ],
    ],
  ])->save();
}

/**
 * Install the style library config entity type.
 *
 * @see \Drupal\canvas\Entity\StyleLibrary
 */
function canvas_post_update_0033_install_style_library_entity_type(): void {
  $update_manager = \Drupal::entityDefinitionUpdateManager();
  if ($update_manager->getEntityType(StyleLibrary::ENTITY_TYPE_ID) === NULL) {
    $update_manager->installEntityType(\Drupal::entityTypeManager()->getDefinition(StyleLibrary::ENTITY_TYPE_ID));
  }
}

/**
 * Creates required config that recipes skipped on existing sites.
 *
 * A recipe that installed Canvas or Canvas Personalization without importing
 * their config left out the locked text formats, editors, image styles, the
 * default Segment and the Personalization Components.
 */
function canvas_post_update_0034_create_missing_required_config(): void {
  // @phpstan-ignore canvas.noConfigCreatingHelpersInUpdateFunctions (RequiredConfig::ensureExists() is the definition of this config for sites that a recipe installed. It only creates missing config, with the values that fresh installs and RecipeSubscriber also create.)
  RequiredConfig::ensureExists();
}

/**
 * Rebuilds the container after services gained a new argument.
 *
 * @see \Drupal\canvas\Hook\ContentTemplateHooks
 * @see \Drupal\canvas\Routing\ContentTemplatePreviewEntityConverter
 */
function canvas_post_update_0035_add_sample_entity_generator_argument(): void {
  // Empty update to trigger container rebuild.
}

/**
 * Rebuilds the container after the layout API controller gained a service.
 *
 * The autowired controller now gets the new LayoutCapabilities service in
 * place of the content translation synchronizer.
 *
 * @see \Drupal\canvas\Editor\LayoutCapabilities
 * @see \Drupal\canvas\Controller\ApiLayoutController
 */
function canvas_post_update_0036_add_layout_capabilities_service(): void {
  // Empty update to trigger container rebuild.
}

/**
 * Rebuilds caches after colors gained a description.
 *
 * The `canvas.color.*` config schema and the Color entity type's config export
 * list both gained `description`. Until the cached schema and entity type
 * definition are rebuilt, a saved description is dropped.
 *
 * @see \Drupal\canvas\Entity\Color
 */
function canvas_post_update_0037_color_description(): void {
  // Empty update to trigger cache rebuild.
}
