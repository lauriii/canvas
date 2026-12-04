<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\Plugin\Canvas\ComponentSource;

// cspell:ignore Bwidth Fitok Synx Tilly anzut nhsy sxnz Umso Dzyawdvr Mafgg Royu Cmsy Pmsg Lgfkq ergmkgy Ptgi Ltxk fichier fichiers

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\ComponentSource\ComponentSourceBase;
use Drupal\canvas\ComponentSource\ComponentSourceManager;
use Drupal\canvas\ComponentSource\ComponentSourceWithSlotsInterface;
use Drupal\canvas\Entity\AssetLibrary;
use Drupal\canvas\Entity\BrandKit;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\ComponentInterface;
use Drupal\canvas\Entity\JavaScriptComponent;
use Drupal\canvas\Entity\Page;
use Drupal\canvas\JsonSchemaInterpreter\JsonSchemaObjectRef;
use Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent;
use Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponentDiscovery;
use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\canvas\PropExpressions\StructuredData\FieldPropExpression;
use Drupal\canvas\PropExpressions\StructuredData\NegotiatedLanguage;
use Drupal\canvas\PropExpressions\StructuredData\ReferenceFieldPropExpression;
use Drupal\canvas\PropSource\PropSource;
use Drupal\canvas\PropSource\StaticPropSource;
use Drupal\canvas\Render\ImportMapResponseAttachmentsProcessor;
use Drupal\canvas\TypedData\BetterEntityDataDefinition;
use Drupal\canvas_test_code_components\Hook\IslandCastaway;
use Drupal\Component\Serialization\Json;
use Drupal\Component\Utility\Crypt;
use Drupal\Component\Utility\DeprecationHelper;
use Drupal\Component\Utility\NestedArray;
use Drupal\content_translation\BundleTranslationSettingsInterface;
use Drupal\Core\Access\AccessResultForbidden;
use Drupal\Core\Asset\AssetResolverInterface;
use Drupal\Core\Asset\AttachedAssets;
use Drupal\Core\Cache\Cache;
use Drupal\Core\Cache\CacheableDependencyInterface;
use Drupal\Core\Cache\CacheableMetadata;
use Drupal\Core\Cache\CacheBackendInterface;
use Drupal\Core\Config\ConfigFactoryInterface;
use Drupal\Core\Config\ConfigInstallerInterface;
use Drupal\Core\Config\StorageCacheInterface;
use Drupal\Core\Config\StorageInterface;
use Drupal\Core\Entity\EntityFieldManagerInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Extension\ModuleExtensionList;
use Drupal\Core\Field\FieldStorageDefinitionInterface;
use Drupal\Core\File\FileSystemInterface;
use Drupal\Core\File\FileUrlGeneratorInterface;
use Drupal\Core\GeneratedUrl;
use Drupal\Core\Http\Exception\CacheableAccessDeniedHttpException;
use Drupal\Core\Language\LanguageManagerInterface;
use Drupal\Core\Render\AttachmentsInterface;
use Drupal\Core\Render\Component\Exception\InvalidComponentException;
use Drupal\Core\StreamWrapper\StreamWrapperInterface;
use Drupal\Core\StreamWrapper\StreamWrapperManagerInterface;
use Drupal\Core\StringTranslation\TranslationInterface;
use Drupal\Core\StringTranslation\TranslationManager;
use Drupal\field\Entity\FieldConfig;
use Drupal\field\Entity\FieldStorageConfig;
use Drupal\file\Entity\File;
use Drupal\file\FileInterface;
use Drupal\filter\Entity\FilterFormat;
use Drupal\language\Entity\ConfigurableLanguage;
use Drupal\link\LinkItemInterface;
use Drupal\link\LinkTitleVisibility;
use Drupal\locale\PluralFormulaInterface;
use Drupal\locale\StringStorageInterface;
use Drupal\media\Entity\MediaType;
use Drupal\node\Entity\Node;
use Drupal\node\Entity\NodeType;
use Drupal\node\NodeInterface;
use Drupal\Tests\canvas\Kernel\BrokenPluginManagerInterface;
use Drupal\Tests\canvas\Kernel\Traits\CacheBustingTrait;
use Drupal\Tests\canvas\Traits\ComponentTreeItemInstantiatorTrait;
use Drupal\Tests\canvas\Traits\CreateTestJsComponentTrait;
use Drupal\text\TextProcessed;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Depends;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\IgnoreDeprecations;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use PHPUnit\Framework\Attributes\TestWith;

/**
 * Tests JsComponent.
 *
 * @phpstan-import-type ComponentConfigEntityId from \Drupal\canvas\Entity\Component
 * @legacy-covers \Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent
 */
#[RunTestsInSeparateProcesses]
#[Group('canvas')]
#[Group('canvas_component_sources')]
#[Group('JavaScriptComponents')]
final class JsComponentTest extends JsonSchemaPropsComponentSourceBaseTestBase {

  use CacheBustingTrait;
  use CreateTestJsComponentTrait;
  use ComponentTreeItemInstantiatorTrait;

  protected readonly AssetResolverInterface $assetResolver;
  /**
   * @see ::testRenderSdcWithOptionalObjectShape())
   */
  protected string $componentWithOptionalImageProp = 'js.canvas_test_code_components_vanilla_image';

  const string PSEUDO_RANDOM_CODE_COMPONENT_ID = 'pseudo_random_id';

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'canvas_test_code_components',
    // For testing a code component using the "video" prop shape.
    'field',
    'canvas_test_video_fixture',
    'node',
  ];

  /**
   * {@inheritdoc}
   */
  public function setUp(): void {
    parent::setUp();
    $this->assetResolver = $this->container->get(AssetResolverInterface::class);

    // For testing a code component using the "video" prop shape.
    $this->installEntitySchema('field_storage_config');
    $this->installEntitySchema('field_config');
    $media_type = MediaType::create([
      'id' => 'video',
      'label' => 'Video',
      'source' => 'video_file',
    ]);
    $media_type->save();
    $source_field = $media_type->getSource()->createSourceField($media_type);
    // @phpstan-ignore-next-line
    $source_field->getFieldStorageDefinition()->save();
    $source_field->save();
    $media_type
      ->set('source_configuration', [
        'source_field' => $source_field->getName(),
      ])
      ->save();
  }

  protected function generateComponentConfig(): void {
    parent::generateComponentConfig();
    $this->container->get(ConfigInstallerInterface::class)->installDefaultConfig('module', 'canvas_test_code_components');
  }

  private static function createFontFile(string $filename = 'test-font.woff2'): string {
    return BrandKit::ARTIFACTS_DIRECTORY . $filename;
  }

  private function createManagedFontFile(string $filename = 'test-font.woff2'): FileInterface {
    $uri = $this->createFontFile($filename);
    $file_system = \Drupal::service(FileSystemInterface::class);
    \assert($file_system instanceof FileSystemInterface);
    $directory = BrandKit::ARTIFACTS_DIRECTORY;
    self::assertTrue($file_system->prepareDirectory($directory, FileSystemInterface::CREATE_DIRECTORY | FileSystemInterface::MODIFY_PERMISSIONS));
    $realpath = $file_system->realpath($uri);
    self::assertIsString($realpath);
    self::assertNotFalse(file_put_contents($realpath, 'font-data'));

    $file = File::create(['uri' => $uri]);
    $file->save();

    return $file;
  }

  public function testDiscovery(): array {
    self::assertSame([], $this->findCreatedComponentConfigEntities(JsComponent::SOURCE_PLUGIN_ID, 'canvas_test_code_components'));

    $this->generateComponentConfig();

    // ⚠️ It is impossible to create ineligible JavaScriptComponent config entities!
    // @see \Drupal\Tests\canvas\Kernel\Config\JavaScriptComponentValidationTest::entityShapesCases()
    self::assertSame([], $this->findIneligibleComponents(JsComponent::SOURCE_PLUGIN_ID, 'canvas_test_code_components'));
    $expected_js_component_ids = \array_keys(self::getExpectedSettings());
    $js_components = $this->findCreatedComponentConfigEntities(JsComponent::SOURCE_PLUGIN_ID, 'canvas_test_code_components');

    self::assertSame($expected_js_component_ids, $js_components);

    return array_combine($js_components, $js_components);
  }

  /**
   * Tests get referenced plugin class.
   *
   * @param array<ComponentConfigEntityId> $component_ids
   *
   * @legacy-covers \Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent::getReferencedPluginClass
   */
  #[Depends('testDiscovery')]
  public function testGetReferencedPluginClass(array $component_ids): void {
    self::assertSame(
      // Code components are not plugins, but config entities!
      array_fill_keys($component_ids, NULL),
      $this->getReferencedPluginClasses($component_ids)
    );
  }

  /**
   * Tests the shape-matched `prop_field_definitions` for all code components.
   */
  #[Depends('testDiscovery')]
  public function testSettings(array $component_ids): void {
    $settings = $this->getAllSettings($component_ids);
    self::assertSame(self::getExpectedSettings(), $settings);

    // Slightly more scrutiny for ComponentSources with a generated field-based
    // input UX: verifying this results in working `StaticPropSource`s is
    // sufficient, everything beyond that is covered by PropShapeRepositoryTest.
    // @see \Drupal\Tests\canvas\Kernel\PropShapeRepositoryTest::testPropShapesYieldWorkingStaticPropSources()
    // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase
    $components = Component::loadMultiple($component_ids);
    foreach ($components as $component_id => $component) {
      // Use reflection to test the private ::getDefaultStaticPropSource() method.
      \assert($component instanceof Component);
      $source = $component->getComponentSource();
      $private_method = new \ReflectionMethod($source, 'getDefaultStaticPropSource');
      $private_method->setAccessible(TRUE);
      foreach (\array_keys($settings[$component_id]['prop_field_definitions']) as $prop) {
        $static_prop_source = $private_method->invoke($source, $prop, TRUE);
        $this->assertInstanceOf(StaticPropSource::class, $static_prop_source);
      }
    }
  }

  public static function getExpectedSettings(): array {
    return [
      'js.canvas_test_code_components_captioned_video' => [
        'prop_field_definitions' => [
          'video' => [
            'required' => TRUE,
            'field_type' => 'entity_reference',
            'field_storage_settings' => [
              'target_type' => 'media',
            ],
            'field_instance_settings' => [
              'handler' => 'default:media',
              'handler_settings' => [
                'target_bundles' => [
                  'video' => 'video',
                ],
              ],
            ],
            'field_widget' => 'media_library_widget',
            // ⚠️ Empty default value.
            // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase::exampleValueRequiresEntity()
            'default_value' => [],
            // @see \Drupal\canvas\Hook\ShapeMatchingHooks::mediaLibraryStorablePropShapeAlter()
            'expression' => 'ℹ︎entity_reference␟entity␜␜entity:media:video␝field_media_video_file␞␟{src↝entity␜␜entity:file␝uri␞␟url}',
            'derived_schema_metadata' => [],
          ],
          'displayWidth' => [
            'required' => FALSE,
            'field_type' => 'list_integer',
            'field_storage_settings' => [
              'allowed_values_function' => 'canvas_load_allowed_values_for_component_prop',
            ],
            'field_instance_settings' => [],
            'field_widget' => 'options_select',
            'default_value' => [
              ['value' => 400],
            ],
            'expression' => 'ℹ︎list_integer␟value',
            'derived_schema_metadata' => [],
          ],
          'caption' => [
            'required' => TRUE,
            'field_type' => 'string',
            'field_storage_settings' => [],
            'field_instance_settings' => [],
            'field_widget' => 'string_textfield',
            'default_value' => [
              ['value' => 'A video'],
            ],
            'expression' => 'ℹ︎string␟value',
            'derived_schema_metadata' => ['string_shape' => []],
          ],
        ],
      ],
      'js.canvas_test_code_components_interactive' => [
        'prop_field_definitions' => [
          'name' => [
            'required' => TRUE,
            'field_type' => 'string',
            'field_storage_settings' => [],
            'field_instance_settings' => [],
            'field_widget' => 'string_textfield',
            'default_value' => [0 => ['value' => 'Count']],
            'expression' => 'ℹ︎string␟value',
            'derived_schema_metadata' => ['string_shape' => []],
          ],
        ],
      ],
      'js.canvas_test_code_components_using_drupalsettings_get_site_data' => [
        'prop_field_definitions' => [],
      ],
      'js.canvas_test_code_components_using_drupalsettings_get_theme_assets' => [
        'prop_field_definitions' => [],
      ],
      'js.canvas_test_code_components_using_get_page_data' => [
        'prop_field_definitions' => [],
      ],
      'js.canvas_test_code_components_using_imports' => [
        'prop_field_definitions' => [],
      ],
      'js.canvas_test_code_components_vanilla_image' => [
        'prop_field_definitions' => [
          'image' => [
            'required' => FALSE,
            'field_type' => 'image',
            'field_storage_settings' => [],
            'field_instance_settings' => [],
            'field_widget' => 'image_image',
            // ⚠️ Empty default value.
            // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase::exampleValueRequiresEntity()
            'default_value' => [],
            'expression' => 'ℹ︎image␟{src↠src_with_alternate_widths,alt↠alt,width↠width,height↠height}',
            'derived_schema_metadata' => [],
          ],
        ],
      ],
      'js.canvas_test_code_components_with_array_enums' => [
        'prop_field_definitions' => [
          'sizes' => [
            'required' => FALSE,
            'field_type' => 'list_string',
            'cardinality' => FieldStorageDefinitionInterface::CARDINALITY_UNLIMITED,
            'field_storage_settings' => [
              'allowed_values_function' => 'canvas_load_allowed_values_for_component_prop',
            ],
            'field_instance_settings' => [],
            'field_widget' => 'options_select',
            'default_value' => [
              ['value' => 'small'],
              ['value' => 'medium'],
            ],
            'expression' => 'ℹ︎list_string␟value',
            'derived_schema_metadata' => [],
          ],
        ],
      ],
      'js.canvas_test_code_components_with_array_props' => [
        'prop_field_definitions' => [
          'tags' => [
            'required' => TRUE,
            'field_type' => 'string',
            'cardinality' => FieldStorageDefinitionInterface::CARDINALITY_UNLIMITED,
            'field_storage_settings' => [],
            'field_instance_settings' => [],
            'field_widget' => 'string_textfield',
            'default_value' => [
              ['value' => 'Tag A'],
              ['value' => 'Tag B'],
              ['value' => 'Tag C'],
              ['value' => 'Tag D'],
            ],
            'expression' => 'ℹ︎string␟value',
            'derived_schema_metadata' => ['string_shape' => []],
          ],
          'links' => [
            'required' => FALSE,
            'field_type' => 'link',
            'cardinality' => FieldStorageDefinitionInterface::CARDINALITY_UNLIMITED,
            'field_storage_settings' => [],
            'field_instance_settings' => [
              'title' => 0,
              'link_type' => LinkItemInterface::LINK_GENERIC,
            ],
            'field_widget' => 'link_default',
            'default_value' => [
              ['uri' => '/foo', 'options' => []],
              ['uri' => '/bar', 'options' => []],
            ],
            'expression' => 'ℹ︎link␟url',
            'derived_schema_metadata' => ['string_shape' => ['format' => 'uri-reference']],
          ],
          'scores' => [
            'required' => FALSE,
            'field_type' => 'integer',
            'cardinality' => 5,
            'field_storage_settings' => [],
            'field_instance_settings' => [],
            'field_widget' => 'number',
            'default_value' => [
              ['value' => 1],
              ['value' => 1],
              ['value' => 2],
              ['value' => 6],
            ],
            'expression' => 'ℹ︎integer␟value',
            'derived_schema_metadata' => [],
          ],
          'images' => [
            'required' => FALSE,
            'field_type' => 'image',
            'cardinality' => FieldStorageDefinitionInterface::CARDINALITY_UNLIMITED,
            'field_storage_settings' => [],
            'field_instance_settings' => [],
            'field_widget' => 'image_image',
            // ⚠️ Empty default value.
            // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase::exampleValueRequiresEntity()
            'default_value' => [],
            'expression' => 'ℹ︎image␟{src↠src_with_alternate_widths,alt↠alt,width↠width,height↠height}',
            'derived_schema_metadata' => [],
          ],
        ],
      ],
      'js.canvas_test_code_components_with_enums' => [
        'prop_field_definitions' => [
          'favorite_color' => [
            'required' => FALSE,
            'field_type' => 'list_string',
            'field_storage_settings' => [
              'allowed_values_function' => 'canvas_load_allowed_values_for_component_prop',
            ],
            'field_instance_settings' => [],
            'field_widget' => 'options_select',
            'default_value' => [
              [
                'value' => 'red',
              ],
            ],
            'expression' => 'ℹ︎list_string␟value',
            'derived_schema_metadata' => [],
          ],
          'size' => [
            'required' => FALSE,
            'field_type' => 'list_string',
            'field_storage_settings' => [
              'allowed_values_function' => 'canvas_load_allowed_values_for_component_prop',
            ],
            'field_instance_settings' => [],
            'field_widget' => 'options_select',
            'default_value' => [
              [
                'value' => 'small',
              ],
            ],
            'expression' => 'ℹ︎list_string␟value',
            'derived_schema_metadata' => [],
          ],
        ],
      ],
      'js.canvas_test_code_components_with_link_prop' => [
        'prop_field_definitions' => [
          'text' => [
            'required' => FALSE,
            'field_type' => 'string',
            'field_storage_settings' => [],
            'field_instance_settings' => [],
            'field_widget' => 'string_textfield',
            'default_value' => [0 => ['value' => 'This is my link']],
            'expression' => 'ℹ︎string␟value',
            'derived_schema_metadata' => ['string_shape' => []],
          ],
          'link' => [
            'required' => FALSE,
            'field_type' => 'link',
            'field_storage_settings' => [],
            'field_instance_settings' => [
              'title' => 0,
              'link_type' => LinkItemInterface::LINK_GENERIC,
            ],
            'field_widget' => 'link_default',
            'default_value' => [
              [
                'uri' => '/llamas',
                'options' => [],
              ],
            ],
            'expression' => 'ℹ︎link␟url',
            'derived_schema_metadata' => ['string_shape' => ['format' => 'uri-reference']],
          ],
        ],
      ],
      'js.canvas_test_code_components_with_no_props' => [
        'prop_field_definitions' => [],
      ],
      'js.canvas_test_code_components_with_props' => [
        'prop_field_definitions' => [
          'name' => [
            'required' => TRUE,
            'field_type' => 'string',
            'field_storage_settings' => [],
            'field_instance_settings' => [],
            'field_widget' => 'string_textfield',
            'default_value' => [0 => ['value' => 'Canvas']],
            'expression' => 'ℹ︎string␟value',
            'derived_schema_metadata' => ['string_shape' => []],
          ],
          'age' => [
            'required' => FALSE,
            'field_type' => 'integer',
            'field_storage_settings' => [],
            'field_instance_settings' => [],
            'field_widget' => 'number',
            'default_value' => [0 => ['value' => 40]],
            'expression' => 'ℹ︎integer␟value',
            'derived_schema_metadata' => [],
          ],

        ],
      ],
      'js.canvas_test_code_components_with_slots' => [
        'prop_field_definitions' => [
          'name' => [
            'required' => TRUE  ,
            'field_type' => 'string',
            'field_storage_settings' => [],
            'field_instance_settings' => [],
            'field_widget' => 'string_textfield',
            'default_value' => [0 => ['value' => 'Name']],
            'expression' => 'ℹ︎string␟value',
            'derived_schema_metadata' => ['string_shape' => []],
          ],
        ],
      ],
    ];
  }

  /**
   * Tests render component live.
   *
   * @param array<ComponentConfigEntityId> $component_ids
   *
   * @legacy-covers \Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent::renderComponent
   */
  #[Depends('testDiscovery')]
  public function testRenderComponentLive(array $component_ids): void {
    $this->assertNotEmpty($component_ids);

    // We need to force the cache busting query to ensure we use it correctly.
    $this->setCacheBustingQueryString($this->container, '2.1.0-alpha3');

    $rendered = $this->renderComponentsLive(
      $component_ids,
      get_default_input: [__CLASS__, 'getDefaultInputForJsonSchemaProps'],
    );

    // ⚠️ The `'html'` expectations are tested separately for this very complex
    // rendering.
    // @see ::testRenderComponent()
    $rendered_without_html = \array_map(
      fn($expectations) => array_diff_key($expectations, ['html' => NULL]),
      $rendered,
    );

    $default_render_cache_contexts = [
      'languages:language_interface',
      'theme',
      'user.permissions',
    ];

    $default_cacheability = (new CacheableMetadata())
      ->setCacheContexts($default_render_cache_contexts);
    $module_path = self::getCiModulePath();
    $site_path = $this->siteDirectory;
    $default_libraries = [
      'canvas/asset_library.' . AssetLibrary::GLOBAL_ID,
      'canvas/brand_kit.' . BrandKit::GLOBAL_ID,
      'canvas/astro.hydration',
    ];
    $default_html_head_links = [
      [
        [
          'rel' => 'modulepreload',
          'fetchpriority' => 'high',
          'href' => \sprintf('%s/packages/astro-hydration/dist/signals.module.js?2.1.0-alpha3', $module_path),
        ],
      ],
      [
        [
          'rel' => 'modulepreload',
          'fetchpriority' => 'high',
          'href' => \sprintf('%s/packages/astro-hydration/dist/preload-helper.js?2.1.0-alpha3', $module_path),
        ],
      ],
    ];
    $default_imports = [
      ImportMapResponseAttachmentsProcessor::GLOBAL_IMPORTS => [
        'preact' => \sprintf('%s/packages/astro-hydration/dist/preact.module.js?2.1.0-alpha3', $module_path),
        'preact/hooks' => \sprintf('%s/packages/astro-hydration/dist/hooks.module.js?2.1.0-alpha3', $module_path),
        'react/jsx-runtime' => \sprintf('%s/packages/astro-hydration/dist/jsx-runtime-default.js?2.1.0-alpha3', $module_path),
        'react' => \sprintf('%s/packages/astro-hydration/dist/compat.module.js?2.1.0-alpha3', $module_path),
        'react-dom' => \sprintf('%s/packages/astro-hydration/dist/compat.module.js?2.1.0-alpha3', $module_path),
        'react-dom/client' => \sprintf('%s/packages/astro-hydration/dist/compat.module.js?2.1.0-alpha3', $module_path),
        'clsx' => \sprintf('%s/packages/astro-hydration/dist/clsx.js?2.1.0-alpha3', $module_path),
        'class-variance-authority' => \sprintf('%s/packages/astro-hydration/dist/class-variance-authority.js?2.1.0-alpha3', $module_path),
        'tailwind-merge' => \sprintf('%s/packages/astro-hydration/dist/tailwind-merge.js?2.1.0-alpha3', $module_path),
        '@/lib/FormattedText' => \sprintf('%s/packages/astro-hydration/dist/FormattedText.js?2.1.0-alpha3', $module_path),
        'next-image-standalone' => \sprintf('%s/packages/astro-hydration/dist/next-image-standalone.js?2.1.0-alpha3', $module_path),
        '@/lib/utils' => \sprintf('%s/packages/astro-hydration/dist/utils.js?2.1.0-alpha3', $module_path),
        '@drupal-api-client/json-api-client' => \sprintf('%s/packages/astro-hydration/dist/jsonapi-client.js?2.1.0-alpha3', $module_path),
        'drupal-jsonapi-params' => \sprintf('%s/packages/astro-hydration/dist/jsonapi-params.js?2.1.0-alpha3', $module_path),
        '@/lib/jsonapi-utils' => \sprintf('%s/packages/astro-hydration/dist/jsonapi-utils.js?2.1.0-alpha3', $module_path),
        '@/lib/drupal-utils' => \sprintf('%s/packages/astro-hydration/dist/drupal-utils.js?2.1.0-alpha3', $module_path),
        'swr' => \sprintf('%s/packages/astro-hydration/dist/swr.js?2.1.0-alpha3', $module_path),
        '@drupal-canvas/astro-hydration/hydration-data' => \sprintf('%s/packages/astro-hydration/dist/hydration-data.js?2.1.0-alpha3', $module_path),
        'drupal-canvas' => \sprintf('%s/packages/astro-hydration/dist/drupal-canvas.js?2.1.0-alpha3', $module_path),
        'drupal-canvas/react' => \sprintf('%s/packages/astro-hydration/dist/drupal-canvas-react.js?2.1.0-alpha3', $module_path),
        '@tailwindcss/typography' => \sprintf('%s/packages/astro-hydration/dist/tailwindcss-typography.js?2.1.0-alpha3', $module_path),
      ],
      ImportMapResponseAttachmentsProcessor::SCOPED_IMPORTS => [],
    ];

    $this->assertEquals([
      'js.canvas_test_code_components_captioned_video' => [
        'cacheability' => (clone $default_cacheability)
          ->setCacheTags([
            'config:canvas.js_component.canvas_test_code_components_captioned_video',
          ]),
        'attachments' => [
          'library' => [
            'canvas/astro_island.canvas_test_code_components_captioned_video',
            ...$default_libraries,
          ],
          'html_head_link' => [
            ...$default_html_head_links,
            [
              [
                'rel' => 'modulepreload',
                'fetchpriority' => 'high',
                'href' => \sprintf('/%s/files/astro-island/1PcAZQSkckmMSZ3XOvm8e4GTnc7DaSei5KVZ6t-eKG8.js', $site_path),
              ],
            ],
          ],
          'import_maps' => $default_imports,
        ],
      ],
      'js.canvas_test_code_components_interactive' => [
        'cacheability' => (clone $default_cacheability)
          ->setCacheTags([
            'config:canvas.js_component.canvas_test_code_components_interactive',
          ]),
        'attachments' => [
          'library' => [
            'canvas/astro_island.canvas_test_code_components_interactive',
            ...$default_libraries,
          ],
          'html_head_link' => [
            ...$default_html_head_links,
            [
              [
                'rel' => 'modulepreload',
                'fetchpriority' => 'high',
                'href' => \sprintf('/%s/files/astro-island/ergmkgyMa0HG-_MF_afn4PkfQPtgiRr3e_k_vLtxkCs.js', $site_path),
              ],
            ],
          ],
          'import_maps' => $default_imports,
        ],
      ],
      'js.canvas_test_code_components_using_imports' => [
        'cacheability' => (clone $default_cacheability)
          ->setCacheTags([
            'config:canvas.js_component.canvas_test_code_components_using_imports',
            'config:canvas.js_component.canvas_test_code_components_with_no_props',
            'config:canvas.js_component.canvas_test_code_components_with_props',
          ]),
        'attachments' => [
          'library' => [
            'canvas/astro_island.canvas_test_code_components_using_imports',
            'canvas/astro_island.canvas_test_code_components_with_no_props',
            'canvas/astro_island.canvas_test_code_components_with_props',
            ...$default_libraries,
          ],
          'html_head_link' => [
            ...$default_html_head_links,
            [
              [
                'rel' => 'modulepreload',
                'fetchpriority' => 'high',
                'href' => \sprintf('/%s/files/astro-island/OXEtkRiIQlg16fvA1lWA_1ggYYS5VOUJpRZ5r3ow2N8.js', $site_path),
              ],
            ],
          ],
          'import_maps' => array_merge($default_imports, [
            ImportMapResponseAttachmentsProcessor::SCOPED_IMPORTS => [
              \sprintf('/%s/files/astro-island/OXEtkRiIQlg16fvA1lWA_1ggYYS5VOUJpRZ5r3ow2N8.js', $site_path) => [
                '@/components/canvas_test_code_components_with_no_props' => \sprintf('/%s/files/astro-island/axL0zkV0Jlcf3zuQfhx8HWxySMYQVoAZLwgGK-dxXWU.js', $site_path),
                '@/components/canvas_test_code_components_with_props' => \sprintf('/%s/files/astro-island/AFWyiY79ad8_Hbz1qqKz97PSpKgNHSYCcwBWz8QRChU.js', $site_path),
              ],
            ],
          ]),
        ],
      ],
      'js.canvas_test_code_components_vanilla_image' => [
        'cacheability' => (clone $default_cacheability)
          ->setCacheTags([
            'config:canvas.js_component.canvas_test_code_components_vanilla_image',
          ]),
        'attachments' => [
          'library' => [
            'canvas/astro_island.canvas_test_code_components_vanilla_image',
            ...$default_libraries,
          ],
          'html_head_link' => [
            ...$default_html_head_links,
            [
              [
                'rel' => 'modulepreload',
                'fetchpriority' => 'high',
                'href' => \sprintf('/%s/files/astro-island/Ej9H8EwYfANZUT_jL84bUAXkK8F_p9-yZyj4Sxnz7C8.js', $site_path),
              ],
            ],
          ],
          'import_maps' => $default_imports,
        ],
      ],
      'js.canvas_test_code_components_with_array_enums' => [
        'cacheability' => (clone $default_cacheability)
          ->setCacheTags([
            'config:canvas.js_component.canvas_test_code_components_with_array_enums',
          ]),
        'attachments' => [
          'library' => [
            'canvas/astro_island.canvas_test_code_components_with_array_enums',
            ...$default_libraries,
          ],
          'html_head_link' => [
            ...$default_html_head_links,
            [
              [
                'rel' => 'modulepreload',
                'fetchpriority' => 'high',
                'href' => \sprintf('/%s/files/astro-island/7fKtJmQzAnb_T2wt7cmJElNYyF2HbZVXG9NqBNTfGzw.js', $site_path),
              ],
            ],
          ],
          'import_maps' => $default_imports,
        ],
      ],
      'js.canvas_test_code_components_with_array_props' => [
        'cacheability' => (clone $default_cacheability)
          ->setCacheTags([
            'config:canvas.js_component.canvas_test_code_components_with_array_props',
          ]),
        'attachments' => [
          'library' => [
            'canvas/astro_island.canvas_test_code_components_with_array_props',
            ...$default_libraries,
          ],
          'html_head_link' => [
            ...$default_html_head_links,
            [
              [
                'rel' => 'modulepreload',
                'fetchpriority' => 'high',
                'href' => \sprintf('/%s/files/astro-island/WPurQ1t5_bM2yeCu0KfbCrlAMkNzHx5g0hsXoF88Ey0.js', $site_path),
              ],
            ],
          ],
          'import_maps' => $default_imports,
        ],
      ],
      'js.canvas_test_code_components_with_enums' => [
        'cacheability' => (clone $default_cacheability)
          ->setCacheTags([
            'config:canvas.js_component.canvas_test_code_components_with_enums',
          ]),
        'attachments' => [
          'library' => [
            'canvas/astro_island.canvas_test_code_components_with_enums',
            ...$default_libraries,
          ],
          'html_head_link' => [
            ...$default_html_head_links,
            [
              [
                'rel' => 'modulepreload',
                'fetchpriority' => 'high',
                'href' => \sprintf('/%s/files/astro-island/S_GMOfXPnSsDMzuP0bw4pnXmP2SWPmsg4LgfkqNMzsI.js', $site_path),
              ],
            ],
          ],
          'import_maps' => $default_imports,
        ],
      ],
      'js.canvas_test_code_components_with_link_prop' => [
        'cacheability' => (clone $default_cacheability)
          ->setCacheTags([
            'config:canvas.js_component.canvas_test_code_components_with_link_prop',
          ]),
        'attachments' => [
          'library' => [
            'canvas/astro_island.canvas_test_code_components_with_link_prop',
            ...$default_libraries,
          ],
          'html_head_link' => [
            ...$default_html_head_links,
            [
              [
                'rel' => 'modulepreload',
                'fetchpriority' => 'high',
                'href' => \sprintf('/%s/files/astro-island/9R7mSubaIqZ03U019LY2_xnqOKyDzLzQ0y11jg724VY.js', $site_path),
              ],
            ],
          ],
          'import_maps' => $default_imports,
        ],
      ],
      'js.canvas_test_code_components_with_no_props' => [
        'cacheability' => (clone $default_cacheability)
          ->setCacheTags([
            'config:canvas.js_component.canvas_test_code_components_with_no_props',
          ]),
        'attachments' => [
          'library' => [
            'canvas/astro_island.canvas_test_code_components_with_no_props',
            ...$default_libraries,
          ],
          'html_head_link' => [
            ...$default_html_head_links,
            [
              [
                'rel' => 'modulepreload',
                'fetchpriority' => 'high',
                'href' => \sprintf('/%s/files/astro-island/axL0zkV0Jlcf3zuQfhx8HWxySMYQVoAZLwgGK-dxXWU.js', $site_path),
              ],
            ],
          ],
          'import_maps' => $default_imports,
        ],
      ],
      'js.canvas_test_code_components_with_props' => [
        'cacheability' => (clone $default_cacheability)
          ->setCacheTags([
            'config:canvas.js_component.canvas_test_code_components_with_props',
          ]),
        'attachments' => [
          'library' => [
            'canvas/astro_island.canvas_test_code_components_with_props',
            ...$default_libraries,
          ],
          'html_head_link' => [
            ...$default_html_head_links,
            [
              [
                'rel' => 'modulepreload',
                'fetchpriority' => 'high',
                'href' => \sprintf('/%s/files/astro-island/AFWyiY79ad8_Hbz1qqKz97PSpKgNHSYCcwBWz8QRChU.js', $site_path),
              ],
            ],
          ],
          'import_maps' => $default_imports,
        ],
      ],
      'js.canvas_test_code_components_with_slots' => [
        'cacheability' => (clone $default_cacheability)
          ->setCacheTags([
            'config:canvas.js_component.canvas_test_code_components_with_slots',
          ]),
        'attachments' => [
          'library' => [
            'canvas/astro_island.canvas_test_code_components_with_slots',
            ...$default_libraries,
          ],
          'html_head_link' => [
            ...$default_html_head_links,
            [
              [
                'rel' => 'modulepreload',
                'fetchpriority' => 'high',
                'href' => \sprintf('/%s/files/astro-island/8gFwFAotFPDb2BVs6lhX-1X9SQtNYUoW5eN8qV6KM64.js', $site_path),
              ],
            ],
          ],
          'import_maps' => $default_imports,
        ],
      ],
      'js.canvas_test_code_components_using_get_page_data' => [
        // This component reads `canvasData.v0.mainEntity`, so its cacheability
        // also depends on the enabled-language list and URL negotiation config.
        // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent::renderComponent()
        'cacheability' => (clone $default_cacheability)
          ->setCacheTags([
            'config:canvas.js_component.canvas_test_code_components_using_get_page_data',
            'config:configurable_language_list',
            'config:language.negotiation',
          ]),
        'attachments' => [
          'library' => [
            'canvas/astro_island.canvas_test_code_components_using_get_page_data',
            ...$default_libraries,
          ],
          'html_head_link' => [
            ...$default_html_head_links,
            [
              [
                'rel' => 'modulepreload',
                'fetchpriority' => 'high',
                'href' => \sprintf('/%s/files/astro-island/xQS78lbNqAghM9-MAQpdZmGt_tTf-fB2CQJMVvxqLek.js', $site_path),
              ],
            ],
          ],
          'import_maps' => $default_imports,
        ],
      ],
      'js.canvas_test_code_components_using_drupalsettings_get_site_data' => [
        'cacheability' => (clone $default_cacheability)
          ->setCacheTags([
            'config:canvas.js_component.canvas_test_code_components_using_drupalsettings_get_site_data',
          ]),
        'attachments' => [
          'library' => [
            'canvas/astro_island.canvas_test_code_components_using_drupalsettings_get_site_data',
            ...$default_libraries,
          ],
          'html_head_link' => [
            ...$default_html_head_links,
            [
              [
                'rel' => 'modulepreload',
                'fetchpriority' => 'high',
                'href' => \sprintf('/%s/files/astro-island/Bqd05shWDg_CVBJn_oQu0IFbb8Cz27jiqEZcqqAPfr8.js', $site_path),
              ],
            ],
          ],
          'import_maps' => $default_imports,
        ],
      ],
      'js.canvas_test_code_components_using_drupalsettings_get_theme_assets' => [
        'cacheability' => (clone $default_cacheability)
          ->setCacheTags([
            'config:canvas.js_component.canvas_test_code_components_using_drupalsettings_get_theme_assets',
          ]),
        'attachments' => [
          'library' => [
            'canvas/astro_island.canvas_test_code_components_using_drupalsettings_get_theme_assets',
            ...$default_libraries,
          ],
          'html_head_link' => [
            ...$default_html_head_links,
            [
              [
                'rel' => 'modulepreload',
                'fetchpriority' => 'high',
                'href' => \sprintf('/%s/files/astro-island/YA8XnDFY2bejxOaOhkOI0tf8p26EOJcqAjvZvT1TSiA.js', $site_path),
              ],
            ],
          ],
          'import_maps' => $default_imports,
        ],
      ],
    ], $rendered_without_html);
  }

  /**
   * For JavaScript components, auto-saves create an extra testing dimension!
   */
  #[Depends('testDiscovery')]
  #[TestWith([FALSE, FALSE, "live", []])]
  #[TestWith([FALSE, TRUE, "live", []])]
  #[TestWith([TRUE, FALSE, "draft", ["canvas__auto_save"]])]
  #[TestWith([TRUE, TRUE, "draft", ["canvas__auto_save"]])]
  public function testRenderJsComponent(bool $preview_requested, bool $auto_save_exists, string $expected_result, array $additional_expected_cache_tags, array $component_ids): void {
    // We need to force the cache busting query to ensure we use it correctly.
    $this->setCacheBustingQueryString($this->container, '2.1.0-alpha3');

    $this->generateComponentConfig();
    foreach (Component::loadMultiple($component_ids) as $component) {
      \assert($component instanceof Component);
      $source = $component->getComponentSource();
      \assert($source instanceof JsComponent);
      $js_component = $source->getJavaScriptComponent();
      $expected_cacheability = (new CacheableMetadata())
        ->addCacheTags($additional_expected_cache_tags)
        ->addCacheableDependency($js_component);
      // Components reading `canvasData.v0.mainEntity` also depend on the
      // enabled-language list and URL negotiation config.
      // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent::renderComponent()
      if (\in_array('canvas/canvasData.v0.mainEntity', $js_component->getAssetLibraryDependencies(), TRUE)) {
        $expected_cacheability->addCacheTags(['config:configurable_language_list', 'config:language.negotiation']);
      }
      $this->assertRenderedAstroIsland($component, $preview_requested, $auto_save_exists, $expected_result, $expected_cacheability);
    }
  }

  /**
   * A prop's `#attached` assets reach the rendered code component.
   *
   * @see \Drupal\filter_test\Plugin\Filter\FilterTestAssets
   * @legacy-covers ::renderComponent
   */
  public function testRenderComponentKeepsPropAttachments(): void {
    // A text format whose filter attaches an asset library but leaves the text
    // unchanged; it stands in for a filter that needs assets to render.
    $this->enableModules(['filter_test']);
    FilterFormat::create([
      'format' => 'assets',
      'name' => 'Assets',
      'filters' => ['filter_test_assets' => ['status' => TRUE]],
    ])->save();
    $this->generateComponentConfig();

    $component = Component::load('js.canvas_test_code_components_interactive');
    self::assertInstanceOf(ComponentInterface::class, $component);
    $source = $component->getComponentSource();
    self::assertInstanceOf(JsComponent::class, $source);

    // The formatted-text value runs through the assets format, so it carries
    // the filter's library.
    $name = StaticPropSource::parse([
      'sourceType' => 'static:field_item:text_long',
      'expression' => 'ℹ︎text_long␟processed',
      'value' => ['value' => '<p>Hello, world</p>', 'format' => 'assets'],
      'sourceTypeSettings' => ['instance' => ['allowed_formats' => ['assets']]],
    ])->evaluate(NULL, is_required: TRUE);
    $inputs = [JsComponent::EXPLICIT_INPUT_NAME => ['name' => $name]];

    $island = $source->renderComponent($inputs, $source->getSlotDefinitions(), 'test-uuid');
    // Core >= 11.4.4 exposes a processed-text property's assets, so the filter's
    // library reaches the component; older core cannot, so it is absent.
    // @see \Drupal\text\TextProcessed::getAttachments()
    // @todo Unconditionally execute the if branch and delete the else branch once Canvas depends on Drupal 11.4.4
    if (is_a(TextProcessed::class, AttachmentsInterface::class, TRUE)) {
      self::assertContains('filter/caption', $island['#attached']['library']);
    }
    else {
      self::assertNotContains('filter/caption', $island['#attached']['library'] ?? []);
    }
  }

  /**
   * An optional prop emptied to `''` renders, and reaches the component as is.
   *
   * @see https://www.drupal.org/project/canvas/issues/3592347
   * @legacy-covers ::renderComponent
   */
  public function testRenderComponentWithEmptyOptionalProp(): void {
    JavaScriptComponent::create([
      'machineName' => 'full_url',
      'name' => 'Full URL',
      'status' => TRUE,
      'props' => [
        'link' => [
          'type' => 'string',
          'format' => 'uri',
          'title' => 'Link',
          'examples' => ['https://example.com'],
        ],
      ],
      'required' => [],
      'js' => ['original' => '', 'compiled' => ''],
      'css' => ['original' => '', 'compiled' => ''],
      'dataDependencies' => [],
    ])->save();
    $source = Component::load('js.full_url')?->getComponentSource();
    self::assertInstanceOf(JsComponent::class, $source);

    // `''` violates `format: uri`, but the prop is optional.
    $inputs = [JsComponent::EXPLICIT_INPUT_NAME => ['link' => new EvaluationResult('')]];
    $build = $source->renderComponent($inputs, $source->getSlotDefinitions(), 'test-uuid');
    self::assertSame('', $build['#props']['link'] ?? NULL);
  }

  /**
   * A required prop emptied to `''` still fails validation when rendering.
   *
   * @see https://www.drupal.org/project/canvas/issues/3592347
   * @see \Drupal\canvas\Validation\EmptyOptionalPropsComponentValidator
   * @legacy-covers ::renderComponent
   */
  public function testRenderComponentWithEmptyRequiredProp(): void {
    JavaScriptComponent::create([
      'machineName' => 'required_full_url',
      'name' => 'Required full URL',
      'status' => TRUE,
      'props' => [
        'link' => [
          'type' => 'string',
          'format' => 'uri',
          'title' => 'Link',
          'examples' => ['https://example.com'],
        ],
      ],
      'required' => ['link'],
      'js' => ['original' => '', 'compiled' => ''],
      'css' => ['original' => '', 'compiled' => ''],
      'dataDependencies' => [],
    ])->save();
    $source = Component::load('js.required_full_url')?->getComponentSource();
    self::assertInstanceOf(JsComponent::class, $source);

    // `''` violates `format: uri`, and the prop is required.
    $inputs = [JsComponent::EXPLICIT_INPUT_NAME => ['link' => new EvaluationResult('')]];
    $this->expectException(InvalidComponentException::class);
    $this->expectExceptionMessage('Invalid URL format. The provided value is: "".');
    $source->renderComponent($inputs, $source->getSlotDefinitions(), 'test-uuid');
  }

  /**
   * Strings passed to `t()` and `formatPlural()` reach `useTranslation()`.
   *
   * @legacy-covers ::renderComponent
   * @legacy-covers \Drupal\canvas\Entity\JavaScriptComponent::getTranslatableStrings
   * @legacy-covers \Drupal\canvas\Hook\LocaleHooks
   */
  public function testRenderComponentAttachesTranslations(): void {
    // The strings as the code editor and the Canvas CLI find them.
    $greeting_strings = [
      ['source' => '1 file', 'plural' => '@count files'],
      ['source' => 'Hello @name'],
      ['source' => 'Untranslated'],
      ['source' => '1 day', 'plural' => '@count days', 'context' => 'Age'],
      ['source' => "It's @count", 'context' => 'Counter'],
    ];
    $create = static fn(string $id, ?array $strings, array $imports = []) => JavaScriptComponent::create([
      'machineName' => $id,
      'name' => $id,
      'status' => TRUE,
      'props' => [],
      'required' => [],
      'js' => ['original' => $strings ? "import { useTranslation } from 'drupal-canvas/react';" : '', 'compiled' => ''],
      'css' => ['original' => '', 'compiled' => ''],
      'translatableStrings' => $strings,
      'dataDependencies' => [],
      // How the code editor records `@/components/*` imports.
      'dependencies' => ['enforced' => ['config' => $imports]],
    ]);
    // An indirect import without strings, yet.
    $icon = $create('icon', []);
    $icon->save();
    $button = $create('button', [['source' => 'Read more']], [$icon->getConfigDependencyName()]);
    $button->save();
    $greeting = $create('greeting', $greeting_strings, [$button->getConfigDependencyName()]);
    $greeting->save();

    self::assertSame([
      ['source' => "1 file\x03@count files", 'context' => ''],
      ['source' => 'Hello @name', 'context' => ''],
      ['source' => 'Untranslated', 'context' => ''],
      ['source' => "1 day\x03@count days", 'context' => 'Age'],
      ['source' => "It's @count", 'context' => 'Counter'],
    ], $greeting->getTranslatableStrings());

    $this->setSetting('locale_custom_strings_fr', [
      '' => [
        'Hello @name' => 'Bonjour @name',
        'Read more' => 'Lire la suite',
        "1 file\x03@count files" => "1 fichier\x03@count fichiers",
      ],
      'Counter' => ["It's @count" => "C'est @count"],
    ]);
    $translation_manager = $this->container->get(TranslationInterface::class);
    \assert($translation_manager instanceof TranslationManager);
    $translation_manager->setDefaultLangcode('fr');
    $render = function (): array {
      $component = Component::load(JsComponent::componentIdFromJavascriptComponentId('greeting'));
      self::assertInstanceOf(ComponentInterface::class, $component);
      $source_plugin = $component->getComponentSource();
      self::assertInstanceOf(JsComponent::class, $source_plugin);
      return $source_plugin->renderComponent(['props' => []], [], 'some-uuid');
    };
    $expected_strings = [
      '' => [
        "1 file\x03@count files" => "1 fichier\x03@count fichiers",
        'Hello @name' => 'Bonjour @name',
        'Read more' => 'Lire la suite',
      ],
      'Counter' => ["It's @count" => "C'est @count"],
    ];

    // Without the Locale module there is no plural formula.
    $island = $render();
    self::assertSame(['strings' => $expected_strings], $island['#attached']['drupalSettings']['canvasData']['v0']['translations']);
    self::assertContains('languages:language_interface', $island['#cache']['contexts']);
    self::assertContains('locale', $island['#cache']['tags']);
    // Changing the strings of an indirect import changes the translations.
    self::assertContains('config:' . $icon->getConfigDependencyName(), $island['#cache']['tags']);

    // External code components attach the translations of the strings their
    // external application's build found, whether Drupal renders them as
    // nothing or renders their fallback implementation.
    $external_strings = [['source' => 'Hello @name'], ['source' => 'Untranslated']];
    foreach (['external_greeting' => NULL, 'external_fallback_greeting' => 'export default function Greeting() {}'] as $id => $js) {
      $external = $create($id, $external_strings);
      $external->set('type', 'external');
      $external->set('js', $js === NULL ? NULL : ['original' => $js, 'compiled' => $js]);
      $external->set('css', $js === NULL ? NULL : ['original' => '', 'compiled' => '']);
      $external->save();
      $component = Component::load(JsComponent::componentIdFromJavascriptComponentId($id));
      self::assertInstanceOf(ComponentInterface::class, $component);
      $external_build = $component->getComponentSource()->renderComponent(['props' => []], [], 'external-uuid', FALSE);
      self::assertSame($js === NULL, isset($external_build[JsComponent::EXTERNAL_RENDER_METADATA]));
      self::assertSame(['strings' => ['' => ['Hello @name' => 'Bonjour @name']]], $external_build['#attached']['drupalSettings']['canvasData']['v0']['translations']);
      self::assertContains('languages:language_interface', $external_build['#cache']['contexts']);
      self::assertContains('locale', $external_build['#cache']['tags']);
      self::assertContains('config:' . $external->getConfigDependencyName(), $external_build['#cache']['tags']);
    }

    // With it, the interface language's plural formula is attached.
    $this->enableModules(['language', 'locale']);
    $this->installSchema('locale', ['locales_source', 'locales_target', 'locales_location']);
    ConfigurableLanguage::createFromLangcode('fr')->save();
    $this->config('system.site')->set('default_langcode', 'fr')->save();
    $this->container->get(LanguageManagerInterface::class)->reset();
    $translation_manager = $this->container->get(TranslationInterface::class);
    \assert($translation_manager instanceof TranslationManager);
    $translation_manager->setDefaultLangcode('fr');
    $this->container->get(PluralFormulaInterface::class)->setPluralFormula('fr', 2, [0 => 0, 1 => 0, 'default' => 1]);
    $island = $render();
    self::assertSame([
      'strings' => $expected_strings,
      'pluralFormula' => [0 => 0, 1 => 0, 'default' => 1],
    ], $island['#attached']['drupalSettings']['canvasData']['v0']['translations']);

    // Saving a code component registers its strings with Locale, so they are
    // translatable before any page renders it.
    $string_storage = $this->container->get(StringStorageInterface::class);
    \assert($string_storage instanceof StringStorageInterface);
    self::assertNull($string_storage->findString(['source' => 'Hello @name', 'context' => '']));
    $greeting = JavaScriptComponent::load('greeting');
    \assert($greeting instanceof JavaScriptComponent);
    $greeting->save();
    $button = JavaScriptComponent::load('button');
    \assert($button instanceof JavaScriptComponent);
    $button->save();
    $locations = static function (string $source, string $context = '') use ($string_storage): ?array {
      $string = $string_storage->findString(['source' => $source, 'context' => $context]);
      return $string ? \array_map(\array_keys(...), $string->getLocations()) : NULL;
    };
    self::assertSame(['js_component' => ['greeting']], $locations('Hello @name'));
    self::assertSame(['js_component' => ['greeting']], $locations("1 file\x03@count files"));
    self::assertSame(['js_component' => ['greeting']], $locations("It's @count", 'Counter'));
    self::assertSame(['js_component' => ['button']], $locations('Read more'));

    // Strings a code component no longer uses are removed, unless they are
    // translated or something else still uses them.
    $string_id = static fn (string $source, string $context = '') => $string_storage->findString(['source' => $source, 'context' => $context])?->getId();
    // Imported from a .po file.
    $string_storage->createTranslation(['lid' => $string_id('Hello @name'), 'language' => 'fr', 'translation' => 'Bonjour @name', 'customized' => LOCALE_NOT_CUSTOMIZED])->save();
    // Entered in the UI.
    $string_storage->createTranslation(['lid' => $string_id("1 file\x03@count files"), 'language' => 'fr', 'translation' => "1 fichier\x03@count fichiers", 'customized' => LOCALE_CUSTOMIZED])->save();
    // Also used outside code components.
    $string_storage->findString(['source' => "It's @count", 'context' => 'Counter'])?->addLocation('path', '/elsewhere')->save();
    $greeting->set('translatableStrings', $button->get('translatableStrings'));
    $greeting->save();
    self::assertSame(['js_component' => ['button', 'greeting']], $locations('Read more'));
    self::assertSame([], $locations('Hello @name'));
    self::assertSame(['path' => ['/elsewhere']], $locations("It's @count", 'Counter'));
    // Other code may translate the same string without adding a location.
    self::assertSame([], $locations("1 file\x03@count files"));
    self::assertEqualsCanonicalizing(['Bonjour @name', "1 fichier\x03@count fichiers"], \array_column($string_storage->getTranslations(['language' => 'fr', 'translated' => TRUE]), 'translation'));

    // Locale also caches lookups of untranslated strings, so deleting a string
    // invalidates them: code that still translates it registers it again.
    $cache = $this->container->get('cache.default');
    \assert($cache instanceof CacheBackendInterface);
    $only_here = $create('only_here', [['source' => 'Only here']]);
    $only_here->save();
    $cache->set('locale_lookup_stand_in', TRUE, tags: ['locale']);
    $only_here->save();
    self::assertNotFalse($cache->get('locale_lookup_stand_in'));
    $only_here->set('translatableStrings', []);
    $only_here->save();
    self::assertNull($locations('Only here'));
    self::assertFalse($cache->get('locale_lookup_stand_in'));

    // Unknown strings, such as of source code saved by an older Canvas CLI,
    // change nothing in Locale, but cannot be translated.
    $button->set('translatableStrings', NULL);
    $button->save();
    self::assertSame(['js_component' => ['button', 'greeting']], $locations('Read more'));
    $greeting->set('translatableStrings', NULL);
    $greeting->save();
    self::assertSame(['js_component' => ['button', 'greeting']], $locations('Read more'));
    self::assertArrayNotHasKey('translations', $render()['#attached']['drupalSettings']['canvasData']['v0'] ?? []);
    $greeting->set('translatableStrings', $button_strings = [['source' => 'Read more']]);
    $greeting->save();
    $button->set('translatableStrings', $button_strings);
    $button->save();

    // Deleting a code component removes the strings only it used.
    $this->installEntitySchema(Page::ENTITY_TYPE_ID);
    $greeting->delete();
    self::assertSame(['js_component' => ['button']], $locations('Read more'));
    $button->delete();
    self::assertNull($locations('Read more'));
  }

  public function testRenderJsComponentPreloadsGlobalFonts(): void {
    $this->generateComponentConfig();

    $file = $this->createManagedFontFile('preloaded.woff2');
    $font_uri = $file->getFileUri();
    \assert(\is_string($font_uri));

    $brand_kit = BrandKit::load(BrandKit::GLOBAL_ID);
    self::assertNotNull($brand_kit);
    $brand_kit->setFonts([
      [
        'id' => '00000000-0000-4000-8000-000000000001',
        'family' => 'Inter',
        'uri' => $font_uri,
        'format' => 'woff2',
        'weight' => '400',
        'style' => 'normal',
      ],
    ]);
    $brand_kit->save();

    $component = Component::load('js.canvas_test_code_components_with_no_props');
    self::assertInstanceOf(ComponentInterface::class, $component);
    $source = $component->getComponentSource();
    self::assertInstanceOf(JsComponent::class, $source);

    $island = $source->renderComponent(['props' => []], $source->getSlotDefinitions(), 'some-uuid');
    $preloads = array_column($island['#attached']['html_head_link'], 0);
    $font_preload = array_values(array_filter(
      $preloads,
      static fn(array $link): bool => ($link['as'] ?? NULL) === 'font',
    ));

    self::assertCount(1, $font_preload);
    self::assertSame('preload', $font_preload[0]['rel']);
    self::assertSame('font/woff2', $font_preload[0]['type']);
    self::assertSame('anonymous', $font_preload[0]['crossorigin']);
    $file_url_generator = $this->container->get(FileUrlGeneratorInterface::class);
    \assert($file_url_generator instanceof FileUrlGeneratorInterface);
    self::assertSame(
      $file_url_generator->generateString($font_uri),
      $font_preload[0]['href'],
    );
  }

  /**
   * Helper function to render a component and assert the result.
   *
   * @param \Drupal\canvas\Entity\Component $component
   * @param bool $preview_requested
   * @param bool $auto_save_exists
   * @param string $expected_result
   *
   * @return void
   */
  private function assertRenderedAstroIsland(
    Component $component,
    bool $preview_requested,
    bool $auto_save_exists,
    string $expected_result,
    CacheableDependencyInterface $expected_cacheability,
  ): void {
    $source = $component->getComponentSource();
    \assert($source instanceof JsComponent);
    $js_component_id = $component->get('source_local_id');
    $js_component = $source->getJavaScriptComponent();
    $expected_component_compiled_js = $js_component->getJs();
    $expected_component_compiled_css = $js_component->getCss();
    $expected_component_props = \array_map(
      fn (array $prop_json_schema) => new EvaluationResult($prop_json_schema['examples'][0]),
      $js_component->getProps() ?? [],
    );

    // Create auto-save entry if that's expected by this test case.
    if ($auto_save_exists) {
      // 'importedJsComponents' is a value sent by the client that is used to
      // determine Javascript Code component dependencies and is not saved
      // directly on the backend.
      // Ensure that the current set of imported JS components continues to
      // be respected.
      // @see \Drupal\canvas\Entity\JavaScriptComponent::addJavaScriptComponentsDependencies().
      $css = $js_component->get('css');
      // We need to make this different to the saved value.
      $css['original'] .= '/**/';
      $js_component->set('css', $css);
      $js_component->updateFromClientSide([
        'importedJsComponents' => \array_map(
          fn (string $config_name): string => str_replace('canvas.js_component.', '', $config_name),
          $js_component->toArray()['dependencies']['enforced']['config'] ?? []
        ),
        'compiled_js' => $js_component->getJs(),
      ]);
      $this->container->get(AutoSaveManager::class)->saveEntity($js_component);
    }

    $island = $source->renderComponent([
      'props' => $expected_component_props,
    ], $source->getSlotDefinitions(), 'some-uuid', $preview_requested);

    self::assertSame($js_component->id(), $island['#machine_name']);

    $this->assertEquals($expected_cacheability, CacheableMetadata::createFromRenderArray($island));

    $crawler = $this->crawlerForRenderArray($island);

    $element = $crawler->filter('canvas-island');
    self::assertCount(1, $element);

    // Note that ::renderComponent adds both canvas_uuid and canvas_slot_ids props but
    // they should not be present as props in the canvas-island element.
    // Ternary because empty arrays are encoded as '[]' in Json::encode().
    $json_expected = (empty($expected_component_props)) ? '{}' :
      Json::encode(\array_map(static fn(EvaluationResult $r): string => Json::encode($r->value), $expected_component_props));
    self::assertJsonStringEqualsJsonString($json_expected, $element->attr('props') ?? '');

    // Assert rendered code component's JS.
    $asset_wrapper = $this->container->get(StreamWrapperManagerInterface::class)->getViaScheme('assets');
    \assert($asset_wrapper instanceof StreamWrapperInterface);
    \assert(\method_exists($asset_wrapper, 'getDirectoryPath'));
    $directory_path = $asset_wrapper->getDirectoryPath();
    $js_hash = Crypt::hmacBase64($expected_component_compiled_js, $js_component->uuid());
    // @phpstan-ignore-next-line
    $expected_js_filename = match ($expected_result) {
      'live' => \sprintf('/%s/astro-island/%s.js', $directory_path, $js_hash),
      'draft' => \sprintf('/canvas/api/v0/auto-saves/js/%s/%s', JavaScriptComponent::ENTITY_TYPE_ID, $js_component_id),
    };
    $element_js_script = $element->attr('component-url');
    self::assertEquals($expected_js_filename, $element_js_script);

    $preloads = \array_column($island['#attached']['html_head_link'], 0);
    $hrefs = \array_column($preloads, 'href');
    self::assertContains($expected_js_filename, $hrefs);

    // Assert import maps are attached.
    $preact_import = NestedArray::getValue($island, ['#attached', 'import_maps', ImportMapResponseAttachmentsProcessor::GLOBAL_IMPORTS, 'preact']);
    self::assertNotNull($preact_import);

    // Assert rendered code component's CSS, if any.
    if ($source->getJavaScriptComponent()->hasCss()) {
      // @phpstan-ignore-next-line
      $expected_css_asset_library = match ($expected_result) {
        'live' => 'canvas/astro_island.%s',
        'draft' => 'canvas/astro_island.%s.draft',
      };
      self::assertContains(\sprintf($expected_css_asset_library, $js_component_id), $island['#attached']['library']);

      // Assert rendered code component's CSS.
      $css_asset = $this->assetResolver->getCssAssets(AttachedAssets::createFromRenderArray($island), FALSE);
      // @phpstan-ignore-next-line
      $css_filename = match ($expected_result) {
        'live' => \sprintf(
          'assets://astro-island/%s.css',
          Crypt::hmacBase64($expected_component_compiled_css, $js_component->uuid()),
        ),
        'draft' => "canvas/api/v0/auto-saves/css/js_component/$js_component_id",
      };
      self::assertEquals($css_filename, reset($css_asset)['data']);
    }
  }

  public function testRewriteExampleUrl(): void {
    self::assertNull(Component::load('js.canvas_test_code_components_captioned_video'));
    $this->generateComponentConfig();
    $video_component = Component::load('js.canvas_test_code_components_captioned_video');
    // @phpstan-ignore-next-line staticMethod.impossibleType
    self::assertInstanceOf(ComponentInterface::class, $video_component);

    $source = $video_component->getComponentSource();
    self::assertInstanceOf(JsComponent::class, $source);

    $assert_cacheability = function (GeneratedUrl $g) {
      self::assertEqualsCanonicalizing([], $g->getCacheTags());
      self::assertEqualsCanonicalizing([], $g->getCacheContexts());
      self::assertSame(Cache::PERMANENT, $g->getCacheMaxAge());
    };

    // Assert that the example assets Canvas ships with are rewritten to include
    // the relative path on the current site.
    $module_path = \Drupal::service(ModuleExtensionList::class)->getPath('canvas');
    self::assertCount(3, JsComponent::EXAMPLE_URL_ALLOW_LIST);
    foreach (JsComponent::EXAMPLE_URL_ALLOW_LIST as $shipped_example_file) {
      $generated_url = $source->rewriteExampleUrl($shipped_example_file);
      self::assertSame(\base_path() . $module_path . $shipped_example_file, $generated_url->getGeneratedUrl());
      $assert_cacheability($generated_url);
    }

    // Assert that full URLs are left alone, and get permanent cacheability.
    $generated_url = $source->rewriteExampleUrl('https://www.example.com/');
    self::assertSame('https://www.example.com/', $generated_url->getGeneratedUrl());
    $assert_cacheability($generated_url);

    // Assert that any other `/ui/assets/…` URL is disallowed, not even one to
    // the containing directory.
    // Rationale: avoid security concerns by not relying on file_exists(),
    // potential bypasses of that, and instead only allow the listed examples.
    self::assertSame('/ui/assets/videos', dirname(JsComponent::EXAMPLE_VIDEO_VERTICAL));
    self::assertSame('/ui/assets/documents', dirname(JsComponent::EXAMPLE_DOCUMENT));
    foreach (['/ui/assets/videos', '/ui/assets/documents'] as $example_directory) {
      try {
        $source->rewriteExampleUrl($example_directory);
        $this->fail();
      }
      catch (\InvalidArgumentException $e) {
        self::assertSame('Default images for Javascript Components must be a fully-qualified URL with both scheme and host.', $e->getMessage());
      }
    }

    // Assert that neither a prefix nor a suffix is tolerated: only the exact
    // allow-listed strings are allowed.
    // Rationale: configuration management DX is degraded if the example is
    // environment-dependent (Drupal served from root vs subdir, Canvas module
    // installation location).
    try {
      $source->rewriteExampleUrl('/subdir' . JsComponent::EXAMPLE_VIDEO_VERTICAL);
      $this->fail();
    }
    catch (\InvalidArgumentException $e) {
      self::assertSame('Default images for Javascript Components must be a fully-qualified URL with both scheme and host.', $e->getMessage());
    }
    try {
      $source->rewriteExampleUrl(JsComponent::EXAMPLE_VIDEO_VERTICAL . '?foo=bar');
      $this->fail();
    }
    catch (\InvalidArgumentException $e) {
      self::assertSame('Default images for Javascript Components must be a fully-qualified URL with both scheme and host.', $e->getMessage());
    }
  }

  public function testRenderExternalComponent(): void {
    $external = JavaScriptComponent::create([
      'machineName' => 'external_test',
      'name' => 'External test',
      'status' => TRUE,
      'type' => 'external',
      'required' => [],
      'props' => [
        'title' => [
          'type' => 'string',
          'title' => 'Title',
          'examples' => ['External title'],
        ],
      ],
      'slots' => [
        'content' => [
          'title' => 'Content',
        ],
      ],
      'dataDependencies' => [],
    ]);
    $external->save();

    $component = Component::load('js.external_test');
    self::assertInstanceOf(Component::class, $component);
    $source = $component->getComponentSource();
    self::assertInstanceOf(JsComponent::class, $source);
    $inputs = [
      JsComponent::EXPLICIT_INPUT_NAME => [
        'title' => new EvaluationResult('Rendered by the app'),
      ],
    ];

    $preview = $source->renderComponent($inputs, [], 'external-uuid', TRUE);
    self::assertSame('', $preview['#markup']);
    self::assertArrayNotHasKey('#attached', $preview);
    self::assertSame([
      'component_id' => 'js.external_test',
      'component_uuid' => 'external-uuid',
      'props' => ['title' => 'Rendered by the app'],
    ], $preview[JsComponent::EXTERNAL_RENDER_METADATA]);
    self::assertContains('config:canvas_headless.settings', $preview['#cache']['tags']);

    $live = $source->renderComponent($inputs, [], 'external-uuid', FALSE);
    self::assertSame($preview, $live);
    $client_side_info = $source->getClientSideInfo($component);
    self::assertArrayHasKey('type', $client_side_info);
    self::assertArrayHasKey('hasFallbackImplementation', $client_side_info);
    self::assertSame('external', $client_side_info['type']);
    self::assertFalse($client_side_info['hasFallbackImplementation']);

    $fallback = JavaScriptComponent::create([
      'machineName' => 'external_fallback',
      'name' => 'External fallback',
      'status' => TRUE,
      'type' => 'external',
      'required' => [],
      'props' => [
        'title' => [
          'type' => 'string',
          'title' => 'Title',
          'examples' => ['Fallback title'],
        ],
      ],
      'slots' => [],
      'js' => [
        'original' => 'export default function ExternalFallback() {}',
        'compiled' => 'export default function ExternalFallback() {}',
      ],
      'css' => [
        'original' => '.external-fallback { display: block; }',
        'compiled' => '.external-fallback{display:block}',
      ],
      'dataDependencies' => [],
    ]);
    $fallback->save();

    $fallback_component = Component::load('js.external_fallback');
    self::assertInstanceOf(Component::class, $fallback_component);
    $fallback_source = $fallback_component->getComponentSource();
    self::assertInstanceOf(JsComponent::class, $fallback_source);
    $fallback_inputs = [
      JsComponent::EXPLICIT_INPUT_NAME => [
        'title' => new EvaluationResult('Rendered by Drupal'),
      ],
    ];

    $fallback_preview = $fallback_source->renderComponent($fallback_inputs, [], 'fallback-uuid', TRUE);
    self::assertSame('astro_island', $fallback_preview['#type']);
    self::assertContains('canvas/astro_island.external_fallback.draft', $fallback_preview['#attached']['library']);
    self::assertArrayNotHasKey(JsComponent::EXTERNAL_RENDER_METADATA, $fallback_preview);
    self::assertContains('config:canvas_headless.settings', $fallback_preview['#cache']['tags']);

    $fallback_live = $fallback_source->renderComponent($fallback_inputs, [], 'fallback-uuid', FALSE);
    self::assertSame('astro_island', $fallback_live['#type']);
    self::assertContains('canvas/astro_island.external_fallback', $fallback_live['#attached']['library']);
    $fallback_info = $fallback_source->getClientSideInfo($fallback_component);
    self::assertArrayHasKey('type', $fallback_info);
    self::assertArrayHasKey('hasFallbackImplementation', $fallback_info);
    self::assertSame('external', $fallback_info['type']);
    self::assertTrue($fallback_info['hasFallbackImplementation']);
  }

  /**
   * Tests calculate dependencies.
   *
   * @legacy-covers \Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent::calculateDependencies
   */
  #[Depends('testDiscovery')]
  public function testCalculateDependencies(array $component_ids): void {
    self::assertSame([
      'js.canvas_test_code_components_captioned_video' => [
        'config' => [
          'field.field.media.video.field_media_video_file',
          'media.type.video',
          'canvas.js_component.canvas_test_code_components_captioned_video',
        ],
        'content' => [],
        'module' => [
          'core',
          'file',
          'media',
          'media_library',
          'options',
        ],
      ],
      'js.canvas_test_code_components_interactive' => [
        'module' => [
          'core',
        ],
        'config' => [
          'canvas.js_component.canvas_test_code_components_interactive',
        ],
      ],
      'js.canvas_test_code_components_using_drupalsettings_get_site_data' => [
        'config' => [
          'canvas.js_component.canvas_test_code_components_using_drupalsettings_get_site_data',
        ],
      ],
      'js.canvas_test_code_components_using_drupalsettings_get_theme_assets' => [
        'config' => [
          'canvas.js_component.canvas_test_code_components_using_drupalsettings_get_theme_assets',
        ],
      ],
      'js.canvas_test_code_components_using_get_page_data' => [
        'config' => [
          'canvas.js_component.canvas_test_code_components_using_get_page_data',
        ],
      ],
      'js.canvas_test_code_components_using_imports' => [
        'config' => [
          'canvas.js_component.canvas_test_code_components_using_imports',
        ],
      ],
      'js.canvas_test_code_components_vanilla_image' => [
        'config' => [
          'image.style.canvas_parametrized_width',
          'canvas.js_component.canvas_test_code_components_vanilla_image',
        ],
        'module' => [
          'file',
          'image',
        ],
      ],
      'js.canvas_test_code_components_with_array_enums' => [
        'module' => [
          'core',
          'options',
        ],
        'config' => [
          'canvas.js_component.canvas_test_code_components_with_array_enums',
        ],
      ],
      'js.canvas_test_code_components_with_array_props' => [
        'config' => [
          'image.style.canvas_parametrized_width',
          'canvas.js_component.canvas_test_code_components_with_array_props',
        ],
        'module' => [
          'core',
          'file',
          'image',
          'link',
        ],
      ],
      'js.canvas_test_code_components_with_enums' => [
        'module' => [
          'core',
          'options',
        ],
        'config' => [
          'canvas.js_component.canvas_test_code_components_with_enums',
        ],
      ],
      'js.canvas_test_code_components_with_link_prop' => [
        'module' => [
          'core',
          'link',
        ],
        'config' => [
          'canvas.js_component.canvas_test_code_components_with_link_prop',
        ],
      ],
      'js.canvas_test_code_components_with_no_props' => [
        'config' => [
          'canvas.js_component.canvas_test_code_components_with_no_props',
        ],
      ],
      'js.canvas_test_code_components_with_props' => [
        'module' => [
          'core',
        ],
        'config' => [
          'canvas.js_component.canvas_test_code_components_with_props',
        ],
      ],
      'js.canvas_test_code_components_with_slots' => [
        'module' => [
          'core',
        ],
        'config' => [
          'canvas.js_component.canvas_test_code_components_with_slots',
        ],
      ],
    ], $this->callSourceMethodForEach('calculateDependencies', $component_ids));
  }

  protected function alterEnvironmentForCrashTestDummyComponentTree(string $component_id, array $inputs): void {
    // The test case that tries to pass a string where an integer is needed.
    if (\array_key_exists('age', $inputs) && $inputs['age'] === "It's rude to ask") {
      $component = Component::load($component_id);
      self::assertInstanceOf(Component::class, $component);
      self::assertCount(1, $component->getVersions());
      $new_settings = $component->getSettings();
      self::assertSame('integer', $new_settings['prop_field_definitions']['age']['field_type']);
      $new_settings['prop_field_definitions']['age']['field_type'] = 'string';
      $new_settings['prop_field_definitions']['age']['default_value'][0] = ['value' => 'Oh hi'];
      $new_settings['prop_field_definitions']['age']['expression'] = 'ℹ︎string␟value';
      $new_settings['prop_field_definitions']['age']['field_widget'] = 'string_textfield';
      $source = $this->container->get(ComponentSourceManager::class)->createInstance(JsComponent::SOURCE_PLUGIN_ID, [
        'local_source_id' => JsComponentDiscovery::getSourceSpecificComponentId($component_id),
        ...$new_settings,
      ]);
      \assert($source instanceof ComponentSourceBase);
      $component->createVersion($source->generateVersionHash())
        ->setSettings($new_settings)
        ->save();
      self::assertCount(2, $component->getVersions());
    }
  }

  /**
   * {@inheritdoc}
   */
  public static function providerRenderComponentFailure(): \Generator {
    // Drupal 11.5 changed core's component metadata schema, which shortened
    // the JSON Schema error message for invalid values.
    // @see https://www.drupal.org/i/3554720
    $or_an_object = version_compare(\Drupal::VERSION, '11.5', '>=') ? '' : ' or an object';
    $component_id = JsComponent::componentIdFromJavascriptComponentId('canvas_test_code_components_with_props');
    yield "JS Component with valid props, without exception" => [
      'component_id' => $component_id,
      'inputs' => [
        'age' => 19,
        'name' => 'Tilly',
      ],
      'expected_validation_errors' => [],
      'expected_exception' => NULL,
      'expected_output_selector' => \sprintf('canvas-island[uid="%s"][props*="Tilly"][props*="19"]', self::UUID_CRASH_TEST_DUMMY),
    ];

    // Garbage (non-existent) prop should result in:
    // - validation error (since 1.1.0)
    // - hydration failing (`::getExplicitInput()` throwing an exception)
    // TRICKY: This did not trigger a validation error before 1.1.0. Component
    // instances created before 1.1.0 may still exist (they are not
    // automatically updated), so expect the exception that occurs during
    // hydration to appear similar to a rendering exception.
    // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase::getExplicitInput()
    // @see https://www.drupal.org/project/canvas/issues/3524401
    yield "JS Component with extraneous prop, validation error (since 1.1.0), with hydration exception visible similar to rendering exception" => [
      'component_id' => $component_id,
      'inputs' => [
        'age' => 19,
        'name' => 'Tilly',
        // But instead trigger a crash during hydration.
        // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase::getExplicitInput()
        'hydration_should_fail_on_this_non_existent_value' => TRUE,
      ],
      'expected_validation_errors' => [
        '2.inputs.3204a711-a1bd-401d-9ce0-895665487eaa.hydration_should_fail_on_this_non_existent_value' => 'Component `3204a711-a1bd-401d-9ce0-895665487eaa`: the `hydration_should_fail_on_this_non_existent_value` prop is not defined.',
      ],
      'expected_exception' => [
        'class' => \OutOfRangeException::class,
        'message' => '\'hydration_should_fail_on_this_non_existent_value\' is not a prop on this version of the Component \'Code component: <em class="placeholder">With props</em>\'.',
      ],
      'expected_output_selector' => NULL,
    ];

    yield "JS Component with valid props, JSON encoding exception" => [
      'component_id' => $component_id,
      'inputs' => [
        'age' => 19,
        'name' => IslandCastaway::WILSON,
      ],
      'expected_validation_errors' => [],
      'expected_exception' => [
        'class' => \Error::class,
        'message' => 'Wilson is a ball, not a person',
      ],
      'expected_output_selector' => NULL,
    ];

    yield "JS Component with invalid props (wrong shape: string instead of integer!), validation error" => [
      'component_id' => $component_id,
      'inputs' => [
        'age' => "It's rude to ask",
        'name' => 'Tilly',
      ],
      'expected_validation_errors' => [
        \sprintf('2.inputs.%s.age', self::UUID_CRASH_TEST_DUMMY) => 'String value found, but an integer' . $or_an_object . ' is required. The provided value is: "It\'s rude to ask".',
      ],
      'expected_exception' => [
        'class' => InvalidComponentException::class,
        'message' => 'String value found, but an integer' . $or_an_object . ' is required.',
      ],
      'expected_output_selector' => NULL,
    ];
    // Missing required props from the active version will be assigned on
    // hydration so no exception occurs.
    yield "JS Component with missing required props, validation error without exception" => [
      'component_id' => $component_id,
      'inputs' => [],
      'expected_validation_errors' => [
        \sprintf('2.inputs.%s.name', self::UUID_CRASH_TEST_DUMMY) => 'The property name is required.',
      ],
      'expected_exception' => NULL,
      'expected_output_selector' => \sprintf('canvas-island[uid="%s"][props*="Canvas"]', self::UUID_CRASH_TEST_DUMMY),
    ];
  }

  /**
   * Tests that component dependencies are properly added to import maps.
   */
  #[TestWith([FALSE, FALSE, FALSE, "live"])]
  #[TestWith([FALSE, FALSE, TRUE, "live"])]
  #[TestWith([FALSE, TRUE, FALSE, "live"])]
  #[TestWith([FALSE, TRUE, TRUE, "live"])]
  #[TestWith([TRUE, FALSE, FALSE, "draft"])]
  #[TestWith([TRUE, FALSE, TRUE, "draft"])]
  #[TestWith([TRUE, TRUE, FALSE, "draft"])]
  #[TestWith([TRUE, TRUE, TRUE, "draft"])]
  public function testImportMaps(bool $preview, bool $create_auto_save, bool $create_dependency_auto_save, string $dependencies_expected_result): void {
    \assert(\in_array($dependencies_expected_result, ['draft', 'live'], TRUE));
    $file_generator = $this->container->get(FileUrlGeneratorInterface::class);
    \assert($file_generator instanceof FileUrlGeneratorInterface);

    $nested_dependency_js_component = JavaScriptComponent::create([
      'machineName' => 'nested_dependency_component',
      'name' => 'Nested Dependency Component',
      'status' => TRUE,
      'props' => [],
      'slots' => [],
      'css' => [
        'original' => '.dependency { color: blue; }',
        'compiled' => '.dependency{color:blue;}',
      ],
      'js' => [
        'original' => 'console.log("nested dependency loaded");',
        'compiled' => 'console.log("nested dependency loaded");',
      ],
      'dataDependencies' => [],
    ]);
    $nested_dependency_js_component->save();
    // Create a dependency component first.
    $dependency_js_component = JavaScriptComponent::create([
      'machineName' => 'dependency_component',
      'name' => 'Dependency Component',
      'status' => TRUE,
      'props' => [],
      'slots' => [],
      'css' => [
        'original' => '.dependency { color: blue; }',
        'compiled' => '.dependency{color:blue;}',
      ],
      'js' => [
        'original' => 'console.log("dependency loaded");',
        'compiled' => 'console.log("dependency loaded");',
      ],
      'dataDependencies' => [],
    ]);
    $dependency_js_component->save();
    $js_component_data = $dependency_js_component->normalizeForClientSide()->values;
    $js_component_data['importedJsComponents'] = ['nested_dependency_component'];
    $dependency_js_component->updateFromClientSide($js_component_data);
    $dependency_js_component->save();

    $dependency_js_component_without_css = JavaScriptComponent::create([
      'machineName' => 'dependency_component_no_css',
      'name' => 'Dependency Component No CSS',
      'status' => TRUE,
      'props' => [],
      'slots' => [],
      'css' => [
        'original' => '',
        'compiled' => '',
      ],
      'js' => [
        'original' => 'console.log("dependency with no css loaded");',
        'compiled' => 'console.log("dependency with no css loaded");',
      ],
      'dataDependencies' => [],
    ]);
    $dependency_js_component_without_css->save();

    // Create the main component that depends on the dependency component.
    $js_component = JavaScriptComponent::create([
      'machineName' => $this->randomMachineName(),
      'name' => $this->getRandomGenerator()->sentences(5),
      'status' => TRUE,
      'props' => [
        'title' => [
          'type' => 'string',
          'title' => 'Title',
          'examples' => ['A title'],
        ],
      ],
      'required' => ['title'],
      'slots' => [],
      'css' => [
        'original' => '.test { display: none; }',
        'compiled' => '.test{display:none;}',
      ],
      'js' => [
        'original' => 'console.log( "hey" );',
        'compiled' => 'console.log("hey");',
      ],
      'dataDependencies' => [],
    ]);
    $js_component->save();

    // Add the dependency through client API.
    $js_component_data = $js_component->normalizeForClientSide()->values;
    $js_component_data['importedJsComponents'] = ['dependency_component', 'dependency_component_no_css'];
    $js_component->updateFromClientSide($js_component_data);
    $js_component->save();

    $autoSave = $this->container->get(AutoSaveManager::class);
    \assert($autoSave instanceof AutoSaveManager);
    $touch_component = function (JavaScriptComponent $component) {
      $css = $component->get('css');
      // We need to make this different to the saved value.
      $css['original'] .= '/**/';
      $component->set('css', $css);
    };
    if ($create_auto_save) {
      $touch_component($js_component);
      $js_component->updateFromClientSide([
        'importedJsComponents' => [
          'dependency_component',
          'dependency_component_no_css',
        ],
        'compiledJs' => $js_component->getJs(),
      ]);
      $autoSave->saveEntity($js_component);
    }
    if ($create_dependency_auto_save) {
      $touch_component($dependency_js_component);
      $dependency_js_component->updateFromClientSide([
        'importedJsComponents' => ['nested_dependency_component'],
        'compiledJs' => $dependency_js_component->getJs(),
      ]
      );
      $autoSave->saveEntity($dependency_js_component);

      $touch_component($dependency_js_component_without_css);
      $dependency_js_component_without_css->updateFromClientSide([
        'importedJsComponents' => [],
        'compiledJs' => $dependency_js_component_without_css->getJs(),
      ]);

      $autoSave->saveEntity($dependency_js_component_without_css);

      $touch_component($nested_dependency_js_component);
      $nested_dependency_js_component->updateFromClientSide([
        'importedJsComponents' => [],
        'compiledJs' => $nested_dependency_js_component->getJs(),
      ]);
      $autoSave->saveEntity($nested_dependency_js_component);
    }

    $component = Component::load(JsComponent::componentIdFromJavascriptComponentId((string) $js_component->id()));
    \assert($component instanceof ComponentInterface);
    $source = $component->getComponentSource();
    \assert($source instanceof ComponentSourceWithSlotsInterface);
    $rendered_component = $source->renderComponent(self::getDefaultInputForJsonSchemaProps($component), $source->getSlotDefinitions(), 'test-uuid', $preview);
    self::assertArrayHasKey('#import_maps', $rendered_component);
    self::assertArrayHasKey(ImportMapResponseAttachmentsProcessor::SCOPED_IMPORTS, $rendered_component['#import_maps']);
    $scoped_import_maps = $rendered_component['#import_maps']['scopes'];
    $dependency_import_key = $dependency_js_component->getComponentUrl($file_generator, $preview);
    $nested_dependency_key = $nested_dependency_js_component->getComponentUrl($file_generator, $preview);
    $dependency_without_css_import_key = $dependency_js_component_without_css->getComponentUrl($file_generator, $preview);
    self::assertArrayHasKey($dependency_import_key, $scoped_import_maps);
    self::assertNotEmpty($rendered_component['#attached']['library']);
    $attached_libraries = $rendered_component['#attached']['library'];
    // The dependency without CSS should ALSO have its library attached, because
    // that is how every code component's dependency on the global asset library
    // is declared.
    if ($preview) {
      self::assertContains('canvas/astro_island.dependency_component_no_css.draft', $attached_libraries);
      self::assertNotContains('canvas/astro_island.dependency_component_no_css', $attached_libraries);
    }
    else {
      self::assertNotContains('canvas/astro_island.dependency_component_no_css.draft', $attached_libraries);
      self::assertContains('canvas/astro_island.dependency_component_no_css', $attached_libraries);
    }
    if ($dependencies_expected_result === 'draft') {
      $nested_dependency_js_path = base_path() . 'canvas/api/v0/auto-saves/js/js_component/nested_dependency_component';
      self::assertContains('canvas/astro_island.dependency_component.draft', $attached_libraries);
      self::assertContains('canvas/astro_island.nested_dependency_component.draft', $attached_libraries);
      self::assertNotContains('canvas/astro_island.dependency_component', $attached_libraries);
    }
    else {
      $nested_dependency_js_path = $file_generator->generateString($nested_dependency_js_component->getJsPath());
      self::assertContains('canvas/astro_island.dependency_component', $attached_libraries);
      self::assertNotContains('canvas/astro_island.dependency_component.draft', $attached_libraries);
    }
    self::assertEquals(['@/components/nested_dependency_component' => $nested_dependency_js_path], $scoped_import_maps[$dependency_import_key]);
    self::assertArrayNotHasKey($nested_dependency_key, $scoped_import_maps);
    self::assertArrayNotHasKey($dependency_without_css_import_key, $scoped_import_maps);

    // If we created an auto-save entry for the main component, and we are in
    // preview ensure that if the dependencies are changed in the auto-save
    // entry it is reflected in the import map and attached libraries.
    if ($create_auto_save && $preview) {
      // Remove both dependencies from the auto-save entry.
      $touch_component($js_component);
      $js_component->updateFromClientSide([
        'importedJsComponents' => [],
        'compiledJs' => $js_component->getJs(),
      ]);
      $autoSave->saveEntity(
        $js_component,
      );
      $rendered_component = $source->renderComponent(self::getDefaultInputForJsonSchemaProps($component), $source->getSlotDefinitions(), 'test-uuid', $preview);
      self::assertArrayHasKey('#import_maps', $rendered_component);
      self::assertArrayHasKey(ImportMapResponseAttachmentsProcessor::SCOPED_IMPORTS, $rendered_component['#import_maps']);
      self::assertEmpty($rendered_component['#import_maps'][ImportMapResponseAttachmentsProcessor::SCOPED_IMPORTS]);
      self::assertNotEmpty($rendered_component['#attached']['library']);
      self::assertEmpty(array_filter(
        $rendered_component['#attached']['library'],
        static fn($library) => str_contains($library, 'dependency_component')
      ));
    }
  }

  /**
   * Tests scoped import maps when a leaf is both a direct and transitive dep.
   *
   * Diamond shape: `diamond_top` directly imports `diamond_leaf` AND
   * `diamond_middle`; `diamond_middle` also imports `diamond_leaf`. Every
   * component that imports `diamond_leaf` must have an entry for
   * `@/components/diamond_leaf` in its own scope, because the browser switches
   * the active import-map scope when it loads each module file. There is no
   * global mapping for `@/components/*`, so a missing entry in the leaf's
   * importer scope leaves the bare specifier unresolvable at runtime.
   */
  public function testImportMapsWithDiamondDependency(): void {
    $file_generator = $this->container->get(FileUrlGeneratorInterface::class);
    \assert($file_generator instanceof FileUrlGeneratorInterface);

    // The shared leaf, alphabetically first among the top's direct deps. This
    // ordering is the trigger: `JavaScriptComponent::getComponentDependencies()`
    // iterates dependencies in the order Drupal sorts config dependencies, so
    // the top component visits `diamond_leaf` before `diamond_middle`.
    $leaf = JavaScriptComponent::create([
      'machineName' => 'diamond_leaf',
      'name' => 'Diamond Leaf',
      'status' => TRUE,
      'props' => [],
      'slots' => [],
      'css' => ['original' => '', 'compiled' => ''],
      'js' => [
        'original' => 'console.log("leaf");',
        'compiled' => 'console.log("leaf");',
      ],
      'dataDependencies' => [],
    ]);
    $leaf->save();

    // The intermediate; imports the shared leaf.
    $middle = JavaScriptComponent::create([
      'machineName' => 'diamond_middle',
      'name' => 'Diamond Middle',
      'status' => TRUE,
      'props' => [],
      'slots' => [],
      'css' => ['original' => '', 'compiled' => ''],
      'js' => [
        'original' => 'import "@/components/diamond_leaf";',
        'compiled' => 'import "@/components/diamond_leaf";',
      ],
      'dataDependencies' => [],
    ]);
    $middle->save();
    $middle_data = $middle->normalizeForClientSide()->values;
    $middle_data['importedJsComponents'] = ['diamond_leaf'];
    $middle->updateFromClientSide($middle_data);
    $middle->save();

    // The top of the diamond; imports BOTH the shared leaf and the
    // intermediate.
    $top = JavaScriptComponent::create([
      'machineName' => 'diamond_top',
      'name' => 'Diamond Top',
      'status' => TRUE,
      'props' => [],
      'slots' => [],
      'css' => ['original' => '', 'compiled' => ''],
      'js' => [
        'original' => 'import "@/components/diamond_leaf"; import "@/components/diamond_middle";',
        'compiled' => 'import "@/components/diamond_leaf"; import "@/components/diamond_middle";',
      ],
      'dataDependencies' => [],
    ]);
    $top->save();
    $top_data = $top->normalizeForClientSide()->values;
    $top_data['importedJsComponents'] = ['diamond_leaf', 'diamond_middle'];
    $top->updateFromClientSide($top_data);
    $top->save();

    $component = Component::load(JsComponent::componentIdFromJavascriptComponentId((string) $top->id()));
    \assert($component instanceof ComponentInterface);
    $source = $component->getComponentSource();
    \assert($source instanceof ComponentSourceWithSlotsInterface);
    $rendered = $source->renderComponent(self::getDefaultInputForJsonSchemaProps($component), $source->getSlotDefinitions(), 'test-uuid', FALSE);

    self::assertArrayHasKey('#import_maps', $rendered);
    self::assertArrayHasKey(ImportMapResponseAttachmentsProcessor::SCOPED_IMPORTS, $rendered['#import_maps']);
    $scopes = $rendered['#import_maps'][ImportMapResponseAttachmentsProcessor::SCOPED_IMPORTS];

    $top_url = $top->getComponentUrl($file_generator, FALSE);
    $middle_url = $middle->getComponentUrl($file_generator, FALSE);
    $leaf_url = $leaf->getComponentUrl($file_generator, FALSE);

    // The top component scope must reference both of its direct imports.
    self::assertArrayHasKey($top_url, $scopes);
    self::assertSame($leaf_url, $scopes[$top_url]['@/components/diamond_leaf'] ?? NULL);
    self::assertSame($middle_url, $scopes[$top_url]['@/components/diamond_middle'] ?? NULL);

    // The intermediate component must ALSO carry the leaf in its own scope:
    // the browser will load `diamond_middle.js`, switch to that scope, then
    // resolve `@/components/diamond_leaf` from within it.
    self::assertArrayHasKey($middle_url, $scopes, 'Intermediate has its own import-map scope.');
    self::assertSame(
      $leaf_url,
      $scopes[$middle_url]['@/components/diamond_leaf'] ?? NULL,
      'Intermediate scope still maps the shared leaf when the leaf is also a direct sibling of the top.',
    );

    // The leaf itself has no dependencies and so no scope of its own.
    self::assertArrayNotHasKey($leaf_url, $scopes);
  }

  /**
   * Orders the well-known image shape's props per core version.
   *
   * Drupal 11.4 started casting configuration data against config schema on
   * every save. Hence for `type: object` props, the example order is no longer
   * respected, and instead the config schema order is.
   * The config schema order in turn is determined by the JSON schema definition
   * for a prop, thanks to \Drupal\canvas\Config\Schema\ComponentInputsMapping.
   *
   * @return array<string, int|string>
   *
   * @see schema.json
   * @see https://www.drupal.org/node/3348180
   * @see https://www.drupal.org/project/drupal/issues/3347842
   * @see https://git.drupalcode.org/project/canvas/-/merge_requests/1332#note_1424036
   */
  private static function expectImagePropsInExampleOrderOn113(int $width, int $height, string $alt): array {
    // DeprecationHelper treats `11.4-dev` and `11.4.x-dev` as `11.4.0`, while
    // plain version_compare() sorts them below `11.4`.
    return DeprecationHelper::backwardsCompatibleCall(
      \Drupal::VERSION,
      '11.4',
      fn () => ['alt' => $alt, 'width' => $width, 'height' => $height],
      fn () => ['width' => $width, 'height' => $height, 'alt' => $alt],
    );
  }

  /**
   * {@inheritdoc}
   */
  public static function getExpectedClientSideInfo(): array {
    return [
      'js.canvas_test_code_components_captioned_video' => [
        'expected_output_selectors' => [
          'canvas-island[opts*="Captioned video"][props*="bird_vertical"]',
          'script[blocking="render"][src*="/packages/astro-hydration/dist/canvas-client.js"]',
        ],
        'source' => 'Code component',
        'metadata' => ['slots' => []],
        'propSources' => [
          'video' => [
            'required' => TRUE,
            'jsonSchema' => [
              'type' => 'object',
              'title' => 'video',
              'required' => ['src'],
              'properties' => [
                'src' => [
                  'title' => 'Video URL',
                  'type' => 'string',
                  'format' => 'uri-reference',
                  'contentMediaType' => 'video/*',
                  'x-allowed-schemes' => ['http', 'https'],
                ],
                'poster' => [
                  'title' => 'Poster image URL',
                  'type' => 'string',
                  'format' => 'uri-reference',
                  'contentMediaType' => 'image/*',
                  'x-allowed-schemes' => ['http', 'https'],
                ],
              ],
            ],
            'sourceType' => 'static:field_item:entity_reference',
            // @see \Drupal\canvas\Hook\ShapeMatchingHooks::mediaLibraryStorablePropShapeAlter()
            'expression' => 'ℹ︎entity_reference␟entity␜␜entity:media:video␝field_media_video_file␞␟{src↝entity␜␜entity:file␝uri␞␟url}',
            'sourceTypeSettings' => [
              'storage' => [
                'target_type' => 'media',
              ],
              'instance' => [
                'handler' => 'default:media',
                'handler_settings' => [
                  'target_bundles' => [
                    'video' => 'video',
                  ],
                ],
              ],
            ],
            'default_values' => [
              'source' => [],
              'resolved' => [
                'src' => rtrim(\base_path(), '/') . self::getCiModulePath() . '/ui/assets/videos/bird_vertical.mp4',
                'poster' => 'https://placehold.co/1080x1920.png?text=Vertical',
              ],
            ],
          ],
          'displayWidth' => [
            'required' => FALSE,
            'jsonSchema' => [
              'type' => 'integer',
              'enum' => [200, 300, 400, 500],
            ],
            'sourceType' => 'static:field_item:list_integer',
            'expression' => 'ℹ︎list_integer␟value',
            'sourceTypeSettings' => [
              'storage' => [
                'allowed_values_function' => 'canvas_load_allowed_values_for_component_prop',
              ],
            ],
            'default_values' => [
              'source' => [
                0 => ['value' => 400],
              ],
              'resolved' => 400,
            ],
          ],
          'caption' => [
            'required' => TRUE,
            'jsonSchema' => [
              'type' => 'string',
            ],
            'sourceType' => 'static:field_item:string',
            'expression' => 'ℹ︎string␟value',
            'default_values' => [
              'source' => [
                0 => ['value' => 'A video'],
              ],
              'resolved' => 'A video',
            ],
          ],
        ],
        'transforms' => [],
      ],
      'js.canvas_test_code_components_interactive' => [
        'expected_output_selectors' => [
          'canvas-island[opts*="Interactive"][props*="name"][props*="Count"]',
          'script[blocking="render"][src*="/packages/astro-hydration/dist/canvas-client.js"]',
        ],
        'source' => 'Code component',
        'metadata' => [
          'slots' => [
            'description' => [
              'title' => 'Description',
              'examples' => ['<p>Example description</p>'],
            ],
          ],
        ],
        'propSources' => [
          'name' => [
            'required' => TRUE,
            'jsonSchema' => [
              'type' => 'string',
            ],
            'sourceType' => 'static:field_item:string',
            'expression' => 'ℹ︎string␟value',
            'default_values' => [
              'source' => [
                0 => ['value' => 'Count'],
              ],
              'resolved' => 'Count',
            ],
          ],
        ],
        'transforms' => [],
      ],
      'js.canvas_test_code_components_using_drupalsettings_get_site_data' => [
        'expected_output_selectors' => [
          'canvas-island[opts*="Using drupalSettings getSiteData"][props="{}"]',
          'script[blocking="render"][src*="/packages/astro-hydration/dist/canvas-client.js"]',
        ],
        'source' => 'Code component',
        'metadata' => ['slots' => []],
        'propSources' => [],
        'transforms' => [],
      ],
      'js.canvas_test_code_components_using_drupalsettings_get_theme_assets' => [
        'expected_output_selectors' => [
          'canvas-island[opts*="Using drupalSettings getThemeAssets"][props="{}"]',
          'script[blocking="render"][src*="/packages/astro-hydration/dist/canvas-client.js"]',
        ],
        'source' => 'Code component',
        'metadata' => ['slots' => []],
        'propSources' => [],
        'transforms' => [],
      ],
      'js.canvas_test_code_components_using_get_page_data' => [
        'expected_output_selectors' => [
          'canvas-island[opts*="Using drupalSettings getPageData"][props="{}"]',
          'script[blocking="render"][src*="/packages/astro-hydration/dist/canvas-client.js"]',
        ],
        'source' => 'Code component',
        'metadata' => ['slots' => []],
        'propSources' => [],
        'transforms' => [],
      ],
      'js.canvas_test_code_components_using_imports' => [
        'expected_output_selectors' => [
          'canvas-island[opts*="using imports"]',
          'script[blocking="render"][src*="/packages/astro-hydration/dist/canvas-client.js"]',
        ],
        'source' => 'Code component',
        'metadata' => ['slots' => []],
        'propSources' => [],
        'transforms' => [],
      ],
      'js.canvas_test_code_components_vanilla_image' => [
        'expected_output_selectors' => [
          'canvas-island[opts*="Vanilla Image"][props*="placehold.co"]',
          'script[blocking="render"][src*="/packages/astro-hydration/dist/canvas-client.js"]',
        ],
        'source' => 'Code component',
        'metadata' => ['slots' => []],
        'propSources' => [
          'image' => [
            'required' => FALSE,
            'jsonSchema' => [
              'type' => 'object',
              'title' => 'image',
              'required' => [
                0 => 'src',
              ],
              'properties' => [
                'src' => [
                  'title' => 'Image URL',
                  'type' => 'string',
                  'format' => 'uri-reference',
                  'contentMediaType' => 'image/*',
                  'x-allowed-schemes' => ['http', 'https'],
                ],
                'alt' => [
                  'title' => 'Alternative text',
                  'type' => 'string',
                ],
                'width' => [
                  'title' => 'Image width',
                  'type' => 'integer',
                ],
                'height' => [
                  'title' => 'Image height',
                  'type' => 'integer',
                ],
              ],
            ],
            'sourceType' => 'static:field_item:image',
            'expression' => 'ℹ︎image␟{src↠src_with_alternate_widths,alt↠alt,width↠width,height↠height}',
            'default_values' => [
              'source' => [],
              'resolved' => [
                'src' => 'https://placehold.co/1200x900@2x.png',
                ...self::expectImagePropsInExampleOrderOn113(1200, 900, 'Example image placeholder'),
              ],
            ],
          ],
        ],
        'transforms' => [],
      ],
      'js.canvas_test_code_components_with_array_enums' => [
        'expected_output_selectors' => [
          'canvas-island[opts*="With array enums"][props*="sizes"]',
          'script[blocking="render"][src*="/packages/astro-hydration/dist/canvas-client.js"]',
        ],
        'source' => 'Code component',
        'metadata' => [
          'slots' => [],
        ],
        'propSources' => [
          'sizes' => [
            'required' => FALSE,
            'jsonSchema' => [
              'type' => 'array',
              'items' => [
                'type' => 'string',
                'enum' => [
                  'small',
                  'medium',
                  'large',
                ],
              ],
            ],
            'sourceType' => 'static:field_item:list_string',
            'expression' => 'ℹ︎list_string␟value',
            'sourceTypeSettings' => [
              'storage' => [
                'allowed_values_function' => 'canvas_load_allowed_values_for_component_prop',
              ],
              'cardinality' => FieldStorageDefinitionInterface::CARDINALITY_UNLIMITED,
            ],
            'default_values' => [
              'source' => [
                ['value' => 'small'],
                ['value' => 'medium'],
              ],
              'resolved' => ['small', 'medium'],
            ],
          ],
        ],
        'transforms' => [],
      ],
      'js.canvas_test_code_components_with_array_props' => [
        'expected_output_selectors' => [
          'canvas-island[opts*="With array props"][props*="tags"]',
          'script[blocking="render"][src*="/packages/astro-hydration/dist/canvas-client.js"]',
        ],
        'source' => 'Code component',
        'metadata' => ['slots' => []],
        'propSources' => [
          'tags' => [
            'required' => TRUE,
            'jsonSchema' => [
              'type' => 'array',
              'items' => [
                'type' => 'string',
              ],
              'minItems' => 1,
            ],
            'sourceType' => 'static:field_item:string',
            'expression' => 'ℹ︎string␟value',
            'sourceTypeSettings' => [
              'cardinality' => FieldStorageDefinitionInterface::CARDINALITY_UNLIMITED,
            ],
            'default_values' => [
              'source' => [
                ['value' => 'Tag A'],
                ['value' => 'Tag B'],
                ['value' => 'Tag C'],
                ['value' => 'Tag D'],
              ],
              'resolved' => ['Tag A', 'Tag B', 'Tag C', 'Tag D'],
            ],
          ],
          'links' => [
            'required' => FALSE,
            'jsonSchema' => [
              'type' => 'array',
              'items' => [
                'type' => 'string',
                'format' => 'uri-reference',
              ],
            ],
            'sourceType' => 'static:field_item:link',
            'expression' => 'ℹ︎link␟url',
            'sourceTypeSettings' => [
              'instance' => [
                'title' => LinkTitleVisibility::Disabled->value,
                'link_type' => LinkItemInterface::LINK_GENERIC,
              ],
              'cardinality' => FieldStorageDefinitionInterface::CARDINALITY_UNLIMITED,
            ],
            'default_values' => [
              'source' => [
                ['uri' => '/foo', 'options' => []],
                ['uri' => '/bar', 'options' => []],
              ],
              'resolved' => ['/foo', '/bar'],
            ],
          ],
          'scores' => [
            'required' => FALSE,
            'jsonSchema' => [
              'type' => 'array',
              'items' => [
                'type' => 'integer',
              ],
              'maxItems' => 5,
            ],
            'sourceType' => 'static:field_item:integer',
            'expression' => 'ℹ︎integer␟value',
            'sourceTypeSettings' => [
              'cardinality' => 5,
            ],
            'default_values' => [
              'source' => [
                ['value' => 1],
                ['value' => 1],
                ['value' => 2],
                ['value' => 6],
              ],
              'resolved' => [1, 1, 2, 6],
            ],
          ],
          'images' => [
            'required' => FALSE,
            'jsonSchema' => [
              'type' => 'array',
              'items' => [
                'type' => 'object',
                'title' => 'image',
                'required' => [
                  0 => 'src',
                ],
                'properties' => [
                  'src' => [
                    'title' => 'Image URL',
                    'type' => 'string',
                    'format' => 'uri-reference',
                    'contentMediaType' => 'image/*',
                    'x-allowed-schemes' => ['http', 'https'],
                  ],
                  'alt' => [
                    'title' => 'Alternative text',
                    'type' => 'string',
                  ],
                  'width' => [
                    'title' => 'Image width',
                    'type' => 'integer',
                  ],
                  'height' => [
                    'title' => 'Image height',
                    'type' => 'integer',
                  ],
                ],
              ],
            ],
            'sourceType' => 'static:field_item:image',
            'expression' => 'ℹ︎image␟{src↠src_with_alternate_widths,alt↠alt,width↠width,height↠height}',
            'sourceTypeSettings' => [
              'cardinality' => FieldStorageDefinitionInterface::CARDINALITY_UNLIMITED,
            ],
            'default_values' => [
              'source' => [],
              'resolved' => [
                [
                  'src' => 'https://placehold.co/1200x900@2x.png',
                  ...self::expectImagePropsInExampleOrderOn113(1200, 900, 'First example image'),
                ],
                [
                  'src' => 'https://placehold.co/800x600@2x.png',
                  ...self::expectImagePropsInExampleOrderOn113(800, 600, 'Second example image'),
                ],
              ],
            ],
          ],
        ],
        'transforms' => [],
      ],
      'js.canvas_test_code_components_with_enums' => [
        'expected_output_selectors' => [
          'canvas-island[opts*="With enums"][props*="red"]',
          'script[blocking="render"][src*="/packages/astro-hydration/dist/canvas-client.js"]',
        ],
        'source' => 'Code component',
        'metadata' => [
          'slots' => [],
        ],
        'propSources' => [
          'favorite_color' => [
            'required' => FALSE,
            'jsonSchema' => [
              'type' => 'string',
              'enum' => [
                'red',
                'green',
                'blue',
              ],
            ],
            'sourceType' => 'static:field_item:list_string',
            'expression' => 'ℹ︎list_string␟value',
            'sourceTypeSettings' => [
              'storage' => [
                'allowed_values_function' => 'canvas_load_allowed_values_for_component_prop',
              ],
            ],
            'default_values' => [
              'source' => [
                [
                  'value' => 'red',
                ],
              ],
              'resolved' => 'red',
            ],
          ],
          'size' => [
            'required' => FALSE,
            'jsonSchema' => [
              'type' => 'string',
              'enum' => [
                'small',
                'regular',
                'large',
              ],
            ],
            'sourceType' => 'static:field_item:list_string',
            'expression' => 'ℹ︎list_string␟value',
            'sourceTypeSettings' => [
              'storage' => [
                'allowed_values_function' => 'canvas_load_allowed_values_for_component_prop',
              ],
            ],
            'default_values' => [
              'source' => [
                [
                  'value' => 'small',
                ],
              ],
              'resolved' => 'small',
            ],
          ],
        ],
        'transforms' => [],
      ],
      'js.canvas_test_code_components_with_link_prop' => [
        'expected_output_selectors' => [
          'canvas-island[opts*="My Code Component Link"]',
          'script[blocking="render"][src*="/packages/astro-hydration/dist/canvas-client.js"]',
        ],
        'source' => 'Code component',
        'metadata' => ['slots' => []],
        'propSources' => [
          'text' => [
            'required' => FALSE,
            'jsonSchema' => [
              'type' => 'string',
            ],
            'sourceType' => 'static:field_item:string',
            'expression' => 'ℹ︎string␟value',
            'default_values' => [
              'source' => [
                0 => ['value' => 'This is my link'],
              ],
              'resolved' => 'This is my link',
            ],
          ],
          'link' => [
            'required' => FALSE,
            'jsonSchema' => [
              'type' => 'string',
              'format' => 'uri-reference',
            ],
            'sourceType' => 'static:field_item:link',
            'expression' => 'ℹ︎link␟url',
            'sourceTypeSettings' => [
              'instance' => [
                'title' => 0,
                'link_type' => LinkItemInterface::LINK_GENERIC,
              ],
            ],
            'default_values' => [
              'source' => [
                0 => [
                  'uri' => '/llamas',
                  'options' => [],
                ],
              ],
              'resolved' => '/llamas',
            ],
          ],
        ],
        'transforms' => [],
      ],
      'js.canvas_test_code_components_with_no_props' => [
        'expected_output_selectors' => [
          'canvas-island[opts*="With no props"][props="{}"]',
          'script[blocking="render"][src*="/packages/astro-hydration/dist/canvas-client.js"]',
        ],
        'source' => 'Code component',
        'metadata' => ['slots' => []],
        'propSources' => [],
        'transforms' => [],
      ],
      'js.canvas_test_code_components_with_props' => [
        'expected_output_selectors' => [
          'canvas-island[opts*="With props"][props*="name"][props*="Canvas"][props*="age"][props*="40"]',
          'script[blocking="render"][src*="/packages/astro-hydration/dist/canvas-client.js"]',
        ],
        'source' => 'Code component',
        'metadata' => ['slots' => []],
        'propSources' => [
          'name' => [
            'required' => TRUE,
            'jsonSchema' => [
              'type' => 'string',
            ],
            'sourceType' => 'static:field_item:string',
            'expression' => 'ℹ︎string␟value',
            'default_values' => [
              'source' => [
                0 => ['value' => 'Canvas'],
              ],
              'resolved' => 'Canvas',
            ],
          ],
          'age' => [
            'required' => FALSE,
            'jsonSchema' => [
              'type' => 'integer',
            ],
            'sourceType' => 'static:field_item:integer',
            'expression' => 'ℹ︎integer␟value',
            'default_values' => [
              'source' => [
                0 => ['value' => 40],
              ],
              'resolved' => 40,
            ],
          ],
        ],
        'transforms' => [],
      ],
      'js.canvas_test_code_components_with_slots' => [
        'expected_output_selectors' => [
          'canvas-island[opts*="With slot"][props*="name"][props*="Name"]',
          'script[blocking="render"][src*="/packages/astro-hydration/dist/canvas-client.js"]',
        ],
        'source' => 'Code component',
        'metadata' => [
          'slots' => [
            'description' => [
              'title' => 'Description',
              'examples' => ['<p>Example description</p>'],
            ],
          ],
        ],
        'propSources' => [
          'name' => [
            'required' => TRUE,
            'jsonSchema' => [
              'type' => 'string',
            ],
            'sourceType' => 'static:field_item:string',
            'expression' => 'ℹ︎string␟value',
            'default_values' => [
              'source' => [
                0 => ['value' => 'Name'],
              ],
              'resolved' => 'Name',
            ],
          ],
        ],
        'transforms' => [],
      ],
    ];
  }

  /**
   * Tests get client side info.
   *
   * @param array<ComponentConfigEntityId> $component_ids
   *   The component IDs to test.
   *
   * @legacy-covers \Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent::getClientSideInfo
   */
  #[Depends('testDiscovery')]
  public function testGetClientSideInfo(array $component_ids): void {
    parent::testGetClientSideInfo($component_ids);

    // Grab one of the test components.
    $component = Component::load(JsComponent::componentIdFromJavascriptComponentId("canvas_test_code_components_with_props"));
    \assert($component instanceof ComponentInterface);
    $source = $component->getComponentSource();
    \assert($source instanceof JsComponent);
    $js_component = $source->getJavaScriptComponent();
    // Create an auto-save entry for this test code component.
    $js_component->set('name', 'With props - Draft');
    $autoSave = $this->container->get(AutoSaveManager::class);
    $autoSave->saveEntity($js_component);

    $client_side_info_when_auto_save_exists = $source->getClientSideInfo($component);
    $this->assertRenderArrayMatchesSelectors($client_side_info_when_auto_save_exists['build'], ['canvas-island[opts*="With props - Draft"][props*="name"][props*="Canvas"][props*="age"][props*="40"]']);
  }

  protected function createAndSaveInUseComponentForFallbackTesting(): ComponentInterface {
    $js_component_id = $this->randomMachineName();
    $js_component = JavaScriptComponent::create([
      'machineName' => $js_component_id,
      'name' => $this->getRandomGenerator()->sentences(5),
      'status' => FALSE,
      'props' => [],
      'required' => [],
      'slots' => [
        'slot1' => [
          'title' => 'Slot 1',
          'description' => 'Slot 1 innit.',
        ],
        'slot2' => [
          'title' => 'Slot 2',
          'description' => 'This is slot 2.',
        ],
      ],
      'js' => [
        'original' => 'console.log("hey");',
        'compiled' => 'console.log("hey");',
      ],
      'css' => [
        'original' => '.test { display: none; }',
        'compiled' => '.test { display: none; }',
      ],
      'dataDependencies' => [],
    ]);
    $js_component->enable()->save();
    $component_id = JsComponent::componentIdFromJavascriptComponentId($js_component_id);
    /** @var \Drupal\canvas\Entity\ComponentInterface */
    return Component::load($component_id);
  }

  protected function createAndSaveUnusedComponentForFallbackTesting(): ComponentInterface {
    $js_component_id = $this->randomMachineName();
    $js_component = JavaScriptComponent::create([
      'machineName' => $js_component_id,
      'name' => $this->getRandomGenerator()->sentences(5),
      'status' => FALSE,
      'props' => [],
      'required' => [],
      'slots' => [],
      'js' => [
        'original' => 'console.log("hey");',
        'compiled' => 'console.log("hey");',
      ],
      'css' => [
        'original' => '.test { display: none; }',
        'compiled' => '.test { display: none; }',
      ],
      'dataDependencies' => [],
    ]);
    $js_component->enable()->save();
    $component_id = JsComponent::componentIdFromJavascriptComponentId($js_component_id);
    /** @var \Drupal\canvas\Entity\ComponentInterface */
    return Component::load($component_id);
  }

  protected function deleteConfigAndTriggerComponentFallback(ComponentInterface $used_component, ComponentInterface $unused_component): void {
    $source = $used_component->getComponentSource();
    \assert($source instanceof JsComponent);

    // Deletion is prevented by the access handler.
    $js_component = $source->getJavaScriptComponent();
    // @phpstan-ignore-next-line argument.type
    $access = $js_component->access('delete', $this->createUser([JavaScriptComponent::ADMIN_PERMISSION]), return_as_object: TRUE);
    self::assertEquals(
      (new AccessResultForbidden('This code component is in use in a default revision and cannot be deleted.'))->addCacheContexts(['user.permissions']),
      $access,
    );

    // However, scripts (and config management) do not check access.
    $js_component->delete();

    $source = $unused_component->getComponentSource();
    \assert($source instanceof JsComponent);
    $source->getJavaScriptComponent()->delete();
  }

  protected function recoverComponentFallback(ComponentInterface $component): void {
    $component_id = $component->id();
    \assert(\is_string($component_id));
    // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent::componentIdFromJavascriptComponentId()
    [, $js_component_id] = \explode('.', $component_id, 2);
    $js_component = JavaScriptComponent::create([
      'machineName' => $js_component_id,
      'name' => $this->getRandomGenerator()->sentences(5),
      'status' => FALSE,
      'props' => [],
      'required' => [],
      'slots' => [
        'slot1' => [
          'title' => 'Slot 1',
          'description' => 'Slot 1 innit.',
        ],
        'slot2' => [
          'title' => 'Slot 2',
          'description' => 'This is slot 2.',
        ],
      ],
      'js' => [
        'original' => 'console.log("hey");',
        'compiled' => 'console.log("hey");',
      ],
      'css' => [
        'original' => '.test { display: none; }',
        'compiled' => '.test { display: none; }',
      ],
      'dataDependencies' => [],
    ]);
    $js_component->enable()->save();
  }

  public function testVersionDeterminability(): void {
    $js_component = JavaScriptComponent::create([
      'machineName' => 'joy_is_everything',
      'name' => $this->getRandomGenerator()->sentences(5),
      'status' => FALSE,
      'props' => [],
      'required' => [],
      'slots' => [
        'joy' => [
          'title' => 'Joy',
          'description' => "I see eyes like sunken ships, falling slowly in the waters.",
          'examples' => [
            'Even the deepest anchor in the middle of the ocean will yield to times of slaughter',
          ],
        ],
      ],
      'js' => [
        'original' => 'console.log("hey");',
        'compiled' => 'console.log("hey");',
      ],
      'css' => [
        'original' => '.test { display: none; }',
        'compiled' => '.test { display: none; }',
      ],
      'dataDependencies' => [],
    ]);
    self::assertEntityIsValid($js_component);

    // Save and enable to create a component.
    $js_component->enable()->save();
    $corresponding_component = Component::load(JsComponent::SOURCE_PLUGIN_ID . '.joy_is_everything');
    \assert($corresponding_component instanceof Component);

    $original_version = $corresponding_component->getActiveVersion();
    $versions = [$original_version];
    self::assertCount(1, array_unique($versions));

    // Change the slot example.
    $js_component->set('slots', [
      'joy' => [
        'title' => 'Joy',
        'description' => "I see eyes like sunken ships, falling slowly in the waters.",
        'examples' => [
          'A pilot light of hope spins around, it illuminates the strobe',
        ],
      ],
    ])->save();
    $second_version_component = Component::load(JsComponent::SOURCE_PLUGIN_ID . '.joy_is_everything');
    \assert($second_version_component instanceof Component);

    $second_version = $second_version_component->getActiveVersion();
    self::assertNotEquals($original_version, $second_version);
    $versions[] = $second_version;
    self::assertCount(2, array_unique($versions));

    // Add a slot.
    $js_component->set('slots', [
      'joy' => [
        'title' => 'Joy',
        'description' => "I see eyes like sunken ships, falling slowly in the waters.",
        'examples' => [
          'A pilot light of hope spins around, it illuminates the strobe',
        ],
      ],
      'road' => [
        'title' => 'Road ahead',
        'description' => "Somewhere in space and time when I'm looking ahead",
        'examples' => [
          "There's a road that could change everything",
        ],
      ],
    ])->save();

    $third_version_component = Component::load(JsComponent::SOURCE_PLUGIN_ID . '.joy_is_everything');
    \assert($third_version_component instanceof Component);

    $third_version = $third_version_component->getActiveVersion();
    $versions[] = $third_version;
    self::assertCount(3, array_unique($versions));

    // Changing the slot description should not trigger a new version.
    $js_component->set('slots', [
      'joy' => [
        'title' => 'Joy',
        'description' => "I see eyes like sunken ships, falling slowly in the waters.",
        'examples' => [
          'A pilot light of hope spins around, it illuminates the strobe',
        ],
      ],
      'road' => [
        'title' => 'Road ahead',
        'description' => "A woven maze that can even catch the spider within",
        'examples' => [
          "There's a road that could change everything",
        ],
      ],
    ])->save();

    $fourth_version_component = Component::load(JsComponent::SOURCE_PLUGIN_ID . '.joy_is_everything');
    \assert($fourth_version_component instanceof Component);

    $fourth_version = $fourth_version_component->getActiveVersion();
    self::assertEquals($fourth_version, $third_version);
    $versions[] = $fourth_version;
    self::assertCount(3, array_unique($versions));

    // Add a prop.
    $js_component->setProps([
      'title' => [
        'type' => 'string',
        'title' => 'Title',
      ],
    ])->save();

    $fifth_version_component = Component::load(JsComponent::SOURCE_PLUGIN_ID . '.joy_is_everything');
    \assert($fifth_version_component instanceof Component);

    $fifth_version = $fifth_version_component->getActiveVersion();
    $versions[] = $fifth_version;
    self::assertCount(4, array_unique($versions));
  }

  protected function createAndSaveInUseComponentForUninstallValidationTesting(): ComponentInterface {
    $js_component = JavaScriptComponent::create([
      'machineName' => self::PSEUDO_RANDOM_CODE_COMPONENT_ID,
      'name' => $this->getRandomGenerator()->sentences(5),
      'status' => FALSE,
      'props' => [
        'text' => [
          'type' => 'string',
          'title' => 'Text',
          'enum' => ['hello', 'goodbye'],
          'meta:enum' => ['hello' => 'Hello!', 'goodbye' => 'Good bye!'],
        ],
      ],
      'required' => [],
      'slots' => [],
      'js' => [
        'original' => 'console.log("hey");',
        'compiled' => 'console.log("hey");',
      ],
      'css' => [
        'original' => '.test { display: none; }',
        'compiled' => '.test { display: none; }',
      ],
      'dataDependencies' => [],
    ]);
    $js_component->enable()->save();
    $component_id = JsComponent::componentIdFromJavascriptComponentId(self::PSEUDO_RANDOM_CODE_COMPONENT_ID);
    /** @var \Drupal\canvas\Entity\ComponentInterface */
    return Component::load($component_id);
  }

  protected function createAndSaveUnusedComponentForUninstallValidationTesting(): ComponentInterface {
    return $this->createAndSaveUnusedComponentForFallbackTesting();
  }

  protected function getNotAllowedModuleForUninstallValidatorTesting(): string {
    // Provides the field type for the enum.
    return 'options';
  }

  protected function getAllowedModuleForUninstallValidatorTesting(): string {
    $this->markTestSkipped('Uninstall is not valid for JS Components as they only depend on config, not optional modules.');
  }

  protected function triggerBrokenComponent(ComponentInterface $component): ?BrokenPluginManagerInterface {
    $config_storage = \Drupal::service(StorageCacheInterface::class);
    \assert($config_storage instanceof StorageInterface);
    $js_component_source = $component->getComponentSource();
    \assert($js_component_source instanceof JsComponent);

    // Delete the JavaScriptComponent config WITHOUT triggering
    // Component::onDependencyRemoval(), hence simulating a bypassing of all
    // protections.
    $config_storage->delete($js_component_source->getJavaScriptComponent()->getConfigDependencyName());

    return NULL;
  }

  /**
   * {@inheritdoc}
   *
   * Code components do not render final HTML, so adjust expectations.
   */
  public static function providerHydrationAndRenderingEdgeCases(): array {
    $test_cases = parent::providerHydrationAndRenderingEdgeCases();
    $test_cases['populated optional object prop'][2] = 'props="{&quot;image&quot;:&quot;{\\&quot;src\\&quot;:\\&quot;\\\\\/cat.jpg\\&quot;,\\&quot;alt\\&quot;:\\&quot;\\\\ud83e\\\\udd99\\&quot;,\\&quot;width\\&quot;:1,\\&quot;height\\&quot;:1}&quot;}"';
    $test_cases['NULLish optional object prop'][2] = 'props="{}"';
    $test_cases['NULL optional object prop'][2] = 'props="{}"';
    $test_cases['empty optional object prop stored as a media reference'][2] = 'props="{}"';
    return $test_cases;
  }

  /**
   * Tests that validation always uses published prop definitions.
   *
   * IMPORTANT: This test covers a scenario that is impossible to trigger with
   * the Canvas UI. When a JavaScript component has an auto-save entry with
   * different props than the published version, the validation MUST still use
   * the published version's props, not the auto-save version's props.
   *
   * This ensures that validation is consistent and predictable, regardless of
   * whether an auto-save entry exists.
   *
   * @param bool $auto_save_existing
   *   Whether an auto-save entry should exist for the test component.
   *
   * @legacy-covers \Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent::validateComponentInput
   */
  #[TestWith([FALSE])]
  #[TestWith([TRUE])]
  public function testValidateComponentInput(bool $auto_save_existing): void {
    // Create a JavaScript component with initial props.
    $js_component = JavaScriptComponent::create([
      'machineName' => 'test_validation',
      'name' => 'Test Validation Component',
      'status' => TRUE,
      'props' => [
        'heading' => [
          'type' => 'string',
          'title' => 'Heading',
          'examples' => ['Hello'],
        ],
      ],
      'slots' => [],
      'js' => [
        'original' => 'console.log("test")',
        'compiled' => 'console.log("test")',
      ],
      'css' => [
        'original' => '',
        'compiled' => '',
      ],
      'dataDependencies' => [],
    ]);
    $js_component->save();

    $component_id = 'js.test_validation';
    $component = Component::load($component_id);
    $this->assertInstanceOf(Component::class, $component);

    $source = $component->getComponentSource();
    $this->assertInstanceOf(JsComponent::class, $source);
    $uuid = 'test-uuid-123';

    // If testing with an auto-save entry, create one with additional props that
    // are NOT in the published version. We test this scenario for completeness
    // to ensure the validation system is robust and always uses the published
    // version's props.
    if ($auto_save_existing) {
      $js_component_for_auto_save = JavaScriptComponent::load('test_validation');
      $this->assertInstanceOf(JavaScriptComponent::class, $js_component_for_auto_save);

      $draft_props = $js_component_for_auto_save->get('props');
      // Add a prop that only exists in the auto-save, not in the published version.
      $draft_props['newProp'] = [
        'type' => 'string',
        'title' => 'New Prop (only in auto-save)',
        'examples' => ['This should not affect validation'],
      ];
      $js_component_for_auto_save->set('props', $draft_props);
      $js_component_for_auto_save->updateFromClientSide([
        'importedJsComponents' => [],
        'compiledJs' => $js_component_for_auto_save->getJs(),
      ]);
      $this->container->get(AutoSaveManager::class)->saveEntity($js_component_for_auto_save);
    }

    // Test 1: Published props are valid.
    $valid_input = [
      'heading' => [
        'sourceType' => 'static:field_item:string',
        'value' => [['value' => 'Valid heading']],
        'expression' => 'ℹ︎string␟value',
      ],
    ];
    $violations = $source->validateComponentInput($valid_input, $uuid, NULL);
    $this->assertCount(0, $violations, 'Valid published prop should pass validation');

    // Test 2: Unexpected props are ALWAYS rejected, regardless of whether
    // they exist in an auto-save entry. Validation must use published props only.
    $input_with_new_prop = [
      'heading' => [
        'sourceType' => 'static:field_item:string',
        'value' => [['value' => 'Valid heading']],
        'expression' => 'ℹ︎string␟value',
      ],
      'newProp' => [
        'sourceType' => 'static:field_item:string',
        'value' => [['value' => 'Should not be allowed']],
        'expression' => 'ℹ︎string␟value',
      ],
    ];
    $violations = $source->validateComponentInput($input_with_new_prop, $uuid, NULL);

    // The 'newProp' should be rejected in BOTH cases:
    // - When no auto-save exists: obvious - prop doesn't exist in published version
    // - When auto-save exists with 'newProp': still rejected because validation
    //   uses the published version, not the auto-save version.
    $this->assertCount(1, $violations, 'Unexpected prop should be rejected regardless of auto-save existence');
    $this->assertSame("Component `$uuid`: the `newProp` prop is not defined.", $violations->get(0)->getMessage());
  }

  /**
   * {@inheritdoc}
   */
  public static function providerComponentForValidateInputRejectsUnexpectedProps(): array {
    return [
      'JS component with props' => [
        'source_id' => 'js',
        'source_specific_id' => 'canvas_test_code_components_with_props',
        'valid_prop_name' => 'name',
        'valid_prop_input' => [
          'sourceType' => 'static:field_item:string',
          'value' => [['value' => 'Valid name']],
          'expression' => 'ℹ︎string␟value',
        ],
      ],
    ];
  }

  /**
   * {@inheritdoc}
   */
  public static function providerGetOptionsForExplicitInputEnumProp(): array {
    return [
      'non-array enum prop' => [
        'component_id' => 'js.canvas_test_code_components_with_enums',
        'prop_name' => 'favorite_color',
        'expected_options' => [
          'red' => 'Red',
          'green' => 'Green',
          'blue' => 'Blue',
        ],
      ],
      'array-type enum prop with items' => [
        'component_id' => 'js.canvas_test_code_components_with_array_enums',
        'prop_name' => 'sizes',
        'expected_options' => [
          'small' => 'Small',
          'medium' => 'Medium',
          'large' => 'Large',
        ],
      ],
    ];
  }

  protected function getExpectedVerboseErrorMessage(): string {
    // The code component was deleted by bypassing lots of protections.
    // @see ::triggerBrokenComponent()
    return \sprintf('The JavaScript Component with ID `%s` does not exist.', self::PSEUDO_RANDOM_CODE_COMPONENT_ID);
  }

  #[DataProvider('providerGetTranslatableInputKeys')]
  public function testGetTranslatableInputKeys(string $host_entity_type_id, array $host_entity_values, string $component_id, array $inputs, array $expected_translatable_inputs): void {
    $this->createMyCtaComponentFromSdc();
    parent::testGetTranslatableInputKeys($host_entity_type_id, $host_entity_values, $component_id, $inputs, $expected_translatable_inputs);
  }

  /**
   * {@inheritdoc}
   *
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentInstanceInputsConfigSchemaGenerator
   */
  public static function providerSymmetricallyTranslatableComponentInstanceScenarios(string $host_entity_type_id): \Generator {
    foreach (SingleDirectoryComponentTest::providerSymmetricallyTranslatableComponentInstanceScenarios($host_entity_type_id) as $label => $test_case) {
      // Reuse all the "my-cta" test cases from the SDC source's test coverage
      // (because an equivalent code component can easily be made). Do not
      // repeat other test cases; they're powered by the same logic anyway.
      // @see \Drupal\Tests\canvas\Traits\CreateTestJsComponentTrait::createMyCtaComponentFromSdc()
      if ($test_case[0] !== 'sdc.canvas_test_sdc.my-cta') {
        continue;
      }
      $test_case[0] = 'js.my-cta';
      yield $label => $test_case;
    }
  }

  public static function providerResolvedComponentInputs(): \Generator {
    yield 'JsComponent that does not exist' => [
      'js.missing_component',
      [],
      NULL,
    ];
    yield 'JsComponent with no props' => [
      'js.canvas_test_code_components_with_no_props',
      [],
      [],
    ];
    yield 'JsComponent with props, populated by StaticPropSources' => [
      'js.canvas_test_code_components_vanilla_image',
      [
        'image' => [
          'target_id' => 1,
        ],
      ],
      [
        'image' => [
          'src' => '::SITE_DIR_BASE_URL::/files/image-test.png?alternateWidths=::SITE_DIR_BASE_URL::/files/styles/canvas_parametrized_width--%7Bwidth%7D/public/image-test.png.avif%3Fitok%3DujSynxBM',
          // No `alt`: this image has none. The `image` shape requires only
          // `src`, so it is omitted rather than invented as an empty string.
          // @see json-schema-definitions://canvas.module/image
          // @see \Drupal\canvas\PropExpressions\StructuredData\Evaluator::omitEmptyObjectProps()
          'width' => 40,
          'height' => 20,
        ],
      ],
    ];
  }

  /**
   * Resolves content-entity-reference prop inputs to a developer-key-keyed map.
   *
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent::getExplicitInput
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent::buildReferencePayload
   */
  #[DataProvider('providerContentEntityReferencePropResolves')]
  public function testContentEntityReferencePropResolves(
    array $inputs,
    array $value_fixtures,
    bool $pass_host,
    array $expected_resolved,
    array $expected_cache_tag_fixtures,
    array $expected_cache_contexts,
    int $expected_cache_max_age,
  ): void {
    $fixtures = $this->setUpContentEntityReferenceFixtures();
    $fixtures += self::setUpListedNewsFixtures($fixtures['host_news']);

    // A fixture key gives one picked entity. A list of fixture keys gives a
    // list of picked entities, in that order.
    $get_fixture_id = fn (string $fixture_key): int|string|null => match ($fixture_key) {
      'referenced_news', 'referenced_user', 'news_a', 'news_b', 'news_c' => $fixtures[$fixture_key]->id(),
      default => throw new \UnexpectedValueException("Unknown value_fixture: $fixture_key"),
    };
    foreach ($value_fixtures as $prop_name => $fixture_keys) {
      $inputs[$prop_name]['value'] = \is_array($fixture_keys)
        ? \array_map($get_fixture_id, $fixture_keys)
        : $get_fixture_id($fixture_keys);
    }

    // User IDs depend on the database driver (e.g. MySQL and SQLite allocate
    // them differently), so expected user URLs carry fixture tokens that are
    // resolved to the actual IDs here.
    $user_id_tokens = [
      '::host_news_owner::' => (string) $fixtures['host_news']->getOwnerId(),
      '::referenced_user::' => (string) $fixtures['referenced_user']->id(),
    ];
    \array_walk_recursive($expected_resolved, static function (mixed &$value) use ($user_id_tokens): void {
      if (\is_string($value)) {
        $value = \strtr($value, $user_id_tokens);
      }
    });

    $item = $this->buildComponentTreeItem($fixtures['component_id'], $inputs);
    $uuid = $this->container->get('uuid')->generate();
    $result = $fixtures['source']->getExplicitInput($uuid, $item, $pass_host ? $fixtures['host_news'] : NULL);

    self::assertSame(['source', 'resolved'], \array_keys($result), 'result must contain only source and resolved, no extras');

    // The parent-tracked source records each input's `sourceType` and
    // `expression`. (Other fields like `value` are normalized by
    // `PropSource::parse(...)->toArray()` — e.g. wrapped to `['target_id'
    // => ...]` for entity references — so we don't compare the full array.)
    $populated_props = \array_keys($inputs);
    // The parent gives an empty list to a list prop that has no input. Thus,
    // the list prop is also present when it is not populated.
    // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase::getExplicitInput()
    $empty_list_props = \array_values(\array_diff(['news_item_references'], $populated_props));
    $expected_props = [...$populated_props, ...$empty_list_props];
    self::assertSame($expected_props, \array_keys($result['source']), 'source must contain only the populated props and the empty list props, no extras');
    foreach ($populated_props as $prop) {
      self::assertSame($inputs[$prop]['sourceType'], $result['source'][$prop]['sourceType']);
      self::assertSame($inputs[$prop]['expression'], $result['source'][$prop]['expression']);
    }

    // The resolved entry: for content-entity-reference props, a label-keyed map
    // carrying the referenced content entity's cacheability; for any other
    // prop, the parent's resolved value passed through untouched.
    self::assertSame($expected_props, \array_keys($result['resolved']), 'resolved must contain only the populated props and the empty list props, no extras');
    $cacheability = new CacheableMetadata();
    foreach ($populated_props as $prop) {
      self::assertInstanceOf(EvaluationResult::class, $result['resolved'][$prop]);
      self::assertSame($expected_resolved[$prop], $result['resolved'][$prop]->value);
      $cacheability->addCacheableDependency($result['resolved'][$prop]);
    }
    foreach ($empty_list_props as $prop) {
      self::assertInstanceOf(EvaluationResult::class, $result['resolved'][$prop]);
      self::assertSame([], $result['resolved'][$prop]->value);
    }

    $expected_tags = [];
    foreach ($expected_cache_tag_fixtures as $key) {
      $expected_tags[] = match ($key) {
        'referenced_news' => 'node:' . $fixtures['referenced_news']->id(),
        'host_news' => 'node:' . $fixtures['host_news']->id(),
        'referenced_user' => 'user:' . $fixtures['referenced_user']->id(),
        'host_news_owner' => 'user:' . $fixtures['host_news']->getOwnerId(),
        'news_a', 'news_b', 'news_c' => 'node:' . $fixtures[$key]->id(),
        default => throw new \UnexpectedValueException("Unknown cache tag fixture: $key"),
      };
    }
    \sort($expected_tags);
    $actual_tags = $cacheability->getCacheTags();
    \sort($actual_tags);
    self::assertSame($expected_tags, $actual_tags);
    self::assertSame($expected_cache_contexts, $cacheability->getCacheContexts());
    self::assertSame($expected_cache_max_age, $cacheability->getCacheMaxAge());
  }

  public static function providerContentEntityReferencePropResolves(): array {
    return [
      // A static source for a list prop has a multi-valued field. The prop gets
      // one payload object per picked entity, in the order of the picks.
      // @see \Drupal\canvas\PropShape\StorablePropShape::$cardinality
      'StaticPropSource list of bundled (node:news_item) → labels in pick order' => [
        'inputs' => [
          'news_item_references' => [
            'sourceType' => 'static:field_item:entity_reference',
            'expression' => 'ℹ︎entity_reference␟entity',
            'sourceTypeSettings' => [
              'cardinality' => 3,
              'storage' => ['target_type' => 'node'],
              'instance' => [
                'handler' => 'default:node',
                'handler_settings' => [
                  'target_bundles' => ['news_item' => 'news_item'],
                ],
              ],
            ],
          ],
        ],
        'value_fixtures' => ['news_item_references' => ['news_b', 'news_a']],
        'pass_host' => FALSE,
        'expected_resolved' => [
          'news_item_references' => [
            ['__type' => 'news_item', '__url' => '/node/4', 'label' => 'News item B'],
            ['__type' => 'news_item', '__url' => '/node/3', 'label' => 'News item A'],
          ],
        ],
        'expected_cache_tag_fixtures' => ['news_b', 'news_a'],
        'expected_cache_contexts' => ['user.permissions'],
        'expected_cache_max_age' => Cache::PERMANENT,
      ],
      // A list prop gets one payload object per referenced entity, in field
      // item order. The cacheability includes each referenced entity, so the
      // deletion of one of them invalidates the result.
      // @see ::testContentEntityReferenceListPropOmitsDeletedEntities()
      'EntityFieldPropSource list from an unlimited field (node:news_item) → labels in field item order' => [
        'inputs' => [
          'news_item_references' => [
            'sourceType' => PropSource::EntityField->value,
            'expression' => 'ℹ︎␜entity:node:news_item␝field_related_news_list␞␟entity',
          ],
        ],
        'value_fixtures' => [],
        'pass_host' => TRUE,
        'expected_resolved' => [
          'news_item_references' => [
            ['__type' => 'news_item', '__url' => '/node/5', 'label' => 'News item C'],
            ['__type' => 'news_item', '__url' => '/node/3', 'label' => 'News item A'],
            ['__type' => 'news_item', '__url' => '/node/4', 'label' => 'News item B'],
          ],
        ],
        'expected_cache_tag_fixtures' => ['news_c', 'news_a', 'news_b', 'host_news'],
        'expected_cache_contexts' => ['user.permissions'],
        'expected_cache_max_age' => Cache::PERMANENT,
      ],
      'StaticPropSource bundled (node:news_item) → label' => [
        'inputs' => [
          'news_item_reference' => [
            'sourceType' => 'static:field_item:entity_reference',
            'expression' => 'ℹ︎entity_reference␟entity',
            'sourceTypeSettings' => [
              'storage' => ['target_type' => 'node'],
              'instance' => [
                'handler' => 'default:node',
                'handler_settings' => [
                  'target_bundles' => ['news_item' => 'news_item'],
                ],
              ],
            ],
          ],
        ],
        'value_fixtures' => ['news_item_reference' => 'referenced_news'],
        'pass_host' => FALSE,
        'expected_resolved' => [
          'news_item_reference' => ['__type' => 'news_item', '__url' => '/node/1', 'label' => 'The referenced news item'],
        ],
        'expected_cache_tag_fixtures' => ['referenced_news'],
        'expected_cache_contexts' => ['user.permissions'],
        'expected_cache_max_age' => Cache::PERMANENT,
      ],
      'EntityFieldPropSource bundled (node:news_item) → label' => [
        'inputs' => [
          'news_item_reference' => [
            'sourceType' => PropSource::EntityField->value,
            'expression' => 'ℹ︎␜entity:node:news_item␝field_related_news␞␟entity',
          ],
        ],
        'value_fixtures' => [],
        'pass_host' => TRUE,
        'expected_resolved' => [
          'news_item_reference' => ['__type' => 'news_item', '__url' => '/node/1', 'label' => 'The referenced news item'],
        ],
        'expected_cache_tag_fixtures' => ['referenced_news', 'host_news'],
        'expected_cache_contexts' => ['user.permissions'],
        'expected_cache_max_age' => Cache::PERMANENT,
      ],
      'EntityFieldPropSource bundleless (user) → name' => [
        'inputs' => [
          'user_reference' => [
            'sourceType' => PropSource::EntityField->value,
            'expression' => 'ℹ︎␜entity:node:news_item␝uid␞␟entity',
          ],
        ],
        'value_fixtures' => [],
        'pass_host' => TRUE,
        'expected_resolved' => [
          'user_reference' => ['__type' => 'user', '__url' => '/user/::host_news_owner::', 'name' => 'Owner Of Host Node'],
        ],
        'expected_cache_tag_fixtures' => ['host_news_owner', 'host_news'],
        'expected_cache_contexts' => ['user.permissions'],
        'expected_cache_max_age' => Cache::PERMANENT,
      ],
      'StaticPropSource bundleless (user) → name' => [
        'inputs' => [
          'user_reference' => [
            'sourceType' => 'static:field_item:entity_reference',
            'expression' => 'ℹ︎entity_reference␟entity',
            'sourceTypeSettings' => [
              'storage' => ['target_type' => 'user'],
            ],
          ],
        ],
        'value_fixtures' => ['user_reference' => 'referenced_user'],
        'pass_host' => FALSE,
        'expected_resolved' => [
          'user_reference' => ['__type' => 'user', '__url' => '/user/::referenced_user::', 'name' => 'Some Fan'],
        ],
        'expected_cache_tag_fixtures' => ['referenced_user'],
        'expected_cache_contexts' => ['user.permissions'],
        'expected_cache_max_age' => Cache::PERMANENT,
      ],
      'two EntityFieldPropSource content-entity-reference props and a non-content-entity-reference prop populated together' => [
        'inputs' => [
          'news_item_reference' => [
            'sourceType' => PropSource::EntityField->value,
            'expression' => 'ℹ︎␜entity:node:news_item␝field_related_news␞␟entity',
          ],
          'user_reference' => [
            'sourceType' => PropSource::EntityField->value,
            'expression' => 'ℹ︎␜entity:node:news_item␝uid␞␟entity',
          ],
          'headline' => [
            'sourceType' => 'static:field_item:string',
            'expression' => 'ℹ︎string␟value',
            'value' => 'Big news today',
          ],
        ],
        'value_fixtures' => [],
        'pass_host' => TRUE,
        'expected_resolved' => [
          'news_item_reference' => ['__type' => 'news_item', '__url' => '/node/1', 'label' => 'The referenced news item'],
          'user_reference' => ['__type' => 'user', '__url' => '/user/::host_news_owner::', 'name' => 'Owner Of Host Node'],
          'headline' => 'Big news today',
        ],
        'expected_cache_tag_fixtures' => ['referenced_news', 'host_news', 'host_news_owner'],
        'expected_cache_contexts' => ['user.permissions'],
        'expected_cache_max_age' => Cache::PERMANENT,
      ],
      'non-content-entity-reference (string) prop is passed through unmodified' => [
        'inputs' => [
          'headline' => [
            'sourceType' => 'static:field_item:string',
            'expression' => 'ℹ︎string␟value',
            'value' => 'Big news today',
          ],
        ],
        'value_fixtures' => [],
        'pass_host' => FALSE,
        'expected_resolved' => [
          'headline' => 'Big news today',
        ],
        'expected_cache_tag_fixtures' => [],
        'expected_cache_contexts' => [],
        'expected_cache_max_age' => Cache::PERMANENT,
      ],
    ];
  }

  /**
   * A list of content-entity-references prop omits inaccessible entities.
   *
   * The current user has `access content` only, so an unpublished news item is
   * inaccessible. Like a deleted entity, it must be left out of the list,
   * with the cacheability of the access check kept.
   *
   * @see \Drupal\canvas\PropExpressions\StructuredData\Evaluator::validateAccess()
   */
  public function testContentEntityReferenceListPropOmitsInaccessibleEntities(): void {
    $fixtures = $this->setUpContentEntityReferenceFixtures();
    $listed_news = self::setUpListedNewsFixtures($fixtures['host_news']);
    $listed_news['news_a']->setUnpublished()->save();

    try {
      $resolved = $this->resolveNewsItemReference($fixtures, 'news_item_references', 'field_related_news_list');
    }
    catch (CacheableAccessDeniedHttpException) {
      // @todo Remove in https://git.drupalcode.org/project/canvas/-/work_items/3592326
      $this->markTestSkipped('An inaccessible entity in the list throws instead of being omitted. See https://git.drupalcode.org/project/canvas/-/work_items/3592326');
    }
    self::assertSame(
      [
        ['__type' => 'news_item', '__url' => '/node/5', 'label' => 'News item C'],
        ['__type' => 'news_item', '__url' => '/node/4', 'label' => 'News item B'],
      ],
      $resolved->value,
    );
    self::assertContains('user.permissions', $resolved->getCacheContexts());
  }

  /**
   * A list of content-entity-references prop omits deleted entities.
   *
   * The host keeps the field item of a deleted entity, but that item resolves
   * to NULL. The list prop omits it. The list keys have no gaps, so the list
   * stays a JSON array, not a JSON object.
   *
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent::getExplicitInput()
   */
  public function testContentEntityReferenceListPropOmitsDeletedEntities(): void {
    $fixtures = $this->setUpContentEntityReferenceFixtures();
    $listed_news = self::setUpListedNewsFixtures($fixtures['host_news']);

    $resolved = $this->resolveNewsItemReference($fixtures, 'news_item_references', 'field_related_news_list');
    self::assertSame(
      [
        ['__type' => 'news_item', '__url' => '/node/5', 'label' => 'News item C'],
        ['__type' => 'news_item', '__url' => '/node/3', 'label' => 'News item A'],
        ['__type' => 'news_item', '__url' => '/node/4', 'label' => 'News item B'],
      ],
      $resolved->value,
    );
    // The deletion of `news_a` invalidates its cache tag.
    self::assertContains('node:' . $listed_news['news_a']->id(), $resolved->getCacheTags());

    // `news_a` is the second field item. After its deletion, the list has two
    // entries, with the keys 0 and 1.
    $listed_news['news_a']->delete();
    $resolved = $this->resolveNewsItemReference($fixtures, 'news_item_references', 'field_related_news_list');
    self::assertSame(
      [
        ['__type' => 'news_item', '__url' => '/node/5', 'label' => 'News item C'],
        ['__type' => 'news_item', '__url' => '/node/4', 'label' => 'News item B'],
      ],
      $resolved->value,
    );
    self::assertSame(
      '[{"__type":"news_item","__url":"\/node\/5","label":"News item C"},{"__type":"news_item","__url":"\/node\/4","label":"News item B"}]',
      Json::encode($resolved->value),
    );
  }

  /**
   * A content-entity-reference payload resolves in the host entity's language.
   *
   * The referenced entity's fields must be read in the same language as the
   * rest of the component instance's props — the host entity's language — not
   * the referenced entity's own default language.
   *
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent::buildReferencePayload()
   */
  public function testContentEntityReferencePropResolvesInHostLanguage(): void {
    $fixtures = $this->setUpContentEntityReferenceFixtures(translatable: TRUE);

    $en = $this->resolvePickedNewsReference($fixtures, 'en');
    $es = $this->resolvePickedNewsReference($fixtures, 'es');
    self::assertSame('The referenced news item', self::resolvedLabel($en));
    self::assertSame('The referenced news item in Spanish', self::resolvedLabel($es));

    // The payload's cacheability reflects that the reading language is the
    // host's: besides the referenced entity's cache tag (whose fields are
    // read), it carries the host entity's cache tag, so changing the host's
    // language/translation invalidates the payload. `user.permissions` is
    // present because the referenced entity is resolved access-aware.
    //
    // There is deliberately NO `languages:language_content` cache context: the
    // reading language is pinned to a concrete host entity (via
    // NegotiatedLanguage::matchEntity()) and tracked by that entity's cache
    // tag, not negotiated from request context — matching how
    // EntityFieldPropSource and StaticPropSource resolve references. The
    // language context only applies to the host-less fallback, where the
    // language IS negotiated from context (NegotiatedLanguage::
    // negotiateFromConfigAndContext()).
    $es_cacheability = CacheableMetadata::createFromObject($es);
    self::assertEqualsCanonicalizing([
      'node:' . $fixtures['referenced_news']->id(),
      'node:' . $fixtures['host_news']->id(),
    ], $es_cacheability->getCacheTags());
    self::assertSame(['user.permissions'], $es_cacheability->getCacheContexts());
    self::assertSame(Cache::PERMANENT, $es_cacheability->getCacheMaxAge());
  }

  /**
   * A draft (unpublished) referenced translation is gated on view permission.
   *
   * The referenced entity has a published English translation and an
   * unpublished Spanish one. In the Spanish host language, a user who cannot
   * view the draft receives the published English fallback (core's access-aware
   * getTranslationFromContext()); a user who can view unpublished content
   * receives the Spanish draft.
   */
  public function testContentEntityReferencePropDraftTranslationRespectsViewPermission(): void {
    $fixtures = $this->setUpContentEntityReferenceFixtures(translatable: TRUE);
    // Make the referenced entity's Spanish translation an unpublished draft.
    $fixtures['referenced_news']->getTranslation('es')->setUnpublished()->save();

    // A user who cannot view unpublished content gets the published fallback.
    $this->setUpCurrentUser([], ['access content']);
    $fallback = $this->resolvePickedNewsReference($fixtures, 'es');
    self::assertSame('The referenced news item', self::resolvedLabel($fallback));
    // The served translation depends on view access, so the payload must carry
    // `user.permissions`: without it, revoking view-unpublished access would not
    // invalidate a cached payload and one user's fallback could be served to
    // another.
    self::assertSame(['user.permissions'], CacheableMetadata::createFromObject($fallback)->getCacheContexts());

    // A user who can view unpublished content gets the Spanish draft.
    $this->setUpCurrentUser([], ['access content', 'bypass node access']);
    self::assertSame('The referenced news item in Spanish', self::resolvedLabel($this->resolvePickedNewsReference($fixtures, 'es')));
  }

  /**
   * Returns the `label` of a resolved content-entity-reference payload.
   */
  private static function resolvedLabel(EvaluationResult $result): mixed {
    self::assertIsArray($result->value);
    return $result->value['label'] ?? NULL;
  }

  /**
   * A reference nested inside a reference also resolves in the host's language.
   *
   * The fix threads the negotiated language through the recursion, so not only
   * the picked entity's fields but also those of any entity it references in
   * turn are read in the host's language.
   */
  public function testContentEntityReferencePropResolvesNestedReferenceInHostLanguage(): void {
    $fixtures = $this->setUpContentEntityReferenceFixtures(translatable: TRUE);

    // A second-level referenced entity: referenced_news → field_related_news →
    // deeper_news. The deeper entity must resolve in the host's language too.
    $deeper_news = Node::create(['type' => 'news_item', 'title' => 'The deeper news item']);
    self::assertEntityIsValid($deeper_news);
    $deeper_news->save();
    $deeper_news->addTranslation('es', ['title' => 'The deeper news item in Spanish'])->save();
    $referenced_news = $fixtures['referenced_news'];
    $referenced_news->set('field_related_news', $deeper_news->id())->save();
    $referenced_news->getTranslation('es')->set('field_related_news', $deeper_news->id())->save();

    // A component whose news_item_reference prop reads the referenced entity's
    // own title and descends its field_related_news to read the deeper entity's.
    $news_def = BetterEntityDataDefinition::create('node', 'news_item');
    $machine_name = 'nested_content_entity_reference_test_component';
    $component_id = JsComponent::componentIdFromJavascriptComponentId($machine_name);
    JavaScriptComponent::create([
      'machineName' => $machine_name,
      'name' => 'Nested entity reference test component',
      'status' => TRUE,
      'props' => [
        'news_item_reference' => [
          'title' => 'Featured news item',
          ...JsonSchemaObjectRef::ContentEntityReference->asPropShapeArray(),
        ],
      ],
      'required' => [],
      'js' => ['original' => '', 'compiled' => ''],
      'css' => ['original' => '', 'compiled' => ''],
      'dataDependencies' => [
        'entityFields' => [
          'news_item_reference' => [
            (string) new FieldPropExpression($news_def, 'title', NULL, 'value'),
            (string) new ReferenceFieldPropExpression(
              new FieldPropExpression($news_def, 'field_related_news', NULL, 'entity'),
              new FieldPropExpression($news_def, 'title', NULL, 'value'),
            ),
          ],
        ],
      ],
    ])->save();

    $payload = $this->resolvePickedNewsReference($fixtures, 'es', $component_id)->value;
    self::assertIsArray($payload);
    // The picked entity resolves in the host's (Spanish) language …
    self::assertSame('The referenced news item in Spanish', $payload['label'] ?? NULL);
    // … and so does the entity it references in turn.
    $nested = $payload['field_related_news'] ?? NULL;
    self::assertIsArray($nested);
    self::assertSame('The deeper news item in Spanish', $nested['label'] ?? NULL);
  }

  /**
   * Without a host, the reference resolves in the negotiated content language.
   *
   * When no host entity (nor a fieldable tree root) pins the reading language,
   * NegotiatedLanguage::forReferenceHost() falls back to
   * negotiateFromConfigAndContext(), which on a multilingual site attaches the
   * `languages:language_content` cache context — the one place the reference
   * payload's cacheability differs from the host-pinned case.
   */
  public function testContentEntityReferencePropResolvesInNegotiatedLanguageWithoutHost(): void {
    $fixtures = $this->setUpContentEntityReferenceFixtures(translatable: TRUE);

    $result = $this->resolvePickedNewsReference($fixtures, NULL);
    // Resolves in the negotiated content language (the site default here).
    self::assertSame('The referenced news item', self::resolvedLabel($result));
    $cacheability = CacheableMetadata::createFromObject($result);
    // No host entity, so no host cache tag — the reading language is carried by
    // the content-language cache context instead. (The host-pinned case does
    // the opposite: host cache tag, no language context.)
    self::assertSame(['node:' . $fixtures['referenced_news']->id()], $cacheability->getCacheTags());
    self::assertEqualsCanonicalizing(['languages:language_content', 'user.permissions'], $cacheability->getCacheContexts());
  }

  /**
   * Resolves the picked `news_item_reference` with the host read in $host_langcode.
   *
   * A picked (StaticPropSource) content-entity-reference: the author selected
   * the fixture's referenced news item. The host is read in $host_langcode,
   * which is the language `JsComponent::getExplicitInput()` resolves the
   * reference payload in; pass NULL for no host, so the language falls back to
   * the negotiated content language. $component_id defaults to the fixture
   * component, but can name another news_item_reference component (e.g. the
   * nested case).
   *
   * @return \Drupal\canvas\PropExpressions\StructuredData\EvaluationResult
   *   The developer-facing payload (and its cacheability) for the reference.
   */
  private function resolvePickedNewsReference(array $fixtures, ?string $host_langcode, ?string $component_id = NULL): EvaluationResult {
    $component_id ??= $fixtures['component_id'];
    $inputs = [
      'news_item_reference' => [
        'sourceType' => 'static:field_item:entity_reference',
        'expression' => 'ℹ︎entity_reference␟entity',
        'value' => $fixtures['referenced_news']->id(),
        'sourceTypeSettings' => [
          'storage' => ['target_type' => 'node'],
          'instance' => [
            'handler' => 'default:node',
            'handler_settings' => ['target_bundles' => ['news_item' => 'news_item']],
          ],
        ],
      ],
    ];
    $component = Component::load($component_id);
    self::assertInstanceOf(Component::class, $component);
    $source = $component->getComponentSource();
    self::assertInstanceOf(JsComponent::class, $source);
    $host = $host_langcode === NULL ? NULL : $fixtures['host_news']->getTranslation($host_langcode);
    $item = $this->buildComponentTreeItem($component_id, $inputs);
    $resolved = $source->getExplicitInput($this->container->get('uuid')->generate(), $item, $host);
    self::assertInstanceOf(EvaluationResult::class, $resolved['resolved']['news_item_reference']);
    return $resolved['resolved']['news_item_reference'];
  }

  /**
   * An empty content-entity-reference does not produce a developer-facing payload.
   */
  public function testContentEntityReferencePropSilentSkipPaths(): void {
    $fixtures = $this->setUpContentEntityReferenceFixtures();
    $entity_field_inputs = [
      'news_item_reference' => [
        'sourceType' => PropSource::EntityField->value,
        'expression' => 'ℹ︎␜entity:node:news_item␝field_related_news␞␟entity',
      ],
    ];

    // Empty host reference field: a fresh news_item with no
    // field_related_news evaluates to NULL on the EntityFieldPropSource.
    $empty_host = Node::create([
      'type' => 'news_item',
      'title' => 'Host with no related news',
    ]);
    self::assertEntityIsValid($empty_host);
    $empty_host->save();
    $unrooted_item = $this->buildComponentTreeItem($fixtures['component_id'], $entity_field_inputs);
    $empty_host_result = $fixtures['source']->getExplicitInput(
      $this->container->get('uuid')->generate(),
      $unrooted_item,
      $empty_host,
    );
    self::assertArrayHasKey('news_item_reference', $empty_host_result['resolved']);
    $empty_host_value = $empty_host_result['resolved']['news_item_reference']->value;
    self::assertFalse(
      \is_array($empty_host_value) && \array_key_exists('label', $empty_host_value),
      'No developer-facing entry should be written when the resolved value is NULL.'
    );
  }

  /**
   * Content-entity-reference props resolve when rendering without an explicit host.
   */
  public function testContentEntityReferencePropResolvesViaTreeRootHostFallback(): void {
    $fixtures = $this->setUpContentEntityReferenceFixtures();

    $entity_field_inputs = [
      'news_item_reference' => [
        'sourceType' => PropSource::EntityField->value,
        'expression' => 'ℹ︎␜entity:node:news_item␝field_related_news␞␟entity',
      ],
    ];

    // Tree rooted in a fieldable host (host_news), $host_entity argument
    // omitted — exactly what ComponentTreeItemList::getHydratedValue() and
    // ComponentTreeInputExtractor::extract() do in production.
    $rooted_item = $this->buildComponentTreeItem(
      $fixtures['component_id'],
      $entity_field_inputs,
      $fixtures['host_news'],
    );
    $result = $fixtures['source']->getExplicitInput(
      $this->container->get('uuid')->generate(),
      $rooted_item,
    // No explicit $host_entity — must fall back to the tree root.
    );

    self::assertArrayHasKey('news_item_reference', $result['resolved']);
    $resolved = $result['resolved']['news_item_reference'];
    self::assertInstanceOf(EvaluationResult::class, $resolved);

    // The override MUST run: the value must be the developer-facing payload
    // (entity-key-keyed array of expression results, per
    // `JsComponent::buildReferencePayload`), NOT the bare referenced node.
    $value = $resolved->value;
    self::assertIsArray(
      $value,
      'Resolved value must be the developer-facing payload, not the bare referenced entity.'
    );
    // The entityFields expression is `…news_item␝title␞␟value`; node maps the
    // `title` field to the `label` entity key, so
    // `JsComponent::generateKeyForExpression()` emits `label` as the
    // developer-facing key.
    self::assertArrayHasKey('label', $value);
    self::assertSame('The referenced news item', $value['label']);

    self::assertContains(
      'node:' . $fixtures['referenced_news']->id(),
      $resolved->getCacheTags(),
      'Resolved EvaluationResult must depend on the referenced entity.',
    );
  }

  /**
   * Reference expressions nest into per-entity objects that each carry `__type`.
   *
   * A flat field is a top-level key, while a reference descends into its own
   * object — so a flat field named `prop__body` and a reference `prop` → `body`
   * can never collide (they are `prop__body` and `prop: {body: …}`). Every entity
   * object carries its bundle as `__type`, including for nested references and
   * for a reference-only object — the coalesced form of several references
   * through one field, here `field_related_news` picking `title` and `created`.
   *
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent::buildReferencePayload()
   * @see \Drupal\canvas\PropExpressions\StructuredData\FieldObjectPropsExpression::isReferenceOnly()
   */
  public function testContentEntityReferencePayloadNestsReferences(): void {
    $fixtures = $this->setUpContentEntityReferenceFixtures();

    // Give the referenced news item its own related news item, so the
    // `field_related_news` reference chain has another reference to descend into.
    $deep_news = Node::create([
      'type' => 'news_item',
      'title' => 'The deeply referenced news item',
      'created' => 1700000000,
      'status' => 1,
    ]);
    self::assertEntityIsValid($deep_news);
    $deep_news->save();
    $fixtures['referenced_news']->set('field_related_news', $deep_news->id());
    $fixtures['referenced_news']->save();

    // A flat leaf alongside a reference-only object on `field_related_news`: the
    // coalesced form of two references descending through that field into
    // `deep_news` on different final fields (`title` and `created`).
    $js_component = JavaScriptComponent::load('content_entity_reference_test_component');
    self::assertInstanceOf(JavaScriptComponent::class, $js_component);
    $data_dependencies = $js_component->get('dataDependencies');
    $data_dependencies['entityFields']['news_item_reference'] = [
      'ℹ︎␜entity:node:news_item␝title␞␟value',
      'ℹ︎␜entity:node:news_item␝field_related_news␞␟{created↝entity␜␜entity:node:news_item␝created␞␟value,label↝entity␜␜entity:node:news_item␝title␞␟value}',
    ];
    $js_component->set('dataDependencies', $data_dependencies);
    self::assertEntityIsValid($js_component);
    $js_component->save();

    $rooted_item = $this->buildComponentTreeItem(
      $fixtures['component_id'],
      [
        'news_item_reference' => [
          'sourceType' => PropSource::EntityField->value,
          'expression' => 'ℹ︎␜entity:node:news_item␝field_related_news␞␟entity',
        ],
      ],
      $fixtures['host_news'],
    );
    $result = $fixtures['source']->getExplicitInput(
      $this->container->get('uuid')->generate(),
      $rooted_item,
    );

    // `field_related_news` nests into its own object with its own `__type`,
    // even though it is consumed only through nested objects (no direct pick);
    // `title` maps to the `label` entity key at each level.
    self::assertSame(
      [
        '__type' => 'news_item',
        '__url' => '/node/1',
        'label' => 'The referenced news item',
        'field_related_news' => [
          '__type' => 'news_item',
          '__url' => '/node/3',
          'created' => 1700000000,
          'label' => 'The deeply referenced news item',
        ],
      ],
      $result['resolved']['news_item_reference']->value,
    );
  }

  /**
   * Multi-valued fields of a referenced entity resolve to lists in a payload.
   *
   * Some data sets deliberately build expressions whose branches exclude a
   * target bundle, which triggers a deprecation. That is what those cases
   * need.
   *
   * One pick on a multi-valued field resolves to a list of values, or to a
   * list of nested objects (each with its own `__type`) for a reference. Two
   * or more picks on one multi-valued field resolve to one object per field
   * item, with the picks as its keys and no `__type`. Lists keep the field
   * item order.
   *
   * Every case uses the same fixtures: the referenced news item gets a
   * multi-valued string field with 2 values, a multi-valued image field with
   * 2 images, a reference field that targets 3 bundles, and the 3 listed news
   * items, each with a summary.
   *
   * @param list<string> $expressions
   *   The `entityFields` expressions for the news item reference prop.
   * @param array<string, mixed> $expected
   *   The expected payload, without `__type`, `__url` and `label`. `::A::`,
   *   `::B::`, `::C::` and `::PAGE::` stand for the IDs of the listed news
   *   items and of the page.
   * @param list<'news_a'|'news_b'|'news_c'> $expected_cache_tag_fixtures
   *   The listed news items whose cache tag the payload must have.
   * @param bool $delete_news_a
   *   Whether to delete listed news item A before resolving.
   *
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent::buildReferencePayload()
   */
  #[IgnoreDeprecations]
  #[DataProvider('providerContentEntityReferencePayloadResolvesMultiValuedFields')]
  public function testContentEntityReferencePayloadResolvesMultiValuedFields(array $expressions, array $expected, array $expected_cache_tag_fixtures, bool $delete_news_a): void {
    $fixtures = $this->setUpContentEntityReferenceFixtures();
    NodeType::create(['type' => 'blog_post', 'name' => 'Blog post'])->save();
    NodeType::create(['type' => 'page', 'name' => 'Page'])->save();
    foreach ([
      ['field_name' => 'field_keywords', 'type' => 'string', 'settings' => [], 'cardinality' => FieldStorageDefinitionInterface::CARDINALITY_UNLIMITED],
      ['field_name' => 'field_images', 'type' => 'image', 'settings' => [], 'cardinality' => FieldStorageDefinitionInterface::CARDINALITY_UNLIMITED],
      ['field_name' => 'field_summary', 'type' => 'string', 'settings' => [], 'cardinality' => 1],
      ['field_name' => 'field_mixed_refs', 'type' => 'entity_reference', 'settings' => ['target_type' => 'node'], 'cardinality' => FieldStorageDefinitionInterface::CARDINALITY_UNLIMITED],
    ] as $storage) {
      FieldStorageConfig::create($storage + ['entity_type' => 'node'])->save();
    }
    FieldConfig::create(['field_name' => 'field_keywords', 'entity_type' => 'node', 'bundle' => 'news_item', 'label' => 'Keywords'])->save();
    FieldConfig::create(['field_name' => 'field_images', 'entity_type' => 'node', 'bundle' => 'news_item', 'label' => 'Images'])->save();
    FieldConfig::create(['field_name' => 'field_summary', 'entity_type' => 'node', 'bundle' => 'news_item', 'label' => 'Summary'])->save();
    FieldConfig::create([
      'field_name' => 'field_mixed_refs',
      'entity_type' => 'node',
      'bundle' => 'news_item',
      'label' => 'Mixed references',
      'settings' => ['handler' => 'default:node', 'handler_settings' => ['target_bundles' => ['news_item' => 'news_item', 'blog_post' => 'blog_post', 'page' => 'page']]],
    ])->save();
    $this->container->get(EntityFieldManagerInterface::class)->clearCachedFieldDefinitions();

    // Reload the referenced news item, so that it has the new fields.
    $node_storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage('node');
    $node_storage->resetCache();
    $referenced_news_id = $fixtures['referenced_news']->id();
    self::assertNotNull($referenced_news_id);
    $referenced_news = $node_storage->load($referenced_news_id);
    self::assertInstanceOf(NodeInterface::class, $referenced_news);

    // The referenced news item (not the host) lists the three news items.
    $listed_news = self::setUpListedNewsFixtures($referenced_news);
    foreach ($listed_news as $news) {
      $news->set('field_summary', 'Summary of ' . $news->label())->save();
    }
    $page = Node::create(['type' => 'page', 'title' => 'A page', 'status' => 1]);
    $page->save();
    $file_ids = [];
    foreach (['dog.png', 'cat.png'] as $filename) {
      $file = File::create(['uri' => 'public://' . $filename, 'filename' => $filename, 'status' => 1]);
      $file->save();
      $file_ids[] = $file->id();
    }
    $referenced_news->set('field_keywords', ['local', 'breaking']);
    $referenced_news->set('field_images', [
      ['target_id' => $file_ids[0], 'alt' => 'dog', 'width' => 10, 'height' => 10],
      ['target_id' => $file_ids[1], 'alt' => 'cat', 'width' => 20, 'height' => 20],
    ]);
    $referenced_news->set('field_mixed_refs', [$listed_news['news_a']->id(), $page->id()]);
    self::assertEntityIsValid($referenced_news);
    $referenced_news->save();

    $js_component = JavaScriptComponent::load('content_entity_reference_test_component');
    self::assertInstanceOf(JavaScriptComponent::class, $js_component);
    $data_dependencies = $js_component->get('dataDependencies');
    $data_dependencies['entityFields']['news_item_reference'] = $expressions;
    $js_component->updateFromClientSide(['dataDependencies' => $data_dependencies]);
    self::assertEntityIsValid($js_component);
    $js_component->save();

    if ($delete_news_a) {
      $listed_news['news_a']->delete();
    }

    $ids = ['::A::' => (int) $listed_news['news_a']->id(), '::B::' => (int) $listed_news['news_b']->id(), '::C::' => (int) $listed_news['news_c']->id(), '::PAGE::' => (int) $page->id()];
    \array_walk_recursive($expected, function (mixed &$value) use ($ids): void {
      $value = $ids[$value] ?? $value;
    });
    $resolved = $this->resolveNewsItemReference($fixtures);
    self::assertIsArray($resolved->value);
    $actual = $resolved->value;
    unset($actual['__type'], $actual['__url'], $actual['label']);
    self::assertEquals($expected, $actual);

    // Each entity in a nested list is a cacheable dependency.
    foreach ($expected_cache_tag_fixtures as $key) {
      self::assertContains('node:' . $listed_news[$key]->id(), $resolved->getCacheTags(), $key);
    }
  }

  /**
   * @return iterable<string, array{list<string>, array<string, mixed>, list<string>, bool}>
   */
  public static function providerContentEntityReferencePayloadResolvesMultiValuedFields(): iterable {
    yield '0. one pick on a string field, and one through a reference field' => [
      [
        'ℹ︎␜entity:node:news_item␝field_keywords␞␟value',
        'ℹ︎␜entity:node:news_item␝field_related_news_list␞␟entity␜␜entity:node:news_item␝title␞␟value',
      ],
      [
        'field_keywords' => ['local', 'breaking'],
        'field_related_news_list' => [
          ['__type' => 'news_item', '__url' => '/node/5', 'label' => 'News item C'],
          ['__type' => 'news_item', '__url' => '/node/3', 'label' => 'News item A'],
          ['__type' => 'news_item', '__url' => '/node/4', 'label' => 'News item B'],
        ],
      ],
      ['news_c', 'news_a', 'news_b'],
      FALSE,
    ];
    yield '1. alt + width on an image field' => [
      ['ℹ︎␜entity:node:news_item␝field_images␞␟{alt↠alt,width↠width}'],
      ['field_images' => [['alt' => 'dog', 'width' => 10], ['alt' => 'cat', 'width' => 20]]],
      [],
      FALSE,
    ];
    yield '2. target_id + title on a reference field' => [
      ['ℹ︎␜entity:node:news_item␝field_related_news_list␞␟{label↝entity␜␜entity:node:news_item␝title␞␟value,target_id↠target_id}'],
      [
        'field_related_news_list' => [
          ['label' => 'News item C', 'target_id' => '::C::'],
          ['label' => 'News item A', 'target_id' => '::A::'],
          ['label' => 'News item B', 'target_id' => '::B::'],
        ],
      ],
      ['news_c', 'news_a', 'news_b'],
      FALSE,
    ];
    yield '3. case 2 with one referenced entity deleted' => [
      ['ℹ︎␜entity:node:news_item␝field_related_news_list␞␟{label↝entity␜␜entity:node:news_item␝title␞␟value,target_id↠target_id}'],
      [
        'field_related_news_list' => [
          ['label' => 'News item C', 'target_id' => '::C::'],
          ['target_id' => '::A::'],
          ['label' => 'News item B', 'target_id' => '::B::'],
        ],
      ],
      ['news_c', 'news_a', 'news_b'],
      TRUE,
    ];
    yield '4. case 2 on a field that references three bundles, with picks for two' => [
      ['ℹ︎␜entity:node:news_item␝field_mixed_refs␞␟{label↝entity␜[␜entity:node:blog_post␝title␞␟value][␜entity:node:news_item␝title␞␟value],target_id↠target_id}'],
      [
        'field_mixed_refs' => [
          ['label' => 'News item A', 'target_id' => '::A::'],
          ['target_id' => '::PAGE::'],
        ],
      ],
      ['news_a'],
      FALSE,
    ];
    yield '5. title + summary through a reference field: only referenced data' => [
      [
        'ℹ︎␜entity:node:news_item␝field_related_news_list␞␟entity␜␜entity:node:news_item␝title␞␟value',
        'ℹ︎␜entity:node:news_item␝field_related_news_list␞␟entity␜␜entity:node:news_item␝field_summary␞␟value',
      ],
      [
        'field_related_news_list' => [
          ['__type' => 'news_item', '__url' => '/node/5', 'label' => 'News item C', 'field_summary' => 'Summary of News item C'],
          ['__type' => 'news_item', '__url' => '/node/3', 'label' => 'News item A', 'field_summary' => 'Summary of News item A'],
          ['__type' => 'news_item', '__url' => '/node/4', 'label' => 'News item B', 'field_summary' => 'Summary of News item B'],
        ],
      ],
      ['news_c', 'news_a', 'news_b'],
      FALSE,
    ];
  }

  /**
   * A pass-through entity (referenced, no leaf) still contributes cacheability.
   *
   * When an entity is only traversed THROUGH — referenced but with no directly
   * picked scalar/object leaf — its cacheability is contributed solely by the
   * per-reference accumulation in buildReferencePayload(): the nested payload
   * object is a plain array, so EvaluationResult cannot hoist it, and no leaf is
   * evaluated against it. This is the regression guard for that accumulation.
   *
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent::buildReferencePayload()
   */
  public function testContentEntityReferencePassThroughEntityCacheability(): void {
    $fixtures = $this->setUpContentEntityReferenceFixtures();

    $deep_news = Node::create([
      'type' => 'news_item',
      'title' => 'The deeply referenced news item',
      'status' => 1,
    ]);
    self::assertEntityIsValid($deep_news);
    $deep_news->save();
    $fixtures['referenced_news']->set('field_related_news', $deep_news->id());
    $fixtures['referenced_news']->save();

    // The 3 cache tags to expect, and their origins.
    self::assertSame(['node:1'], $fixtures['referenced_news']->getCacheTags());
    self::assertSame(['node:2'], $fixtures['host_news']->getCacheTags());
    self::assertSame(['node:3'], $deep_news->getCacheTags());

    // referenced_news has NO directly picked leaf — only a deeper reference into
    // deep_news — so it is a pass-through entity.
    $js_component = JavaScriptComponent::load('content_entity_reference_test_component');
    self::assertInstanceOf(JavaScriptComponent::class, $js_component);
    $data_dependencies = $js_component->get('dataDependencies');
    $data_dependencies['entityFields']['news_item_reference'] = [
      'ℹ︎␜entity:node:news_item␝field_related_news␞␟entity␜␜entity:node:news_item␝title␞␟value',
    ];
    $js_component->set('dataDependencies', $data_dependencies);
    self::assertEntityIsValid($js_component);
    $js_component->save();

    $rooted_item = $this->buildComponentTreeItem(
      $fixtures['component_id'],
      [
        'news_item_reference' => [
          'sourceType' => PropSource::EntityField->value,
          'expression' => 'ℹ︎␜entity:node:news_item␝field_related_news␞␟entity',
        ],
      ],
      $fixtures['host_news'],
    );
    $result = $fixtures['source']->getExplicitInput(
      $this->container->get('uuid')->generate(),
      $rooted_item,
    );

    // The pass-through entity carries no leaf in the payload.
    self::assertSame(
      [
        '__type' => 'news_item',
        '__url' => '/node/1',
        'field_related_news' => [
          '__type' => 'news_item',
          '__url' => '/node/3',
          'label' => 'The deeply referenced news item',
        ],
      ],
      $result['resolved']['news_item_reference']->value,
    );

    // Its cache tag is nonetheless present: the host, the pass-through entity,
    // and the leaf entity must all be invalidation dependencies.
    $cacheability = new CacheableMetadata();
    $cacheability->addCacheableDependency($result['resolved']['news_item_reference']);
    $actual_tags = $cacheability->getCacheTags();
    sort($actual_tags);
    self::assertSame(['node:1', 'node:2', 'node:3'], $actual_tags);
  }

  /**
   * A leaf and a reference through the same field must be combined.
   *
   * The fields endpoint offers both pickable properties (e.g. `target_id`)
   * and a descend link on the same reference field. Both picks key the same
   * payload entry in `buildReferencePayload()`, so they must be coalesced
   * into a single FieldObjectPropsExpression whose reference-derived entry
   * follows the reference (`↝`) — which `updateFromClientSide()` does. The
   * resulting payload entry is an object leaf: every pick surfaces, but
   * there is no `__type` (it is not a nested entity object).
   *
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent::buildReferencePayload()
   * @see \Drupal\canvas\PropExpressions\StructuredData\Coalescer::coalesce()
   * @see \Drupal\canvas\Plugin\Validation\Constraint\EntityFieldExpressionsSameFieldMustBeCoalescedConstraintValidator
   */
  public function testContentEntityReferenceLeafAndReferenceOnSameFieldDoNotCollide(): void {
    $fixtures = $this->setUpContentEntityReferenceFixtures();

    $deep_news = Node::create([
      'type' => 'news_item',
      'title' => 'The deeply referenced news item',
      'status' => 1,
    ]);
    self::assertEntityIsValid($deep_news);
    $deep_news->save();
    $fixtures['referenced_news']->set('field_related_news', $deep_news->id());
    $fixtures['referenced_news']->save();

    // The client wire format is atomic: a scalar field property on
    // `field_related_news` (the `target_id` pick) plus a reference
    // descending through that same field.
    $js_component = JavaScriptComponent::load('content_entity_reference_test_component');
    self::assertInstanceOf(JavaScriptComponent::class, $js_component);
    $data_dependencies = $js_component->get('dataDependencies');
    $data_dependencies['entityFields']['news_item_reference'] = [
      'ℹ︎␜entity:node:news_item␝field_related_news␞␟target_id',
      'ℹ︎␜entity:node:news_item␝field_related_news␞␟entity␜␜entity:node:news_item␝title␞␟value',
    ];
    $js_component->updateFromClientSide(['dataDependencies' => $data_dependencies]);

    // The pair is coalesced into one expression: the reference becomes a
    // follow-reference entry named by its final target's developer-facing key
    // (news_item's `title` field → the `label` entity key).
    self::assertSame(
      ['ℹ︎␜entity:node:news_item␝field_related_news␞␟{label↝entity␜␜entity:node:news_item␝title␞␟value,target_id↠target_id}'],
      $js_component->get('dataDependencies')['entityFields']['news_item_reference'],
    );
    self::assertEntityIsValid($js_component);
    $js_component->save();

    $rooted_item = $this->buildComponentTreeItem(
      $fixtures['component_id'],
      [
        'news_item_reference' => [
          'sourceType' => PropSource::EntityField->value,
          'expression' => 'ℹ︎␜entity:node:news_item␝field_related_news␞␟entity',
        ],
      ],
      $fixtures['host_news'],
    );
    $result = $fixtures['source']->getExplicitInput(
      $this->container->get('uuid')->generate(),
      $rooted_item,
    );

    // Neither pick is lost: the descended `title` (as `label`) and the loose
    // `target_id` both surface, inline as one object leaf (no `__type`).
    self::assertEquals(
      [
        '__type' => 'news_item',
        '__url' => '/node/1',
        'field_related_news' => [
          'label' => 'The deeply referenced news item',
          'target_id' => $deep_news->id(),
        ],
      ],
      $result['resolved']['news_item_reference']->value,
    );
  }

  /**
   * The `__url` is NULL for entity types without a `canonical` link template.
   *
   * File entities only have a `delete-form` link template. Their URL must not
   * fall back to another link template.
   *
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent::buildReferencePayload()
   */
  public function testContentEntityReferencePayloadUrlWithoutCanonicalLinkTemplate(): void {
    $file = File::create([
      'uri' => 'public://example.txt',
      'filename' => 'example.txt',
    ]);
    $file->save();
    self::assertFalse($file->hasLinkTemplate('canonical'));
    self::assertTrue($file->hasLinkTemplate('delete-form'));

    $payload = JsComponent::buildReferencePayload(new EvaluationResult($file), [], NegotiatedLanguage::matchEntity($file));
    self::assertSame(['__type' => 'file', '__url' => NULL], $payload->value);
    self::assertContains('file:' . $file->id(), $payload->getCacheTags());
  }

  /**
   * A multi-target-bundle reference resolves to the runtime entity's branch.
   *
   * When the reference field targets several bundles, the stored expression
   * carries a `ReferencedBundleSpecificBranches` target — one branch per bundle.
   * At render time `buildReferencePayload()` selects the branch keyed by the
   * resolved entity's entity-type + bundle, so the component receives the picks
   * for the bundle actually referenced. This exercises both bundles through one
   * field sequentially: re-pointing the reference at an entity of the other
   * bundle switches which branch (and hence which `__type`) surfaces.
   *
   * The branch expression is saved through the component's NORMAL save — no raw
   * config-storage writes: the former save-time rejection is gone, so branch
   * expressions validate like any other expression, which this proves end to
   * end.
   *
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent::buildReferencePayload()
   * @see \Drupal\canvas\PropExpressions\StructuredData\ReferencedBundleSpecificBranches
   */
  public function testMultiTargetBundleReferenceResolvesPerBundle(): void {
    $fixtures = $this->setUpContentEntityReferenceFixtures();

    // A second target bundle makes the reference field multi-bundle, which is
    // what a bundle-specific branch expression is valid against. Create it
    // before saving the component so branch validation passes.
    NodeType::create(['type' => 'blog_post', 'name' => 'Blog post'])->save();
    self::widenRelatedNewsToBundles(['news_item', 'blog_post']);

    // Save a branch expression normally: it picks `title` from whichever of the
    // two bundles the entity behind `field_related_news` turns out to be.
    $js_component = JavaScriptComponent::load('content_entity_reference_test_component');
    self::assertInstanceOf(JavaScriptComponent::class, $js_component);
    $data_dependencies = $js_component->get('dataDependencies');
    $data_dependencies['entityFields']['news_item_reference'] = [
      'ℹ︎␜entity:node:news_item␝field_related_news␞␟entity␜[␜entity:node:blog_post␝title␞␟value][␜entity:node:news_item␝title␞␟value]',
    ];
    $js_component->set('dataDependencies', $data_dependencies);
    self::assertEntityIsValid($js_component);
    $js_component->save();

    // Branch A: `field_related_news` resolves to a news_item — the news_item
    // branch matches, so its `__type` and picked field surface.
    $branch_news = Node::create([
      'type' => 'news_item',
      'title' => 'A related news item',
      'status' => 1,
    ]);
    self::assertEntityIsValid($branch_news);
    $branch_news->save();
    $fixtures['referenced_news']->set('field_related_news', $branch_news->id());
    $fixtures['referenced_news']->save();

    self::assertSame(
      [
        '__type' => 'news_item',
        '__url' => '/node/1',
        'field_related_news' => [
          '__type' => 'news_item',
          '__url' => '/node/3',
          'label' => 'A related news item',
        ],
      ],
      $this->resolveNewsItemReference($fixtures)->value,
    );

    // Branch B: re-point `field_related_news` at a blog_post — the other branch
    // now matches, so a different `__type` and picked field surface.
    $branch_blog = Node::create([
      'type' => 'blog_post',
      'title' => 'A related blog post',
      'status' => 1,
    ]);
    self::assertEntityIsValid($branch_blog);
    $branch_blog->save();
    $fixtures['referenced_news']->set('field_related_news', $branch_blog->id());
    $fixtures['referenced_news']->save();

    self::assertSame(
      [
        '__type' => 'news_item',
        '__url' => '/node/1',
        'field_related_news' => [
          '__type' => 'blog_post',
          '__url' => '/node/4',
          'label' => 'A related blog post',
        ],
      ],
      $this->resolveNewsItemReference($fixtures)->value,
    );
  }

  /**
   * A referenced bundle with no matching branch yields a `__type`-only payload.
   *
   * The expression's branches deliberately exclude a target bundle, so
   * constructing it triggers a deprecation. That is what this test needs.
   *
   * When `target_bundles` is wider than the bundles the expression branches on,
   * an entity of an un-branched bundle still resolves; its payload is then a
   * `__type`-only object (no picks), distinguishing it from a missing reference
   * (NULL). The traversed entity's cacheability is still carried, so the render
   * stays correctly invalidated.
   *
   * Finally asserts the complementary case: a NULL/absent reference yields a
   * NULL payload, not a `__type`-only object. Both funnel through the same
   * empty-`$resolved_targets` recursion, so this pins that NULL != absence.
   *
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent::buildReferencePayload()
   */
  #[IgnoreDeprecations]
  public function testMultiTargetBundleReferenceUnmatchedBundle(): void {
    $fixtures = $this->setUpContentEntityReferenceFixtures();

    NodeType::create(['type' => 'blog_post', 'name' => 'Blog post'])->save();
    // A third bundle the branch expression deliberately does NOT pick.
    NodeType::create(['type' => 'press_release', 'name' => 'Press release'])->save();
    self::widenRelatedNewsToBundles(['news_item', 'blog_post', 'press_release']);

    $js_component = JavaScriptComponent::load('content_entity_reference_test_component');
    self::assertInstanceOf(JavaScriptComponent::class, $js_component);
    $data_dependencies = $js_component->get('dataDependencies');
    $data_dependencies['entityFields']['news_item_reference'] = [
      'ℹ︎␜entity:node:news_item␝field_related_news␞␟entity␜[␜entity:node:blog_post␝title␞␟value][␜entity:node:news_item␝title␞␟value]',
    ];
    $js_component->set('dataDependencies', $data_dependencies);
    self::assertEntityIsValid($js_component);
    $js_component->save();

    // `field_related_news` resolves to a press_release: neither branch matches.
    $unmatched = Node::create([
      'type' => 'press_release',
      'title' => 'An un-branched press release',
      'status' => 1,
    ]);
    self::assertEntityIsValid($unmatched);
    $unmatched->save();
    $fixtures['referenced_news']->set('field_related_news', $unmatched->id());
    $fixtures['referenced_news']->save();

    $resolved = $this->resolveNewsItemReference($fixtures);

    // The un-branched bundle contributes exactly its `__type`, nothing else.
    self::assertSame(
      [
        '__type' => 'news_item',
        '__url' => '/node/1',
        'field_related_news' => ['__type' => 'press_release', '__url' => '/node/3'],
      ],
      $resolved->value,
    );

    // The cacheability of how the reference was loaded is present, AND the
    // un-branched entity's own cache tag: even though no leaf pick is evaluated
    // against it, the `__type`-only payload still depends on that entity, so
    // deleting it (or changing its bundle) invalidates this render.
    $cacheability = new CacheableMetadata();
    $cacheability->addCacheableDependency($resolved);
    $expected_tags = [
      'node:' . $fixtures['referenced_news']->id(),
      'node:' . $fixtures['host_news']->id(),
      'node:' . $unmatched->id(),
    ];
    \sort($expected_tags);
    $actual_tags = $cacheability->getCacheTags();
    \sort($actual_tags);
    self::assertSame($expected_tags, $actual_tags);

    // NULL != absence: a NULL/absent reference (not merely an un-branched
    // bundle) yields a NULL payload, not a `__type`-only object. Clearing the
    // referenced entity's own `field_related_news` makes the branch's referencer
    // resolve to NULL, exercising the other empty-`$resolved_targets` path
    // through the same recursion — the divergence lives entirely in
    // buildReferencePayload()'s instanceof check.
    $fixtures['referenced_news']->set('field_related_news', NULL);
    $fixtures['referenced_news']->save();

    self::assertSame(
      [
        '__type' => 'news_item',
        '__url' => '/node/1',
        'field_related_news' => NULL,
      ],
      $this->resolveNewsItemReference($fixtures)->value,
    );
  }

  /**
   * Un-coalesced cross-bundle picks evaluate only against their own bundle.
   *
   * Per-bundle picks whose leaf shapes differ across bundles are deliberately
   * left un-combined (they stay separate single-bundle references through one
   * multi-bundle referencer, rather than a single branch expression). At render
   * time `buildReferencePayload()` applies its uniform host-bundle matching
   * rule: only the reference whose target bundle matches the resolved entity is
   * evaluated; the other is skipped instead of evaluating a bundle-A expression
   * against a bundle-B entity (which would fatal on a field it lacks).
   *
   * The blog_post pick targets `field_blog_subtitle`, a field only blog_post
   * has: evaluating it against a news_item would fatal, so branch A genuinely
   * exercises the skip (not just filtering). Branch B re-points the reference at
   * a blog_post and asserts the symmetric outcome — the blog_post pick surfaces
   * and the news_item `title` pick is skipped.
   *
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent::buildReferencePayload()
   * @see \Drupal\canvas\PropExpressions\StructuredData\Coalescer::coalesceReferencerFieldGroup()
   */
  public function testMultiTargetBundleReferenceUnCoalescedCrossBundlePicks(): void {
    $fixtures = $this->setUpContentEntityReferenceFixtures();

    NodeType::create(['type' => 'blog_post', 'name' => 'Blog post'])->save();
    self::widenRelatedNewsToBundles(['news_item', 'blog_post']);

    // A field only blog_post has: picking it against a news_item would fatal,
    // which is exactly the mis-evaluation the host-bundle skip prevents.
    FieldStorageConfig::create([
      'field_name' => 'field_blog_subtitle',
      'type' => 'string',
      'entity_type' => 'node',
    ])->save();
    FieldConfig::create([
      'field_name' => 'field_blog_subtitle',
      'entity_type' => 'node',
      'bundle' => 'blog_post',
      'label' => 'Subtitle',
    ])->save();

    // Two single-bundle references through the same `field_related_news`, each
    // picking a bundle-specific final field (`title` on news_item vs the
    // blog_post-only `field_blog_subtitle`) so their leaf shapes differ and the
    // Coalescer leaves them un-combined. The coalescing constraint would flag
    // two references on one field, so these are written straight to config
    // storage — the render path must handle this input.
    $config_name = 'canvas.js_component.content_entity_reference_test_component';
    $data = $this->config($config_name)->getRawData();
    $data['dataDependencies']['entityFields']['news_item_reference'] = [
      'ℹ︎␜entity:node:news_item␝field_related_news␞␟entity␜␜entity:node:news_item␝title␞␟value',
      'ℹ︎␜entity:node:news_item␝field_related_news␞␟entity␜␜entity:node:blog_post␝field_blog_subtitle␞␟value',
    ];
    $this->container->get(StorageCacheInterface::class)->write($config_name, $data);
    $this->container->get(ConfigFactoryInterface::class)->reset($config_name);
    $this->container->get(EntityTypeManagerInterface::class)
      ->getStorage(JavaScriptComponent::ENTITY_TYPE_ID)
      ->resetCache(['content_entity_reference_test_component']);

    // Branch A: `field_related_news` resolves to a news_item — only the
    // news_item pick may be evaluated. The blog_post pick is skipped, not
    // evaluated against the news_item: doing so would fatal, because news_item
    // has no `field_blog_subtitle`.
    $branch_news = Node::create([
      'type' => 'news_item',
      'title' => 'Only-this-branch news item',
      'status' => 1,
    ]);
    self::assertEntityIsValid($branch_news);
    $branch_news->save();
    $fixtures['referenced_news']->set('field_related_news', $branch_news->id());
    $fixtures['referenced_news']->save();

    self::assertSame(
      [
        '__type' => 'news_item',
        '__url' => '/node/1',
        'field_related_news' => [
          '__type' => 'news_item',
          '__url' => '/node/3',
          'label' => 'Only-this-branch news item',
        ],
      ],
      $this->resolveNewsItemReference($fixtures)->value,
    );

    // Branch B: re-point `field_related_news` at a blog_post — now only the
    // blog_post pick may be evaluated (its `field_blog_subtitle` surfaces), and
    // the news_item `title` pick is skipped.
    $branch_blog = Node::create([
      'type' => 'blog_post',
      'title' => 'A blog post',
      'field_blog_subtitle' => 'Only-this-branch subtitle',
      'status' => 1,
    ]);
    self::assertEntityIsValid($branch_blog);
    $branch_blog->save();
    $fixtures['referenced_news']->set('field_related_news', $branch_blog->id());
    $fixtures['referenced_news']->save();

    self::assertSame(
      [
        '__type' => 'news_item',
        '__url' => '/node/1',
        'field_related_news' => [
          '__type' => 'blog_post',
          '__url' => '/node/4',
          'field_blog_subtitle' => 'Only-this-branch subtitle',
        ],
      ],
      $this->resolveNewsItemReference($fixtures)->value,
    );
  }

  /**
   * Widens the self-referencing `field_related_news` to target several bundles.
   *
   * @param list<string> $bundles
   *   The node bundles to set as the field's `target_bundles`.
   */
  private static function widenRelatedNewsToBundles(array $bundles): void {
    $field = FieldConfig::loadByName('node', 'news_item', 'field_related_news');
    self::assertInstanceOf(FieldConfig::class, $field);
    $field->setSetting('handler_settings', [
      'target_bundles' => \array_combine($bundles, $bundles),
    ]);
    $field->save();
  }

  /**
   * Resolves a news item reference prop against a freshly-loaded host.
   *
   * The node static cache is reset and the host reloaded so entity-reference
   * field items don't return a statically-cached target from an earlier
   * resolution (this test re-points `field_related_news` between resolutions).
   *
   * @param array{host_news: \Drupal\node\NodeInterface, component_id: string, source: \Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent} $fixtures
   *   The fixtures from ::setUpContentEntityReferenceFixtures().
   * @param 'news_item_reference'|'news_item_references' $prop_name
   *   The prop to resolve: the single prop or the list prop.
   * @param 'field_related_news'|'field_related_news_list' $field_name
   *   The host reference field that the prop source reads.
   *
   * @return \Drupal\canvas\PropExpressions\StructuredData\EvaluationResult
   *   The resolved payload of $prop_name.
   */
  private function resolveNewsItemReference(array $fixtures, string $prop_name = 'news_item_reference', string $field_name = 'field_related_news'): EvaluationResult {
    $node_storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage('node');
    $node_storage->resetCache();
    $host_id = $fixtures['host_news']->id();
    self::assertNotNull($host_id);
    $host = $node_storage->load($host_id);
    self::assertInstanceOf(NodeInterface::class, $host);
    $rooted_item = $this->buildComponentTreeItem(
      $fixtures['component_id'],
      [
        $prop_name => [
          'sourceType' => PropSource::EntityField->value,
          'expression' => 'ℹ︎␜entity:node:news_item␝' . $field_name . '␞␟entity',
        ],
      ],
      $host,
    );
    $result = $fixtures['source']->getExplicitInput(
      $this->container->get('uuid')->generate(),
      $rooted_item,
    );
    $resolved = $result['resolved'][$prop_name];
    self::assertInstanceOf(EvaluationResult::class, $resolved);
    return $resolved;
  }

  /**
   * Sets up shared fixtures for the testContentEntityReferenceProp* tests.
   *
   * Installs the node entity schema, creates a `news_item` node type with a
   * self-referencing `field_related_news`, an unlimited-cardinality
   * self-referencing `field_related_news_list`, two news_item nodes (one host,
   * one referenced), an owner user assigned to the host, a separate referenced
   * user, and a JavaScriptComponent with one bundled (node:news_item) and one
   * bundleless (user) content-entity-reference prop, plus one list of bundled
   * (node:news_item) content-entity-references prop.
   *
   * @return array{
   *   referenced_news: \Drupal\node\NodeInterface,
   *   host_news: \Drupal\node\NodeInterface,
   *   referenced_user: \Drupal\user\UserInterface,
   *   component_id: string,
   *   source: \Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent,
   *   }
   */
  private function setUpContentEntityReferenceFixtures(bool $translatable = FALSE): array {
    if ($translatable) {
      // Enable translation before installing the node schema so
      // content_translation's base fields are part of it.
      $this->enableModules(['language', 'content_translation']);
    }
    $this->installEntitySchema('node');
    $this->installSchema('node', 'node_access');
    $this->installConfig(['node']);
    if ($translatable) {
      $this->installConfig(['language']);
      ConfigurableLanguage::createFromLangcode('es')->save();
    }

    // Field-level access checks during expression evaluation require an
    // authenticated user with `access content` (and view-permission for the
    // user entity, since the bundleless `user_reference` prop targets users).
    $this->setUpCurrentUser([], ['access content', 'access user profiles']);

    NodeType::create(['type' => 'news_item', 'name' => 'News item'])->save();
    if ($translatable) {
      \Drupal::service(BundleTranslationSettingsInterface::class)->setEnabled('node', 'news_item', TRUE);
      $this->container->get(EntityFieldManagerInterface::class)->clearCachedFieldDefinitions();
    }

    // Self-referencing field on news_item — keeps the fixture small while
    // exercising the host→target lookup path end-to-end.
    FieldStorageConfig::create([
      'field_name' => 'field_related_news',
      'type' => 'entity_reference',
      'entity_type' => 'node',
      'settings' => ['target_type' => 'node'],
    ])->save();
    FieldConfig::create([
      'field_name' => 'field_related_news',
      'entity_type' => 'node',
      'bundle' => 'news_item',
      'label' => 'Related news',
      'settings' => [
        'handler' => 'default:node',
        'handler_settings' => ['target_bundles' => ['news_item' => 'news_item']],
      ],
    ])->save();
    // The multi-valued counterpart of `field_related_news`.
    FieldStorageConfig::create([
      'field_name' => 'field_related_news_list',
      'type' => 'entity_reference',
      'entity_type' => 'node',
      'cardinality' => FieldStorageDefinitionInterface::CARDINALITY_UNLIMITED,
      'settings' => ['target_type' => 'node'],
    ])->save();
    FieldConfig::create([
      'field_name' => 'field_related_news_list',
      'entity_type' => 'node',
      'bundle' => 'news_item',
      'label' => 'Related news list',
      'settings' => [
        'handler' => 'default:node',
        'handler_settings' => ['target_bundles' => ['news_item' => 'news_item']],
      ],
    ])->save();

    $referenced_news = Node::create([
      'type' => 'news_item',
      'title' => 'The referenced news item',
    ]);
    self::assertEntityIsValid($referenced_news);
    $referenced_news->save();
    if ($translatable) {
      $referenced_news->addTranslation('es', ['title' => 'The referenced news item in Spanish'])->save();
    }

    // The host's owner backs the bundleless `user_reference` EntityFieldPropSource
    // case (which evaluates against `host_news.uid`). Setting it
    // unconditionally is harmless to other cases.
    $owner_user = $this->createUser([], 'Owner Of Host Node');
    self::assertNotFalse($owner_user);

    $host_news = Node::create([
      'type' => 'news_item',
      'title' => 'The host news item',
      'field_related_news' => $referenced_news->id(),
      'uid' => $owner_user->id(),
    ]);
    self::assertEntityIsValid($host_news);
    $host_news->save();
    if ($translatable) {
      $host_news->addTranslation('es', [
        'title' => 'The host news item in Spanish',
        'field_related_news' => $referenced_news->id(),
      ])->save();
    }

    $referenced_user = $this->createUser([], 'Some Fan');
    self::assertNotFalse($referenced_user);

    // Same fixture pattern as
    // JavascriptComponentStorageTest::testComponentEntityCreation().
    $machine_name = 'content_entity_reference_test_component';
    $component_id = JsComponent::componentIdFromJavascriptComponentId($machine_name);
    $js_component = JavaScriptComponent::create([
      'machineName' => $machine_name,
      'name' => 'Entity reference test component',
      'status' => TRUE,
      'props' => [
        'news_item_reference' => [
          'title' => 'Featured news item',
          ...JsonSchemaObjectRef::ContentEntityReference->asPropShapeArray(),
        ],
        'user_reference' => [
          'title' => 'Featured fan',
          ...JsonSchemaObjectRef::ContentEntityReference->asPropShapeArray(),
        ],
        // A list of content-entity-references prop, with no maximum count.
        'news_item_references' => [
          'title' => 'Listed news items',
          'type' => 'array',
          'items' => JsonSchemaObjectRef::ContentEntityReference->asPropShapeArray(),
        ],
        // A non content-entity-reference prop.
        'headline' => [
          'title' => 'Headline',
          'type' => 'string',
        ],
      ],
      'required' => [],
      'js' => ['original' => '', 'compiled' => ''],
      'css' => ['original' => '', 'compiled' => ''],
      'dataDependencies' => [
        'entityFields' => [
          'news_item_reference' => ['ℹ︎␜entity:node:news_item␝title␞␟value'],
          'user_reference' => ['ℹ︎␜entity:user␝name␞␟value'],
          'news_item_references' => ['ℹ︎␜entity:node:news_item␝title␞␟value'],
        ],
      ],
    ]);
    self::assertEntityIsValid($js_component);
    $js_component->save();

    $component = Component::load($component_id);
    self::assertInstanceOf(Component::class, $component);
    $source = $component->getComponentSource();
    self::assertInstanceOf(JsComponent::class, $source);

    return [
      'referenced_news' => $referenced_news,
      'host_news' => $host_news,
      'referenced_user' => $referenced_user,
      'component_id' => $component_id,
      'source' => $source,
    ];
  }

  /**
   * Sets up three news items, listed on a `field_related_news_list`.
   *
   * The news items are created in the order A, B, C. $listing_news lists them
   * in the order C, A, B. Thus, the field item order is different from the
   * creation order and from the entity ID order.
   *
   * @param \Drupal\node\NodeInterface $listing_news
   *   A news item from ::setUpContentEntityReferenceFixtures(), which gets the
   *   three news items in its `field_related_news_list`.
   *
   * @return array{
   *   news_a: \Drupal\node\NodeInterface,
   *   news_b: \Drupal\node\NodeInterface,
   *   news_c: \Drupal\node\NodeInterface,
   *   }
   */
  private static function setUpListedNewsFixtures(NodeInterface $listing_news): array {
    $listed_news = [];
    foreach (['a', 'b', 'c'] as $suffix) {
      $news = Node::create([
        'type' => 'news_item',
        'title' => 'News item ' . \strtoupper($suffix),
        'status' => 1,
      ]);
      self::assertEntityIsValid($news);
      $news->save();
      $listed_news['news_' . $suffix] = $news;
    }

    $listing_news->set('field_related_news_list', [
      $listed_news['news_c']->id(),
      $listed_news['news_a']->id(),
      $listed_news['news_b']->id(),
    ]);
    self::assertEntityIsValid($listing_news);
    $listing_news->save();

    return $listed_news;
  }

}
