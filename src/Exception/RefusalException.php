<?php

declare(strict_types=1);

namespace Drupal\canvas\Exception;

use Drupal\canvas\Editor\RefusalCode;
use Drupal\Core\Url;
use Symfony\Component\HttpKernel\Exception\HttpException;

/**
 * Thrown when an editor API route refuses a request for a nameable reason.
 *
 * ApiExceptionSubscriber turns it into a `Refusal` error object: the code, the
 * detail and, when given, an `about` link the current user may follow.
 *
 * @see \Drupal\canvas\EventSubscriber\ApiExceptionSubscriber::onException()
 * @see openapi.yml#/components/schemas/Refusal
 *
 * @internal
 */
final class RefusalException extends HttpException {

  /**
   * Constructs a RefusalException.
   *
   * @param int $statusCode
   *   The HTTP status code.
   * @param \Drupal\canvas\Editor\RefusalCode $refusalCode
   *   The refusal code.
   * @param string|null $detail
   *   (optional) The detail. Defaults to the refusal code's message.
   * @param \Drupal\Core\Url|null $aboutUrl
   *   (optional) A URL the current user may follow to resolve the refusal.
   */
  public function __construct(
    int $statusCode,
    private readonly RefusalCode $refusalCode,
    ?string $detail = NULL,
    private readonly ?Url $aboutUrl = NULL,
  ) {
    parent::__construct($statusCode, $detail ?? $refusalCode->message());
  }

  /**
   * Gets the refusal code.
   *
   * @return \Drupal\canvas\Editor\RefusalCode
   *   The refusal code.
   */
  public function getRefusalCode(): RefusalCode {
    return $this->refusalCode;
  }

  /**
   * Gets the URL the current user may follow to resolve the refusal.
   *
   * @return \Drupal\Core\Url|null
   *   The URL, if any.
   */
  public function getAboutUrl(): ?Url {
    return $this->aboutUrl;
  }

}
