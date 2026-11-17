<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\Controller;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\AutoSave\Workspace\AutoSaveWorkspace;
use Drupal\canvas\CanvasUriDefinitions;
use Drupal\canvas\ComponentSource\ComponentSourceManager;
use Drupal\canvas\Controller\ApiContentControllers;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\ComponentInterface;
use Drupal\canvas\Entity\Page;
use Drupal\canvas\Entity\PageVariant;
use Drupal\canvas\EventSubscriber\WorkspaceRequestSubscriber;
use Drupal\canvas\Plugin\Canvas\ComponentSource\Marker;
use Drupal\Core\Cache\CacheableJsonResponse;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\Tests\canvas\Kernel\Traits\RequestTrait;
use Drupal\Tests\user\Traits\UserCreationTrait;
use Drupal\workspaces\Entity\Workspace;
use Drupal\workspaces\WorkspaceManager;
use Drupal\workspaces\WorkspaceManagerInterface;
use Drupal\workspaces\WorkspaceTrackerInterface;
use League\OpenAPIValidation\PSR7\Exception\Validation\InvalidBody;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\CoversMethod;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\ConflictHttpException;

/**
 * Tests the ApiContentControllers::post() method.
*/
#[RunTestsInSeparateProcesses]
#[Group('canvas')]
#[CoversClass(ApiContentControllers::class)]
#[CoversMethod(ApiContentControllers::class, 'post')]
class ApiContentControllersPostTest extends CanvasKernelTestBase {

  use UserCreationTrait;
  use RequestTrait;

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'canvas_test_page',
    'field',
  ];

  private const string URL = '/canvas/api/v0/content/canvas_page';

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

    $this->setUpCurrentUser([], ['access content', Page::CREATE_PERMISSION, Page::EDIT_PERMISSION, 'view any workspace', 'edit any workspace']);

    $component_source_manager = \Drupal::service(ComponentSourceManager::class);
    \assert($component_source_manager instanceof ComponentSourceManager);
    $component_source_manager->generateComponents();

    Page::create([
      'title' => 'A pre-existing page that can be duplicated',
      'components' => [],
      'status' => TRUE,
      'path' => ['alias' => '/preexisting-page'],
    ])->save();
  }

  /**
   * Tests get() returns a page with its component tree.
   *
   * @legacy-covers \Drupal\canvas\Controller\ApiContentControllers::get
   */
  #[DataProvider('providerPost')]
  public function testPost(array $page_contents, array $expected_response_contents): void {
    $content = \json_encode($page_contents, JSON_THROW_ON_ERROR);
    $response = $this->request(
      Request::create(
        self::URL,
        'POST',
        server: ['CONTENT_TYPE' => 'application/json'],
        content: $content,
      ),
    );
    // The response of a POST request shouldn't be cacheable.
    \assert($response instanceof JsonResponse && !$response instanceof CacheableJsonResponse);

    $data = $this->decodeResponse($response);

    // Versioned public APIs need to be strict: this means asserting
    // that we get all the expected info, but also NO extra additions.
    // So we use `assertSame` in the full response contents.
    $this->assertSame(
      [
        'id' => 2,
        // But we cannot know in advance the UUID, so just take that from
        // the response itself.
        'uuid' => $data['uuid'],
      ] +
      $expected_response_contents + [
        // In contrast with e.g. PATCH, we get two extra properties for
        // compatibility with the expected response for the Canvas UI.
        'entity_id' => '2',
        'entity_type' => 'canvas_page',
      ],
      $data
    );
  }

  /**
   * Tests creating a page with an explicit page variant selection.
   */
  public function testPostWithPageVariant(): void {
    $marker = Component::load(Marker::PAGE_CONTENT_COMPONENT_ID);
    self::assertInstanceOf(ComponentInterface::class, $marker);
    PageVariant::create([
      'id' => 'marketing',
      'label' => 'Marketing',
      'status' => TRUE,
      'component_tree' => [[
        'uuid' => '14b2e2b7-5e05-42e2-9f6e-2ffdbb37df35',
        'component_id' => Marker::PAGE_CONTENT_COMPONENT_ID,
        'component_version' => $marker->getActiveVersion(),
        'inputs' => [],
      ],
      ],
    ])->save();

    $response = $this->request(Request::create(
      self::URL,
      'POST',
      server: ['CONTENT_TYPE' => 'application/json'],
      content: \json_encode([
        'title' => 'Marketing page',
        'status' => FALSE,
        'path' => '/marketing',
        'pageVariant' => 'marketing',
        'components' => [],
      ], JSON_THROW_ON_ERROR),
    ));

    self::assertSame(Response::HTTP_CREATED, $response->getStatusCode());
    self::assertSame('marketing', $this->decodeResponse($response)['pageVariant']);
    self::assertSame('marketing', Page::load(2)?->get('page_variant')->getString());
  }

  public static function providerPost(): \Generator {
    yield "Create a new blank page" => [
      [
        'clientInstanceId' => 'client-123',
      ],
      [
        'title' => 'Untitled page',
        'status' => FALSE,
        'isNew' => TRUE,
        'hasUnsavedStatusChange' => FALSE,
        'path' => '/page/2',
        'internalPath' => '/page/2',
        'autoSaveLabel' => NULL,
        'autoSavePath' => NULL,
        'components' => [],
        'description' => '',
        'pageVariant' => NULL,
        'links' => [
          CanvasUriDefinitions::LINK_REL_EDIT => '/canvas/editor/canvas_page/2',
          CanvasUriDefinitions::LINK_REL_PUBLISH => '/canvas/api/v0/content/auto-save/canvas_page/2',
          CanvasUriDefinitions::LINK_REL_DUPLICATE => '/canvas/api/v0/content/canvas_page',
          CanvasUriDefinitions::LINK_REL_SET_AS_HOMEPAGE => '/canvas/editor/canvas_page/2',
        ],
      ],
    ];

    yield "Duplicate an existing page" => [
      [
        'clientInstanceId' => 'client-123',
        'entity_id' => '1',
      ],
      [
        'title' => 'A pre-existing page that can be duplicated (Copy)',
        'status' => FALSE,
        'isNew' => TRUE,
        'hasUnsavedStatusChange' => FALSE,
        'path' => '/page/2',
        'internalPath' => '/page/2',
        'autoSaveLabel' => NULL,
        'autoSavePath' => NULL,
        'components' => [],
        'description' => '',
        'pageVariant' => NULL,
        'links' => [
          CanvasUriDefinitions::LINK_REL_EDIT => '/canvas/editor/canvas_page/2',
          CanvasUriDefinitions::LINK_REL_PUBLISH => '/canvas/api/v0/content/auto-save/canvas_page/2',
          CanvasUriDefinitions::LINK_REL_DUPLICATE => '/canvas/api/v0/content/canvas_page',
          CanvasUriDefinitions::LINK_REL_SET_AS_HOMEPAGE => '/canvas/editor/canvas_page/2',
        ],
      ],
    ];

    yield "Create a new empty tree" => [
      [
        'title' => 'Test Page',
        'path' => '/test-page',
        'status' => TRUE,
        'components' => [],
      ],
      [
        'title' => 'Test Page',
        'status' => TRUE,
        'isNew' => FALSE,
        'hasUnsavedStatusChange' => FALSE,
        'path' => '/test-page',
        'internalPath' => '/page/2',
        'autoSaveLabel' => NULL,
        'autoSavePath' => NULL,
        'components' => [],
        'description' => '',
        'pageVariant' => NULL,
        'links' => [
          CanvasUriDefinitions::LINK_REL_UNPUBLISH => '/canvas/api/v0/content/auto-save/canvas_page/2',
          CanvasUriDefinitions::LINK_REL_EDIT => '/canvas/editor/canvas_page/2',
          CanvasUriDefinitions::LINK_REL_DUPLICATE => '/canvas/api/v0/content/canvas_page',
          CanvasUriDefinitions::LINK_REL_SET_AS_HOMEPAGE => '/canvas/editor/canvas_page/2',
        ],
      ],
    ];

    yield "A component tree with slots (ensuring decoded inputs)" => [
      [
        'title' => 'Page with components',
        'path' => '/components-page',
        'status' => TRUE,
        'components' => [
          [
            'uuid' => '09365c2d-1ee1-47fd-b5a3-7e4f34866186',
            'component_id' => 'sdc.canvas_test_sdc.props-slots',
            'component_version' => '0e79e884426a53ae',
            'inputs' => ['heading' => 'Welcome'],
            'parent_uuid' => NULL,
            'slot' => NULL,
            'label' => NULL,
          ],
          [
            'uuid' => 'af5fc5ab-1457-4258-880f-541a69c0110b',
            'component_id' => 'sdc.canvas_test_sdc.props-slots',
            'component_version' => '0e79e884426a53ae',
            'inputs' => ['heading' => 'Nested'],
            'parent_uuid' => '09365c2d-1ee1-47fd-b5a3-7e4f34866186',
            'slot' => 'the_body',
            'label' => NULL,
          ],
        ],
      ],
      [
        'title' => 'Page with components',
        'status' => TRUE,
        'isNew' => FALSE,
        'hasUnsavedStatusChange' => FALSE,
        'path' => '/components-page',
        'internalPath' => '/page/2',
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
            'slot' => 'the_body',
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
          CanvasUriDefinitions::LINK_REL_UNPUBLISH => '/canvas/api/v0/content/auto-save/canvas_page/2',
          CanvasUriDefinitions::LINK_REL_EDIT => '/canvas/editor/canvas_page/2',
          CanvasUriDefinitions::LINK_REL_DUPLICATE => '/canvas/api/v0/content/canvas_page',
          CanvasUriDefinitions::LINK_REL_SET_AS_HOMEPAGE => '/canvas/editor/canvas_page/2',
        ],
      ],
    ];
  }

  /**
   * The X-Canvas-Workspace header picks Main for the editor and Live otherwise.
   *
   * One route runs the same controller for both. Without the header the route
   * refuses the request, so a Canvas user cannot write into Main by accident.
   *
   * @see \Drupal\canvas\Workspace\CanvasMainWorkspaceNegotiator::isEditorRequest()
   * @see \Drupal\canvas\EventSubscriber\WorkspaceRequestSubscriber
   */
  #[TestWith([AutoSaveWorkspace::ID, TRUE])]
  #[TestWith([WorkspaceRequestSubscriber::LIVE, FALSE])]
  public function testPostInEditorAndExternalRequest(string $workspace_header, bool $expected_in_main): void {
    $this->defaultWorkspaceHeader = $workspace_header;
    // Kernel tests share one WorkspaceManager across requests; production
    // negotiates the active workspace afresh per request.
    $manager = $this->container->get(WorkspaceManagerInterface::class);
    \assert($manager instanceof WorkspaceManager);
    (function (): void {
      $this->activeWorkspace = NULL;
    })->call($manager);
    $this->container->get(EntityTypeManagerInterface::class)->getAccessControlHandler('workspace')->resetCache();

    $response = $this->request(
      Request::create(
        self::URL,
        'POST',
        server: ['CONTENT_TYPE' => 'application/json'],
        content: \json_encode([
          'title' => 'New page',
          'status' => FALSE,
          'path' => '/new-page',
          'components' => [],
        ], JSON_THROW_ON_ERROR),
      ),
    );
    self::assertSame(Response::HTTP_CREATED, $response->getStatusCode());
    self::assertSame($expected_in_main ? AutoSaveWorkspace::ID : NULL, $manager->getActiveWorkspace()?->id());

    $tracked = $this->container->get(WorkspaceTrackerInterface::class)->getTrackedEntities(AutoSaveWorkspace::ID, Page::ENTITY_TYPE_ID);
    self::assertSame($expected_in_main, $tracked !== []);
  }

  public function testPostWithExplicitUuid(): void {
    $uuid = 'a1b2c3d4-e5f6-4789-8abc-def012345678';
    $response = $this->request(
      Request::create(
        self::URL,
        'POST',
        server: ['CONTENT_TYPE' => 'application/json'],
        content: \json_encode([
          'title' => 'Page With Explicit UUID',
          'status' => FALSE,
          'path' => '/page-with-uuid',
          'components' => [],
          'uuid' => $uuid,
        ], JSON_THROW_ON_ERROR),
      ),
    );
    $this->assertSame(Response::HTTP_CREATED, $response->getStatusCode());
    $this->assertSame($uuid, $this->decodeResponse($response)['uuid']);
  }

  public function testPostWithDuplicateUuid(): void {
    $this->expectException(ConflictHttpException::class);
    $this->expectExceptionMessage('An entity with UUID "a1b2c3d4-e5f6-4789-8abc-def012345678" already exists.');

    $uuid = 'a1b2c3d4-e5f6-4789-8abc-def012345678';
    Page::create([
      'title' => 'Pre-existing page with known UUID',
      'uuid' => $uuid,
      'status' => FALSE,
      'path' => ['alias' => '/existing-page'],
      'components' => [],
    ])->save();

    $this->request(
      Request::create(
        self::URL,
        'POST',
        server: ['CONTENT_TYPE' => 'application/json'],
        content: \json_encode([
          'title' => 'Duplicate UUID Page',
          'status' => FALSE,
          'path' => '/duplicate-uuid-page',
          'components' => [],
          'uuid' => $uuid,
        ], JSON_THROW_ON_ERROR),
      ),
    );
  }

  /**
   * A page created in a workspace is published there and unpublished in Live.
   *
   * Without a `status` in the request the page is created published inside a
   * workspace. Core then saves two revisions: the unpublished default revision
   * Live shows, and the published pending revision the workspace tracks. The
   * workspace publish promotes the latter, so the page goes live in its final
   * state without a publish of the page itself. Outside a workspace the same
   * requests create the page unpublished, as ::providerPost() asserts.
   *
   * @see \Drupal\canvas\Controller\ApiContentControllers::createsPublished()
   * @see \Drupal\workspaces\Provider\WorkspaceProviderBase::entityPresave()
   * @see \Drupal\workspaces\Provider\WorkspaceProviderBase::entityInsert()
   */
  #[TestWith([['clientInstanceId' => 'client-123'], 'Untitled page'])]
  #[TestWith([['clientInstanceId' => 'client-123', 'entity_id' => '1'], 'A pre-existing page that can be duplicated (Copy)'])]
  public function testPostInWorkspaceCreatesPublished(array $body, string $expected_title): void {
    $this->defaultWorkspaceHeader = 'campaign';
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);
    \assert($workspace_manager instanceof WorkspaceManagerInterface);
    $storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage(Page::ENTITY_TYPE_ID);

    $response = $workspace_manager->executeInWorkspace('campaign', fn (): Response => $this->post($body));
    self::assertSame(Response::HTTP_CREATED, $response->getStatusCode());
    $data = $this->decodeResponse($response);
    self::assertSame($expected_title, $data['title']);
    self::assertTrue($data['status'], 'The response reports the staged status.');
    self::assertTrue($data['isNew'], 'A page that was never published is new, whatever its staged status.');
    self::assertArrayHasKey(CanvasUriDefinitions::LINK_REL_UNPUBLISH, $data['links']);
    self::assertArrayNotHasKey(CanvasUriDefinitions::LINK_REL_PUBLISH, $data['links']);
    $id = (string) $data['id'];

    // Live holds the unpublished default revision.
    $live = $storage->loadUnchanged($id);
    self::assertInstanceOf(Page::class, $live);
    self::assertFalse($live->isPublished(), 'The page is unpublished in Live.');
    self::assertTrue($live->isDefaultRevision());

    // The workspace tracks a published pending revision.
    $staged = $workspace_manager->executeInWorkspace('campaign', static function () use ($storage, $id): Page {
      $storage->resetCache([$id]);
      $staged = $storage->load($id);
      self::assertInstanceOf(Page::class, $staged);
      return $staged;
    });
    self::assertTrue($staged->isPublished(), 'The page is published in the workspace.');
    self::assertFalse($staged->isDefaultRevision());
    self::assertNotSame($live->getRevisionId(), $staged->getRevisionId());
    self::assertSame((int) $staged->getRevisionId(), (int) $storage->getLatestRevisionId($id));
    $tracked = $this->container->get(WorkspaceTrackerInterface::class)->getTrackedEntities('campaign', Page::ENTITY_TYPE_ID, [$id]);
    self::assertSame([$staged->getRevisionId() => $id], \array_map(\strval(...), $tracked[Page::ENTITY_TYPE_ID] ?? []));
    self::assertTrue($workspace_manager->executeInWorkspace('campaign', static fn (): bool => AutoSaveManager::entityIsConsideredNew($staged)), 'A page unpublished in Live is new.');

    // After the workspace publish the page is live with its placeholder title,
    // which alone no longer makes it new.
    Workspace::load('campaign')?->publish();
    $live = $storage->loadUnchanged($id);
    self::assertInstanceOf(Page::class, $live);
    self::assertTrue($live->isPublished());
    self::assertSame($expected_title, (string) $live->label());
    self::assertFalse(AutoSaveManager::entityIsConsideredNew($live), 'A page published in Live is not new.');
  }

  /**
   * An explicit `status` in the request wins over the workspace default.
   */
  public function testPostInWorkspaceKeepsExplicitStatus(): void {
    $this->defaultWorkspaceHeader = 'campaign';
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);
    \assert($workspace_manager instanceof WorkspaceManagerInterface);
    $storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage(Page::ENTITY_TYPE_ID);

    $response = $workspace_manager->executeInWorkspace('campaign', fn (): Response => $this->post([
      'title' => 'Kept unpublished',
      'status' => FALSE,
      'path' => '/kept-unpublished',
      'components' => [],
    ]));
    self::assertSame(Response::HTTP_CREATED, $response->getStatusCode());
    $data = $this->decodeResponse($response);
    self::assertFalse($data['status']);
    $id = (string) $data['id'];
    // An unpublished page needs no second revision: Live and the workspace
    // share the one unpublished default revision.
    $live = $storage->loadUnchanged($id);
    self::assertInstanceOf(Page::class, $live);
    self::assertFalse($live->isPublished());
    self::assertSame((int) $live->getRevisionId(), (int) $storage->getLatestRevisionId($id));
  }

  private function post(array $body): Response {
    return $this->request(
      Request::create(
        self::URL,
        'POST',
        server: ['CONTENT_TYPE' => 'application/json'],
        content: \json_encode($body, JSON_THROW_ON_ERROR),
      ),
    );
  }

  public function testPostWithEmptyContentRequest(): void {
    $this->expectException(InvalidBody::class);
    $this->request(
      Request::create(
        self::URL,
        'POST',
        server: ['CONTENT_TYPE' => 'application/json'],
      ),
    );
  }

}
