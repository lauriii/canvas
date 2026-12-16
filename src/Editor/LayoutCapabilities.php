<?php

declare(strict_types=1);

namespace Drupal\canvas\Editor;

use Drupal\canvas\ContentTranslation\ComponentTreeFieldSymmetricalTranslationSynchronizer;
use Drupal\canvas\Controller\ApiLayoutController;
use Drupal\canvas\Entity\ComponentTreeConfigEntityBase;
use Drupal\canvas\Plugin\Canvas\ComponentSource\Marker;
use Drupal\canvas\Plugin\Canvas\ComponentSource\PatternComponent;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList;
use Drupal\canvas\Style\ComponentStyles;
use Drupal\content_translation\FieldTranslationSynchronizerInterface;
use Drupal\Core\Entity\EntityTypeBundleInfoInterface;
use Drupal\Core\Entity\FieldableEntityInterface;
use Drupal\Core\Session\AccountProxyInterface;
use Drupal\Core\TypedData\TranslatableInterface;

/**
 * The layout edits the server refuses, as capabilities for the editor.
 *
 * Every capability is computed by the function that enforces it on write, so
 * what the layout API advertises and what it refuses cannot drift apart.
 *
 * Capabilities depend on the current user and translation, but no cache
 * contexts are added: layout responses are plain JsonResponses from
 * CanvasPreviewRenderer, which are never cached, and PreviewEnvelope has no
 * cacheability.
 *
 * @see docs/adr/0037-editor-capabilities-are-advertised-by-the-server.md
 * @see \Drupal\canvas\Render\MainContent\CanvasPreviewRenderer
 */
final class LayoutCapabilities {

  public function __construct(
    private readonly AccountProxyInterface $currentUser,
    private readonly EntityTypeBundleInfoInterface $bundleInfo,
    // The synchronizer belongs to content_translation, an optional dependency,
    // so it is NULL when that module is not installed.
    // @see \Drupal\canvas\CanvasServiceProvider
    private readonly ?FieldTranslationSynchronizerInterface $translationSynchronizer = NULL,
  ) {}

  /**
   * Computes the capabilities of a client-side layout for the current user.
   *
   * @param \Drupal\Core\Entity\FieldableEntityInterface|\Drupal\canvas\Entity\ComponentTreeConfigEntityBase $entity
   *   The edited entity, in the edited translation, after any write.
   * @param array<int, mixed> $layout
   *   The client-side layout: region nodes holding component nodes.
   * @param bool $per_content
   *   Whether the regions are the exposed slot fields of per-content editing.
   *   Otherwise, the layout holds the single Canvas field region.
   *
   * @return array{regions: array<string, array{structure: bool}>|\stdClass, nodes: array<string, array{remove: bool, duplicate: bool, copy: bool}>|\stdClass, style: array{use: bool, custom: bool}, patterns: array{link: bool}}
   *   An entry per region, keyed by region ID, and per component instance,
   *   markers included, keyed by UUID. Each is an object even when empty.
   *   Styles and linking patterns apply to the whole entity.
   */
  public function compute(FieldableEntityInterface|ComponentTreeConfigEntityBase $entity, array $layout, bool $per_content): array {
    $regions = [];
    $nodes = [];
    foreach ($layout as $region) {
      if (!\is_array($region) || !\is_string($region['id'] ?? NULL)) {
        continue;
      }
      $id = $region['id'];
      // The layout API does not refuse a structure change to the Canvas field
      // in a non-default translation, so its region is not locked.
      // @see docs/adr/0037-editor-capabilities-are-advertised-by-the-server.md
      $structure = TRUE;
      if ($per_content && $entity instanceof FieldableEntityInterface && $entity->hasField($id)) {
        $slot_field = $entity->get($id);
        $structure = !($slot_field instanceof ComponentTreeItemList && $this->isSlotStructureLocked($entity, $slot_field));
      }
      $regions[$id] = ['structure' => $structure];
      self::addNodes((array) ($region['components'] ?? []), $structure, $nodes);
    }
    return [
      'regions' => $regions === [] ? new \stdClass() : $regions,
      'nodes' => $nodes === [] ? new \stdClass() : $nodes,
      'style' => ComponentStyles::styleAccess(
        $this->currentUser,
        $entity instanceof FieldableEntityInterface && ApiLayoutController::isNonDefaultTranslation($entity),
      ),
      // Patterns are not translatable, so translatable content cannot link to
      // them.
      // @see docs/adr/0040-linked-patterns-are-a-component-source.md
      'patterns' => [
        'link' => !PatternComponent::isTranslatableHost($this->bundleInfo, $entity),
      ],
    ];
  }

  /**
   * Adds the capabilities of client-side component nodes and their slots.
   *
   * @param array<mixed> $components
   *   Client-side component nodes.
   * @param bool $structure
   *   Whether the containing region's structure may change.
   * @param array<string, array{remove: bool, duplicate: bool, copy: bool}> $nodes
   *   The capabilities collected so far, keyed by component instance UUID.
   */
  private static function addNodes(array $components, bool $structure, array &$nodes): void {
    foreach ($components as $node) {
      if (!\is_array($node) || !\is_string($node['uuid'] ?? NULL)) {
        continue;
      }
      if (\explode('@', (string) ($node['type'] ?? ''))[0] === Marker::EMPTY_SLOT_COMPONENT_ID) {
        // The editor adds and removes the empty slot marker. It is only valid
        // as the sole root of an exposed slot field.
        // @see \Drupal\canvas\Plugin\Validation\Constraint\ComponentTreeStructureConstraint
        $nodes[$node['uuid']] = ['remove' => FALSE, 'duplicate' => FALSE, 'copy' => FALSE];
      }
      else {
        // A page variant holds exactly one "Page content" marker, and no other
        // component tree holds one.
        // @see \Drupal\canvas\Plugin\Validation\Constraint\PageVariantHasContentMarkerConstraint
        $holds_page_content = Marker::pageContentMarkerUuids($node) !== [];
        $nodes[$node['uuid']] = [
          'remove' => $structure && !$holds_page_content,
          'duplicate' => $structure && !$holds_page_content,
          'copy' => !$holds_page_content,
        ];
      }
      foreach ((array) ($node['slots'] ?? []) as $slot) {
        if (\is_array($slot)) {
          self::addNodes((array) ($slot['components'] ?? []), $structure, $nodes);
        }
      }
    }
  }

  /**
   * Whether a slot field's structure may only change in another translation.
   *
   * The structure (which components, in which order, in which slots) of an
   * exposed slot field whose tree all translations share may only change in
   * the default translation.
   *
   * @param \Drupal\Core\Entity\FieldableEntityInterface $entity
   *   The edited entity, in the edited translation.
   * @param \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList $slot_field
   *   The entity's exposed slot field.
   *
   * @return bool
   *   TRUE when the entity is a non-default translation, and all translations
   *   share the slot field's tree.
   *
   * @see \Drupal\canvas\Controller\ApiLayoutController::writeSlotRegions()
   * @see ::compute()
   */
  public function isSlotStructureLocked(FieldableEntityInterface $entity, ComponentTreeItemList $slot_field): bool {
    return $entity instanceof TranslatableInterface
      && !$entity->isDefaultTranslation()
      && $this->isTreeShared($slot_field);
  }

  /**
   * Whether all translations share a slot field's component tree structure.
   *
   * @param \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList $slot_field
   *   The slot field.
   *
   * @return bool
   *   TRUE when the field is not translatable, or synchronizes its tree.
   */
  private function isTreeShared(ComponentTreeItemList $slot_field): bool {
    $field_definition = $slot_field->getFieldDefinition();
    if (!$field_definition->isTranslatable()) {
      return TRUE;
    }
    return $this->translationSynchronizer !== NULL
      && ComponentTreeFieldSymmetricalTranslationSynchronizer::isTreeSynced($this->translationSynchronizer, $field_definition);
  }

}
