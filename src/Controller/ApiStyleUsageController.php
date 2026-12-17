<?php

declare(strict_types=1);

namespace Drupal\canvas\Controller;

use Drupal\canvas\Style\StyleUsage;
use Symfony\Component\HttpFoundation\JsonResponse;

/**
 * Uses of each style option, for the brand kit.
 *
 * @see \Drupal\canvas\Style\StyleUsage
 */
final class ApiStyleUsageController {

  public function __construct(
    private readonly StyleUsage $styleUsage,
  ) {}

  public function __invoke(): JsonResponse {
    // JSON objects, even when empty.
    return new JsonResponse(['usage' => (object) \array_map(static fn (array $options): object => (object) $options, $this->styleUsage->counts())]);
  }

}
