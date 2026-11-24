<?php

declare(strict_types=1);

namespace Drupal\canvas\Entity;

use Drupal\canvas\AutoSave\Workspace\AutoSaveFallbackStore;
use Drupal\canvas\Entity\Storage\AutoSaveDraftMarkerStorageSchema;
use Drupal\canvas\EntityHandlers\AutoSaveDraftMarkerAccessControlHandler;
use Drupal\Core\Entity\Attribute\ContentEntityType;
use Drupal\Core\Entity\EditorialContentEntityBase;
use Drupal\Core\Entity\EntityTypeInterface;
use Drupal\Core\Entity\Sql\SqlContentEntityStorage;
use Drupal\Core\Field\BaseFieldDefinition;
use Drupal\Core\Language\LanguageInterface;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Drupal\user\EntityOwnerInterface;
use Drupal\user\EntityOwnerTrait;
use Drupal\workspaces\Entity\Handler\DefaultWorkspaceHandler;

/**
 * A tracked marker for one Canvas config draft in one workspace.
 *
 * Config drafts live in the fallback store, which core Workspaces cannot see.
 * One marker per fallback-store key makes the draft a tracked entity, so
 * core's publish form, workspace page and delete form list and count it, and
 * other modules reading the workspace tracker see it too. The marker holds no
 * draft data: its label and changed time come from the fallback row at render
 * time, so it is saved once, on the draft's first auto-save, and never again.
 *
 * The marker is internal, so core ignores it; the explicit
 * DefaultWorkspaceHandler keeps it tracked.
 *
 * @see \Drupal\canvas\AutoSave\Workspace\AutoSaveDraftMarkerManager
 * @see \Drupal\workspaces\Hook\EntityTypeInfo::entityTypeBuild()
 * @see https://git.drupalcode.org/project/canvas/-/work_items/3592263
 */
#[ContentEntityType(
  id: self::ENTITY_TYPE_ID,
  label: new TranslatableMarkup("Canvas draft"),
  label_collection: new TranslatableMarkup("Canvas drafts"),
  label_singular: new TranslatableMarkup("Canvas draft"),
  label_plural: new TranslatableMarkup("Canvas drafts"),
  label_count: [
    "singular" => "@count Canvas draft",
    "plural" => "@count Canvas drafts",
  ],
  handlers: [
    "storage" => SqlContentEntityStorage::class,
    "storage_schema" => AutoSaveDraftMarkerStorageSchema::class,
    "access" => AutoSaveDraftMarkerAccessControlHandler::class,
    "workspace" => DefaultWorkspaceHandler::class,
  ],
  admin_permission: "administer workspaces",
  base_table: "canvas_auto_save_draft_marker",
  revision_table: "canvas_auto_save_draft_marker_revision",
  internal: TRUE,
  translatable: FALSE,
  entity_keys: [
    "id" => "id",
    "uuid" => "uuid",
    "revision" => "revision_id",
    "published" => "status",
    "owner" => "uid",
  ],
  revision_metadata_keys: [
    "revision_user" => "revision_user",
    "revision_created" => "revision_created",
    "revision_log_message" => "revision_log",
  ],
)]
final class AutoSaveDraftMarker extends EditorialContentEntityBase implements EntityOwnerInterface {

  use EntityOwnerTrait;

  public const string ENTITY_TYPE_ID = 'canvas_auto_save_draft_marker';

  /**
   * {@inheritdoc}
   */
  public static function baseFieldDefinitions(EntityTypeInterface $entity_type): array {
    /** @var \Drupal\Core\Field\BaseFieldDefinition[] $fields */
    $fields = parent::baseFieldDefinitions($entity_type);
    $fields += self::ownerBaseFieldDefinitions($entity_type);
    // Every stored field is revisionable: a pending workspace revision only
    // carries revisionable fields.
    $fields['uid']->setRevisionable(TRUE);
    // A plain string, not a reference: the rows must stay deletable after
    // their workspace is gone.
    // Not `workspace`: core adds a revision metadata field of that name to
    // every tracked type and nulls it at publish.
    $fields['draft_workspace'] = BaseFieldDefinition::create('string')
      ->setLabel(new TranslatableMarkup('Draft workspace'))
      ->setRequired(TRUE)
      ->setRevisionable(TRUE)
      ->setSetting('max_length', AutoSaveFallbackStore::MAX_WORKSPACE_ID_LENGTH)
      ->setSetting('is_ascii', TRUE);
    $fields['target_key'] = BaseFieldDefinition::create('string')
      ->setLabel(new TranslatableMarkup('Fallback store key'))
      ->setRequired(TRUE)
      ->setRevisionable(TRUE)
      ->setSetting('max_length', 255)
      ->setSetting('is_ascii', TRUE);
    $fields['target_entity_type_id'] = BaseFieldDefinition::create('string')
      ->setLabel(new TranslatableMarkup('Target entity type'))
      ->setRequired(TRUE)
      ->setRevisionable(TRUE)
      ->setSetting('max_length', EntityTypeInterface::ID_MAX_LENGTH)
      ->setSetting('is_ascii', TRUE);
    $fields['target_entity_id'] = BaseFieldDefinition::create('string')
      ->setLabel(new TranslatableMarkup('Target entity ID'))
      ->setRequired(TRUE)
      ->setRevisionable(TRUE)
      ->setSetting('max_length', 255);
    $fields['target_langcode'] = BaseFieldDefinition::create('string')
      ->setLabel(new TranslatableMarkup('Target language'))
      ->setRequired(TRUE)
      ->setRevisionable(TRUE)
      ->setDefaultValue(LanguageInterface::LANGCODE_NOT_SPECIFIED)
      ->setSetting('max_length', 12)
      ->setSetting('is_ascii', TRUE);
    $fields['changed'] = BaseFieldDefinition::create('changed')
      ->setLabel(new TranslatableMarkup('Changed'))
      ->setRevisionable(TRUE);
    return $fields;
  }

  public function getWorkspaceId(): string {
    return (string) $this->get('draft_workspace')->value;
  }

  public function getTargetKey(): string {
    return (string) $this->get('target_key')->value;
  }

  /**
   * {@inheritdoc}
   *
   * The draft's label, read from the fallback row so a renamed draft needs no
   * marker save.
   */
  public function label(): string {
    $row = $this->fallbackRow();
    $label = $row['label'] ?? NULL;
    if (\is_string($label) && $label !== '') {
      return $label;
    }
    return \sprintf('%s %s', $this->get('target_entity_type_id')->value, $this->get('target_entity_id')->value);
  }

  /**
   * {@inheritdoc}
   *
   * The draft's last auto-save time, read from the fallback row.
   */
  public function getChangedTime(): int {
    $row = $this->fallbackRow();
    if (isset($row['updated'])) {
      return (int) $row['updated'];
    }
    return (int) $this->get('changed')->value;
  }

  /**
   * The fallback row this marker stands for, if it still exists.
   *
   * Between pre-publish staging and post-publish cleanup the row is gone while
   * the marker remains; the stored values then apply.
   *
   * @return array<string, mixed>|null
   */
  private function fallbackRow(): ?array {
    $store = \Drupal::service(AutoSaveFallbackStore::class);
    \assert($store instanceof AutoSaveFallbackStore);
    return $store->getDraft($this->getWorkspaceId(), $this->getTargetKey());
  }

}
