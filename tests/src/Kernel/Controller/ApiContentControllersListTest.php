<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\Controller;

// cspell:ignore Gábor Hojtsy uniquesearchterm gàbor autosave searchterm

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\AutoSave\Workspace\AutoSaveWorkspace;
use Drupal\canvas\CanvasUriDefinitions;
use Drupal\canvas\Controller\ApiContentControllers;
use Drupal\canvas\Entity\Page;
use Drupal\Core\Access\AccessManagerInterface;
use Drupal\Core\Entity\ContentEntityInterface;
use Drupal\Core\Entity\EntityPublishedInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Url;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\Tests\user\Traits\UserCreationTrait;
use Drupal\workspaces\Event\WorkspaceSwitchEvent;
use Drupal\workspaces\WorkspaceManagerInterface;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use Symfony\Component\EventDispatcher\EventDispatcherInterface;
use Symfony\Component\HttpFoundation\Request;

/**
 * Tests the ApiContentControllers::list() method.
 */
#[RunTestsInSeparateProcesses]
#[CoversClass(ApiContentControllers::class)]
#[Group('canvas')]
class ApiContentControllersListTest extends CanvasKernelTestBase {

  use UserCreationTrait;

  /**
   * Base path for the content API endpoint.
   *
   * @todo Strip `canvas_page` in https://www.drupal.org/i/3498525, and add test coverage for other content entity types.
   */
  private const string API_BASE_PATH = '/api/canvas/content/canvas_page';

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'canvas_test_page',
    'field',
  ];

  /**
   * The API Content controller service.
   *
   * @var \Drupal\canvas\Controller\ApiContentControllers
   */
  protected ApiContentControllers $apiContentController;

  /**
   * The AutoSaveManager service.
   *
   * @var \Drupal\canvas\AutoSave\AutoSaveManager
   */
  protected AutoSaveManager $autoSaveManager;

  /**
   * Test pages.
   *
   * @var \Drupal\canvas\Entity\Page[]
   */
  protected $pages = [];

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();

    $this->installEntitySchema('user');
    $this->installEntitySchema('canvas_page');
    $this->installEntitySchema('path_alias');
    $this->installEntitySchema('media');
    $this->installConfig(['system', 'field', 'filter', 'path_alias']);

    // Create a user with appropriate permissions.
    $this->setUpCurrentUser([], ['access content', Page::CREATE_PERMISSION, Page::EDIT_PERMISSION, Page::DELETE_PERMISSION]);

    $this->apiContentController = $this->container->get(ApiContentControllers::class);
    $this->autoSaveManager = $this->container->get(AutoSaveManager::class);

    $this->createTestPages();
  }

  /**
   * Creates test pages for the tests.
   */
  protected function createTestPages(): void {
    $page1 = Page::create([
      'title' => "Published Canvas Page",
      'status' => TRUE,
      'path' => ['alias' => "/page-1"],
    ]);
    $page1->save();
    $this->pages['published'] = $page1;

    $page2 = Page::create([
      'title' => "Unpublished Canvas Page",
      'status' => FALSE,
    ]);
    $page2->save();
    $this->pages['unpublished'] = $page2;

    // Create page with unique searchable title.
    $page3 = Page::create([
      'title' => "UniqueSearchTerm Canvas Page",
      'status' => TRUE,
      'path' => ['alias' => "/page-3"],
    ]);
    $page3->save();
    $this->pages['searchable'] = $page3;

    // Create a page with diacritical marks (accents) in title.
    $page4 = Page::create([
      'title' => "Gábor Hojtsy Page",
      'status' => TRUE,
      'path' => ['alias' => "/page-4"],
    ]);
    $page4->save();
    $this->pages['accented'] = $page4;
  }

  /**
   * Creates auto-save data for an entity.
   *
   * @param \Drupal\Core\Entity\ContentEntityInterface $entity
   *   The entity to create auto-save data for.
   * @param string $label
   *   The label to use in auto-save data.
   * @param string|null $path
   *   The path alias to use in auto-save data.
   */
  protected function createAutoSaveData(ContentEntityInterface $entity, string $label, ?string $path = NULL): void {
    $autoSaveEntity = $entity::create($entity->toArray());
    $autoSaveEntity->set('title', $label);
    if ($path !== NULL) {
      $autoSaveEntity->set('path', ['alias' => $path]);
    }
    $this->autoSaveManager->saveEntity($autoSaveEntity);
  }

  /**
   * Helper method to execute list request and return parsed response data.
   *
   * @param array $query
   *   Optional query parameters.
   *
   * @return array
   *   Parsed JSON response data.
   */
  protected function executeListRequest(array $query = []): array {
    $request = Request::create(self::API_BASE_PATH, 'GET', $query);
    $response = $this->apiContentController->list(Page::ENTITY_TYPE_ID, $request);

    $content = $response->getContent();
    self::assertNotEmpty($content);

    $decoded = json_decode($content, TRUE);
    return array_column($decoded['data'], NULL, 'id');
  }

  /**
   * Helper method to validate page data in response.
   *
   * @param array $response_data
   *   The response data to validate.
   * @param array $expected_search_result_data
   *   Expected search result data to validate against.
   * @param array $expected_auto_save_data
   *   Optional auto-save data to validate.
   */
  protected static function assertValidResultData(array $response_data, array $expected_search_result_data, array $expected_auto_save_data = []): void {
    // Assert that all expected fields are present and correct
    foreach ($expected_search_result_data as $key => $expected_value) {
      self::assertArrayHasKey($key, $response_data, "Response should contain key: {$key}");
      self::assertSame($expected_value, $response_data[$key], "Value for {$key} should match expected value");
    }

    if (!empty($expected_auto_save_data['label'])) {
      self::assertSame($expected_auto_save_data['label'], $response_data['autoSaveLabel']);
    }

    if (isset($expected_auto_save_data['path'])) {
      self::assertSame($expected_auto_save_data['path'], $response_data['autoSavePath']);
    }
  }

  /**
   * Tests basic list functionality with no search parameter.
   *
   * @legacy-covers ::list
   */
  public function testBasicList(): void {
    $response = $this->apiContentController->list('canvas_page', Request::create(self::API_BASE_PATH, 'GET'));

    $content = $response->getContent();
    self::assertNotEmpty($content, 'Response content should not be empty');

    $decoded = json_decode($content, TRUE);
    self::assertIsArray($decoded, 'Response data should be an array');
    self::assertArrayHasKey('data', $decoded, 'Response should have a data key');

    $data = array_column($decoded['data'], NULL, 'id');
    self::assertCount(count($this->pages), $data, 'Response should contain all test pages');

    foreach ($this->pages as $page) {
      $page_id = (int) $page->id();
      self::assertArrayHasKey($page_id, $data, "Page {$page_id} should be in the results");
      $this->assertValidResultData($data[$page_id], $this->getEntityData($page));
    }

    $cache_metadata = $response->getCacheableMetadata();

    // Expected cache tags should include entity list tag, auto-save tag,
    // and individual entity tags
    $expected_cache_tags = [
      'canvas_page_list',
      // Access check on home-page adds this.
      'config:system.site',
      'test_create_access_cache_tag',
      AutoSaveManager::CACHE_TAG,
    ];
    $actual_cache_tags = $cache_metadata->getCacheTags();

    $expected_cache_contexts = [
      'url.query_args:search',
      'url.query_args:page',
      'user.permissions',
    ];
    $actual_cache_contexts = $cache_metadata->getCacheContexts();
    self::assertEquals($expected_cache_tags, $actual_cache_tags, 'All expected cache tags should be present');
    self::assertEquals($expected_cache_contexts, $actual_cache_contexts, 'All expected cache contexts should be present');
  }

  /**
   * Tests list method with search parameter.
   *
   * @legacy-covers ::list
   */
  public function testListWithSearch(): void {
    $data = $this->executeListRequest(['search' => 'UniqueSearchTerm']);
    self::assertCount(1, $data, 'Search should return exactly one result');
    $page_id = (int) $this->pages['searchable']->id();
    self::assertArrayHasKey($page_id, $data, "Searchable page should be in the results");
    $this->assertValidResultData($data[$page_id], $this->getEntityData($this->pages['searchable']));

    $data = $this->executeListRequest(['search' => 'Canvas Page']);
    self::assertGreaterThan(1, count($data), 'Search should return multiple results');

    $data = $this->executeListRequest(['search' => 'NoMatchingTerm']);
    self::assertEmpty($data, 'Search with no matches should return empty array');

    $data = $this->executeListRequest(['search' => 'uniquesearchterm']);
    self::assertCount(1, $data, 'Search should be case-insensitive');

    $database_type = $this->container->get('database')->driver();
    if ($database_type !== 'pgsql' && $database_type !== 'sqlite') {
      // LIKE queries that perform transliteration are MYSQL/MariaDB specific.
      $data = $this->executeListRequest(['search' => 'Gábor']);
      self::assertCount(1, $data, 'Search with accented character should match page');
      $page_id = (int) $this->pages['accented']->id();
      self::assertArrayHasKey($page_id, $data, "Accented page should be in the results");
      $this->assertValidResultData($data[$page_id], $this->getEntityData($this->pages['accented']));

      $data = $this->executeListRequest(['search' => 'gabor']);
      self::assertCount(1, $data, 'Search without accent should match page with accented character');
      $page_id = (int) $this->pages['accented']->id();
      self::assertArrayHasKey($page_id, $data, "Accented page should be in the results");
      $this->assertValidResultData($data[$page_id], $this->getEntityData($this->pages['accented']));
    }
    $data = $this->executeListRequest(['search' => 'puBliSHed']);
    self::assertCount(2, $data, 'Search with mixed case should match published and unpublished page');
  }

  /**
   * Tests search when no searchable content entities (currently only pages) exist yet.
   *
   * @legacy-covers ::list
   */
  public function testEmptyEntityList(): void {
    foreach ($this->pages as $page) {
      $page->delete();
    }
    $this->pages = [];

    $data = $this->executeListRequest();
    self::assertSame([], $data, 'Search should return empty array when no entities exist');

    // Now create a temporary page with auto-save data and then delete it
    // to test interaction with orphaned auto-save data
    $temp_page = Page::create([
      'title' => "Temporary Page for AutoSave",
      'status' => TRUE,
    ]);
    $temp_page->save();

    $this->createAutoSaveData($temp_page, "AutoSave Only Content", "/autosave-only");

    // Verify auto-save data was created by checking that it would be found if entity existed
    $temp_page_id = (int) $temp_page->id();
    $data = $this->executeListRequest(['search' => 'AutoSave Only Content']);
    self::assertCount(1, $data, 'Auto-save data should be found when entity exists');
    self::assertArrayHasKey($temp_page_id, $data, 'Page with auto-save data should be in results');

    // Now delete the page, leaving orphaned auto-save data
    $temp_page->delete();

    // Test search with no entities but orphaned auto-save data should return empty
    $data = $this->executeListRequest(['search' => 'AutoSave Only Content']);
    self::assertSame([], $data, 'Search should return empty results when auto-save data exists but no entities exist');

    // Test search with general term should also return empty
    $data = $this->executeListRequest(['search' => 'Temporary']);
    self::assertSame([], $data, 'Search should return empty results when searching for deleted entity content');
  }

  /**
   * Tests that search results are sorted by most recently updated first.
   *
   * @legacy-covers ::list
   * @legacy-covers ::filterAndMergeIds
   */
  public function testSearchSortOrder(): void {
    // Create test pages with the same search term but different titles
    $pages_data = [
      'page1' => "Canvas Search Term One",
      'page2' => "Canvas Search Term Two",
      'page3' => "Canvas Search Term Three",
    ];

    $page_ids = [];

    foreach ($pages_data as $key => $title) {
      $page = Page::create([
        'title' => $title,
        'status' => TRUE,
      ]);
      $page->save();
      $this->pages[$key] = $page;
      $page_ids[$key] = (int) $page->id();
    }

    // Update the pages in reverse order to change their revision timestamps
    // This ensures page1 is most recently updated, followed by page2, then page3
    $update_order = array_reverse(\array_keys($pages_data));
    foreach ($update_order as $key) {
      $this->pages[$key]->set('title', "{$pages_data[$key]} Updated");
      $this->pages[$key]->save();
    }

    $data = $this->executeListRequest(['search' => 'Canvas Search Term']);
    self::assertCount(3, $data, 'Search should return all three matching pages');

    // Get the IDs in order they appear in the results
    $result_ids = \array_map(function ($item) {
      return $item['id'];
    }, $data);

    $result_ids = \array_keys($result_ids);

    // Verify the order is by most recently updated (page1, page2, page3)
    self::assertSame($page_ids['page1'], $result_ids[2]);
    self::assertSame($page_ids['page2'], $result_ids[1]);
    self::assertSame($page_ids['page3'], $result_ids[0]);
  }

  /**
   * Tests auto-save entries in search results.
   *
   * @legacy-covers ::list
   * @legacy-covers ::filterAndMergeIds
   */
  public function testSearchWithAutoSave(): void {
    $page = Page::create([
      'title' => "Original Title Page",
      'status' => TRUE,
      'path' => ['alias' => "/original-page"],
    ]);
    $page->save();

    $this->createAutoSaveData($page, "AutoSave SearchTerm Title", "/autosave-path");
    $data = $this->executeListRequest(['search' => 'AutoSave SearchTerm']);
    self::assertCount(1, $data, 'Search should find the page with matching auto-save data');

    // Verify that both original and auto-save data are correctly included
    $page_id = (int) $page->id();
    self::assertArrayHasKey($page_id, $data);
    self::assertSame($page_id, $data[$page_id]['id']);
    self::assertSame($page->label(), $data[$page_id]['title']);
    self::assertSame("AutoSave SearchTerm Title", $data[$page_id]['autoSaveLabel']);
    self::assertSame("/autosave-path", $data[$page_id]['autoSavePath']);

    $data = $this->executeListRequest(['search' => 'autosave searchterm']);
    self::assertCount(1, $data, 'Search should be case-insensitive for auto-save data');

    $data = $this->executeListRequest(['search' => 'Original Title']);
    self::assertCount(1, $data, 'Search should find original title when auto-save exists');
  }

  /**
   * Extracts essential data from a Page entity for test assertions.
   *
   * @param \Drupal\Core\Entity\EntityPublishedInterface $entity
   *   The entity to extract data from.
   *
   * @return array
   *   An array containing the entity's ID, title, status, and path.
   */
  private static function getEntityData(EntityPublishedInterface $entity) {
    return [
      'id' => (int) $entity->id(),
      'title' => $entity->label(),
      'status' => $entity->isPublished(),
      'internalPath' => '/' . $entity->toUrl()->getInternalPath(),
      'path' => $entity->toUrl()->toString(),
    ];
  }

  /**
   * Tests that unpublished pages are correctly identified in list.
   *
   * @legacy-covers ::list
   * @legacy-covers \Drupal\canvas\AutoSave\AutoSaveManager::entityIsConsideredNew
   */
  public function testUnpublishedPageInList(): void {
    // Create a published page, then unpublish it.
    $unpublished_page = Page::create([
      'title' => 'Unpublished Canvas Page',
      'status' => TRUE,
      'path' => ['alias' => '/unpublished-page'],
    ]);
    $unpublished_page->save();

    // Now unpublish it to create an unpublished page.
    $unpublished_page->setNewRevision(TRUE);
    $unpublished_page->setUnpublished();
    $unpublished_page->save();

    $response = $this->apiContentController->list('canvas_page', Request::create(self::API_BASE_PATH, 'GET'));
    $content = $response->getContent();
    self::assertNotEmpty($content);
    $data = array_column(json_decode($content, TRUE)['data'], NULL, 'id');

    $unpublished_page_id = (int) $unpublished_page->id();
    self::assertArrayHasKey($unpublished_page_id, $data, 'Unpublished page should be in the list');

    $expected_data = $this->getEntityData($unpublished_page);
    $expected_data['isNew'] = FALSE;
    $this->assertValidResultData($data[$unpublished_page_id], $expected_data);

    // Verify that hasUnsavedStatusChange is false for a saved unpublished page.
    self::assertFalse($data[$unpublished_page_id]['hasUnsavedStatusChange'], 'Saved unpublished page should not have unsaved status change');

    // Verify cache metadata.
    $cache_metadata = $response->getCacheableMetadata();
    $expected_cache_contexts = [
      'url.query_args:search',
      'url.query_args:page',
      'user.permissions',
    ];
    $actual_cache_contexts = $cache_metadata->getCacheContexts();
    self::assertEquals($expected_cache_contexts, $actual_cache_contexts, 'Cache contexts should match');

    $expected_cache_tags = [
      'canvas_page_list',
      'config:system.site',
      'test_create_access_cache_tag',
      AutoSaveManager::CACHE_TAG,
    ];
    $actual_cache_tags = $cache_metadata->getCacheTags();
    self::assertEquals($expected_cache_tags, $actual_cache_tags, 'Cache tags should match');
  }

  /**
   * Tests that draft pages are correctly identified in list.
   *
   * @legacy-covers ::list
   * @legacy-covers \Drupal\canvas\AutoSave\AutoSaveManager::entityIsConsideredNew
   */
  public function testDraftPageInList(): void {
    // Create an unpublished page with default title (draft).
    $draft_page = Page::create([
      'title' => 'Untitled page',
      'status' => FALSE,
    ]);
    $draft_page->save();

    $response = $this->apiContentController->list('canvas_page', Request::create(self::API_BASE_PATH, 'GET'));
    $content = $response->getContent();
    self::assertNotEmpty($content);
    $data = array_column(json_decode($content, TRUE)['data'], NULL, 'id');

    $draft_page_id = (int) $draft_page->id();
    self::assertArrayHasKey($draft_page_id, $data, 'Draft page should be in the list');

    $expected_data = $this->getEntityData($draft_page);
    $expected_data['isNew'] = TRUE;
    $this->assertValidResultData($data[$draft_page_id], $expected_data);

    // Verify cache metadata.
    $cache_metadata = $response->getCacheableMetadata();
    $expected_cache_contexts = [
      'url.query_args:search',
      'url.query_args:page',
      'user.permissions',
    ];
    $actual_cache_contexts = $cache_metadata->getCacheContexts();
    self::assertEquals($expected_cache_contexts, $actual_cache_contexts, 'Cache contexts should match');

    $expected_cache_tags = [
      'canvas_page_list',
      'config:system.site',
      'test_create_access_cache_tag',
      AutoSaveManager::CACHE_TAG,
    ];
    $actual_cache_tags = $cache_metadata->getCacheTags();
    self::assertEquals($expected_cache_tags, $actual_cache_tags, 'Cache tags should match');
  }

  /**
   * Tests unpublish/publish operations with auto-save.
   *
   * @legacy-covers ::list
   */
  public function testUnpublishPublishWithAutoSave(): void {
    // Use the published page from setup.
    $page = $this->pages['published'];

    // Create auto-save data that unpublishes the page.
    $page->setUnpublished();
    $this->autoSaveManager->saveEntity($page);

    $response = $this->apiContentController->list('canvas_page', Request::create(self::API_BASE_PATH, 'GET'));
    $content = $response->getContent();
    self::assertNotEmpty($content);
    $data = array_column(json_decode($content, TRUE)['data'], NULL, 'id');

    $page_id = (int) $page->id();
    self::assertArrayHasKey($page_id, $data);

    // The list should show the auto-saved status (unpublished).
    self::assertFalse($data[$page_id]['status'], 'Page should show auto-saved unpublished status');
    self::assertFalse($data[$page_id]['isNew'], 'Page should not be marked as new (it was published before)');
    self::assertTrue($data[$page_id]['hasUnsavedStatusChange'], 'Page should have unsaved status change (will be unpublished)');

    // Create auto-save data that publishes an unpublished page.
    $unpublished_page = Page::create([
      'title' => 'Test Unpublished',
      'status' => TRUE,
    ]);
    $unpublished_page->save();
    $unpublished_page->setNewRevision(TRUE);
    $unpublished_page->setUnpublished();
    $unpublished_page->save();

    // Now create auto-save that publishes it.
    $unpublished_page->setPublished();
    $this->autoSaveManager->saveEntity($unpublished_page);

    $response = $this->apiContentController->list('canvas_page', Request::create(self::API_BASE_PATH, 'GET'));
    $content = $response->getContent();
    self::assertNotEmpty($content);
    $data = array_column(json_decode($content, TRUE)['data'], NULL, 'id');

    $unpublished_page_id = (int) $unpublished_page->id();
    self::assertArrayHasKey($unpublished_page_id, $data);

    // The list should show the auto-saved status (published).
    self::assertTrue($data[$unpublished_page_id]['status'], 'Unpublished page should show auto-saved published status');
    self::assertFalse($data[$unpublished_page_id]['isNew'], 'Page should not be marked as new');
    self::assertTrue($data[$unpublished_page_id]['hasUnsavedStatusChange'], 'Page should have unsaved status change (will be published)');

    // Verify cache metadata.
    $cache_metadata = $response->getCacheableMetadata();
    $expected_cache_contexts = [
      'url.query_args:search',
      'url.query_args:page',
      'user.permissions',
    ];
    $actual_cache_contexts = $cache_metadata->getCacheContexts();
    self::assertEquals($expected_cache_contexts, $actual_cache_contexts, 'Cache contexts should match');

    // The staged draft is a revision of the page, so its entity cache tag is
    // bubbled along with the auto-save tag.
    $expected_cache_tags = [
      'canvas_page_list',
      'config:system.site',
      'test_create_access_cache_tag',
      'canvas_page:1',
      AutoSaveManager::CACHE_TAG,
      'canvas_page:5',
    ];
    $actual_cache_tags = $cache_metadata->getCacheTags();
    self::assertEquals($expected_cache_tags, $actual_cache_tags, 'Cache tags should match');
  }

  /**
   * The delete link is offered inside the workspace the editor runs in.
   *
   * Core forbids deleting an entity Live has while a workspace is active, but
   * Canvas deletes outside the workspace. The list decides delete access for
   * all its rows in one switch to Live and one back.
   *
   * @legacy-covers ::getEntityOperations
   *
   * @see \Drupal\canvas\Controller\ApiContentControllers::delete()
   */
  public function testDeleteLinkInsideWorkspace(): void {
    $page_id = (int) $this->pages['published']->id();
    $links = $this->executeListRequest()[$page_id]['links'];
    self::assertArrayHasKey(CanvasUriDefinitions::LINK_REL_DELETE, $links);

    $this->container->get(WorkspaceManagerInterface::class)->executeInWorkspace(AutoSaveWorkspace::ID, function () use ($page_id, $links): void {
      // Access results are cached per request; a request runs in one context.
      $this->container->get(EntityTypeManagerInterface::class)->getAccessControlHandler(Page::ENTITY_TYPE_ID)->resetCache();
      // Core dispatches a WorkspaceSwitchEvent on every switch.
      $switches = [];
      $listener = static function (WorkspaceSwitchEvent $event) use (&$switches): void {
        $switches[] = $event->getWorkspace()?->id();
      };
      $dispatcher = $this->container->get(EventDispatcherInterface::class);
      \assert($dispatcher instanceof EventDispatcherInterface);
      $dispatcher->addListener(WorkspaceSwitchEvent::class, $listener);
      try {
        $list = $this->executeListRequest();
      }
      finally {
        $dispatcher->removeListener(WorkspaceSwitchEvent::class, $listener);
      }
      self::assertGreaterThan(1, \count($list));
      self::assertSame($links, $list[$page_id]['links']);
      // Delete access for all rows takes one switch to Live and one back, so
      // the rest must spread evenly across rows: a per-row delete check would
      // add two more switches per row. Today each row costs four switches —
      // the two Live copy loads of AutoSaveManager::entityIsConsideredNew(),
      // in ::normalize() and in ::getEntityOperations(). Reducing those is an
      // improvement, so assert an upper bound only.
      $extra = \count($switches) - 2;
      self::assertSame(0, $extra % \count($list), 'Switches beyond the first two must spread evenly across rows.');
      self::assertLessThanOrEqual(4, $extra / \count($list), 'Per-row switches regressed: each row should cost at most the two entityIsConsideredNew() Live copy loads.');
      self::assertSame([NULL, AutoSaveWorkspace::ID], \array_values(\array_unique($switches)));
      self::assertTrue($this->container->get(AccessManagerInterface::class)->checkNamedRoute('canvas.api.content.delete', ['canvas_page' => $page_id]));
    });
  }

  /**
   * Tests operations provided by hook_canvas_content_operation().
   *
   * @legacy-covers ::getEntityOperations
   */
  public function testModuleProvidedOperations(): void {
    $page = $this->pages['published'];

    $item = $this->executeListRequest()[(int) $page->id()];
    self::assertArrayNotHasKey('canvas_test_page_view', $item['links']);
    self::assertArrayNotHasKey('linkLabels', $item);

    $this->container->get('state')->set('canvas_test_page.content_operations', TRUE);
    $response = $this->apiContentController->list(Page::ENTITY_TYPE_ID, Request::create(self::API_BASE_PATH));
    $item = \array_column(\json_decode((string) $response->getContent(), TRUE)['data'], NULL, 'id')[(int) $page->id()];

    self::assertEqualsCanonicalizing([
      'url.query_args:search',
      'url.query_args:page',
      'user.permissions',
      'languages:language_interface',
    ], $response->getCacheableMetadata()->getCacheContexts());

    // Only those the current user can access, with their labels in weight
    // order.
    self::assertEquals([
      'canvas_test_page_front' => Url::fromRoute('<front>')->toString(),
      'canvas_test_page_view' => $page->toUrl()->toString(),
    ], \array_filter($item['links'], static fn(string $rel): bool => \str_starts_with($rel, 'canvas_test_page_'), \ARRAY_FILTER_USE_KEY));
    self::assertSame([
      'canvas_test_page_view' => 'View on site',
      'canvas_test_page_front' => 'Front page',
    ], $item['linkLabels']);
  }

}
