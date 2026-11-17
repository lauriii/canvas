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
use Drupal\canvas\Plugin\Canvas\ComponentSource\Marker;
use Drupal\Core\Cache\CacheableJsonResponse;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\Tests\canvas\Kernel\Traits\RequestTrait;
use Drupal\Tests\user\Traits\UserCreationTrait;
use Drupal\workspaces\WorkspaceManager;
use Drupal\workspaces\WorkspaceManagerInterface;
use Drupal\workspaces\WorkspaceTrackerInterface;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\CoversMethod;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Tests the ApiContentControllers::patch() method.
*/
#[RunTestsInSeparateProcesses]
#[Group('canvas')]
#[CoversClass(ApiContentControllers::class)]
#[CoversMethod(ApiContentControllers::class, 'patch')]
class ApiContentControllersPatchTest extends CanvasKernelTestBase {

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
   * The PATCH route changes the Live page, also for a Canvas editor.
   *
   * The route is for external clients and is not an editor request, so the
   * save is not staged in Main, as on 1.x.
   *
   * @see \Drupal\canvas\Workspace\CanvasMainWorkspaceNegotiator::isEditorRequest()
   */
  public function testPatchChangesLivePage(): void {
    $page = Page::create([
      'title' => 'Initial title',
      'status' => TRUE,
      'path' => ['alias' => '/test-page'],
      'components' => [],
    ]);
    $page->save();

    // Kernel tests share one WorkspaceManager across requests; production
    // negotiates the active workspace afresh per request.
    $manager = $this->container->get(WorkspaceManagerInterface::class);
    \assert($manager instanceof WorkspaceManager);
    (function (): void {
      $this->activeWorkspace = NULL;
    })->call($manager);
    $this->container->get(EntityTypeManagerInterface::class)->getAccessControlHandler('workspace')->resetCache();

    // The user from ::setUp() may edit pages, so may use the Canvas UI and
    // would be in Main in an editor request.
    $response = $this->request(Request::create(\sprintf(self::URL, $page->id()),
      'PATCH',
      server: ['CONTENT_TYPE' => 'application/json'],
      content: \json_encode([
        'title' => 'Changed title',
        'status' => TRUE,
        'path' => '/test-page',
        'components' => [],
      ], JSON_THROW_ON_ERROR),
    ));
    self::assertSame(200, $response->getStatusCode());
    self::assertNull($manager->getActiveWorkspace());

    $tracked = $this->container->get(WorkspaceTrackerInterface::class)->getTrackedEntities(AutoSaveWorkspace::ID, Page::ENTITY_TYPE_ID);
    self::assertSame([], $tracked);
    $storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage(Page::ENTITY_TYPE_ID);
    $storage->resetCache();
    $page_id = $page->id();
    self::assertNotNull($page_id);
    self::assertSame('Changed title', $storage->load($page_id)?->label());
  }

  /**
   * A page with a draft in Main cannot be changed in Live: 409.
   *
   * @see \Drupal\workspaces\Plugin\Validation\Constraint\EntityWorkspaceConflictConstraintValidator
   */
  public function testPatchPageWithMainDraft(): void {
    $page = Page::create([
      'title' => 'Live title',
      'status' => TRUE,
      'path' => ['alias' => '/test-page'],
      'components' => [],
    ]);
    $page->save();
    $draft = clone $page;
    $draft->set('title', 'Staged title');
    $auto_save_manager = $this->container->get(AutoSaveManager::class);
    \assert($auto_save_manager instanceof AutoSaveManager);
    $auto_save_manager->saveEntity($draft);

    // Kernel tests share one WorkspaceManager across requests; production
    // negotiates the active workspace afresh per request.
    $manager = $this->container->get(WorkspaceManagerInterface::class);
    \assert($manager instanceof WorkspaceManager);
    (function (): void {
      $this->activeWorkspace = NULL;
    })->call($manager);
    $this->container->get(EntityTypeManagerInterface::class)->getAccessControlHandler('workspace')->resetCache();

    $response = $this->request(Request::create(\sprintf(self::URL, $page->id()),
      'PATCH',
      server: ['CONTENT_TYPE' => 'application/json'],
      content: \json_encode([
        'title' => 'Changed title',
        'status' => TRUE,
        'path' => '/test-page',
        'components' => [],
      ], JSON_THROW_ON_ERROR),
    ));
    self::assertSame(Response::HTTP_CONFLICT, $response->getStatusCode());
    self::assertNull($manager->getActiveWorkspace());
    $errors = \json_decode((string) $response->getContent(), TRUE, flags: JSON_THROW_ON_ERROR)['errors'];
    self::assertSame(
      [\sprintf('The content is being edited in the %s workspace. As a result, your changes cannot be saved.', AutoSaveWorkspace::LABEL)],
      \array_column($errors, 'detail'),
    );

    $storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage(Page::ENTITY_TYPE_ID);
    $page_id = $page->id();
    self::assertNotNull($page_id);
    $live_title = $manager->executeOutsideWorkspace(static fn (): string => (string) $storage->loadUnchanged($page_id)?->label());
    self::assertSame('Live title', $live_title);
  }

  /**
   * Tests patch() returns a page with its component tree.
   *
   * @legacy-covers \Drupal\canvas\Controller\ApiContentControllers::patch
   */
  #[DataProvider('providerPatch')]
  public function testPatch(array $page_contents, array $expected_response_contents): void {
    $page = Page::create([
      'title' => 'Initial title',
      'status' => FALSE,
      'path' => ['alias' => '/this-is-the-old-path'],
      'components' => [],
    ]);
    self::assertEntityIsValid($page);
    $page->save();

    $request = Request::create(\sprintf(self::URL, $page->id()),
      'PATCH',
      server: ['CONTENT_TYPE' => 'application/json'],
      content: \json_encode([
        'title' => $page_contents['title'],
        'status' => TRUE,
        'path' => $page_contents['alias'],
        'components' => $page_contents['components'],
      ], JSON_THROW_ON_ERROR),
    );
    $response = $this->request($request);
    // The response of a PATCH request shouldn't be cacheable.
    \assert($response instanceof JsonResponse && !$response instanceof CacheableJsonResponse);

    $data = $this->decodeResponse($response);

    // Versioned public APIs need to be strict: this means asserting
    // that we get all the expected info, but also NO extra additions.
    // So we use `assertSame` in the full response contents.
    $this->assertSame(
      ['id' => (int) $page->id(), 'uuid' => $page->uuid()] + $expected_response_contents,
      $data
    );
  }

  /**
   * Tests clearing an explicit page variant selection.
   */
  public function testPatchClearsPageVariant(): void {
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
    $page = Page::create([
      'title' => 'Marketing page',
      'status' => FALSE,
      'path' => ['alias' => '/marketing'],
      'page_variant' => 'marketing',
      'components' => [],
    ]);
    $page->save();

    $response = $this->request(Request::create(
      \sprintf(self::URL, $page->id()),
      'PATCH',
      server: ['CONTENT_TYPE' => 'application/json'],
      content: \json_encode([
        'title' => 'Marketing page',
        'status' => FALSE,
        'path' => '/marketing',
        'pageVariant' => NULL,
        'components' => [],
      ], JSON_THROW_ON_ERROR),
    ));

    self::assertSame(Response::HTTP_OK, $response->getStatusCode());
    self::assertNull($this->decodeResponse($response)['pageVariant']);
    self::assertSame('', Page::load($page->id())?->get('page_variant')->getString());
  }

  public static function providerPatch(): \Generator {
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
    ];

    yield "A component tree with slots (ensuring decoded inputs)" => [
      [
        'title' => 'Page with components',
        'alias' => '/components-page',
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
          CanvasUriDefinitions::LINK_REL_UNPUBLISH => '/canvas/api/v0/content/auto-save/canvas_page/1',
          CanvasUriDefinitions::LINK_REL_EDIT => '/canvas/editor/canvas_page/1',
          CanvasUriDefinitions::LINK_REL_DUPLICATE => '/canvas/api/v0/content/canvas_page',
          CanvasUriDefinitions::LINK_REL_SET_AS_HOMEPAGE => '/canvas/editor/canvas_page/1',
        ],
      ],
    ];
  }

  /**
   * Tests that PATCHing a path alias results in exactly one alias being set.
   */
  #[DataProvider('providerPatchPathAlias')]
  public function testPatchPathAlias(array $initial_path): void {
    $page = Page::create([
      'title' => 'Initial title',
      'status' => TRUE,
      'path' => $initial_path,
      'components' => [],
    ]);
    self::assertEntityIsValid($page);
    $page->save();

    $alias_storage = \Drupal::entityTypeManager()
      ->getStorage('path_alias');
    $internal_path = ['path' => '/page/' . $page->id()];

    $this->assertCount(
      !empty($initial_path) ? 1 : 0,
      $alias_storage->loadByProperties($internal_path),
    );

    $this->request(Request::create(
      \sprintf(self::URL, $page->id()),
      'PATCH',
      server: ['CONTENT_TYPE' => 'application/json'],
      content: \json_encode([
        'title' => 'Initial title',
        'status' => TRUE,
        'path' => '/new-alias',
        'components' => [],
      ], JSON_THROW_ON_ERROR),
    ));

    $path_aliases = $alias_storage->loadByProperties($internal_path);
    $this->assertCount(1, $path_aliases);
    $this->assertSame('/new-alias', reset($path_aliases)->getAlias());
  }

  public static function providerPatchPathAlias(): \Generator {
    yield 'With a pre-existing alias' => [
      ['alias' => '/old-alias'],
      1,
    ];
    yield 'Without a pre-existing alias' => [
      [],
      0,
    ];
  }

}
