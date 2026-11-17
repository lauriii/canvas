<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Functional;

use Drupal\canvas\Access\CanvasUiAccessCheck;
use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\AutoSave\Workspace\AutoSaveWorkspace;
use Drupal\canvas\Controller\ApiAutoSaveController;
use Drupal\Core\Cache\Cache;
use Drupal\Core\Session\AccountInterface;
use Drupal\Core\Url;
use Drupal\dynamic_page_cache\EventSubscriber\DynamicPageCacheSubscriber;
use Drupal\node\Entity\Node;
use Drupal\node\NodeInterface;
use Drupal\Tests\ApiRequestTrait;
use Drupal\Tests\canvas\TestSite\CanvasTestSetup;
use Drupal\Tests\canvas\Traits\CanvasFieldTrait;
use GuzzleHttp\RequestOptions;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use Symfony\Component\HttpFoundation\Response;

/**
 * Tests cacheability of ApiAutoSaveController.
 *
 * We cannot test this in a kernel test because the cache request policy
 * prevents caching as the request is seen as coming from the command line.
 *
 * @see \Drupal\Core\PageCache\RequestPolicy\CommandLineOrUnsafeMethod
 */
#[RunTestsInSeparateProcesses]
#[CoversClass(ApiAutoSaveController::class)]
#[Group('canvas')]
final class ApiAutoSaveControllerCacheabilityTest extends FunctionalTestBase {

  use ApiRequestTrait;
  use CanvasFieldTrait;

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'dynamic_page_cache',
    'node',
  ];

  /**
   * {@inheritdoc}
   */
  protected $defaultTheme = 'stark';

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    // @todo Refactor this away in https://www.drupal.org/project/canvas/issues/3531679
    (new CanvasTestSetup())->setup();
    $this->setUpImages();
  }

  /**
   * Publishing does not need view access to Main.
   *
   * The publisher may not use the Canvas UI, so the publish request is in
   * Live and the publisher has to switch into Main. Core refuses a checked
   * switch into a workspace the user may not view, but only in a web request:
   * `WorkspaceManager::doSwitchWorkspace()` skips the check under CLI, so
   * kernel tests can't cover this.
   *
   * Publishing a pending change needs update access to its entity, and update
   * access to a bundle with a Canvas field grants Canvas UI access. So the
   * pending change is to a node of a bundle without a Canvas field.
   *
   * @see \Drupal\canvas\Workspace\CanvasWorkspacePublisher::publish()
   * @see \Drupal\canvas\Workspace\CanvasMainWorkspaceProvider::checkAccess()
   * @see \Drupal\canvas\Access\CanvasUiAccessCheck::access()
   * @see \Drupal\canvas\EventSubscriber\AutoSave\AutoSaveWorkspacePublishSubscriber
   */
  public function testPublishWithoutViewAccessToMain(): void {
    $this->drupalCreateContentType(['type' => 'no_canvas_field']);
    $node = $this->drupalCreateNode(['type' => 'no_canvas_field', 'title' => 'Live title']);
    $node_id = $node->id();
    self::assertNotNull($node_id);
    $publisher = $this->createUser([
      'access content',
      'edit any no_canvas_field content',
      AutoSaveManager::PUBLISH_PERMISSION,
    ]);
    self::assertInstanceOf(AccountInterface::class, $publisher);
    self::assertFalse(\Drupal::service(CanvasUiAccessCheck::class)->access($publisher)->isAllowed());
    $this->drupalLogin($publisher);

    /** @var \Drupal\canvas\AutoSave\AutoSaveManager $autoSave */
    $autoSave = \Drupal::service(AutoSaveManager::class);
    $node->setTitle('Published from outside Main');
    $autoSave->saveEntity($node);
    // The publisher may not request the pending list, so the reviewed list
    // comes from the auto-save manager.
    $pending_changes = \array_map(
      static fn (array $entry): string => $entry['data_hash'],
      $autoSave->getAllAutoSaveList(with_entities: FALSE, with_conflicts: FALSE),
    );
    self::assertSame([AutoSaveWorkspace::ID . ':node:' . $node_id . ':en'], \array_keys($pending_changes));

    $response = $this->makeApiRequest('POST', Url::fromRoute('canvas.api.auto-save.post'), [
      RequestOptions::JSON => [
        'workspace' => AutoSaveWorkspace::ID,
        'pendingChanges' => $pending_changes,
      ],
      RequestOptions::HEADERS => ['X-CSRF-Token' => $this->drupalGet('session/token')],
    ]);
    self::assertSame(Response::HTTP_OK, $response->getStatusCode(), (string) $response->getBody());
    $live = \Drupal::entityTypeManager()->getStorage('node')->loadUnchanged($node_id);
    \assert($live instanceof NodeInterface);
    self::assertSame('Published from outside Main', $live->getTitle());
  }

  public function testCaching(): void {
    $account1 = $this->createUser([
      'edit any article content',
    ]);
    self::assertInstanceOf(AccountInterface::class, $account1);
    $this->drupalLogin($account1);
    /** @var \Drupal\canvas\AutoSave\AutoSaveManager $autoSave */
    $autoSave = \Drupal::service(AutoSaveManager::class);
    $node1 = Node::load(1);
    \assert($node1 instanceof NodeInterface);
    $node1->setTitle($this->randomMachineName());
    $autoSave->saveEntity($node1);
    $url = Url::fromRoute('canvas.api.auto-save.get');
    // This user's Canvas UI access comes from content entity access, so in
    // Main the response varies by user and Dynamic Page Cache does not store
    // it.
    // @see self::UNCACHEABLE_IN_MAIN
    $this->drupalGet($url);
    $this->assertSession()->responseHeaderEquals(DynamicPageCacheSubscriber::HEADER, self::UNCACHEABLE_IN_MAIN);
    $response_body = \json_decode((string) $this->getSession()->getPage()->getContent(), TRUE);
    $this->assertArrayHasKey('data', $response_body);
    $content = $response_body['data'];
    self::assertEquals([
      AutoSaveWorkspace::ID . ':node:1:en',
    ], \array_keys($content));

    // The second request does not come from Dynamic Page Cache.
    $this->drupalGet($url);
    $this->assertSession()->responseHeaderEquals(DynamicPageCacheSubscriber::HEADER, self::UNCACHEABLE_IN_MAIN);

    // Don't adopt the draft's values: a staged draft identical to Live is not
    // a pending change and would drop out of the list.
    // @see \Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave::appendWorkspaceTrackedContentEntities()
    $node1_unchanged = \Drupal::entityTypeManager()->getStorage('node')->loadUnchanged(1);
    \assert($node1_unchanged instanceof NodeInterface);
    $node1_unchanged->save();

    // Saving the node changes nothing: the response is still not stored.
    $this->drupalGet($url);
    $this->assertSession()->responseHeaderEquals(DynamicPageCacheSubscriber::HEADER, self::UNCACHEABLE_IN_MAIN);

    // Make another post to preview controller, this should invalidate the
    // cache.
    $node2 = Node::load(2);
    \assert($node2 instanceof NodeInterface);
    $token = $this->drupalGet('session/token');

    $response = $this->makeApiRequest(
      'POST',
      Url::fromRoute('canvas.api.layout.post', [
        'entity_type' => 'node',
        'entity' => $node2->id(),
      ]),
      [
        RequestOptions::JSON => $this->getValidClientJson($node2, FALSE),
        RequestOptions::HEADERS => ['X-CSRF-Token' => $token],
      ]
    );
    self::assertEquals(Response::HTTP_OK, $response->getStatusCode(), (string) $response->getBody());

    // The response is still not stored, and it lists the new draft.
    $this->drupalGet($url);
    $this->assertSession()->responseHeaderEquals(DynamicPageCacheSubscriber::HEADER, self::UNCACHEABLE_IN_MAIN);
    $response_body = \json_decode((string) $this->getSession()->getPage()->getContent(), TRUE);
    $this->assertArrayHasKey('data', $response_body);
    $content = $response_body['data'];
    self::assertEquals([
      AutoSaveWorkspace::ID . ':node:1:en',
      AutoSaveWorkspace::ID . ':node:2:en',
    ], \array_keys($content));

    // The repeated request does not come from Dynamic Page Cache.
    $this->drupalGet($url);
    $this->assertSession()->responseHeaderEquals(DynamicPageCacheSubscriber::HEADER, self::UNCACHEABLE_IN_MAIN);

    // Invalidating the node's cache tags changes nothing.
    Cache::invalidateTags($node2->getCacheTags());
    $this->drupalGet($url);
    $this->assertSession()->responseHeaderEquals(DynamicPageCacheSubscriber::HEADER, self::UNCACHEABLE_IN_MAIN);
  }

}
