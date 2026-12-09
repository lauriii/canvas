<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\Plugin\Canvas\ComponentSource;

// cspell:ignore gitane

use Drupal\canvas\Block\BlockManagerDecorator;
use Drupal\canvas\Controller\ApiConfigControllers;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\ComponentInterface;
use Drupal\canvas\Entity\Page;
use Drupal\canvas\Plugin\Canvas\ComponentSource\BlockComponent;
use Drupal\canvas\Plugin\Canvas\ComponentSource\BlockComponentDiscovery;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItem;
use Drupal\canvas_test_block\Plugin\Block\CanvasTestBlockInputNone;
use Drupal\canvas_test_block\Plugin\Block\CanvasTestBlockInputSchemaChangePoc;
use Drupal\canvas_test_block\Plugin\Block\CanvasTestBlockInputTranslatability;
use Drupal\canvas_test_block\Plugin\Block\CanvasTestBlockInputValidatable;
use Drupal\canvas_test_block\Plugin\Block\CanvasTestBlockInputValidatableCrash;
use Drupal\canvas_test_block\Plugin\Block\CanvasTestBlockOptionalContexts;
use Drupal\canvas_test_block_form\Plugin\Block\CanvasTestBlockForm;
use Drupal\Core\Block\BlockManagerInterface;
use Drupal\Core\Cache\CacheableMetadata;
use Drupal\Core\Config\ConfigFactoryInterface;
use Drupal\Core\Config\TypedConfigManagerInterface;
use Drupal\Core\DependencyInjection\ContainerBuilder;
use Drupal\Core\Entity\EntityInterface;
use Drupal\Core\Extension\ModuleInstallerInterface;
use Drupal\Core\Extension\ThemeInstallerInterface;
use Drupal\Core\Form\Exception\BrokenPostRequestException;
use Drupal\node\Entity\Node;
use Drupal\system\Entity\Menu;
use Drupal\Tests\canvas\Kernel\BrokenBlockManager;
use Drupal\Tests\canvas\Kernel\BrokenPluginManagerInterface;
use Drupal\Tests\canvas\Traits\BlockComponentTreeTestTrait;
use Drupal\user\Entity\User;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Depends;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Component\Validator\ConstraintViolationInterface;

/**
 * Tests Drupal\canvas\Plugin\Canvas\ComponentSource\BlockComponent.
 *
 * @phpstan-import-type ComponentConfigEntityId from \Drupal\canvas\Entity\Component
 * @legacy-covers \Drupal\canvas\Plugin\Canvas\ComponentSource\BlockComponentDiscovery
 */
#[RunTestsInSeparateProcesses]
#[CoversClass(BlockComponent::class)]
#[Group('canvas')]
#[Group('canvas_component_sources')]
final class BlockComponentTest extends ComponentSourceTestBase {

  /**
   * {@inheritdoc}
   *
   * 6 additional Block Component config entities due to the additional modules.
   */
  protected int $expectedDefaultComponentInstallCount = self::DEFAULT_COMPONENT_INSTALL_COUNT + 6;

  use BlockComponentTreeTestTrait;

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'canvas_test_block',
    'node',
  ];

  /**
   * {@inheritdoc}
   */
  public function setUp(): void {
    parent::setUp();
    // Set up a test user "bob".
    $this->setUpCurrentUser(['name' => 'bob', 'uid' => 2]);
  }

  /**
   * All test module blocks must either have a Component or a reason why not.
   *
   * @legacy-covers \Drupal\canvas\Plugin\Canvas\ComponentSource\BlockComponentDiscovery::discover
   * @legacy-covers \Drupal\canvas\Plugin\Canvas\ComponentSource\BlockComponentDiscovery::checkRequirements
   */
  public function testDiscovery(): array {
    $components = Component::loadMultiple();
    foreach ($components as $component) {
      if ($component->getComponentSource() instanceof BlockComponent) {
        if (\in_array($component->get('source_local_id'), BlockComponentDiscovery::BLOCKS_TO_KEEP_ENABLED, TRUE)) {
          self::assertTrue($component->status());
        }
      }
    }

    $this->assertCount($this->expectedDefaultComponentInstallCount, Component::loadMultiple());

    // Some Block Components may already be discovered at this point due to the
    // BlockManagerDecorator reacting to earlier block definition cache clears.
    self::assertSame([
      'block.canvas_test_block_input_invalid_default' => [
        'Block plugin has invalid default setting "crash": This value should be of the correct primitive type.',
      ],
      'block.canvas_test_block_input_unvalidatable' => [
        'Block plugin settings must opt into strict validation. Use the FullyValidatable constraint. See https://www.drupal.org/node/3404425',
      ],
      'block.canvas_test_block_requires_contexts' => [
        'Block plugins that require context values are not supported.',
      ],
    ], $this->findIneligibleComponents(BlockComponent::SOURCE_PLUGIN_ID, 'canvas_test_block'));
    $auto_created_components = $this->findCreatedComponentConfigEntities(BlockComponent::SOURCE_PLUGIN_ID, 'canvas_test_block');
    self::assertSame([
      'block.canvas_test_block_input_none',
      'block.canvas_test_block_input_schema_change_poc',
      BlockComponent::SOURCE_PLUGIN_ID . '.' . CanvasTestBlockInputTranslatability::PLUGIN_ID,
      'block.canvas_test_block_input_validatable',
      'block.canvas_test_block_input_validatable_crash',
      'block.canvas_test_block_optional_contexts',
    ], $auto_created_components);

    // Trigger component generation, as if the test module was just installed.
    // Due to BlockManagerDecorator, this should result in zero extra Block
    // Components being discovered.
    $this->generateComponentConfig();
    // Minus two: the shipped "Page content" and empty slot markers are not
    // block components.
    $this->assertCount($this->expectedDefaultComponentInstallCount - 2, \array_filter(
      Component::loadMultiple(),
      static function (EntityInterface $component) {
        \assert($component instanceof Component);
        return $component->get('source') === BlockComponent::SOURCE_PLUGIN_ID;
      }
    ));

    return array_combine($auto_created_components, $auto_created_components);
  }

  /**
   * Tests the 'default_settings' generated for the eligible Block plugins.
   */
  #[Depends('testDiscovery')]
  public function testSettings(array $component_ids): void {
    self::assertSame([
      'block.canvas_test_block_input_none' => [
        'default_settings' => [
          'id' => 'canvas_test_block_input_none',
          'label' => 'Test block with no settings.',
          'label_display' => '0',
          'provider' => 'canvas_test_block',
        ],
      ],
      'block.canvas_test_block_input_schema_change_poc' => [
        'default_settings' => [
          'id' => 'canvas_test_block_input_schema_change_poc',
          'label' => 'Test block for Input Schema Change POC.',
          'label_display' => '0',
          'provider' => 'canvas_test_block',
          'foo' => 'bar',
        ],
      ],
      BlockComponent::SOURCE_PLUGIN_ID . '.' . CanvasTestBlockInputTranslatability::PLUGIN_ID => [
        'default_settings' => [
          'id' => CanvasTestBlockInputTranslatability::PLUGIN_ID,
          'label' => 'Canvas Test Block for testing input translatability',
          'label_display' => '0',
          'provider' => 'canvas_test_block',
          ...CanvasTestBlockInputTranslatability::DEFAULT_CONFIGURATION,
        ],
      ],
      'block.canvas_test_block_input_validatable' => [
        'default_settings' => [
          'id' => 'canvas_test_block_input_validatable',
          'label' => 'Test Block with settings',
          'label_display' => '0',
          'provider' => 'canvas_test_block',
          // This block has a single setting.
          'name' => 'Canvas',
        ],
      ],
      'block.canvas_test_block_input_validatable_crash' => [
        'default_settings' => [
          'id' => 'canvas_test_block_input_validatable_crash',
          'label' => "Test Block with settings, crashes when 'crash' setting is TRUE",
          'label_display' => '0',
          'provider' => 'canvas_test_block',
          // This block has two settings.
          'name' => 'Canvas',
          'crash' => FALSE,
        ],
      ],
      'block.canvas_test_block_optional_contexts' => [
        'default_settings' => [
          'id' => 'canvas_test_block_optional_contexts',
          'label' => 'Test Block with optional contexts',
          'label_display' => '0',
          'provider' => 'canvas_test_block',
        ],
      ],
    ], $this->getAllSettings($component_ids));
  }

  /**
   * Tests get referenced plugin class.
   *
   * @param array<ComponentConfigEntityId> $component_ids
   *
   * @legacy-covers ::getReferencedPluginClass
   */
  #[Depends('testDiscovery')]
  public function testGetReferencedPluginClass(array $component_ids): void {
    self::assertSame([
      'block.canvas_test_block_input_none' => CanvasTestBlockInputNone::class,
      'block.canvas_test_block_input_schema_change_poc' => CanvasTestBlockInputSchemaChangePoc::class,
      BlockComponent::SOURCE_PLUGIN_ID . '.' . CanvasTestBlockInputTranslatability::PLUGIN_ID => CanvasTestBlockInputTranslatability::class,
      'block.canvas_test_block_input_validatable' => CanvasTestBlockInputValidatable::class,
      'block.canvas_test_block_input_validatable_crash' => CanvasTestBlockInputValidatableCrash::class,
      'block.canvas_test_block_optional_contexts' => CanvasTestBlockOptionalContexts::class,
    ], $this->getReferencedPluginClasses($component_ids));
  }

  /**
   * Tests component id from block plugin id.
   *
   * @legacy-covers \Drupal\canvas\Plugin\Canvas\ComponentSource\BlockComponentDiscovery::getComponentConfigEntityId
   */
  #[TestWith(["foo", "block.foo"])]
  #[TestWith(["system_menu_block:footer", "block.system_menu_block.footer"])]
  public function testComponentIdFromBlockPluginId(string $input, string $expected_output): void {
    self::assertSame($expected_output, BlockComponentDiscovery::getComponentConfigEntityId($input));
  }

  /**
   * Tests render component live.
   *
   * @param array<ComponentConfigEntityId> $component_ids
   *
   * @legacy-covers ::renderComponent
   */
  #[Depends('testDiscovery')]
  public function testRenderComponentLive(array $component_ids): void {
    $this->assertNotEmpty($component_ids);
    $rendered = $this->renderComponentsLive(
      $component_ids,
      get_default_input: fn (Component $component) => [BlockComponent::EXPLICIT_INPUT_NAME => $component->getSettings()['default_settings']],
    );

    $default_render_cache_contexts = [
      'languages:language_interface',
      'theme',
      'user.permissions',
    ];
    $default_cacheability = (new CacheableMetadata())
      ->setCacheContexts($default_render_cache_contexts);
    $this->assertEquals([
      'block.canvas_test_block_input_none' => [
        'html' => <<<HTML
<div id="block-some-uuid">


      <div>Hello bob, from Canvas!</div>
  </div>

HTML,
        'cacheability' => (clone $default_cacheability)
          // @phpstan-ignore-next-line
          ->addCacheableDependency(User::load(2))
          ->setCacheContexts([
            'languages:language_interface',
            'theme',
            'user',
            'user.permissions',
          ]),
        'attachments' => [],
      ],
      'block.canvas_test_block_input_schema_change_poc' => [
        'html' => <<<HTML
<div id="block-some-uuid--2">


      Current foo value: bar
  </div>

HTML,
        'cacheability' => $default_cacheability,
        'attachments' => [],
      ],
      BlockComponent::SOURCE_PLUGIN_ID . '.' . CanvasTestBlockInputTranslatability::PLUGIN_ID => [
        'html' => <<<HTML
<div id="block-some-uuid--3">


      First bar: Gitane
  </div>

HTML,
        'cacheability' => $default_cacheability,
        'attachments' => [],
      ],
      'block.canvas_test_block_input_validatable' => [
        'html' => <<<HTML
<div id="block-some-uuid--4">


      <div>Hello, Canvas!</div>
  </div>

HTML,
        'cacheability' => $default_cacheability,
        'attachments' => [],
      ],
      'block.canvas_test_block_input_validatable_crash' => [
        'html' => <<<HTML
<div id="block-some-uuid--5">


      <div>Hello, Canvas!</div>
  </div>

HTML,
        'cacheability' => $default_cacheability,
        'attachments' => [],
      ],
      'block.canvas_test_block_optional_contexts' => [
        'html' => <<<HTML
<div id="block-some-uuid--6">


      Test Block with optional context value: @todo in https://www.drupal.org/i/3485502
  </div>

HTML,
        'cacheability' => $default_cacheability,
        'attachments' => [],
      ],
    ], $rendered);
  }

  /**
   * {@inheritdoc}
   */
  public static function getExpectedClientSideInfo(): array {
    return [
      'block.canvas_test_block_input_none' => [
        'expected_output_selectors' => ['div:contains("Hello bob, from Canvas!")'],
      ],
      'block.canvas_test_block_input_schema_change_poc' => [
        'expected_output_selectors' => ['div:contains("Current foo value: bar")'],
      ],
      BlockComponent::SOURCE_PLUGIN_ID . '.' . CanvasTestBlockInputTranslatability::PLUGIN_ID => [
        'expected_output_selectors' => ['div:contains("First bar: Gitane")'],
      ],
      'block.canvas_test_block_input_validatable' => [
        'expected_output_selectors' => ['div:contains("Hello, Canvas!")'],
      ],
      'block.canvas_test_block_input_validatable_crash' => [
        'expected_output_selectors' => ['div:contains("Hello, Canvas!")'],
      ],
      'block.canvas_test_block_optional_contexts' => [
        'expected_output_selectors' => ['div:contains("Test Block with optional context value: @todo in https://www.drupal.org/i/3485502")'],
      ],
    ];
  }

  /**
   * Tests get explicit input.
   *
   * @legacy-covers ::getExplicitInput
   */
  #[DataProvider('getValidTreeTestCases')]
  public function testGetExplicitInput(array $componentItemValue): void {
    $this->generateComponentConfig();

    $this->installEntitySchema('node');
    $this->container->get(ModuleInstallerInterface::class)->install(['canvas_test_config_node_article']);
    $node = Node::create([
      'title' => 'Test node',
      'type' => 'article',
      'field_canvas_test' => $componentItemValue,
    ]);
    self::assertEntityIsValid($node);
    $node->save();
    $canvas_field_item = $node->field_canvas_test[0];
    $this->assertInstanceOf(ComponentTreeItem::class, $canvas_field_item);

    $component = $canvas_field_item->getComponent();
    \assert($component instanceof Component);

    $explicit = $component->getComponentSource()->getExplicitInput($canvas_field_item->getUuid(), $canvas_field_item);
    $componentSettings = $explicit;
    $componentSettingsOriginal = $componentItemValue[0]['inputs'];

    $this->assertSame($componentSettingsOriginal, $componentSettings);
  }

  /**
   * A component that crashes while building its preview must not break listing.
   *
   * The crash must stay contained to the one component: the listing keeps
   * working and flags that component as broken, instead of returning a 500 that
   * hides every component.
   *
   * @see \Drupal\canvas\Entity\Component::normalizeForClientSide()
   */
  public function testCrashingPreviewDoesNotBreakComponentList(): void {
    // Enable the themes the preview needs, and set the default.
    $this->container->get(ThemeInstallerInterface::class)->install(['stark', 'canvas_stark']);
    $this->container->get(ConfigFactoryInterface::class)->getEditable('system.theme')->set('default', 'stark')->save();
    $this->setUpCurrentUser(permissions: [Page::CREATE_PERMISSION, Page::EDIT_PERMISSION]);
    $this->generateComponentConfig();

    // Make this block crash while building its preview.
    // @see \Drupal\canvas_test_block\Plugin\Block\CanvasTestBlockInputValidatableCrash::build()
    CanvasTestBlockInputValidatableCrash::$forceCrash = TRUE;

    // Listing every component must still succeed.
    $response = \Drupal::classResolver(ApiConfigControllers::class)->list(Component::ENTITY_TYPE_ID);
    $list = \json_decode((string) $response->getContent(), TRUE, flags: \JSON_THROW_ON_ERROR);

    // The crashing component is flagged broken instead of taking down the whole
    // response…
    self::assertArrayHasKey('block.canvas_test_block_input_validatable_crash', $list);
    self::assertTrue($list['block.canvas_test_block_input_validatable_crash']['broken']);
    self::assertStringContainsString('Component failed to render', $list['block.canvas_test_block_input_validatable_crash']['default_markup']);

    // …and the other components stay present and usable.
    self::assertArrayHasKey('block.canvas_test_block_input_none', $list);
    self::assertFalse($list['block.canvas_test_block_input_none']['broken']);
  }

  /**
   * Core's form AJAX guard must reach the kernel instead of becoming markup.
   *
   * Containing a crashed component is right, but this exception is flow
   * control: rendering it into the page answers "200 OK" and caches the
   * failure, and FormAjaxSubscriber never gets to answer it.
   *
   * @see \Drupal\canvas\Element\RenderSafeComponentContainer::renderComponent()
   */
  public function testFlowControlExceptionIsNotSwallowed(): void {
    $this->setUpCurrentUser(permissions: ['view media']);
    $component_tree = $this->generateCrashTestDummyComponentTree(
      'block.canvas_test_block_input_validatable_crash',
      [
        'label' => 'crash dummy',
        'label_display' => '0',
        'name' => 'Canvas',
        'crash' => FALSE,
      ],
    );
    // @see \Drupal\canvas_test_block\Plugin\Block\CanvasTestBlockInputValidatableCrash::build()
    CanvasTestBlockInputValidatableCrash::$crashWith = new BrokenPostRequestException(1024, 'Intentional test exception.');
    try {
      $this->expectException(BrokenPostRequestException::class);
      $this->expectExceptionMessage('Intentional test exception.');
      $build = $component_tree->toRenderable(Page::create(['title' => 'A page']), FALSE);
      $this->crawlerForRenderArray($build);
    }
    finally {
      CanvasTestBlockInputValidatableCrash::$crashWith = NULL;
    }
  }

  public static function providerRenderComponentFailure(): \Generator {
    $block_settings = [
      'label' => 'crash dummy',
      'label_display' => '0',
      'name' => 'Canvas',
    ];

    yield "Block with valid props, without exception" => [
      'component_id' => 'block.canvas_test_block_input_validatable_crash',
      'inputs' => [
        'crash' => FALSE,
      ] + $block_settings,
      'expected_validation_errors' => [],
      'expected_exception' => NULL,
      'expected_output_selector' => \sprintf('[id*="block-%s"]:contains("Hello, Canvas!")', static::UUID_CRASH_TEST_DUMMY),
    ];

    // @todo Add a "hydration exception" test case in https://www.drupal.org/i/3524399

    yield "Block with valid props, with exception" => [
      'component_id' => 'block.canvas_test_block_input_validatable_crash',
      'inputs' => [
        'crash' => TRUE,
      ] + $block_settings,
      'expected_validation_errors' => [],
      'expected_exception' => [
        'class' => \Exception::class,
        'message' => "Intentional test exception.",
      ],
      'expected_output_selector' => NULL,
    ];
  }

  /**
   * Tests calculate dependencies.
   *
   * @legacy-covers ::calculateDependencies
   */
  #[Depends('testDiscovery')]
  public function testCalculateDependencies(array $component_ids): void {
    // Note: the module providing the Block plugin is depended upon directly.
    // @see \Drupal\canvas\Entity\Component::$provider
    $dependencies = ['module' => ['canvas_test_block']];
    self::assertSame([
      'block.canvas_test_block_input_none' => $dependencies,
      'block.canvas_test_block_input_schema_change_poc' => $dependencies,
      BlockComponent::SOURCE_PLUGIN_ID . '.' . CanvasTestBlockInputTranslatability::PLUGIN_ID => $dependencies,
      'block.canvas_test_block_input_validatable' => $dependencies,
      'block.canvas_test_block_input_validatable_crash' => $dependencies,
      'block.canvas_test_block_optional_contexts' => $dependencies,
    ], $this->callSourceMethodForEach('calculateDependencies', $component_ids));
  }

  protected function createAndSaveInUseComponentForFallbackTesting(): ComponentInterface {
    $this->generateComponentConfig();
    /** @var \Drupal\canvas\Entity\ComponentInterface */
    return Component::load('block.system_menu_block.footer');
  }

  protected function createAndSaveUnusedComponentForFallbackTesting(): ComponentInterface {
    /** @var \Drupal\canvas\Entity\ComponentInterface */
    return Component::load('block.system_menu_block.admin');
  }

  protected static function getPropsForComponentFallbackTesting(): array {
    return [
      'label' => 'Main navigation',
      'label_display' => '0',
      'level' => 1,
      'depth' => NULL,
      'expand_all_items' => TRUE,
    ];
  }

  protected function deleteConfigAndTriggerComponentFallback(ComponentInterface $used_component, ComponentInterface $unused_component): void {
    $menu = Menu::load('footer');
    \assert($menu instanceof Menu);
    $menu->delete();

    $menu = Menu::load('admin');
    \assert($menu instanceof Menu);
    $menu->delete();
  }

  protected function recoverComponentFallback(ComponentInterface $component): void {
    $menu = Menu::create([
      'id' => 'footer',
      'label' => 'Footer',
      'description' => 'Site information links',
    ]);
    $menu->save();
    $this->generateComponentConfig();
  }

  /**
   * Tests dependency update.
   *
   * @legacy-covers \Drupal\canvas\Plugin\Canvas\ComponentSource\BlockComponentDiscovery::computeCurrentComponentMetadata
   */
  public function testDependencyUpdate(): void {
    $this->generateComponentConfig();

    $config = 'canvas.component.block.system_menu_block.footer';
    $this->assertSame('Footer', $this->config($config)->get('label'));

    $menu = Menu::load('footer');
    \assert($menu instanceof Menu);
    $label = 'Old footer menu';
    $menu->set('label', $label)->save();

    $this->generateComponentConfig();

    $this->assertSame($label, $this->config($config)->get('label'));
  }

  public function testVersionDeterminability(): void {
    $this->generateComponentConfig();
    $original_component = Component::load('block.canvas_test_block_input_validatable');
    \assert($original_component instanceof Component);
    $original_version = $original_component->getActiveVersion();

    // Trigger an alter to the schema which should result in a new version as
    // validation may make previous versions no longer valid.
    // @see \Drupal\canvas_test_block\Hook\CanvasTestBlockHooks::configSchemaInfoAlter
    \Drupal::keyValue('canvas_test_block')->set('i_can_haz_alter?', TRUE);
    \Drupal::service(TypedConfigManagerInterface::class)->clearCachedDefinitions();
    $this->generateComponentConfig();

    $new_component = Component::load('block.canvas_test_block_input_validatable');
    \assert($new_component instanceof Component);

    $new_version = $new_component->getActiveVersion();
    self::assertNotEquals($new_version, $original_version);
  }

  protected function createAndSaveInUseComponentForUninstallValidationTesting(): ComponentInterface {
    $this->enableModules(['help']);
    $this->generateComponentConfig();
    /** @var \Drupal\canvas\Entity\ComponentInterface */
    return Component::load('block.canvas_test_block_input_none');
  }

  protected function createAndSaveUnusedComponentForUninstallValidationTesting(): ComponentInterface {
    /** @var \Drupal\canvas\Entity\ComponentInterface */
    return Component::load('block.help_block');
  }

  protected function getAllowedModuleForUninstallValidatorTesting(): string {
    return 'help';
  }

  protected function getNotAllowedModuleForUninstallValidatorTesting(): string {
    return 'canvas_test_block';
  }

  public function testBlockFormValidationAndSubmit(): void {
    $this->enableModules(['canvas_test_block_form']);
    $this->generateComponentConfig();
    $this->installEntitySchema(Page::ENTITY_TYPE_ID);
    $page1 = Page::create(['title' => 'Forever, feels like never']);
    $page1->save();
    $page2 = Page::create(['title' => 'Chatter']);
    $page2->save();
    $component = Component::load('block.' . CanvasTestBlockForm::PLUGIN_ID);
    \assert($component instanceof ComponentInterface);
    $source = $component->getComponentSource();
    \assert($source instanceof BlockComponent);
    $uuid = '07875b1b-b68c-4b90-955c-d6136ff8af93';
    // @phpstan-ignore-next-line
    $input = $source->clientModelToInput($uuid, $component, [
      // Behavior when component is first added to the layout.
      // @see addNewComponentToLayout AppThunk in layoutModelSlice.ts
      'resolved' => [],
    ], NULL);
    self::assertSame([
      'label' => 'Test block form',
      // This confusingly isn't a boolean, because that what its config schema dictates.
      // @see `type: block_settings`
      // @todo Remove after https://drupal.org/i/2544708 is fixed.
      // @see \Drupal\canvas_test_block_form\Plugin\Block\CanvasTestBlockForm::blockSubmit
      'label_display' => '0',
      'multiplier' => 0,
      // @see \Drupal\canvas_test_block_form\Plugin\Block\CanvasTestBlockForm::defaultConfiguration
      'canvas_page' => 0,
    ], $input);
    // @phpstan-ignore-next-line
    $input = $source->clientModelToInput($uuid, $component, [
      'resolved' => [
        'canvas_page' => \sprintf('%s (%d)', $page1->label(), $page1->id()),
      ],
    ], NULL);
    // Confirm that block validation and submit methods are called.
    self::assertEquals([
      'canvas_page' => $page1->id(),
      'label' => 'Test block form',
      // This confusingly isn't a boolean, because that what its config schema dictates.
      // @see `type: block_settings`
      // @todo Remove after https://drupal.org/i/2544708 is fixed.
      'label_display' => '0',
      // @see \Drupal\canvas_test_block_form\Plugin\Block\CanvasTestBlockForm::blockSubmit
      'multiplier' => 3,
    ], $input);
    // Integer inputs conform to `type: block.settings.canvas_test_block_form`:
    // they are stored as integers, not strings.
    // @see https://www.drupal.org/project/canvas/issues/3541125
    self::assertSame((int) $page1->id(), $input['canvas_page']);
    self::assertIsInt($input['multiplier']);

    // Confirm that validation errors from submitting the block plugin are
    // stored in the auto-save manager for a subsequent validation step.
    // @phpstan-ignore-next-line
    $input = $source->clientModelToInput($uuid, $component, [
      'resolved' => [
        'canvas_page' => \sprintf('%s (%d)', $page2->label(), $page2->id()),
      ],
    ], NULL);
    $violations = $source->validateComponentInput($input, $uuid, NULL);
    $violationMap = \array_map(static fn(ConstraintViolationInterface $violation) => \sprintf('%s:%s', $violation->getPropertyPath(), $violation->getMessage()), \iterator_to_array($violations));
    self::assertCount(2, $violations, \implode(', ', $violationMap));
    self::assertEquals([
      'inputs.canvas_page:This value should be of the correct primitive type.',
      'inputs.canvas_page:You better call me on the phone',
    ], $violationMap);

    // Test that the violation error bubbles to a parent entity.
    $page3 = Page::create(['title' => 'Glitter shot']);
    $page3->set('components', [
      [
        'uuid' => '922b4cbd-4b99-46ce-a253-ff80f8560e9d',
        'component_id' => 'block.' . CanvasTestBlockForm::PLUGIN_ID,
        'inputs' => [
          'label' => 'Page',
          'label_display' => '0',
          'multiplier' => 0,
          'canvas_page' => 0,
        ],
      ],
    ]);
    $item = $page3->get('components')->first();
    \assert($item instanceof ComponentTreeItem);
    $component = $item->getComponent();
    \assert($component instanceof Component);
    $source = $component->getComponentSource();
    \assert($source instanceof BlockComponent);
    // Simulate submitting invalid input.
    $item->setInput(
      // @phpstan-ignore-next-line
      $source->clientModelToInput('922b4cbd-4b99-46ce-a253-ff80f8560e9d', $component, [
        'resolved' => [
          'canvas_page' => 'There is no such place',
        ],
      ], $page3)
    );
    $violations = $page3->validate();
    $violationMap = \array_map(static fn(ConstraintViolationInterface $violation) => \sprintf('%s:%s', $violation->getPropertyPath(), $violation->getMessage()), \iterator_to_array($violations));
    self::assertCount(2, $violations, \implode(', ', $violationMap));
    self::assertEquals([
      "components.0.inputs.canvas_page:This value should be of the correct primitive type.",
      'components.0.inputs.canvas_page:There are no pages matching "There is no such place".',
    ], $violationMap);
  }

  /**
   * Integer block settings must be stored as integers, not strings.
   *
   * The client sends the settings form's raw values, which for integer inputs
   * (e.g. a menu block's `level` and `depth`, submitted through `select`
   * elements) are strings. These must be cast to the config-schema type before
   * being stored, matching a saved Block config entity.
   *
   * @legacy-covers ::clientModelToInput
   * @see https://www.drupal.org/project/canvas/issues/3541125
   */
  public function testIntegerInputsAreStoredAsIntegers(): void {
    $this->generateComponentConfig();
    $component = Component::load('block.system_menu_block.admin');
    \assert($component instanceof ComponentInterface);
    $source = $component->getComponentSource();
    \assert($source instanceof BlockComponent);
    $uuid = '0ad04f78-0cb9-4634-9419-6091d1fb4376';
    // @phpstan-ignore-next-line
    $input = $source->clientModelToInput($uuid, $component, [
      'resolved' => [
        // Strings, as sent by the client from the settings form.
        'level' => '1',
        'depth' => '3',
        'expand_all_items' => TRUE,
        'label' => 'Administration',
        'label_display' => '0',
      ],
    ], NULL);
    self::assertSame([
      'label' => 'Administration',
      'label_display' => '0',
      'level' => 1,
      'depth' => 3,
      'expand_all_items' => TRUE,
    ], $input);
    self::assertCount(0, $source->validateComponentInput($input, $uuid, NULL));

    // A NULL value (a menu block's "Unlimited" depth, its default) must be
    // preserved as NULL, not coerced to 0: casting to 0 would violate the
    // block's `MenuLinkDepth` (min 1) constraint and make a previously valid,
    // saveable menu block fail validation.
    // @phpstan-ignore-next-line
    $input = $source->clientModelToInput($uuid, $component, [
      'resolved' => [
        'level' => '2',
        'depth' => NULL,
        'expand_all_items' => FALSE,
        'label' => 'Administration',
        'label_display' => '0',
      ],
    ], NULL);
    self::assertSame([
      'label' => 'Administration',
      'label_display' => '0',
      'level' => 2,
      'depth' => NULL,
      'expand_all_items' => FALSE,
    ], $input);
    self::assertCount(0, $source->validateComponentInput($input, $uuid, NULL));
  }

  protected function triggerBrokenComponent(ComponentInterface $component): BrokenPluginManagerInterface {
    $decorator = \Drupal::service(BlockManagerInterface::class);
    \assert($decorator instanceof BlockManagerDecorator);
    /** @var \Drupal\Tests\canvas\Kernel\BrokenPluginManagerInterface */
    return (new \ReflectionProperty($decorator, 'decorated'))->getValue($decorator);
  }

  public function alter(ContainerBuilder $container): void {
    // Swap in the broken version of this class.
    // @see ::triggerBrokenComponent()
    // @see ::testIsBroken()
    $container->getDefinition('plugin.manager.block')->setClass(BrokenBlockManager::class);
  }

  protected function getExpectedVerboseErrorMessage(): string {
    return 'This block is broken or missing.';
  }

  public static function providerSymmetricallyTranslatableComponentInstanceScenarios(string $host_entity_type_id): \Generator {
    yield 'common scenario' => [
      'block.system_branding_block',
      [
        'label' => 'Branding is important, right?',
        'label_display' => 'visible',
        'use_site_logo' => FALSE,
        'use_site_name' => TRUE,
        'use_site_slogan' => TRUE,
      ],
      ['label'],
    ];

    yield 'nesting & config schema type resolution' => [
      BlockComponent::SOURCE_PLUGIN_ID . '.' . CanvasTestBlockInputTranslatability::PLUGIN_ID,
      [
        'label' => 'Translations matter!',
        'label_display' => 'visible',
        'top_level_translatable_regardless_of_type' => 'nope',
        'deeply_nested_translatable' => [
          [
            'foo' => 'Huh?',
            'bar' => 'Gitane',
          ],
        ],
      ],
      [
        'label',
        // 💡Anything can be marked translatable for block plugins' settings,
        // even `type: ignore`.
        'top_level_translatable_regardless_of_type',
        // 💡Every level of the settings is traversed; anything translatable
        // makes this top-level key eligible for translation.
        'deeply_nested_translatable',
      ],
    ];
  }

  public static function providerResolvedComponentInputs(): \Generator {
    yield 'Block missing' => [
      'block.missing_block',
      [],
      NULL,
    ];
    yield 'Block with no explicit settings' => [
      'block.canvas_test_block_input_none',
      [],
      [],
    ];
    yield 'Block with settings' => [
      'block.system_branding_block',
      [
        'use_site_logo' => TRUE,
        'use_site_name' => FALSE,
        'use_site_slogan' => TRUE,
      ],
      [
        'use_site_logo' => TRUE,
        'use_site_name' => FALSE,
        'use_site_slogan' => TRUE,
      ],
    ];
  }

}
