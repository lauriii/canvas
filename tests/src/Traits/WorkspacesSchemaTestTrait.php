<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Traits;

use Drupal\canvas\Entity\AutoSaveDraftMarker;

/**
 * Provisions the Workspaces schemas in kernel tests.
 *
 * Workspaces hooks into every entity save, so its schemas must exist as on
 * an installed site before a test saves anything.
 *
 * @see canvas_install()
 */
trait WorkspacesSchemaTestTrait {

  /**
   * Installs the Workspaces entity schema and association tables.
   */
  protected function installWorkspacesSchema(): void {
    $this->installEntitySchema('workspace');
    $this->installSchema('workspaces', ['workspace_association', 'workspace_association_revision']);
    // Config drafts get a tracked marker; the first auto-save needs its table.
    $this->installEntitySchema(AutoSaveDraftMarker::ENTITY_TYPE_ID);
  }

  /**
   * Creates the Main workspace the way canvas_install() does.
   *
   * Every entity save resolves the active workspace, and with none active that
   * is Main, so it must exist before a test saves anything.
   *
   * @see \Drupal\canvas\AutoSave\AutoSaveManager::activeWorkspaceId()
   */
  protected function createAutoSaveWorkspace(): void {
    \Drupal::moduleHandler()->loadInclude('canvas', 'install');
    _canvas_ensure_auto_save_workspace();
  }

}
