<?php

declare(strict_types=1);

namespace Drupal\canvas\EventSubscriber;

use Drupal\canvas\Entity\PageVariant;
use Drupal\canvas\Entity\Pattern;
use Drupal\canvas\Plugin\Validation\Constraint\PageVariantHasContentMarkerConstraintValidator;
use Drupal\canvas\Plugin\Validation\Constraint\PatternLinksAreAcyclicConstraintValidator;
use Drupal\Core\Config\ConfigImporter;
use Drupal\Core\Config\ConfigImporterEvent;
use Drupal\Core\Config\ConfigImportValidateEventSubscriberBase;

/**
 * Rejects config imports that would leave page variants or patterns broken.
 *
 * Config imports do not run validation constraints, so without this
 * subscriber an import could:
 * - create, update or rename a page variant without exactly one "Page
 *   content" marker, which drops or duplicates the main content on every
 *   route the variant serves (the PageVariantHasContentMarker constraint);
 * - make the site default page variant point at a variant that the import
 *   does not contain, so pages lose their page variant (the ConfigExists
 *   constraint on `canvas.settings:default_page_variant`);
 * - make the site default page variant point at a disabled variant (the
 *   SiteDefaultPageVariantEnabled constraint);
 * - create, update or rename a pattern that links to itself, directly or
 *   through other patterns, which renders nothing in its place (the
 *   PatternLinksAreAcyclic constraint).
 *
 * Only these checks run, on the incoming config. Typed config validation is
 * not used: it checks other constraints, such as ComponentTreeStructure,
 * against the active configuration, and would reject components that the
 * same import creates.
 *
 * @see \Drupal\canvas\Plugin\Validation\Constraint\PageVariantHasContentMarkerConstraint
 * @see \Drupal\canvas\Plugin\Validation\Constraint\SiteDefaultPageVariantEnabledConstraint
 * @see \Drupal\canvas\Plugin\Validation\Constraint\PatternLinksAreAcyclicConstraint
 */
final class PageVariantConfigImportValidator extends ConfigImportValidateEventSubscriberBase {

  private const string CONFIG_PREFIX = 'canvas.' . PageVariant::ENTITY_TYPE_ID . '.';

  private const string SETTINGS = 'canvas.settings';

  private const string PATTERN_PREFIX = 'canvas.' . Pattern::ENTITY_TYPE_ID . '.';

  /**
   * {@inheritdoc}
   */
  public function onConfigImporterValidate(ConfigImporterEvent $event): void {
    $config_importer = $event->getConfigImporter();
    $storage_comparer = $config_importer->getStorageComparer();
    $source_storage = $storage_comparer->getSourceStorage();
    $written = [
      ...$storage_comparer->getChangelist('create'),
      ...$storage_comparer->getChangelist('update'),
    ];
    // A config entity that keeps its UUID under a new name is listed only as
    // a rename: check the new name's data, and treat the old name as removed.
    $renamed_from = [];
    foreach ($storage_comparer->getChangelist('rename') as $rename) {
      $names = $storage_comparer->extractRenameNames($rename);
      $written[] = $names['new_name'];
      $renamed_from[] = $names['old_name'];
    }

    foreach ($written as $name) {
      if (\str_starts_with($name, self::PATTERN_PREFIX)) {
        $this->validatePatternLinks($config_importer, $name);
        continue;
      }
      if (!\str_starts_with($name, self::CONFIG_PREFIX)) {
        continue;
      }
      $data = $source_storage->read($name);
      if (!\is_array($data)) {
        continue;
      }
      $tree = $data['component_tree'] ?? [];
      $count = PageVariantHasContentMarkerConstraintValidator::countPageContentMarkers(\is_array($tree) ? $tree : []);
      if ($count !== 1) {
        // Pass markup, as core does: the config sync form escapes a string.
        // @phpstan-ignore-next-line argument.type
        $config_importer->logError($this->t('Unable to import %name: a page variant must contain exactly one "Page content" placement, but found @count. Fix the page variant in the Canvas editor, then export the configuration again.', [
          '%name' => $name,
          '@count' => $count,
        ]));
      }
    }

    // When the import leaves canvas.settings unchanged, the source value is
    // the active value. Check it only when the import changes the setting or
    // the variant it points at, so an unrelated import is never blocked.
    $settings = $source_storage->read(self::SETTINGS);
    $default = \is_array($settings) ? ($settings[PageVariant::DEFAULT_SETTING] ?? NULL) : NULL;
    if (!\is_string($default) || $default === '') {
      return;
    }
    $variant_name = self::CONFIG_PREFIX . $default;
    $touched = [...$written, ...$renamed_from, ...$storage_comparer->getChangelist('delete')];
    if (!\in_array(self::SETTINGS, $touched, TRUE) && !\in_array($variant_name, $touched, TRUE)) {
      return;
    }
    $variant = $source_storage->read($variant_name);
    if (!\is_array($variant)) {
      // Pass markup, as core does: the config sync form escapes a string.
      // @phpstan-ignore-next-line argument.type
      $config_importer->logError($this->t('Unable to import: the site default page variant %id is not part of the imported configuration, so pages would lose their page variant. Export %name with the configuration, or set another default page variant in the Canvas editor.', [
        '%id' => $default,
        '%name' => $variant_name,
      ]));
    }
    elseif (($variant['status'] ?? TRUE) === FALSE) {
      // Pass markup, as core does: the config sync form escapes a string.
      // @phpstan-ignore-next-line argument.type
      $config_importer->logError($this->t('Unable to import: the site default page variant %id is disabled in the imported configuration. Enable it, or set another default page variant in the Canvas editor, then export the configuration again.', [
        '%id' => $default,
      ]));
    }
  }

  /**
   * Logs an error if an imported pattern links to itself.
   *
   * The other patterns are read from the imported configuration too, so a
   * cycle that the import creates across several patterns is found.
   */
  private function validatePatternLinks(ConfigImporter $config_importer, string $name): void {
    $source_storage = $config_importer->getStorageComparer()->getSourceStorage();
    $data = $source_storage->read($name);
    if (!\is_array($data) || !\is_array($data['component_tree'] ?? NULL) || !\is_string($data['id'] ?? NULL)) {
      return;
    }
    $chain = PatternLinksAreAcyclicConstraintValidator::findCycle($data['id'], $data['component_tree'], static function (string $id) use ($source_storage): ?array {
      $tree = ($source_storage->read(self::PATTERN_PREFIX . $id) ?: [])['component_tree'] ?? NULL;
      return \is_array($tree) ? $tree : NULL;
    });
    if ($chain !== NULL) {
      // Pass markup, as core does: the config sync form escapes a string.
      // @phpstan-ignore-next-line argument.type
      $config_importer->logError($this->t('Unable to import %name: the pattern cannot contain itself as a linked pattern: @chain. Remove the linked pattern in the Canvas editor, then export the configuration again.', [
        '%name' => $name,
        '@chain' => \implode(' → ', $chain),
      ]));
    }
  }

}
