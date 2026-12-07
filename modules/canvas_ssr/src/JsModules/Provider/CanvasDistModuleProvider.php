<?php

declare(strict_types=1);

namespace Drupal\canvas_ssr\JsModules\Provider;

use Drupal\canvas\Asset\ViteAssetManifest;
use Drupal\canvas_ssr\JsModules\ProvidedModule;
use Drupal\canvas_ssr\JsModules\ProvidedModules;
use Drupal\Core\Cache\CacheableMetadata;

/**
 * Supplies the packages Canvas ships in its astro-hydration dist.
 *
 * These are preact, drupal-canvas, clsx, the JSON:API client and so on,
 * plus the chunks they split into.
 *
 * Each file is named by the URL the browser loads it from. That way the
 * import map entries point at these names, and a relative "./chunk.js"
 * import resolves to the same file it does in the browser.
 *
 * Vite's manifest supplies the JavaScript entries and shared chunks.
 * The site's own pushed code is CanvasPushedManifestModuleProvider's, and is
 * checked there.
 *
 * SsrOnlyModuleProvider replaces the swr provided here, and supplies
 * preact-render-to-string from this dist as an SSR-only module.
 *
 * @see \Drupal\canvas\GlobalImports::getImportMap()
 * @see \Drupal\canvas_ssr\JsModules\SiteImportMap
 * @see \Drupal\canvas_ssr\JsModules\Provider\CanvasPushedManifestModuleProvider
 * @see \Drupal\canvas_ssr\JsModules\Provider\SsrOnlyModuleProvider
 */
final readonly class CanvasDistModuleProvider implements ModuleProviderInterface {

  public function __construct(
    private ViteAssetManifest $astroHydrationManifest,
  ) {}

  /**
   * {@inheritdoc}
   */
  public function getModules(): ProvidedModules {
    $modules = [];
    foreach ($this->astroHydrationManifest->getFiles() as $file) {
      if (!\str_ends_with($file, '.js')) {
        continue;
      }
      $modules[] = ProvidedModule::fromFile(
        url: $this->astroHydrationManifest->getPublicUrlForFile($file),
        path: $this->astroHydrationManifest->getFilesystemPath($file),
      );
    }

    // No cache tags: these files ship with Canvas, so they don't change
    // within a request. They're named by URL, though.
    return new ProvidedModules(
      $modules,
      (new CacheableMetadata())->addCacheContexts(['url.site']),
    );
  }

}
