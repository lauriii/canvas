<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\Controller;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\Controller\ApiUiDisabledComponentsController;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\ComponentInterface;
use Drupal\canvas\Entity\Page;
use Drupal\canvas\Entity\Pattern;
use Drupal\canvas\Plugin\Canvas\ComponentSource\Marker;
use Drupal\canvas_test_block\Plugin\Block\CanvasTestBlockInputValidatableCrash;
use Drupal\Core\Cache\CacheableResponseInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\Tests\canvas\Kernel\Traits\RequestTrait;
use Drupal\Tests\canvas\Traits\GenerateComponentConfigTrait;
use Drupal\Tests\canvas\Traits\OpenApiSpecTrait;
use Drupal\Tests\user\Traits\UserCreationTrait;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use Symfony\Component\HttpFoundation\Request;

/**
 * Tests the internal list of Components that may be seen, but not added.
 */
#[RunTestsInSeparateProcesses]
#[CoversClass(ApiUiDisabledComponentsController::class)]
#[Group('canvas')]
final class ApiUiDisabledComponentsControllerTest extends CanvasKernelTestBase {

  use GenerateComponentConfigTrait;
  use OpenApiSpecTrait;
  use RequestTrait;
  use UserCreationTrait;

  private const string URL = '/canvas/api/v0/ui/components/disabled';

  /**
   * Enabled, but a module forbids `use`: restricted for the current user.
   */
  private const string RESTRICTED = 'sdc.canvas_test_sdc.heading';

  /**
   * Disabled, used only by an older revision of a Page.
   */
  private const string IN_CONTENT_REVISION = 'sdc.canvas_test_sdc.my-cta';

  /**
   * Disabled, used only by a Pattern.
   */
  private const string IN_CONFIG = 'sdc.canvas_test_sdc.props-slots';

  /**
   * Disabled, used only by an auto-save of a Page.
   */
  private const string IN_AUTO_SAVE = 'sdc.canvas_test_sdc.my-hero';

  /**
   * Disabled and switched to the fallback source, used only by a Pattern.
   *
   * @see \Drupal\canvas\Entity\Component::onDependencyRemoval()
   */
  private const string FALLBACK = 'sdc.canvas_test_sdc.grid-container';

  /**
   * Disabled, used by a Page, and its build would crash.
   */
  private const string BLOCK = 'block.canvas_test_block_input_validatable_crash';

  /**
   * Disabled, not used anywhere.
   */
  private const string UNUSED = 'sdc.canvas_test_sdc.my-section';

  /**
   * Disabled, used by a Pattern, but a module forbids `view`.
   */
  private const string HIDDEN = 'sdc.canvas_test_sdc.props-no-slots';

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'canvas_test_access',
    'canvas_test_block',
    'canvas_test_sdc',
  ];

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    $this->installEntitySchema('user');
    $this->installEntitySchema('path_alias');
    $this->installEntitySchema('file');
    $this->installEntitySchema('media');
    $this->installEntitySchema(Page::ENTITY_TYPE_ID);
    $this->generateComponentConfig();
    $this->setUpCurrentUser(['uid' => 2], [Pattern::ADMIN_PERMISSION, Page::EDIT_PERMISSION]);
  }

  public function testList(): void {
    $all_ids = [self::RESTRICTED, self::IN_CONTENT_REVISION, self::IN_CONFIG, self::IN_AUTO_SAVE, self::FALLBACK, self::BLOCK, self::UNUSED, self::HIDDEN];
    $components = Component::loadMultiple($all_ids);
    self::assertCount(\count($all_ids), $components);

    // Nothing is listed while every Component may be added, except the
    // disabled ones nothing uses.
    $response = $this->request(Request::create(self::URL));
    self::assertSame(200, $response->getStatusCode());
    self::assertSame('{}', $response->getContent());

    // Get the public entries of these Components while they may be added.
    $public_list = self::decodeResponse($this->request(Request::create('/canvas/api/v0/config/component')));
    foreach ($all_ids as $id) {
      self::assertArrayHasKey($id, $public_list);
    }

    // Use the soon-to-be-disabled Components in component trees.
    $page = Page::create([
      'title' => 'Uses disabled components in an older revision',
      'components' => [
        self::treeItem(self::IN_CONTENT_REVISION, ['text' => 'Hi', 'href' => ['uri' => 'https://drupal.org/', 'options' => []]]),
        self::treeItem(self::BLOCK, ['label' => 'Crash dummy', 'label_display' => '0', 'name' => 'Canvas', 'crash' => FALSE]),
        // The empty slot marker is disabled and used, but never listed.
        self::treeItem(Marker::EMPTY_SLOT_COMPONENT_ID, []),
      ],
    ]);
    $page->save();
    $page->setNewRevision();
    $page->set('components', [
      self::treeItem(self::BLOCK, ['label' => 'Crash dummy', 'label_display' => '0', 'name' => 'Canvas', 'crash' => FALSE]),
    ])->save();
    Pattern::create([
      'id' => 'uses_disabled_components',
      'label' => 'Uses disabled components',
      'component_tree' => [
        self::treeItem(self::IN_CONFIG, ['heading' => 'Hi']),
        self::treeItem(self::HIDDEN, ['heading' => 'Hi']),
        self::treeItem(self::FALLBACK, ['direction' => 'horizontal']),
      ],
    ])->save();
    $draft = Page::create(['title' => 'Has a draft that uses a disabled component']);
    $draft->save();
    $draft->set('components', [
      self::treeItem(self::IN_AUTO_SAVE, ['heading' => 'Hi', 'cta1href' => 'https://drupal.org/']),
    ]);
    $this->container->get(AutoSaveManager::class)->saveEntity($draft);

    // Disable them, restrict one for the current user, and hide one.
    foreach ([self::IN_CONTENT_REVISION, self::IN_CONFIG, self::IN_AUTO_SAVE, self::BLOCK, self::UNUSED, self::HIDDEN] as $id) {
      $components[$id]->disable()->save();
    }
    // Switch one to the fallback source, as removing its dependency would.
    // @see \Drupal\canvas\Entity\Component::onDependencyRemoval()
    $fallback = $components[self::FALLBACK];
    $last_active_version = $fallback->getActiveVersion();
    $fallback->createVersion(ComponentInterface::FALLBACK_VERSION)
      ->setSettings(['last_active_version' => $last_active_version])
      ->disable()
      ->save();
    self::assertFalse(Component::load(Marker::EMPTY_SLOT_COMPONENT_ID)?->status());
    $this->container->get('keyvalue')->get('canvas_test_access')->set('component_access', [
      self::RESTRICTED => ['use' => 'forbidden'],
      self::HIDDEN => ['view' => 'forbidden'],
    ]);
    $this->container->get(EntityTypeManagerInterface::class)
      ->getAccessControlHandler(Component::ENTITY_TYPE_ID)
      ->resetCache();

    // Building the block must not even be attempted.
    // @see \Drupal\canvas_test_block\Plugin\Block\CanvasTestBlockInputValidatableCrash::build()
    CanvasTestBlockInputValidatableCrash::$forceCrash = TRUE;
    try {
      $response = $this->request(Request::create(self::URL));
    }
    finally {
      CanvasTestBlockInputValidatableCrash::$forceCrash = FALSE;
    }
    self::assertSame(200, $response->getStatusCode());
    $list = self::decodeResponse($response);

    // Exactly the restricted Component and the disabled ones in use are
    // listed, sorted by ID.
    $expected_ids = [self::BLOCK, self::FALLBACK, self::RESTRICTED, self::IN_CONTENT_REVISION, self::IN_AUTO_SAVE, self::IN_CONFIG];
    self::assertSame($expected_ids, \array_keys($list));

    // Each entry is its public entry, without the preview.
    $preview_keys = ['default_markup', 'css', 'js_header', 'js_footer'];
    foreach ($list as $id => $entry) {
      self::assertSame([], \array_intersect($preview_keys, \array_keys($entry)), $id);
      if ($id !== self::FALLBACK) {
        self::assertSame(\array_diff_key($public_list[$id], \array_flip($preview_keys)), $entry, $id);
      }
      self::assertFalse($entry['broken'], $id);
      $this->assertDataCompliesWithApiSpecification($entry, 'ComponentMetadata');
    }
    // A fallback Component keeps the slots of its last active version, so its
    // instances keep their slots.
    self::assertSame(ComponentInterface::FALLBACK_VERSION, $list[self::FALLBACK]['version']);
    self::assertSame('Fallback component', $list[self::FALLBACK]['source']);
    self::assertSame(['content'], \array_keys($list[self::FALLBACK]['metadata']['slots']));
    self::assertArrayNotHasKey('propSources', $list[self::FALLBACK]);
    // An entry has the metadata that existing instances need.
    self::assertSame(['the_body', 'the_footer', 'the_colophon'], \array_keys($list[self::IN_CONFIG]['metadata']['slots']));
    self::assertSame(['heading'], \array_keys($list[self::IN_CONFIG]['propSources']));

    // The response varies like the access results it is computed from, and
    // deliberately not by usage.
    self::assertInstanceOf(CacheableResponseInterface::class, $response);
    $cacheability = $response->getCacheableMetadata();
    self::assertContains('user.roles', $cacheability->getCacheContexts());
    self::assertContains('user.permissions', $cacheability->getCacheContexts());
    self::assertContains('config:component_list', $cacheability->getCacheTags());
    foreach ($expected_ids as $id) {
      self::assertContains('config:canvas.component.' . $id, $cacheability->getCacheTags());
    }
    self::assertNotContains(AutoSaveManager::CACHE_TAG, $cacheability->getCacheTags());
    self::assertNotContains('canvas_page_list', $cacheability->getCacheTags());
    self::assertNotContains('config:pattern_list', $cacheability->getCacheTags());

    // The public list stays unchanged by any of this, besides no longer
    // listing the Components that may not be added.
    $public_ids = \array_keys(self::decodeResponse($this->request(Request::create('/canvas/api/v0/config/component'))));
    self::assertSame(\array_values(\array_diff(\array_keys($public_list), $all_ids)), $public_ids);
  }

  /**
   * Creates a component tree item at the root.
   */
  private static function treeItem(string $component_id, array $inputs): array {
    $component = Component::load($component_id);
    self::assertInstanceOf(Component::class, $component);
    return [
      'uuid' => \Drupal::service('uuid')->generate(),
      'component_id' => $component_id,
      'component_version' => $component->getActiveVersion(),
      'inputs' => $inputs,
    ];
  }

}
