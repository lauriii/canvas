<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas_adapters_time\Functional;

use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\ContentTemplate;
use Drupal\canvas\PropSource\PropSource;
use Drupal\canvas_adapters_time\EventSubscriber\CanvasOutputExpirySubscriber;
use Drupal\Core\Cache\CacheBackendInterface;
use Drupal\node\NodeInterface;
use Drupal\Tests\canvas\Functional\FunctionalTestBase;
use Drupal\user\RoleInterface;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;

/**
 * Tests that a page expires when the output of a transform in it goes stale.
 *
 * @see \Drupal\canvas_adapters_time\Plugin\Adapter\CurrentTimeTrait::timeBasedResult()
 */
#[CoversClass(CanvasOutputExpirySubscriber::class)]
#[Group('canvas')]
#[RunTestsInSeparateProcesses]
final class CanvasOutputExpiryTest extends FunctionalTestBase {

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'canvas',
    'canvas_adapters_time',
    'canvas_test_sdc',
    'canvas_test_time',
    'dynamic_page_cache',
    'node',
    'page_cache',
  ];

  /**
   * {@inheritdoc}
   */
  protected $defaultTheme = 'stark';

  /**
   * Moves the current time of the site under test.
   *
   * @param int $seconds
   *   The number of seconds from the actual time.
   */
  private function moveTime(int $seconds): void {
    $this->writeSettings([
      'settings' => [
        'canvas_test_time_offset' => (object) ['value' => $seconds, 'required' => TRUE],
      ],
    ]);
  }

  /**
   * Requests a page as the current user, and returns its `Expires` timestamp.
   */
  private function getExpires(NodeInterface $node): int {
    $this->drupalGet($node->toUrl());
    $this->assertSession()->statusCodeEquals(200);
    // The header that carries the time to this subscriber is never sent.
    $this->assertSession()->responseHeaderDoesNotExist(CanvasOutputExpirySubscriber::HEADER);
    $expires = \strtotime((string) $this->getSession()->getResponseHeader('Expires'));
    self::assertIsInt($expires);
    return $expires;
  }

  /**
   * Gets the max-age of the `Cache-Control` header of the last response.
   */
  private function getCacheControlMaxAge(): ?int {
    $cache_control = (string) $this->getSession()->getResponseHeader('Cache-Control');
    return \preg_match('/(?:^|[ ,])max-age=(\d+)/', $cache_control, $matches) === 1 ? (int) $matches[1] : NULL;
  }

  /**
   * Gets the ID of the Internal Page Cache entry of a page.
   *
   * @see \Drupal\page_cache\StackMiddleware\PageCache::getCacheId()
   */
  private function getPageCacheId(NodeInterface $node): string {
    // The request format is not known yet when the entry is looked up.
    return $node->toUrl()->setAbsolute()->toString() . ':';
  }

  /**
   * Gets when the Internal Page Cache entry of a page expires.
   */
  private function getPageCacheExpire(NodeInterface $node): ?int {
    $expire = $this->container->get('database')->select('cache_page', 'p')
      ->fields('p', ['expire'])
      ->condition('cid', $this->getPageCacheId($node))
      ->execute()
      ?->fetchField();
    return $expire === FALSE || $expire === NULL ? NULL : (int) $expire;
  }

  public function testTimeBasedOutputExpiresThePage(): void {
    // Proxies and browsers may keep a page for a day.
    $this->config('system.performance')->set('cache.page.max_age', 86400)->save();
    \user_role_grant_permissions(RoleInterface::ANONYMOUS_ID, ['access content']);
    $this->drupalCreateContentType(['type' => 'article']);
    $this->drupalCreateContentType(['type' => 'page']);

    $hero = Component::load('sdc.canvas_test_sdc.my-hero');
    \assert($hero instanceof Component);
    $static_string = fn (string $value): array => [
      'sourceType' => 'static:field_item:string',
      'value' => $value,
      'expression' => 'ℹ︎string␟value',
    ];
    $field = fn (string $bundle, string $field_name): array => [
      'sourceType' => PropSource::EntityField->value,
      'expression' => "ℹ︎␜entity:node:{$bundle}␝{$field_name}␞␟value",
    ];
    $url = [
      'sourceType' => PropSource::HostEntityUrl->value,
      'absolute' => FALSE,
    ];
    // An article shows how long ago it was published ("3 hours ago": accurate
    // for an hour), and "Recent" during its first day (accurate until then).
    ContentTemplate::create([
      'id' => 'node.article.full',
      'content_entity_type_id' => 'node',
      'content_entity_type_bundle' => 'article',
      'content_entity_type_view_mode' => 'full',
      'component_tree' => [
        [
          'uuid' => 'a1b0c3a8-8f3e-4a8e-9a37-0d3f2c1f6e01',
          'component_id' => $hero->id(),
          'component_version' => $hero->getActiveVersion(),
          'inputs' => [
            'heading' => $field('article', 'title'),
            'subheading' => [
              'sourceType' => 'adapter:relative_date',
              'adapterInputs' => [
                'date' => $field('article', 'created'),
              ],
            ],
            'cta1href' => $url,
          ],
        ],
        [
          'uuid' => 'a1b0c3a8-8f3e-4a8e-9a37-0d3f2c1f6e02',
          'component_id' => $hero->id(),
          'component_version' => $hero->getActiveVersion(),
          'inputs' => [
            'heading' => [
              'sourceType' => 'adapter:date_condition',
              'adapterInputs' => [
                'date' => $field('article', 'created'),
                'condition' => $static_string('within_last'),
                'days' => ['sourceType' => 'static:field_item:integer', 'value' => 1, 'expression' => 'ℹ︎integer␟value'],
                'then' => $static_string('Recent'),
                'else' => $static_string('Earlier'),
              ],
            ],
            'cta1href' => $url,
          ],
        ],
      ],
      'status' => TRUE,
    ])->save();
    // A page shows its title, and a block that is accurate for ten minutes
    // without any transform.
    $block = Component::load('block.canvas_test_time_ten_minutes');
    \assert($block instanceof Component);
    ContentTemplate::create([
      'id' => 'node.page.full',
      'content_entity_type_id' => 'node',
      'content_entity_type_bundle' => 'page',
      'content_entity_type_view_mode' => 'full',
      'component_tree' => [
        [
          'uuid' => 'a1b0c3a8-8f3e-4a8e-9a37-0d3f2c1f6e03',
          'component_id' => $hero->id(),
          'component_version' => $hero->getActiveVersion(),
          'inputs' => [
            'heading' => $field('page', 'title'),
            'cta1href' => $url,
          ],
        ],
        [
          'uuid' => 'a1b0c3a8-8f3e-4a8e-9a37-0d3f2c1f6e04',
          'component_id' => $block->id(),
          'component_version' => $block->getActiveVersion(),
          'inputs' => [
            'label' => '',
            'label_display' => '0',
          ],
        ],
      ],
      'status' => TRUE,
    ])->save();
    $created = \time() - 3 * 3600 - 600;
    $article = $this->drupalCreateNode([
      'type' => 'article',
      'title' => 'Timely',
      'created' => $created,
    ]);
    $page = $this->drupalCreateNode(['type' => 'page', 'title' => 'Timeless']);
    $assert_session = $this->assertSession();

    // The article expires when its relative date goes stale: when it was
    // created 4 hours ago, in 50 minutes. That is the earlier of its two
    // components. The Internal Page Cache stores it until then.
    $expires = $this->getExpires($article);
    $assert_session->pageTextContains('3 hours ago');
    $assert_session->pageTextContains('Recent');
    $assert_session->responseHeaderEquals('X-Drupal-Cache', 'MISS');
    $assert_session->responseHeaderEquals('X-Drupal-Dynamic-Cache', 'MISS');
    self::assertSame($created + 4 * 3600, $expires);
    $max_age = (int) $this->getSession()->getResponseHeader('X-Drupal-Cache-Max-Age');
    self::assertGreaterThan(3000 - 60, $max_age);
    self::assertLessThanOrEqual(3000, $max_age);
    // Proxies and browsers keep it for those 50 minutes, not a day.
    self::assertSame($max_age, $this->getCacheControlMaxAge());
    $assert_session->responseHeaderContains('Cache-Control', 'public');
    self::assertSame($expires, $this->getPageCacheExpire($article));

    // A page without a time-based transform keeps the headers that follow the
    // site's settings, and is stored permanently. A max-age that no transform
    // set, here the block's, is left to Drupal core.
    self::assertSame(\strtotime('19 Nov 1978 05:00:00 GMT'), $this->getExpires($page));
    $assert_session->pageTextContains('Timeless');
    $assert_session->pageTextContains('Accurate for ten minutes');
    $assert_session->responseHeaderEquals('X-Drupal-Cache', 'MISS');
    $assert_session->responseHeaderEquals('X-Drupal-Cache-Max-Age', '600');
    self::assertSame(86400, $this->getCacheControlMaxAge());
    self::assertSame(CacheBackendInterface::CACHE_PERMANENT, $this->getPageCacheExpire($page));

    // Until it expires, the Internal Page Cache serves the stored article, with
    // the same headers.
    self::assertSame($expires, $this->getExpires($article));
    $assert_session->responseHeaderEquals('X-Drupal-Cache', 'HIT');
    $assert_session->pageTextContains('3 hours ago');
    // So does the Dynamic Page Cache, without the Internal Page Cache.
    $this->container->get('cache.page')->delete($this->getPageCacheId($article));
    self::assertSame($expires, $this->getExpires($article));
    $assert_session->responseHeaderEquals('X-Drupal-Cache', 'MISS');
    $assert_session->responseHeaderEquals('X-Drupal-Dynamic-Cache', 'HIT');
    $assert_session->pageTextContains('3 hours ago');
    // Half an hour later, the stored article is still accurate.
    $this->moveTime(1800);
    self::assertSame($expires, $this->getExpires($article));
    $assert_session->responseHeaderEquals('X-Drupal-Cache', 'HIT');
    $assert_session->pageTextContains('3 hours ago');

    // An hour later, both caches have expired the article: it is rendered
    // again, with the relative date of that time.
    $this->moveTime(3660);
    $expires = $this->getExpires($article);
    $assert_session->responseHeaderEquals('X-Drupal-Cache', 'MISS');
    $assert_session->responseHeaderEquals('X-Drupal-Dynamic-Cache', 'MISS');
    $assert_session->pageTextContains('4 hours ago');
    $assert_session->pageTextNotContains('3 hours ago');
    self::assertSame($created + 5 * 3600, $expires);
    // The page is still stored, although the max-age of its block has passed:
    // that is core's behavior (core issue 2352009).
    $this->getExpires($page);
    $assert_session->responseHeaderEquals('X-Drupal-Cache', 'HIT');

    // A response that no cache may store is not changed.
    $this->drupalLogin($this->drupalCreateUser(['access content']));
    self::assertSame(\strtotime('19 Nov 1978 05:00:00 GMT'), $this->getExpires($article));
    $assert_session->pageTextContains('4 hours ago');
    $assert_session->responseHeaderContains('Cache-Control', 'no-cache');
    self::assertNull($this->getCacheControlMaxAge());
  }

}
