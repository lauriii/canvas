<?php

declare(strict_types=1);

namespace Drupal\canvas\Entity;

/**
 * Whether a Library item is offered in the UI's Edit mode, and why.
 *
 * @see \Drupal\canvas\Entity\EditModeVisibilityInterface::resolveEditModeVisibility()
 *
 * @internal
 */
final readonly class EditModeVisibility {

  /**
   * The key of the resolved visibility in the client-side representation.
   */
  public const string CLIENT_SIDE_KEY = 'editModeVisibility';

  private function __construct(
    public bool $hidden,
    public EditModeVisibilityOriginEnum $origin,
    public EditModeDefaultEnum $default,
  ) {}

  /**
   * Resolves an item's visibility: item, then Folder, then source default.
   *
   * Items whose source default is "never" are never offered, whatever the item
   * or its Folder says.
   *
   * @param bool|null $item
   *   The item's own setting: TRUE to hide it, FALSE to show it, NULL to
   *   follow its Folder.
   * @param bool|null $folder
   *   The setting of the Folder that holds the item, if any: TRUE to hide its
   *   items, FALSE to show them, NULL to follow their source defaults.
   * @param \Drupal\canvas\Entity\EditModeDefaultEnum $default
   *   The default of the item's source.
   */
  public static function resolve(?bool $item, ?bool $folder, EditModeDefaultEnum $default): self {
    return match (TRUE) {
      $default === EditModeDefaultEnum::Never => new self(TRUE, EditModeVisibilityOriginEnum::Default, $default),
      $item !== NULL => new self($item, EditModeVisibilityOriginEnum::Item, $default),
      $folder !== NULL => new self($folder, EditModeVisibilityOriginEnum::Folder, $default),
      default => new self($default === EditModeDefaultEnum::Hidden, EditModeVisibilityOriginEnum::Default, $default),
    };
  }

  /**
   * The client-side representation: `EditModeVisibility` in openapi.yml.
   *
   * @return array{hidden: bool, from: string, default: string}
   */
  public function toClientSide(): array {
    return [
      'hidden' => $this->hidden,
      'from' => $this->origin->value,
      'default' => $this->default->value,
    ];
  }

}
