<?php

declare(strict_types=1);

namespace Drupal\canvas\Asset;

use Drupal\canvas\Exception\ViteAssetManifestException;
use Drupal\Core\Extension\ExtensionPathResolver;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * Loads a Vite asset manifest and resolves deployed build paths.
 *
 * Source identifiers are Vite manifest keys. Manifest lookups return filenames
 * relative to the build output directory. Use the path methods to resolve those
 * filenames for Drupal libraries, file reads, or the current request.
 *
 * @internal
 * @phpstan-type ManifestChunk array{file: string, imports?: list<string>, css?: list<string>}
 */
final class ViteAssetManifest {

  /**
   * The parsed manifest, loaded on first use.
   *
   * @var array<string, ManifestChunk>|null
   */
  private ?array $manifest = NULL;

  private readonly string $path;

  private readonly string $outputPath;

  /**
   * @param string $appRoot
   *   The absolute filesystem path to the Drupal web root.
   * @param \Drupal\Core\Extension\ExtensionPathResolver $extensionPathResolver
   *   Resolves the installed Canvas module directory.
   * @param string $root
   *   The Vite project directory relative to the Canvas module.
   * @param string $outDir
   *   The build output directory relative to the Vite project directory.
   * @param string $manifestPath
   *   The Vite manifest filename relative to the output directory.
   */
  public function __construct(
    #[Autowire(param: 'app.root')]
    private readonly string $appRoot,
    private readonly ExtensionPathResolver $extensionPathResolver,
    private readonly string $root,
    string $outDir = 'dist',
    string $manifestPath = '.vite/manifest.json',
  ) {
    $this->outputPath = $this->extensionPathResolver->getPath('module', 'canvas') . '/' . $root . '/' . $outDir;
    $this->path = $this->getFilesystemPath($manifestPath);
  }

  /**
   * Resolves a build-relative filename for reading from disk.
   */
  public function getFilesystemPath(string $file): string {
    return $this->appRoot . $this->getLibraryPath($file);
  }

  /**
   * Resolves a build-relative filename for a Drupal library definition.
   *
   * The leading slash tells Drupal to resolve the path from the web root.
   */
  public function getLibraryPath(string $file): string {
    return '/' . $this->outputPath . '/' . $file;
  }

  /**
   * Resolves the public URL of a generated asset from its Vite source key.
   */
  public function getPublicUrl(string $source): string {
    return $this->getPublicUrlForFile($this->getFile($source));
  }

  /**
   * Resolves a build-relative filename under the current site's base path.
   */
  public function getPublicUrlForFile(string $file): string {
    return \rtrim(\base_path(), '/') . $this->getLibraryPath($file);
  }

  /**
   * Gets a generated asset's build-relative path from its source identifier.
   */
  public function getFile(string $source): string {
    return $this->getChunk($source)['file'];
  }

  /**
   * Gets every emitted file, including shared chunks in nested directories.
   *
   * @return list<string>
   *   Unique build-relative paths recorded in the manifest.
   */
  public function getFiles(): array {
    return \array_values(\array_unique(\array_map(
      static fn(array $chunk): string => $chunk['file'],
      $this->getManifest(),
    )));
  }

  /**
   * Gets static dependencies using generated filenames instead of source keys.
   *
   * @param list<string> $files
   *   Generated paths relative to the build output directory.
   *
   * @return list<string>
   *   Unique build-relative dependency paths in dependency order.
   */
  public function getImportsForFiles(array $files): array {
    $manifest = $this->getManifest();
    $imports = [];
    foreach (\array_unique($files) as $file) {
      $found = FALSE;
      foreach ($manifest as $source => $chunk) {
        if ($chunk['file'] === $file) {
          $found = TRUE;
          $imports = [...$imports, ...$this->getImports($source)];
        }
      }
      if (!$found) {
        throw new \RuntimeException(\sprintf('Vite asset manifest "%s" has no generated file "%s".', $this->path, $file));
      }
    }
    return \array_values(\array_unique($imports));
  }

  /**
   * Gets CSS for an entry and its static dependencies, dependencies first.
   *
   * @return list<string>
   *   Unique build-relative CSS paths in dependency order.
   */
  public function getCss(string $source): array {
    $styles = [];
    foreach ($this->getChunks($source) as $chunk) {
      foreach ($chunk['css'] ?? [] as $style) {
        $styles[] = $style;
      }
    }
    return \array_values(\array_unique($styles));
  }

  /**
   * Gets transitive static imports for module preload links.
   *
   * Dynamic imports remain lazy and are resolved by the generated JavaScript.
   *
   * @return list<string>
   *   Unique build-relative JavaScript paths, excluding the entry itself.
   */
  public function getImports(string $source): array {
    $chunks = $this->getChunks($source);
    unset($chunks[$source]);
    return \array_values(\array_unique(\array_map(
      static fn(array $chunk): string => $chunk['file'],
      $chunks,
    )));
  }

  /**
   * Traverses static imports once, including cyclic dependency graphs.
   *
   * @return array<string, ManifestChunk>
   *   Chunks keyed by manifest identifier, with dependencies first.
   */
  private function getChunks(string $source): array {
    $visited = [];
    $chunks = [];
    $visit = function (string $key) use (&$visit, &$visited, &$chunks): void {
      if (isset($visited[$key])) {
        return;
      }
      $visited[$key] = TRUE;
      $chunk = $this->getChunk($key);
      foreach ($chunk['imports'] ?? [] as $import) {
        $visit($import);
      }
      $chunks[$key] = $chunk;
    };
    $visit($source);
    return $chunks;
  }

  /**
   * @return ManifestChunk
   */
  private function getChunk(string $source): array {
    $manifest = $this->getManifest();
    if (!isset($manifest[$source])) {
      throw new \RuntimeException(\sprintf('Vite asset manifest "%s" has no entry "%s".', $this->path, $source));
    }
    return $manifest[$source];
  }

  /**
   * Reads, validates and caches the manifest.
   *
   * @return array<string, ManifestChunk>
   *   The parsed entries.
   *
   * @throws \Drupal\canvas\Exception\ViteAssetManifestException
   *   If the file cannot be read or contains invalid JSON or manifest entries.
   */
  public function getManifest(): array {
    if ($this->manifest !== NULL) {
      return $this->manifest;
    }
    $contents = @\file_get_contents($this->path);
    if ($contents === FALSE) {
      throw new ViteAssetManifestException(
        $this->path,
        \sprintf('The file is missing or unreadable. Make sure the package at "%s" has been built.', $this->root),
      );
    }
    try {
      $manifest = json_decode($contents, TRUE, flags: JSON_THROW_ON_ERROR);
    }
    catch (\JsonException $exception) {
      throw new ViteAssetManifestException($this->path, \sprintf('Invalid JSON (%s).', $exception->getMessage()), $exception);
    }
    if (!\is_array($manifest)) {
      throw new ViteAssetManifestException($this->path, 'Expected an object keyed by source identifier.');
    }
    foreach ($manifest as $key => $chunk) {
      if (!\is_string($key) || !\is_array($chunk) || !isset($chunk['file']) || !\is_string($chunk['file']) || $chunk['file'] === '') {
        throw new ViteAssetManifestException($this->path, \sprintf('Entry "%s" must have a string source key and a non-empty string file.', $key));
      }
      foreach (['imports', 'css'] as $property) {
        if (isset($chunk[$property]) && (!\is_array($chunk[$property]) || !array_is_list($chunk[$property]) || \array_filter($chunk[$property], static fn(mixed $value): bool => !\is_string($value)) !== [])) {
          throw new ViteAssetManifestException($this->path, \sprintf('Entry "%s" must supply "%s" as a list of strings.', $key, $property));
        }
      }
    }
    /** @var array<string, ManifestChunk> $manifest */
    $this->manifest = $manifest;
    return $this->manifest;
  }

}
