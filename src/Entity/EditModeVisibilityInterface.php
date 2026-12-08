<?php

declare(strict_types=1);

namespace Drupal\canvas\Entity;

use Drupal\Core\Config\Entity\ConfigEntityInterface;

/**
 * A Library item that site builders can hide from the Canvas UI's Edit mode.
 *
 * Site builders choose which components and patterns page editors are offered
 * in Edit mode: its Library ("Add") and the "Start from a pattern" list. This
 * is the "Edit-mode kit". It only guides the UI: it is not an access control
 * mechanism, and the HTTP API keeps listing and accepting hidden items.
 *
 * The setting is not versioned: changing it never creates a new Component
 * version, and it can change while a Pattern has a pending auto-save draft.
 *
 * @see \Drupal\canvas\Entity\EditModeVisibilityTrait
 * @see \Drupal\canvas\AutoSave\AutoSaveManager::onCanvasConfigEntitySave()
 * @see docs/user/src/content/docs/guides/edit-and-build.mdx
 *
 * @internal
 */
interface EditModeVisibilityInterface extends ConfigEntityInterface {

  /**
   * The config entity property that stores the setting.
   */
  public const string PROPERTY = 'hidden_in_edit_mode';

  /**
   * The key of the setting in the client-side representation.
   */
  public const string CLIENT_SIDE_KEY = 'hiddenInEditMode';

  /**
   * Whether this item is hidden from the Canvas UI's Edit mode.
   */
  public function isHiddenInEditMode(): bool;

  /**
   * Sets whether this item is hidden from the Canvas UI's Edit mode.
   *
   * @param bool $hidden
   *   TRUE to hide this item in Edit mode, FALSE to offer it.
   *
   * @return $this
   */
  public function setHiddenInEditMode(bool $hidden): static;

}
