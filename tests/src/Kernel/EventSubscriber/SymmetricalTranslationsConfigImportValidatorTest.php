<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\EventSubscriber;

use Drupal\Core\Config\ConfigImporterException;
use Drupal\Core\Config\StorageCacheInterface;
use Drupal\field\Entity\FieldConfig;
use Drupal\node\Entity\NodeType;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\Tests\canvas\Traits\CanvasFieldCreationTrait;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use PHPUnit\Framework\Attributes\TestWith;

/**
 * Tests that config imports cannot make exposed slot fields asymmetrical.
 *
 * The validator's Canvas Page part is tested next to that field's config
 * schema constraint, whose violations it reports.
 *
 * @see \Drupal\canvas\EventSubscriber\SymmetricalTranslationsConfigImportValidator
 * @see \Drupal\Tests\canvas\Kernel\Translation\CanvasPageComponentsTranslationSyncConfigSchemaTest
 */
#[RunTestsInSeparateProcesses]
#[Group('canvas')]
#[Group('canvas_translation')]
final class SymmetricalTranslationsConfigImportValidatorTest extends CanvasKernelTestBase {

  use CanvasFieldCreationTrait;

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    ...self::CANVAS_KERNEL_TEST_MINIMAL_MODULES,
    'language',
    'content_translation',
  ];

  /**
   * Importing a slot field without the symmetrical setting must fail.
   *
   * No config schema type can match the `canvas_slot_` field name prefix, so
   * the validator compares the setting itself.
   *
   * @param array<string, string>|null $translation_sync
   *   The `translation_sync` setting to stage, or NULL to stage the field
   *   without it.
   *
   * @see \Drupal\canvas\EventSubscriber\SymmetricalTranslationsConfigImportValidator
   */
  #[TestWith([['inputs' => 'inputs', 'tree' => 'tree']], 'asymmetrical — translatable tree')]
  #[TestWith([['inputs' => '0', 'tree' => '0']], 'non-translatable inputs')]
  #[TestWith([NULL], 'absent')]
  #[TestWith([['tree' => '0', 'inputs' => 'inputs']], 'symmetrical, but in another key order')]
  public function testConfigImportRejectsSlotFieldWithoutSymmetricalTranslationSync(?array $translation_sync): void {
    $config_name = 'field.field.node.article.canvas_slot_sidebar';
    $this->enableModules(['field', 'node', 'text']);
    $this->installEntitySchema('node');
    NodeType::create(['type' => 'article', 'name' => 'Article'])->save();
    $this->createComponentTreeField('node', 'article', 'canvas_slot_sidebar');
    $sync_storage = $this->container->get('config.storage.sync');
    $this->copyConfig($this->container->get(StorageCacheInterface::class), $sync_storage);

    $data = $sync_storage->read($config_name);
    self::assertIsArray($data);
    $symmetrical = $data;
    // The label changes too, so that the import below that must succeed has a
    // change to import: without any change, nothing is validated.
    $symmetrical['label'] = 'Sidebar';
    self::assertSame(['inputs' => 'inputs', 'tree' => '0'], $symmetrical['third_party_settings']['content_translation']['translation_sync']);
    if ($translation_sync === NULL) {
      unset($data['third_party_settings']);
    }
    else {
      $data['third_party_settings']['content_translation']['translation_sync'] = $translation_sync;
    }
    $sync_storage->write($config_name, $data);

    $config_importer = $this->configImporter();
    try {
      $config_importer->import();
      $this->fail('The config import must be rejected.');
    }
    catch (ConfigImporterException) {
      $errors = \array_map(strval(...), $config_importer->getErrors());
      self::assertCount(1, $errors);
      self::assertStringContainsString($config_name, $errors[0]);
      // The setting is compared including its key order: the message must say so.
      self::assertStringContainsString("must be { inputs: inputs, tree: '0' }, in this key order.", $errors[0]);
      self::assertStringContainsString('Exposed slot fields support only symmetrical translations', $errors[0]);
    }

    // The same import with the symmetrical combination succeeds.
    $sync_storage->write($config_name, $symmetrical);
    $this->configImporter()->import();
    $slot_field = FieldConfig::loadByName('node', 'article', 'canvas_slot_sidebar');
    self::assertNotNull($slot_field);
    self::assertSame('Sidebar', $slot_field->label());
    self::assertSame(['inputs' => 'inputs', 'tree' => '0'], $slot_field->getThirdPartySetting('content_translation', 'translation_sync'));
  }

  /**
   * Importing must fail for a slot field that the import does not change.
   *
   * The validator checks every slot field in the config to import: an import
   * that installs content_translation does not change a slot field that has no
   * setting.
   *
   * @see \Drupal\canvas\EventSubscriber\SymmetricalTranslationsConfigImportValidator
   */
  public function testConfigImportRejectsUnchangedSlotFieldWithoutSymmetricalTranslationSync(): void {
    $config_name = 'field.field.node.article.canvas_slot_sidebar';
    $this->enableModules(['field', 'node', 'text']);
    $this->installEntitySchema('node');
    NodeType::create(['type' => 'article', 'name' => 'Article'])->save();
    $this->createComponentTreeField('node', 'article', 'canvas_slot_sidebar');
    // Mark the field as syncing, as a config import does: saving it then does
    // not force the symmetrical setting.
    // @see \Drupal\canvas\Hook\ContentTranslationHooks::fieldConfigPresave()
    $slot_field = FieldConfig::loadByName('node', 'article', 'canvas_slot_sidebar');
    self::assertNotNull($slot_field);
    $slot_field->setThirdPartySetting('content_translation', 'translation_sync', ['inputs' => 'inputs', 'tree' => 'tree']);
    $slot_field->setSyncing(TRUE);
    $slot_field->save();
    $active_storage = $this->container->get(StorageCacheInterface::class);
    $sync_storage = $this->container->get('config.storage.sync');
    $this->copyConfig($active_storage, $sync_storage);
    self::assertSame($active_storage->read($config_name), $sync_storage->read($config_name));

    // The import changes only the node type.
    $node_type = $sync_storage->read('node.type.article');
    self::assertIsArray($node_type);
    $node_type['name'] = 'Changed';
    $sync_storage->write('node.type.article', $node_type);

    $config_importer = $this->configImporter();
    try {
      $config_importer->import();
      $this->fail('The config import must be rejected.');
    }
    catch (ConfigImporterException) {
      $errors = \array_map(strval(...), $config_importer->getErrors());
      self::assertCount(1, $errors);
      self::assertStringContainsString($config_name, $errors[0]);
    }
  }

  /**
   * Importing a slot field without the setting succeeds without the module.
   *
   * Without content_translation, a slot field has no `translation_sync`
   * setting, so the validator must not require it.
   *
   * @see \Drupal\canvas\EventSubscriber\SymmetricalTranslationsConfigImportValidator
   */
  public function testConfigImportAllowsSlotFieldWithoutContentTranslation(): void {
    $config_name = 'field.field.node.article.canvas_slot_sidebar';
    $this->disableModules(['content_translation']);
    $this->enableModules(['field', 'node', 'text']);
    $this->installEntitySchema('node');
    NodeType::create(['type' => 'article', 'name' => 'Article'])->save();
    $this->createComponentTreeField('node', 'article', 'canvas_slot_sidebar');
    $sync_storage = $this->container->get('config.storage.sync');
    $this->copyConfig($this->container->get(StorageCacheInterface::class), $sync_storage);
    $data = $sync_storage->read($config_name);
    self::assertIsArray($data);
    self::assertArrayNotHasKey('content_translation', $data['third_party_settings'] ?? []);
    $data['label'] = 'Sidebar';
    $sync_storage->write($config_name, $data);

    $this->configImporter()->import();

    self::assertSame('Sidebar', FieldConfig::loadByName('node', 'article', 'canvas_slot_sidebar')?->label());
  }

}
