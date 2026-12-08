<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Canvas\ComponentSource;

use Drupal\canvas\Attribute\ComponentSource;
use Drupal\canvas\ComponentSource\CodeComponentExampleUrlTrait;
use Drupal\canvas\ComponentSource\UrlRewriteInterface;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\Pattern;
use Drupal\canvas\NoCodeRenderContext;
use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Core\Cache\CacheableMetadata;
use Drupal\Core\Extension\ExtensionPathResolver;
use Drupal\Core\Plugin\Component as ComponentPlugin;
use Drupal\Core\Render\Component\Exception\ComponentNotFoundException;
use Drupal\Core\Render\Markup;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Symfony\Component\DependencyInjection\ContainerInterface;

/**
 * No-code components: synced patterns, rendered from their component tree.
 *
 * The instance's resolved props and the pattern's slot outlets are available
 * to the tree while it renders. Props use the code component prop format, so
 * their example URLs follow the code component contract.
 *
 * @see \Drupal\canvas\NoCodeRenderContext
 * @see \Drupal\canvas\PropSource\ComponentPropSource
 * @see \Drupal\canvas\ComponentSource\CodeComponentExampleUrlTrait
 * @see docs/adr/0031-no-code-components-are-synced-patterns.md
 */
#[ComponentSource(
  id: self::SOURCE_PLUGIN_ID,
  label: new TranslatableMarkup('No-code components'),
  supportsImplicitInputs: FALSE,
  discovery: NoCodeDiscovery::class,
  updater: JsonSchemaPropsComponentInstanceUpdater::class,
  inputs_config_schema_generator: JsonSchemaPropsComponentInstanceInputsConfigSchemaGenerator::class,
  discoveryCacheTags: ['config:pattern_list'],
)]
final class NoCode extends JsonSchemaPropsComponentSourceBase implements UrlRewriteInterface {

  use CodeComponentExampleUrlTrait;

  public const string SOURCE_PLUGIN_ID = 'no_code';

  protected ExtensionPathResolver $extensionPathResolver;

  public static function create(ContainerInterface $container, array $configuration, $plugin_id, $plugin_definition) {
    $instance = parent::create($container, $configuration, $plugin_id, $plugin_definition);
    $instance->extensionPathResolver = $container->get(ExtensionPathResolver::class);
    return $instance;
  }

  public function defaultConfiguration(): array {
    return parent::defaultConfiguration() + [
      'local_source_id' => NULL,
    ];
  }

  public function getPattern(): Pattern {
    $pattern = Pattern::load($this->getSourceSpecificComponentId());
    if (!$pattern instanceof Pattern || !$pattern->isSynced()) {
      throw new ComponentNotFoundException(\sprintf('The no-code component `%s` does not exist.', $this->getSourceSpecificComponentId()));
    }
    return $pattern;
  }

  public function isBroken(): bool {
    $pattern = Pattern::load($this->getSourceSpecificComponentId());
    return !$pattern instanceof Pattern || !$pattern->isSynced();
  }

  public function determineDefaultFolder(): string {
    // The Library lists folders under its Components tab, so a folder named
    // "Components" would not tell these apart.
    return 'No-code components';
  }

  protected function getComponentPlugin(): ComponentPlugin {
    if ($this->componentPlugin === NULL) {
      $this->componentPlugin = NoCodeDiscovery::buildEphemeralSdcPluginInstance($this->getPattern(), $this->configuration['prop_field_definitions']);
    }
    return $this->componentPlugin;
  }

  public function getReferencedPluginClass(): ?string {
    return NULL;
  }

  public function calculateDependencies(): array {
    $dependencies = parent::calculateDependencies();
    $dependencies['config'][] = $this->getPattern()->getConfigDependencyName();
    return $dependencies;
  }

  public function getComponentDescription(): TranslatableMarkup {
    try {
      return new TranslatableMarkup('No-code component: %name', ['%name' => $this->getPattern()->label()]);
    }
    catch (\Exception) {
      return new TranslatableMarkup('Invalid/broken no-code component');
    }
  }

  protected function getSourceLabel(): TranslatableMarkup {
    return new TranslatableMarkup('No-code component');
  }

  /**
   * Gets the props of this version that are new since an earlier version.
   *
   * Pages that already use the component get the example value of such a
   * prop, even an optional one, because the prop may replace a value that the
   * component's tree showed before. A prop without an example stays empty.
   *
   * @param array<string, array<string, mixed>> $previous_prop_field_definitions
   *   The prop field definitions of the earlier version.
   *
   * @return list<string>
   *   The names of the new props that have an example.
   *
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentInstanceUpdater::update()
   */
  public function getNewPropsWithExample(array $previous_prop_field_definitions): array {
    $properties = $this->getMetadata()->schema['properties'] ?? [];
    $new_props = \array_keys(\array_diff_key($this->configuration['prop_field_definitions'], $previous_prop_field_definitions));
    return \array_values(\array_filter(
      \array_map('strval', $new_props),
      static fn (string $name): bool => \array_key_exists(0, $properties[$name]['examples'] ?? []),
    ));
  }

  /**
   * {@inheritdoc}
   *
   * An instance of an earlier version also gets the example value of each
   * prop that is new in the active version.
   *
   * @see ::getNewPropsWithExample()
   */
  public function hydrateComponent(array $explicit_input, array $slot_definitions, array $active_required_explicit_inputs): array {
    return parent::hydrateComponent($explicit_input, $slot_definitions, $active_required_explicit_inputs + $this->getActiveNewPropInputs());
  }

  /**
   * Gets the default inputs of the props that are new in the active version.
   *
   * @return array<string, mixed>
   *   The default inputs, keyed by prop name.
   */
  private function getActiveNewPropInputs(): array {
    $component = Component::load(NoCodeDiscovery::getComponentConfigEntityId($this->getSourceSpecificComponentId()));
    if (!$component instanceof Component) {
      return [];
    }
    $active_version = $component->getActiveVersion();
    $active_definitions = $component->getSettings($active_version)['prop_field_definitions'] ?? [];
    if (\array_diff_key($active_definitions, $this->configuration['prop_field_definitions']) === []) {
      return [];
    }
    $loaded_version = $component->getLoadedVersion();
    $active_source = $component->loadVersion($active_version)->getComponentSource();
    // Avoid side effects.
    $component->loadVersion($loaded_version);
    \assert($active_source instanceof self);
    $new_props = $active_source->getNewPropsWithExample($this->configuration['prop_field_definitions']);
    return \array_intersect_key($active_source->getDefaultExplicitInput(), \array_flip($new_props));
  }

  /**
   * {@inheritdoc}
   *
   * Renders the pattern's tree with the instance's props. Its components are
   * not annotated, so the editor selects the instance as a whole.
   */
  public function renderComponent(array $inputs, array $slot_definitions, string $componentUuid, bool $isPreview): array {
    $pattern = $this->getPattern();
    $outlets = [];
    foreach ($pattern->getSlots() as $name => $slot) {
      $outlets[$slot['component_uuid'] . '/' . $slot['slot_name']] = $name;
    }
    $tree = NoCodeRenderContext::render(
      (string) $pattern->id(),
      $inputs[self::EXPLICIT_INPUT_NAME] ?? [],
      $outlets,
      static fn (): array => $pattern->getComponentTree()->toRenderable($pattern),
    );
    $build = [
      'tree' => $tree,
      '#canvas_no_code_uuid' => $componentUuid,
      '#canvas_no_code_preview' => $isPreview,
    ];
    // The resolved props' cacheability.
    $cacheability = new CacheableMetadata();
    foreach ($inputs[self::EXPLICIT_INPUT_NAME] ?? [] as $result) {
      \assert($result instanceof EvaluationResult);
      $cacheability->addCacheableDependency($result);
    }
    $cacheability->addCacheableDependency($pattern)->applyTo($build);
    return $build;
  }

  /**
   * {@inheritdoc}
   *
   * Replaces each outlet in the rendered tree with the instance's content for
   * that slot.
   */
  public function setSlots(array &$build, array $slots): void {
    $uuid = $build['#canvas_no_code_uuid'];
    $preview = $build['#canvas_no_code_preview'];
    $fill = static function (array &$element) use (&$fill, $slots, $uuid, $preview): void {
      foreach ($element as &$child) {
        if (!\is_array($child)) {
          continue;
        }
        $name = $child[NoCodeRenderContext::OUTLET_KEY] ?? NULL;
        if (!\is_string($name)) {
          $fill($child);
          continue;
        }
        $child = ['content' => $slots[$name] ?? []];
        // Annotate the slot, so the editor can drop into it.
        if ($preview) {
          $child['#prefix'] = Markup::create("<!-- canvas-slot-start-$uuid/$name -->");
          $child['#suffix'] = Markup::create("<!-- canvas-slot-end-$uuid/$name -->");
        }
      }
    };
    $fill($build);
  }

}
