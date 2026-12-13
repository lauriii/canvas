<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\EventSubscriber;

use Drupal\canvas\Access\CanvasUiAccessCheck;
use Drupal\canvas\Entity\AssetLibrary;
use Drupal\canvas\Entity\BrandKit;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\Folder;
use Drupal\canvas\Entity\Page;
use Drupal\canvas\Entity\PageVariant;
use Drupal\canvas\Plugin\Canvas\ComponentSource\Marker;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList;
use Drupal\canvas\RequiredConfig;
use Drupal\canvas_personalization\Entity\Segment;
use Drupal\Core\Config\StorageCacheInterface;
use Drupal\Core\Entity\Entity\EntityViewDisplay;
use Drupal\Core\Entity\EntityRepositoryInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Entity\FieldableEntityInterface;
use Drupal\Core\Extension\ThemeInstallerInterface;
use Drupal\Core\File\FileUrlGeneratorInterface;
use Drupal\Core\ParamConverter\ParamNotConvertedException;
use Drupal\Core\Recipe\ConfigConfigurator;
use Drupal\Core\Recipe\Recipe;
use Drupal\Core\Recipe\RecipeRunner;
use Drupal\editor\Entity\Editor;
use Drupal\field\Entity\FieldConfig;
use Drupal\file\Entity\File;
use Drupal\file\FileInterface;
use Drupal\filter\Entity\FilterFormat;
use Drupal\FunctionalTests\Core\Recipe\RecipeTestTrait;
use Drupal\image\Entity\ImageStyle;
use Drupal\KernelTests\KernelTestBase;
use Drupal\media\Entity\Media;
use Drupal\media\MediaInterface;
use Drupal\Tests\canvas\Kernel\Traits\RequestTrait;
use Drupal\Tests\canvas\Kernel\Traits\VfsPublicStreamUrlTrait;
use Drupal\Tests\canvas\Traits\ContribStrictConfigSchemaTestTrait;
use Drupal\Tests\canvas\Traits\CrawlerTrait;
use Drupal\Tests\user\Traits\UserCreationTrait;
use Drupal\user\Entity\Role;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * @legacy-covers \Drupal\canvas\EventSubscriber\RecipeSubscriber
 * @legacy-covers \Drupal\canvas\Plugin\Field\FieldTypeOverride\EntityReferenceItemOverride
 *
 * Note this cannot use CanvasKernelTestBase because that would pre-install the
 * Canvas module: this test is installing Canvas via a recipe.
 */
#[Group('canvas')]
#[Group('#slow')]
#[RunTestsInSeparateProcesses]
final class RecipeSubscriberTest extends KernelTestBase {

  use ContribStrictConfigSchemaTestTrait;
  use RecipeTestTrait;
  use RequestTrait;
  use CrawlerTrait;
  use UserCreationTrait;
  use VfsPublicStreamUrlTrait;

  private const string FIXTURES_DIR = __DIR__ . '/../../../fixtures/recipes';

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();

    // Set up the basic stuff needed for Canvas to work.
    $recipe = Recipe::createFromDirectory(self::FIXTURES_DIR . '/base');
    RecipeRunner::processRecipe($recipe);
    // The base recipe makes Stark the default theme without installing it.
    // Validating a CKEditor 5 editor reads the default theme's info.
    // @see \Drupal\ckeditor5\Hook\Ckeditor5Hooks::themeCss()
    $this->container->get(ThemeInstallerInterface::class)->install(['stark']);
  }

  public function testComponentsAndDefaultContentAvailableOnRecipeApply(): void {
    // The recipe should apply without errors, because the components used by
    // the content should be available by the time the content is imported.
    $recipe = Recipe::createFromDirectory(self::FIXTURES_DIR . '/test_site');
    // The recipe must provide neither this Component nor any Folders, to prove
    // that both are generated.
    $recipe_config = $recipe->config->getConfigStorage();
    $this->assertFalse($recipe_config->exists('canvas.component.sdc.canvas_test_sdc.grid-container'));
    $this->assertSame([], $recipe_config->listAll('canvas.folder.'));
    RecipeRunner::processRecipe($recipe);

    // Components should have been created.
    $this->assertInstanceOf(Component::class, Component::load('sdc.canvas_test_sdc.grid-container'));
    $this->assertInstanceOf(Component::class, Component::load('block.system_menu_block.admin'));
    // Generated Components (those not provided by the recipe) should have been
    // placed in their default Folder.
    $this->assertInstanceOf(Folder::class, Folder::loadByItemAndConfigEntityTypeId('sdc.canvas_test_sdc.grid-container', Component::ENTITY_TYPE_ID));

    // Demo Canvas field should have been created.
    $this->assertArrayHasKey('node.article.field_canvas_demo', FieldConfig::loadMultiple());
    $this->assertSame([
      'type' => 'canvas_naive_render_sdc_tree',
      'label' => 'hidden',
      'settings' => [],
      'third_party_settings' => [],
      'weight' => -2,
      'region' => 'content',
    ], EntityViewDisplay::load('node.article.default')?->getComponent('field_canvas_demo'));

    // Demo content should have been created.
    $this->assertSame([
      1 => ['Homepage', '/homepage'],
      2 => ['Empty Page', '/test-page'],
      3 => ['Page without a path', NULL],
    ], \array_map(
      fn (Page $page) => [$page->label(), $page->get('path')->alias],
      Page::loadMultiple()
    ));
    $this->assertSame('/homepage', $this->config('system.site')->get('page.front'));
  }

  /**
   * Tests config Canvas creates when a recipe installs it without an import.
   */
  public function testRequiredConfigCreatedWithoutCanvasConfigImport(): void {
    $config_storage = $this->container->get(StorageCacheInterface::class);
    $this->assertFalse($config_storage->exists('canvas.component.' . Marker::PAGE_CONTENT_COMPONENT_ID));
    $this->assertFalse($config_storage->exists('canvas.component.' . Marker::EMPTY_SLOT_COMPONENT_ID));

    $recipe = Recipe::createFromDirectory(self::FIXTURES_DIR . '/component_reason_sync');
    RecipeRunner::processRecipe($recipe);

    $this->assertInstanceOf(Component::class, Component::load(Marker::PAGE_CONTENT_COMPONENT_ID));
    $empty_slot_marker = Component::load(Marker::EMPTY_SLOT_COMPONENT_ID);
    $this->assertInstanceOf(Component::class, $empty_slot_marker);
    $this->assertFalse($empty_slot_marker->status());

    // Canvas references these by ID, and nobody may customize them.
    foreach (['canvas_html_block', 'canvas_html_inline'] as $format) {
      $this->assertInstanceOf(FilterFormat::class, FilterFormat::load($format));
      $this->assertInstanceOf(Editor::class, Editor::load($format));
    }
    foreach (['canvas_avatar', 'canvas_parametrized_width'] as $image_style) {
      $this->assertInstanceOf(ImageStyle::class, ImageStyle::load($image_style));
    }
    // Optional config is not created: a recipe must import it.
    $this->assertFalse($config_storage->exists('views.view.canvas_pages'));
    // The editable globals are not created by a recipe, but on first use.
    $this->assertNull(AssetLibrary::load(AssetLibrary::GLOBAL_ID));
    $this->assertNull(BrandKit::load(BrandKit::GLOBAL_ID));

    // A later recipe that imports the same config with `strict: true` finds it
    // identical to the active config, so it does not throw.
    // @see \Drupal\Core\Recipe\RecipePreExistingConfigException
    new ConfigConfigurator([
      'strict' => TRUE,
      'import' => [
        'canvas' => [
          'filter.format.canvas_html_block',
          'filter.format.canvas_html_inline',
          'editor.editor.canvas_html_block',
          'editor.editor.canvas_html_inline',
          'image.style.canvas_avatar',
          'image.style.canvas_parametrized_width',
        ],
      ],
    ], self::FIXTURES_DIR . '/component_reason_sync', $config_storage);
  }

  /**
   * Tests the global AssetLibrary and BrandKit are created on first API use.
   *
   * @legacy-covers \Drupal\canvas\RequiredConfig::ensureEditableGlobalsExist
   * @legacy-covers \Drupal\canvas\Routing\EditableGlobalsEnhancer
   */
  public function testEditableGlobalsCreatedOnFirstApiUse(): void {
    $recipe = Recipe::createFromDirectory(self::FIXTURES_DIR . '/component_reason_sync');
    RecipeRunner::processRecipe($recipe);
    $this->assertNull(AssetLibrary::load(AssetLibrary::GLOBAL_ID));
    $this->assertNull(BrandKit::load(BrandKit::GLOBAL_ID));

    // A user who may view but not administer the global gets a 404, and
    // nothing is created.
    $this->setUpCurrentUser(permissions: [Page::EDIT_PERMISSION]);
    try {
      $this->request(Request::create('/canvas/api/v0/config/asset_library/global'));
      $this->fail('The missing global asset library was found.');
    }
    catch (ParamNotConvertedException) {
    }
    $this->assertNull(AssetLibrary::load(AssetLibrary::GLOBAL_ID));

    // A user who may administer it gets Canvas's default copy.
    $this->setUpCurrentUser(permissions: [Page::EDIT_PERMISSION, AssetLibrary::ADMIN_PERMISSION]);
    $response = $this->request(Request::create('/canvas/api/v0/config/asset_library/global'));
    $this->assertSame(Response::HTTP_OK, $response->getStatusCode(), (string) $response->getContent());
    $this->assertSame('Global CSS', self::decodeResponse($response)['label']);
    $this->assertInstanceOf(AssetLibrary::class, AssetLibrary::load(AssetLibrary::GLOBAL_ID));
    $this->assertInstanceOf(BrandKit::class, BrandKit::load(BrandKit::GLOBAL_ID));
  }

  /**
   * Tests the post-update restores required config on existing sites.
   *
   * @legacy-covers \canvas_post_update_0034_create_missing_required_config
   */
  public function testPostUpdateCreatesMissingRequiredConfig(): void {
    $recipe = Recipe::createFromDirectory(self::FIXTURES_DIR . '/component_reason_sync');
    RecipeRunner::processRecipe($recipe);
    Editor::load('canvas_html_inline')?->delete();
    FilterFormat::load('canvas_html_inline')?->delete();
    ImageStyle::load('canvas_avatar')?->delete();
    $this->assertNull(FilterFormat::load('canvas_html_inline'));
    $this->assertNull(ImageStyle::load('canvas_avatar'));

    \Drupal::moduleHandler()->loadInclude('canvas', 'php', 'canvas.post_update');
    canvas_post_update_0034_create_missing_required_config();

    $this->assertInstanceOf(FilterFormat::class, FilterFormat::load('canvas_html_inline'));
    $this->assertInstanceOf(Editor::class, Editor::load('canvas_html_inline'));
    $this->assertInstanceOf(ImageStyle::class, ImageStyle::load('canvas_avatar'));
  }

  /**
   * Tests config shipped by a parent recipe wins over a nested Canvas install.
   */
  public function testParentRecipeConfigWinsOverNestedCanvasInstall(): void {
    $recipe = Recipe::createFromDirectory(self::FIXTURES_DIR . '/nested_canvas_config_override');
    RecipeRunner::processRecipe($recipe);

    $asset_library = AssetLibrary::load(AssetLibrary::GLOBAL_ID);
    $this->assertInstanceOf(AssetLibrary::class, $asset_library);
    $this->assertSame('.nested-recipe-override { color: purple; }', $asset_library->get('css')['original']);
    $brand_kit = BrandKit::load(BrandKit::GLOBAL_ID);
    $this->assertInstanceOf(BrandKit::class, $brand_kit);
    $this->assertSame('Brand kit shipped by the parent recipe', $brand_kit->label());

    // Creating the globals on first use of Canvas keeps the parent's copies.
    RequiredConfig::ensureEditableGlobalsExist();
    $this->assertSame('.nested-recipe-override { color: purple; }', AssetLibrary::load(AssetLibrary::GLOBAL_ID)?->get('css')['original']);
    $this->assertSame('Brand kit shipped by the parent recipe', BrandKit::load(BrandKit::GLOBAL_ID)?->label());
  }

  /**
   * Tests config created when a recipe installs Personalization without import.
   */
  public function testPersonalizationRequiredConfigCreatedWithoutImport(): void {
    $recipe = Recipe::createFromDirectory(self::FIXTURES_DIR . '/personalization_without_import');
    RecipeRunner::processRecipe($recipe);

    $this->assertInstanceOf(Segment::class, Segment::load(Segment::DEFAULT_ID));
    $this->assertInstanceOf(Component::class, Component::load('p13n.case'));
    $this->assertInstanceOf(Component::class, Component::load('p13n.switch'));

    // A later recipe that imports the same config with `strict: true` finds it
    // identical to the active config, so it does not throw.
    // @see \Drupal\Core\Recipe\RecipePreExistingConfigException
    new ConfigConfigurator([
      'strict' => TRUE,
      'import' => [
        'canvas_personalization' => [
          'canvas_personalization.segment.default',
          'canvas.component.p13n.case',
          'canvas.component.p13n.switch',
        ],
      ],
    ], self::FIXTURES_DIR . '/personalization_without_import', $this->container->get(StorageCacheInterface::class));
  }

  /**
   * Tests the recipe that grants the Content editor role Canvas permissions.
   *
   * Asserts the exact list of added permissions, so that widening or narrowing
   * it is a deliberate change to this test.
   */
  public function testContentEditorRecipe(): void {
    // Record what core's recipe grants, to assert only what Canvas adds.
    RecipeRunner::processRecipe(Recipe::createFromDirectory($this->root . '/core/recipes/content_editor_role'));
    $core_permissions = Role::load('content_editor')?->getPermissions();
    $this->assertIsArray($core_permissions);

    RecipeRunner::processRecipe(Recipe::createFromDirectory(\dirname(__DIR__, 4) . '/recipes/content_editor'));
    $role = Role::load('content_editor');
    $this->assertInstanceOf(Role::class, $role);
    $this->assertFalse($role->isAdmin());
    $added_permissions = array_values(array_diff($role->getPermissions(), $core_permissions));
    sort($added_permissions);
    $this->assertSame([
      'create canvas_page',
      'create media',
      'create url aliases',
      'edit canvas_page',
      'publish auto-saves',
      'use component styles',
      'view media',
    ], $added_permissions);

    // A user with only this role can open the Canvas UI, and create and edit
    // Canvas pages.
    $user = $this->setUpCurrentUser(['roles' => ['content_editor']]);
    $this->assertTrue($this->container->get(CanvasUiAccessCheck::class)->access($user)->isAllowed());
    $this->assertTrue($this->container->get(EntityTypeManagerInterface::class)->getAccessControlHandler(Page::ENTITY_TYPE_ID)->createAccess(NULL, $user));
    $this->assertTrue(Page::create(['title' => 'Test page'])->access('update', $user));
  }

  public function testSiteTemplateMigratesPageRegions(): void {
    $recipe = Recipe::createFromDirectory(self::FIXTURES_DIR . '/component_reason_sync');
    RecipeRunner::processRecipe($recipe);
    $theme_installer = \Drupal::service(ThemeInstallerInterface::class);
    \assert($theme_installer instanceof ThemeInstallerInterface);
    $theme_installer->install(['stark']);

    // Applying a non-site recipe does not trigger migration.
    RecipeRunner::processRecipe($recipe);
    $this->assertNull($this->config('canvas.settings')->get(PageVariant::DEFAULT_SETTING));

    $site_template = Recipe::createFromDirectory(self::FIXTURES_DIR . '/site_template_trigger');
    RecipeRunner::processRecipe($site_template);
    $this->assertSame('theme_stark', $this->config('canvas.settings')->get(PageVariant::DEFAULT_SETTING));
    $this->assertInstanceOf(PageVariant::class, PageVariant::load('theme_stark'));
  }

  public function testEntityReferencesInDefaultContentComponents(): void {
    $this->setUpCurrentUser(permissions: ['view media', 'access content']);
    $image_uri = $this->getRandomGenerator()
      ->image('public://test.png', '100x100', '200x200');
    $file = File::create(['uri' => $image_uri]);
    $file->save();

    $media = Media::create([
      'bundle' => 'image',
      'field_media_image' => $file->id(),
    ]);
    $media->save();
    $this->assertSame('1', $media->id());

    // The default content of the test_site recipe contains a component that
    // references a media item by UUID and serial ID (1). When the content is
    // imported, the UUID should "win" and be used to resolve the reference.
    $recipe = Recipe::createFromDirectory(self::FIXTURES_DIR . '/test_site');
    RecipeRunner::processRecipe($recipe);

    $node = $this->container->get(EntityRepositoryInterface::class)
      ->loadEntityByUuid('node', 'c66664af-53b9-42f4-a0ca-8ecc9edacb8c');
    $this->assertInstanceOf(FieldableEntityInterface::class, $node);
    $canvas_field = $node->get('field_canvas_demo');
    \assert($canvas_field instanceof ComponentTreeItemList);
    $inputs = $canvas_field
      ->getComponentTreeItemByUuid('348bfa10-af72-49cd-900b-084d617c87df')
      ?->getInputs();
    $this->assertIsArray($inputs);
    // We should only store the target_uuid as the input is collapsed.
    $media_uuid = '346210de-12d8-4d02-9db4-455f1bdd99f7';
    self::assertEquals(['image' => ['target_uuid' => $media_uuid]], $inputs);
    $output = $canvas_field->toRenderable($node);
    $crawler = $this->crawlerForRenderArray($output);
    $media = \Drupal::service(EntityRepositoryInterface::class)->loadEntityByUuid('media', $media_uuid);
    self::assertInstanceOf(MediaInterface::class, $media);
    $file = $media->get('field_media_image')->entity;
    \assert($file instanceof FileInterface);
    $file_url = \Drupal::service(FileUrlGeneratorInterface::class)->generate($file->getFileUri() ?? '')->toString();
    // But the rendered output should contain the actual image referenced by the
    // target_uuid.
    self::assertStringContainsString(\urldecode($file_url), $crawler->filter('img')->attr('src') ?? '');
    $this->assertGreaterThan(1, $media->id());
  }

}
