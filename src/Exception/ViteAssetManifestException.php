<?php

declare(strict_types=1);

namespace Drupal\canvas\Exception;

/**
 * Indicates a Vite asset manifest could not be loaded.
 *
 * @internal
 */
final class ViteAssetManifestException extends \RuntimeException {

  public function __construct(string $path, string $reason, ?\JsonException $previous = NULL) {
    parent::__construct(\sprintf('Cannot load Vite asset manifest "%s". %s', $path, $reason), previous: $previous);
  }

}
