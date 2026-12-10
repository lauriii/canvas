<?php

declare(strict_types=1);

namespace Drupal\canvas\Editor;

/**
 * Stable codes for requests the editor's API routes refuse.
 *
 * The editor switches on the code, never on the English detail, so the detail
 * can be reworded freely.
 *
 * @see \Drupal\canvas\Exception\RefusalException
 * @see \Drupal\canvas\EventSubscriber\ApiExceptionSubscriber::onException()
 * @see openapi.yml#/components/schemas/Refusal
 *
 * @internal
 */
enum RefusalCode: string {

  // The entity has no Canvas field, for example because its content template
  // no longer exposes any slots.
  case NoEditableTree = 'no_editable_tree';
  // A non-default translation tried to change a shared tree's structure.
  case TranslationStructureLocked = 'translation_structure_locked';
  // The submitted layout carries regions from before page variants.
  case RegionsNoLongerEditable = 'regions_no_longer_editable';

  /**
   * The default English detail for this refusal.
   *
   * @return string
   *   The detail.
   */
  public function message(): string {
    return match ($this) {
      self::NoEditableTree => 'This entity has no editable component tree.',
      self::TranslationStructureLocked => 'The structure of this field can only be changed in the default translation.',
      self::RegionsNoLongerEditable => 'The submitted layout contains regions that are no longer editable; please refresh your browser.',
    };
  }

  /**
   * Finds the refusal whose default detail is the given message.
   *
   * Route access checks can only return a reason string, so this maps such a
   * reason back to its code.
   *
   * @param string $message
   *   An exception message.
   *
   * @return self|null
   *   The matching refusal, or NULL.
   *
   * @see \Drupal\canvas\Access\ComponentTreeEditAccessCheck
   */
  public static function fromMessage(string $message): ?self {
    foreach (self::cases() as $case) {
      if ($case->message() === $message) {
        return $case;
      }
    }
    return NULL;
  }

}
