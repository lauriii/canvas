<?php

declare(strict_types=1);

namespace Drupal\canvas;

use Drupal\canvas\Asset\ViteAssetManifest;
use Drupal\canvas\Entity\AssetLibrary;
use Drupal\canvas\Render\ImportMapResponseAttachmentsProcessor;
use Drupal\Core\Extension\ModuleHandlerInterface;
use Drupal\Core\File\FileUrlGeneratorInterface;
use Drupal\Core\Theme\ThemeManagerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * @internal
 */
class GlobalImports {

  /**
   * Built-in imports cached as paths relative to the Astro output directory.
   *
   * @var array<string, string>|null
   */
  private ?array $builtInImports = NULL;

  public function __construct(
    #[Autowire(service: 'canvas.vite_asset_manifest.astro-hydration')]
    private readonly ViteAssetManifest $astroHydrationManifest,
    private readonly ModuleHandlerInterface $moduleHandler,
    private readonly ThemeManagerInterface $themeManager,
    private readonly FileUrlGeneratorInterface $fileUrlGenerator,
  ) {}

  /**
   * Loads generated imports, then applies site-provided overrides.
   *
   * @return array{imports: array<string, string>, scopes: array<string, array<string, string>>}
   */
  public function getImportMap(): array {
    $imports = [];
    foreach ($this->getBuiltInImports() as $specifier => $file) {
      $imports[$specifier] = $this->astroHydrationManifest->getPublicUrlForFile($file);
    }
    $import_map = [
      ImportMapResponseAttachmentsProcessor::GLOBAL_IMPORTS => $imports,
      ImportMapResponseAttachmentsProcessor::SCOPED_IMPORTS => [],
    ];

    // Add entries from the asset library manifest (pushed via CLI).
    // Manifest entries are appended after base imports, so a manifest entry
    // with the same name as a base import (e.g. "react") will override it.
    // This is intentional: it allows vendor-bundled builds to replace the
    // default module-shipped libraries.
    $asset_library = AssetLibrary::load(AssetLibrary::GLOBAL_ID);
    if ($asset_library !== NULL) {
      foreach ($asset_library->getImports() as $entry) {
        $import_map[ImportMapResponseAttachmentsProcessor::GLOBAL_IMPORTS][$entry['name']] = $this->fileUrlGenerator->generateString($entry['uri']);
      }
      foreach ($asset_library->getAssets() as $entry) {
        $import_map[ImportMapResponseAttachmentsProcessor::GLOBAL_IMPORTS][$entry['name']] = $this->fileUrlGenerator->generateString($entry['uri']);
      }
    }

    // Allow modules and themes to alter the import map.
    // @todo When Drupal core includes https://www.drupal.org/i/3398525: deprecate hook_canvas_importmap_alter() in favor of Drupal core's hook_importmap_alter().
    // @see hook_canvas_importmap_alter()
    $this->moduleHandler->alter('canvas_importmap', $import_map);
    $this->themeManager->alter('canvas_importmap', $import_map);

    return $import_map;
  }

  /**
   * Gets preload URLs for the built-in modules' static dependencies.
   *
   * The manifest supplies generated dependency filenames. Dynamic imports stay
   * lazy; their importing modules already contain the hashed references.
   *
   * @return list<string>
   */
  public function getPreloadUrls(): array {
    $paths = [
      ...$this->astroHydrationManifest->getImportsForFiles(\array_values($this->getBuiltInImports())),
      ...$this->astroHydrationManifest->getImports('src/lib/canvas-client.ts'),
    ];
    return \array_map($this->astroHydrationManifest->getPublicUrlForFile(...), \array_values(\array_unique($paths)));
  }

  /**
   * Loads public specifiers mapped to generated files in the Astro build.
   *
   * This artifact contains public specifiers and dist-relative URLs. Package
   * installation paths remain build details.
   *
   * @return array<string, string>
   *   Specifiers mapped to paths relative to the Astro output directory.
   */
  public function getBuiltInImports(): array {
    if ($this->builtInImports === NULL) {
      $import_map_path = $this->astroHydrationManifest->getFilesystemPath('import-map.json');
      $map = self::readImportMap($import_map_path);
      if (!isset($map['imports']) || !\is_array($map['imports']) || $map['imports'] === [] || ($map['scopes'] ?? []) !== []) {
        throw new \RuntimeException(\sprintf('Canvas import-map.json for "%s" must contain imports and no generated scopes.', $import_map_path));
      }
      $imports = [];
      foreach ($map['imports'] as $specifier => $target) {
        if (!\is_string($specifier) || !\is_string($target) || !str_starts_with($target, './')) {
          throw new \RuntimeException(\sprintf('Canvas import-map.json for "%s" must reference files inside dist.', $import_map_path));
        }
        $file = \substr($target, 2);
        $segments = \explode('/', $file);
        if (strpbrk($file, "\\%?#:") !== FALSE || \array_intersect($segments, ['', '.', '..', 'node_modules']) !== []) {
          throw new \RuntimeException(\sprintf('Canvas import-map.json for "%s" must reference files inside dist.', $import_map_path));
        }
        $imports[$specifier] = $file;
      }
      $this->builtInImports = $imports;
    }
    return $this->builtInImports;
  }

  /**
   * Reads a generated import map from a Canvas build.
   *
   * @return array
   */
  private static function readImportMap(string $path): array {
    $build_hint = 'Make sure the @drupal-canvas/astro-hydration package has been built.';
    if (!is_file($path) || !is_readable($path)) {
      throw new \RuntimeException(\sprintf('Canvas import map "%s" is missing or unreadable. %s', $path, $build_hint));
    }
    $contents = file_get_contents($path);
    if ($contents === FALSE) {
      throw new \RuntimeException(\sprintf('Cannot read Canvas import map "%s". %s', $path, $build_hint));
    }
    try {
      $data = json_decode($contents, TRUE, flags: JSON_THROW_ON_ERROR);
    }
    catch (\JsonException $exception) {
      throw new \RuntimeException(\sprintf('Canvas import map "%s" contains invalid JSON. Rebuild the @drupal-canvas/astro-hydration package.', $path), previous: $exception);
    }
    if (!\is_array($data)) {
      throw new \RuntimeException(\sprintf('Canvas import map "%s" must contain an object.', $path));
    }
    return $data;
  }

}
