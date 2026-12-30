<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel;

use Drupal\canvas\PropExpressions\StructuredData\EntityFieldBasedPropExpressionInterface;
use Drupal\canvas\PropExpressions\StructuredData\Evaluator;
use Drupal\canvas\PropExpressions\StructuredData\FieldObjectPropsExpression;
use Drupal\canvas\PropExpressions\StructuredData\FieldPropExpression;
use Drupal\canvas\PropExpressions\StructuredData\FieldTypeBasedPropExpressionInterface;
use Drupal\canvas\PropExpressions\StructuredData\FieldTypePropExpression;
use Drupal\canvas\PropExpressions\StructuredData\Labeler;
use Drupal\canvas\PropExpressions\StructuredData\NegotiatedLanguage;
use Drupal\canvas\PropExpressions\StructuredData\ObjectPropExpressionInterface;
use Drupal\canvas\PropExpressions\StructuredData\ReferencedBundleSpecificBranches;
use Drupal\canvas\PropExpressions\StructuredData\ReferenceFieldPropExpression;
use Drupal\canvas\PropExpressions\StructuredData\ReferenceFieldTypePropExpression;
use Drupal\canvas\PropExpressions\StructuredData\ReferencePropExpressionInterface;
use Drupal\canvas\PropSource\StaticPropSource;
use Drupal\canvas\TypedData\BetterEntityDataDefinition;
use Drupal\canvas_test_no_main_property\Plugin\Field\FieldType\NoMainPropertyTestItem;
use Drupal\Core\Entity\EntityFieldManagerInterface;
use Drupal\Core\Entity\TypedData\EntityDataDefinition;
use Drupal\Core\Field\FieldItemInterface;
use Drupal\Core\Field\FieldStorageDefinitionInterface;
use Drupal\Core\Field\TypedData\FieldItemDataDefinitionInterface;
use Drupal\field\Entity\FieldConfig;
use Drupal\field\Entity\FieldStorageConfig;
use Drupal\file\Entity\File;
use Drupal\file\Plugin\Field\FieldType\FileFieldItemList;
use Drupal\media\Entity\Media;
use Drupal\node\Entity\Node;
use Drupal\node\Entity\NodeType;
use Drupal\taxonomy\Entity\Term;
use Drupal\taxonomy\Entity\Vocabulary;
use Drupal\Tests\canvas\Unit\PropExpressionTest;
use Drupal\Tests\field\Traits\EntityReferenceFieldCreationTrait;
use Drupal\Tests\image\Kernel\ImageFieldCreationTrait;
use Drupal\Tests\media\Traits\MediaTypeCreationTrait;
use Drupal\Tests\user\Traits\UserCreationTrait;
use Drupal\user\Entity\User;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\IgnoreDeprecations;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;

/**
 * Tests PropExpression functionality that cannot be tested in a unit test.
 *
 * Gets its test cases from the unit test though, to guarantee completeness of
 * test coverage.
 *
 * @see \Drupal\Tests\canvas\Unit\PropExpressionTest
 */
#[RunTestsInSeparateProcesses]
#[Group('canvas')]
#[Group('canvas_data_model')]
#[Group('canvas_data_model__prop_expressions')]
class PropExpressionKernelTest extends CanvasKernelTestBase {

  use EntityReferenceFieldCreationTrait;
  use ImageFieldCreationTrait;
  use MediaTypeCreationTrait;
  use UserCreationTrait;

  public const NODE_1_UUID = '406ff859-f31b-4247-8b76-56cda80c06b9';

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'field',
    'node',
    'taxonomy',
    'media_test_source',
  ];

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    // Set here, not as a property, so this works on Drupal 11 and 12. Drupal 12
    // gives the parent property a type, and Drupal 11 doesn't.
    static::$configSchemaCheckerExclusions = [
      // @todo Core bug: this is missing config schema: `type: field.storage_settings.file_uri` does not exist! This is being fixed in https://www.drupal.org/project/drupal/issues/3324140.
      'field.storage.node.bar',
    ];
    parent::setUp();
    $this->installEntitySchema('file');
    $this->installEntitySchema('node');
    $this->installEntitySchema('path_alias');
    $this->installEntitySchema('taxonomy_term');
    $this->installEntitySchema('user');
    $this->installSchema('file', 'file_usage');
    $this->installEntitySchema('media');
    // @see core/modules/filter/config/install/filter.format.plain_text.yml
    $this->installConfig(['filter']);

    $this->createMediaType('image', ['id' => 'image', 'label' => 'Image']);
    $this->createMediaType('image', ['id' => 'baby_photos', 'label' => 'Baby photos']);
    $this->createMediaType('image', ['id' => 'vacation_photos', 'label' => 'Vacation photos']);
    $this->createMediaType('test', ['id' => 'remote_image', 'label' => 'Remote image']);

    // `article` node type.
    NodeType::create([
      'type' => 'article',
      'name' => 'Article',
    ])->save();
    $this->createEntityReferenceField(
      'node',
      'article',
      'field_tags',
      'Tags',
      'taxonomy_term',
      'default',
      ['target_bundles' => ['tags']],
      FieldStorageDefinitionInterface::CARDINALITY_UNLIMITED
    );
    FieldStorageConfig::create([
      'field_name' => 'body',
      'type' => 'text',
      'entity_type' => 'node',
      'cardinality' => 1,
    ])->save();
    FieldConfig::create([
      'field_name' => 'body',
      'entity_type' => 'node',
      'bundle' => 'article',
      'label' => 'Body',
    ])->save();
    $this->createImageField('field_image', 'node', 'article');
    $this->createEntityReferenceField('node', 'article', 'yo_ho', 'Yo Ho', 'media', selection_handler_settings: [
      // @see \Drupal\Tests\canvas\Unit\PropExpressionTest::EXPECTED_YO_HO_FIELD_CONFIG_DEPENDENCIES
      'target_bundles' => [
        'baby_photos',
        'image',
        'remote_image',
        'vacation_photos',
      ],
    ]);
    $this->createEntityReferenceField(
      'node', 'article', 'field_multi_media', 'Multi media', 'media',
      selection_handler_settings: [
        'target_bundles' => ['image', 'baby_photos', 'remote_image'],
      ],
      cardinality: FieldStorageDefinitionInterface::CARDINALITY_UNLIMITED,
    );

    // `foo` node type.
    NodeType::create([
      'type' => 'foo',
      'name' => 'Foo',
    ])->save();
    FieldStorageConfig::create([
      'field_name' => 'bar',
      'type' => 'file_uri',
      'entity_type' => 'node',
      'cardinality' => 1,
    ])->save();
    FieldConfig::create([
      'field_name' => 'bar',
      'entity_type' => 'node',
      'bundle' => 'foo',
      'label' => 'The bar file URI field',
    ])->save();

    // `news` node type.
    NodeType::create([
      'type' => 'news',
      'name' => 'News',
    ])->save();
    $this->createImageField('field_photo', 'node', 'news');

    // `product` node type.
    NodeType::create([
      'type' => 'product',
      'name' => 'Product',
    ])->save();
    // ⚠️ This cannot use ::createImageField(), because that core trait blindly
    // creates a new `FieldStorageConfig`, whereas this one explicitly needs to
    // create multiple field instances (`FieldConfig` config entities) tied to
    // the same field storage (`FieldStorageConfig` config entity).
    FieldConfig::create([
      'field_name' => 'field_photo',
      'label' => 'field_photo',
      'entity_type' => 'node',
      'bundle' => 'product',
      'required' => FALSE,
      'settings' => [],
      'description' => '',
    ])->save();
    $this->createImageField('field_product_packaging_photo', 'node', 'product');

    // Optional, single-cardinality user profile picture field.
    // @see core/profiles/standard/config/install/field.storage.user.user_picture.yml
    FieldStorageConfig::create([
      'entity_type' => 'user',
      'field_name' => 'user_picture',
      'type' => 'image',
      'translatable' => FALSE,
      'cardinality' => 1,
    ])->save();
    // @see core/profiles/standard/config/install/field.field.user.user.user_picture.yml
    FieldConfig::create([
      'label' => 'Picture',
      'description' => '',
      'field_name' => 'user_picture',
      'entity_type' => 'user',
      'bundle' => 'user',
      'required' => FALSE,
    ])->save();

    User::create([
      'uuid' => 'some-user-uuid',
      'name' => 'user1',
      'mail' => 'user@localhost',
    ])
      ->activate()
      ->save();
    Vocabulary::create(['name' => 'Tags', 'vid' => 'tags'])->save();
    Term::create([
      'uuid' => 'some-term-uuid',
      'name' => 'term1',
      'vid' => 'tags',
    ])->save();
    Term::create([
      'uuid' => 'another-term-uuid',
      'name' => 'term2',
      'vid' => 'tags',
    ])->save();
    $image_file = File::create([
      'uuid' => 'some-image-uuid',
      'uri' => 'public://example.png',
      'filename' => 'example.png',
    ]);
    $image_file->save();
    $another_image_file = File::create([
      'uuid' => 'photo-baby-jack-uuid',
      'uri' => 'public://jack.jpg',
      'filename' => 'jack.jpg',
    ]);
    $another_image_file->save();
    $image_media = Media::create([
      'name' => 'Example image',
      'bundle' => 'image',
      'field_media_image' => $image_file,
      'uuid' => 'some-media-uuid',
    ]);
    $image_media->save();
    $baby_photos_media = Media::create([
      'name' => 'Baby Jack',
      'bundle' => 'baby_photos',
      'field_media_image_1' => $another_image_file,
      'uuid' => 'baby-photos-media-uuid',
    ]);
    $baby_photos_media->save();
    $node = Node::create([
      'uuid' => self::NODE_1_UUID,
      'title' => 'dummy_title',
      'type' => 'article',
      'uid' => 1,
      'body' => [
        'format' => 'plain_text',
        'value' => $this->randomString(),
      ],
      'field_tags' => [
        ['target_id' => 1],
        ['target_id' => 2],
      ],
      'field_image' => [
        [
          'target_id' => 1,
          'alt' => 'test alt',
          'title' => 'test title',
          'width' => 10,
          'height' => 11,
        ],
      ],
      'yo_ho' => [
        'target_id' => $image_media->id(),
      ],
    ]);
    $this->setUpCurrentUser(permissions: ['access content', 'view media', 'access user profiles']);
    self::assertEntityIsValid($node);
    $node->save();

    // `xyz` node type.
    NodeType::create([
      'type' => 'xyz',
      'name' => 'XYZ',
    ])->save();
    FieldStorageConfig::create([
      'field_name' => 'abc',
      'type' => 'map',
      'entity_type' => 'node',
      'cardinality' => 1,
    ])->save();
    FieldConfig::create([
      'field_name' => 'abc',
      'entity_type' => 'node',
      'bundle' => 'xyz',
      'label' => 'The XYZ map field',
    ])->save();
  }

  /**
   * Tests label.
   *
   * @legacy-covers \Drupal\canvas\PropExpressions\StructuredData\Labeler
   */
  #[IgnoreDeprecations]
  public function testLabel(): void {
    $labeler = \Drupal::service(Labeler::class);

    $deprecations_for_3563451 = [PropExpressionTest::EXPECT_DEPRECATION_3563451, PropExpressionTest::EXPECT_DEPRECATION_3563451_REFERENCE, PropExpressionTest::EXPECT_DEPRECATION_3563451_OBJECT];

    foreach (PropExpressionTest::provider() as $test_case_label => $case) {
      // Merely the unit test suffices for this expression: testing dependency
      // calculation is pointless, because the update path would have updated
      // this expression.
      if (!empty(array_intersect((array) $case[2], $deprecations_for_3563451))) {
        self::assertCount(3, $case, \sprintf("Test case `%s` tests a deprecated expression. The update path \canvas_post_update_0011_multi_bundle_reference_prop_expressions() guarantees it does not occur in any Component config entity anymore, so drop the additional expectations.", $test_case_label));
        continue;
      }

      $expression = $case[1];
      $test_case_precise_label = \sprintf("%s (%s)", $test_case_label, (string) $expression);
      $expected_expression_label = $case[3];

      try {
        // @phpstan-ignore-next-line argument.type
        $label = $labeler->label($expression, EntityDataDefinition::create('node', 'article'));
        // If a non-existent entity type/bundle/field/field property: not even a
        // label can be generated. An invalid delta is not a problem.
        if ($expected_expression_label instanceof \Throwable) {
          self::fail('Exception expected.');
        }
      }
      catch (\Throwable $e) {
        if ($expected_expression_label instanceof \Throwable) {
          self::assertSame(get_class($expected_expression_label), get_class($e));
          if ($expected_expression_label instanceof \Exception) {
            self::assertSame($expected_expression_label->getMessage(), $e->getMessage(), $test_case_precise_label);
          }
          elseif ($expected_expression_label instanceof \TypeError) {
            // TypeError thrown by Labeler contains line number and file path
            // making this very fragile to test, so we have to check the error
            // message partially.
            self::assertStringContainsString($expected_expression_label->getMessage(), $e->getMessage(), $test_case_precise_label);
          }
          continue;
        }
        self::fail(\sprintf('Unexpected exception `%s` with message `%s for case `%s`.', get_class($e), $e->getMessage(), $test_case_precise_label));
      }
      self::assertSame($expected_expression_label, (string) $label, $test_case_precise_label);
    }
  }

  /**
   * Tests label for a field type without a main property.
   *
   * @legacy-covers \Drupal\canvas\PropExpressions\StructuredData\Labeler
   */
  public function testLabelFieldTypeWithoutMainProperty(): void {
    $this->enableModules(['canvas_test_no_main_property']);
    FieldStorageConfig::create([
      'field_name' => 'field_speaker',
      'entity_type' => 'node',
      'type' => NoMainPropertyTestItem::PLUGIN_ID,
      'settings' => [
        'target_type' => 'user',
      ],
    ])->save();
    FieldConfig::create([
      'field_name' => 'field_speaker',
      'entity_type' => 'node',
      'bundle' => 'article',
      'label' => 'Keynote speaker',
    ])->save();

    $article = BetterEntityDataDefinition::create('node', 'article');
    $field_item_definition = $this->container->get(EntityFieldManagerInterface::class)
      ->getFieldDefinitions('node', 'article')['field_speaker']
      ->getItemDefinition();
    \assert($field_item_definition instanceof FieldItemDataDefinitionInterface);
    self::assertNull($field_item_definition->getMainPropertyName());

    $labeler = $this->container->get(Labeler::class);

    // A reference expression: follows the computed `entity` property.
    $reference_expression = new ReferenceFieldPropExpression(
      referencer: new FieldPropExpression($article, 'field_speaker', NULL, 'entity'),
      referenced: new FieldPropExpression(BetterEntityDataDefinition::create('user'), 'name', NULL, 'value'),
    );
    self::assertSame('Keynote speaker␜User␝Name', (string) $labeler->label($reference_expression, $article));

    // A non-reference expression: uses the `enabled` property directly.
    $property_expression = new FieldPropExpression($article, 'field_speaker', NULL, 'enabled');
    self::assertSame('Keynote speaker␟Enabled', (string) $labeler->label($property_expression, $article));

    // A non-reference expression: uses the computed `entity` property. This
    // gets the same label as for an `entity_reference` field.
    $entity_expression = new FieldPropExpression($article, 'field_speaker', NULL, 'entity');
    self::assertSame('Keynote speaker', (string) $labeler->label($entity_expression, $article));

    // An object expression: uses the `target_id` and `enabled` properties.
    $object_expression = new FieldObjectPropsExpression($article, 'field_speaker', NULL, [
      'speaker_id' => new FieldPropExpression($article, 'field_speaker', NULL, 'target_id'),
      'is_enabled' => new FieldPropExpression($article, 'field_speaker', NULL, 'enabled'),
    ]);
    self::assertSame('Keynote speaker␟User ID, Enabled', (string) $labeler->label($object_expression, $article));

    // A property that does not exist on the field type.
    $this->expectException(\LogicException::class);
    $this->expectExceptionMessage('Property `does_not_exist` does not exist on field type `canvas_test_no_main_property`.');
    $labeler->label(new FieldPropExpression($article, 'field_speaker', NULL, 'does_not_exist'), $article);
  }

  /**
   * Tests calculate dependencies.
   *
   * @legacy-covers \Drupal\canvas\PropExpressions\StructuredData\FieldPropExpression::calculateDependencies
   * @legacy-covers \Drupal\canvas\PropExpressions\StructuredData\ReferenceFieldPropExpression::calculateDependencies
   * @legacy-covers \Drupal\canvas\PropExpressions\StructuredData\FieldObjectPropsExpression::calculateDependencies
   * @legacy-covers \Drupal\canvas\PropExpressions\StructuredData\FieldTypePropExpression::calculateDependencies
   * @legacy-covers \Drupal\canvas\PropExpressions\StructuredData\ReferenceFieldTypePropExpression::calculateDependencies
   * @legacy-covers \Drupal\canvas\PropExpressions\StructuredData\FieldTypeObjectPropsExpression::calculateDependencies
   */
  #[IgnoreDeprecations]
  public function testCalculateDependencies(): void {
    $host_entity = Node::load(1);

    $deprecations_for_3563451 = [PropExpressionTest::EXPECT_DEPRECATION_3563451, PropExpressionTest::EXPECT_DEPRECATION_3563451_REFERENCE, PropExpressionTest::EXPECT_DEPRECATION_3563451_OBJECT];

    foreach (PropExpressionTest::provider() as $test_case_label => $case) {
      // Merely the unit test suffices for this expression: testing dependency
      // calculation is pointless, because the update path would have updated
      // this expression.
      if (!empty(array_intersect((array) $case[2], $deprecations_for_3563451))) {
        self::assertCount(3, $case, \sprintf("Test case `%s` tests a deprecated expression. The update path \canvas_post_update_0011_multi_bundle_reference_prop_expressions() guarantees it does not occur in any Component config entity anymore, so drop the additional expectations.", $test_case_label));
        continue;
      }

      $expression = $case[1];
      \assert($expression instanceof EntityFieldBasedPropExpressionInterface || $expression instanceof FieldTypeBasedPropExpressionInterface);
      $expected_dependencies = $case[4];
      // The content-aware dependencies MUST be the same as the content-unaware
      // ones, just with the `content` key-value pair omitted, if any.
      $expected_content_unaware_dependencies = \is_array($expected_dependencies)
        ? array_diff_key($expected_dependencies, array_flip(['content']))
        : [];

      $test_case_precise_label = \sprintf("%s (%s)", $test_case_label, (string) $expression);

      $entity_or_field = match(TRUE) {
        $expression instanceof EntityFieldBasedPropExpressionInterface => $host_entity,
        $expression instanceof FieldTypeBasedPropExpressionInterface => (function () use ($expression) {
          // For reference fields, ::randomizeValue() will point to incorrect
          // entities (defaulting to the `Node` entity type!) unless the storage
          // and instance settings passed to StaticPropSource are correct too.
          $storage_settings = [];
          $instance_settings = [];
          $target_entity_data_definition = NULL;
          if ($expression instanceof ReferencePropExpressionInterface) {
            if (!$expression->targetsMultipleBundles()) {
              \assert($expression->referenced instanceof EntityFieldBasedPropExpressionInterface);
              $target_entity_data_definition = $expression->referenced->getHostEntityDataDefinition();
            }
            else {
              \assert($expression->referenced instanceof ReferencedBundleSpecificBranches);
              $first_branch = \array_keys($expression->referenced->bundleSpecificReferencedExpressions)[0];
              // TRICKY: the exact dependencies depend on the bundle of the
              // entity that is referenced. To be able to test this with a
              // single expectation rather than many, this test hardcodes the
              // first branch. In the current test cases, this is always the
              // "baby_photos" MediaType branch.
              \assert($first_branch === 'entity:media:baby_photos');
              $target_entity_data_definition = $expression->referenced
                ->getBranch('media', 'baby_photos')
                ->getHostEntityDataDefinition();
            }
          }
          if ($expression instanceof ObjectPropExpressionInterface && $expression->getFieldType() === 'entity_reference') {
            \assert($expression->objectPropsToFieldTypeProps['src'] instanceof ReferenceFieldTypePropExpression);
            \assert(!$expression->objectPropsToFieldTypeProps['src']->referenced instanceof ReferencedBundleSpecificBranches);
            $target_entity_data_definition = $expression->objectPropsToFieldTypeProps['src']->referenced->getHostEntityDataDefinition();
            \assert($target_entity_data_definition instanceof BetterEntityDataDefinition);
          }

          if ($target_entity_data_definition !== NULL) {
            \assert($target_entity_data_definition instanceof BetterEntityDataDefinition);
            $storage_settings['target_type'] = $target_entity_data_definition->getEntityTypeId();
            $target_bundles = $target_entity_data_definition->getBundles();
            if ($target_bundles) {
              $instance_settings = [
                'handler_settings' => [
                  'target_bundles' => array_combine($target_bundles, $target_bundles),
                ],
              ];
            }
          }

          // 🪄 Conjure a randomly populated prop source to evaluate this
          // expression.
          $field_item_list = StaticPropSource::generate($expression, 1, $storage_settings, $instance_settings)
            ->randomizeValue()->fieldItemList;
          if ($field_item_list instanceof FileFieldItemList) {
            // Ensure that expected content dependencies always use the hardcoded
            // file entity UUID.
            // @see ::setUp()
            \assert($field_item_list[0] instanceof FieldItemInterface);
            $field_item_list[0]->get('target_id')->setValue(1);
          }
          return $field_item_list;
        })(),
      };

      // If a non-existent delta: fails during evaluation, which occurs when
      // calculating dependencies.
      if ($expected_dependencies instanceof \Exception) {
        try {
          $expression->calculateDependencies($entity_or_field);
          self::fail('Exception expected.');
        }
        catch (\Exception $e) {
          self::assertSame(get_class($expected_dependencies), get_class($e));
          self::assertSame($expected_dependencies->getMessage(), $e->getMessage(), $test_case_precise_label);
        }
        continue;
      }

      // When calculating dependencies for a prop expression *with* a valid
      // entity or field item list, all expected dependencies should be present.
      self::assertSame($expected_dependencies, $expression->calculateDependencies($entity_or_field), $test_case_precise_label);

      // When calculating dependencies for a prop expression *without* that, no
      // `content` dependencies (if any) should be present, because it is
      // impossible for just an expression to reference content entities.
      // (This is the case when evaluating for example a prop expression used in
      // a EntityFieldPropSource in a ContentTemplate: the content template applies
      // to many possible host entities, not any single one, so its
      // EntityFieldPropSources cannot possibly depend on any content entities.)
      self::assertSame($expected_content_unaware_dependencies, $expression->calculateDependencies(NULL), $test_case_precise_label);
    }
  }

  /**
   * Tests an impossible-to-unit test ReferencedBundleSpecificBranches aspect.
   *
   * (Impossible because checking field cardinality requires services to be
   * available and config entities to be saved. Neither is possible in a unit
   * test, except through mocking. But mocking is brittle, and quickly ends up
   * being stale.)
   *
   * Note this covers both the ReferenceFieldPropExpression and
   * ReferenceFieldTypePropExpression prop expression classes' multi-bundle
   * support, because they both use ReferencedBundleSpecificBranches in exactly
   * the same way.
   *
   * @see \Drupal\Tests\canvas\Unit\PropExpressionTest::testInvalidReferencePropExpressionDueToMismatchedLeafExpressionCardinality()
   * @legacy-covers \Drupal\canvas\PropExpressions\StructuredData\ReferencedBundleSpecificBranches::__construct
   * @legacy-covers \Drupal\canvas\PropExpressions\StructuredData\ReferenceFieldPropExpression
   * @legacy-covers \Drupal\canvas\PropExpressions\StructuredData\ReferenceFieldTypePropExpression
   */
  public function testInvalidReferencePropExpressionDueToMismatchedLeafExpressionCardinality(): void {
    // @phpstan-ignore method.nonObject
    self::assertSame(1, FieldStorageConfig::load('media.field_media_test')->getCardinality());
    // @phpstan-ignore method.nonObject
    self::assertSame(\SAVED_UPDATED, FieldStorageConfig::load("media.field_media_test")->setCardinality(5)->save());
    // @phpstan-ignore staticMethod.impossibleType
    self::assertSame(5, FieldStorageConfig::load('media.field_media_test')?->getCardinality());

    // @phpstan-ignore method.notFound
    self::assertSame(1, EntityDataDefinition::createFromDataType('entity:file')->getPropertyDefinition('uri')?->getCardinality());

    $this->expectException(\InvalidArgumentException::class);
    $this->expectExceptionMessage('Bundle-specific expressions have inconsistent leaf expressions: they must all must target fields of the same cardinality.');
    new ReferenceFieldTypePropExpression(
      referencer: new FieldTypePropExpression('entity_reference', 'entity'),
      referenced: new ReferencedBundleSpecificBranches([
        // Returns a FieldPropExpression with unlimited cardinality.
        'entity:media:baby_photos' => new ReferenceFieldPropExpression(
          referencer: new FieldPropExpression(BetterEntityDataDefinition::create('media', 'baby_photos'), 'field_media_image_1', NULL, 'entity'),
          referenced: new FieldPropExpression(BetterEntityDataDefinition::create('file'), 'uri', NULL, 'value'),
        ),
        // Returns a FieldPropExpression with single cardinality.
        'entity:media:remote_image' => new FieldPropExpression(BetterEntityDataDefinition::create('media', ['remote_image']), 'field_media_test', NULL, 'non_existent_computed_property'),
      ]),
    );
  }

  /**
   * Tests multi-bundle reference evaluation against an unmatched bundle.
   *
   * The expression's branches deliberately exclude a target bundle, so
   * constructing it triggers a deprecation. That is what this test needs.
   *
   * `field_multi_media` references image, baby_photos and remote_image media
   * (0→image, 1→remote_image, 2→image), but the expression only has branches
   * for image and baby_photos. The unmatched remote_image at delta 1 is
   * silently omitted when the result is optional, but surfaces as an
   * \OutOfRangeException when it is required.
   *
   * @param array<int, string>|null $expected_value
   *   The expected evaluation result, or NULL when an exception is expected.
   * @param string|null $expected_exception_message
   *   The expected \OutOfRangeException message, or NULL when a value is
   *   expected.
   *
   * @todo Figure out a fuller solution for the required case in
   *   https://www.drupal.org/project/canvas/issues/3563309
   *
   * @legacy-covers \Drupal\canvas\PropExpressions\StructuredData\Evaluator
   */
  #[IgnoreDeprecations]
  #[DataProvider('providerMultiBundleEvaluationUnmatchedBundle')]
  public function testMultiBundleEvaluationUnmatchedBundle(bool $is_required, ?array $expected_value, ?string $expected_exception_message): void {
    $node = self::createMultiBundleMediaFixture();

    $article = BetterEntityDataDefinition::create('node', 'article');
    $image_host = BetterEntityDataDefinition::create('media', 'image');
    $baby_photos_host = BetterEntityDataDefinition::create('media', 'baby_photos');
    $file_host = BetterEntityDataDefinition::create('file');

    // Expression covers image + baby_photos but NOT remote_image.
    $expr = new ReferenceFieldPropExpression(
      new FieldPropExpression($article, 'field_multi_media', NULL, 'entity'),
      new ReferencedBundleSpecificBranches([
        'entity:media:baby_photos' => new ReferenceFieldPropExpression(
          new FieldPropExpression($baby_photos_host, 'field_media_image_1', NULL, 'entity'),
          new FieldPropExpression($file_host, 'uri', NULL, 'value'),
        ),
        'entity:media:image' => new ReferenceFieldPropExpression(
          new FieldPropExpression($image_host, 'field_media_image', NULL, 'entity'),
          new FieldPropExpression($file_host, 'uri', NULL, 'value'),
        ),
      ]),
    );

    if ($expected_exception_message !== NULL) {
      self::expectException(\OutOfRangeException::class);
      self::expectExceptionMessage($expected_exception_message);
      Evaluator::evaluate($node, $expr, is_required: $is_required, language: NegotiatedLanguage::matchEntity($node));
      return;
    }

    $result = Evaluator::evaluate($node, $expr, is_required: $is_required, language: NegotiatedLanguage::matchEntity($node));
    // Delta 1 (remote_image) is omitted — only deltas 0 and 2 remain.
    self::assertSame($expected_value, $result->value);
  }

  /**
   * @return iterable<string, array{bool, array<int, string>|null, string|null}>
   */
  public static function providerMultiBundleEvaluationUnmatchedBundle(): iterable {
    yield 'optional → unmatched bundle omitted' => [
      FALSE,
      [0 => 'public://example.png', 2 => 'public://example.png'],
      NULL,
    ];
    yield 'required → unmatched bundle throws' => [
      TRUE,
      NULL,
      "No branch found for entity type 'media' and bundle 'remote_image'.",
    ];
  }

  /**
   * Creates a node with field_multi_media referencing image+remote+image media.
   */
  private static function createMultiBundleMediaFixture(): Node {
    $image_media = Media::load(1);
    \assert($image_media !== NULL);
    self::assertSame('image', $image_media->bundle());

    $remote_media = Media::create([
      'name' => 'Remote test',
      'bundle' => 'remote_image',
      'field_media_test' => 'http://example.com/image.png',
    ]);
    $remote_media->save();

    // 0 → image, 1 → remote_image, 2 → image.
    $node = Node::create([
      'title' => 'Multi-bundle test',
      'type' => 'article',
      'uid' => 1,
      'field_multi_media' => [
        ['target_id' => $image_media->id()],
        ['target_id' => $remote_media->id()],
        ['target_id' => $image_media->id()],
      ],
    ]);
    $node->save();
    return $node;
  }

}
