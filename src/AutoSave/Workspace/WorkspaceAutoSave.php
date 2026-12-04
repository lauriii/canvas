<?php

declare(strict_types=1);

namespace Drupal\canvas\AutoSave\Workspace;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\AutoSaveEntity;
use Drupal\canvas\Entity\AutoSaveDraftMarker;
use Drupal\canvas\Entity\AutoSavePublishAwareInterface;
use Drupal\canvas\Entity\ComponentTreeConfigEntityBase;
use Drupal\canvas\Entity\StagedLanguageConfigOverride;
use Drupal\canvas\EntityHandlers\StagedConfigUpdateStorage;
use Drupal\canvas\EntityHandlers\StagedLanguageConfigOverrideStorage;
use Drupal\canvas\Exception\Workspace\WorkspaceConflictException;
use Drupal\canvas\Exception\Workspace\WorkspaceEntityLockedException;
use Drupal\canvas\Workspace\OptionalWorkspaceManagerTrait;
use Drupal\Component\Datetime\TimeInterface;
use Drupal\Core\Cache\CacheBackendInterface;
use Drupal\Core\Cache\CacheTagsInvalidatorInterface;
use Drupal\Core\Config\ConfigManagerInterface;
use Drupal\Core\Config\Entity\ConfigEntityInterface;
use Drupal\Core\Config\Entity\ConfigEntityStorageInterface;
use Drupal\Core\Config\Entity\ConfigEntityTypeInterface;
use Drupal\Core\Entity\ContentEntityInterface;
use Drupal\Core\Entity\EntityChangedInterface;
use Drupal\Core\Entity\EntityInterface;
use Drupal\Core\Entity\EntityStorageException;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Entity\RevisionableInterface;
use Drupal\Core\Entity\RevisionableStorageInterface;
use Drupal\Core\Entity\RevisionLogInterface;
use Drupal\Core\Entity\TranslatableInterface;
use Drupal\Core\KeyValueStore\KeyValueFactoryInterface;
use Drupal\Core\Language\LanguageManagerInterface;
use Drupal\Core\Session\AccountProxyInterface;
use Drupal\user\EntityOwnerInterface;
use Drupal\workspaces\WorkspaceManagerInterface;
use Drupal\workspaces\WorkspaceTrackerInterface;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * Persists Canvas auto-save state in the active workspace.
 *
 * A content draft is saved inside the staging workspace: it becomes a pending
 * revision tracked by core Workspaces. Only the newest staged revision per
 * entity is kept.
 *
 * Config has no workspace-aware storage, so every config draft goes to the
 * fallback store, as does any content draft the storage layer rejected. A
 * fallback row shadows the primary store and is removed by the next
 * successful primary persist. The fallback store also holds metadata the
 * primary store can't (client instance, verbatim draft `path`, and the hash
 * of the Live copy a content draft is based on, which external-edit conflict
 * detection compares against). Fallback drafts are saved to Live at publish
 * time.
 *
 * The staging workspace is the negotiated one, or Main (`canvas_default`)
 * when none was selected. Every store partitions per workspace.
 *
 * The Workspaces services are nullable so the container compiles on a site
 * updating from 1.x, before canvas_update_11201() enables Workspaces; the
 * accessors throw when they are NULL.
 */
final class WorkspaceAutoSave {

  use OptionalWorkspaceManagerTrait;

  /**
   * Whether a translation is being dropped from a staged copy.
   *
   * @see ::discardStagedTranslation()
   */
  private bool $discardingTranslation = FALSE;

  /**
   * The entity object currently being saved as a content draft.
   *
   * @see ::isStagingWriteOf()
   */
  private ?ContentEntityInterface $saving = NULL;

  /**
   * The editor and edit time of the 1.x row being imported, if any.
   *
   * @var array{owner: int|null, updated: int|null}|null
   *
   * @see ::importLegacyArray()
   * @see ::stampAutoSaveWorkspaceRevisionMetadata()
   */
  private ?array $legacyAttribution = NULL;

  /**
   * Metadata key holding a content draft's verbatim `path` field value.
   */
  public const string DRAFT_PATH_KEY = 'draft_path';

  /**
   * Entity types only ever staged alongside a host item.
   *
   * @var list<string>
   */
  private const DEPENDENT_ENTITY_TYPE_IDS = ['path_alias'];

  /**
   * The workspace an unchecked switch is entering, if one is in progress.
   *
   * @see ::executeInWorkspaceUnchecked()
   */
  private ?string $uncheckedSwitchWorkspaceId = NULL;

  /**
   * Whether publish-time staging is running.
   *
   * @see ::executePublishTimeStaging()
   */
  private bool $publishTimeStaging = FALSE;

  public function __construct(
    private readonly EntityTypeManagerInterface $entityTypeManager,
    // NULL on a site updating from 1.x until canvas_update_11201() enables
    // Workspaces.
    #[Autowire(service: 'workspaces.manager')]
    private readonly ?WorkspaceManagerInterface $workspaceManager,
    #[Autowire(service: 'workspaces.tracker')]
    private readonly ?WorkspaceTrackerInterface $workspaceAssociation,
    private readonly AutoSaveFallbackStore $store,
    private readonly AutoSaveDraftMarkerManager $markers,
    private readonly AccountProxyInterface $currentUser,
    private readonly TimeInterface $time,
    // Must not serialize: that would run cached entities' ::__sleep() and
    // compute fields mid-write, possibly recursing.
    // @see \Drupal\canvas\AutoSave\AutoSaveManager::__construct()
    #[Autowire(service: 'canvas.auto_save.entity_memory_cache')]
    private readonly CacheBackendInterface $cache,
    private readonly CacheTagsInvalidatorInterface $cacheTagsInvalidator,
    private readonly KeyValueFactoryInterface $keyValueFactory,
    private readonly ConfigManagerInterface $configManager,
    private readonly LanguageManagerInterface $languageManager,
    #[Autowire(service: 'logger.channel.canvas')]
    private readonly LoggerInterface $logger,
  ) {}

  /**
   * Whether this entity object is being saved as a content draft.
   *
   * Lets save hooks tell a staged write from a Live save.
   *
   * @see \Drupal\canvas\ContentTranslation\ComponentTreeFieldSymmetricalTranslationSynchronizer::synchronizeFields()
   */
  public function isStagingWriteOf(ContentEntityInterface $entity): bool {
    return $this->saving === $entity;
  }

  /**
   * Whether the Workspaces module is installed.
   *
   * FALSE only while updating from a release that did not depend on it yet.
   */
  public function isWorkspacesInstalled(): bool {
    return $this->workspaceManager !== NULL;
  }

  private function workspaceAssociation(): WorkspaceTrackerInterface {
    return $this->workspaceAssociation ?? throw new \LogicException('The Workspaces module is not installed.');
  }

  /**
   * Sets revision_created / revision_user on a new pending revision.
   *
   * ContentEntityForm does this for forms; Canvas API saves don't. Runs after
   * workspaces.module's entity_presave, which sets the new revision.
   */
  public function stampAutoSaveWorkspaceRevisionMetadata(EntityInterface $entity): void {
    if (!$entity instanceof RevisionLogInterface || !$entity instanceof ContentEntityInterface) {
      return;
    }
    if ($this->workspaceManager === NULL || !$this->workspaceManager->hasActiveWorkspace()) {
      return;
    }
    if ($entity->isSyncing()) {
      return;
    }
    if (!$entity->isNewRevision()) {
      return;
    }
    // A migrated 1.x row keeps its editor and edit time.
    // @see ::importLegacyArray()
    $entity->setRevisionCreationTime($this->legacyAttribution['updated'] ?? $this->time->getRequestTime());
    $entity->setRevisionUserId($this->legacyAttribution['owner'] ?? (int) $this->currentUser->id());
  }

  /**
   * The workspace staging reads and writes resolve against.
   *
   * @see \Drupal\canvas\AutoSave\Workspace\AutoSaveWorkspace::stagingId()
   */
  public function getStagingWorkspaceId(): string {
    return AutoSaveWorkspace::stagingId($this->workspaceManager());
  }

  /**
   * Whether publish-time staging is running.
   *
   * TRUE while fallback drafts are being staged into the workspace being
   * published. Those saves aren't editorial writes, so config-save and
   * staged-write listeners (e.g. review-state demotion) must ignore them.
   *
   * @see \Drupal\canvas\EventSubscriber\AutoSave\AutoSaveWorkspacePublishSubscriber::onPrePublish()
   */
  public function isPublishTimeStaging(): bool {
    return $this->publishTimeStaging;
  }

  /**
   * Runs $callable with publish-time staging flagged.
   *
   * @see ::isPublishTimeStaging()
   */
  public function executePublishTimeStaging(callable $callable): mixed {
    $previous = $this->publishTimeStaging;
    $this->publishTimeStaging = TRUE;
    try {
      return $callable();
    }
    finally {
      $this->publishTimeStaging = $previous;
    }
  }

  /**
   * Whether an unchecked switch into this workspace is in progress.
   *
   * @see \Drupal\canvas\Hook\WorkspaceAutoSaveRevisionHooks::workspaceAccess()
   */
  public function isUncheckedSwitchInto(string $workspace_id): bool {
    return $this->uncheckedSwitchWorkspaceId === $workspace_id;
  }

  /**
   * Runs a callback inside a workspace, bypassing the view access check.
   *
   * Staging bookkeeping (config reads and discards, cron publishes, the
   * update path) isn't a user action, so hook_workspace_access() grants view
   * access for the switch's duration. The access handler's static cache is
   * reset on both sides so neither a cached denial nor the grant leaks.
   *
   * @see \Drupal\workspaces\WorkspaceManager::doSwitchWorkspace()
   * @see \Drupal\canvas\Hook\WorkspaceAutoSaveRevisionHooks::workspaceAccess()
   */
  public function executeInWorkspaceUnchecked(string $workspace_id, callable $callback): mixed {
    $wm = $this->workspaceManager();
    if ($wm->getActiveWorkspace()?->id() === $workspace_id) {
      return $callback();
    }
    $handler = $this->entityTypeManager->getAccessControlHandler('workspace');
    $previous = $this->uncheckedSwitchWorkspaceId;
    $previous_workspace = $wm->getActiveWorkspace();
    $this->uncheckedSwitchWorkspaceId = $workspace_id;
    $handler->resetCache();
    try {
      return $wm->executeInWorkspace($workspace_id, $callback);
    }
    catch (\Throwable $e) {
      // Core only switches back after the callback returns, so a throwing
      // callback leaves the workspace active for the rest of the process.
      // Restore without persisting, as core's temporary switch never touched
      // the negotiators; switchToLive() has no non-persisting form and clears
      // them.
      if ($wm->getActiveWorkspace()?->id() === $workspace_id && $previous_workspace?->id() !== $workspace_id) {
        // The interface declares $persist in a comment for BC; core passes it.
        // @see \Drupal\workspaces\Hook\FormOperations::formAlter()
        // @phpstan-ignore arguments.count
        $previous_workspace === NULL ? $wm->switchToLive() : $wm->setActiveWorkspace($previous_workspace, FALSE);
      }
      throw $e;
    }
    finally {
      $this->uncheckedSwitchWorkspaceId = $previous;
      $handler->resetCache();
    }
  }

  /**
   * Runs a callback inside the staging workspace.
   *
   * Passthrough when it's already active, since every switch resets config
   * and field definition caches.
   *
   * @see ::executeInWorkspaceUnchecked()
   */
  public function executeInStagingWorkspace(callable $callback): mixed {
    return $this->executeInWorkspaceUnchecked($this->getStagingWorkspaceId(), $callback);
  }

  /**
   * Whether the entity holds a draft in any store of the staging workspace.
   */
  public function hasWorkspaceStaging(EntityInterface $entity): bool {
    if ($entity->id() === NULL || !$this->isWorkspacesInstalled()) {
      return FALSE;
    }
    if ($this->store->getDraft($this->getStagingWorkspaceId(), AutoSaveFallbackStore::targetKey($entity)) !== NULL) {
      return TRUE;
    }
    if ($entity instanceof ContentEntityInterface) {
      return !$this->loadWorkspaceStagedContentAutoSave($entity)->isEmpty();
    }
    return FALSE;
  }

  /**
   * The workspace, other than the staging one, that owns the entity, if any.
   *
   * A content entity is owned by the workspace that tracks it; a config entity
   * by the workspace whose fallback store holds its draft. A staged config
   * translation shares its config entity's lock: a draft of either one owns
   * both.
   *
   * @return string|null
   *   NULL when the entity is unowned or owned by the staging workspace.
   */
  public function getOwningWorkspaceId(EntityInterface $entity): ?string {
    if ($entity->id() === NULL) {
      return NULL;
    }
    if (!$entity instanceof ContentEntityInterface) {
      return $this->getFallbackDraftOwningWorkspaceId($entity);
    }
    $tracking_ids = \array_map(\strval(...), $this->workspaceAssociation()->getEntityTrackingWorkspaceIds($entity, TRUE));
    // Core tracks an entity in a workspace and its descendants, and its lock
    // passes when the active workspace is any of them.
    // @see \Drupal\workspaces\Plugin\Validation\Constraint\EntityWorkspaceConflictConstraintValidator::validate()
    if ($tracking_ids === [] || \in_array($this->getStagingWorkspaceId(), $tracking_ids, TRUE)) {
      return NULL;
    }
    return \reset($tracking_ids);
  }

  /**
   * The other workspace holding the fallback draft of a config entity, if any.
   *
   * Core's tracker does not know config drafts: they are fallback rows. The
   * rule is the same as for content: one workspace at a time, Main included,
   * until the draft is published or discarded. Every draft write checks this
   * first, so at most one workspace holds a draft of a config entity.
   *
   * A config entity and its staged translations (StagedLanguageConfigOverride
   * drafts, keyed on the entity's config name) form one lock group: a draft
   * of any member locks them all. Otherwise a workspace could stage the
   * parent, then fail on the translation the owner holds, leaving a partial
   * draft.
   *
   * The fallback row is the lock, not its marker: a staged config translation
   * and a row migrated from 1.x have no marker.
   *
   * @see ::assertNotLockedInAnotherWorkspace()
   * @see ::persistStagedEntity()
   * @see \Drupal\canvas\AutoSave\AutoSaveManager::hasChangedLiveBase()
   */
  private function getFallbackDraftOwningWorkspaceId(EntityInterface $entity): ?string {
    // A staged translation locks with its parent config entity: find the
    // base's key and the config name the override keys carry.
    $base_key = AutoSaveFallbackStore::targetKey($entity);
    $config_name = NULL;
    if ($entity instanceof StagedLanguageConfigOverride) {
      $config_name = $entity->getName();
      // @see \Drupal\canvas\AutoSave\AutoSaveManager::getTranslationGroupAutoSaves()
      $base = $this->configManager->loadConfigEntityByName($config_name);
      if ($base instanceof EntityInterface) {
        $base_key = AutoSaveFallbackStore::targetKey($base);
      }
    }
    // Only component tree config entities can have staged translations.
    // @see \Drupal\canvas\Entity\StagedLanguageConfigOverride::__construct()
    elseif ($entity instanceof ComponentTreeConfigEntityBase) {
      $config_name = $entity->getConfigDependencyName();
    }
    // One staged override key per language, shared by every workspace checked.
    $override_keys = $config_name === NULL ? [] : \array_map(
      static fn (string $langcode): string => StagedLanguageConfigOverride::ENTITY_TYPE_ID . ':' . $langcode . '.' . $config_name,
      \array_keys($this->languageManager->getLanguages()),
    );
    $staging_id = $this->getStagingWorkspaceId();
    // The staging workspace already holds a draft in the group, so no other
    // one can.
    if ($this->holdsLockGroupDraft($staging_id, $base_key, $override_keys)) {
      return NULL;
    }
    foreach ($this->store->workspaceIds() as $workspace_id) {
      if ($workspace_id !== $staging_id && $this->holdsLockGroupDraft($workspace_id, $base_key, $override_keys)) {
        return $workspace_id;
      }
    }
    return NULL;
  }

  /**
   * Whether a workspace holds a draft of a config entity's lock group.
   *
   * The group is the entity itself plus every staged translation of it.
   *
   * @param string $workspace_id
   *   The workspace to check.
   * @param string $base_key
   *   The config entity's fallback target key.
   * @param list<string> $override_keys
   *   The fallback keys of the entity's staged translations, one per site
   *   language. Empty for an entity that cannot have staged translations.
   */
  private function holdsLockGroupDraft(string $workspace_id, string $base_key, array $override_keys): bool {
    return $this->store->getDrafts($workspace_id, [$base_key, ...$override_keys]) !== [];
  }

  /**
   * Attribution for the pending change locking an entity to a workspace.
   *
   * @return array{workspaceId: string, ownerId: int, updated: int|null}|null
   *   NULL when the entity is unowned or owned by the staging workspace. The
   *   owner is 0 and the time NULL when the tracked revision cannot be loaded.
   */
  public function getOwningWorkspaceLockInfo(EntityInterface $entity): ?array {
    $owning_id = $this->getOwningWorkspaceId($entity);
    if ($owning_id === NULL) {
      return NULL;
    }
    // Attribution is read from the tracked revision, which a config draft
    // does not have: callers pass content entities only.
    // @see \Drupal\canvas\Controller\ApiLayoutController::buildWorkspaceLockInfo()
    \assert($entity instanceof ContentEntityInterface);
    $info = ['workspaceId' => $owning_id, 'ownerId' => 0, 'updated' => NULL];
    $staged = $this->loadTrackedRevision($entity, $owning_id);
    if ($staged !== NULL) {
      $info['ownerId'] = self::stagedRevisionOwner($staged);
      $info['updated'] = $this->stagedRevisionTime($staged);
    }
    return $info;
  }

  /**
   * Rejects a write for an entity owned by another workspace.
   *
   * Applies to content and config drafts alike. A staged config translation
   * shares its config entity's lock, so a draft of either one owns both.
   *
   * Staged writes and discards call this; so do the Live deletes, which
   * would otherwise throw away or resurrect the owner's staged work.
   *
   * @throws \Drupal\canvas\Exception\Workspace\WorkspaceEntityLockedException
   */
  public function assertNotLockedInAnotherWorkspace(EntityInterface $entity): void {
    $owning_id = $this->getOwningWorkspaceId($entity);
    if ($owning_id === NULL) {
      return;
    }
    $owning = $this->entityTypeManager->getStorage('workspace')->load($owning_id);
    // Only offer workspace switching when the user has correct access.
    // @see \Drupal\canvas\Controller\ApiLayoutController::buildWorkspaceLockInfo()
    $can_switch = $owning !== NULL && $owning->access('view', $this->currentUser);
    throw new WorkspaceEntityLockedException($owning_id, $owning !== NULL ? (string) $owning->label() : $owning_id, $can_switch);
  }

  /**
   * The newest revision of an entity tracked in a workspace.
   *
   * Loaded by revision id, so no workspace switch is needed.
   */
  private function loadTrackedRevision(ContentEntityInterface $entity, ?string $workspace_id = NULL): ?ContentEntityInterface {
    $id = $entity->id();
    if ($id === NULL) {
      return NULL;
    }
    $type_id = $entity->getEntityTypeId();
    $tracked = $this->workspaceAssociation()->getTrackedEntities($workspace_id ?? $this->getStagingWorkspaceId(), $type_id, [(string) $id]);
    $revision_ids = \array_keys($tracked[$type_id] ?? []);
    if ($revision_ids === []) {
      return NULL;
    }
    $storage = $this->entityTypeManager->getStorage($type_id);
    if (!$storage instanceof RevisionableStorageInterface) {
      return NULL;
    }
    $revision = $storage->loadRevision(\max($revision_ids));
    return $revision instanceof ContentEntityInterface ? $revision : NULL;
  }

  /**
   * Entity to use when building the layout API response (tree + preview HTML).
   */
  public function getEntityForLayoutEditing(ContentEntityInterface $entity): ContentEntityInterface {
    $auto_save = $this->loadAutoSaveEntity($entity, bypassCache: TRUE);
    if (!$auto_save->isEmpty()) {
      \assert($auto_save->entity instanceof ContentEntityInterface);
      return $auto_save->entity;
    }
    // A tracked revision equal to Live (e.g. only a sibling translation
    // changed) is still what the editor works on.
    $staged = $this->loadTrackedRevision($entity);
    if ($staged === NULL) {
      return $entity;
    }
    $langcode = $entity->language()->getId();
    return $staged->hasTranslation($langcode) ? $staged->getTranslation($langcode) : $entity;
  }

  private function loadWorkspaceStagedContentAutoSave(ContentEntityInterface $entity): AutoSaveEntity {
    $staged = $this->loadTrackedRevision($entity);
    if ($staged === NULL) {
      return AutoSaveEntity::empty();
    }
    $id = $entity->id();
    \assert($id !== NULL);
    $key = AutoSaveManager::getAutoSaveKey($entity);
    $original = $this->loadUnchangedBase($entity->getEntityTypeId(), (string) $id);
    if (!$original instanceof ContentEntityInterface) {
      return AutoSaveEntity::empty();
    }
    // Entries are per translation; one the staged revision lacks (e.g. after
    // a langcode change) has no draft.
    // @see \Drupal\canvas\AutoSave\AutoSaveManager::getAutoSaveKey()
    $langcode = $entity->language()->getId();
    if (!$staged->hasTranslation($langcode)) {
      return AutoSaveEntity::empty();
    }
    $staged = $staged->getTranslation($langcode);
    if ($original->hasTranslation($langcode)) {
      $original = $original->getTranslation($langcode);
    }
    $this->applyRecordedDraftPath($staged, $entity);
    $hash = AutoSaveManager::generateHash(AutoSaveManager::normalizeEntity($staged));
    // Hash Live as Live sees it: inside the workspace its computed `path`
    // resolves to the staged alias, which would hide an alias-only draft.
    $unchanged_hash = $this->hashBase($original);
    if (\hash_equals($unchanged_hash, $hash) && !$this->hasStoredFormViolations($key)) {
      return AutoSaveEntity::empty();
    }
    $auto_save_entity = new AutoSaveEntity($staged, $hash, $this->getStagedClientId($entity), $this->stagedRevisionTime($staged));
    $this->cache->set($key, $auto_save_entity, tags: [AutoSaveManager::CACHE_TAG]);
    return $auto_save_entity;
  }

  /**
   * Stages a 1.x key-value auto-save row for an entity.
   *
   * @param array<string, mixed> $legacy
   *   The 1.x row.
   *
   * @see \Drupal\canvas\AutoSave\Workspace\LegacyAutoSaveMigrator
   */
  public function importLegacyArray(EntityInterface $entity, array $legacy): void {
    \assert(isset($legacy['data']) && \is_array($legacy['data']));
    $staged = $this->reconstructDraft($legacy, $entity);
    // A 1.x row holds one translation, and ::create() makes it the default.
    // Overlay it onto a copy of the stored entity, as 1.x did, so the staged
    // revision keeps the other translations and the real default language.
    // The base is the revision already staged in this workspace, if any: a
    // sibling translation's 1.x row may have been imported just before, and
    // overlaying onto Live would drop that draft. Cloned so the overlay does
    // not leak into the static entity cache.
    // @see \Drupal\canvas\AutoSave\AutoSaveManager::createEntityFromAutoSaveEntry()
    $langcode = $staged->language()->getId();
    if ($staged instanceof ContentEntityInterface && $entity instanceof ContentEntityInterface && $entity->hasTranslation($langcode)) {
      $base = clone ($this->loadTrackedRevision($entity) ?? $entity->getUntranslated());
      // The draft can be of a translation the base entity does not have yet.
      // Add it, so the draft has a translation to overlay onto.
      // @see \Drupal\canvas\AutoSave\Workspace\LegacyAutoSaveMigrator::resolveTarget()
      if (!$base->hasTranslation($langcode)) {
        $base->addTranslation($langcode);
      }
      $staged = AutoSaveManager::overlaySnapshotOntoStored($staged, $base, $langcode);
    }
    // A deleted editor cannot be the revision user: the revision would fail
    // validation. The revision user is then the current user, which under
    // `drush updb` is anonymous.
    // @todo Workspaces MR 19: decide whom a deleted editor's draft is credited to. https://git.drupalcode.org/project/canvas/-/work_items/3592304
    $owner = isset($legacy['owner']) ? (int) $legacy['owner'] : NULL;
    if ($owner !== NULL && $this->entityTypeManager->getStorage('user')->load($owner) === NULL) {
      $owner = NULL;
    }
    $this->legacyAttribution = [
      'owner' => $owner,
      'updated' => isset($legacy['updated']) ? (int) $legacy['updated'] : NULL,
    ];
    try {
      $this->persistStagedEntity($staged, $legacy['client_id'] ?? NULL, $legacy);
    }
    finally {
      $this->legacyAttribution = NULL;
    }
  }

  /**
   * Rebuilds a draft entity from a stored row.
   *
   * @param array<string, mixed> $row
   *   A row in the 1.x auto-save shape.
   * @param \Drupal\Core\Entity\EntityInterface|null $target
   *   The stored entity the draft targets, if known. Its identity keys are
   *   grafted on; pre-1.0 rows may lack them.
   */
  private function reconstructDraft(array $row, ?EntityInterface $target = NULL): EntityInterface {
    $storage = $this->entityTypeManager->getStorage($row['entity_type']);
    $staged = $storage->create($row['data']);
    \assert($staged instanceof EntityInterface);
    if ($staged instanceof ContentEntityInterface && $target instanceof ContentEntityInterface) {
      $entity_type = $storage->getEntityType();
      foreach (['id', 'uuid', 'revision'] as $key_name) {
        $key = $entity_type->getKey($key_name);
        if (\is_string($key) && $key !== '' && $staged->get($key)->isEmpty() && !$target->get($key)->isEmpty()) {
          $staged->set($key, $target->get($key)->value);
        }
      }
      if ($entity_type->isRevisionable()) {
        $staged->updateLoadedRevisionId();
        // ::create() already marked this a new revision, so workspaces'
        // entity_presave setNewRevision(TRUE) would be a no-op and keep the
        // grafted revision id. Reset so the save gets a fresh one.
        $staged->setNewRevision(FALSE);
      }
    }
    $staged->enforceIsNew(FALSE);
    return $staged;
  }

  /**
   * Persists a draft into the staging workspace.
   *
   * @param array<string, mixed> $entry
   *   The entry as built by AutoSaveManager::saveEntity(), in the 1.x row
   *   shape. Becomes the fallback row if the primary store rejects the draft,
   *   and the source of the recorded metadata otherwise.
   */
  public function persistStagedEntity(EntityInterface $entity, ?string $clientId, array $entry): void {
    // Core tracks an entity in one workspace at a time, and a config entity
    // has a draft in one workspace at a time; never retarget silently.
    $this->assertNotLockedInAnotherWorkspace($entity);

    // A workspace deleted mid-request must fail the write, not fall through
    // to another store or Live.
    $workspace_id = $this->getStagingWorkspaceId();
    if ($this->entityTypeManager->getStorage('workspace')->load($workspace_id) === NULL) {
      throw WorkspaceConflictException::noLongerExists($workspace_id);
    }

    $entry['client_id'] = $clientId;
    // Never overwrite the recorded base hash: conflict detection compares it
    // to the current Live copy, so it must stay the hash the draft started
    // from until the conflict is resolved or the draft is discarded.
    // @see \Drupal\canvas\AutoSave\AutoSaveManager::getUnresolvedConflict()
    $recorded_base_hash = $this->getStoredBaseHash($entity, $workspace_id);
    if ($recorded_base_hash !== NULL) {
      $entry[AutoSaveManager::AUTO_SAVE_STORED_ENTITY_HASH_KEY] = $recorded_base_hash;
    }
    // Scope the switch to this persist so it doesn't leak into later saves in
    // the same process (CLI, tests, workers).
    $this->executeInWorkspaceUnchecked($workspace_id, function () use ($entity, $entry, $workspace_id): void {
      if ($entity instanceof ConfigEntityInterface) {
        $this->retainFallbackDraft($entity, $entry, $workspace_id);
      }
      elseif ($entity instanceof ContentEntityInterface) {
        $this->persistContentEntity($entity, $entry, $workspace_id);
      }
      else {
        throw new \InvalidArgumentException('Unsupported entity for workspace auto-save.');
      }
    });
    $this->cache->delete(AutoSaveManager::getAutoSaveKey($entity));
  }

  /**
   * Stages a content entity draft as a tracked pending revision.
   *
   * A rejected first draft still claims the entity with a `changed`-only
   * placeholder revision so core's workspace conflict lock and the workflow
   * presave hook apply; the fallback row shadows it until a draft is accepted.
   *
   * @param array<string, mixed> $entry
   */
  private function persistContentEntity(ContentEntityInterface $entity, array $entry, string $workspace_id): void {
    // Don't mutate the caller's object: saving here marks it a non-default
    // pending revision, which a later Live save would inherit.
    $to_save = clone $entity;
    $previous_revision_ids = $this->trackedRevisionIds($entity, $workspace_id);
    // A content draft is a revision, which has no room for the base hash, so
    // it lives in the metadata row for both the accepted and rejected paths.
    $this->recordBaseHash($entity, $entry, $workspace_id);
    try {
      $this->saving = $to_save;
      try {
        $to_save->save();
      }
      finally {
        $this->saving = NULL;
      }
    }
    catch (\Throwable $e) {
      $this->logger->warning('Canvas auto-save for @type @id could not be stored as a workspace revision (@message); retained in the fallback store instead.', [
        '@type' => $entity->getEntityTypeId(),
        '@id' => (string) $entity->id(),
        '@message' => $e->getMessage(),
      ]);
      $this->retainFallbackDraft($entity, $entry, $workspace_id, $e);
      if ($previous_revision_ids === []) {
        $this->claimEntityForWorkspace($entity);
      }
      return;
    }
    $this->pruneToLatestRevision($to_save, $previous_revision_ids);
    // The caller's object was loaded from a revision that was just pruned.
    // Point it at the stored one so widgets that reload the entity by its
    // loaded revision id still find a revision.
    // @see \Drupal\content_moderation\Plugin\Field\FieldWidget\ModerationStateWidget::formElement()
    $revision_key = $entity->getEntityType()->getKey('revision');
    if (\is_string($revision_key) && $revision_key !== '' && $to_save->getRevisionId() !== NULL) {
      $entity->set($revision_key, $to_save->getRevisionId());
      $entity->updateLoadedRevisionId();
    }
    $this->recordPrimaryPersist($entity, $entry, $workspace_id);
  }

  /**
   * Tracks an entity in the active workspace with a placeholder revision.
   *
   * Saves the unchanged entity with only `changed` bumped. Failure is only
   * logged; the fallback row holds the draft either way.
   */
  private function claimEntityForWorkspace(ContentEntityInterface $entity): void {
    $id = $entity->id();
    if ($id === NULL) {
      return;
    }
    $storage = $this->entityTypeManager->getStorage($entity->getEntityTypeId());
    $unchanged = $storage->loadUnchanged($id);
    if (!$unchanged instanceof ContentEntityInterface) {
      return;
    }
    $placeholder = clone $unchanged;
    if ($placeholder instanceof EntityChangedInterface) {
      $placeholder->setChangedTime($this->time->getRequestTime());
    }
    try {
      $placeholder->save();
    }
    catch (\Throwable $e) {
      $this->logger->warning('Canvas could not track @type @id in the workspace for its rejected draft (@message).', [
        '@type' => $entity->getEntityTypeId(),
        '@id' => (string) $entity->id(),
        '@message' => $e->getMessage(),
      ]);
    }
  }

  /**
   * The revision ids of an entity tracked in a workspace.
   *
   * A new staged revision replaces the tracked one, which otherwise lingers
   * untracked.
   *
   * @return list<int>
   */
  private function trackedRevisionIds(ContentEntityInterface $entity, string $workspace_id): array {
    if ($entity->id() === NULL) {
      return [];
    }
    $type_id = $entity->getEntityTypeId();
    $tracked = $this->workspaceAssociation()->getTrackedEntities($workspace_id, $type_id, [(string) $entity->id()]);
    return \array_map(\intval(...), \array_keys($tracked[$type_id] ?? []));
  }

  /**
   * Keeps only the newest staged revision of an entity.
   *
   * @param list<int> $previous_revision_ids
   *   The revisions tracked before the newest one was saved.
   */
  private function pruneToLatestRevision(ContentEntityInterface $entity, array $previous_revision_ids): void {
    $storage = $this->entityTypeManager->getStorage($entity->getEntityTypeId());
    if (!$storage instanceof RevisionableStorageInterface) {
      return;
    }
    $current = (int) $entity->getRevisionId();
    foreach ($previous_revision_ids as $revision_id) {
      if ($revision_id === $current) {
        continue;
      }
      try {
        $storage->deleteRevision($revision_id);
      }
      catch (EntityStorageException) {
        // The default revision (an entity created inside the workspace) stays.
      }
    }
  }

  /**
   * Bookkeeping after a draft landed in a primary store.
   *
   * Drops the fallback row that would otherwise shadow it and records the
   * metadata the primary store can't.
   *
   * @param array<string, mixed> $entry
   */
  private function recordPrimaryPersist(EntityInterface $entity, array $entry, string $workspace_id): void {
    $key = AutoSaveFallbackStore::targetKey($entity);
    $this->store->drafts($workspace_id)->delete($key);
    $this->store->mergeMetadata($workspace_id, $key, self::entryMetadata($entry));
  }

  /**
   * Retains a draft as a fallback row.
   *
   * A rejection is recorded on the row and reported at publish.
   *
   * @param array<string, mixed> $entry
   * @param \Throwable|null $rejection
   *   The primary store's exception; NULL for types the fallback store holds
   *   by design.
   *
   * @see ::getRejectedDraftError()
   */
  private function retainFallbackDraft(EntityInterface $entity, array $entry, string $workspace_id, ?\Throwable $rejection = NULL): void {
    $row = \array_intersect_key($entry, \array_flip([
      'entity_type',
      'entity_id',
      'data',
      'langcode',
      'is_default_translation',
      'label',
      'data_hash',
      AutoSaveManager::AUTO_SAVE_STORED_ENTITY_HASH_KEY,
      'client_id',
      'owner',
      'updated',
    ]));
    $row += [
      'entity_type' => $entity->getEntityTypeId(),
      'entity_id' => $entity->id(),
      'data' => AutoSaveManager::toStorableArray($entity),
      'langcode' => $entity->language()->getId(),
      'is_default_translation' => !($entity instanceof TranslatableInterface) || $entity->isDefaultTranslation(),
      'label' => (string) $entity->label(),
      'data_hash' => AutoSaveManager::generateHash(AutoSaveManager::normalizeEntity($entity)),
      'client_id' => NULL,
      'owner' => (int) $this->currentUser->id(),
      'updated' => $this->time->getRequestTime(),
    ];
    if ($rejection !== NULL) {
      $row[AutoSaveFallbackStore::STORAGE_ERROR_KEY] = $rejection->getMessage();
    }
    $this->store->drafts($workspace_id)->set(AutoSaveFallbackStore::targetKey($entity), $row);
    // A config draft gets a tracked marker so core's workspace screens list
    // it. A rejected content draft already has a placeholder revision (see
    // ::claimEntityForWorkspace()), and a staged config translation is part
    // of its config entity's draft.
    if ($rejection === NULL && !$entity instanceof StagedLanguageConfigOverride) {
      $this->markers->ensure($workspace_id, $entity, (int) $row['owner']);
    }
  }

  /**
   * The storage error recorded when the primary store refused a draft.
   *
   * @return string|null
   *   NULL when the draft is in a primary store or held by design.
   *
   * @see ::retainFallbackDraft()
   */
  public function getRejectedDraftError(EntityInterface $entity, ?string $workspace_id = NULL): ?string {
    if ($entity->id() === NULL) {
      return NULL;
    }
    $row = $this->store->getDraft($workspace_id ?? $this->getStagingWorkspaceId(), AutoSaveFallbackStore::targetKey($entity));
    $error = $row[AutoSaveFallbackStore::STORAGE_ERROR_KEY] ?? NULL;
    return \is_string($error) ? $error : NULL;
  }

  /**
   * The metadata recorded alongside a primary-store draft.
   *
   * @param array<string, mixed> $entry
   *
   * @return array<string, mixed>
   */
  private static function entryMetadata(array $entry): array {
    $metadata = \array_intersect_key($entry, \array_flip(['client_id', 'owner', 'updated']));
    // Record `path` verbatim: the computed path field goes through alias
    // storage, which can't represent a cleared alias.
    // @see ::applyRecordedDraftPath()
    if (isset($entry['data']) && \is_array($entry['data']) && \array_key_exists('path', $entry['data'])) {
      $metadata[self::DRAFT_PATH_KEY] = $entry['data']['path'] ?? [];
    }
    return $metadata;
  }

  /**
   * Overrides a staged entity's computed path with the recorded draft value.
   *
   * The alias lookup isn't revision-aware, so a draft that cleared its alias
   * would still show the Live one.
   */
  private function applyRecordedDraftPath(ContentEntityInterface $staged, EntityInterface $target): void {
    if (!$staged->hasField('path')) {
      return;
    }
    $metadata = $this->getStagedMetadata($target);
    if (\array_key_exists(self::DRAFT_PATH_KEY, $metadata)) {
      $draft_path = $metadata[self::DRAFT_PATH_KEY];
      if (!$draft_path) {
        // A cleared alias is recorded as empty; only NULL resets the field.
        $draft_path = NULL;
      }
      $staged->set('path', $draft_path);
    }
  }

  /**
   * Whether stored entity form violations exist for an auto-save key.
   *
   * A draft equal to Live is still pending when it carries failed form
   * values; the violations are the only thing distinguishing it.
   *
   * @see \Drupal\canvas\AutoSave\AutoSaveManager::saveEntityFormViolations()
   * @see \Drupal\canvas\Controller\ApiLayoutController::getFilteredEntityData()
   */
  private function hasStoredFormViolations(string $key): bool {
    return $this->keyValueFactory->get(AutoSaveManager::FORM_VIOLATIONS_STORE)->has($key);
  }

  /**
   * The client instance id that produced the staged draft, if known.
   */
  private function getStagedClientId(EntityInterface $entity): ?string {
    $client_id = $this->getStagedMetadata($entity)['client_id'] ?? NULL;
    return \is_string($client_id) ? $client_id : NULL;
  }

  /**
   * @return array<string, mixed>
   */
  private function getStagedMetadata(EntityInterface $entity): array {
    return $this->store->getMetadata($this->getStagingWorkspaceId(), AutoSaveFallbackStore::targetKey($entity));
  }

  /**
   * The hash of the Live copy a draft was based on, as recorded at staging.
   *
   * Content drafts record it in the metadata row; fallback rows carry it in
   * the row itself, as on 1.x. Compared to ::getBaseHash() (the current Live
   * hash) to detect an external edit.
   *
   * @return string|null
   *   NULL when the entity has no draft, or its draft predates this record.
   *
   * @see \Drupal\canvas\AutoSave\AutoSaveManager::getUnresolvedConflict()
   */
  public function getStoredBaseHash(EntityInterface $entity, ?string $workspace_id = NULL): ?string {
    if ($entity->id() === NULL) {
      return NULL;
    }
    $workspace_id ??= $this->getStagingWorkspaceId();
    $key = AutoSaveFallbackStore::targetKey($entity);
    $hash = $this->store->getMetadata($workspace_id, $key)[AutoSaveManager::AUTO_SAVE_STORED_ENTITY_HASH_KEY]
      ?? $this->store->getDraft($workspace_id, $key)[AutoSaveManager::AUTO_SAVE_STORED_ENTITY_HASH_KEY]
      ?? NULL;
    return \is_string($hash) ? $hash : NULL;
  }

  /**
   * Records the base hash of a draft that has none yet.
   *
   * @param array<string, mixed> $entry
   *   The entry built by AutoSaveManager::saveEntity(); its `original_hash`
   *   is the current Live hash.
   */
  private function recordBaseHash(EntityInterface $entity, array $entry, string $workspace_id): void {
    $hash = $entry[AutoSaveManager::AUTO_SAVE_STORED_ENTITY_HASH_KEY] ?? NULL;
    if (!\is_string($hash) || $this->getStoredBaseHash($entity, $workspace_id) !== NULL) {
      return;
    }
    $this->store->mergeMetadata($workspace_id, AutoSaveFallbackStore::targetKey($entity), [
      AutoSaveManager::AUTO_SAVE_STORED_ENTITY_HASH_KEY => $hash,
    ]);
  }

  /**
   * Advances a draft's recorded base hash.
   *
   * Written wherever the draft's base hash is held: the metadata row and, for
   * a fallback draft, the row itself. Callers invalidate caches.
   *
   * @see \Drupal\canvas\AutoSave\AutoSaveManager::resolveConflict()
   */
  public function setStoredBaseHash(EntityInterface $entity, string $hash): void {
    \assert($entity->id() !== NULL);
    $workspace_id = $this->getStagingWorkspaceId();
    $key = AutoSaveFallbackStore::targetKey($entity);
    $this->store->mergeMetadata($workspace_id, $key, [AutoSaveManager::AUTO_SAVE_STORED_ENTITY_HASH_KEY => $hash]);
    $row = $this->store->getDraft($workspace_id, $key);
    if ($row !== NULL) {
      $row[AutoSaveManager::AUTO_SAVE_STORED_ENTITY_HASH_KEY] = $hash;
      $this->store->drafts($workspace_id)->set($key, $row);
    }
    $this->cache->delete(AutoSaveManager::getAutoSaveKey($entity));
  }

  /**
   * Re-keys staging bookkeeping after a content draft's langcode changed.
   *
   * The auto-save key carries the langcode, so the fallback row, metadata and
   * staged revision all move to the new language.
   *
   * @return bool
   *   TRUE when anything was re-keyed.
   *
   * @see \Drupal\canvas\AutoSave\AutoSaveManager::migrateLangcode()
   */
  public function migrateStagingKey(ContentEntityInterface $entity, string $old_langcode): bool {
    $type_id = $entity->getEntityTypeId();
    $id = (string) $entity->id();
    $new_langcode = $entity->language()->getId();
    $workspace_id = $this->getStagingWorkspaceId();
    $old_key = $type_id . ':' . $id . ':' . $old_langcode;
    $new_key = AutoSaveFallbackStore::targetKey($entity);
    $langcode_field = $entity->getEntityType()->getKey('langcode');

    // The langcode save deleted the old language's alias
    // (path_entity_translation_delete()). Drop the pid and re-language the
    // item so the draft creates a fresh alias instead of updating a deleted
    // one.
    // @see \Drupal\path\Plugin\Field\FieldType\PathItem::postSave()
    $rekey_path = static function (mixed $items) use ($new_langcode): mixed {
      if (!\is_array($items)) {
        return $items;
      }
      foreach ($items as &$path_item) {
        if (\is_array($path_item)) {
          unset($path_item['pid']);
          if (\array_key_exists('langcode', $path_item)) {
            $path_item['langcode'] = $new_langcode;
          }
        }
      }
      return $items;
    };

    $moved = FALSE;
    $draft = $this->store->getDraft($workspace_id, $old_key);
    if ($draft !== NULL) {
      $draft['langcode'] = $new_langcode;
      if (\is_string($langcode_field) && isset($draft['data'][$langcode_field])) {
        $draft['data'][$langcode_field] = [['value' => $new_langcode]];
      }
      if (isset($draft['data']['path'])) {
        $draft['data']['path'] = $rekey_path($draft['data']['path']);
      }
      $this->store->drafts($workspace_id)->set($new_key, $draft);
      $this->store->drafts($workspace_id)->delete($old_key);
      $moved = TRUE;
    }
    $metadata = $this->store->getMetadata($workspace_id, $old_key);
    if ($metadata !== []) {
      if (\array_key_exists(self::DRAFT_PATH_KEY, $metadata)) {
        $metadata[self::DRAFT_PATH_KEY] = $rekey_path($metadata[self::DRAFT_PATH_KEY]);
      }
      $this->store->mergeMetadata($workspace_id, $new_key, $metadata);
      $this->store->metadata($workspace_id)->delete($old_key);
      $moved = TRUE;
    }
    // Re-stage the tracked revision under the new langcode; its alias follows
    // via the recorded draft path.
    $staged = $this->loadTrackedRevision($entity);
    if ($staged !== NULL && $staged->hasTranslation($old_langcode) && \is_string($langcode_field)) {
      $this->executeInWorkspaceUnchecked($workspace_id, static function () use ($staged, $old_langcode, $langcode_field, $new_langcode): void {
        $staged->getTranslation($old_langcode)->set($langcode_field, $new_langcode)->save();
      });
      $moved = TRUE;
    }
    if ($moved) {
      $this->cache->delete($workspace_id . ':' . $old_key);
      $this->cache->delete($workspace_id . ':' . $new_key);
    }
    return $moved;
  }

  public function loadAutoSaveEntity(EntityInterface $entity, bool $bypassCache = FALSE): AutoSaveEntity {
    // Before the update path installs Workspaces there are no drafts.
    if (!$this->isWorkspacesInstalled()) {
      return AutoSaveEntity::empty();
    }
    $key = AutoSaveManager::getAutoSaveKey($entity);
    if (!$bypassCache) {
      $cached = $this->cache->get($key);
      if ($cached) {
        \assert($cached->data instanceof AutoSaveEntity);
        return $cached->data;
      }
    }

    // A fallback row shadows the primary store.
    if ($entity->id() !== NULL) {
      $row = $this->store->getDraft($this->getStagingWorkspaceId(), AutoSaveFallbackStore::targetKey($entity));
      if ($row !== NULL) {
        $auto_save_entity = $this->autoSaveEntityFromFallbackRow($row, $entity);
        $this->cache->set($key, $auto_save_entity, tags: [AutoSaveManager::CACHE_TAG]);
        return $auto_save_entity;
      }
    }

    if ($entity instanceof ContentEntityInterface) {
      return $this->loadWorkspaceStagedContentAutoSave($entity);
    }

    return AutoSaveEntity::empty();
  }

  /**
   * The draft a fallback row holds, as ::loadAutoSaveEntity() returns it.
   *
   * @param array<string, mixed> $row
   *   A fallback row.
   * @param \Drupal\Core\Entity\EntityInterface $target
   *   The stored entity the draft targets.
   */
  private function autoSaveEntityFromFallbackRow(array $row, EntityInterface $target): AutoSaveEntity {
    return new AutoSaveEntity($this->reconstructDraft($row, $target), $row['data_hash'] ?? NULL, $row['client_id'] ?? NULL, isset($row['updated']) ? (int) $row['updated'] : NULL);
  }

  /**
   * The normalized hash of the saved copy an auto-save draft is based on.
   *
   * Hashes what ::loadUnchangedBase() returns, never the staged copy, which
   * is the draft itself.
   *
   * @return string|null
   *   NULL when there's no saved base (config created in the workspace).
   */
  public function getBaseHash(EntityInterface $entity): ?string {
    $id = $entity->id();
    if ($id === NULL) {
      return NULL;
    }
    $base = $this->loadUnchangedBase($entity->getEntityTypeId(), (string) $id);
    return $base === NULL ? NULL : $this->hashBase($base);
  }

  /**
   * Hashes a Live copy as Live sees it.
   *
   * Normalization resolves computed fields at call time. The `path` field
   * looks up the URL alias, and inside a workspace that lookup returns the
   * alias staged there, so a draft that adds an alias would change its own
   * base hash and read as a conflict. Normalize outside the workspace.
   *
   * @param \Drupal\Core\Entity\EntityInterface $base
   *   What ::loadUnchangedBase() returned.
   */
  public function hashBase(EntityInterface $base): string {
    $normalize = static fn (): array => AutoSaveManager::normalizeEntity($base);
    $data = $base instanceof ConfigEntityInterface
      ? $normalize()
      : $this->workspaceManager()->executeOutsideWorkspace($normalize);
    return AutoSaveManager::generateHash($data);
  }

  /**
   * The pending list of a workspace, keyed by auto-save key.
   *
   * @param string|null $workspace_id
   *   Defaults to the staging workspace.
   *
   * @return array<string, array<string, mixed>>
   */
  public function getAllList(?string $workspace_id = NULL): array {
    // Before the update path installs Workspaces there are no drafts.
    if (!$this->isWorkspacesInstalled()) {
      return [];
    }
    $workspace_id ??= $this->getStagingWorkspaceId();
    if ($this->entityTypeManager->getStorage('workspace')->load($workspace_id) === NULL) {
      return [];
    }
    // Entity loads inside the workspace resolve to the staged copies.
    return $this->executeInWorkspaceUnchecked($workspace_id, function () use ($workspace_id): array {
      /** @var array<string, array<string, mixed>> $out */
      $out = [];
      foreach ($this->store->getAllDrafts($workspace_id) as $target_key => $row) {
        // Some labels are derived (e.g. PageRegion), so build an entity to get
        // it.
        $staged = $this->entityTypeManager->getStorage($row['entity_type'])->create($row['data']);
        $out[$workspace_id . ':' . $target_key] = [
          'entity_type' => $row['entity_type'],
          'entity_id' => $row['entity_id'] ?? $staged->id(),
          'data' => $row['data'],
          'langcode' => $staged->language()->getId(),
          'is_default_translation' => !($staged instanceof TranslatableInterface) || $staged->isDefaultTranslation(),
          'label' => self::labelForAutoSaveList($staged),
          'data_hash' => $row['data_hash'] ?? AutoSaveManager::generateHash(AutoSaveManager::normalizeEntity($staged)),
          AutoSaveManager::AUTO_SAVE_STORED_ENTITY_HASH_KEY => $row[AutoSaveManager::AUTO_SAVE_STORED_ENTITY_HASH_KEY] ?? NULL,
          'client_id' => $row['client_id'] ?? NULL,
          'owner' => (int) ($row['owner'] ?? 0),
          'updated' => (int) ($row['updated'] ?? $this->time->getRequestTime()),
        ];
      }
      $this->appendWorkspaceTrackedEntities($out, $workspace_id);
      \ksort($out);
      return $out;
    });
  }

  /**
   * Every fallback draft of one entity type, in every workspace.
   *
   * Reads only the fallback store, so never switches workspace; callers react
   * to events from users without workspace view access.
   *
   * @return list<array{workspace: string, key: string, entity: \Drupal\Core\Entity\EntityInterface}>
   *
   * @see \Drupal\canvas\AutoSave\AutoSaveManager::onCanvasConfigDelete()
   */
  public function findFallbackDraftsOfType(string $entity_type_id): array {
    $found = [];
    $storage = $this->entityTypeManager->getStorage($entity_type_id);
    foreach ($this->store->workspaceIds() as $workspace_id) {
      foreach ($this->store->getAllDrafts($workspace_id) as $key => $row) {
        if ($row['entity_type'] === $entity_type_id) {
          $found[] = [
            'workspace' => $workspace_id,
            'key' => (string) $key,
            'entity' => $storage->create($row['data']),
          ];
        }
      }
    }
    return $found;
  }

  /**
   * The fallback draft of one entity, in whichever workspace holds it.
   *
   * ::loadAutoSaveEntity() reads the staging workspace only. A config save
   * reaches Live whatever workspace is active, so the listener reconciling it
   * needs the saved entity's draft wherever it is. The cross-workspace lock
   * keeps a config draft to one workspace. Like ::findFallbackDraftsOfType(),
   * this reads only the fallback store and never switches workspace.
   *
   * @return array{workspace: string, draft: \Drupal\canvas\AutoSaveEntity}|null
   *   NULL when no workspace holds a draft of the entity.
   *
   * @see ::getFallbackDraftOwningWorkspaceId()
   * @see \Drupal\canvas\AutoSave\AutoSaveManager::onCanvasConfigEntitySave()
   */
  public function findFallbackDraftOfEntity(EntityInterface $entity): ?array {
    if ($entity->id() === NULL) {
      return NULL;
    }
    $key = AutoSaveFallbackStore::targetKey($entity);
    foreach ($this->store->workspaceIds() as $workspace_id) {
      $row = $this->store->getDraft($workspace_id, $key);
      if ($row !== NULL) {
        return [
          'workspace' => $workspace_id,
          'draft' => $this->autoSaveEntityFromFallbackRow($row, $entity),
        ];
      }
    }
    return NULL;
  }

  /**
   * Removes one fallback draft and its metadata from one workspace.
   */
  public function deleteFallbackDraft(string $workspace_id, string $key): void {
    $this->store->deleteTarget($workspace_id, $key);
    $this->markers->delete($workspace_id, $key);
    $this->cache->delete($workspace_id . ':' . $key);
    $this->cacheTagsInvalidator->invalidateTags([AutoSaveManager::CACHE_TAG]);
  }

  /**
   * Adds the entities core tracks in the workspace to the pending list.
   *
   * Pending content revisions.
   *
   * @param array<string, array<string, mixed>> $out
   */
  private function appendWorkspaceTrackedEntities(array &$out, string $workspace_id): void {
    $tracked = $this->workspaceAssociation()->getTrackedEntities($workspace_id);
    foreach ($tracked as $entity_type_id => $revision_map) {
      // Dependents (e.g. a staged page's path alias) aren't pending changes of
      // their own, and a draft marker stands for a fallback row already listed.
      // @see ::discardDependentStagedEntities()
      // @see \Drupal\canvas\AutoSave\Workspace\AutoSaveDraftMarkerManager
      if (\in_array($entity_type_id, self::DEPENDENT_ENTITY_TYPE_IDS, TRUE) || $entity_type_id === AutoSaveDraftMarker::ENTITY_TYPE_ID) {
        continue;
      }
      $storage = $this->entityTypeManager->getStorage($entity_type_id);
      if (!$storage instanceof RevisionableStorageInterface) {
        continue;
      }
      // The newest tracked revision is the draft.
      $latest = [];
      foreach ($revision_map as $revision_id => $entity_id) {
        $latest[(string) $entity_id] = \max((int) $revision_id, $latest[(string) $entity_id] ?? 0);
      }
      foreach ($latest as $entity_id => $revision_id) {
        $entity = $storage->loadRevision($revision_id);
        if (!$entity instanceof ContentEntityInterface) {
          continue;
        }
        $canonical = $this->loadUnchangedBase($entity_type_id, $entity_id);
        // One entry per translation that differs from canonical.
        // @see \Drupal\canvas\AutoSave\AutoSaveManager::getAutoSaveKey()
        foreach (\array_keys($entity->getTranslationLanguages()) as $langcode) {
          $translation = $entity->getTranslation($langcode);
          $key = $workspace_id . ':' . AutoSaveFallbackStore::targetKey($translation);
          if (isset($out[$key])) {
            continue;
          }
          $this->applyRecordedDraftPath($translation, $translation);
          $data_hash = AutoSaveManager::generateHash(AutoSaveManager::normalizeEntity($translation));
          if ($canonical instanceof ContentEntityInterface && $canonical->hasTranslation($langcode)) {
            // Hash Live as Live sees it; this runs inside the workspace.
            // @see ::hashBase()
            $canonical_hash = $this->hashBase($canonical->getTranslation($langcode));
            if (\hash_equals($canonical_hash, $data_hash) && !$this->hasStoredFormViolations($key)) {
              continue;
            }
          }
          $out[$key] = [
            'entity_type' => $entity_type_id,
            'entity_id' => $translation->id(),
            'data' => AutoSaveManager::toStorableArray($translation),
            'langcode' => $langcode,
            'is_default_translation' => $translation->isDefaultTranslation(),
            'label' => self::labelForAutoSaveList($translation),
            'data_hash' => $data_hash,
            AutoSaveManager::AUTO_SAVE_STORED_ENTITY_HASH_KEY => $this->getStoredBaseHash($translation, $workspace_id),
            'client_id' => $this->getStagedClientId($translation),
            'owner' => self::stagedRevisionOwner($translation),
            'updated' => $this->stagedRevisionTime($translation),
          ];
        }
      }
    }
  }

  /**
   * The editor recorded on the staged revision, falling back to the owner.
   *
   * @see ::stampAutoSaveWorkspaceRevisionMetadata()
   */
  private static function stagedRevisionOwner(ContentEntityInterface $entity): int {
    if ($entity instanceof RevisionLogInterface) {
      $revision_user = $entity->getRevisionUserId();
      if ($revision_user !== NULL) {
        return (int) $revision_user;
      }
    }
    return $entity instanceof EntityOwnerInterface ? (int) ($entity->getOwnerId() ?? 0) : 0;
  }

  /**
   * The time recorded on the staged revision, falling back to request time.
   *
   * @see ::stampAutoSaveWorkspaceRevisionMetadata()
   */
  private function stagedRevisionTime(ContentEntityInterface $entity): int {
    if ($entity instanceof RevisionLogInterface) {
      $revision_time = $entity->getRevisionCreationTime();
      if ($revision_time !== NULL) {
        return (int) $revision_time;
      }
    }
    return (int) $this->time->getRequestTime();
  }

  /**
   * Human-readable label for GET /auto-saves/pending (OpenAPI non-null).
   */
  private static function labelForAutoSaveList(EntityInterface $entity): string {
    $label = $entity->label();
    if ($label === NULL || $label === '') {
      return (string) $entity->id();
    }
    return (string) $label;
  }

  /**
   * Deletes every tracked pending revision of one entity from the workspace.
   */
  private function discardTrackedRevisions(string $type_id, string $eid, string $workspace_id): void {
    $storage = $this->entityTypeManager->getStorage($type_id);
    if (!$storage instanceof RevisionableStorageInterface) {
      return;
    }
    $tracked = $this->workspaceAssociation()->getTrackedEntities($workspace_id, $type_id, [$eid]);
    foreach (\array_keys($tracked[$type_id] ?? []) as $revision_id) {
      try {
        $storage->deleteRevision($revision_id);
      }
      catch (EntityStorageException) {
      }
    }
  }

  /**
   * Discards staged dependent entities (e.g. path aliases) of a host item.
   *
   * Otherwise they linger tracked and locked with no owner.
   */
  private function discardDependentStagedEntities(ContentEntityInterface $entity, string $workspace_id): void {
    try {
      $host_path = '/' . $entity->toUrl()->getInternalPath();
    }
    catch (\Exception) {
      // Entities without a canonical route cannot have aliases.
      return;
    }
    foreach (self::DEPENDENT_ENTITY_TYPE_IDS as $dependent_type_id) {
      if (!$this->entityTypeManager->hasDefinition($dependent_type_id)) {
        continue;
      }
      $storage = $this->entityTypeManager->getStorage($dependent_type_id);
      if (!$storage instanceof RevisionableStorageInterface) {
        continue;
      }
      $tracked = $this->workspaceAssociation()->getTrackedEntities($workspace_id, $dependent_type_id);
      foreach ($tracked[$dependent_type_id] ?? [] as $revision_id => $dependent_id) {
        $dependent = $storage->loadRevision($revision_id);
        if ($dependent instanceof ContentEntityInterface && $dependent->hasField('path') && $dependent->get('path')->value === $host_path) {
          $this->discardTrackedRevisions($dependent_type_id, (string) $dependent_id, $workspace_id);
        }
      }
    }
  }

  /**
   * Drops one translation from every workspace's draft after its Live delete.
   *
   * The delete runs outside any workspace, so the staging workspace is Main;
   * a named workspace whose staged revision still held the translation would
   * put it back into Live on publish. Discarding the whole staged revision
   * would drop the sibling translations' drafts too.
   *
   * @return list<string>
   *   The workspace IDs cleaned.
   *
   * @see \Drupal\canvas\Hook\AutoSaveHooks::entityTranslationDelete()
   */
  public function discardStagedTranslation(ContentEntityInterface $translation): array {
    // The save below re-fires hook_entity_translation_delete() for the staged
    // copy.
    if ($this->discardingTranslation) {
      return [];
    }
    $key = AutoSaveManager::getAutoSaveKey($translation);
    $id = $translation->id();
    $workspace_ids = [];
    if ($id !== NULL && $this->isWorkspacesInstalled()) {
      $target_key = AutoSaveFallbackStore::targetKey($translation);
      $workspace_ids = $this->store->workspaceIds();
      foreach ($workspace_ids as $workspace_id) {
        $this->store->deleteTarget($workspace_id, $target_key);
        $this->cache->delete($workspace_id . ':' . $target_key);
        if (!$translation->isDefaultTranslation() && $this->trackedRevisionIds($translation, $workspace_id) !== []) {
          $this->removeTranslationFromStagedRevision($translation, $workspace_id);
        }
      }
    }
    $this->cacheTagsInvalidator->invalidateTags([AutoSaveManager::CACHE_TAG]);
    $this->cache->delete($key);
    return $workspace_ids;
  }

  /**
   * Saves a workspace's staged revision without one of its translations.
   */
  private function removeTranslationFromStagedRevision(ContentEntityInterface $translation, string $workspace_id): void {
    $type_id = $translation->getEntityTypeId();
    $id = (string) $translation->id();
    $langcode = $translation->language()->getId();
    $this->executeInWorkspaceUnchecked($workspace_id, function () use ($type_id, $id, $langcode, $workspace_id): void {
      $storage = $this->entityTypeManager->getStorage($type_id);
      $storage->resetCache([$id]);
      $staged = $storage->load($id);
      if (!$staged instanceof ContentEntityInterface || !$staged->hasTranslation($langcode) || $staged->getTranslation($langcode)->isDefaultTranslation()) {
        return;
      }
      $previous_revision_ids = $this->trackedRevisionIds($staged, $workspace_id);
      $staged->removeTranslation($langcode);
      $this->discardingTranslation = TRUE;
      try {
        $staged->save();
      }
      finally {
        $this->discardingTranslation = FALSE;
      }
      $this->pruneToLatestRevision($staged, $previous_revision_ids);
    });
  }

  /**
   * Drops every workspace's rows for an entity deleted from Live.
   *
   * ::deleteEntity() discards in the staging workspace, and a Live delete
   * runs outside any workspace, so Main would be the only one cleaned. Core
   * drops the tracked revisions with the entity; this drops the fallback and
   * metadata rows it doesn't know about, in every translation, so no
   * workspace keeps listing the entity or refusing to publish over a draft
   * nothing can discard.
   *
   * @return list<string>
   *   The workspace IDs cleaned.
   */
  public function purgeDeletedEntity(EntityInterface $entity): array {
    if (!$this->isWorkspacesInstalled() || $entity->id() === NULL) {
      return [];
    }
    // Rows are keyed `{type}:{id}` or `{type}:{id}:{langcode}`.
    $prefix = $entity->getEntityTypeId() . ':' . $entity->id();
    // A config entity's staged translations are drafts of their own, keyed
    // `staged_language_config_override:{langcode}.{config name}`; they go
    // with the entity.
    // @see \Drupal\canvas\AutoSave\AutoSaveManager::groupConfigEntityAutoSaves()
    $override_prefix = StagedLanguageConfigOverride::ENTITY_TYPE_ID . ':';
    $override_suffix = $entity instanceof ConfigEntityInterface ? '.' . $entity->getConfigDependencyName() : NULL;
    $is_staged_override = static fn (string $key): bool => $override_suffix !== NULL && \str_starts_with($key, $override_prefix) && \str_ends_with($key, $override_suffix);
    $workspace_ids = $this->store->workspaceIds();
    foreach ($workspace_ids as $workspace_id) {
      foreach ([$this->store->drafts($workspace_id), $this->store->metadata($workspace_id)] as $collection) {
        foreach (\array_keys($collection->getAll()) as $key) {
          $key = (string) $key;
          if ($key === $prefix || \str_starts_with($key, $prefix . ':') || $is_staged_override($key)) {
            $collection->delete($key);
            $this->markers->delete($workspace_id, $key);
            $this->cache->delete($workspace_id . ':' . $key);
          }
        }
      }
    }
    $this->cacheTagsInvalidator->invalidateTags([AutoSaveManager::CACHE_TAG]);
    return $workspace_ids;
  }

  /**
   * Discards every store's draft of an entity in the staging workspace.
   */
  public function deleteEntity(EntityInterface $entity): void {
    // Before the update path installs Workspaces there are no drafts.
    if (!$this->isWorkspacesInstalled()) {
      return;
    }
    $workspace_id = $this->getStagingWorkspaceId();
    if ($entity->id() !== NULL) {
      $key = AutoSaveFallbackStore::targetKey($entity);
      $this->store->deleteTarget($workspace_id, $key);
      $this->markers->delete($workspace_id, $key);
    }
    if ($entity instanceof ContentEntityInterface && $entity->id() !== NULL) {
      $this->discardTrackedRevisions($entity->getEntityTypeId(), (string) $entity->id(), $workspace_id);
      $this->discardDependentStagedEntities($entity, $workspace_id);
    }
    $this->cacheTagsInvalidator->invalidateTags([AutoSaveManager::CACHE_TAG]);
    $this->cache->delete(AutoSaveManager::getAutoSaveKey($entity));
  }

  /**
   * Saves every config fallback draft of a workspace to Live.
   *
   * Runs in core's pre-publish event, inside the publish transaction. A draft
   * that saves leaves the fallback store; one that fails stays and is
   * reported.
   *
   * Content rows are skipped: core already captured the revisions it will
   * promote, so a revision saved now would be lost. They block the publish
   * until re-saved or discarded.
   *
   * @return array<string, \Throwable>
   *   The failures, keyed by auto-save key.
   *
   * @see \Drupal\canvas\EventSubscriber\AutoSave\AutoSaveWorkspacePublishSubscriber::onPrePublish()
   * @see \Drupal\workspaces\WorkspacePublisher::publish()
   */
  public function stageFallbackDrafts(string $workspace_id): array {
    return $this->executeInWorkspaceUnchecked($workspace_id, function () use ($workspace_id): array {
      $failures = [];
      $this->executePublishTimeStaging(function () use ($workspace_id, &$failures): void {
        foreach ($this->store->getAllDrafts($workspace_id) as $key => $row) {
          if ($this->entityTypeManager->getDefinition($row['entity_type'])->entityClassImplements(ContentEntityInterface::class)) {
            continue;
          }
          $storage = $this->entityTypeManager->getStorage($row['entity_type']);
          $target = $storage->load($row['entity_id'] ?? '');
          $draft = $this->reconstructDraft($row, $target);
          try {
            if ($draft instanceof AutoSavePublishAwareInterface) {
              $draft->autoSavePublish();
            }
            $draft->save();
          }
          catch (\Throwable $e) {
            $failures[$workspace_id . ':' . $key] = $e;
            continue;
          }
          $this->store->drafts($workspace_id)->delete((string) $key);
          $this->cache->delete($workspace_id . ':' . $key);
        }
      });
      $this->cacheTagsInvalidator->invalidateTags([AutoSaveManager::CACHE_TAG]);
      return $failures;
    });
  }

  /**
   * Clears every Canvas staging store for one workspace after its publish.
   *
   * Core clears its own tracking; this removes fallback rows, metadata, form
   * violations and caches.
   *
   * @see \Drupal\canvas\EventSubscriber\AutoSave\AutoSaveWorkspacePublishSubscriber::onPostPublish()
   */
  public function clearWorkspaceStores(string $workspace_id): void {
    $this->markers->deleteWorkspace($workspace_id);
    $this->store->deleteWorkspace($workspace_id);
    $prefix = $workspace_id . ':';
    $collections = [
      AutoSaveManager::FORM_VIOLATIONS_STORE,
      AutoSaveManager::COMPONENT_INSTANCE_FORM_VIOLATIONS_STORE,
    ];
    foreach ($collections as $collection) {
      $store = $this->keyValueFactory->get($collection);
      foreach (\array_keys($store->getAll()) as $key) {
        if (\str_starts_with((string) $key, $prefix)) {
          $store->delete((string) $key);
        }
      }
    }
    $this->cacheTagsInvalidator->invalidateTags([AutoSaveManager::CACHE_TAG]);
    $this->cache->deleteAll();
  }

  /**
   * Discards every draft in the staging workspace.
   */
  public function deleteAll(): void {
    $workspace_id = $this->getStagingWorkspaceId();
    // Before the tracked loop below: a deleted marker drops its own tracking.
    $this->markers->deleteWorkspace($workspace_id);
    $this->store->deleteWorkspace($workspace_id);
    // Tracked revisions are staging too; drop them or they reappear.
    $tracked = $this->workspaceAssociation()->getTrackedEntities($workspace_id);
    foreach ($tracked as $entity_type_id => $revision_map) {
      foreach (\array_unique($revision_map) as $entity_id) {
        $this->discardTrackedRevisions($entity_type_id, (string) $entity_id, $workspace_id);
      }
    }
    $this->cacheTagsInvalidator->invalidateTags([AutoSaveManager::CACHE_TAG]);
    $this->cache->deleteAll();
  }

  /**
   * Opaque token for concurrent-edit checks.
   *
   * Derived from the saved base so it stays stable across auto-saves and only
   * changes when the entity itself is saved.
   *
   * @see ::loadUnchangedBase()
   */
  public function getAutoSaveStartingPoint(EntityInterface $entity): string|int|null {
    \assert($entity->id() !== NULL);
    $saved_entity = $this->loadUnchangedBase($entity->getEntityTypeId(), (string) $entity->id());
    if ($saved_entity === NULL) {
      return NULL;
    }
    $auto_save_start_revision = $saved_entity instanceof RevisionableInterface
      ? $saved_entity->getRevisionId()
      : \hash('xxh64', \json_encode($saved_entity->toArray(), JSON_THROW_ON_ERROR));
    if ($saved_entity instanceof EntityChangedInterface) {
      $auto_save_start_revision .= '-' . $saved_entity->getChangedTime();
    }
    return $auto_save_start_revision;
  }

  /**
   * Loads the saved copy an auto-save draft is based on.
   *
   * Content loads outside the workspace, where loadUnchanged() would return
   * the draft itself. Config drafts are fallback rows, so config loads as is,
   * without language overrides.
   */
  public function loadUnchangedBase(string $entityTypeId, string|int $id): ?EntityInterface {
    $storage = $this->entityTypeManager->getStorage($entityTypeId);
    if ($this->entityTypeManager->getDefinition($entityTypeId) instanceof ConfigEntityTypeInterface) {
      // Stored only in auto-save, so there are no overrides, and load() can
      // return a memoized copy.
      if ($storage instanceof StagedConfigUpdateStorage || $storage instanceof StagedLanguageConfigOverrideStorage) {
        return $storage->loadUnchanged($id);
      }
      // Override-free: with the request's config override language applied,
      // the base hash would differ between requests in different languages.
      \assert($storage instanceof ConfigEntityStorageInterface);
      $storage->resetCache([$id]);
      return $storage->loadOverrideFree($id);
    }
    return $this->workspaceManager()->executeOutsideWorkspace(static fn () => $storage->loadUnchanged($id));
  }

  /**
   * The Live copy of a content entity, bypassing the active workspace.
   *
   * Inside a workspace, loads and route upcasts return the staged revision.
   * This returns the saved copy it is based on, in the same translation.
   * Outside a workspace, or for an unsaved entity, the entity itself.
   */
  public function loadLiveVersion(ContentEntityInterface $entity): ContentEntityInterface {
    if ($entity->isNew() || $this->workspaceManager === NULL || !$this->workspaceManager->hasActiveWorkspace()) {
      return $entity;
    }
    $live = $this->loadUnchangedBase($entity->getEntityTypeId(), (string) $entity->id());
    if (!$live instanceof ContentEntityInterface) {
      return $entity;
    }
    $langcode = $entity->language()->getId();
    return $live->hasTranslation($langcode) ? $live->getTranslation($langcode) : $live;
  }

}
