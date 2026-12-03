<?php

declare(strict_types=1);

namespace Drupal\canvas\Grid;

/**
 * Derives the effective placement of grid children for every breakpoint.
 *
 * A breakpoint is customized for a grid when at least one child stores a
 * placement for it. Otherwise it is automatic: derived at read time from the
 * nearest customized breakpoint, preferring wider ones. Nothing derived is
 * ever stored.
 *
 * The TypeScript implementation in ui/src/features/grid/gridPlacement.ts must
 * produce identical results. Both are tested against
 * tests/fixtures/grid/placement.json.
 *
 * @see docs/adr/0030-grid-placement-is-stored-on-each-child-per-breakpoint.md
 *
 * @phpstan-type Breakpoint array{id: string, label: string, min_width: int, columns: int}
 * @phpstan-type Area array{column: int, row: int, column_span: int, row_span: int, z?: int}
 * @phpstan-type StoredPlacement array<string, Area>
 */
final class GridPlacement {

  public const string CONFIG_NAME = 'canvas.breakpoints';

  /**
   * The keys of a placement area, in their canonical order.
   */
  public const array AREA_KEYS = ['column', 'row', 'column_span', 'row_span', 'z'];

  /**
   * The breakpoint registry, ordered from widest to narrowest.
   *
   * @return list<Breakpoint>
   */
  public static function breakpoints(): array {
    $breakpoints = \Drupal::config(self::CONFIG_NAME)->get('breakpoints') ?? [];
    \usort($breakpoints, static fn (array $a, array $b): int => $b['min_width'] <=> $a['min_width']);
    return $breakpoints;
  }

  /**
   * Computes the effective area of every child for every breakpoint.
   *
   * @param list<Breakpoint> $breakpoints
   *   The breakpoint registry, ordered from widest to narrowest.
   * @param array<string, StoredPlacement|null> $children
   *   Stored placements keyed by child UUID, in tree order.
   *
   * @return array<string, array<string, Area>>
   *   Effective areas keyed by child UUID, then by breakpoint ID.
   */
  public static function effective(array $breakpoints, array $children): array {
    $result = \array_fill_keys(\array_map('strval', \array_keys($children)), []);
    $layouts = [];
    foreach ($breakpoints as $index => $breakpoint) {
      $layouts[$index] = self::layoutFor($breakpoints, $index, $children, $layouts);
      foreach ($layouts[$index] as $uuid => $area) {
        $result[$uuid][$breakpoint['id']] = $area;
      }
    }
    return $result;
  }

  /**
   * Whether any child stores a placement for the given breakpoint.
   *
   * @param array<string, StoredPlacement|null> $children
   */
  public static function isCustomized(string $breakpoint_id, array $children): bool {
    foreach ($children as $placement) {
      if (isset($placement[$breakpoint_id])) {
        return TRUE;
      }
    }
    return FALSE;
  }

  /**
   * Formats an area as a CSS `grid-area` value.
   *
   * @param Area $area
   */
  public static function toGridArea(array $area): string {
    return \sprintf('%d / %d / span %d / span %d', $area['row'], $area['column'], $area['row_span'], $area['column_span']);
  }

  /**
   * Generates the grid stylesheet for a breakpoint registry. Mobile first.
   *
   * @param list<Breakpoint> $breakpoints
   */
  public static function stylesheet(array $breakpoints): string {
    $ascending = \array_reverse($breakpoints);
    $css = '';
    foreach ($ascending as $breakpoint) {
      $rules = \sprintf(
        '.canvas-grid{grid-template-columns:repeat(%1$d,minmax(0,1fr));--canvas-grid-min-rows:var(--canvas-grid-rows-%2$s,var(--canvas-grid-rows,1))}.canvas-grid>.canvas-grid__item{grid-area:var(--canvas-grid-area-%2$s);z-index:var(--canvas-grid-z-%2$s,auto)}',
        $breakpoint['columns'],
        $breakpoint['id'],
      );
      $css .= $breakpoint['min_width'] > 0
        ? \sprintf('@media (min-width:%dpx){%s}', $breakpoint['min_width'], $rules)
        : $rules;
    }
    // Rows grow to fit their content, so translated or long text never clips.
    // The grid has at least its configured number of rows, and grows to fit
    // what is placed below them. An automatic layout only needs the rows its
    // stack fills.
    // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\Layout::setSlots()
    return '.canvas-grid{display:grid;grid-template-rows:repeat(var(--canvas-grid-min-rows,1),minmax(var(--canvas-grid-row-height,48px),auto));grid-auto-rows:minmax(var(--canvas-grid-row-height,48px),auto);gap:var(--canvas-grid-gap,16px)}'
      . '.canvas-grid>.canvas-grid__item{min-width:0;position:relative}'
      . $css;
  }

  /**
   * @param list<Breakpoint> $breakpoints
   * @param array<string, StoredPlacement|null> $children
   * @param array<int, array<string, Area>> $layouts
   *   The layouts already computed for wider breakpoints.
   *
   * @return array<string, Area>
   */
  private static function layoutFor(array $breakpoints, int $index, array $children, array $layouts): array {
    $breakpoint = $breakpoints[$index];
    $columns = \max(1, $breakpoint['columns']);

    if (self::isCustomized($breakpoint['id'], $children)) {
      $lowest = 0;
      foreach ($children as $placement) {
        if (isset($placement[$breakpoint['id']])) {
          $area = $placement[$breakpoint['id']];
          $lowest = \max($lowest, \max(1, $area['row']) + \max(1, $area['row_span']) - 1);
        }
      }
      // Children without a placement for this breakpoint are appended below
      // the lowest row, in tree order, at full width.
      $layout = [];
      $row = $lowest + 1;
      foreach ($children as $uuid => $placement) {
        if (isset($placement[$breakpoint['id']])) {
          $layout[(string) $uuid] = self::clamp($placement[$breakpoint['id']], $columns);
          continue;
        }
        $row_span = self::nearestRowSpan($breakpoints, $index, $placement);
        $layout[(string) $uuid] = ['column' => 1, 'row' => $row, 'column_span' => $columns, 'row_span' => $row_span];
        $row += $row_span;
      }
      return $layout;
    }

    $source = self::sourceIndex($breakpoints, $index, $children);
    if ($source === NULL) {
      // Nothing is customized: stack in tree order.
      $layout = [];
      $row = 1;
      foreach (\array_keys($children) as $uuid) {
        $layout[(string) $uuid] = ['column' => 1, 'row' => $row, 'column_span' => $columns, 'row_span' => 1];
        $row++;
      }
      return $layout;
    }

    // A narrower source is not computed yet when deriving a wider breakpoint.
    $source_layout = $layouts[$source] ?? self::layoutFor($breakpoints, $source, $children, $layouts);
    if ($breakpoints[$source]['columns'] === $breakpoint['columns']) {
      return $source_layout;
    }

    // A backdrop covers the whole source grid, such as a full-bleed image with
    // text over it. It keeps covering everything stacked over it, instead of
    // being stacked above it.
    $backdrops = self::backdrops($source_layout, $breakpoints[$source]['columns']);

    // Stack in the source's reading order: by row, then column, then tree
    // order. PHP's sort is stable, so equal areas keep tree order.
    $order = \array_values(\array_diff(\array_keys($source_layout), $backdrops));
    \usort($order, static fn (string $a, string $b): int => [
      $source_layout[$a]['row'],
      $source_layout[$a]['column'],
    ] <=> [
      $source_layout[$b]['row'],
      $source_layout[$b]['column'],
    ]);
    // What sits over a backdrop keeps a margin of one cell on every side, as
    // it has inside the backdrop on the source.
    $inset = $backdrops && $columns >= 4 ? 1 : 0;
    $rows = [];
    $row = 1 + $inset;
    foreach ($order as $uuid) {
      $rows[$uuid] = $row;
      $row += $source_layout[$uuid]['row_span'];
    }
    // Keep tree order in the result.
    $layout = [];
    foreach ($source_layout as $uuid => $area) {
      $layout[$uuid] = \in_array($uuid, $backdrops, TRUE)
        ? ['column' => 1, 'row' => 1, 'column_span' => $columns, 'row_span' => $row - 1 + $inset]
        : [
          'column' => 1 + $inset,
          'row' => $rows[$uuid],
          'column_span' => $columns - 2 * $inset,
          'row_span' => $area['row_span'],
        ];
    }
    return $layout;
  }

  /**
   * The children that cover every column and row of a layout.
   *
   * There are none when nothing else is placed, so a lone child still stacks.
   *
   * @param array<string, Area> $layout
   *
   * @return list<string>
   */
  private static function backdrops(array $layout, int $columns): array {
    $bottom = 0;
    foreach ($layout as $area) {
      $bottom = \max($bottom, $area['row'] + $area['row_span'] - 1);
    }
    $backdrops = \array_keys(\array_filter($layout, static fn (array $area): bool => $area['column'] === 1 && $area['column_span'] >= $columns && $area['row'] === 1 && $area['row'] + $area['row_span'] - 1 >= $bottom));
    return \count($backdrops) < \count($layout) ? \array_map('strval', $backdrops) : [];
  }

  /**
   * The nearest customized breakpoint, preferring wider ones.
   *
   * @param list<Breakpoint> $breakpoints
   * @param array<string, StoredPlacement|null> $children
   */
  private static function sourceIndex(array $breakpoints, int $index, array $children): ?int {
    for ($i = $index - 1; $i >= 0; $i--) {
      if (self::isCustomized($breakpoints[$i]['id'], $children)) {
        return $i;
      }
    }
    for ($i = $index + 1; $i < \count($breakpoints); $i++) {
      if (self::isCustomized($breakpoints[$i]['id'], $children)) {
        return $i;
      }
    }
    return NULL;
  }

  /**
   * The row span a child has on its nearest breakpoint with a placement.
   *
   * @param list<Breakpoint> $breakpoints
   * @param StoredPlacement|null $placement
   */
  private static function nearestRowSpan(array $breakpoints, int $index, ?array $placement): int {
    $candidates = [...\array_reverse(\array_slice($breakpoints, 0, $index)), ...\array_slice($breakpoints, $index + 1)];
    foreach ($candidates as $candidate) {
      if (isset($placement[$candidate['id']])) {
        return \max(1, $placement[$candidate['id']]['row_span']);
      }
    }
    return 1;
  }

  /**
   * Caps an area to the column count, so a registry change never breaks it.
   *
   * @param Area $area
   *
   * @return Area
   */
  private static function clamp(array $area, int $columns): array {
    $column = \min(\max(1, $area['column']), $columns);
    $clamped = [
      'column' => $column,
      'row' => \max(1, $area['row']),
      'column_span' => \min(\max(1, $area['column_span']), $columns - $column + 1),
      'row_span' => \max(1, $area['row_span']),
    ];
    if (!empty($area['z'])) {
      $clamped['z'] = $area['z'];
    }
    return $clamped;
  }

}
