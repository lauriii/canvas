<?php

declare(strict_types=1);

namespace Drupal\canvas\Install\Requirements;

use Drupal\Core\Extension\InstallRequirementsInterface;
use Drupal\Core\Extension\Requirement\RequirementSeverity;
use Drupal\Core\Extension\ThemeHandlerInterface;
use Drupal\Core\StringTranslation\TranslatableMarkup;

/**
 * Install time requirements for Drupal Canvas.
 *
 * Core loads this file directly, before Canvas is installed. So this class
 * must not use other Canvas classes.
 *
 * @see \Drupal\canvas\Hook\RequirementsHooks::runtimeRequirements()
 * @see install_check_class_requirements()
 */
final class CanvasRequirements implements InstallRequirementsInterface {

  /**
   * {@inheritdoc}
   */
  public static function getRequirements(): array {
    $requirements = [];

    $canvas_stark_enabled = \Drupal::service(ThemeHandlerInterface::class)->themeExists('canvas_stark');
    if (!$canvas_stark_enabled) {
      $requirements['canvas_stark'] = [
        'title' => new TranslatableMarkup('Drupal Canvas Theme'),
        'description' => new TranslatableMarkup('The required theme <code>canvas_stark</code> is no longer installed due to manually modified changes to <code>core.extension</code>. The Drupal Canvas user interface will be broken without this theme. You can install it by running <code>drush theme:install canvas_stark</code>.'),
        'severity' => RequirementSeverity::Warning,
      ];
    }

    return $requirements;
  }

}
