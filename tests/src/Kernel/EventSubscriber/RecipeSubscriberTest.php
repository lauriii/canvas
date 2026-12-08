<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\EventSubscriber;

use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\Folder;
use Drupal\canvas\Entity\Page;
use Drupal\canvas\Entity\PageVariant;
use Drupal\canvas\Plugin\Canvas\ComponentSource\Marker;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList;
use Drupal\Core\Config\StorageCacheInterface;
use Drupal\Core\Entity\Entity\EntityViewDisplay;
use Drupal\Core\Entity\EntityRepositoryInterface;
use Drupal\Core\Entity\FieldableEntityInterface;
use Drupal\Core\Extension\ThemeInstallerInterface;
use Drupal\Core\File\FileUrlGeneratorInterface;
use Drupal\Core\Recipe\Recipe;
use Drupal\Core\Recipe\RecipeRunner;
use Drupal\field\Entity\FieldConfig;
use Drupal\file\Entity\File;
use Drupal\file\FileInterface;
use Drupal\FunctionalTests\Core\Recipe\RecipeTestTrait;
use Drupal\KernelTests\KernelTestBase;
use Drupal\media\Entity\Media;
use Drupal\media\MediaInterface;
use Drupal\Tests\canvas\Kernel\Traits\VfsPublicStreamUrlTrait;
use Drupal\Tests\canvas\Traits\ContribStrictConfigSchemaTestTrait;
use Drupal\Tests\canvas\Traits\CrawlerTrait;
use Drupal\Tests\user\Traits\UserCreationTrait;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;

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

  public function testMarkersCreatedWithoutCanvasConfigImport(): void {
    $config_storage = $this->container->get(StorageCacheInterface::class);
    $this->assertFalse($config_storage->exists('canvas.component.' . Marker::PAGE_CONTENT_COMPONENT_ID));
    $this->assertFalse($config_storage->exists('canvas.component.' . Marker::EMPTY_SLOT_COMPONENT_ID));

    $recipe = Recipe::createFromDirectory(self::FIXTURES_DIR . '/component_reason_sync');
    RecipeRunner::processRecipe($recipe);

    $this->assertInstanceOf(Component::class, Component::load(Marker::PAGE_CONTENT_COMPONENT_ID));
    $empty_slot_marker = Component::load(Marker::EMPTY_SLOT_COMPONENT_ID);
    $this->assertInstanceOf(Component::class, $empty_slot_marker);
    $this->assertFalse($empty_slot_marker->status());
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
