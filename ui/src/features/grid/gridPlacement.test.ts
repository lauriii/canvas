import { describe, expect, it } from 'vitest';

import fixtures from '../../../../tests/fixtures/grid/placement.json';
import { effectivePlacements } from './gridPlacement';

import type { Breakpoint, GridChildren, Placement } from './gridPlacement';

// The PHP implementation passes the same fixtures.
// @see \Drupal\Tests\canvas\Unit\Grid\GridPlacementTest
describe('effectivePlacements', () => {
  it.each(fixtures.cases)('$name', (fixture) => {
    const children = Object.entries(
      fixture.children as unknown as Record<string, Placement | null>,
    ) as GridChildren;
    expect(
      effectivePlacements(fixture.breakpoints as Breakpoint[], children),
    ).toEqual(fixture.expected);
  });
});
