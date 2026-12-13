<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas_ai\Kernel;

use Drupal\canvas\ComponentSource\ComponentSourceManager;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\JavaScriptComponent;
use Drupal\canvas\Plugin\Canvas\ComponentSource\BlockComponent;
use Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent;
use Drupal\canvas\Plugin\Canvas\ComponentSource\SingleDirectoryComponent;
use Drupal\canvas\Style\ComponentStyles;
use Drupal\canvas_ai\CanvasAiPageBuilderHelper;
use Drupal\canvas_ai\CanvasAiTempStore;
use Drupal\canvas_personalization\Plugin\Canvas\ComponentSource\Personalization;
use Drupal\Component\Serialization\Json;
use Drupal\Component\Serialization\Yaml;
use Drupal\Core\Block\BlockManagerInterface;
use Drupal\Core\Cache\CacheableMetadata;
use Drupal\Core\Cache\VariationCacheFactory;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Session\AccountProxyInterface;
use Drupal\Core\Session\AnonymousUserSession;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\Tests\user\Traits\UserCreationTrait;
use Drupal\user\Entity\User;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;

/**
 * Tests for the CanvasAiPageBuilderHelper.
 */
#[Group('canvas_ai')]
#[RunTestsInSeparateProcesses]
final class CanvasAiPageBuilderHelperTest extends CanvasKernelTestBase {

  use UserCreationTrait;

  /**
   * The CanvasAiPageBuilderHelper service.
   *
   * @var \Drupal\canvas_ai\CanvasAiPageBuilderHelper
   */
  protected CanvasAiPageBuilderHelper $canvasAiPageBuilderHelper;

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'ai',
    'canvas_ai',
  ];

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    $this->installEntitySchema('path_alias');
    $this->installEntitySchema('user');
    $privileged_user = $this->createUser(['create canvas_page']);
    if (!$privileged_user instanceof User) {
      throw new \Exception('Failed to create test user');
    }
    $this->container->get(AccountProxyInterface::class)->setAccount($privileged_user);
    $this->canvasAiPageBuilderHelper = $this->container->get('canvas_ai.page_builder_helper');
  }

  /**
   * Tests the convertCurrentLayoutToTree method.
   */
  public function testConvertCurrentLayoutToTree(): void {
    $input = [
      "regions" => [
        "header" => [
          "nodePathPrefix" => [0],
          "components" => [
            [
              "name" => "sdc.starshot_demo.starshot-heading",
              "uuid" => "678e9ee1-dc49-4495-b7cb-9bdd5625a59b",
            ],
          ],
        ],
        "content" => [
          "nodePathPrefix" => [1],
          "components" => [
            [
              "name" => "sdc.canvas_test_sdc.two_column",
              "uuid" => "2f957795-e30a-46a0-acfe-868adc0685bf",
              "slots" => [
                "2f957795-e30a-46a0-acfe-868adc0685bf/column_one" => [
                  "components" => [
                    [
                      "name" => "sdc.canvas_test_sdc.image",
                      "uuid" => "837173ae-5940-4c48-a304-31c6d81901b5",
                    ],
                  ],
                ],
                "2f957795-e30a-46a0-acfe-868adc0685bf/column_two" => [
                  "components" => [
                    [
                      "name" => "sdc.canvas_test_sdc.druplicon",
                      "uuid" => "4e45ef4c-501c-4612-b02b-1911e88a4592",
                    ],
                  ],
                ],
              ],
            ],
          ],
        ],
        "footer" => [
          "nodePathPrefix" => [2],
          "components" => [],
        ],
      ],
    ];

    $expected_output = [
      "header" => [
        "678e9ee1-dc49-4495-b7cb-9bdd5625a59b" => [],
      ],
      "content" => [
        "2f957795-e30a-46a0-acfe-868adc0685bf" => [
          "column_one" => [
            "837173ae-5940-4c48-a304-31c6d81901b5" => [],
          ],
          "column_two" => [
            "4e45ef4c-501c-4612-b02b-1911e88a4592" => [],
          ],
        ],
      ],
      "footer" => [],
    ];

    $result = $this->canvasAiPageBuilderHelper->convertCurrentLayoutToTree($input);
    $this->assertEquals($expected_output, $result);
  }

  /**
   * Tests the createExpectedPageLayout method.
   */
  public function testCreateExpectedPageLayout(): void {
    // Build the full current layout (not the tree), as expected by
    // createExpectedPageLayout().
    $current_layout = [
      "regions" => [
        "header" => [
          "nodePathPrefix" => [0],
          "components" => [
            [
              "name" => "sdc.starshot_demo.starshot-heading",
              "uuid" => "678e9ee1-dc49-4495-b7cb-9bdd5625a59b",
            ],
          ],
        ],
        "content" => [
          "nodePathPrefix" => [1],
          "components" => [
            [
              "name" => "sdc.canvas_test_sdc.two_column",
              "uuid" => "2f957795-e30a-46a0-acfe-868adc0685bf",
              "slots" => [
                "2f957795-e30a-46a0-acfe-868adc0685bf/column_one" => [
                  "components" => [
                    [
                      "name" => "sdc.canvas_test_sdc.image",
                      "uuid" => "837173ae-5940-4c48-a304-31c6d81901b5",
                      "slots" => [
                        "837173ae-5940-4c48-a304-31c6d81901b5/inner_slot" => [
                          "components" => [
                            [
                              "name" => "sdc.canvas_test_sdc.druplicon",
                              "uuid" => "7fd447a9-f1b3-4b9c-ae23-ee4b174f7b84",
                            ],
                          ],
                        ],
                      ],
                    ],
                  ],
                ],
                "2f957795-e30a-46a0-acfe-868adc0685bf/column_two" => [
                  "components" => [
                    [
                      "name" => "sdc.canvas_test_sdc.druplicon",
                      "uuid" => "4e45ef4c-501c-4612-b02b-1911e88a4592",
                    ],
                  ],
                ],
              ],
            ],
          ],
        ],
        "footer" => [
          "nodePathPrefix" => [2],
          "components" => [],
        ],
      ],
    ];

    $yaml = <<<YAML
operations:
  - target: 'content'
    reference_uuid: '7fd447a9-f1b3-4b9c-ae23-ee4b174f7b84'
    placement: 'above'
    components:
      - sdc.canvas_test_sdc.heading:
          uuid: '6a2f1ad8-0a1d-4fcb-9b7f-93fb3c1b9a7f'
          props:
            text: "Above existing component"
            element: "h2"

  - target: 'content'
    reference_uuid: '7fd447a9-f1b3-4b9c-ae23-ee4b174f7b84'
    placement: 'below'
    components:
      - sdc.canvas_test_sdc.heading:
          uuid: 'c42ef28c-86c4-4704-81d7-62d234d98b95'
          props:
            text: "Below existing component"
            element: "h2"

  - target: 'footer'
    reference_uuid: ''
    placement: 'inside'
    components:
      - sdc.canvas_test_sdc.heading:
          uuid: 'bb3c1b59-ff84-4e33-bfc4-2abbd1cb4d8f'
          props:
            text: "Some text"
            element: "h1"
YAML;

    $operations = Yaml::decode($yaml);

    $result = $this->canvasAiPageBuilderHelper->createExpectedPageLayout($current_layout, $operations);

    $expected = [
      "header" => [
        "678e9ee1-dc49-4495-b7cb-9bdd5625a59b" => [],
      ],
      "content" => [
        "2f957795-e30a-46a0-acfe-868adc0685bf" => [
          "column_one" => [
            "837173ae-5940-4c48-a304-31c6d81901b5" => [
              "inner_slot" => [
                "6a2f1ad8-0a1d-4fcb-9b7f-93fb3c1b9a7f" => [],
                "7fd447a9-f1b3-4b9c-ae23-ee4b174f7b84" => [],
                "c42ef28c-86c4-4704-81d7-62d234d98b95" => [],
              ],
            ],
          ],
          "column_two" => [
            "4e45ef4c-501c-4612-b02b-1911e88a4592" => [],
          ],
        ],
      ],
      "footer" => [
        "bb3c1b59-ff84-4e33-bfc4-2abbd1cb4d8f" => [],
      ],
    ];

    $this->assertEquals($expected, $result);
  }

  /**
   * Provides the placement cases shared with the UI's reducer test.
   *
   * @see ui/src/components/aiExtension/placementUtils.test.tsx
   */
  public static function placementParityProvider(): iterable {
    $fixture = json_decode((string) file_get_contents(\dirname(__DIR__, 2) . '/fixtures/placement-parity.json'), TRUE, flags: JSON_THROW_ON_ERROR);
    foreach ($fixture['cases'] as $name => $case) {
      yield $name => [$case, $fixture['slots']];
    }
  }

  /**
   * Tests the nodePaths and layout that placement data predicts.
   *
   * The UI inserts each placed component at its nodePath, in the returned
   * order. The UI's reducer test applies the same cases and expects the same
   * layout, so the two cannot drift apart.
   *
   * @param array $case
   *   The case: 'layout', 'operations' and 'expected'.
   * @param array<string, list<string>> $slots
   *   The slot names of each component with slots, in definition order.
   */
  #[DataProvider('placementParityProvider')]
  public function testGenerateComponentPlacementDataMatchesUi(array $case, array $slots): void {
    // The UI creates a new component's slots in definition order, so the slot
    // indexes in the predicted nodePaths must follow that order too.
    $this->container->get(ComponentSourceManager::class)->generateComponents();
    foreach ($slots as $component_id => $slot_names) {
      foreach ($slot_names as $index => $slot_name) {
        $this->assertSame($index, $this->canvasAiPageBuilderHelper->getSlotIndexFromSlotName($slot_name, $component_id));
      }
    }

    $this->container->get(CanvasAiTempStore::class)->setCurrentLayout(Json::encode($case['layout']));
    $result = $this->canvasAiPageBuilderHelper->generateComponentPlacementData(['operations' => $case['operations']]);

    $placements = \array_map(
      static fn (array $component): array => ['uuid' => $component['uuid'], 'nodePath' => $component['nodePath']],
      $result->operations['operations'][0]['components'],
    );
    $this->assertSame($case['expected']['placements'], $placements);
    $this->assertEquals($case['expected']['predictedTree'], \array_map(self::normalizePredictedTree(...), $result->predictedLayout));
  }

  /**
   * Tests that a component without a found nodePath is returned last.
   *
   * The UI stops at the first component it cannot insert, so every component
   * with a nodePath must come before it.
   */
  public function testGenerateComponentPlacementDataReturnsUnfoundNodePathLast(): void {
    $this->container->get(CanvasAiTempStore::class)->setCurrentLayout(Json::encode([
      'regions' => [
        'header' => [
          'nodePathPrefix' => [0],
          'components' => [['name' => 'sdc.canvas_test_sdc.druplicon', 'uuid' => 'a0000000-0000-4000-8000-000000000001']],
        ],
        'content' => [
          'nodePathPrefix' => [1],
          'components' => [['name' => 'sdc.canvas_test_sdc.druplicon', 'uuid' => 'a0000000-0000-4000-8000-000000000002']],
        ],
      ],
    ]));
    // The first operation targets the content region but references a header
    // component, so its nodePath is looked up in the wrong region.
    $operations = [
      [
        'target' => 'content',
        'placement' => 'below',
        'reference_uuid' => 'a0000000-0000-4000-8000-000000000001',
        'components' => [['sdc.canvas_test_sdc.druplicon' => ['uuid' => 'b0000000-0000-4000-8000-000000000001']]],
      ],
      [
        'target' => 'content',
        'placement' => 'below',
        'reference_uuid' => 'a0000000-0000-4000-8000-000000000002',
        'components' => [['sdc.canvas_test_sdc.druplicon' => ['uuid' => 'b0000000-0000-4000-8000-000000000002']]],
      ],
    ];
    $result = $this->canvasAiPageBuilderHelper->generateComponentPlacementData(['operations' => $operations]);

    $this->assertSame([
      ['b0000000-0000-4000-8000-000000000002', [1, 1]],
      ['b0000000-0000-4000-8000-000000000001', []],
    ], \array_map(
      static fn (array $component): array => [$component['uuid'], $component['nodePath']],
      $result->operations['operations'][0]['components'],
    ));
  }

  /**
   * Converts a list of the predicted layout to the fixture's tree shape.
   *
   * @param array $children
   *   Components keyed by UUID, each holding its slots keyed by slot name.
   *
   * @return list<string|array>
   *   A list in which a component without filled slots is its UUID, and one
   *   with filled slots maps its UUID to its filled slots.
   */
  private static function normalizePredictedTree(array $children): array {
    $list = [];
    foreach ($children as $uuid => $slots) {
      $filled_slots = [];
      foreach ($slots as $slot_name => $slot) {
        // A new component's slot wraps its children with the slot's index.
        $slot_children = \array_key_exists('slot_index', $slot) ? $slot['components'] : $slot;
        if ($slot_children !== []) {
          $filled_slots[$slot_name] = self::normalizePredictedTree($slot_children);
        }
      }
      $list[] = $filled_slots === [] ? $uuid : [$uuid => $filled_slots];
    }
    return $list;
  }

  /**
   * Data provider for testing generateVerboseContextForOrchestrator.
   */
  public static function generateVerboseContextProvider(): array {
    return [
      'empty values' => [
        [
          'entity_type' => '',
          'selected_component' => '',
          'page_title' => 'Untitled page',
          'page_description' => '',
        ],
        'User has not created any entities',
      ],
      'node with component' => [
        [
          'entity_type' => 'node',
          'selected_component' => 'hero_banner',
          'page_title' => 'What is drupal canvas?',
          'page_description' => 'Drupal canvas is a visual page-builder tool for Drupal CMS',
        ],
        'User is now in the code component editor, viewing a code component with id hero_banner',
      ],
      'node without component' => [
        [
          'entity_type' => 'node',
          'selected_component' => '',
          'page_title' => 'What is drupal canvas?',
          'page_description' => 'Drupal canvas is a visual page-builder tool for Drupal CMS',
        ],
        'The user is currently working on a \'node\' entity',
      ],
      'canvas page' => [
        [
          'entity_type' => 'canvas_page',
          'selected_component' => '',
          'page_title' => 'What is drupal canvas?',
          'page_description' => 'Drupal canvas is a visual page-builder tool for Drupal CMS',
        ],
        'The user is currently working on a canvas_page entity. User has not selected any particular component from the page. Page title: What is drupal canvas?. Page description: Drupal canvas is a visual page-builder tool for Drupal CMS',
      ],
      'canvas page with selected component and empty fields' => [
        [
          'entity_type' => 'canvas_page',
          'selected_component' => '',
          'active_component_uuid' => 'f47ac10b-58cc-4372-a567-0e02b2c3d479',
          'page_title' => 'Untitled page',
          'page_description' => '',
        ],
        'The user is currently working on a canvas_page entity. User has selected a component in the page with uuid f47ac10b-58cc-4372-a567-0e02b2c3d479. Page title is empty. GENERATE THE TITLE FOR THE PAGE using canvas_title_generation_agent. This is a **CRITICAL** step to ensure that request is successful. Page description is empty. GENERATE THE DESCRIPTION FOR THE PAGE using canvas_metadata_generation_agent. This is a **CRITICAL** step to ensure that request is successful.',
      ],
    ];
  }

  /**
   * Tests the generateVerboseContextForOrchestrator method.
   */
  #[DataProvider('generateVerboseContextProvider')]
  public function testGenerateVerboseContextForOrchestrator(array $prompt, string $expected): void {
    $result = $this->canvasAiPageBuilderHelper->generateVerboseContextForOrchestrator($prompt);
    $this->assertEquals($expected, $result);
  }

  /**
   * Tests the formatMessageWithContext method.
   */
  public function testFormatMessageWithContext(): void {
    $context = 'This is system context';
    $userMessage = 'User wants to add a heading component';

    $expected = <<<XML
<context>
This is system context
</context>

<user_message>
User wants to add a heading component
</user_message>
XML;

    $result = $this->canvasAiPageBuilderHelper->formatMessageWithContext($context, $userMessage);
    $this->assertEquals($expected, $result);
  }

  /**
   * Tests that getAllComponentsKeyedBySource returns only sdc, block and js.
   *
   * @see \Drupal\canvas_dev_mode\Hook\UsePrivateApis::configSchemaInfoAlter()
   * @todo Remove canvas_dev_mode once ComponentSourceInterface is a public API,
   *   i.e. after https://www.drupal.org/i/3520484#stable is done.
   */
  public function testGetAllComponentsKeyedBySourceContainsOnlySdcBlockAndJs(): void {
    // canvas_dev_mode removes the static Choice constraint on canvas.component.*
    // source fields, allowing third-party sources like p13n to pass schema
    // validation.
    $this->enableModules(['canvas_dev_mode', 'canvas_personalization']);
    $this->installConfig(['canvas_personalization']);

    // Create a JavaScript component.
    JavaScriptComponent::create([
      'machineName' => 'test_js_component',
      'name' => 'Test JS Component',
      'status' => TRUE,
      'props' => [],
      'required' => [],
      'slots' => [],
      'js' => ['original' => 'console.log("test");', 'compiled' => 'console.log("test");'],
      'css' => ['original' => '', 'compiled' => ''],
      'dataDependencies' => [],
    ])->save();

    // Generate SDC component config entities.
    $this->container->get(ComponentSourceManager::class)->generateComponents();
    $helper = $this->container->get('canvas_ai.page_builder_helper');
    $result = $helper->getAllComponentsKeyedBySource();

    $this->assertArrayHasKey(SingleDirectoryComponent::SOURCE_PLUGIN_ID, $result);
    $this->assertArrayHasKey(BlockComponent::SOURCE_PLUGIN_ID, $result);
    $this->assertArrayHasKey(JsComponent::SOURCE_PLUGIN_ID, $result);
    $this->assertArrayNotHasKey(Personalization::SOURCE_PLUGIN_ID, $result);
  }

  /**
   * Tests that getAllComponentsKeyedBySource uses cache correctly.
   */
  public function testGetAllComponentsKeyedBySourceCaching(): void {
    $variation_cache = $this->container->get(VariationCacheFactory::class)->get('default');
    $memory_variation_cache = $this->container->get(VariationCacheFactory::class)->get('canvas_ai_memory');
    $cache_keys = [CanvasAiPageBuilderHelper::CACHE_KEY_ALL_COMPONENTS_BY_SOURCE];
    $component_entity_type = $this->container->get(EntityTypeManagerInterface::class)->getDefinition(Component::ENTITY_TYPE_ID);
    $initial_cacheability = new CacheableMetadata();
    $initial_cacheability->setCacheContexts($component_entity_type->getListCacheContexts());
    $initial_cacheability->setCacheTags($component_entity_type->getListCacheTags());
    $initial_cacheability->addCacheContexts(['user.permissions']);

    // Ensure both caches are empty initially.
    $variation_cache->delete($cache_keys, $initial_cacheability);
    $memory_variation_cache->delete($cache_keys, $initial_cacheability);
    $this->assertFalse($variation_cache->get($cache_keys, $initial_cacheability), 'Persistent cache is empty before first call');
    $this->assertFalse($memory_variation_cache->get($cache_keys, $initial_cacheability), 'Memory cache is empty before first call');

    // First call - should fetch fresh data and populate both caches.
    $this->canvasAiPageBuilderHelper->getAllComponentsKeyedBySource();

    $cached_persistent = $variation_cache->get($cache_keys, $initial_cacheability);
    $cached_memory = $memory_variation_cache->get($cache_keys, $initial_cacheability);
    $this->assertIsObject($cached_persistent, 'Persistent cache populated after first call');
    $this->assertNotEmpty($cached_persistent->data, 'Persistent cache data is not empty');
    $this->assertIsObject($cached_memory, 'Memory cache populated after first call');
    $this->assertSame($cached_persistent->data, $cached_memory->data, 'Memory cache matches the persistent cache after first call');

    // Update a component to force cache invalidation. Tag invalidation must
    // clear both bins, including the memory bin within the same request.
    $page_title_component = Component::load('block.page_title_block');
    $this->assertNotNull($page_title_component, 'Page title block component exists');
    $page_title_component->set('label', $page_title_component->label() . ' (updated)')->save();
    $this->assertFalse($variation_cache->get($cache_keys, $initial_cacheability), 'Persistent cache is invalidated after component update');
    $this->assertFalse($memory_variation_cache->get($cache_keys, $initial_cacheability), 'Memory cache is invalidated after component update');
  }

  /**
   * Tests the processCanvasPageFields method.
   */
  public function testProcessCanvasPageFields(): void {
    $response = [
      'created_content' => 'New Title',
      'other_key' => 'stay',
      'metadata' => [
        'metatag_description' => 'New Description',
      ],
    ];

    $expected = [
      'other_key' => 'stay',
      'canvas_page_data' => [
        'title[0][value]' => 'New Title',
        'description[0][value]' => 'New Description',
      ],
    ];

    $result = $this->canvasAiPageBuilderHelper->processCanvasPageFields($response);
    $this->assertEquals($expected, $result);

    // Test with refined_text (edit content).
    $response = [
      'refined_text' => 'Edited Title',
    ];
    $expected = [
      'canvas_page_data' => [
        'title[0][value]' => 'Edited Title',
      ],
    ];
    $result = $this->canvasAiPageBuilderHelper->processCanvasPageFields($response);
    $this->assertEquals($expected, $result);

    // When the AI returns both title keys, created_content wins and
    // refined_text is dropped.
    $response = [
      'created_content' => 'Created Title',
      'refined_text' => 'Refined Title',
    ];
    $expected = [
      'canvas_page_data' => [
        'title[0][value]' => 'Created Title',
      ],
    ];
    $result = $this->canvasAiPageBuilderHelper->processCanvasPageFields($response);
    $this->assertEquals($expected, $result);

    // A sibling key under metadata is preserved; only metatag_description is
    // consumed.
    $response = [
      'metadata' => [
        'metatag_description' => 'New Description',
        'other_metadata' => 'keep',
      ],
    ];
    $expected = [
      'metadata' => [
        'other_metadata' => 'keep',
      ],
      'canvas_page_data' => [
        'description[0][value]' => 'New Description',
      ],
    ];
    $result = $this->canvasAiPageBuilderHelper->processCanvasPageFields($response);
    $this->assertEquals($expected, $result);

    // When metatag_description is empty, metadata is left untouched and no
    // canvas_page_data is produced.
    $response = [
      'metadata' => [
        'metatag_description' => '',
        'other_metadata' => 'keep',
      ],
    ];
    $result = $this->canvasAiPageBuilderHelper->processCanvasPageFields($response);
    $this->assertEquals($response, $result);
  }

  /**
   * Tests that block components expose prop metadata in context.
   */
  public function testBlockComponentPropsInContext(): void {
    // Create an admin user.
    $privileged_user = $this->createUser([], '', TRUE);
    \assert($privileged_user instanceof User);
    $this->container->get(AccountProxyInterface::class)->setAccount($privileged_user);
    $this->container->get(BlockManagerInterface::class)->getDefinitions();
    $this->container->get(ComponentSourceManager::class)
      ->generateComponents(BlockComponent::SOURCE_PLUGIN_ID, ['system_branding_block']);

    $components = $this->canvasAiPageBuilderHelper->getAllComponentsKeyedBySource();
    $this->assertArrayHasKey(BlockComponent::SOURCE_PLUGIN_ID, $components);
    $component_id = BlockComponent::SOURCE_PLUGIN_ID . '.system_branding_block';
    $block_component = $components[BlockComponent::SOURCE_PLUGIN_ID]['components'][$component_id] ?? NULL;
    $this->assertIsArray($block_component);
    $props = $block_component['props'] ?? NULL;
    $this->assertIsArray($props);
    $this->assertArrayHasKey('label', $props);
    $this->assertArrayHasKey('label_display', $props);
    $this->assertArrayHasKey('use_site_logo', $props);
    $this->assertArrayHasKey('use_site_slogan', $props);
    $this->assertTrue($props['label_display']['required']);
  }

  /**
   * Tests that block storage data matches the access-checked listing.
   *
   * The 0007 post_update hook runs via `drush updb` as the anonymous user, for
   * which getAllComponentsKeyedBySource() returns nothing.
   * getEnabledBlockComponentsFromStorage() must reproduce the block data an
   * admin would see there.
   *
   * @see \Drupal\canvas_ai\CanvasAiPageBuilderHelper::getEnabledBlockComponentsFromStorage()
   */
  public function testGetEnabledBlockComponentsFromStorageMatchesListing(): void {
    $this->container->get(BlockManagerInterface::class)->getDefinitions();
    $this->container->get(ComponentSourceManager::class)
      ->generateComponents(BlockComponent::SOURCE_PLUGIN_ID, ['system_branding_block']);

    // As an admin, capture the block components from the access-checked listing.
    $admin = $this->createUser([], '', TRUE);
    \assert($admin instanceof User);
    $this->container->get(AccountProxyInterface::class)->setAccount($admin);
    $listed = $this->canvasAiPageBuilderHelper->getAllComponentsKeyedBySource();
    $this->assertArrayHasKey(BlockComponent::SOURCE_PLUGIN_ID, $listed);
    $listed_blocks = $listed[BlockComponent::SOURCE_PLUGIN_ID]['components'];
    // Ensure that block data exists.
    $this->assertNotEmpty($listed_blocks);

    // As the anonymous user, the storage path must return the same blocks.
    $this->container->get(AccountProxyInterface::class)->setAccount(new AnonymousUserSession());
    $stored_blocks = $this->canvasAiPageBuilderHelper->getEnabledBlockComponentsFromStorage();

    $this->assertEquals($listed_blocks, $stored_blocks);
  }

  /**
   * Tests dynamic_prompt_parts.yml exists with non-empty prompts at every key.
   */
  public function testComponentAgentDynamicPromptParts(): void {
    $reflection = new \ReflectionClass(CanvasAiPageBuilderHelper::class);
    $class_file = $reflection->getFileName();
    $this->assertIsString($class_file);
    $file = dirname($class_file) . '/DynamicPrompts/canvas_component_agent/dynamic_prompt_parts.yml';
    $this->assertFileExists($file);

    $prompt_parts = \file_get_contents($file);
    $this->assertIsString($prompt_parts);
    $prompt_parts = Yaml::decode($prompt_parts);

    // Single-string section.
    $this->assertArrayHasKey('component_editor', $prompt_parts);
    $this->assertIsString($prompt_parts['component_editor']);
    $this->assertNotEmpty(trim($prompt_parts['component_editor']));

    // Grouped sections keyed by state value.
    $expected_sections = [
      'json_api_module_status' => ['disabled', 'enabled'],
      'menu_fetch_source' => [
        'linkset_not_configured',
        'menu_fetching_functionality_not_available',
        'jsonapi_menu_items',
        'linkset',
      ],
    ];
    foreach ($expected_sections as $section => $keys) {
      $this->assertArrayHasKey($section, $prompt_parts);
      foreach ($keys as $key) {
        $this->assertArrayHasKey($key, $prompt_parts[$section], "Missing '$section.$key' prompt.");
        $this->assertIsString($prompt_parts[$section][$key], "'$section.$key' prompt is not a string.");
        $this->assertNotEmpty(trim($prompt_parts[$section][$key]), "'$section.$key' prompt is empty.");
      }
    }
  }

  /**
   * Tests the component agent's prompt section leaves out the open component.
   *
   * The section goes into the system prompt, so it is the same whichever code
   * component is open. Only the legacy orchestrator passes the open component,
   * because its agents get no <context> block in their user message.
   *
   * @see \Drupal\canvas_ai\Controller\CanvasBuilder::getAgentExtraContext()
   */
  public function testGenerateComponentAgentDynamicPromptSection(): void {
    $state = [
      'json_api_module_status' => 'enabled',
      'menu_fetch_source' => 'linkset',
    ];
    $section = $this->canvasAiPageBuilderHelper->generateComponentAgentDynamicPromptSection($state);
    $this->assertStringStartsWith('Component editor: the <context> block of the latest user message names', $section);
    $this->assertStringContainsString('Content fetching: available', $section);
    $this->assertStringContainsString('Menu fetching: available via the linkset endpoint', $section);
    $this->assertStringNotContainsString('red_button', $section);
    $this->assertStringNotContainsString('{{', $section);

    // The legacy orchestrator's agents read the open component from a context
    // block at the end of the section.
    $legacy_section = $this->canvasAiPageBuilderHelper->generateComponentAgentDynamicPromptSection($state + [
      'selected_component' => 'red_button',
      'selected_component_required_props' => '["buttonText"]',
    ]);
    $this->assertSame($section . "\n\nThe latest user message has no <context> block. This is the one that applies:\n<context>\nUser is now in the code component editor, viewing a code component with id red_button. Its required prop IDs are [\"buttonText\"].\n</context>", $legacy_section);
  }

  /**
   * Tests that getComponentsByUuid returns a flat UUID-keyed map.
   */
  public function testGetComponentsByUuid(): void {
    $input = [
      "regions" => [
        "header" => [
          "nodePathPrefix" => [0],
          "components" => [
            [
              "name" => "sdc.canvas_test_sdc.heading",
              "uuid" => "3af8363b-143c-4136-9e7c-47374cb56679",
              "props" => ["text" => "Hello", "element" => "h1"],
              "styles" => ["spacing" => "small"],
            ],
          ],
        ],
        "content" => [
          "nodePathPrefix" => [1],
          "components" => [
            [
              "name" => "sdc.canvas_test_sdc.two_column",
              "uuid" => "e9e4308d-86f3-4253-ba12-abb8c037e5be",
              "slots" => [
                "e9e4308d-86f3-4253-ba12-abb8c037e5be/column_one" => [
                  "components" => [
                    [
                      "name" => "sdc.canvas_test_sdc.image",
                      "uuid" => "29d9f67e-38e9-4a76-b20d-bbe11fc9a609",
                      "props" => ["src" => "/image.png"],
                    ],
                  ],
                ],
                "e9e4308d-86f3-4253-ba12-abb8c037e5be/column_two" => [
                  "components" => [
                    [
                      "name" => "sdc.canvas_test_sdc.druplicon",
                      "uuid" => "d280666e-b608-46e0-81e0-1919542195ad",
                    ],
                  ],
                ],
              ],
            ],
          ],
        ],
        "footer" => [
          "nodePathPrefix" => [2],
          "components" => [],
        ],
      ],
    ];

    // Nested-slot components are flattened to top-level entries; component_id
    // comes from "name"; props and styles default to [] when absent; slots
    // contain the full slot target keys.
    $expected = [
      "3af8363b-143c-4136-9e7c-47374cb56679" => [
        "component_id" => "sdc.canvas_test_sdc.heading",
        "props" => ["text" => "Hello", "element" => "h1"],
        "styles" => ["spacing" => "small"],
        "slots" => [],
      ],
      "e9e4308d-86f3-4253-ba12-abb8c037e5be" => [
        "component_id" => "sdc.canvas_test_sdc.two_column",
        "props" => [],
        "styles" => [],
        "slots" => [
          "e9e4308d-86f3-4253-ba12-abb8c037e5be/column_one",
          "e9e4308d-86f3-4253-ba12-abb8c037e5be/column_two",
        ],
      ],
      "29d9f67e-38e9-4a76-b20d-bbe11fc9a609" => [
        "component_id" => "sdc.canvas_test_sdc.image",
        "props" => ["src" => "/image.png"],
        "styles" => [],
        "slots" => [],
      ],
      "d280666e-b608-46e0-81e0-1919542195ad" => [
        "component_id" => "sdc.canvas_test_sdc.druplicon",
        "props" => [],
        "styles" => [],
        "slots" => [],
      ],
    ];

    $this->assertEquals($expected, $this->canvasAiPageBuilderHelper->getComponentsByUuid($input));

    // An empty layout yields an empty map.
    $this->assertSame([], $this->canvasAiPageBuilderHelper->getComponentsByUuid([]));
  }

  /**
   * Tests that printLayoutForAgent() prints the place_components shape.
   */
  public function testPrintLayoutForAgent(): void {
    $input = [
      'regions' => [
        'header' => [
          'nodePathPrefix' => [0],
          'components' => [],
        ],
        'content' => [
          'nodePathPrefix' => [1],
          'components' => [
            [
              'name' => 'sdc.canvas_test_sdc.two_column',
              'uuid' => 'e9e4308d-86f3-4253-ba12-abb8c037e5be',
              'props' => ['width' => 50],
              'slots' => [
                'e9e4308d-86f3-4253-ba12-abb8c037e5be/column_one' => [
                  'components' => [],
                ],
                'e9e4308d-86f3-4253-ba12-abb8c037e5be/column_two' => [
                  'components' => [
                    [
                      'name' => 'sdc.canvas_test_sdc.two_column',
                      'uuid' => '3af8363b-143c-4136-9e7c-47374cb56679',
                      'props' => ['width' => 33],
                      'slots' => [
                        '3af8363b-143c-4136-9e7c-47374cb56679/column_one' => [
                          'components' => [
                            [
                              'name' => 'sdc.canvas_test_sdc.heading',
                              'uuid' => '29d9f67e-38e9-4a76-b20d-bbe11fc9a609',
                              'props' => [
                                'text' => 'Linked to the title',
                                'element' => 'h2',
                                'style' => 'primary',
                              ],
                              'readonly_props' => ['text'],
                            ],
                          ],
                        ],
                      ],
                    ],
                    [
                      'name' => 'sdc.canvas_test_sdc.image',
                      'uuid' => 'd280666e-b608-46e0-81e0-1919542195ad',
                      'props' => [
                        'image' => [
                          'src' => 'public://2024-07/framer.png',
                          'alt' => 'A frame',
                          'width' => 518,
                          'height' => 1118,
                        ],
                      ],
                      'media_ids' => ['image' => 3],
                    ],
                    [
                      'name' => 'sdc.canvas_test_sdc.image-gallery',
                      'uuid' => '0b2c4f4e-6a3d-4b8e-9d1f-6c0f5e7a8b9c',
                      'props' => [
                        'images' => [
                          [
                            'src' => 'public://2024-07/one.png',
                            'alt' => 'One',
                            'width' => 100,
                            'height' => 100,
                          ],
                          [
                            'src' => 'public://2024-07/two.png',
                            'alt' => 'Two',
                            'width' => 100,
                            'height' => 100,
                          ],
                        ],
                      ],
                      'media_ids' => ['images' => [4, 5]],
                    ],
                  ],
                ],
              ],
            ],
            [
              'name' => 'sdc.canvas_test_sdc.my-cta',
              'uuid' => '72384115-a8ee-44bc-9a13-de1c7a4d9b96',
              'props' => [
                'text' => '2233-03-03',
                'href' => 'https://example.com',
              ],
              'styles' => [
                'spacing' => 'small',
                'title.spacing' => ['base' => 'small', 'md' => 'large'],
              ],
            ],
          ],
        ],
      ],
    ];

    // Regions and slots are lists of component ID mappings; slot names drop
    // the parent UUID; an empty region or slot prints `[]`; a linked prop is
    // left out of `props` and named under `linked`; a media image prints its
    // media ID, and a gallery the list of them; a date-like string is quoted,
    // so it parses back as a string. Styles are inactive, so the style
    // selection is not printed.
    $expected = <<<YAML
      # `uuid` and `linked` are read-only: omit them when you copy a component into place_components, which assigns new UUIDs. `linked` names props whose value comes from elsewhere, such as an entity field.
      header: []
      content:
        - sdc.canvas_test_sdc.two_column:
            uuid: e9e4308d-86f3-4253-ba12-abb8c037e5be
            props:
              width: 50
            slots:
              column_one: []
              column_two:
                - sdc.canvas_test_sdc.two_column:
                    uuid: 3af8363b-143c-4136-9e7c-47374cb56679
                    props:
                      width: 33
                    slots:
                      column_one:
                        - sdc.canvas_test_sdc.heading:
                            uuid: 29d9f67e-38e9-4a76-b20d-bbe11fc9a609
                            props:
                              element: h2
                              style: primary
                            linked:
                              - text
                - sdc.canvas_test_sdc.image:
                    uuid: d280666e-b608-46e0-81e0-1919542195ad
                    props:
                      image: 3
                - sdc.canvas_test_sdc.image-gallery:
                    uuid: 0b2c4f4e-6a3d-4b8e-9d1f-6c0f5e7a8b9c
                    props:
                      images:
                        - 4
                        - 5
        - sdc.canvas_test_sdc.my-cta:
            uuid: 72384115-a8ee-44bc-9a13-de1c7a4d9b96
            props:
              text: '2233-03-03'
              href: 'https://example.com'

      YAML;
    $printed = $this->canvasAiPageBuilderHelper->printLayoutForAgent($input);
    $this->assertSame($expected, $printed);
    $this->assertSame('2233-03-03', Yaml::decode($printed)['content'][1]['sdc.canvas_test_sdc.my-cta']['props']['text']);

    // A layout without regions prints an empty mapping.
    $this->assertStringEndsWith("\n{}\n", $this->canvasAiPageBuilderHelper->printLayoutForAgent([]));

    // With styles inactive, the style selection is not printed, even for a
    // user who may use styles.
    $print_as = function (array $permissions) use ($input): string {
      $this->container->get(AccountProxyInterface::class)->setAccount($this->createUser($permissions));
      return $this->container->get('canvas_ai.page_builder_helper')->printLayoutForAgent($input);
    };
    $this->assertFalse($this->container->get(ComponentStyles::class)->isActive());
    $this->assertSame($expected, $print_as([ComponentStyles::USE_PERMISSION]));

    // With styles active, the style selection prints next to `props`, for a
    // user who may use styles, and only for them. The tools take `styles`, so
    // the header does not name it read-only.
    $this->enableModules(['canvas_style_polyfill']);
    $this->config('canvas.settings')->set('experimental.styles', TRUE)->save();
    $this->assertTrue($this->container->get(ComponentStyles::class)->isActive());
    $with_styles = \str_replace(<<<YAML
              href: 'https://example.com'

      YAML, <<<YAML
              href: 'https://example.com'
            styles:
              spacing: small
              title.spacing:
                base: small
                md: large

      YAML, $expected);
    $this->assertSame($with_styles, $print_as([ComponentStyles::USE_PERMISSION]));
    $this->assertSame($expected, $print_as([ComponentStyles::CUSTOM_PERMISSION]));
  }

  /**
   * Tests the validateRegionExists method.
   */
  public function testValidateRegionExists(): void {
    $layout = '{"regions":{"content":{"nodePathPrefix":[0],"components":[]},"sidebar":{"nodePathPrefix":[1],"components":[]}}}';

    // An existing region is valid.
    $this->assertNull($this->canvasAiPageBuilderHelper->validateRegionExists('content', $layout));

    // A missing region lists the available ones.
    $message = $this->canvasAiPageBuilderHelper->validateRegionExists('footer', $layout);
    $this->assertIsString($message);
    $this->assertStringContainsString('does not exist', $message);
    $this->assertStringContainsString('content, sidebar', $message);

    // An empty layout tells the user to reload the page.
    $message = $this->canvasAiPageBuilderHelper->validateRegionExists('content', '{}');
    $this->assertIsString($message);
    $this->assertStringContainsString('no regions were sent', $message);
    $this->assertStringNotContainsString('does not exist', $message);
  }

}
