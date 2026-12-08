<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\Extension;

use Drupal\canvas\Exception\ExtensionValidationException;
use Drupal\canvas\Extension\CanvasExtension;
use Drupal\canvas\Extension\CanvasExtensionModeEnum;
use Drupal\canvas\Extension\CanvasExtensionPluginManager;
use Drupal\canvas\Extension\CanvasExtensionTypeEnum;
use Drupal\Component\Assertion\Inspector;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;

#[Group('canvas')]
#[CoversClass(CanvasExtensionPluginManager::class)]
#[RunTestsInSeparateProcesses]
class CanvasExtensionPluginManagerTest extends CanvasKernelTestBase {

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'canvas_test_extension',
  ];

  public function testGetDefinitions(): void {
    $module_location = $this->getModulePath('canvas_test_extension');
    /** @var \Drupal\canvas\Extension\CanvasExtensionPluginManager $extension_manager */
    $extension_manager = $this->container->get(CanvasExtensionPluginManager::class);
    $definitions = $extension_manager->getDefinitions();
    $this->assertCount(1, $definitions);
    \assert(Inspector::assertAllObjects($definitions, CanvasExtension::class));

    /** @var \Drupal\canvas\Extension\CanvasExtensionInterface $canvas_extension */
    $canvas_extension = $extension_manager->getDefinition('canvas_test_extension');

    // Defined properties.
    self::assertSame('Canvas Test Extension', $canvas_extension->label());
    self::assertSame('Demonstrates what a Canvas extension can do', $canvas_extension->getDescription());
    self::assertSame(['access content'], $canvas_extension->getPermissions());
    // Url is processed as it's relative to the module root.
    self::assertSame('/' . $module_location . '/index.html', $canvas_extension->getUrl());
    self::assertSame('/' . $module_location . '/icon.svg', $canvas_extension->getIcon());
    self::assertSame(CanvasExtensionTypeEnum::Canvas, $canvas_extension->getType());
    // No modes are declared: a "canvas" extension appears in Edit.
    self::assertSame([CanvasExtensionModeEnum::Edit], $canvas_extension->getModes());
    self::assertSame('1.0', $canvas_extension->getApiVersion());
  }

  public function testGetMultipleDefinitionsInOneModule(): void {
    $module_location = $this->getModulePath('canvas_test_extension_multiple');
    $this->enableModules(['canvas_test_extension_multiple']);

    /** @var \Drupal\canvas\Extension\CanvasExtensionPluginManager $extension_manager */
    $extension_manager = $this->container->get(CanvasExtensionPluginManager::class);
    $definitions = $extension_manager->getDefinitions();
    $this->assertCount(3, $definitions);
    \assert(Inspector::assertAllObjects($definitions, CanvasExtension::class));

    /** @var \Drupal\canvas\Extension\CanvasExtensionInterface $first_extension */
    $first_extension = $definitions['canvas_test_extension_multiple'];
    /** @var \Drupal\canvas\Extension\CanvasExtensionInterface $second_extension */
    $second_extension = $definitions['canvas_test_yet_another_extension'];

    self::assertSame('Canvas Test Multiple Extension (First)', $first_extension->label());
    self::assertSame('Demonstrates many things that multiple Canvas extensions can do', $first_extension->getDescription());
    self::assertSame(['access content'], $first_extension->getPermissions());
    self::assertSame('/' . $module_location . '/ui/dist/index.html', $first_extension->getUrl());
    self::assertSame('/' . $module_location . '/icon-1.svg', $first_extension->getIcon());
    self::assertSame(CanvasExtensionTypeEnum::CodeEditor, $first_extension->getType());
    // No modes are declared: a "code-editor" extension appears in Build.
    self::assertSame([CanvasExtensionModeEnum::Build], $first_extension->getModes());
    self::assertSame('1.0', $first_extension->getApiVersion());

    self::assertSame('Canvas Test Multiple Extension (Second)', $second_extension->label());
    self::assertSame('Demonstrates many things that multiple Canvas extensions can do', $second_extension->getDescription());
    self::assertSame(['access content', 'administer components'], $second_extension->getPermissions());
    self::assertSame('https://example.org/canvas-extension.html', $second_extension->getUrl());
    self::assertSame('', $second_extension->getIcon());
    self::assertSame(CanvasExtensionTypeEnum::Canvas, $second_extension->getType());
    // Declared modes override the default of the type.
    self::assertSame([CanvasExtensionModeEnum::Edit, CanvasExtensionModeEnum::Build], $second_extension->getModes());
    self::assertSame('0.1', $second_extension->getApiVersion());
  }

  public function testPageExtensionType(): void {
    $this->enableModules(['canvas_test_extension_page']);

    /** @var \Drupal\canvas\Extension\CanvasExtensionPluginManager $extension_manager */
    $extension_manager = $this->container->get(CanvasExtensionPluginManager::class);
    $definitions = $extension_manager->getDefinitions();
    $this->assertArrayHasKey('canvas_test_page', $definitions);

    $module_location = $this->getModulePath('canvas_test_extension_page');
    /** @var \Drupal\canvas\Extension\CanvasExtensionInterface $page_extension */
    $page_extension = $definitions['canvas_test_page'];
    self::assertSame('Test Page Extension', $page_extension->label());
    self::assertSame('A full-page extension for testing the page extension type', $page_extension->getDescription());
    self::assertSame(CanvasExtensionTypeEnum::Page, $page_extension->getType());
    // No modes are declared: a page extension appears in Edit.
    self::assertSame([CanvasExtensionModeEnum::Edit], $page_extension->getModes());
    self::assertSame('/' . $module_location . '/index.html', $page_extension->getUrl());
    self::assertSame('/' . $module_location . '/icon.svg', $page_extension->getIcon());
    self::assertSame('1.0', $page_extension->getApiVersion());

    // A definition cached before modes existed falls back to the defaults.
    $stale_definition = $page_extension->getPluginDefinition();
    \assert(\is_array($stale_definition));
    unset($stale_definition['modes']);
    $stale_extension = new CanvasExtension([], 'canvas_test_page', $stale_definition);
    self::assertSame([CanvasExtensionModeEnum::Edit], $stale_extension->getModes());
  }

  #[DataProvider('providerInvalidDefinitions')]
  public function testInvalidDefinitions(string $module, string $exceptionMessage): void {
    $this->enableModules([$module]);

    $this->expectException(ExtensionValidationException::class);
    $this->expectExceptionMessage($exceptionMessage);

    /** @var \Drupal\canvas\Extension\CanvasExtensionPluginManager $extension_manager */
    $extension_manager = $this->container->get(CanvasExtensionPluginManager::class);
    $extension_manager->getDefinitions();
  }

  public static function providerInvalidDefinitions(): \Generator {
    yield 'Invalid Icon' => [
      'canvas_test_extension_invalid_icon',
      'The extension canvas_test_extension_invalid_icon in module canvas_test_extension_invalid_icon path icon cannot start with "/". Use an absolute url or a path relative to your module info.yml file.',
    ];
    yield 'Invalid URL' => [
      'canvas_test_extension_invalid_url',
      'The extension canvas_test_extension_invalid_url in module canvas_test_extension_invalid_url path url cannot start with "/". Use an absolute url or a path relative to your module info.yml file.',
    ];
    yield 'No version' => [
      'canvas_test_extension_invalid_version',
      'The extension canvas_test_extension_invalid_version in module canvas_test_extension_invalid_version must define its api_version.',
    ];
    yield 'Unknown mode' => [
      'canvas_test_extension_invalid_mode',
      'The extension canvas_test_extension_invalid_mode in module canvas_test_extension_invalid_mode has an unknown mode "design". Use "edit", "build" or both.',
    ];

  }

}
