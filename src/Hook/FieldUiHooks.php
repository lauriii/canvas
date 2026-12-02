<?php

declare(strict_types=1);

namespace Drupal\canvas\Hook;

use Drupal\canvas\ContentTemplateRepository;
use Drupal\canvas\Controller\ApiContentTemplateSlotFieldController;
use Drupal\canvas\Entity\ContentTemplate;
use Drupal\Core\Entity\Display\EntityDisplayInterface;
use Drupal\Core\Entity\EntityFormInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Field\FieldConfigInterface;
use Drupal\Core\Form\FormStateInterface;
use Drupal\Core\Hook\Attribute\Hook;
use Drupal\Core\Hook\Order\Order;
use Drupal\Core\Messenger\MessengerInterface;
use Drupal\Core\StringTranslation\StringTranslationTrait;
use Drupal\Core\StringTranslation\TranslationInterface;
use Drupal\Core\Url;

/**
 * Hook implementations for Field UI integration.
 */
final class FieldUiHooks {

  use StringTranslationTrait;

  public function __construct(
    private readonly MessengerInterface $messenger,
    private readonly EntityTypeManagerInterface $entityTypeManager,
    TranslationInterface $string_translation,
  ) {
    $this->setStringTranslation($string_translation);
  }

  /**
   * Implements hook_form_FORM_ID_alter() for entity_view_display_edit_form.
   *
   * Adds a Canvas call-to-action banner as a custom message type on the
   * "Manage display" form of every view mode (the default display included)
   * for entity types that support content templates. The CTA encourages users
   * to create content templates using Drupal Canvas instead of the standard
   * "Manage display" table.
   *
   * The CTA is only displayed when:
   * - The display being edited targets an entity type that supports content
   *   templates
   * - No content templates exist for the bundle
   * - The user has permission to create a content template
   *
   * @param array $form
   *   The form array.
   * @param \Drupal\Core\Form\FormStateInterface $form_state
   *   The form state.
   */
  #[Hook('form_entity_view_display_edit_form_alter')]
  public function formEntityViewDisplayEditFormAlter(array &$form, FormStateInterface $form_state): void {
    if ($this->messenger->messagesByType('canvas_cta')) {
      return;
    }

    /** @var \Drupal\Core\Entity\EntityFormInterface $form_object */
    $form_object = $form_state->getFormObject();
    $display = $form_object->getEntity();
    if (!$display instanceof EntityDisplayInterface) {
      return;
    }

    $entity_type_id = $display->getTargetEntityTypeId();
    $bundle = $display->getTargetBundle();

    $target_entity_type = $this->entityTypeManager->getDefinition($entity_type_id);
    if (!ContentTemplateRepository::isSupportedEntityType($target_entity_type)) {
      return;
    }

    // Check if any content templates exist for this bundle.
    $storage = $this->entityTypeManager->getStorage(ContentTemplate::ENTITY_TYPE_ID);
    $existing_templates = $storage->getQuery()
      ->accessCheck(FALSE)
      ->condition('content_entity_type_id', $entity_type_id)
      ->condition('content_entity_type_bundle', $bundle)
      ->execute();

    // Only show CTA if no content templates exist for this bundle.
    if (!empty($existing_templates)) {
      return;
    }

    // Only show the CTA if this user can create a content template.
    $can_create = $this->entityTypeManager->getAccessControlHandler(ContentTemplate::ENTITY_TYPE_ID)->createAccess();
    if (!$can_create) {
      return;
    }

    $url = Url::fromRoute('canvas.boot.empty', [], [
      'query' => [
        'from' => 'manage_display',
        'entity_type' => $entity_type_id,
        'bundle' => $bundle,
      ],
    ]);

    $cta_build = [
      '#theme' => 'canvas_cta',
      '#icon' => [
        '#type' => 'html_tag',
        '#tag' => 'span',
        '#attributes' => [
          'class' => ['canvas-cta__icon'],
          'aria-hidden' => 'true',
        ],
      ],
      '#title' => $this->t('New: Design with Drupal Canvas'),
      '#description' => $this->t('Canvas provides a visual, drag-and-drop interface for creating content templates. It offers a modern alternative to the standard "Manage display" table.'),
      '#url' => $url->toString(),
      '#link_title' => $this->t('Create with Canvas'),
    ];

    // The custom message type 'canvas_cta' allows us to apply
    // targeted styling without affecting other status messages.
    // @see css/canvas-cta.css
    // @phpstan-ignore-next-line argument.type
    $this->messenger->addMessage($cta_build, 'canvas_cta');
  }

  /**
   * Implements hook_form_FORM_ID_alter() for field_config_edit_form.
   *
   * For a slot field (a `canvas_slot_*` component tree field), this:
   * 1. Disables the label. Canvas reads the slot label from the content
   *    template, not from the field, so a rename here would not show up in
   *    Canvas. The check is by name and type, not by whether a template
   *    currently exposes the field, so the label is locked the same way on
   *    every bundle.
   * 2. Removes the `translation_sync` checkboxes that content_translation
   *    adds: saving such a field forces the symmetrical setting. This is why
   *    the hook runs last.
   *
   * @param array $form
   *   The form array.
   * @param \Drupal\Core\Form\FormStateInterface $form_state
   *   The form state.
   *
   * @see \Drupal\content_translation\Hook\ContentTranslationFormHooks::formFieldConfigEditFormAlter()
   * @see \Drupal\canvas\Hook\ContentTranslationHooks::fieldConfigPresave()
   */
  #[Hook('form_field_config_edit_form_alter', order: Order::Last)]
  public function formFieldConfigEditFormAlter(array &$form, FormStateInterface $form_state): void {
    $form_object = $form_state->getFormObject();
    if (!$form_object instanceof EntityFormInterface) {
      return;
    }
    $field = $form_object->getEntity();
    if (!$field instanceof FieldConfigInterface || !ApiContentTemplateSlotFieldController::isSlotField($field->getType(), $field->getName())) {
      return;
    }
    if (isset($form['label'])) {
      $form['label']['#disabled'] = TRUE;
      $form['label']['#description'] = $this->t('Canvas manages the label of this slot field. Rename the slot in its content template in Canvas.');
    }
    unset($form['third_party_settings']['content_translation']['translation_sync']);
  }

}
