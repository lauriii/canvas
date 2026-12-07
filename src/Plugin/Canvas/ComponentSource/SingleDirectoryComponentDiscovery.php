<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Canvas\ComponentSource;

use Drupal\canvas\ComponentDoesNotMeetRequirementsException;
use Drupal\canvas\ComponentMetadataRequirementsChecker;
use Drupal\canvas\ComponentSource\ComponentCandidatesDiscoveryInterface;
use Drupal\canvas\PropShape\PropShapeRepositoryInterface;
use Drupal\canvas\Style\StyleDeclaration;
use Drupal\Core\Theme\ComponentPluginManager;
use Symfony\Component\DependencyInjection\ContainerInterface;

/**
 * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\SingleDirectoryComponent
 * @internal
 */
final class SingleDirectoryComponentDiscovery extends JsonSchemaPropsComponentDiscoveryBase implements ComponentCandidatesDiscoveryInterface {

  public function __construct(
    PropShapeRepositoryInterface $propShapeRepository,
    private readonly ComponentPluginManager $componentPluginManager,
  ) {
    parent::__construct($propShapeRepository);
  }

  /**
   * {@inheritdoc}
   */
  public static function create(ContainerInterface $container): self {
    return new static(
      $container->get(PropShapeRepositoryInterface::class),
      $container->get(ComponentPluginManager::class),
    );
  }

  /**
   * {@inheritdoc}
   */
  public function discover(): array {
    $definitions = $this->componentPluginManager->getDefinitions();
    return array_filter(
      $definitions,
      // Automatically ignore `noUi` SDCs.
      fn (array $definition): bool => ($definition['noUi'] ?? FALSE) === FALSE,
    );
  }

  /**
   * {@inheritdoc}
   */
  public function checkRequirements(string $source_specific_id): void {
    \assert(\array_key_exists($source_specific_id, $this->discover()), $source_specific_id);

    // Special case exception for 'all-props' SDC.
    // (This is used to develop support for more prop shapes.)
    if ($source_specific_id === 'sdc_test_all_props:all-props') {
      return;
    }

    $definition = $this->componentPluginManager->getDefinition($source_specific_id);

    if (isset($definition['status']) && $definition['status'] === 'obsolete') {
      throw new ComponentDoesNotMeetRequirementsException(['Component has "obsolete" status']);
    }

    $component_plugin = $this->componentPluginManager->createInstance($source_specific_id);

    if ($component_plugin->metadata->noUi) {
      throw new ComponentDoesNotMeetRequirementsException(['Component flagged "noUi".']);
    }

    // A malformed style declaration makes the SDC ineligible, like any other
    // metadata problem, and is listed with them.
    $canvas = $definition['thirdPartySettings']['canvas'] ?? [];
    $messages = \is_array($canvas)
      ? StyleDeclaration::validateAuthored($canvas)
      : ['[thirdPartySettings.canvas] must be a map.'];
    try {
      ComponentMetadataRequirementsChecker::check(
        $definition['id'],
        $component_plugin->metadata,
        $definition['props']['required'] ?? [],
      );
    }
    catch (ComponentDoesNotMeetRequirementsException $e) {
      $messages = [...$e->getMessages(), ...$messages];
    }
    if ($messages !== []) {
      throw new ComponentDoesNotMeetRequirementsException($messages);
    }
  }

  /**
   * {@inheritdoc}
   */
  public function computeComponentSettings(string $source_specific_id): array {
    \assert(\array_key_exists($source_specific_id, $this->discover()), $source_specific_id);
    $component_plugin = $this->componentPluginManager->createInstance($source_specific_id);
    // SDC authors opt in with `thirdPartySettings.canvas.styles`, for the
    // root and for each named part: a list of style IDs, a map of style ID to
    // limit, or '*' for every style. Omitted or empty means none, the default,
    // so the version hash does not change for SDCs without it.
    // ::checkRequirements() has already checked the shape: a malformed
    // declaration makes the SDC ineligible instead of having entries skipped.
    // @see \Drupal\canvas\Style\StyleDeclaration::validateAuthored()
    // @see \Drupal\canvas\Style\ComponentStyles::defaultSetting()
    // @see \Drupal\canvas\Style\StyleDeclaration
    // @see `type: canvas.component_source_settings.sdc`
    $definition = $component_plugin->getPluginDefinition();
    $canvas = \is_array($definition) ? ($definition['thirdPartySettings']['canvas'] ?? []) : [];
    return [
      'prop_field_definitions' => $this->getPropsForComponentPlugin($component_plugin),
      ...StyleDeclaration::fromAuthored(\is_array($canvas) ? $canvas : []),
    ];
  }

  /**
   * {@inheritdoc}
   */
  public function computeInitialComponentProvider(string $source_specific_id): ?string {
    \assert(\array_key_exists($source_specific_id, $this->discover()), $source_specific_id);
    $definition = $this->componentPluginManager->getDefinition($source_specific_id);
    return $definition['provider'];
  }

  /**
   * {@inheritdoc}
   */
  public function computeInitialComponentStatus(string $source_specific_id): bool {
    \assert(\array_key_exists($source_specific_id, $this->discover()), $source_specific_id);
    $component_plugin = $this->componentPluginManager->createInstance($source_specific_id);
    // Disabled if obsolete or flagged with noUi.
    $initial_status = !(
      $component_plugin->metadata->noUi
      || (isset($component_plugin->metadata->status) && $component_plugin->metadata->status === 'obsolete')
    );
    return $initial_status;
  }

  /**
   * {@inheritdoc}
   */
  public function computeCurrentComponentMetadata(string $source_specific_id): array {
    $definition = $this->componentPluginManager->getDefinition($source_specific_id);
    return [
      'label' => (string) ($definition['name'] ?? $definition['machineName']),
    ];
  }

  /**
   * {@inheritdoc}
   *
   *  The naming convention for SDC plugin components is
   *  [module/theme]:[component machine name]. Colon is invalid config entity
   *  name, so we replace it with '.'.
   *
   * @see \Drupal\Core\Plugin\Component::$machineName
   * @see https://www.drupal.org/docs/develop/theming-drupal/using-single-directory-components/api-for-single-directory-components
   */
  public static function getComponentConfigEntityId(string $source_specific_component_id): string {
    \assert(str_contains($source_specific_component_id, ':'));
    return \sprintf('%s.%s',
      SingleDirectoryComponent::SOURCE_PLUGIN_ID,
      str_replace(':', '.', $source_specific_component_id),
    );
  }

  /**
   * {@inheritdoc}
   */
  public static function getSourceSpecificComponentId(string $component_id): string {
    $prefix = SingleDirectoryComponent::SOURCE_PLUGIN_ID . '.';
    \assert(str_starts_with($component_id, $prefix));
    return str_replace('.', ':', substr($component_id, strlen($prefix)));
  }

}
