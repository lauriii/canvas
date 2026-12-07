<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas_vite\Kernel;

use Drupal\canvas\Entity\Page;
use Drupal\Core\Asset\LibraryDiscoveryInterface;
use Drupal\Core\Extension\ExtensionPathResolver;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\Tests\canvas\Kernel\Traits\RequestTrait;
use Drupal\Tests\canvas\Kernel\Traits\ViteAssetManifestTrait;
use Drupal\Tests\user\Traits\UserCreationTrait;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use Symfony\Component\HttpFoundation\Request;

/**
 * Tests that Canvas opens in Vite development mode without a UI build.
 */
#[RunTestsInSeparateProcesses]
#[Group('canvas')]
final class ViteDevelopmentTest extends CanvasKernelTestBase {

  use RequestTrait;
  use UserCreationTrait;
  use ViteAssetManifestTrait;

  /**
   * {@inheritdoc}
   */
  protected static $modules = ['canvas_test_page', 'canvas_vite'];

  public function testCanvasWithoutUiBuild(): void {
    $this->setViteAssetManifests($this->container, include_ui: FALSE);
    $this->installEntitySchema('path_alias');
    $this->installEntitySchema(Page::ENTITY_TYPE_ID);
    $this->setUpCurrentUser([], ['access content', Page::CREATE_PERMISSION, Page::EDIT_PERMISSION]);

    $response = $this->request(Request::create('/canvas'));
    self::assertSame(200, $response->getStatusCode());
    $module_path = $this->container->get(ExtensionPathResolver::class)->getPath('module', 'canvas');
    self::assertSame(\base_path() . $module_path . '/ui/lib/code-editor-preview.js', $this->drupalSettings['canvas']['codeEditorPreviewUrl']);

    $discovery = $this->container->get(LibraryDiscoveryInterface::class);
    $ui = $discovery->getLibraryByName('canvas', 'canvas-ui');
    self::assertIsArray($ui);
    $origin = \getenv('VITE_SERVER_ORIGIN');
    $origin = $origin === FALSE ? 'http://localhost:5173' : $origin;
    self::assertSame([
      $origin . '/@vite/client',
      $origin . '/src/main.tsx',
    ], \array_values(\array_column(\array_filter($ui['js'], static fn(array $asset): bool => $asset['type'] === 'external'), 'data')));
    self::assertSame([], $ui['css']);
    self::assertSame($origin, $this->drupalSettings['canvas_vite']['serverOrigin']);

    // Code components still use the built Astro assets.
    $client = $discovery->getLibraryByName('canvas', 'astro.client');
    self::assertIsArray($client);
    self::assertSame($module_path . '/packages/astro-hydration/dist/canvas-client-12345678.js', $client['js'][0]['data']);
    $hydration = $discovery->getLibraryByName('canvas', 'astro.hydration');
    self::assertIsArray($hydration);
    self::assertSame($module_path . '/packages/astro-hydration/dist/hydration-12345678.css', $hydration['css'][0]['data']);
  }

}
