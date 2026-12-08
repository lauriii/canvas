<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Unit\Style;

use Drupal\canvas\Style\StyleDeclaration;
use Drupal\Tests\UnitTestCase;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;

/**
 * Tests how components declare styles per element, and moving values.
 */
#[CoversClass(StyleDeclaration::class)]
#[Group('canvas')]
final class StyleDeclarationTest extends UnitTestCase {

  public function testAuthoredShapes(): void {
    // A list, a map with limits, and both mixed: one stored shape.
    $stored = StyleDeclaration::fromAuthored([
      'styles' => ['palette', ['fill' => ['folders' => ['Brand']]]],
      'style_parts' => [
        'heading' => [
          'label' => 'Heading',
          'styles' => ['text_size' => ['options' => ['l', 'xl']], 'face' => NULL],
        ],
      ],
    ]);
    self::assertSame([
      'styles' => ['palette', 'fill'],
      'style_limits' => ['fill' => ['folders' => ['Brand']]],
      'style_parts' => [
        'heading' => [
          'label' => 'Heading',
          'styles' => ['text_size', 'face'],
          'limits' => ['text_size' => ['options' => ['l', 'xl']]],
        ],
      ],
    ], $stored);
    // Plain lists store exactly as before, so version hashes don't change.
    self::assertSame(['styles' => ['palette', 'fill']], StyleDeclaration::fromAuthored(['styles' => ['palette', 'fill']]));
    self::assertSame(['styles' => ['*']], StyleDeclaration::fromAuthored(['styles' => '*']));
    self::assertSame([], StyleDeclaration::fromAuthored([]));

    // Reads return the authored shape, which writes take back unchanged.
    self::assertSame([
      'styles' => ['palette' => NULL, 'fill' => ['folders' => ['Brand']]],
      'style_parts' => [
        'heading' => [
          'label' => 'Heading',
          'styles' => ['text_size' => ['options' => ['l', 'xl']], 'face' => NULL],
        ],
      ],
    ], StyleDeclaration::toAuthored($stored));
    self::assertSame($stored, StyleDeclaration::fromAuthored(StyleDeclaration::toAuthored($stored)));
    self::assertSame($stored, StyleDeclaration::fromAuthored(json_decode(json_encode(StyleDeclaration::toAuthored($stored), JSON_THROW_ON_ERROR), TRUE)));
    // A list when no style has a limit, `*`, or nothing.
    self::assertSame(['styles' => ['palette', 'fill']], StyleDeclaration::toAuthored(['styles' => ['palette', 'fill']]));
    self::assertSame(['styles' => '*'], StyleDeclaration::toAuthored(['styles' => ['*']]));
    self::assertSame([], StyleDeclaration::toAuthored([]));
    self::assertSame(['style_parts' => ['body' => ['label' => 'Body', 'styles' => []]]], StyleDeclaration::toAuthored(['style_parts' => ['body' => ['label' => 'Body', 'styles' => []]]]));

    // All-digit style IDs are integer keys once decoded, and stay style IDs.
    $digits = StyleDeclaration::fromAuthored(['styles' => json_decode('{"100": null, "spacing": {"options": ["small"]}}', TRUE)]);
    self::assertSame(['styles' => ['100', 'spacing'], 'style_limits' => ['spacing' => ['options' => ['small']]]], $digits);
    self::assertSame($digits, StyleDeclaration::fromAuthored(json_decode(json_encode(StyleDeclaration::toAuthored($digits), JSON_THROW_ON_ERROR), TRUE)));
    self::assertSame(['styles' => ['100', 'palette']], StyleDeclaration::fromAuthored(['styles' => [100, 'palette']]));
    // A list with gaps stays a list.
    self::assertSame(['styles' => ['palette', 'fill']], StyleDeclaration::fromAuthored(['styles' => [0 => 'palette', 2 => 'fill']]));
    // A map whose style IDs are exactly 0 to n-1 decodes as a list. Its NULL
    // and limit values can't be list items, so it stays a map.
    self::assertSame(['styles' => ['0', '1'], 'style_limits' => ['1' => ['options' => ['a']]]], StyleDeclaration::fromAuthored(['styles' => [NULL, ['options' => ['a']]]]));
    self::assertSame(['styles' => ['0'], 'style_limits' => ['0' => ['advanced' => TRUE]]], StyleDeclaration::fromAuthored(['styles' => [['advanced' => TRUE]]]));
    // A one-entry map of style ID to limit is still a list item.
    self::assertSame(['styles' => ['palette', 'fill'], 'style_limits' => ['fill' => ['folders' => ['Brand']]]], StyleDeclaration::fromAuthored(['styles' => ['palette', ['fill' => ['folders' => ['Brand']]]]]));
  }

  /**
   * @param array $canvas
   *   An SDC's `thirdPartySettings.canvas`.
   * @param list<string> $expected
   *   The messages.
   */
  #[DataProvider('providerValidateAuthored')]
  public function testValidateAuthored(array $canvas, array $expected): void {
    self::assertSame($expected, StyleDeclaration::validateAuthored($canvas));
  }

  /**
   * @return array<string, array{0: array, 1: list<string>}>
   */
  public static function providerValidateAuthored(): array {
    $hint = static fn (string $path): string => "[thirdPartySettings.canvas.$path] `*` accepts every style: write `styles: '*'` on the root, alone. Parts list their styles.";
    return [
      'nothing' => [[], []],
      'every style' => [['styles' => '*'], []],
      'list' => [['styles' => ['palette', 'fill']], []],
      'map' => [['styles' => ['fill' => ['folders' => ['Brand'], 'advanced' => TRUE], 'palette' => NULL]], []],
      '`~` and `{}` are omitted' => [['styles' => NULL, 'style_parts' => []], []],
      'all-digit style IDs' => [['styles' => [100 => NULL]], []],
      'style IDs 0 to n-1 in a map' => [['styles' => [NULL, ['options' => ['a']]]], []],
      'unquoted all-digit option IDs' => [['styles' => ['columns' => ['options' => [2, 3]]]], []],
      'all-digit style IDs in a list' => [['style_parts' => ['heading' => ['label' => 'Heading', 'styles' => [100, 'palette']]]], []],
      '`{}` is no limit' => [['styles' => ['spacing' => []], 'style_parts' => ['heading' => ['label' => 'Heading', 'styles' => ['spacing' => []]]]], []],
      'part' => [['styles' => ['spacing'], 'style_parts' => ['heading' => ['label' => 'Heading', 'styles' => ['spacing' => ['options' => ['s']]]]]], []],
      // Unknown style IDs are portable, not malformed.
      'unknown style ID' => [['styles' => ['no_such_style']], []],
      '`*` with style IDs' => [['styles' => ['*', 'palette']], [$hint('styles')]],
      '`*` in a list' => [['styles' => ['*']], [$hint('styles')]],
      '`*` as a map key' => [['styles' => ['*' => NULL]], [$hint('styles')]],
      '`*` on a part' => [['style_parts' => ['heading' => ['label' => 'Heading', 'styles' => '*']]], [$hint('style_parts.heading.styles')]],
      '`*` as a part map key' => [['style_parts' => ['heading' => ['label' => 'Heading', 'styles' => ['*' => NULL]]]], [$hint('style_parts.heading.styles')]],
      'invalid part ID' => [
        ['style_parts' => ['Heading' => ['label' => 'Heading', 'styles' => ['palette']]]],
        ['[thirdPartySettings.canvas.style_parts] "Heading" is not a valid part ID. Part IDs start with a lowercase letter and contain only lowercase letters, numbers, and underscores.'],
      ],
      'invalid style ID' => [
        ['styles' => ['Palette' => NULL]],
        ['[thirdPartySettings.canvas.styles] "Palette" is not a valid style ID. Style IDs contain only lowercase letters, numbers, and underscores.'],
      ],
      'part without label' => [
        ['style_parts' => ['heading' => ['styles' => ['palette']]]],
        ['[thirdPartySettings.canvas.style_parts.heading.label] The property label is required'],
      ],
      'part without styles' => [
        ['style_parts' => ['heading' => ['label' => 'Heading']]],
        ['[thirdPartySettings.canvas.style_parts.heading.styles] The property styles is required'],
      ],
      'duplicate style ID' => [
        ['styles' => ['palette', 'palette']],
        [
          '[thirdPartySettings.canvas.styles] Array value found, but an object is required',
          '[thirdPartySettings.canvas.styles] There are no duplicates allowed in the array',
          '[thirdPartySettings.canvas.styles] Failed to match exactly one schema',
        ],
      ],
      'unknown limit key' => [
        ['styles' => ['spacing' => ['option' => ['s']]]],
        [
          '[thirdPartySettings.canvas.styles.spacing] The property option is not defined and the definition does not allow additional properties',
          '[thirdPartySettings.canvas.styles.spacing] Object value found, but a null is required',
          '[thirdPartySettings.canvas.styles.spacing] Failed to match exactly one schema',
          '[thirdPartySettings.canvas.styles] Object value found, but an array is required',
          '[thirdPartySettings.canvas.styles] Failed to match exactly one schema',
        ],
      ],
      'limit that is not a map' => [
        ['styles' => ['spacing' => TRUE]],
        [
          '[thirdPartySettings.canvas.styles.spacing] Boolean value found, but an object is required',
          '[thirdPartySettings.canvas.styles.spacing] Boolean value found, but a null is required',
          '[thirdPartySettings.canvas.styles.spacing] Failed to match exactly one schema',
          '[thirdPartySettings.canvas.styles] Object value found, but an array is required',
          '[thirdPartySettings.canvas.styles] Failed to match exactly one schema',
        ],
      ],
      'root that is neither `*` nor a list or map' => [
        ['styles' => 'palette'],
        [
          '[thirdPartySettings.canvas.styles] String value found, but an object is required',
          '[thirdPartySettings.canvas.styles] String value found, but an array is required',
          '[thirdPartySettings.canvas.styles] Failed to match exactly one schema',
          '[thirdPartySettings.canvas.styles] Does not have a value equal to *',
        ],
      ],
      'removed `style_limits` key' => [
        ['styles' => ['spacing'], 'style_limits' => ['spacing' => ['options' => ['s']]]],
        ['[thirdPartySettings.canvas] The property style_limits is not defined and the definition does not allow additional properties'],
      ],
      'code component spelling' => [
        ['styleParts' => ['heading' => ['label' => 'Heading', 'styles' => ['palette']]]],
        ['[thirdPartySettings.canvas] The property styleParts is not defined and the definition does not allow additional properties'],
      ],
    ];
  }

  public function testMigrateSelection(): void {
    $v1 = ['styles' => ['palette', 'display_size']];
    $v2 = [
      'styles' => ['palette'],
      'style_parts' => ['heading' => ['label' => 'Heading', 'styles' => ['display_size']]],
    ];
    // Moved to the part that now accepts it, and back.
    self::assertSame(['palette' => 'plum', 'heading.display_size' => 'l'], StyleDeclaration::migrateSelection(['palette' => 'plum', 'display_size' => 'l'], $v1, $v2));
    self::assertSame(['display_size' => 'l'], StyleDeclaration::migrateSelection(['heading.display_size' => 'l'], $v2, $v1));

    // Two parts accept it: ambiguous, so left for the editor.
    $v3 = $v2;
    $v3['style_parts']['intro'] = ['label' => 'Intro', 'styles' => ['display_size']];
    self::assertSame(['display_size' => 'l'], StyleDeclaration::migrateSelection(['display_size' => 'l'], $v1, $v3));

    // The target already has a value: kept as it is.
    self::assertSame(['display_size' => 'l', 'heading.display_size' => 'xl'], StyleDeclaration::migrateSelection(['display_size' => 'l', 'heading.display_size' => 'xl'], $v1, $v2));

    // `*` listed with style IDs accepts only those, as when rendering: a value
    // that never rendered does not start to.
    // @see \Drupal\canvas\Style\ComponentStyles::acceptedSetting()
    $mixed = ['styles' => ['*', 'display_size']];
    $v4 = ['style_parts' => ['heading' => ['label' => 'Heading', 'styles' => ['palette']]]];
    self::assertSame(['palette' => 'plum'], StyleDeclaration::migrateSelection(['palette' => 'plum'], $mixed, $v4));
    self::assertSame(['heading.palette' => 'plum'], StyleDeclaration::migrateSelection(['palette' => 'plum'], ['styles' => ['*']], $v4));
  }

}
