<?php

declare(strict_types=1);

namespace Drupal\canvas\Entity;

/**
 * Where a Library item's visibility in the UI's Edit mode was resolved from.
 *
 * @see \Drupal\canvas\Entity\EditModeVisibility::resolve()
 *
 * @internal
 */
enum EditModeVisibilityOriginEnum: string {

  // The item's own setting.
  case Item = 'item';
  // The setting of the Folder that holds the item.
  case Folder = 'folder';
  // The default of the item's source.
  case Default = 'default';

}
