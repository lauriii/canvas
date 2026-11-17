<?php

declare(strict_types=1);

namespace Drupal\canvas\Controller;

use Drupal\canvas\Entity\EntityConstraintViolationList;
use Drupal\canvas\EventSubscriber\ApiExceptionSubscriber;
use Drupal\workspaces\Plugin\Validation\Constraint\EntityWorkspaceConflictConstraint;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\UnprocessableEntityHttpException;
use Symfony\Component\Validator\ConstraintViolationInterface;
use Symfony\Component\Validator\ConstraintViolationListInterface;

/**
 * @internal This HTTP API is intended only for the Canvas UI. These controllers
 *   and associated routes may change at any time.
 */
class ApiControllerBase {

  /**
   * Decodes a request whose body contains JSON.
   *
   * @return array
   *   The parsed JSON from the request body.
   *
   * @throws \Symfony\Component\HttpKernel\Exception\BadRequestHttpException
   *   Thrown if the request body cannot be decoded, or when no request body was
   *   provided with a POST or PATCH request.
   * @throws \Symfony\Component\HttpKernel\Exception\UnprocessableEntityHttpException
   *   Thrown if the request body cannot be denormalized.
   *
   * @todo Introduce a custom Content-Type and validate that request header too, see \Drupal\jsonapi\JsonapiServiceProvider for inspiration.
   */
  protected static function decode(Request $request): array {
    $body = (string) $request->getContent();

    if (empty($body)) {
      throw new BadRequestHttpException('Empty request body.');
    }

    $data = json_decode($body, TRUE);
    if ($data === NULL) {
      throw new UnprocessableEntityHttpException('Request body contains invalid JSON.');
    }

    return $data;
  }

  /**
   * Creates a JSON:API-style error response from a set of entity violations.
   *
   * @param \Symfony\Component\Validator\ConstraintViolationListInterface ...$violationSets
   *   The violations sets.
   *
   * @return \Symfony\Component\HttpFoundation\JsonResponse|null
   *   A JSON:API-style error response, with a top-level `errors` member that
   *   contains an array of `error` objects. The status is 409 when a
   *   violation reports a conflict, and 422 otherwise.
   *
   * @see https://jsonapi.org/format/#document-top-level
   * @see https://jsonapi.org/format/#error-objects
   */
  protected static function createJsonResponseFromViolationSets(ConstraintViolationListInterface ...$violationSets): ?JsonResponse {
    $violationSets = \array_filter($violationSets, static fn (ConstraintViolationListInterface $violationList): bool => $violationList->count() > 0);
    if (\count($violationSets) === 0) {
      return NULL;
    }

    $data = [
      'errors' => \array_reduce($violationSets, static fn(array $carry, ConstraintViolationListInterface $violationList): array => [
        ...$carry,
        ...\array_map(static fn(ConstraintViolationInterface $violation) => ApiExceptionSubscriber::violationToJsonApiStyleErrorObject(
          $violation,
          $violationList instanceof EntityConstraintViolationList ? $violationList->entity : NULL,
        ), \iterator_to_array($violationList)),
      ], []),
    ];

    // Look if any violation sets have the error code that indicates a conflict.
    $conflict_code_found = \array_find($violationSets, static fn (ConstraintViolationListInterface $violationList) : bool =>
      $violationList instanceof EntityConstraintViolationList && $violationList->findByCodes((string) ErrorCodesEnum::ItemEntityUpdatedExternally->value)->count() > 0
    );

    // Core's lock on an entity that is tracked in a workspace the request does
    // not run in is a conflict too. Its violation carries no code.
    // @see \Drupal\workspaces\Plugin\Validation\Constraint\EntityWorkspaceConflictConstraintValidator::validate()
    $workspace_lock_found = \array_any($violationSets, static fn (ConstraintViolationListInterface $violationList) : bool =>
      \array_any(\iterator_to_array($violationList), static fn (ConstraintViolationInterface $violation): bool => $violation->getConstraint() instanceof EntityWorkspaceConflictConstraint)
    );

    // If there are conflict errors use HTTP 409, otherwise use HTTP 422.
    return new JsonResponse(
      data: $data,
      status: $conflict_code_found || $workspace_lock_found ? Response::HTTP_CONFLICT : Response::HTTP_UNPROCESSABLE_ENTITY
    );
  }

  /**
   * Creates a JSON:API-style error response containing a single error object.
   *
   * @param string $detail
   *   The human-readable error description.
   * @param string $pointer
   *   The pointer to the source of the error: a request body member, or the
   *   ID of the entity the request acts on.
   * @param int $status
   *   The HTTP status code.
   *
   * @return \Symfony\Component\HttpFoundation\JsonResponse
   *   A JSON:API-style error response, with a top-level `errors` member that
   *   contains a single `error` object.
   *
   * @see https://jsonapi.org/format/#error-objects
   */
  protected static function createJsonApiStyleErrorResponse(string $detail, string $pointer, int $status): JsonResponse {
    return new JsonResponse(
      data: [
        'errors' => [
          [
            'detail' => $detail,
            'source' => ['pointer' => $pointer],
          ],
        ],
      ],
      status: $status,
    );
  }

}
