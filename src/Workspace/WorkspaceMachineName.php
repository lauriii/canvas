<?php

declare(strict_types=1);

namespace Drupal\canvas\Workspace;

use Drupal\canvas\AutoSave\Workspace\AutoSaveFallbackStore;
use Drupal\Component\Transliteration\TransliterationInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\State\StateInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * Derives a unique workspace ID from a label.
 *
 * Core's workspace form derives the ID in the browser (the machine_name form
 * element); the Canvas API takes only a label, so the derivation runs here.
 * Nothing reserves the ID between derivation and save: two concurrent
 * creates with the same label derive the same ID and the second save fails
 * on the storage's primary key.
 *
 * @see \Drupal\canvas\Controller\ApiWorkspaceController::create()
 * @see \Drupal\workspaces\Entity\Workspace::baseFieldDefinitions()
 */
final class WorkspaceMachineName {

  /**
   * A run of characters the workspace ID's Regex constraint rejects.
   *
   * Each run becomes one underscore.
   */
  public const string DISALLOWED_CHARACTERS = '/[^a-z0-9_]+/';

  /**
   * Prefix for an ID that would otherwise be empty or start with a digit.
   */
  public const string PREFIX = 'workspace_';

  /**
   * Longest ID the per-workspace key-value collections accept.
   *
   * Shorter than the entity's own 128-character limit.
   *
   * @see \Drupal\canvas\AutoSave\Workspace\AutoSaveFallbackStore::MAX_WORKSPACE_ID_LENGTH
   */
  public const int MAX_LENGTH = AutoSaveFallbackStore::MAX_WORKSPACE_ID_LENGTH;

  public function __construct(
    #[Autowire(service: 'transliteration')]
    private readonly TransliterationInterface $transliteration,
    private readonly EntityTypeManagerInterface $entityTypeManager,
    private readonly StateInterface $state,
  ) {}

  /**
   * Derives an ID no existing or recently deleted workspace uses.
   *
   * @param string $label
   *   The workspace label.
   *
   * @return string
   *   The transliterated, lowercased label with disallowed characters
   *   collapsed to underscores, prefixed when empty or starting with a digit,
   *   truncated to ::MAX_LENGTH, and numbered when taken. Core reserves a
   *   deleted workspace's ID until its data is purged, so those count as
   *   taken too.
   *
   * @see \Drupal\workspaces\Plugin\Validation\Constraint\DeletedWorkspaceConstraintValidator
   */
  public function fromLabel(string $label): string {
    $base = \mb_strtolower($this->transliteration->transliterate($label, 'en'));
    $base = \trim((string) \preg_replace(self::DISALLOWED_CHARACTERS, '_', $base), '_');
    if ($base === '' || \ctype_digit($base[0])) {
      $base = \rtrim(self::PREFIX . $base, '_');
    }
    $base = \substr($base, 0, self::MAX_LENGTH);

    // Each candidate is checked on its own: once the suffix truncates the base,
    // a candidate no longer starts with the base, so a STARTS_WITH query on the
    // base would miss it.
    $storage = $this->entityTypeManager->getStorage('workspace');
    $deleted = $this->state->get('workspace.deleted', []);

    $id = $base;
    $suffix = 0;
    while (isset($deleted[$id]) || $storage->load($id) !== NULL) {
      $suffix++;
      $tail = '_' . $suffix;
      $id = \substr($base, 0, self::MAX_LENGTH - \strlen($tail)) . $tail;
    }
    return $id;
  }

}
