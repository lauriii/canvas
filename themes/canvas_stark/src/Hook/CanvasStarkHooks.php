<?php

declare(strict_types=1);

namespace Drupal\canvas_stark\Hook;

use Drupal\canvas_stark\PreRender;
use Drupal\Component\Serialization\Json;
use Drupal\Core\Form\FormStateInterface;
use Drupal\Core\Hook\Attribute\Hook;
use Drupal\Core\Render\Element;
use Drupal\Core\StringTranslation\StringTranslationTrait;

/**
 * Hook implementations for the Canvas Stark theme.
 */
final class CanvasStarkHooks {

  use StringTranslationTrait;

  /**
   * Implements hook_form_alter().
   *
   * Forces rendering with Twig for media library forms.
   */
  #[Hook('form_alter')]
  public static function formAlter(array &$form, FormStateInterface $form_state, string $form_id): void {
    $ml_widget = isset($form['#id']) && \str_contains($form['#id'], 'views-exposed-form-media-library-widget');
    $ml_form = \str_contains($form_id, 'media');
    if ($ml_widget || $ml_form) {
      self::markMediaLibrary($form, 'media_library');
    }
  }

  /**
   * Attaches form id to all form elements.
   *
   * @param array $form
   *   The form or form element which children should have form id attached.
   * @param string $form_id
   *   The form id attached to form elements.
   */
  private static function markMediaLibrary(array &$form, string $form_id): void {
    foreach (Element::children($form) as $child) {
      if (!isset($form[$child]['#form_id'])) {
        $form[$child]['#form_id'] = $form_id;
      }
      self::markMediaLibrary($form[$child], $form_id);
    }
  }

  /**
   * Implements hook_theme_suggestions_form_element_label_alter().
   */
  #[Hook('theme_suggestions_form_element_label_alter')]
  public static function themeSuggestionsFormElementLabelAlter(array &$suggestions, array $variables): void {
    if (isset($variables['element']['#form_id']) && \str_contains($variables['element']['#form_id'], 'media_library')) {
      $suggestions[] = 'form_element_label__media_library';
    }
  }

  /**
   * Implements hook_theme_suggestions_form_element_alter().
   */
  #[Hook('theme_suggestions_form_element_alter')]
  public static function themeSuggestionsFormElementAlter(array &$suggestions, array $variables): void {
    if (isset($variables['element']['#form_id']) && str_contains($variables['element']['#form_id'], 'media_library')) {
      $suggestions[] = 'form_element__media_library';
    }
  }

  /**
   * Implements hook_theme_suggestions_form_alter().
   */
  #[Hook('theme_suggestions_form_alter')]
  public static function themeSuggestionsFormAlter(array &$suggestions, array $variables): void {
    $ml_view = isset($variables['element']['#id']) && str_contains($variables['element']['#id'], 'views-exposed-form-media-library-widget');
    $ml_form = !empty($variables['element']['#form_id']) && str_contains($variables['element']['#form_id'], 'media_library');
    if ($ml_view || $ml_form) {
      $suggestions[] = 'form__media_library';
    }
  }

  /**
   * Implements hook_theme_suggestions_select_alter().
   */
  #[Hook('theme_suggestions_select_alter')]
  public static function themeSuggestionsSelectAlter(array &$suggestions, array $variables): void {
    $ml_view = isset($variables['element']['#id']) && str_contains($variables['element']['#id'], 'views-exposed-form-media-library-widget');
    $ml_form = !empty($variables['element']['#form_id']) && str_contains($variables['element']['#form_id'], 'media_library');
    if ($ml_view || $ml_form) {
      $suggestions[] = 'select__media_library';
    }
    if (isset($variables['element']['#is_multivalue_form']) &&
      $variables['element']['#is_multivalue_form']) {
      $suggestions[] = 'select__multivalue_form';
    }
  }

  /**
   * Implements hook_theme_suggestions_input_alter().
   */
  #[Hook('theme_suggestions_input_alter')]
  public static function themeSuggestionsInputAlter(array &$suggestions, array $variables): void {
    $ml_ajax = isset($variables['element']['#ajax']['wrapper']) && $variables['element']['#ajax']['wrapper'] === 'media-library-wrapper';
    $ml_form = isset($variables['element']['#form_id']) && str_contains($variables['element']['#form_id'], 'media_library');
    if ($ml_ajax || $ml_form) {
      $suggestions[] = 'input__media_library';
    }
    if (isset($variables['element']['#is_multivalue_form']) &&
      $variables['element']['#is_multivalue_form']) {
      $type = $variables['element']['#type'] ?? '';
      if ($type === 'submit') {
        $suggestions[] = 'input__submit__multivalue_form';
      }
      else {
        $suggestions[] = 'input__multivalue_form';
      }
    }
  }

  /**
   * Implements hook_theme_suggestions_datetime_wrapper_alter().
   */
  #[Hook('theme_suggestions_datetime_wrapper_alter')]
  public static function themeSuggestionsDatetimeWrapperAlter(array &$suggestions, array $variables): void {
    if (isset($variables['element']['#multivalue_field_label']) &&
      !empty($variables['element']['#multivalue_field_label'])) {
      $suggestions[] = 'datetime_wrapper__multivalue_form';
    }
  }

  /**
   * Implements hook_theme_suggestions_alter().
   */
  #[Hook('theme_suggestions_alter')]
  public static function themeSuggestionsAlter(array &$suggestions, array $variables): void {
    // Add widget type to theme suggestions.
    if (\in_array($variables["theme_hook_original"], [
      'container',
      'field_multiple_value_form',
      'fieldset',
    ], TRUE) && !empty($variables["element"]["#widget-type"])) {
      if ($variables["theme_hook_original"] === 'fieldset') {
        $suggestions[] = $variables["theme_hook_original"] . '__widget_' . \str_replace('-', '_', $variables["element"]["#widget-type"]);
      }
      else {
        $suggestions[] = $variables["theme_hook_original"] . '__' . \str_replace('-', '_', $variables["element"]["#widget-type"]);
      }
    }
    elseif (!empty($variables["element"]["#widget-type"])) {
      $suggestions[] = $variables["theme_hook_original"] . '__inwidget_' . \str_replace('-', '_', $variables["element"]["#widget-type"]);
    }
  }

  /**
   * Implements hook_library_info_alter().
   */
  #[Hook('library_info_alter')]
  public static function libraryInfoAlter(array &$libraries, string $extension): void {
    if ($extension === 'core' && isset($libraries['drupal.autocomplete'])) {
      $libraries['drupal.autocomplete']['dependencies'][] = 'canvas/autocomplete.extended';
    }
  }

  /**
   * Implements hook_element_info_alter().
   */
  #[Hook('element_info_alter')]
  public static function elementInfoAlter(array &$type): void {
    if (isset($type['vertical_tabs'])) {
      $type['vertical_tabs']['#pre_render'][] = [PreRender::class, 'verticalTabs'];
    }
    if (isset($type['table'])) {
      $type['table']['#pre_render'][] = [PreRender::class, 'table'];
    }
  }

  /**
   * Implements hook_theme().
   */
  #[Hook('theme')]
  public static function theme(array $existing, string $type, string $theme, string $path): array {
    return [
      // Results in a UI element that allows linking a prop to a form field.
      'prop_linker' => [
        'variables' => [
          'linked' => FALSE,
          'prop_name' => NULL,
          'suggestions' => [],
        ],
        'template' => 'form/prop-linker',
      ],
      // Results in a box that represents a linked prop, replacing a form input.
      'linked_field_box' => [
        'variables' => [
          'title' => NULL,
          'prop_name' => NULL,
          'description_display' => NULL,
          'description' => NULL,
        ],
        'template' => 'form/linked-field-box',
      ],
    ];
  }

  /**
   * Implements hook_form_BASE_FORM_ID_alter() for node_form.
   */
  #[Hook('form_node_form_alter')]
  public static function formNodeFormAlter(array &$form, FormStateInterface $form_state): void {
    // Inspired by Claro to render the sidebar details as accordions.
    $form['#theme'] = ['node_edit_form'];
    $form['advanced']['#accordion'] = TRUE;
    // Module form alters may have removed these elements. Setting keys on them
    // here would re-create them as empty containers.
    // @see \Drupal\canvas\Hook\ModuleHooks::formAlter()
    // @see \Drupal\canvas\Hook\ContentTemplateHooks::formAlter()
    if (isset($form['meta'])) {
      $form['meta']['#type'] = 'container';
      $form['meta']['#access'] = TRUE;
    }
    if (isset($form['revision_information'])) {
      $form['revision_information']['#type'] = 'container';
      $form['revision_information']['#group'] = 'meta';
    }
  }

  /**
   * Implements hook_preprocess_HOOK() for field_multiple_value_form.
   */
  #[Hook('preprocess_field_multiple_value_form')]
  public function preprocessFieldMultipleValueForm(array &$variables): void {
    $variables['attributes']['data-canvas-multiple-values'] = 'true';

    if (isset($variables['table']['#rows'])) {
      $row_count = count($variables['table']['#rows']);
      $variables['attributes']['data-canvas-row-count'] = $row_count;
    }

    if (isset($variables['element']['#prop_link_data']) && !empty($variables['multiple'])) {
      $old_data = $variables['table']['#header'][0]['data'];
      $variables['table']['#header'][0]['data'] = [
        '#type' => 'container',
        '#attributes' => [
          'class' => ['canvas-linked-prop-label-wrapper--multiple-values'],
        ],
        'h4' => $old_data,
        'linker' => [
          '#theme' => 'prop_linker',
          '#linked' => $variables['element']['#prop_link_data']['linked'],
          '#prop_name' => $variables['element']['#prop_link_data']['prop_name'],
          '#suggestions' => $variables['element']['#prop_link_data']['suggestions'],
        ],
      ];
    }

    if (isset($variables['table']['#header'][0]['data'])) {
      $variables['multivalue_label'] = $variables['table']['#header'][0]['data'];
    }

    $variables['description_attributes'] = $variables['description']['attributes'] ?? [];

    // Add classes to table columns to enable Canvas-specific styling.
    if (isset($variables['table']['#rows'])) {
      foreach ($variables['table']['#rows'] as &$row) {
        // Add class to column 0 (drag handle).
        if (isset($row['data'][0])) {
          $row['data'][0]['class'] = ['field-multiple-drag', 'canvas-drag-handle'];
        }
        // Add class to column 1 (field content).
        if (isset($row['data'][1])) {
          if (!isset($row['data'][1]['class'])) {
            $row['data'][1]['class'] = [];
          }
          $row['data'][1]['class'][] = 'canvas-multivalue-field-content';
        }
        // Add class and data attribute to column 2 (actions/remove button).
        if (isset($row['data'][2])) {
          $row['data'][2]['class'] = ['canvas-remove-action'];
          // Add a custom data attribute to the cell containing the remove
          // button to make it reliably identifiable.
          if (!isset($row['data'][2]['data-canvas-remove-button'])) {
            $row['data'][2]['data-canvas-remove-button'] = '';
          }
        }
        if (isset($row['data'][3])) {
          // Skip weight select validation - it would be validated against the
          // field's validation criteria, which isn't necessarily int enum.
          $row['data'][3]['data']['#attributes']['data-canvas-no-validate'] = 'true';
        }
      }

      // Attach the library for multivalue form styles.
      $variables['table']['#attached']['library'][] = 'canvas/multivalue-form';
    }
    if (isset($variables['button']['#value'])) {
      $variables['button']['#value'] = $this->t('+ Add new');
      $variables['button']['#attributes']['data-multivalue-add-new'] = 'true';
    }
  }

  /**
   * Implements hook_preprocess_HOOK() for radios.
   */
  #[Hook('preprocess_radios')]
  public static function preprocessRadios(array &$vars): void {
    // In withRHF.tsx we expect form elements to have a name attribute.
    // However, a radio group is unique in that we want to manage a single
    // value for the entire group of radios. For a radio group, all the
    // individual radio elements have the same name, but there is no name
    // attribute on the outer wrapper as this attribute is not valid for this
    // HTML element (typically a div or a fieldset). In the special case of the
    // radio group we make use of a data-name attribute instead. The code in
    // withRHF.tsx looks for this attribute when the name attribute does not
    // exist.
    // Similarly, the front-end needs to be able to treat radios differently.
    // To support this we expose a data-type attribute so the front-end can
    // correctly detect the element type.
    // Finally, we also need to hoist the data-form-id attribute to the outer
    // attributes so that the front-end can ascertain which form state to
    // update when the radio group's value changes.
    $vars['attributes']['data-canvas-name'] = $vars['element']['#name'];
    $vars['attributes']['data-canvas-type'] = 'radios';
    // @todo Rename to canvas-data-form-id in https://drupal.org/i//3517029.
    $vars['attributes']['data-form-id'] = $vars['element']['#attributes']['data-form-id'] ?? '';
    $vars['attributes']['data-canvas-radio-default-value'] = $vars['element']['#default_value'] ?? '';
  }

  /**
   * Implements hook_preprocess_HOOK() for form_element.
   */
  #[Hook('preprocess_form_element')]
  public static function preprocessFormElement(array &$variables): void {
    if (isset($variables['element']['#theme']) && $variables['element']['#theme'] === 'input__number__media_library_item_weight') {
      $variables['attributes']['data-canvas-media-library-item-weight-wrapper'] = 'true';
    }
    $variables['description_attributes'] = $variables['description']['attributes'] ?? [];
  }

  /**
   * Implements hook_preprocess_HOOK() for fieldset__media_library_widget.
   *
   * Passes prop linking data to the label component and component_prop_name to
   * the template. The component_prop_name is used by the DefaultImagePreview
   * component to identify which prop it should manage, enabling the "Remove
   * default" functionality for optional image props with example values.
   *
   * @see \Drupal\canvas\Hook\ReduxIntegratedFieldWidgetsHooks::fieldWidgetCompleteFormAlter()
   * @see ui/src/components/form/components/DefaultImagePreview.tsx
   */
  #[Hook('preprocess_fieldset__media_library_widget')]
  public static function preprocessFieldsetMediaLibraryWidget(array &$variables): void {
    // Prop link data is passed to the media library widget differently, as the
    // label is the fieldset legend, not a label element.
    if (isset($variables['element']['#prop_link_data'])) {
      $variables['prop_link_data'] = Json::encode($variables['element']['#prop_link_data']);
    }
    if (isset($variables['element']['#component_prop_name'])) {
      $variables['component_prop_name'] = $variables['element']['#component_prop_name'];
    }
    unset($variables['prefix']['weight_toggle']);
  }

  /**
   * Implements hook_preprocess_HOOK() for fieldset.
   */
  #[Hook('preprocess_fieldset')]
  public static function preprocessFieldset(array &$variables): void {
    if (isset($variables['element']['#prop_link_data'])) {
      $variables['prop_link_data'] = Json::encode($variables['element']['#prop_link_data']);
    }
  }

  /**
   * Implements hook_preprocess_HOOK() for datetime_wrapper.
   */
  #[Hook('preprocess_datetime_wrapper')]
  public static function preprocessDatetimeWrapper(array &$variables): void {
    if (isset($variables['element']['#prop_link_data'])) {
      $variables['prop_link_data'] = Json::encode($variables['element']['#prop_link_data']);
    }

    $element = $variables['element'] ?? [];
    if (isset($element['#multivalue_field_label'])) {
      $variables['fieldLabel'] = $element['#multivalue_field_label'];
    }
  }

}
