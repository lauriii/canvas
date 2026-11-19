<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\AutoSave\Workspace\AutoSaveFallbackStore;
use Drupal\canvas\AutoSave\Workspace\AutoSaveWorkspace;
use Drupal\canvas\Entity\JavaScriptComponent;
use Drupal\canvas\Workspace\WorkspaceMachineName;
use Drupal\Core\Access\CsrfRequestHeaderAccessCheck;
use Drupal\Core\Access\CsrfTokenGenerator;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\ParamConverter\ParamNotConvertedException;
use Drupal\Core\Session\SessionConfigurationInterface;
use Drupal\Core\State\StateInterface;
use Drupal\Core\Url;
use Drupal\entity_test\Entity\EntityTestMulRevPub;
use Drupal\Tests\canvas\Kernel\Traits\RequestTrait;
use Drupal\Tests\user\Traits\UserCreationTrait;
use Drupal\user\Entity\User;
use Drupal\workspaces\Entity\Workspace;
use Drupal\workspaces\WorkspaceManagerInterface;
use Drupal\workspaces\WorkspaceTrackerInterface;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\ConflictHttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/**
 * The workspace management API: list, create, activate and delete.
 *
 * @coversDefaultClass \Drupal\canvas\Controller\ApiWorkspaceController
 */
#[Group('canvas')]
#[Group('canvas_auto_save')]
final class ApiWorkspaceControllerTest extends CanvasKernelTestBase {

  use RequestTrait;
  use UserCreationTrait;

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'field',
    'entity_test',
    'path_alias',
    'canvas_test_workspace_provider',
  ];

  /**
   * An editor who may manage workspaces but is not uid 1.
   */
  private User $editor;

  protected function setUp(): void {
    parent::setUp();
    $this->installEntitySchema('path_alias');
    $this->installEntitySchema('user');
    $this->installEntitySchema('entity_test_mulrevpub');
    // The first user is uid 1 and bypasses access checks; the editor is not.
    $this->createUser([]);
    $this->editor = $this->createEditor([
      'view any workspace',
      'edit any workspace',
      'create workspace',
      'delete any workspace',
    ]);
    $this->setCurrentUser($this->editor);
  }

  /**
   * Creates a user who passes the Canvas UI access check.
   */
  private function createEditor(array $permissions): User {
    $account = $this->createUser([JavaScriptComponent::ADMIN_PERMISSION, ...$permissions]);
    self::assertInstanceOf(User::class, $account);
    return $account;
  }

  /**
   * Builds a JSON request with a session cookie and, by default, a CSRF token.
   */
  private function jsonRequest(string $method, string $uri, ?array $body = NULL, bool $with_csrf_token = TRUE): Request {
    $request = Request::create($uri, $method, server: ['CONTENT_TYPE' => 'application/json'], content: $body === NULL ? NULL : \json_encode($body, JSON_THROW_ON_ERROR));
    $session_configuration = $this->container->get(SessionConfigurationInterface::class)->getOptions($request);
    $request->cookies->set($session_configuration['name'], 'ABCD');
    if ($with_csrf_token) {
      $request->headers->set('X-CSRF-Token', $this->container->get(CsrfTokenGenerator::class)->get(CsrfRequestHeaderAccessCheck::TOKEN_KEY));
    }
    return $request;
  }

  private static function listUrl(): string {
    return Url::fromRoute('canvas.api.workspaces.list')->toString();
  }

  private static function workspaceUrl(string $route, string $workspace_id): string {
    return Url::fromRoute($route, ['workspace' => $workspace_id])->toString();
  }

  /**
   * The normalized representation the API uses for a workspace.
   */
  private static function normalized(string $id, string $label, bool $is_active, int $pending = 0, bool $can_delete = TRUE, bool $can_publish = TRUE): array {
    return [
      'id' => $id,
      'label' => $label,
      'isDefault' => $id === AutoSaveWorkspace::ID,
      'isActive' => $is_active,
      'pendingChangesCount' => $pending,
      'access' => ['delete' => $can_delete, 'publish' => $can_publish],
    ];
  }

  private function trackedRevisionCount(string $workspace_id, string $entity_id): int {
    $tracked = $this->container->get(WorkspaceTrackerInterface::class)
      ->getTrackedEntities($workspace_id, 'entity_test_mulrevpub', [$entity_id]);
    return \count($tracked['entity_test_mulrevpub'] ?? []);
  }

  /**
   * @legacy-covers \Drupal\canvas\Controller\ApiWorkspaceController::list
   */
  public function testList(): void {
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    // Sub-workspaces can't be published, so the UI never lists them.
    Workspace::create(['id' => 'child', 'label' => 'Child', 'parent' => 'campaign'])->save();
    // A workspace of another module's provider belongs to that module, as in
    // core's own UI, so it's not listed.
    Workspace::create(['id' => 'foreign', 'label' => 'Foreign', 'provider' => 'canvas_test_foreign'])->save();
    // The workspace is stored with its provider and the editor may view it, so
    // only the provider check keeps it out of the list.
    $foreign = Workspace::load('foreign');
    self::assertInstanceOf(Workspace::class, $foreign);
    self::assertSame('canvas_test_foreign', $foreign->get('provider')->value);
    self::assertTrue($foreign->access('view', $this->editor));

    $response = $this->request($this->jsonRequest('GET', self::listUrl(), with_csrf_token: FALSE));
    self::assertSame(Response::HTTP_OK, $response->getStatusCode());
    // The list has no defined order, so compare it sorted by ID.
    $data = self::decodeResponse($response);
    \usort($data['data'], static fn (array $a, array $b): int => \strcmp($a['id'], $b['id']));
    self::assertSame([
      'data' => [
        self::normalized('campaign', 'Campaign', FALSE),
        // Main can't be deleted, by anyone.
        self::normalized(AutoSaveWorkspace::ID, AutoSaveWorkspace::LABEL, FALSE, can_delete: FALSE),
      ],
      'activeWorkspaceId' => NULL,
      'canCreate' => TRUE,
    ], $data);

    // Only workspaces the user may view are listed. Main is owned by uid 1.
    $viewer = $this->createEditor(['view own workspace']);
    Workspace::create(['id' => 'mine', 'label' => 'Mine', 'uid' => $viewer->id()])->save();
    $this->setCurrentUser($viewer);
    $response = $this->request($this->jsonRequest('GET', self::listUrl(), with_csrf_token: FALSE));
    $data = self::decodeResponse($response);
    self::assertSame([AutoSaveWorkspace::ID, 'mine'], \array_column($data['data'], 'id'));
    self::assertSame(['delete' => FALSE, 'publish' => FALSE], $data['data'][1]['access']);
    self::assertFalse($data['canCreate']);
    $this->setCurrentUser($this->editor);

    // The active workspace is flagged.
    $this->request($this->jsonRequest('POST', self::workspaceUrl('canvas.api.workspaces.activate', 'campaign'), []));
    $data = self::decodeResponse($this->request($this->jsonRequest('GET', self::listUrl(), with_csrf_token: FALSE)));
    self::assertSame('campaign', $data['activeWorkspaceId']);
    $active_flags = \array_column($data['data'], 'isActive', 'id');
    \ksort($active_flags);
    self::assertSame(['campaign' => TRUE, AutoSaveWorkspace::ID => FALSE, 'mine' => FALSE], $active_flags);
    $this->container->get(WorkspaceManagerInterface::class)->switchToLive();
  }

  /**
   * @legacy-covers \Drupal\canvas\Controller\ApiWorkspaceController::create
   */
  public function testCreate(): void {
    try {
      $this->request($this->jsonRequest('POST', self::listUrl(), ['label' => 'Campaign'], with_csrf_token: FALSE));
      self::fail('A POST without a CSRF token must be refused.');
    }
    catch (AccessDeniedHttpException $e) {
      self::assertSame('X-CSRF-Token request header is missing', $e->getMessage());
    }

    try {
      $this->request($this->jsonRequest('POST', self::listUrl(), ['label' => '  ']));
      self::fail('An empty label must be refused.');
    }
    catch (BadRequestHttpException $e) {
      self::assertSame('A non-empty "label" is required.', $e->getMessage());
    }

    $this->setCurrentUser($this->createEditor(['view any workspace']));
    try {
      $this->request($this->jsonRequest('POST', self::listUrl(), ['label' => 'Campaign']));
      self::fail('A user without "create workspace" must be refused.');
    }
    catch (AccessDeniedHttpException $e) {
      self::assertSame('You do not have permission to create workspaces.', $e->getMessage());
    }
    $this->setCurrentUser($this->editor);

    // The machine name is derived from the label.
    $response = $this->request($this->jsonRequest('POST', self::listUrl(), ['label' => 'Spring Campaign!']));
    self::assertSame(Response::HTTP_CREATED, $response->getStatusCode());
    self::assertSame(self::normalized('spring_campaign', 'Spring Campaign!', FALSE), self::decodeResponse($response));
    $workspace = Workspace::load('spring_campaign');
    self::assertNotNull($workspace);
    self::assertSame($this->editor->id(), $workspace->getOwnerId());

    // A duplicate label gets a unique suffix; a leading digit gets a prefix.
    $response = $this->request($this->jsonRequest('POST', self::listUrl(), ['label' => 'Spring Campaign!']));
    self::assertSame('spring_campaign_1', self::decodeResponse($response)['id']);
    $response = $this->request($this->jsonRequest('POST', self::listUrl(), ['label' => '2026 launch']));
    self::assertSame('workspace_2026_launch', self::decodeResponse($response)['id']);
    // Nothing of the label may survive transliteration.
    $response = $this->request($this->jsonRequest('POST', self::listUrl(), ['label' => '!!!']));
    self::assertSame('workspace', self::decodeResponse($response)['id']);

    // IDs fit the per-workspace key-value collection name; a suffix shortens
    // the base rather than exceeding the limit.
    // @see \Drupal\canvas\AutoSave\Workspace\AutoSaveFallbackStore::MAX_WORKSPACE_ID_LENGTH
    $long_label = \str_repeat('a', WorkspaceMachineName::MAX_LENGTH + 20);
    $response = $this->request($this->jsonRequest('POST', self::listUrl(), ['label' => $long_label]));
    self::assertSame(\str_repeat('a', WorkspaceMachineName::MAX_LENGTH), self::decodeResponse($response)['id']);
    $response = $this->request($this->jsonRequest('POST', self::listUrl(), ['label' => $long_label]));
    self::assertSame(\str_repeat('a', WorkspaceMachineName::MAX_LENGTH - 2) . '_1', self::decodeResponse($response)['id']);
    // The truncated `_1` ID no longer starts with the full-length base, and
    // must still count as taken.
    $response = $this->request($this->jsonRequest('POST', self::listUrl(), ['label' => $long_label]));
    self::assertSame(\str_repeat('a', WorkspaceMachineName::MAX_LENGTH - 2) . '_2', self::decodeResponse($response)['id']);

    // Core reserves the ID of a deleted workspace until cron has purged its
    // revisions, so recreating one under the same label meanwhile gets a
    // suffix instead of a validation error.
    // @see \Drupal\workspaces\Plugin\Validation\Constraint\DeletedWorkspaceConstraintValidator
    $this->container->get(StateInterface::class)->set('workspace.deleted', ['summer' => 'summer']);
    $response = $this->request($this->jsonRequest('POST', self::listUrl(), ['label' => 'Summer']));
    self::assertSame('summer_1', self::decodeResponse($response)['id']);
  }

  /**
   * @legacy-covers \Drupal\canvas\Controller\ApiWorkspaceController::activate
   */
  public function testActivate(): void {
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    /** @var \Drupal\workspaces\WorkspaceManagerInterface $workspace_manager */
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);
    self::assertFalse($workspace_manager->hasActiveWorkspace());

    $response = $this->request($this->jsonRequest('POST', self::workspaceUrl('canvas.api.workspaces.activate', 'campaign'), []));
    self::assertSame(Response::HTTP_OK, $response->getStatusCode());
    self::assertSame(self::normalized('campaign', 'Campaign', TRUE), self::decodeResponse($response));
    self::assertSame('campaign', $workspace_manager->getActiveWorkspace()?->id());
    $session = $this->container->get('session');
    self::assertSame('campaign', $session->get('active_workspace_id'));

    // Main is never stored in the session: choosing it clears the session
    // workspace, so the user is in Live outside the Canvas editor.
    // @see \Drupal\canvas\Workspace\CanvasMainWorkspaceNegotiator
    $response = $this->request($this->jsonRequest('POST', self::workspaceUrl('canvas.api.workspaces.activate', AutoSaveWorkspace::ID), []));
    self::assertSame(Response::HTTP_OK, $response->getStatusCode());
    self::assertSame(self::normalized(AutoSaveWorkspace::ID, AutoSaveWorkspace::LABEL, TRUE, can_delete: FALSE), self::decodeResponse($response));
    self::assertNull($session->get('active_workspace_id'));
    self::assertFalse($workspace_manager->hasActiveWorkspace());

    // Viewing is the bar for switching.
    $this->setCurrentUser($this->createEditor(['view own workspace']));
    try {
      $this->request($this->jsonRequest('POST', self::workspaceUrl('canvas.api.workspaces.activate', 'campaign'), []));
      self::fail('Activating a workspace the user may not view must be refused.');
    }
    catch (AccessDeniedHttpException $e) {
      self::assertSame('You do not have permission to switch to this workspace.', $e->getMessage());
    }
    self::assertFalse($workspace_manager->hasActiveWorkspace());

    // An unknown ID in the URL is a 404: the kernel's exception event turns
    // the failed param conversion into one, and this test bypasses it.
    // @see \Drupal\Core\Routing\Enhancer\ParamConversionEnhancer::onException()
    try {
      $this->request($this->jsonRequest('POST', self::workspaceUrl('canvas.api.workspaces.activate', 'nope'), []));
      self::fail('Activating an unknown workspace must be a 404.');
    }
    catch (ParamNotConvertedException) {
    }
  }

  /**
   * @legacy-covers \Drupal\canvas\Controller\ApiWorkspaceController::delete
   */
  public function testDelete(): void {
    // Main is permanent: its workspace provider forbids deleting it.
    // @see \Drupal\canvas\Workspace\CanvasMainWorkspaceProvider::checkAccess()
    try {
      $this->request($this->jsonRequest('DELETE', self::workspaceUrl('canvas.api.workspaces.delete', AutoSaveWorkspace::ID)));
      self::fail('Deleting Main must be refused.');
    }
    catch (AccessDeniedHttpException $e) {
      self::assertSame('You do not have permission to delete this workspace.', $e->getMessage());
    }
    self::assertNotNull(Workspace::load(AutoSaveWorkspace::ID));

    // Deleting a named workspace discards its staged work and, when it is the
    // active one, drops the session back to Live.
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    $entity = EntityTestMulRevPub::create(['name' => 'live', 'status' => TRUE]);
    $entity->save();
    $entity_id = (string) $entity->id();
    /** @var \Drupal\workspaces\WorkspaceManagerInterface $workspace_manager */
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);
    $auto_save_manager = $this->container->get(AutoSaveManager::class);
    \assert($auto_save_manager instanceof AutoSaveManager);
    $store = $this->container->get(AutoSaveFallbackStore::class);
    $workspace_manager->executeInWorkspace('campaign', static function () use ($entity, $auto_save_manager): void {
      $draft = clone $entity;
      $draft->set('name', 'campaign draft');
      $auto_save_manager->saveEntity($draft);
    });
    self::assertSame(1, $this->trackedRevisionCount('campaign', $entity_id));
    self::assertNotSame([], $store->getMetadata('campaign', AutoSaveFallbackStore::targetKey($entity)));
    $this->request($this->jsonRequest('POST', self::workspaceUrl('canvas.api.workspaces.activate', 'campaign'), []));
    self::assertSame('campaign', $workspace_manager->getActiveWorkspace()?->id());
    $data = self::decodeResponse($this->request($this->jsonRequest('GET', self::listUrl(), with_csrf_token: FALSE)));
    self::assertSame(1, \array_column($data['data'], 'pendingChangesCount', 'id')['campaign']);

    $response = $this->request($this->jsonRequest('DELETE', self::workspaceUrl('canvas.api.workspaces.delete', 'campaign')));
    self::assertSame(Response::HTTP_NO_CONTENT, $response->getStatusCode());
    self::assertNull(Workspace::load('campaign'));
    self::assertFalse($workspace_manager->hasActiveWorkspace(), 'The session falls back to Live.');
    self::assertSame(0, $this->trackedRevisionCount('campaign', $entity_id));
    self::assertSame([], $store->getAllDrafts('campaign'));
    self::assertSame([], $store->getMetadata('campaign', AutoSaveFallbackStore::targetKey($entity)));
    $live = $this->container->get(EntityTypeManagerInterface::class)->getStorage('entity_test_mulrevpub')->loadUnchanged($entity_id);
    self::assertInstanceOf(EntityTestMulRevPub::class, $live);
    self::assertSame('live', $live->get('name')->value, 'Live is untouched.');

    // Core forbids deleting a workspace with child workspaces, which only core's
    // UI can create. The refusal leaves the session in it.
    Workspace::create(['id' => 'parent', 'label' => 'Parent'])->save();
    Workspace::create(['id' => 'parent_child', 'label' => 'Child', 'parent' => 'parent'])->save();
    $this->request($this->jsonRequest('POST', self::workspaceUrl('canvas.api.workspaces.activate', 'parent'), []));
    try {
      $this->request($this->jsonRequest('DELETE', self::workspaceUrl('canvas.api.workspaces.delete', 'parent')));
      self::fail('Deleting a workspace with child workspaces must be refused.');
    }
    catch (ConflictHttpException $e) {
      self::assertSame('The Parent workspace can not be deleted because it has child workspaces.', $e->getMessage());
    }
    self::assertNotNull(Workspace::load('parent'));
    self::assertSame('parent', $workspace_manager->getActiveWorkspace()->id());
    $workspace_manager->switchToLive();

    // A workspace outside the Canvas flow is a 404 on both routes that take
    // a workspace: the API does not reveal it. The 404 has the same cause
    // as an unknown ID, failed param conversion. The kernel's exception
    // event, bypassed here, gives both the same empty response body.
    // @see \Drupal\Core\Routing\Enhancer\ParamConversionEnhancer::onException()
    Workspace::create(['id' => 'foreign', 'label' => 'Foreign', 'provider' => 'canvas_test_foreign'])->save();
    // The workspace is stored with its provider and the editor may view and
    // delete it. Only the provider check can refuse it.
    $foreign = Workspace::load('foreign');
    self::assertInstanceOf(Workspace::class, $foreign);
    self::assertSame('canvas_test_foreign', $foreign->get('provider')->value);
    self::assertTrue($foreign->access('view', $this->editor));
    self::assertTrue($foreign->access('delete', $this->editor));
    foreach (['POST' => 'canvas.api.workspaces.activate', 'DELETE' => 'canvas.api.workspaces.delete'] as $method => $route) {
      foreach (['foreign', 'parent_child'] as $workspace_id) {
        try {
          $this->request($this->jsonRequest($method, self::workspaceUrl($route, $workspace_id), $method === 'POST' ? [] : NULL));
          self::fail(\sprintf('%s %s must be a 404.', $method, $workspace_id));
        }
        catch (NotFoundHttpException $e) {
          self::assertInstanceOf(ParamNotConvertedException::class, $e->getPrevious());
        }
      }
    }
    self::assertNotNull(Workspace::load('foreign'));
    self::assertNotNull(Workspace::load('parent_child'));
    self::assertFalse($workspace_manager->hasActiveWorkspace());

    // Deleting needs delete access.
    Workspace::create(['id' => 'other', 'label' => 'Other'])->save();
    $this->setCurrentUser($this->createEditor(['view any workspace']));
    try {
      $this->request($this->jsonRequest('DELETE', self::workspaceUrl('canvas.api.workspaces.delete', 'other')));
      self::fail('Deleting without delete access must be refused.');
    }
    catch (AccessDeniedHttpException $e) {
      self::assertSame('You do not have permission to delete this workspace.', $e->getMessage());
    }
    self::assertNotNull(Workspace::load('other'));

    // An unknown ID in the URL is a 404: the kernel's exception event turns
    // the failed param conversion into one, and this test bypasses it.
    // @see \Drupal\Core\Routing\Enhancer\ParamConversionEnhancer::onException()
    try {
      $this->request($this->jsonRequest('DELETE', self::workspaceUrl('canvas.api.workspaces.delete', 'nope')));
      self::fail('Deleting an unknown workspace must be a 404.');
    }
    catch (ParamNotConvertedException) {
    }
  }

}
