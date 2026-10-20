<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Traits;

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
  }

}
