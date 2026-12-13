<?php

declare(strict_types=1);

namespace Drupal\canvas\Hook;

use Drupal\canvas\Block\BlockManagerDecorator;
use Drupal\canvas\CodeComponentDataProvider;
use Drupal\canvas\ComponentSource\ComponentSourceManager;
use Drupal\canvas\Entity\AssetLibrary;
use Drupal\canvas\Entity\BrandKit;
use Drupal\Component\Utility\NestedArray;
use Drupal\Core\Asset\AttachedAssetsInterface;
use Drupal\Core\Asset\LibraryDependencyResolverInterface;
use Drupal\Core\Cache\CacheableMetadata;
use Drupal\Core\Config\ConfigFactoryInterface;
use Drupal\Core\DrupalKernelInterface;
use Drupal\Core\Extension\ThemeInstallerInterface;
use Drupal\Core\Hook\Attribute\Hook;
use Drupal\Core\Routing\RouteMatchInterface;
use Drupal\Core\Theme\ThemeManagerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\RequestStack;
use Symfony\Component\Routing\Route;

/**
 * @file
 * Hook implementations that make Component Sources work.
 *
 * @see https://www.drupal.org/project/issues/canvas?component=Component+sources
 * @see docs/components.md
 */
readonly final class ComponentSourceHooks {

  public function __construct(
    private ComponentSourceManager $componentSourceManager,
    private RouteMatchInterface $routeMatch,
    private CodeComponentDataProvider $codeComponentDataProvider,
    private LibraryDependencyResolverInterface $libraryDependencyResolver,
    private ThemeManagerInterface $themeManager,
    private ConfigFactoryInterface $configFactory,
    private RequestStack $requestStack,
    private ThemeInstallerInterface $themeInstaller,
    #[Autowire(service: 'kernel')]
    private DrupalKernelInterface $kernel,
  ) {}

  const ASSET_LIBRARY_METHOD_MAPPING = [
    'canvas/canvasData.v0.baseUrl' => 'getCanvasDataBaseUrlV0',
    'canvas/canvasData.v0.langcode' => 'getCanvasDataLangcodeV0',
    'canvas/canvasData.v0.branding' => 'getCanvasDataBrandingV0',
    'canvas/canvasData.v0.breadcrumbs' => 'getCanvasDataBreadcrumbsV0',
    'canvas/canvasData.v0.jsonapiSettings' => 'getCanvasDataJsonApiSettingsV0',
    'canvas/canvasData.v0.mainEntity' => 'getCanvasDataMainEntityV0',
    'canvas/canvasData.v0.pageTitle' => 'getCanvasDataPageTitleV0',
    'canvas/canvasData.v0.themeAssets' => 'getCanvasDataThemeAssetsV0',
  ];

  /**
   * Implements hook_rebuild().
   */
  #[Hook('rebuild')]
  public function rebuild(): void {
    $this->componentSourceManager->generateComponents();
  }

  /**
   * Implements hook_module_preinstall().
   *
   * Tells the block manager decorator to skip component generation until the
   * install is done.
   *
   * @see \Drupal\canvas\Block\BlockManagerDecorator::$moduleInstallOrUninstallInProgress
   */
  #[Hook('module_preinstall')]
  public function modulePreinstall(string $module, bool $is_syncing): void {
    $block_manager = $this->kernel->getContainer()->get('plugin.manager.block');
    \assert($block_manager instanceof BlockManagerDecorator);
    $block_manager->moduleInstallOrUninstallInProgress = TRUE;
  }

  /**
   * Implements hook_module_preuninstall().
   *
   * Core drops the module's database tables during an uninstall, and other
   * modules (for example Layout Builder) clear the block plugin cache right
   * afterward. Tells the block manager decorator to skip component generation
   * so it does not query tables that no longer exist.
   *
   * @see \Drupal\canvas\Block\BlockManagerDecorator::$moduleInstallOrUninstallInProgress
   * @see https://www.drupal.org/project/canvas/issues/3592377
   */
  #[Hook('module_preuninstall')]
  public function modulePreuninstall(string $module, bool $is_syncing): void {
    $block_manager = $this->kernel->getContainer()->get('plugin.manager.block');
    \assert($block_manager instanceof BlockManagerDecorator);
    $block_manager->moduleInstallOrUninstallInProgress = TRUE;
  }

  /**
   * Implements hook_modules_uninstalled().
   *
   * Core rebuilds the container while uninstalling, which already resets the
   * flag and regenerates components without the uninstalled module. Reset it
   * explicitly in case a container was reused.
   */
  #[Hook('modules_uninstalled')]
  public function modulesUninstalled(array $modules, bool $is_syncing): void {
    $block_manager = $this->kernel->getContainer()->get('plugin.manager.block');
    \assert($block_manager instanceof BlockManagerDecorator);
    $block_manager->moduleInstallOrUninstallInProgress = FALSE;
  }

  /**
   * Implements hook_modules_installed().
   */
  #[Hook('modules_installed')]
  public function modulesInstalled(array $modules, bool $is_syncing): void {
    // The install is done, so the block manager decorator may generate
    // components again.
    $block_manager = $this->kernel->getContainer()->get('plugin.manager.block');
    \assert($block_manager instanceof BlockManagerDecorator);
    $block_manager->moduleInstallOrUninstallInProgress = FALSE;

    // Canvas needs canvas_stark in order to work, so *always* install it
    // regardless of whether config is syncing. The theme installer is smart
    // enough to return early if canvas_stark is already installed.
    // @see \Drupal\canvas\Theme\CanvasThemeNegotiator
    // @see \Drupal\Core\Theme\ThemeNegotiator::determineActiveTheme()
    if (\in_array('canvas', $modules, TRUE)) {
      $this->themeInstaller->install(['canvas_stark']);
    }
    if ($is_syncing) {
      return;
    }
    // Generate via the container's *current* ComponentSourceManager rather
    // than the injected one. Since Drupal 11.3, installing canvas_stark above
    // reboots the kernel and rebuilds the service container: ThemeInstaller
    // now resets the container in install/uninstall (via
    // DrupalKernel::updateThemes()). That leaves $this — and its injected
    // $this->componentSourceManager — pointing at now-orphaned pre-rebuild
    // services. Resolving the manager (and through it the
    // PersistentPropShapeRepository) from the live container makes the prop
    // shapes get written to the cache that outlives the install (the other one
    // will never have its ::destruct() called).
    // @see \Drupal\canvas\PropShape\PersistentPropShapeRepository
    $component_source_manager = $this->kernel->getContainer()->get(ComponentSourceManager::class);
    \assert($component_source_manager instanceof ComponentSourceManager);
    $component_source_manager->generateComponents();
  }

  /**
   * Implements hook_config_schema_info_alter().
   */
  #[Hook('config_schema_info_alter')]
  public static function configSchemaInfoAlter(array &$definitions): void {
    // @todo Remove this when https://www.drupal.org/project/drupal/issues/3534717 lands.
    $definitions['field.value.boolean']['mapping']['value']['type'] = 'boolean';
  }

  /**
   * Implements hook_page_attachments().
   *
   * For code components.
   *
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent
   */
  #[Hook('page_attachments')]
  public function pageAttachments(array &$page): void {
    // Early return when on a page that does not use the default theme.
    // TRICKY: no cacheability metadata needed for `system.theme` because it has
    // special handling.
    // @see \Drupal\system\SystemConfigSubscriber::onConfigSave()
    $page['#cache']['contexts'][] = 'theme';
    $default_theme = $this->configFactory->get('system.theme')->get('default');
    if ($this->themeManager->getActiveTheme($this->routeMatch)->getName() !== $default_theme) {
      return;
    }

    $route = $this->routeMatch->getRouteObject();
    \assert($route instanceof Route);
    $is_preview = $route->getOption('_canvas_use_template_draft') === TRUE;
    // TRICKY: the `route` cache context varies also by route parameters, that
    // is unnecessary here, because this only varies by route definition.
    $page['#cache']['contexts'][] = 'route.name';
    // The generated asset files have a content-dependent hash in their name,
    // so responses must be invalidated when these config entities change, to
    // make them refer to the newly generated files.
    // @see \Drupal\canvas\Entity\AssetLibrary::postSave()
    $cacheability = CacheableMetadata::createFromRenderArray($page);
    $asset_library = AssetLibrary::load(AssetLibrary::GLOBAL_ID);
    // The `global` asset library and brand kit may not exist yet: a recipe may
    // install Canvas without importing them, and Canvas creates them only on
    // first use. Creating them invalidates the list cache tag.
    // @see \Drupal\canvas\RequiredConfig::ensureEditableGlobalsExist()
    if ($asset_library) {
      $page['#attached']['library'][] = $asset_library->getAssetLibrary($is_preview);
      $cacheability->addCacheableDependency($asset_library);
    }
    else {
      $cacheability->addCacheTags(['config:' . AssetLibrary::ENTITY_TYPE_ID . '_list']);
    }
    $brand_kit = BrandKit::load(BrandKit::GLOBAL_ID);
    if ($brand_kit) {
      $page['#attached']['library'][] = $brand_kit->getAssetLibrary($is_preview);
      $cacheability->addCacheableDependency($brand_kit);
    }
    else {
      $cacheability->addCacheTags(['config:' . BrandKit::ENTITY_TYPE_ID . '_list']);
    }
    $cacheability->applyTo($page);
  }

  /**
   * Implements hook_js_settings_alter().
   */
  #[Hook('js_settings_alter')]
  public function jsSettingsAlter(array &$settings, AttachedAssetsInterface $assets): void {
    $path = [CodeComponentDataProvider::CANVAS_DATA_KEY, CodeComponentDataProvider::V0];
    $canvasData = $settings[CodeComponentDataProvider::CANVAS_DATA_KEY] ?? [];

    // This is an oversight in core infra; this should not be necessary.
    $all_attached_asset_libraries = $this->libraryDependencyResolver->getLibrariesWithDependencies($assets->getLibraries());

    $request = $this->requestStack->getCurrentRequest();
    \assert($request instanceof Request);

    $all = \in_array('canvas/canvasData.v0', $all_attached_asset_libraries, TRUE);
    if ($all || \in_array('canvas/canvasData.v0.baseUrl', $all_attached_asset_libraries, TRUE)) {
      // Allow overrides: only set if still NULL.
      if (NestedArray::getValue($settings, [...$path, 'baseUrl']) === NULL) {
        $canvasData = array_replace_recursive($canvasData, $this->memoize($request, 'canvas/canvasData.v0.baseUrl'));
      }
    }
    if ($all || \in_array('canvas/canvasData.v0.langcode', $all_attached_asset_libraries, TRUE)) {
      // Allow overrides: only set if still NULL.
      if (NestedArray::getValue($settings, [...$path, 'langcode']) === NULL) {
        $canvasData = array_replace_recursive($canvasData, $this->memoize($request, 'canvas/canvasData.v0.langcode'));
      }
    }
    if ($all || \in_array('canvas/canvasData.v0.branding', $all_attached_asset_libraries, TRUE)) {
      // Allow overrides: only set if still NULL.
      if (NestedArray::getValue($settings, [...$path, 'branding', 'homeUrl']) === NULL) {
        $canvasData = array_replace_recursive($canvasData, $this->memoize($request, 'canvas/canvasData.v0.branding'));
      }
    }
    if ($all || \in_array('canvas/canvasData.v0.breadcrumbs', $all_attached_asset_libraries, TRUE)) {
      // Allow overrides: only set if still NULL.
      if (NestedArray::getValue($settings, [...$path, 'breadcrumbs']) === NULL) {
        $canvasData = array_replace_recursive($canvasData, $this->memoize($request, 'canvas/canvasData.v0.breadcrumbs'));
      }
    }
    if ($all || \in_array('canvas/canvasData.v0.pageTitle', $all_attached_asset_libraries, TRUE)) {
      // Allow overrides: only set if still NULL.
      if (NestedArray::getValue($settings, [...$path, 'pageTitle']) === NULL) {
        $canvasData = array_replace_recursive($canvasData, $this->memoize($request, 'canvas/canvasData.v0.pageTitle'));
      }
    }
    if ($all || \in_array('canvas/canvasData.v0.mainEntity', $all_attached_asset_libraries, TRUE)) {
      // Allow overrides: only set if still NULL.
      if (NestedArray::getValue($settings, [...$path, 'mainEntity']) === NULL) {
        $canvasData = array_replace_recursive($canvasData, $this->memoize($request, 'canvas/canvasData.v0.mainEntity'));
      }
    }
    if ($all || \in_array('canvas/canvasData.v0.jsonapiSettings', $all_attached_asset_libraries, TRUE)) {
      // Allow overrides: only set if still NULL.
      if (NestedArray::getValue($settings, [...$path, 'jsonapiSettings']) === NULL) {
        $canvasData = array_replace_recursive($canvasData, $this->memoize($request, 'canvas/canvasData.v0.jsonapiSettings'));
      }
    }
    if ($all || \in_array('canvas/canvasData.v0.themeAssets', $all_attached_asset_libraries, TRUE)) {
      // Allow overrides: only set if still NULL.
      if (NestedArray::getValue($settings, [...$path, 'themeAssets', 'logo', 'url']) === NULL) {
        $canvasData = array_replace_recursive($canvasData, $this->memoize($request, 'canvas/canvasData.v0.themeAssets'));
      }
    }
    if (!empty($canvasData)) {
      ksort($canvasData[CodeComponentDataProvider::V0]);
      $settings[CodeComponentDataProvider::CANVAS_DATA_KEY] = $canvasData;
    }
  }

  /**
   * Avoids repeated calls to CodeComponentDataProvider for the same request.
   *
   * @see \Drupal\canvas\CodeComponentDataProvider
   */
  private function memoize(Request $request, string $asset_library): array {
    \assert(str_starts_with($asset_library, 'canvas/canvasData.v0.'));

    static $cached;
    if (!isset($cached)) {
      $cached = [];
    }
    if (!isset($cached[$asset_library])) {
      $cached[$asset_library] = new \SplObjectStorage();
    }
    if (!isset($cached[$asset_library][$request])) {
      $method = self::ASSET_LIBRARY_METHOD_MAPPING[$asset_library];
      \assert(method_exists($this->codeComponentDataProvider, $method));
      $cached[$asset_library][$request] = $this->codeComponentDataProvider->$method();
    }

    return $cached[$asset_library][$request];
  }

}
