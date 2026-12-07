<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\Audit;

use Drupal\canvas\Audit\ComponentAudit;
use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\ComponentInterface;
use Drupal\canvas\Entity\ContentTemplate;
use Drupal\canvas\Entity\Page;
use Drupal\canvas\Entity\PageRegion;
use Drupal\canvas\Entity\Pattern;
use Drupal\Core\Config\Entity\ConfigEntityInterface;
use Drupal\Core\Entity\ContentEntityInterface;
use Drupal\Core\Entity\Entity\EntityViewMode;
use Drupal\Core\Entity\EntityFieldManagerInterface;
use Drupal\Core\Extension\ModuleInstallerInterface;
use Drupal\field\Entity\FieldConfig;
use Drupal\field\Entity\FieldStorageConfig;
use Drupal\node\Entity\Node;
use Drupal\node\Entity\NodeType;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;

/**
 * Tests Drupal\canvas\Audit\ComponentAudit.
 *
 * @todo Improve in
 *   https://www.drupal.org/project/canvas/issues/3522953
 */
#[RunTestsInSeparateProcesses]
#[CoversClass(ComponentAudit::class)]
#[Group('canvas')]
class ComponentAuditTest extends ComponentAuditTestBase {

  /**
   * Tests get content revisions using component.
   *
   * @legacy-covers ::getContentRevisionsUsingAuditTarget
   */
  public function testGetContentRevisionsUsingAuditTarget(): void {
    $audit = $this->container->get(ComponentAudit::class);
    $component = Component::load('sdc.canvas_test_sdc.my-cta');
    \assert($component instanceof ComponentInterface);
    self::assertCount(1, $component->getVersions());
    $old_version = $component->getActiveVersion();
    $content = $audit->getContentRevisionsUsingAuditTarget($component);
    self::assertCount(0, $content);

    $page = Page::create([
      'title' => $this->randomMachineName(),
      'components' => $this->tree,
    ]);
    self::assertEntityIsValid($page);
    $page->save();
    $revisionId1 = $page->getRevisionId();
    $page->setNewRevision();
    $page->set('components', [])->save();
    $page->save();

    // Now enable the 'canvas_test_storable_prop_shape_alter' module to change the
    // field type used for populating the href prop.
    // @see \Drupal\canvas_test_storable_prop_shape_alter\Hook\CanvasTestStorablePropShapeAlterHooks::storablePropShapeAlter()
    \Drupal::service(ModuleInstallerInterface::class)
      ->install(['canvas_test_storable_prop_shape_alter']);
    $component = Component::load('sdc.canvas_test_sdc.my-cta');
    \assert($component instanceof ComponentInterface);
    self::assertCount(2, $component->getVersions());
    $new_version = $component->getActiveVersion();

    // 1. All versions.
    $content = $audit->getContentRevisionsUsingAuditTarget($component);
    self::assertEquals([$page->uuid()], \array_map(static fn(ContentEntityInterface $page): string|null => $page->uuid(), $content));
    self::assertEquals([$revisionId1], \array_map(static fn(ContentEntityInterface $page): int|null|string => $page->getRevisionId(), $content));

    // 2. Active (i.e. new) version: no uses yet.
    $content = $audit->getContentRevisionsUsingAuditTarget($component, [$new_version]);
    self::assertEquals([], \array_map(static fn(ContentEntityInterface $page): string|null => $page->uuid(), $content));
    self::assertEquals([], \array_map(static fn(ContentEntityInterface $page): int|null|string => $page->getRevisionId(), $content));

    // 3. Old version.
    $content = $audit->getContentRevisionsUsingAuditTarget($component, [$old_version]);
    self::assertEquals([$page->uuid()], \array_map(static fn(ContentEntityInterface $page): string|null => $page->uuid(), $content));
    self::assertEquals([$revisionId1], \array_map(static fn(ContentEntityInterface $page): int|null|string => $page->getRevisionId(), $content));
  }

  protected static function createTestPattern(array $tree): Pattern {
    $pattern = Pattern::create([
      'id' => 'test_pattern',
      'label' => 'Test Pattern',
      'component_tree' => $tree,
    ]);
    $pattern->save();
    return $pattern;
  }

  protected static function createTestPageRegion(array $tree): PageRegion {
    $page_region = PageRegion::create([
      'theme' => 'stark',
      'region' => 'sidebar_first',
      'component_tree' => $tree,
    ]);
    $page_region->save();
    return $page_region;
  }

  protected function createTestContentTemplate(array $tree): ContentTemplate {
    $entity_type_id = 'node';
    $bundle = 'foo';
    $view_mode = 'reverse';

    EntityViewMode::create([
      'id' => \implode('.', [$entity_type_id, $view_mode]),
      'label' => 'Reverse',
      'targetEntityType' => $entity_type_id,
    ])->save();
    NodeType::create([
      'type' => $bundle,
      'name' => $this->randomString(),
    ])->save();
    $content_template = ContentTemplate::create([
      'id' => \implode('.', [$entity_type_id, $bundle, $view_mode]),
      'content_entity_type_id' => $entity_type_id,
      'content_entity_type_bundle' => $bundle,
      'content_entity_type_view_mode' => $view_mode,
      'component_tree' => $tree,
    ]);
    $content_template->save();
    return $content_template;
  }

  /**
   * Tests get config entity dependencies using component.
   *
   * @legacy-covers ::getConfigEntityDependenciesUsingAuditTarget
   */
  #[DataProvider('configProvider')]
  public function testGetConfigEntityDependenciesUsingAuditTarget(string $config_entity_type_id): void {
    $audit = $this->container->get(ComponentAudit::class);
    $component = Component::load('sdc.canvas_test_sdc.my-cta');
    \assert($component instanceof ComponentInterface);
    self::assertCount(1, $component->getVersions());
    $old_version = $component->getActiveVersion();
    $config = $audit->getConfigEntityDependenciesUsingAuditTarget($component, $config_entity_type_id);
    self::assertCount(0, $config);
    $entity = match ($config_entity_type_id) {
      PageRegion::ENTITY_TYPE_ID => $this->createTestPageRegion($this->tree),
      Pattern::ENTITY_TYPE_ID => $this->createTestPattern($this->tree),
      ContentTemplate::ENTITY_TYPE_ID => $this->createTestContentTemplate($this->tree),
      default => throw new \InvalidArgumentException()
    };

    // Now enable the 'canvas_test_storable_prop_shape_alter' module to change the
    // field type used for populating the href prop.
    // @see \Drupal\canvas_test_storable_prop_shape_alter\Hook\CanvasTestStorablePropShapeAlterHooks::storablePropShapeAlter()
    \Drupal::service(ModuleInstallerInterface::class)
      ->install(['canvas_test_storable_prop_shape_alter']);
    $component = Component::load('sdc.canvas_test_sdc.my-cta');
    \assert($component instanceof ComponentInterface);
    self::assertCount(2, $component->getVersions());
    $new_version = $component->getActiveVersion();

    // 1. All versions.
    $config = $audit->getConfigEntityDependenciesUsingAuditTarget($component, $config_entity_type_id);
    self::assertCount(1, $config);
    self::assertEquals([$entity->id()], \array_values(\array_map(static fn(ConfigEntityInterface $entity): string|int|null => $entity->id(), $config)));

    // 2. Active (i.e. new) version: no uses yet.
    $config = $audit->getConfigEntityDependenciesUsingAuditTarget($component, $config_entity_type_id, [$new_version]);
    self::assertEquals([], \array_values(\array_map(static fn(ConfigEntityInterface $entity): string|int|null => $entity->id(), $config)));

    // 3. Old version.
    $config = $audit->getConfigEntityDependenciesUsingAuditTarget($component, $config_entity_type_id, [$old_version]);
    self::assertEquals([$entity->id()], \array_values(\array_map(static fn(ConfigEntityInterface $entity): string|int|null => $entity->id(), $config)));
  }

  /**
   * Tests looking up which of several Components are used, at once.
   *
   * @legacy-covers ::filterComponentIdsInUse
   */
  public function testFilterComponentIdsInUse(): void {
    $this->enableModules(['field']);
    $this->installEntitySchema('node');
    $this->installEntitySchema('path_alias');
    $audit = $this->container->get(ComponentAudit::class);
    $component_ids = [
      // Used by a content entity's exposed slot field.
      'sdc.canvas_test_sdc.props-slots',
      // Used by an older revision of a Page.
      'sdc.canvas_test_sdc.my-cta',
      // Not used.
      'sdc.canvas_test_sdc.my-section',
      // Used by a Pattern.
      'sdc.canvas_test_sdc.props-no-slots',
      // Used by an auto-save of a Page.
      'sdc.canvas_test_sdc.my-hero',
    ];
    self::assertSame([], $audit->filterComponentIdsInUse($component_ids));
    self::assertSame([], $audit->filterComponentIdsInUse([]));

    // A content entity type whose bundle has a second component tree field:
    // an exposed slot field.
    NodeType::create(['type' => 'article', 'name' => 'Article'])->save();
    $storage = FieldStorageConfig::create([
      'field_name' => 'canvas_slot_extra',
      'entity_type' => 'node',
      'type' => 'component_tree',
    ]);
    $storage->save();
    FieldConfig::create(['field_storage' => $storage, 'bundle' => 'article'])->save();
    $this->container->get(EntityFieldManagerInterface::class)->clearCachedFieldDefinitions();
    Node::create([
      'type' => 'article',
      'title' => 'Uses a component in an exposed slot field',
      'canvas_slot_extra' => [self::treeItem('sdc.canvas_test_sdc.props-slots', ['heading' => 'Hi'])],
    ])->save();

    $page = Page::create([
      'title' => $this->randomMachineName(),
      'components' => $this->tree,
    ]);
    $page->save();
    $page->setNewRevision();
    $page->set('components', [])->save();

    self::createTestPattern([self::treeItem('sdc.canvas_test_sdc.props-no-slots', ['heading' => 'Hi'])]);

    $draft = Page::create(['title' => $this->randomMachineName()]);
    $draft->save();
    $draft->set('components', [self::treeItem('sdc.canvas_test_sdc.my-hero', ['heading' => 'Hi', 'cta1href' => 'https://drupal.org/'])]);
    $this->container->get(AutoSaveManager::class)->saveEntity($draft);

    // The used IDs are returned, in the given order.
    self::assertSame([
      'sdc.canvas_test_sdc.props-slots',
      'sdc.canvas_test_sdc.my-cta',
      'sdc.canvas_test_sdc.props-no-slots',
      'sdc.canvas_test_sdc.my-hero',
    ], $audit->filterComponentIdsInUse($component_ids));
    self::assertSame(['sdc.canvas_test_sdc.my-hero'], $audit->filterComponentIdsInUse(['sdc.canvas_test_sdc.my-section', 'sdc.canvas_test_sdc.my-hero']));
    // Once config entities use all the given IDs, the search stops there.
    self::assertSame(['sdc.canvas_test_sdc.props-no-slots'], $audit->filterComponentIdsInUse(['sdc.canvas_test_sdc.props-no-slots']));
  }

  /**
   * Creates a component tree item at the root.
   */
  private static function treeItem(string $component_id, array $inputs): array {
    $component = Component::load($component_id);
    \assert($component instanceof ComponentInterface);
    return [
      'uuid' => \Drupal::service('uuid')->generate(),
      'component_id' => $component_id,
      'component_version' => $component->getActiveVersion(),
      'inputs' => $inputs,
    ];
  }

  public static function configProvider(): iterable {
    yield PageRegion::ENTITY_TYPE_ID => [PageRegion::ENTITY_TYPE_ID];
    yield Pattern::ENTITY_TYPE_ID => [Pattern::ENTITY_TYPE_ID];
    yield ContentTemplate::ENTITY_TYPE_ID => [ContentTemplate::ENTITY_TYPE_ID];
  }

}
