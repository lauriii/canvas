<?php

declare(strict_types=1);

namespace Drupal\canvas_ai;

use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\ComponentInterface;
use Drupal\canvas\Style\ComponentStyles;
use Drupal\Component\Serialization\Yaml;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Session\AccountInterface;
use Symfony\Component\Yaml\Yaml as SymfonyYaml;

/**
 * Builds the component catalog and per-component metadata for AI agents.
 *
 * Splits the component context into two views so agents spend tokens in
 * proportion to the components they actually use:
 * - a lightweight catalog (id, name, description) of every component, for
 *   scanning candidates;
 * - detailed metadata (description, props, slots, and the styles the current
 *   user may set) for a named subset, fetched on demand.
 *
 * @see \Drupal\canvas_ai\Plugin\AiFunctionCall\GetComponentContext
 * @see \Drupal\canvas_ai\Plugin\AiFunctionCall\GetComponentDetails
 *
 * @phpstan-import-type CustomSpec from \Drupal\canvas\Style\StyleValues
 */
final class CanvasAiComponentContextHelper {

  public function __construct(
    private readonly CanvasAiPageBuilderHelper $pageBuilderHelper,
    private readonly ComponentStyles $componentStyles,
    private readonly AccountInterface $currentUser,
    private readonly EntityTypeManagerInterface $entityTypeManager,
  ) {
  }

  /**
   * Decodes the AI component context into an array.
   *
   * @return array
   *   The component context, keyed by component id.
   */
  private function getComponentContextArray(): array {
    $context = Yaml::decode($this->pageBuilderHelper->getComponentContextForAi());
    return \is_array($context) ? $context : [];
  }

  /**
   * Gets the description, props, slots, and styles for the given components.
   *
   * Components that take styles get a `styles` map, built live so brand kit
   * edits show at once. See ::getOfferedStyles().
   *
   * @param array $component_ids
   *   The component ids to retrieve details for.
   *
   * @return string
   *   The component metadata as a YAML string, keyed by component id. If any
   *   of the given ids does not exist, only the "does not exist" error(s) are
   *   returned, with no component data.
   */
  public function getComponentDetails(array $component_ids): string {
    $context = $this->getComponentContextArray();
    $errors = [];
    $details = [];
    foreach ($component_ids as $component_id) {
      if (!isset($context[$component_id])) {
        $errors[] = \sprintf('Component with id "%s" does not exist.', $component_id);
        continue;
      }
      $details[$component_id] = $context[$component_id];
    }
    if (!empty($errors)) {
      return implode("\n", $errors);
    }
    if ($this->componentStyles->isActive() && $this->currentUser->hasPermission(ComponentStyles::USE_PERMISSION)) {
      $components = $this->entityTypeManager->getStorage(Component::ENTITY_TYPE_ID)->loadMultiple(\array_keys($details));
      // The editor's Style tab offers the draft brand kit, so the agent does
      // too: what it picks then matches the editor and its preview.
      $this->componentStyles->runInPreview(function () use ($components, &$details): void {
        foreach ($components as $component_id => $component) {
          \assert($component instanceof ComponentInterface);
          $styles = $this->getOfferedStyles($component);
          if ($styles !== []) {
            $details[$component_id]['styles'] = $styles;
          }
        }
      });
    }
    return SymfonyYaml::dump($details, 4, 2);
  }

  /**
   * Gets the styles a component offers the current user, as the Style tab does.
   *
   * The brand kit narrows and relabels the options, the component's limits
   * narrow them further, and deprecated options are left out. Styles and
   * options the brand kit hides from the AI assistant are left out too.
   * Custom values are listed only for users with
   * ComponentStyles::CUSTOM_PERMISSION.
   *
   * @param \Drupal\canvas\Entity\ComponentInterface $component
   *   The component, at its active version.
   *
   * @return array<string, array{label: string, description?: string, part?: string, options?: array<string, string>, custom?: array<string, mixed>}>
   *   Keyed by selection key: a style ID, or `part.style_id` for a part.
   */
  private function getOfferedStyles(ComponentInterface $component): array {
    $parts = $this->componentStyles->partsFor($component);
    $may_use_custom = $this->currentUser->hasPermission(ComponentStyles::CUSTOM_PERMISSION);
    $styles = [];
    foreach (\array_keys($this->componentStyles->acceptedKeys($component)) as $key) {
      $definition = $this->componentStyles->offeredFor($component, $key, 'ai');
      if ($definition === NULL) {
        continue;
      }
      $options = [];
      foreach ($definition['options'] as $option_id => $option) {
        if ($option['status'] !== 'deprecated') {
          $options[$option_id] = $option['label'];
        }
      }
      $custom = $may_use_custom ? $definition['custom'] : NULL;
      if ($options === [] && $custom === NULL) {
        continue;
      }
      [$part] = ComponentStyles::splitKey($key);
      $styles[$key] = \array_filter([
        'label' => $definition['label'],
        'description' => $definition['description'],
        'part' => $part === NULL ? NULL : ($parts[$part]['label'] ?? $part),
        'options' => $options,
        'custom' => $custom === NULL ? NULL : self::describeCustom($custom),
      ], static fn (mixed $value): bool => $value !== NULL && $value !== '' && $value !== []);
    }
    return $styles;
  }

  /**
   * Describes the custom values a style takes: its units and their bounds.
   *
   * Each unit has its own bounds (1 to 10 rem is not 1 to 10 px). Unitless
   * numbers have their bounds at the top level.
   *
   * @param CustomSpec $custom
   *   The style's normalized `custom` declaration.
   *
   * @return array<string, mixed>
   *   The type, plus `units` keyed by unit, or the bounds of a unitless number.
   */
  private static function describeCustom(array $custom): array {
    $bounds = static fn (array $range): array => \array_filter($range, static fn (?float $bound): bool => $bound !== NULL);
    if ($custom['units'] === ['']) {
      return ['type' => $custom['type'], ...$bounds($custom['ranges'][''])];
    }
    return ['type' => $custom['type'], 'units' => \array_map($bounds, $custom['ranges'])];
  }

  /**
   * Gets the lean component catalog for AI.
   *
   * Returns every component's name and description (keyed by id), dropping
   * props and slots so agents can scan candidates cheaply.
   *
   * @return string
   *   The component catalog as a YAML string, keyed by component id.
   */
  public function getComponentCatalog(): string {
    $catalog = [];
    foreach ($this->getComponentContextArray() as $component_id => $component_data) {
      $catalog[$component_id] = [
        'name' => $component_data['name'] ?? '',
        'description' => $component_data['description'] ?? '',
      ];
    }
    return SymfonyYaml::dump($catalog, 4, 2);
  }

}
