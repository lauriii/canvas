<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Functional;

use Drupal\editor\Entity\Editor;
use Drupal\filter\Entity\FilterFormat;
use Drupal\image\Entity\ImageStyle;
use Drupal\Tests\BrowserTestBase;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;

/**
 * Tests installing Canvas via a recipe, at site install time.
 */
#[Group('canvas')]
#[RunTestsInSeparateProcesses]
final class InstallerTest extends BrowserTestBase {

  /**
   * {@inheritdoc}
   */
  protected $defaultTheme = 'stark';

  /**
   * {@inheritdoc}
   */
  protected function installParameters(): array {
    $parameters = parent::installParameters();
    $parameters['parameters']['recipe'] = __DIR__ . '/../../fixtures/recipes/test_install';
    return $parameters;
  }

  public function testCanvasCanBeInstalledByRecipe(): void {
    // Installing Drupal, during test set-up, applies the recipe through the
    // batch path. The recipe installs Canvas without importing its config, so
    // Canvas creates the config it references by ID.
    // @see \Drupal\canvas\RequiredConfig
    foreach (['canvas_html_block', 'canvas_html_inline'] as $format) {
      $this->assertInstanceOf(FilterFormat::class, FilterFormat::load($format));
      $this->assertInstanceOf(Editor::class, Editor::load($format));
    }
    foreach (['canvas_avatar', 'canvas_parametrized_width'] as $image_style) {
      $this->assertInstanceOf(ImageStyle::class, ImageStyle::load($image_style));
    }
  }

}
