<?php

declare(strict_types=1);

namespace Drupal\canvas\EventSubscriber;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\Controller\ApiAutoSaveController;
use Drupal\canvas\Controller\ErrorCodesEnum;
use Drupal\canvas\Exception\ConstraintViolationException;
use Drupal\canvas\Exception\Workspace\WorkspaceConflictException;
use Drupal\canvas\Exception\Workspace\WorkspaceEntityLockedException;
use Drupal\canvas\Plugin\Validation\Constraint\AutoSaveEntityConflictConstraint;
use Drupal\canvas\Utility\ExceptionHelper;
use Drupal\Core\Cache\CacheableDependencyInterface;
use Drupal\Core\Cache\CacheableJsonResponse;
use Drupal\Core\Config\ConfigFactoryInterface;
use Drupal\Core\Entity\EntityInterface;
use Drupal\Core\ParamConverter\ParamNotConvertedException;
use Drupal\Core\Routing\RouteMatchInterface;
use Drupal\Core\Session\AccountInterface;
use Symfony\Component\EventDispatcher\EventSubscriberInterface;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Event\ExceptionEvent;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\HttpKernel\KernelEvents;
use Symfony\Component\Validator\ConstraintViolationInterface;

/**
 * Handle exceptions for Drupal Canvas API routes.
 */
final class ApiExceptionSubscriber implements EventSubscriberInterface {

  /**
   * Route name prefixes of the API routes that always respond with JSON.
   *
   * Optional sub-modules add their own prefix, because their routes are named
   * after the module.
   */
  public const array API_ROUTE_PREFIXES = [
    'canvas.api.',
    'canvas_workflows.api.',
  ];

  public function __construct(
    private readonly RouteMatchInterface $routeMatch,
    private readonly ConfigFactoryInterface $configFactory,
    private readonly AccountInterface $currentUser,
  ) {}

  /**
   * Handles exceptions and converts them to JSON responses.
   *
   * @param \Symfony\Component\HttpKernel\Event\ExceptionEvent $event
   *   The event to process.
   */
  public function onException(ExceptionEvent $event): void {
    // When param conversion fails, the more detailed exception is wrapped in
    // another.
    // @see \Drupal\Core\Routing\Enhancer\ParamConversionEnhancer::onException()
    $previous_exception = $event->getThrowable()->getPrevious();

    // Only handle Canvas API routes. Special care is needed for 404s caused by
    // requests to individual config entities that do not exist. This is not a
    // challenge in the generic (HTTP) exception handling because that
    // determined by the (wrapper) format, whereas Canvas API routes *always*
    // return a JSON response.
    // @see \Drupal\Core\EventSubscriber\HttpExceptionSubscriberBase::onException()
    // @todo Consider adding a `_format` requirement to all Canvas API routes, that
    // might allow this to be simplified.
    $route_name = $this->routeMatch->getRouteName() ?? ($previous_exception instanceof ParamNotConvertedException ? $previous_exception->getRouteName() : NULL);
    if (self::isApiRoute($route_name ?? '')) {
      $exception = $event->getThrowable();

      $status = match (TRUE) {
        $exception instanceof HttpExceptionInterface => $exception->getStatusCode(),
        $exception instanceof ConstraintViolationException => Response::HTTP_UNPROCESSABLE_ENTITY,
        default => Response::HTTP_INTERNAL_SERVER_ERROR,
      };

      // Client-side error responses.
      // @see https://jsonapi.org/format/#error-objects
      if ($status >= 400 && $status < 500) {
        $response = match (TRUE) {
          $exception instanceof WorkspaceEntityLockedException => [
            'errors' => [
              [
                'detail' => $exception->getMessage(),
                'source' => ['pointer' => 'workspace'],
                'code' => ErrorCodesEnum::EntityLockedInAnotherWorkspace->value,
                'meta' => [
                  'workspace' => [
                    'id' => $exception->workspaceId,
                    'label' => $exception->workspaceLabel,
                  ],
                ],
              ],
            ],
          ],
          $exception instanceof WorkspaceConflictException => [
            'errors' => [
              [
                'detail' => $exception->getMessage(),
                'source' => ['pointer' => 'workspace'],
                'code' => $exception->errorCode->value,
              ],
            ],
          ],
          $exception instanceof ConstraintViolationException => [
            'errors' => \array_map(
              fn($violation) => self::violationToJsonApiStyleErrorObject($violation),
              iterator_to_array($exception->getConstraintViolationList())
            ),
          ],
          // A 404 for a a route parameter that could not be upcasted is not
          // worth a verbose Symfony message: that's simply an entity that does
          // not exist.
          $exception instanceof NotFoundHttpException && $previous_exception instanceof ParamNotConvertedException => [],
          default => [
            'errors' => [
              0 => ExceptionHelper::getVerboseMessage($exception),
            ],
          ],
        };
      }
      // Server-side error responses.
      // @todo Make these also use JSON:API-style error responses?
      else {
        \assert($status >= 500);
        $response = [
          'message' => ExceptionHelper::getVerboseMessage($exception),
        ];
      }

      // Generate a JSON response containing details when the status is 500, if
      // the current user has access to it.
      if ($status === 500) {
        // The stack trace may contain sensitive information. Only show it to
        // authorized users.
        // @see \Drupal\jsonapi\Normalizer\HttpExceptionNormalizer::buildErrorObjects()
        $is_verbose_reporting = $this->configFactory->get('system.logging')->get('error_level') === ERROR_REPORTING_DISPLAY_VERBOSE;
        $site_report_access = $this->currentUser->hasPermission('access site reports');
        if ($site_report_access && $is_verbose_reporting) {
          $response += [
            'file' => $exception->getFile(),
            'line' => $exception->getLine(),
            'trace' => $exception->getTrace(),
          ];
        }
      }

      // Preserve any headers, such as `WWW-Authenticate`.
      $headers = $exception instanceof HttpExceptionInterface ? $exception->getHeaders() : [];
      if ($exception instanceof CacheableDependencyInterface) {
        $event->setResponse(
          (new CacheableJsonResponse($response, $status, $headers))
            ->addCacheableDependency($exception)
        );
      }
      else {
        $event->setResponse(new JsonResponse($response, $status, $headers));
      }
    }
  }

  private static function isApiRoute(string $route_name): bool {
    foreach (self::API_ROUTE_PREFIXES as $prefix) {
      if (str_starts_with($route_name, $prefix)) {
        return TRUE;
      }
    }
    return FALSE;
  }

  /**
   * {@inheritdoc}
   */
  public static function getSubscribedEvents(): array {
    // Run after \Drupal\Core\EventSubscriber\ExceptionLoggingSubscriber
    // (priority 50) so exceptions on Canvas API routes are still logged, but
    // before \Drupal\Core\EventSubscriber\ExceptionJsonSubscriber
    // (priority -75) so Canvas API routes get this JSON response.
    $events[KernelEvents::EXCEPTION][] = ['onException', -50];
    return $events;
  }

  /**
   * Transforms a constraint violation to a JSON:API-style error object.
   *
   * @param \Symfony\Component\Validator\ConstraintViolationInterface $violation
   *   A validation constraint violation.
   * @param \Drupal\Core\Entity\EntityInterface|null $entity
   *   An associated entity if appropriate.
   *
   * @return array{'detail': string, 'source': array{'pointer': string}}
   *   A subset of a JSON:API error object.
   *
   * @see https://jsonapi.org/format/#error-objects
   * @see \Drupal\jsonapi\Normalizer\UnprocessableHttpEntityExceptionNormalizer
   */
  public static function violationToJsonApiStyleErrorObject(
    ConstraintViolationInterface $violation,
    ?EntityInterface $entity = NULL,
  ): array {
    $meta = [];
    if ($entity !== NULL) {
      $meta = [
        'meta' => \array_filter([
          'entity_type' => $entity->getEntityTypeId(),
          'entity_id' => $entity->id(),
          'label' => $entity->label(),
          ApiAutoSaveController::AUTO_SAVE_KEY => AutoSaveManager::getAutoSaveKey($entity),
        ]),
      ];
      // If the violation marks a Canvas auto-save entity conflict, include
      // the conflict ID and propagate the explicit conflict error code.
      if ($violation->getConstraint() instanceof AutoSaveEntityConflictConstraint) {
        $parameters = $violation->getParameters();
        \assert(isset($parameters[AutoSaveManager::AUTO_SAVE_CONFLICT_KEY]) && !\is_null($parameters[AutoSaveManager::AUTO_SAVE_CONFLICT_KEY]));
        \assert(!\is_null($violation->getCode()));
        $meta['code'] = (int) $violation->getCode();
        $meta['meta'][AutoSaveManager::AUTO_SAVE_CONFLICT_KEY] = $parameters[AutoSaveManager::AUTO_SAVE_CONFLICT_KEY];
      }
    }
    return [
      'detail' => (string) $violation->getMessage(),
      'source' => [
        // @todo Correctly convert to a JSON pointer.
        'pointer' => $violation->getPropertyPath(),
      ],
    ] + $meta;
  }

}
