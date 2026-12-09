<?php

declare(strict_types=1);

namespace Drupal\canvas\Entity;

/**
 * Whether a Library item is offered in the UI's Edit mode when nobody chose.
 *
 * Applies when neither the item nor its Folder has a setting. Its source
 * decides it: most items are shown, Drupal's "System" blocks are hidden, and
 * items that only make sense in page templates are never offered in Edit mode,
 * whatever the item or its Folder says.
 *
 * @see \Drupal\canvas\Entity\EditModeVisibilityInterface
 * @see \Drupal\canvas\ComponentSource\ComponentSourceInterface::getDefaultEditModeVisibility()
 *
 * @internal
 */
enum EditModeDefaultEnum: string {

  case Shown = 'shown';
  case Hidden = 'hidden';
  case Never = 'never';

}
