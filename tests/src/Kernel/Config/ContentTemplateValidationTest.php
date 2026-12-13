<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\Config;

use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\ContentTemplate;
use Drupal\canvas\Entity\PageVariant;
use Drupal\canvas\Plugin\Canvas\ComponentSource\Marker;
use Drupal\canvas\PropSource\PropSource;
use Drupal\canvas_test_validation\Plugin\Canvas\ComponentSource\InvalidSlots;
use Drupal\Core\Config\TypedConfigManagerInterface;
use Drupal\Core\Entity\Entity\EntityViewMode;
use Drupal\Core\Extension\ModuleInstallerInterface;
use Drupal\Core\Field\FieldStorageDefinitionInterface;
use Drupal\field\Entity\FieldConfig;
use Drupal\field\Entity\FieldStorageConfig;
use Drupal\Tests\canvas\Traits\BetterConfigDependencyManagerTrait;
use Drupal\Tests\canvas\Traits\CanvasFieldCreationTrait;
use Drupal\Tests\canvas\Traits\ContribStrictConfigSchemaTestTrait;
use Drupal\Tests\canvas\Traits\CreateTestJsComponentTrait;
use Drupal\Tests\canvas\Traits\DataProviderWithComponentTreeTrait;
use Drupal\Tests\canvas\Traits\FallbackComponentTreeConfigValidationTestTrait;
use Drupal\Tests\canvas\Traits\GenerateComponentConfigTrait;
use Drupal\Tests\node\Traits\ContentTypeCreationTrait;
use Drupal\TestTools\Random;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use PHPUnit\Framework\Attributes\TestWith;

/**
 * Tests Content Template Validation.
 */
#[RunTestsInSeparateProcesses]
#[Group('canvas')]
#[Group('slow')]
final class ContentTemplateValidationTest extends BetterConfigEntityValidationTestBase {

  /**
   * {@inheritdoc}
   */
  protected static array $propertiesWithOptionalValues = [
    // An empty selection follows the site default page variant.
    'page_variant',
  ];

  use BetterConfigDependencyManagerTrait;
  use CanvasFieldCreationTrait;
  use DataProviderWithComponentTreeTrait;
  use ContentTypeCreationTrait;
  use ContribStrictConfigSchemaTestTrait;
  use CreateTestJsComponentTrait;
  use FallbackComponentTreeConfigValidationTestTrait;
  use GenerateComponentConfigTrait;

  /**
   * {@inheritdoc}
   */
  protected bool $hasLabel = FALSE;

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    // The two only modules Drupal truly requires.
    'system',
    'user',
    // The module being tested.
    'canvas',
    // Modules providing used Components (and their ComponentSource plugins).
    'block',
    'canvas_test_sdc',
    // Canvas's dependencies (modules providing field types + widgets).
    'field',
    'file',
    'image',
    'link',
    'media',
    'node',
    'options',
    'text',
    'filter',
    'ckeditor5',
    'editor',
    'datetime',
  ];

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    // Set here, not as a property, so this works on Drupal 11 and 12. Drupal 12
    // gives the parent property a type, and Drupal 11 doesn't.
    static::$configSchemaCheckerExclusions = [
      // We need to create a component with invalid source-defined slot names in
      // order to test that those slot names are validated in other contexts.
      // @see ::testExposeInvalidSlotDefinedBySource()
      'canvas.component.' . InvalidSlots::PLUGIN_ID . '.' . InvalidSlots::PLUGIN_ID,
    ];
    parent::setUp();

    $this->installEntitySchema('node');
    $this->installConfig('node');
    $this->installConfig('canvas');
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
    $this->createMyCtaComponentFromSdc();

    $this->entity = ContentTemplate::create([
      'content_entity_type_id' => 'node',
      'content_entity_type_bundle' => 'alpha',
      'content_entity_type_view_mode' => 'full',
      'component_tree' => [
        [
          'uuid' => '435d1d20-a697-4d36-9892-9d61c825c99c',
          'component_id' => 'sdc.canvas_test_sdc.my-cta',
          'component_version' => '89881c04a0fde367',
          'inputs' => [
            'text' => 'This is really tricky for a first-timer',
            'href' => 'https://drupal.org',
          ],
          'label' => Random::string(255),
        ],
        // A code component populated by an entity base field.
        [
          'uuid' => '57afe4ed-c593-4457-a741-2ac5053be928',
          'component_id' => 'js.my-cta',
          'component_version' => '89881c04a0fde367',
          'inputs' => [
            'text' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:alpha␝title␞␟value',
            ],
            'href' => [
              'sourceType' => PropSource::HostEntityUrl->value,
              'absolute' => TRUE,
            ],
          ],
        ],
        // An SDC populated by a normal entity field.
        [
          'uuid' => '2d06782a-0f24-43ae-963c-b5aff807dd95',
          'component_id' => 'sdc.canvas_test_sdc.props-no-slots',
          'component_version' => 'd34b93534777207a',
          'inputs' => [
            'heading' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:alpha␝field_test␞␟value',
            ],
          ],
        ],
        // An SDC populated with the host entity's canonical URL.
        [
          'uuid' => '15616c29-72c6-417a-a7d9-aff329467cc4',
          'component_id' => 'sdc.canvas_test_sdc.my-cta',
          'component_version' => '89881c04a0fde367',
          'inputs' => [
            'text' => 'Behold this node in all its glory',
            'href' => [
              'sourceType' => PropSource::HostEntityUrl->value,
            ],
          ],
        ],
        // A block component.
        [
          'uuid' => 'b7f36452-ecd9-4c7c-a73c-492b81538512',
          'component_id' => 'block.system_branding_block',
          'component_version' => Component::load('block.system_branding_block')?->getActiveVersion(),
          'inputs' => [
            'label' => '',
            'label_display' => '0',
            'use_site_logo' => FALSE,
            'use_site_name' => TRUE,
            'use_site_slogan' => TRUE,
          ],
        ],
        // An SDC with a slot that can be exposed.
        [
          'uuid' => 'b4937e35-ddc2-4f36-8d4c-b1cc14aaefef',
          'component_id' => 'sdc.canvas_test_sdc.props-slots',
          'component_version' => '0e79e884426a53ae',
          'inputs' => [
            'heading' => 'There be a slot here',
          ],
        ],
      ],
    ]);
    $this->entity->save();
  }

  /**
   * {@inheritdoc}
   */
  public function testEntityIsValid(): void {
    parent::testEntityIsValid();

    $this->assertSame('node.alpha.full', $this->entity->id());

    // Also validate config dependencies are computed correctly.
    $this->assertSame(
      [
        'config' => [
          'canvas.component.block.system_branding_block',
          'canvas.component.js.my-cta',
          'canvas.component.sdc.canvas_test_sdc.my-cta',
          'canvas.component.sdc.canvas_test_sdc.props-no-slots',
          'canvas.component.sdc.canvas_test_sdc.props-slots',
          'core.entity_view_mode.node.full',
          'field.field.node.alpha.field_test',
          'node.type.alpha',
        ],
        'module' => ['link', 'node'],
      ],
      $this->entity->getDependencies()
    );
    $this->assertSame([
      'config' => [
        'canvas.component.block.system_branding_block',
        'canvas.component.js.my-cta',
        'canvas.component.sdc.canvas_test_sdc.my-cta',
        'canvas.component.sdc.canvas_test_sdc.props-no-slots',
        'canvas.component.sdc.canvas_test_sdc.props-slots',
        'core.entity_view_mode.node.full',
        'field.field.node.alpha.field_test',
        'node.type.alpha',
        'canvas.js_component.my-cta',
        'field.storage.node.field_test',
      ],
      'module' => [
        'link',
        'node',
        'canvas',
        'system',
        'options',
        'canvas_test_sdc',
        'core',
        'text',
        'field',
      ],
    ], $this->getAllDependencies($this->entity));
  }

  /**
   * Tests invalid component tree.
   *
   * @see ::assertCaseValidationErrors()
   */
  public function testComponentTree(): void {
    $original_entity = clone $this->entity;
    foreach (self::componentTreeCases() as $case => ['component_tree' => $component_tree, 'expected_messages' => $expected_messages]) {
      $this->entity = clone $original_entity;
      $component_tree = self::populateActiveComponentVersionPlaceholders($component_tree);
      \assert($this->entity instanceof ContentTemplate);
      $this->entity->setComponentTree($component_tree);
      $this->assertCaseValidationErrors($case, $expected_messages);
    }
  }

  /**
   * Cases for testComponentTree().
   */
  public static function componentTreeCases(): \Generator {
    yield "VALID: missing `component_tree` property" => [
      'component_tree' => [],
      'expected_messages' => [],
    ];

    yield "VALID: no EntityFieldPropSource, so no structured data from the content entity" => [
      'component_tree' => [
        [
          'uuid' => '19ff9a18-54a2-422a-bf68-49d65a5d53ac',
          'component_id' => 'sdc.canvas_test_sdc.druplicon',
          'component_version' => '8fe3be948e0194e1',
          'inputs' => [],
        ],
      ],
      'expected_messages' => [],
    ];

    yield "INVALID: using disallowed Block-sourced Components" => [
      'component_tree' => [
        [
          'uuid' => '19ff9a18-54a2-422a-bf68-49d65a5d53ac',
          'component_id' => 'sdc.canvas_test_sdc.props-no-slots',
          'component_version' => 'd34b93534777207a',
          'inputs' => [
            'heading' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:article␝title␞␟value',
            ],
          ],
        ],
        [
          'uuid' => '08a60f2c-4737-47d3-9c34-956f33d5627e',
          'component_id' => 'block.system_branding_block',
          'component_version' => '::ACTIVE_VERSION_IN_SUT::',
          'inputs' => [
            'use_site_logo' => TRUE,
            'use_site_name' => TRUE,
            'use_site_slogan' => TRUE,
            'label' => '',
            'label_display' => '0',
          ],
        ],
        [
          'uuid' => 'ea2459e3-248d-4a0a-bdbc-1d982f729959',
          'component_id' => 'block.page_title_block',
          'component_version' => '::ACTIVE_VERSION_IN_SUT::',
          'inputs' => [
            'label' => '',
            'label_display' => '0',
          ],
        ],
        [
          'uuid' => '90804335-d16d-4799-9e80-ddb11692530a',
          'component_id' => 'block.system_messages_block',
          'component_version' => '::ACTIVE_VERSION_IN_SUT::',
          'inputs' => [
            'label' => '',
            'label_display' => '0',
          ],
        ],
      ],
      'expected_messages' => [
        'component_tree' => [
          'The \'Drupal\Core\Block\TitleBlockPluginInterface\' component interface must be absent.',
          'The \'Drupal\Core\Block\MessagesBlockPluginInterface\' component interface must be absent.',
        ],
      ],
    ];

    yield "INVALID: using AdaptedPropSource" => [
      'component_tree' => [
        [
          'uuid' => '90804335-d16d-4799-9e80-ddb11692530a',
          'component_id' => 'sdc.canvas_test_sdc.props-no-slots',
          'component_version' => 'd34b93534777207a',
          'inputs' => [
            'heading' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:article␝title␞␟value',
            ],
          ],
        ],
        [
          'uuid' => '7240f848-ea70-4ad2-a9d6-3ab60cba4d78',
          'component_id' => 'sdc.canvas_test_sdc.image',
          'component_version' => 'f4d1c916802ab8db',
          'inputs' => [
            'image' => [
              'sourceType' => 'adapter:image_apply_style',
              'adapterInputs' => [
                'image' => [
                  'sourceType' => PropSource::EntityField->value,
                  'expression' => 'ℹ︎␜entity:node:article␝field_hero␞␟{src↝entity␜␜entity:file␝uri␞0␟value,alt↠alt,width↠width,height↠height}',
                ],
                'imageStyle' => [
                  'sourceType' => 'static:field_item:string',
                  'value' => 'thumbnail',
                  'expression' => 'ℹ︎string␟value',
                ],
              ],
            ],
          ],
        ],
      ],
      'expected_messages' => [
        'component_tree' => "The 'adapter' prop source type must be absent.",
      ],
    ];

    yield "INVALID: not a uuid" => [
      'component_tree' => [
        [
          'uuid' => 'garry-sensible-jeans',
          'component_id' => 'sdc.canvas_test_sdc.props-slots',
          'component_version' => '0e79e884426a53ae',
          'inputs' => [
            'heading' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:article␝title␞␟value',
            ],
          ],
        ],
        [
          'uuid' => 'fa9ff0a8-e23a-492a-ab14-5460611fa2c1',
          'component_id' => 'sdc.canvas_test_sdc.props-slots',
          'component_version' => '0e79e884426a53ae',
          'inputs' => [
            'heading' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:article␝title␞␟value',
            ],
          ],
        ],
      ],
      'expected_messages' => [
        'component_tree.0.uuid' => 'This is not a valid UUID.',
      ],
    ];

    yield "INVALID: invalid parent" => [
      'component_tree' => [
        [
          'uuid' => 'fa9ff0a8-e23a-492a-ab14-5460611fa2c1',
          'component_id' => 'sdc.canvas_test_sdc.props-slots',
          'component_version' => '0e79e884426a53ae',
          'inputs' => [
            'heading' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:article␝title␞␟value',
            ],
          ],
        ],
        [
          'uuid' => 'e303dd88-9409-4dc7-8a8b-a31602884a94',
          'slot' => 'the_body',
          'parent_uuid' => '6381352f-5b0a-4ca1-960d-a5505b37b27c',
          'component_id' => 'sdc.canvas_test_sdc.props-slots',
          'component_version' => '0e79e884426a53ae',
          'inputs' => [
            'heading' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:article␝title␞␟value',
            ],
          ],
        ],
      ],
      'expected_messages' => [
        'component_tree.1.parent_uuid' => 'Invalid component tree item with UUID <em class="placeholder">e303dd88-9409-4dc7-8a8b-a31602884a94</em> references an invalid parent <em class="placeholder">6381352f-5b0a-4ca1-960d-a5505b37b27c</em>.',
      ],
    ];

    yield "INVALID: invalid slot (integer sequence keys as the client might send — prove the specified keys are respected)" => [
      'component_tree' => [
        [
          'uuid' => 'fa9ff0a8-e23a-492a-ab14-5460611fa2c1',
          'component_id' => 'sdc.canvas_test_sdc.props-slots',
          'component_version' => '0e79e884426a53ae',
          'inputs' => [
            'heading' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:article␝title␞␟value',
            ],
          ],
        ],
        [
          'uuid' => 'e303dd88-9409-4dc7-8a8b-a31602884a94',
          'slot' => 'banana',
          'parent_uuid' => 'fa9ff0a8-e23a-492a-ab14-5460611fa2c1',
          'component_id' => 'sdc.canvas_test_sdc.props-slots',
          'component_version' => '0e79e884426a53ae',
          'inputs' => [
            'heading' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:article␝title␞␟value',
            ],
          ],
        ],
      ],
      'expected_messages' => [
        'component_tree.1.slot' => 'Invalid component subtree. This component subtree contains an invalid slot name for component <em class="placeholder">sdc.canvas_test_sdc.props-slots</em>: <em class="placeholder">banana</em>. Valid slot names are: <em class="placeholder">the_body, the_footer, the_colophon</em>.',
      ],
    ];

    yield "INVALID: invalid slot (deterministic sequence keys as the server generates — prove the specified keys are respected)" => [
      'component_tree' => [
        'fa9ff0a8-e23a-492a-ab14-5460611fa2c1' => [
          'uuid' => 'fa9ff0a8-e23a-492a-ab14-5460611fa2c1',
          'component_id' => 'sdc.canvas_test_sdc.props-slots',
          'component_version' => '0e79e884426a53ae',
          'inputs' => [
            'heading' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:article␝title␞␟value',
            ],
          ],
        ],
        'e303dd88-9409-4dc7-8a8b-a31602884a94' => [
          'uuid' => 'e303dd88-9409-4dc7-8a8b-a31602884a94',
          'slot' => 'banana',
          'parent_uuid' => 'fa9ff0a8-e23a-492a-ab14-5460611fa2c1',
          'component_id' => 'sdc.canvas_test_sdc.props-slots',
          'component_version' => '0e79e884426a53ae',
          'inputs' => [
            'heading' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:article␝title␞␟value',
            ],
          ],
        ],
      ],
      'expected_messages' => [
        'component_tree.e303dd88-9409-4dc7-8a8b-a31602884a94.slot' => 'Invalid component subtree. This component subtree contains an invalid slot name for component <em class="placeholder">sdc.canvas_test_sdc.props-slots</em>: <em class="placeholder">banana</em>. Valid slot names are: <em class="placeholder">the_body, the_footer, the_colophon</em>.',
      ],
    ];

    yield "INVALID: invalid label" => [
      'component_tree' => [
        [
          'uuid' => 'e303dd88-9409-4dc7-8a8b-a31602884a94',
          'component_id' => 'sdc.canvas_test_sdc.props-slots',
          'component_version' => '0e79e884426a53ae',
          'inputs' => [
            'heading' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:article␝title␞␟value',
            ],
          ],
          'label' => Random::string(256),
        ],
      ],
      'expected_messages' => [
        'component_tree.0.label' => 'This value is too long. It should have <em class="placeholder">255</em> characters or less.',
      ],
    ];

    yield "INVALID: invalid version" => [
      'component_tree' => [
        [
          'uuid' => 'fa9ff0a8-e23a-492a-ab14-5460611fa2c1',
          'component_id' => 'sdc.canvas_test_sdc.props-slots',
          'component_version' => 'abc',
          'inputs' => [
            'heading' => 'And we laugh like soft, mad children',
          ],
        ],
        [
          'uuid' => '90804335-d16d-4799-9e80-ddb11692530a',
          'component_id' => 'sdc.canvas_test_sdc.props-no-slots',
          'component_version' => 'd34b93534777207a',
          'inputs' => [
            'heading' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:article␝title␞␟value',
            ],
          ],
        ],
      ],
      'expected_messages' => [
        'component_tree.0.component_version' => "'abc' is not a version that exists on component config entity 'sdc.canvas_test_sdc.props-slots'. Available versions: '0e79e884426a53ae'.",
      ],
    ];
  }

  /**
   * {@inheritdoc}
   */
  public function testImmutableProperties(array $valid_values = []): void {
    $this->createContentType(['type' => 'beta']);
    EntityViewMode::create([
      'id' => 'node.social_media_card',
      'label' => 'Social Media Card',
      'targetEntityType' => 'node',
    ])->save();

    $valid_values = [
      'content_entity_type_id' => 'user',
      'content_entity_type_bundle' => 'beta',
      'content_entity_type_view_mode' => 'social_media_card',
    ];
    $additional_validation_errors = [
      'id' => [],
      'content_entity_type_id' => [
        'content_entity_type_bundle' => "The 'alpha' bundle does not exist on the 'user' entity type.",
        'content_entity_type_view_mode' => "The 'core.entity_view_mode.user.full' config does not exist.",
      ],
      'content_entity_type_bundle' => [],
      'content_entity_type_view_mode' => [],
    ];

    // @todo Update parent method to accept a `$additional_validation_errors` parameter in addition to `$valid_values`, and uncomment the next line, remove all lines after it.
    // parent::testImmutableProperties($valid_values);
    $constraints = $this->entity->getEntityType()->getConstraints();
    $this->assertNotEmpty($constraints['ImmutableProperties']['properties'], 'All config entities should have at least one immutable ID property.');

    foreach ($constraints['ImmutableProperties']['properties'] as $property_name) {
      $original_value = $this->entity->get($property_name);
      $this->entity->set($property_name, $valid_values[$property_name] ?? $this->randomMachineName());
      $this->assertValidationErrors([
        '' => "The '$property_name' property cannot be changed.",
      ] + $additional_validation_errors[$property_name]);
      $this->entity->set($property_name, $original_value);
    }
  }

  public function testInvalidContentEntityTypeId(): void {
    $this->entity->set('content_entity_type_id', 'nope');
    $this->assertValidationErrors([
      '' => "The 'content_entity_type_id' property cannot be changed.",
      'content_entity_type_id' => "The 'nope' plugin does not exist.",
      'content_entity_type_bundle' => "The 'alpha' bundle does not exist on the 'nope' entity type.",
      'content_entity_type_view_mode' => "The 'core.entity_view_mode.nope.full' config does not exist.",
    ]);
  }

  #[TestWith([
    'node_type',
    [
      '' => "The 'content_entity_type_id' property cannot be changed.",
      'content_entity_type_id' => "The 'node_type' plugin must implement or extend Drupal\Core\Entity\ContentEntityInterface.",
      'content_entity_type_bundle' => "The 'alpha' bundle does not exist on the 'node_type' entity type.",
      'content_entity_type_view_mode' => "The 'core.entity_view_mode.node_type.full' config does not exist.",
    ],
  ])]
  #[TestWith([
    'file',
    [
      '' => "The 'content_entity_type_id' property cannot be changed.",
      'content_entity_type_id' => 'Content templates are not available for this entity type.',
      'content_entity_type_bundle' => "The 'alpha' bundle does not exist on the 'file' entity type.",
      'content_entity_type_view_mode' => "The 'core.entity_view_mode.file.full' config does not exist.",
    ],
  ])]
  #[TestWith([
    'canvas_page',
    [
      '' => "The 'content_entity_type_id' property cannot be changed.",
      'content_entity_type_id' => 'Content templates are not available for this entity type.',
      'content_entity_type_bundle' => "The 'alpha' bundle does not exist on the 'canvas_page' entity type.",
      'content_entity_type_view_mode' => "The 'core.entity_view_mode.canvas_page.full' config does not exist.",
    ],
  ])]
  public function testNotDisplayBuildableEntityType(string $entity_type_id, array $expected_errors): void {
    $this->entity->set('content_entity_type_id', $entity_type_id);
    $this->assertValidationErrors($expected_errors);
  }

  public function testInvalidContentEntityTypeBundle(): void {
    $this->entity->set('content_entity_type_bundle', 'nope');
    $this->assertValidationErrors([
      '' => "The 'content_entity_type_bundle' property cannot be changed.",
      'content_entity_type_bundle' => "The 'nope' bundle does not exist on the 'node' entity type.",
    ]);
  }

  /**
   * The `page_variant` selection must reference an existing page variant.
   */
  public function testInvalidPageVariant(): void {
    $this->entity->set('page_variant', 'nope');
    $this->assertValidationErrors([
      'page_variant' => "The 'canvas.page_variant.nope' config does not exist.",
    ]);
  }

  /**
   * Tests the fills for the exposed slots of the selected page variant.
   *
   * @see \Drupal\canvas\Plugin\Validation\Constraint\VariantSlotFillsAreMergeableConstraintValidator
   */
  public function testVariantSlotFills(): void {
    \assert($this->entity instanceof ContentTemplate);
    $variant_host_uuid = 'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f';
    PageVariant::create([
      'id' => 'with_slots',
      'label' => 'With slots',
      'component_tree' => [
        [
          'uuid' => $variant_host_uuid,
          'component_id' => 'sdc.canvas_test_sdc.props-slots',
          'component_version' => '0e79e884426a53ae',
          'inputs' => ['heading' => 'Variant host'],
        ],
        [
          'uuid' => 'd2e3f4a5-b6c7-4d8e-9f0a-1b2c3d4e5f60',
          'component_id' => Marker::PAGE_CONTENT_COMPONENT_ID,
          'component_version' => Component::load(Marker::PAGE_CONTENT_COMPONENT_ID)?->getActiveVersion(),
          'parent_uuid' => $variant_host_uuid,
          'slot' => 'the_body',
          'inputs' => [],
        ],
      ],
      'exposed_slots' => [
        'hero' => [
          'component_uuid' => $variant_host_uuid,
          'slot_name' => 'the_footer',
          'label' => 'Hero',
        ],
      ],
    ])->save();
    $this->entity->set('page_variant', 'with_slots');
    $fill_instance = [
      'uuid' => 'e3f4a5b6-c7d8-4e9f-8a1b-2c3d4e5f6071',
      'component_id' => 'sdc.canvas_test_sdc.props-no-slots',
      'component_version' => 'd34b93534777207a',
      // Fills render the template's entity, so they may bind its fields.
      'inputs' => [
        'heading' => [
          'sourceType' => PropSource::EntityField->value,
          'expression' => 'ℹ︎␜entity:node:alpha␝title␞␟value',
        ],
      ],
    ];

    // A valid fill, and a fill for a slot the variant does not expose, which
    // is kept.
    $this->entity->set('variant_slot_fills', [
      'hero' => [$fill_instance],
      'not_exposed' => [['uuid' => 'f4a5b6c7-d8e9-4f0a-9b2c-3d4e5f607182'] + $fill_instance],
    ]);
    $this->assertValidationErrors([]);
    // Fills add dependencies like the template's own tree.
    $this->entity->save();
    self::assertSame(['hero', 'not_exposed'], \array_keys($this->entity->getVariantSlotFills()));
    self::assertSame(['not_exposed'], $this->entity->getUnmatchedVariantSlotFills());
    self::assertContains('canvas.page_variant.with_slots', $this->entity->getDependencies()['config']);

    // Typed config validation of data that differs from the stored template,
    // as for a template merged with its translation overrides, merges the
    // validated data: a component instance moved from the tree into a fill is
    // no collision, but one in both is.
    // @see \Drupal\canvas\Plugin\Validation\Constraint\CanvasConfigEntityTranslationsAreValidConstraintValidator
    $typed_config_violations = function (array $data): array {
      $violations = $this->container->get(TypedConfigManagerInterface::class)
        ->createFromNameAndData($this->entity->getConfigDependencyName(), $data)
        ->validate();
      $messages = [];
      foreach ($violations as $violation) {
        $messages[$violation->getPropertyPath()] = (string) $violation->getMessage();
      }
      return $messages;
    };
    $data = $this->entity->toArray();
    $moved_key = \array_search('435d1d20-a697-4d36-9892-9d61c825c99c', \array_map(static fn (array $instance): string => $instance['uuid'], $data['component_tree']), TRUE);
    self::assertNotFalse($moved_key);
    $data['variant_slot_fills']['hero'][$moved_key] = $data['component_tree'][$moved_key];
    $collision = 'The <em class="placeholder">%s</em> page variant slot fill contains component instances that already exist in the content template, in another fill or in the page variant.';
    self::assertSame(['variant_slot_fills.hero' => \sprintf($collision, 'hero')], $typed_config_violations($data));
    unset($data['component_tree'][$moved_key]);
    self::assertSame([], $typed_config_violations($data));

    // An unknown component.
    $this->entity->set('variant_slot_fills', [
      'hero' => [['component_id' => 'sdc.canvas_test_sdc.nope'] + $fill_instance],
    ]);
    $this->assertValidationErrors([
      'variant_slot_fills.hero.0.component_id' => "The 'canvas.component.sdc.canvas_test_sdc.nope' config does not exist.",
      'variant_slot_fills.hero.0.inputs.heading' => "'heading' is not a supported key.",
    ]);

    // A title block, which is allowed only in page regions.
    $this->entity->set('variant_slot_fills', [
      'hero' => [
        [
          'uuid' => $fill_instance['uuid'],
          'component_id' => 'block.page_title_block',
          'component_version' => Component::load('block.page_title_block')?->getActiveVersion(),
          'inputs' => [
            'label' => '',
            'label_display' => '0',
          ],
        ],
      ],
    ]);
    $this->assertValidationErrors([
      'variant_slot_fills.hero' => "The 'Drupal\Core\Block\TitleBlockPluginInterface' component interface must be absent.",
    ]);

    // Component instance UUIDs that collide with the variant tree, with the
    // template tree and with another fill.
    $this->entity->set('variant_slot_fills', [
      'hero' => [['uuid' => $variant_host_uuid] + $fill_instance],
      'other' => [['uuid' => '435d1d20-a697-4d36-9892-9d61c825c99c'] + $fill_instance],
      'third' => [['uuid' => '435d1d20-a697-4d36-9892-9d61c825c99c'] + $fill_instance],
    ]);
    $this->assertValidationErrors([
      'variant_slot_fills.hero' => \sprintf($collision, 'hero'),
      'variant_slot_fills.other' => \sprintf($collision, 'other'),
      'variant_slot_fills.third' => \sprintf($collision, 'third'),
    ]);
  }

  public function testExposedSlotWithDefaultContentIsAllowed(): void {
    \assert($this->entity instanceof ContentTemplate);
    $template = $this->entity;

    // The exposed slot must be backed by a `component_tree` field of the same
    // machine name on the bundle.
    $this->createComponentTreeField('node', 'alpha', 'canvas_slot_filled_footer');

    // Add a component in one of the open slots.
    $items = $template->getComponentTree();
    $items->appendItem([
      'uuid' => '91f6e215-49f4-47c1-a1ac-dcc151876842',
      'parent_uuid' => 'b4937e35-ddc2-4f36-8d4c-b1cc14aaefef',
      'slot' => 'the_footer',
      'component_id' => 'sdc.canvas_test_sdc.props-no-slots',
      'inputs' => [
        'heading' => [
          'sourceType' => PropSource::EntityField->value,
          'expression' => 'ℹ︎␜entity:node:alpha␝title␞␟value',
        ],
      ],
    ]);
    $template->setComponentTree($items->getValue());

    $this->entity->set('exposed_slots', [
      'canvas_slot_filled_footer' => [
        'component_uuid' => 'b4937e35-ddc2-4f36-8d4c-b1cc14aaefef',
        'slot_name' => 'the_footer',
        'label' => "Something's already here!",
      ],
    ]);
    // Template content in an exposed slot is allowed: it becomes the slot's
    // per-entity-overridable default.
    $this->assertValidationErrors([]);
  }

  public function testExposedSlotsOnlyAllowedForNodes(): void {
    \assert($this->entity instanceof ContentTemplate);
    $this->installEntitySchema('user');
    $this->createComponentTreeField('user', 'user', 'footer_for_you');
    EntityViewMode::create([
      'id' => 'user.full',
      'label' => 'Full',
      'targetEntityType' => 'user',
    ])->save();
    $this->entity = ContentTemplate::create([
      'content_entity_type_id' => 'user',
      'content_entity_type_bundle' => 'user',
      'content_entity_type_view_mode' => 'full',
      'component_tree' => [
        [
          'uuid' => 'b4937e35-ddc2-4f36-8d4c-b1cc14aaefef',
          'component_id' => 'sdc.canvas_test_sdc.props-slots',
          'component_version' => '0e79e884426a53ae',
          'inputs' => [
            'heading' => 'There be a slot here',
          ],
        ],
      ],
      'exposed_slots' => [
        'footer_for_you' => [
          'component_uuid' => 'b4937e35-ddc2-4f36-8d4c-b1cc14aaefef',
          'slot_name' => 'the_footer',
          'label' => "I got your footer right here",
        ],
      ],
    ]);
    $this->assertValidationErrors([
      'exposed_slots.footer_for_you' => 'Exposed slots are only allowed for the <em class="placeholder">node</em> entity type.',
    ]);
  }

  public function testNestedExposedSlotIsRejected(): void {
    \assert($this->entity instanceof ContentTemplate);
    $template = $this->entity;

    $this->createComponentTreeField('node', 'alpha', 'canvas_slot_outer');
    $this->createComponentTreeField('node', 'alpha', 'canvas_slot_inner');

    // A second slotted component nested inside the host's exposed footer slot,
    // i.e. part of the outer slot's replaceable default content.
    $items = $template->getComponentTree();
    $items->appendItem([
      'uuid' => '0aa7b525-1ae1-4bfc-b342-0a8246bd19c1',
      'parent_uuid' => 'b4937e35-ddc2-4f36-8d4c-b1cc14aaefef',
      'slot' => 'the_footer',
      'component_id' => 'sdc.canvas_test_sdc.props-slots',
      'component_version' => '0e79e884426a53ae',
      'inputs' => [
        'heading' => 'Nested host',
      ],
    ]);
    $template->setComponentTree($items->getValue());

    // Exposing a slot of the nested component is rejected: a per-entity
    // override of the outer slot replaces the default subtree the nested
    // component lives in, orphaning the inner slot's per-entity content.
    $template->set('exposed_slots', [
      'canvas_slot_outer' => [
        'component_uuid' => 'b4937e35-ddc2-4f36-8d4c-b1cc14aaefef',
        'slot_name' => 'the_footer',
        'label' => 'Outer',
      ],
      'canvas_slot_inner' => [
        'component_uuid' => '0aa7b525-1ae1-4bfc-b342-0a8246bd19c1',
        'slot_name' => 'the_body',
        'label' => 'Inner',
      ],
    ]);
    $this->assertValidationErrors([
      'exposed_slots.canvas_slot_inner' => 'The <em class="placeholder">the_body</em> slot of component <em class="placeholder">0aa7b525-1ae1-4bfc-b342-0a8246bd19c1</em> cannot be exposed because that component is inside another exposed slot.',
    ]);
  }

  public function testDuplicateExposedSlotTargetIsRejected(): void {
    \assert($this->entity instanceof ContentTemplate);

    $this->createComponentTreeField('node', 'alpha', 'canvas_slot_first');
    $this->createComponentTreeField('node', 'alpha', 'canvas_slot_second');

    // Two aliases exposing the same physical slot: the Layout API would offer
    // two editable regions for one target, and rendering would merge one
    // backing field over the other.
    $this->entity->set('exposed_slots', [
      'canvas_slot_first' => [
        'component_uuid' => 'b4937e35-ddc2-4f36-8d4c-b1cc14aaefef',
        'slot_name' => 'the_footer',
        'label' => 'First',
      ],
      'canvas_slot_second' => [
        'component_uuid' => 'b4937e35-ddc2-4f36-8d4c-b1cc14aaefef',
        'slot_name' => 'the_footer',
        'label' => 'Second',
      ],
    ]);
    $this->assertValidationErrors([
      'exposed_slots.canvas_slot_first' => 'The <em class="placeholder">the_footer</em> slot of component <em class="placeholder">b4937e35-ddc2-4f36-8d4c-b1cc14aaefef</em> is already exposed as <em class="placeholder">canvas_slot_second</em>.',
      'exposed_slots.canvas_slot_second' => 'The <em class="placeholder">the_footer</em> slot of component <em class="placeholder">b4937e35-ddc2-4f36-8d4c-b1cc14aaefef</em> is already exposed as <em class="placeholder">canvas_slot_first</em>.',
    ]);
  }

  public function testExposedSlotRequiresSlotFieldPrefix(): void {
    // The field exists, but is not a slot field.
    $this->createComponentTreeField('node', 'alpha', 'field_footer');
    $this->entity->set('exposed_slots', [
      'field_footer' => [
        'component_uuid' => 'b4937e35-ddc2-4f36-8d4c-b1cc14aaefef',
        'slot_name' => 'the_footer',
        'label' => 'Footer',
      ],
    ]);
    $this->assertValidationErrors([
      'exposed_slots.field_footer' => 'The exposed slot <em class="placeholder">field_footer</em> must be backed by a component tree field whose machine name starts with <em class="placeholder">canvas_slot_</em>.',
    ]);
  }

  public static function providerInvalidExposedSlot(): iterable {
    yield 'component exposing the slot does not exist in the tree' => [
      [
        'not_a_thing' => [
          'component_uuid' => '6348ee20-cf62-49e3-bc86-cf62abc09c74',
          'slot_name' => 'not_a_thing',
          'label' => "Can't expose a slot in a component we don't have!",
        ],
      ],
      [
        'exposed_slots.not_a_thing' => 'The component <em class="placeholder">6348ee20-cf62-49e3-bc86-cf62abc09c74</em> does not exist in the tree.',
      ],
    ];

    yield 'exposed slot is not defined by the component' => [
      [
        'canvas_slot_filled_footer' => [
          'component_uuid' => 'b4937e35-ddc2-4f36-8d4c-b1cc14aaefef',
          'slot_name' => 'not_a_real_slot',
          'label' => "Whither this slot you speak of?",
        ],
      ],
      [
        'exposed_slots.canvas_slot_filled_footer' => 'The component <em class="placeholder">b4937e35-ddc2-4f36-8d4c-b1cc14aaefef</em> does not have a <em class="placeholder">not_a_real_slot</em> slot.',
      ],
    ];

    yield 'exposed slot machine name is not valid: spaces' => [
      [
        'not a valid exposed slot name' => [
          'component_uuid' => 'b4937e35-ddc2-4f36-8d4c-b1cc14aaefef',
          'slot_name' => 'the_footer',
          'label' => "I got your footer right here",
        ],
      ],
      [
        'exposed_slots' => '<em class="placeholder">&quot;not a valid exposed slot name&quot;</em> is not a valid exposed slot name.',
        'exposed_slots.not a valid exposed slot name' => 'The exposed slot <em class="placeholder">not a valid exposed slot name</em> must be backed by a component tree field whose machine name starts with <em class="placeholder">canvas_slot_</em>.',
      ],
    ];

    yield 'exposed slot machine name is not valid: leading underscore' => [
      [
        '_neither' => [
          'component_uuid' => 'b4937e35-ddc2-4f36-8d4c-b1cc14aaefef',
          'slot_name' => 'the_footer',
          'label' => "I got your footer right here",
        ],
      ],
      [
        'exposed_slots' => '<em class="placeholder">&quot;_neither&quot;</em> is not a valid exposed slot name.',
        'exposed_slots._neither' => 'The exposed slot <em class="placeholder">_neither</em> must be backed by a component tree field whose machine name starts with <em class="placeholder">canvas_slot_</em>.',
      ],
    ];
  }

  /**
 * Tests invalid exposed slot.
 */
  #[DataProvider('providerInvalidExposedSlot')]
  public function testInvalidExposedSlot(array $exposed_slots, array $expected_errors): void {
    $this->entity->set('exposed_slots', $exposed_slots);
    $this->assertValidationErrors($expected_errors);
  }

  public function testExposeInvalidSlotDefinedBySource(): void {
    self::assertTrue($this->container->get(ModuleInstallerInterface::class)->install(['canvas_test_validation']));
    Component::create([
      'id' => InvalidSlots::PLUGIN_ID . '.' . InvalidSlots::PLUGIN_ID,
      'label' => 'Component with an invalid source-defined slot',
      'source' => InvalidSlots::PLUGIN_ID,
      'source_local_id' => InvalidSlots::PLUGIN_ID,
      'active_version' => 'ccab0b28617f1f56',
    ])->save();

    $tree = $this->entity->get('component_tree');
    \assert(\is_array($tree));
    $tree[] = [
      'uuid' => '1870f74a-2611-4864-8fc0-639f0d125d7f',
      'component_id' => InvalidSlots::PLUGIN_ID . '.' . InvalidSlots::PLUGIN_ID,
      'component_version' => 'ccab0b28617f1f56',
      'inputs' => [],
    ];
    \assert($this->entity instanceof ContentTemplate);
    $this->entity->setComponentTree($tree)
      ->set('exposed_slots', [
        'canvas_slot_valid_alias' => [
          'component_uuid' => '1870f74a-2611-4864-8fc0-639f0d125d7f',
          // This slot name is defined by the component source, but isn't valid.
          'slot_name' => 'invalid sl😈t',
          'label' => "Not a legitimate slot name",
        ],
      ]);

    $this->assertValidationErrors([
      'exposed_slots.canvas_slot_valid_alias.slot_name' => '<em class="placeholder">&quot;invalid sl😈t&quot;</em> is not a valid slot name.',
      'exposed_slots.canvas_slot_valid_alias' => 'The exposed slot <em class="placeholder">canvas_slot_valid_alias</em> must be backed by a component tree field of that machine name on the bundle.',
    ]);
  }

  public function testExposedSlotsOnlyAllowedInFullViewMode(): void {
    $this->entity = $this->entity->createDuplicate();
    $this->entity->set('content_entity_type_view_mode', 'teaser');
    $this->entity->set('id', 'node.alpha.teaser');
    $this->entity->set('exposed_slots', [
      'canvas_slot_footer_for_you' => [
        'component_uuid' => 'b4937e35-ddc2-4f36-8d4c-b1cc14aaefef',
        'slot_name' => 'the_footer',
        'label' => "I got your footer right here",
      ],
    ]);
    $this->assertValidationErrors([
      'exposed_slots.canvas_slot_footer_for_you' => [
        'Exposed slots are only allowed in the <em class="placeholder">full</em> view mode.',
        'The exposed slot <em class="placeholder">canvas_slot_footer_for_you</em> must be backed by a component tree field of that machine name on the bundle.',
      ],
    ]);
  }

  #[TestWith([
    'full',
    [],
  ])]
  #[TestWith([
    'teaser',
    [],
  ])]
  #[TestWith([
    'nope',
    ['content_entity_type_view_mode' => "The 'core.entity_view_mode.node.nope' config does not exist."],
  ])]
  public function testContentEntityTypeViewMode(string $view_mode, array $expected_validation_errors): void {
    $this->entity = $this->entity->createDuplicate();
    $this->entity->set('content_entity_type_view_mode', $view_mode);
    $this->entity->set('id', "node.alpha.$view_mode");
    $this->assertValidationErrors($expected_validation_errors);
  }

}
