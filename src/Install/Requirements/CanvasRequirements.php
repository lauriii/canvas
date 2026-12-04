<?php

declare(strict_types=1);

namespace Drupal\canvas\Install\Requirements;

use Drupal\Core\Extension\InstallRequirementsInterface;
use Drupal\Core\Extension\ModuleHandlerInterface;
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

    // Check if JSON:API module is enabled.
    // @todo Remove when https://www.drupal.org/project/drupal/issues/3472008 is fixed in Drupal core.
    $json_api_enabled = \Drupal::service(ModuleHandlerInterface::class)->moduleExists('jsonapi');
    if ($json_api_enabled) {
      $severity = RequirementSeverity::Warning;
      // Check if PHP assertions are enabled and update the severity.
      // \assert() only evaluates its expression when assertions are enabled,
      // so only then does the assignment inside it set this to FALSE. The
      // negation keeps the assertion itself from failing.
      // @see \Drupal\canvas\EventSubscriber\ApiMessageValidatorBase::isProd()
      $assertions_disabled = TRUE;
      // @phpstan-ignore-next-line booleanNot.alwaysTrue
      \assert(!($assertions_disabled = FALSE));
      // @phpstan-ignore-next-line booleanNot.alwaysTrue function.alreadyNarrowedType
      if (!$assertions_disabled) {
        $severity = RequirementSeverity::Error;
      }
      $requirements['canvas'] = [
        'title' => new TranslatableMarkup('Drupal Canvas'),
        'description' => new TranslatableMarkup("Drupal Canvas requires the <code>justinrainbow/json-schema</code> library which may impact site performance when the JSON:API module is installed and PHP assertions are enabled. See <a href=':url'>:url</a> for more information.", [':url' => 'https://www.drupal.org/project/drupal/issues/3472008']),
        'severity' => $severity,
      ];
    }

    return $requirements;
  }

}
