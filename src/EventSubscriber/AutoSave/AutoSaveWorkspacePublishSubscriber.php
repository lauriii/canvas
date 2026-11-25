<?php

declare(strict_types=1);

namespace Drupal\canvas\EventSubscriber\AutoSave;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave;
use Drupal\canvas\Controller\ApiAutoSaveController;
use Drupal\canvas\Controller\ErrorCodesEnum;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\ComponentTreeConfigEntityBase;
use Drupal\canvas\Entity\EntityConstraintViolationList;
use Drupal\canvas\Entity\Page;
use Drupal\canvas\Entity\StagedLanguageConfigOverride;
use Drupal\canvas\Exception\Workspace\WorkspacePublishValidationException;
use Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent;
use Drupal\canvas\Plugin\Validation\Constraint\AutoSaveEntityConflictConstraint;
use Drupal\canvas\Workspace\CanvasWorkspacePublisher;
use Drupal\Core\Access\AccessResultInterface;
use Drupal\Core\Config\ConfigManagerInterface;
use Drupal\Core\Config\Entity\ConfigEntityInterface;
use Drupal\Core\Entity\ContentEntityInterface;
use Drupal\Core\Entity\EntityInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Extension\ModuleHandlerInterface;
use Drupal\Core\Render\Component\Exception\ComponentNotFoundException;
use Drupal\Core\Session\AccountInterface;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Drupal\workspaces\Event\WorkspacePostPublishEvent;
use Drupal\workspaces\Event\WorkspacePrePublishEvent;
use Symfony\Component\EventDispatcher\EventSubscriberInterface;
use Symfony\Component\Validator\ConstraintViolation;
use Symfony\Component\Validator\ConstraintViolationList;
use Symfony\Component\Validator\ConstraintViolationListInterface;

/**
 * Validates, stages and finalizes workspace publishes for Canvas.
 *
 * Pre-publish: validates every pending change, then stages the fallback
 * drafts. The config fallback drafts are saved to Live only while the publish
 * runs in CanvasWorkspacePublisher's transaction; any other publish of a
 * workspace that holds them is refused.
 *
 * Post-publish: clears the workspace's Canvas staging stores.
 *
 * Other gates (e.g. the canvas_workflows review gate) are separate
 * subscribers.
 *
 * @see \Drupal\canvas\Workspace\CanvasWorkspacePublisher
 * @see \Drupal\workspaces\WorkspacePublisher::publish()
 * @see \Drupal\canvas\AutoSave\AutoSaveManager::getUnresolvedConflictForEntity()
 */
final class AutoSaveWorkspacePublishSubscriber implements EventSubscriberInterface {

  public function __construct(
    private readonly WorkspaceAutoSave $workspaceAutoSave,
    private readonly AutoSaveManager $autoSaveManager,
    private readonly AccountInterface $currentUser,
    private readonly ModuleHandlerInterface $moduleHandler,
    private readonly ConfigManagerInterface $configManager,
    private readonly CanvasWorkspacePublisher $canvasPublisher,
    private readonly EntityTypeManagerInterface $entityTypeManager,
  ) {}

  /**
   * The reason a publish outside CanvasWorkspacePublisher is refused.
   *
   * Core reports it as the message of its WorkspacePublishException.
   */
  public static function configDraftsOutsideTransactionReason(): TranslatableMarkup {
    return new TranslatableMarkup('This workspace has unpublished configuration changes made in Drupal Canvas. Publish it from Drupal Canvas.');
  }

  public static function getSubscribedEvents(): array {
    return [
      // After every other listener, such as content_moderation's at 0, so a
      // publish one of them stopped stages nothing.
      WorkspacePrePublishEvent::class => ['onPrePublish', -100],
      // After core's association cleanup (-500), so the caches cleared here
      // are not rebuilt from tracking rows core is about to remove.
      // @see \Drupal\workspaces\WorkspaceTracker::getSubscribedEvents()
      WorkspacePostPublishEvent::class => ['onPostPublish', -600],
    ];
  }

  /**
   * Validates every pending change, then stages the fallback drafts.
   *
   * Each item gets an update access check, then validation: entity validation
   * plus recorded form violations for content, typed data for config. A
   * config draft whose Live copy changed after the draft was started is
   * refused. While `canvas_dev_cd` is installed, a Page draft with an
   * unresolved external edit conflict is refused. Once all items pass, the
   * config fallback drafts are saved to Live.
   *
   * Core dispatches this event before opening its publish transaction, so
   * only a publish running in CanvasWorkspacePublisher's transaction rolls
   * those saves back when core fails. Outside it, a workspace that holds
   * config fallback drafts is refused before anything is written; one that
   * holds none publishes as core does. A rejected content draft can't be
   * staged this late, since core already captured the revisions to promote,
   * so it blocks the publish until re-saved or discarded.
   *
   * Core dispatches this event for every publish surface (API, Workspaces UI,
   * Drush, cron), so publishing outside Canvas can't skip the conflict check.
   * Access is checked as the current user, so a publish by a user without
   * update access, such as Drush or cron, is refused while the workspace holds
   * any Canvas draft.
   *
   * @throws \Drupal\canvas\Exception\Workspace\WorkspacePublishValidationException
   */
  public function onPrePublish(WorkspacePrePublishEvent $event): void {
    // An earlier listener refused: core throws its reason after dispatch, so
    // stage nothing.
    if ($event->isPublishingStopped()) {
      return;
    }
    $workspace_id = (string) $event->getWorkspace()->id();
    $this->workspaceAutoSave->executeInWorkspaceUnchecked($workspace_id, function () use ($workspace_id, $event): void {
      $violation_sets = [];
      foreach ($this->autoSaveManager->getAllAutoSaveList(with_entities: TRUE, with_conflicts: FALSE) as $entry) {
        $entity = $entry['entity'];
        // Both sources of WorkspaceAutoSave::getAllList() set the data the
        // entity is built from, so a requested entity is never NULL.
        \assert($entity instanceof EntityInterface);
        $entity->enforceIsNew(FALSE);
        // @todo Workspaces MR 21: decide whether this per-item update access check stays for revisions core already saved into the workspace, whose stager passed it at staging time. https://git.drupalcode.org/project/canvas/-/work_items/3592308
        $access = self::accessSubject($entity)->access('update', $this->currentUser, return_as_object: TRUE);
        \assert($access instanceof AccessResultInterface);
        if (!$access->isAllowed()) {
          $violation_sets[] = self::accessViolation($entity);
          continue;
        }
        $item_violations = $this->validateItem($entity);
        if ($item_violations !== NULL && $item_violations->count() > 0) {
          $violation_sets[] = $item_violations;
        }
      }
      // Staged config translations are not listed items, but
      // stageFallbackDrafts() saves them to Live with the other config drafts.
      \array_push($violation_sets, ...$this->validateStagedConfigTranslations());
      if ($violation_sets !== []) {
        throw new WorkspacePublishValidationException($violation_sets);
      }

      // Core opens its transaction after this event. Only a publish running in
      // CanvasWorkspacePublisher's transaction rolls the saves below back when
      // it fails later, so any other publish of a workspace that holds config
      // drafts is refused here, before anything is written.
      if (!$this->canvasPublisher->isActiveTransaction() && $this->hasConfigFallbackDrafts()) {
        $event->stopPublishing()->setPublishingStoppedReason(self::configDraftsOutsideTransactionReason());
        return;
      }

      // A fallback draft the storage layer still rejects blocks the publish.
      foreach ($this->workspaceAutoSave->stageFallbackDrafts($workspace_id) as $key => $exception) {
        $violation_sets[] = self::stagingViolation($key, $exception);
      }
      if ($violation_sets !== []) {
        throw new WorkspacePublishValidationException($violation_sets);
      }
    });
  }

  /**
   * Whether the active workspace holds config fallback drafts.
   *
   * Content entries do not count: content drafts are tracked revisions, or
   * rejected fallback rows that never leave the store at publish.
   *
   * @see \Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave::stageFallbackDrafts()
   */
  private function hasConfigFallbackDrafts(): bool {
    foreach ($this->workspaceAutoSave->getAllList() as $entry) {
      if (!$this->entityTypeManager->getDefinition($entry['entity_type'])->entityClassImplements(ContentEntityInterface::class)) {
        return TRUE;
      }
    }
    return FALSE;
  }

  /**
   * Clears the workspace's Canvas staging stores.
   *
   * @see \Drupal\workspaces\WorkspaceTracker::onPostPublish()
   */
  public function onPostPublish(WorkspacePostPublishEvent $event): void {
    $this->workspaceAutoSave->clearWorkspaceStores((string) $event->getWorkspace()->id());
  }

  /**
   * Validates one pending change.
   *
   * @return \Symfony\Component\Validator\ConstraintViolationListInterface|null
   *   The violations, or NULL when there are none.
   */
  private function validateItem(EntityInterface $entity): ?ConstraintViolationListInterface {
    if ($entity instanceof ConfigEntityInterface) {
      // Checked for every draft before any is staged, so a draft saved to
      // Live by this publish never reads as a change to another one.
      if ($this->autoSaveManager->hasChangedLiveBase($entity)) {
        return self::changedLiveBaseViolation($entity);
      }
      $violations = $entity->getTypedData()->validate();
      return $violations->count() > 0 ? new EntityConstraintViolationList($entity, $violations) : NULL;
    }
    if ($entity instanceof ContentEntityInterface) {
      $violations = $entity->validate();
      $form_violations = $this->autoSaveManager->getEntityFormViolations($entity);
      foreach ($form_violations as $form_violation) {
        $violations->add($form_violation);
      }
      $conflict_violation = $this->conflictViolation($entity);
      if ($conflict_violation !== NULL) {
        $violations->add($conflict_violation);
      }
      if ($violations->count() > 0) {
        // These carry property paths; the generic rejection below would only
        // repeat them.
        return ApiAutoSaveController::getViolationSetsFromPropertyPathsAndRoot($entity, $violations);
      }
      // A rejected draft never became a workspace revision, so core's publish
      // can't promote it.
      $storage_error = $this->workspaceAutoSave->getRejectedDraftError($entity);
      if ($storage_error !== NULL) {
        return self::rejectedDraftViolation($entity, $storage_error);
      }
      return NULL;
    }
    return NULL;
  }

  /**
   * Builds the conflict violation for a Page draft whose Live base changed.
   *
   * Publishing would overwrite the external edit, so the user must first pick
   * a version on the conflict resolution page. Only applies to Page entities
   * if `canvas_dev_cd` is installed.
   *
   * @see \Drupal\canvas\AutoSave\AutoSaveManager::resolveConflict()
   * @see \Drupal\canvas\EventSubscriber\ApiExceptionSubscriber::violationToJsonApiStyleErrorObject()
   */
  private function conflictViolation(ContentEntityInterface $entity): ?ConstraintViolation {
    if (!$entity instanceof Page || !$this->moduleHandler->moduleExists('canvas_dev_cd')) {
      return NULL;
    }
    $conflict = $this->autoSaveManager->getUnresolvedConflictForEntity($entity);
    if ($conflict === NULL) {
      return NULL;
    }
    $constraint = new AutoSaveEntityConflictConstraint();
    return new ConstraintViolation(
      message: $constraint->message,
      messageTemplate: $constraint->message,
      parameters: [AutoSaveManager::AUTO_SAVE_CONFLICT_KEY => $conflict],
      root: $entity,
      propertyPath: AutoSaveManager::getAutoSaveKey($entity),
      invalidValue: NULL,
      plural: NULL,
      code: (string) ErrorCodesEnum::ItemEntityUpdatedExternally->value,
      constraint: $constraint,
      cause: NULL,
    );
  }

  /**
   * Returns the entity whose update access gates publishing a pending change.
   *
   * A Component generated from a code component mirrors that code component,
   * so publishing its draft needs update access to the code component (the
   * `administer code components` permission), whether or not the code
   * component itself has a draft in the workspace. Without the code component
   * the Component is checked on its own.
   *
   * @see \Drupal\canvas\ComponentSource\ComponentSourceManager::generateComponents()
   */
  private static function accessSubject(EntityInterface $entity): EntityInterface {
    if ($entity instanceof Component) {
      $source = $entity->getComponentSource();
      if ($source instanceof JsComponent) {
        try {
          return $source->getJavaScriptComponent();
        }
        catch (ComponentNotFoundException) {
          // The code component is gone; only the Component is left to check.
        }
      }
    }
    return $entity;
  }

  /**
   * Builds a per-item violation set for an update access failure.
   */
  private static function accessViolation(EntityInterface $entity): EntityConstraintViolationList {
    $message = \sprintf('You do not have permission to update %s.', (string) ($entity->label() ?? $entity->id()));
    $violation = new ConstraintViolation(
      message: $message,
      messageTemplate: $message,
      parameters: [],
      root: $entity,
      propertyPath: AutoSaveManager::getAutoSaveKey($entity),
      invalidValue: NULL,
    );
    return new EntityConstraintViolationList($entity, [$violation]);
  }

  /**
   * Builds a violation set for a content draft the storage layer refused.
   *
   * Re-saving (retries the primary store) or discarding resolves it.
   */
  private static function rejectedDraftViolation(ContentEntityInterface $entity, string $storage_error): EntityConstraintViolationList {
    $message = \sprintf('The draft of %s could not be saved to the workspace (%s). Edit it again to retry, or discard it.', (string) ($entity->label() ?? $entity->id()), $storage_error);
    $violation = new ConstraintViolation(
      message: $message,
      messageTemplate: $message,
      parameters: [],
      root: $entity,
      propertyPath: AutoSaveManager::getAutoSaveKey($entity),
      invalidValue: NULL,
    );
    return new EntityConstraintViolationList($entity, [$violation]);
  }

  /**
   * Builds a violation set for a config draft whose Live copy has changed.
   *
   * Publishing would replace that change. A config draft has no conflict
   * resolution flow, so discarding it and editing again resolves it.
   *
   * @see \Drupal\canvas\AutoSave\AutoSaveManager::hasChangedLiveBase()
   */
  private static function changedLiveBaseViolation(ConfigEntityInterface $entity): EntityConstraintViolationList {
    $message = \sprintf('%s was changed after this draft was started, and publishing the draft would replace that change. Discard the draft, then edit again.', (string) ($entity->label() ?? $entity->id()));
    $violation = new ConstraintViolation(
      message: $message,
      messageTemplate: $message,
      parameters: [],
      root: $entity,
      propertyPath: AutoSaveManager::getAutoSaveKey($entity),
      invalidValue: NULL,
    );
    return new EntityConstraintViolationList($entity, [$violation]);
  }

  /**
   * Builds a violation set for a config fallback draft that storage rejects.
   */
  private static function stagingViolation(string $key, \Throwable $exception): ConstraintViolationListInterface {
    $message = \sprintf('The draft %s cannot be stored: %s', $key, $exception->getMessage());
    $violation = new ConstraintViolation(
      message: $message,
      messageTemplate: $message,
      parameters: [],
      root: NULL,
      propertyPath: $key,
      invalidValue: NULL,
    );
    return new ConstraintViolationList([$violation]);
  }

  /**
   * Checks access to and validates the staged config translation drafts.
   *
   * AutoSaveManager::getAllAutoSaveList() hides StagedLanguageConfigOverride
   * drafts, so the item loop in ::onPrePublish() never sees them, while
   * WorkspaceAutoSave::stageFallbackDrafts() saves every config draft to
   * Live. Each override gets its own update access check, which its access
   * handler delegates to the base config entity. The merged base and
   * translation data is validated by the base entity's
   * CanvasConfigEntityTranslationsAreValid constraint, which reads the staged
   * override: a pending base draft was validated by the item loop, so only a
   * base without a pending draft is validated here, from Live.
   *
   * @return list<\Symfony\Component\Validator\ConstraintViolationListInterface>
   *   One violation set per failing override or base entity.
   *
   * @see \Drupal\canvas\AutoSave\AutoSaveManager::groupConfigEntityAutoSaves()
   * @see \Drupal\canvas\EntityHandlers\StagedLanguageConfigOverrideAccessControlHandler
   * @see \Drupal\canvas\Plugin\Validation\Constraint\CanvasConfigEntityTranslationsAreValidConstraintValidator
   */
  private function validateStagedConfigTranslations(): array {
    // Override IDs are "{langcode}.{config name}". Deleting the base entity
    // purges its override rows, so a missing base is not expected.
    // @see \Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave::purgeDeletedEntity()
    $bases = [];
    foreach ($this->workspaceAutoSave->getAllList() as $entry) {
      if (($entry['entity_type'] ?? NULL) !== StagedLanguageConfigOverride::ENTITY_TYPE_ID || !\is_string($entry['entity_id'] ?? NULL)) {
        continue;
      }
      [, $config_name] = \explode('.', $entry['entity_id'], 2);
      $bases[$config_name] ??= $this->configManager->loadConfigEntityByName($config_name);
    }

    $violation_sets = [];
    foreach ($bases as $base) {
      if (!$base instanceof ComponentTreeConfigEntityBase) {
        continue;
      }
      $access_denied = FALSE;
      foreach ($this->autoSaveManager->groupConfigEntityAutoSaves($base) as $override) {
        $override->enforceIsNew(FALSE);
        $access = $override->access('update', $this->currentUser, return_as_object: TRUE);
        \assert($access instanceof AccessResultInterface);
        if (!$access->isAllowed()) {
          $violation_sets[] = self::accessViolation($override);
          $access_denied = TRUE;
          continue;
        }
        $violations = $override->getTypedData()->validate();
        if ($violations->count() > 0) {
          $violation_sets[] = new EntityConstraintViolationList($override, $violations);
        }
      }
      // As in the item loop, an item that fails access is not validated.
      if (!$access_denied && $this->autoSaveManager->getAutoSaveEntity($base)->isEmpty()) {
        $violations = $base->getTypedData()->validate();
        if ($violations->count() > 0) {
          $violation_sets[] = new EntityConstraintViolationList($base, $violations);
        }
      }
    }
    return $violation_sets;
  }

}
