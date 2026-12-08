<?php

declare(strict_types=1);

namespace Drupal\canvas\Entity;

/**
 * Implements EditModeVisibilityInterface.
 *
 * The `hidden_in_edit_mode` key is optional in config: it is only stored when
 * TRUE, so existing config needs no update and stays unchanged. Classes using
 * this trait must list `hidden_in_edit_mode` in their `config_export`, and
 * call ::omitDefaultEditModeVisibility() from ::toArray().
 *
 * @see \Drupal\canvas\Entity\EditModeVisibilityInterface
 *
 * @internal
 */
trait EditModeVisibilityTrait {

  /**
   * Whether this item is hidden from the Canvas UI's Edit mode.
   *
   * Named after its config key, as config entity properties are.
   *
   * @var bool
   */
  // phpcs:ignore Drupal.NamingConventions.ValidVariableName.LowerCamelName
  protected bool $hidden_in_edit_mode = FALSE;

  /**
   * {@inheritdoc}
   */
  public function isHiddenInEditMode(): bool {
    return $this->hidden_in_edit_mode;
  }

  /**
   * {@inheritdoc}
   */
  public function setHiddenInEditMode(bool $hidden): static {
    // Use ::set(), so that subclasses' guards apply, such as only changing the
    // active version of a Component.
    $this->set(EditModeVisibilityInterface::PROPERTY, $hidden);
    return $this;
  }

  /**
   * Omits the `hidden_in_edit_mode` key when it has its default value.
   *
   * @param array $properties
   *   The exported properties.
   *
   * @return array
   *   The exported properties, without `hidden_in_edit_mode` unless it is TRUE.
   */
  protected static function omitDefaultEditModeVisibility(array $properties): array {
    if (empty($properties[EditModeVisibilityInterface::PROPERTY])) {
      unset($properties[EditModeVisibilityInterface::PROPERTY]);
    }
    return $properties;
  }

}
