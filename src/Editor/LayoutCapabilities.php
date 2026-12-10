<?php

declare(strict_types=1);

namespace Drupal\canvas\Editor;

use Drupal\canvas\ContentTranslation\ComponentTreeFieldSymmetricalTranslationSynchronizer;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList;
use Drupal\content_translation\FieldTranslationSynchronizerInterface;
use Drupal\Core\Entity\FieldableEntityInterface;
use Drupal\Core\TypedData\TranslatableInterface;

/**
 * The layout edits the server refuses.
 *
 * @see docs/adr/0037-editor-capabilities-are-advertised-by-the-server.md
 */
final class LayoutCapabilities {

  public function __construct(
    // The synchronizer belongs to content_translation, an optional dependency,
    // so it is NULL when that module is not installed.
    // @see \Drupal\canvas\CanvasServiceProvider
    private readonly ?FieldTranslationSynchronizerInterface $translationSynchronizer = NULL,
  ) {}

  /**
   * Whether a slot field's structure may only change in another translation.
   *
   * The structure (which components, in which order, in which slots) of an
   * exposed slot field whose tree all translations share may only change in
   * the default translation.
   *
   * @param \Drupal\Core\Entity\FieldableEntityInterface $entity
   *   The edited entity, in the edited translation.
   * @param \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList $slot_field
   *   The entity's exposed slot field.
   *
   * @return bool
   *   TRUE when the entity is a non-default translation, and all translations
   *   share the slot field's tree.
   *
   * @see \Drupal\canvas\Controller\ApiLayoutController::writeSlotRegions()
   */
  public function isSlotStructureLocked(FieldableEntityInterface $entity, ComponentTreeItemList $slot_field): bool {
    return $entity instanceof TranslatableInterface
      && !$entity->isDefaultTranslation()
      && $this->isTreeShared($slot_field);
  }

  /**
   * Whether all translations share a slot field's component tree structure.
   *
   * @param \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList $slot_field
   *   The slot field.
   *
   * @return bool
   *   TRUE when the field is not translatable, or synchronizes its tree.
   */
  private function isTreeShared(ComponentTreeItemList $slot_field): bool {
    $field_definition = $slot_field->getFieldDefinition();
    if (!$field_definition->isTranslatable()) {
      return TRUE;
    }
    return $this->translationSynchronizer !== NULL
      && ComponentTreeFieldSymmetricalTranslationSynchronizer::isTreeSynced($this->translationSynchronizer, $field_definition);
  }

}
