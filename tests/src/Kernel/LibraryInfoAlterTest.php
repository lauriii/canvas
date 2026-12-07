<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel;

use ColinODell\PsrTestLogger\TestLogger;
use Drupal\canvas\Asset\ViteAssetManifest;
use Drupal\canvas\Controller\CanvasController;
use Drupal\canvas\Entity\Page;
use Drupal\canvas\Hook\LibraryHooks;
use Drupal\Core\Asset\AssetResolverInterface;
use Drupal\Core\Asset\AttachedAssets;
use Drupal\Core\Asset\LibraryDiscoveryInterface;
use Drupal\Core\Extension\ExtensionPathResolver;
use Drupal\Core\Logger\LoggerChannelFactoryInterface;
use Drupal\Core\Logger\RfcLogLevel;
use Drupal\Core\Render\HtmlResponse;
use Drupal\Core\Render\RenderContext;
use Drupal\Core\Render\RendererInterface;
use Drupal\Tests\canvas\Kernel\Traits\RequestTrait;
use Drupal\Tests\canvas\Kernel\Traits\ViteAssetManifestTrait;
use Drupal\Tests\user\Traits\UserCreationTrait;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Component\HttpFoundation\Request;

/**
 * Tests Library Info Alter.
 *
 * @legacy-covers \Drupal\canvas\Hook\ReduxIntegratedFieldWidgetsHooks::transformsLibraryInfoAlter
 * @legacy-covers \Drupal\canvas\Hook\LibraryHooks::libraryInfoAlter
 */
#[RunTestsInSeparateProcesses]
#[Group('canvas')]
final class LibraryInfoAlterTest extends CanvasKernelTestBase {

  use RequestTrait;
  use UserCreationTrait;
  use ViteAssetManifestTrait;

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'canvas_test_page',
  ];

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    $this->installEntitySchema('user');
    $this->installEntitySchema('file');
    $this->installEntitySchema('media');
    $this->installEntitySchema('path_alias');
    $this->installEntitySchema(Page::ENTITY_TYPE_ID);
  }

  /**
   * Tests that an ordinary page works when a frontend build cannot be loaded.
   */
  #[TestWith([TRUE])]
  #[TestWith([FALSE])]
  #[TestWith([TRUE, '{'])]
  public function testLoginPageWithoutFrontendBuilds(bool $include_ui, ?string $astro_manifest_contents = NULL): void {
    $this->setViteAssetManifests($this->container, include_ui: $include_ui, include_astro: $astro_manifest_contents !== NULL);
    $logger = new TestLogger();
    $this->container->get(LoggerChannelFactoryInterface::class)
      ->get('canvas')
      ->addLogger($logger);
    $manifest = $this->container->get('canvas.vite_asset_manifest.astro-hydration');
    \assert($manifest instanceof ViteAssetManifest);
    $astro_manifest_path = $manifest->getFilesystemPath('.vite/manifest.json');
    $astro_reason = 'The file is missing or unreadable. Make sure the package at "packages/astro-hydration" has been built.';
    if ($astro_manifest_contents !== NULL) {
      self::assertNotFalse(\file_put_contents($astro_manifest_path, $astro_manifest_contents));
      $astro_reason = 'Invalid JSON (Syntax error).';
    }

    // The default theme attaches canvas/asset_library.global even though this
    // page has no code components. That lookup discovers all Canvas libraries.
    $response = $this->request(Request::create('/user/login'));
    self::assertSame(200, $response->getStatusCode());
    $this->assertText('Username');

    $discovery = $this->container->get(LibraryDiscoveryInterface::class);
    $unbuilt_libraries = [
      'astro.client' => [$astro_manifest_path, $astro_reason],
      'astro.hydration' => [$astro_manifest_path, $astro_reason],
    ];
    if (!$include_ui) {
      $manifest = $this->container->get('canvas.vite_asset_manifest.ui');
      \assert($manifest instanceof ViteAssetManifest);
      $unbuilt_libraries['canvas-ui'] = [
        $manifest->getFilesystemPath('.vite/manifest.json'),
        'The file is missing or unreadable. Make sure the package at "ui" has been built.',
      ];
    }
    foreach ($unbuilt_libraries as $name => [$manifest_path, $reason]) {
      $library = $discovery->getLibraryByName('canvas', $name);
      self::assertIsArray($library);
      self::assertSame([], $library['js']);
      self::assertSame([], $library['css']);
      $error = \sprintf('Cannot load Vite asset manifest "%s". %s', $manifest_path, $reason);
      self::assertTrue($logger->hasRecordThatPasses(
        static fn (array $record): bool => ($record['context']['%library'] ?? NULL) === $name && ($record['context']['@error'] ?? NULL) === $error,
        RfcLogLevel::ERROR,
      ));
    }
  }

  /**
   * Tests that generated libraries retain hashed URLs through asset rendering.
   */
  public function testManifestAssets(): void {
    $this->setViteAssetManifests($this->container);
    $module_path = $this->container->get(ExtensionPathResolver::class)->getPath('module', 'canvas');
    $expectations = [
      'canvas-ui' => [
        'js' => ['ui/dist/assets/index-12345678.js'],
        'css' => [
          'ui/dist/assets/shared-12345678.css',
          'ui/dist/assets/first-12345678.css',
          'ui/dist/assets/second-12345678.css',
          'ui/dist/assets/index-12345678.css',
        ],
      ],
      'astro.client' => [
        'js' => ['packages/astro-hydration/dist/canvas-client-12345678.js'],
        'css' => [],
      ],
      'astro.hydration' => [
        'js' => ['packages/astro-hydration/dist/hydration-12345678.js'],
        'css' => ['packages/astro-hydration/dist/hydration-12345678.css'],
      ],
    ];
    foreach ($expectations as $name => $expected) {
      $library = $this->container->get(LibraryDiscoveryInterface::class)->getLibraryByName('canvas', $name);
      self::assertIsArray($library);
      self::assertArrayNotHasKey('assetManifest', $library);
      foreach (['js', 'css'] as $type) {
        $expected_paths = \array_map(static fn(string $path): string => $module_path . '/' . $path, $expected[$type]);
        self::assertSame($expected_paths, \array_column($library[$type], 'data'));
        foreach ($library[$type] as $asset) {
          self::assertSame('file', $asset['type']);
          self::assertFalse($asset['preprocess']);
        }
        foreach ([FALSE, TRUE] as $optimize) {
          $attached = (new AttachedAssets())
            ->setLibraries(['canvas/' . $name])
            ->setAlreadyLoadedLibraries($library['dependencies']);
          $resolver = $this->container->get(AssetResolverInterface::class);
          $assets = $type === 'js'
            ? \array_merge(...$resolver->getJsAssets($attached, $optimize))
            : $resolver->getCssAssets($attached, $optimize);
          $assets = \array_filter($assets, static fn(array $asset): bool => $asset['type'] === 'file' && \str_starts_with($asset['data'], $module_path . '/'));
          self::assertSame($expected_paths, \array_values(\array_column($assets, 'data')));
          $elements = $this->container->get('asset.' . $type . '.collection_renderer')->render($assets);
          $url_attribute = $type === 'js' ? 'src' : 'href';
          self::assertSame(
            \array_map(static fn(string $path): string => \base_path() . $path, $expected_paths),
            \array_values(\array_map(static fn(array $element): string => $element['#attributes'][$url_attribute], $elements)),
          );
        }
      }
    }

    // A library can mix manifest entries and standalone assets.
    $libraries = [
      'manifest-hydration' => [
        'assetManifest' => [
          'root' => 'packages/astro-hydration',
          'outDir' => 'dist',
          'manifestPath' => '.vite/manifest.json',
        ],
        'css' => [
          'component' => [
            'style.css' => ['media' => 'print'],
            'css/standalone.css' => ['media' => 'screen'],
          ],
        ],
        'js' => [
          'src/hydration.ts' => NULL,
          'https://example.test/standalone.js' => ['type' => 'external'],
        ],
      ],
      'manifest-styles' => [
        'assetManifest' => ['root' => 'packages/astro-hydration'],
        'css' => ['component' => ['style.css' => NULL]],
      ],
    ];
    $hooks = $this->container->get(LibraryHooks::class);
    self::assertInstanceOf(LibraryHooks::class, $hooks);
    $hooks->libraryInfoAlter($libraries, 'canvas');
    $defaults = ['preprocess' => FALSE, 'minified' => TRUE, 'preprocessed' => FALSE];
    $dist = '/' . $module_path . '/packages/astro-hydration/dist/';
    self::assertSame([
      $dist . 'hydration-12345678.css' => ['media' => 'print'] + $defaults,
      'css/standalone.css' => ['media' => 'screen'],
    ], $libraries['manifest-hydration']['css']['component']);
    self::assertSame([
      $dist . 'hydration-12345678.js' => $defaults,
      'https://example.test/standalone.js' => ['type' => 'external'],
    ], $libraries['manifest-hydration']['js']);
    self::assertSame([$dist . 'hydration-12345678.css' => $defaults], $libraries['manifest-styles']['css']['component']);
  }

  /**
   * Tests that assetManifest contains only supported build settings.
   */
  #[TestWith(['canvas.vite_asset_manifest.ui'])]
  #[TestWith([['outDir' => 'dist']])]
  #[TestWith([['root' => 'ui', 'appRoot' => '/example']])]
  #[TestWith([['root' => 'ui', 'manifestPath' => FALSE]])]
  public function testInvalidManifestOptions(mixed $options): void {
    $libraries = ['manifest-styles' => ['assetManifest' => $options]];
    $hooks = $this->container->get(LibraryHooks::class);
    self::assertInstanceOf(LibraryHooks::class, $hooks);
    $this->expectException(\InvalidArgumentException::class);
    $this->expectExceptionMessage('The "assetManifest" option in Canvas library "manifest-styles"');
    $hooks->libraryInfoAlter($libraries, 'canvas');
  }

  /**
   * Tests that libraries with canvas.transform prefix are dynamically added.
   */
  public function testTransformMounting(): void {
    $this->setUpCurrentUser([], [Page::CREATE_PERMISSION]);
    $page = Page::create([
      'title' => 'Test page',
      'description' => 'This is a test page.',
      'components' => [],
    ]);
    $page->save();
    $context = new RenderContext();
    $renderer = $this->container->get(RendererInterface::class);
    \assert($renderer instanceof RendererInterface);
    $out = $renderer->executeInRenderContext($context, fn () => $this->container->get(CanvasController::class)(Page::ENTITY_TYPE_ID, $page));
    \assert($out instanceof HtmlResponse);
    $attachments = $out->getAttachments();
    self::assertEquals([
      'canvas/canvas.transform.mainProperty',
      'canvas/canvas.transform.firstRecord',
      'canvas/canvas.transform.dateTime',
      'canvas/canvas.transform.dateRange',
      'canvas/canvas.transform.mediaSelection',
      'canvas/canvas.transform.cast',
      'canvas/canvas.transform.link',
      'canvas/canvas.transform.entityAutocompleteTargetId',
      'canvas_test_page/canvas.transform.diaclone',
    ], array_values(array_filter(
      $attachments['library'],
      fn (string $lib) => str_contains($lib, '/canvas.transform.'),
    )));
  }

}
