<?php

declare(strict_types=1);

namespace Drupal\canvas\Workspace;

use Drupal\canvas\AutoSave\Workspace\AutoSaveWorkspace;
use Drupal\canvas\EventSubscriber\WorkspaceRequestSubscriber;
use Drupal\Core\Config\ConfigFactoryInterface;
use Drupal\Core\Session\AccountInterface;
use Drupal\workspaces\Negotiator\WorkspaceIdNegotiatorInterface;
use Drupal\workspaces\Negotiator\WorkspaceNegotiatorInterface;
use Drupal\workspaces\WorkspaceInterface;
use Symfony\Component\HttpFoundation\Request;

/**
 * Makes Main the active workspace of a Canvas editor request.
 *
 * Runs after core's negotiators, so a workspace the session holds wins. Main
 * is negotiated per request and never stored: outside the Canvas editor the
 * same session is in Live.
 *
 * Registered only when the Workspaces module is installed.
 *
 * @see \Drupal\canvas\CanvasServiceProvider::register()
 * @see \Drupal\canvas\Workspace\CanvasMainWorkspaceProvider::checkAccess()
 */
final class CanvasMainWorkspaceNegotiator implements WorkspaceNegotiatorInterface, WorkspaceIdNegotiatorInterface {

  public function __construct(
    private readonly AccountInterface $currentUser,
    private readonly ConfigFactoryInterface $configFactory,
  ) {}

  /**
   * {@inheritdoc}
   */
  public function applies(Request $request): bool {
    return $this->currentUser->isAuthenticated() && $this->isEditorRequest($request);
  }

  /**
   * {@inheritdoc}
   */
  public function getActiveWorkspaceId(Request $request): string {
    return AutoSaveWorkspace::ID;
  }

  /**
   * {@inheritdoc}
   */
  public function setActiveWorkspace(WorkspaceInterface $workspace): void {
    // Nothing to store: Main is negotiated from the request path.
  }

  /**
   * {@inheritdoc}
   */
  public function unsetActiveWorkspace(): void {
    // Nothing to remove: Main is negotiated from the request path.
  }

  /**
   * Whether the request is for the Canvas editor or its HTTP API.
   *
   * Decided from the path and the request headers: core negotiates the active
   * workspace before routing, so no route match exists yet. The headless
   * content API is not part of the editor, and neither is a request that names
   * Live in the X-Canvas-Workspace header, as external clients do.
   *
   * @see \Drupal\workspaces\EventSubscriber\WorkspaceRequestSubscriber::onKernelRequest()
   * @see \Drupal\canvas\EventSubscriber\CanvasRouteOptionsEventSubscriber::redirectCanvasToUnprefixedPath()
   */
  public function isEditorRequest(?Request $request): bool {
    if ($request === NULL) {
      return FALSE;
    }
    if (!\preg_match('#^(?:/(?<prefix>[^/]+))?/canvas(?<rest>/.*)?$#', $request->getPathInfo(), $matches, PREG_UNMATCHED_AS_NULL)) {
      return FALSE;
    }
    if (\str_starts_with($matches['rest'] ?? '', '/content-api')) {
      return FALSE;
    }
    if ($request->headers->get(WorkspaceRequestSubscriber::HEADER) === WorkspaceRequestSubscriber::LIVE) {
      return FALSE;
    }
    if ($matches['prefix'] === NULL) {
      return TRUE;
    }
    // A leading segment is only accepted when it is a URL language prefix.
    // The config is empty when the Language module is not installed.
    $negotiation = $this->configFactory->get('language.negotiation');
    return $negotiation->get('url.source') === 'path_prefix'
      && \in_array($matches['prefix'], $negotiation->get('url.prefixes') ?? [], TRUE);
  }

}
