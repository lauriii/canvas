<?php

declare(strict_types=1);

namespace Drupal\canvas\Hook;

use Drupal\canvas\ContentTranslation\ComponentTreeFieldSymmetricalTranslationSynchronizer;
use Drupal\canvas\Controller\ApiContentTemplateSlotFieldController;
use Drupal\canvas\Plugin\Validation\Constraint\ComponentTreeSymmetricalTranslationConstraint;
use Drupal\Core\Entity\ContentEntityTypeInterface;
use Drupal\Core\Extension\ModuleHandlerInterface;
use Drupal\Core\Field\FieldConfigInterface;
use Drupal\Core\Hook\Attribute\Hook;
use Drupal\Core\Recipe\RecipeRunner;

/**
 * Hook implementations for content_translation integration.
 */
final class ContentTranslationHooks {

  /**
   * Whether the content_translation module is being uninstalled.
   *
   * @see self::modulePreuninstall()
   */
  private bool $contentTranslationIsBeingUninstalled = FALSE;

  public function __construct(
    private readonly ModuleHandlerInterface $moduleHandler,
  ) {}

  /**
   * Implements hook_entity_type_alter().
   *
   * Attaches the ComponentTreeSymmetricalTranslation constraint to all
   * translatable entity types, so that saves are rejected when non-translatable
   * component input keys differ from the default translation.
   *
   * Only active when `content_translation` is installed.
   *
   * @see \Drupal\canvas\Plugin\Validation\Constraint\ComponentTreeSymmetricalTranslationConstraint
   * @see \Drupal\content_translation\Plugin\Validation\Constraint\ContentTranslationSynchronizedFieldsConstraint
   */
  #[Hook('entity_type_alter')]
  public function entityTypeAlter(array &$entity_types): void {
    // @todo Refactor to use `HookDependsOnModule` once Canvas depends on Drupal 11.5's https://www.drupal.org/node/3548805
    if (!$this->moduleHandler->moduleExists('content_translation')) {
      return;
    }

    // A sibling exists for config-defined component trees.
    // @see \Drupal\canvas\Hook\ConfigTranslationHooks::entityTypeAlter()
    // @see \Drupal\canvas\Plugin\Validation\Constraint\CanvasConfigEntityTranslationsAreValidConstraint
    foreach ($entity_types as $entity_type) {
      if ($entity_type instanceof ContentEntityTypeInterface && $entity_type->isTranslatable()) {
        $entity_type->addConstraint(ComponentTreeSymmetricalTranslationConstraint::PLUGIN_ID);
      }
    }
  }

  /**
   * Implements hook_modules_installed().
   *
   * Ensures the Canvas Page `components` base field override exists with the
   * symmetrical `translation_sync` setting whenever canvas and
   * content_translation are both installed, in whichever order, also when a
   * recipe installs them on Drupal 11.4.8 or newer. Every slot field that
   * exists at that time gets the same setting, also if it has another setting.
   *
   * @see \Drupal\canvas\ContentTranslation\ComponentTreeFieldSymmetricalTranslationSynchronizer::ensureSymmetricalCanvasPageComponents()
   * @see \Drupal\canvas\ContentTranslation\ComponentTreeFieldSymmetricalTranslationSynchronizer::ensureSymmetricalSlotFields()
   */
  #[Hook('modules_installed')]
  public function modulesInstalled(array $modules, bool $is_syncing): void {
    // During a config import, the override and the slot field settings come
    // from the imported config itself, which the config import validator
    // checked. Core also installs a recipe's modules as "syncing", without
    // that check, so the settings are still set then.
    // @see \Drupal\canvas\EventSubscriber\SymmetricalTranslationsConfigImportValidator
    // @see \Drupal\Core\Recipe\RecipeRunner::installModules()
    // `is_callable()`, not `method_exists()`: PHPStan then reports no error on
    // Drupal 11.4.8 or newer. The errors on older Drupal are in the baseline.
    // @see phpstan-ignores-non-min-core-version.neon
    // @todo Remove the is_callable() call and both PHPStan baseline entries in https://git.drupalcode.org/project/canvas/-/work_items/3592438, which makes Canvas require Drupal 11.4.8: that version has RecipeRunner::isApplying()
    $is_applying_recipe = \is_callable([RecipeRunner::class, 'isApplying']) && RecipeRunner::isApplying();
    if ($is_syncing && !$is_applying_recipe) {
      return;
    }
    if (\array_intersect(['canvas', 'content_translation'], $modules) === []) {
      return;
    }
    if (!$this->moduleHandler->moduleExists('content_translation')) {
      return;
    }
    ComponentTreeFieldSymmetricalTranslationSynchronizer::ensureSymmetricalCanvasPageComponents();
    ComponentTreeFieldSymmetricalTranslationSynchronizer::ensureSymmetricalSlotFields();
  }

  /**
   * Implements hook_ENTITY_TYPE_presave() for field_config entities.
   *
   * If content_translation is installed, forces symmetrical translation on
   * every `canvas_slot_*` component tree field, whichever code saves it: the
   * HTTP API, the content language settings form, Field UI, a recipe or
   * custom code.
   *
   * The field is not changed in two cases:
   * 1. A save by a config import: the config import validator rejects such a
   *    field instead.
   * 2. A save while content_translation is being uninstalled: core then saves
   *    the field without its content_translation settings.
   *
   * @see \Drupal\canvas\EventSubscriber\SymmetricalTranslationsConfigImportValidator
   * @see \Drupal\Core\Config\ConfigManager::uninstall()
   */
  #[Hook('field_config_presave')]
  public function fieldConfigPresave(FieldConfigInterface $field_config): void {
    if ($field_config->isSyncing() || $this->contentTranslationIsBeingUninstalled) {
      return;
    }
    // @todo Refactor to use `HookDependsOnModule` once Canvas depends on Drupal 11.5's https://www.drupal.org/node/3548805
    if (!$this->moduleHandler->moduleExists('content_translation')) {
      return;
    }
    if (!ApiContentTemplateSlotFieldController::isSlotField($field_config->getType(), $field_config->getName())) {
      return;
    }
    if ($field_config->getThirdPartySetting('content_translation', 'translation_sync') === ComponentTreeFieldSymmetricalTranslationSynchronizer::SYMMETRICAL_TRANSLATION_SYNC) {
      return;
    }
    ComponentTreeFieldSymmetricalTranslationSynchronizer::setSymmetricalSlotFieldTranslation($field_config);
    // Core invokes this hook after the field calculated its dependencies, so
    // add the dependency on the content_translation module here.
    // @see \Drupal\Core\Entity\EntityStorageBase::doPreSave()
    $field_config->calculateDependencies();
  }

  /**
   * Implements hook_module_preuninstall().
   *
   * Core invokes this hook before it removes the content_translation settings
   * from every field, and content_translation is still installed at that time.
   * The container is rebuilt after the uninstall, which discards this object
   * and its flag. If the uninstall throws an exception, the flag stays set
   * for the rest of the request.
   *
   * @see \Drupal\Core\Extension\ModuleInstaller::uninstall()
   */
  #[Hook('module_preuninstall')]
  public function modulePreuninstall(string $module): void {
    if ($module === 'content_translation') {
      $this->contentTranslationIsBeingUninstalled = TRUE;
    }
  }

}
