<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Unit;

use Drupal\canvas\Asset\ViteAssetManifest;
use Drupal\canvas\GlobalImports;
use Drupal\Core\Extension\ExtensionPathResolver;
use Drupal\Core\Extension\ModuleHandlerInterface;
use Drupal\Core\File\FileUrlGeneratorInterface;
use Drupal\Core\Theme\ThemeManagerInterface;
use Drupal\Tests\UnitTestCase;
use org\bovigo\vfs\vfsStream;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;

/**
 * Tests loading and validating generated built-in import-map entries.
 */
#[CoversClass(GlobalImports::class)]
#[Group('canvas')]
final class GlobalImportsTest extends UnitTestCase {

  private function createGlobalImports(?string $app_root = NULL): GlobalImports {
    $app_root ??= \dirname(__DIR__, 2) . '/fixtures';
    $resolver = $this->createMock(ExtensionPathResolver::class);
    $resolver->method('getPath')->with('module', 'canvas')->willReturn('vite');
    return new GlobalImports(
      new ViteAssetManifest($app_root, $resolver, 'packages/astro-hydration'),
      $this->createMock(ModuleHandlerInterface::class),
      $this->createMock(ThemeManagerInterface::class),
      $this->createMock(FileUrlGeneratorInterface::class),
    );
  }

  /**
   * @param callable(GlobalImports): void $callback
   */
  private function withImportMapContents(string $contents, callable $callback): void {
    $root = vfsStream::setup('root', structure: [
      'vite' => ['packages' => ['astro-hydration' => ['dist' => ['import-map.json' => $contents]]]],
    ]);
    $callback($this->createGlobalImports($root->url()));
  }

  public function testImportMapAcceptsNestedDistFiles(): void {
    $this->withImportMapContents('{"imports":{"example":"./chunks/example-12345678.js"},"scopes":{}}', static function (GlobalImports $manifest): void {
      self::assertSame(['example' => 'chunks/example-12345678.js'], $manifest->getBuiltInImports());
    });
  }

  public function testMissingImportMapIsRejected(): void {
    $this->expectException(\RuntimeException::class);
    $this->expectExceptionMessage('import-map.json" is missing or unreadable. Make sure the @drupal-canvas/astro-hydration package has been built.');
    $this->createGlobalImports(__DIR__ . '/missing')->getBuiltInImports();
  }

  #[DataProvider('invalidImportMaps')]
  public function testInvalidImportMapIsRejected(string $contents): void {
    $this->withImportMapContents($contents, function (GlobalImports $manifest): void {
      $this->expectException(\RuntimeException::class);
      $this->expectExceptionMessage('import-map.json');
      $manifest->getBuiltInImports();
    });
  }

  /**
   * @return \Generator<string, array{string}>
   */
  public static function invalidImportMaps(): \Generator {
    yield 'invalid JSON' => ['{'];
    yield 'non-object root' => ['[]'];
    yield 'missing imports' => ['{}'];
    yield 'empty imports' => ['{"imports":{}}'];
    yield 'imports list' => ['{"imports":["./example.js"]}'];
    yield 'scoped imports' => ['{"imports":{"example":"./example.js"},"scopes":{"./":{"other":"./other.js"}}}'];
    foreach ([
      'non-string target' => 7,
      'empty target' => '',
      'bare package' => 'example',
      'missing relative prefix' => 'example.js',
      'absolute path' => '/example.js',
      'external URL' => 'https://example.com/example.js',
      'URL scheme segment' => './chunks:example.js',
      'protocol-relative URL' => '//example.com/example.js',
      'parent traversal' => './../example.js',
      'nested parent traversal' => './chunks/../example.js',
      'dot segment' => './chunks/./example.js',
      'empty segment' => './chunks//example.js',
      'trailing empty segment' => './chunks/',
      'backslash' => './chunks\\example.js',
      'encoded traversal' => './%2e%2e/example.js',
      'query string' => './example.js?v=1',
      'fragment' => './example.js#fragment',
      'node_modules target' => './node_modules/example/index.js',
      'nested node_modules target' => './chunks/node_modules/example.js',
    ] as $label => $target) {
      yield $label => [\json_encode(['imports' => ['example' => $target]], JSON_THROW_ON_ERROR)];
    }
  }

}
