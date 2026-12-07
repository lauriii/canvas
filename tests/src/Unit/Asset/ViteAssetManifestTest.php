<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Unit\Asset;

use Drupal\canvas\Asset\ViteAssetManifest;
use Drupal\canvas\Exception\ViteAssetManifestException;
use Drupal\Core\Extension\ExtensionPathResolver;
use Drupal\Tests\UnitTestCase;
use org\bovigo\vfs\vfsStream;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;

/**
 * Tests Vite manifests and deployed asset paths.
 */
#[CoversClass(ViteAssetManifest::class)]
#[CoversClass(ViteAssetManifestException::class)]
#[Group('canvas')]
final class ViteAssetManifestTest extends UnitTestCase {

  private function createManifest(): ViteAssetManifest {
    return new ViteAssetManifest(\dirname(__DIR__, 3) . '/fixtures', $this->createPathResolver('vite'), 'ui');
  }

  private function createPathResolver(string $module_path): ExtensionPathResolver {
    $resolver = $this->createMock(ExtensionPathResolver::class);
    $resolver->method('getPath')->with('module', 'canvas')->willReturn($module_path);
    return $resolver;
  }

  /**
   * @param callable(ViteAssetManifest): void $callback
   */
  private function withManifestContents(string $contents, callable $callback): void {
    $root = vfsStream::setup('root', structure: [
      'canvas' => ['ui' => ['custom-dist' => ['manifest.json' => $contents]]],
    ]);
    $callback(new ViteAssetManifest($root->url(), $this->createPathResolver('canvas'), 'ui', 'custom-dist', 'manifest.json'));
  }

  public function testSourceKeysResolveToContentHashedFiles(): void {
    $manifest = $this->createManifest();
    self::assertSame('assets/index-12345678.js', $manifest->getFile('index.html'));
    self::assertSame('assets/code-editor-preview-12345678.js', $manifest->getFile('lib/code-editor-preview.js'));
    self::assertContains('assets/shared-12345678.js', $manifest->getFiles());
    $astro_hydration_manifest = new ViteAssetManifest(\dirname(__DIR__, 3) . '/fixtures', $this->createPathResolver('vite'), 'packages/astro-hydration');
    self::assertSame('chunks/preact-render-to-string-12345678.js', $astro_hydration_manifest->getFile('src/lib/preact-render-to-string.ts'));
    self::assertContains('chunks/preact-render-to-string-12345678.js', $astro_hydration_manifest->getFiles());
    self::assertContains('hydration-12345678.css', $astro_hydration_manifest->getFiles());
  }

  public function testStaticDependenciesAreDeduplicatedAndCyclesTerminate(): void {
    $manifest = $this->createManifest();
    // Shared dependencies precede their importers. The cycle back to the entry
    // and the dynamic import are excluded from the preload list.
    self::assertSame([
      'assets/shared-12345678.js',
      'assets/first-12345678.js',
      'assets/second-12345678.js',
    ], $manifest->getImports('index.html'));
    self::assertSame([
      'assets/shared-12345678.css',
      'assets/first-12345678.css',
      'assets/second-12345678.css',
      'assets/index-12345678.css',
    ], $manifest->getCss('index.html'));
    self::assertSame([
      'assets/shared-12345678.js',
      'assets/first-12345678.js',
      'assets/second-12345678.js',
    ], $manifest->getImportsForFiles(['assets/index-12345678.js', 'assets/index-12345678.js']));
  }

  public function testManifestCanBeLoadedFromAnArbitraryFilename(): void {
    $this->withManifestContents('{"src/example.js":{"file":"custom-output/example-a1b2c3.js"}}', static function (ViteAssetManifest $manifest): void {
      self::assertNotEmpty($manifest->getManifest());
      // Asset lookups reuse the manifest that was loaded.
      self::assertTrue(\unlink($manifest->getFilesystemPath('manifest.json')));
      $file = $manifest->getFile('src/example.js');
      self::assertSame('custom-output/example-a1b2c3.js', $file);
      self::assertSame('vfs://root/canvas/ui/custom-dist/' . $file, $manifest->getFilesystemPath($file));
      self::assertSame('/canvas/ui/custom-dist/' . $file, $manifest->getLibraryPath($file));
    });
  }

  public function testMissingSourceIsRejected(): void {
    $this->expectException(\RuntimeException::class);
    $this->expectExceptionMessage('missing.ts');
    $this->createManifest()->getFile('missing.ts');
  }

  public function testMissingManifestIsRejected(): void {
    $manifest = new ViteAssetManifest(__DIR__, $this->createPathResolver('canvas'), 'ui', manifestPath: 'missing.json');
    $this->expectException(ViteAssetManifestException::class);
    $this->expectExceptionMessage(\sprintf('Cannot load Vite asset manifest "%s". The file is missing or unreadable. Make sure the package at "ui" has been built.', $manifest->getFilesystemPath('missing.json')));
    $manifest->getFile('index.html');
  }

  public function testMissingOutputFileIsRejected(): void {
    $this->expectException(\RuntimeException::class);
    $this->expectExceptionMessage('missing.js');
    $this->createManifest()->getImportsForFiles(['missing.js']);
  }

  #[DataProvider('invalidManifests')]
  public function testInvalidManifestFailsAssetLookup(string $contents, string $reason, bool $is_parse_error): void {
    $this->withManifestContents($contents, static function (ViteAssetManifest $manifest) use ($reason, $is_parse_error): void {
      try {
        $manifest->getFile('index.html');
        self::fail('Expected file lookup to reject the invalid manifest.');
      }
      catch (ViteAssetManifestException $exception) {
        self::assertSame('Cannot load Vite asset manifest "vfs://root/canvas/ui/custom-dist/manifest.json". ' . $reason, $exception->getMessage());
        self::assertSame($is_parse_error, $exception->getPrevious() instanceof \JsonException);
      }
    });
  }

  /**
   * @return \Generator<string, array{string, string, bool}>
   */
  public static function invalidManifests(): \Generator {
    $invalid_entry = 'Entry "index.html" must have a string source key and a non-empty string file.';
    $invalid_imports = 'Entry "index.html" must supply "imports" as a list of strings.';
    $invalid_css = 'Entry "index.html" must supply "css" as a list of strings.';
    yield 'invalid JSON' => ['{', 'Invalid JSON (Syntax error).', TRUE];
    yield 'non-object root' => ['null', 'Expected an object keyed by source identifier.', FALSE];
    yield 'numeric entry key' => ['[{"file":"entry.js"}]', 'Entry "0" must have a string source key and a non-empty string file.', FALSE];
    yield 'non-object entry' => ['{"index.html":42}', $invalid_entry, FALSE];
    yield 'missing file' => ['{"index.html":{}}', $invalid_entry, FALSE];
    yield 'empty file' => ['{"index.html":{"file":""}}', $invalid_entry, FALSE];
    yield 'non-string file' => ['{"index.html":{"file":42}}', $invalid_entry, FALSE];
    yield 'non-list imports' => ['{"index.html":{"file":"entry.js","imports":{"dependency":"shared.js"}}}', $invalid_imports, FALSE];
    yield 'non-string import' => ['{"index.html":{"file":"entry.js","imports":[42]}}', $invalid_imports, FALSE];
    yield 'non-array CSS' => ['{"index.html":{"file":"entry.js","css":"style.css"}}', $invalid_css, FALSE];
    yield 'non-string CSS' => ['{"index.html":{"file":"entry.js","css":[42]}}', $invalid_css, FALSE];
  }

}
