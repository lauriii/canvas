<?php

declare(strict_types=1);

namespace Drupal\canvas\AutoSave\Workspace;

/**
 * Identifies the default workspace backing Canvas auto-saves.
 *
 * The fallback when no workspace is active. Created at install, undeletable.
 */
final class AutoSaveWorkspace {

  public const string ID = 'canvas_default';

  public const string LABEL = 'Main Canvas workspace';

}
