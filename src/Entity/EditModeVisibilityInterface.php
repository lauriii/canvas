<?php

declare(strict_types=1);

namespace Drupal\canvas\Entity;

use Drupal\canvas\ClientSideRepresentation;
use Drupal\Core\Config\Entity\ConfigEntityInterface;

/**
 * A Library item that site builders can hide from the Canvas UI's Edit mode.
 *
 * Site builders choose which components and patterns page editors are offered
 * in Edit mode: its Library and the "Start from a pattern" list. This is the
 * "Edit-mode kit". It only guides the UI: it is not an access control
 * mechanism, and the HTTP API keeps listing and accepting hidden items.
 *
 * An item's visibility resolves in this order:
 * 1. the item's own setting, if any;
 * 2. the setting of the Folder that holds it, if any;
 * 3. the default of its source, which can also say that the item is never
 *    offered in Edit mode (for example, page template components).
 *
 * The setting is not versioned: changing it never creates a new Component
 * version, and it can change while a Pattern has a pending auto-save draft.
 *
 * @see \Drupal\canvas\Entity\EditModeVisibility::resolve()
 * @see \Drupal\canvas\Entity\EditModeVisibilityTrait
 * @see \Drupal\canvas\Entity\Folder::getHiddenInEditMode()
 * @see \Drupal\canvas\AutoSave\AutoSaveManager::onCanvasConfigEntitySave()
 * @see docs/user/src/content/docs/guides/edit-and-build.mdx
 *
 * @internal
 */
interface EditModeVisibilityInterface extends ConfigEntityInterface, FolderItemInterface {

  /**
   * The config entity property that stores the setting.
   *
   * Also used by Folders.
   */
  public const string PROPERTY = 'hidden_in_edit_mode';

  /**
   * The key of the setting in the client-side representation.
   *
   * Also used by Folders.
   */
  public const string CLIENT_SIDE_KEY = 'hiddenInEditMode';

  /**
   * Gets this item's own setting.
   *
   * @return bool|null
   *   TRUE if hidden in Edit mode, FALSE if shown, NULL if it follows its
   *   Folder or source default.
   */
  public function getHiddenInEditMode(): ?bool;

  /**
   * Sets this item's own setting.
   *
   * @param bool|null $hidden
   *   TRUE to hide this item in Edit mode, FALSE to show it, NULL to follow
   *   its Folder or source default.
   *
   * @return $this
   */
  public function setHiddenInEditMode(?bool $hidden): static;

  /**
   * Gets whether this item is offered in Edit mode when nobody chose.
   */
  public function getDefaultEditModeVisibility(): EditModeDefaultEnum;

  /**
   * Resolves whether this item is offered in Edit mode, and why.
   */
  public function resolveEditModeVisibility(): EditModeVisibility;

  /**
   * Adds the setting and the resolved visibility to a client representation.
   *
   * @param \Drupal\canvas\ClientSideRepresentation $representation
   *   The item's client-side representation.
   *
   * @return \Drupal\canvas\ClientSideRepresentation
   *   The representation with `hiddenInEditMode` and `editModeVisibility`, and
   *   the cacheability of the Folders it was resolved from.
   */
  public function withEditModeVisibility(ClientSideRepresentation $representation): ClientSideRepresentation;

}
