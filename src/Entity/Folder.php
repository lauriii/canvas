<?php

declare(strict_types=1);

namespace Drupal\canvas\Entity;

use Drupal\canvas\ClientSideRepresentation;
use Drupal\canvas\EntityHandlers\ContentCreatorVisibleCanvasConfigEntityAccessControlHandler;
use Drupal\Core\Cache\RefinableCacheableDependencyInterface;
use Drupal\Core\Config\Entity\ConfigEntityBase;
use Drupal\Core\Entity\Attribute\ConfigEntityType;
use Drupal\Core\Entity\Query\QueryInterface;
use Drupal\Core\StringTranslation\TranslatableMarkup;

#[ConfigEntityType(
  id: self::ENTITY_TYPE_ID,
  label: new TranslatableMarkup('Folder'),
  label_singular: new TranslatableMarkup('folder'),
  label_plural: new TranslatableMarkup('folders'),
  label_collection: new TranslatableMarkup('Folders'),
  admin_permission: self::ADMIN_PERMISSION,
  handlers: [
    'access' => ContentCreatorVisibleCanvasConfigEntityAccessControlHandler::class,
  ],
  entity_keys: [
    'id' => 'uuid',
    'label' => 'name',
    'weight' => 'weight',
  ],
  config_export: [
    'name',
    'configEntityTypeId',
    'weight',
    'items',
    'hidden_in_edit_mode',
  ],
  constraints: [
    'ImmutableProperties' => [
      'properties' => [
        'uuid',
        'configEntityTypeId',
      ],
    ],
  ],
  additional: [
    // The client-side representation uses `id` as the identifier, not `uuid`.
    // @see ::normalizeForClientSide()
    'canvas_client_id_key' => 'id',
  ],
)]
final class Folder extends ConfigEntityBase implements CanvasHttpApiEligibleConfigEntityInterface {

  public const string ENTITY_TYPE_ID = 'folder';
  public const string ADMIN_PERMISSION = 'administer folders';

  protected string $name;
  protected string $configEntityTypeId;
  protected int $weight = 0;
  protected array $items = [];

  /**
   * Whether this Folder's items are hidden in the UI's Edit mode, if set.
   *
   * Named after its config key, as config entity properties are. Only stored
   * when set. Not versioned, like the setting of the items themselves.
   *
   * @var bool|null
   *
   * @see \Drupal\canvas\Entity\EditModeVisibilityInterface
   */
  // phpcs:ignore Drupal.NamingConventions.ValidVariableName.LowerCamelName
  protected ?bool $hidden_in_edit_mode = NULL;

  public function id(): ?string {
    return $this->uuid();
  }

  public function normalizeForClientSide(): ClientSideRepresentation {
    return ClientSideRepresentation::create(
      values: [
        'name' => $this->label(),
        'id' => $this->uuid(),
        'type' => $this->configEntityTypeId,
        'weight' => $this->weight,
        'items' => $this->items,
        EditModeVisibilityInterface::CLIENT_SIDE_KEY => $this->hidden_in_edit_mode,
      ],
      preview: NULL,
    )->addCacheableDependency($this);
  }

  public static function createFromClientSide(array $data): static {
    $data['configEntityTypeId'] = $data['type'];
    unset($data['id']);
    unset($data['type']);
    return static::create(self::mapEditModeVisibilityFromClientSide($data));
  }

  public function updateFromClientSide(array $data): void {
    unset($data['id']);
    unset($data['type']);
    foreach (self::mapEditModeVisibilityFromClientSide($data) as $key => $value) {
      $this->set($key, $value);
    }
  }

  /**
   * Maps the client-side `hiddenInEditMode` key to its config property.
   */
  private static function mapEditModeVisibilityFromClientSide(array $data): array {
    if (\array_key_exists(EditModeVisibilityInterface::CLIENT_SIDE_KEY, $data)) {
      $hidden = $data[EditModeVisibilityInterface::CLIENT_SIDE_KEY];
      $data[EditModeVisibilityInterface::PROPERTY] = $hidden === NULL ? NULL : (bool) $hidden;
      unset($data[EditModeVisibilityInterface::CLIENT_SIDE_KEY]);
    }
    return $data;
  }

  /**
   * Gets whether this Folder's items are hidden in the UI's Edit mode.
   *
   * Applies to the items that have no setting of their own. Only meaningful
   * for Folders of items that implement EditModeVisibilityInterface.
   *
   * @return bool|null
   *   TRUE if its items are hidden, FALSE if they are shown, NULL if each
   *   follows its source default.
   *
   * @see \Drupal\canvas\Entity\EditModeVisibilityInterface
   */
  public function getHiddenInEditMode(): ?bool {
    return $this->hidden_in_edit_mode;
  }

  /**
   * Sets whether this Folder's items are hidden in the UI's Edit mode.
   *
   * @param bool|null $hidden
   *   TRUE to hide its items, FALSE to show them, NULL to let each follow its
   *   source default. Items with a setting of their own keep it.
   *
   * @return $this
   */
  public function setHiddenInEditMode(?bool $hidden): static {
    $this->set(EditModeVisibilityInterface::PROPERTY, $hidden);
    return $this;
  }

  /**
   * {@inheritdoc}
   */
  public function toArray(): array {
    $properties = parent::toArray();
    // Only stored when set, so existing config needs no update.
    if (($properties[EditModeVisibilityInterface::PROPERTY] ?? NULL) === NULL) {
      unset($properties[EditModeVisibilityInterface::PROPERTY]);
    }
    return $properties;
  }

  public static function refineListQuery(QueryInterface &$query, RefinableCacheableDependencyInterface $cacheability): void {
    // Nothing to do.
  }

  public static function loadByNameAndConfigEntityTypeId(string $name, string $configEntityTypeId): self|NULL {
    $results = \Drupal::entityTypeManager()->getStorage(self::ENTITY_TYPE_ID)->loadByProperties([
      'name' => $name,
      'configEntityTypeId' => $configEntityTypeId,
    ]);
    // @phpstan-ignore return.type
    return !empty($results) ? reset($results) : NULL;
  }

  public static function loadByItemAndConfigEntityTypeId(string $item_id, string $configEntityTypeId): ?self {
    $query = \Drupal::entityTypeManager()->getStorage(self::ENTITY_TYPE_ID)
      ->getQuery()
      ->condition('configEntityTypeId', $configEntityTypeId)
      ->condition('items.*', $item_id)
      ->accessCheck(FALSE);
    $ids = $query->execute();
    return match (count($ids)) {
      0 => NULL,
      1 => self::load(reset($ids)),
      default => throw new \RuntimeException('It is impossible for an item to exist in multiple Folders.'),
    };
  }

  public function addItems(array $new_item_ids): self {
    $items_in_folder = $this->get('items');
    $new_items = array_unique([...$items_in_folder, ...$new_item_ids]);
    $this->set('items', array_values($new_items));
    return $this;
  }

  public function removeItem(string $remove_id): self {
    $items_in_folder = $this->get('items');
    $new_items = array_values(array_filter($items_in_folder, fn($item) => $item !== $remove_id));
    $this->set('items', $new_items);
    return $this;
  }

  /**
   * {@inheritdoc}
   */
  public function calculateDependencies(): static {
    parent::calculateDependencies();
    // Each item is the ID of a config entity of type $this->configEntityTypeId.
    // Declare an explicit config dependency so that core's dependency removal
    // machinery calls ::onDependencyRemoval() when any item is deleted.
    $prefix = 'canvas.' . $this->configEntityTypeId;
    foreach ($this->items as $item_id) {
      $this->addDependency('config', $prefix . '.' . $item_id);
    }
    return $this;
  }

  /**
   * {@inheritdoc}
   *
   * Removes any items from this Folder whose config entities are being deleted.
   * This covers all FolderItemInterface types (Component, JavaScriptComponent,
   * Pattern, etc.) without each of them needing their own preDelete hook.
   */
  public function onDependencyRemoval(array $dependencies): bool {
    $prefix = 'canvas.' . $this->configEntityTypeId . '.';
    $removed_ids = [];
    foreach (\array_keys($dependencies['config'] ?? []) as $config_name) {
      if (\is_string($config_name) && str_starts_with($config_name, $prefix)) {
        $removed_ids[] = substr($config_name, strlen($prefix));
      }
    }
    if (empty($removed_ids)) {
      return parent::onDependencyRemoval($dependencies);
    }
    $this->items = array_values(array_diff($this->items, $removed_ids));
    parent::onDependencyRemoval($dependencies);
    return TRUE;
  }

}
