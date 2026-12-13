<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\DataType;

use Drupal\canvas\Entity\Page;
use Drupal\canvas\Plugin\DataType\ResolvedComponentInputs;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItem;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemListInstantiatorTrait;
use Drupal\canvas\PropSource\PropSource;
use Drupal\Component\Uuid\UuidInterface;
use Drupal\Core\Cache\Cache;
use Drupal\Core\Cache\CacheableDependencyInterface;
use Drupal\Core\Entity\EntityFieldManagerInterface;
use Drupal\field\Entity\FieldConfig;
use Drupal\field\Entity\FieldStorageConfig;
use Drupal\file\Entity\File;
use Drupal\image\Plugin\Field\FieldType\ImageItem;
use Drupal\media\Entity\Media;
use Drupal\node\Entity\Node;
use Drupal\node\Entity\NodeType;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\Tests\canvas\Traits\ConstraintViolationsTestTrait;
use Drupal\Tests\canvas\Traits\GenerateComponentConfigTrait;
use Drupal\Tests\canvas\Traits\TextWithSummaryModuleTrait;
use Drupal\Tests\image\Kernel\ImageFieldCreationTrait;
use Drupal\Tests\media\Traits\MediaTypeCreationTrait;
use Drupal\Tests\user\Traits\UserCreationTrait;
use PHPUnit\Framework\Attributes\CoversMethod;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;

/**
 * Tests Component Inputs Dependencies.
 *
 * @see \Drupal\Tests\canvas\Unit\DataType\ComponentInputsTest
 * @legacy-covers \Drupal\canvas\Plugin\DataType\ComponentInputs::calculateDependencies
 */
#[RunTestsInSeparateProcesses]
#[Group('canvas')]
#[Group('canvas_data_model')]
#[CoversMethod(ResolvedComponentInputs::class, 'computeValue')]
class ComponentInputsDependenciesTest extends CanvasKernelTestBase {

  use ComponentTreeItemListInstantiatorTrait;
  use ConstraintViolationsTestTrait;
  use GenerateComponentConfigTrait;
  use ImageFieldCreationTrait;
  use MediaTypeCreationTrait;
  use TextWithSummaryModuleTrait;
  use UserCreationTrait;

  private const string TEST_IMAGE_UUID = 'd650b614-3219-4842-9a1f-f9976bdc20be';

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'node',
    'field',
  ];

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    // @todo Stop installing the text_with_summary module once Canvas requires Drupal 12.
    $this->enableModules(self::textWithSummaryModules());
    $this->installConfig('filter');
    $this->installEntitySchema('user');
    $this->installEntitySchema('node_type');
    $this->installEntitySchema('node');
    $this->installEntitySchema('file');
    $this->installEntitySchema('media');
    $this->installEntitySchema('path_alias');
    $this->installEntitySchema(Page::ENTITY_TYPE_ID);
    $this->installSchema('file', ['file_usage']);
  }

  public function testCalculateDependencies(): void {
    $this->setUpCurrentUser(permissions: ['access content']);
    $type = NodeType::create([
      'type' => 'alpha',
      'name' => 'Alpha',
    ]);
    $type->save();
    FieldStorageConfig::create([
      'field_name' => 'body',
      'type' => 'text_with_summary',
      'entity_type' => 'node',
      'cardinality' => 1,
    ])->save();
    FieldConfig::create([
      'field_name' => 'body',
      'entity_type' => 'node',
      'bundle' => 'alpha',
      'label' => 'Body',
    ])->save();
    $this->createImageField('field_hero', 'node', 'alpha', storage_settings: [
      // @todo When Canvas requires Drupal core >= 11.1.6: remove this, https://www.drupal.org/i/3513317
      // We cannot rely on the override because canvas module is not
      // yet installed so need to manually specify it here for testing sake.
      // @see \Drupal\canvas\Plugin\Field\FieldTypeOverride\ImageItemOverride::defaultStorageSettings
      'display_default' => TRUE,
    ]);
    $this->createMediaType('image', ['id' => 'image', 'label' => 'Image']);

    $field_definitions = \Drupal::service(EntityFieldManagerInterface::class)->getFieldDefinitions('node', 'alpha');
    $image_field_sample_value = ImageItem::generateSampleValue($field_definitions['field_hero']);
    \assert(\is_array($image_field_sample_value) && \array_key_exists('target_id', $image_field_sample_value));
    $hero_reference = Media::create([
      'bundle' => 'image',
      'name' => 'Hero image',
      'field_media_image' => $image_field_sample_value,
    ]);
    $hero_reference->save();

    $node = Node::create([
      'type' => 'alpha',
      'title' => 'Test title',
      'body' => [['value' => 'My test node body', 'summary' => 'Body Summary', 'format' => 'plain_text']],
      'field_hero' => $image_field_sample_value,
    ]);
    self::assertEntityIsValid($node);
    $node->save();

    $this->generateComponentConfig();

    $uuid = \Drupal::service(UuidInterface::class);
    $item_list = $this->createDanglingComponentTreeItemList();

    // Create test data.
    $uuid_of_component_instance_with_invalid_static_prop_source = $uuid->generate();
    $item_list->appendItem([
      'uuid' => $uuid_of_component_instance_with_invalid_static_prop_source,
      'component_id' => 'sdc.canvas_test_sdc.heading',
      'inputs' => [
        'text' => 'Test Title',
        'element' => [
          // ⚠️ Note that this is NOT the field type that's in the Component config entity.
          'sourceType' => 'static:field_item:string',
          'value' => 'h1',
          'expression' => 'ℹ︎string␟value',
        ],
      ],
    ]);
    // Same as above, but now with collapsed values.
    // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase::rawInputValueToPropSourceArray()
    // @see \Drupal\canvas\Plugin\DataType\ComponentInputs::getPropSources()
    $item_list->appendItem([
      'uuid' => $uuid->generate(),
      'component_id' => 'sdc.canvas_test_sdc.heading',
      'inputs' => [
        'text' => 'Test Title',
        'element' => 'h1',
      ],
    ]);
    $item_list->appendItem([
      'uuid' => $uuid->generate(),
      'component_id' => 'sdc.canvas_test_sdc.heading',
      'inputs' => [
        'text' => [
          'sourceType' => PropSource::EntityField->value,
          'expression' => 'ℹ︎␜entity:node:alpha␝body␞␟value',
        ],
      ],
    ]);
    $item_list->appendItem([
      'uuid' => self::TEST_IMAGE_UUID,
      'component_id' => 'sdc.canvas_test_sdc.image',
      'inputs' => [
        'image' => [
          'sourceType' => PropSource::EntityField->value,
          'expression' => 'ℹ︎␜entity:node:alpha␝field_hero␞␟{src↠src_with_alternate_widths,alt↠alt,width↠width,height↠height}',
        ],
      ],
    ]);
    // The component tree's structure is valid, but this test is using >1
    // EntityFieldPropSource, which are NOT considered valid in component trees'
    // default validation constraints (only ContentTemplates allow these).
    // That doesn't matter for testing dependency calculation, so we can ignore
    // these validation errors.
    // @see \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemListInstantiatorTrait::staticallyCreateDanglingComponentTreeItemList()
    self::assertSame([
      "0.inputs.$uuid_of_component_instance_with_invalid_static_prop_source" => 'Using a static prop source that deviates from the configuration for Component <em class="placeholder">sdc.canvas_test_sdc.heading</em> at version <em class="placeholder">8c01a2bdb897a810</em>.',
      2 => "The 'entity-field' prop source type must be absent.",
      3 => "The 'entity-field' prop source type must be absent.",
    ], self::violationsToArray($item_list->validate()));
    self::assertContains('entity-field', $item_list->getItemDefinition()->getConstraints()['ComponentTreeMeetRequirements']['inputs']['absence']);

    \assert($item_list->get(0) instanceof ComponentTreeItem);
    \assert($item_list->get(1) instanceof ComponentTreeItem);
    \assert($item_list->get(2) instanceof ComponentTreeItem);
    \assert($item_list->get(3) instanceof ComponentTreeItem);

    self::assertSame([], $item_list->get(0)->get('inputs')->calculateDependencies($node));

    self::assertSame([
      'module' => ['options'],
    ], $item_list->get(1)->get('inputs')->calculateDependencies($node));

    self::assertSame([
      'module' => ['node'],
      'config' => [
        'node.type.alpha',
        'field.field.node.alpha.body',
      ],
    ], $item_list->get(2)->get('inputs')->calculateDependencies($node));

    // Verify content dependencies if we have a valid entity.
    $file_entity = $hero_reference->get('field_media_image')->entity;
    \assert($file_entity instanceof File);
    $file_uuid = $file_entity->get('uuid')->value;
    self::assertSame([
      'module' => [
        'node',
        'file',
        'file',
        'node',
        'file',
        'node',
        'file',
        'node',
        'file',
      ],
      'config' => [
        'node.type.alpha',
        'field.field.node.alpha.field_hero',
        'image.style.canvas_parametrized_width',
        'node.type.alpha',
        'field.field.node.alpha.field_hero',
        'node.type.alpha',
        'field.field.node.alpha.field_hero',
        'node.type.alpha',
        'field.field.node.alpha.field_hero',
      ],
      'content' => [
        'file:file:' . $file_uuid,
      ],
    ], $item_list->get(3)->get('inputs')->calculateDependencies($node));

    // Prove it's possible to get the full list of content dependencies for a
    // given component tree; this is necessary for e.g. default content.
    $component_instances = iterator_to_array($item_list->componentTreeItemsIterator());
    $component_instance_deps_by_uuid = array_filter(array_combine(
      \array_map(
        fn (ComponentTreeItem $item) => $item->getUuid(),
        $component_instances
      ),
      \array_map(
        fn (ComponentTreeItem $item) => $item->calculateFieldItemValueDependencies($node)['content'] ?? [],
        $component_instances
      ),
    ));
    self::assertSame([
      self::TEST_IMAGE_UUID => [
        'file:file:' . $file_uuid,
      ],
    ], $component_instance_deps_by_uuid);

    // Test cacheability metadata on the 'inputs_resolved' computed property.
    // Static prop sources: trivial case.
    $static_resolved = $item_list->get(1)->get('inputs_resolved');
    self::assertInstanceOf(CacheableDependencyInterface::class, $static_resolved);
    self::assertSame([], $static_resolved->getCacheTags());
    self::assertSame([], $static_resolved->getCacheContexts());
    self::assertSame(Cache::PERMANENT, $static_resolved->getCacheMaxAge());

    // Entity field prop sources: re-parent the item list to the node so
    // getExplicitInput() can resolve the host entity.
    $item_list->setContext(parent: $node->getTypedData());

    // Body field (item 2): cacheability carries the host entity's cache tags
    // and user.permissions cache context from access checking.
    $body_resolved = $item_list->get(2)->get('inputs_resolved');
    self::assertInstanceOf(CacheableDependencyInterface::class, $body_resolved);
    self::assertContains('node:' . $node->id(), $body_resolved->getCacheTags());
    self::assertContains('user.permissions', $body_resolved->getCacheContexts());
    self::assertSame(Cache::PERMANENT, $body_resolved->getCacheMaxAge());

    // Image field (item 3): cacheability carries tags from the node, the file
    // entity, and the image style config.
    $image_resolved = $item_list->get(3)->get('inputs_resolved');
    self::assertInstanceOf(CacheableDependencyInterface::class, $image_resolved);
    self::assertContains('node:' . $node->id(), $image_resolved->getCacheTags());
    self::assertContains('file:' . $file_entity->id(), $image_resolved->getCacheTags());
    self::assertContains('config:image.style.canvas_parametrized_width', $image_resolved->getCacheTags());
    self::assertContains('user.permissions', $image_resolved->getCacheContexts());
    self::assertSame(Cache::PERMANENT, $image_resolved->getCacheMaxAge());
  }

}
