<?php

declare(strict_types=1);

namespace Drupal\canvas\EventSubscriber;

use Drupal\canvas\ContentTranslation\ComponentTreeFieldSymmetricalTranslationSynchronizer;
use Drupal\canvas\Controller\ApiContentTemplateSlotFieldController;
use Drupal\Core\Config\ConfigImporter;
use Drupal\Core\Config\ConfigImporterEvent;
use Drupal\Core\Config\ConfigImportValidateEventSubscriberBase;
use Drupal\Core\Config\TypedConfigManagerInterface;

/**
 * Rejects importing asymmetrical translation config.
 *
 * This covers:
 * 1. the `components` base field of Canvas Pages;
 * 2. `canvas_slot_*` component tree fields.
 *
 * Config imports do not run validation constraints, so without this
 * subscriber an import could silently put the `components` base field of
 * Canvas Pages in the unsupported asymmetrical translation mode (component
 * tree marked translatable). The constraints in
 * config/schema/canvas_symmetrical_translations_only.schema.yml are the
 * single source of truth: this subscriber validates the incoming config and
 * reports only the violations for the `translation_sync` setting.
 *
 * No config schema type can match the `canvas_slot_` field name prefix: core
 * replaces only whole name parts by a wildcard. So for those fields this
 * subscriber compares the setting itself.
 *
 * @see \Drupal\Core\Config\TypedConfigManager::getFallbackName()
 * @see \Drupal\canvas\Hook\ContentTranslationHooks::fieldConfigPresave()
 * @todo Remove the Canvas Page part in https://git.drupalcode.org/project/canvas/-/work_items/3571130, together with that field's config schema constraint. Keep the slot field part: that issue is about Canvas Pages, content templates and page regions.
 */
final class SymmetricalTranslationsConfigImportValidator extends ConfigImportValidateEventSubscriberBase {

  private const string CONFIG_NAME = 'core.base_field_override.canvas_page.canvas_page.components';

  private const string PROPERTY_PATH_PREFIX = 'third_party_settings.content_translation.translation_sync';

  public function __construct(
    private readonly TypedConfigManagerInterface $typedConfigManager,
  ) {}

  /**
   * {@inheritdoc}
   */
  public function onConfigImporterValidate(ConfigImporterEvent $event): void {
    $config_importer = $event->getConfigImporter();
    $this->validateSlotFields($config_importer);
    $storage_comparer = $config_importer->getStorageComparer();
    $change_list = $storage_comparer->getChangelist();
    if (!\in_array(self::CONFIG_NAME, [...$change_list['create'], ...$change_list['update']], TRUE)) {
      return;
    }
    $data = $storage_comparer->getSourceStorage()->read(self::CONFIG_NAME);
    if (!\is_array($data)) {
      return;
    }
    $violations = $this->typedConfigManager
      ->createFromNameAndData(self::CONFIG_NAME, $data)
      ->validate();
    foreach ($violations as $violation) {
      if (\str_starts_with((string) $violation->getPropertyPath(), self::PROPERTY_PATH_PREFIX)) {
        // Pass markup, as core does: the config sync form escapes a string.
        // @phpstan-ignore-next-line argument.type
        $config_importer->logError($this->t('Unable to import @config_name (@property_path: @message): Canvas Pages support only symmetrical translations — component input values are translatable, the component tree is shared across languages.', [
          '@config_name' => self::CONFIG_NAME,
          '@property_path' => $violation->getPropertyPath(),
          '@message' => (string) $violation->getMessage(),
        ]));
      }
    }
  }

  /**
   * Rejects every slot field without the symmetrical setting.
   *
   * Validates all slot fields in the config to import, not only the changed
   * ones: an import that installs content_translation must also reject a slot
   * field that it does not change and that has no setting.
   */
  private function validateSlotFields(ConfigImporter $config_importer): void {
    $source_storage = $config_importer->getStorageComparer()->getSourceStorage();
    $extensions = $source_storage->read('core.extension');
    if (!\is_array($extensions) || !isset($extensions['module']['content_translation'])) {
      return;
    }
    foreach ($source_storage->readMultiple($source_storage->listAll('field.field.')) as $name => $data) {
      if (!ApiContentTemplateSlotFieldController::isSlotField($data['field_type'] ?? '', $data['field_name'] ?? '')) {
        continue;
      }
      // Compared including the key order, as saving a slot field does.
      $translation_sync = $data['third_party_settings']['content_translation']['translation_sync'] ?? NULL;
      if ($translation_sync !== ComponentTreeFieldSymmetricalTranslationSynchronizer::SYMMETRICAL_TRANSLATION_SYNC) {
        $config_importer->logError((string) $this->t("Unable to import @config_name: its third_party_settings.content_translation.translation_sync must be { inputs: inputs, tree: '0' }, in this key order. Exposed slot fields support only symmetrical translations — component input values are translatable, the component tree is shared across languages.", [
          '@config_name' => $name,
        ]));
      }
    }
  }

}
