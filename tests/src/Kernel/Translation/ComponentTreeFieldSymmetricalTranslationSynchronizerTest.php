<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\Translation;

// cspell:ignore Cliquez Existant

use Drupal\canvas\ContentTranslation\ComponentTreeFieldSymmetricalTranslationSynchronizer;
use Drupal\canvas\Entity\Page;
use Drupal\canvas\Plugin\Canvas\ComponentSource\Marker;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItem;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList;
use Drupal\content_translation\BundleTranslationSettingsInterface;
use Drupal\Core\Entity\ContentEntityInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Entity\RevisionableStorageInterface;
use Drupal\Tests\canvas\Traits\ConstraintViolationsTestTrait;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use PHPUnit\Framework\Attributes\TestWith;

/**
 * Tests non-translatable input keys are synced from the default translation.
 *
 * This means it asserts the values stored in the `inputs` field property for
 * all translations. Since that field property provides the source of truth for
 * the `inputs_resolved` field property, that is tested too (even though its
 * logic has no language-awareness: full confidence in its results is crucial).
 *
 * Tests both:
 *  1. with a bundle field (node:article, uses a FieldConfig)
 *  2. with a base field (canvas_page, uses a BaseFieldOverride)
 *
 * Uses the 'my-cta' SDC which has:
 * - text: type: string (translatable)
 * - href: type: string, format: uri (translatable)
 * - target: type: string, enum: [_self, _blank] (NOT translatable — enums)
 *
 * @see \Drupal\canvas\ContentTranslation\ComponentTreeFieldSymmetricalTranslationSynchronizer
 * @see \Drupal\canvas\Plugin\DataType\ComponentInputs::getTranslatableInputKeys()
 */
#[CoversClass(ComponentTreeFieldSymmetricalTranslationSynchronizer::class)]
#[Group('canvas')]
#[Group('canvas_data_model')]
#[Group('canvas_translation')]
#[RunTestsInSeparateProcesses]
final class ComponentTreeFieldSymmetricalTranslationSynchronizerTest extends ContentComponentTreeSymmetricalTranslationTestBase {

  use ConstraintViolationsTestTrait;

  #[TestWith(['node', 'article', 'field_canvas_test'], 'bundle field (FieldConfig)')]
  #[TestWith([Page::ENTITY_TYPE_ID, Page::ENTITY_TYPE_ID, 'components'], 'base field (BaseFieldOverride)')]
  public function test(string $entity_type_id, string $bundle, string $field_name): void {
    $this->setUpSymmetricalContentTranslation($entity_type_id, $bundle, $field_name);
    $entity_storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage($entity_type_id);

    // Create either content entity, with an initial default translation.
    $cta_uuid = self::CTA_UUID;
    $cta_instance_raw = [
      'uuid' => $cta_uuid,
      'component_id' => 'sdc.canvas_test_sdc.my-cta',
      'component_version' => '::ACTIVE_VERSION_IN_SUT::',
      'inputs' => [
        'text' => 'Click here',
        'href' => 'https://drupal.org',
        'target' => '_self',
      ],
    ];
    $target_violation = [
      '' => "Non-translatable component input key '<em class=\"placeholder\">target</em>' in component '<em class=\"placeholder\">$cta_uuid</em>' differs from the default translation in the '<em class=\"placeholder\">fr</em>' translation.",
    ];
    $entity = $this->createEntityWithDefaultTranslation($entity_type_id, $bundle, $field_name, $entity_storage, [$cta_instance_raw]);
    self::assertEntityIsValid($entity);
    self::assertTrue($entity->isDefaultTranslation());
    self::assertSame('en', $entity->language()->getId());
    $entity->save();

    // Closure to enable each stage in this test to elegantly test both the
    // in-memory and stored representations, to ensure they are always in sync.
    $memory_and_stored = function () use ($entity, $entity_storage): array {
      // In-memory (runtime) representation; entity object modified during test.
      $in_memory = $entity;

      // Database storage (at rest) representation; fresh entity object.
      self::assertNotNull($entity->id());
      $stored = $entity_storage->loadUnchanged($entity->id());
      self::assertInstanceOf(ContentEntityInterface::class, $stored);

      return [$in_memory, $stored];
    };

    // Verify which keys are translatable per the config schema.
    $list = $entity->get($field_name);
    \assert($list instanceof ComponentTreeItemList);
    self::assertSame(
      ['text', 'href'],
      $list->getComponentTreeItemByUuid($cta_uuid)?->get('inputs')->getTranslatableInputKeys(),
    );

    // 1. Create a French translation. The non-translatable 'target' is set to a
    // different value here — it must be overwritten by the synchronizer on save.
    $translation = $entity->addTranslation('fr');
    $this->container->get(BundleTranslationSettingsInterface::class)
      ->getTranslationMetadata($translation)
      ->setSource($entity->language()->getId());
    $translation->set('title', 'French title')->set($field_name, self::populateActiveComponentVersionPlaceholders([
      [
        'uuid' => $cta_uuid,
        'component_id' => 'sdc.canvas_test_sdc.my-cta',
        'component_version' => '::ACTIVE_VERSION_IN_SUT::',
        'inputs' => [
          'text' => 'Cliquez ici',
          'href' => 'https://drupal.fr',
          // Different from default ('_self') — synchronizer must correct it.
          'target' => '_blank',
        ],
      ],
    ]));
    // The constraint fires before save — the synchronizer corrects it on save.
    self::assertSame($target_violation, self::violationsToArray($translation->validate()));
    $translation->save();
    // After save, the synchronizer corrected 'target' — entity is now valid.
    self::assertEntityIsValid($translation);
    foreach ($memory_and_stored() as $either) {
      $fr_list = $either->getTranslation('fr')->get($field_name);
      \assert($fr_list instanceof ComponentTreeItemList);
      self::assertSameInputs([
        'text' => 'Cliquez ici',
        'href' => 'https://drupal.fr',
        // Synchronized from default ('_self').
        'target' => '_self',
      ], $fr_list->getComponentTreeItemByUuid($cta_uuid)?->getInputs());
      self::assertResolvedAndStoredInputsAreIdentical($fr_list);
    }

    // 2. Change non-translatable key in default translation. Must propagate.
    $cta_with_blank = $cta_instance_raw;
    $cta_with_blank['inputs']['target'] = '_blank';
    $entity->set($field_name, self::populateActiveComponentVersionPlaceholders([$cta_with_blank]));
    // The constraint fires before save — FR is stale; synchronizer corrects on save.
    self::assertSame($target_violation, self::violationsToArray($entity->validate()));
    $entity->save();
    // After save, the synchronizer propagated 'target' to FR — entity is now valid.
    self::assertEntityIsValid($entity);
    foreach ($memory_and_stored() as $either) {
      $fr_list = $either->getTranslation('fr')->get($field_name);
      \assert($fr_list instanceof ComponentTreeItemList);
      self::assertSameInputs([
        'text' => 'Cliquez ici',
        'href' => 'https://drupal.fr',
        // Updated from default to '_blank'.
        'target' => '_blank',
      ], $fr_list->getComponentTreeItemByUuid($cta_uuid)?->getInputs());
      self::assertResolvedAndStoredInputsAreIdentical($fr_list);
    }

    // 3. Non-translatable key changed in non-default translation is corrected
    // on save — the synchronizer restores the default translation's value.
    $fr_translation = $entity->getTranslation('fr');
    $fr_translation->set($field_name, self::populateActiveComponentVersionPlaceholders([
      [
        'uuid' => $cta_uuid,
        'component_id' => 'sdc.canvas_test_sdc.my-cta',
        'component_version' => '::ACTIVE_VERSION_IN_SUT::',
        'inputs' => [
          'text' => 'Cliquez ici',
          'href' => 'https://drupal.fr',
          // Wrong: default is '_blank'. Synchronizer must correct on save.
          'target' => '_self',
        ],
      ],
    ]));
    // The constraint fires before save; synchronizer corrects on save.
    self::assertSame($target_violation, self::violationsToArray($fr_translation->validate()));
    $fr_translation->save();
    // After save, the synchronizer restored the default value — entity is now valid.
    self::assertEntityIsValid($fr_translation);
    foreach ($memory_and_stored() as $either) {
      $fr_list = $either->getTranslation('fr')->get($field_name);
      \assert($fr_list instanceof ComponentTreeItemList);
      self::assertSameInputs([
        'text' => 'Cliquez ici',
        'href' => 'https://drupal.fr',
        // Corrected back to '_blank'.
        'target' => '_blank',
      ], $fr_list->getComponentTreeItemByUuid($cta_uuid)?->getInputs());
      self::assertResolvedAndStoredInputsAreIdentical($fr_list);
    }

    // 4. Omitting an optional non-translatable key in a non-default translation
    // is corrected on save: the synchronizer adds it from default.
    $fr_translation->set($field_name, self::populateActiveComponentVersionPlaceholders([
      [
        'uuid' => $cta_uuid,
        'component_id' => 'sdc.canvas_test_sdc.my-cta',
        'component_version' => '::ACTIVE_VERSION_IN_SUT::',
        'inputs' => [
          'text' => 'Cliquez ici',
          'href' => 'https://drupal.fr',
          // 'target' intentionally omitted.
        ],
      ],
    ]));
    // The constraint fires before save; synchronizer adds the key on save.
    self::assertSame($target_violation, self::violationsToArray($fr_translation->validate()));
    $fr_translation->save();
    // After save, the synchronizer added the missing key — entity is now valid.
    self::assertEntityIsValid($fr_translation);
    foreach ($memory_and_stored() as $either) {
      $fr_list = $either->getTranslation('fr')->get($field_name);
      \assert($fr_list instanceof ComponentTreeItemList);
      self::assertSameInputs([
        'text' => 'Cliquez ici',
        'href' => 'https://drupal.fr',
        // Added from default.
        'target' => '_blank',
      ], $fr_list->getComponentTreeItemByUuid($cta_uuid)?->getInputs());
      self::assertResolvedAndStoredInputsAreIdentical($fr_list);
    }

    // 5. New component instance added to default after non-default translations
    // exist. The tree column-group sync copies the full item (English inputs) to
    // non-default translations; the decorator propagates non-translatable keys.
    // @todo This proves the concern at https://git.drupalcode.org/project/canvas/-/merge_requests/882#note_1078674 is actually present in the current synchronizer!
    $new_uuid = 'b2c3d4e5-f6a7-8901-bcde-f01234567891';
    $new_instance_raw = [
      'uuid' => $new_uuid,
      'component_id' => 'sdc.canvas_test_sdc.my-cta',
      'component_version' => '::ACTIVE_VERSION_IN_SUT::',
      'inputs' => [
        'text' => 'New link',
        'href' => 'https://new.example.com',
        'target' => '_self',
      ],
    ];
    $entity->set($field_name, self::populateActiveComponentVersionPlaceholders([$cta_with_blank, $new_instance_raw]));
    self::assertEntityIsValid($entity);
    $entity->save();
    foreach ($memory_and_stored() as $either) {
      $fr_list = $either->getTranslation('fr')->get($field_name);
      \assert($fr_list instanceof ComponentTreeItemList);
      $fr_new = $fr_list->getComponentTreeItemByUuid($new_uuid);
      self::assertNotNull($fr_new, 'New instance must be present in French translation.');
      self::assertSameInputs([
        // English translatable values — no French-specific values exist yet.
        'text' => 'New link',
        'href' => 'https://new.example.com',
        // Non-translatable synced from default.
        'target' => '_self',
      ], $fr_new->getInputs());
      self::assertResolvedAndStoredInputsAreIdentical($fr_list);
    }

    // 6. Reorder instances in default translation — order propagates to all
    // non-default translations. Non-translatable keys follow the UUID, not
    // the delta position.
    $entity->set($field_name, self::populateActiveComponentVersionPlaceholders([$new_instance_raw, $cta_with_blank]));
    self::assertEntityIsValid($entity);
    $entity->save();
    foreach ($memory_and_stored() as $either) {
      $fr_list = $either->getTranslation('fr')->get($field_name);
      \assert($fr_list instanceof ComponentTreeItemList);
      self::assertSame(
        [$new_uuid, $cta_uuid],
        \array_map(
          fn (ComponentTreeItem $i) => $i->getUuid(),
          iterator_to_array($fr_list->componentTreeItemsIterator()),
        ),
        'UUID order in French must match reordered default.',
      );
      // Non-translatable 'target' per UUID must match default translation's,
      // regardless of which delta each UUID now occupies.
      self::assertSame(['_self', '_blank'], \array_map(
        // @phpstan-ignore-next-line offsetAccess.notFound
        fn (ComponentTreeItem $i) => $i->getInputs()['target'],
        iterator_to_array($fr_list->componentTreeItemsIterator()),
      ));
      self::assertResolvedAndStoredInputsAreIdentical($fr_list);
    }

    // 7. Reorder instances in default translation AND modify an input key (undo
    // what step 2 did: `target: _blank` -> `target: _self`).
    $entity->set($field_name, self::populateActiveComponentVersionPlaceholders([$cta_instance_raw, $new_instance_raw]));
    // The constraint fires before save — FR is stale; synchronizer corrects on save.
    self::assertSame($target_violation, self::violationsToArray($entity->validate()));
    $entity->save();
    // After save, the synchronizer fixed 'target' in FR — entity is now valid.
    self::assertEntityIsValid($entity);
    foreach ($memory_and_stored() as $either) {
      $fr_list = $either->getTranslation('fr')->get($field_name);
      \assert($fr_list instanceof ComponentTreeItemList);
      self::assertSame(
        [$cta_uuid, $new_uuid],
        \array_map(
          fn (ComponentTreeItem $i) => $i->getUuid(),
          iterator_to_array($fr_list->componentTreeItemsIterator()),
        ),
        'UUID order in French must match reordered default.',
      );
      // Non-translatable 'target' per UUID must match default translation's,
      // regardless of which delta each UUID now occupies.
      self::assertSame(['_self', '_self'], \array_map(
        // @phpstan-ignore-next-line offsetAccess.notFound
        fn (ComponentTreeItem $i) => $i->getInputs()['target'],
        iterator_to_array($fr_list->componentTreeItemsIterator()),
      ));
      self::assertResolvedAndStoredInputsAreIdentical($fr_list);
    }

    // 8. Prepend a new component instance.
    $new_prepended_uuid = 'b2c3d4e5-f6a7-8901-bcde-f01234567892';
    $new_prepended_instance_raw = [
      'uuid' => $new_prepended_uuid,
      'component_id' => 'sdc.canvas_test_sdc.my-cta',
      'component_version' => '::ACTIVE_VERSION_IN_SUT::',
      'inputs' => [
        'text' => 'Prepended link',
        'href' => 'https://prepended.example.com',
        'target' => '_blank',
      ],
    ];
    $entity->set($field_name, self::populateActiveComponentVersionPlaceholders([$new_prepended_instance_raw, $cta_instance_raw, $new_instance_raw]));
    self::assertEntityIsValid($entity);
    $entity->save();
    foreach ($memory_and_stored() as $either) {
      $fr_list = $either->getTranslation('fr')->get($field_name);
      \assert($fr_list instanceof ComponentTreeItemList);
      self::assertSame(
        [$new_prepended_uuid, $cta_uuid, $new_uuid],
        \array_map(
          fn (ComponentTreeItem $i) => $i->getUuid(),
          iterator_to_array($fr_list->componentTreeItemsIterator()),
        ),
        'UUID order in French must match updated default.',
      );
      // Assert inputs for each instance in the French translation.
      $fr_inputs = \array_values(\array_map(
        fn (ComponentTreeItem $i) => $i->getInputs(),
        iterator_to_array($fr_list->componentTreeItemsIterator()),
      ));
      self::assertSameInputs([
        'text' => 'Prepended link',
        'href' => 'https://prepended.example.com',
        'target' => $new_prepended_instance_raw['inputs']['target'],
      ], $fr_inputs[0] ?? NULL);
      self::assertSameInputs([
        'text' => 'Cliquez ici',
        'href' => 'https://drupal.fr',
        'target' => $cta_instance_raw['inputs']['target'],
      ], $fr_inputs[1] ?? NULL);
      self::assertSameInputs([
        'text' => 'New link',
        'href' => 'https://new.example.com',
        'target' => $new_instance_raw['inputs']['target'],
      ], $fr_inputs[2] ?? NULL);
      self::assertResolvedAndStoredInputsAreIdentical($fr_list);
    }

    // 8. Delete instance from default — removed from all non-default
    // translations.
    $entity->set($field_name, self::populateActiveComponentVersionPlaceholders([$new_prepended_instance_raw, $cta_instance_raw]));
    self::assertEntityIsValid($entity);
    $entity->save();
    foreach ($memory_and_stored() as $either) {
      $fr_list = $either->getTranslation('fr')->get($field_name);
      \assert($fr_list instanceof ComponentTreeItemList);
      self::assertCount(2, $fr_list);
      self::assertNull($fr_list->getComponentTreeItemByUuid($new_uuid), 'Deleted instance must be absent.');
      self::assertNotNull($fr_list->getComponentTreeItemByUuid($new_prepended_uuid), 'Surviving instance #1 must be present.');
      self::assertNotNull($fr_list->getComponentTreeItemByUuid($cta_uuid), 'Surviving instance #2 must be present.');
      self::assertResolvedAndStoredInputsAreIdentical($fr_list);
    }

    // 9. Revisions: changing a non-translatable input in a new EN revision must
    // sync to the new revision's FR translation, while the previous revision's
    // FR translation remains unchanged.
    $old_revision_id = $entity->getRevisionId();
    self::assertNotNull($old_revision_id);

    $entity->setNewRevision(TRUE);
    $entity->set($field_name, self::populateActiveComponentVersionPlaceholders([$cta_with_blank]));
    // The constraint fires before save — FR is stale; synchronizer corrects on save.
    self::assertSame($target_violation, self::violationsToArray($entity->validate()));
    $entity->save();
    // After save, the synchronizer synced 'target' to the new revision's FR — entity is now valid.
    self::assertEntityIsValid($entity);

    $new_revision_id = $entity->getRevisionId();
    self::assertNotSame($old_revision_id, $new_revision_id, 'A new revision must have been created.');

    // New revision: FR target must be synced to '_blank'.
    foreach ($memory_and_stored() as $either) {
      $fr_list = $either->getTranslation('fr')->get($field_name);
      \assert($fr_list instanceof ComponentTreeItemList);
      self::assertSame([$cta_uuid], \array_map(
        fn (ComponentTreeItem $i) => $i->getUuid(),
        iterator_to_array($fr_list->componentTreeItemsIterator()),
      ));
      // @phpstan-ignore-next-line offsetAccess.notFound
      self::assertSame('_blank', $fr_list->getComponentTreeItemByUuid($cta_uuid)?->getInputs()['target'],
        'New revision FR target must be synced from EN.',
      );
      self::assertResolvedAndStoredInputsAreIdentical($fr_list);
    }

    // Old revision: FR target must still be '_self' (unchanged by new revision
    // save).
    \assert($entity_storage instanceof RevisionableStorageInterface);
    $old_revision = $entity_storage->loadRevision($old_revision_id);
    self::assertNotNull($old_revision);
    \assert($old_revision instanceof ContentEntityInterface);
    $old_fr_list = $old_revision->getTranslation('fr')->get($field_name);
    \assert($old_fr_list instanceof ComponentTreeItemList);
    self::assertSame([$new_prepended_uuid, $cta_uuid], \array_map(
      fn (ComponentTreeItem $i) => $i->getUuid(),
      iterator_to_array($old_fr_list->componentTreeItemsIterator()),
    ));
    // @phpstan-ignore-next-line offsetAccess.notFound
    self::assertSame('_self', $old_fr_list->getComponentTreeItemByUuid($cta_uuid)?->getInputs()['target'],
      'Old revision FR target must remain unchanged.',
    );
  }

  /**
   * Tests prepending an instance to each of multiple component tree fields.
   *
   * Exposed slots give one entity multiple component tree fields. A prepended
   * instance must get the default translation's inputs in every field, like
   * step 8 of ::test() asserts for a single field.
   */
  public function testPrependInMultipleFields(): void {
    $uuids = [
      'field_canvas_test' => [
        'existing' => 'c3d4e5f6-a7b8-9012-cdef-012345678901',
        'prepended' => 'c3d4e5f6-a7b8-9012-cdef-012345678902',
      ],
      'field_canvas_second' => [
        'existing' => 'c3d4e5f6-a7b8-9012-cdef-012345678903',
        'prepended' => 'c3d4e5f6-a7b8-9012-cdef-012345678904',
      ],
    ];
    foreach (\array_keys($uuids) as $field_name) {
      $this->setUpSymmetricalContentTranslation('node', 'article', $field_name);
    }
    $entity_storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage('node');
    $cta = static fn (string $uuid, string $text): array => [
      'uuid' => $uuid,
      'component_id' => 'sdc.canvas_test_sdc.my-cta',
      'component_version' => '::ACTIVE_VERSION_IN_SUT::',
      'inputs' => [
        'text' => $text,
        'href' => 'https://drupal.org',
        'target' => '_self',
      ],
    ];

    $entity = $this->createEntityWithDefaultTranslation('node', 'article', 'field_canvas_test', $entity_storage, [
      $cta($uuids['field_canvas_test']['existing'], 'Existing'),
    ]);
    $entity->set('field_canvas_second', self::populateActiveComponentVersionPlaceholders([
      $cta($uuids['field_canvas_second']['existing'], 'Existing'),
    ]));
    $entity->save();
    $translation = $entity->addTranslation('fr');
    $this->container->get(BundleTranslationSettingsInterface::class)
      ->getTranslationMetadata($translation)
      ->setSource('en');
    $translation->set('title', 'French title');
    foreach ($uuids as $field_name => ['existing' => $existing]) {
      $translation->set($field_name, self::populateActiveComponentVersionPlaceholders([
        $cta($existing, 'Existant'),
      ]));
    }
    $translation->save();

    // Core's synchronizer gives each prepended instance the French inputs of
    // the instance that previously lived at delta 0.
    foreach ($uuids as $field_name => ['existing' => $existing, 'prepended' => $prepended]) {
      $entity->set($field_name, self::populateActiveComponentVersionPlaceholders([
        $cta($prepended, 'Prepended'),
        $cta($existing, 'Existing'),
      ]));
    }
    $entity->save();

    self::assertNotNull($entity->id());
    $stored = $entity_storage->loadUnchanged($entity->id());
    \assert($stored instanceof ContentEntityInterface);
    foreach ($uuids as $field_name => ['existing' => $existing, 'prepended' => $prepended]) {
      $fr_list = $stored->getTranslation('fr')->get($field_name);
      \assert($fr_list instanceof ComponentTreeItemList);
      self::assertSameInputs($cta($prepended, 'Prepended')['inputs'], $fr_list->getComponentTreeItemByUuid($prepended)?->getInputs());
      self::assertSameInputs($cta($existing, 'Existant')['inputs'], $fr_list->getComponentTreeItemByUuid($existing)?->getInputs());
      self::assertResolvedAndStoredInputsAreIdentical($fr_list);
    }
  }

  /**
   * Tests emptying the tree in any translation empties it in all of them.
   *
   * An empty tree is a valid state: a page without components, or an exposed
   * slot field that inherits the template's default content. Core's
   * synchronizer skips empty fields.
   */
  #[TestWith(['node', 'article', 'field_canvas_test', 'en'], 'bundle field (FieldConfig), emptied in default translation')]
  #[TestWith(['node', 'article', 'field_canvas_test', 'fr'], 'bundle field (FieldConfig), emptied in non-default translation')]
  #[TestWith([Page::ENTITY_TYPE_ID, Page::ENTITY_TYPE_ID, 'components', 'en'], 'base field (BaseFieldOverride), emptied in default translation')]
  #[TestWith([Page::ENTITY_TYPE_ID, Page::ENTITY_TYPE_ID, 'components', 'fr'], 'base field (BaseFieldOverride), emptied in non-default translation')]
  public function testEmptyTree(string $entity_type_id, string $bundle, string $field_name, string $emptied_langcode): void {
    $this->setUpSymmetricalContentTranslation($entity_type_id, $bundle, $field_name);
    $entity_storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage($entity_type_id);
    $entity = $this->createEntityWithDefaultTranslation($entity_type_id, $bundle, $field_name, $entity_storage);
    $entity->save();
    $translation = $entity->addTranslation('fr');
    $this->container->get(BundleTranslationSettingsInterface::class)
      ->getTranslationMetadata($translation)
      ->setSource($entity->language()->getId());
    $translation->set('title', 'French title')->set($field_name, self::populateActiveComponentVersionPlaceholders([
      [
        'uuid' => self::CTA_UUID,
        'component_id' => 'sdc.canvas_test_sdc.my-cta',
        'component_version' => '::ACTIVE_VERSION_IN_SUT::',
        'inputs' => [
          'text' => 'Cliquez ici',
          'href' => 'https://drupal.fr',
          'target' => '_self',
        ],
      ],
    ]));
    $translation->save();

    $emptied = $entity->getTranslation($emptied_langcode);
    $emptied->set($field_name, []);
    self::assertEntityIsValid($emptied);
    $emptied->save();

    self::assertNotNull($entity->id());
    $stored = $entity_storage->loadUnchanged($entity->id());
    self::assertInstanceOf(ContentEntityInterface::class, $stored);
    foreach (['in-memory' => $entity, 'stored' => $stored] as $representation => $either) {
      foreach (['en', 'fr'] as $langcode) {
        self::assertCount(0, $either->getTranslation($langcode)->get($field_name), "$representation, $langcode");
      }
    }
  }

  /**
   * Tests the empty slot marker replacing content, and content replacing it.
   *
   * The marker is an empty override of an exposed slot. Replacing the default
   * translation's content with it, and later replacing it with new content,
   * must reach all translations.
   *
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\Marker::EMPTY_SLOT_COMPONENT_ID
   */
  public function testEmptySlotMarker(): void {
    $field_name = 'field_canvas_test';
    $this->setUpSymmetricalContentTranslation('node', 'article', $field_name);
    $entity_storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage('node');
    $marker_uuid = 'd4e5f6a7-b8c9-4123-8ef0-123456789012';
    $new_uuid = 'd4e5f6a7-b8c9-4123-8ef0-123456789013';
    $cta = static fn (string $uuid, string $text, string $href): array => [
      'uuid' => $uuid,
      'component_id' => 'sdc.canvas_test_sdc.my-cta',
      'component_version' => '::ACTIVE_VERSION_IN_SUT::',
      'inputs' => [
        'text' => $text,
        'href' => $href,
        'target' => '_self',
      ],
    ];

    $entity = $this->createEntityWithDefaultTranslation('node', 'article', $field_name, $entity_storage);
    $entity->save();
    $translation = $entity->addTranslation('fr');
    $this->container->get(BundleTranslationSettingsInterface::class)
      ->getTranslationMetadata($translation)
      ->setSource('en');
    $translation->set('title', 'French title')->set($field_name, self::populateActiveComponentVersionPlaceholders([
      $cta(self::CTA_UUID, 'Cliquez ici', 'https://drupal.fr'),
    ]));
    $translation->save();
    self::assertNotNull($entity->id());

    $assert_tree = function (array $expected) use ($entity, $entity_storage, $field_name): void {
      $stored = $entity_storage->loadUnchanged($entity->id());
      self::assertInstanceOf(ContentEntityInterface::class, $stored);
      foreach (['in-memory' => $entity, 'stored' => $stored] as $representation => $either) {
        foreach (['en', 'fr'] as $langcode) {
          $translated = $either->getTranslation($langcode);
          self::assertEntityIsValid($translated);
          $list = $translated->get($field_name);
          \assert($list instanceof ComponentTreeItemList);
          self::assertSame(\array_keys($expected), \array_map(
            static fn (ComponentTreeItem $item): string => $item->getUuid(),
            \iterator_to_array($list->componentTreeItemsIterator()),
          ), "$representation, $langcode");
          foreach ($expected as $uuid => $inputs) {
            self::assertSameInputs($inputs, $list->getComponentTreeItemByUuid($uuid)?->getInputs());
          }
          self::assertResolvedAndStoredInputsAreIdentical($list);
        }
      }
    };

    // Content → marker: every translation gets only the marker.
    $entity->set($field_name, self::populateActiveComponentVersionPlaceholders([
      [
        'uuid' => $marker_uuid,
        'component_id' => Marker::EMPTY_SLOT_COMPONENT_ID,
        'component_version' => '::ACTIVE_VERSION_IN_SUT::',
        'inputs' => [],
      ],
    ]));
    self::assertEntityIsValid($entity);
    $entity->save();
    $assert_tree([$marker_uuid => []]);

    // Marker → new content: every translation gets the default's inputs.
    $new = $cta($new_uuid, 'New', 'https://example.com');
    $entity->set($field_name, self::populateActiveComponentVersionPlaceholders([$new]));
    self::assertEntityIsValid($entity);
    $entity->save();
    $assert_tree([$new_uuid => $new['inputs']]);
  }

  private static function assertResolvedAndStoredInputsAreIdentical(ComponentTreeItemList $tree): void {
    $instances = iterator_to_array($tree->componentTreeItemsIterator());
    self::assertSame(
      \array_map(fn (ComponentTreeItem $i) => $i->getInputs(), $instances),
      \array_map(fn (ComponentTreeItem $i) => $i->get('inputs_resolved')->getValue(), $instances),
    );
  }

  /**
   * Tests a translation without Content Translation enabled for its bundle.
   *
   * The component tree field has the symmetric `translation_sync` setting:
   * Canvas forces it on the `components` field of a page when the Content
   * Translation module is installed, and a site builder sets it for a field
   * of another entity type. That setting has no effect by itself: core
   * synchronizes on save only for a bundle that has Content Translation
   * enabled, and Canvas' symmetric synchronization runs only when core's does.
   * Until a site builder enables it for the bundle, a save would store a
   * translation's component tree as it is. So such an entity must not
   * validate.
   *
   * @param string $entity_type_id
   *   The entity type.
   * @param string $bundle
   *   The bundle.
   * @param string $field_name
   *   The component tree field.
   * @param string $expected_bundle_in_message
   *   How the message names the bundle: the labels of the bundle and the
   *   entity type, or only the entity type's for an entity type without
   *   bundles.
   *
   * @see \Drupal\canvas\ContentTranslation\ComponentTreeFieldSymmetricalTranslationSynchronizer::ensureSymmetricalCanvasPageComponents()
   * @see \Drupal\content_translation\Hook\ContentTranslationHooks::entityPresave()
   */
  #[TestWith(['node', 'article', 'field_canvas_test', '<em class="placeholder">Article</em> (<em class="placeholder">Content</em>)'], 'bundle field (FieldConfig)')]
  #[TestWith([Page::ENTITY_TYPE_ID, Page::ENTITY_TYPE_ID, 'components', '<em class="placeholder">Page</em>'], 'base field (BaseFieldOverride)')]
  public function testTranslationWithoutContentTranslationEnabledForBundle(string $entity_type_id, string $bundle, string $field_name, string $expected_bundle_in_message): void {
    $this->setUpSymmetricalContentTranslation($entity_type_id, $bundle, $field_name, enable_content_translation: FALSE);
    $entity_storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage($entity_type_id);
    $entity = $this->createEntityWithDefaultTranslation($entity_type_id, $bundle, $field_name, $entity_storage);
    $entity->save();
    // Without a translation, there is nothing to synchronize.
    self::assertEntityIsValid($entity);

    $translation = $entity->addTranslation('fr');
    $translation->set('title', 'French title')->set($field_name, $entity->get($field_name)->getValue());
    self::assertSame(
      ['' => "Content Translation must be enabled for $expected_bundle_in_message to translate this entity: without it, the Canvas component tree of a translation diverges from the default translation's. Enable it at <a href=\"/admin/config/regional/content-language\">Content language and translation</a>."],
      self::violationsToArray($translation->validate()),
    );
    // The constraint is about the whole entity, so the default translation
    // does not validate either: its changes would not reach the translation.
    self::assertSame(
      self::violationsToArray($translation->validate()),
      self::violationsToArray($entity->validate()),
    );

    $this->enableContentTranslation($entity_type_id, $bundle);
    self::assertEntityIsValid($translation);
    self::assertEntityIsValid($entity);
  }

}
