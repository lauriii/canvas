<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel;

use Drupal\canvas\Entity\AssetLibrary;
use Drupal\canvas\GlobalImports;
use Drupal\canvas\Render\ImportMapResponseAttachmentsProcessor;
use Drupal\Core\File\FileUrlGeneratorInterface;
use Drupal\Tests\canvas\Kernel\Traits\ViteAssetManifestTrait;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;

/**
 * Tests that GlobalImports includes manifest entries in the import map.
 */
#[Group("canvas")]
#[RunTestsInSeparateProcesses]
class GlobalImportsManifestTest extends CanvasKernelTestBase {

  use ViteAssetManifestTrait;

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    $this->setViteAssetManifests($this->container);
    $this->installEntitySchema('file');
    $this->installSchema('file', ['file_usage']);
  }

  /**
   * Tests that manifest entries are included in global imports.
   */
  public function testManifestEntriesInImportMap(): void {
    // Set up entries on the entity.
    $entity = AssetLibrary::load(AssetLibrary::GLOBAL_ID);
    self::assertNotNull($entity);

    $motion_uri = AssetLibrary::ARTIFACTS_DIRECTORY . 'vendor/motion-12345678.js';
    $react_uri = AssetLibrary::ARTIFACTS_DIRECTORY . 'vendor/react-12345678.js';
    $image_uri = AssetLibrary::ARTIFACTS_DIRECTORY . 'assets/hero-12345678.svg';
    $entity->setImports([
      [
        'name' => 'motion',
        'uri' => $motion_uri,
      ],
      [
        'name' => 'react',
        'uri' => $react_uri,
      ],
    ]);
    $entity->setAssets([
      [
        'name' => '@/assets/hero.svg',
        'uri' => $image_uri,
      ],
    ]);
    $entity->save();

    $global_imports = $this->container->get(GlobalImports::class);
    $imports = $global_imports->getImportMap()[ImportMapResponseAttachmentsProcessor::GLOBAL_IMPORTS];
    $url_generator = $this->container->get(FileUrlGeneratorInterface::class);
    \assert($url_generator instanceof FileUrlGeneratorInterface);
    self::assertSame($url_generator->generateString($motion_uri), $imports['motion']);
    self::assertSame($url_generator->generateString($react_uri), $imports['react']);
    self::assertSame($url_generator->generateString($image_uri), $imports['@/assets/hero.svg']);
  }

  /**
   * Tests that base imports are still present with manifest.
   */
  public function testBaseImportsPreservedWithManifest(): void {
    $entity = AssetLibrary::load(AssetLibrary::GLOBAL_ID);
    self::assertNotNull($entity);
    $entity->setImports([
      [
        'name' => 'custom-lib',
        'uri' => AssetLibrary::ARTIFACTS_DIRECTORY . 'custom-lib.js',
      ],
    ]);
    $entity->save();

    $global_imports = $this->container->get(GlobalImports::class);
    $imports = $global_imports->getImportMap();

    // Core imports should still be present.
    self::assertArrayHasKey('preact', $imports[ImportMapResponseAttachmentsProcessor::GLOBAL_IMPORTS]);
    self::assertArrayHasKey('react', $imports[ImportMapResponseAttachmentsProcessor::GLOBAL_IMPORTS]);
    self::assertArrayHasKey('clsx', $imports[ImportMapResponseAttachmentsProcessor::GLOBAL_IMPORTS]);

    // Custom import should also be present.
    self::assertArrayHasKey('custom-lib', $imports[ImportMapResponseAttachmentsProcessor::GLOBAL_IMPORTS]);
  }

  /**
   * Tests that no manifest entries are added when all properties are null.
   */
  public function testNoManifestEntriesWhenNull(): void {
    $global_imports = $this->container->get(GlobalImports::class);
    $imports = $global_imports->getImportMap();

    // Only base imports should be present.
    self::assertArrayHasKey('preact', $imports[ImportMapResponseAttachmentsProcessor::GLOBAL_IMPORTS]);
    self::assertArrayNotHasKey('motion', $imports[ImportMapResponseAttachmentsProcessor::GLOBAL_IMPORTS]);
  }

}
