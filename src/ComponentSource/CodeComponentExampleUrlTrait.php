<?php

declare(strict_types=1);

namespace Drupal\canvas\ComponentSource;

use Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent;
use Drupal\Core\GeneratedUrl;
use Drupal\Core\Url;

/**
 * Resolves example URLs of props that use the code component prop format.
 *
 * Code components and no-code components share that format, so their example
 * URLs follow the same contract: a fully qualified URL, or one of the relative
 * example URLs that ship with this module.
 *
 * Classes using this trait must have an `extensionPathResolver` property.
 *
 * @see \Drupal\canvas\ComponentSource\UrlRewriteInterface
 * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent::EXAMPLE_URL_ALLOW_LIST
 *
 * @internal
 */
trait CodeComponentExampleUrlTrait {

  /**
   * {@inheritdoc}
   */
  public function rewriteExampleUrl(string $url): GeneratedUrl {
    self::validateExampleUrl($url);

    // Allow any fully qualified URL.
    $parsed_url = parse_url($url);
    \assert(\is_array($parsed_url));
    if (array_intersect_key($parsed_url, array_flip(['scheme', 'host']))) {
      return (new GeneratedUrl())->setGeneratedUrl($url);
    }

    // Allow the example URL to be one of the hardcoded relative URLs, and
    // rewrite them to operational root-relative URLs.
    $file_path = $this->extensionPathResolver->getPath('module', 'canvas') . $url;
    return Url::fromUri('base:/' . $file_path)->toString(TRUE);
  }

  /**
   * Validates an example URL value against this component source's contract.
   *
   * @param string $url
   *   The example URL to validate.
   *
   * @throws \InvalidArgumentException
   *   When the URL cannot be used as an example value at runtime.
   */
  public static function validateExampleUrl(string $url): void {
    $parsed_url = parse_url($url);
    if (\is_array($parsed_url) && \array_intersect_key($parsed_url, array_flip(['scheme', 'host']))) {
      return;
    }
    // Only allow precise matches for both DX and security reasons.
    if (\in_array($url, JsComponent::EXAMPLE_URL_ALLOW_LIST, TRUE)) {
      return;
    }
    throw new \InvalidArgumentException('Default images for Javascript Components must be a fully-qualified URL with both scheme and host.');
  }

}
