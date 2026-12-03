<?php

declare(strict_types=1);

namespace Drupal\canvas\Controller;

use Drupal\canvas\ContentTemplateRepository;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\ContentTemplate;
use Drupal\canvas\Exception\AdapterInputException;
use Drupal\canvas\MissingHostEntityException;
use Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase;
use Drupal\canvas\PropSource\AdaptedPropSource;
use Drupal\canvas\PropSource\PropSource;
use Drupal\canvas\ShapeMatcher\PropSourceSuggester;
use Drupal\Component\Plugin\Exception\PluginException;
use Drupal\Core\Cache\Cache;
use Drupal\Core\Cache\CacheableJsonResponse;
use Drupal\Core\Cache\CacheableMetadata;
use Drupal\Core\Entity\EntityDisplayRepositoryInterface;
use Drupal\Core\Entity\EntityInterface;
use Drupal\Core\Entity\EntityTypeBundleInfoInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Entity\FieldableEntityInterface;
use Drupal\Core\Entity\TypedData\EntityDataDefinition;
use Drupal\Core\Url;
use Drupal\Core\Utility\Error;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Routing\Exception\RouteNotFoundException;

/**
 * Controllers exposing HTTP API for powering Content Template editor UI.
 *
 * @internal This HTTP API is intended only for the Canvas UI. These controllers
 *   and associated routes may change at any time.
 *
 * @see \Drupal\canvas\ShapeMatcher\PropSourceSuggester
 */
final class ApiUiContentTemplateControllers extends ApiControllerBase {

  public function __construct(
    private readonly EntityTypeManagerInterface $entityTypeManager,
    private readonly EntityTypeBundleInfoInterface $entityTypeBundleInfo,
    private readonly PropSourceSuggester $propSourceSuggester,
    private readonly EntityTypeBundleInfoInterface $bundleInfo,
    private readonly EntityDisplayRepositoryInterface $entityDisplayRepository,
    private readonly ContentTemplateRepository $contentTemplateRepository,
  ) {}

  /**
   * Suggests prop sources for an SDC-like Component.
   *
   * @param string $content_entity_type_id
   *   A content entity type ID.
   * @param string $bundle
   *   A bundle of the given content entity type.
   * @param string $component_config_entity_id
   *   A Component config entity ID.
   *
   * @return \Symfony\Component\HttpFoundation\JsonResponse
   *   A JSON response containing the suggestions for the component.
   *
   * @throws \Symfony\Component\HttpKernel\Exception\BadRequestHttpException
   * @throws \Symfony\Component\HttpKernel\Exception\NotFoundHttpException
   */
  public function suggestPropSources(string $content_entity_type_id, string $bundle, string $component_config_entity_id): JsonResponse {
    // @see \Drupal\Core\EventSubscriber\ExceptionJsonSubscriber
    $this->validateRequest($content_entity_type_id, $bundle, $component_config_entity_id);
    // @phpstan-ignore-next-line
    $source = Component::load($component_config_entity_id)->getComponentSource();
    \assert($source instanceof JsonSchemaPropsComponentSourceBase);

    $suggestions = $this->propSourceSuggester->suggest(
      $source->getSourceSpecificComponentId(),
      $source->getMetadata(),
      EntityDataDefinition::createFromDataType("entity:$content_entity_type_id:$bundle"),
    );

    return new JsonResponse(
      status: Response::HTTP_OK,
      // Every part of the response is a map: an empty one is a JSON object.
      data: \array_map(
        static fn (array $map): array|\stdClass => $map === [] ? new \stdClass() : $map,
        $this->propSourceSuggester->structureSuggestionsForHierarchicalResponse($suggestions),
      ),
    );
  }

  /**
   * @throws \Symfony\Component\HttpKernel\Exception\BadRequestHttpException
   * @throws \Symfony\Component\HttpKernel\Exception\NotFoundHttpException
   */
  private function validateRequest(string $content_entity_type_id, string $bundle, string $component_config_entity_id): void {
    $component = Component::load($component_config_entity_id);
    if (NULL === $component) {
      throw new NotFoundHttpException("The component $component_config_entity_id does not exist.");
    }

    $source = $component->getComponentSource();
    if (!$source instanceof JsonSchemaPropsComponentSourceBase) {
      throw new BadRequestHttpException('Only components that define their inputs using JSON Schema and use fields to populate their inputs are currently supported.');
    }

    if ($this->entityTypeManager->getDefinition($content_entity_type_id, FALSE) === NULL) {
      throw new NotFoundHttpException(\sprintf("The `%s` content entity type does not exist.", $content_entity_type_id));
    }

    if (!\array_key_exists($bundle, $this->entityTypeBundleInfo->getBundleInfo($content_entity_type_id))) {
      throw new NotFoundHttpException(\sprintf("The `%s` content entity type does not have a `%s` bundle.", $content_entity_type_id, $bundle));
    }
  }

  /**
   * Evaluates a candidate prop source against a host entity, for live preview.
   *
   * The client POSTs the array representation of a prop source (typically an
   * AdaptedPropSource being configured in the editor) and receives the value
   * it would produce for the given host entity — evaluated through the exact
   * same code path used when rendering, so the preview cannot drift from
   * reality.
   *
   * When the request names the targeted component prop (the optional `target`
   * key), the evaluated value is also validated against that prop, using the
   * same validation as saving the component tree. A value the prop would
   * reject is reported as an error instead of a preview.
   *
   * @param \Symfony\Component\HttpFoundation\Request $request
   *   The request; its body must be a JSON object with a `source` key, and
   *   optionally a `target` key (`component_id`, `prop_name` and optionally
   *   `component_version`).
   * @param string $entity_type_id
   *   The host entity type ID.
   * @param \Drupal\Core\Entity\EntityInterface $entity
   *   The (upcast) host entity to evaluate against.
   *
   * @return \Symfony\Component\HttpFoundation\JsonResponse
   *   A JSON response: `{"value": …, "maxAge": …}` on success, where `maxAge`
   *   is the number of seconds the value stays accurate, or NULL when it
   *   does not expire. A 422 response with an `errors` list when the prop
   *   source cannot be parsed or evaluated, or when the targeted prop does
   *   not accept the evaluated value: each error has a `message` and a
   *   `path`, which locates the transform that failed (see
   *   ::previewError()). An unexpected failure is logged and results in a
   *   500 response with a generic message.
   *
   * @throws \Symfony\Component\HttpKernel\Exception\BadRequestHttpException
   * @throws \Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException
   *   When the current user may not view an entity or field that the prop
   *   source reads.
   *
   * @see \Drupal\canvas\PropSource\PropSource::parse()
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase::validateComponentInput()
   */
  public static function previewPropSource(Request $request, string $entity_type_id, EntityInterface $entity): JsonResponse {
    $body = self::decode($request);
    if (!\array_key_exists('source', $body) || !\is_array($body['source']) || !\array_key_exists('sourceType', $body['source']) || !\is_string($body['source']['sourceType'])) {
      throw new BadRequestHttpException('The request body must contain a `source` key with a prop source array representation.');
    }
    if (!$entity instanceof FieldableEntityInterface) {
      throw new BadRequestHttpException(\sprintf('The `%s` entity type is not fieldable.', $entity_type_id));
    }

    // The component prop the candidate prop source is meant to populate.
    $target_source = NULL;
    $target_prop_name = '';
    if (\array_key_exists('target', $body)) {
      $target = $body['target'];
      if (!\is_array($target) || !\is_string($target['component_id'] ?? NULL) || !\is_string($target['prop_name'] ?? NULL) || !\is_string($target['component_version'] ?? '')) {
        throw new BadRequestHttpException('The `target` key must contain a `component_id` and a `prop_name`, and optionally a `component_version`.');
      }
      $target_prop_name = $target['prop_name'];
      $component = Component::load($target['component_id']);
      try {
        if (isset($target['component_version'])) {
          $component?->loadVersion($target['component_version']);
        }
        $target_source = $component?->getComponentSource();
      }
      catch (\OutOfRangeException) {
        // A non-existent version: handled below.
      }
      if (!$target_source instanceof JsonSchemaPropsComponentSourceBase) {
        throw new BadRequestHttpException('The `target` key must refer to an existing version of a component that defines its inputs using JSON Schema.');
      }
    }

    // The array shape cannot be proven statically; PropSource::parse() throws
    // on malformed input, which the catch below turns into a structured error.
    /** @var array{sourceType: string} $candidate_source */
    $candidate_source = $body['source'];

    try {
      // TRICKY: $is_required=FALSE: while configuring, intermediate states
      // (e.g. an optional field without a value) must preview as "no value"
      // rather than erroring.
      $source = PropSource::parse($candidate_source);
      $result = $source->evaluate($entity, is_required: FALSE);
      $errors = [];
      if ($target_source !== NULL) {
        // Besides the value for this entity, validate the literals the source
        // can output for other entities (e.g. a Fallback's default): those
        // would otherwise only fail when such an entity is rendered.
        $sources_to_validate = [$candidate_source];
        if ($source instanceof AdaptedPropSource) {
          foreach ($source->getLiteralOutputs() as $literal) {
            $sources_to_validate[] = $literal->toArray();
          }
        }
        // Only the targeted prop is given, so ignore the violations for other
        // props (the missing required ones).
        $target_path = "inputs.preview.$target_prop_name";
        foreach ($sources_to_validate as $source_to_validate) {
          foreach ($target_source->validateComponentInput([$target_prop_name => $source_to_validate], 'preview', $entity) as $violation) {
            $path = $violation->getPropertyPath();
            if ($path === $target_path || \str_starts_with($path, "$target_path.") || \str_starts_with($path, "{$target_path}[")) {
              $errors[] = (string) $violation->getMessage();
            }
          }
        }
        // The value as a whole: not one transform.
        $errors = \array_map(
          static fn (string $message): array => ['message' => $message, 'path' => []],
          \array_values(\array_unique($errors)),
        );
      }
    }
    catch (HttpExceptionInterface $e) {
      // Not a configuration problem: the Evaluator denies access (403) to an
      // entity or field that the prop source reads.
      // @see \Drupal\canvas\PropExpressions\StructuredData\Evaluator::validateAccess()
      throw $e;
    }
    // The exceptions that prop sources and adapters throw for an invalid
    // configuration result in a structured error, not a 500: an in-progress
    // configuration is often momentarily invalid, and the client renders
    // this inline.
    catch (\LogicException | PluginException | MissingHostEntityException $e) {
      return new JsonResponse(
        status: Response::HTTP_UNPROCESSABLE_ENTITY,
        data: ['errors' => [self::previewError($e)]],
      );
    }
    catch (\Throwable $e) {
      // Anything else is a server fault (or a malformed request tripping a
      // type check). Its message can expose internals such as server paths:
      // log it and respond with a generic message.
      Error::logException(\Drupal::logger('canvas'), $e);
      return new JsonResponse(
        status: Response::HTTP_INTERNAL_SERVER_ERROR,
        data: ['message' => 'The prop source could not be evaluated due to an unexpected error.'],
      );
    }

    // The targeted prop does not accept the evaluated value.
    if ($errors !== []) {
      return new JsonResponse(
        status: Response::HTTP_UNPROCESSABLE_ENTITY,
        data: ['errors' => $errors],
      );
    }

    $max_age = $result->getCacheMaxAge();
    return new JsonResponse(
      status: Response::HTTP_OK,
      data: [
        'value' => self::normalizePreviewValue($result->value),
        // How long the value stays accurate, e.g. a relative date.
        'maxAge' => $max_age === Cache::PERMANENT ? NULL : $max_age,
      ],
    );
  }

  /**
   * Describes why a prop source could not be previewed.
   *
   * @param \Throwable $e
   *   The exception that the prop source threw for its configuration.
   *
   * @return array{message: string, path: list<string>}
   *   The message, and the path to what failed: for the error of a
   *   transform, the adapter IDs and input names on the way to it, outermost
   *   first, and the input that failed, if any: `['fallback', 'value',
   *   'format_date', 'format']`. An empty list for an error of the value as
   *   a whole. The message does not repeat the path.
   *
   * @see \Drupal\canvas\Exception\AdapterInputException::getLocation()
   */
  private static function previewError(\Throwable $e): array {
    return $e instanceof AdapterInputException
      ? ['message' => $e->getReason(), 'path' => $e->getLocation()]
      : ['message' => $e->getMessage(), 'path' => []];
  }

  /**
   * Makes an evaluated prop source value JSON-representable.
   *
   * An entity is represented by its label, or by NULL when the current user
   * may not view that label: the Evaluator only checks access to the entities
   * it traverses into, not to an entity that is the evaluated value itself.
   */
  private static function normalizePreviewValue(mixed $value): mixed {
    return match (TRUE) {
      \is_array($value) => \array_map(self::normalizePreviewValue(...), $value),
      $value instanceof EntityInterface => $value->access('view label') ? $value->label() : NULL,
      $value instanceof \Stringable => (string) $value,
      default => $value,
    };
  }

  public function suggestPreviewContentEntities(string $entity_type_id, string $bundle): CacheableJsonResponse {
    $entity_query = ContentTemplate::getPreviewSuggestionQuery(
      $entity_type_id,
      $bundle,
      10,
    );

    $entity_definition = $this->entityTypeManager->getDefinition($entity_type_id);
    $entity_storage = $this->entityTypeManager->getStorage($entity_type_id);

    $entity_ids = $entity_query->execute();
    \assert(\is_array($entity_ids));
    $entity_query_cacheability = (new CacheableMetadata())
      ->addCacheTags($entity_definition->getBundleListCacheTags($bundle))
      ->addCacheContexts($entity_storage->getEntityType()->getListCacheContexts());

    $entities = $entity_storage->loadMultiple($entity_ids);

    $entities = array_filter($entities, function ($entity) use ($entity_query_cacheability): bool {
      $access = $entity->access('view', return_as_object: TRUE);
      if ($access->isAllowed()) {
        $entity_query_cacheability->addCacheableDependency($access);
        $entity_query_cacheability->addCacheableDependency($entity);
      }
      return $access->isAllowed();
    });

    // The bundle's Field UI "Manage fields" URL, if the user may administer
    // its fields. The same for every entity of the bundle.
    $manage_fields_url = self::manageFieldsUrl(
      $entity_definition->id(),
      $entity_definition->getBundleEntityType(),
      $bundle,
      $entity_query_cacheability,
    );

    $entities_data = [];
    foreach ($entities as $entity) {
      $entities_data[$entity->id()] = [
        'id' => $entity->id(),
        'label' => $entity->label(),
        // NULL when the entity has no edit form or the user may not update it.
        'editUrl' => self::entityEditFormUrl($entity, $entity_query_cacheability),
        // NULL unless the entity is editable in Canvas, which a templated
        // entity is only when its bundle's `full` template exposes slots.
        'canvasUrl' => self::canvasEditorUrl($entity, $entity_query_cacheability),
        'manageFieldsUrl' => $manage_fields_url,
      ];
    }
    $response = new CacheableJsonResponse($entities_data);
    $response->addCacheableDependency($entity_query_cacheability);
    return $response;
  }

  /**
   * The entity's edit-form URL, or NULL when it has none or is not updatable.
   */
  private static function entityEditFormUrl(EntityInterface $entity, CacheableMetadata $cacheability): ?string {
    if (!$entity->hasLinkTemplate('edit-form')) {
      return NULL;
    }
    $access = $entity->access('update', return_as_object: TRUE);
    $cacheability->addCacheableDependency($access);
    if (!$access->isAllowed()) {
      return NULL;
    }
    $generated = $entity->toUrl('edit-form')->toString(TRUE);
    $cacheability->addCacheableDependency($generated);
    return $generated->getGeneratedUrl();
  }

  /**
   * The entity's Canvas editor URL, or NULL when not editable in Canvas.
   *
   * Uses the same access check as the "Edit in Canvas" entity operation.
   *
   * @see \Drupal\canvas\Hook\ContentTemplateHooks::entityOperation()
   */
  private static function canvasEditorUrl(EntityInterface $entity, CacheableMetadata $cacheability): ?string {
    $url = Url::fromRoute('canvas.boot.entity', [
      'entity_type' => $entity->getEntityTypeId(),
      'entity' => $entity->id(),
    ]);
    $access = $url->access(return_as_object: TRUE);
    $cacheability->addCacheableDependency($access);
    if (!$access->isAllowed()) {
      return NULL;
    }
    $generated = $url->toString(TRUE);
    $cacheability->addCacheableDependency($generated);
    return $generated->getGeneratedUrl();
  }

  /**
   * The bundle's Field UI "Manage fields" URL, or NULL when unavailable.
   *
   * NULL when Field UI is not enabled for the entity type or the user may not
   * administer its fields.
   */
  private static function manageFieldsUrl(string $entity_type_id, ?string $bundle_entity_type, string $bundle, CacheableMetadata $cacheability): ?string {
    try {
      $url = Url::fromRoute(
        "entity.$entity_type_id.field_ui_fields",
        [$bundle_entity_type ?? 'bundle' => $bundle],
      );
      $access = $url->access(return_as_object: TRUE);
      $cacheability->addCacheableDependency($access);
      if (!$access->isAllowed()) {
        return NULL;
      }
      $generated = $url->toString(TRUE);
      $cacheability->addCacheableDependency($generated);
      return $generated->getGeneratedUrl();
    }
    catch (RouteNotFoundException) {
      // Field UI is not enabled, or the entity type has no manage-fields
      // route. The response must re-evaluate when modules are (un)installed,
      // since enabling field_ui makes the route appear.
      $cacheability->addCacheTags(['config:core.extension']);
      return NULL;
    }
  }

  public function listViewModes(): JsonResponse {
    $data = [];

    foreach ($this->contentTemplateRepository->getSupportedEntityTypeIds() as $entity_type_id) {
      $entity_view_modes = $this->entityDisplayRepository->getViewModeOptions($entity_type_id);
      // @see \Drupal\Core\Entity\Entity\EntityViewMode
      unset($entity_view_modes[EntityDisplayRepositoryInterface::DEFAULT_DISPLAY_MODE]);
      if ($entity_view_modes === []) {
        continue;
      }

      $bundle_info = $this->bundleInfo->getBundleInfo($entity_type_id);
      $template_keys = $this->entityTypeManager->getStorage(ContentTemplate::ENTITY_TYPE_ID)->getQuery()
        // TRICKY: not checking access is acceptable. The route requires
        // "create" access for ContentTemplates. This is only exposing labels
        // (the "view label" operation) and whether a ContentTemplate exists.
        ->accessCheck(FALSE)
        ->condition('content_entity_type_id', $entity_type_id)
        ->execute();

      foreach ($entity_view_modes as $view_mode => $view_mode_label) {
        foreach (\array_keys($bundle_info) as $bundle) {
          $template_id = ContentTemplate::createId($entity_type_id, $bundle, $view_mode);
          $data[$entity_type_id][$bundle][$view_mode] = [
            'label' => $view_mode_label,
            'hasTemplate' => \in_array($template_id, $template_keys, TRUE),
          ];
        }
      }
    }

    return new JsonResponse(data: $data, status: Response::HTTP_OK);
  }

}
