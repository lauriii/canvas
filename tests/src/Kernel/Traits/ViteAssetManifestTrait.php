<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\Traits;

use Drupal\canvas\Asset\ViteAssetManifest;
use Drupal\canvas\GlobalImports;
use Drupal\canvas\Hook\LibraryHooks;
use Drupal\Component\DependencyInjection\ContainerInterface;
use Drupal\Core\Asset\LibraryDiscoveryInterface;
use Drupal\Core\Asset\LibraryDiscoveryParser;
use Drupal\Core\Cache\CacheCollectorInterface;
use Drupal\Core\Config\ConfigFactoryInterface;
use Drupal\Core\Extension\ExtensionPathResolver;
use Drupal\Core\Extension\ModuleExtensionList;
use Drupal\Core\Extension\ModuleHandlerInterface;
use Drupal\Core\Extension\ThemeHandlerInterface;
use Drupal\Core\File\FileUrlGeneratorInterface;
use Drupal\Core\Theme\ThemeInitializationInterface;
use Drupal\Core\Theme\ThemeManagerInterface;
use org\bovigo\vfs\vfsStream;
use org\bovigo\vfs\vfsStreamDirectory;

/**
 * Uses fixture manifests to keep render expectations independent of build hashes.
 */
trait ViteAssetManifestTrait {

  private const string VITE_FIXTURE_PATH = __DIR__ . '/../../../fixtures/vite';

  /**
   * Gets the fixture's built-in import map with URLs for this installation.
   *
   * @return array{imports: array<string, string>, scopes: array{}}
   */
  protected static function expectedViteImportMap(string $module_url): array {
    $contents = \file_get_contents(self::VITE_FIXTURE_PATH . '/packages/astro-hydration/dist/import-map.json');
    \assert($contents !== FALSE);
    /** @var array{imports: array<string, string>} $map */
    $map = \json_decode($contents, TRUE, flags: JSON_THROW_ON_ERROR);
    return [
      'imports' => \array_map(static fn(string $url): string => $module_url . '/packages/astro-hydration/dist/' . \substr($url, 2), $map['imports']),
      'scopes' => [],
    ];
  }

  /**
   * Sets up a virtual Drupal root with the requested frontend builds.
   */
  protected function setViteAssetManifests(ContainerInterface $container, bool $include_ui = TRUE, bool $include_astro = TRUE): void {
    $path_resolver = $container->get(ExtensionPathResolver::class);
    $module_path = $path_resolver->getPath('module', 'canvas');
    // Some component tests override Drupal's VFS setup to use real files.
    $root = \str_starts_with($this->siteDirectory, vfsStream::SCHEME . '://')
      ? $this->vfsRoot
      : vfsStream::setup('root');
    $fixture_root = vfsStream::newDirectory('vite-fixtures')->at($root);
    vfsStream::newDirectory($module_path)->at($fixture_root);
    $fixture_module = $fixture_root->getChild($module_path);
    \assert($fixture_module instanceof vfsStreamDirectory);
    vfsStream::copyFromFileSystem(self::VITE_FIXTURE_PATH, $fixture_module);
    if (!$include_ui) {
      $fixture_module->removeChild('ui');
    }
    if (!$include_astro) {
      $fixture_module->removeChild('packages');
    }

    $ui_manifest = new ViteAssetManifest($fixture_root->url(), $path_resolver, 'ui');
    $astro_hydration_manifest = new ViteAssetManifest($fixture_root->url(), $path_resolver, 'packages/astro-hydration');
    $container->set('canvas.vite_asset_manifest.ui', $ui_manifest);
    $container->set('canvas.vite_asset_manifest.astro-hydration', $astro_hydration_manifest);
    $container->set(GlobalImports::class, new GlobalImports(
      $astro_hydration_manifest,
      $container->get(ModuleHandlerInterface::class),
      $container->get(ThemeManagerInterface::class),
      $container->get(FileUrlGeneratorInterface::class),
    ));
    // Resolve library manifests under the same virtual Drupal root.
    $container->set(LibraryHooks::class, new LibraryHooks(
      $container->get(ModuleHandlerInterface::class),
      $container->get(LibraryDiscoveryParser::class),
      $container->get(ThemeManagerInterface::class),
      $container->get(ThemeInitializationInterface::class),
      $container->get(ConfigFactoryInterface::class),
      $container->get(ThemeHandlerInterface::class),
      $container->get(ModuleExtensionList::class),
      $fixture_root->url(),
      $path_resolver,
      $container->get('logger.channel.canvas'),
    ));
    $container->get(ModuleHandlerInterface::class)->resetImplementations();
    $library_discovery = $container->get(LibraryDiscoveryInterface::class);
    \assert($library_discovery instanceof CacheCollectorInterface);
    $library_discovery->clear();
  }

}
