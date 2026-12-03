<?php

declare(strict_types=1);

namespace Drupal\canvas\Element;

use Drupal\canvas\PropSource\AdaptedPropSource;
use Drupal\canvas\PropSource\LinkablePropSourceInterface;
use Drupal\Component\Serialization\Json;
use Drupal\Core\Entity\TypedData\EntityDataDefinitionInterface;
use Drupal\Core\Render\Attribute\RenderElement;
use Drupal\Core\Render\Element\RenderElementBase;

#[RenderElement('linked_prop')]
class LinkedProp extends RenderElementBase {

  /**
   * Provides a render element for a linked prop in a form.
   *
   * In the UI, a prop source implementing LinkablePropSourceInterface that
   * populates a component input is considered "linked".
   *
   * Properties:
   * - #sdc_prop_name: The name of the prop in the component.
   * - #sdc_prop_label: The label of the prop in the component.
   * - #prop_source: A LinkablePropSourceInterface object.
   * - #entity_data_definition: The EntityDataDefinitionInterface for the host
   *   entity type and bundle (required for EntityFieldPropSource to generate
   *   hierarchical labels).
   * - #is_required: Whether the prop is required.
   *
   * @see \Drupal\canvas\PropSource\LinkablePropSourceInterface
   */
  public function getInfo() {
    return [
      '#input' => FALSE,
      '#theme_wrappers' => ['container'],
      '#process' => [
        [static::class, 'processLinkedProp'],
      ],
      '#sdc_prop_name' => NULL,
      '#sdc_prop_label' => NULL,
      '#prop_source' => NULL,
      '#entity_data_definition' => NULL,
      '#is_required' => FALSE,
      '#attributes' => [
        'class' => ['canvas-linked-prop-wrapper'],
      ],
    ];
  }

  /**
   * Processes a linked prop form element.
   */
  public static function processLinkedProp(array &$element): array {
    $sdc_prop_name = $element['#sdc_prop_name'];
    \assert(\is_string($sdc_prop_name));
    $sdc_prop_label = $element['#sdc_prop_label'];
    \assert(\is_string($sdc_prop_label));
    $prop_source = $element['#prop_source'];
    \assert($prop_source instanceof LinkablePropSourceInterface);
    $entity_data_definition = $element['#entity_data_definition'];
    $is_required = $element['#is_required'] ?? FALSE;

    \assert($entity_data_definition instanceof EntityDataDefinitionInterface);
    $title = (string) $prop_source->label($entity_data_definition);
    // What the badge names, part by part: the label joins the parts into one
    // text, which the badge cannot split reliably.
    $description = $prop_source instanceof AdaptedPropSource
      ? $prop_source->describe($entity_data_definition)
      : [
        'transforms' => [],
        'field' => ['label' => $title, 'source' => $prop_source->toArray(), 'path' => []],
      ];

    $element['label_wrap'] = [
      '#type' => 'container',
      '#attributes' => [
        'class' => ['canvas-linked-prop-label-wrapper'],
      ],
      'label' => [
        '#type' => 'label',
        '#title' => $sdc_prop_label,
        '#required' => $is_required,
      ],
      'post_label' => [
        // @see ui/src/components/form/components/drupal/PropLinker.tsx, the
        // template that renders `prop_linker`. It finds the suggestions of
        // the prop in the suggestions attached to the form.
        '#theme' => 'prop_linker',
        '#linked' => TRUE,
        '#prop_name' => $sdc_prop_name,
      ],
    ];

    $element['badge'] = [
      // @see ui/src/components/form/components/drupal/LinkedFieldBox.tsx,
      // the template that renders `linked_field_box`.
      '#theme' => 'linked_field_box',
      '#title' => $title,
      '#source_description' => Json::encode($description),
      '#prop_name' => $sdc_prop_name,
      '#description' => $element['#description'],
      '#description_display' => $element['#description_display'],
    ];

    return $element;
  }

}
