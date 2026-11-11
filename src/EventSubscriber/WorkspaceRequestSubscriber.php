<?php

declare(strict_types=1);

namespace Drupal\canvas\EventSubscriber;

use Drupal\canvas\AutoSave\Workspace\AutoSaveWorkspace;
use Drupal\canvas\Workspace\WorkspaceConflictException;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Routing\RouteMatchInterface;
use Drupal\Core\Session\AccountInterface;
use Drupal\workspaces\WorkspaceManagerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\EventDispatcher\EventSubscriberInterface;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Event\RequestEvent;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;
use Symfony\Component\HttpKernel\KernelEvents;

/**
 * Validates workspace context for every mutating Canvas API request.
 *
 * Core's workspace negotiation happens per-request from the session. This is
 * fragile: another tab can switch workspaces mid-session, and deleted or
 * inaccessible workspaces fall back to Live (Main in Canvas). This subscriber
 * adds two additional guards, skipped for workspace management routes (which
 * take the workspace from the URL) and for per-user-only routes:
 *
 * - Header check: Mutating requests must include an X-Canvas-Workspace header
 *   matching the server's current staging workspace. A mismatch returns 409.
 *   Clients that omit the header (such as the CLI) bypass this check. Layout
 *   writes already use workspace-prefixed autoSave keys; this covers the rest.
 *
 * - Permission check: Named workspaces require 'update' access to write into.
 *   Core only checks 'view' for activation, so without this, anyone who can see
 *   a workspace could stage or discard changes. Main uses Canvas permissions.
 *
 * @see \Drupal\canvas\AutoSave\Workspace\AutoSaveWorkspace::stagingId()
 * @see \Drupal\canvas\Controller\AutoSaveValidateTrait::validateAutoSaves()
 * @see \Drupal\canvas\Controller\ApiAutoSaveController::post()
 */
final class WorkspaceRequestSubscriber implements EventSubscriberInterface {

  public const string HEADER = 'X-Canvas-Workspace';

  private const array MUTATING_METHODS = ['POST', 'PATCH', 'PUT', 'DELETE'];

  /**
   * Mutating routes that write only per-user data, never into a workspace.
   */
  private const array PER_USER_ROUTES = [
    'canvas.api.log_error',
    'canvas.api.notifications.read',
  ];

  public function __construct(
    private readonly RouteMatchInterface $routeMatch,
    private readonly EntityTypeManagerInterface $entityTypeManager,
    private readonly AccountInterface $currentUser,
    // NULL while a site has not yet run canvas_update_11201().
    #[Autowire(service: 'workspaces.manager')]
    private readonly ?WorkspaceManagerInterface $workspaceManager,
  ) {}

  public static function getSubscribedEvents(): array {
    // After routing and its access checks.
    // @see \Symfony\Component\HttpKernel\EventListener\RouterListener
    return [KernelEvents::REQUEST => ['onRequest', 0]];
  }

  public function onRequest(RequestEvent $event): void {
    $request = $event->getRequest();
    if ($this->workspaceManager === NULL || !$event->isMainRequest() || !$this->isMutatingCanvasApiRequest($request)) {
      return;
    }
    $staging_id = AutoSaveWorkspace::stagingId($this->workspaceManager);

    $named_id = $request->headers->get(self::HEADER);
    if ($named_id !== NULL && $named_id !== $staging_id) {
      throw $this->entityTypeManager->getStorage('workspace')->load($named_id) === NULL
        ? WorkspaceConflictException::noLongerExists($named_id)
        : WorkspaceConflictException::notActive($named_id, $staging_id);
    }

    if ($staging_id !== AutoSaveWorkspace::ID) {
      $workspace = $this->workspaceManager->getActiveWorkspace();
      if ($workspace !== NULL && !$workspace->access('update', $this->currentUser)) {
        throw new AccessDeniedHttpException(\sprintf('You do not have permission to edit the "%s" workspace.', (string) $workspace->label()));
      }
    }
  }

  private function isMutatingCanvasApiRequest(Request $request): bool {
    $route_name = $this->routeMatch->getRouteName() ?? '';
    return \in_array($request->getMethod(), self::MUTATING_METHODS, TRUE)
      && \str_starts_with($route_name, 'canvas.api.')
      && !\str_starts_with($route_name, 'canvas.api.workspaces.')
      && !\in_array($route_name, self::PER_USER_ROUTES, TRUE);
  }

}
