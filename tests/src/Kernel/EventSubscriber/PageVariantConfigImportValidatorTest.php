<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\EventSubscriber;

use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\Page;
use Drupal\canvas\Entity\PageVariant;
use Drupal\canvas\Entity\Pattern;
use Drupal\canvas\Plugin\Canvas\ComponentSource\Marker;
use Drupal\Component\Render\MarkupInterface;
use Drupal\Core\Config\ConfigImporterException;
use Drupal\Core\Config\StorageCacheInterface;
use Drupal\Core\Config\StorageInterface;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\Tests\user\Traits\UserCreationTrait;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;

/**
 * Tests that config imports cannot stage page variants or patterns that break.
 *
 * Each blocked import aborts before writing, so one test method stages
 * several imports in turn.
 *
 * @see \Drupal\canvas\EventSubscriber\PageVariantConfigImportValidator
 */
#[Group('canvas')]
#[RunTestsInSeparateProcesses]
final class PageVariantConfigImportValidatorTest extends CanvasKernelTestBase {

  use UserCreationTrait;

  private const string VARIANT = 'canvas.page_variant.main';

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    $this->installEntitySchema('user');
    $this->installEntitySchema('path_alias');
    $this->installEntitySchema(Page::ENTITY_TYPE_ID);
    $this->setUpCurrentUser();

    PageVariant::create([
      'id' => 'main',
      'label' => 'Main',
      'component_tree' => [self::markerInstance()],
    ])->save();
  }

  /**
   * A variant must have exactly one "Page content" marker to be imported.
   */
  public function testPageContentMarkerCount(): void {
    $this->stage(static function (StorageInterface $sync): void {
      $data = $sync->read(self::VARIANT);
      \assert(\is_array($data));
      $data['component_tree'] = [];
      $sync->write(self::VARIANT, $data);
    });
    self::assertImportBlocked('Unable to import <em class="placeholder">canvas.page_variant.main</em>: a page variant must contain exactly one "Page content" placement, but found 0.');

    $this->stage(static function (StorageInterface $sync): void {
      $data = $sync->read(self::VARIANT);
      \assert(\is_array($data));
      $second = self::markerInstance();
      $data['component_tree'][$second['uuid']] = $second;
      $sync->write(self::VARIANT, $data);
    });
    self::assertImportBlocked('but found 2.');

    // A rename keeps the UUID, so core lists it only as a rename.
    $this->stage(static function (StorageInterface $sync): void {
      $data = $sync->read(self::VARIANT);
      \assert(\is_array($data));
      $data['id'] = 'renamed';
      $data['component_tree'] = [];
      $sync->delete(self::VARIANT);
      $sync->write('canvas.page_variant.renamed', $data);
    });
    self::assertImportBlocked('Unable to import <em class="placeholder">canvas.page_variant.renamed</em>: a page variant must contain exactly one "Page content" placement, but found 0.');

    // A new variant with one marker, keyed by UUID as config stores it, is
    // imported.
    $this->stage(static function (StorageInterface $sync): void {
      $sync->write('canvas.page_variant.other', self::copyOfMain($sync, 'other'));
    });
    $this->configImporter()->import();
    self::assertInstanceOf(PageVariant::class, PageVariant::load('other'));
  }

  /**
   * The site default page variant must be imported, and enabled.
   */
  public function testSiteDefault(): void {
    // A default that points at a variant the import does not contain.
    $this->stage(static function (StorageInterface $sync): void {
      self::setDefault($sync, 'absent');
    });
    self::assertImportBlocked('the site default page variant <em class="placeholder">absent</em> is not part of the imported configuration');

    // A default that points at a disabled variant.
    $this->stage(static function (StorageInterface $sync): void {
      self::setDefault($sync, 'main');
      $data = $sync->read(self::VARIANT);
      \assert(\is_array($data));
      $data['status'] = FALSE;
      $sync->write(self::VARIANT, $data);
    });
    self::assertImportBlocked('the site default page variant <em class="placeholder">main</em> is disabled');

    // An import that leaves canvas.settings unchanged, but deletes the active
    // default variant.
    $this->config('canvas.settings')->set(PageVariant::DEFAULT_SETTING, 'main')->save();
    $this->stage(static function (StorageInterface $sync): void {
      $sync->delete(self::VARIANT);
    });
    self::assertImportBlocked('the site default page variant <em class="placeholder">main</em> is not part of the imported configuration');

    // An import that leaves canvas.settings unchanged, but renames the active
    // default variant.
    $this->stage(static function (StorageInterface $sync): void {
      $data = $sync->read(self::VARIANT);
      \assert(\is_array($data));
      $data['id'] = 'renamed';
      $sync->delete(self::VARIANT);
      $sync->write('canvas.page_variant.renamed', $data);
    });
    self::assertImportBlocked('the site default page variant <em class="placeholder">main</em> is not part of the imported configuration');

    // A default and the new variant it points at, in the same import.
    $this->stage(static function (StorageInterface $sync): void {
      $sync->write('canvas.page_variant.fresh', self::copyOfMain($sync, 'fresh'));
      self::setDefault($sync, 'fresh');
    });
    $this->configImporter()->import();
    self::assertInstanceOf(PageVariant::class, PageVariant::load('fresh'));
    self::assertSame('fresh', $this->config('canvas.settings')->get(PageVariant::DEFAULT_SETTING));
  }

  /**
   * A pattern may not link to itself, directly or through other patterns.
   *
   * @legacy-covers \Drupal\canvas\Plugin\Validation\Constraint\PatternLinksAreAcyclicConstraintValidator::findCycle
   */
  public function testPatternLinks(): void {
    Pattern::create(['id' => 'a', 'label' => 'A', 'component_tree' => []])->save();
    Pattern::create([
      'id' => 'b',
      'label' => 'B',
      'component_tree' => [self::linkInstance('a')],
    ])->save();

    // Directly.
    $this->stage(static function (StorageInterface $sync): void {
      self::addLink($sync, 'a', 'a');
    });
    self::assertImportBlocked('Unable to import <em class="placeholder">canvas.pattern.a</em>: the pattern cannot contain itself as a linked pattern: a → a.');

    // Through another pattern.
    $this->stage(static function (StorageInterface $sync): void {
      self::addLink($sync, 'a', 'b');
    });
    self::assertImportBlocked('Unable to import <em class="placeholder">canvas.pattern.a</em>: the pattern cannot contain itself as a linked pattern: a → b → a.');

    // A new pattern that links to others is imported.
    $this->stage(static function (StorageInterface $sync): void {
      $data = $sync->read('canvas.pattern.a');
      \assert(\is_array($data));
      $sync->write('canvas.pattern.c', [
        'uuid' => \Drupal::service('uuid')->generate(),
        'id' => 'c',
        'label' => 'C',
      ] + $data);
      self::addLink($sync, 'c', 'b');
    });
    $this->configImporter()->import();
    self::assertInstanceOf(Pattern::class, Pattern::load('c'));
  }

  /**
   * Builds a linked pattern component instance.
   *
   * @return array<string, mixed>
   *   A component tree item.
   */
  private static function linkInstance(string $pattern_id): array {
    return [
      'uuid' => \Drupal::service('uuid')->generate(),
      'component_id' => 'pattern.' . $pattern_id,
      'component_version' => Component::load('pattern.' . $pattern_id)?->getActiveVersion(),
      'inputs' => [],
    ];
  }

  /**
   * Adds a linked pattern to a pattern in sync storage.
   */
  private static function addLink(StorageInterface $sync, string $pattern_id, string $linked_id): void {
    $name = 'canvas.pattern.' . $pattern_id;
    $data = $sync->read($name);
    \assert(\is_array($data));
    $link = self::linkInstance($linked_id);
    $data['component_tree'][$link['uuid']] = $link;
    $sync->write($name, $data);
  }

  /**
   * Builds a "Page content" marker component instance.
   *
   * @return array<string, mixed>
   *   A component tree item.
   */
  private static function markerInstance(): array {
    return [
      'uuid' => \Drupal::service('uuid')->generate(),
      'component_id' => Marker::PAGE_CONTENT_COMPONENT_ID,
      'component_version' => '3b12c0b99a6caecc',
      'inputs' => [],
    ];
  }

  /**
   * Copies the active config to sync storage, then alters sync storage.
   *
   * @param callable(\Drupal\Core\Config\StorageInterface): void $alter
   *   Alters the sync storage.
   */
  private function stage(callable $alter): void {
    $sync = $this->container->get('config.storage.sync');
    $this->copyConfig($this->container->get(StorageCacheInterface::class), $sync);
    $alter($sync);
  }

  /**
   * Returns the `main` variant's sync data as a new variant.
   *
   * @return array<string, mixed>
   *   The config data.
   */
  private static function copyOfMain(StorageInterface $sync, string $id): array {
    $data = $sync->read(self::VARIANT);
    \assert(\is_array($data));
    return [
      'uuid' => \Drupal::service('uuid')->generate(),
      'id' => $id,
      'label' => \ucfirst($id),
    ] + $data;
  }

  /**
   * Sets the site default page variant in sync storage.
   */
  private static function setDefault(StorageInterface $sync, string $id): void {
    $settings = $sync->read('canvas.settings');
    \assert(\is_array($settings));
    $settings[PageVariant::DEFAULT_SETTING] = $id;
    $sync->write('canvas.settings', $settings);
  }

  /**
   * Asserts the staged import is blocked with the given message fragment.
   */
  private function assertImportBlocked(string $fragment): void {
    $importer = $this->configImporter();
    try {
      $importer->import();
      self::fail('The config import should have been blocked.');
    }
    catch (ConfigImporterException) {
      $errors = $importer->getErrors();
      self::assertStringContainsString($fragment, \implode("\n", \array_map(strval(...), $errors)));
      // The config sync form escapes a string error, so it must stay markup.
      self::assertContainsOnlyInstancesOf(MarkupInterface::class, \array_filter($errors, static fn ($error): bool => \str_contains((string) $error, $fragment)));
    }
  }

}
