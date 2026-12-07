<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\Controller;

// cspell:ignore Autre Bonjour Coucou modifié propos Salut Titre titre vous

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\ContentTranslation\ComponentTreeFieldSymmetricalTranslationSynchronizer;
use Drupal\canvas\Controller\ApiContentRevisionControllers;
use Drupal\canvas\Controller\ApiLayoutController;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\Page;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItem;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList;
use Drupal\content_translation\BundleTranslationSettingsInterface;
use Drupal\Core\Entity\EntityFieldManagerInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Routing\RouteBuilderInterface;
use Drupal\language\Entity\ConfigurableLanguage;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\Tests\canvas\Kernel\Traits\PageHistoryTestTrait;
use Drupal\Tests\canvas\Traits\AutoSaveRequestTestTrait;
use Drupal\Tests\canvas\Traits\GenerateComponentConfigTrait;
use Drupal\Tests\content_translation\Traits\ContentTranslationTestTrait;
use Drupal\Tests\user\Traits\UserCreationTrait;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\CoversMethod;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Validator\ConstraintViolation;
use Symfony\Component\Validator\ConstraintViolationList;

/**
 * Tests a page's history in each of its translations.
 *
 * @see \Drupal\Tests\canvas\Kernel\Controller\ApiContentRevisionControllersTest
 */
#[RunTestsInSeparateProcesses]
#[Group('canvas')]
#[Group('canvas_translation')]
#[CoversClass(ApiContentRevisionControllers::class)]
#[CoversMethod(ApiLayoutController::class, 'getRevision')]
final class ApiContentRevisionControllersTranslationTest extends CanvasKernelTestBase {

  use AutoSaveRequestTestTrait;
  use ContentTranslationTestTrait;
  use GenerateComponentConfigTrait;
  use PageHistoryTestTrait;
  use UserCreationTrait;

  private const string UUID_A = '11111111-1111-4111-8111-111111111111';
  private const string UUID_B = '22222222-2222-4222-8222-222222222222';

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'canvas_test_page',
    'content_translation',
    'field',
    'language',
  ];

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    $this->installEntitySchema('user');
    $this->installEntitySchema('path_alias');
    $this->installConfig(['field', 'filter', 'language', 'path_alias']);
    $this->config('system.theme')->set('default', 'stark')->save();
    ConfigurableLanguage::createFromLangcode('fr')->save();
    $this->installEntitySchema(Page::ENTITY_TYPE_ID);
    $this->enableContentTranslation(Page::ENTITY_TYPE_ID, Page::ENTITY_TYPE_ID);
    ComponentTreeFieldSymmetricalTranslationSynchronizer::ensureSymmetricalCanvasPageComponents();
    $this->container->get(EntityFieldManagerInterface::class)->clearCachedFieldDefinitions();
    $this->generateComponentConfig();

    // Requests target the French translation with a URL prefix. The container
    // must be rebuilt so the URL language negotiator picks up the prefixes.
    // @see \Drupal\Tests\canvas\Kernel\ApiAutoSaveControllerTranslationTest::testEditingNonDefaultTranslationDoesNotConvergeDraft()
    $this->config('language.negotiation')->set('url.prefixes', ['en' => '', 'fr' => 'fr'])->save();
    $this->container->get('kernel')->rebuildContainer();
    $this->container->get(RouteBuilderInterface::class)->rebuild();
    $this->setUpCurrentUser([], ['access content', Page::EDIT_PERMISSION, AutoSaveManager::PUBLISH_PERMISSION]);
  }

  /**
   * Each translation lists the revisions that changed it, marking the live one.
   */
  public function testLiveMarkerPerTranslation(): void {
    $page = self::createPage();
    $r1 = (int) $page->getRevisionId();
    $r2 = $this->addFrenchTranslation($page);
    $r3 = self::saveRevision($page, static fn (Page $en) => $en->set('title', 'About us'));
    // Publishing a change to only the French translation makes a default
    // revision that the English history does not list.
    $r4 = self::saveRevision($page->getTranslation('fr'), static fn (Page $fr) => $fr->set('title', 'À propos de nous'));

    $en = $this->getJson('/canvas/api/v0/content/canvas_page/1/revisions');
    self::assertSame([$r3, $r1], \array_column($en['revisions'], 'id'));
    self::assertSame(['About us', 'About'], \array_column($en['revisions'], 'title'));
    self::assertSame([TRUE, FALSE], \array_column($en['revisions'], 'live'), 'The English content of the newest English revision is what the page shows.');
    self::assertSame($r4, $en['liveRevisionId']);

    $fr = $this->getJson('/fr/canvas/api/v0/content/canvas_page/1/revisions');
    self::assertSame([$r4, $r2], \array_column($fr['revisions'], 'id'));
    self::assertSame(['À propos de nous', 'À propos'], \array_column($fr['revisions'], 'title'));
    self::assertSame([TRUE, FALSE], \array_column($fr['revisions'], 'live'));
    self::assertSame($r4, $fr['liveRevisionId']);

    // Previews agree with the history.
    self::assertTrue($this->getJson("/canvas/api/v0/layout/canvas_page/1/revisions/$r3")['live']);
    self::assertTrue($this->getJson("/canvas/api/v0/layout/canvas_page/1/revisions/$r4")['live'], 'The default revision is live.');
    self::assertFalse($this->getJson("/canvas/api/v0/layout/canvas_page/1/revisions/$r1")['live']);
    self::assertSame('À propos', $this->getJson("/fr/canvas/api/v0/layout/canvas_page/1/revisions/$r2")['title']);
    // The first revision has no French translation.
    self::assertSame(Response::HTTP_NOT_FOUND, $this->statusOf("/fr/canvas/api/v0/layout/canvas_page/1/revisions/$r1"));

    // What the page shows in English is not a version to go back to.
    self::assertSame(Response::HTTP_UNPROCESSABLE_ENTITY, $this->statusOf($this->restoreRequest(1, $r3)));
    self::assertSame(Response::HTTP_UNPROCESSABLE_ENTITY, $this->statusOf($this->restoreRequest(1, $r4)));
  }

  /**
   * A page that only exists in another language lists its own revisions.
   */
  public function testPageInAnotherLanguage(): void {
    $page = Page::create(['title' => 'À propos', 'langcode' => 'fr', 'status' => TRUE, 'components' => []]);
    $page->save();
    $first = (int) $page->getRevisionId();
    self::saveRevision($page, static fn (Page $fr) => $fr->set('title', 'À propos de nous'));

    // The negotiated content language is English, which the page lacks.
    $data = $this->getJson('/canvas/api/v0/content/canvas_page/1/revisions');
    self::assertSame(['À propos de nous', 'À propos'], \array_column($data['revisions'], 'title'));
    self::assertSame('À propos', $this->getJson("/canvas/api/v0/layout/canvas_page/1/revisions/$first")['title']);

    self::assertSame(['canvas_page:1:fr'], \array_keys($this->restore(1, $first)['autoSaves']));
    self::assertSame('À propos', $this->autoSaveManager()->getAutoSaveEntity($this->storedPage(), bypass_cache: TRUE)->entity?->label());
  }

  /**
   * Restoring a translation keeps what it shares with the other translations.
   */
  public function testRestoreTranslationKeepsSharedData(): void {
    $page = self::createPage();
    $french = $this->addFrenchTranslation($page);
    // The English translation adds a component and changes an untranslated
    // input, which synchronization copies onto the French translation.
    self::saveRevision($page, static function (Page $en): void {
      $en->set('title', 'About us');
      self::item($en, self::UUID_A)->setInput(['text' => 'Hello', 'element' => 'h3']);
      $tree = $en->get('components');
      \assert($tree instanceof ComponentTreeItemList);
      $tree->appendItem([
        'uuid' => self::UUID_B,
        'component_id' => 'sdc.canvas_test_sdc.heading',
        'component_version' => self::headingVersion(),
        'inputs' => ['text' => 'World', 'element' => 'h2'],
        'label' => 'Second',
      ]);
    });
    self::saveRevision($page->getTranslation('fr'), static function (Page $fr): void {
      $fr->set('title', 'À propos de nous');
      self::item($fr, self::UUID_A)->setInput(['text' => 'Salut', 'element' => 'h3'])->setLabel('Titre modifié');
    });

    $data = $this->restore(1, $french, prefix: '/fr');
    self::assertTrue($data['hasDraft']);
    self::assertSame(['canvas_page:1:fr'], \array_keys($data['autoSaves']));

    $draft = $this->autoSaveManager()->getAutoSaveEntity($this->storedPage()->getTranslation('fr'), bypass_cache: TRUE)->entity;
    \assert($draft instanceof Page);
    self::assertSame('À propos', $draft->label());
    self::assertSame([self::UUID_A, self::UUID_B], \array_column($draft->get('components')->getValue(), 'uuid'), 'The current structure is kept.');
    // The translated input is restored, the shared one is kept.
    self::assertSameInputs(['text' => 'Bonjour', 'element' => 'h3'], self::item($draft, self::UUID_A)->getInputs());
    self::assertSame('Titre', self::item($draft, self::UUID_A)->getLabel());
    self::assertTrue($this->autoSaveManager()->getAutoSaveEntity($this->storedPage(), bypass_cache: TRUE)->isEmpty(), 'The English translation has no draft.');

    // Publishing the restored translation leaves the English one as it is.
    // Only a default translation's draft can be published, which publishes
    // the other translations' drafts with it.
    // @see \Drupal\canvas\Controller\ApiAutoSaveController::post()
    $this->autoSaveManager()->saveEntity($this->storedPage()->set('title', 'About our team'));
    self::assertSame(Response::HTTP_OK, $this->makePublishAllRequest()->getStatusCode());
    $published = $this->storedPage();
    self::assertSame('About our team', $published->label());
    self::assertSame([self::UUID_A, self::UUID_B], \array_column($published->get('components')->getValue(), 'uuid'));
    self::assertSameInputs(['text' => 'Hello', 'element' => 'h3'], self::item($published, self::UUID_A)->getInputs());
    $published_fr = $published->getTranslation('fr');
    \assert($published_fr instanceof Page);
    self::assertSame('À propos', $published_fr->label());
    self::assertSame([self::UUID_A, self::UUID_B], \array_column($published_fr->get('components')->getValue(), 'uuid'));
    self::assertSameInputs(['text' => 'Bonjour', 'element' => 'h3'], self::item($published_fr, self::UUID_A)->getInputs());
  }

  /**
   * Restoring a translation keeps the form violations of another's draft.
   *
   * Component instance form violations are keyed by component UUID, which the
   * translations share.
   */
  public function testRestoreTranslationKeepsOtherDraftViolations(): void {
    $page = self::createPage();
    $french = $this->addFrenchTranslation($page);
    self::saveRevision($page->getTranslation('fr'), static fn (Page $fr) => $fr->set('title', 'À propos de nous'));
    // The English draft has a component whose form failed validation.
    $this->autoSaveManager()->saveEntity($this->storedPage()->set('title', 'About us'));
    $this->autoSaveManager()->saveComponentInstanceFormViolations(self::UUID_A, new ConstraintViolationList([
      new ConstraintViolation('Invalid', NULL, [], NULL, 'inputs.text', NULL),
    ]));

    // The French translation has no draft yet, and then has one.
    $this->restore(1, $french, prefix: '/fr');
    self::assertCount(1, $this->autoSaveManager()->getComponentInstanceFormViolations(self::UUID_A));
    $this->restore(1, $french, prefix: '/fr');
    self::assertCount(1, $this->autoSaveManager()->getComponentInstanceFormViolations(self::UUID_A), "The English draft's violations are kept.");
    self::assertFalse($this->autoSaveManager()->getAutoSaveEntity($this->storedPage(), bypass_cache: TRUE)->isEmpty());

    // Without another draft, the replaced draft's violations go with it.
    $this->autoSaveManager()->delete($this->storedPage(), component_instance_violations: FALSE);
    $this->restore(1, $french, prefix: '/fr');
    self::assertCount(0, $this->autoSaveManager()->getComponentInstanceFormViolations(self::UUID_A));
  }

  /**
   * Restoring a translation copies inputs only between the same versions.
   */
  public function testRestoreTranslationAcrossComponentVersions(): void {
    $page = self::createPage();
    $v1 = self::headingVersion();
    $french = $this->addFrenchTranslation($page);

    // A new version, which instances can be updated to.
    $component = Component::load('sdc.canvas_test_sdc.heading');
    \assert($component instanceof Component);
    $settings = $component->getSettings();
    $settings['prop_field_definitions']['text']['default_value'][0]['value'] = 'A new default';
    $v2 = '2c814a4e4c797ead';
    $component->createVersion($v2)->setSettings($settings)->save();
    self::assertSame($v2, self::headingVersion());
    $updated = self::saveRevision($page->getTranslation('fr'), static function (Page $fr) use ($v2): void {
      $fr->set('title', 'À propos de nous');
      self::item($fr, self::UUID_A)->set('component_version', $v2)->setInput(['text' => 'Salut', 'element' => 'h1']);
    });
    self::assertSame($v2, self::item($this->storedPage(), self::UUID_A)->getComponentVersion(), 'All translations share the version.');

    // The revision's instance is brought up to date before its inputs are
    // copied.
    $this->restore(1, $french, prefix: '/fr');
    $draft = $this->autoSaveManager()->getAutoSaveEntity($this->storedPage()->getTranslation('fr'), bypass_cache: TRUE)->entity;
    \assert($draft instanceof Page);
    self::assertSame('À propos', $draft->label());
    self::assertSame($v2, self::item($draft, self::UUID_A)->getComponentVersion());
    self::assertSameInputs(['text' => 'Bonjour', 'element' => 'h1'], self::item($draft, self::UUID_A)->getInputs());
    $revision = $this->container->get(EntityTypeManagerInterface::class)->getStorage(Page::ENTITY_TYPE_ID)->loadRevision($french);
    \assert($revision instanceof Page);
    self::assertSame($v1, self::item($revision->getTranslation('fr'), self::UUID_A)->getComponentVersion(), 'The revision itself is not updated.');

    // An instance newer than the current one cannot be brought to the current
    // version, so the current inputs are kept.
    $this->autoSaveManager()->delete($this->storedPage()->getTranslation('fr'));
    self::saveRevision($this->storedPage()->getTranslation('fr'), static function (Page $fr) use ($v1): void {
      $fr->set('title', 'À propos de vous');
      self::item($fr, self::UUID_A)->set('component_version', $v1)->setInput(['text' => 'Coucou', 'element' => 'h1'])->setLabel('Autre titre');
    });
    $this->restore(1, $updated, prefix: '/fr');
    $draft = $this->autoSaveManager()->getAutoSaveEntity($this->storedPage()->getTranslation('fr'), bypass_cache: TRUE)->entity;
    \assert($draft instanceof Page);
    self::assertSame('À propos de nous', $draft->label());
    self::assertSame($v1, self::item($draft, self::UUID_A)->getComponentVersion());
    self::assertSameInputs(['text' => 'Coucou', 'element' => 'h1'], self::item($draft, self::UUID_A)->getInputs());
    self::assertSame('Titre', self::item($draft, self::UUID_A)->getLabel(), 'The label does not depend on the version.');
  }

  /**
   * Creates an English page with one component.
   */
  private static function createPage(): Page {
    $page = Page::create([
      'title' => 'About',
      'status' => TRUE,
      'components' => [
        [
          'uuid' => self::UUID_A,
          'component_id' => 'sdc.canvas_test_sdc.heading',
          'component_version' => self::headingVersion(),
          'inputs' => ['text' => 'Hello', 'element' => 'h1'],
          'label' => 'Title',
        ],
      ],
    ]);
    self::assertEntityIsValid($page);
    $page->save();
    return $page;
  }

  /**
   * Adds a French translation to a page, in a new revision.
   *
   * @return int
   *   The new revision's ID.
   */
  private function addFrenchTranslation(Page $page): int {
    $fr = $page->addTranslation('fr', [
      'title' => 'À propos',
      'status' => TRUE,
      'components' => $page->get('components')->getValue(),
    ]);
    \assert($fr instanceof Page);
    self::item($fr, self::UUID_A)->setInput(['text' => 'Bonjour', 'element' => 'h1'])->setLabel('Titre');
    $this->container->get(BundleTranslationSettingsInterface::class)
      ->getTranslationMetadata($fr)
      ->setSource('en');
    $fr->setNewRevision();
    $fr->save();
    return (int) $fr->getRevisionId();
  }

  /**
   * Changes a page translation and saves it as a new default revision.
   *
   * @return int
   *   The new revision's ID.
   */
  private static function saveRevision(Page $translation, callable $change): int {
    $change($translation);
    $translation->setNewRevision();
    // Not validated first: saving synchronizes what the translations share,
    // which validation would find out of sync before that.
    $translation->save();
    return (int) $translation->getRevisionId();
  }

  /**
   * A component of a page translation.
   */
  private static function item(Page $page, string $uuid): ComponentTreeItem {
    $tree = $page->get('components');
    \assert($tree instanceof ComponentTreeItemList);
    $item = $tree->getComponentTreeItemByUuid($uuid);
    \assert($item instanceof ComponentTreeItem);
    return $item;
  }

  /**
   * The active version of the heading component.
   */
  private static function headingVersion(): string {
    $component = Component::load('sdc.canvas_test_sdc.heading');
    \assert($component instanceof Component);
    return $component->getActiveVersion();
  }

}
