<?php

declare(strict_types=1);

namespace Drupal\canvas\Workspace;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\Core\Database\Connection;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Session\AccountInterface;
use Drupal\workspaces\WorkspaceAccessException;
use Drupal\workspaces\WorkspaceInterface;
use Drupal\workspaces\WorkspaceManagerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * Publishes a workspace through core workspace publish, atomically.
 *
 * Core's transaction only covers promoting revisions. This wraps the whole
 * publish, including the pre-publish subscribers that apply staged config,
 * so a failed promotion rolls everything back. The pre-publish subscriber
 * saves the config fallback drafts only while ::isActiveTransaction() is
 * TRUE, and refuses any other publish of a workspace that holds them.
 *
 * @internal
 *
 * @see \Drupal\canvas\EventSubscriber\AutoSave\AutoSaveWorkspacePublishSubscriber
 * @see \Drupal\workspaces\WorkspacePublisher::publish()
 */
final class CanvasWorkspacePublisher {

  use OptionalWorkspaceManagerTrait;

  /**
   * Whether ::publish() is running, with its transaction open.
   */
  private bool $transactionActive = FALSE;

  public function __construct(
    private readonly Connection $database,
    private readonly EntityTypeManagerInterface $entityTypeManager,
    private readonly AutoSaveManager $autoSaveManager,
    private readonly AccountInterface $currentUser,
    // NULL while a 1.x site has not yet run canvas_update_11201().
    #[Autowire(service: 'workspaces.manager')]
    private readonly ?WorkspaceManagerInterface $workspaceManager,
  ) {}

  /**
   * Publishes a workspace.
   *
   * Only checks the current user's `publish` access to the workspace. Its
   * contents are checked by the pre-publish subscriber. To publish as another
   * account, such as from Drush, switch to it first with
   * \Drupal\Core\Session\AccountSwitcherInterface.
   *
   * @param string $workspace_id
   *   The workspace to publish.
   *
   * @return int
   *   The number of pending changes published.
   *
   * @throws \Drupal\workspaces\WorkspaceAccessException
   *   When the current user may not publish the workspace.
   * @throws \Drupal\canvas\Workspace\WorkspacePublishValidationException
   *   When a tracked item fails validation or update access.
   * @throws \Drupal\workspaces\WorkspacePublishException
   *   When core or a pre-publish subscriber refuses the publish.
   * @throws \Exception
   *   Anything thrown by the entity saves and hooks publishing runs.
   *
   * @see \Drupal\canvas\EventSubscriber\AutoSave\AutoSaveWorkspacePublishSubscriber::onPrePublish()
   * @see \Drupal\canvas\EventSubscriber\AutoSave\AutoSaveWorkspacePublishSubscriber::validateStagedConfigTranslations()
   */
  public function publish(string $workspace_id): int {
    $workspace = $this->entityTypeManager->getStorage('workspace')->load($workspace_id);
    \assert($workspace instanceof WorkspaceInterface);
    if (!$workspace->access('publish', $this->currentUser)) {
      throw new WorkspaceAccessException(\sprintf('You do not have permission to publish the "%s" workspace.', $workspace_id));
    }

    $wm = $this->workspaceManager();
    $previous_workspace = $wm->getActiveWorkspace();
    $transaction = $this->database->startTransaction();
    $this->transactionActive = TRUE;
    try {
      $published_count = $wm->executeInWorkspace($workspace_id, function () use ($workspace): int {
        // @todo Workspaces MR 22: count what the pending list shows once it decides how translations are listed; this counts every row, including non-default translations the list hides. https://git.drupalcode.org/project/canvas/-/work_items/3592309
        $count = \count($this->autoSaveManager->getAllAutoSaveList(with_entities: FALSE, with_conflicts: FALSE));
        $workspace->publish();
        return $count;
      });
      $transaction->commitOrRelease();
    }
    catch (\Throwable $e) {
      $transaction->rollBack();
      // Core only switches back after the callback returns, so a refused
      // publish from Live or another workspace would leave this one active.
      // @see \Drupal\workspaces\WorkspaceManager::executeInWorkspace()
      if ($wm->getActiveWorkspace()?->id() === $workspace_id && $previous_workspace?->id() !== $workspace_id) {
        $previous_workspace === NULL ? $wm->switchToLive() : $wm->setActiveWorkspace($previous_workspace);
      }
      throw $e;
    }
    finally {
      $this->transactionActive = FALSE;
    }

    // Publishing deletes named workspaces; don't leave the session pointing
    // at a dead ID.
    // @todo Workspaces MR 13: no more "publishing deletes named workspaces" will make this block redundant and it will need to be deleted. See https://git.drupalcode.org/project/canvas/-/work_items/3592245
    if ($this->entityTypeManager->getStorage('workspace')->load($workspace_id) === NULL
      && $wm->getActiveWorkspace()?->id() === $workspace_id) {
      $wm->switchToLive();
    }
    return $published_count;
  }

  /**
   * Whether a publish is running inside this publisher's transaction.
   *
   * Core dispatches WorkspacePrePublishEvent before it opens its own
   * transaction, so a subscriber that writes there is rolled back only when
   * this is TRUE.
   *
   * @see \Drupal\canvas\EventSubscriber\AutoSave\AutoSaveWorkspacePublishSubscriber::onPrePublish()
   */
  public function isActiveTransaction(): bool {
    return $this->transactionActive;
  }

}
