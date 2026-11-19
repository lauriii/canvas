<?php

declare(strict_types=1);

namespace Drupal\canvas\Controller;

use Drupal\canvas\AutoSave\Workspace\AutoSaveWorkspace;
use Drupal\canvas\Workspace\CanvasMainWorkspaceProvider;
use Drupal\canvas\Workspace\OptionalWorkspaceManagerTrait;
use Drupal\canvas\Workspace\WorkspaceMachineName;
use Drupal\canvas\Workspace\WorkspaceNormalizer;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\ParamConverter\ParamNotConvertedException;
use Drupal\Core\Session\AccountInterface;
use Drupal\workspaces\Provider\DefaultWorkspaceProvider;
use Drupal\workspaces\WorkspaceInterface;
use Drupal\workspaces\WorkspaceManagerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\ConflictHttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/**
 * Workspace management endpoints for the Canvas UI.
 *
 * Thin wrappers over core Workspaces: access goes through the workspace
 * access handler, switching through core's negotiators.
 *
 * @internal This HTTP API is intended only for the Canvas UI. These
 *   controllers and associated routes may change at any time.
 */
final class ApiWorkspaceController extends ApiControllerBase {

  use OptionalWorkspaceManagerTrait;

  public function __construct(
    private readonly EntityTypeManagerInterface $entityTypeManager,
    private readonly WorkspaceNormalizer $normalizer,
    private readonly AccountInterface $currentUser,
    private readonly WorkspaceMachineName $machineName,
    // NULL while a 1.x site has not yet run canvas_update_11201().
    #[Autowire(service: 'workspaces.manager')]
    private readonly ?WorkspaceManagerInterface $workspaceManager,
  ) {}

  /**
   * Lists the workspaces the current user may view.
   *
   * Every editor may view Main. `canCreate` says whether the user may create
   * a workspace, so the UI only offers it then.
   */
  public function list(): JsonResponse {
    $storage = $this->entityTypeManager->getStorage('workspace');
    $active_id = $this->normalizer->activeWorkspaceId();
    $data = [];
    foreach ($storage->loadMultiple() as $workspace) {
      \assert($workspace instanceof WorkspaceInterface);
      if (!$workspace->access('view', $this->currentUser)) {
        continue;
      }
      if (!self::isInCanvasFlow($workspace)) {
        continue;
      }
      $data[] = $this->normalizer->normalize($workspace, $active_id);
    }
    return new JsonResponse(data: [
      'data' => $data,
      'activeWorkspaceId' => $active_id,
      'canCreate' => $this->entityTypeManager->getAccessControlHandler('workspace')->createAccess(NULL, $this->currentUser),
    ], status: Response::HTTP_OK);
  }

  /**
   * Creates a workspace.
   */
  public function create(Request $request): JsonResponse {
    $body = \json_decode($request->getContent(), TRUE);
    $label = \is_array($body) ? \trim((string) ($body['label'] ?? '')) : '';
    if ($label === '') {
      throw new BadRequestHttpException('A non-empty "label" is required.');
    }
    $storage = $this->entityTypeManager->getStorage('workspace');
    $access = $this->entityTypeManager->getAccessControlHandler('workspace')->createAccess(NULL, $this->currentUser, [], TRUE);
    if (!$access->isAllowed()) {
      throw new AccessDeniedHttpException('You do not have permission to create workspaces.');
    }
    $id = $this->machineName->fromLabel($label);
    $workspace = $storage->create([
      'id' => $id,
      'label' => $label,
      'uid' => $this->currentUser->id(),
    ]);
    \assert($workspace instanceof WorkspaceInterface);
    $violations = $workspace->validate();
    if ($violations->count() > 0) {
      $messages = \array_map(
        static fn ($v): string => (string) $v->getMessage(),
        \iterator_to_array($violations)
      );
      throw new BadRequestHttpException(\implode('; ', $messages));
    }
    $workspace->save();
    return new JsonResponse(data: $this->normalizer->normalize($workspace, $this->normalizer->activeWorkspaceId()), status: Response::HTTP_CREATED);
  }

  /**
   * Deletes a workspace, discarding its staged work.
   *
   * Main is permanent: its workspace provider forbids deleting it, so that's a
   * 403 like any other refused delete. A workspace with child workspaces is a
   * 409, as core forbids deleting it.
   *
   * @see \Drupal\canvas\Workspace\CanvasMainWorkspaceProvider::checkAccess()
   */
  public function delete(WorkspaceInterface $workspace): JsonResponse {
    self::assertInCanvasFlow($workspace);
    if (!$workspace->access('delete', $this->currentUser)) {
      throw new AccessDeniedHttpException('You do not have permission to delete this workspace.');
    }
    // Core refuses with an exception in Workspace::preDelete(), which would be
    // a 500 after the session had already switched to Live. Child workspaces
    // can only be created outside Canvas, for example in core's workspace UI.
    $has_children = (bool) $this->entityTypeManager->getStorage('workspace')->getQuery()
      ->accessCheck(FALSE)
      ->condition('parent', $workspace->id())
      ->count()
      ->execute();
    if ($has_children) {
      throw new ConflictHttpException(\sprintf('The %s workspace can not be deleted because it has child workspaces.', $workspace->label()));
    }
    $wm = $this->workspaceManager();
    if ($wm->getActiveWorkspace()?->id() === $workspace->id()) {
      $wm->switchToLive();
    }
    $workspace->delete();
    return new JsonResponse(status: Response::HTTP_NO_CONTENT, data: NULL);
  }

  /**
   * Activates a workspace for the current user.
   *
   * A named workspace is stored in the session, so it stays active outside
   * the Canvas editor. Main is never stored: choosing it clears the session
   * workspace, and Main is then negotiated for Canvas editor requests only.
   *
   * @see \Drupal\canvas\Workspace\CanvasMainWorkspaceNegotiator
   */
  public function activate(WorkspaceInterface $workspace): JsonResponse {
    self::assertInCanvasFlow($workspace);
    if (!$workspace->access('view', $this->currentUser)) {
      throw new AccessDeniedHttpException('You do not have permission to switch to this workspace.');
    }
    $wm = $this->workspaceManager();
    if ((string) $workspace->id() === AutoSaveWorkspace::ID) {
      $wm->switchToLive();
    }
    else {
      $wm->setActiveWorkspace($workspace);
    }
    return new JsonResponse(data: $this->normalizer->normalize($workspace, (string) $workspace->id()), status: Response::HTTP_OK);
  }

  /**
   * Whether the workspace is part of the Canvas editing flow.
   *
   * Two kinds of workspace are in the flow: Main, which Canvas owns, and
   * top-level workspaces of core's default provider, which Canvas creates
   * and publishes. Everything else is out. Sub-workspaces can't be
   * published, and a workspace of another module's provider belongs to that
   * module. Core keeps both out of its own UI for the same reasons.
   *
   * @see \Drupal\workspaces\WorkspaceListBuilder::getEntityListQuery()
   */
  private static function isInCanvasFlow(WorkspaceInterface $workspace): bool {
    if ($workspace->hasParent()) {
      return FALSE;
    }
    $provider_ids = [
      DefaultWorkspaceProvider::getId(),
      CanvasMainWorkspaceProvider::ID,
    ];
    return \in_array($workspace->get('provider')->value, $provider_ids, TRUE);
  }

  /**
   * Refuses a workspace outside the Canvas flow with a 404, as if unknown.
   */
  private static function assertInCanvasFlow(WorkspaceInterface $workspace): void {
    if (!self::isInCanvasFlow($workspace)) {
      // The same 404 as for an unknown workspace ID: an empty response body.
      // The API does not reveal a workspace it does not list.
      // @see \Drupal\canvas\EventSubscriber\ApiExceptionSubscriber::onException()
      throw new NotFoundHttpException(previous: new ParamNotConvertedException());
    }
  }

}
