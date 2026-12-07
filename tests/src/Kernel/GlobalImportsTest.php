<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel;

use Drupal\canvas\GlobalImports;
use Drupal\Core\Extension\ExtensionPathResolver;
use Drupal\Tests\canvas\Kernel\Traits\ViteAssetManifestTrait;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use PHPUnit\Framework\Attributes\TestWith;

/**
 * Tests GlobalImports.
 */
#[CoversClass(GlobalImports::class)]
#[Group('canvas')]
#[RunTestsInSeparateProcesses]
final class GlobalImportsTest extends CanvasKernelTestBase {

  use ViteAssetManifestTrait;

  #[TestWith(['/'])]
  #[TestWith(['/subdirectory/'])]
  public function testGetImportMapReturnsBaseImports(string $base_path): void {
    $this->setViteAssetManifests($this->container);
    $globalImports = $this->container->get(GlobalImports::class);
    $original_base_path = $GLOBALS['base_path'];
    $GLOBALS['base_path'] = $base_path;
    try {
      $map = $globalImports->getImportMap();
      $preloads = $globalImports->getPreloadUrls();
    }
    finally {
      $GLOBALS['base_path'] = $original_base_path;
    }

    $module_url = $base_path . $this->container->get(ExtensionPathResolver::class)->getPath('module', 'canvas');
    self::assertSame(self::expectedViteImportMap($module_url), $map);
    $prefix = $module_url . '/packages/astro-hydration/dist/';
    self::assertSame([
      $prefix . 'preload-helper-12345678.js',
      $prefix . 'client-12345678.js',
    ], $preloads);
  }

  public function testHookCanAlterGlobalImports(): void {
    $this->enableModules(['canvas_test_importmap_alter']);
    $this->setViteAssetManifests($this->container);
    $globalImports = $this->container->get(GlobalImports::class);
    $map = $globalImports->getImportMap();

    // The hook added a new global import.
    self::assertArrayHasKey('test-added-package', $map['imports']);
    self::assertSame('/modules/test/js/test-added-package.js', $map['imports']['test-added-package']);

    // Preserve the hook's own version, other query parameters, and fragment.
    self::assertSame('/modules/test/js/custom-clsx.js?v=2.0.0&variant=testing#module', $map['imports']['clsx']);
  }

  public function testHookCanAddScopedImports(): void {
    $this->enableModules(['canvas_test_importmap_alter']);
    $this->setViteAssetManifests($this->container);
    $globalImports = $this->container->get(GlobalImports::class);
    $map = $globalImports->getImportMap();

    // The hook added scoped imports.
    self::assertArrayHasKey('scopes', $map);
    self::assertArrayHasKey('/modules/test/js/', $map['scopes']);
    self::assertSame('/modules/test/js/custom-preact.js', $map['scopes']['/modules/test/js/']['preact']);
  }

}
