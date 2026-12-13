<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\Config;

use Drupal\canvas\Entity\ContentTemplate;
use Drupal\canvas\Entity\PageRegion;
use Drupal\Core\Config\ImportStorageTransformer;
use Drupal\Core\Config\MemoryStorage;
use Drupal\Core\Config\StorageCacheInterface;
use Drupal\Core\Config\StorageInterface;
use Drupal\Core\Field\FieldStorageDefinitionInterface;
use Drupal\field\Entity\FieldConfig;
use Drupal\field\Entity\FieldStorageConfig;
use Drupal\Tests\node\Traits\ContentTypeCreationTrait;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;

/**
 * Tests the component tree aspects of the ContentTemplate config entity type.
 */
#[RunTestsInSeparateProcesses]
#[CoversClass(PageRegion::class)]
#[Group('canvas')]
#[Group('canvas_config_management')]
final class ContentTemplateComponentTreeTest extends ConfigWithComponentTreeTestBase {

  use ContentTypeCreationTrait;

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'field',
    'node',
  ];

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    $this->installEntitySchema('node');
    $this->installConfig('node');
    $this->createContentType(['type' => 'alpha']);
    FieldStorageConfig::create([
      'field_name' => 'field_test',
      'type' => 'text',
      'entity_type' => 'node',
      'cardinality' => FieldStorageDefinitionInterface::CARDINALITY_UNLIMITED,
    ])->save();
    FieldConfig::create([
      'field_name' => 'field_test',
      'entity_type' => 'node',
      'bundle' => 'alpha',
      'label' => 'Test field',
    ])->save();
    $this->generateComponentConfig();
    $this->entity = ContentTemplate::create([
      'content_entity_type_id' => 'node',
      'content_entity_type_bundle' => 'alpha',
      'content_entity_type_view_mode' => 'full',
      'component_tree' => [],
    ]);
  }

  /**
   * Page variant slot fills export and import like the template's own tree.
   *
   * @see \Drupal\canvas\EventSubscriber\ComponentTreeConfigEntityTransformer
   */
  public function testVariantSlotFillsExportImport(): void {
    $parent_uuid = 'a0000000-0000-4000-8000-000000000000';
    $child_uuid = 'b0000000-0000-4000-8000-000000000000';
    $this->entity->set('variant_slot_fills', [
      'hero' => [
        [
          'uuid' => $parent_uuid,
          'component_id' => 'sdc.canvas_test_sdc.props-slots',
          'component_version' => '0e79e884426a53ae',
          'inputs' => ['heading' => 'Parent'],
        ],
        [
          'uuid' => $child_uuid,
          'component_id' => 'sdc.canvas_test_sdc.props-no-slots',
          'component_version' => 'd34b93534777207a',
          'parent_uuid' => $parent_uuid,
          'slot' => 'the_body',
          'inputs' => ['heading' => 'Child'],
        ],
      ],
    ]);
    $this->entity->save();
    $config_name = $this->entity->getConfigDependencyName();
    $active = $this->container->get(StorageCacheInterface::class)->read($config_name);
    \assert(\is_array($active));
    self::assertSame([$parent_uuid, $child_uuid], \array_keys($active['variant_slot_fills']['hero']));

    // The export encodes each instance's position in its sequence key.
    $export_storage = $this->container->get('config.storage.export');
    self::assertInstanceOf(StorageInterface::class, $export_storage);
    $exported = $export_storage->read($config_name);
    \assert(\is_array($exported));
    self::assertSame(["0:$parent_uuid", "0:the_body:0:$child_uuid"], \array_keys($exported['variant_slot_fills']['hero']));

    // The import gives back the active fill.
    $untampered_export = new MemoryStorage();
    $this->copyConfig($export_storage, $untampered_export);
    $import_storage_transformer = $this->container->get(ImportStorageTransformer::class);
    self::assertInstanceOf(ImportStorageTransformer::class, $import_storage_transformer);
    // @phpstan-ignore-next-line offsetAccess.nonOffsetAccessible
    self::assertSame($active['variant_slot_fills'], $import_storage_transformer->transform($untampered_export)->read($config_name)['variant_slot_fills']);
  }

}
