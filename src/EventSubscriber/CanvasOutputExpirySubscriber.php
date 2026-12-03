<?php

declare(strict_types=1);

namespace Drupal\canvas\EventSubscriber;

use Drupal\Component\Datetime\TimeInterface;
use Drupal\Core\Cache\CacheableResponseInterface;
use Drupal\Core\PageCache\RequestPolicyInterface;
use Drupal\Core\PageCache\ResponsePolicyInterface;
use Symfony\Component\EventDispatcher\EventSubscriberInterface;
use Symfony\Component\HttpKernel\Event\ResponseEvent;
use Symfony\Component\HttpKernel\KernelEvents;

/**
 * Expires a response when the output of a transform in it goes stale.
 *
 * A transform's output can be accurate for a limited time only: a relative
 * date ("3 hours ago"), or a condition on the current time ("Closing soon").
 * Its bubbled cacheability then has a max-age. The render cache and the
 * Dynamic Page Cache honor it, but the Internal Page Cache stores a page until
 * one of its cache tags is invalidated, and only honors the response's
 * `Expires` header (core issue 2352009). Proxies and browsers follow the
 * `Cache-Control` header, whose max-age is the site's "Browser and proxy cache
 * maximum age".
 *
 * So each transform whose adapter returns a max-age records when its output
 * goes stale, as an absolute time: a max-age is relative to the moment it was
 * computed, and a render cache or Dynamic Page Cache hit repeats it unchanged.
 * The time is attached as an internal HTTP header, the one kind of attachment
 * that every response type accepts. This subscriber removes that header from
 * the main response. For a response that the Internal Page Cache may store, it
 * sets `Expires` to the earliest of those times and lowers a `Cache-Control`
 * max-age that lasts longer. Responses without such a transform are left as
 * they are, also when other output in them has a max-age: that stays the
 * business of Drupal core.
 *
 * @todo Remove when https://www.drupal.org/node/2352009 is fixed.
 *
 * @see \Drupal\canvas\PropSource\AdaptedPropSource::evaluate()
 * @see \Drupal\page_cache\StackMiddleware\PageCache::storeResponse()
 * @see \Drupal\Core\EventSubscriber\FinishResponseSubscriber::onRespond()
 */
final readonly class CanvasOutputExpirySubscriber implements EventSubscriberInterface {

  /**
   * The internal header that carries when the output of a transform goes stale.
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
   * Records when the output of a transform goes stale in its attachments.
   *
   * Replaces the times that nested transforms attached by the earliest one,
   * so a prop carries at most one.
   *
   * @param array<string, mixed> $attachments
   *   The attachments of the transform's output, with those of its inputs.
   * @param int|null $expires
   *   When the transform's own result goes stale, as a UNIX timestamp, or
   *   NULL when it never does.
   *
   * @return array<string, mixed>
   *   The attachments, with at most one time.
   */
  public static function addExpiry(array $attachments, ?int $expires): array {
    $expiries = $expires === NULL ? [] : [$expires];
    $headers = [];
    foreach ($attachments['http_header'] ?? [] as $header) {
      if (\strcasecmp($header[0], self::HEADER) === 0) {
        $expiries[] = (int) $header[1];
      }
      else {
        $headers[] = $header;
      }
    }
    if ($expiries === [] || ($expires === NULL && \count($expiries) === 1)) {
      return $attachments;
    }
    $headers[] = [self::HEADER, (string) \min($expiries), FALSE];
    $attachments['http_header'] = $headers;
    return $attachments;
  }

  /**
   * Expires the response when the output of a transform in it goes stale.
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
