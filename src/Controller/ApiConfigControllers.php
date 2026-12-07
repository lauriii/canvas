<?php

declare(strict_types=1);

namespace Drupal\canvas\Controller;

use Drupal\canvas\AssetRenderer;
use Drupal\canvas\Audit\ComponentAudit;
use Drupal\canvas\ClientSideRepresentation;
use Drupal\canvas\ComponentSource\ComponentSourceManager;
use Drupal\canvas\ContentTemplateRepository;
use Drupal\canvas\Entity\CanvasHttpApiEligibleConfigEntityInterface;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\ContentTemplate;
use Drupal\canvas\Entity\Pattern;
use Drupal\canvas\EntityHandlers\VisibleWhenDisabledCanvasConfigEntityAccessControlHandler;
use Drupal\canvas\Exception\ConstraintViolationException;
use Drupal\canvas\Plugin\Canvas\ComponentSource\Marker;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemListInstantiatorTrait;
use Drupal\Core\Access\AccessManagerInterface;
use Drupal\Core\Access\AccessResultInterface;
use Drupal\Core\Cache\Cache;
use Drupal\Core\Cache\CacheableJsonResponse;
use Drupal\Core\Cache\CacheableMetadata;
use Drupal\Core\Config\Entity\ConfigEntityTypeInterface;
use Drupal\Core\Entity\EntityStorageException;
use Drupal\Core\Entity\EntityTypeBundleInfoInterface;
use Drupal\Core\Entity\EntityTypeInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Render\RenderContext;
use Drupal\Core\Render\RendererInterface;
use Drupal\Core\Session\AccountProxyInterface;
use Drupal\Core\Session\AccountSwitcherInterface;
use Drupal\Core\Session\AnonymousUserSession;
use Drupal\Core\Url;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\ConflictHttpException;

/**
 * Controllers exposing HTTP API for interacting with Canvas's Config entities.
 *
 * @internal This HTTP API is intended only for the Canvas UI. These controllers
 *   and associated routes may change at any time.
 *
 * @see \Drupal\canvas\Entity\CanvasHttpApiEligibleConfigEntityInterface
 * @see \Drupal\canvas\ClientSideRepresentation
 */
final class ApiConfigControllers extends ApiControllerBase {

  use ComponentTreeItemListInstantiatorTrait;

  public function __construct(
    private readonly EntityTypeManagerInterface $entityTypeManager,
    private readonly EntityTypeBundleInfoInterface $bundleInfo,
    private readonly RendererInterface $renderer,
    private readonly AssetRenderer $assetRenderer,
    #[Autowire(param: 'renderer.config')]
    private readonly array $rendererConfig,
    private readonly AccountSwitcherInterface $accountSwitcher,
    private readonly AccessManagerInterface $accessManager,
    private readonly AccountProxyInterface $currentUser,
    private readonly ComponentSourceManager $componentSourceManager,
    private readonly ContentTemplateRepository $contentTemplateRepository,
    private readonly ComponentAudit $componentAudit,
  ) {}

  /**
   * Returns a list of enabled Canvas config entities in client representation.
   *
   * This controller provides a critical response for the Canvas UI. Therefore,
   * it should hence be as fast and cacheable as possible. High-cardinality
   * cache contexts (such as 'user' and 'session') result in poor cacheability.
   * Fortunately, these cache contexts only are present for the markup used for
   * previewing Canvas Components. So Canvas chooses to sacrifice accuracy of
   * the preview slightly to be able to guarantee strong cacheability and fast
   * responses.
   */
  public function list(string $canvas_config_entity_type_id): CacheableJsonResponse {
    $canvas_config_entity_type = $this->entityTypeManager->getDefinition($canvas_config_entity_type_id);
    \assert($canvas_config_entity_type instanceof ConfigEntityTypeInterface);

    // Load only enabled Canvas config entities if the config entity type:
    // - specifies the `status` property as a lookup key
    // - does not use the special "visible when disabled" access control handler
    $only_enabled = \in_array('status', $canvas_config_entity_type->getLookupKeys(), TRUE) && $canvas_config_entity_type->getHandlerClass('access') !== VisibleWhenDisabledCanvasConfigEntityAccessControlHandler::class;

    // Components are listed for adding new instances, so they need `use`
    // access, not just `view` access. Components that may only be seen are
    // listed by ::listDisabledComponents().
    // @see \Drupal\canvas\EntityHandlers\ComponentAccessControlHandler
    $operation = $canvas_config_entity_type_id === Component::ENTITY_TYPE_ID ? 'use' : 'view';

    [$normalizations, $cacheability] = $this->normalizeList(
      $canvas_config_entity_type,
      $only_enabled,
      static function (array $config_entities, CacheableMetadata $access_cacheability) use ($operation): array {
        return array_filter($config_entities, static function (CanvasHttpApiEligibleConfigEntityInterface $config_entity) use ($access_cacheability, $operation): bool {
          $access = $config_entity->access($operation, return_as_object: TRUE);
          // Keep the access result's cacheability too: access hooks may vary
          // it, for example by role, and then the list must vary the same way.
          $access_cacheability->addCacheableDependency($access);
          return $access->isAllowed();
        });
      },
    );

    return (new CacheableJsonResponse($normalizations))
      ->addCacheableDependency($cacheability);
  }

  /**
   * Lists the Components the current user may see, but may not add.
   *
   * The component list only lists Components the current user may add: with
   * `use` access. Existing instances of other Components still need their
   * client-side representation in the Canvas UI, for example to show their
   * name, their slots and their props form. This lists those, with the same
   * entries as the component list, keyed by Component ID:
   * - enabled Components with `view` access but without `use` access: a module
   *   restricts adding them for the current user. All of them are listed, even
   *   unused ones, because another user may add an instance at any time;
   * - disabled Components that any component tree uses, unless a module forbids
   *   `view` access, which means the current user may not even see them.
   *
   * Marker Components are never listed: the Canvas UI knows them.
   *
   * @see ::list()
   * @see \Drupal\canvas\EntityHandlers\ComponentAccessControlHandler
   */
  public function listDisabledComponents(): CacheableJsonResponse {
    $component_entity_type = $this->entityTypeManager->getDefinition(Component::ENTITY_TYPE_ID);
    \assert($component_entity_type instanceof ConfigEntityTypeInterface);

    [$normalizations, $cacheability] = $this->normalizeList(
      $component_entity_type,
      FALSE,
      function (array $components, CacheableMetadata $access_cacheability): array {
        $selected_ids = [];
        $disabled_ids = [];
        foreach ($components as $id => $component) {
          \assert($component instanceof Component);
          if ($component->get('source') === Marker::SOURCE_PLUGIN_ID) {
            continue;
          }
          $use_access = $component->access('use', return_as_object: TRUE);
          $access_cacheability->addCacheableDependency($use_access);
          if ($use_access->isAllowed()) {
            continue;
          }
          $view_access = $component->access('view', return_as_object: TRUE);
          $access_cacheability->addCacheableDependency($view_access);
          if ($component->status() && $view_access->isAllowed()) {
            $selected_ids[] = (string) $id;
          }
          elseif (!$component->status() && !$view_access->isForbidden()) {
            $disabled_ids[] = (string) $id;
          }
        }

        // Deliberately, no cacheable dependency on usage is added: that would
        // make this response vary with every save of any content entity, config
        // entity with a component tree, or auto-save. The consequence is a
        // ceiling, until the next change to any Component:
        // - a disabled Component whose last instance is removed stays listed,
        //   which is harmless because the Canvas UI only uses this response for
        //   existing instances;
        // - a disabled Component that gains its first instance after it was
        //   disabled is missing, so that instance shows as unavailable.
        //   Disabling a Component saves it, which invalidates this response,
        //   and an up-to-date Library never offers disabled Components. But
        //   importing content or config, a client that adds instances of
        //   disabled Components anyway, and a Canvas UI opened before the
        //   Component was disabled (it does not reload the component list on
        //   its own) add usages unnoticed. Refusing new instances on the server
        //   would close that gap.
        // @see \Drupal\canvas\Audit\ConfigAuditBase::getUsageCacheTags()
        // @see docs/adr/0035-separate-seeing-a-component-from-adding-new-instances.md
        $selected_ids = [...$selected_ids, ...$this->componentAudit->filterComponentIdsInUse($disabled_ids)];

        // Keep the order of the query.
        return \array_intersect_key($components, \array_flip($selected_ids));
      },
    );

    // Respond with a JSON object even when nothing is listed.
    return (new CacheableJsonResponse($normalizations === [] ? new \stdClass() : $normalizations))
      ->addCacheableDependency($cacheability);
  }

  /**
   * Normalizes a selection of Canvas config entities of a type, for a list.
   *
   * @param \Drupal\Core\Config\Entity\ConfigEntityTypeInterface $canvas_config_entity_type
   *   A Canvas config entity type.
   * @param bool $only_enabled
   *   Whether to consider only enabled Canvas config entities.
   * @param \Closure(array<string, \Drupal\canvas\Entity\CanvasHttpApiEligibleConfigEntityInterface>, \Drupal\Core\Cache\CacheableMetadata): array<string, \Drupal\canvas\Entity\CanvasHttpApiEligibleConfigEntityInterface> $select
   *   Selects which of the loaded Canvas config entities to list, keyed by ID
   *   and in the given order. It must add the cacheability of what it selects
   *   them by, such as access results, to the given cacheable metadata.
   *
   * @return array{0: array<string, array<string, mixed>>, 1: \Drupal\Core\Cache\CacheableMetadata}
   *   The normalizations, keyed by ID, and the cacheability of the list.
   */
  private function normalizeList(ConfigEntityTypeInterface $canvas_config_entity_type, bool $only_enabled, \Closure $select): array {
    // Load the queried config entities: a list of all of them.
    $storage = $this->entityTypeManager->getStorage($canvas_config_entity_type->id());
    $query = $storage->getQuery()->accessCheck(TRUE);
    if ($only_enabled) {
      $query->condition('status', TRUE);
    }

    // If the Canvas config entity type has a weight, sort by it.
    if ($canvas_config_entity_type->hasKey('weight')) {
      $query->sort('weight');
    }

    // Always sort by ID as a secondary sort to ensure deterministic ordering
    // across databases.
    // @todo Uncomment the next line once https://www.drupal.org/project/drupal/issues/2862699#comment-16461888 is fixed in Drupal core.
    $id_key = $canvas_config_entity_type->getKey('id');
    \assert(\is_string($id_key));
    $query->sort($id_key);

    $query_cacheability = (new CacheableMetadata())
      ->addCacheContexts($canvas_config_entity_type->getListCacheContexts())
      ->addCacheTags($canvas_config_entity_type->getListCacheTags());
    $canvas_config_entity_type->getClass()::refineListQuery($query, $query_cacheability);
    /** @var array<string, \Drupal\canvas\Entity\CanvasHttpApiEligibleConfigEntityInterface> $config_entities */
    $config_entities = $storage->loadMultiple($query->execute());
    // As config entities do not use sql-storage, we need explicit access check
    // per https://www.drupal.org/node/3201242.
    $access_cacheability = new CacheableMetadata();
    foreach ($config_entities as $config_entity) {
      $access_cacheability->addCacheableDependency($config_entity);
    }
    $config_entities = $select($config_entities, $access_cacheability);

    $normalizations = [];
    $normalizations_cacheability = new CacheableMetadata();
    foreach ($config_entities as $key => &$entity) {
      $representation = $this->normalize($entity);
      $normalizations[$key] = $representation->values;
      $normalizations_cacheability->addCacheableDependency($representation);
    }

    // Set a minimum cache time of one hour, because this is only a preview.
    // (Cache tag invalidations will still result in an immediate update.)
    $max_age = $normalizations_cacheability->getCacheMaxAge();
    if ($max_age !== Cache::PERMANENT) {
      $normalizations_cacheability->setCacheMaxAge(max($max_age, 3600));
    }

    // Ignore the cache tags for individual Canvas config entities, because this
    // response lists them, so the list cache tag is sufficient and the rest is
    // pointless noise.
    // @see \Drupal\Core\Entity\EntityTypeInterface::getListCacheTags()
    $canvas_config_entity_type_id = $canvas_config_entity_type->id();
    $total_cacheability = (new CacheableMetadata())
      ->addCacheableDependency($query_cacheability)
      ->addCacheableDependency($access_cacheability)
      ->addCacheableDependency($normalizations_cacheability);
    $total_cacheability->setCacheTags(array_filter(
      $total_cacheability->getCacheTags(),
      fn (string $tag): bool =>
        // Support both Canvas config entity types provided by the main Canvas
        // module…
        !str_starts_with($tag, 'config:canvas.' . $canvas_config_entity_type_id)
        // … and by optional submodules.
        && !str_starts_with($tag, 'config:canvas_personalization.' . $canvas_config_entity_type_id),
    ));

    return [$normalizations, $total_cacheability];
  }

  /**
   * Transforms ::list() result for the ContentTemplate listing.
   */
  public function listContentTemplatesAsHierarchy(): CacheableJsonResponse {
    // Reuse the default ::list(), and transform the result from a flat list to
    // a hierarchy, with labels for each level.
    $response = $this->list(ContentTemplate::ENTITY_TYPE_ID);
    // @phpstan-ignore-next-line argument.type
    $flat_json = json_decode($response->getContent(), TRUE);

    $individual_bundle_entity_cache_tag_prefixes_to_ignore = [];

    // 1. Create the hierarchy:
    // - all supported content entity types with their bundle collection label
    //   and their own collection label
    // - all bundles for each supported content entity type with their label
    $hierarchical_json = [];
    $additional_cacheability = new CacheableMetadata();
    // Update whenever the list of entity types changes, not just when the set
    // of ContentTemplates config entities changes.
    $additional_cacheability->addCacheTags(['entity_types']);
    // Update whenever the list of bundles changes. Bundles may be defined via
    // hook_entity_bundle_info()  or via a bundle entity type.
    // @see \Drupal\Core\Entity\EntityTypeBundleInfo::getAllBundleInfo()
    $additional_cacheability->addCacheTags(['entity_bundles']);
    foreach ($this->contentTemplateRepository->getSupportedEntityTypeIds() as $entity_type_id) {
      $entity_type = $this->entityTypeManager->getDefinition($entity_type_id);
      \assert($entity_type instanceof EntityTypeInterface);
      $bundle_entity_type_id = $entity_type->getBundleEntityType();

      $label = $this->contentTemplateRepository->getBundleCollectionLabel($entity_type_id);
      $bundle_info = $this->bundleInfo->getBundleInfo($entity_type_id);
      $bundles = [];
      foreach ($bundle_info as $bundle_key => $info) {
        // Plugin-based-bundle entity types (e.g. commerce_license) have no
        // bundle entity type but still expect a `bundle` route parameter.
        $bundle_route_params = [($bundle_entity_type_id ?? 'bundle') => $bundle_key];

        /** @var \Drupal\Core\Access\AccessResultInterface $edit_fields_access_check */
        $edit_fields_access_check = $this->accessManager->checkNamedRoute("entity.$entity_type_id.field_ui_fields", $bundle_route_params, $this->currentUser, TRUE);
        \assert($edit_fields_access_check instanceof AccessResultInterface);
        $edit_fields_access = $edit_fields_access_check->isAllowed();

        $additional_cacheability->addCacheableDependency($edit_fields_access_check);

        $bundles[$bundle_key] = [
          'label' => $info['label'],
          'viewModes' => [],
          'editFieldsUrl' => $edit_fields_access ? Url::fromRoute("entity.$entity_type_id.field_ui_fields", $bundle_route_params)->toString() : NULL,
          'deleteUrl' => NULL,
        ];

        if ($bundle_entity_type_id !== NULL) {
          /** @var \Drupal\Core\Access\AccessResultInterface $delete_access_check */
          $delete_access_check = $this->accessManager->checkNamedRoute("entity.$bundle_entity_type_id.delete_form", [$bundle_entity_type_id => $bundle_key], $this->currentUser, TRUE);
          \assert($delete_access_check instanceof AccessResultInterface);
          $additional_cacheability->addCacheableDependency($delete_access_check);
          if ($delete_access_check->isAllowed()) {
            $bundles[$bundle_key]['deleteUrl'] = Url::fromRoute("entity.$bundle_entity_type_id.delete_form", [$bundle_entity_type_id => $bundle_key])->toString();
          }
        }
      }

      $hierarchical_json[$entity_type_id] = [
        'label' => $label,
        // The content entity type's own collection label ("Content"), unlike
        // `label`, which names its bundles ("Content types").
        'entityTypeLabel' => (string) $entity_type->getCollectionLabel(),
        'bundles' => $bundles,
      ];
      // For bundleless content entity types, omit the label.
      // For example: the `User` content entity type does not have any bundles,
      // so listing "User" twice as the label is pointless.
      if (\array_keys($hierarchical_json[$entity_type_id]['bundles']) === [$entity_type_id]) {
        $hierarchical_json[$entity_type_id]['bundles'][$entity_type_id]['label'] = NULL;
      }
      if ($bundle_entity_type_id) {
        $bundle_entity_type = $this->entityTypeManager->getDefinition($bundle_entity_type_id);
        \assert($bundle_entity_type instanceof ConfigEntityTypeInterface);
        $additional_cacheability->addCacheTags($bundle_entity_type->getListCacheTags());
        $individual_bundle_entity_cache_tag_prefixes_to_ignore[] = \sprintf("config:%s.", $bundle_entity_type->getConfigPrefix());
      }
    }

    // 2. Populate the hierarchy, which makes the nested `viewModes` key no
    // longer contain the empty array, for those that have ContentTemplates.
    foreach ($flat_json as $template_id => $normalization) {
      // Place the original normalization in its place in the hierarchy;
      // determine hierarchy using the ID.
      // @see \Drupal\canvas\Entity\ContentTemplate::id()
      [$entity_type_id, $bundle, $view_mode] = explode('.', $template_id);
      $hierarchical_json[$entity_type_id]['bundles'][$bundle]['viewModes'][$view_mode] = $normalization;
    }

    // Ignore the cache tags for individual bundle config entities (surfaced by
    // access checks on their "edit fields" and "delete" URLs), because this
    // response lists them, so the list cache tag is sufficient and the rest is
    // pointless noise.
    // @see \Drupal\Core\Entity\EntityTypeInterface::getListCacheTags()
    $additional_cacheability->setCacheTags(array_filter(
      $additional_cacheability->getCacheTags(),
      function (string $tag) use ($individual_bundle_entity_cache_tag_prefixes_to_ignore) {
        foreach ($individual_bundle_entity_cache_tag_prefixes_to_ignore as $prefix) {
          if (str_starts_with($tag, $prefix)) {
            return FALSE;
          }
        }
        return TRUE;
      }
    ));

    // Overwrite data, and add to the already existing cacheability.
    return $response->setData($hierarchical_json)
      ->addCacheableDependency($additional_cacheability);
  }

  public function get(Request $request, CanvasHttpApiEligibleConfigEntityInterface $canvas_config_entity): CacheableJsonResponse {
    $canvas_config_entity_type = $canvas_config_entity->getEntityType();
    \assert($canvas_config_entity_type instanceof ConfigEntityTypeInterface);
    $representation = $this->normalize($canvas_config_entity);
    return (new CacheableJsonResponse(status: 200, data: $representation->values))
      ->addCacheableDependency($canvas_config_entity)
      ->addCacheableDependency($representation);
  }

  public function post(string $canvas_config_entity_type_id, Request $request): JsonResponse {
    $canvas_config_entity_type = $this->entityTypeManager->getDefinition($canvas_config_entity_type_id);
    \assert($canvas_config_entity_type instanceof ConfigEntityTypeInterface);

    // Create an in-memory config entity.
    $decoded = self::decode($request);
    try {
      $canvas_config_entity = $canvas_config_entity_type->getClass()::createFromClientSide($decoded);
      \assert($canvas_config_entity instanceof CanvasHttpApiEligibleConfigEntityInterface);
      $this->validate($canvas_config_entity);
    }
    catch (ConstraintViolationException $e) {
      throw $e->renamePropertyPaths([
        'component_tree.inputs' => 'model',
        'component_tree' => 'layout',
      ]);
    }

    // Save the Canvas config entity, respond with a 201 if success. Else 409.
    try {
      $canvas_config_entity->save();
    }
    catch (EntityStorageException $e) {
      throw new ConflictHttpException($e->getMessage());
    }

    $representation = $this->normalize($canvas_config_entity);
    return new JsonResponse(status: 201, data: $representation->values, headers: [
      'Location' => Url::fromRoute(
        'canvas.api.config.get',
        [
          'canvas_config_entity_type_id' => $canvas_config_entity->getEntityTypeId(),
          'canvas_config_entity' => $canvas_config_entity->id(),
        ])
        ->toString(TRUE)
        ->getGeneratedUrl(),
    ]);
  }

  public static function delete(CanvasHttpApiEligibleConfigEntityInterface $canvas_config_entity): JsonResponse {
    // @todo First validate that there is no other entity depending on this. If there is, respond with a 400, 409, 412 or 422 (TBD).
    // @todo Permissions take into account config dependencies, but we might have content dependencies depending on it too. See https://www.drupal.org/project/canvas/issues/3516839
    // @see https://www.drupal.org/project/drupal/issues/3423459
    $canvas_config_entity->delete();
    return new JsonResponse(status: 204, data: NULL);
  }

  public function patch(Request $request, CanvasHttpApiEligibleConfigEntityInterface $canvas_config_entity): JsonResponse {
    $decoded = self::decode($request);
    $canvas_config_entity->updateFromClientSide($decoded);
    try {
      $this->validate($canvas_config_entity);
    }
    catch (ConstraintViolationException $e) {
      throw $e->renamePropertyPaths([
        'component_tree.inputs' => 'model',
        'component_tree' => 'layout',
      ]);
    }

    // Save the Canvas config entity, respond with a 200.
    $canvas_config_entity->save();
    $canvas_config_entity_type = $canvas_config_entity->getEntityType();
    \assert($canvas_config_entity_type instanceof ConfigEntityTypeInterface);
    $representation = $this->normalize($canvas_config_entity);
    return new JsonResponse(status: 200, data: $representation->values);
  }

  /**
   * Rejects requests from clients that still synchronize page regions.
   */
  public static function pageRegionGone(Request $request): JsonResponse {
    $message = 'Global regions were replaced by page templates.';
    if ($request->headers->has('X-Canvas-CLI')) {
      $message .= ' Upgrade @drupal-canvas/cli, or use --no-regions to continue without region synchronization.';
    }
    return new JsonResponse([
      'message' => $message,
    ], Response::HTTP_GONE);
  }

  private static function validate(CanvasHttpApiEligibleConfigEntityInterface $canvas_config_entity): void {
    $violations = $canvas_config_entity->getTypedData()->validate();
    if ($violations->count()) {
      throw new ConstraintViolationException($violations);
    }
  }

  /**
   * Normalizes this config entity, ensuring strong cacheability.
   *
   * Strong cacheability is "ensured" by accepting imperfect previews, when
   * those previews are highly dynamic.
   */
  private function normalize(CanvasHttpApiEligibleConfigEntityInterface $entity): ClientSideRepresentation {
    // Auto-update Pattern's component instances before serving them, which will
    // make the preview accurate with what the editor would see when adding the
    // Pattern to the component tree being edited.
    // @todo Refine in https://www.drupal.org/project/canvas/issues/3571366
    if ($entity instanceof Pattern) {
      $tree = $entity->getComponentTree();
      $this->componentSourceManager->updateComponentInstances($tree);
      $entity->setComponentTree($tree->getValue());
    }

    // TRICKY: some components may (erroneously!) bubble cacheability even
    // when just constructing a render array. For maximum ecosystem
    // compatibility, account for this, and catch the bubbled cacheability.
    // @see \Drupal\views\Plugin\Block\ViewsBlock::build()
    $get_representation = function (CanvasHttpApiEligibleConfigEntityInterface $entity): ClientSideRepresentation {
      $context = new RenderContext();
      $representation = $this->renderer->executeInRenderContext(
        $context,
        fn () => $entity->normalizeForClientSide()->renderPreviewIfAny($this->renderer, $this->assetRenderer),
      );
      \assert($representation instanceof ClientSideRepresentation);
      if (!$context->isEmpty()) {
        $leaked_cacheability = $context->pop();
        $representation->addCacheableDependency($leaked_cacheability);
      }
      return $representation;
    };

    $representation = $get_representation($entity);

    // Use core's `renderer.config` container parameter to determine which cache
    // contexts are considered poorly cacheable.
    $problematic_cache_contexts = array_intersect(
      $representation->getCacheContexts(),
      $this->rendererConfig['auto_placeholder_conditions']['contexts']
    );

    // If problematic cache contexts are present or if the markup is empty,
    // attempt to re-render in a way that the Component preview is strongly
    // cacheable while still sufficiently accurate. Only entities with a
    // preview get one: for the others (for example, ContentTemplate) there is
    // no markup to make cacheable, and re-normalizing as the anonymous user
    // would compute user-specific values, such as the suggested preview
    // entity, for the wrong user.
    // @see \Drupal\canvas\ClientSideRepresentation::renderPreviewIfAny()
    $has_preview = \array_key_exists('default_markup', $representation->values);
    if ($has_preview && (!empty($problematic_cache_contexts) || empty($representation->values['default_markup']))) {
      $ignorable_cache_contexts = ['session', 'user'];

      if (array_diff($problematic_cache_contexts, $ignorable_cache_contexts)) {
        throw new \LogicException(\sprintf('No PHP API exists yet to allow specifying a technique to avoid the `%s` cache context(s) while still generating an acceptable preview', implode(',', $problematic_cache_contexts)));
      }

      try {
        $this->accountSwitcher->switchTo(new AnonymousUserSession());
        $representation = $get_representation($entity);
        // Ignore these cache contexts if they still exist, because it's been
        // re-rendered as the anonymous user. If they still exist, they are safe
        // to ignore for preview purposes.
        $representation->removeCacheContexts($ignorable_cache_contexts);
      }
      finally {
        $this->accountSwitcher->switchBack();
      }
    }

    return $representation;
  }

}
