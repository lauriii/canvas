<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\Plugin\Field\FieldType;

// cspell:ignore vlaquxuup deadbeefdeadbeef

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\Element\RenderSafeComponentContainer;
use Drupal\canvas\Entity\AssetLibrary;
use Drupal\canvas\Entity\BrandKit;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\ComponentInterface;
use Drupal\canvas\Entity\ContentTemplate;
use Drupal\canvas\Entity\JavaScriptComponent;
use Drupal\canvas\Entity\Page;
use Drupal\canvas\Entity\PageRegion;
use Drupal\canvas\Entity\Pattern;
use Drupal\canvas\Exception\SubtreeInjectionException;
use Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent;
use Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItem;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemListInstantiatorTrait;
use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\canvas\PropSource\PropSource;
use Drupal\Component\Utility\NestedArray;
use Drupal\Component\Uuid\Php;
use Drupal\Core\Access\AccessResultAllowed;
use Drupal\Core\Cache\Cache;
use Drupal\Core\Cache\CacheableMetadata;
use Drupal\Core\Entity\ContentEntityInterface;
use Drupal\Core\Field\FieldStorageDefinitionInterface;
use Drupal\Core\Render\Markup;
use Drupal\Core\Render\RendererInterface;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Drupal\Core\TypedData\TypedDataManagerInterface;
use Drupal\field\Entity\FieldConfig;
use Drupal\field\Entity\FieldStorageConfig;
use Drupal\file\Entity\File;
use Drupal\media\Entity\Media;
use Drupal\node\Entity\Node;
use Drupal\node\Entity\NodeType;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\Tests\canvas\Kernel\Traits\CiModulePathTrait;
use Drupal\Tests\canvas\Kernel\Traits\ViteAssetManifestTrait;
use Drupal\Tests\canvas\Traits\ConstraintViolationsTestTrait;
use Drupal\Tests\canvas\Traits\CrawlerTrait;
use Drupal\Tests\canvas\Traits\CreateTestJsComponentTrait;
use Drupal\Tests\canvas\Traits\DataProviderWithComponentTreeTrait;
use Drupal\Tests\canvas\Traits\GenerateComponentConfigTrait;
use Drupal\Tests\canvas\Traits\TextWithSummaryModuleTrait;
use Drupal\Tests\media\Traits\MediaTypeCreationTrait;
use Drupal\Tests\TestFileCreationTrait;
use Drupal\Tests\user\Traits\UserCreationTrait;
use Drupal\user\Entity\User;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;

/**
 * Tests Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList.
 */
#[RunTestsInSeparateProcesses]
#[CoversClass(ComponentTreeItemList::class)]
#[Group('canvas')]
#[Group('slow')]
class ComponentTreeItemListTest extends CanvasKernelTestBase {

  use ConstraintViolationsTestTrait;
  use CrawlerTrait;
  use CreateTestJsComponentTrait;
  use GenerateComponentConfigTrait;
  use TextWithSummaryModuleTrait;
  use CiModulePathTrait;
  use UserCreationTrait;
  use ComponentTreeItemListInstantiatorTrait;
  use ViteAssetManifestTrait;
  use DataProviderWithComponentTreeTrait;
  use MediaTypeCreationTrait;
  use TestFileCreationTrait;

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'serialization',
    'canvas_test_entity_reference_shape_alter',
  ];

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    // @todo Stop installing the text_with_summary module once Canvas requires Drupal 12.
    $this->enableModules(self::textWithSummaryModules());
    $this->config('system.site')
      ->set('name', 'Canvas Test Site')
      ->set('slogan', 'Drupal Canvas Test Site')
      ->save();
    $this->installEntitySchema('path_alias');
    $this->generateComponentConfig();
    $this->createMyCtaComponentFromSdc();
    $this->createMyCtaAutoSaveComponentFromSdc();
  }

  /**
   * Tests ::getTranslatableInputKeys() scenarios across entity types.
   *
   * Tests only edge case scenarios: invalid component trees. This ensures that
   * ::getTranslatableInputKeys() always returns a sensible result, even when
   * translating an invalid component tree — which could occur e.g. for an
   * auto-saved version of it.
   *
   * These are source-agnostic. Non-edge case scenarios are tested for each
   * component source.
   *
   * @see \Drupal\canvas\ComponentSource\ComponentInstanceInputsConfigSchemaGeneratorInterface
   * @see \Drupal\Tests\canvas\Kernel\Plugin\Canvas\ComponentSource\ComponentSourceTestBase::testGetTranslatableInputKeys()
   * @legacy-covers \Drupal\canvas\Plugin\DataType\ComponentInputs::getTranslatableInputKeys()
   */
  #[DataProvider('providerGetTranslatableInputKeysSourceAgnosticEdgeCases')]
  public function testGetTranslatableInputKeysSourceAgnosticEdgeCases(string $host_entity_type_id, array $host_entity_values): void {
    // Content templates require nodes to exist, the full view mode, and >=1
    // bundle.
    if ($host_entity_type_id === ContentTemplate::ENTITY_TYPE_ID) {
      $this->enableModules(['node', 'field']);
      $this->installConfig(['node']);
      NodeType::create(['type' => 'article', 'name' => 'Article'])->save();
    }

    // Simulate the expected host entity containing this component tree exists,
    // without actually creating (and saving) the host entity.
    $host_entity = match ($host_entity_type_id) {
      Page::ENTITY_TYPE_ID => Page::create($host_entity_values)->enforceIsNew(FALSE),
      PageRegion::ENTITY_TYPE_ID => PageRegion::create($host_entity_values),
      Pattern::ENTITY_TYPE_ID => Pattern::create($host_entity_values),
      ContentTemplate::ENTITY_TYPE_ID => ContentTemplate::create($host_entity_values),
      default => throw new \LogicException("Unhandled host entity type ID $host_entity_type_id in " . __METHOD__),
    };
    if ($host_entity instanceof ContentEntityInterface) {
      $this->installEntitySchema($host_entity_type_id);
    }

    $get_translatable_input_keys = function (string $component_instance_uuid) use ($host_entity): ?array {
      return $host_entity->getComponentTree()
        ->getComponentTreeItemByUuid($component_instance_uuid)
        ?->get('inputs')
          ->getTranslatableInputKeys();
    };

    // Scenario 1: Non-existent Component.
    // Should robustly return [] without crashing.
    $host_entity->setComponentTree([
      [
        'uuid' => 'd6f7e5f2-b3c1-5d0f-9e2f-b9d8e4f0c3f5',
        'component_id' => 'nonexistent.component.id',
        'component_version' => 'abc123',
        'inputs' => ['key' => 'value'],
      ],
    ]);
    $this->assertSame(
      [],
      $get_translatable_input_keys('d6f7e5f2-b3c1-5d0f-9e2f-b9d8e4f0c3f5'),
      'Scenario 1: Non-existent Component should return empty array (robustness principle).'
    );

    // Scenario 2: Invalid component version (falls back to active).
    // Use a valid component but an invalid version string.
    $host_entity->setComponentTree([
      [
        'uuid' => 'e7f8f6f3-c4d2-5e1f-0f3f-c0e9f5f1d4f6',
        'component_id' => 'sdc.canvas_test_sdc.my-cta',
        'component_version' => 'invalid_version_xyz',
        'inputs' => [
          'text' => 'Some text',
          'href' => ['uri' => 'https://example.com', 'options' => []],
        ],
      ],
    ]);
    // Should fall back to active version and return same keys as Scenario 1.
    $this->assertSame(
      ['text', 'href'],
      $get_translatable_input_keys('e7f8f6f3-c4d2-5e1f-0f3f-c0e9f5f1d4f6'),
      'Scenario 2: Invalid version should fall back to active version and return same translatable keys.'
    );

    // Scenario 3: Malformed/NULL inputs (treated as empty for refinement).
    // The method should handle NULL inputs gracefully and return the component version's translatable keys.
    $host_entity->setComponentTree([
      [
        'uuid' => 'f8f9f7f4-d5e3-5f2f-1f4f-d1f0f6f2e5f7',
        'component_id' => 'sdc.canvas_test_sdc.my-cta',
        'component_version' => '89881c04a0fde367',
        'inputs' => [],
      ],
    ]);
    // With empty inputs, all props that are translatable by definition should be returned.
    $this->assertSame(
      ['text', 'href'],
      $get_translatable_input_keys('f8f9f7f4-d5e3-5f2f-1f4f-d1f0f6f2e5f7'),
      'Scenario 3: Empty inputs should return all translatable props for the component version.'
    );
  }

  /**
   * Tests hydration and rendering.
   *
   * @legacy-covers ::getHydratedTree
   * @legacy-covers ::toRenderable
   */
  #[DataProvider('provider')]
  public function testHydrationAndRendering(string $host_entity_type_id, array $host_entity_values, array $value, array $expected_value, array $expected_renderable, string $expected_html, array $expected_cache_tags, bool $isPreview): void {
    // Content templates require nodes to exist, the full view mode, and >=1
    // bundle.
    if ($host_entity_type_id === ContentTemplate::ENTITY_TYPE_ID) {
      $this->enableModules(['node', 'field']);
      $this->installConfig(['node']);
      NodeType::create(['type' => 'article', 'name' => 'Article'])->save();
    }

    // Some test cases may contain StaticPropSources referencing Users.
    $this->setUpCurrentUser(permissions: ['access user profiles']);

    // Create a User to be referenced by the test cases. Set the ID explicitly
    // so that it is reliable regardless of database backend.
    $referenceable_user = User::create(['uid' => 1103448])
      ->setUsername('Clurichaun')
      ->activate();
    $referenceable_user->save();
    \assert($referenceable_user->id() == 1103448);

    // Use a fixed manifest so assertions do not depend on the current build.
    $this->setViteAssetManifests($this->container);

    // Simulate the expected host entity containing this component tree exists,
    // without actually creating (and saving) the host entity.
    $host_entity = match ($host_entity_type_id) {
      Page::ENTITY_TYPE_ID => Page::create($host_entity_values)->enforceIsNew(FALSE),
      PageRegion::ENTITY_TYPE_ID => PageRegion::create($host_entity_values),
      Pattern::ENTITY_TYPE_ID => Pattern::create($host_entity_values),
      ContentTemplate::ENTITY_TYPE_ID => ContentTemplate::create($host_entity_values),
      default => throw new \LogicException("Unhandled host entity type ID $host_entity_type_id in " . __METHOD__),
    };
    $value = self::populateActiveComponentVersionPlaceholders($value);
    $host_entity->setComponentTree($value);

    $typed_data_manager = $this->container->get(TypedDataManagerInterface::class);
    $list_definition = $typed_data_manager->createListDataDefinition('field_item:component_tree');
    \assert(\method_exists($list_definition, 'setCardinality'));
    $list_definition->setCardinality(FieldStorageDefinitionInterface::CARDINALITY_UNLIMITED);
    $item_list = $typed_data_manager->createInstance('list', [
      'name' => NULL,
      // Every component tree is stored in some entity.
      'parent' => $host_entity->getTypedData(),
      'data_definition' => $list_definition,
    ]);
    \assert($item_list instanceof ComponentTreeItemList);
    $item_list->setValue($value);

    // Every test case must be valid on its own.
    $violations = $item_list->validate();
    $this->assertSame([], self::violationsToArray($violations));

    // The test case (a component tree) must also result in a valid entity that
    // stores it.
    if ($host_entity instanceof ContentEntityInterface) {
      $this->installEntitySchema($host_entity_type_id);
    }
    self::assertEntityIsValid($host_entity);

    // Assert that the corresponding hydrated component tree is valid, in all
    // representations:
    // 1. raw (`::getValue()`)
    // 2. Drupal renderable (`::toRenderable()`)
    // 3. the resulting HTML markup.
    $hydrated_value = \Closure::bind(function () {
      return $this->getHydratedTree();
    }, $item_list, $item_list)();
    self::assertEquals($expected_value, $hydrated_value->getTree());
    $page = Page::create([
      'title' => 'A page',
    ]);
    $renderable = $item_list->toRenderable($page, $isPreview);
    $vfs_site_base_url = base_path() . $this->siteDirectory;
    \array_walk_recursive($renderable, function (mixed &$value) use ($vfs_site_base_url) {
      if (\is_string($value)) {
        $value = \str_replace($vfs_site_base_url, '::SITE_DIR_BASE_URL::', $value);
      }
    });
    $this->assertEquals($expected_renderable, $renderable);

    $html = (string) $this->container->get(RendererInterface::class)->renderInIsolation($renderable);
    // Strip trailing whitespace to make heredocs easier to write.
    $html = preg_replace('/ +$/m', '', $html);
    $this->assertIsString($html);
    // Make it easier to write expectations containing root-relative URLs
    // pointing to Canvas-owned assets.
    $canvas_dir_root_relative_url = base_path() . $this->getModulePath('canvas');
    $html = str_replace($canvas_dir_root_relative_url, '::CANVAS_DIR_BASE_URL::', $html);
    // Make it easier to write expectations containing root-relative URLs
    // pointing somewhere into the site-specific directory.
    $html = str_replace($vfs_site_base_url, '::SITE_DIR_BASE_URL::', $html);
    // Strip trailing whitespace to make heredocs easier to write.
    $html = preg_replace('/^\s+/m', '', $html);
    $expected_html = preg_replace('/^\s+/m', '', $expected_html);
    $this->assertIsString($expected_html);
    $this->assertSame($expected_html, $html);
    $this->assertSame($expected_cache_tags, array_values(CacheableMetadata::createFromRenderArray($renderable)->getCacheTags()));
  }

  public static function modifyExpectationFromLiveToPreview(array $expectation, bool $is_preview): array {
    \array_walk_recursive($expectation['expected_renderable'], function (mixed &$value, mixed $key) use ($is_preview) {
      if ($key === '#is_preview' || $key === 'canvas_is_preview') {
        $value = $is_preview;
      }
      if (\is_string($value) && str_starts_with($value, 'canvas/')) {
        $value .= '.draft';
      }
    });
    if ($is_preview) {
      // Previews mark code component islands for the client renderer, in the
      // renderable and, as the last attribute of the element, in the markup.
      // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent::renderComponent()
      // @see \Drupal\canvas\Element\AstroIsland::preRenderIsland()
      $expectation['expected_renderable'] = self::markIslandsAsPreview($expectation['expected_renderable']);
      $expectation['expected_html'] = preg_replace(
        '/<canvas-island([^>]*)>/',
        '<canvas-island$1 data-canvas-preview="true">',
        $expectation['expected_html'],
      );
    }

    // Add slot placeholders to the expected renderable array.
    $expectation['expected_renderable'] = self::addSlotPlaceholders($expectation['expected_renderable']);
    // Update expected HTML to only show empty slot placeholder.
    $expectation['expected_html'] = preg_replace('#(<div class="canvas--slot-empty-placeholder">.*?</div>)(.*?)(?=<!--)#', '<div class="canvas--slot-empty-placeholder"></div>', $expectation['expected_html']);

    return $expectation;
  }

  private static function markIslandsAsPreview(array $renderable): array {
    if (($renderable['#type'] ?? NULL) === 'astro_island') {
      $renderable['#attributes'] = ['data-canvas-preview' => 'true'];
    }
    foreach ($renderable as $key => $value) {
      if (\is_array($value)) {
        $renderable[$key] = self::markIslandsAsPreview($value);
      }
    }
    return $renderable;
  }

  public static function overwriteRenderableExpectations(array $expectation, array $overwrites): array {
    foreach ($overwrites as ['parents' => $parents, 'value' => $value]) {
      NestedArray::setValue($expectation['expected_renderable'], $parents, $value);
    }
    return $expectation;
  }

  public static function addSlotPlaceholders(mixed $expected_renderable): array {
    $expectation = [];

    foreach ($expected_renderable as $key => $value) {
      if (\is_array($value)) {
        $value = self::addSlotPlaceholders($value);
      }

      if ($key === '#slots') {
        if (\is_array($value)) {
          foreach ($value as $slot_key => $slot_value) {
            if (isset($slot_value["#plain_text"]) || isset($slot_value["#markup"])) {
              $expectation[$key][$slot_key] = [
                '#markup' => Markup::create('<div class="canvas--slot-empty-placeholder"></div>'),
              ];
            }
            else {
              $expectation[$key][$slot_key] = $slot_value;
            }
          }
        }
      }
      else {
        $expectation[$key] = $value;
      }
    }
    return $expectation;
  }

  public static function removePrefixSuffixKeysRecursive(mixed $expected_renderable): array {
    $expectation = [];

    foreach ($expected_renderable as $key => $value) {
      if ($key === '#prefix' || $key === '#suffix') {
        continue;
      }

      if (\is_array($value)) {
        $value = self::removePrefixSuffixKeysRecursive($value);
      }
      $expectation[$key] = $value;
    }

    return $expectation;
  }

  public static function removePrefixSuffix(array $expectation): array {
    // Remove the prefix and suffix from the expected renderable array.
    $expectation['expected_renderable'] = self::removePrefixSuffixKeysRecursive($expectation['expected_renderable']);
    // Remove all html comments & empty slot placeholders from expected html.
    $expectation['expected_html'] = preg_replace(['/<!--(.*?)-->/', '#<div class="canvas--slot-empty-placeholder"></div>#'], '', $expectation['expected_html']);
    // Remove extra tabbing so expectation matches actual output.
    $expectation['expected_html'] = preg_replace('/[ \t]+\n/', "\n", $expectation['expected_html']);

    return $expectation;
  }

  /**
   * Generates the same test cases for multiple host entity types.
   *
   * @return \Generator
   */
  public static function provider(): \Generator {
    foreach (self::hostEntityProvider() as $host_entity_type_label => [$entity_type_id, $entity_values, $expected_host_entity_cache_tag]) {
      foreach (iterator_to_array(self::hostEntityAgnosticProvider($expected_host_entity_cache_tag)) as $component_tree_label => $expectations) {
        $label = "$host_entity_type_label | $component_tree_label";
        yield $label => [$entity_type_id, $entity_values, ...$expectations];
      }
    }
  }

  /**
   * Passes only the arguments testGetTranslatableInputKeysSourceAgnosticEdgeCases() accepts.
   *
   * @return array<string, array{0: string, 1: array<string, mixed>}>
   */
  public static function providerGetTranslatableInputKeysSourceAgnosticEdgeCases(): array {
    return \array_map(static fn (array $case): array => \array_slice($case, 0, 2), self::hostEntityProvider());
  }

  /**
   * @return array<string, array{0: string, 1: array<string, mixed>, 2: string}>
   */
  public static function hostEntityProvider(): array {
    return [
      'content entity type: Page' => [
        Page::ENTITY_TYPE_ID,
        ['id' => 42, 'title' => 'My pretty page'],
        'canvas_page:42',
      ],
      'config entity type: PageRegion' => [
        PageRegion::ENTITY_TYPE_ID,
        ['theme' => 'stark', 'region' => 'sidebar_first'],
        'config:canvas.page_region.stark.sidebar_first',
      ],
      'config entity type: Pattern' => [
        Pattern::ENTITY_TYPE_ID,
        ['id' => 'my_pretty_pattern', 'label' => 'My pretty pattern'],
        'config:canvas.pattern.my_pretty_pattern',
      ],
      'config entity type: ContentTemplate' => [
        ContentTemplate::ENTITY_TYPE_ID,
        [
          'content_entity_type_id' => 'node',
          'content_entity_type_bundle' => 'article',
          'content_entity_type_view_mode' => 'full',
        ],
        'config:canvas.content_template.node.article.full',
      ],
    ];
  }

  public static function hostEntityAgnosticProvider(string $expected_host_entity_cache_tag): \Generator {
    $generate_static_prop_source = function (string $label): string {
      return "Hello, $label!";
    };
    $empty_component_tree = [
      'value' => [],
      'expected_value' => [
        ComponentTreeItemList::ROOT_UUID => [],
      ],
      'expected_renderable' => [
        '#cache' => [
          'contexts' => [],
          'tags' => [$expected_host_entity_cache_tag],
          'max-age' => Cache::PERMANENT,
        ],
      ],
      'expected_html' => '',
      'expected_cache_tags' => [$expected_host_entity_cache_tag],
    ];
    yield 'empty component tree' => [...$empty_component_tree, 'isPreview' => FALSE];
    yield 'empty component tree in preview' => [...$empty_component_tree, 'isPreview' => TRUE];

    $component_tree_with_single_component_with_unpopulated_slots = [
      'value' => [
        [
          'uuid' => '41595148-e5c1-4873-b373-be3ae6e21340',
          'component_id' => 'sdc.canvas_test_sdc.props-slots',
          'component_version' => '::ACTIVE_VERSION_IN_SUT::',
          'inputs' => [
            'heading' => $generate_static_prop_source('world'),
          ],
        ],
      ],
      'expected_value' => [
        ComponentTreeItemList::ROOT_UUID => [
          '41595148-e5c1-4873-b373-be3ae6e21340' => [
            'component' => 'sdc.canvas_test_sdc.props-slots',
            'props' => ['heading' => new EvaluationResult('Hello, world!')],
            'slots' => [
              // TRICKY: this is different from the *stored* representation of a
              // component tree (where empty slots must be omitted). Since this
              // is the *hydrated* representation of
              // component tree, each slot merits being explicitly present, and
              // list its default value.
              // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\SingleDirectoryComponent::hydrateComponent()
              // @see \Drupal\canvas\Plugin\Validation\Constraint\ComponentTreeStructureConstraintValidator
              // @see \Drupal\Tests\canvas\Kernel\DataType\ComponentTreeStructureTest
              'the_body' => '<p>Example value for <strong>the_body</strong> slot in <strong>prop-slots</strong> component.</p>',
              'the_footer' => 'Example value for <strong>the_footer</strong>.',
              'the_colophon' => '',
            ],
          ],
        ],
      ],
      'expected_renderable' => [
        ComponentTreeItemList::ROOT_UUID => [
          '41595148-e5c1-4873-b373-be3ae6e21340' => [
            '#type' => RenderSafeComponentContainer::PLUGIN_ID,
            '#component_uuid' => '41595148-e5c1-4873-b373-be3ae6e21340',
            '#component_context' => 'Page A page (-)',
            '#is_preview' => FALSE,
            '#component' => [
              '#type' => 'component',
              '#cache' => [
                'tags' => ['config:canvas.component.sdc.canvas_test_sdc.props-slots'],
                'contexts' => [],
                'max-age' => Cache::PERMANENT,
              ],
              '#component' => 'canvas_test_sdc:props-slots',
              '#props' => [
                'heading' => 'Hello, world!',
                'canvas_uuid' => '41595148-e5c1-4873-b373-be3ae6e21340',
                'canvas_slot_ids' => ['the_body', 'the_footer', 'the_colophon'],
                'canvas_is_preview' => FALSE,
              ],
              '#slots' => [
                'the_body' => [
                  // This string is the first example value for this slot.
                  '#markup' => '<p>Example value for <strong>the_body</strong> slot in <strong>prop-slots</strong> component.</p>',
                ],
                'the_footer' => [
                  // This string is the first example value for this slot.
                  '#plain_text' => 'Example value for <strong>the_footer</strong>.',
                ],
                'the_colophon' => [
                  // This slot has no example value defined.
                  '#plain_text' => '',
                ],
              ],
              '#prefix' => Markup::create('<!-- canvas-start-41595148-e5c1-4873-b373-be3ae6e21340 -->'),
              '#suffix' => Markup::create('<!-- canvas-end-41595148-e5c1-4873-b373-be3ae6e21340 -->'),
              '#attached' => [
                'library' => [
                  'core/components.canvas_test_sdc--props-slots',
                ],
              ],
            ],
          ],
        ],
        '#cache' => [
          'contexts' => [],
          'tags' => [$expected_host_entity_cache_tag],
          'max-age' => Cache::PERMANENT,
        ],
      ],
      'expected_html' => <<<HTML
<!-- canvas-start-41595148-e5c1-4873-b373-be3ae6e21340 --><div  data-component-id="canvas_test_sdc:props-slots" style="font-family: Helvetica, Arial, sans-serif; width: 100%; height: 100vh; background-color: #f5f5f5; display: flex; justify-content: center; align-items: center; flex-direction: column; text-align: center; padding: 20px; box-sizing: border-box;">
  <h1 style="font-size: 3em; margin: 0.5em 0; color: #333;"><!-- canvas-prop-start-41595148-e5c1-4873-b373-be3ae6e21340/heading -->Hello, world!<!-- canvas-prop-end-41595148-e5c1-4873-b373-be3ae6e21340/heading --></h1>
  <div class="component--props-slots--body">
        <!-- canvas-slot-start-41595148-e5c1-4873-b373-be3ae6e21340/the_body --><div class="canvas--slot-empty-placeholder"></div><p>Example value for <strong>the_body</strong> slot in <strong>prop-slots</strong> component.</p><!-- canvas-slot-end-41595148-e5c1-4873-b373-be3ae6e21340/the_body -->
    </div>
  <div class="component--props-slots--footer">
        <!-- canvas-slot-start-41595148-e5c1-4873-b373-be3ae6e21340/the_footer --><div class="canvas--slot-empty-placeholder"></div>Example value for &lt;strong&gt;the_footer&lt;/strong&gt;.<!-- canvas-slot-end-41595148-e5c1-4873-b373-be3ae6e21340/the_footer -->
    </div>
  <div class="component--props-slots--colophon">
        <!-- canvas-slot-start-41595148-e5c1-4873-b373-be3ae6e21340/the_colophon --><div class="canvas--slot-empty-placeholder"></div><!-- canvas-slot-end-41595148-e5c1-4873-b373-be3ae6e21340/the_colophon -->
    </div>
</div>
<!-- canvas-end-41595148-e5c1-4873-b373-be3ae6e21340 -->
HTML,
      'expected_cache_tags' => [
        $expected_host_entity_cache_tag,
        'config:canvas.component.sdc.canvas_test_sdc.props-slots',
      ],
    ];

    yield 'component tree with a single component that has unpopulated slots with default values' => [...self::removePrefixSuffix($component_tree_with_single_component_with_unpopulated_slots), 'isPreview' => FALSE];
    yield 'component tree with a single component that has unpopulated slots with default values in preview' => [...self::modifyExpectationFromLiveToPreview($component_tree_with_single_component_with_unpopulated_slots, TRUE), 'isPreview' => TRUE];

    $component_tree_with_single_block_component = [
      'value' => [
        [
          'uuid' => '41595148-e5c1-4873-b373-be3ae6e21340',
          'component_id' => 'block.system_branding_block',
          'component_version'  => '::ACTIVE_VERSION_IN_SUT::',
          'inputs' => [
            'label' => '',
            'label_display' => '0',
            'use_site_logo' => TRUE,
            'use_site_name' => TRUE,
            'use_site_slogan' => TRUE,
          ],
        ],
      ],
      'expected_value' => [
        ComponentTreeItemList::ROOT_UUID => [
          '41595148-e5c1-4873-b373-be3ae6e21340' => [
            'component' => 'block.system_branding_block',
            'settings' => [
              'label' => '',
              'label_display' => '0',
              'use_site_logo' => TRUE,
              'use_site_name' => TRUE,
              'use_site_slogan' => TRUE,
            ],
          ],
        ],
      ],
      'expected_renderable' => [
        ComponentTreeItemList::ROOT_UUID => [
          '41595148-e5c1-4873-b373-be3ae6e21340' => [
            '#type' => RenderSafeComponentContainer::PLUGIN_ID,
            '#component_uuid' => '41595148-e5c1-4873-b373-be3ae6e21340',
            '#component_context' => 'Page A page (-)',
            '#is_preview' => FALSE,
            '#component' => [
              '#access' => new AccessResultAllowed(),
              '#theme' => 'block',
              '#configuration' => [
                'id' => 'system_branding_block',
                'label' => '',
                'label_display' => '0',
                'provider' => 'system',
                'use_site_logo' => TRUE,
                'use_site_name' => TRUE,
                'use_site_slogan' => TRUE,
                'local_source_id' => 'system_branding_block',
                'default_settings' => [
                  'id' => 'system_branding_block',
                  'label' => 'Site branding',
                  'label_display' => '0',
                  'provider' => 'system',
                  'use_site_logo' => TRUE,
                  'use_site_name' => TRUE,
                  'use_site_slogan' => TRUE,
                ],
              ],
              '#plugin_id' => 'system_branding_block',
              '#base_plugin_id' => 'system_branding_block',
              '#derivative_plugin_id' => NULL,
              '#id' => '41595148-e5c1-4873-b373-be3ae6e21340',
              'content' => [
                'site_logo' => [
                  '#theme' => "image",
                  '#uri' => '/core/themes/stark/logo.svg',
                  '#alt' => new TranslatableMarkup('Home'),
                  '#access' => TRUE,
                ],
                'site_name' => [
                  '#markup' => 'Canvas Test Site',
                  '#access' => TRUE,
                ],
                'site_slogan' => [
                  '#markup' => 'Drupal Canvas Test Site',
                  '#access' => TRUE,
                ],
              ],
              '#cache' => [
                'tags' => [
                  'config:system.site',
                  'config:canvas.component.block.system_branding_block',
                ],
                'contexts' => [],
                'max-age' => Cache::PERMANENT,
              ],
              '#prefix' => '',
              '#suffix' => '',
            ],
          ],
        ],
        '#cache' => [
          'contexts' => [],
          'tags' => [$expected_host_entity_cache_tag],
          'max-age' => Cache::PERMANENT,
        ],
      ],
      'expected_html' => <<<HTML
<!-- canvas-start-41595148-e5c1-4873-b373-be3ae6e21340 --><div id="block-41595148-e5c1-4873-b373-be3ae6e21340">
<a href="/" rel="home">
<img src="/core/themes/stark/logo.svg" alt="Home" fetchpriority="high" />
</a>
          <a href="/" rel="home">Canvas Test Site</a>
    Drupal Canvas Test Site
</div>
<!-- canvas-end-41595148-e5c1-4873-b373-be3ae6e21340 -->
HTML,
      'expected_cache_tags' => [
        $expected_host_entity_cache_tag,
        'config:system.site',
        'config:canvas.component.block.system_branding_block',
      ],
    ];
    yield 'component tree with a single block component' => [...self::removePrefixSuffix($component_tree_with_single_block_component), 'isPreview' => FALSE];
    yield 'component tree with a single block component in preview' => [...self::modifyExpectationFromLiveToPreview($component_tree_with_single_block_component, TRUE), 'isPreview' => TRUE];

    $simplest_component_tree_without_nesting = [
      'value' => [
        [
          'uuid' => '41595148-e5c1-4873-b373-be3ae6e21340',
          'component_id' => 'sdc.canvas_test_sdc.props-no-slots',
          'component_version' => '::ACTIVE_VERSION_IN_SUT::',
          'inputs' => [
            'heading' => $generate_static_prop_source('world'),
          ],
        ],
        [
          'uuid' => 'fcf67861-87da-45e5-916b-31f5b74be747',
          'component_id' => 'sdc.canvas_test_sdc.props-no-slots',
          'component_version' => '::ACTIVE_VERSION_IN_SUT::',
          'inputs' => [
            'heading' => $generate_static_prop_source('another world'),
          ],
        ],
      ],
      'expected_value' => [
        ComponentTreeItemList::ROOT_UUID => [
          '41595148-e5c1-4873-b373-be3ae6e21340' => [
            'component' => 'sdc.canvas_test_sdc.props-no-slots',
            'props' => ['heading' => new EvaluationResult('Hello, world!')],
          ],
          'fcf67861-87da-45e5-916b-31f5b74be747' => [
            'component' => 'sdc.canvas_test_sdc.props-no-slots',
            'props' => ['heading' => new EvaluationResult('Hello, another world!')],
          ],
        ],
      ],
      'expected_renderable' => [
        ComponentTreeItemList::ROOT_UUID => [
          '41595148-e5c1-4873-b373-be3ae6e21340' => [
            '#type' => RenderSafeComponentContainer::PLUGIN_ID,
            '#component_uuid' => '41595148-e5c1-4873-b373-be3ae6e21340',
            '#component_context' => 'Page A page (-)',
            '#is_preview' => FALSE,
            '#component' => [
              '#type' => 'component',
              '#cache' => [
                'tags' => ['config:canvas.component.sdc.canvas_test_sdc.props-no-slots'],
                'contexts' => [],
                'max-age' => Cache::PERMANENT,
              ],
              '#component' => 'canvas_test_sdc:props-no-slots',
              '#props' => [
                'heading' => 'Hello, world!',
                'canvas_uuid' => '41595148-e5c1-4873-b373-be3ae6e21340',
                'canvas_slot_ids' => [],
                'canvas_is_preview' => FALSE,
              ],
              '#prefix' => Markup::create('<!-- canvas-start-41595148-e5c1-4873-b373-be3ae6e21340 -->'),
              '#suffix' => Markup::create('<!-- canvas-end-41595148-e5c1-4873-b373-be3ae6e21340 -->'),
              '#attached' => [
                'library' => [
                  'core/components.canvas_test_sdc--props-no-slots',
                ],
              ],
            ],
          ],
          'fcf67861-87da-45e5-916b-31f5b74be747' => [
            '#type' => RenderSafeComponentContainer::PLUGIN_ID,
            '#component_uuid' => 'fcf67861-87da-45e5-916b-31f5b74be747',
            '#component_context' => 'Page A page (-)',
            '#is_preview' => FALSE,
            '#component' => [
              '#type' => 'component',
              '#cache' => [
                'tags' => ['config:canvas.component.sdc.canvas_test_sdc.props-no-slots'],
                'contexts' => [],
                'max-age' => Cache::PERMANENT,
              ],
              '#component' => 'canvas_test_sdc:props-no-slots',
              '#props' => [
                'heading' => 'Hello, another world!',
                'canvas_uuid' => 'fcf67861-87da-45e5-916b-31f5b74be747',
                'canvas_slot_ids' => [],
                'canvas_is_preview' => FALSE,
              ],
              '#prefix' => Markup::create('<!-- canvas-start-fcf67861-87da-45e5-916b-31f5b74be747 -->'),
              '#suffix' => Markup::create('<!-- canvas-end-fcf67861-87da-45e5-916b-31f5b74be747 -->'),
              '#attached' => [
                'library' => [
                  'core/components.canvas_test_sdc--props-no-slots',
                ],
              ],
            ],
          ],
        ],
        '#cache' => [
          'contexts' => [],
          'tags' => [$expected_host_entity_cache_tag],
          'max-age' => Cache::PERMANENT,
        ],
      ],
      'expected_html' => <<<HTML
<!-- canvas-start-41595148-e5c1-4873-b373-be3ae6e21340 --><div  data-component-id="canvas_test_sdc:props-no-slots" style="font-family: Helvetica, Arial, sans-serif; width: 100%; height: 100vh; background-color: #f5f5f5; display: flex; justify-content: center; align-items: center; flex-direction: column; text-align: center; padding: 20px; box-sizing: border-box;">
  <h1 style="font-size: 3em; margin: 0.5em 0; color: #333;"><!-- canvas-prop-start-41595148-e5c1-4873-b373-be3ae6e21340/heading -->Hello, world!<!-- canvas-prop-end-41595148-e5c1-4873-b373-be3ae6e21340/heading --></h1>
</div>
<!-- canvas-end-41595148-e5c1-4873-b373-be3ae6e21340 --><!-- canvas-start-fcf67861-87da-45e5-916b-31f5b74be747 --><div  data-component-id="canvas_test_sdc:props-no-slots" style="font-family: Helvetica, Arial, sans-serif; width: 100%; height: 100vh; background-color: #f5f5f5; display: flex; justify-content: center; align-items: center; flex-direction: column; text-align: center; padding: 20px; box-sizing: border-box;">
  <h1 style="font-size: 3em; margin: 0.5em 0; color: #333;"><!-- canvas-prop-start-fcf67861-87da-45e5-916b-31f5b74be747/heading -->Hello, another world!<!-- canvas-prop-end-fcf67861-87da-45e5-916b-31f5b74be747/heading --></h1>
</div>
<!-- canvas-end-fcf67861-87da-45e5-916b-31f5b74be747 -->
HTML,
      'expected_cache_tags' => [
        $expected_host_entity_cache_tag,
        'config:canvas.component.sdc.canvas_test_sdc.props-no-slots',
      ],
    ];
    yield 'simplest component tree without nesting' => [...self::removePrefixSuffix($simplest_component_tree_without_nesting), 'isPreview' => FALSE];
    yield 'simplest component tree without nesting in preview' => [...self::modifyExpectationFromLiveToPreview($simplest_component_tree_without_nesting, TRUE), 'isPreview' => TRUE];

    $simplest_component_tree_with_nesting = [
      'value' => [
        [
          'uuid' => '41595148-e5c1-4873-b373-be3ae6e21340',
          'component_id' => 'sdc.canvas_test_sdc.props-slots',
          'component_version' => '::ACTIVE_VERSION_IN_SUT::',
          'inputs' => [
            'heading' => $generate_static_prop_source('world'),
          ],
        ],
        [
          'uuid' => '3b305d86-86a7-4684-8664-7ef1fc2be070',
          'component_id' => 'sdc.canvas_test_sdc.props-no-slots',
          'component_version' => '::ACTIVE_VERSION_IN_SUT::',
          'parent_uuid' => '41595148-e5c1-4873-b373-be3ae6e21340',
          'slot' => 'the_body',
          'inputs' => [
            'heading' => $generate_static_prop_source('from a slot'),
          ],
        ],
      ],
      'expected_value' => [
        ComponentTreeItemList::ROOT_UUID => [
          '41595148-e5c1-4873-b373-be3ae6e21340' => [
            'component' => 'sdc.canvas_test_sdc.props-slots',
            'props' => ['heading' => new EvaluationResult('Hello, world!')],
            'slots' => [
              'the_body' => [
                '3b305d86-86a7-4684-8664-7ef1fc2be070' => [
                  'component' => 'sdc.canvas_test_sdc.props-no-slots',
                  'props' => ['heading' => new EvaluationResult('Hello, from a slot!')],
                ],
              ],
              'the_footer' => 'Example value for <strong>the_footer</strong>.',
              'the_colophon' => '',
            ],
          ],
        ],
      ],
      'expected_renderable' => [
        ComponentTreeItemList::ROOT_UUID => [
          '41595148-e5c1-4873-b373-be3ae6e21340' => [
            '#type' => RenderSafeComponentContainer::PLUGIN_ID,
            '#component_uuid' => '41595148-e5c1-4873-b373-be3ae6e21340',
            '#component_context' => 'Page A page (-)',
            '#is_preview' => FALSE,
            '#component' => [
              '#type' => 'component',
              '#cache' => [
                'tags' => ['config:canvas.component.sdc.canvas_test_sdc.props-slots'],
                'contexts' => [],
                'max-age' => Cache::PERMANENT,
              ],
              '#component' => 'canvas_test_sdc:props-slots',
              '#props' => [
                'heading' => 'Hello, world!',
                'canvas_uuid' => '41595148-e5c1-4873-b373-be3ae6e21340',
                'canvas_slot_ids' => ['the_body', 'the_footer', 'the_colophon'],
                'canvas_is_preview' => FALSE,
              ],
              '#slots' => [
                'the_body' => [
                  '3b305d86-86a7-4684-8664-7ef1fc2be070' => [
                    '#type' => RenderSafeComponentContainer::PLUGIN_ID,
                    '#component_uuid' => '3b305d86-86a7-4684-8664-7ef1fc2be070',
                    '#component_context' => 'Page A page (-)',
                    '#is_preview' => FALSE,
                    '#component' => [
                      '#type' => 'component',
                      '#cache' => [
                        'tags' => ['config:canvas.component.sdc.canvas_test_sdc.props-no-slots'],
                        'contexts' => [],
                        'max-age' => Cache::PERMANENT,
                      ],
                      '#component' => 'canvas_test_sdc:props-no-slots',
                      '#props' => [
                        'heading' => 'Hello, from a slot!',
                        'canvas_uuid' => '3b305d86-86a7-4684-8664-7ef1fc2be070',
                        'canvas_slot_ids' => [],
                        'canvas_is_preview' => FALSE,
                      ],
                      '#prefix' => Markup::create('<!-- canvas-start-3b305d86-86a7-4684-8664-7ef1fc2be070 -->'),
                      '#suffix' => Markup::create('<!-- canvas-end-3b305d86-86a7-4684-8664-7ef1fc2be070 -->'),
                      '#attached' => [
                        'library' => [
                          'core/components.canvas_test_sdc--props-no-slots',
                        ],
                      ],
                    ],
                  ],
                ],
                'the_footer' => [
                  '#plain_text' => 'Example value for <strong>the_footer</strong>.',
                ],
                'the_colophon' => ['#plain_text' => ''],
              ],
              '#prefix' => Markup::create('<!-- canvas-start-41595148-e5c1-4873-b373-be3ae6e21340 -->'),
              '#suffix' => Markup::create('<!-- canvas-end-41595148-e5c1-4873-b373-be3ae6e21340 -->'),
              '#attached' => [
                'library' => [
                  'core/components.canvas_test_sdc--props-slots',
                ],
              ],
            ],
          ],
        ],
        '#cache' => [
          'contexts' => [],
          'tags' => [$expected_host_entity_cache_tag],
          'max-age' => Cache::PERMANENT,
        ],
      ],
      'expected_html' => <<<HTML
<!-- canvas-start-41595148-e5c1-4873-b373-be3ae6e21340 --><div  data-component-id="canvas_test_sdc:props-slots" style="font-family: Helvetica, Arial, sans-serif; width: 100%; height: 100vh; background-color: #f5f5f5; display: flex; justify-content: center; align-items: center; flex-direction: column; text-align: center; padding: 20px; box-sizing: border-box;">
  <h1 style="font-size: 3em; margin: 0.5em 0; color: #333;"><!-- canvas-prop-start-41595148-e5c1-4873-b373-be3ae6e21340/heading -->Hello, world!<!-- canvas-prop-end-41595148-e5c1-4873-b373-be3ae6e21340/heading --></h1>
  <div class="component--props-slots--body">
        <!-- canvas-slot-start-41595148-e5c1-4873-b373-be3ae6e21340/the_body --><!-- canvas-start-3b305d86-86a7-4684-8664-7ef1fc2be070 --><div  data-component-id="canvas_test_sdc:props-no-slots" style="font-family: Helvetica, Arial, sans-serif; width: 100%; height: 100vh; background-color: #f5f5f5; display: flex; justify-content: center; align-items: center; flex-direction: column; text-align: center; padding: 20px; box-sizing: border-box;">
  <h1 style="font-size: 3em; margin: 0.5em 0; color: #333;"><!-- canvas-prop-start-3b305d86-86a7-4684-8664-7ef1fc2be070/heading -->Hello, from a slot!<!-- canvas-prop-end-3b305d86-86a7-4684-8664-7ef1fc2be070/heading --></h1>
</div>
<!-- canvas-end-3b305d86-86a7-4684-8664-7ef1fc2be070 --><!-- canvas-slot-end-41595148-e5c1-4873-b373-be3ae6e21340/the_body -->
    </div>
  <div class="component--props-slots--footer">
        <!-- canvas-slot-start-41595148-e5c1-4873-b373-be3ae6e21340/the_footer --><div class="canvas--slot-empty-placeholder"></div>Example value for &lt;strong&gt;the_footer&lt;/strong&gt;.<!-- canvas-slot-end-41595148-e5c1-4873-b373-be3ae6e21340/the_footer -->
    </div>
  <div class="component--props-slots--colophon">
        <!-- canvas-slot-start-41595148-e5c1-4873-b373-be3ae6e21340/the_colophon --><div class="canvas--slot-empty-placeholder"></div><!-- canvas-slot-end-41595148-e5c1-4873-b373-be3ae6e21340/the_colophon -->
    </div>
</div>
<!-- canvas-end-41595148-e5c1-4873-b373-be3ae6e21340 -->
HTML,
      'expected_cache_tags' => [
        $expected_host_entity_cache_tag,
        'config:canvas.component.sdc.canvas_test_sdc.props-slots',
        'config:canvas.component.sdc.canvas_test_sdc.props-no-slots',
      ],
    ];
    yield 'simplest component tree with nesting' => [...self::removePrefixSuffix($simplest_component_tree_with_nesting), 'isPreview' => FALSE];
    yield 'simplest component tree with nesting in preview' => [...self::modifyExpectationFromLiveToPreview($simplest_component_tree_with_nesting, TRUE), 'isPreview' => TRUE];

    $path = self::getCiModulePath();
    $default_import_map = self::expectedViteImportMap($path);
    $component_tree_with_complex_nesting = [
      'value' => [
        // Note how these are NOT sequentially ordered.
        [
          'uuid' => 'dfd2e899-6d88-46f8-b6aa-98929d1586dd',
          'component_id' => 'sdc.canvas_test_sdc.props-slots',
          'component_version' => '::ACTIVE_VERSION_IN_SUT::',
          'parent_uuid' => '41595148-e5c1-4873-b373-be3ae6e21340',
          'slot' => 'the_body',
          'inputs' => ['heading' => $generate_static_prop_source('from slot level 1')],
        ],
        [
          'uuid' => '81c63cac-187d-4f05-8acc-1c38fb2489d3',
          'component_id' => 'sdc.canvas_test_sdc.props-no-slots',
          'component_version' => '::ACTIVE_VERSION_IN_SUT::',
          'parent_uuid' => 'e0b92f23-c177-4196-8fa4-3e837f99a357',
          'slot' => 'the_body',
          'inputs' => ['heading' => $generate_static_prop_source('from slot level 3')],
        ],
        [
          'uuid' => '68167e4a-9245-41be-b564-f1e1dcad1dec',
          'component_id' => 'block.system_branding_block',
          'component_version' => '::ACTIVE_VERSION_IN_SUT::',
          'parent_uuid' => 'e0b92f23-c177-4196-8fa4-3e837f99a357',
          'slot' => 'the_body',
          'inputs' => [
            'label' => '',
            'label_display' => '0',
            'use_site_logo' => TRUE,
            'use_site_name' => TRUE,
            'use_site_slogan' => TRUE,
          ],
        ],
        [
          'uuid' => '2f57ba57-f32a-4a7b-9896-9d1104b446f1',
          'component_id' => 'js.my-cta',
          'component_version' => '::ACTIVE_VERSION_IN_SUT::',
          'parent_uuid' => 'e0b92f23-c177-4196-8fa4-3e837f99a357',
          'slot' => 'the_body',
          'inputs' => [
            'text' => $generate_static_prop_source('from a "code component"'),
            'href' => 'https://example.com',
          ],
        ],
        [
          'uuid' => 'b4bc6c8f-66f7-458a-99a9-41c29b2801e7',
          'component_id' => 'js.my-cta-with-auto-save',
          'component_version' => '::ACTIVE_VERSION_IN_SUT::',
          'parent_uuid' => 'e0b92f23-c177-4196-8fa4-3e837f99a357',
          'slot' => 'the_body',
          'inputs' => [
            'text' => $generate_static_prop_source('from a "auto-save code component"'),
            'href' => 'https://example.com',
          ],
        ],
        [
          'uuid' => '9f09ecd8-ec65-408c-b5c8-ef036e6aeb97',
          'component_id' => 'sdc.canvas_test_entity_reference_shape_alter.props-no-slots',
          'component_version' => '::ACTIVE_VERSION_IN_SUT::',
          'parent_uuid' => 'e0b92f23-c177-4196-8fa4-3e837f99a357',
          'slot' => 'the_body',
          'inputs' => [
            'heading' => [
              // @see ::testHydrationAndRendering()
              'target_id' => 1103448,
            ],
          ],
        ],
        [
          'uuid' => 'e0b92f23-c177-4196-8fa4-3e837f99a357',
          'component_id' => 'sdc.canvas_test_sdc.props-slots',
          'component_version' => '::ACTIVE_VERSION_IN_SUT::',
          'parent_uuid' => 'dfd2e899-6d88-46f8-b6aa-98929d1586dd',
          'slot' => 'the_body',
          'inputs' => ['heading' => $generate_static_prop_source('from slot level 2')],
        ],
        [
          'uuid' => '41595148-e5c1-4873-b373-be3ae6e21340',
          'component_id' => 'sdc.canvas_test_sdc.props-slots',
          'component_version' => '::ACTIVE_VERSION_IN_SUT::',
          'inputs' => [
            'heading' => $generate_static_prop_source('world'),
          ],
        ],
      ],
      'expected_value' => [
        // Note how these are sequentially ordered.
        ComponentTreeItemList::ROOT_UUID => [
          '41595148-e5c1-4873-b373-be3ae6e21340' => [
            'component' => 'sdc.canvas_test_sdc.props-slots',
            'props' => ['heading' => new EvaluationResult('Hello, world!')],
            'slots' => [
              'the_body' => [
                'dfd2e899-6d88-46f8-b6aa-98929d1586dd' => [
                  'component' => 'sdc.canvas_test_sdc.props-slots',
                  'props' => ['heading' => new EvaluationResult('Hello, from slot level 1!')],
                  'slots' => [
                    'the_body' => [
                      'e0b92f23-c177-4196-8fa4-3e837f99a357' => [
                        'component' => 'sdc.canvas_test_sdc.props-slots',
                        'props' => ['heading' => new EvaluationResult('Hello, from slot level 2!')],
                        'slots' => [
                          'the_body' => [
                            '81c63cac-187d-4f05-8acc-1c38fb2489d3' => [
                              'component' => 'sdc.canvas_test_sdc.props-no-slots',
                              'props' => ['heading' => new EvaluationResult('Hello, from slot level 3!')],
                            ],
                            '68167e4a-9245-41be-b564-f1e1dcad1dec' => [
                              'component' => 'block.system_branding_block',
                              'settings' => [
                                'label' => '',
                                'label_display' => '0',
                                'use_site_logo' => TRUE,
                                'use_site_name' => TRUE,
                                'use_site_slogan' => TRUE,
                              ],
                            ],
                            '2f57ba57-f32a-4a7b-9896-9d1104b446f1' => [
                              'component' => 'js.my-cta',
                              'props' => [
                                'text' => new EvaluationResult('Hello, from a "code component"!'),
                                'href' => new EvaluationResult('https://example.com'),
                              ],
                            ],
                            'b4bc6c8f-66f7-458a-99a9-41c29b2801e7' => [
                              'component' => 'js.my-cta-with-auto-save',
                              'props' => [
                                'text' => new EvaluationResult('Hello, from a "auto-save code component"!'),
                                'href' => new EvaluationResult('https://example.com'),
                              ],
                            ],
                            '9f09ecd8-ec65-408c-b5c8-ef036e6aeb97' => [
                              'component' => 'sdc.canvas_test_entity_reference_shape_alter.props-no-slots',
                              'props' => [
                                'heading' => new EvaluationResult(
                                  'Clurichaun',
                                  (new CacheableMetadata())
                                    ->setCacheContexts(['user.permissions'])
                                    ->setCacheTags(['user:1103448'])
                                ),
                              ],
                            ],
                          ],
                          'the_footer' => 'Example value for <strong>the_footer</strong>.',
                          'the_colophon' => '',
                        ],
                      ],
                    ],
                    'the_footer' => 'Example value for <strong>the_footer</strong>.',
                    'the_colophon' => '',
                  ],
                ],
              ],
              'the_footer' => 'Example value for <strong>the_footer</strong>.',
              'the_colophon' => '',
            ],
          ],
        ],
      ],
      'expected_renderable' => [
        // Note how these are sequentially ordered.
        ComponentTreeItemList::ROOT_UUID => [
          '41595148-e5c1-4873-b373-be3ae6e21340' => [
            '#type' => RenderSafeComponentContainer::PLUGIN_ID,
            '#component_uuid' => '41595148-e5c1-4873-b373-be3ae6e21340',
            '#component_context' => 'Page A page (-)',
            '#is_preview' => FALSE,
            '#component' => [
              '#type' => 'component',
              '#cache' => [
                'tags' => ['config:canvas.component.sdc.canvas_test_sdc.props-slots'],
                'contexts' => [],
                'max-age' => Cache::PERMANENT,
              ],
              '#component' => 'canvas_test_sdc:props-slots',
              '#props' => [
                'heading' => 'Hello, world!',
                'canvas_uuid' => '41595148-e5c1-4873-b373-be3ae6e21340',
                'canvas_slot_ids' => ['the_body', 'the_footer', 'the_colophon'],
                'canvas_is_preview' => FALSE,
              ],
              '#slots' => [
                'the_body' => [
                  'dfd2e899-6d88-46f8-b6aa-98929d1586dd' => [
                    '#type' => RenderSafeComponentContainer::PLUGIN_ID,
                    '#component_uuid' => 'dfd2e899-6d88-46f8-b6aa-98929d1586dd',
                    '#component_context' => 'Page A page (-)',
                    '#is_preview' => FALSE,
                    '#component' => [
                      '#type' => 'component',
                      '#cache' => [
                        'tags' => ['config:canvas.component.sdc.canvas_test_sdc.props-slots'],
                        'contexts' => [],
                        'max-age' => Cache::PERMANENT,
                      ],
                      '#component' => 'canvas_test_sdc:props-slots',
                      '#props' => [
                        'heading' => 'Hello, from slot level 1!',
                        'canvas_uuid' => 'dfd2e899-6d88-46f8-b6aa-98929d1586dd',
                        'canvas_slot_ids' => ['the_body', 'the_footer', 'the_colophon'],
                        'canvas_is_preview' => FALSE,
                      ],
                      '#slots' => [
                        'the_body' => [
                          'e0b92f23-c177-4196-8fa4-3e837f99a357' => [
                            '#type' => RenderSafeComponentContainer::PLUGIN_ID,
                            '#component_uuid' => 'e0b92f23-c177-4196-8fa4-3e837f99a357',
                            '#component_context' => 'Page A page (-)',
                            '#is_preview' => FALSE,
                            '#component' => [
                              '#type' => 'component',
                              '#cache' => [
                                'tags' => ['config:canvas.component.sdc.canvas_test_sdc.props-slots'],
                                'contexts' => [],
                                'max-age' => Cache::PERMANENT,
                              ],
                              '#component' => 'canvas_test_sdc:props-slots',
                              '#props' => [
                                'heading' => 'Hello, from slot level 2!',
                                'canvas_uuid' => 'e0b92f23-c177-4196-8fa4-3e837f99a357',
                                'canvas_slot_ids' => ['the_body', 'the_footer', 'the_colophon'],
                                'canvas_is_preview' => FALSE,
                              ],
                              '#slots' => [
                                'the_body' => [
                                  '81c63cac-187d-4f05-8acc-1c38fb2489d3' => [
                                    '#type' => RenderSafeComponentContainer::PLUGIN_ID,
                                    '#component_uuid' => '81c63cac-187d-4f05-8acc-1c38fb2489d3',
                                    '#component_context' => 'Page A page (-)',
                                    '#is_preview' => FALSE,
                                    '#component' => [
                                      '#type' => 'component',
                                      '#cache' => [
                                        'tags' => ['config:canvas.component.sdc.canvas_test_sdc.props-no-slots'],
                                        'contexts' => [],
                                        'max-age' => Cache::PERMANENT,
                                      ],
                                      '#component' => 'canvas_test_sdc:props-no-slots',
                                      '#props' => [
                                        'heading' => 'Hello, from slot level 3!',
                                        'canvas_uuid' => '81c63cac-187d-4f05-8acc-1c38fb2489d3',
                                        'canvas_slot_ids' => [],
                                        'canvas_is_preview' => FALSE,
                                      ],
                                      '#prefix' => Markup::create('<!-- canvas-start-81c63cac-187d-4f05-8acc-1c38fb2489d3 -->'),
                                      '#suffix' => Markup::create('<!-- canvas-end-81c63cac-187d-4f05-8acc-1c38fb2489d3 -->'),
                                      '#attached' => [
                                        'library' => [
                                          'core/components.canvas_test_sdc--props-no-slots',
                                        ],
                                      ],
                                    ],
                                  ],
                                  '68167e4a-9245-41be-b564-f1e1dcad1dec' => [
                                    '#type' => RenderSafeComponentContainer::PLUGIN_ID,
                                    '#component_uuid' => '68167e4a-9245-41be-b564-f1e1dcad1dec',
                                    '#component_context' => 'Page A page (-)',
                                    '#is_preview' => FALSE,
                                    '#component' => [
                                      '#access' => new AccessResultAllowed(),
                                      '#theme' => 'block',
                                      '#configuration' => [
                                        'id' => 'system_branding_block',
                                        'label' => '',
                                        'label_display' => '0',
                                        'provider' => 'system',
                                        'use_site_logo' => TRUE,
                                        'use_site_name' => TRUE,
                                        'use_site_slogan' => TRUE,
                                        'local_source_id' => 'system_branding_block',
                                        'default_settings' => [
                                          'id' => 'system_branding_block',
                                          'label' => 'Site branding',
                                          'label_display' => '0',
                                          'provider' => 'system',
                                          'use_site_logo' => TRUE,
                                          'use_site_name' => TRUE,
                                          'use_site_slogan' => TRUE,
                                        ],
                                      ],
                                      '#plugin_id' => 'system_branding_block',
                                      '#base_plugin_id' => 'system_branding_block',
                                      '#derivative_plugin_id' => NULL,
                                      '#id' => '68167e4a-9245-41be-b564-f1e1dcad1dec',
                                      'content' => [
                                        'site_logo' => [
                                          '#theme' => 'image',
                                          '#uri' => '/core/themes/stark/logo.svg',
                                          '#alt' => new TranslatableMarkup('Home'),
                                          '#access' => TRUE,
                                        ],
                                        'site_name' => [
                                          '#markup' => 'Canvas Test Site',
                                          '#access' => TRUE,
                                        ],
                                        'site_slogan' => [
                                          '#markup' => 'Drupal Canvas Test Site',
                                          '#access' => TRUE,
                                        ],
                                      ],
                                      '#cache' => [
                                        'tags' => [
                                          'config:system.site',
                                          'config:canvas.component.block.system_branding_block',
                                        ],
                                        'contexts' => [],
                                        'max-age' => Cache::PERMANENT,
                                      ],
                                      '#prefix' => Markup::create('<!-- canvas-start-68167e4a-9245-41be-b564-f1e1dcad1dec -->'),
                                      '#suffix' => Markup::create('<!-- canvas-end-68167e4a-9245-41be-b564-f1e1dcad1dec -->'),
                                    ],
                                  ],
                                  '2f57ba57-f32a-4a7b-9896-9d1104b446f1' => [
                                    '#type' => RenderSafeComponentContainer::PLUGIN_ID,
                                    '#component_uuid' => '2f57ba57-f32a-4a7b-9896-9d1104b446f1',
                                    '#component_context' => 'Page A page (-)',
                                    '#is_preview' => FALSE,
                                    '#component' => [
                                      '#type' => 'astro_island',
                                      '#cache' => [
                                        'tags' => [
                                          'config:canvas.js_component.my-cta',
                                          'config:canvas.component.js.my-cta',
                                        ],
                                        'contexts' => [],
                                        'max-age' => Cache::PERMANENT,
                                      ],
                                      '#import_maps' => $default_import_map,
                                      '#attached' => [
                                        'html_head_link' => [
                                          [
                                            [
                                              'rel' => 'modulepreload',
                                              'fetchpriority' => 'high',
                                              'href' => \sprintf('%s/packages/astro-hydration/dist/preload-helper-12345678.js', $path),
                                            ],
                                          ],
                                          [
                                            [
                                              'rel' => 'modulepreload',
                                              'fetchpriority' => 'high',
                                              'href' => \sprintf('%s/packages/astro-hydration/dist/client-12345678.js', $path),
                                            ],
                                          ],
                                        ],
                                        'library' => [
                                          'canvas/astro_island.my-cta',
                                          'canvas/asset_library.' . AssetLibrary::GLOBAL_ID,
                                          'canvas/brand_kit.' . BrandKit::GLOBAL_ID,
                                        ],
                                      ],
                                      '#name' => 'My First Code Component',
                                      '#machine_name' => 'my-cta',
                                      '#component_url' => '::SITE_DIR_BASE_URL::/files/astro-island/zp6hEMcVLAQUXUUP3gsBwM5-MNs4_2kJ_7z16CTg1Sk.js',
                                      '#props' => [
                                        'text' => 'Hello, from a "code component"!',
                                        'href' => 'https://example.com',
                                        'canvas_uuid' => '2f57ba57-f32a-4a7b-9896-9d1104b446f1',
                                        'canvas_slot_ids' => [],
                                        'canvas_is_preview' => FALSE,
                                      ],
                                      '#prefix' => Markup::create('<!-- canvas-start-2f57ba57-f32a-4a7b-9896-9d1104b446f1 -->'),
                                      '#suffix' => Markup::create('<!-- canvas-end-2f57ba57-f32a-4a7b-9896-9d1104b446f1 -->'),
                                      '#uuid' => '2f57ba57-f32a-4a7b-9896-9d1104b446f1',
                                      '#attributes' => [],
                                    ],
                                  ],
                                  'b4bc6c8f-66f7-458a-99a9-41c29b2801e7' => [
                                    '#type' => RenderSafeComponentContainer::PLUGIN_ID,
                                    '#component_uuid' => 'b4bc6c8f-66f7-458a-99a9-41c29b2801e7',
                                    '#component_context' => 'Page A page (-)',
                                    '#is_preview' => FALSE,
                                    '#component' => [
                                      '#type' => 'astro_island',
                                      '#cache' => [
                                        'tags' => [
                                          'config:canvas.js_component.my-cta-with-auto-save',
                                          'config:canvas.component.js.my-cta-with-auto-save',
                                        ],
                                        'contexts' => [],
                                        'max-age' => Cache::PERMANENT,
                                      ],
                                      '#import_maps' => $default_import_map,
                                      '#attached' => [
                                        'html_head_link' => [
                                          [
                                            [
                                              'rel' => 'modulepreload',
                                              'fetchpriority' => 'high',
                                              'href' => \sprintf('%s/packages/astro-hydration/dist/preload-helper-12345678.js', $path),
                                            ],
                                          ],
                                          [
                                            [
                                              'rel' => 'modulepreload',
                                              'fetchpriority' => 'high',
                                              'href' => \sprintf('%s/packages/astro-hydration/dist/client-12345678.js', $path),
                                            ],
                                          ],
                                        ],
                                        'library' => [
                                          'canvas/astro_island.my-cta-with-auto-save',
                                          'canvas/asset_library.' . AssetLibrary::GLOBAL_ID,
                                          'canvas/brand_kit.' . BrandKit::GLOBAL_ID,
                                        ],
                                      ],
                                      '#name' => 'My Code Component with Auto-Save',
                                      '#machine_name' => 'my-cta-with-auto-save',
                                      '#component_url' => '::SITE_DIR_BASE_URL::/files/astro-island/dErbetE11Vm2Twy1AoP3OU8bws4QaYAih9Gd8PgRrm4.js',
                                      '#props' => [
                                        'text' => 'Hello, from a "auto-save code component"!',
                                        'href' => 'https://example.com',
                                        'canvas_uuid' => 'b4bc6c8f-66f7-458a-99a9-41c29b2801e7',
                                        'canvas_slot_ids' => [],
                                        'canvas_is_preview' => FALSE,
                                      ],
                                      '#prefix' => Markup::create('<!-- canvas-start-b4bc6c8f-66f7-458a-99a9-41c29b2801e7 -->'),
                                      '#suffix' => Markup::create('<!-- canvas-end-b4bc6c8f-66f7-458a-99a9-41c29b2801e7 -->'),
                                      '#uuid' => 'b4bc6c8f-66f7-458a-99a9-41c29b2801e7',
                                      '#attributes' => [],
                                    ],
                                  ],
                                  '9f09ecd8-ec65-408c-b5c8-ef036e6aeb97' => [
                                    '#type' => RenderSafeComponentContainer::PLUGIN_ID,
                                    '#component_uuid' => '9f09ecd8-ec65-408c-b5c8-ef036e6aeb97',
                                    '#component_context' => 'Page A page (-)',
                                    '#is_preview' => FALSE,
                                    '#component' => [
                                      '#type' => 'component',
                                      '#cache' => [
                                        'tags' => [
                                          'user:1103448',
                                          'config:canvas.component.sdc.canvas_test_entity_reference_shape_alter.props-no-slots',
                                        ],
                                        'contexts' => [
                                          'user.permissions',
                                        ],
                                        'max-age' => Cache::PERMANENT,
                                      ],
                                      '#component' => 'canvas_test_entity_reference_shape_alter:props-no-slots',
                                      '#props' => [
                                        'heading' => 'Clurichaun',
                                        'canvas_uuid' => '9f09ecd8-ec65-408c-b5c8-ef036e6aeb97',
                                        'canvas_slot_ids' => [],
                                        'canvas_is_preview' => FALSE,
                                      ],
                                      '#prefix' => Markup::create('<!-- canvas-start-last-in-tree -->'),
                                      '#suffix' => Markup::create('<!-- canvas-end-9f09ecd8-ec65-408c-b5c8-ef036e6aeb97 -->'),
                                      '#attached' => [
                                        'library' => [
                                          'core/components.canvas_test_entity_reference_shape_alter--props-no-slots',
                                        ],
                                      ],
                                    ],
                                  ],
                                ],
                                'the_footer' => [
                                  '#plain_text' => 'Example value for <strong>the_footer</strong>.',
                                ],
                                'the_colophon' => ['#plain_text' => ''],
                              ],
                              '#prefix' => Markup::create('<!-- canvas-start-e0b92f23-c177-4196-8fa4-3e837f99a357 -->'),
                              '#suffix' => Markup::create('<!-- canvas-end-e0b92f23-c177-4196-8fa4-3e837f99a357 -->'),
                              '#attached' => [
                                'library' => [
                                  'core/components.canvas_test_sdc--props-slots',
                                ],
                              ],
                            ],
                          ],
                        ],
                        'the_footer' => [
                          // This string is the first example value for this slot.
                          '#plain_text' => 'Example value for <strong>the_footer</strong>.',
                        ],
                        'the_colophon' => [
                          // This slot has no example value defined.
                          '#plain_text' => '',
                        ],
                      ],
                      '#prefix' => Markup::create('<!-- canvas-start-dfd2e899-6d88-46f8-b6aa-98929d1586dd -->'),
                      '#suffix' => Markup::create('<!-- canvas-end-dfd2e899-6d88-46f8-b6aa-98929d1586dd -->'),
                      '#attached' => [
                        'library' => [
                          'core/components.canvas_test_sdc--props-slots',
                        ],
                      ],
                    ],
                  ],
                ],
                'the_footer' => [
                  '#plain_text' => 'Example value for <strong>the_footer</strong>.',
                ],
                'the_colophon' => ['#plain_text' => ''],
              ],
              '#prefix' => Markup::create('<!-- canvas-start-41595148-e5c1-4873-b373-be3ae6e21340 -->'),
              '#suffix' => Markup::create('<!-- canvas-end-41595148-e5c1-4873-b373-be3ae6e21340 -->'),
              '#attached' => [
                'library' => [
                  'core/components.canvas_test_sdc--props-slots',
                ],
              ],
            ],
          ],
        ],
        '#cache' => [
          'contexts' => [],
          'tags' => [$expected_host_entity_cache_tag],
          'max-age' => Cache::PERMANENT,
        ],
      ],
      'expected_html' => <<<HTML
<!-- canvas-start-41595148-e5c1-4873-b373-be3ae6e21340 --><div  data-component-id="canvas_test_sdc:props-slots" style="font-family: Helvetica, Arial, sans-serif; width: 100%; height: 100vh; background-color: #f5f5f5; display: flex; justify-content: center; align-items: center; flex-direction: column; text-align: center; padding: 20px; box-sizing: border-box;">
  <h1 style="font-size: 3em; margin: 0.5em 0; color: #333;"><!-- canvas-prop-start-41595148-e5c1-4873-b373-be3ae6e21340/heading -->Hello, world!<!-- canvas-prop-end-41595148-e5c1-4873-b373-be3ae6e21340/heading --></h1>
  <div class="component--props-slots--body">
        <!-- canvas-slot-start-41595148-e5c1-4873-b373-be3ae6e21340/the_body --><!-- canvas-start-dfd2e899-6d88-46f8-b6aa-98929d1586dd --><div  data-component-id="canvas_test_sdc:props-slots" style="font-family: Helvetica, Arial, sans-serif; width: 100%; height: 100vh; background-color: #f5f5f5; display: flex; justify-content: center; align-items: center; flex-direction: column; text-align: center; padding: 20px; box-sizing: border-box;">
  <h1 style="font-size: 3em; margin: 0.5em 0; color: #333;"><!-- canvas-prop-start-dfd2e899-6d88-46f8-b6aa-98929d1586dd/heading -->Hello, from slot level 1!<!-- canvas-prop-end-dfd2e899-6d88-46f8-b6aa-98929d1586dd/heading --></h1>
  <div class="component--props-slots--body">
        <!-- canvas-slot-start-dfd2e899-6d88-46f8-b6aa-98929d1586dd/the_body --><!-- canvas-start-e0b92f23-c177-4196-8fa4-3e837f99a357 --><div  data-component-id="canvas_test_sdc:props-slots" style="font-family: Helvetica, Arial, sans-serif; width: 100%; height: 100vh; background-color: #f5f5f5; display: flex; justify-content: center; align-items: center; flex-direction: column; text-align: center; padding: 20px; box-sizing: border-box;">
  <h1 style="font-size: 3em; margin: 0.5em 0; color: #333;"><!-- canvas-prop-start-e0b92f23-c177-4196-8fa4-3e837f99a357/heading -->Hello, from slot level 2!<!-- canvas-prop-end-e0b92f23-c177-4196-8fa4-3e837f99a357/heading --></h1>
  <div class="component--props-slots--body">
        <!-- canvas-slot-start-e0b92f23-c177-4196-8fa4-3e837f99a357/the_body --><!-- canvas-start-81c63cac-187d-4f05-8acc-1c38fb2489d3 --><div  data-component-id="canvas_test_sdc:props-no-slots" style="font-family: Helvetica, Arial, sans-serif; width: 100%; height: 100vh; background-color: #f5f5f5; display: flex; justify-content: center; align-items: center; flex-direction: column; text-align: center; padding: 20px; box-sizing: border-box;">
  <h1 style="font-size: 3em; margin: 0.5em 0; color: #333;"><!-- canvas-prop-start-81c63cac-187d-4f05-8acc-1c38fb2489d3/heading -->Hello, from slot level 3!<!-- canvas-prop-end-81c63cac-187d-4f05-8acc-1c38fb2489d3/heading --></h1>
</div>
<!-- canvas-end-81c63cac-187d-4f05-8acc-1c38fb2489d3 --><!-- canvas-start-68167e4a-9245-41be-b564-f1e1dcad1dec --><div id="block-68167e4a-9245-41be-b564-f1e1dcad1dec">
<a href="/" rel="home">
<img src="/core/themes/stark/logo.svg" alt="Home" fetchpriority="high" />
</a>
          <a href="/" rel="home">Canvas Test Site</a>
    Drupal Canvas Test Site
</div>
<!-- canvas-end-68167e4a-9245-41be-b564-f1e1dcad1dec --><!-- canvas-start-2f57ba57-f32a-4a7b-9896-9d1104b446f1 --><canvas-island uid="2f57ba57-f32a-4a7b-9896-9d1104b446f1" component-url="::SITE_DIR_BASE_URL::/files/astro-island/zp6hEMcVLAQUXUUP3gsBwM5-MNs4_2kJ_7z16CTg1Sk.js" component-export="default" renderer-url="::CANVAS_DIR_BASE_URL::/packages/astro-hydration/dist/canvas-client-12345678.js" props="{&quot;text&quot;:&quot;\\&quot;Hello, from a \\\\\\&quot;code component\\\\\\&quot;!\\&quot;&quot;,&quot;href&quot;:&quot;\\&quot;https:\\\\\\/\\\\\\/example.com\\&quot;&quot;}" ssr="" client="only" opts="{&quot;name&quot;:&quot;My First Code Component&quot;,&quot;value&quot;:&quot;preact&quot;}"><script type="module" src="::CANVAS_DIR_BASE_URL::/packages/astro-hydration/dist/canvas-client-12345678.js" blocking="render"></script><script type="module" src="::SITE_DIR_BASE_URL::/files/astro-island/zp6hEMcVLAQUXUUP3gsBwM5-MNs4_2kJ_7z16CTg1Sk.js" blocking="render"></script></canvas-island><!-- canvas-end-2f57ba57-f32a-4a7b-9896-9d1104b446f1 --><!-- canvas-start-b4bc6c8f-66f7-458a-99a9-41c29b2801e7 --><canvas-island uid="b4bc6c8f-66f7-458a-99a9-41c29b2801e7" component-url="::SITE_DIR_BASE_URL::/files/astro-island/dErbetE11Vm2Twy1AoP3OU8bws4QaYAih9Gd8PgRrm4.js" component-export="default" renderer-url="::CANVAS_DIR_BASE_URL::/packages/astro-hydration/dist/canvas-client-12345678.js" props="{&quot;text&quot;:&quot;\\&quot;Hello, from a \\\\\\&quot;auto-save code component\\\\\\&quot;!\\&quot;&quot;,&quot;href&quot;:&quot;\\&quot;https:\\\\\\/\\\\\\/example.com\\&quot;&quot;}" ssr="" client="only" opts="{&quot;name&quot;:&quot;My Code Component with Auto-Save&quot;,&quot;value&quot;:&quot;preact&quot;}"><script type="module" src="::CANVAS_DIR_BASE_URL::/packages/astro-hydration/dist/canvas-client-12345678.js" blocking="render"></script><script type="module" src="::SITE_DIR_BASE_URL::/files/astro-island/dErbetE11Vm2Twy1AoP3OU8bws4QaYAih9Gd8PgRrm4.js" blocking="render"></script></canvas-island><!-- canvas-end-b4bc6c8f-66f7-458a-99a9-41c29b2801e7 --><!-- canvas-start-9f09ecd8-ec65-408c-b5c8-ef036e6aeb97 --><div  data-component-id="canvas_test_entity_reference_shape_alter:props-no-slots" style="font-family: Helvetica, Arial, sans-serif; width: 100%; height: 100vh; background-color: #f5f5f5; display: flex; justify-content: center; align-items: center; flex-direction: column; text-align: center; padding: 20px; box-sizing: border-box;">
  <h1 style="font-size: 3em; margin: 0.5em 0; color: #333;"><!-- canvas-prop-start-9f09ecd8-ec65-408c-b5c8-ef036e6aeb97/heading -->Clurichaun<!-- canvas-prop-end-9f09ecd8-ec65-408c-b5c8-ef036e6aeb97/heading --></h1>
</div>
<!-- canvas-end-9f09ecd8-ec65-408c-b5c8-ef036e6aeb97 --><!-- canvas-slot-end-e0b92f23-c177-4196-8fa4-3e837f99a357/the_body -->
    </div>
  <div class="component--props-slots--footer">
        <!-- canvas-slot-start-e0b92f23-c177-4196-8fa4-3e837f99a357/the_footer --><div class="canvas--slot-empty-placeholder"></div>Example value for &lt;strong&gt;the_footer&lt;/strong&gt;.<!-- canvas-slot-end-e0b92f23-c177-4196-8fa4-3e837f99a357/the_footer -->
    </div>
  <div class="component--props-slots--colophon">
        <!-- canvas-slot-start-e0b92f23-c177-4196-8fa4-3e837f99a357/the_colophon --><div class="canvas--slot-empty-placeholder"></div><!-- canvas-slot-end-e0b92f23-c177-4196-8fa4-3e837f99a357/the_colophon -->
    </div>
</div>
<!-- canvas-end-e0b92f23-c177-4196-8fa4-3e837f99a357 --><!-- canvas-slot-end-dfd2e899-6d88-46f8-b6aa-98929d1586dd/the_body -->
    </div>
  <div class="component--props-slots--footer">
        <!-- canvas-slot-start-dfd2e899-6d88-46f8-b6aa-98929d1586dd/the_footer --><div class="canvas--slot-empty-placeholder"></div>Example value for &lt;strong&gt;the_footer&lt;/strong&gt;.<!-- canvas-slot-end-dfd2e899-6d88-46f8-b6aa-98929d1586dd/the_footer -->
    </div>
  <div class="component--props-slots--colophon">
        <!-- canvas-slot-start-dfd2e899-6d88-46f8-b6aa-98929d1586dd/the_colophon --><div class="canvas--slot-empty-placeholder"></div><!-- canvas-slot-end-dfd2e899-6d88-46f8-b6aa-98929d1586dd/the_colophon -->
    </div>
</div>
<!-- canvas-end-dfd2e899-6d88-46f8-b6aa-98929d1586dd --><!-- canvas-slot-end-41595148-e5c1-4873-b373-be3ae6e21340/the_body -->
    </div>
  <div class="component--props-slots--footer">
        <!-- canvas-slot-start-41595148-e5c1-4873-b373-be3ae6e21340/the_footer --><div class="canvas--slot-empty-placeholder"></div>Example value for &lt;strong&gt;the_footer&lt;/strong&gt;.<!-- canvas-slot-end-41595148-e5c1-4873-b373-be3ae6e21340/the_footer -->
    </div>
  <div class="component--props-slots--colophon">
        <!-- canvas-slot-start-41595148-e5c1-4873-b373-be3ae6e21340/the_colophon --><div class="canvas--slot-empty-placeholder"></div><!-- canvas-slot-end-41595148-e5c1-4873-b373-be3ae6e21340/the_colophon -->
    </div>
</div>
<!-- canvas-end-41595148-e5c1-4873-b373-be3ae6e21340 -->
HTML,
      'expected_cache_tags' => [
        $expected_host_entity_cache_tag,
        'config:canvas.component.sdc.canvas_test_sdc.props-slots',
        'user:1103448',
        'config:canvas.component.sdc.canvas_test_entity_reference_shape_alter.props-no-slots',
        'config:canvas.js_component.my-cta-with-auto-save',
        'config:canvas.component.js.my-cta-with-auto-save',
        'config:canvas.js_component.my-cta',
        'config:canvas.component.js.my-cta',
        'config:system.site',
        'config:canvas.component.block.system_branding_block',
        'config:canvas.component.sdc.canvas_test_sdc.props-no-slots',
      ],
    ];

    $path_to_auto_saved_js_component = [
      ComponentTreeItemList::ROOT_UUID,
      '41595148-e5c1-4873-b373-be3ae6e21340',
      '#component', '#slots', 'the_body',
      'dfd2e899-6d88-46f8-b6aa-98929d1586dd',
      '#component', '#slots', 'the_body',
      'e0b92f23-c177-4196-8fa4-3e837f99a357',
      '#component', '#slots', 'the_body',
      'b4bc6c8f-66f7-458a-99a9-41c29b2801e7',
      '#component',
    ];
    $path_to_js_component = [
      ComponentTreeItemList::ROOT_UUID,
      '41595148-e5c1-4873-b373-be3ae6e21340',
      '#component', '#slots', 'the_body',
      'dfd2e899-6d88-46f8-b6aa-98929d1586dd',
      '#component', '#slots', 'the_body',
      'e0b92f23-c177-4196-8fa4-3e837f99a357',
      '#component', '#slots', 'the_body',
      '2f57ba57-f32a-4a7b-9896-9d1104b446f1',
      '#component',
    ];

    yield 'component tree with complex nesting' => [
      ...self::removePrefixSuffix($component_tree_with_complex_nesting),
      'isPreview' => FALSE,
    ];
    yield 'component tree with complex nesting in preview' => [
      ...self::overwriteRenderableExpectations(
        self::modifyExpectationFromLiveToPreview($component_tree_with_complex_nesting, TRUE),
        [
          [
            'parents' => [...$path_to_auto_saved_js_component, '#name'],
            'value' => 'My Code Component with Auto-Save - Draft',
          ],
          [
            'parents' => [
              ...$path_to_auto_saved_js_component,
              '#component_url',
            ],
            'value' => '/canvas/api/v0/auto-saves/js/js_component/my-cta-with-auto-save',
          ],
          [
            'parents' => [...$path_to_auto_saved_js_component, '#cache'],
            'value' => [
              'tags' => [
                AutoSaveManager::CACHE_TAG,
                'config:canvas.js_component.my-cta-with-auto-save',
                'config:canvas.component.js.my-cta-with-auto-save',
              ],
              'contexts' => [],
              'max-age' => Cache::PERMANENT,
            ],
          ],
          // ⚠️ Now how also a code component without an auto-save is loaded
          // from the draft URL anyway (which avoids race conditions), but note
          // that its title does not get a "draft" suffix.
          [
            'parents' => [...$path_to_js_component, '#component_url'],
            'value' => '/canvas/api/v0/auto-saves/js/js_component/my-cta',
          ],
          [
            'parents' => [...$path_to_js_component, '#cache'],
            'value' => [
              'tags' => [
                AutoSaveManager::CACHE_TAG,
                'config:canvas.js_component.my-cta',
                'config:canvas.component.js.my-cta',
              ],
              'contexts' => [],
              'max-age' => Cache::PERMANENT,
            ],
          ],
        ],
      ),
      'expected_html' => <<<HTML
     <!-- canvas-start-41595148-e5c1-4873-b373-be3ae6e21340 --><div  data-component-id="canvas_test_sdc:props-slots" style="font-family: Helvetica, Arial, sans-serif; width: 100%; height: 100vh; background-color: #f5f5f5; display: flex; justify-content: center; align-items: center; flex-direction: column; text-align: center; padding: 20px; box-sizing: border-box;">
      <h1 style="font-size: 3em; margin: 0.5em 0; color: #333;"><!-- canvas-prop-start-41595148-e5c1-4873-b373-be3ae6e21340/heading -->Hello, world!<!-- canvas-prop-end-41595148-e5c1-4873-b373-be3ae6e21340/heading --></h1>
      <div class="component--props-slots--body">
            <!-- canvas-slot-start-41595148-e5c1-4873-b373-be3ae6e21340/the_body --><!-- canvas-start-dfd2e899-6d88-46f8-b6aa-98929d1586dd --><div  data-component-id="canvas_test_sdc:props-slots" style="font-family: Helvetica, Arial, sans-serif; width: 100%; height: 100vh; background-color: #f5f5f5; display: flex; justify-content: center; align-items: center; flex-direction: column; text-align: center; padding: 20px; box-sizing: border-box;">
      <h1 style="font-size: 3em; margin: 0.5em 0; color: #333;"><!-- canvas-prop-start-dfd2e899-6d88-46f8-b6aa-98929d1586dd/heading -->Hello, from slot level 1!<!-- canvas-prop-end-dfd2e899-6d88-46f8-b6aa-98929d1586dd/heading --></h1>
      <div class="component--props-slots--body">
            <!-- canvas-slot-start-dfd2e899-6d88-46f8-b6aa-98929d1586dd/the_body --><!-- canvas-start-e0b92f23-c177-4196-8fa4-3e837f99a357 --><div  data-component-id="canvas_test_sdc:props-slots" style="font-family: Helvetica, Arial, sans-serif; width: 100%; height: 100vh; background-color: #f5f5f5; display: flex; justify-content: center; align-items: center; flex-direction: column; text-align: center; padding: 20px; box-sizing: border-box;">
      <h1 style="font-size: 3em; margin: 0.5em 0; color: #333;"><!-- canvas-prop-start-e0b92f23-c177-4196-8fa4-3e837f99a357/heading -->Hello, from slot level 2!<!-- canvas-prop-end-e0b92f23-c177-4196-8fa4-3e837f99a357/heading --></h1>
      <div class="component--props-slots--body">
            <!-- canvas-slot-start-e0b92f23-c177-4196-8fa4-3e837f99a357/the_body --><!-- canvas-start-81c63cac-187d-4f05-8acc-1c38fb2489d3 --><div  data-component-id="canvas_test_sdc:props-no-slots" style="font-family: Helvetica, Arial, sans-serif; width: 100%; height: 100vh; background-color: #f5f5f5; display: flex; justify-content: center; align-items: center; flex-direction: column; text-align: center; padding: 20px; box-sizing: border-box;">
      <h1 style="font-size: 3em; margin: 0.5em 0; color: #333;"><!-- canvas-prop-start-81c63cac-187d-4f05-8acc-1c38fb2489d3/heading -->Hello, from slot level 3!<!-- canvas-prop-end-81c63cac-187d-4f05-8acc-1c38fb2489d3/heading --></h1>
     </div>
     <!-- canvas-end-81c63cac-187d-4f05-8acc-1c38fb2489d3 --><!-- canvas-start-68167e4a-9245-41be-b564-f1e1dcad1dec --><div id="block-68167e4a-9245-41be-b564-f1e1dcad1dec">
     <a href="/" rel="home">
     <img src="/core/themes/stark/logo.svg" alt="Home" fetchpriority="high" />
     </a>
              <a href="/" rel="home">Canvas Test Site</a>
        Drupal Canvas Test Site
     </div>
     <!-- canvas-end-68167e4a-9245-41be-b564-f1e1dcad1dec --><!-- canvas-start-2f57ba57-f32a-4a7b-9896-9d1104b446f1 --><canvas-island uid="2f57ba57-f32a-4a7b-9896-9d1104b446f1" component-url="/canvas/api/v0/auto-saves/js/js_component/my-cta" component-export="default" renderer-url="::CANVAS_DIR_BASE_URL::/packages/astro-hydration/dist/canvas-client-12345678.js" props="{&quot;text&quot;:&quot;\\&quot;Hello, from a \\\\\\&quot;code component\\\\\\&quot;!\\&quot;&quot;,&quot;href&quot;:&quot;\\&quot;https:\\\\\\/\\\\\\/example.com\\&quot;&quot;}" ssr="" client="only" opts="{&quot;name&quot;:&quot;My First Code Component&quot;,&quot;value&quot;:&quot;preact&quot;}" data-canvas-preview="true"><script type="module" src="::CANVAS_DIR_BASE_URL::/packages/astro-hydration/dist/canvas-client-12345678.js" blocking="render"></script><script type="module" src="/canvas/api/v0/auto-saves/js/js_component/my-cta" blocking="render"></script></canvas-island><!-- canvas-end-2f57ba57-f32a-4a7b-9896-9d1104b446f1 --><!-- canvas-start-b4bc6c8f-66f7-458a-99a9-41c29b2801e7 --><canvas-island uid="b4bc6c8f-66f7-458a-99a9-41c29b2801e7" component-url="/canvas/api/v0/auto-saves/js/js_component/my-cta-with-auto-save" component-export="default" renderer-url="::CANVAS_DIR_BASE_URL::/packages/astro-hydration/dist/canvas-client-12345678.js" props="{&quot;text&quot;:&quot;\\&quot;Hello, from a \\\\\\&quot;auto-save code component\\\\\\&quot;!\\&quot;&quot;,&quot;href&quot;:&quot;\\&quot;https:\\\\\\/\\\\\\/example.com\\&quot;&quot;}" ssr="" client="only" opts="{&quot;name&quot;:&quot;My Code Component with Auto-Save - Draft&quot;,&quot;value&quot;:&quot;preact&quot;}" data-canvas-preview="true"><script type="module" src="::CANVAS_DIR_BASE_URL::/packages/astro-hydration/dist/canvas-client-12345678.js" blocking="render"></script><script type="module" src="/canvas/api/v0/auto-saves/js/js_component/my-cta-with-auto-save" blocking="render"></script></canvas-island><!-- canvas-end-b4bc6c8f-66f7-458a-99a9-41c29b2801e7 --><!-- canvas-start-9f09ecd8-ec65-408c-b5c8-ef036e6aeb97 --><div  data-component-id="canvas_test_entity_reference_shape_alter:props-no-slots" style="font-family: Helvetica, Arial, sans-serif; width: 100%; height: 100vh; background-color: #f5f5f5; display: flex; justify-content: center; align-items: center; flex-direction: column; text-align: center; padding: 20px; box-sizing: border-box;">
      <h1 style="font-size: 3em; margin: 0.5em 0; color: #333;"><!-- canvas-prop-start-9f09ecd8-ec65-408c-b5c8-ef036e6aeb97/heading -->Clurichaun<!-- canvas-prop-end-9f09ecd8-ec65-408c-b5c8-ef036e6aeb97/heading --></h1>
     </div>
     <!-- canvas-end-9f09ecd8-ec65-408c-b5c8-ef036e6aeb97 --><!-- canvas-slot-end-e0b92f23-c177-4196-8fa4-3e837f99a357/the_body -->
        </div>
      <div class="component--props-slots--footer">
            <!-- canvas-slot-start-e0b92f23-c177-4196-8fa4-3e837f99a357/the_footer --><div class="canvas--slot-empty-placeholder"></div><!-- canvas-slot-end-e0b92f23-c177-4196-8fa4-3e837f99a357/the_footer -->
        </div>
      <div class="component--props-slots--colophon">
            <!-- canvas-slot-start-e0b92f23-c177-4196-8fa4-3e837f99a357/the_colophon --><div class="canvas--slot-empty-placeholder"></div><!-- canvas-slot-end-e0b92f23-c177-4196-8fa4-3e837f99a357/the_colophon -->
        </div>
     </div>
     <!-- canvas-end-e0b92f23-c177-4196-8fa4-3e837f99a357 --><!-- canvas-slot-end-dfd2e899-6d88-46f8-b6aa-98929d1586dd/the_body -->
        </div>
      <div class="component--props-slots--footer">
            <!-- canvas-slot-start-dfd2e899-6d88-46f8-b6aa-98929d1586dd/the_footer --><div class="canvas--slot-empty-placeholder"></div><!-- canvas-slot-end-dfd2e899-6d88-46f8-b6aa-98929d1586dd/the_footer -->
        </div>
      <div class="component--props-slots--colophon">
            <!-- canvas-slot-start-dfd2e899-6d88-46f8-b6aa-98929d1586dd/the_colophon --><div class="canvas--slot-empty-placeholder"></div><!-- canvas-slot-end-dfd2e899-6d88-46f8-b6aa-98929d1586dd/the_colophon -->
        </div>
     </div>
     <!-- canvas-end-dfd2e899-6d88-46f8-b6aa-98929d1586dd --><!-- canvas-slot-end-41595148-e5c1-4873-b373-be3ae6e21340/the_body -->
        </div>
      <div class="component--props-slots--footer">
            <!-- canvas-slot-start-41595148-e5c1-4873-b373-be3ae6e21340/the_footer --><div class="canvas--slot-empty-placeholder"></div><!-- canvas-slot-end-41595148-e5c1-4873-b373-be3ae6e21340/the_footer -->
        </div>
      <div class="component--props-slots--colophon">
            <!-- canvas-slot-start-41595148-e5c1-4873-b373-be3ae6e21340/the_colophon --><div class="canvas--slot-empty-placeholder"></div><!-- canvas-slot-end-41595148-e5c1-4873-b373-be3ae6e21340/the_colophon -->
        </div>
     </div>
     <!-- canvas-end-41595148-e5c1-4873-b373-be3ae6e21340 -->
     HTML,
      'isPreview' => TRUE,
      'expected_cache_tags' => [
        $expected_host_entity_cache_tag,
        'config:canvas.component.sdc.canvas_test_sdc.props-slots',
        'user:1103448',
        'config:canvas.component.sdc.canvas_test_entity_reference_shape_alter.props-no-slots',
        AutoSaveManager::CACHE_TAG,
        'config:canvas.js_component.my-cta-with-auto-save',
        'config:canvas.component.js.my-cta-with-auto-save',
        'config:canvas.js_component.my-cta',
        'config:canvas.component.js.my-cta',
        'config:system.site',
        'config:canvas.component.block.system_branding_block',
        'config:canvas.component.sdc.canvas_test_sdc.props-no-slots',
      ],
    ];
  }

  /**
   * Tests an entity with a hydrated tree item can be normalized.
   */
  public function testNormalize(): void {
    // We need the schema for user as the author entity reference triggers an
    // attempt to load the anonymous user from the database.
    $this->installEntitySchema('user');
    $page = Page::create();
    self::assertIsArray(\Drupal::service('serializer')->normalize($page));
  }

  public static function providerInjectSlotContent(): iterable {
    $target_uuid = '72eb7863-ea7f-4e31-8cfe-01f0d0471682';
    $target_slot = 'the_body';
    $initial_tree = [
      [
        'uuid' => $target_uuid,
        'component_id' => 'sdc.canvas_test_sdc.props-slots',
        'parent_uuid' => NULL,
        'inputs' => [
          'heading' => [
            'sourceType' => 'static:field_item:string',
            'value' => 'Hello world',
            'expression' => 'ℹ︎string␟value',
          ],
        ],
      ],
    ];
    // The slot's per-entity content is stored in its own backing field as an
    // ordinary tree: its root has an empty parent_uuid and empty slot.
    $slot_field = [
      [
        'uuid' => 'caac2f59-6a47-41d5-8dc9-0fa99a7e6101',
        'component_id' => 'sdc.canvas_test_sdc.props-no-slots',
        'parent_uuid' => NULL,
        'inputs' => [
          'heading' => [
            'sourceType' => 'static:field_item:string',
            'value' => 'This is in an exposed slot',
            'expression' => 'ℹ︎string␟value',
          ],
        ],
      ],
    ];
    // After injection the root nests under the template's (component_uuid,
    // slot_name).
    $injected_subtree = [
      [
        'uuid' => 'caac2f59-6a47-41d5-8dc9-0fa99a7e6101',
        'component_id' => 'sdc.canvas_test_sdc.props-no-slots',
        'parent_uuid' => $target_uuid,
        'slot' => $target_slot,
        'inputs' => [
          'heading' => [
            'sourceType' => 'static:field_item:string',
            'value' => 'This is in an exposed slot',
            'expression' => 'ℹ︎string␟value',
          ],
        ],
      ],
    ];

    // The slot field is injected into the exposed slot and its inputs are merged
    // into the main tree.
    yield 'No error: everything merged properly' => [
      $initial_tree,
      $target_uuid,
      $target_slot,
      $slot_field,
      \array_merge($initial_tree, $injected_subtree),
    ];

    $tree_with_default_content = \array_merge($initial_tree, [
      [
        'uuid' => '2b86e95d-ebc3-4cdb-a7af-b203f415f08e',
        'component_id' => 'sdc.canvas_test_sdc.props-no-slots',
        'parent_uuid' => $target_uuid,
        'slot' => $target_slot,
        'inputs' => [
          'heading' => [
            'sourceType' => 'static:field_item:string',
            'value' => 'This is the default content',
            'expression' => 'ℹ︎string␟value',
          ],
        ],
      ],
    ]);

    // An empty slot field means the slot is not overridden: the template's
    // default content stays in place.
    yield 'No error: an empty slot field inherits the default' => [
      $tree_with_default_content,
      $target_uuid,
      $target_slot,
      [],
      $tree_with_default_content,
    ];

    // An override replaces the slot's default content entirely: the template's
    // default subtree under the target slot is removed before injecting.
    yield 'No error: an override replaces the default content' => [
      $tree_with_default_content,
      $target_uuid,
      $target_slot,
      $slot_field,
      \array_merge($initial_tree, $injected_subtree),
    ];

    // A slot field whose UUID collides with a template component is rejected.
    $tree_with_conflicting_components = \array_merge($initial_tree, [
      [
        'uuid' => 'caac2f59-6a47-41d5-8dc9-0fa99a7e6101',
        'component_id' => 'sdc.canvas_test_sdc.props-no-slots',
        'parent_uuid' => NULL,
        'inputs' => [
          'heading' => [
            'sourceType' => 'static:field_item:string',
            'value' => 'This is an existing thing in the root of the template',
            'expression' => 'ℹ︎string␟value',
          ],
        ],
      ],
    ]);
    yield 'Error: subtree component already exists in the main tree' => [
      $tree_with_conflicting_components,
      $target_uuid,
      $target_slot,
      $slot_field,
      "Cannot inject subtree because some of its components are already in the final tree.",
    ];
  }

  /**
   * Tests merging one exposed slot's backing field into the template tree.
   *
   * @legacy-covers ::injectSlotContent
   */
  #[DataProvider('providerInjectSlotContent')]
  public function testInjectSlotContent(array $initial_value, string $parent_uuid, string $slot_name, array $slot_field_value, array|string $expected_tree_or_exception): void {
    $target_tree = self::staticallyCreateDanglingComponentTreeItemList(\Drupal::typedDataManager());
    $target_tree->setValue($initial_value);

    $slot_field = self::staticallyCreateDanglingComponentTreeItemList(\Drupal::typedDataManager());
    $slot_field->setValue($slot_field_value);

    try {
      $target_tree->injectSlotContent($parent_uuid, $slot_name, $slot_field);
      if (\is_array($expected_tree_or_exception)) {
        $expected_tree_or_exception = \array_map(static function (array $item) {
          // Inject version IDs.
          $component = Component::load($item['component_id']);
          \assert($component instanceof ComponentInterface);
          return $item + ['component_version' => $component->getActiveVersion()];
        }, $expected_tree_or_exception);
      }
      $actual_value = $target_tree->getValue();

      $this->assertSame($expected_tree_or_exception, $actual_value);
    }
    catch (SubtreeInjectionException $e) {
      $this->assertSame($expected_tree_or_exception, $e->getMessage());
    }
  }

  /**
   * Tests replacing linked inputs with static values, for a given host entity.
   *
   * @legacy-covers ::replaceLinkedInputsWithStaticValues
   * @legacy-covers \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase::replaceInputsWithStaticValues
   */
  public function testReplaceLinkedInputsWithStaticValues(): void {
    $this->enableModules(['node', 'field']);
    $this->installConfig(['node']);
    $this->installEntitySchema('node');
    NodeType::create(['type' => 'article', 'name' => 'Article'])->save();
    FieldStorageConfig::create([
      'field_name' => 'body',
      'type' => 'text_with_summary',
      'entity_type' => 'node',
      'cardinality' => 1,
    ])->save();
    FieldConfig::create([
      'field_name' => 'body',
      'entity_type' => 'node',
      'bundle' => 'article',
      'label' => 'Body',
    ])->save();
    $this->setUpCurrentUser(permissions: ['access content']);
    $title_link = [
      'sourceType' => PropSource::EntityField->value,
      'expression' => 'ℹ︎␜entity:node:article␝title␞␟value',
    ];
    $body_link = [
      'sourceType' => PropSource::EntityField->value,
      'expression' => 'ℹ︎␜entity:node:article␝body␞␟processed',
    ];
    $row = static function (string $uuid, string $component_id, array $inputs, ?string $parent_uuid = NULL, ?string $slot = NULL): array {
      $component = Component::load($component_id);
      \assert($component instanceof ComponentInterface);
      return [
        'uuid' => $uuid,
        'component_id' => $component_id,
        'component_version' => $component->getActiveVersion(),
        'inputs' => $inputs,
        'parent_uuid' => $parent_uuid,
        'slot' => $slot,
      ];
    };
    $create_list = static function (array $rows): ComponentTreeItemList {
      $list = self::staticallyCreateDanglingComponentTreeItemList(\Drupal::typedDataManager());
      $list->setValue($rows);
      return $list;
    };
    $inputs_of = static function (ComponentTreeItemList $list, string $uuid): array {
      $inputs = $list->getComponentTreeItemByUuid($uuid)?->getInputs();
      \assert(\is_array($inputs));
      return $inputs;
    };
    $nested_slot_root = '2a5b1f0e-3e68-4b0a-8d57-1b4a7a6f3c01';
    $nested_child = '2a5b1f0e-3e68-4b0a-8d57-1b4a7a6f3c02';
    $cta = '2a5b1f0e-3e68-4b0a-8d57-1b4a7a6f3c03';
    $required_image = '2a5b1f0e-3e68-4b0a-8d57-1b4a7a6f3c04';
    $optional_image = '2a5b1f0e-3e68-4b0a-8d57-1b4a7a6f3c05';
    $untouched = '2a5b1f0e-3e68-4b0a-8d57-1b4a7a6f3c06';
    $formatted_body = '2a5b1f0e-3e68-4b0a-8d57-1b4a7a6f3c07';
    $tree = [
      $row($nested_slot_root, 'sdc.canvas_test_sdc.props-slots', ['heading' => $title_link]),
      $row($nested_child, 'sdc.canvas_test_sdc.props-no-slots', ['heading' => $title_link], $nested_slot_root, 'the_body'),
      $row($cta, 'sdc.canvas_test_sdc.my-cta', ['text' => $title_link, 'href' => 'https://example.com/']),
      $row($required_image, 'sdc.canvas_test_sdc.image-required-with-example', ['image' => $title_link]),
      $row($optional_image, 'sdc.canvas_test_sdc.image-optional-without-example', ['image' => $title_link]),
      $row($untouched, 'sdc.canvas_test_sdc.props-no-slots', ['heading' => 'Already static']),
      $row($formatted_body, 'sdc.canvas_test_sdc.required-formatted-body', ['body' => $body_link]),
    ];

    $host = Node::create([
      'type' => 'article',
      'title' => 'Linked title',
      'body' => ['value' => '<p>Linked body</p>', 'format' => 'canvas_html_block'],
    ]);
    $list = $create_list($tree);
    self::assertContains(PropSource::EntityField->value, $list->getPropSourceTypes());
    $list->replaceLinkedInputsWithStaticValues($host);

    self::assertSame(['heading' => 'Linked title'], $inputs_of($list, $nested_slot_root));
    self::assertSame(['heading' => 'Linked title'], $inputs_of($list, $nested_child));
    self::assertEquals(['text' => 'Linked title', 'href' => 'https://example.com/'], $inputs_of($list, $cta));
    $fallback = $inputs_of($list, $required_image);
    self::assertSame(['image'], \array_keys($fallback));
    self::assertSame(PropSource::DefaultRelativeUrl->value, $fallback['image']['sourceType']);
    self::assertSame([], $inputs_of($list, $optional_image));
    self::assertSame(['heading' => 'Already static'], $inputs_of($list, $untouched));
    // Processed text evaluates to an object, but is stored as its markup.
    self::assertSame(['body' => ['value' => '<p>Linked body</p>', 'format' => 'canvas_html_block']], $inputs_of($list, $formatted_body));
    self::assertSame([], \array_intersect($list->getPropSourceTypes(), ComponentTreeItem::PROP_SOURCE_TYPES_FORBIDDEN_IN_CONTENT));
    $replaced = $list->getValue();
    $list->replaceLinkedInputsWithStaticValues($host);
    self::assertSame($replaced, $list->getValue());

    // A host without a value, or with an empty string: a required prop falls
    // back to its example, an optional prop stays without a value instead of
    // gaining its example.
    foreach ([NULL, ''] as $empty_title) {
      $untitled_host = Node::create(['type' => 'article', 'title' => $empty_title]);
      $list = $create_list([
        $row($nested_child, 'sdc.canvas_test_sdc.props-no-slots', ['heading' => $title_link]),
        $row($optional_image, 'sdc.canvas_test_sdc.image-optional-with-example', ['image' => $title_link]),
      ]);
      $list->replaceLinkedInputsWithStaticValues($untitled_host);
      self::assertSame(['heading' => 'There goes my hero'], $inputs_of($list, $nested_child));
      self::assertSame([], $inputs_of($list, $optional_image));
    }

    // A user who may not access the linked value never gets it copied.
    $this->setUpCurrentUser();
    $list = $create_list([
      $row($nested_child, 'sdc.canvas_test_sdc.props-no-slots', ['heading' => $title_link]),
    ]);
    $list->replaceLinkedInputsWithStaticValues($host);
    self::assertSame(['heading' => 'There goes my hero'], $inputs_of($list, $nested_child));

    // Linked image and media inputs: the evaluated value is the URL, alt text,
    // width and height of the image, which none of the field types powering an
    // image prop can store. Instead, the value of the field that is read gets
    // copied, if that field has the same field type, and if it is an entity
    // reference, targets the same entity type.
    $this->setUpCurrentUser(permissions: ['access content', 'view media']);
    $this->installEntitySchema('file');
    $this->installEntitySchema('media');
    $this->installSchema('file', ['file_usage']);
    $this->createMediaType('image', ['id' => 'image']);
    foreach ([
      'field_image' => ['image', 1],
      'field_images' => ['image', FieldStorageDefinitionInterface::CARDINALITY_UNLIMITED],
      'field_media' => ['entity_reference', 1],
      'field_medias' => ['entity_reference', FieldStorageDefinitionInterface::CARDINALITY_UNLIMITED],
    ] as $field_name => [$field_type, $cardinality]) {
      $is_reference = $field_type === 'entity_reference';
      FieldStorageConfig::create([
        'field_name' => $field_name,
        'type' => $field_type,
        'entity_type' => 'node',
        'cardinality' => $cardinality,
        'settings' => $is_reference ? ['target_type' => 'media'] : [],
      ])->save();
      FieldConfig::create([
        'field_name' => $field_name,
        'entity_type' => 'node',
        'bundle' => 'article',
        'label' => $field_name,
        'settings' => $is_reference ? [
          'handler' => 'default:media',
          'handler_settings' => ['target_bundles' => ['image' => 'image']],
        ] : [],
      ])->save();
    }
    $files = [];
    $media = [];
    $test_files = $this->getTestFiles('image');
    foreach ([0, 1, 2] as $i) {
      $files[$i] = File::create([
        // @phpstan-ignore-next-line
        'uri' => $test_files[$i]->uri,
      ]);
      $files[$i]->save();
      $media[$i] = Media::create([
        'bundle' => 'image',
        'name' => "Image $i",
        'field_media_image' => [['target_id' => $files[$i]->id(), 'alt' => "Alt $i"]],
      ]);
      $media[$i]->save();
    }
    $image_props = '{src↠src_with_alternate_widths,alt↠alt,width↠width,height↠height}';
    $link = static fn (string $expression): array => [
      'sourceType' => PropSource::EntityField->value,
      'expression' => $expression,
    ];
    $image_field_link = $link("ℹ︎␜entity:node:article␝field_image␞␟$image_props");
    $images_field_link = $link("ℹ︎␜entity:node:article␝field_images␞␟$image_props");
    $media_link = $link("ℹ︎␜entity:node:article␝field_media␞␟entity␜␜entity:media:image␝field_media_image␞␟$image_props");
    $medias_link = $link("ℹ︎␜entity:node:article␝field_medias␞␟entity␜␜entity:media:image␝field_media_image␞␟$image_props");
    $second_media_link = $link("ℹ︎␜entity:node:article␝field_medias␞1␟entity␜␜entity:media:image␝field_media_image␞␟$image_props");
    $image_host_values = [
      'type' => 'article',
      'title' => 'Image host',
      'field_image' => [['target_id' => $files[0]->id(), 'alt' => 'Image field alt']],
      'field_images' => [
        ['target_id' => $files[0]->id(), 'alt' => 'First image field alt'],
        ['target_id' => $files[1]->id(), 'alt' => 'Second image field alt'],
      ],
      'field_media' => [['target_id' => $media[0]->id()]],
      'field_medias' => [['target_id' => $media[1]->id()], ['target_id' => $media[2]->id()]],
    ];
    $image_host = Node::create($image_host_values);
    $image_component = 'sdc.canvas_test_sdc.image-required-with-example';
    $gallery_component = 'sdc.canvas_test_sdc.image-gallery';
    // Replaces a linked input and returns what is stored instead. A stored
    // value must evaluate to what the linked input evaluated to, and replacing
    // again must not change anything.
    $replace = function (string $component_id, string $prop_name, array $linked_input, Node $host_entity) use ($row, $create_list, $inputs_of): mixed {
      $uuid = '2a5b1f0e-3e68-4b0a-8d57-1b4a7a6f3c08';
      $list = $create_list([$row($uuid, $component_id, [$prop_name => $linked_input])]);
      $list->replaceLinkedInputsWithStaticValues($host_entity);
      $replaced = $list->getValue();
      $list->replaceLinkedInputsWithStaticValues($host_entity);
      self::assertSame($replaced, $list->getValue());
      $stored_input = $inputs_of($list, $uuid)[$prop_name];
      if (!isset($stored_input['sourceType'])) {
        /** @var array{sourceType: string, expression: string} $linked_input */
        $linked_source = PropSource::parse($linked_input);
        $component_source = Component::load($component_id)?->getComponentSource();
        self::assertInstanceOf(JsonSchemaPropsComponentSourceBase::class, $component_source);
        self::assertSame(
          $linked_source->evaluate($host_entity, is_required: FALSE)->value,
          $component_source->getDefaultStaticPropSource($prop_name, validate_prop_name: FALSE)->withValue($stored_input)->evaluate($host_entity, is_required: FALSE)->value,
        );
      }
      return $stored_input;
    };
    $file_id = static fn (int $i): int => (int) $files[$i]->id();
    $media_id = static fn (int $i): int => (int) $media[$i]->id();

    // The image components were generated when no media type existed: an image
    // prop is stored in an `image` field, which references a file.
    // - An image field stores the same.
    self::assertSame(
      ['target_id' => $file_id(0), 'alt' => 'Image field alt', 'width' => NULL, 'height' => NULL],
      $replace($image_component, 'image', $image_field_link, $image_host),
    );
    // - A media reference field leads to an image field, which stores the same.
    self::assertSame(
      ['target_id' => $file_id(0), 'alt' => 'Alt 0', 'width' => 40, 'height' => 20],
      $replace($image_component, 'image', $media_link, $image_host),
    );
    // - A single item of a multiple-cardinality media reference field leads to
    //   that media's image field.
    self::assertSame($file_id(2), $replace($image_component, 'image', $second_media_link, $image_host)['target_id']);
    // - An image URI prop is stored in an `image` field too: an image field
    //   linked through its URL stores the same.
    self::assertSame(
      ['target_id' => $file_id(0), 'alt' => 'Image field alt'],
      $replace('sdc.canvas_test_sdc.card-with-local-image', 'src', $link('ℹ︎␜entity:node:article␝field_image␞␟src_with_alternate_widths'), $image_host),
    );
    // - A multiple-cardinality image field gets copied item by item.
    self::assertSame(
      [
        ['target_id' => $file_id(0), 'alt' => 'First image field alt', 'width' => NULL, 'height' => NULL],
        ['target_id' => $file_id(1), 'alt' => 'Second image field alt', 'width' => NULL, 'height' => NULL],
      ],
      $replace($gallery_component, 'images', $images_field_link, $image_host),
    );

    // Regenerating the components now that a media type exists: an image prop
    // is stored in a media reference field.
    $this->generateComponentConfig();
    // - A media reference field stores the same.
    self::assertSame(['target_id' => $media_id(0)], $replace($image_component, 'image', $media_link, $image_host));
    // - A single item of a multiple-cardinality media reference field too.
    self::assertSame(['target_id' => $media_id(2)], $replace($image_component, 'image', $second_media_link, $image_host));
    // - A multiple-cardinality media reference field gets copied item by item.
    self::assertSame(
      [['target_id' => $media_id(1)], ['target_id' => $media_id(2)]],
      $replace($gallery_component, 'images', $medias_link, $image_host),
    );
    // - An image field references a file, not media: it falls back.
    self::assertSame(
      PropSource::DefaultRelativeUrl->value,
      $replace($image_component, 'image', $image_field_link, $image_host)['sourceType'],
    );
    // A user who may not access the referenced media never gets it copied.
    $this->setUpCurrentUser(permissions: ['access content']);
    self::assertSame(
      PropSource::DefaultRelativeUrl->value,
      $replace($image_component, 'image', $media_link, $image_host)['sourceType'],
    );
    // - A list in which one media the user may not access is not copied at all:
    //   evaluating the linked input is denied, so it falls back.
    $this->setUpCurrentUser(permissions: ['access content', 'view media']);
    $media[2]->setUnpublished()->save();
    $image_host = Node::create($image_host_values);
    self::assertSame(
      PropSource::DefaultRelativeUrl->value,
      $replace($gallery_component, 'images', $medias_link, $image_host)['sourceType'],
    );
  }

  /**
   * Tests that hydration doesn't break with component evolution.
   *
   * It must:
   * - Filter out props/slots removed from the active version.
   * - Provide the default value for props required in the active version that
   *   didn't exist before, or were not required and did not yet have a stored value.
   */
  public function testHydrationOnComponentEvolution(): void {
    $this->config('system.logging')->set('error_level', ERROR_REPORTING_DISPLAY_VERBOSE)->save();

    $test_code_component_id = 'evolution-test';
    $test_component_id = JsComponent::componentIdFromJavascriptComponentId($test_code_component_id);
    $js_component = JavaScriptComponent::create([
      'machineName' => $test_code_component_id,
      'name' => 'Evolution Test Component',
      'status' => TRUE,
      'props' => [
        'required_text' => [
          'title' => 'Required Text',
          'type' => 'string',
          'examples' => ['Required example'],
        ],
        'optional_text' => [
          'title' => 'Optional Text',
          'type' => 'string',
          'examples' => ['Optional example'],
        ],
        'removable_prop' => [
          'title' => 'Removable Prop',
          'type' => 'string',
          'examples' => ['Removable example'],
        ],
      ],
      'required' => ['required_text'],
      'slots' => [
        'main_slot' => [
          'title' => 'Main Slot',
          'examples' => ['<p>Main content</p>'],
        ],
        'removable_slot' => [
          'title' => 'Removable Slot',
          'examples' => ['<p>Removable content</p>'],
        ],
      ],
      'js' => [
        'original' => 'export default function() { return null; }',
        'compiled' => 'export default function() { return null; }',
      ],
      'css' => ['original' => '', 'compiled' => ''],
    ]);
    $js_component->save();

    $component = Component::load($test_component_id);
    $this->assertInstanceOf(ComponentInterface::class, $component);
    $original_version = $component->getActiveVersion();

    $item_list = self::staticallyCreateDanglingComponentTreeItemList(\Drupal::typedDataManager());
    $parent_uuid = (new Php())->generate();
    $main_slot_child_uuid = (new Php())->generate();
    $removable_slot_child_uuid = (new Php())->generate();
    $item_list->setValue([
      [
        'uuid' => $parent_uuid,
        'component_id' => $test_component_id,
        // `optional_text` omitted as it is optional, but will become required.
        'inputs' => [
          'required_text' => 'Required value',
          'removable_prop' => 'This prop will be removed',
        ],
      ],
      [
        'uuid' => $main_slot_child_uuid,
        'component_id' => 'sdc.canvas_test_sdc.my-cta',
        'inputs' => [
          'text' => 'Main slot child',
          'href' => 'https://example.com/main',
        ],
        'parent_uuid' => $parent_uuid,
        'slot' => 'main_slot',
      ],
      [
        'uuid' => $removable_slot_child_uuid,
        'component_id' => 'sdc.canvas_test_sdc.my-cta',
        'inputs' => [
          'text' => 'Removable slot child',
          'href' => 'https://example.com/removable',
        ],
        'parent_uuid' => $parent_uuid,
        'slot' => 'removable_slot',
      ],
    ]);
    self::assertCount(0, $item_list->validate(), (string) $item_list->validate());
    $stored_values = $item_list->getValue();
    self::assertSame($original_version, $stored_values[0]['component_version']);

    // Update the component: remove removable_prop and removable_slot and make
    // optional_text required (it was never provided, so validation will fail).
    $js_component = \Drupal::entityTypeManager()
      ->getStorage(JavaScriptComponent::ENTITY_TYPE_ID)
      ->loadUnchanged($test_code_component_id);
    self::assertInstanceOf(JavaScriptComponent::class, $js_component);
    $js_component->setProps([
      'required_text' => [
        'title' => 'Required Text',
        'type' => 'string',
        'examples' => ['Required example'],
      ],
      'optional_text' => [
        'title' => 'Optional Text',
        'type' => 'string',
        'examples' => ['Optional example'],
      ],
    ]);
    $js_component->set('required', [
      'required_text',
      'optional_text',
    ]);
    $js_component->set('slots', [
      'main_slot' => [
        'title' => 'Main Slot',
        'examples' => ['<p>Main content</p>'],
      ],
    ]);
    $js_component->save();

    $component = \Drupal::entityTypeManager()
      ->getStorage(Component::ENTITY_TYPE_ID)
      ->loadUnchanged($test_component_id);
    $this->assertInstanceOf(ComponentInterface::class, $component);
    $new_version = $component->getActiveVersion();
    $this->assertNotSame($original_version, $new_version);

    $hydrated_value = \Closure::bind(function () {
      return $this->getHydratedTree();
    }, $item_list, $item_list)();
    $tree = $hydrated_value->getTree();

    $this->assertArrayHasKey(ComponentTreeItemList::ROOT_UUID, $tree);
    $this->assertArrayHasKey($parent_uuid, $tree[ComponentTreeItemList::ROOT_UUID]);
    $hydrated_parent = $tree[ComponentTreeItemList::ROOT_UUID][$parent_uuid];
    $this->assertSame($test_component_id, $hydrated_parent['component']);

    $this->assertArrayHasKey('props', $hydrated_parent);
    $props = $hydrated_parent['props'];
    $this->assertArrayHasKey('required_text', $props);
    $this->assertArrayHasKey('removable_prop', $props, 'Removed prop kept but will be ignored by the component');
    // The optional_text prop has input and is the default value.
    $this->assertArrayHasKey('optional_text', $props);

    $this->assertArrayHasKey('slots', $hydrated_parent);
    $slots = $hydrated_parent['slots'];
    $this->assertArrayHasKey('main_slot', $slots);
    $this->assertIsArray($slots['main_slot']);
    $this->assertArrayHasKey($main_slot_child_uuid, $slots['main_slot']);
    $this->assertArrayHasKey('removable_slot', $slots, 'Removed slot kept but will be ignored by the component');

    $entity = Page::create([])->enforceIsNew(FALSE);
    $build = $item_list->toRenderable($entity);
    $this->render($build);

    // Prop validation fails because optional_text is now required but missing.
    // The error is caught by renderify and handled gracefully.
    $this->assertNoText('[canvas:evolution-test/optional_text] The property optional_text is required.');
  }

  /**
   * Tests rendering component trees whose children cannot be placed in a slot.
   *
   * Regression test for https://www.drupal.org/i/3590730. `::getHydratedValue()`
   * places each child in its parent's slot, which assumes the parent offers that
   * slot. Four scenarios break that assumption:
   * 1. The parent does not exist.
   * 2. The parent failed to hydrate, so it has no slots at all.
   * 3. The parent has no slots.
   * 4. The parent does not have the claimed slot.
   *
   * Scenarios 1, 3 and 4 violate the requirements for the columns storing the
   * tree structure, so they can only reach rendering if validation was
   * bypassed, such as by a custom update path or direct database manipulation.
   * Scenario 2 can also occur for a valid component tree, because hydration
   * depends on state outside it. Every tree below is rejected by validation.
   * Rendering must survive them anyway: the rest of the tree must still render,
   * and the unreachable child must never render.
   *
   * @legacy-covers ::getHydratedValue
   * @see docs/data-model.md#3.2.1
   */
  #[DataProvider('providerUnreachableChildren')]
  public function testToRenderableSurvivesUnreachableChildren(array $code_components, array $tree, ?string $expected_error_wrapper_uuid, array $expected_absent_uuids): void {
    foreach ($code_components as $machine_name => $slots) {
      JavaScriptComponent::create([
        'machineName' => $machine_name,
        'name' => $machine_name,
        'status' => TRUE,
        'props' => [
          'name' => [
            'title' => 'Name',
            'type' => 'string',
            'examples' => ['Example name'],
          ],
        ],
        'required' => ['name'],
        'slots' => $slots,
        'js' => ['original' => 'export default function() { return null; }', 'compiled' => 'export default function() { return null; }'],
        'css' => ['original' => '', 'compiled' => ''],
      ])->save();
    }

    $item_list = self::staticallyCreateDanglingComponentTreeItemList(\Drupal::typedDataManager());
    $item_list->setValue($tree);

    // Every one of these trees is invalid: validation is what normally prevents
    // them from being saved. Rendering must nonetheless not crash.
    self::assertNotEmpty($item_list->validate());

    $build = $item_list->toRenderable(Page::create(['title' => 'A page'])->enforceIsNew(FALSE), FALSE);
    $crawler = $this->crawlerForRenderArray($build);

    if ($expected_error_wrapper_uuid !== NULL) {
      self::assertCount(1, $crawler->filter(\sprintf('[data-component-uuid="%s"]:contains("Oops, something went wrong! Site admins have been notified.")', $expected_error_wrapper_uuid)));
    }
    foreach ($expected_absent_uuids as $absent_uuid) {
      self::assertCount(0, $crawler->filter(\sprintf('[data-component-uuid="%s"]', $absent_uuid)));
    }
    // Every unreachable child in these trees carries this text.
    self::assertCount(0, $crawler->filter(':contains("Unreachable")'));
  }

  /**
   * Data provider for ::testToRenderableSurvivesUnreachableChildren().
   */
  public static function providerUnreachableChildren(): \Generator {
    $parent_uuid = '2df42d3e-9b91-4b0f-9d1b-e1e6ecd5a001';
    $child_uuid = '2df42d3e-9b91-4b0f-9d1b-e1e6ecd5a002';
    $grandchild_uuid = '2df42d3e-9b91-4b0f-9d1b-e1e6ecd5a003';
    $slotted = ['description' => ['title' => 'Description', 'examples' => ['<p>Example description</p>']]];

    $unreachable_child = [
      'uuid' => $child_uuid,
      'component_id' => 'sdc.canvas_test_sdc.my-cta',
      'inputs' => ['text' => 'Unreachable', 'href' => 'https://example.com'],
      'parent_uuid' => $parent_uuid,
      'slot' => 'description',
    ];
    // Triggers \OutOfRangeException in ::getExplicitInput() because the prop
    // does not exist on this component's version.
    // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\GeneratedFieldExplicitInputUxComponentSourceBase::getDefaultStaticPropSource()
    $inputs_that_fail_to_hydrate = [
      'name' => 'Parent',
      'hydration_should_fail_on_this_non_existent_value' => TRUE,
    ];

    yield 'parent failed to hydrate' => [
      ['parent_that_fails_to_hydrate' => $slotted],
      [
        [
          'uuid' => $parent_uuid,
          'component_id' => JsComponent::componentIdFromJavascriptComponentId('parent_that_fails_to_hydrate'),
          'inputs' => $inputs_that_fail_to_hydrate,
        ],
        $unreachable_child,
      ],
      $parent_uuid,
      [$child_uuid],
    ];

    // The grandchild is nested inside the child before the child is discarded,
    // so discarding the child must take the grandchild with it.
    yield 'ancestor failed to hydrate, grandchild nested below' => [
      ['ancestor_that_fails_to_hydrate' => $slotted, 'intermediate_parent' => $slotted],
      [
        [
          'uuid' => $parent_uuid,
          'component_id' => JsComponent::componentIdFromJavascriptComponentId('ancestor_that_fails_to_hydrate'),
          'inputs' => $inputs_that_fail_to_hydrate,
        ],
        [
          'uuid' => $child_uuid,
          'component_id' => JsComponent::componentIdFromJavascriptComponentId('intermediate_parent'),
          'inputs' => ['name' => 'Intermediate'],
          'parent_uuid' => $parent_uuid,
          'slot' => 'description',
        ],
        [
          'uuid' => $grandchild_uuid,
          'component_id' => 'sdc.canvas_test_sdc.my-cta',
          'inputs' => ['text' => 'Unreachable', 'href' => 'https://example.com'],
          'parent_uuid' => $child_uuid,
          'slot' => 'description',
        ],
      ],
      $parent_uuid,
      [$child_uuid, $grandchild_uuid],
    ];

    yield 'parent does not exist' => [
      [],
      [$unreachable_child],
      NULL,
      [$child_uuid],
    ];

    // Every ComponentSource in Canvas that can omit the `slots` key is covered
    // by the next three cases. `BlockComponent` never has slots: it does not
    // implement `ComponentSourceWithSlotsInterface`. `JsComponent` and
    // `SingleDirectoryComponent` may have none. `Fallback` always sets a
    // `slots` key, so it cannot reach this.
    yield 'parent is a block component, which can never have slots' => [
      [],
      [
        [
          'uuid' => $parent_uuid,
          'component_id' => 'block.system_branding_block',
          'inputs' => [],
        ],
        $unreachable_child,
      ],
      NULL,
      [$child_uuid],
    ];

    yield 'parent is a code component without slots' => [
      ['parent_without_slots' => []],
      [
        [
          'uuid' => $parent_uuid,
          'component_id' => JsComponent::componentIdFromJavascriptComponentId('parent_without_slots'),
          'inputs' => ['name' => 'Parent'],
        ],
        $unreachable_child,
      ],
      NULL,
      [$child_uuid],
    ];

    yield 'parent is an SDC without slots' => [
      [],
      [
        [
          'uuid' => $parent_uuid,
          'component_id' => 'sdc.canvas_test_sdc.props-no-slots',
          'inputs' => ['heading' => 'Parent'],
        ],
        $unreachable_child,
      ],
      NULL,
      [$child_uuid],
    ];

    // Two mechanisms normally prevent this:
    // 1. The instance pins the component version it was saved with, so a slot
    //    removed afterwards still exists for that version.
    // 2. When the instance is updated to a version without that slot, the
    //    slot's children are removed along with it.
    // So reaching this requires a modification that bypassed validation, such
    // as a custom update path or direct database manipulation.
    // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentInstanceUpdater::update()
    yield 'parent does not have the claimed slot anymore' => [
      ['parent_with_other_slot' => $slotted],
      [
        [
          'uuid' => $parent_uuid,
          'component_id' => JsComponent::componentIdFromJavascriptComponentId('parent_with_other_slot'),
          'inputs' => ['name' => 'Parent'],
        ],
        ['slot' => 'no_longer_existing_slot'] + $unreachable_child,
      ],
      NULL,
      [$child_uuid],
    ];
  }

  /**
   * Tests rendering a component instance whose stored version does not exist.
   *
   * A component tree can reference a version of a component that the site's
   * copy of that component does not have: content templates are shipped as
   * config, and the stored version is a hash of the component's definition, so
   * any upstream change to the component invalidates the stored version. That
   * must not take down the rendering of the entire component tree.
   *
   * @see https://www.drupal.org/i/3547297
   */
  public function testHydrationWithNonExistentComponentVersion(): void {
    $this->config('system.logging')->set('error_level', ERROR_REPORTING_DISPLAY_VERBOSE)->save();

    $item_list = self::staticallyCreateDanglingComponentTreeItemList(\Drupal::typedDataManager());
    $container_uuid = (new Php())->generate();
    $child_uuid = (new Php())->generate();
    $grandchild_uuid = (new Php())->generate();
    $sibling_uuid = (new Php())->generate();
    $item_list->setValue([
      // A container component instance storing a version that this component
      // does not have.
      [
        'uuid' => $container_uuid,
        'component_id' => 'sdc.canvas_test_sdc.props-slots',
        'component_version' => 'deadbeefdeadbeef',
        'inputs' => [
          'heading' => 'Broken container',
        ],
      ],
      // A child of that container, which hence cannot be rendered either…
      [
        'uuid' => $child_uuid,
        'component_id' => 'sdc.canvas_test_sdc.props-slots',
        'inputs' => [
          'heading' => 'Child of the broken container',
        ],
        'parent_uuid' => $container_uuid,
        'slot' => 'the_body',
      ],
      // … and neither can its own child.
      [
        'uuid' => $grandchild_uuid,
        'component_id' => 'sdc.canvas_test_sdc.my-cta',
        'inputs' => [
          'text' => 'Grandchild of the broken container',
          'href' => 'https://example.com/grandchild',
        ],
        'parent_uuid' => $child_uuid,
        'slot' => 'the_body',
      ],
      // A sibling at the root, which must still render.
      [
        'uuid' => $sibling_uuid,
        'component_id' => 'sdc.canvas_test_sdc.my-cta',
        'inputs' => [
          'text' => 'Unaffected sibling',
          'href' => 'https://example.com/sibling',
        ],
      ],
    ]);

    // The component instance with the unavailable version is the only one left
    // at the root, next to its unaffected sibling: the subtree nested in its
    // slots is dropped rather than promoted to the root.
    $tree = \Closure::bind(fn () => $this->getHydratedTree(), $item_list, $item_list)()->getTree();
    $this->assertSame(
      [$container_uuid, $sibling_uuid],
      \array_keys($tree[ComponentTreeItemList::ROOT_UUID]),
    );

    $entity = Page::create([])->enforceIsNew(FALSE);
    $build = $item_list->toRenderable($entity);

    // The fallback carries the failing component's cache tag, so that fixing
    // that component invalidates the fallback rather than leaving it stale.
    $this->assertContains(
      'config:canvas.component.sdc.canvas_test_sdc.props-slots',
      CacheableMetadata::createFromRenderArray($build[ComponentTreeItemList::ROOT_UUID][$container_uuid])->getCacheTags(),
    );

    $this->render($build);

    // The component instance with the unavailable version degrades to the
    // standard per-component fallback…
    $this->assertText('OutOfRangeException occurred during rendering of component ' . $container_uuid);
    $this->assertText('The requested version `deadbeefdeadbeef` is not available.');
    // … nothing of its dropped subtree is rendered…
    $this->assertNoText('Child of the broken container');
    $this->assertNoText('Grandchild of the broken container');
    // … and the rest of the component tree renders unaffected.
    $this->assertText('Unaffected sibling');
  }

}
