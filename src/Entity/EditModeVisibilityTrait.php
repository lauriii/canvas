<?php

declare(strict_types=1);

namespace Drupal\canvas\Entity;

use Drupal\canvas\ClientSideRepresentation;

/**
 * Implements EditModeVisibilityInterface.
 *
 * The `hidden_in_edit_mode` key is optional in config: it is only stored when
 * set (TRUE or FALSE), so existing config needs no update and stays unchanged.
 * Classes using this trait must list `hidden_in_edit_mode` in their
 * `config_export`, implement ::getDefaultEditModeVisibility(), and call
 * ::omitUnsetEditModeVisibility() from ::toArray().
 *
 * @see \Drupal\canvas\Entity\EditModeVisibilityInterface
 *
 * @internal
 */
trait EditModeVisibilityTrait {

  /**
   * Whether this item is hidden from the Canvas UI's Edit mode, if set.
   *
   * Named after its config key, as config entity properties are.
   *
   * @var bool|null
   */
  // phpcs:ignore Drupal.NamingConventions.ValidVariableName.LowerCamelName
  protected ?bool $hidden_in_edit_mode = NULL;

  /**
   * {@inheritdoc}
   */
  public function getHiddenInEditMode(): ?bool {
    return $this->hidden_in_edit_mode;
  }

  /**
   * {@inheritdoc}
   */
  public function setHiddenInEditMode(?bool $hidden): static {
    // Use ::set(), so that subclasses' guards apply, such as only changing the
    // active version of a Component.
    $this->set(EditModeVisibilityInterface::PROPERTY, $hidden);
    return $this;
  }

  /**
   * {@inheritdoc}
   */
  public function resolveEditModeVisibility(): EditModeVisibility {
    $folder = $this->isNew() ? NULL : Folder::loadByItemAndConfigEntityTypeId((string) $this->id(), $this->getEntityTypeId());
    return EditModeVisibility::resolve(
      $this->hidden_in_edit_mode,
      $folder?->getHiddenInEditMode(),
      $this->getDefaultEditModeVisibility(),
    );
  }

  /**
   * {@inheritdoc}
   */
  public function withEditModeVisibility(ClientSideRepresentation $representation): ClientSideRepresentation {
    $values = $representation->values + [
      EditModeVisibilityInterface::CLIENT_SIDE_KEY => $this->hidden_in_edit_mode,
      EditModeVisibility::CLIENT_SIDE_KEY => $this->resolveEditModeVisibility()->toClientSide(),
    ];
    // Moving the item to another Folder, or changing a Folder's setting,
    // changes the resolved visibility.
    $folder_list_cache_tags = \Drupal::entityTypeManager()->getDefinition(Folder::ENTITY_TYPE_ID)->getListCacheTags();
    return ClientSideRepresentation::create($values, $representation->preview)
      ->addCacheableDependency($representation)
      ->addCacheTags($folder_list_cache_tags);
  }

  /**
   * Omits the `hidden_in_edit_mode` key when it is not set.
   *
   * @param array $properties
   *   The exported properties.
   *
   * @return array
   *   The exported properties, without `hidden_in_edit_mode` unless it is set.
   */
  protected static function omitUnsetEditModeVisibility(array $properties): array {
    if (($properties[EditModeVisibilityInterface::PROPERTY] ?? NULL) === NULL) {
      unset($properties[EditModeVisibilityInterface::PROPERTY]);
    }
    return $properties;
  }

}
