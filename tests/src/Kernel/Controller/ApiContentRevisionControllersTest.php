<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\Controller;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\Controller\ApiContentRevisionControllers;
use Drupal\canvas\Controller\ApiLayoutController;
use Drupal\canvas\Entity\Page;
use Drupal\Core\Session\AccountProxyInterface;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\Tests\canvas\Kernel\Traits\PageHistoryTestTrait;
use Drupal\Tests\canvas\Traits\AutoSaveRequestTestTrait;
use Drupal\Tests\canvas\Traits\OpenApiSpecTrait;
use Drupal\Tests\user\Traits\UserCreationTrait;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\CoversMethod;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Validator\ConstraintViolation;
use Symfony\Component\Validator\ConstraintViolationList;

/**
 * Tests a page's history: listing, previewing and restoring revisions.
 *
 * @see \Drupal\Tests\canvas\Kernel\Controller\ApiContentRevisionControllersTranslationTest
 */
#[RunTestsInSeparateProcesses]
#[Group('canvas')]
#[CoversClass(ApiContentRevisionControllers::class)]
#[CoversMethod(ApiLayoutController::class, 'getRevision')]
#[CoversMethod(AutoSaveManager::class, 'getAutoSaveEntryMetadata')]
final class ApiContentRevisionControllersTest extends CanvasKernelTestBase {

  use AutoSaveRequestTestTrait;
  use OpenApiSpecTrait;
  use PageHistoryTestTrait;
  use UserCreationTrait;

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'canvas_test_page',
    'field',
  ];

  /**
   * A page with two revisions: "About", then "About us" (live).
   */
  private Page $page;

  /**
   * The page's first revision.
   */
  private int $firstRevision;

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    $this->installEntitySchema('user');
    $this->installEntitySchema('canvas_page');
    $this->installEntitySchema('path_alias');
    $this->installConfig(['system', 'field', 'filter', 'path_alias']);
    $this->config('system.theme')->set('default', 'stark')->save();
    $this->setUpCurrentUser([], ['access content', Page::EDIT_PERMISSION, AutoSaveManager::PUBLISH_PERMISSION]);

    $this->page = Page::create(['title' => 'About', 'status' => TRUE, 'components' => []]);
    $this->page->save();
    $this->firstRevision = (int) $this->page->getRevisionId();
    $this->page->set('title', 'About us');
    $this->page->setNewRevision();
    $this->page->save();
  }

  /**
   * The history lists revisions newest first, marking the live one.
   */
  public function testList(): void {
    $data = $this->getJson('/canvas/api/v0/content/canvas_page/1/revisions');
    $this->assertDataCompliesWithApiSpecification($data, 'PageRevisionList');
    self::assertTrue($data['canRestore']);
    self::assertSame(['About us', 'About'], \array_column($data['revisions'], 'title'));
    self::assertSame([TRUE, FALSE], \array_column($data['revisions'], 'live'));
    self::assertSame((int) $this->storedPage()->getRevisionId(), $data['liveRevisionId']);
    self::assertFalse($data['hasMore']);
    self::assertNull($data['draft']);

    // Unpublished changes are on top of the live version.
    $this->autoSaveManager()->saveEntity($this->storedPage()->set('title', 'About our team'));
    $data = $this->getJson('/canvas/api/v0/content/canvas_page/1/revisions');
    $this->assertDataCompliesWithApiSpecification($data, 'PageRevisionList');
    self::assertSame($this->container->get(AccountProxyInterface::class)->getDisplayName(), $data['draft']['author']);
    self::assertIsInt($data['draft']['updated']);

    // An unpublished page's newest revision is still the current one.
    $page = $this->storedPage();
    $page->setUnpublished();
    $page->setNewRevision();
    $page->save();
    $data = $this->getJson('/canvas/api/v0/content/canvas_page/1/revisions');
    self::assertSame([TRUE, FALSE, FALSE], \array_column($data['revisions'], 'live'));
    self::assertSame([FALSE, TRUE, TRUE], \array_column($data['revisions'], 'published'));

    // Revisions are for people who may edit the page.
    $this->setUpCurrentUser([], ['access content']);
    self::assertSame(Response::HTTP_FORBIDDEN, $this->statusOf('/canvas/api/v0/content/canvas_page/1/revisions'));
  }

  /**
   * Each revision says what it did.
   *
   * It went live, took the page offline, changed it while offline, or created
   * it.
   */
  public function testEvents(): void {
    $page = $this->storedPage();
    $page->setUnpublished()->setNewRevision();
    $page->save();
    $page->set('title', 'About our team')->setNewRevision();
    $page->save();
    $page->setPublished()->setNewRevision();
    $page->save();
    $data = $this->getJson('/canvas/api/v0/content/canvas_page/1/revisions');
    $this->assertDataCompliesWithApiSpecification($data, 'PageRevisionList');
    self::assertSame(['published', 'saved', 'unpublished', 'published', 'published'], \array_column($data['revisions'], 'event'));

    // A page made unpublished starts with its creation.
    $new = Page::create(['title' => 'Untitled page', 'status' => FALSE, 'components' => []]);
    $new->save();
    $data = $this->getJson("/canvas/api/v0/content/canvas_page/{$new->id()}/revisions");
    self::assertSame(['created'], \array_column($data['revisions'], 'event'));
  }

  /**
   * The history is paged, newest first.
   */
  public function testPaging(): void {
    // 30 revisions in all.
    for ($i = 3; $i <= 30; $i++) {
      $page = $this->storedPage();
      $page->set('title', "About $i");
      // Two unpublished revisions across the page boundary.
      $page->setPublished();
      if ($i === 5 || $i === 6) {
        $page->setUnpublished();
      }
      $page->setNewRevision();
      $page->save();
    }
    $first = $this->getJson('/canvas/api/v0/content/canvas_page/1/revisions');
    self::assertCount(25, $first['revisions']);
    self::assertTrue($first['hasMore']);
    self::assertSame('About 30', $first['revisions'][0]['title']);
    self::assertSame('About 6', $first['revisions'][24]['title']);
    $ids = \array_column($first['revisions'], 'id');
    $sorted = $ids;
    \rsort($sorted);
    self::assertSame($sorted, $ids, 'Newest first.');
    self::assertSame([TRUE, ...\array_fill(0, 24, FALSE)], \array_column($first['revisions'], 'live'));
    // The last listed revision's event depends on one the page does not list.
    self::assertSame('saved', $first['revisions'][24]['event']);

    $before = \end($ids);
    $rest = $this->getJson("/canvas/api/v0/content/canvas_page/1/revisions?before=$before");
    $this->assertDataCompliesWithApiSpecification($rest, 'PageRevisionList');
    self::assertSame(['About 5', 'About 4', 'About 3', 'About us', 'About'], \array_column($rest['revisions'], 'title'));
    self::assertFalse($rest['hasMore']);
    self::assertSame(['unpublished', 'published', 'published', 'published', 'published'], \array_column($rest['revisions'], 'event'));
    self::assertNotContains(TRUE, \array_column($rest['revisions'], 'live'), 'Only the live revision is marked live, on whichever page lists it.');
    self::assertSame($first['liveRevisionId'], $rest['liveRevisionId']);

    // The OpenAPI request validation that runs in tests would reject this
    // before the controller does.
    $request = Request::create('/canvas/api/v0/content/canvas_page/1/revisions?before=latest');
    $request->headers->set('X-NO-OPENAPI-VALIDATION', '1');
    self::assertSame(Response::HTTP_BAD_REQUEST, $this->statusOf($request));
  }

  /**
   * A revision can be previewed, without becoming a draft.
   */
  public function testPreview(): void {
    $data = $this->getJson("/canvas/api/v0/layout/canvas_page/1/revisions/{$this->firstRevision}");
    $this->assertDataCompliesWithApiSpecification($data, 'PageRevisionPreview');
    self::assertSame($this->firstRevision, $data['revision']);
    self::assertSame('About', $data['title']);
    self::assertTrue($data['published']);
    self::assertFalse($data['live']);
    self::assertNull($data['message']);
    // The revision was saved without a revision author.
    self::assertNull($data['author']);
    self::assertSame((int) $this->page->getRevisionCreationTime(), $data['created']);
    self::assertStringContainsString('canvas-region-start-content', $data['html']);
    self::assertTrue($this->autoSaveManager()->getAutoSaveEntity($this->page)->isEmpty(), 'Previewing creates no draft.');

    $page = $this->storedPage();
    $page->setRevisionLogMessage('Renamed');
    $page->setRevisionUserId((int) $this->container->get(AccountProxyInterface::class)->id());
    $page->setNewRevision();
    $page->save();
    $data = $this->getJson("/canvas/api/v0/layout/canvas_page/1/revisions/{$page->getRevisionId()}");
    $this->assertDataCompliesWithApiSpecification($data, 'PageRevisionPreview');
    self::assertTrue($data['live']);
    self::assertSame('Renamed', $data['message']);
    self::assertSame($this->container->get(AccountProxyInterface::class)->getDisplayName(), $data['author']);

    // Only revisions of this page.
    $other = Page::create(['title' => 'Other', 'status' => TRUE, 'components' => []]);
    $other->save();
    self::assertSame(Response::HTTP_NOT_FOUND, $this->statusOf("/canvas/api/v0/layout/canvas_page/1/revisions/{$other->getRevisionId()}"));
  }

  /**
   * Restoring makes a revision the draft, and publishes nothing.
   */
  public function testRestore(): void {
    $data = $this->restore(1, $this->firstRevision);
    $this->assertDataCompliesWithApiSpecification($data, 'PageRevisionRestoreResult');
    self::assertTrue($data['hasDraft']);
    $draft = $this->autoSaveManager()->getAutoSaveEntity($this->page, bypass_cache: TRUE)->entity;
    self::assertSame('About', $draft?->label());
    self::assertSame('About us', $this->storedPage()->label(), 'Nothing is published.');
    // The client stores the new auto-saves, so its next write does not
    // conflict.
    self::assertSame($this->expectedAutoSaves(1), $data['autoSaves']);
    self::assertNotNull($data['autoSaves']['canvas_page:1:en']['hash']);

    // Only revisions of this page.
    $other = Page::create(['title' => 'Other', 'status' => TRUE, 'components' => []]);
    $other->save();
    self::assertSame(Response::HTTP_NOT_FOUND, $this->statusOf($this->restoreRequest(1, (int) $other->getRevisionId())));

    // The request must carry the client's auto-saves.
    $request = Request::create("/canvas/api/v0/content/canvas_page/1/revisions/{$this->firstRevision}/restore", 'POST', content: '{"clientInstanceId": "test-client"}');
    $request->headers->set('Content-Type', 'application/json');
    // The OpenAPI request validation that runs in tests would reject this
    // before the controller does.
    $request->headers->set('X-NO-OPENAPI-VALIDATION', '1');
    self::assertSame(Response::HTTP_BAD_REQUEST, $this->statusOf($request));

    // Restoring is for people who may edit the page.
    $this->setUpCurrentUser([], ['access content']);
    self::assertSame(Response::HTTP_FORBIDDEN, $this->statusOf($this->restoreRequest(1, $this->firstRevision)));
  }

  /**
   * The live revision can only be restored to discard a draft.
   */
  public function testRestoreLiveRevision(): void {
    $live = (int) $this->storedPage()->getRevisionId();
    self::assertSame(Response::HTTP_UNPROCESSABLE_ENTITY, $this->statusOf($this->restoreRequest(1, $live)));

    $this->autoSaveManager()->saveEntity($this->storedPage()->set('title', 'About our team'));
    $data = $this->restore(1, $live);
    self::assertFalse($data['hasDraft']);
    self::assertTrue($this->autoSaveManager()->getAutoSaveEntity($this->page, bypass_cache: TRUE)->isEmpty());
    self::assertSame($this->expectedAutoSaves(1), $data['autoSaves']);
  }

  /**
   * Restoring replaces a draft, and what is kept beside it.
   */
  public function testRestoreOverDraft(): void {
    $draft = $this->storedPage()->set('title', 'About our team');
    $this->autoSaveManager()->saveEntity($draft, 'other-client');
    $this->autoSaveManager()->saveEntityFormViolations($draft, new ConstraintViolationList([
      new ConstraintViolation('Invalid', NULL, [], NULL, 'title', NULL),
    ]));
    self::assertCount(1, $this->autoSaveManager()->getEntityFormViolations($draft));

    $data = $this->restore(1, $this->firstRevision);
    self::assertTrue($data['hasDraft']);
    self::assertSame('About', $this->autoSaveManager()->getAutoSaveEntity($this->page, bypass_cache: TRUE)->entity?->label());
    self::assertCount(0, $this->autoSaveManager()->getEntityFormViolations($this->storedPage()), "The replaced draft's form violations are gone.");
  }

  /**
   * A client without the latest changes gets a conflict.
   */
  public function testRestoreConflict(): void {
    $this->autoSaveManager()->saveEntity($this->storedPage()->set('title', 'About our team'), 'other-client');
    // What the client got before the other client's change.
    $stale = $this->expectedAutoSaves(1);
    $stale['canvas_page:1:en']['hash'] = NULL;
    $this->assertRequestAutoSaveConflict($this->restoreRequest(1, $this->firstRevision, $stale));
    self::assertSame('About our team', $this->autoSaveManager()->getAutoSaveEntity($this->page, bypass_cache: TRUE)->entity?->label(), 'The draft is kept.');

    // A page published since the client loaded it is a conflict too.
    $this->autoSaveManager()->delete($this->page);
    $stale = $this->expectedAutoSaves(1);
    $page = $this->storedPage();
    $page->set('title', 'About them');
    $page->setNewRevision();
    $page->save();
    $this->assertRequestAutoSaveConflict($this->restoreRequest(1, $this->firstRevision, $stale));
  }

  /**
   * The auto-saves the layout GET responds with are what restoring expects.
   */
  public function testRestoreWithLayoutAutoSaves(): void {
    $this->autoSaveManager()->saveEntity($this->storedPage()->set('title', 'About our team'), 'other-client');
    $layout = $this->getJson('/canvas/api/v0/layout/canvas_page/1');
    $data = $this->restore(1, $this->firstRevision, $layout['autoSaves']);
    self::assertTrue($data['hasDraft']);
    self::assertSame(\array_keys($layout['autoSaves']), \array_keys($data['autoSaves']));
    self::assertSame($this->getJson('/canvas/api/v0/layout/canvas_page/1')['autoSaves'], $data['autoSaves']);
  }

  /**
   * Publishing dates the new revision, and does not repeat an old log message.
   */
  public function testPublishStartsAFreshRevision(): void {
    $page = $this->storedPage();
    $page->setRevisionLogMessage('Imported');
    $page->setRevisionCreationTime(1000);
    $page->setNewRevision();
    $page->save();

    $this->restore(1, $this->firstRevision);
    self::assertSame(Response::HTTP_OK, $this->makePublishAllRequest()->getStatusCode());
    $published = $this->storedPage();
    self::assertSame('About', $published->label());
    self::assertEmpty($published->getRevisionLogMessage());
    self::assertNotSame(1000, (int) $published->getRevisionCreationTime());
  }

}
