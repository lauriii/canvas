<?php

declare(strict_types=1);

namespace Drupal\canvas\AutoSave\Workspace;

use Drupal\workspaces\WorkspaceManagerInterface;

/**
 * Identifies the default workspace backing Canvas auto-saves.
 *
 * The fallback when no workspace is active. Created at install, undeletable.
 */
final class AutoSaveWorkspace {

  public const string ID = 'canvas_default';

  /**
   * The label people see. Code and docs call this workspace "Main".
   */
  public const string LABEL = 'Canvas drafts';

  /**
   * The workspace staging reads and writes resolve against.
   *
   * The active workspace, or `canvas_default` (self::ID) when none is
   * negotiated.
   */
  public static function stagingId(WorkspaceManagerInterface $workspaceManager): string {
    $active = $workspaceManager->getActiveWorkspace();
    return $active === NULL ? self::ID : (string) $active->id();
  }

}
