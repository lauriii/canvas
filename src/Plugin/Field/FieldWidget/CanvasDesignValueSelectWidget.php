<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Field\FieldWidget;

use Drupal\canvas\DesignToken\BrandKitTokens;
use Drupal\Core\Field\Attribute\FieldWidget;
use Drupal\Core\Field\FieldItemListInterface;
use Drupal\Core\Field\WidgetBase;
use Drupal\Core\Form\FormStateInterface;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Symfony\Component\DependencyInjection\ContainerInterface;

/**
 * Defines the 'canvas_design_value_select' field widget.
 *
 * Picks a design value of one type, such as a spacing step, and stores its
 * `{path}` reference. The type comes from the prop's `$ref`.
 *
 * @see \Drupal\canvas\JsonSchemaInterpreter\JsonSchemaType::DESIGN_VALUE_REFS
 */
#[FieldWidget(
  id: 'canvas_design_value_select',
  label: new TranslatableMarkup('Canvas design value'),
  field_types: ['string'],
  multiple_values: FALSE,
)]
final class CanvasDesignValueSelectWidget extends WidgetBase {

  private BrandKitTokens $tokens;

  /**
   * {@inheritdoc}
   */
  public static function create(ContainerInterface $container, array $configuration, $plugin_id, $plugin_definition): static {
    $instance = parent::create($container, $configuration, $plugin_id, $plugin_definition);
    $tokens = $container->get(BrandKitTokens::class);
    \assert($tokens instanceof BrandKitTokens);
    $instance->tokens = $tokens;
    return $instance;
  }

  /**
   * {@inheritdoc}
   */
  public static function defaultSettings(): array {
    return ['type' => 'dimension'] + parent::defaultSettings();
  }

  /**
   * {@inheritdoc}
   */
  public function formElement(FieldItemListInterface $items, $delta, array $element, array &$form, FormStateInterface $form_state): array {
    $stored = (string) ($items->get($delta)?->getValue()['value'] ?? '');
    $options = $this->tokens->designValueOptions((string) $this->getSetting('type'));
    // A stored value stays visible after its value is gone, or while design
    // values are off.
    if ($stored !== '' && !isset($options[$stored])) {
      $options[$stored] = $this->t('@reference (unavailable)', ['@reference' => $stored]);
    }
    $element['value'] = [
      '#type' => 'select',
      '#title' => $this->fieldDefinition->getLabel(),
      '#options' => $options,
      '#empty_option' => $this->t('- None -'),
      '#empty_value' => '',
      '#default_value' => $stored,
      '#required' => $element['#required'] ?? FALSE,
      // The UI shows each value's visual in place of the native select.
      '#attributes' => [
        'data-canvas-design-value' => $this->getSetting('type'),
        'data-canvas-label' => $this->fieldDefinition->getLabel(),
      ],
    ];
    return $element;
  }

}
