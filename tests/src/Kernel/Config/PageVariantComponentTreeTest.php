<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\Config;

use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\PageVariant;
use Drupal\canvas\EventSubscriber\ComponentTreeConfigEntityTransformer;
use Drupal\canvas\Plugin\Canvas\ComponentSource\Marker;
use Drupal\Core\Config\MemoryStorage;
use Drupal\Core\Config\StorageTransformEvent;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;

/**
 * Tests the component tree aspects of the PageVariant config entity type.
 */
#[RunTestsInSeparateProcesses]
#[CoversClass(PageVariant::class)]
#[Group('canvas')]
#[Group('canvas_config_management')]
final class PageVariantComponentTreeTest extends ConfigWithComponentTreeTestBase {

  /**
   * The UUID of the "Page content" marker instance added to every tree.
   */
  private const string MARKER_UUID = 'e2b7f0a8-6d0c-4b3e-9a51-0c4d2f8e7a19';

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    $this->entity = PageVariant::create([
      'id' => 'test_variant',
      'label' => 'Test variant',
    ]);
  }

  /**
   * {@inheritdoc}
   *
   * A page variant tree must contain exactly one "Page content" marker.
   *
   * @see \Drupal\canvas\Plugin\Validation\Constraint\PageVariantHasContentMarkerConstraint
   */
  protected function requiredTreeItems(): array {
    return [
      self::MARKER_UUID => [
        'uuid' => self::MARKER_UUID,
        'component_id' => Marker::PAGE_CONTENT_COMPONENT_ID,
        'component_version' => Component::load(Marker::PAGE_CONTENT_COMPONENT_ID)?->getActiveVersion(),
        'inputs' => [],
      ],
    ];
  }

  /**
   * A variant with no components yet has a `null` tree: nothing to transform.
   *
   * @see config/schema/canvas.schema.yml
   */
  public function testNullComponentTreeIsNotTransformed(): void {
    $config_name = 'canvas.' . PageVariant::ENTITY_TYPE_ID . '.empty';
    $record = [
      'id' => 'empty',
      'label' => 'Empty',
      'component_tree' => NULL,
    ];
    $storage = new MemoryStorage();
    $storage->write($config_name, $record);

    ComponentTreeConfigEntityTransformer::export(new StorageTransformEvent($storage));
    self::assertSame($record, $storage->read($config_name));
    ComponentTreeConfigEntityTransformer::import(new StorageTransformEvent($storage));
    self::assertSame($record, $storage->read($config_name));
  }

}
