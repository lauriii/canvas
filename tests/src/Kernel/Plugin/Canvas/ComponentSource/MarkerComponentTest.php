<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\Plugin\Canvas\ComponentSource;

use Drupal\canvas\Entity\Component;
use Drupal\canvas\PageVariantMigration;
use Drupal\canvas\Plugin\Canvas\ComponentSource\Marker;
use Drupal\Core\Config\StorageCacheInterface;
use Drupal\Core\Language\LanguageManagerInterface;
use Drupal\language\Entity\ConfigurableLanguage;
use Drupal\locale\LocaleConfigManager;
use Drupal\locale\StringStorageInterface;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;

/**
 * Tests the marker ComponentSource.
 *
 * @todo Extend ComponentSourceTestBase in https://git.drupalcode.org/project/canvas/-/work_items/3592514
 */
#[RunTestsInSeparateProcesses]
#[CoversClass(Marker::class)]
#[Group('canvas')]
#[Group('canvas_component_sources')]
final class MarkerComponentTest extends CanvasKernelTestBase {

  /**
   * Tests that markers are created in the default language of the site.
   *
   * @param string $component_id
   *   The ID of the marker's Component.
   * @param string $source_label
   *   The English label of the marker.
   * @param string|null $translated_label
   *   The Spanish label in locale's storage, or NULL if there is none.
   * @param string $function
   *   The function or static method that creates the marker.
   * @param string[] $arguments
   *   The arguments for the function.
   *
   * @see \Drupal\locale\LocaleConfigManager::updateDefaultConfigLangcodes()
   * @see \Drupal\locale\LocaleConfigSubscriber::onConfigSave()
   */
  #[DataProvider('providerMarkerUsesDefaultLanguage')]
  public function testMarkerUsesDefaultLanguage(string $component_id, string $source_label, ?string $translated_label, string $function, array $arguments): void {
    require_once \dirname(__DIR__, 6) . '/canvas.post_update.php';
    $this->enableModules(['language', 'locale']);
    $this->installSchema('locale', ['locales_source', 'locales_target', 'locales_location']);
    $this->installConfig(['language', 'locale']);
    ConfigurableLanguage::createFromLangcode('es')->save();
    $this->config('system.site')->set('default_langcode', 'es')->save();
    self::assertSame('es', $this->container->get(LanguageManagerInterface::class)->getDefaultLanguage()->getId());

    $string_storage = $this->container->get(StringStorageInterface::class);
    $source = $string_storage->findString(['source' => $source_label, 'context' => ''])
      ?? $string_storage->createString(['source' => $source_label, 'context' => ''])->save();
    if ($translated_label) {
      $string_storage->createTranslation([
        'lid' => $source->lid,
        'language' => 'es',
        'translation' => $translated_label,
      ])->save();
    }

    Component::load($component_id)?->delete();
    \assert(\is_callable($function));
    $function(...$arguments);

    $marker = Component::load($component_id);
    self::assertInstanceOf(Component::class, $marker);
    self::assertEntityIsValid($marker);
    self::assertSame('es', $marker->language()->getId());
    self::assertSame($translated_label ?? $source_label, $marker->label());

    // Locale must not see the label as a translation that a person customized.
    $translation = $string_storage->findTranslation(['language' => 'es', 'lid' => $source->lid]);
    self::assertSame($translated_label, $translation?->translation);
    self::assertEmpty($translation?->customized);

    // Locale does this after each module or theme install.
    $config_storage = $this->container->get(StorageCacheInterface::class);
    $before = $config_storage->read("canvas.component.$component_id");
    $this->container->get(LocaleConfigManager::class)->updateDefaultConfigLangcodes();
    self::assertSame($before, $config_storage->read("canvas.component.$component_id"));
  }

  /**
   * Provides each way to create a marker, with and without a translated label.
   */
  public static function providerMarkerUsesDefaultLanguage(): \Generator {
    // cspell:ignore Espacio vacío Contenido página
    foreach (['untranslated' => FALSE, 'translated' => TRUE] as $case => $is_translated) {
      $empty_slot_label = $is_translated ? 'Espacio vacío' : NULL;
      $page_content_label = $is_translated ? 'Contenido de la página' : NULL;
      yield "empty slot, update path, $case" => [Marker::EMPTY_SLOT_COMPONENT_ID, 'Empty slot', $empty_slot_label, 'canvas_post_update_0032_install_empty_slot_marker', []];
      yield "empty slot, recreated, $case" => [Marker::EMPTY_SLOT_COMPONENT_ID, 'Empty slot', $empty_slot_label, Marker::class . '::ensureComponent', [Marker::EMPTY_SLOT_LOCAL_ID]];
      yield "page content, $case" => [Marker::PAGE_CONTENT_COMPONENT_ID, 'Page content', $page_content_label, PageVariantMigration::class . '::ensurePageContentMarker', []];
    }
  }

}
