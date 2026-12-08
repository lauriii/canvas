<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Canvas\ComponentSource;

use Drupal\canvas\ComponentDoesNotMeetRequirementsException;
use Drupal\canvas\ComponentMetadataRequirementsChecker;
use Drupal\canvas\ComponentSource\ComponentCandidatesDiscoveryInterface;
use Drupal\canvas\Entity\Pattern;
use Drupal\canvas\PropShape\PropShapeRepositoryInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Plugin\Component as ComponentPlugin;
use Drupal\Core\Render\Component\Exception\InvalidComponentException;
use Symfony\Component\DependencyInjection\ContainerInterface;

/**
 * Discovers synced patterns as no-code components.
 *
 * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\NoCode
 * @phpstan-import-type ComponentSourceSpecificId from \Drupal\canvas\ComponentSource\ComponentCandidatesDiscoveryInterface
 * @internal
 */
final class NoCodeDiscovery extends JsonSchemaPropsComponentDiscoveryBase implements ComponentCandidatesDiscoveryInterface {

  public function __construct(
    PropShapeRepositoryInterface $propShapeRepository,
    private readonly EntityTypeManagerInterface $entityTypeManager,
  ) {
    parent::__construct($propShapeRepository);
  }

  public static function create(ContainerInterface $container): self {
    return new static(
      $container->get(PropShapeRepositoryInterface::class),
      $container->get(EntityTypeManagerInterface::class),
    );
  }

  /**
   * {@inheritdoc}
   *
   * @return array<ComponentSourceSpecificId, \Drupal\canvas\Entity\Pattern>
   */
  public function discover(): array {
    $patterns = $this->entityTypeManager->getStorage(Pattern::ENTITY_TYPE_ID)->loadMultiple();
    return \array_filter($patterns, static fn (Pattern $pattern): bool => $pattern->isSynced());
  }

  public function checkRequirements(string $source_specific_id): void {
    $pattern = $this->discover()[$source_specific_id] ?? NULL;
    if ($pattern === NULL) {
      throw new ComponentDoesNotMeetRequirementsException([\sprintf('The no-code component `%s` does not exist.', $source_specific_id)]);
    }

    try {
      $component_plugin = self::buildEphemeralSdcPluginInstance($pattern);
    }
    catch (InvalidComponentException $e) {
      throw new ComponentDoesNotMeetRequirementsException([$e->getMessage()]);
    }

    // The same requirements as code components, which share the prop format.
    // @see \Drupal\canvas\Entity\JavaScriptComponent::checkRequirements()
    ComponentMetadataRequirementsChecker::check(
      $component_plugin->getPluginId(),
      $component_plugin->metadata,
      $component_plugin->metadata->schema['required'] ?? [],
    );
  }

  public function computeComponentSettings(string $source_specific_id): array {
    \assert(\array_key_exists($source_specific_id, $this->discover()), $source_specific_id);
    return [
      'prop_field_definitions' => $this->getPropsForComponentPlugin(self::buildEphemeralSdcPluginInstance($this->discover()[$source_specific_id])),
    ];
  }

  public function computeInitialComponentProvider(string $source_specific_id): ?string {
    return NULL;
  }

  public function computeInitialComponentStatus(string $source_specific_id): bool {
    return TRUE;
  }

  public function computeCurrentComponentMetadata(string $source_specific_id): array {
    \assert(\array_key_exists($source_specific_id, $this->discover()), $source_specific_id);
    return [
      'label' => (string) $this->discover()[$source_specific_id]->label(),
      'status' => TRUE,
    ];
  }

  public static function getComponentConfigEntityId(string $source_specific_component_id): string {
    return NoCode::SOURCE_PLUGIN_ID . '.' . $source_specific_component_id;
  }

  public static function getSourceSpecificComponentId(string $component_id): string {
    $prefix = NoCode::SOURCE_PLUGIN_ID . '.';
    \assert(str_starts_with($component_id, $prefix));
    return substr($component_id, \strlen($prefix));
  }

  /**
   * Maps a synced pattern to an SDC plugin instance.
   *
   * @param \Drupal\canvas\Entity\Pattern $pattern
   *   A synced pattern.
   * @param array<string, array<string, mixed>>|null $prop_field_definitions
   *   (optional) The prop field definitions of an existing Component version,
   *   whose required props must keep being respected.
   *
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponentDiscovery::buildEphemeralSdcPluginInstance()
   */
  public static function buildEphemeralSdcPluginInstance(Pattern $pattern, ?array $prop_field_definitions = NULL): ComponentPlugin {
    $definition = $pattern->toSdcDefinition();
    if ($prop_field_definitions !== NULL) {
      $required = \array_keys(\array_filter($prop_field_definitions, static fn (array $definition): bool => $definition['required'] ?? FALSE));
      if (!empty($required)) {
        $definition['props']['required'] = \array_values(\array_intersect($required, $definition['props']['required'] ?? []));
      }
    }
    return new ComponentPlugin(['app_root' => '', 'enforce_schemas' => TRUE], $definition['id'], $definition);
  }

}
