<?php

declare(strict_types=1);

namespace Drupal\canvas;

use Drupal\Core\Config\ConfigInstallerInterface;
use Drupal\Core\Config\FileStorage;
use Drupal\Core\Config\InstallStorage;
use Drupal\Core\Config\MemoryStorage;

/**
 * Creates config that Canvas references by ID and that nobody may customize.
 *
 * A recipe that installs Canvas or Canvas Personalization without importing
 * their config gets none of their config entities. Canvas code references the
 * config listed here by ID, and it is either access-locked or cannot be
 * updated or deleted, so creating it when it is missing cannot override a
 * site's choices.
 *
 * The global AssetLibrary and BrandKit are deliberately not listed: they are
 * editable, and a parent recipe may ship its own. Optional config (such as
 * `views.view.canvas_pages`) is not listed either: a recipe must import it.
 *
 * @see \Drupal\canvas\EventSubscriber\RecipeSubscriber::ensureComponentsExist()
 * @see canvas_post_update_0034_create_missing_required_config()
 * @see docs/recipes.md
 */
final class RequiredConfig {

  /**
   * The required config names, keyed by the module that ships them.
   *
   * @var array<string, list<string>>
   */
  private const array CONFIG_NAMES = [
    'canvas' => [
      // @see \Drupal\canvas\Hook\ShapeMatchingHooks::filterFormatAccess()
      'filter.format.canvas_html_block',
      'filter.format.canvas_html_inline',
      'editor.editor.canvas_html_block',
      'editor.editor.canvas_html_inline',
      // @see \Drupal\canvas\Entity\ParametrizedImageStyle
      'image.style.canvas_avatar',
      'image.style.canvas_parametrized_width',
    ],
    'canvas_personalization' => [
      // @see \Drupal\canvas_personalization\Entity\Segment::DEFAULT_ID
      'canvas_personalization.segment.default',
      'canvas.component.p13n.case',
      'canvas.component.p13n.switch',
    ],
  ];

  /**
   * Creates the required config of installed modules, if it is missing.
   *
   * Existing config is never changed. Does nothing while config is syncing.
   */
  public static function ensureExists(): void {
    $config_installer = \Drupal::service(ConfigInstallerInterface::class);
    \assert($config_installer instanceof ConfigInstallerInterface);
    if ($config_installer->isSyncing()) {
      return;
    }

    $storage = new MemoryStorage();
    $module_handler = \Drupal::moduleHandler();
    foreach (self::CONFIG_NAMES as $module => $names) {
      if (!$module_handler->moduleExists($module)) {
        continue;
      }
      $module_storage = new FileStorage($module_handler->getModule($module)->getPath() . '/' . InstallStorage::CONFIG_INSTALL_DIRECTORY);
      foreach ($module_storage->readMultiple($names) as $name => $data) {
        $storage->write($name, $data);
      }
    }
    // Core skips existing config, checks dependencies and sorts.
    $config_installer->installOptionalConfig($storage);
  }

}
