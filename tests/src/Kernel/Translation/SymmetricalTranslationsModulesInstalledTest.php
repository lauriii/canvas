<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\Translation;

use Drupal\canvas\ContentTranslation\ComponentTreeFieldSymmetricalTranslationSynchronizer;
use Drupal\canvas\Entity\Page;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Extension\ModuleInstallerInterface;
use Drupal\Core\Field\Entity\BaseFieldOverride;
use Drupal\Core\Recipe\RecipeRunner;
use Drupal\field\Entity\FieldConfig;
use Drupal\field\Entity\FieldStorageConfig;
use Drupal\FunctionalTests\Core\Recipe\RecipeTestTrait;
use Drupal\node\Entity\NodeType;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\Tests\canvas\Traits\CanvasFieldCreationTrait;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RequiresMethod;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;

/**
 * Tests the symmetrical translation settings set on module install and save.
 *
 * @see \Drupal\canvas\Hook\ContentTranslationHooks::modulesInstalled()
 * @see \Drupal\canvas\Hook\ContentTranslationHooks::fieldConfigPresave()
 */
#[Group('canvas')]
#[Group('canvas_translation')]
#[RunTestsInSeparateProcesses]
final class SymmetricalTranslationsModulesInstalledTest extends CanvasKernelTestBase {

  use CanvasFieldCreationTrait;
  use RecipeTestTrait;

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    $this->installEntitySchema('user');
    $this->installEntitySchema('path_alias');
    $this->installEntitySchema(Page::ENTITY_TYPE_ID);
  }

  /**
   * Installing content_translation after canvas must create the override.
   */
  public function testInstallingContentTranslationCreatesOverride(): void {
    self::assertNull(BaseFieldOverride::loadByName(Page::ENTITY_TYPE_ID, Page::ENTITY_TYPE_ID, 'components'));

    $this->container->get(ModuleInstallerInterface::class)->install(['language', 'content_translation']);

    $override = $this->container->get(EntityTypeManagerInterface::class)
      ->getStorage('base_field_override')
      ->load(\sprintf('%s.%s.components', Page::ENTITY_TYPE_ID, Page::ENTITY_TYPE_ID));
    self::assertInstanceOf(BaseFieldOverride::class, $override);
    self::assertSame([
      'inputs' => 'inputs',
      'tree' => '0',
    ], $override->getThirdPartySetting('content_translation', 'translation_sync'));
    self::assertEntityIsValid($override);
  }

  /**
   * Installing content_translation later makes existing slot fields symmetric.
   *
   * @legacy-covers \Drupal\canvas\ContentTranslation\ComponentTreeFieldSymmetricalTranslationSynchronizer::ensureSymmetricalSlotFields
   */
  public function testInstallingContentTranslationSetsSlotFieldTranslationSync(): void {
    $this->enableModules(['field', 'node', 'text']);
    $this->installEntitySchema('node');
    NodeType::create(['type' => 'article', 'name' => 'Article'])->save();
    NodeType::create(['type' => 'page', 'name' => 'Page'])->save();
    // Slot fields on two bundles, and a component_tree field that is not a
    // slot field.
    $this->createComponentTreeField('node', 'article', 'canvas_slot_sidebar');
    $field_storage = FieldStorageConfig::loadByName('node', 'canvas_slot_sidebar');
    self::assertInstanceOf(FieldStorageConfig::class, $field_storage);
    FieldConfig::create(['field_storage' => $field_storage, 'bundle' => 'page'])->save();
    $this->createComponentTreeField('node', 'article', 'legacy_tree');

    $this->container->get(ModuleInstallerInterface::class)->install(['language', 'content_translation']);

    $symmetrical = ['inputs' => 'inputs', 'tree' => '0'];
    foreach (['article', 'page'] as $bundle) {
      $slot_field = FieldConfig::loadByName('node', $bundle, 'canvas_slot_sidebar');
      self::assertInstanceOf(FieldConfig::class, $slot_field);
      self::assertSame($symmetrical, $slot_field->getThirdPartySetting('content_translation', 'translation_sync'));
      self::assertEntityIsValid($slot_field);
    }
    // Other component_tree fields are not changed.
    self::assertNull(FieldConfig::loadByName('node', 'article', 'legacy_tree')?->getThirdPartySetting('content_translation', 'translation_sync'));
  }

  /**
   * A slot field's setting that is not symmetrical is replaced.
   *
   * @legacy-covers \Drupal\canvas\ContentTranslation\ComponentTreeFieldSymmetricalTranslationSynchronizer::ensureSymmetricalSlotFields
   */
  public function testEnsureSymmetricalSlotFieldsReplacesAsymmetricalTranslationSync(): void {
    $this->enableModules(['field', 'node', 'text']);
    $this->installEntitySchema('node');
    NodeType::create(['type' => 'article', 'name' => 'Article'])->save();
    $this->createComponentTreeField('node', 'article', 'canvas_slot_sidebar');
    $this->container->get(ModuleInstallerInterface::class)->install(['language', 'content_translation']);

    // Mark the field as syncing, as a config import does: saving it then does
    // not force the symmetrical setting.
    // @see \Drupal\canvas\Hook\ContentTranslationHooks::fieldConfigPresave()
    $asymmetrical = ['inputs' => 'inputs', 'tree' => 'tree'];
    $slot_field = FieldConfig::loadByName('node', 'article', 'canvas_slot_sidebar');
    self::assertInstanceOf(FieldConfig::class, $slot_field);
    $slot_field->setThirdPartySetting('content_translation', 'translation_sync', $asymmetrical);
    $slot_field->setSyncing(TRUE);
    $slot_field->save();
    self::assertSame($asymmetrical, FieldConfig::loadByName('node', 'article', 'canvas_slot_sidebar')?->getThirdPartySetting('content_translation', 'translation_sync'));

    ComponentTreeFieldSymmetricalTranslationSynchronizer::ensureSymmetricalSlotFields();

    $slot_field = FieldConfig::loadByName('node', 'article', 'canvas_slot_sidebar');
    self::assertInstanceOf(FieldConfig::class, $slot_field);
    self::assertSame(['inputs' => 'inputs', 'tree' => '0'], $slot_field->getThirdPartySetting('content_translation', 'translation_sync'));
  }

  /**
   * A recipe that installs content_translation must set the settings too.
   *
   * Core installs a recipe's modules as "syncing", but without a config import
   * whose validation checks the settings.
   *
   * Skipped before Drupal 11.4.8: Canvas cannot tell a recipe from a config
   * import without RecipeRunner::isApplying().
   *
   * @see \Drupal\Core\Recipe\RecipeRunner::installModules()
   * @todo Remove the RequiresMethod attribute in https://git.drupalcode.org/project/canvas/-/work_items/3592438, which makes Canvas require Drupal 11.4.8
   */
  #[RequiresMethod(RecipeRunner::class, 'isApplying')]
  public function testRecipeInstallingContentTranslationSetsTranslationSync(): void {
    $this->enableModules(['field', 'node', 'text']);
    $this->installEntitySchema('node');
    NodeType::create(['type' => 'article', 'name' => 'Article'])->save();
    $this->createComponentTreeField('node', 'article', 'canvas_slot_sidebar');

    RecipeRunner::processRecipe($this->createRecipe([
      'name' => 'Content translation',
      'install' => ['language', 'content_translation'],
    ]));

    $symmetrical = ['inputs' => 'inputs', 'tree' => '0'];
    self::assertSame($symmetrical, FieldConfig::loadByName('node', 'article', 'canvas_slot_sidebar')?->getThirdPartySetting('content_translation', 'translation_sync'));
    self::assertSame($symmetrical, BaseFieldOverride::loadByName(Page::ENTITY_TYPE_ID, Page::ENTITY_TYPE_ID, 'components')?->getThirdPartySetting('content_translation', 'translation_sync'));
  }

  /**
   * Saving a slot field with a translatable tree forces the symmetrical setting.
   *
   * @legacy-covers \Drupal\canvas\Hook\ContentTranslationHooks::fieldConfigPresave
   */
  public function testSavingSlotFieldForcesSymmetricalTranslationSync(): void {
    $this->setUpArticleWithContentTranslation();
    $this->createComponentTreeField('node', 'article', 'canvas_slot_sidebar');
    $slot_field = FieldConfig::loadByName('node', 'article', 'canvas_slot_sidebar');
    self::assertInstanceOf(FieldConfig::class, $slot_field);

    $slot_field->setThirdPartySetting('content_translation', 'translation_sync', ['inputs' => 'inputs', 'tree' => 'tree'])->save();

    self::assertSame(['inputs' => 'inputs', 'tree' => '0'], FieldConfig::loadByName('node', 'article', 'canvas_slot_sidebar')?->getThirdPartySetting('content_translation', 'translation_sync'));
  }

  /**
   * Creating a slot field without a setting sets the symmetrical setting.
   *
   * @legacy-covers \Drupal\canvas\Hook\ContentTranslationHooks::fieldConfigPresave
   */
  public function testCreatingSlotFieldSetsSymmetricalTranslationSync(): void {
    $this->setUpArticleWithContentTranslation();

    $this->createComponentTreeField('node', 'article', 'canvas_slot_sidebar');

    $slot_field = FieldConfig::loadByName('node', 'article', 'canvas_slot_sidebar');
    self::assertInstanceOf(FieldConfig::class, $slot_field);
    self::assertSame(['inputs' => 'inputs', 'tree' => '0'], $slot_field->getThirdPartySetting('content_translation', 'translation_sync'));
    self::assertContains('content_translation', $slot_field->getDependencies()['module'] ?? []);
    self::assertEntityIsValid($slot_field);
  }

  /**
   * Saving a component_tree field that is not a slot field keeps its setting.
   *
   * @legacy-covers \Drupal\canvas\Hook\ContentTranslationHooks::fieldConfigPresave
   */
  public function testSavingOtherComponentTreeFieldKeepsTranslationSync(): void {
    $this->setUpArticleWithContentTranslation();
    $this->createComponentTreeField('node', 'article', 'legacy_tree');
    $legacy_field = FieldConfig::loadByName('node', 'article', 'legacy_tree');
    self::assertInstanceOf(FieldConfig::class, $legacy_field);
    $asymmetrical = ['inputs' => 'inputs', 'tree' => 'tree'];

    $legacy_field->setThirdPartySetting('content_translation', 'translation_sync', $asymmetrical)->save();

    self::assertSame($asymmetrical, FieldConfig::loadByName('node', 'article', 'legacy_tree')?->getThirdPartySetting('content_translation', 'translation_sync'));
  }

  /**
   * Installs the node `article` bundle, language and content_translation.
   */
  private function setUpArticleWithContentTranslation(): void {
    $this->enableModules(['field', 'node', 'text']);
    $this->installEntitySchema('node');
    NodeType::create(['type' => 'article', 'name' => 'Article'])->save();
    $this->container->get(ModuleInstallerInterface::class)->install(['language', 'content_translation']);
  }

  /**
   * Uninstalling content_translation removes the setting from slot fields.
   *
   * @legacy-covers \Drupal\canvas\Hook\ContentTranslationHooks::modulePreuninstall
   */
  public function testUninstallingContentTranslationRemovesSlotFieldTranslationSync(): void {
    $this->enableModules(['field', 'node', 'text']);
    $this->installEntitySchema('node');
    // Uninstalling a module deletes its rows from this table.
    $this->installSchema('user', ['users_data']);
    NodeType::create(['type' => 'article', 'name' => 'Article'])->save();
    $this->createComponentTreeField('node', 'article', 'canvas_slot_sidebar');
    $this->container->get(ModuleInstallerInterface::class)->install(['language', 'content_translation']);
    self::assertSame(['content_translation'], FieldConfig::loadByName('node', 'article', 'canvas_slot_sidebar')?->getThirdPartyProviders());

    $this->container->get(ModuleInstallerInterface::class)->uninstall(['content_translation']);

    $slot_field = FieldConfig::loadByName('node', 'article', 'canvas_slot_sidebar');
    self::assertInstanceOf(FieldConfig::class, $slot_field);
    self::assertSame([], $slot_field->getThirdPartyProviders());
    self::assertNotContains('content_translation', $slot_field->getDependencies()['module'] ?? []);
  }

}
