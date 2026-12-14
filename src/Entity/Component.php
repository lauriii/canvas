<?php

declare(strict_types=1);

namespace Drupal\canvas\Entity;

use Drupal\canvas\Audit\ComponentAudit;
use Drupal\canvas\Audit\RevisionAuditEnum;
use Drupal\canvas\CanvasConfigUpdater;
use Drupal\canvas\ClientSideRepresentation;
use Drupal\canvas\ComponentSource\ComponentSourceInterface;
use Drupal\canvas\ComponentSource\ComponentSourceManager;
use Drupal\canvas\ComponentSource\ComponentSourceWithSlotsInterface;
use Drupal\canvas\Element\RenderSafeComponentContainer;
use Drupal\canvas\EntityHandlers\ContentCreatorVisibleCanvasConfigEntityAccessControlHandler;
use Drupal\canvas\EntityHandlers\VersionedConfigEntityStorage;
use Drupal\canvas\Form\ComponentListBuilder;
use Drupal\canvas\Plugin\Canvas\ComponentSource\Fallback;
use Drupal\canvas\Plugin\Canvas\ComponentSource\Marker;
use Drupal\canvas\Plugin\VersionedConfigurationSubsetSingleLazyPluginCollection;
use Drupal\canvas\Style\ComponentStyles;
use Drupal\Core\Cache\CacheableMetadata;
use Drupal\Core\Cache\RefinableCacheableDependencyInterface;
use Drupal\Core\Config\Schema\Mapping;
use Drupal\Core\Entity\Attribute\ConfigEntityType;
use Drupal\Core\Entity\EntityStorageInterface;
use Drupal\Core\Entity\Query\QueryInterface;
use Drupal\Core\Entity\Routing\AdminHtmlRouteProvider;
use Drupal\Core\Extension\ModuleHandlerInterface;
use Drupal\Core\Extension\ThemeHandlerInterface;
use Drupal\Core\Form\EnforcedResponseException;
use Drupal\Core\Form\Exception\BrokenPostRequestException;
use Drupal\Core\Form\FormAjaxException;
use Drupal\Core\Render\Markup;
use Drupal\Core\Render\RendererInterface;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Drupal\Core\Theme\ThemeInitializationInterface;
use Symfony\Component\Validator\Context\ExecutionContextInterface;

/**
 * A config entity that exposes a component to the Drupal Canvas UI.
 *
 * Each component provided by a ComponentSource plugin that meets that source's
 * requirements gets a corresponding (enabled) Component config entity. Every
 * enabled Component config entity is available to Site Builders and Content
 * Creators to be placed in Canvas component trees.
 *
 * @see docs/components.md
 * @see \Drupal\canvas\ComponentSource\ComponentSourceInterface
 *
 * @phpstan-type ComponentConfigEntityId string
 */
#[ConfigEntityType(
  id: self::ENTITY_TYPE_ID,
  label: new TranslatableMarkup('Component'),
  label_singular: new TranslatableMarkup('component'),
  label_plural: new TranslatableMarkup('components'),
  label_collection: new TranslatableMarkup('Components'),
  admin_permission: self::ADMIN_PERMISSION,
  handlers: [
    'access' => ContentCreatorVisibleCanvasConfigEntityAccessControlHandler::class,
    'storage' => VersionedConfigEntityStorage::class,
    'list_builder' => ComponentListBuilder::class,
    'route_provider' => [
      'html' => AdminHtmlRouteProvider::class,
    ],
  ],
  entity_keys: [
    'id' => 'id',
    'label' => 'label',
    'status' => 'status',
  ],
  links: [
    'collection' => '/admin/appearance/component',
    'enable' => '/admin/appearance/component/{id}/enable',
    'disable' => '/admin/appearance/component/{id}/disable',
    'audit' => '/admin/appearance/component/{id}/audit',
  ],
  config_export: [
    'label',
    'id',
    'source',
    'source_local_id',
    'provider',
    'active_version',
    'versioned_properties',
  ],
  constraints: [
    'ImmutableProperties' => [
      'properties' => ['id', 'source', 'source_local_id'],
    ],
  ],
)]
final class Component extends VersionedConfigEntityBase implements ComponentInterface, CanvasHttpApiEligibleConfigEntityInterface, FolderItemInterface {

  public const string ADMIN_PERMISSION = 'administer components';

  public const string ENTITY_TYPE_ID = 'component';

  /**
   * The component entity ID.
   */
  protected string $id;

  /**
   * The human-readable label of the component.
   */
  protected ?string $label;

  /**
   * The source plugin ID.
   */
  protected string $source;

  /**
   * The ID identifying the component within a source.
   */
  protected string $source_local_id;

  /**
   * The provider of this component: a valid module or theme name, or NULL.
   *
   * NULL must be used to signal it's not provided by an extension. This is used
   * for "code components" for example — which are provided by entities.
   *
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent
   */
  protected ?string $provider;

  /**
   * Holds the plugin collection for the source plugin.
   */
  protected ?VersionedConfigurationSubsetSingleLazyPluginCollection $sourcePluginCollection = NULL;

  /**
   * Tracks the new versions created during its lifetime, until saving.
   *
   * @see ::preSave()
   */
  protected array $newVersionsDuringLifeTime = [];

  /**
   * {@inheritdoc}
   *
   * This always throws, but PHPStan reads __sleep()'s return type from its
   * magic-method signature (array), so it cannot see a `never` declaration.
   */
  // @phpstan-ignore canvas.requireNeverReturnType
  public function __sleep(): array {
    // @see \Drupal\Core\Database\Connection::__sleep()
    // @see \Drupal\Core\Site\Settings::__sleep()
    throw new \LogicException('The Canvas Component config entity type should never be serialized; it should always be loaded when needed.');
  }

  /**
   * {@inheritdoc}
   */
  public function id(): string {
    return $this->id;
  }

  /**
   * {@inheritdoc}
   */
  public function getComponentSource(): ComponentSourceInterface {
    return $this->sourcePluginCollection()->get($this->getComponentSourcePluginId());
  }

  /**
   * Determines the Component Source plugin ID for the active version.
   *
   * The special `fallback` version automatically causes the `fallback`
   * Component Source plugin to be used.
   *
   * Note: if a reintroduced component no longer has the same schema/shape for
   * its explicit input, a meaningful error message will inform the user that
   * the stored explicit input is not valid explicit input.
   *
   * @see \Drupal\canvas\Entity\Component::onDependencyRemoval()
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\Fallback
   * @see \Drupal\canvas\Element\RenderSafeComponentContainer
   */
  private function getComponentSourcePluginId(): string {
    return $this->active_version === ComponentInterface::FALLBACK_VERSION
      ? ComponentInterface::FALLBACK_VERSION
      : $this->source;
  }

  /**
   * {@inheritdoc}
   *
   * @throws \Drupal\Core\Config\Schema\SchemaIncompleteException
   *
   * @phpstan-ignore-next-line throws.unusedType
   */
  public function save() {
    return parent::save();
  }

  /**
   * Gets the unique (plugin) interfaces for passed Component config entity IDs.
   *
   * @param array<ComponentConfigEntityId> $ids
   *   A list of (unique) Component config entity IDs.
   *
   * @return string[]
   *   The corresponding list of PHP FQCNs. Depending on the component type,
   *   this may be one unique class per Component config entity (ID), or the
   *   same class for all.
   *   For example: all SDC-sourced Canvas Components use the same (plugin)
   *   class (and even interface) interface, but every Block plugin-sourced
   *   Canvas Components has a unique (plugin) class, and often even a unique
   *   (plugin) interface.
   *   @see \Drupal\Core\Theme\ComponentPluginManager::$defaults
   */
  public static function getClasses(array $ids): array {
    return array_values(array_unique(array_filter(\array_map(
      static fn (Component $component): ?string => $component->getComponentSource()->getReferencedPluginClass(),
      Component::loadMultiple($ids)
    ))));
  }

  /**
   * Returns the source plugin collection.
   */
  private function sourcePluginCollection(): VersionedConfigurationSubsetSingleLazyPluginCollection {
    if (\is_null($this->sourcePluginCollection)) {
      $source_plugin_id = $this->getComponentSourcePluginId();
      $source_plugin_configuration = match ($source_plugin_id) {
        ComponentInterface::FALLBACK_VERSION => [
          // Use the slot definitions from the fallback metadata from the last
          // active version when the Fallback ComponentSource plugin was
          // activated, to fall back to the version-specific slots, without
          // duplicating them into the Fallback component source-specific
          // settings.
          // TRICKY: race condition: when creating the fallback version, the
          // `last_active_version` setting won't exist yet.
          // @see ::setSettings()
          'slots' => \array_key_exists('last_active_version', $this->getSettings())
            ? $this->versioned_properties[$this->getSettings()['last_active_version']]['fallback_metadata']['slot_definitions']
            : [],
          ...$this->getSettings(),
        ],
        default => [
          // The immutable plugin ID which is not part of the component source-
          // specific settings.
          'local_source_id' => $this->source_local_id,
          // The mutable plugin settings.
          ...$this->getSettings(),
        ],
      };
      $plugin_key_to_not_write_to_config = match ($source_plugin_id) {
        ComponentInterface::FALLBACK_VERSION => 'slots',
        default => 'local_source_id',
      };
      $this->sourcePluginCollection = new VersionedConfigurationSubsetSingleLazyPluginCollection(
        [$plugin_key_to_not_write_to_config],
        \Drupal::service(ComponentSourceManager::class),
        $source_plugin_id,
        $source_plugin_configuration
      );
    }
    return $this->sourcePluginCollection;
  }

  /**
   * {@inheritdoc}
   */
  public function getPluginCollections(): array {
    return [
      'settings' => $this->sourcePluginCollection(),
    ];
  }

  /**
   * Works around the `ExtensionExists` constraint requiring a fixed type.
   *
   * @see \Drupal\Core\Extension\Plugin\Validation\Constraint\ExtensionExistsConstraintValidator
   * @see https://www.drupal.org/node/3353397
   */
  public static function providerExists(?string $provider): bool {
    if (\is_null($provider)) {
      return TRUE;
    }
    $container = \Drupal::getContainer();
    return $container->get(ModuleHandlerInterface::class)->moduleExists($provider) || $container->get(ThemeHandlerInterface::class)->themeExists($provider);
  }

  /**
   * {@inheritdoc}
   *
   * Override the parent to enforce the string return type.
   *
   * @see \Drupal\Core\Entity\EntityStorageBase::create
   */
  public function uuid(): string {
    /** @var string */
    return parent::uuid();
  }

  /**
   * {@inheritdoc}
   *
   * This corresponds to `Component` in openapi.yml.
   *
   * @see ui/src/types/Component.ts
   * @see docs/adr/0005-Keep-the-front-end-simple.md
   */
  public function normalizeForClientSide(): ClientSideRepresentation {
    $component_config_entity_uuid = $this->uuid();

    $source = $this->getComponentSource();
    // ComponentSourceInterface::isBroken() only catches Components we already
    // know are broken. A Component can still crash while its preview is built
    // or rendered, so guard that too and treat any such crash as another form
    // of brokenness, so one Component's normalization failing cannot turn an
    // API response into a 500.
    // @see \Drupal\canvas\Controller\ApiConfigControllers::list()
    $is_broken = $source->isBroken();
    $component_context = $is_broken
      ? 'API'
      : \sprintf('Preview rendering component %s.', $this->label());
    try {
      if ($is_broken) {
        // A broken Component is IMPOSSIBLE to instantiate. The UI should
        // render this Component differently, and disallow the user from
        // instantiating it. Its preview only conveys the brokenness.
        $info = [];
        $component_build = $source->renderComponent([], [], $component_config_entity_uuid, TRUE);
      }
      else {
        $info = $source->getClientSideInfo($this);
        $component_build = $info['build'] + [
          // Wrap each rendered component instance in HTML comments that allow
          // the client side to identify it.
          // @see \Drupal\canvas\Plugin\DataType\ComponentTreeHydrated::renderify()
          '#prefix' => Markup::create("<!-- canvas-start-$component_config_entity_uuid -->"),
          '#suffix' => Markup::create("<!-- canvas-end-$component_config_entity_uuid -->"),
        ];
        unset($info['build']);
      }

      // Wrap in a render-safe container.
      // @todo Remove all the wrapping-in-RenderSafeComponentContainer complexity and make ComponentSourceInterface::renderComponent() for that instead in https://www.drupal.org/i/3521041
      $build = [
        '#type' => RenderSafeComponentContainer::PLUGIN_ID,
        '#component' => $component_build,
        '#component_context' => $component_context,
        '#component_uuid' => $component_config_entity_uuid,
        '#is_preview' => TRUE,
      ];

      // Despite the Component being available in its ComponentSource, it may
      // crash during rendering. The preview of a Component config entity
      // should be as rich and precise as possible, so rather than letting
      // \Drupal\canvas\ClientSideRepresentation::renderPreviewIfAny() do the
      // rendering, already render it early here.
      \Drupal::service(RendererInterface::class)->renderInIsolation($build);

      // It is possible that despite ComponentSourceInterface::isBroken()
      // saying the Component is not broken, it still crashes during
      // rendering. Consider this another form of brokenness.
      $info['broken'] = $is_broken || \array_key_exists('#render_crashed', $build);
    }
    // Let form components enforce a response: these flow-control exceptions
    // must keep bubbling up, exactly as the render-safe container itself lets
    // them through.
    // @see \Drupal\canvas\Element\RenderSafeComponentContainer::renderComponent()
    // @todo When Drupal core includes https://www.drupal.org/i/2367555: remove this catch.
    catch (EnforcedResponseException | FormAjaxException | BrokenPostRequestException $e) {
      throw $e;
    }
    catch (\Throwable $e) {
      $build = RenderSafeComponentContainer::handleComponentException(
        $e,
        componentContext: $component_context,
        isPreview: TRUE,
        componentUuid: $component_config_entity_uuid,
        component_exception_cacheability: CacheableMetadata::createFromObject($this),
      );
      $info = ['broken' => TRUE];
    }

    $component_styles = \Drupal::service(ComponentStyles::class);
    // Empty limits are sent as an object, as openapi.yml defines them.
    $parts = \array_map(
      static fn (array $part): array => ['limits' => $part['limits'] ?: new \stdClass()] + $part,
      $component_styles->isActive() ? $component_styles->partsFor($this) : [],
    );
    return ClientSideRepresentation::create(
      values: $info + [
        'id' => $this->id(),
        'name' => (string) $this->label(),
        'library' => $this->computeUiLibrary()->value,
        'source' => (string) $this->getComponentSource()->getPluginDefinition()['label'],
        'version' => $this->getActiveVersion(),
        // The styles the active version accepts, only when styles are active.
        // Every instance, whatever its version, renders with these.
        // @see \Drupal\canvas\Style\ComponentStyles::forComponent()
        // @see \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList::getHydratedValue()
        ...($component_styles->isActive() ? ['styles' => $component_styles->forComponent($this)] : []),
        // Per-style limits on the choices, such as color folders.
        // @see \Drupal\canvas\Style\ComponentStyles::limitsFor()
        ...($component_styles->isActive() && ComponentStyles::limitsFor($this) !== [] ? ['styleLimits' => ComponentStyles::limitsFor($this)] : []),
        // @see \Drupal\canvas\Style\ComponentStyles::partsFor()
        ...($component_styles->isActive() && $parts !== [] ? ['styleParts' => $parts] : []),
      ],
      preview: $build,
    )->addCacheableDependency($this)
      ->addCacheTags($component_styles->definitionsCacheability()['tags']);
  }

  /**
   * Uses heuristics to compute the appropriate "library" in the Canvas UI.
   *
   * Each Component appears in a well-defined "library" in the Canvas UI. This
   * is a set of heuristics with a particular decision tree.
   *
   * @see https://www.drupal.org/project/canvas/issues/3498419#comment-15997505
   */
  private function computeUiLibrary(): LibraryEnum {
    $config = \Drupal::configFactory()->loadMultiple(['core.extension', 'system.theme']);
    $installed_modules = [
      'core',
      ...\array_keys($config['core.extension']->get('module')),
    ];
    // @see \Drupal\Core\Extension\ThemeHandler::getDefault()
    $default_theme = $config['system.theme']->get('default');
    // We need to get the hierarchy of base themes from the current theme.
    $theme_with_ancestors = static::getDefaultThemeWithAncestors($default_theme);

    // 1. Is the component dynamic (consumes implicit inputs/context or has
    // logic)?
    if ($this->getComponentSource()->getPluginDefinition()['supportsImplicitInputs']) {
      return LibraryEnum::DynamicComponents;
    }

    // 2. Is the component provided by a module?
    if (\in_array($this->provider, $installed_modules, TRUE)) {
      return $this->provider === 'canvas'
        // 2.B Is the providing module Canvas?
        ? LibraryEnum::Elements
        : LibraryEnum::ExtensionComponents;
    }

    // 3. Is the component provided by the default theme (or its base theme)?
    if (\in_array($this->provider, $theme_with_ancestors, TRUE)) {
      return LibraryEnum::PrimaryComponents;
    }

    // 4. Is the component provided by neither a theme nor a module?
    if ($this->provider === NULL) {
      return LibraryEnum::PrimaryComponents;
    }

    throw new \LogicException('A Component is being normalized that belongs in no Canvas UI library.');
  }

  /**
   * {@inheritdoc}
   *
   * @see docs/config-management.md#3.1
   */
  public static function createFromClientSide(array $data): never {
    throw new \LogicException('Not supported: read-only for the client side, mutable only on the server side.');
  }

  /**
   * {@inheritdoc}
   *
   * @see docs/config-management.md#3.1
   */
  public function updateFromClientSide(array $data): never {
    throw new \LogicException('Not supported: read-only for the client side, mutable only on the server side.');
  }

  /**
   * {@inheritdoc}
   */
  public static function refineListQuery(QueryInterface &$query, RefinableCacheableDependencyInterface $cacheability): void {
    $container = \Drupal::getContainer();
    $theme_handler = $container->get(ThemeHandlerInterface::class);
    $installed_themes = \array_keys($theme_handler->listInfo());
    $default_theme = $theme_handler->getDefault();

    // We need to get the hierarchy of base themes from the current theme.
    $theme_with_ancestors = static::getDefaultThemeWithAncestors($default_theme);

    // Omit Components provided by installed-but-not-default themes. This keeps
    // all other Components:
    // - module-provided ones
    // - default theme-provided
    // - provided by something else than an extension, such as an entity.
    $or_group = $query->orConditionGroup()
      ->condition('provider', operator: 'NOT IN', value: array_diff($installed_themes, $theme_with_ancestors))
      ->condition('provider', operator: 'IS NULL');
    $query->condition($or_group);

    // Reflect the conditions added to the query in the cacheability.
    $cacheability->addCacheTags([
      // The set of installed themes is stored in the `core.extension` config.
      'config:core.extension',
      // The default theme is stored in the `system.theme` config.
      'config:system.theme',
    ]);

    // @todo Ignore Components provided by ComponentSourceWithSwitchCasesInterface sources in https://www.drupal.org/project/canvas/issues/3525797
    // (Not ignoring them is a way to show these Components in the UI, which is
    // how we're bootstrapping the p13n component source functionality: it
    // allows the BE to be built ahead of the FE.)
  }

  /**
   * Computes the theme ancestry chain.
   *
   * @return array<string>
   */
  private static function getDefaultThemeWithAncestors(string $default_theme): array {
    $container = \Drupal::getContainer();
    $theme_initialization = $container->get(ThemeInitializationInterface::class);
    $theme_object = $theme_initialization->getActiveThemeByName($default_theme);
    $theme_ancestors = \array_keys($theme_object->getBaseThemeExtensions());
    return [...$theme_ancestors, $default_theme];
  }

  /**
   * {@inheritdoc}
   */
  public function getSettings(?string $version = NULL): array {
    if ($version !== NULL) {
      self::assertVersionExists($version);
      // The version key is the given version string, except in one case.
      $version_key = $version === $this->active_version ? self::ACTIVE_VERSION : $version;
      return $this->versioned_properties[$version_key]['settings'] ?? [];
    }
    return $this->get('settings') ?? [];
  }

  public function getSlotDefinitions(?string $version = NULL): array {
    if ($version !== NULL) {
      self::assertVersionExists($version);
      // The version key is the given version string, except in one case.
      $version_key = $version === $this->active_version ? self::ACTIVE_VERSION : $version;
      return $this->versioned_properties[$version_key]['fallback_metadata']['slot_definitions'] ?? [];
    }
    return $this->get('fallback_metadata')['slot_definitions'] ?? [];
  }

  /**
   * {@inheritdoc}
   */
  public function setSettings(array $settings): self {
    $this->set('settings', $settings);
    $this->sourcePluginCollection = NULL;
    return $this;
  }

  /**
   * {@inheritdoc}
   */
  public function loadVersion(string $version): static {
    $this->sourcePluginCollection = NULL;
    return parent::loadVersion($version);
  }

  /**
   * {@inheritdoc}
   *
   * @see \Drupal\canvas\EntityHandlers\CanvasConfigEntityAccessControlHandler
   */
  public function onDependencyRemoval(array $dependencies): bool {
    // If only module dependencies are being removed, there's nothing to do:
    // this Component cannot work any longer. So rely on the default
    // behavior of the config system: allow this to be deleted.
    // Note: The removal of module dependencies is prevented by an
    // uninstall validator. So this should only be possible by using force.
    // @see \Drupal\canvas\ComponentDependencyUninstallValidator
    // For themes, no uninstall validators exist in core,
    // so we need to avoid new instances and rely on fallbacks
    // by disabling the component entities instead of removing them.
    // Core will not add theme uninstall validators: the issue for them,
    // https://www.drupal.org/i/3550019, was closed as outdated after core
    // added a theme uninstall confirmation page that lists affected config.
    if (empty($dependencies['config'] ?? []) && empty($dependencies['theme'] ?? []) && empty($dependencies['content'] ?? [])) {
      return parent::onDependencyRemoval($dependencies);
    }

    // When it is affected, then if there's 0 component instances using it,
    // still there is nothing to do, because none of Drupal Canvas's config
    // entities are affected, nor are any Canvas fields on content entities.
    if (!\Drupal::service(ComponentAudit::class)->hasUsages($this, RevisionAuditEnum::All) && !\Drupal::service(ComponentAudit::class)->hasUsages($this, RevisionAuditEnum::AutoSave)) {
      return parent::onDependencyRemoval($dependencies);
    }

    // However, if there's >=1 component instance for it, make this Component
    // use the `fallback` component source plugin to avoid deleting dependent
    // Canvas config entities and breaking Canvas component trees in content
    // entities.
    $last_active_version = $this->getActiveVersion();
    $this->createVersion(ComponentInterface::FALLBACK_VERSION)
      ->setSettings([
        'last_active_version' => $last_active_version,
      ])
      // Disable this Component: prevent more instances getting created.
      ->disable();
    parent::onDependencyRemoval($dependencies);
    return TRUE;
  }

  protected static function getConfigUpdater(): CanvasConfigUpdater {
    return \Drupal::service(CanvasConfigUpdater::class);
  }

  /**
   * Computes the `fallback_metadata` except when using the `fallback` source.
   *
   * @return void
   */
  private function populateFallbackMetadata(): void {
    \assert($this->isLoadedVersionActiveVersion());
    $source = $this->getComponentSource();

    if ($source instanceof Fallback) {
      return;
    }

    $this->versioned_properties[VersionedConfigEntityBase::ACTIVE_VERSION]['fallback_metadata']['slot_definitions'] = NULL;
    if ($source instanceof ComponentSourceWithSlotsInterface) {
      $this->versioned_properties[VersionedConfigEntityBase::ACTIVE_VERSION]['fallback_metadata']['slot_definitions'] = \array_map(
        self::cleanSlotDefinition(...),
        $source->getSlotDefinitions(),
      );
    }
  }

  public function preSave(EntityStorageInterface $storage): void {
    // Keep the empty slot marker disabled, even when a recipe config action
    // enables all components.
    // @see config/install/canvas.component.marker.empty_slot.yml
    if ($this->id() === Marker::EMPTY_SLOT_COMPONENT_ID) {
      $this->setStatus(FALSE);
    }
    if (!$this->isSyncing()) {
      $this->getConfigUpdater()->updatePropFieldDefinitionsWithRequiredFlag($this);
      $this->getConfigUpdater()->updatePropFieldDefinitionsUsingTextValue($this);
      $this->getConfigUpdater()->updatePropOrder($this);
      $this->getConfigUpdater()->unsetComponentCategoryProperty($this);
      $this->getConfigUpdater()->updateMultiBundleReferencePropExpressionToMultiBranch($this);
      $this->getConfigUpdater()->updateListFloatComponentVersionHash($this);
      $this->getConfigUpdater()->updatePropFieldDefinitionsWithDerivedSchemaMetadata($this);
    }
    parent::preSave($storage);

    // Populates the fallback metadata for the active version.
    $this->populateFallbackMetadata();
    // If multiple versions were created, they must all have been for the same
    // implementation of that component: that cannot change mid-request! Hence
    // use the same fallback metadata for all those versions.
    // all the versions that were created during this .
    foreach ($this->newVersionsDuringLifeTime as $new_version) {
      if ($new_version === $this->getActiveVersion()) {
        continue;
      }
      // If a version was created and immediately deleted, it doesn't need any
      // fallback metadata.
      if (!\in_array($new_version, $this->getVersions(), TRUE)) {
        continue;
      }
      $this->versioned_properties[$new_version]['fallback_metadata'] = $this->versioned_properties[VersionedConfigEntityBase::ACTIVE_VERSION]['fallback_metadata'];
    }
    $this->newVersionsDuringLifeTime = [];
  }

  /**
   * {@inheritdoc}
   */
  public function createVersion(string $version): static {
    parent::createVersion($version);
    $this->newVersionsDuringLifeTime[] = $version;
    return $this;
  }

  public function postSave(EntityStorageInterface $storage, $update = TRUE): void {
    parent::postSave($storage, $update);

    $is_syncing = \Drupal::isConfigSyncing();
    // Recipes inconsistently claim to be syncing: they do when installing
    // modules, but not when installing configuration. Treat the latter as
    // syncing too, so recipe-provided Components do not auto-create Folders.
    // RecipeRunner::isApplying() is too broad for this: it is also TRUE while a
    // recipe's content is imported, when Components that the recipe does not
    // provide are generated. Those must be placed in their default Folder.
    // @see \Drupal\canvas\EventSubscriber\RecipeSubscriber::ensureComponentsExist()
    if (\in_array('installRecipeConfig', array_column(debug_backtrace(), 'function'), TRUE)) {
      $is_syncing = TRUE;
    }

    // For new Components, auto-create Folders based on their category.
    if (!$update && !$is_syncing) {
      $category = $this->getComponentSource()->determineDefaultFolder();

      $folder = Folder::loadByNameAndConfigEntityTypeId((string) $category, self::ENTITY_TYPE_ID);
      if (empty($folder)) {
        $folder = Folder::create([
          'name' => $category,
          'weight' => 0,
          'status' => TRUE,
          'configEntityTypeId' => self::ENTITY_TYPE_ID,
        ]);
      }
      $folder->addItems([$this->id])->save();
    }
  }

  /**
   * Validates the active version.
   *
   * To be used with the `Callback` constraint.
   *
   * @param string $active_version
   *   The Component's active version to validate.
   * @param \Symfony\Component\Validator\Context\ExecutionContextInterface $context
   *   The validation execution context.
   *
   * @see \Symfony\Component\Validator\Constraints\CallbackValidator
   */
  public static function validateActiveVersion(string $active_version, ExecutionContextInterface $context): void {
    if ($active_version === ComponentInterface::FALLBACK_VERSION) {
      // No need to validate the fallback version.
      return;
    }

    // @phpstan-ignore-next-line
    $component = $context->getObject()->getParent();
    \assert($component instanceof Mapping);
    \assert($component->getDataDefinition()->getDataType() === 'canvas.component.*');
    // The version should be based on the source-specific settings for this
    // version, not on anything else (certainly not the fallback metadata.)
    $raw = $component->getValue();
    try {
      $source = \Drupal::service(ComponentSourceManager::class)
        ->createInstance($raw['source'], [
          'local_source_id' => $raw['source_local_id'],
          ...$raw['versioned_properties'][VersionedConfigEntityInterface::ACTIVE_VERSION]['settings'],
        ]);
      \assert($source instanceof ComponentSourceInterface);
      $expected_version = $source->generateVersionHash();
    }
    catch (\Exception) {
      // Something more serious is wrong with this component, let existing
      // validation trap things like missing plugins or dependencies.
      return;
    }
    if ($expected_version !== $active_version) {
      $context->addViolation('The version @actual_version does not match the hash of the settings for this version, expected @expected_version.', [
        '@actual_version' => $active_version,
        '@expected_version' => $expected_version,
      ]);
    }
  }

  /**
   * Clean slot definitions to remove unsupported keys.
   *
   * @param array $definition
   *
   * @return array{title: string, description?: string, examples: string[]}
   *   Clean definitions.
   */
  private static function cleanSlotDefinition(array $definition): array {
    // Some SDC have additional keys in their slot definitions. Remove those
    // that aren't specified in the SDC metadata schema and in our config
    // schema.
    // @todo When Drupal core includes https://www.drupal.org/i/3522623: remove this, because core then enforces it.
    /** @var array{title: string, description?: string, examples: string[]} */
    return \array_intersect_key($definition, array_flip([
      'title',
      'description',
      'examples',
    ]));
  }

}
