<?php

declare(strict_types=1);

namespace Drupal\canvas\Hook;

use Drupal\canvas\Health\HealthCheck;
use Drupal\canvas\Health\HealthRecords;
use Drupal\canvas\Install\Requirements\CanvasRequirements;
use Drupal\Core\Datetime\DateFormatterInterface;
use Drupal\Core\Extension\Requirement\RequirementSeverity;
use Drupal\Core\Hook\Attribute\Hook;
use Drupal\Core\StringTranslation\StringTranslationTrait;

/**
 * Runtime requirements for Drupal Canvas.
 *
 * @see \Drupal\canvas\Install\Requirements\CanvasRequirements
 * @see \Drupal\canvas\Hook\UpdateHooks::updateRequirements()
 *
 * @internal
 */
final class RequirementsHooks {

  use StringTranslationTrait;

  public function __construct(
    private readonly HealthRecords $healthRecords,
    private readonly DateFormatterInterface $dateFormatter,
  ) {}

  /**
   * Implements hook_runtime_requirements().
   *
   * Reports the install time requirements again, and Canvas' data health.
   */
  #[Hook('runtime_requirements')]
  public function runtimeRequirements(): array {
    $requirements = CanvasRequirements::getRequirements();
    $requirements['canvas_data_health'] = $this->dataHealthRequirement();
    return $requirements;
  }

  /**
   * Builds the 'canvas_data_health' requirement.
   *
   * @return array
   *   A single hook_runtime_requirements() entry.
   */
  private function dataHealthRequirement(): array {
    // Risk-kind checks (auto-save) are excluded: drafts are allowed to be
    // invalid, so they must not surface as invalid site data here.
    $health_checks = \array_filter(HealthCheck::dataChecks(), static fn (HealthCheck $check): bool => !$check->findingsAreRisks());
    $summary = $this->healthRecords->getSummary(\array_values($health_checks));

    $requirement = ['title' => $this->t('Drupal Canvas data health')];

    if ($summary['total_items'] === 0) {
      $requirement['value'] = $this->t('Not yet checked');
      $requirement['description'] = $this->t('Canvas has not checked any data yet. It is checked incrementally on cron, or run <code>vendor/bin/dr canvas:doctor --all-checks</code> to check everything immediately.');
      $requirement['severity'] = RequirementSeverity::Info;
      return $requirement;
    }

    if ($summary['problem_items'] > 0) {
      $requirement['value'] = $this->t('@n of @t checked data item(s) invalid', [
        '@n' => $summary['problem_items'],
        '@t' => $summary['total_items'],
      ]);
      $requirement['description'] = $summary['last_checked_at'] !== NULL
        ? $this->t('As of @date. Run <code>vendor/bin/dr canvas:doctor --all-checks --details</code> for more information.', ['@date' => $this->dateFormatter->format($summary['last_checked_at'])])
        : $this->t('Run <code>vendor/bin/dr canvas:doctor --all-checks --details</code> for more information.');
      $requirement['severity'] = RequirementSeverity::Warning;
      return $requirement;
    }

    $requirement['value'] = $this->t('All @t checked data items valid', ['@t' => $summary['total_items']]);
    $requirement['description'] = $summary['last_checked_at'] !== NULL
      ? $this->t('As of @date.', ['@date' => $this->dateFormatter->format($summary['last_checked_at'])])
      : '';
    $requirement['severity'] = RequirementSeverity::OK;
    return $requirement;
  }

}
