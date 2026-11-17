<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\AutoSave\Workspace\AutoSaveWorkspace;
use Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave;
use Drupal\canvas\Entity\JavaScriptComponent;
use Drupal\canvas\Entity\Page;
use Drupal\canvas\EventSubscriber\WorkspaceRequestSubscriber;
use Drupal\canvas\Workspace\CanvasMainWorkspaceNegotiator;
use Drupal\canvas\Workspace\CanvasMainWorkspaceProvider;
use Drupal\canvas\Workspace\MainExcludingWorkspaceSelection;
use Drupal\Core\Entity\EntityReferenceSelection\SelectionInterface;
use Drupal\Core\Entity\EntityReferenceSelection\SelectionPluginManagerInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Form\FormBase;
use Drupal\Core\Form\FormBuilderInterface;
use Drupal\Core\Form\FormStateInterface;
use Drupal\Core\Form\WorkspaceSafeFormInterface;
use Drupal\Core\Session\AnonymousUserSession;
use Drupal\Tests\user\Traits\UserCreationTrait;
use Drupal\user\Entity\User;
use Drupal\workspaces\Entity\Workspace;
use Drupal\workspaces\WorkspaceInterface;
use Drupal\workspaces\WorkspaceManager;
use Drupal\workspaces\WorkspaceManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\RequestStack;
use Symfony\Component\HttpFoundation\Session\SessionInterface;
use Symfony\Contracts\EventDispatcher\EventDispatcherInterface;

/**
 * The Main workspace is only available in the Canvas editor.
 *
 * Canvas access governs it there, not core's workspace permissions.
 *
 * @coversDefaultClass \Drupal\canvas\Workspace\CanvasMainWorkspaceProvider
 * @legacy-covers \Drupal\canvas\Workspace\CanvasMainWorkspaceNegotiator
 */
#[Group('canvas')]
#[Group('canvas_auto_save')]
final class CanvasMainWorkspaceTest extends CanvasKernelTestBase {

  use UserCreationTrait;

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'language',
  ];

  /**
   * The session of the simulated browser.
   */
  private SessionInterface $session;

  protected function setUp(): void {
    parent::setUp();
    $this->installEntitySchema('user');
    $this->installEntitySchema('path_alias');
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    // The first user is uid 1 and bypasses access checks; this one does not.
    $this->createUser([]);
    $this->logIn(['administer workspaces']);
    $this->session = $this->container->get('session');
  }

  private static function main(): WorkspaceInterface {
    $main = Workspace::load(AutoSaveWorkspace::ID);
    self::assertInstanceOf(WorkspaceInterface::class, $main);
    return $main;
  }

  /**
   * Makes a new user with these permissions the current user.
   */
  private function logIn(array $permissions): void {
    $account = $this->createUser($permissions);
    self::assertInstanceOf(User::class, $account);
    $this->setCurrentUser($account);
  }

  /**
   * Makes $path the path of the main request, as in a new page load.
   */
  private function visit(string $path, ?string $workspace_header = NULL): void {
    $request_stack = $this->container->get(RequestStack::class);
    while ($request_stack->getCurrentRequest() !== NULL) {
      $request_stack->pop();
    }
    $request = Request::create($path);
    if ($workspace_header !== NULL) {
      $request->headers->set(WorkspaceRequestSubscriber::HEADER, $workspace_header);
    }
    $request->setSession($this->session);
    $request_stack->push($request);
    // Access results are cached for the duration of one request.
    $this->container->get(EntityTypeManagerInterface::class)->getAccessControlHandler('workspace')->resetCache();
  }

  /**
   * The workspace core negotiates for a new request to $path.
   *
   * The workspace manager keeps its result for the whole request, so every
   * simulated request needs its own instance.
   */
  private function negotiatedWorkspaceId(string $path): ?string {
    $this->visit($path);
    $manager = new WorkspaceManager(
      $this->container->get(RequestStack::class),
      // Core's session negotiator comes first, as on a real site.
      // @see \Drupal\canvas\CanvasServiceProvider::register()
      new \ArrayObject([
        $this->container->get('workspaces.negotiator.session'),
        $this->container->get(CanvasMainWorkspaceNegotiator::class),
      ]),
      fn () => $this->container->get(EntityTypeManagerInterface::class),
      fn () => $this->container->get(EventDispatcherInterface::class),
    );
    $id = $manager->getActiveWorkspace()?->id();
    return $id === NULL ? NULL : (string) $id;
  }

  /**
   * Core's workspace listing, parent selector and switcher leave Main out.
   *
   * @legacy-covers ::getId
   */
  public function testMainIsNotListedByCore(): void {
    $main = self::main();
    self::assertSame(CanvasMainWorkspaceProvider::ID, $main->get('provider')->value);
    self::assertInstanceOf(CanvasMainWorkspaceProvider::class, $main->getProvider());

    $this->visit('/admin/config/workflow/workspaces');
    // The listing page.
    // @see \Drupal\workspaces\WorkspaceListBuilder::getEntityListQuery()
    $listed = $this->container->get(EntityTypeManagerInterface::class)->getListBuilder('workspace')->load();
    self::assertSame(['campaign'], \array_keys($listed));
    // The parent selector and the switcher form.
    // @see \Drupal\workspaces\Form\WorkspaceSwitcherForm::buildForm()
    $selection = $this->container->get(SelectionPluginManagerInterface::class)->getInstance([
      'target_type' => 'workspace',
      'handler' => 'default',
    ]);
    self::assertInstanceOf(SelectionInterface::class, $selection);
    self::assertSame(['campaign'], \array_keys($selection->getReferenceableEntities()['workspace'] ?? []));
    // A matched or limited result, for example for sample value generation.
    // @see \Drupal\canvas\Workspace\MainExcludingWorkspaceSelection
    // @see \Drupal\Core\Field\Plugin\Field\FieldType\EntityReferenceItem::generateSampleValue()
    self::assertInstanceOf(MainExcludingWorkspaceSelection::class, $selection);
    self::assertSame(['campaign'], \array_keys($selection->getReferenceableEntities(limit: 50)['workspace'] ?? []));
    self::assertSame(['campaign'], \array_keys($selection->getReferenceableEntities('a')['workspace'] ?? []));
    // An existing reference to Main stays valid: every revision that is
    // tracked in Main has one.
    self::assertSame([AutoSaveWorkspace::ID], \array_values($selection->validateReferenceableEntities([AutoSaveWorkspace::ID])));
  }

  /**
   * A form built in Main does not take Main to a request outside the editor.
   *
   * @legacy-covers \Drupal\canvas\Hook\MainWorkspaceHooks::formAlter
   */
  public function testFormBuiltInMainDoesNotCarryMain(): void {
    $form_object = new class() extends FormBase implements WorkspaceSafeFormInterface {

      public function getFormId(): string {
        return 'canvas_test_workspace_safe_form';
      }

      public function buildForm(array $form, FormStateInterface $form_state): array {
        $form['group']['button'] = [
          '#type' => 'button',
          '#value' => 'Open',
          '#ajax' => [
            'callback' => [self::class, 'noop'],
            'options' => ['query' => ['kept' => 'yes']],
          ],
        ];
        return $form;
      }

      public function submitForm(array &$form, FormStateInterface $form_state): void {}

      public static function noop(): array {
        return [];
      }

    };
    $build_in = function (WorkspaceInterface $workspace) use ($form_object): array {
      $this->visit('/canvas/api/v0/workspaces');
      $this->container->get(WorkspaceManagerInterface::class)->setActiveWorkspace($workspace, FALSE);
      return $this->container->get(FormBuilderInterface::class)->getForm($form_object);
    };

    // Core makes a form built in a named workspace carry that workspace.
    // @see \Drupal\workspaces\Hook\FormOperations::formAlter()
    $form = $build_in(Workspace::load('campaign') ?? throw new \LogicException());
    self::assertSame('campaign', $form['active_workspace_id']['#value']);
    self::assertSame(['kept', 'workspace', 'token', 'persist'], \array_keys($form['group']['button']['#ajax']['options']['query']));

    // A form built in Main carries no workspace: a request it sends to a path
    // outside the editor, for example to the media library, runs in Live.
    $form = $build_in(self::main());
    self::assertArrayNotHasKey('active_workspace_id', $form);
    self::assertSame(['kept' => 'yes'], $form['group']['button']['#ajax']['options']['query']);
  }

  /**
   * @legacy-covers ::checkAccess
   * @legacy-covers \Drupal\canvas\Workspace\CanvasMainWorkspaceNegotiator::isEditorRequest
   */
  #[DataProvider('providerViewAccess')]
  public function testViewAccess(string $path, bool $expected, bool $language_prefix, ?string $workspace_header): void {
    if ($language_prefix) {
      $this->config('language.negotiation')
        ->set('url.source', 'path_prefix')
        ->set('url.prefixes', ['en' => '', 'es' => 'es'])
        ->save();
    }
    $this->visit($path, $workspace_header);
    self::assertSame($expected, self::main()->access('view'));
    // A named workspace is not affected.
    self::assertTrue(Workspace::load('campaign')?->access('view'));
  }

  /**
   * @return iterable<string, array{string, bool, bool, string|null}>
   */
  public static function providerViewAccess(): iterable {
    yield 'editor boot' => ['/canvas', TRUE, FALSE, NULL];
    yield 'editor deep link' => ['/canvas/editor/canvas_page/1', TRUE, FALSE, NULL];
    yield 'page extension' => ['/canvas/app/some_extension', TRUE, FALSE, NULL];
    yield 'editor API' => ['/canvas/api/v0/workspaces', TRUE, FALSE, NULL];
    yield 'editor API under a language prefix' => ['/es/canvas/api/v0/workspaces', TRUE, TRUE, NULL];
    yield 'headless content API' => ['/canvas/content-api/entity', FALSE, FALSE, NULL];
    yield 'content API, as the editor' => ['/canvas/api/v0/content/canvas_page', TRUE, FALSE, AutoSaveWorkspace::ID];
    yield 'content API, naming Live' => ['/canvas/api/v0/content/canvas_page', FALSE, FALSE, WorkspaceRequestSubscriber::LIVE];
    yield 'content API, naming Live, language prefix' => ['/nl/canvas/api/v0/content/canvas_page/1', FALSE, TRUE, WorkspaceRequestSubscriber::LIVE];
    yield 'editor boot, naming Live' => ['/canvas', FALSE, FALSE, WorkspaceRequestSubscriber::LIVE];
    yield 'admin page' => ['/admin/content', FALSE, FALSE, NULL];
    yield 'core activate form' => ['/admin/config/workflow/workspaces/manage/canvas_default/activate', FALSE, FALSE, NULL];
    yield 'front page' => ['/', FALSE, FALSE, NULL];
    yield 'path that only starts like Canvas' => ['/canvas-news', FALSE, FALSE, NULL];
    yield 'first segment is not a language prefix' => ['/blog/canvas', FALSE, TRUE, NULL];
    yield 'language prefixes are off' => ['/es/canvas/api/v0/workspaces', FALSE, FALSE, NULL];
  }

  /**
   * Main can be viewed during a Canvas bookkeeping switch, on any page.
   *
   * @legacy-covers ::checkAccess
   */
  public function testViewAccessDuringUncheckedSwitch(): void {
    $this->visit('/admin/content');
    $main = self::main();
    self::assertFalse($main->access('view'));
    $viewable = $this->container->get(WorkspaceAutoSave::class)->executeInWorkspaceUnchecked(
      AutoSaveWorkspace::ID,
      static fn (): bool => $main->access('view'),
    );
    self::assertTrue($viewable);
    self::assertFalse($main->access('view'));
  }

  /**
   * Main can't be deleted, by anyone.
   *
   * @legacy-covers ::checkAccess
   */
  public function testDeleteAccess(): void {
    $this->visit('/canvas');
    self::assertFalse(self::main()->access('delete'));
    self::assertTrue(Workspace::load('campaign')?->access('delete'));
  }

  /**
   * Canvas access governs Main; a named workspace needs core's permissions.
   *
   * @legacy-covers ::checkAccess
   */
  public function testAccessWithoutWorkspacePermissions(): void {
    $operations = ['view', 'update', 'publish', 'delete'];
    $access = function (string $workspace_id) use ($operations): array {
      $workspace = Workspace::load($workspace_id);
      self::assertInstanceOf(WorkspaceInterface::class, $workspace);
      return \array_keys(\array_filter(\array_combine($operations, \array_map($workspace->access(...), $operations))));
    };

    // A user who may not use the Canvas UI can't view Main, even though some
    // Canvas API routes only need view access to a page.
    $this->logIn(['access content']);
    $this->visit('/canvas');
    self::assertSame([], $access(AutoSaveWorkspace::ID));

    // A user who may use the Canvas UI views Main, in the editor only. Either
    // through a Canvas permission, or through access to an entity with a
    // Canvas field.
    foreach ([JavaScriptComponent::ADMIN_PERMISSION, Page::EDIT_PERMISSION] as $permission) {
      $this->logIn([$permission]);
      $this->visit('/canvas');
      self::assertSame(['view'], $access(AutoSaveWorkspace::ID), $permission);
      self::assertSame([], $access('campaign'), $permission);
      // Core checks view access while it negotiates the active workspace, and
      // the Canvas UI access check's entity access asks for that workspace
      // again: negotiation must still end in Main.
      $manager = $this->container->get(WorkspaceManagerInterface::class);
      self::assertInstanceOf(WorkspaceManager::class, $manager);
      (function (): void {
        $this->activeWorkspace = NULL;
      })->call($manager);
      $this->container->get(EntityTypeManagerInterface::class)->getAccessControlHandler('workspace')->resetCache();
      self::assertSame(AutoSaveWorkspace::ID, $manager->getActiveWorkspace()?->id(), $permission);
      $this->visit('/admin/content');
      self::assertSame([], $access(AutoSaveWorkspace::ID), $permission);
      $manager->switchToLive();
    }

    // The Canvas publish permission publishes Main, and only Main.
    $this->logIn([Page::EDIT_PERMISSION, AutoSaveManager::PUBLISH_PERMISSION]);
    $this->visit('/canvas');
    self::assertSame(['view', 'publish'], $access(AutoSaveWorkspace::ID));
    self::assertSame([], $access('campaign'));

    // Core's workspace permissions grant on Main what they grant on any
    // workspace, except deleting it.
    $this->logIn(['view any workspace', 'edit any workspace', 'delete any workspace']);
    $this->visit('/canvas');
    self::assertSame(['view', 'update', 'publish'], $access(AutoSaveWorkspace::ID));
    self::assertSame($operations, $access('campaign'));

    $this->setCurrentUser(new AnonymousUserSession());
    $this->visit('/canvas');
    self::assertSame([], $access(AutoSaveWorkspace::ID));
  }

  /**
   * A session is in Main in the Canvas editor only, however it got there.
   *
   * @legacy-covers \Drupal\canvas\Workspace\CanvasMainWorkspaceNegotiator::applies
   * @legacy-covers \Drupal\canvas\Workspace\CanvasMainWorkspaceNegotiator::getActiveWorkspaceId
   */
  public function testNegotiation(): void {
    // The session holds no workspace.
    self::assertSame(AutoSaveWorkspace::ID, $this->negotiatedWorkspaceId('/canvas'));
    self::assertSame(AutoSaveWorkspace::ID, $this->negotiatedWorkspaceId('/canvas/api/v0/workspaces'));
    self::assertNull($this->negotiatedWorkspaceId('/admin/content'));
    self::assertNull($this->session->get('active_workspace_id'), 'Negotiating Main does not store it in the session.');

    // A named workspace in the session is active everywhere.
    $this->session->set('active_workspace_id', 'campaign');
    self::assertSame('campaign', $this->negotiatedWorkspaceId('/canvas'));
    self::assertSame('campaign', $this->negotiatedWorkspaceId('/admin/content'));

    // A session that holds Main, for example from before Main used the Canvas
    // workspace provider, is in Live outside the Canvas editor.
    $this->session->set('active_workspace_id', AutoSaveWorkspace::ID);
    self::assertSame(AutoSaveWorkspace::ID, $this->negotiatedWorkspaceId('/canvas'));
    self::assertNull($this->negotiatedWorkspaceId('/admin/content'));
    $this->session->remove('active_workspace_id');

    // A user who may use the Canvas UI needs no workspace permission.
    $this->logIn([Page::EDIT_PERMISSION]);
    self::assertSame(AutoSaveWorkspace::ID, $this->negotiatedWorkspaceId('/canvas'));
    self::assertNull($this->negotiatedWorkspaceId('/admin/content'));

    // A user who may not gets no workspace: staging then falls back to Main
    // without activating it.
    // @see \Drupal\canvas\AutoSave\Workspace\AutoSaveWorkspace::stagingId()
    $this->logIn(['access content']);
    self::assertNull($this->negotiatedWorkspaceId('/canvas'));

    // An anonymous visitor never gets a workspace.
    $this->setCurrentUser(new AnonymousUserSession());
    self::assertNull($this->negotiatedWorkspaceId('/canvas'));
  }

}
