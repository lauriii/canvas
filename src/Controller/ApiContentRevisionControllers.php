<?php

declare(strict_types=1);

namespace Drupal\canvas\Controller;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\ComponentSource\ComponentSourceManager;
use Drupal\canvas\Entity\Page;
use Drupal\canvas\Plugin\DataType\ComponentInputs;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItem;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList;
use Drupal\content_translation\FieldTranslationSynchronizerInterface;
use Drupal\Core\Entity\ContentEntityTypeInterface;
use Drupal\Core\Entity\EntityInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Entity\Query\QueryInterface;
use Drupal\Core\Entity\RevisionableStorageInterface;
use Drupal\Core\Field\FieldDefinitionInterface;
use Drupal\Core\Field\FieldItemListInterface;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\HttpKernel\Exception\UnprocessableEntityHttpException;

/**
 * HTTP API for a page's history: its revisions, and restoring one.
 *
 * Restoring does not publish. It turns the revision into the page's draft, so
 * it is reviewed and published like any other change.
 *
 * Every endpoint works in the translation the editor edits: the language of
 * the page as the route upcasts it. That falls back to another translation
 * when the page has none in the negotiated content language.
 *
 * @internal This HTTP API is intended only for the Canvas UI.
 *
 * @todo https://www.drupal.org/i/3498525 should generalize this to all eligible content entity types.
 */
final class ApiContentRevisionControllers extends ApiControllerBase {

  use AutoSaveValidateTrait;

  /**
   * How many revisions the history lists per request.
   */
  private const int LIMIT = 25;

  public function __construct(
    private readonly EntityTypeManagerInterface $entityTypeManager,
    private readonly AutoSaveManager $autoSaveManager,
    private readonly ComponentSourceManager $componentSourceManager,
    // The synchronizer belongs to content_translation, an optional dependency,
    // so it is NULL when that module is not installed.
    // @see \Drupal\canvas\CanvasServiceProvider
    private readonly ?FieldTranslationSynchronizerInterface $translationSynchronizer = NULL,
  ) {}

  /**
   * Lists the revisions of a page in the language being edited, newest first.
   *
   * The `before` query parameter, a revision ID, lists the revisions older
   * than it.
   */
  public function list(Request $request, Page $canvas_page): JsonResponse {
    $before = $request->query->get('before');
    if ($before !== NULL && !\ctype_digit((string) $before)) {
      throw new BadRequestHttpException('The before parameter must be a revision ID.');
    }
    $storage = self::storage($this->entityTypeManager);
    $langcode = $canvas_page->language()->getId();
    // One more than a page holds, to tell whether there are more.
    $query = self::translationRevisionQuery($storage, $canvas_page, $langcode)
      ->range(0, self::LIMIT + 1);
    if ($before !== NULL) {
      $revision_key = $storage->getEntityType()->getKey('revision');
      \assert(\is_string($revision_key));
      $query->condition($revision_key, (int) $before, '<');
    }
    $result = $query->execute();
    \assert(\is_array($result));
    // The extra one, if any, is loaded too: what a listed revision did
    // depends on the one before it.
    $fetched_ids = \array_keys($result);
    $has_more = \count($fetched_ids) > self::LIMIT;

    $live_row_id = self::liveRowRevisionId($storage, $canvas_page, $langcode);
    $loaded = $storage->loadMultipleRevisions($fetched_ids);
    // Newest first: in the query's order.
    $translations = [];
    foreach ($fetched_ids as $revision_id) {
      $revision = $loaded[$revision_id] ?? NULL;
      \assert($revision instanceof Page);
      $translation = $revision->getTranslation($langcode);
      \assert($translation instanceof Page);
      $translations[] = $translation;
    }
    $revisions = [];
    foreach (\array_slice($translations, 0, self::LIMIT) as $index => $translation) {
      $previous = $translations[$index + 1] ?? NULL;
      $revisions[] = self::describeRevision($translation, (int) $translation->getRevisionId() === $live_row_id) + [
        'event' => self::event($translation->isPublished(), $previous?->isPublished()),
      ];
    }
    return new JsonResponse([
      'revisions' => $revisions,
      'hasMore' => $has_more,
      'liveRevisionId' => self::defaultRevisionId($storage, $canvas_page),
      'draft' => $this->draft($canvas_page),
      'canRestore' => $canvas_page->access('update'),
    ]);
  }

  /**
   * Describes a revision of a page, in one of its translations.
   *
   * @param \Drupal\canvas\Entity\Page $translation
   *   The revision, in the language being edited.
   * @param bool $live
   *   Whether its content in this language is what the page shows now.
   *
   * @return array{id: int, created: int, author: string|null, message: string|null, title: string, published: bool, live: bool}
   *   The revision's metadata.
   *
   * @see \Drupal\canvas\Controller\ApiLayoutController::getRevision()
   */
  public static function describeRevision(Page $translation, bool $live): array {
    $message = $translation->getRevisionLogMessage();
    return [
      'id' => (int) $translation->getRevisionId(),
      'created' => (int) $translation->getRevisionCreationTime(),
      'author' => self::displayName($translation),
      'message' => \in_array($message, ['', NULL], TRUE) ? NULL : $message,
      'title' => (string) $translation->label(),
      'published' => $translation->isPublished(),
      'live' => $live,
    ];
  }

  /**
   * What a revision did.
   *
   * Judged by whether it and the revision before it are published.
   *
   * @param bool $published
   *   Whether the revision is published.
   * @param bool|null $previous_published
   *   Whether the revision before it in the language is published, or NULL if
   *   there is none.
   *
   * @return 'created'|'published'|'unpublished'|'saved'
   *   'published' if it went live, 'unpublished' if it took the page offline,
   *   'saved' if it changed the page while offline, and 'created' for an
   *   unpublished first revision.
   */
  private static function event(bool $published, ?bool $previous_published): string {
    // ponytail: with older revisions deleted, the oldest left reads as
    // 'created'. Compare against the page's first revision ID if that matters.
    return match (TRUE) {
      $published => 'published',
      $previous_published === NULL => 'created',
      $previous_published => 'unpublished',
      default => 'saved',
    };
  }

  /**
   * The display name of who made a revision, if their account still exists.
   */
  private static function displayName(Page $revision): ?string {
    $name = $revision->getRevisionUser()?->getDisplayName();
    return $name === NULL ? NULL : (string) $name;
  }

  /**
   * Whether a revision's content in a language is what the page shows now.
   *
   * @param \Drupal\Core\Entity\RevisionableStorageInterface $storage
   *   The page storage.
   * @param \Drupal\canvas\Entity\Page $page
   *   The page.
   * @param int $revision_id
   *   A revision of the page.
   * @param string $langcode
   *   The language being edited.
   *
   * @return bool
   *   TRUE for the default revision, and for the revision the history marks
   *   as live.
   */
  public static function isLive(RevisionableStorageInterface $storage, Page $page, int $revision_id, string $langcode): bool {
    return $revision_id === self::defaultRevisionId($storage, $page)
      || $revision_id === self::liveRowRevisionId($storage, $page, $langcode);
  }

  /**
   * The revision the history marks as live in a language.
   *
   * The history only lists revisions that changed the language, so it does
   * not list the default revision when that only changed another translation.
   * Like core's revision overview, the live one is then the newest listed
   * revision that was the default revision: its content in this language is
   * what the default revision still shows. No revision newer than the default
   * revision was ever the default, so this is the default revision itself
   * when it is listed.
   *
   * @return int|null
   *   The revision ID, or NULL if no listed revision was ever the default.
   *
   * @see \Drupal\node\Controller\NodeController::revisionOverview()
   */
  private static function liveRowRevisionId(RevisionableStorageInterface $storage, Page $page, string $langcode): ?int {
    $entity_type = $storage->getEntityType();
    \assert($entity_type instanceof ContentEntityTypeInterface);
    $revision_default_key = $entity_type->getRevisionMetadataKey('revision_default');
    \assert(\is_string($revision_default_key));
    $ids = self::translationRevisionQuery($storage, $page, $langcode)
      ->condition($revision_default_key, TRUE)
      ->range(0, 1)
      ->execute();
    \assert(\is_array($ids));
    return $ids === [] ? NULL : (int) \array_key_first($ids);
  }

  /**
   * Queries the revisions that changed a translation of a page, newest first.
   *
   * Only revisions that changed this translation: others look identical to
   * their predecessor in this language.
   */
  private static function translationRevisionQuery(RevisionableStorageInterface $storage, Page $page, string $langcode): QueryInterface {
    $entity_type = $storage->getEntityType();
    $id_key = $entity_type->getKey('id');
    $langcode_key = $entity_type->getKey('langcode');
    $revision_key = $entity_type->getKey('revision');
    \assert(\is_string($id_key) && \is_string($langcode_key) && \is_string($revision_key));
    $id = $page->id();
    \assert($id !== NULL);
    return $storage->getQuery()
      ->accessCheck(FALSE)
      ->allRevisions()
      ->condition($id_key, $id)
      ->condition($langcode_key, $langcode)
      ->condition('revision_translation_affected', TRUE, '=', $langcode)
      ->sort($revision_key, 'DESC');
  }

  /**
   * The page's unpublished changes in the language being edited, if any.
   *
   * They are on top of the live revision; restoring another replaces them.
   *
   * @param \Drupal\canvas\Entity\Page $translation
   *   The page, in the language being edited.
   *
   * @return array{updated: int, author: string|null}|null
   *   When they were last saved, and by whom.
   */
  private function draft(Page $translation): ?array {
    $entry = $this->autoSaveManager->getAutoSaveEntryMetadata($translation);
    if ($entry === NULL) {
      return NULL;
    }
    $owner = $entry['owner'] > 0 ? $this->entityTypeManager->getStorage('user')->load($entry['owner']) : NULL;
    return [
      'updated' => $entry['updated'],
      'author' => $owner === NULL ? NULL : (string) $owner->label(),
    ];
  }

  /**
   * Makes a revision of a page its draft, in the language being edited.
   *
   * Replaces the page's current draft in that language, if it has one. The
   * request carries the client's `autoSaves` for the page's layout, so a
   * client that does not have the latest changes gets a conflict, as it does
   * for layout writes.
   *
   * @see \Drupal\canvas\Controller\ApiLayoutController::post()
   */
  public function restore(Request $request, Page $canvas_page, Page $canvas_page_revision): JsonResponse {
    if ((string) $canvas_page_revision->id() !== (string) $canvas_page->id()) {
      throw new NotFoundHttpException();
    }
    // The route checks update access on the page. Core forbids reverting to
    // the default revision, but restoring it is how a draft is discarded.
    if (!$canvas_page_revision->isDefaultRevision() && !$canvas_page_revision->access('revert')) {
      throw new AccessDeniedHttpException();
    }
    $body = self::decode($request);
    if (!\array_key_exists('autoSaves', $body)) {
      throw new BadRequestHttpException('Missing autoSaves');
    }
    if (!\array_key_exists('clientInstanceId', $body)) {
      throw new BadRequestHttpException('Missing clientInstanceId');
    }
    ['autoSaves' => $auto_saves, 'clientInstanceId' => $client_instance_id] = $body;
    if (!\is_array($auto_saves) || !\is_string($client_instance_id)) {
      throw new BadRequestHttpException('autoSaves must be an object, and clientInstanceId a string.');
    }

    $storage = self::storage($this->entityTypeManager);
    $langcode = $canvas_page->language()->getId();
    // Start from the stored page, as editing does, and take the revision's
    // content.
    $id = $canvas_page->id();
    \assert($id !== NULL);
    $stored = $storage->loadUnchanged($id);
    \assert($stored instanceof Page);
    $draft = $stored->getTranslation($langcode);
    \assert($draft instanceof Page);

    // Pages are never edited through a per-content template, so the page
    // translation is the whole auto-save scope of their layout.
    // @see \Drupal\canvas\Controller\ApiLayoutController::getAutoSaveScope()
    $this->validateAutoSaves([$draft], $auto_saves, $client_instance_id);

    if (!$canvas_page_revision->hasTranslation($langcode)) {
      throw new UnprocessableEntityHttpException('This version has no translation in the language being edited.');
    }
    $existing = $this->autoSaveManager->getAutoSaveEntity($draft, bypass_cache: TRUE);
    if ($existing->isEmpty() && self::isLive($storage, $canvas_page, (int) $canvas_page_revision->getRevisionId(), $langcode)) {
      throw new UnprocessableEntityHttpException('This version is what the page shows now, and the page has no unpublished changes to replace.');
    }
    $source = $canvas_page_revision->getTranslation($langcode);
    \assert($source instanceof Page);

    // Drop the existing draft and what is kept beside it: its form violations,
    // and the baseline its conflicts are detected against. Without a draft
    // there is nothing to drop, and saving derives the baseline from storage.
    if (!$existing->isEmpty()) {
      \assert($existing->entity !== NULL);
      // Component instance form violations are keyed by component UUID, which
      // the page's translations share. While another translation has a draft,
      // they may be that draft's, and dropping them would let it publish
      // invalid block settings. Keeping them can only keep this draft from
      // publishing until the component's form is submitted again.
      $other_drafts = \array_filter(
        $this->autoSaveManager->getTranslationGroupAutoSaves($draft),
        static fn (EntityInterface $member): bool => $member->language()->getId() !== $langcode,
      );
      $this->autoSaveManager->delete($existing->entity, component_instance_violations: $other_drafts === []);
    }

    $this->copyRevisionContent($source, $draft);
    // Canvas drops the draft when it matches what is stored.
    $this->autoSaveManager->saveEntity($draft, $client_instance_id);
    return new JsonResponse([
      'hasDraft' => !$this->autoSaveManager->getAutoSaveEntity($draft, bypass_cache: TRUE)->isEmpty(),
      'autoSaves' => $this->getAutoSaveHashes([$draft]),
    ]);
  }

  /**
   * Copies a revision's content onto a page translation.
   *
   * What only says who saved it and when, the page's identity, and whether it
   * is published stay as they are now.
   *
   * A non-default translation shares its untranslatable fields, and the
   * untranslatable properties of its translatable fields, with the other
   * translations: publishing it synchronizes them onto every translation. So
   * restoring one copies only what is its own. Canvas keeps component trees
   * structurally symmetric across translations, so copying an old structure
   * onto a translation would restructure the default translation on publish.
   * Rather than refusing such a restore, it keeps the current structure, and
   * copies the revision's translated inputs and labels onto the components
   * that still exist, matched by UUID. Components added since keep their
   * current inputs, and removed ones are not brought back. That is what a
   * translator can change in the editor.
   *
   * @param \Drupal\canvas\Entity\Page $source
   *   The revision, in the language being edited.
   * @param \Drupal\canvas\Entity\Page $draft
   *   The stored page, in the same language.
   *
   * @see \Drupal\canvas\ContentTranslation\ComponentTreeFieldSymmetricalTranslationSynchronizer
   */
  private function copyRevisionContent(Page $source, Page $draft): void {
    $entity_type = $draft->getEntityType();
    \assert($entity_type instanceof ContentEntityTypeInterface);
    $kept_keys = ['id', 'revision', 'uuid', 'langcode', 'published', 'owner'];
    $keep = [
      ...\array_values(\array_filter(\array_intersect_key($entity_type->getKeys(), \array_flip($kept_keys)))),
      ...\array_values($entity_type->getRevisionMetadataKeys()),
      'default_langcode',
      'revision_translation_affected',
    ];
    $is_default_translation = $draft->isDefaultTranslation();
    foreach ($source->getFields(FALSE) as $field_name => $items) {
      $definition = $items->getFieldDefinition();
      if (\in_array($field_name, $keep, TRUE)
        || $definition->getType() === 'changed'
        // The translation's own bookkeeping, not its content.
        || \str_starts_with($field_name, 'content_translation_')) {
        continue;
      }
      if ($is_default_translation) {
        $draft->set($field_name, $items->getValue());
        continue;
      }
      if (!$definition->isTranslatable()) {
        continue;
      }
      $synchronized = $this->synchronizedProperties($definition);
      if ($synchronized === []) {
        $draft->set($field_name, $items->getValue());
      }
      elseif ($items instanceof ComponentTreeItemList) {
        $current = $draft->get($field_name);
        \assert($current instanceof ComponentTreeItemList);
        $this->copyComponentTranslations($items, $current, $synchronized);
      }
      else {
        self::copyUnsynchronizedProperties($items, $draft->get($field_name), $synchronized);
      }
    }
  }

  /**
   * The properties of a field that all translations share.
   *
   * @return string[]
   *   Property names, empty when every property is translated.
   */
  private function synchronizedProperties(FieldDefinitionInterface $definition): array {
    return $this->translationSynchronizer?->getFieldSynchronizedProperties($definition) ?? [];
  }

  /**
   * Copies translated inputs and labels between trees, by component UUID.
   *
   * Inputs are stored in the shape of a component version, so they are only
   * copied between instances of the same version. When the revision's
   * instance is of an older version than the current one, it is first brought
   * up to date, as the editor does when it loads a page. When that is not
   * possible, the current instance keeps its inputs: storing the old values
   * under the current version would make them invalid or misread them.
   *
   * @param \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList $source
   *   The revision's tree.
   * @param \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList $target
   *   The current tree, whose structure is kept.
   * @param string[] $synchronized
   *   The properties all translations share.
   *
   * @see \Drupal\canvas\ComponentSource\ComponentSourceManager::updateComponentInstances()
   */
  private function copyComponentTranslations(ComponentTreeItemList $source, ComponentTreeItemList $target, array $synchronized): void {
    $copy_inputs = !\in_array('inputs', $synchronized, TRUE);
    $copy_label = !\in_array('label', $synchronized, TRUE);
    $updated_source = NULL;
    foreach ($target as $target_item) {
      \assert($target_item instanceof ComponentTreeItem);
      $source_item = $source->getComponentTreeItemByUuid($target_item->getUuid());
      // A UUID is only the same component when it is of the same component.
      if ($source_item === NULL || $source_item->getComponentId() !== $target_item->getComponentId()) {
        continue;
      }
      if ($copy_label) {
        $target_item->set('label', $source_item->get('label')->getValue());
      }
      if (!$copy_inputs) {
        continue;
      }
      if ($source_item->getComponentVersion() !== $target_item->getComponentVersion()) {
        $updated_source ??= $this->updatedComponentTree($source);
        $source_item = $updated_source->getComponentTreeItemByUuid($target_item->getUuid());
        if ($source_item === NULL || $source_item->getComponentVersion() !== $target_item->getComponentVersion()) {
          continue;
        }
      }
      $inputs = $target_item->get('inputs');
      \assert($inputs instanceof ComponentInputs);
      // Only the inputs that the current version of the component translates:
      // the others are shared with the other translations. An input the
      // revision has no value for keeps its current value.
      $translated = \array_intersect_key($source_item->getInputs() ?? [], \array_flip($inputs->getTranslatableInputKeys()));
      if ($translated !== []) {
        $target_item->setInput([...($target_item->getInputs() ?? []), ...$translated]);
      }
    }
  }

  /**
   * A revision's component tree, with its components brought up to date.
   *
   * Updating runs on every translation of the entity, so it runs on a copy of
   * it, leaving the revision as it was loaded.
   *
   * @param \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList $tree
   *   The revision's tree, in the language being edited.
   *
   * @return \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList
   *   The same tree of a copy of the revision, updated where possible.
   */
  private function updatedComponentTree(ComponentTreeItemList $tree): ComponentTreeItemList {
    $field_name = $tree->getName();
    \assert(\is_string($field_name));
    $translation = $tree->getEntity();
    \assert($translation instanceof Page);
    $copy = (clone $translation->getUntranslated())->getTranslation($translation->language()->getId());
    $updated = $copy->get($field_name);
    \assert($updated instanceof ComponentTreeItemList);
    $this->componentSourceManager->updateComponentInstances($updated);
    return $updated;
  }

  /**
   * Copies a field's translated properties, keeping its shared ones.
   *
   * When the revision has a different number of items, they cannot be matched
   * with the current ones, so the field stays as it is.
   *
   * @param \Drupal\Core\Field\FieldItemListInterface $source
   *   The revision's field.
   * @param \Drupal\Core\Field\FieldItemListInterface $target
   *   The current field.
   * @param string[] $synchronized
   *   The properties all translations share.
   */
  private static function copyUnsynchronizedProperties(FieldItemListInterface $source, FieldItemListInterface $target, array $synchronized): void {
    $current = $target->getValue();
    $restored = $source->getValue();
    if (\count($current) !== \count($restored)) {
      return;
    }
    $shared_keys = \array_flip($synchronized);
    foreach ($restored as $delta => $values) {
      $restored[$delta] = [
        ...\array_diff_key($values, $shared_keys),
        ...\array_intersect_key($current[$delta], $shared_keys),
      ];
    }
    $target->setValue($restored);
  }

  /**
   * The ID of the page's default revision.
   */
  private static function defaultRevisionId(RevisionableStorageInterface $storage, Page $page): int {
    $id = $page->id();
    \assert($id !== NULL);
    $default = $storage->load($id);
    \assert($default instanceof Page);
    return (int) $default->getRevisionId();
  }

  /**
   * The page storage.
   */
  public static function storage(EntityTypeManagerInterface $entity_type_manager): RevisionableStorageInterface {
    $storage = $entity_type_manager->getStorage(Page::ENTITY_TYPE_ID);
    \assert($storage instanceof RevisionableStorageInterface);
    return $storage;
  }

}
