<?php

declare(strict_types=1);

namespace Drupal\canvas\EventSubscriber;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\Controller\ApiAutoSaveController;
use Drupal\canvas\Editor\RefusalCode;
use Drupal\canvas\Exception\ConstraintViolationException;
use Drupal\canvas\Exception\RefusalException;
use Drupal\canvas\Plugin\Validation\Constraint\AutoSaveEntityConflictConstraint;
use Drupal\canvas\Utility\ExceptionHelper;
use Drupal\Core\Cache\CacheableDependencyInterface;
use Drupal\Core\Cache\CacheableJsonResponse;
use Drupal\Core\Config\ConfigFactoryInterface;
use Drupal\Core\Entity\EntityInterface;
use Drupal\Core\Http\Exception\CacheableAccessDeniedHttpException;
use Drupal\Core\ParamConverter\ParamNotConvertedException;
use Drupal\Core\Routing\RouteMatchInterface;
use Drupal\Core\Session\AccountInterface;
use Drupal\Core\Url;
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
    if (str_starts_with($route_name ?? '', 'canvas.api.')) {
      $exception = $event->getThrowable();

      $status = match (TRUE) {
        $exception instanceof HttpExceptionInterface => $exception->getStatusCode(),
        $exception instanceof ConstraintViolationException => Response::HTTP_UNPROCESSABLE_ENTITY,
        default => Response::HTTP_INTERNAL_SERVER_ERROR,
      };

      // A refusal the editor can name. Route access checks can only return a
      // reason string, so a denial whose reason is a refusal's message maps to
      // that refusal.
      // @see \Drupal\canvas\Access\ComponentTreeEditAccessCheck
      $refusal_code = match (TRUE) {
        $exception instanceof RefusalException => $exception->getRefusalCode(),
        $exception instanceof CacheableAccessDeniedHttpException => RefusalCode::fromMessage($exception->getMessage()),
        default => NULL,
      };

      // Client-side error responses.
      // @see https://jsonapi.org/format/#error-objects
      if ($status >= 400 && $status < 500) {
        $response = match (TRUE) {
          $refusal_code !== NULL => [
            'errors' => [
              0 => self::refusalToErrorObject($refusal_code, $exception->getMessage(), $exception instanceof RefusalException ? $exception->getAboutUrl() : NULL),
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
   * Transforms a refusal to a JSON:API-style error object.
   *
   * @param \Drupal\canvas\Editor\RefusalCode $code
   *   The refusal code.
   * @param string $detail
   *   The detail.
   * @param \Drupal\Core\Url|null $about_url
   *   (optional) A URL the current user may follow to resolve the refusal.
   *
   * @return array{'detail': string, 'code': string, 'links'?: array{'about': array{'href': string}}}
   *   A subset of a JSON:API error object.
   *
   * @see https://jsonapi.org/format/#error-objects
   * @see openapi.yml#/components/schemas/Refusal
   */
  private static function refusalToErrorObject(RefusalCode $code, string $detail, ?Url $about_url = NULL): array {
    $error = [
      'detail' => $detail,
      'code' => $code->value,
    ];
    if ($about_url !== NULL) {
      $error['links']['about']['href'] = $about_url->toString(TRUE)->getGeneratedUrl();
    }
    return $error;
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
