<?php

declare(strict_types=1);

namespace Drupal\canvas\Controller;

use Drupal\canvas\Audit\ComponentAudit;
use Drupal\canvas\ClientSideRepresentation;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Plugin\Canvas\ComponentSource\Marker;
use Drupal\Core\Cache\CacheableJsonResponse;
use Drupal\Core\Cache\CacheableMetadata;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Render\RenderContext;
use Drupal\Core\Render\RendererInterface;

/**
 * Lists the Components the current user may see, but may not add.
 *
 * The component list only lists Components the current user may add: with
 * `use` access. Existing instances of other Components still need their
 * metadata in the Canvas UI, for example to show their name, their slots and
 * their props form. This lists those, keyed by Component ID:
 * - enabled Components with `view` access but without `use` access: a module
 *   restricts adding them for the current user. All of them are listed, even
 *   unused ones, because another user may add an instance at any time;
 * - disabled Components that any component tree uses, unless a module forbids
 *   `view` access, which means the current user may not even see them.
 *
 * Marker Components are never listed: the Canvas UI knows them.
 *
 * Each entry is metadata only, without a preview: these Components are never
 * added, so nothing is built or rendered.
 *
 * @internal This HTTP API is intended only for the Canvas UI. These controllers
 *   and associated routes may change at any time.
 *
 * @see \Drupal\canvas\Controller\ApiConfigControllers::list()
 * @see \Drupal\canvas\Entity\Component::normalizeMetadataForClientSide()
 * @see \Drupal\canvas\EntityHandlers\ComponentAccessControlHandler
 */
final class ApiUiDisabledComponentsController extends ApiControllerBase {

  public function __construct(
    private readonly EntityTypeManagerInterface $entityTypeManager,
    private readonly ComponentAudit $componentAudit,
    private readonly RendererInterface $renderer,
  ) {}

  public function __invoke(): CacheableJsonResponse {
    $component_entity_type = $this->entityTypeManager->getDefinition(Component::ENTITY_TYPE_ID);
    $storage = $this->entityTypeManager->getStorage(Component::ENTITY_TYPE_ID);

    // Consider the same Components as the component list.
    // @see \Drupal\canvas\Controller\ApiConfigControllers::list()
    $query = $storage->getQuery()->accessCheck(TRUE);
    $query->sort('id');
    $cacheability = (new CacheableMetadata())
      ->addCacheContexts($component_entity_type->getListCacheContexts())
      ->addCacheTags($component_entity_type->getListCacheTags());
    $component_entity_type->getClass()::refineListQuery($query, $cacheability);

    $listed = [];
    $disabled = [];
    foreach ($storage->loadMultiple($query->execute()) as $id => $component) {
      \assert($component instanceof Component);
      if ($component->get('source') === Marker::SOURCE_PLUGIN_ID) {
        continue;
      }
      $use_access = $component->access('use', return_as_object: TRUE);
      $cacheability->addCacheableDependency($component)
        ->addCacheableDependency($use_access);
      if ($use_access->isAllowed()) {
        continue;
      }
      $view_access = $component->access('view', return_as_object: TRUE);
      $cacheability->addCacheableDependency($view_access);
      if ($component->status() && $view_access->isAllowed()) {
        $listed[$id] = $component;
      }
      elseif (!$component->status() && !$view_access->isForbidden()) {
        $disabled[$id] = $component;
      }
    }

    // Deliberately, no cacheable dependency on usage is added: that would make
    // this response vary with every save of any content entity, config entity
    // with a component tree, or auto-save. The consequence is a ceiling, until
    // the next change to any Component:
    // - a disabled Component whose last instance is removed stays listed,
    //   which is harmless because it is metadata only;
    // - a disabled Component that gains its first instance after it was
    //   disabled is missing, so that instance shows as unavailable. Disabling
    //   a Component saves it, which invalidates this response, and an
    //   up-to-date Canvas UI never adds disabled Components. But importing
    //   content or config, a client that adds instances of disabled
    //   Components anyway, and a Canvas UI opened before the Component was
    //   disabled (it does not reload the component list on its own) add usages
    //   unnoticed. Refusing new instances on the server would close that gap.
    // @see \Drupal\canvas\Audit\ConfigAuditBase::getUsageCacheTags()
    // @see docs/adr/0035-separate-seeing-a-component-from-adding-new-instances.md
    $in_use_ids = $this->componentAudit->filterComponentIdsInUse(\array_map('strval', \array_keys($disabled)));
    $listed += \array_intersect_key($disabled, \array_flip($in_use_ids));
    \ksort($listed);

    $normalizations = [];
    foreach ($listed as $id => $component) {
      \assert($component instanceof Component);
      // Normalizing does not render, but code that it calls may still bubble
      // cacheability, so catch it.
      // @see \Drupal\canvas\Controller\ApiConfigControllers::normalize()
      $context = new RenderContext();
      $representation = $this->renderer->executeInRenderContext($context, fn () => $component->normalizeMetadataForClientSide());
      \assert($representation instanceof ClientSideRepresentation);
      if (!$context->isEmpty()) {
        $representation->addCacheableDependency($context->pop());
      }
      $normalizations[$id] = $representation->values;
      $cacheability->addCacheableDependency($representation);
    }

    // Respond with a JSON object even when nothing is listed.
    return (new CacheableJsonResponse($normalizations === [] ? new \stdClass() : $normalizations))
      ->addCacheableDependency($cacheability);
  }

}
