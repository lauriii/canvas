<?php

declare(strict_types=1);

namespace Drupal\canvas\TypedData;

use Drupal\Core\Field\FieldItemInterface;
use Drupal\Core\TypedData\Plugin\DataType\Uri;

/**
 * Defines a `tel:` URI computed from a telephone number.
 *
 * Turns for example `+1 (555) 010-0123` into `tel:+1(555)010-0123`, a URI that
 * browsers can open to start a call, and that JSON Schema's `format: uri`
 * validator accepts.
 *
 * Only the first number in the text is used, so `555-0123 ext. 4` becomes
 * `tel:555-0123`: that validator does not allow RFC 3966's `;ext=`, and
 * appending the extension digits would dial a different number. Of that
 * number, only digits, a leading `+` and the RFC 3966 visual separators `-`,
 * `.`, `(` and `)` are kept. The result is never URL-encoded: `%2B` instead of
 * `+` is not accepted by that validator.
 *
 * @see https://www.rfc-editor.org/rfc/rfc3966#section-3
 * @see \JsonSchema\Tool\Validator\UriValidator::isValid()
 * @see \Drupal\telephone\Plugin\Field\FieldFormatter\TelephoneLinkFormatter::viewElements()
 * @see \Drupal\canvas\Plugin\Field\FieldTypeOverride\TelephoneItemOverride
 */
final class TelephoneUri extends Uri {

  /**
   * {@inheritdoc}
   */
  public function getValue(): ?string {
    $item = $this->getParent();
    \assert($item instanceof FieldItemInterface);
    $telephone_number = (string) $item->get('value')->getValue();
    // A telephone number without digits cannot be represented as a URI.
    // Any horizontal whitespace may separate digits: also tabs and non-breaking
    // spaces, and also between the `+` and the first digit.
    if (!preg_match('/\+?\h*\(?[0-9][0-9\-.()\h]*/u', $telephone_number, $matches)) {
      return NULL;
    }
    $global_number_prefix = str_starts_with($matches[0], '+') ? '+' : '';
    $digits_and_separators = rtrim((string) preg_replace('/[^0-9\-.()]/u', '', $matches[0]), '-.(');
    // Same work-around as core's TelephoneLinkFormatter: parse_url() considers
    // up to 5 digits a port number, so it would not find the `tel` scheme. A
    // dash is a visual separator, which does not change the number.
    // @see https://bugs.php.net/bug.php?id=70588
    if ($global_number_prefix === '' && ctype_digit($digits_and_separators) && strlen($digits_and_separators) <= 5) {
      $digits_and_separators = substr_replace($digits_and_separators, '-', 1, 0);
    }
    return 'tel:' . $global_number_prefix . $digits_and_separators;
  }

  /**
   * {@inheritdoc}
   */
  public function setValue($value, $notify = TRUE): void {
    // We don't support setting a value here.
    // Notify the parent of any changes.
    if ($notify && isset($this->parent)) {
      $this->parent->onChange($this->name);
    }
  }

}
