<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Validation\Constraint;

use Drupal\Core\StringTranslation\TranslatableMarkup;
use Drupal\Core\Validation\Attribute\Constraint;
use Symfony\Component\Validator\Constraint as SymfonyConstraint;

/**
 * Validates non-translatable component inputs match the default translation.
 *
 * In symmetrical translation mode, the component tree structure and
 * non-translatable input keys must be identical across all translations.
 * This constraint validates that non-translatable input keys in non-default
 * translations have the same values as the default translation.
 *
 * Synchronization on save keeps them identical, and core only synchronizes for
 * a bundle that has Content Translation enabled. So this constraint also
 * validates that an entity with translations is of such a bundle.
 *
 * @see \Drupal\canvas\ContentTranslation\ComponentTreeFieldSymmetricalTranslationSynchronizer
 * @see \Drupal\content_translation\Plugin\Validation\Constraint\ContentTranslationSynchronizedFieldsConstraint
 */
#[Constraint(
  id: self::PLUGIN_ID,
  label: new TranslatableMarkup('Component tree symmetrical translation', [], ['context' => 'Validation']),
  type: ['entity'],
)]
class ComponentTreeSymmetricalTranslationConstraint extends SymfonyConstraint {

  public const string PLUGIN_ID = 'ComponentTreeSymmetricalTranslation';

  public string $message = "Non-translatable component input key '%key' in component '%uuid' differs from the default translation in the '%langcode' translation.";

  /**
   * The message for a bundle that does not have Content Translation enabled.
   *
   * It is for a site builder: it has the labels of the bundle and the entity
   * type, and links to the page where a site builder enables it.
   *
   * @see \Drupal\content_translation\Hook\ContentTranslationHooks::entityPresave()
   * @see \Drupal\language\Form\ContentLanguageSettingsForm
   */
  public string $contentTranslationNotEnabledMessage = "Content Translation must be enabled for %bundle (%entity_type) to translate this entity: without it, the Canvas component tree of a translation diverges from the default translation's. Enable it at <a href=\":url\">Content language and translation</a>.";

  /**
   * The same message, for an entity type without bundles.
   *
   * @see self::$contentTranslationNotEnabledMessage
   */
  public string $contentTranslationNotEnabledForEntityTypeMessage = "Content Translation must be enabled for %entity_type to translate this entity: without it, the Canvas component tree of a translation diverges from the default translation's. Enable it at <a href=\":url\">Content language and translation</a>.";

}
