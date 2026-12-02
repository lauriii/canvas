<?php

declare(strict_types=1);

namespace Drupal\canvas\EventSubscriber;

use Drupal\Component\Datetime\TimeInterface;
use Drupal\Core\Cache\Cache;
use Drupal\Core\Cache\CacheableResponseInterface;
use Drupal\Core\PageCache\RequestPolicyInterface;
use Drupal\Core\PageCache\ResponsePolicyInterface;
use Symfony\Component\EventDispatcher\EventSubscriberInterface;
use Symfony\Component\HttpKernel\Event\ResponseEvent;
use Symfony\Component\HttpKernel\KernelEvents;

/**
 * Expires a response when the output that Canvas rendered in it goes stale.
 *
 * A component's output can be accurate for a limited time only: a relative
 * date ("3 hours ago"), or a condition on the current time ("Closing soon").
 * Its bubbled cacheability then has a max-age. The render cache and the
 * Dynamic Page Cache honor it, but the Internal Page Cache stores a page until
 * one of its cache tags is invalidated, and only honors the response's
 * `Expires` header (core issue 2352009). Proxies and browsers follow the
 * `Cache-Control` header, whose max-age is the site's "Browser and proxy cache
 * maximum age".
 *
 * So each component instance that Canvas renders records when its output goes
 * stale, as an absolute time: a max-age is relative to the moment it was
 * computed, and a render cache or Dynamic Page Cache hit repeats it unchanged.
 * The time is attached as an internal HTTP header, the one kind of attachment
 * that every response type accepts. This subscriber removes that header from
 * the main response. For a response that the Internal Page Cache may store, it
 * sets `Expires` to the earliest of those times and lowers a `Cache-Control`
 * max-age that lasts longer. Responses without Canvas output, and Canvas
 * output that is cacheable permanently, are left as they are.
 *
 * @see \Drupal\canvas\Element\RenderSafeComponentContainer::renderComponent()
 * @see \Drupal\page_cache\StackMiddleware\PageCache::storeResponse()
 * @see \Drupal\Core\EventSubscriber\FinishResponseSubscriber::onRespond()
 * @see https://www.drupal.org/project/drupal/issues/2352009
 */
final readonly class CanvasOutputExpirySubscriber implements EventSubscriberInterface {

  /**
   * The internal header that carries when Canvas output goes stale.
   *
   * Its value is a UNIX timestamp. It never reaches a client.
   */
  public const string HEADER = 'X-Canvas-Output-Expires';

  public function __construct(
    private RequestPolicyInterface $requestPolicy,
    private ResponsePolicyInterface $responsePolicy,
    private TimeInterface $time,
  ) {}

  /**
   * Records when a rendered component instance goes stale, if it ever does.
   *
   * Replaces the times that the instance's descendants attached by the
   * earliest one, so a page carries few of them.
   *
   * @param array $element
   *   A rendered render array, with the bubbled cacheability and attachments
   *   of its subtree.
   * @param int $request_time
   *   The time its max-age counts from.
   */
  public static function attachExpiry(array &$element, int $request_time): void {
    $max_age = $element['#cache']['max-age'] ?? Cache::PERMANENT;
    $expiries = [];
    $headers = [];
    foreach ($element['#attached']['http_header'] ?? [] as $header) {
      if (\strcasecmp($header[0], self::HEADER) === 0) {
        $expiries[] = (int) $header[1];
      }
      else {
        $headers[] = $header;
      }
    }
    // A max-age of 0 is left to Drupal core, as anywhere else: the Internal
    // Page Cache cannot store a page for less than a second, and Canvas does
    // not stop it from storing a page.
    if ($max_age > 0) {
      $expiries[] = $request_time + $max_age;
    }
    if ($expiries === []) {
      return;
    }
    $headers[] = [self::HEADER, (string) \min($expiries), FALSE];
    $element['#attached']['http_header'] = $headers;
  }

  /**
   * Expires the response when its Canvas output goes stale.
   *
   * Runs after FinishResponseSubscriber has set the cache headers that follow
   * the site's settings, and after the attachments became headers.
   */
  public function onResponse(ResponseEvent $event): void {
    $response = $event->getResponse();
    // A subrequest's response can become the main response: an exception page
    // is rendered in a subrequest.
    if (!$event->isMainRequest() || !$response->headers->has(self::HEADER)) {
      return;
    }
    $expiries = \array_map(\intval(...), $response->headers->all(self::HEADER));
    $response->headers->remove(self::HEADER);
    $request = $event->getRequest();
    // Only a response that the Internal Page Cache may store is changed. The
    // others are sent as not cacheable already.
    if (!$response instanceof CacheableResponseInterface
      || $this->requestPolicy->check($request) !== RequestPolicyInterface::ALLOW
      || $this->responsePolicy->check($response, $request) === ResponsePolicyInterface::DENY) {
      return;
    }

    $request_time = $this->time->getRequestTime();
    // A time that has come already still leaves one second: the Internal Page
    // Cache stores a response whose `Expires` is not in the future forever.
    $expires = \max(\min($expiries), $request_time + 1);
    $current_expires = $response->getExpires()?->getTimestamp();
    if ($current_expires === NULL || $current_expires <= $request_time || $current_expires > $expires) {
      $response->setExpires(new \DateTimeImmutable('@' . $expires));
    }
    // A `Cache-Control` max-age takes precedence over `Expires` for HTTP/1.1
    // caches: lower it when it lasts longer. A response that may not be cached
    // (`no-cache`, `private`, the default) is left that way.
    $lifetime = $expires - $request_time;
    foreach (['max-age', 's-maxage'] as $directive) {
      if ($response->headers->hasCacheControlDirective($directive) && (int) $response->headers->getCacheControlDirective($directive) > $lifetime) {
        $response->headers->addCacheControlDirective($directive, (string) $lifetime);
      }
    }
  }

  /**
   * {@inheritdoc}
   */
  public static function getSubscribedEvents(): array {
    // After FinishResponseSubscriber::onRespond() and
    // HtmlResponseSubscriber::onRespond() (both 0), before the Internal Page
    // Cache stores the response.
    $events[KernelEvents::RESPONSE][] = ['onResponse', -10];
    return $events;
  }

}
