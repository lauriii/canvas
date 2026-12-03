<?php

declare(strict_types=1);

namespace Drupal\canvas\DesignToken;

use Drupal\Core\StringTranslation\TranslatableMarkup;

/**
 * Checks, normalizes, compares and summarizes design token values.
 *
 * Pure functions of a value and its DTCG type: no services, no state.
 *
 * @internal
 */
final class TokenValue {

  /**
   * CSS identifiers separated by single spaces. Generic families match too.
   */
  private const string FONT_FAMILY = '/^-?[A-Za-z_][A-Za-z0-9_-]*( -?[A-Za-z_][A-Za-z0-9_-]*)*$/';

  /**
   * Validates a value for a type, and returns it normalized (stored form).
   *
   * Canvas checks what core does not: font family names (which core emits
   * unquoted), finite numbers, dimension units, weight range, and complete
   * typography values. Numbers are rounded to 4 decimal places.
   *
   * @return array{0: mixed, 1: array<string, string>}
   *   The normalized value, and error messages keyed by sub-path ('' for the
   *   value itself).
   */
  public static function validate(string $type, mixed $value): array {
    $errors = [];
    $normalized = self::check($type, $value, '', $errors);
    return [$normalized, $errors];
  }

  /**
   * @param array<string, string> $errors
   */
  private static function check(string $type, mixed $value, string $at, array &$errors): mixed {
    $number = static function (mixed $n, string $at) use (&$errors): ?float {
      if ((!\is_int($n) && !\is_float($n)) || !\is_finite((float) $n)) {
        $errors[$at] = (string) new TranslatableMarkup('Enter a finite number.');
        return NULL;
      }
      return \round((float) $n, 4);
    };
    $sub = static fn (string $key): string => $at === '' ? $key : "$at.$key";

    switch ($type) {
      case 'color':
        $color = ColorValue::parse($value);
        if ($color === NULL) {
          $errors[$at] = (string) new TranslatableMarkup('Enter a valid color.');
        }
        return $color;

      case 'fontFamily':
        if (\is_string($value)) {
          $value = [$value];
        }
        if (!\is_array($value) || $value === [] || !\array_is_list($value)) {
          $errors[$at] = (string) new TranslatableMarkup('Add at least one font family.');
          return $value;
        }
        foreach ($value as $i => $family) {
          if (!\is_string($family) || !\preg_match(self::FONT_FAMILY, $family)) {
            $errors[$sub((string) $i)] = (string) new TranslatableMarkup('Use letters, digits, spaces and hyphens, and start each word with a letter.');
          }
        }
        return $value;

      case 'fontWeight':
        if (\is_float($value) && \floor($value) === $value) {
          $value = (int) $value;
        }
        if (!\is_int($value) || $value < 1 || $value > 1000) {
          $errors[$at] = (string) new TranslatableMarkup('Enter a whole number from 1 to 1000.');
        }
        return $value;

      case 'number':
        return $number($value, $at);

      case 'dimension':
        if (!\is_array($value)) {
          $errors[$at] = (string) new TranslatableMarkup('Enter a number and a unit.');
          return $value;
        }
        $n = $number($value['value'] ?? NULL, $sub('value'));
        if (!\in_array($value['unit'] ?? NULL, ['px', 'rem'], TRUE)) {
          $errors[$sub('unit')] = (string) new TranslatableMarkup('The unit must be px or rem.');
        }
        return ['value' => $n, 'unit' => $value['unit'] ?? NULL];

      case 'typography':
        $properties = [
          'fontFamily' => 'fontFamily',
          'fontSize' => 'dimension',
          'fontWeight' => 'fontWeight',
          'letterSpacing' => 'dimension',
          'lineHeight' => 'number',
        ];
        if (!\is_array($value)) {
          $errors[$at] = (string) new TranslatableMarkup('Enter the typography properties.');
          return $value;
        }
        // Core's `font` shorthand leaves letter spacing out, so it is optional.
        $value += ['letterSpacing' => ['value' => 0, 'unit' => 'px']];
        $result = [];
        foreach ($properties as $property => $property_type) {
          if (!\array_key_exists($property, $value)) {
            $errors[$sub($property)] = (string) new TranslatableMarkup('This property is required.');
            continue;
          }
          $result[$property] = self::check($property_type, $value[$property], $sub($property), $errors);
        }
        return $result;

      default:
        $errors[$at] = (string) new TranslatableMarkup('This kind of value cannot be edited.');
        return $value;
    }
  }

  /**
   * Whether two values are equal once normalized: `1` equals `1.0`.
   */
  public static function same(string $type, mixed $a, mixed $b): bool {
    if ($a === NULL || $b === NULL) {
      return $a === $b;
    }
    return self::normalize($type, $a) == self::normalize($type, $b);
  }

  /**
   * Normalizes a stored or declared value for the client.
   */
  public static function normalize(string $type, mixed $value): mixed {
    [$normalized, $errors] = self::validate($type, $value);
    // Values other tools wrote may be invalid: pass them through as stored.
    return $errors === [] ? $normalized : $value;
  }

  /**
   * A short value for option labels, as the Brand Kit rows show it.
   */
  public static function summary(string $type, mixed $value): ?string {
    $dimension = static fn (mixed $d): ?string => \is_array($d) && isset($d['value'], $d['unit']) ? ((float) $d['value']) . $d['unit'] : NULL;
    return match (TRUE) {
      $type === 'dimension' => $dimension($value),
      $type === 'fontFamily' && \is_array($value) => \implode(', ', $value),
      $type === 'fontWeight' && \is_scalar($value) => (string) $value,
      $type === 'typography' && \is_array($value) => \sprintf('%s · %s/%s', $value['fontWeight'] ?? '', $dimension($value['fontSize'] ?? NULL) ?? '', $value['lineHeight'] ?? ''),
      default => NULL,
    };
  }

}
