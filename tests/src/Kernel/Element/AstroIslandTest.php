<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\Element;

use Drupal\canvas\Asset\ViteAssetManifest;
use Drupal\canvas\Element\AstroIsland;
use Drupal\canvas\Element\RenderSafeComponentContainer;
use Drupal\canvas\Entity\JavaScriptComponent;
use Drupal\canvas\Render\ImportMapResponseAttachmentsProcessor;
use Drupal\Component\Serialization\Json;
use Drupal\Component\Utility\Crypt;
use Drupal\Component\Utility\DeprecationHelper;
use Drupal\Core\Asset\LibraryDiscoveryInterface;
use Drupal\Core\Cache\CacheCollectorInterface;
use Drupal\Core\Extension\ExtensionPathResolver;
use Drupal\Core\Template\Attribute;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\Tests\canvas\Kernel\Traits\ViteAssetManifestTrait;
use Drupal\Tests\canvas\Traits\CrawlerTrait;
use Drupal\Tests\user\Traits\UserCreationTrait;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;

/**
 * Tests Island.
 *
 * @legacy-covers \Drupal\canvas\Element\AstroIsland
 */
#[RunTestsInSeparateProcesses]
#[Group('JavaScriptComponents')]
#[Group('canvas')]
final class AstroIslandTest extends CanvasKernelTestBase {

  use CrawlerTrait;
  use UserCreationTrait;
  use ViteAssetManifestTrait;

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    $this->installEntitySchema('user');
    $this->setViteAssetManifests($this->container);
  }

  /**
   * Covers AstroIsland.
   */
  public function testAstroIsland(): void {
    $css = '.test{display:none;}';
    $js = 'console.log("Test")';
    $component = JavaScriptComponent::create([
      'machineName' => $this->randomMachineName(),
      'name' => $this->getRandomGenerator()->sentences(5),
      'status' => TRUE,
      'props' => [
        'text' => [
          'type' => 'string',
          'title' => 'Title',
          'examples' => ['Press', 'Submit now'],
        ],
        'count' => [
          'type' => 'integer',
          'title' => 'Count',
          'examples' => [1, 2],
        ],
      ],
      'slots' => [
        'default' => [
          'title' => 'result',
          'description' => 'Result',
          'examples' => [
            'You win a pony 🐴!',
            'Have a pony! 🐴',
          ],
        ],
        'error' => [
          'title' => 'error',
          'description' => 'Error',
          'examples' => [
            'Oh no Dave, no ponies for you',
            'Not with those shoes mate',
          ],
        ],
      ],
      'js' => [
        'original' => $js,
        'compiled' => $js,
      ],
      'css' => [
        'original' => '.test { display: none; }',
        'compiled' => $css,
      ],
      'dataDependencies' => [],
    ]);
    $component->save();

    $css_hash = Crypt::hmacBase64($css, $component->uuid());
    $js_hash = Crypt::hmacBase64($js, $component->uuid());
    $discovery = \Drupal::service(LibraryDiscoveryInterface::class);
    \assert($discovery instanceof CacheCollectorInterface);
    self::assertArrayHasKey('astro_island.' . $component->id(), $discovery->get('canvas'));
    self::assertStringEqualsFile('assets://astro-island/' . $css_hash . '.css', $css);
    self::assertStringEqualsFile('assets://astro-island/' . $js_hash . '.js', $js);

    $uid = $this->randomMachineName();
    $props = [
      'text' => 'Win a pony',
      'count' => '3',
    ];
    $component_url = \sprintf('%s/%s.js', $this->randomMachineName(), $this->randomMachineName());
    $island = [
      '#type' => AstroIsland::PLUGIN_ID,
      '#uuid' => $uid,
      '#component_url' => $component_url,
      '#name' => $component->label(),
      '#props' => $props,
      '#import_maps' => [
        ImportMapResponseAttachmentsProcessor::SCOPED_IMPORTS => [
          $component_url => ['some' => 'import/map.js'],
        ],
      ],
      '#slots' => [
        'default' => ['#markup' => '<em>3 ponies won this week!</em>'],
        'error' => 'No pony for you!',
      ],
      '#framework' => 'preact',
    ];
    $original_island = $island;

    $crawler = $this->crawlerForRenderArray($island);
    $element = $crawler->filter('canvas-island');
    self::assertEquals([
      ImportMapResponseAttachmentsProcessor::SCOPED_IMPORTS => [$component_url => ['some' => 'import/map.js']],
    ], $island['#attached']['import_maps']);
    self::assertCount(1, $element);

    self::assertEquals($uid, $element->attr('uid'));
    self::assertEquals('default', $element->attr('component-export'));
    self::assertEquals('', $element->attr('ssr'));
    self::assertEquals('only', $element->attr('client'));
    self::assertJsonStringEqualsJsonString(Json::encode([
      'text' => Json::encode('Win a pony'),
      'count' => Json::encode('3'),
    ]), $element->attr('props') ?? '');
    self::assertJsonStringEqualsJsonString(Json::encode([
      'name' => $component->label(),
      'value' => $island['#framework'],
    ]), $element->attr('opts') ?? '');

    self::assertEquals($component_url, $element->attr('component-url'));

    $canvas_directory = $this->container->get(ExtensionPathResolver::class)->getPath('module', 'canvas');
    self::assertEquals(\sprintf('/%s/packages/astro-hydration/dist/canvas-client-12345678.js', $canvas_directory), $element->attr('renderer-url'));

    $scripts = $element->filter('script[type="module"][blocking="render"]');
    self::assertCount(2, $scripts);
    self::assertEquals($element->attr('renderer-url'), $scripts->first()->attr('src'));
    self::assertEquals($component_url, $scripts->last()->attr('src'));

    $slots = $element->filter('template[data-astro-template]');
    self::assertCount(2, $slots);

    $default_slot = $slots->first();
    self::assertSame('', $default_slot->attr('data-astro-template'));
    $em = $default_slot->filter('em');
    self::assertCount(1, $em);
    self::assertEquals('3 ponies won this week!', $em->text());

    $error_slot = $slots->last();
    self::assertEquals('error', $error_slot->attr('data-astro-template'));
    self::assertEquals('No pony for you!', $error_slot->text());

    // Should still work without slots, props, framework and UUID.
    $island = $original_island;
    unset($island['#slots'], $island['#props'], $island['#uuid'], $island['#framework']);
    $crawler = $this->crawlerForRenderArray($island);
    $element = $crawler->filter('canvas-island');
    self::assertCount(1, $element);
    self::assertNotNull($element->attr('uid'));
    self::assertJsonStringEqualsJsonString('{}', $element->attr('props') ?? '');
    self::assertCount(0, $element->filter('template[data-astro-template]'));
    self::assertJsonStringEqualsJsonString(Json::encode([
      'name' => $component->label(),
      'value' => 'preact',
    ]), $element->attr('opts') ?? '');
  }

  /**
   * Ensure no library is created or attached if no CSS is present.
   */
  public function testEmptyCss(): void {
    $component = JavaScriptComponent::create([
      'machineName' => $this->randomMachineName(),
      'name' => $this->getRandomGenerator()->sentences(5),
      'status' => TRUE,
      'props' => [],
      'slots' => [],
      'js' => ['original' => '', 'compiled' => ''],
      'css' => [
        'original' => '',
        // Whitespace only CSS should be ignored.
        'compiled' => "\n  \n",
      ],
      'dataDependencies' => [],
    ]);
    $component->save();

    $discovery = DeprecationHelper::backwardsCompatibleCall(
      \Drupal::VERSION,
      '11.1',
      fn () => \Drupal::service(LibraryDiscoveryInterface::class),
      // @phpstan-ignore-next-line
      fn () => \Drupal::service('library.discovery.collector'),
    );
    \assert($discovery instanceof CacheCollectorInterface);
    self::assertArrayHasKey('astro_island.' . $component->id(), $discovery->get('canvas'));

    $island = [
      '#type' => AstroIsland::PLUGIN_ID,
      '#component_url' => '/lorem/ipsum.js',
      '#name' => 'placeholder',
    ];
    $this->crawlerForRenderArray($island);
    self::assertSame([
      'canvas/astro.hydration',
    ], $island['#attached']['library']);
  }

  /**
   * Covers AstroIsland.
   */

  /**
   * Extra attributes, as an array or an Attribute object, reach the island.
   */
  public function testExtraAttributes(): void {
    foreach ([
      ['data-canvas-preview' => 'true'],
      new Attribute(['data-canvas-preview' => 'true']),
    ] as $attributes) {
      $island = [
        '#type' => 'astro_island',
        '#uuid' => 'island-attributes',
        '#name' => 'Attributes',
        '#component_url' => '/component.js',
        '#attributes' => $attributes,
      ];
      $crawler = $this->crawlerForRenderArray($island);
      $element = $crawler->filter('canvas-island');
      self::assertCount(1, $element);
      self::assertSame('true', $element->attr('data-canvas-preview'));
      self::assertSame('only', $element->attr('client'));
      // Extra attributes are merged after the island's own, so they close
      // the start tag; markup expectations rely on this order.
      self::assertMatchesRegularExpression(
        '/^<canvas-island [^>]*client="only"[^>]* data-canvas-preview="true">/',
        $element->outerHtml(),
      );
    }
  }

  public function testMissingRendererShowsComponentError(): void {
    $manifest = $this->container->get('canvas.vite_asset_manifest.astro-hydration');
    \assert($manifest instanceof ViteAssetManifest);
    self::assertTrue(\unlink($manifest->getFilesystemPath('.vite/manifest.json')));

    $build = [
      '#type' => RenderSafeComponentContainer::PLUGIN_ID,
      '#component_uuid' => 'island-without-renderer',
      '#is_preview' => TRUE,
      '#component' => [
        '#type' => AstroIsland::PLUGIN_ID,
        '#component_url' => '/component.js',
        '#name' => 'Component without a renderer',
      ],
    ];
    $crawler = $this->crawlerForRenderArray($build);
    self::assertTrue($build['#render_crashed']);
    self::assertSame('Component failed to render, check logs for more detail.', $crawler->filter('[data-component-uuid="island-without-renderer"]')->text());
    self::assertCount(0, $crawler->filter('canvas-island, script'));
  }

  public function testInvalidElement(): void {
    // Missing key.
    $island = [
      '#type' => AstroIsland::PLUGIN_ID,
    ];
    $crawler = $this->crawlerForRenderArray($island);
    self::assertEquals('You must pass a #component_url for an element of #type astro_island', $crawler->text());

    // No component name.
    $island = [
      '#type' => AstroIsland::PLUGIN_ID,
      '#component_url' => 'zero_sum',
    ];
    $crawler = $this->crawlerForRenderArray($island);
    self::assertEquals('You must pass a #name for an element of #type astro_island', $crawler->text());
  }

}
