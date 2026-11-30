<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel;

// cspell:ignore editado

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave;
use Drupal\canvas\Controller\ApiAutoSaveController;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\ContentTemplate;
use Drupal\canvas\Entity\JavaScriptComponent;
use Drupal\canvas\Entity\Page;
use Drupal\canvas\Entity\PageVariant;
use Drupal\canvas\EventSubscriber\WorkspaceRequestSubscriber;
use Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponentDiscovery;
use Drupal\canvas\Plugin\Canvas\ComponentSource\Marker;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItem;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList;
use Drupal\content_translation\BundleTranslationSettingsInterface;
use Drupal\Core\Entity\EntityFieldManagerInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Field\BaseFieldDefinition;
use Drupal\Core\Field\Entity\BaseFieldOverride;
use Drupal\Core\Language\LanguageManagerInterface;
use Drupal\Core\Routing\RouteBuilderInterface;
use Drupal\Core\Url;
use Drupal\language\ConfigurableLanguageManagerInterface;
use Drupal\language\Entity\ConfigurableLanguage;
use Drupal\node\Entity\Node;
use Drupal\node\Entity\NodeType;
use Drupal\Tests\canvas\Kernel\Traits\RequestTrait;
use Drupal\Tests\canvas\Traits\AutoSaveRequestTestTrait;
use Drupal\Tests\canvas\Traits\ConstraintViolationsTestTrait;
use Drupal\Tests\canvas\Traits\GenerateComponentConfigTrait;
use Drupal\Tests\content_translation\Traits\ContentTranslationTestTrait;
use Drupal\Tests\user\Traits\UserCreationTrait;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Tests translation-related behavior of the auto-save API.
 *
 * The auto-save store only ever serializes the *active* (default) translation
 * of a content entity (see \Drupal\canvas\AutoSave\AutoSaveManager::saveEntity()).
 * When that draft is published, the entity is regenerated from that
 * single-translation snapshot, so without intervention the publish would drop
 * every non-default-language translation.
 *
 * This test exercises the auto-save publish path on a faithful, translated
 * Canvas site — i.e. with `content_translation` installed and enabled for the
 * `canvas_page` bundle, and with a real (non-empty) component tree — in both the
 * symmetric and asymmetric translation models:
 *
 * - symmetric:  the `tree` column group is NOT translatable (shared across
 *   translations); only `inputs`/`label` are translatable. Core's field
 *   synchronization re-propagates the just-published tree onto the re-added
 *   translation.
 * - asymmetric: both `tree` and `inputs` are translatable, so every translation
 *   keeps its own independent component tree.
 *
 * @see \Drupal\canvas\Controller\ApiAutoSaveController
 * @see \Drupal\Tests\canvas\Functional\TranslationTest::testCanvasFieldTranslation()
 * @see \Drupal\content_translation\FieldTranslationSynchronizer::synchronizeFields()
 */
#[RunTestsInSeparateProcesses]
#[CoversClass(ApiAutoSaveController::class)]
#[Group('canvas')]
#[Group('canvas_translation')]
final class ApiAutoSaveControllerTranslationTest extends CanvasKernelTestBase {

  use RequestTrait;
  use AutoSaveRequestTestTrait;
  use ConstraintViolationsTestTrait;
  use ContentTranslationTestTrait;
  use GenerateComponentConfigTrait;
  use UserCreationTrait;

  private const string UUID_A = '11111111-1111-4111-8111-111111111111';
  private const string UUID_B = '22222222-2222-4222-8222-222222222222';
  private const string REGION_COMPONENT_UUID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  private const string VARIANT_COMPONENT_UUID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    ...self::CANVAS_KERNEL_TEST_MINIMAL_MODULES,
    'canvas_test_sdc',
    'language',
    'content_translation',
    'config_translation',
    'field',
    'locale',
    'node',
  ];

  /**
   * {@inheritdoc}
   *
   * The `asymmetric` test case marks the `tree` column group translatable,
   * which the config schema forbids: only symmetrical translations are
   * supported for now. This test intentionally exercises the (data model
   * level) asymmetric behavior anyway, to guarantee it keeps working.
   *
   * @todo Remove in https://git.drupalcode.org/project/canvas/-/work_items/3571130
   */
  protected static $configSchemaCheckerExclusions = [
    'core.base_field_override.canvas_page.canvas_page.components',
  ];

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    $this->installEntitySchema('user');
    $this->installEntitySchema('path_alias');
    $this->installConfig(['language']);
    ConfigurableLanguage::createFromLangcode('es')->save();
    // Adding the first language only invalidates the container. The config
    // manager still lists no `language.es` collection, so a publish would
    // write the staged `es` override as plain Config instead of a
    // LanguageConfigOverride. Rebuild so it knows the collection.
    $this->container->get('kernel')->rebuildContainer();
    $this->installEntitySchema(Page::ENTITY_TYPE_ID);
    $this->enableContentTranslation(Page::ENTITY_TYPE_ID, Page::ENTITY_TYPE_ID);
    $this->installEntitySchema('node');
    $this->installConfig(['node']);
    $this->installSchema('locale', ['locales_source', 'locales_target', 'locales_location']);
    $this->generateComponentConfig();
  }

  /**
   * Data provider for ::testPublishingStructuralEditPreservesTranslations().
   *
   * @return array<string, array{0: array<string, string|int>, 1: bool}>
   */
  public static function translationModelProvider(): array {
    return [
      // Symmetric: the `tree` group is synced (non-translatable), `inputs` are
      // translatable. A structural edit on the default translation must
      // propagate to the non-default translation.
      'symmetric' => [['inputs' => 'inputs', 'tree' => '0'], TRUE],
      // Asymmetric: both groups translatable. Each translation keeps its own
      // tree, so a structural edit on the default translation must NOT leak in.
      'asymmetric' => [['inputs' => 'inputs', 'tree' => 'tree'], FALSE],
    ];
  }

  /**
   * Tests publishing a structural edit preserves non-default translations.
   *
   * @param array<string, string|int> $translation_sync
   *   The `content_translation` `translation_sync` setting for the `components`
   *   field, controlling which column groups are translatable.
   * @param bool $tree_is_symmetric
   *   Whether the `tree` column group is shared across translations (symmetric).
   *
   * @legacy-covers ::post
   */
  #[DataProvider('translationModelProvider')]
  public function testPublishingStructuralEditPreservesTranslations(array $translation_sync, bool $tree_is_symmetric): void {
    $this->setComponentsColumnSync($translation_sync);

    $this->setUpCurrentUser(permissions: [
      Page::EDIT_PERMISSION,
      AutoSaveManager::PUBLISH_PERMISSION,
    ]);

    /** @var \Drupal\canvas\AutoSave\AutoSaveManager $autoSave */
    $autoSave = $this->container->get(AutoSaveManager::class);
    $page_storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage(Page::ENTITY_TYPE_ID);
    $version = $this->getHeadingComponentVersion();

    // 1. Create the English (default) page with a single component, A.
    $page = Page::create([
      'title' => 'English title',
      'status' => TRUE,
      'path' => ['alias' => '/english-page'],
      'components' => [
        [
          'uuid' => self::UUID_A,
          'component_id' => 'sdc.canvas_test_sdc.heading',
          'component_version' => $version,
          'inputs' => ['text' => 'Hello A (en)', 'element' => 'h1'],
          'label' => 'English A',
        ],
      ],
    ]);
    self::assertEntityIsValid($page);
    self::assertSame(SAVED_NEW, $page->save());
    $page_id = $page->id();
    self::assertNotNull($page_id);

    // 2. Add a Spanish translation with the same component tree but translated
    // `inputs`/`label` for component A, and its own URL alias (the `path`
    // field is translatable).
    $es = $page->addTranslation('es', [
      'title' => 'Spanish title',
      'status' => TRUE,
      'path' => ['alias' => '/spanish-page'],
      'components' => $page->get('components')->getValue(),
    ]);
    \assert($es instanceof Page);
    self::setItemInput($es, self::UUID_A, ['text' => 'Hola A (es)', 'element' => 'h1'], 'Spanish A');
    $this->container->get(BundleTranslationSettingsInterface::class)
      ->getTranslationMetadata($es)
      ->setSource('en');
    self::assertEntityIsValid($es);
    $es->save();

    // Sanity check: both translations exist before publishing.
    $page = $page_storage->loadUnchanged($page_id);
    \assert($page instanceof Page);
    self::assertTrue($page->hasTranslation('es'));
    self::assertSame('Hola A (es)', self::getItemInputText($page->getTranslation('es'), self::UUID_A));

    // 3. Make a *structural* edit on the default translation: keep component A
    // (with a changed input), append a new component, B, and change the URL
    // alias. Auto-save it.
    $page->set('components', [
      [
        'uuid' => self::UUID_A,
        'component_id' => 'sdc.canvas_test_sdc.heading',
        'component_version' => $version,
        'inputs' => ['text' => 'Hello A updated (en)', 'element' => 'h1'],
        'label' => 'English A',
      ],
      [
        'uuid' => self::UUID_B,
        'component_id' => 'sdc.canvas_test_sdc.heading',
        'component_version' => $version,
        'inputs' => ['text' => 'Hello B (en)', 'element' => 'h2'],
        'label' => 'English B',
      ],
    ]);
    $page->set('path', '/english-page-updated');
    self::assertEntityIsValid($page);
    $autoSave->saveEntity($page);

    // 4. Publish the auto-saved default-language draft via the auto-save API.
    $auto_save_data = $this->getAutoSaveStatesFromServer();
    $page_key = AutoSaveManager::getAutoSaveKey($page);
    self::assertArrayHasKey($page_key, $auto_save_data);
    $response = $this->makePublishAllRequest();
    self::assertEquals(Response::HTTP_OK, $response->getStatusCode(), (string) $response->getContent());

    // 5a. The English (default) translation reflects the structural edit,
    // including the changed URL alias: the `path` field is computed (aliases
    // are persisted as `path_alias` entities), but it must still be published.
    $published = $page_storage->loadUnchanged($page_id);
    \assert($published instanceof Page);
    self::assertSame('English title', $published->label());
    self::assertSame('/english-page-updated', $published->get('path')->first()?->getValue()['alias']);
    self::assertSame('Hello A updated (en)', self::getItemInputText($published, self::UUID_A));
    self::assertSame('Hello B (en)', self::getItemInputText($published, self::UUID_B));

    // 5b. The Spanish translation is preserved …
    self::assertTrue(
      $published->hasTranslation('es'),
      'The Spanish translation must survive publishing the English auto-save.',
    );
    $es_published = $published->getTranslation('es');
    // … its translatable title and URL alias are untouched …
    self::assertSame('Spanish title', $es_published->label());
    self::assertSame('/spanish-page', $es_published->get('path')->first()?->getValue()['alias']);
    // … and its translatable `inputs`/`label` on A are NOT overwritten by the
    // English values, in both translation models.
    self::assertSame('Hola A (es)', self::getItemInputText($es_published, self::UUID_A));
    $es_item_a = self::getItem($es_published, self::UUID_A);
    self::assertSame('Spanish A', $es_item_a->getLabel());

    // 5c. The component tree behaves according to the translation model.
    $es_item_b = self::findItem($es_published, self::UUID_B);
    if ($tree_is_symmetric) {
      // Symmetric: the new component B was synced onto the translation, and
      // shows the source-language input until it is itself translated.
      self::assertNotNull(
        $es_item_b,
        'Symmetric model: the published structural edit must be synchronized to the translation.',
      );
      self::assertSame('Hello B (en)', self::getItemInputText($es_published, self::UUID_B));
    }
    else {
      // Asymmetric: the translation keeps its independent tree (A only); the
      // structural edit on the default translation must not leak in.
      self::assertNull(
        $es_item_b,
        'Asymmetric model: the translation tree is independent of the default translation.',
      );
    }
  }

  /**
   * Tests publishing a delta-shifting structural edit keeps translations intact.
   *
   * ::testPublishingStructuralEditPreservesTranslations() only *appends* a
   * component, so every pre-existing component keeps its delta and its
   * translation's inputs stay correctly associated even if the entity is
   * synchronized more than once. This test inserts a new component *before* the
   * existing two, shifting their deltas — the case a redundant second
   * synchronization pass scrambles.
   *
   * content_translation's FieldTranslationSynchronizer maps pre-edit deltas to
   * post-edit deltas from the default translation and applies that map to the
   * non-default translation assuming it still holds the pre-edit order. If the
   * publish path synchronizes the to-be-saved entity in place before validating,
   * content_translation's presave hook synchronizes it a second time; the second
   * pass reads each shifted component's inputs from whatever component now
   * occupies its old delta, stamping the wrong translation's inputs onto it. The
   * saved entity must be synchronized exactly once (at presave), so each
   * surviving component keeps its own translated inputs.
   *
   * @legacy-covers ::post
   *
   * @see \Drupal\content_translation\FieldTranslationSynchronizer::synchronizeItems()
   * @see \Drupal\canvas\ContentTranslation\ComponentTreeFieldSymmetricalTranslationSynchronizer
   */
  public function testPublishingDeltaShiftingStructuralEditPreservesTranslations(): void {
    $this->setComponentsColumnSync(['inputs' => 'inputs', 'tree' => '0']);

    $this->setUpCurrentUser(permissions: [
      Page::EDIT_PERMISSION,
      AutoSaveManager::PUBLISH_PERMISSION,
    ]);

    $autoSave = $this->container->get(AutoSaveManager::class);
    $page_storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage(Page::ENTITY_TYPE_ID);
    $version = $this->getHeadingComponentVersion();

    // A third component, inserted before the existing two by the structural edit.
    $uuid_c = '33333333-3333-4333-8333-333333333333';

    // Returns the component UUIDs of a translation, in stored (delta) order.
    $uuids_in_order = static function (Page $page): array {
      $order = [];
      foreach ($page->get('components') as $item) {
        \assert($item instanceof ComponentTreeItem);
        $order[] = $item->getUuid();
      }
      return $order;
    };

    // 1. English (default) page with two components, A then B. `text` is
    // translatable; `element` (an enum) is not.
    $page = Page::create([
      'title' => 'English title',
      'status' => TRUE,
      'components' => [
        [
          'uuid' => self::UUID_A,
          'component_id' => 'sdc.canvas_test_sdc.heading',
          'component_version' => $version,
          'inputs' => ['text' => 'Hello A (en)', 'element' => 'h1'],
          'label' => 'English A',
        ],
        [
          'uuid' => self::UUID_B,
          'component_id' => 'sdc.canvas_test_sdc.heading',
          'component_version' => $version,
          'inputs' => ['text' => 'Hello B (en)', 'element' => 'h2'],
          'label' => 'English B',
        ],
      ],
    ]);
    self::assertEntityIsValid($page);
    self::assertSame(SAVED_NEW, $page->save());
    $page_id = $page->id();
    self::assertNotNull($page_id);

    // 2. Spanish translation of the same tree, with its OWN translatable
    // inputs/label on *both* shared components, so a swap across the delta
    // shift is detectable. The non-translatable `element` matches the default.
    $es = $page->addTranslation('es', [
      'title' => 'Spanish title',
      'status' => TRUE,
      'components' => $page->get('components')->getValue(),
    ]);
    \assert($es instanceof Page);
    self::setItemInput($es, self::UUID_A, ['text' => 'Hola A (es)', 'element' => 'h1'], 'Spanish A');
    self::setItemInput($es, self::UUID_B, ['text' => 'Hola B (es)', 'element' => 'h2'], 'Spanish B');
    $this->container->get(BundleTranslationSettingsInterface::class)
      ->getTranslationMetadata($es)
      ->setSource('en');
    self::assertEntityIsValid($es);
    $es->save();

    // Sanity: both shared components carry their own Spanish inputs.
    $page = $page_storage->loadUnchanged($page_id);
    \assert($page instanceof Page);
    self::assertSame('Hola A (es)', self::getItemInputText($page->getTranslation('es'), self::UUID_A));
    self::assertSame('Hola B (es)', self::getItemInputText($page->getTranslation('es'), self::UUID_B));

    // 3. Structural edit on the default translation: insert a NEW component C
    // *before* A, shifting A (delta 0 -> 1) and B (delta 1 -> 2). Auto-save the
    // default-language draft only.
    $page->set('components', [
      [
        'uuid' => $uuid_c,
        'component_id' => 'sdc.canvas_test_sdc.heading',
        'component_version' => $version,
        'inputs' => ['text' => 'Hello C (en)', 'element' => 'h3'],
        'label' => 'English C',
      ],
      [
        'uuid' => self::UUID_A,
        'component_id' => 'sdc.canvas_test_sdc.heading',
        'component_version' => $version,
        'inputs' => ['text' => 'Hello A (en)', 'element' => 'h1'],
        'label' => 'English A',
      ],
      [
        'uuid' => self::UUID_B,
        'component_id' => 'sdc.canvas_test_sdc.heading',
        'component_version' => $version,
        'inputs' => ['text' => 'Hello B (en)', 'element' => 'h2'],
        'label' => 'English B',
      ],
    ]);
    self::assertEntityIsValid($page);
    $autoSave->saveEntity($page);

    // 4. Publish the auto-saved default-language draft via the auto-save API.
    $auto_save_data = $this->getAutoSaveStatesFromServer();
    $page_key = AutoSaveManager::getAutoSaveKey($page);
    self::assertArrayHasKey($page_key, $auto_save_data);
    $response = $this->makePublishAllRequest();
    self::assertEquals(Response::HTTP_OK, $response->getStatusCode(), (string) $response->getContent());

    $published = $page_storage->loadUnchanged($page_id);
    \assert($published instanceof Page);

    // 5a. The default translation reflects the new order C, A, B.
    self::assertSame([$uuid_c, self::UUID_A, self::UUID_B], $uuids_in_order($published));
    self::assertSame('Hello C (en)', self::getItemInputText($published, $uuid_c));
    self::assertSame('Hello A (en)', self::getItemInputText($published, self::UUID_A));
    self::assertSame('Hello B (en)', self::getItemInputText($published, self::UUID_B));

    // 5b. The Spanish translation survived and its shared tree was synchronized
    // to the new order.
    self::assertTrue(
      $published->hasTranslation('es'),
      'The Spanish translation must survive publishing the English auto-save.',
    );
    $es_published = $published->getTranslation('es');
    self::assertSame(
      [$uuid_c, self::UUID_A, self::UUID_B],
      $uuids_in_order($es_published),
      'The synchronized tree order must match the default translation.',
    );

    // 5c. The critical assertions: each surviving component keeps its own
    // Spanish inputs and label after the delta shift — not the inputs of
    // whatever component previously occupied its delta. These are the only
    // assertions that fail when the published entity is synchronized more than
    // once: a second pass over the already-shifted tree pulls A's inputs from
    // the delta it occupied before the shift (and vice versa), scrambling
    // component-input association across translations.
    self::assertSame(
      'Hola A (es)',
      self::getItemInputText($es_published, self::UUID_A),
      'Component A must keep its own Spanish input after the delta shift.',
    );
    self::assertSame('Spanish A', self::getItem($es_published, self::UUID_A)->getLabel());
    self::assertSame(
      'Hola B (es)',
      self::getItemInputText($es_published, self::UUID_B),
      'Component B must keep its own Spanish input after the delta shift.',
    );
    self::assertSame('Spanish B', self::getItem($es_published, self::UUID_B)->getLabel());

    // 5d. The newly inserted C is synchronized onto the translation and shows
    // the source-language input until it is itself translated.
    self::assertSame(
      'Hello C (en)',
      self::getItemInputText($es_published, $uuid_c),
      'The inserted component must be synchronized to the translation.',
    );

    // 5e. The non-translatable `element` converges to the default translation,
    // correctly associated per component (never crossed by the delta shift).
    self::assertSame('h3', self::getItem($es_published, $uuid_c)->getInputs()['element'] ?? NULL);
    self::assertSame('h1', self::getItem($es_published, self::UUID_A)->getInputs()['element'] ?? NULL);
    self::assertSame('h2', self::getItem($es_published, self::UUID_B)->getInputs()['element'] ?? NULL);
  }

  /**
   * Tests publishing an auto-saved *non-default* translation.
   *
   * The draft belongs to the edited translation. Publishing a non-default
   * translation's draft must land there and not clobber the default. The
   * edited column here is `inputs`, which is translatable in both the symmetric
   * and asymmetric models, so the outcome is identical for both.
   *
   * @param array<string, string|int> $translation_sync
   *   The `content_translation` `translation_sync` setting for the `components`
   *   field, controlling which column groups are translatable.
   * @param bool $tree_is_symmetric
   *   Whether the `tree` column group is shared across translations (symmetric).
   *
   * @legacy-covers ::post
   */
  #[DataProvider('translationModelProvider')]
  public function testPublishingNonDefaultTranslationPreservesDefaultTranslation(array $translation_sync, bool $tree_is_symmetric): void {
    $this->setComponentsColumnSync($translation_sync);

    $this->setUpCurrentUser(permissions: [
      Page::EDIT_PERMISSION,
      AutoSaveManager::PUBLISH_PERMISSION,
    ]);

    /** @var \Drupal\canvas\AutoSave\AutoSaveManager $autoSave */
    $autoSave = $this->container->get(AutoSaveManager::class);
    $page_storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage(Page::ENTITY_TYPE_ID);
    $version = $this->getHeadingComponentVersion();

    // English (default) page with a single component, A.
    $page = Page::create([
      'title' => 'English title',
      'status' => TRUE,
      'path' => ['alias' => '/english-page'],
      'components' => [
        [
          'uuid' => self::UUID_A,
          'component_id' => 'sdc.canvas_test_sdc.heading',
          'component_version' => $version,
          'inputs' => ['text' => 'Hello A (en)', 'element' => 'h1'],
          'label' => 'English A',
        ],
      ],
    ]);
    self::assertEntityIsValid($page);
    self::assertSame(SAVED_NEW, $page->save());
    $page_id = $page->id();
    self::assertNotNull($page_id);

    // Spanish translation with its own translated input/label for component A,
    // and its own URL alias (the `path` field is translatable).
    $es = $page->addTranslation('es', [
      'title' => 'Spanish title',
      'status' => TRUE,
      'path' => ['alias' => '/spanish-page'],
      'components' => $page->get('components')->getValue(),
    ]);
    \assert($es instanceof Page);
    self::setItemInput($es, self::UUID_A, ['text' => 'Hola A (es)', 'element' => 'h1'], 'Spanish A');
    $this->container->get(BundleTranslationSettingsInterface::class)
      ->getTranslationMetadata($es)
      ->setSource('en');
    self::assertEntityIsValid($es);
    $es->save();

    // Edit *the Spanish translation* (inputs, label and URL alias) and
    // auto-save it. The auto-save entry is keyed by the 'es' langcode and only
    // contains the Spanish translation.
    $page = $page_storage->loadUnchanged($page_id);
    \assert($page instanceof Page);
    $es = $page->getTranslation('es');
    \assert($es instanceof Page);
    self::setItemInput($es, self::UUID_A, ['text' => 'Hola A editado (es)', 'element' => 'h1'], 'Spanish A edited');
    $es->set('path', '/spanish-page-edited');
    $autoSave->saveEntity($es);

    $page_key = AutoSaveManager::getAutoSaveKey($es);
    // The GET endpoint hides non-default-translation entries; the es key must
    // not appear in the pending-changes list.
    $pending = $this->getAutoSaveStatesFromServer();
    self::assertArrayNotHasKey($page_key, $pending, 'Non-default-translation auto-saves must be hidden from the pending-changes list.');

    // The auto-save entry is still stored internally.
    $all_auto_saves = $autoSave->getAllAutoSaveList(with_entities: FALSE, with_conflicts: FALSE);
    self::assertArrayHasKey($page_key, $all_auto_saves, 'The auto-save entry must be stored for the Spanish translation.');

    // The request selects no items, so the hidden Spanish draft publishes with
    // everything else in the workspace.
    $response = $this->makePublishAllRequest();
    self::assertSame(Response::HTTP_OK, $response->getStatusCode(), (string) $response->getContent());
    self::assertSame([], $autoSave->getAllAutoSaveList(with_entities: FALSE, with_conflicts: FALSE));

    // Only the Spanish translation changed.
    $published = $page_storage->loadUnchanged($page_id);
    \assert($published instanceof Page);
    self::assertSame('Hello A (en)', self::getItemInputText($published, self::UUID_A), 'English translation must be untouched.');
    self::assertSame('English A', self::getItem($published, self::UUID_A)->getLabel());
    self::assertSame('/english-page', $published->get('path')->alias);
    $es_published = $published->getTranslation('es');
    \assert($es_published instanceof Page);
    self::assertSame('Hola A editado (es)', self::getItemInputText($es_published, self::UUID_A), 'Spanish edit must be published.');
    self::assertSame('Spanish A edited', self::getItem($es_published, self::UUID_A)->getLabel());
    self::assertSame('/spanish-page-edited', $es_published->get('path')->alias);
  }

  /**
   * Tests publishing a default-translation edit to a shared symmetric input.
   *
   * A component instance's non-translatable ("symmetric") inputs are stored on
   * every translation and must match the default translation (ADR 0012). When
   * only the default translation is auto-saved, the non-default translation's
   * copy of the edited input is still stale until content_translation's presave
   * synchronizer runs during ::save(), so publish validation must evaluate the
   * converged state — otherwise ComponentTreeSymmetricalTranslationConstraint
   * rejects the publish with a 422.
   *
   * Distinct from ::testPublishingStructuralEditPreservesTranslations(), which
   * only changes a *translatable* input on a shared instance (and appends a new
   * one); here a *non-translatable* input on a shared instance changes, which is
   * the case that trips the symmetry constraint.
   *
   * @legacy-covers ::post
   *
   * @see \Drupal\canvas\Plugin\Validation\Constraint\ComponentTreeSymmetricalTranslationConstraint
   */
  public function testPublishingSharedSymmetricInputEdit(): void {
    $this->setComponentsColumnSync(['inputs' => 'inputs', 'tree' => '0']);

    $this->setUpCurrentUser(permissions: [
      Page::EDIT_PERMISSION,
      AutoSaveManager::PUBLISH_PERMISSION,
    ]);

    $autoSave = $this->container->get(AutoSaveManager::class);
    $page_storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage(Page::ENTITY_TYPE_ID);
    $version = $this->getHeadingComponentVersion();

    // 1. Create the English (default) page with one component, A. `text` is
    // translatable; `element` (an enum: h1..h6) is not.
    $page = Page::create([
      'title' => 'English title',
      'status' => TRUE,
      'components' => [
        [
          'uuid' => self::UUID_A,
          'component_id' => 'sdc.canvas_test_sdc.heading',
          'component_version' => $version,
          'inputs' => ['text' => 'Hello A (en)', 'element' => 'h1'],
          'label' => 'English A',
        ],
      ],
    ]);
    self::assertEntityIsValid($page);
    self::assertSame(SAVED_NEW, $page->save());
    $page_id = $page->id();
    self::assertNotNull($page_id);

    // 2. Add a Spanish translation of the same instance. Its non-translatable
    // `element` starts equal to the default translation, as the invariant
    // requires; only its translatable `text`/`label` differ.
    $es = $page->addTranslation('es', [
      'title' => 'Spanish title',
      'status' => TRUE,
      'components' => $page->get('components')->getValue(),
    ]);
    \assert($es instanceof Page);
    self::setItemInput($es, self::UUID_A, ['text' => 'Hola A (es)', 'element' => 'h1'], 'Spanish A');
    $this->container->get(BundleTranslationSettingsInterface::class)
      ->getTranslationMetadata($es)
      ->setSource('en');
    self::assertEntityIsValid($es);
    $es->save();

    // 3. On the default translation only, change the non-translatable `element`
    // input (h1 -> h2) on the instance shared with the Spanish translation,
    // leaving the translatable `text` as-is. Auto-save just the English draft.
    // No assertEntityIsValid() here on purpose: the default translation now
    // holds 'h2' while the Spanish translation still holds 'h1', so the entity
    // is deliberately in the transient, pre-synchronization state that
    // ComponentTreeSymmetricalTranslationConstraint flags -- exactly the state
    // that publishing must converge. Auto-save stores the draft without
    // validating.
    $page = $page_storage->loadUnchanged($page_id);
    \assert($page instanceof Page);
    self::setItemInput($page, self::UUID_A, ['text' => 'Hello A (en)', 'element' => 'h2'], 'English A');
    $autoSave->saveEntity($page);

    // 4. Publish the auto-saved default-language draft. Publishing must
    // validate the converged state: validating the raw stored state instead
    // would compare the new default `element` ('h2') against the stale Spanish
    // `element` ('h1') and reject the publish with a 422.
    $auto_save_data = $this->getAutoSaveStatesFromServer();
    $page_key = AutoSaveManager::getAutoSaveKey($page);
    self::assertEquals([$page_key], \array_keys($auto_save_data));
    $response = $this->makePublishAllRequest();
    self::assertEquals(Response::HTTP_OK, $response->getStatusCode(), (string) $response->getContent());

    // 5a. The English (default) translation reflects the edit; its own
    // translatable input is untouched by synchronization.
    $published = $page_storage->loadUnchanged($page_id);
    \assert($published instanceof Page);
    self::assertSame('h2', self::getItem($published, self::UUID_A)->getInputs()['element'] ?? NULL);
    self::assertSame('Hello A (en)', self::getItemInputText($published, self::UUID_A));

    // 5b. The Spanish translation converged: its non-translatable `element` now
    // matches the default translation, while its translatable `text` and
    // `label` are preserved.
    $es_published = $published->getTranslation('es');
    self::assertSame(
      'h2',
      self::getItem($es_published, self::UUID_A)->getInputs()['element'] ?? NULL,
      'The non-translatable input must converge to the default translation.',
    );
    self::assertSame(
      'Hola A (es)',
      self::getItemInputText($es_published, self::UUID_A),
      'The translatable input must not be overwritten by synchronization.',
    );
    self::assertSame('Spanish A', self::getItem($es_published, self::UUID_A)->getLabel());
  }

  /**
   * Tests that an edit-path auto-save stores no stale symmetry violation.
   *
   * ::testPublishingSharedSymmetricInputEdit() writes the draft with
   * AutoSaveManager::saveEntity() directly, which does not validate. The real
   * editor reaches auto-save through ClientDataToEntityConverter::convert()
   * (ApiLayoutController::post()), which submits the entity form to validate the
   * edited default-language draft. Because only the default translation is
   * carried, the non-default translation's copy of the non-translatable input is
   * still stale at that point, so ComponentTreeSymmetricalTranslationConstraint
   * would fail and be persisted to the canvas.form_violations store via
   * AutoSaveManager::saveEntityFormViolations(); ::post() re-attaches stored
   * violations at publish, so the page would 422 even after the entity itself
   * converges. convert() therefore synchronizes before validating, so no such
   * violation is stored and the publish succeeds.
   *
   * @legacy-covers ::post
   *
   * @see \Drupal\canvas\ClientDataToEntityConverter::convert()
   * @see \Drupal\canvas\Plugin\Validation\Constraint\ComponentTreeSymmetricalTranslationConstraint
   */
  public function testEditingSharedSymmetricInputStoresNoFormViolation(): void {
    $this->setComponentsColumnSync(['inputs' => 'inputs', 'tree' => '0']);

    $this->setUpCurrentUser(permissions: [
      Page::EDIT_PERMISSION,
      AutoSaveManager::PUBLISH_PERMISSION,
    ]);

    $autoSave = $this->container->get(AutoSaveManager::class);
    \assert($autoSave instanceof AutoSaveManager);
    $page_storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage(Page::ENTITY_TYPE_ID);
    $version = $this->getHeadingComponentVersion();

    // 1. Create the English (default) page with one component, A.
    $page = Page::create([
      'title' => 'English title',
      'status' => TRUE,
      'components' => [
        [
          'uuid' => self::UUID_A,
          'component_id' => 'sdc.canvas_test_sdc.heading',
          'component_version' => $version,
          'inputs' => ['text' => 'Hello A (en)', 'element' => 'h1'],
          'label' => 'English A',
        ],
      ],
    ]);
    self::assertEntityIsValid($page);
    self::assertSame(SAVED_NEW, $page->save());
    $page_id = $page->id();
    self::assertNotNull($page_id);

    // 2. Add a Spanish translation of the same instance, symmetric on `element`.
    $es = $page->addTranslation('es', [
      'title' => 'Spanish title',
      'status' => TRUE,
      'components' => $page->get('components')->getValue(),
    ]);
    \assert($es instanceof Page);
    self::setItemInput($es, self::UUID_A, ['text' => 'Hola A (es)', 'element' => 'h1'], 'Spanish A');
    $this->container->get(BundleTranslationSettingsInterface::class)
      ->getTranslationMetadata($es)
      ->setSource('en');
    self::assertEntityIsValid($es);
    $es->save();

    // 3. Edit the non-translatable `element` (h1 -> h2) on the default
    // translation through the real auto-save path: fetch the client-side
    // representation, change the resolved input, and POST it back. This routes
    // through ClientDataToEntityConverter::convert(), whose entity-form
    // validation is what previously stored the stale symmetry violation.
    $layout_url = '/canvas/api/v0/layout/' . Page::ENTITY_TYPE_ID . '/' . $page_id;
    $get_response = $this->request(Request::create($layout_url));
    self::assertSame(Response::HTTP_OK, $get_response->getStatusCode(), (string) $get_response->getContent());
    $client_data = \json_decode((string) $get_response->getContent(), TRUE, flags: \JSON_THROW_ON_ERROR);
    $client_data['model'][self::UUID_A]['resolved']['element'] = 'h2';
    $client_data['clientInstanceId'] = 'test-edit-path';
    // The layout GET returns response-only keys that the POST request schema
    // (OpenAPI) rejects as additional properties; strip them before echoing the
    // client model back, mirroring ApiLayoutControllerPostTest.
    unset($client_data['isNew'], $client_data['isPublished'], $client_data['hasUnsavedStatusChange'], $client_data['html']);
    $post = Request::create($layout_url, method: 'POST', content: \json_encode($client_data, \JSON_THROW_ON_ERROR));
    $post->headers->set('Content-Type', 'application/json');
    $post_response = $this->request($post);
    self::assertSame(Response::HTTP_OK, $post_response->getStatusCode(), (string) $post_response->getContent());

    // 4. The edit path must NOT have stored a symmetry form violation: ::post()
    // re-attaches stored violations at publish, so a stale entry here would
    // block publishing a state the save path converges automatically.
    $page = $page_storage->loadUnchanged($page_id);
    \assert($page instanceof Page);
    self::assertCount(
      0,
      $autoSave->getEntityFormViolations($page),
      'The edit-path auto-save must not persist a symmetry form violation.',
    );

    // 5. Publish the auto-saved draft: succeeds because no stale violation is
    // re-attached.
    $auto_save_data = $this->getAutoSaveStatesFromServer();
    $page_key = AutoSaveManager::getAutoSaveKey($page);
    self::assertArrayHasKey($page_key, $auto_save_data);
    $response = $this->makePublishAllRequest();
    self::assertEquals(Response::HTTP_OK, $response->getStatusCode(), (string) $response->getContent());

    // 6. The English edit is applied and the Spanish translation converged on the
    // non-translatable input, while its translatable text is preserved.
    $published = $page_storage->loadUnchanged($page_id);
    \assert($published instanceof Page);
    self::assertSame('h2', self::getItem($published, self::UUID_A)->getInputs()['element'] ?? NULL);
    $es_published = $published->getTranslation('es');
    self::assertSame(
      'h2',
      self::getItem($es_published, self::UUID_A)->getInputs()['element'] ?? NULL,
      'The non-translatable input must converge to the default translation.',
    );
    self::assertSame(
      'Hola A (es)',
      self::getItemInputText($es_published, self::UUID_A),
      'The translatable input must not be overwritten by synchronization.',
    );
  }

  /**
   * Tests a non-default-translation edit is not converged before validation.
   *
   * The synchronization in ClientDataToEntityConverter::convert() sources from
   * the default translation. When a non-default translation is edited through
   * the layout endpoint, the edited draft is itself a synchronization target:
   * synchronizing would overwrite the user's change to a non-translatable
   * input with the default translation's value before validation, silently
   * discarding the edit and storing no violation. The synchronization must be
   * skipped instead, so the draft keeps the edit and the symmetry violation is
   * stored for the user to act on.
   *
   * @legacy-covers \Drupal\canvas\ClientDataToEntityConverter::convert
   */
  public function testEditingNonDefaultTranslationDoesNotConvergeDraft(): void {
    $this->setComponentsColumnSync(['inputs' => 'inputs', 'tree' => '0']);

    // Allow requests to target the `es` translation via a URL prefix. The
    // container must be rebuilt so the URL language negotiator picks up the
    // prefixes, and the router before setUpCurrentUser() generates URLs.
    // @see \Drupal\Tests\canvas\Kernel\ComponentSource\TranslationPropagationTestBase
    $this->config('language.negotiation')->set('url.prefixes', ['en' => '', 'es' => 'es'])->save();
    $this->container->get('kernel')->rebuildContainer();
    $this->container->get(RouteBuilderInterface::class)->rebuild();

    $this->setUpCurrentUser(permissions: [
      Page::EDIT_PERMISSION,
      AutoSaveManager::PUBLISH_PERMISSION,
    ]);

    $autoSave = $this->container->get(AutoSaveManager::class);
    \assert($autoSave instanceof AutoSaveManager);
    $page_storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage(Page::ENTITY_TYPE_ID);
    $version = $this->getHeadingComponentVersion();

    // 1. English (default) page with one component, A, and its Spanish
    // translation: symmetric on the non-translatable `element`, own text.
    $page = Page::create([
      'title' => 'English title',
      'status' => TRUE,
      'components' => [
        [
          'uuid' => self::UUID_A,
          'component_id' => 'sdc.canvas_test_sdc.heading',
          'component_version' => $version,
          'inputs' => ['text' => 'Hello A (en)', 'element' => 'h1'],
          'label' => 'English A',
        ],
      ],
    ]);
    self::assertEntityIsValid($page);
    self::assertSame(SAVED_NEW, $page->save());
    $page_id = $page->id();
    self::assertNotNull($page_id);
    $es = $page->addTranslation('es', [
      'title' => 'Spanish title',
      'status' => TRUE,
      'components' => $page->get('components')->getValue(),
    ]);
    \assert($es instanceof Page);
    self::setItemInput($es, self::UUID_A, ['text' => 'Hola A (es)', 'element' => 'h1'], 'Spanish A');
    $this->container->get(BundleTranslationSettingsInterface::class)
      ->getTranslationMetadata($es)
      ->setSource('en');
    self::assertEntityIsValid($es);
    $es->save();

    // 2. Through the `es`-prefixed layout endpoint, attempt to change the
    // non-translatable `element` (h1 -> h3) on the Spanish translation.
    $layout_url = '/es/canvas/api/v0/layout/' . Page::ENTITY_TYPE_ID . '/' . $page_id;
    $get_response = $this->request(Request::create($layout_url));
    self::assertSame(Response::HTTP_OK, $get_response->getStatusCode(), (string) $get_response->getContent());
    $client_data = \json_decode((string) $get_response->getContent(), TRUE, flags: \JSON_THROW_ON_ERROR);
    $client_data['model'][self::UUID_A]['resolved']['element'] = 'h3';
    $client_data['clientInstanceId'] = 'test-es-edit-path';
    // The layout GET returns response-only keys the POST request schema
    // rejects as additional properties.
    unset($client_data['isNew'], $client_data['isPublished'], $client_data['hasUnsavedStatusChange'], $client_data['html']);
    $post = Request::create($layout_url, method: 'POST', content: \json_encode($client_data, \JSON_THROW_ON_ERROR));
    $post->headers->set('Content-Type', 'application/json');
    $post_response = $this->request($post);
    self::assertSame(Response::HTTP_OK, $post_response->getStatusCode(), (string) $post_response->getContent());

    $page = $page_storage->loadUnchanged($page_id);
    \assert($page instanceof Page);
    $es = $page->getTranslation('es');
    \assert($es instanceof Page);

    // 3. The invalid edit is reported, not silently reverted: the symmetry
    // violation is stored for the `es` draft.
    $es_violations = $autoSave->getEntityFormViolations($es);
    self::assertCount(1, $es_violations, 'The symmetry violation must be stored for the es draft.');
    self::assertStringContainsString(
      'differs from the default translation',
      (string) $es_violations->get(0)->getMessage(),
    );

    // 4. The `es` draft keeps the attempted value; its translatable text is
    // untouched.
    $es_draft = $autoSave->getAutoSaveEntity($es)->entity;
    self::assertInstanceOf(Page::class, $es_draft);
    self::assertSame('h3', self::getItem($es_draft, self::UUID_A)->getInputs()['element'] ?? NULL);
    self::assertSame('Hola A (es)', self::getItemInputText($es_draft, self::UUID_A));

    // 5. The default translation has no draft and its stored value is
    // untouched.
    self::assertNull($autoSave->getAutoSaveEntity($page)->entity);
    self::assertSame('h1', self::getItem($page, self::UUID_A)->getInputs()['element'] ?? NULL);
  }

  /**
   * Tests publishing a component that the editor added to a page.
   *
   * The editor sends the layout with the entity form fields, so the draft is
   * validated through the entity form. The draft is a pending revision of the
   * staging workspace, and adding a component changes the synchronized `tree`
   * columns. Choosing a page template changes `page_variant`, which is not
   * translatable.
   *
   * @param bool $has_translation
   *   Whether the page has a Spanish translation.
   * @param bool $change_page_template
   *   Whether the editor also chooses a page template.
   *
   * @legacy-covers ::post
   * @see \Drupal\canvas\ClientDataToEntityConverter::DRAFT_REVISION_CONSTRAINTS
   * @see \Drupal\content_translation\Plugin\Validation\Constraint\ContentTranslationSynchronizedFieldsConstraintValidator
   * @see \Drupal\Core\Entity\Plugin\Validation\Constraint\EntityUntranslatableFieldsConstraintValidator
   */
  #[TestWith([FALSE, FALSE], 'single translation')]
  #[TestWith([TRUE, FALSE], 'with a Spanish translation')]
  #[TestWith([TRUE, TRUE], 'with a Spanish translation and a page template')]
  public function testPublishingStructuralEditFromEditor(bool $has_translation, bool $change_page_template): void {
    $this->setComponentsColumnSync(['inputs' => 'inputs', 'tree' => '0']);
    $this->setUpCurrentUser(permissions: [
      Page::CREATE_PERMISSION,
      Page::EDIT_PERMISSION,
      AutoSaveManager::PUBLISH_PERMISSION,
    ]);
    $autoSave = $this->container->get(AutoSaveManager::class);
    $page_storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage(Page::ENTITY_TYPE_ID);
    $version = $this->getHeadingComponentVersion();
    $staging_workspace_id = $this->container->get(WorkspaceAutoSave::class)->getStagingWorkspaceId();
    $send = function (string $method, string $uri, ?array $body = NULL) use ($staging_workspace_id): Response {
      $request = Request::create($uri, $method, server: ['CONTENT_TYPE' => 'application/json'], content: $body === NULL ? NULL : \json_encode($body, JSON_THROW_ON_ERROR));
      $request->headers->set(WorkspaceRequestSubscriber::HEADER, $staging_workspace_id);
      return $this->request($request);
    };

    // 1. Create the page as the editor does: empty, in the staging workspace.
    $response = $send('POST', Url::fromRoute('canvas.api.content.create', ['entity_type' => Page::ENTITY_TYPE_ID])->toString(), [
      'title' => 'Untitled page',
      'status' => FALSE,
      'path' => '/untitled-page',
      'components' => [],
    ]);
    self::assertSame(Response::HTTP_CREATED, $response->getStatusCode(), (string) $response->getContent());
    $page_id = \json_decode((string) $response->getContent(), TRUE, flags: JSON_THROW_ON_ERROR)['id'];

    if ($has_translation) {
      $autoSave->executeInStagingWorkspace(function () use ($page_storage, $page_id): void {
        $page = $page_storage->load($page_id);
        \assert($page instanceof Page);
        $es = $page->addTranslation('es', ['title' => 'Spanish title'] + $page->toArray());
        $this->container->get(BundleTranslationSettingsInterface::class)
          ->getTranslationMetadata($es)
          ->setSource('en');
        $es->save();
      });
    }

    if ($change_page_template) {
      $marker = Component::load(Marker::PAGE_CONTENT_COMPONENT_ID);
      \assert($marker instanceof Component);
      PageVariant::create([
        'id' => 'promo',
        'label' => 'Promo',
        'status' => TRUE,
        'component_tree' => [[
          'uuid' => $this->container->get('uuid')->generate(),
          'component_id' => Marker::PAGE_CONTENT_COMPONENT_ID,
          'component_version' => $marker->getActiveVersion(),
          'inputs' => [],
        ],
        ],
      ])->save();
    }

    // 2. Add a component in the editor: the layout and the entity form fields
    // are posted together.
    $url = Url::fromRoute('canvas.api.layout.get', ['entity_type' => Page::ENTITY_TYPE_ID, 'entity' => $page_id])->toString();
    $json = \json_decode((string) $send('GET', $url)->getContent(), TRUE, flags: JSON_THROW_ON_ERROR);
    self::assertNotEmpty($json['entity_form_fields']);
    unset($json['isNew'], $json['isPublished'], $json['html'], $json['hasUnsavedStatusChange'], $json['translations'], $json['exposedSlots'], $json['previewSlotOverrides'], $json['lockedInWorkspace'], $json['resolvedPageVariant']);
    $json['layout'][0]['components'][] = [
      'nodeType' => 'component',
      'uuid' => self::UUID_A,
      'type' => 'sdc.canvas_test_sdc.heading@' . $version,
      'slots' => [],
    ];
    $json['model'][self::UUID_A] = [
      'resolved' => ['text' => 'Hello A (en)', 'element' => 'h1'],
      'source' => [
        'text' => [
          'sourceType' => 'static:field_item:string',
          'expression' => 'ℹ︎string␟value',
        ],
        'element' => [
          'sourceType' => 'static:field_item:list_string',
          'expression' => 'ℹ︎list_string␟value',
          'sourceTypeSettings' => [
            'storage' => ['allowed_values_function' => 'canvas_load_allowed_values_for_component_prop'],
          ],
        ],
      ],
    ];
    if ($change_page_template) {
      $json['entity_form_fields']['page_variant'] = 'promo';
    }
    $json['clientInstanceId'] = $this->randomMachineName();
    $response = $send('POST', $url, $json);
    self::assertSame(Response::HTTP_OK, $response->getStatusCode(), (string) $response->getContent());

    // 3. No form violation is recorded for the draft.
    $draft = $autoSave->executeInStagingWorkspace(fn () => $page_storage->loadUnchanged($page_id));
    \assert($draft instanceof Page);
    self::assertFalse($draft->isDefaultRevision());
    self::assertSame('Hello A (en)', self::getItemInputText($draft, self::UUID_A));
    self::assertSame($change_page_template ? 'promo' : NULL, $draft->get('page_variant')->value);
    self::assertCount(0, $autoSave->getEntityFormViolations($draft));

    // 4. The draft publishes.
    $response = $this->makePublishAllRequest();
    self::assertSame(Response::HTTP_OK, $response->getStatusCode(), (string) $response->getContent());
    $published = $page_storage->loadUnchanged($page_id);
    \assert($published instanceof Page);
    self::assertSame('Hello A (en)', self::getItemInputText($published, self::UUID_A));
    self::assertSame($change_page_template ? 'promo' : NULL, $published->get('page_variant')->value);
    self::assertSame($has_translation, $published->hasTranslation('es'));
    if ($has_translation) {
      // The component is synchronized to the translation.
      self::assertSame('Hello A (en)', self::getItemInputText($published->getTranslation('es'), self::UUID_A));
    }
  }

  /**
   * Configures the `translation_sync` column settings for the components field.
   *
   * The `components` field is a base field, so the setting lives on a
   * BaseFieldOverride rather than a FieldConfig.
   *
   * @param array<string, string|int> $translation_sync
   *   The `content_translation` `translation_sync` third-party setting.
   *
   * @see \content_translation_form_language_content_settings_submit()
   */
  private function setComponentsColumnSync(array $translation_sync): void {
    $field_manager = $this->container->get(EntityFieldManagerInterface::class);
    $components = $field_manager->getBaseFieldDefinitions(Page::ENTITY_TYPE_ID)['components'];
    \assert($components instanceof BaseFieldDefinition);
    $override = BaseFieldOverride::loadByName(Page::ENTITY_TYPE_ID, Page::ENTITY_TYPE_ID, 'components')
      ?? BaseFieldOverride::createFromBaseFieldDefinition($components, Page::ENTITY_TYPE_ID);
    $override->setThirdPartySetting('content_translation', 'translation_sync', $translation_sync);
    $override->save();
    $field_manager->clearCachedFieldDefinitions();
  }

  /**
   * Returns the active version of the heading SDC component.
   */
  private function getHeadingComponentVersion(): string {
    $component = $this->container->get(EntityTypeManagerInterface::class)
      ->getStorage('component')
      ->load('sdc.canvas_test_sdc.heading');
    \assert($component instanceof Component);
    return $component->getActiveVersion();
  }

  /**
   * Returns the component tree item with the given UUID, or NULL if absent.
   */
  private static function findItem(Page $page, string $uuid): ?ComponentTreeItem {
    $list = $page->get('components');
    \assert($list instanceof ComponentTreeItemList);
    return $list->getComponentTreeItemByUuid($uuid);
  }

  /**
   * Returns the component tree item with the given UUID from a page.
   */
  private static function getItem(Page $page, string $uuid): ComponentTreeItem {
    $item = self::findItem($page, $uuid);
    \assert($item instanceof ComponentTreeItem);
    return $item;
  }

  /**
   * Returns the `text` input of the component tree item with the given UUID.
   */
  private static function getItemInputText(Page $page, string $uuid): mixed {
    return self::getItem($page, $uuid)->getInputs()['text'] ?? NULL;
  }

  /**
   * Sets the inputs and label of the component tree item with the given UUID.
   *
   * @param array<string, mixed> $inputs
   *   The component inputs to set.
   */
  private static function setItemInput(Page $page, string $uuid, array $inputs, string $label): void {
    self::getItem($page, $uuid)->setInput($inputs)->setLabel($label);
  }

  /**
   * Tests that publishing reconciles a stale ES override on a PageVariant.
   *
   * When a code component's prop is removed, calling ApiLayoutController::get()
   * (by requesting the page variant's layout) triggers
   * updateComponentInstances(), which auto-saves the PageVariant and its
   * language config overrides. This test verifies that when those auto-saves
   * are published, the removed prop is absent from the live ES override.
   *
   * @legacy-covers ::post
   */
  public function testPageVariantComponentPropRemovalCreatesAutoSavesForTranslation(): void {
    $this->setUpCurrentUser(permissions: [
      PageVariant::ADMIN_PERMISSION,
      AutoSaveManager::PUBLISH_PERMISSION,
    ]);

    // 1. Create a JavaScriptComponent with two optional text props.
    $component = JavaScriptComponent::create([
      'machineName' => 'test_two_props',
      'name' => 'Test Two Props',
      'status' => TRUE,
      'props' => [
        'text_one' => ['type' => 'string', 'title' => 'Text One'],
        'text_two' => ['type' => 'string', 'title' => 'Text Two'],
      ],
      'js' => ['original' => 'console.log("test")', 'compiled' => 'console.log("test")'],
      'css' => ['original' => '.test{display:none;}', 'compiled' => '.test{display:none;}'],
      'slots' => [],
      'dataDependencies' => [],
    ]);
    self::assertEntityIsValid($component);
    self::assertSame(SAVED_NEW, $component->save());

    $component_version = Component::load('js.test_two_props')?->getActiveVersion();
    self::assertNotNull($component_version);

    // 2. Create a PageVariant with the code component in its tree. A variant
    // tree must also contain exactly one "Page content" marker instance.
    $marker = Component::load(Marker::PAGE_CONTENT_COMPONENT_ID);
    self::assertNotNull($marker, 'The page content marker component must be installed.');
    $variant = PageVariant::create([
      'id' => 'test_variant',
      'label' => 'Test variant',
      'component_tree' => [
        [
          'uuid' => $this->container->get('uuid')->generate(),
          'component_id' => Marker::PAGE_CONTENT_COMPONENT_ID,
          'component_version' => $marker->getActiveVersion(),
          'inputs' => [],
        ],
        [
          'uuid' => self::VARIANT_COMPONENT_UUID,
          'component_id' => 'js.test_two_props',
          'component_version' => $component_version,
          'inputs' => [
            'text_one' => 'Hello',
            'text_two' => 'World',
          ],
        ],
      ],
    ]);
    self::assertEntityIsValid($variant);
    $variant->save();

    // 3. Create a Spanish LanguageConfigOverride for the PageVariant.
    $language_manager = $this->container->get(LanguageManagerInterface::class);
    \assert($language_manager instanceof ConfigurableLanguageManagerInterface);
    $override = $language_manager->getLanguageConfigOverride('es', $variant->getConfigDependencyName());
    $override->set('component_tree', [
      self::VARIANT_COMPONENT_UUID => [
        'inputs' => [
          'text_one' => 'Hola',
          'text_two' => 'Hola 2',
        ],
      ],
    ])->save();
    self::assertEntityIsValid($variant);

    // 4. Remove the second prop from the code component. This triggers the
    // creation of a new component version.
    $component_config_entity_before = Component::load(JsComponentDiscovery::getComponentConfigEntityId($component->id()));
    self::assertNotNull($component_config_entity_before);
    self::assertSame(['9cf0a5f76460e069'], $component_config_entity_before->getVersions());
    // @phpstan-ignore-next-line method.notFound
    $prop_definitions_before = $component_config_entity_before->getComponentSource()->getExplicitInputDefinitions()['shapes'];
    $component->set('props', ['text_one' => ['type' => 'string', 'title' => 'Text One']]);
    self::assertEntityIsValid($component);
    $component->save();
    $component_config_entity_after = Component::load(JsComponentDiscovery::getComponentConfigEntityId($component->id()));
    self::assertNotNull($component_config_entity_after);
    self::assertSame(['fc47b59d52e9c9e0', '9cf0a5f76460e069'], $component_config_entity_after->getVersions());
    // This does NOT make the PageVariant invalid: it continues to point to the
    // same (old) component version, where the removed prop is optional. Even
    // though the removed prop's JSON Schema is no longer available from the live
    // implementation (`getMetadata()` can only return the live/deployed schema),
    // the old version stored each prop's translatability in its
    // `prop_field_definitions` when it was created, so the config schema mapping
    // still recognizes `text_two` as a supported key.
    // @phpstan-ignore-next-line method.notFound
    $prop_definitions_after = $component_config_entity_after->getComponentSource()->getExplicitInputDefinitions()['shapes'];
    self::assertSame(['text_one' => ['type' => 'string'], 'text_two' => ['type' => 'string']], $prop_definitions_before);
    self::assertSame(['text_one' => ['type' => 'string']], $prop_definitions_after);
    self::assertEntityIsValid($variant);

    // 5. Request the page variant's layout: this triggers buildRegion() →
    // updateComponentInstances() → autoSaveManager->saveEntity() for the
    // PageVariant and its ES override.
    $url = Url::fromRoute('canvas.api.layout.get', [
      'entity_type' => PageVariant::ENTITY_TYPE_ID,
      'entity' => $variant->id(),
    ])->toString();
    $response = $this->request(Request::create($url));
    self::assertSame(Response::HTTP_OK, $response->getStatusCode());

    // 6. Verify auto-saves were created for the variant and its override.
    $auto_save_manager = $this->container->get(AutoSaveManager::class);
    $all_auto_saves = $auto_save_manager->getAllAutoSaveList(with_entities: FALSE, with_conflicts: FALSE);
    $variant_key = AutoSaveManager::getAutoSaveKey($variant);
    self::assertArrayHasKey($variant_key, $all_auto_saves, 'PageVariant must have an auto-save after the layout GET removed a prop.');

    // The ES staged override is embedded in the PageVariant auto-save group,
    // not as a separate entry in getAllAutoSaveList(). Verify it was staged and
    // what exactly was staged.
    $staged_es = $variant->getTranslation('es');
    self::assertFalse($staged_es->isEmpty(), 'The ES staged override must not be empty after updateComponentInstances().');
    self::assertSame([
      'component_tree' => [
        self::VARIANT_COMPONENT_UUID => [
          'inputs' => [
            'text_one' => 'Hola',
          ],
        ],
      ],
    ], $staged_es->getData());
    self::assertEntityIsValid($variant);

    // 7. Publish the workspace via the auto-save API.
    $response = $this->makePublishAllRequest();
    self::assertSame(Response::HTTP_OK, $response->getStatusCode(), (string) $response->getContent());

    // After publishing, the live ES override must not contain the removed prop.
    $live_override = $language_manager->getLanguageConfigOverride('es', $variant->getConfigDependencyName());
    $inputs = $live_override->get('component_tree.' . self::VARIANT_COMPONENT_UUID . '.inputs');
    self::assertIsArray($inputs);
    self::assertSame('Hola', $inputs['text_one'], 'The translated value for text_one must be preserved.');
    self::assertArrayNotHasKey('text_two', $inputs, 'The removed prop text_two must not appear in the published ES override.');
    $reloaded = PageVariant::load($variant->id());
    self::assertNotNull($reloaded);
    self::assertEntityIsValid($reloaded);
  }

  /**
   * Tests that publishing reconciles a stale ES override on a ContentTemplate.
   *
   * Same scenario as testPageVariantComponentPropRemovalCreatesAutoSavesForTranslation()
   * but using a ContentTemplate config entity, which uses the
   * canvas.api.layout.get.content_template route.
   *
   * @legacy-covers ::post
   */
  public function testContentTemplateComponentPropRemovalCreatesAutoSavesForTranslation(): void {
    $this->setUpCurrentUser(permissions: [
      ContentTemplate::ADMIN_PERMISSION,
      AutoSaveManager::PUBLISH_PERMISSION,
      'access content',
    ]);

    // 1. Create a JavaScriptComponent with two optional text props.
    $component = JavaScriptComponent::create([
      'machineName' => 'test_two_props_ct',
      'name' => 'Test Two Props CT',
      'status' => TRUE,
      'props' => [
        'text_one' => ['type' => 'string', 'title' => 'Text One'],
        'text_two' => ['type' => 'string', 'title' => 'Text Two'],
      ],
      'js' => ['original' => 'console.log("test")', 'compiled' => 'console.log("test")'],
      'css' => ['original' => '.test{display:none;}', 'compiled' => '.test{display:none;}'],
      'slots' => [],
      'dataDependencies' => [],
    ]);
    self::assertSame(SAVED_NEW, $component->save());

    $component_version = Component::load('js.test_two_props_ct')?->getActiveVersion();
    self::assertNotNull($component_version);

    // 2. Create an article node type and a node to serve as the preview entity.
    NodeType::create(['type' => 'article', 'name' => 'Article'])->save();
    $node = Node::create(['type' => 'article', 'title' => 'Preview node']);
    $node->save();

    // 3. Create the ContentTemplate with the component in its tree.
    $template = ContentTemplate::create([
      'id' => 'node.article.full',
      'content_entity_type_id' => 'node',
      'content_entity_type_bundle' => 'article',
      'content_entity_type_view_mode' => 'full',
      'component_tree' => [
        [
          'uuid' => self::REGION_COMPONENT_UUID,
          'component_id' => 'js.test_two_props_ct',
          'component_version' => $component_version,
          'inputs' => [
            'text_one' => 'Hello',
            'text_two' => 'World',
          ],
        ],
      ],
    ]);
    $template->save();

    // 4. Create a Spanish LanguageConfigOverride for the ContentTemplate.
    $language_manager = $this->container->get(LanguageManagerInterface::class);
    \assert($language_manager instanceof ConfigurableLanguageManagerInterface);
    $override = $language_manager->getLanguageConfigOverride('es', $template->getConfigDependencyName());
    $override->set('component_tree', [
      self::REGION_COMPONENT_UUID => [
        'inputs' => [
          'text_one' => 'Hola',
          'text_two' => 'Hola 2',
        ],
      ],
    ])->save();

    // 5. Remove the second prop from the component.
    $component->set('props', ['text_one' => ['type' => 'string', 'title' => 'Text One']]);
    $component->save();

    // 6. Request the ContentTemplate layout — this triggers buildRegion() →
    // updateComponentInstances() → autoSaveManager->saveEntity() for the
    // ContentTemplate and its ES override.
    $url = Url::fromRoute('canvas.api.layout.get.content_template', [
      'entity' => $template->id(),
      'preview_entity' => $node->id(),
    ])->toString();
    $response = $this->request(Request::create($url));
    self::assertSame(Response::HTTP_OK, $response->getStatusCode());

    // 7. Verify auto-saves were created for the template and its override.
    $auto_save_manager = $this->container->get(AutoSaveManager::class);
    $all_auto_saves = $auto_save_manager->getAllAutoSaveList(with_entities: FALSE, with_conflicts: FALSE);
    $template_key = AutoSaveManager::getAutoSaveKey($template);
    self::assertArrayHasKey($template_key, $all_auto_saves, 'ContentTemplate must have an auto-save after the layout GET removed a prop.');

    $staged_es = $template->getTranslation('es');
    self::assertFalse($staged_es->isEmpty(), 'The ES staged override must not be empty after updateComponentInstances().');

    // 8. Publish the workspace via the auto-save API.
    $response = $this->makePublishAllRequest();
    self::assertSame(Response::HTTP_OK, $response->getStatusCode(), (string) $response->getContent());

    // After publishing, the live ES override must not contain the removed prop.
    $live_override = $language_manager->getLanguageConfigOverride('es', $template->getConfigDependencyName());
    $inputs = $live_override->get('component_tree.' . self::REGION_COMPONENT_UUID . '.inputs');
    self::assertIsArray($inputs);
    self::assertSame('Hola', $inputs['text_one'], 'The translated value for text_one must be preserved.');
    self::assertArrayNotHasKey('text_two', $inputs, 'The removed prop text_two must not appear in the published ES override.');
  }

}
