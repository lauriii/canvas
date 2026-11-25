<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\Controller;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\CanvasUriDefinitions;
use Drupal\canvas\ComponentSource\ComponentSourceManager;
use Drupal\canvas\Controller\ApiContentControllers;
use Drupal\canvas\Controller\ErrorCodesEnum;
use Drupal\canvas\Entity\Page;
use Drupal\canvas\EventSubscriber\WorkspaceRequestSubscriber;
use Drupal\canvas\Exception\Workspace\WorkspaceConflictException;
use Drupal\Core\Cache\Cache;
use Drupal\Core\Cache\CacheableJsonResponse;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\Tests\canvas\Kernel\Traits\RequestTrait;
use Drupal\Tests\user\Traits\UserCreationTrait;
use Drupal\workspaces\Entity\Workspace;
use Drupal\workspaces\WorkspaceManager;
use Drupal\workspaces\WorkspaceManagerInterface;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\CoversMethod;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;

/**
 * Tests the ApiContentControllers::get() method.
*/
#[RunTestsInSeparateProcesses]
#[Group('canvas')]
#[CoversClass(ApiContentControllers::class)]
#[CoversMethod(ApiContentControllers::class, 'get')]
class ApiContentControllersGetTest extends CanvasKernelTestBase {

  use UserCreationTrait;
  use RequestTrait;

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'canvas_test_page',
    'field',
  ];

  private const string URL = '/canvas/api/v0/content/canvas_page/%s';

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    $this->defaultWorkspaceHeader = 'live';

    $this->installEntitySchema('user');
    $this->installEntitySchema('canvas_page');
    $this->installEntitySchema('path_alias');
    $this->installEntitySchema('media');
    $this->installConfig(['system', 'field', 'filter', 'path_alias']);

    $this->setUpCurrentUser([], ['access content', Page::CREATE_PERMISSION, Page::EDIT_PERMISSION]);

    $component_source_manager = \Drupal::service(ComponentSourceManager::class);
    \assert($component_source_manager instanceof ComponentSourceManager);
    $component_source_manager->generateComponents();
  }

  /**
   * Tests get() returns a page with its component tree.
   *
   * @legacy-covers \Drupal\canvas\Controller\ApiContentControllers::get
   */
  #[DataProvider('providerGet')]
  public function testGet(array $page_contents, array $expected_response_contents, array $expected_cacheability): void {
    $page = Page::create([
      'title' => $page_contents['title'],
      'status' => TRUE,
      'path' => ['alias' => $page_contents['alias']],
      'components' => $page_contents['components'],
    ]);
    $page->save();

    $response = $this->request(Request::create(\sprintf(self::URL, $page->id())));
    \assert($response instanceof CacheableJsonResponse);

    $data = $this->decodeResponse($response);

    // Versioned public APIs need to be strict: this means asserting
    // that we get all the expected info, but also NO extra additions.
    // So we use `assertSame` in the full response contents.
    $this->assertSame(
      ['id' => (int) $page->id(), 'uuid' => $page->uuid()] + $expected_response_contents,
      $data
    );

    $cacheability = $response->getCacheableMetadata();
    $this->assertSame($expected_cacheability['cache_tags'], $cacheability->getCacheTags());
    $this->assertSame($expected_cacheability['cache_contexts'], $cacheability->getCacheContexts());
    $this->assertSame($expected_cacheability['cache_max_age'], $cacheability->getCacheMaxAge());

  }

  /**
   * The page GET route returns the Live page, also to a Canvas editor.
   *
   * The route is for external clients and is not an editor request, so Main
   * is not the active workspace there. The response has the Live page, plus
   * the label, path and status of its draft, as on 1.x.
   *
   * @see \Drupal\canvas\Workspace\CanvasMainWorkspaceNegotiator::isEditorRequest()
   */
  public function testGetReturnsLivePage(): void {
    $page = Page::create([
      'title' => 'Live title',
      'description' => 'Live description',
      'status' => TRUE,
      'path' => ['alias' => '/test-page'],
      'components' => [],
    ]);
    $page->save();
    $draft = clone $page;
    $draft->set('title', 'Staged title');
    $draft->set('description', 'Staged description');
    $auto_save_manager = $this->container->get(AutoSaveManager::class);
    \assert($auto_save_manager instanceof AutoSaveManager);
    $auto_save_manager->saveEntity($draft);

    $get = function () use ($page): array {
      // Kernel tests share one WorkspaceManager across requests; production
      // negotiates the active workspace afresh per request.
      $manager = $this->container->get(WorkspaceManagerInterface::class);
      \assert($manager instanceof WorkspaceManager);
      (fn () => $this->activeWorkspace = NULL)->call($manager);
      $entity_type_manager = $this->container->get(EntityTypeManagerInterface::class);
      $entity_type_manager->getAccessControlHandler('workspace')->resetCache();
      $entity_type_manager->getStorage(Page::ENTITY_TYPE_ID)->resetCache();
      $data = $this->decodeResponse($this->request(Request::create(\sprintf(self::URL, $page->id()))));
      // Back to Live, where the test itself runs.
      (fn () => $this->activeWorkspace = FALSE)->call($manager);
      return \array_intersect_key($data, \array_flip(['title', 'description', 'autoSaveLabel']));
    };

    // The user from ::setUp() may edit pages, so may use the Canvas UI and
    // would be in Main in an editor request.
    self::assertSame([
      'title' => 'Live title',
      'autoSaveLabel' => 'Staged title',
      'description' => 'Live description',
    ], $get());

    $this->setUpCurrentUser([], ['access content']);
    self::assertSame([
      'title' => 'Live title',
      'autoSaveLabel' => 'Staged title',
      'description' => 'Live description',
    ], $get());
  }

  /**
   * A request to the page GET route must say which workspace it works in.
   *
   * @see \Drupal\canvas\EventSubscriber\WorkspaceRequestSubscriber::onRequest()
   */
  public function testGetRequiresWorkspaceHeader(): void {
    $page = Page::create([
      'title' => 'Live title',
      'status' => TRUE,
      'path' => ['alias' => '/test-page'],
      'components' => [],
    ]);
    $page->save();

    // No header: refused, also for a user who would be in Main otherwise.
    $this->defaultWorkspaceHeader = NULL;
    try {
      $this->request(Request::create(\sprintf(self::URL, $page->id())));
      self::fail('A request without the workspace header is refused.');
    }
    catch (BadRequestHttpException $e) {
      self::assertStringContainsString(WorkspaceRequestSubscriber::HEADER, $e->getMessage());
    }

    // Naming Live while the request runs in a workspace is a conflict.
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    $manager = $this->container->get(WorkspaceManagerInterface::class);
    \assert($manager instanceof WorkspaceManagerInterface);
    $this->defaultWorkspaceHeader = WorkspaceRequestSubscriber::LIVE;
    try {
      $manager->executeInWorkspace('campaign', fn () => $this->request(Request::create(\sprintf(self::URL, $page->id()))));
      self::fail('A request naming Live is refused in a workspace.');
    }
    catch (WorkspaceConflictException $e) {
      self::assertSame(ErrorCodesEnum::ActiveWorkspaceMismatch, $e->errorCode);
    }
  }

  public static function providerGet(): \Generator {
    yield "Empty tree" => [
      [
        'title' => 'Test Page',
        'alias' => '/test-page',
        'status' => TRUE,
        'components' => [],
      ],
      [
        'title' => 'Test Page',
        'status' => TRUE,
        'isNew' => FALSE,
        'hasUnsavedStatusChange' => FALSE,
        'path' => '/test-page',
        'internalPath' => '/page/1',
        'autoSaveLabel' => NULL,
        'autoSavePath' => NULL,
        'components' => [],
        'description' => '',
        'pageVariant' => NULL,
        'links' => [
          CanvasUriDefinitions::LINK_REL_UNPUBLISH => '/canvas/api/v0/content/auto-save/canvas_page/1',
          CanvasUriDefinitions::LINK_REL_EDIT => '/canvas/editor/canvas_page/1',
          CanvasUriDefinitions::LINK_REL_DUPLICATE => '/canvas/api/v0/content/canvas_page',
          CanvasUriDefinitions::LINK_REL_SET_AS_HOMEPAGE => '/canvas/editor/canvas_page/1',
        ],
      ],
      [
        'cache_tags' => [
          'canvas_page:1',
          // Access check on home-page adds this.
          'test_create_access_cache_tag',
          'config:system.site',
          AutoSaveManager::CACHE_TAG,
          'http_response',
        ],
        'cache_contexts' => [
          'user.permissions',
        ],
        'cache_max_age' => Cache::PERMANENT,
      ],
    ];

    yield "A component tree with slots (ensuring decoded inputs)" => [
      [
        'title' => 'Page with components',
        'status' => TRUE,
        'alias' => '/components-page',
        'components' => [
          [
            'uuid' => '09365c2d-1ee1-47fd-b5a3-7e4f34866186',
            'component_id' => 'sdc.canvas_test_sdc.props-slots',
            'inputs' => ['heading' => 'Welcome'],
          ],
          [
            'uuid' => 'af5fc5ab-1457-4258-880f-541a69c0110b',
            'component_id' => 'sdc.canvas_test_sdc.props-slots',
            'parent_uuid' => '09365c2d-1ee1-47fd-b5a3-7e4f34866186',
            'slot' => 'slot_one',
            'inputs' => ['heading' => 'Nested'],
          ],
        ],
      ],
      [
        'title' => 'Page with components',
        'status' => TRUE,
        'isNew' => FALSE,
        'hasUnsavedStatusChange' => FALSE,
        'path' => '/components-page',
        'internalPath' => '/page/1',
        'autoSaveLabel' => NULL,
        'autoSavePath' => NULL,
        'components' => [
          [
            'parent_uuid' => NULL,
            'slot' => NULL,
            'uuid' => '09365c2d-1ee1-47fd-b5a3-7e4f34866186',
            'component_id' => 'sdc.canvas_test_sdc.props-slots',
            'component_version' => '0e79e884426a53ae',
            'inputs' => ['heading' => 'Welcome'],
            'label' => NULL,
            'inputs_resolved' => ['heading' => 'Welcome'],
          ],
          [
            'parent_uuid' => '09365c2d-1ee1-47fd-b5a3-7e4f34866186',
            'slot' => 'slot_one',
            'uuid' => 'af5fc5ab-1457-4258-880f-541a69c0110b',
            'component_id' => 'sdc.canvas_test_sdc.props-slots',
            'component_version' => '0e79e884426a53ae',
            'inputs' => ['heading' => 'Nested'],
            'label' => NULL,
            'inputs_resolved' => ['heading' => 'Nested'],
          ],
        ],
        'description' => '',
        'pageVariant' => NULL,
        'links' => [
          CanvasUriDefinitions::LINK_REL_UNPUBLISH => '/canvas/api/v0/content/auto-save/canvas_page/1',
          CanvasUriDefinitions::LINK_REL_EDIT => '/canvas/editor/canvas_page/1',
          CanvasUriDefinitions::LINK_REL_DUPLICATE => '/canvas/api/v0/content/canvas_page',
          CanvasUriDefinitions::LINK_REL_SET_AS_HOMEPAGE => '/canvas/editor/canvas_page/1',
        ],
      ],
      [
        'cache_tags' => [
          'canvas_page:1',
          // Access check on home-page adds this.
          'test_create_access_cache_tag',
          'config:system.site',
          AutoSaveManager::CACHE_TAG,
          'http_response',
        ],
        'cache_contexts' => [
          'user.permissions',
        ],
        'cache_max_age' => Cache::PERMANENT,
      ],
    ];
  }

}
