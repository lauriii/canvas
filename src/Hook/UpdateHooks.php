<?php

declare(strict_types=1);

namespace Drupal\canvas\Hook;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\CanvasConfigUpdater;
use Drupal\Core\Config\ConfigInstallerInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Extension\Requirement\RequirementSeverity;
use Drupal\Core\Hook\Attribute\Hook;
use Drupal\Core\KeyValueStore\KeyValueFactoryInterface;
use Drupal\Core\StringTranslation\StringTranslationTrait;
use Drupal\field\Entity\FieldConfig;

final class UpdateHooks {

  use StringTranslationTrait;

  public function __construct(
    private readonly CanvasConfigUpdater $configUpdater,
    private readonly ConfigInstallerInterface $configInstaller,
    private readonly KeyValueFactoryInterface $keyValueFactory,
    private readonly EntityTypeManagerInterface $entityTypeManager,
  ) {
  }

  #[Hook('field_config_presave')]
  public function fieldConfigPreSave(FieldConfig $field): void {
    $this->configUpdater->updateConfigEntityWithComponentTreeInputs($field);
    $this->configUpdater->updateConfigEntityWithComponentTreeInputsAsArrays($field);
    $this->configUpdater->updateConfigEntityBlockLabelDisplay($field);
    // We might need to update dependencies even on import.
    // @see \canvas_post_update_0002_intermediate_component_dependencies_in_field_config_component_trees
    if ($this->configInstaller->isSyncing()) {
      if ($this->configUpdater->needsIntermediateDependenciesComponentUpdate($field)) {
        $field->calculateDependencies();
      }
    }
  }

  /**
 * Implements hook_update_requirements().
 *
 * Reports Canvas-specific requirements before database updates.
 *
 * @see ::legacyAutoSaveKeysOfDeletedOwners()
 */
  #[Hook('update_requirements')]
  public function updateRequirements(): array {
    $requirements = [];
    // Assertions are intended for Canvas development. On sites, a failing
    // assertion can block updates for states Canvas' guardrails can handle.
    // @see https://www.drupal.org/docs/develop/drupal-apis/runtime-assertions
    $assertions_enabled = FALSE;
    // @phpstan-ignore-next-line function.alreadyNarrowedType
    \assert($assertions_enabled = TRUE);
    // @phpstan-ignore-next-line if.alwaysFalse
    if ($assertions_enabled) {
      $requirements['canvas_assertions'] = [
        'title' => $this->t('Drupal Canvas: PHP assertions'),
        'value' => $this->t('Enabled'),
        'description' => $this->t("Canvas' assertions are for Canvas development, not for sites. On sites, a failing assertion blocks database updates that Canvas' guardrails would otherwise handle safely. Disable <code>zend.assertions</code> per the <a href=':url'>runtime assertions</a> best practices.", [':url' => 'https://www.drupal.org/docs/develop/drupal-apis/runtime-assertions']),
        'severity' => RequirementSeverity::Warning,
      ];
    }
    $keys = $this->legacyAutoSaveKeysOfDeletedOwners();
    if ($keys !== []) {
      $requirements['canvas_auto_save_deleted_owner'] = [
        'title' => $this->t('Drupal Canvas: auto-save drafts of deleted users'),
        'value' => $this->formatPlural(\count($keys), '1 draft', '@count drafts'),
        'description' => $this->t('The update moves each Canvas auto-save draft into a workspace and keeps its editor. These drafts belong to user accounts that no longer exist: %keys. With the previous version of Canvas, publish or discard these drafts, then run the update again.', ['%keys' => \implode(', ', $keys)]),
        'severity' => RequirementSeverity::Error,
      ];
    }
    return $requirements;
  }

  /**
   * The keys of the 1.x auto-save drafts whose editor no longer exists.
   *
   * The update path stages each 1.x draft as a workspace revision whose
   * revision user is the editor. A deleted editor cannot be the revision user:
   * the revision would fail validation when the workspace is published.
   *
   * The 1.x store is empty once the drafts are migrated: drafts are then
   * workspace revisions, or rows in a per-workspace collection.
   *
   * @return list<string>
   *   The 1.x auto-save keys, `{type}:{id}[:{langcode}]`.
   *
   * @see \canvas_post_update_0031_migrate_auto_save_to_workspace()
   * @see \Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave::importLegacyArray()
   */
  private function legacyAutoSaveKeysOfDeletedOwners(): array {
    $owners = [];
    foreach ($this->keyValueFactory->get(AutoSaveManager::AUTO_SAVE_STORE)->getAll() as $key => $row) {
      if (\is_array($row) && isset($row['owner'])) {
        $owners[(string) $key] = (int) $row['owner'];
      }
    }
    if ($owners === []) {
      return [];
    }
    $existing = $this->entityTypeManager->getStorage('user')->getQuery()
      ->accessCheck(FALSE)
      ->condition('uid', \array_values(\array_unique($owners)), 'IN')
      ->execute();
    $existing = \array_map(\intval(...), $existing);
    return \array_keys(\array_filter($owners, static fn (int $owner): bool => !\in_array($owner, $existing, TRUE)));
  }

}
