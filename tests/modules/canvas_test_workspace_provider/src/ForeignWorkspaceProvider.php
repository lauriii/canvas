<?php

declare(strict_types=1);

namespace Drupal\canvas_test_workspace_provider;

use Drupal\workspaces\Provider\WorkspaceProviderBase;

/**
 * A workspace provider of another module, such as a sync tool.
 *
 * Leaves access to core's permissions, like a provider that does not override
 * ::checkAccess().
 */
final class ForeignWorkspaceProvider extends WorkspaceProviderBase {

  public static function getId(): string {
    return 'canvas_test_foreign';
  }

}
