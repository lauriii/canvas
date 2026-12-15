<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Functional;

use Drupal\block\Entity\Block;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\PageRegion;
use Drupal\canvas\Entity\PageVariant;
use Drupal\canvas\PageVariantMigration;
use Drupal\canvas\Plugin\Canvas\ComponentSource\Marker;
use Drupal\Component\Uuid\Uuid;
use Drupal\Core\Extension\ThemeInstallerInterface;
use Drupal\Core\Url;
use Drupal\Tests\BrowserTestBase;
use Drupal\Tests\canvas\Traits\GenerateComponentConfigTrait;
use Drupal\Tests\system\Functional\Cache\AssertPageCacheContextsAndTagsTrait;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;

/**
 * Tests Canvas Page Variant Enable.
 *
 * @legacy-covers \Drupal\canvas\Hook\PageRegionHooks::formSystemThemeSettingsAlter
 * @legacy-covers \Drupal\canvas\Hook\PageRegionHooks::formSystemThemeSettingsSubmit
 * @legacy-covers \Drupal\canvas\Controller\CanvasBlockListController
 * @legacy-covers \Drupal\canvas\Entity\PageRegion::createFromBlockLayout
 */
#[RunTestsInSeparateProcesses]
#[Group('canvas')]
class CanvasPageVariantEnableTest extends BrowserTestBase {

  use GenerateComponentConfigTrait;
  use AssertPageCacheContextsAndTagsTrait;

  /**
   * {@inheritdoc}
   */
  protected static $modules = ['block', 'canvas', 'node'];

  /**
   * {@inheritdoc}
   */
  protected $defaultTheme = 'olivero';

  public function test(): void {
    $assert = $this->assertSession();

    $this->drupalLogin($this->rootUser);
    $this->generateComponentConfig();

    $front = Url::fromRoute('<front>');
    $this->drupalGet($front);
    $this->assertSession()->statusCodeEquals(200);
    $content_cache_tags = [
      // The page variant resolver checks the site default selection even
      // before any variant exists.
      // @see \Drupal\canvas\PageVariantResolver
      'config:canvas.settings',
      // @see \Drupal\canvas\Hook\ComponentSourceHooks::pageAttachments()
      'config:canvas.asset_library.global',
      'config:canvas.brand_kit.global',
      'config:system.menu.account',
      'config:system.menu.main',
      'config:system.site',
      // The page variant selector checks the configured admin theme.
      // @see \Drupal\canvas\EventSubscriber\PageVariantSelectorSubscriber
      'config:system.theme',
      'local_task',
      'rendered',
      'user:1',
      'user_view',
      'config:content_template_list',
    ];
    $this->assertCacheTags([
      ...$content_cache_tags,
      // Cache tags bubbled by Drupal core's default "block" page variant.
      // @see \Drupal\block\Plugin\DisplayVariant\BlockPageVariant
      // Only the `config:block_list` list cache tag for blocks: no per-block
      // `config:block.block.*` tags, nor `block_view`.
      // @see https://www.drupal.org/project/drupal/issues/3341042
      // @see \Drupal\block\Entity\Block::getCacheTagsToInvalidate()
      'config:block_list',
    ]);

    // Disable the breadcrumbs block to check its absence from the regions
    // created when enabling Canvas.
    $block = Block::load('olivero_breadcrumbs');
    self::assertNotNull($block);
    $block->disable()->save();

    // No Canvas settings on the global settings page.
    $this->drupalGet('/admin/appearance/settings');
    $this->assertSession()->pageTextNotContains('Drupal Canvas');
    $this->assertSession()->fieldNotExists('use_canvas');

    // Canvas checkbox on the Olivero theme page.
    $this->drupalGet('/admin/appearance/settings/olivero');
    $this->assertSession()->pageTextContains('Drupal Canvas');
    $this->assertSession()->fieldExists('use_canvas');

    // We start with no templates.
    $this->assertEmpty(PageRegion::loadMultiple());

    // No template is created if we do not enable Canvas; no warning messages on
    // block listing.
    $this->submitForm(['use_canvas' => FALSE], 'Save configuration');
    // @phpstan-ignore-next-line method.alreadyNarrowedType
    $this->assertEmpty(PageRegion::loadMultiple());
    $this->drupalGet('/admin/structure/block');
    $assert->elementsCount('css', '[aria-label="Warning message"]', 0);

    // Regions are created when we enable Canvas; warning message appears on block
    // listing.
    $this->drupalGet('/admin/appearance/settings/olivero');
    $this->submitForm(['use_canvas' => TRUE], 'Save configuration');
    $regions = PageRegion::loadMultiple();
    $this->assertCount(12, $regions);
    $this->drupalGet('/admin/structure/block');
    $assert->elementsCount('css', '[aria-label="Warning message"]', 1);
    $assert->elementTextContains('css', '[aria-label="Warning message"] .messages__content', 'configured to use Drupal Canvas for managing the block layout');

    // Check the regions are created correctly.
    $expected_page_region_ids = [
      'olivero.breadcrumb',
      'olivero.content_above',
      'olivero.content_below',
      'olivero.footer_bottom',
      'olivero.footer_top',
      'olivero.header',
      'olivero.hero',
      'olivero.highlighted',
      'olivero.primary_menu',
      'olivero.secondary_menu',
      'olivero.sidebar',
      'olivero.social',
    ];
    $regions_with_component_tree = [];
    foreach ($regions as $region) {
      $regions_with_component_tree[$region->id()] = $region->getComponentTree()->getValue();
    }
    $this->assertSame($expected_page_region_ids, \array_keys($regions_with_component_tree));

    foreach ($regions_with_component_tree as $tree) {
      foreach ($tree as $component) {
        $this->assertTrue(Uuid::isValid($component['uuid']));
        $this->assertStringStartsWith('block.', $component['component_id']);
      }
    }
    // Enabling converted the block layout into the theme's page variant and
    // selected it as the site default, so Canvas now renders the page.
    $variant = PageVariant::load('theme_olivero');
    self::assertInstanceOf(PageVariant::class, $variant);
    self::assertSame('theme_olivero', \Drupal::config('canvas.settings')->get(PageVariant::DEFAULT_SETTING));

    $front = Url::fromRoute('<front>');
    $this->drupalGet($front);
    $this->assertSession()->statusCodeEquals(200);
    $this->assertSession()->elementsCount('css', '#primary-tabs-title', 1);
    $this->assertCacheTags([
      ...$content_cache_tags,
      // Cache tags bubbled by Canvas' page variant.
      // @see \Drupal\canvas\Plugin\DisplayVariant\CanvasPageVariant
      'config:canvas.component.block.local_actions_block',
      'config:canvas.component.block.local_tasks_block',
      'config:canvas.component.block.page_title_block',
      'config:canvas.component.block.system_branding_block',
      'config:canvas.component.block.system_menu_block.account',
      'config:canvas.component.block.system_menu_block.main',
      'config:canvas.component.block.system_messages_block',
      'config:canvas.component.block.system_powered_by_block',
      'config:canvas.component.marker.page_content',
      'config:canvas.component.theme_page_template.olivero',
      'config:canvas.page_variant.theme_olivero',
    ]);

    // The template is disabled again when we disable Canvas: the site default
    // selection is cleared (the variant is kept for re-enabling) and core
    // block layout renders the page again.
    $this->drupalGet('/admin/appearance/settings/olivero');
    $this->submitForm(['use_canvas' => FALSE], 'Save configuration');
    $regions = PageRegion::loadMultiple();
    $this->assertCount(12, $regions);
    foreach ($regions as $region) {
      $this->assertFalse($region->status());
    }
    self::assertNull(\Drupal::config('canvas.settings')->get(PageVariant::DEFAULT_SETTING));
    self::assertInstanceOf(PageVariant::class, PageVariant::load('theme_olivero'));

    $this->drupalGet($front);
    $this->assertSession()->statusCodeEquals(200);
    $this->assertSession()->responseContains('block-olivero-site-branding');

    // Re-enabling Canvas must not install a disabled variant as the site
    // default (that would bypass SiteDefaultPageVariantEnabled and then fail
    // every validated save of the variant): the reused variant is re-enabled
    // before being selected. Rebuild the container first: the variant's tree
    // holds a theme page template component, whose source plugin was
    // installed through the UI (so only the child site knows it yet), and
    // saving the variant below instantiates that plugin.
    $this->rebuildContainer();
    $storage = \Drupal::entityTypeManager()->getStorage(PageVariant::ENTITY_TYPE_ID);
    $variant = $storage->loadUnchanged('theme_olivero');
    self::assertInstanceOf(PageVariant::class, $variant);
    $variant->disable()->save();
    $this->drupalGet('/admin/appearance/settings/olivero');
    $this->submitForm(['use_canvas' => TRUE], 'Save configuration');
    // Bypass the test runner's static entity cache: the re-enable happened in
    // the child site.
    $reenabled = $storage->loadUnchanged('theme_olivero');
    self::assertInstanceOf(PageVariant::class, $reenabled);
    self::assertTrue($reenabled->status());
    self::assertSame('theme_olivero', \Drupal::config('canvas.settings')->get(PageVariant::DEFAULT_SETTING));
  }

  /**
   * Tests theme settings saves when a site default page variant is selected.
   *
   * A site template (for example Haven) can ship and select a page variant
   * without any legacy page regions.
   */
  public function testThemeSettingsWithSiteDefaultPageVariant(): void {
    $this->drupalLogin($this->rootUser);
    $this->generateComponentConfig();
    \Drupal::service(ThemeInstallerInterface::class)->install(['stark']);
    // Render administration pages with the non-default theme: with Olivero
    // active, its settings form alter breaks other themes' settings forms.
    $this->config('system.theme')->set('admin', 'stark')->save();
    $default_variant = fn (): mixed => \Drupal::config('canvas.settings')->get(PageVariant::DEFAULT_SETTING);

    foreach ([
      // A variant generated for the default theme: the identifier the disable
      // handler used to match.
      'theme_olivero' => fn () => PageVariantMigration::createFromPageRegions('olivero', []),
      // A variant with an identifier that is not derived from a theme.
      'site_template' => fn () => PageVariant::create([
        'id' => 'site_template',
        'label' => 'Site template',
        'component_tree' => [
          [
            'uuid' => '1d2cdd7c-4dcf-4bd4-9c2b-1b7b2d93c2a1',
            'component_id' => Marker::PAGE_CONTENT_COMPONENT_ID,
            'component_version' => Component::load(Marker::PAGE_CONTENT_COMPONENT_ID)?->getActiveVersion(),
            'inputs' => [],
          ],
        ],
      ]),
    ] as $variant_id => $create_variant) {
      $variant = $create_variant();
      self::assertInstanceOf(PageVariant::class, $variant);
      $variant->save();
      $variant_ids = \array_keys(PageVariant::loadMultiple());
      $this->config('canvas.settings')->set(PageVariant::DEFAULT_SETTING, $variant_id)->save();

      // Saving the default theme's settings without toggling the checkbox
      // keeps the site default and creates no legacy regions or variants.
      $this->drupalGet('/admin/appearance/settings/olivero');
      $this->assertSession()->checkboxChecked('use_canvas');
      $this->submitForm(['mobile_menu_all_widths' => TRUE], 'Save configuration');
      self::assertTrue((bool) \Drupal::config('olivero.settings')->get('mobile_menu_all_widths'));
      self::assertSame($variant_id, $default_variant());
      self::assertEmpty(PageRegion::loadMultiple());
      self::assertSame($variant_ids, \array_keys(PageVariant::loadMultiple()));
      self::assertNull(\Drupal::config('olivero.settings')->get('use_canvas'));
      $this->assertSession()->checkboxChecked('use_canvas');

      // The site default does not enable Canvas for a non-default theme, and
      // saving that theme's settings leaves the site default untouched.
      $this->drupalGet('/admin/appearance/settings/stark');
      $this->assertSession()->checkboxNotChecked('use_canvas');
      $this->submitForm([], 'Save configuration');
      self::assertSame($variant_id, $default_variant());
      self::assertEmpty(PageRegion::loadMultiple());

      // Explicitly disabling Canvas for the default theme clears the site
      // default, whatever its identifier, without creating legacy regions.
      $this->drupalGet('/admin/appearance/settings/olivero');
      $this->submitForm(['use_canvas' => FALSE], 'Save configuration');
      self::assertNull($default_variant());
      self::assertEmpty(PageRegion::loadMultiple());
      self::assertInstanceOf(PageVariant::class, \Drupal::entityTypeManager()->getStorage(PageVariant::ENTITY_TYPE_ID)->loadUnchanged($variant_id));
      $this->assertSession()->checkboxNotChecked('use_canvas');
      $this->drupalGet(Url::fromRoute('<front>'));
      $this->assertSession()->responseContains('block-olivero-site-branding');
    }
  }

}
