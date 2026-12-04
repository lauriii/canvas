<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Unit\Grid;

use Drupal\canvas\Grid\GridPlacement;
use Drupal\Tests\UnitTestCase;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;

/**
 * The TypeScript implementation passes the same fixtures.
 *
 * @see ui/src/features/grid/gridPlacement.test.ts
 */
#[CoversClass(GridPlacement::class)]
#[Group('canvas')]
final class GridPlacementTest extends UnitTestCase {

  public static function providerFixtures(): \Generator {
    $fixtures = \json_decode((string) \file_get_contents(__DIR__ . '/../../../fixtures/grid/placement.json'), TRUE, flags: JSON_THROW_ON_ERROR);
    foreach ($fixtures['cases'] as $case) {
      yield $case['name'] => [$case['breakpoints'], $case['children'], $case['expected']];
    }
  }

  #[DataProvider('providerFixtures')]
  public function testEffective(array $breakpoints, array $children, array $expected): void {
    self::assertSame($expected, GridPlacement::effective($breakpoints, $children));
  }

  public function testStylesheet(): void {
    $css = GridPlacement::stylesheet([
      ['id' => 'desktop', 'label' => 'Desktop', 'min_width' => 1024, 'columns' => 24],
      ['id' => 'mobile', 'label' => 'Mobile', 'min_width' => 0, 'columns' => 8],
    ]);
    // Mobile first: the narrowest breakpoint has no media query.
    self::assertStringContainsString('.canvas-grid{grid-template-columns:repeat(8,minmax(0,1fr));', $css);
    self::assertStringContainsString('@media (min-width:1024px){.canvas-grid{grid-template-columns:repeat(24,minmax(0,1fr));', $css);
    // A breakpoint can opt out of the configured minimum of rows.
    self::assertStringContainsString('--canvas-grid-min-rows:var(--canvas-grid-rows-mobile,var(--canvas-grid-rows,1))', $css);
    self::assertLessThan(\strpos($css, 'min-width:1024px'), \strpos($css, 'repeat(8,'));
    self::assertStringContainsString('grid-area:var(--canvas-grid-area-desktop);z-index:var(--canvas-grid-z-desktop,auto)', $css);
  }

}
