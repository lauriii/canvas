<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Functional\Update;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\PageVariant;
use Drupal\canvas\Plugin\Canvas\ComponentSource\Marker;
use Drupal\Core\Config\StorageCacheInterface;
use Drupal\Core\Config\StorageInterface;
use Drupal\Tests\ConfigTestTrait;
use PHPUnit\Framework\Attributes\CoversFunction;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;

/**
 * Tests installing page variants and migrating page regions to a variant.
 */
#[CoversFunction('canvas_post_update_0028_install_page_variants')]
#[CoversFunction('canvas_post_update_0029_migrate_page_regions_to_variants')]
#[CoversFunction('canvas_post_update_0030_page_variant_selection_options')]
#[RunTestsInSeparateProcesses]
#[Group('canvas')]
final class PageVariantsInstallAndMigrateUpdateTest extends CanvasUpdatePathTestBase {

  use ConfigTestTrait;

  protected $defaultTheme = 'stark';

  /**
   * {@inheritdoc}
   */
  protected function setDatabaseDumpFiles(): void {
    $this->databaseDumpFiles[] = \dirname(__DIR__, 3) . '/fixtures/update/drupal-11.3.0-with-canvas-1.2.0.bare.php.gz';
    $this->databaseDumpFiles[] = \dirname(__DIR__, 3) . '/fixtures/update/page_variants/add-stark-page-region.php';
    $this->databaseDumpFiles[] = \dirname(__DIR__, 3) . '/fixtures/update/page_variants/add-skipped-page-regions.php';
    $this->databaseDumpFiles[] = \dirname(__DIR__, 3) . '/fixtures/update/page_variants/add-page-region-draft-translation-and-stale-region.php';
  }

  /**
   * Tests that page variants are installed and page regions migrated.
   */
  public function testPageVariantsInstalledAndPageRegionsMigrated(): void {
    // The fixture site predates page variants and exposed slots entirely.
    $this->assertTrue(\Drupal::config('canvas.component.' . Marker::EMPTY_SLOT_COMPONENT_ID)->isNew());
    $this->assertNull(\Drupal::entityDefinitionUpdateManager()->getEntityType(PageVariant::ENTITY_TYPE_ID));
    $this->assertTrue(\Drupal::configFactory()->get('canvas.settings')->isNew());
    $this->assertFalse(\Drupal::moduleHandler()->moduleExists('canvas_page_template_component'));

    $this->runUpdates();

    // 0028: the entity type, the selection field on canvas_page, the "Page
    // content" marker component, and the settings object all exist.
    $this->assertNotNull(\Drupal::entityDefinitionUpdateManager()->getEntityType(PageVariant::ENTITY_TYPE_ID));
    $this->assertNotNull(\Drupal::entityDefinitionUpdateManager()->getFieldStorageDefinition('page_variant', 'canvas_page'));
    $marker = Component::load(Marker::PAGE_CONTENT_COMPONENT_ID);
    $this->assertNotNull($marker);
    $this->assertEntityIsValid($marker);

    // 0031: the empty slot marker component exists, and is never placeable
    // from the library.
    $empty_slot_marker = Component::load(Marker::EMPTY_SLOT_COMPONENT_ID);
    $this->assertNotNull($empty_slot_marker);
    $this->assertEntityIsValid($empty_slot_marker);
    $this->assertFalse($empty_slot_marker->status());

    // 0029: the stark page region was converted into the `theme_stark`
    // variant, which became the site default (stark is the default theme).
    $this->assertTrue(\Drupal::moduleHandler()->moduleExists('canvas_page_template_component'));
    $template_component = Component::load('theme_page_template.stark');
    $this->assertNotNull($template_component);
    $this->assertEntityIsValid($template_component);

    $variant = PageVariant::load('theme_stark');
    $this->assertNotNull($variant);
    $this->assertEntityIsValid($variant);
    $this->assertSame('Stark theme', $variant->label());
    $this->assertSame('theme_stark', \Drupal::config('canvas.settings')->get(PageVariant::DEFAULT_SETTING));
    // The sync directory is empty, so the generated UUIDs derive from the
    // variant ID. Hard-coding them proves every environment with the same
    // regions produces the same config.
    $this->assertSame('959a2323-7dff-5886-90af-c8c35d0565c2', $variant->uuid());

    // The variant tree is: the theme page template at the root, the marker in
    // its `content` slot, and the region's block re-parented into the
    // `sidebar_first` slot.
    $items = $variant->getComponentTree()->getValue();
    $this->assertCount(3, $items);
    $by_component = \array_column($items, NULL, 'component_id');
    $template_uuid = $by_component['theme_page_template.stark']['uuid'];
    $this->assertSame('6b6549f5-c259-5b30-ac51-2979e10ca872', $template_uuid);
    $this->assertSame('a2d65a26-f342-5646-81b4-35ef57689a66', $by_component[Marker::PAGE_CONTENT_COMPONENT_ID]['uuid']);
    $this->assertArrayNotHasKey('parent_uuid', $by_component['theme_page_template.stark']);
    $this->assertSame($template_uuid, $by_component[Marker::PAGE_CONTENT_COMPONENT_ID]['parent_uuid']);
    $this->assertSame('content', $by_component[Marker::PAGE_CONTENT_COMPONENT_ID]['slot']);
    $this->assertSame($template_uuid, $by_component['block.system_powered_by_block']['parent_uuid']);
    $this->assertSame('sidebar_first', $by_component['block.system_powered_by_block']['slot']);
    $this->assertSame([
      'label' => '',
      'label_display' => '0',
    ], $by_component['block.system_powered_by_block']['inputs']);

    // The disabled `stark.header` region must not resurrect: its block does not
    // appear in the `theme_stark` variant (the tree above stays at 3 items).
    // Neither does the enabled `stark.legacy_zone` region's block: stark's
    // info.yml declares no `legacy_zone` region, so the theme page template
    // component has no matching slot for its items. That stale region can
    // never render or be re-enabled, so its config was deleted outright.
    $this->assertArrayNotHasKey('block.system_messages_block', $by_component);
    $this->assertTrue(\Drupal::config('canvas.page_region.stark.legacy_zone')->isNew());

    // Canvas Stark is not the default theme, so its region is not migrated even
    // though it is enabled: only the default theme rendered through regions. No
    // `theme_canvas_stark` variant is created, and the site default stays
    // `theme_stark`.
    $this->assertNull(PageVariant::load('theme_canvas_stark'));
    $this->assertSame('theme_stark', \Drupal::config('canvas.settings')->get(PageVariant::DEFAULT_SETTING));

    // The pending `stark.sidebar_first` draft was converted into one
    // auto-saved draft on the variant: the same slot placement, applied to the
    // draft's tree. The stored variant above keeps the published inputs; the
    // draft carries the editor's unpublished label change.
    $auto_save_manager = \Drupal::service(AutoSaveManager::class);
    \assert($auto_save_manager instanceof AutoSaveManager);
    $draft_variant = $auto_save_manager->getAutoSaveEntity($variant)->entity;
    $this->assertInstanceOf(PageVariant::class, $draft_variant);
    $draft_items = $draft_variant->getComponentTree()->getValue();
    $this->assertCount(3, $draft_items);
    $draft_by_component = \array_column($draft_items, NULL, 'component_id');
    $this->assertSame($template_uuid, $draft_by_component['block.system_powered_by_block']['parent_uuid']);
    $this->assertSame('sidebar_first', $draft_by_component['block.system_powered_by_block']['slot']);
    $this->assertSame([
      'label' => 'Powered by Drupal (draft)',
      'label_display' => 'visible',
    ], $draft_by_component['block.system_powered_by_block']['inputs']);
    // The draft and the stored variant share the template and marker instance
    // UUIDs, so publishing the draft evolves the stored tree instead of
    // replacing it wholesale.
    $this->assertSame($template_uuid, $draft_by_component['theme_page_template.stark']['uuid']);
    $this->assertSame($by_component[Marker::PAGE_CONTENT_COMPONENT_ID]['uuid'], $draft_by_component[Marker::PAGE_CONTENT_COMPONENT_ID]['uuid']);
    // The consumed region entry is gone from the auto-save store.
    $this->assertNull(\Drupal::keyValue(AutoSaveManager::AUTO_SAVE_STORE)->get('page_region:stark.sidebar_first'));

    // The region's French translation override carried over onto the variant:
    // item UUIDs are preserved by the conversion and are the override keys.
    // cspell:ignore Propulsé
    $config_storage = \Drupal::service(StorageCacheInterface::class);
    \assert($config_storage instanceof StorageInterface);
    $this->assertSame([
      'component_tree' => [
        '5d306ef8-0778-4bd2-adcf-59e764ee73d5' => [
          'inputs' => [
            'label' => 'Propulsé par Drupal',
          ],
        ],
      ],
    ], $config_storage->createCollection('language.fr')->read('canvas.page_variant.theme_stark'));
  }

  /**
   * Tests that the migration reuses the UUIDs of a variant in the sync folder.
   *
   * This is a second environment's `drush deploy`: the updates run while the
   * sync directory holds the first environment's export, which is imported
   * next.
   */
  public function testAdoptsSyncDirectoryUuids(): void {
    // The first environment ran the migration with random UUIDs, then exported
    // its config. Its export holds the same tree as this environment's
    // migration builds, under the first environment's identifiers. The
    // component versions are filled in once the updates have created the
    // components: the migration reads only the identifiers.
    $first_environment = [
      'uuid' => 'a3c9d7e2-4f1b-4c8a-9e6d-2b7f0c1a5d34',
      'template' => 'b1e8f4a6-3c2d-4e7f-8a9b-0c1d2e3f4a5b',
      'marker' => 'c7d6e5f4-a3b2-4c1d-9e0f-1a2b3c4d5e6f',
    ];
    $export = [
      'uuid' => $first_environment['uuid'],
      'langcode' => 'en',
      'status' => TRUE,
      'dependencies' => [
        'config' => [
          'canvas.component.block.system_powered_by_block',
          'canvas.component.' . Marker::PAGE_CONTENT_COMPONENT_ID,
          'canvas.component.theme_page_template.stark',
        ],
      ],
      'id' => 'theme_stark',
      'label' => 'Stark theme',
      'description' => NULL,
      'component_tree' => [
        $first_environment['template'] => [
          'uuid' => $first_environment['template'],
          'component_id' => 'theme_page_template.stark',
          'component_version' => '',
          'inputs' => [],
        ],
        $first_environment['marker'] => [
          'parent_uuid' => $first_environment['template'],
          'slot' => 'content',
          'uuid' => $first_environment['marker'],
          'component_id' => Marker::PAGE_CONTENT_COMPONENT_ID,
          'component_version' => '',
          'inputs' => [],
        ],
        '5d306ef8-0778-4bd2-adcf-59e764ee73d5' => [
          'parent_uuid' => $first_environment['template'],
          'slot' => 'sidebar_first',
          'uuid' => '5d306ef8-0778-4bd2-adcf-59e764ee73d5',
          'component_id' => 'block.system_powered_by_block',
          'component_version' => '',
          'inputs' => [
            'label' => '',
            'label_display' => '0',
          ],
        ],
      ],
      'exposed_slots' => [],
    ];
    $sync_storage = \Drupal::service('config.storage.sync');
    \assert($sync_storage instanceof StorageInterface);
    $sync_storage->write('canvas.page_variant.theme_stark', $export);

    $this->runUpdates();

    $variant = PageVariant::load('theme_stark');
    $this->assertInstanceOf(PageVariant::class, $variant);
    $this->assertSame($first_environment['uuid'], $variant->uuid());
    $by_component = \array_column($variant->getComponentTree()->getValue(), NULL, 'component_id');
    $this->assertSame($first_environment['template'], $by_component['theme_page_template.stark']['uuid']);
    $this->assertSame($first_environment['marker'], $by_component[Marker::PAGE_CONTENT_COMPONENT_ID]['uuid']);
    $this->assertSame($first_environment['template'], $by_component[Marker::PAGE_CONTENT_COMPONENT_ID]['parent_uuid']);
    $this->assertSame($first_environment['template'], $by_component['block.system_powered_by_block']['parent_uuid']);

    // Both environments run the same code, so the export's component versions
    // are this environment's. With them, the migration built exactly the first
    // environment's export.
    $active_storage = \Drupal::service(StorageCacheInterface::class);
    \assert($active_storage instanceof StorageInterface);
    $versions = \array_column($variant->getComponentTree()->getValue(), 'component_version', 'component_id');
    foreach ($export['component_tree'] as &$item) {
      $item['component_version'] = $versions[$item['component_id']];
    }
    unset($item);
    $this->assertSame($export, $active_storage->read('canvas.page_variant.theme_stark'));

    // The deploy then imports the export. The rest of the sync directory equals
    // the active config, so the variant is the only config the import may
    // change. With matching UUIDs it is left in place. A UUID mismatch would
    // recreate it, which discards its auto-saved draft.
    $this->copyConfig($active_storage, $sync_storage);
    $sync_storage->write('canvas.page_variant.theme_stark', $export);
    $this->assertNotContains('canvas.page_variant.theme_stark', $this->configImporter()->getUnprocessedConfiguration('create'));
    $this->configImporter()->import();
    // The draft built from the pending `stark.sidebar_first` region draft
    // survives, and the variant stays the site default.
    $auto_save_manager = \Drupal::service(AutoSaveManager::class);
    \assert($auto_save_manager instanceof AutoSaveManager);
    $variant = PageVariant::load('theme_stark');
    $this->assertInstanceOf(PageVariant::class, $variant);
    $this->assertSame($first_environment['uuid'], $variant->uuid());
    $draft_variant = $auto_save_manager->getAutoSaveEntity($variant)->entity;
    $this->assertInstanceOf(PageVariant::class, $draft_variant);
    $draft_by_component = \array_column($draft_variant->getComponentTree()->getValue(), NULL, 'component_id');
    $this->assertSame('Powered by Drupal (draft)', $draft_by_component['block.system_powered_by_block']['inputs']['label']);
    $this->assertSame($first_environment['marker'], $draft_by_component[Marker::PAGE_CONTENT_COMPONENT_ID]['uuid']);
    $this->assertSame('theme_stark', \Drupal::config('canvas.settings')->get(PageVariant::DEFAULT_SETTING));
  }

}
