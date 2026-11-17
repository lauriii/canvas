<?php

declare(strict_types=1);

namespace Drupal\canvas\Workspace;

use Drupal\canvas\Access\CanvasUiAccessCheck;
use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave;
use Drupal\Core\Access\AccessResult;
use Drupal\Core\Access\AccessResultInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Session\AccountInterface;
use Drupal\workspaces\Provider\WorkspaceProviderBase;
use Drupal\workspaces\WorkspaceInformationInterface;
use Drupal\workspaces\WorkspaceInterface;
use Drupal\workspaces\WorkspaceManagerInterface;
use Drupal\workspaces\WorkspaceTrackerInterface;
use Symfony\Component\HttpFoundation\RequestStack;

/**
 * The workspace provider of the Main workspace.
 *
 * Main belongs to the Canvas editor. Core lists only workspaces of its
 * default provider on the workspace listing page, in the parent selector and
 * in the switcher form, so Main appears in none of them. Main can only be
 * viewed, and so only be active, in a Canvas editor request or during a
 * Canvas bookkeeping switch: a session that holds Main is in Live everywhere
 * else.
 *
 * Main replaces the 1.x auto-save store, so Canvas access governs it and no
 * core workspace permission is needed to use it:
 * - `view`: every user who may use the Canvas UI, in a Canvas editor request.
 *   Anyone else is in Live there, as outside the editor.
 * - `publish`: the "publish auto-saves" permission.
 * - `delete`: nobody.
 * - Every other operation, such as `update` for core's workspace edit form,
 *   is core's.
 * Core's workspace permissions grant `view`, `update` and `publish` on Main
 * as on any workspace. Named workspaces use core's default provider, so they
 * need them.
 *
 * Registered only when the Workspaces module is installed.
 *
 * @see \Drupal\canvas\CanvasServiceProvider::register()
 * @see \Drupal\canvas\AutoSave\Workspace\AutoSaveWorkspace
 * @see \Drupal\canvas\Workspace\CanvasMainWorkspaceNegotiator
 * @see \Drupal\workspaces\WorkspaceListBuilder::getEntityListQuery()
 * @see \Drupal\workspaces\Plugin\EntityReferenceSelection\WorkspaceSelection
 */
final class CanvasMainWorkspaceProvider extends WorkspaceProviderBase {

  public const string ID = 'canvas_main';

  /**
   * Whether ::checkAccess() is checking Canvas UI access for `view`.
   */
  private bool $checkingCanvasUiAccess = FALSE;

  public function __construct(
    EntityTypeManagerInterface $entityTypeManager,
    WorkspaceManagerInterface $workspaceManager,
    WorkspaceTrackerInterface $workspaceTracker,
    WorkspaceInformationInterface $workspaceInfo,
    private readonly CanvasMainWorkspaceNegotiator $negotiator,
    private readonly RequestStack $requestStack,
    private readonly WorkspaceAutoSave $workspaceAutoSave,
    private readonly CanvasUiAccessCheck $canvasUiAccessCheck,
  ) {
    parent::__construct($entityTypeManager, $workspaceManager, $workspaceTracker, $workspaceInfo);
  }

  /**
   * {@inheritdoc}
   */
  public static function getId(): string {
    return self::ID;
  }

  /**
   * {@inheritdoc}
   */
  public function checkAccess(WorkspaceInterface $workspace, string $operation, AccountInterface $account): AccessResultInterface {
    if ($operation === 'delete') {
      return AccessResult::forbidden('The Main workspace cannot be deleted.')->addCacheableDependency($workspace);
    }
    if ($operation === 'view') {
      // Core checks view access when it negotiates the active workspace and
      // when it switches to one, so this is what keeps Main out of every
      // request that is not for the Canvas editor.
      // @see \Drupal\workspaces\WorkspaceManager::getActiveWorkspace()
      // @see \Drupal\workspaces\WorkspaceManager::doSwitchWorkspace()
      // @see \Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave::executeInWorkspaceUnchecked()
      if ($this->workspaceAutoSave->isUncheckedSwitchInto((string) $workspace->id())) {
        return AccessResult::allowed()->setCacheMaxAge(0);
      }
      // The main request decides: a sub-request, for example for an error
      // page, must not change the answer within one response.
      if (!$this->negotiator->isEditorRequest($this->requestStack->getMainRequest())) {
        return AccessResult::forbidden('The Main workspace is only available in the Canvas editor.')->addCacheContexts(['url.path']);
      }
      // Core asks while it negotiates the active workspace. The Canvas UI
      // access check checks entity access, and core's Workspaces hooks then
      // ask for the active workspace again: none is negotiated yet, which
      // neutral says.
      // @see \Drupal\workspaces\Hook\EntityAccess::entityCreateAccess()
      if ($this->checkingCanvasUiAccess) {
        return AccessResult::neutral()->setCacheMaxAge(0);
      }
      $this->checkingCanvasUiAccess = TRUE;
      try {
        $canvas_ui_access = $this->canvasUiAccessCheck->access($account);
      }
      finally {
        $this->checkingCanvasUiAccess = FALSE;
      }
      return $canvas_ui_access
        ->addCacheContexts(['url.path'])
        ->orIf(parent::checkAccess($workspace, $operation, $account));
    }
    if ($operation === 'publish') {
      // @see \Drupal\canvas\Controller\ApiAutoSaveController::post()
      return AccessResult::allowedIfHasPermission($account, AutoSaveManager::PUBLISH_PERMISSION)
        ->orIf(parent::checkAccess($workspace, $operation, $account));
    }
    return parent::checkAccess($workspace, $operation, $account);
  }

}
