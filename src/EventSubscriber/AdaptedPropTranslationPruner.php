<?php

declare(strict_types=1);

namespace Drupal\canvas\EventSubscriber;

use Drupal\canvas\Entity\ComponentTreeConfigEntityBase;
use Drupal\canvas\Hook\ConfigTranslationHooks;
use Drupal\Core\Config\ConfigCrudEvent;
use Drupal\Core\Config\ConfigEvents;
use Drupal\Core\Language\LanguageManagerInterface;
use Drupal\language\ConfigurableLanguageManagerInterface;
use Symfony\Component\EventDispatcher\EventSubscriberInterface;

/**
 * Prunes the translations of literals in transforms that a save changed.
 *
 * Core removes a translation once its key is gone from the default
 * translation. A key of a transform's literal can stay while it comes to hold
 * another literal: a Mapping row number reused for another case, a step of a
 * chain that moved. When a config entity with a component tree is saved,
 * remove from its stored translations what the saved transforms do not have
 * for the same literal, or do not accept.
 *
 * @see \Drupal\canvas\Entity\ComponentTreeConfigEntityBase::filterTranslationOfAdaptedProps()
 * @see \Drupal\language\Config\LanguageConfigFactoryOverride::onConfigSave()
 *
 * @internal
 */
final readonly class AdaptedPropTranslationPruner implements EventSubscriberInterface {

  public function __construct(
    private LanguageManagerInterface $languageManager,
  ) {}

  /**
   * {@inheritdoc}
   */
  public static function getSubscribedEvents(): array {
    // After core removed the translations whose keys are gone.
    // @see \Drupal\Core\Config\ConfigFactoryOverrideBase::getSubscribedEvents()
    return [ConfigEvents::SAVE => ['onConfigSave', 10]];
  }

  /**
   * Prunes the stored translations of a saved config entity's transforms.
   */
  public function onConfigSave(ConfigCrudEvent $event): void {
    if (!$this->languageManager instanceof ConfigurableLanguageManagerInterface) {
      return;
    }
    $config = $event->getConfig();
    $name = $config->getName();
    $prefixes = \array_map(
      static fn (string $entity_type_id): string => "canvas.$entity_type_id.",
      ConfigTranslationHooks::TRANSLATABLE_ENTITY_TYPE_IDS,
    );
    if (\array_filter($prefixes, static fn (string $prefix): bool => \str_starts_with($name, $prefix)) === []) {
      return;
    }
    // A translation is made for the default translation as it was stored.
    $translated_for = $config->getOriginal('component_tree', FALSE);
    $saved = $config->getRawData()['component_tree'] ?? NULL;
    if (!\is_array($translated_for) || !\is_array($saved)) {
      return;
    }
    $translated_for = ComponentTreeConfigEntityBase::asDeterministicallyAndTranslatableKeyedComponentTreeSequence(\array_values($translated_for));
    $saved = ComponentTreeConfigEntityBase::asDeterministicallyAndTranslatableKeyedComponentTreeSequence(\array_values($saved));
    foreach (\array_keys($this->languageManager->getLanguages()) as $langcode) {
      $override = $this->languageManager->getLanguageConfigOverride($langcode, $name);
      if ($override->isNew()) {
        continue;
      }
      $data = $override->get();
      $filtered = ComponentTreeConfigEntityBase::filterTranslationOfAdaptedProps($saved, $data, $translated_for);
      if ($filtered === $data) {
        continue;
      }
      if ($filtered === []) {
        $override->delete();
      }
      else {
        $override->setData($filtered)->save();
      }
    }
  }

}
