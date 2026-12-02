<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel;

use Drupal\Component\Serialization\Yaml;
use Drupal\Component\Utility\NestedArray;
use Drupal\Core\Asset\LibraryDiscoveryParser;
use Drupal\Core\Extension\ExtensionPathResolver;
use Drupal\Core\Extension\ThemeInstallerInterface;
use Drupal\Core\Theme\ThemeInitializationInterface;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;

/**
 * Tests Media Libraries Build.
 *
 * @legacy-covers \Drupal\canvas\Hook\LibraryHooks::libraryInfoBuild
 */
#[RunTestsInSeparateProcesses]
#[Group('canvas')]
final class MediaLibrariesBuildTest extends CanvasKernelTestBase {

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    \Drupal::service(ThemeInstallerInterface::class)->install(['claro', 'olivero', 'canvas_stark']);
    $this->config('system.theme')->set('default', 'olivero')->set('admin', 'claro')->save();
  }

  /**
   * Tests \Drupal\canvas\Hook\LibraryHooks::libraryInfoBuild().
   */
  public function testLibraryBuild(): void {
    // Set olivero as the default theme.
    \Drupal::theme()->setActiveTheme(\Drupal::service(ThemeInitializationInterface::class)->initTheme('olivero'));

    $discovered = $this->container->get(LibraryDiscoveryParser::class)->buildByExtension('canvas');
    self::assertArrayHasKey('canvas.drupal.dialog', $discovered);
    self::assertArrayHasKey('canvas.drupal.ajax', $discovered);
    self::assertArrayHasKey('canvas.scoped.admin.css', $discovered);
    // Canvas equivalent dependencies for core/drupal.ajax.
    self::assertArrayHasKey('canvas.jquery', $discovered);
    self::assertArrayHasKey('canvas.internal.jquery_ui', $discovered);
    self::assertArrayHasKey('canvas.drupal', $discovered);
    self::assertArrayHasKey('canvas.drupalSettings', $discovered);
    self::assertArrayHasKey('canvas.drupal.displace', $discovered);
    self::assertArrayHasKey('canvas.drupal.announce', $discovered);
    self::assertArrayHasKey('canvas.once', $discovered);
    self::assertArrayHasKey('canvas.drupal.jquery.position', $discovered);
    self::assertArrayHasKey('canvas.tabbable', $discovered);

    $claro_path = $this->container->get(ExtensionPathResolver::class)->getPath('theme', 'claro');
    $dialog = $discovered['canvas.drupal.dialog'];
    // Canvas's dialog library should include dependencies from the admin theme's
    // libraries extend.
    // @see claro.info.yml
    self::assertContains('claro/claro.drupal.dialog', $dialog['dependencies']);
    self::assertContains('claro/ajax', $dialog['dependencies']);
    self::assertContains('claro/progress', $dialog['dependencies']);
    // Existing dependency.
    self::assertContains('core/drupalSettings', $dialog['dependencies']);
    // Canvas specific versions.
    self::assertContains('canvas/canvas.jquery', $dialog['dependencies']);
    self::assertContains('canvas/canvas.internal.jquery_ui', $dialog['dependencies']);
    self::assertContains('canvas/canvas.drupal', $dialog['dependencies']);
    self::assertContains('canvas/canvas.drupalSettings', $dialog['dependencies']);
    self::assertContains('canvas/canvas.drupal.displace', $dialog['dependencies']);
    self::assertContains('canvas/canvas.once', $dialog['dependencies']);
    self::assertContains('canvas/canvas.drupal.jquery.position', $dialog['dependencies']);
    self::assertContains('canvas/canvas.tabbable', $dialog['dependencies']);

    $ajax = $discovered['canvas.drupal.ajax'];
    // Canvas's drupal ajax should include CSS from the admin theme's overrides.
    // @see claro.info.yml
    self::assertContains(\sprintf('%s/css/components/ajax-progress.module.css', $claro_path), \array_column($ajax['css'], 'data'));
    // Canvas specific versions of dependencies.
    self::assertContains('canvas/canvas.once', $ajax['dependencies']);
    self::assertContains('canvas/canvas.tabbable', $ajax['dependencies']);
    self::assertContains('canvas/canvas.drupal.progress', $ajax['dependencies']);
    self::assertContains('canvas/canvas.loadjs', $ajax['dependencies']);
    self::assertContains('canvas/canvas.drupal.announce', $ajax['dependencies']);
    // Olivero brings in a dependency on core/drupal.message for drupal.ajax but
    // we want to make sure that is removed.
    self::assertNotContains('core/drupal.message', $ajax['dependencies']);
    // But the JS should still be present.
    self::assertContains('core/misc/message.js', \array_column($ajax['js'], 'data'));
    $claro_libraries = \file_get_contents(\sprintf('%s/%s/claro.libraries.yml', $this->root, $claro_path));
    self::assertNotFalse($claro_libraries);
    $parsed = Yaml::decode($claro_libraries);

    $group_css_ids = [
      'component' => CSS_COMPONENT,
      'base' => CSS_BASE,
      'layout' => CSS_LAYOUT,
      'state' => CSS_STATE,
      'theme' => CSS_THEME,
    ];
    self::assertArrayHasKey('global-styling', $parsed);
    self::assertArrayHasKey('css', $parsed['global-styling']);

    // Drupal Core 11.3.4 moves `variables.css` to the `claro/variables` library
    // which its `global-styling` library depends on. This is needed to support
    // < 11.3.4 testing.
    $grouped_items = $parsed['global-styling']['css'];
    if (isset($parsed['variables'])) {
      self::assertArrayHasKey('variables', $parsed);
      self::assertArrayHasKey('css', $parsed['variables']);
      $grouped_items = NestedArray::mergeDeep($grouped_items, $parsed['variables']['css']);
    }

    // Core's library parser keys the CSS files of a library by path. A file
    // that is listed under several groups is in the library once: at the
    // position of its first listing, with the weight of the last group that
    // lists it. Drupal 11.5's Claro lists `css/components/button.css` twice.
    // Core will not fix that: Drupal 12 removed Claro from core.
    // @see \Drupal\Core\Asset\LibraryDiscoveryParser::buildByExtension()
    // @see https://www.drupal.org/i/3584639
    // @todo Remove `$group_id_by_path` and expect each group's own files again once Canvas requires Drupal 12.
    $group_id_by_path = [];
    foreach ($grouped_items as $group_id => $group) {
      foreach (\array_keys($group) as $path) {
        $group_id_by_path[$path] = $group_id;
      }
    }

    foreach (\array_keys($grouped_items) as $group_id) {
      \assert(\array_key_exists($group_id, $group_css_ids));
      $expected = \array_map(static fn (string|int $path) => \sprintf('./%s/%s', $claro_path, $path), \array_keys($group_id_by_path, $group_id, TRUE));
      $group_items = \array_filter($discovered['canvas.scoped.admin.css']['css'], static fn(array $item) => $item['weight'] === $group_css_ids[$group_id]);
      $actual = \array_column($group_items, 'data');
      self::assertEquals($expected, $actual);
    }

    $announce = $discovered['canvas.drupal.announce'];
    self::assertContains('canvas/canvas.drupal.debounce', $announce['dependencies']);
  }

}
