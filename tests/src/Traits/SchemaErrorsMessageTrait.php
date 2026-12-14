<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Traits;

use Drupal\Component\Utility\Html;

/**
 * Gets an expected SchemaIncompleteException message for the installed core.
 *
 * ConfigSchemaChecker::onConfigSave() builds the message from the errors that
 * SchemaCheckTrait::checkConfigSchema() returns:
 * 1. Before Drupal 12.0.0, it HTML-escapes every error. The markup that a
 *    `%placeholder` in a violation message becomes then reads
 *    `&lt;em class=&quot;placeholder&quot;&gt;…&lt;/em&gt;`, and quotes read
 *    `&quot;` and `&#039;`.
 * 2. Since Drupal 12.0.0, it adds every error unchanged. The same markup reads
 *    `<em class="placeholder">…</em>`, and quotes read `"` and `'`.
 *
 * Tests write the expected message in the format of Drupal 12.0.0, and pass it
 * through ::getExpectedSchemaErrorsMessage().
 *
 * The log of a failed test in CI does not show this markup on Drupal 12: core's
 * `run-tests.sh` prints the PHPUnit output through `strip_tags()`.
 *
 * @todo Remove this trait when Canvas requires Drupal 12, so no longer supports any Drupal 11 version: replace every `self::getExpectedSchemaErrorsMessage($message)` with `$message`.
 *
 * @see https://www.drupal.org/i/2552163
 * @see \Drupal\Core\Config\Development\ConfigSchemaChecker::onConfigSave()
 * @see \Drupal\Core\Config\Schema\SchemaCheckTrait::checkConfigSchema()
 */
trait SchemaErrorsMessageTrait {

  /**
   * Gets an expected schema exception message as the installed core formats it.
   *
   * On Drupal 11 this applies Html::escape(), as ConfigSchemaChecker does there
   * to every error. The rest of the message has no character that
   * Html::escape() changes.
   *
   * @param string $message
   *   The expected message, or a part of it, in the format of Drupal 12.
   *
   * @return string
   *   The same message in the format of the installed core.
   *
   * @see \Drupal\Component\Utility\Html::escape()
   * @see \Drupal\Core\Config\Development\ConfigSchemaChecker::onConfigSave()
   */
  protected static function getExpectedSchemaErrorsMessage(string $message): string {
    return version_compare(\Drupal::VERSION, '12', '<')
      ? Html::escape($message)
      : $message;
  }

}
