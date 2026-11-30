<?php

declare(strict_types=1);

namespace Drupal\canvas\Controller;

use Drupal\canvas\DesignToken\BrandKitTokens;
use Drupal\Core\Session\AccountInterface;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Turns design values on and off, and adds and deletes the site's own.
 *
 * Turning it on or off applies at once, deletes nothing and changes no
 * stored value. Both need `{"confirm": true}`, and both are logged. Adding
 * and deleting a value apply at once too, and are logged.
 */
final class ApiDesignTokensController extends ApiControllerBase {

  public function __construct(
    private readonly BrandKitTokens $brandKitTokens,
    private readonly AccountInterface $currentUser,
    #[Autowire(service: 'logger.channel.canvas')]
    private readonly LoggerInterface $logger,
  ) {}

  public function enable(Request $request): JsonResponse {
    return $this->set($request, TRUE);
  }

  public function disable(Request $request): JsonResponse {
    return $this->set($request, FALSE);
  }

  /**
   * Adds a site-defined value: `{"path", "type", "value"}`.
   */
  public function addSiteToken(Request $request): JsonResponse {
    $body = self::decode($request);
    $path = $body['path'] ?? NULL;
    $type = $body['type'] ?? NULL;
    if (!\is_string($path) || !\is_string($type) || !\array_key_exists('value', $body)) {
      return self::createJsonApiStyleErrorResponse('Send "path", "type" and "value".', '', Response::HTTP_UNPROCESSABLE_ENTITY);
    }
    $errors = $this->brandKitTokens->addSiteToken($path, $type, $body['value']);
    if ($errors !== []) {
      return new JsonResponse([
        'errors' => \array_map(
        static fn (string $pointer, string $detail): array => ['detail' => $detail, 'source' => ['pointer' => $pointer]],
        \array_keys($errors),
        $errors,
        ),
      ], Response::HTTP_UNPROCESSABLE_ENTITY);
    }
    $this->logger->notice('@user added the design value @path.', [
      '@user' => $this->currentUser->getAccountName(),
      '@path' => $path,
    ]);
    return new JsonResponse(['path' => $path], Response::HTTP_CREATED);
  }

  /**
   * Deletes a site-defined value.
   */
  public function deleteSiteToken(string $path): Response {
    if (!$this->brandKitTokens->deleteSiteToken($path)) {
      return self::createJsonApiStyleErrorResponse('No design value was added at this path.', 'path', Response::HTTP_NOT_FOUND);
    }
    $this->logger->notice('@user deleted the design value @path.', [
      '@user' => $this->currentUser->getAccountName(),
      '@path' => $path,
    ]);
    return new Response(status: Response::HTTP_NO_CONTENT);
  }

  private function set(Request $request, bool $enabled): JsonResponse {
    if ((self::decode($request)['confirm'] ?? NULL) !== TRUE) {
      return self::createJsonApiStyleErrorResponse('Confirm the change with {"confirm": true}.', 'confirm', Response::HTTP_UNPROCESSABLE_ENTITY);
    }
    if ($enabled && !$this->brandKitTokens->isAvailable()) {
      return self::createJsonApiStyleErrorResponse('This version of Drupal core has no compatible design tokens API.', 'confirm', Response::HTTP_CONFLICT);
    }
    $this->brandKitTokens->setEnabled($enabled);
    $this->logger->notice('@user turned the theme style guide @state.', [
      '@user' => $this->currentUser->getAccountName(),
      '@state' => $enabled ? 'on' : 'off',
    ]);
    return new JsonResponse([
      'available' => $this->brandKitTokens->isAvailable(),
      'enabled' => $this->brandKitTokens->isEnabled(),
    ]);
  }

}
