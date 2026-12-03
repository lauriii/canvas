<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Canvas\ComponentSource;

use Drupal\canvas\Attribute\ComponentSource;
use Drupal\canvas\ComponentSource\ComponentSourceBase;
use Drupal\canvas\ComponentSource\ComponentSourceWithSlotsInterface;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Grid\GridPlacement;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItem;
use Drupal\Core\Cache\CacheableMetadata;
use Drupal\Core\Entity\EntityInterface;
use Drupal\Core\Entity\FieldableEntityInterface;
use Drupal\Core\Form\FormStateInterface;
use Drupal\Core\Render\Markup;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Drupal\canvas\MissingComponentInputsException;
use Symfony\Component\Validator\ConstraintViolation;
use Symfony\Component\Validator\ConstraintViolationList;
use Symfony\Component\Validator\ConstraintViolationListInterface;

/**
 * Layout components that Canvas owns, because they position their children.
 *
 * Only a component source decides how the children of a slot are wrapped. The
 * Grid wraps each child in a cell that carries its grid area per breakpoint,
 * which neither an SDC nor a code component can do: they receive a slot as
 * one value.
 *
 * The Grid has two settings: the gap between
 * cells in px, and the minimum number of rows. Rows grow to fit content, and
 * the grid grows to fit what is placed below its last row. Its single slot
 * accepts any component.
 *
 * @see \Drupal\canvas\Grid\GridPlacement
 * @see docs/adr/0030-grid-placement-is-stored-on-each-child-per-breakpoint.md
 */
#[ComponentSource(
  id: self::SOURCE_PLUGIN_ID,
  label: new TranslatableMarkup('Layout'),
  supportsImplicitInputs: FALSE,
  discovery: FALSE,
)]
final class Layout extends ComponentSourceBase implements ComponentSourceWithSlotsInterface {

  public const string SOURCE_PLUGIN_ID = 'layout';

  public const string GRID_LOCAL_ID = 'grid';

  public const string GRID_COMPONENT_ID = self::SOURCE_PLUGIN_ID . '.' . self::GRID_LOCAL_ID;

  public const string GRID_SLOT = 'content';

  /**
   * The render array key holding a grid child's stored placement.
   *
   * @see \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList::renderify()
   */
  public const string PLACEMENT_KEY = '#canvas_grid_placement';

  /**
   * The settings of a grid without stored ones.
   *
   * @see ui/src/features/grid/gridLayout.ts
   */
  public const array DEFAULT_SETTINGS = ['gap' => 16, 'rows' => 4];

  /**
   * The allowed range of each setting, inclusive.
   */
  public const array SETTING_LIMITS = ['gap' => [0, 120], 'rows' => [1, 60]];

  /**
   * Merges stored settings over the defaults, as integers.
   *
   * @return array{gap: int, rows: int}
   */
  public static function settings(array $input): array {
    $settings = self::DEFAULT_SETTINGS;
    foreach (\array_keys(self::DEFAULT_SETTINGS) as $name) {
      if (isset($input[$name]) && \is_numeric($input[$name])) {
        $settings[$name] = (int) $input[$name];
      }
    }
    return $settings;
  }

  public function isBroken(): bool {
    // Layout components are hard-coded, provided as module config.
    return FALSE;
  }

  public function getReferencedPluginClass(): ?string {
    return NULL;
  }

  public function getComponentDescription(): TranslatableMarkup {
    return new TranslatableMarkup('Place and size components freely on a grid, with a layout for each screen size.');
  }

  public function getSlotDefinitions(): array {
    return [
      self::GRID_SLOT => ['title' => 'Content'],
    ];
  }

  public function renderComponent(array $inputs, array $slot_definitions, string $componentUuid, bool $isPreview): array {
    $breakpoints = GridPlacement::breakpoints();
    $settings = self::settings($inputs['settings'] ?? []);
    $build = [
      '#type' => 'container',
      '#attributes' => [
        'class' => \array_merge(['canvas-grid'], $isPreview ? ['canvas-grid--preview'] : []),
        'data-canvas-grid' => $componentUuid,
        'style' => \sprintf('--canvas-grid-gap: %dpx; --canvas-grid-rows: %d', $settings['gap'], $settings['rows']),
      ],
      '#canvas_grid_preview' => $isPreview,
      '#attached' => [
        'html_head' => [
          [
            [
              '#tag' => 'style',
              '#value' => Markup::create(GridPlacement::stylesheet($breakpoints) . ($isPreview ? self::PREVIEW_CSS : '')),
              '#attributes' => ['data-canvas-grid-styles' => ''],
            ],
            'canvas_grid' . ($isPreview ? '_preview' : ''),
          ],
        ],
      ],
    ];
    (new CacheableMetadata())->addCacheTags(['config:' . GridPlacement::CONFIG_NAME])->applyTo($build);
    return $build;
  }

  /**
   * Preview-only styles: an empty grid stays a visible drop target.
   */
  private const string PREVIEW_CSS = '.canvas-grid--preview>.canvas-grid__empty{grid-column:1/-1;grid-row:1/-1}';

  /**
   * {@inheritdoc}
   *
   * Wraps each child in a cell whose inline custom properties hold its grid
   * area for every breakpoint. The client-side annotations move to the cell,
   * so the editor measures and selects the block, not its content.
   */
  public function setSlots(array &$build, array $slots): void {
    // In preview, annotate the slot around the grid container, inside the
    // component annotations, so the editor measures the slot as the grid.
    // @see \Drupal\canvas\Twig\CanvasWrapperNode
    if (!empty($build['#canvas_grid_preview'])) {
      $slot_id = $build['#attributes']['data-canvas-grid'] . '/' . self::GRID_SLOT;
      $build['#prefix'] = Markup::create(($build['#prefix'] ?? '') . "<!-- canvas-slot-start-$slot_id -->");
      $build['#suffix'] = Markup::create("<!-- canvas-slot-end-$slot_id -->" . ($build['#suffix'] ?? ''));
    }
    $children = $slots[self::GRID_SLOT] ?? [];
    // An empty slot is a placeholder in preview, and nothing on the live site.
    if (\array_key_exists('#markup', $children) || \array_key_exists('#plain_text', $children)) {
      if (\array_key_exists('#markup', $children)) {
        $build['empty'] = [
          '#type' => 'container',
          '#attributes' => ['class' => ['canvas-grid__empty']],
          'placeholder' => $children,
        ];
      }
      return;
    }
    $stored = \array_map(static fn (array $child): ?array => $child[self::PLACEMENT_KEY] ?? NULL, $children);
    $breakpoints = GridPlacement::breakpoints();
    $effective = GridPlacement::effective($breakpoints, $stored);
    // The configured number of rows belongs to the arranged layouts. An
    // automatic one is a stack, which ends where its last child does.
    $automatic = \array_filter($breakpoints, static fn (array $breakpoint): bool => !GridPlacement::isCustomized($breakpoint['id'], $stored));
    if (\count($automatic) < \count($breakpoints)) {
      foreach ($automatic as $breakpoint) {
        $build['#attributes']['style'] .= \sprintf('; --canvas-grid-rows-%s: 1', $breakpoint['id']);
      }
    }
    foreach ($children as $uuid => $child) {
      $style = [];
      foreach ($effective[$uuid] as $breakpoint_id => $area) {
        $style[] = \sprintf('--canvas-grid-area-%s: %s', $breakpoint_id, GridPlacement::toGridArea($area));
        if (!empty($area['z'])) {
          $style[] = \sprintf('--canvas-grid-z-%s: %d', $breakpoint_id, $area['z']);
        }
      }
      $cell = [
        '#type' => 'container',
        '#attributes' => [
          'class' => ['canvas-grid__item'],
          'style' => \implode('; ', $style),
        ],
        'child' => $child,
      ];
      foreach (['#prefix', '#suffix'] as $annotation) {
        if (isset($child['#component'][$annotation])) {
          $cell[$annotation] = $child['#component'][$annotation];
          unset($cell['child']['#component'][$annotation]);
        }
      }
      $build[(string) $uuid] = $cell;
    }
  }

  public function requiresExplicitInput(): bool {
    return TRUE;
  }

  public function getDefaultExplicitInput(bool $only_required = FALSE): array {
    return self::DEFAULT_SETTINGS;
  }

  public function getExplicitInput(string $uuid, ComponentTreeItem $item, ?FieldableEntityInterface $host_entity = NULL): array {
    try {
      return self::settings($item->getInputs() ?? []);
    }
    catch (MissingComponentInputsException) {
      // A grid stored without settings, for example through the API.
      return self::DEFAULT_SETTINGS;
    }
  }

  public function hydrateComponent(array $explicit_input, array $slot_definitions, array $active_required_explicit_inputs): array {
    return [
      'settings' => self::settings($explicit_input),
      // An empty string is an empty slot.
      // @see \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList::renderify()
      'slots' => \array_map(static fn (): string => '', $slot_definitions),
    ];
  }

  public function getResolvedExplicitInput(string $uuid, ComponentTreeItem $item, ?FieldableEntityInterface $host_entity = NULL): array {
    return $this->getExplicitInput($uuid, $item, $host_entity);
  }

  public function inputToClientModel(array $explicit_input): array {
    return ['resolved' => self::settings($explicit_input)];
  }

  public function getClientSideInfo(Component $component): array {
    return [
      'build' => [],
      'metadata' => [
        'slots' => $this->getSlotDefinitions(),
      ],
    ];
  }

  public function buildComponentInstanceForm(
    array $form,
    FormStateInterface $form_state,
    Component $component,
    string $component_instance_uuid = '',
    array $inputValues = [],
    ?EntityInterface $entity = NULL,
    array $settings = [],
  ): array {
    // The editor edits grid settings with its own controls.
    // @see ui/src/features/grid/GridSettingsPanel.tsx
    return [];
  }

  public function clientModelToInput(string $component_instance_uuid, Component $component, array $client_model, ?FieldableEntityInterface $host_entity, ?ConstraintViolationListInterface $violations = NULL): array {
    return self::settings($client_model['resolved'] ?? []);
  }

  public function validateComponentInput(array $inputValues, string $component_instance_uuid, ?FieldableEntityInterface $entity): ConstraintViolationListInterface {
    $violations = new ConstraintViolationList();
    foreach ($inputValues as $name => $value) {
      if (!isset(self::SETTING_LIMITS[$name])) {
        $violations->add(new ConstraintViolation(\sprintf('The grid has no setting named %s.', $name), NULL, [], $inputValues, "inputs.$component_instance_uuid.$name", $value));
        continue;
      }
      [$min, $max] = self::SETTING_LIMITS[$name];
      if (!\is_int($value) || $value < $min || $value > $max) {
        $violations->add(new ConstraintViolation(\sprintf('The grid setting %s must be a whole number from %d to %d.', $name, $min, $max), NULL, [], $inputValues, "inputs.$component_instance_uuid.$name", $value));
      }
    }
    return $violations;
  }

  public function checkRequirements(): void {
    // Layout components are hard-coded module config, always available.
  }

  public function calculateDependencies(): array {
    return [
      'module' => ['canvas'],
    ];
  }

  protected function getExplicitInputDefinitions(): array {
    return [];
  }

}
