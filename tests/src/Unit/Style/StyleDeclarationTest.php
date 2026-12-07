<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Unit\Style;

use Drupal\canvas\Style\StyleDeclaration;
use Drupal\Tests\UnitTestCase;
use PHPUnit\Framework\Attributes\CoversClass;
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
