<?php

declare(strict_types=1);

namespace Drupal\canvas\Style;

use Drupal\canvas\Entity\ComponentInterface;
use JsonSchema\Validator;

/**
 * Which styles a component accepts, per element, with their limits.
 *
 * Authors write one shape for the root and for each part: a list of style
 * IDs, or a map of style ID to a limit (or NULL for none).
 *
 * @code
 * thirdPartySettings:
 *   canvas:
 *     styles:
 *       palette: ~
 *       fill: { folders: [Brand] }
 *     style_parts:
 *       heading:
 *         label: Heading
 *         styles:
 *           text_size: { options: [l, xl] }
 * @endcode
 *
 * Stored settings keep root styles as a list (`styles`) and root limits
 * apart (`style_limits`), so components without limits keep their version
 * hash; each part stores `styles` and `limits`. The code component API reads
 * and writes the authored shape: ::toAuthored() is the inverse of
 * ::fromAuthored().
 *
 * `*` is valid only as the root's whole value: `styles: '*'`.
 *
 * @see ::validateAuthored()
 * @see docs/adr/0033-style-parts.md
 *
 * @phpstan-import-type StyleLimits from \Drupal\canvas\Style\ComponentStyles
 * @phpstan-type StoredPart array{label: string, styles: list<string>, limits?: array<string, StyleLimits>}
 *
 * @internal
 */
final class StyleDeclaration {

  /**
   * Splits an authored style list or map into style IDs and limits.
   *
   * List items are a style ID, or a one-entry map of style ID to limit. In a
   * map, each entry is a style ID and its limit (or NULL). JSON and YAML turn
   * all-digit style IDs into integer keys and values: in a map, an integer key
   * with a limit or NULL is a style ID, so a list with gaps stays a list. A
   * map whose keys are exactly 0 to n-1 decodes as a list, and is read as a
   * map when an item can't be a list item.
   *
   * @return array{0: list<string>, 1: array<string, StyleLimits>}
   */
  public static function split(mixed $authored): array {
    if (!\is_array($authored)) {
      return [[], []];
    }
    $is_list = self::isList($authored);
    $styles = [];
    $limits = [];
    foreach ($authored as $key => $value) {
      if (\is_int($key) && ($is_list || !($value === NULL || \is_array($value)))) {
        if (\is_string($value) || \is_int($value)) {
          $styles[] = (string) $value;
          continue;
        }
        if (!\is_array($value) || \count($value) !== 1) {
          continue;
        }
        [$key, $value] = [\array_key_first($value), \reset($value)];
      }
      $key = (string) $key;
      $styles[] = $key;
      if (\is_array($value) && $value !== []) {
        $limits[$key] = $value;
      }
    }
    ksort($limits);
    return [\array_values(\array_unique($styles)), $limits];
  }

  /**
   * Whether an authored array is a list of style IDs, not a map.
   *
   * A map whose style IDs are exactly 0 to n-1 decodes as a list. Its values
   * are NULL or limits, whose own values are lists or booleans, so they can't
   * be list items: a style ID, or a one-entry map of style ID to NULL or a
   * limit.
   */
  private static function isList(array $authored): bool {
    if (!\array_is_list($authored)) {
      return FALSE;
    }
    foreach ($authored as $item) {
      $entry = \is_array($item) && \count($item) === 1 ? \reset($item) : FALSE;
      if (!\is_string($item) && !\is_int($item) && $entry !== NULL && !(\is_array($entry) && ($entry === [] || !\array_is_list($entry)))) {
        return FALSE;
      }
    }
    return TRUE;
  }

  /**
   * The wrapper schema ::validateAuthored() validates against.
   */
  private static ?object $authoredSchema = NULL;

  /**
   * Checks the shape of an SDC's authored `thirdPartySettings.canvas`.
   *
   * Validates against component-metadata.schema.json, the schema code
   * components and the CLI use, including the part ID and style ID patterns
   * it states as `propertyNames`. `*` is valid only as the root's whole value.
   * Whether the site offers the listed styles, options or folders is not
   * checked: a declaration is portable across sites, and data health lists
   * style IDs that no installed extension provides.
   *
   * @return list<string>
   *   Messages, each starting with the path it is about. Empty when valid.
   *
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\SingleDirectoryComponentDiscovery::checkRequirements()
   */
  public static function validateAuthored(array $canvas): array {
    // Omitted, `~` and `{}` mean none, as in ::fromAuthored().
    $canvas = \array_filter($canvas, static fn (mixed $value): bool => $value !== NULL && $value !== []);
    if ($canvas === []) {
      return [];
    }
    $at = static fn (string $path): string => 'thirdPartySettings.canvas' . ($path === '' ? '' : ".$path");
    $messages = [];
    $hinted = [];
    // @todo Drop the part ID and style ID checks once justinrainbow/json-schema enforces `propertyNames` outside strict mode.
    $element = static function (mixed $styles, string $path) use ($at, &$messages, &$hinted): mixed {
      if ($styles === ComponentStyles::ALL && $path === 'styles') {
        return $styles;
      }
      if ($styles === ComponentStyles::ALL || (\is_array($styles) && (\in_array(ComponentStyles::ALL, $styles, TRUE) || \array_key_exists(ComponentStyles::ALL, $styles)))) {
        $messages[] = \sprintf("[%s] `*` accepts every style: write `styles: '*'` on the root, alone. Parts list their styles.", $at($path));
        $hinted[] = $path;
        return $styles;
      }
      if (!\is_array($styles)) {
        return $styles;
      }
      // YAML reads all-digit IDs as integers, which ::split() and config
      // accept as strings.
      $strings = static fn (mixed $ids): mixed => \is_array($ids) ? \array_map(static fn (mixed $id): mixed => \is_int($id) ? (string) $id : $id, $ids) : $ids;
      if (self::isList($styles)) {
        return $strings($styles);
      }
      foreach ($styles as $style_id => $limit) {
        if (!preg_match(ComponentStyles::STYLE_ID_PATTERN, (string) $style_id)) {
          $messages[] = \sprintf('[%s] "%s" is not a valid style ID. Style IDs contain only lowercase letters, numbers, and underscores.', $at($path), $style_id);
        }
        // `{}` is no limit, as in ::split().
        if ($limit === []) {
          $styles[$style_id] = NULL;
        }
        foreach (\is_array($limit) ? ['options', 'folders', 'colors'] : [] as $key) {
          if (\array_key_exists($key, $limit)) {
            $styles[$style_id][$key] = $strings($limit[$key]);
          }
        }
      }
      // A map with keys 0 to n-1 would encode as a list.
      return (object) $styles;
    };
    if (\array_key_exists('styles', $canvas)) {
      $canvas['styles'] = $element($canvas['styles'], 'styles');
    }
    foreach (\is_array($canvas['style_parts'] ?? NULL) ? $canvas['style_parts'] : [] as $part => $definition) {
      if (!preg_match(ComponentStyles::PART_ID_PATTERN, (string) $part)) {
        $messages[] = \sprintf('[%s] "%s" is not a valid part ID. Part IDs start with a lowercase letter and contain only lowercase letters, numbers, and underscores.', $at('style_parts'), $part);
      }
      if (\is_array($definition) && \array_key_exists('styles', $definition)) {
        $canvas['style_parts'][$part]['styles'] = $element($definition['styles'], "style_parts.$part.styles");
      }
    }

    $validator = new Validator();
    $document = Validator::arrayToObjectRecursive($canvas);
    $validator->validate($document, self::authoredSchema());
    $schema_messages = [];
    foreach ($validator->getErrors() as $error) {
      $property = (string) $error['property'];
      // A root list or map that fails is not meant to be `*`: "Does not have
      // a value equal to *" would suggest writing it.
      if ($property === 'styles' && !\is_string($canvas['styles']) && ($error['constraint']['name'] ?? NULL) === 'const') {
        continue;
      }
      // The `*` hint says what to write instead.
      foreach ($hinted as $path) {
        if ($property === $path || str_starts_with($property, "$path.") || str_starts_with($property, "{$path}[")) {
          continue 2;
        }
      }
      $schema_messages[] = \sprintf('[%s] %s', $at($property), $error['message']);
    }
    return \array_values(\array_unique([...$schema_messages, ...$messages]));
  }

  /**
   * The schema of `thirdPartySettings.canvas`, from the metadata schema.
   *
   * The metadata schema describes a code component's `component.yml`, whose
   * `styleParts` SDCs write as `style_parts`.
   */
  private static function authoredSchema(): object {
    if (self::$authoredSchema === NULL) {
      $metadata = json_decode((string) file_get_contents(\dirname(__DIR__, 2) . '/component-metadata.schema.json'), FALSE, 512, JSON_THROW_ON_ERROR);
      self::$authoredSchema = (object) [
        'type' => 'object',
        'additionalProperties' => FALSE,
        'properties' => (object) [
          'styles' => $metadata->properties->styles,
          'style_parts' => $metadata->properties->styleParts,
        ],
        'definitions' => $metadata->definitions,
      ];
    }
    return self::$authoredSchema;
  }

  /**
   * Turns an SDC's authored `thirdPartySettings.canvas` into stored settings.
   *
   * @return array{styles?: list<string>, style_limits?: array<string, StyleLimits>, style_parts?: array<string, StoredPart>}
   */
  public static function fromAuthored(array $canvas): array {
    $authored = $canvas['styles'] ?? NULL;
    [$styles, $limits] = $authored === ComponentStyles::ALL
      ? [[ComponentStyles::ALL], []]
      : self::split($authored);
    $parts = [];
    foreach (\is_array($canvas['style_parts'] ?? NULL) ? $canvas['style_parts'] : [] as $part => $definition) {
      if (!\is_array($definition)) {
        continue;
      }
      [$part_styles, $part_limits] = self::split($definition['styles'] ?? []);
      $parts[(string) $part] = [
        'label' => (string) ($definition['label'] ?? ''),
        'styles' => $part_styles,
        ...($part_limits !== [] ? ['limits' => $part_limits] : []),
      ];
    }
    return [
      ...($styles !== [] ? ['styles' => $styles] : []),
      ...($limits !== [] ? ['style_limits' => $limits] : []),
      ...($parts !== [] ? ['style_parts' => $parts] : []),
    ];
  }

  /**
   * Stored settings in the authored shape: the inverse of ::fromAuthored().
   *
   * Each element (the root and each part) is `*` when the root accepts every
   * style, a list of style IDs when none of its styles has a limit, or
   * otherwise a map of style ID to its limit (or NULL), in stored order.
   *
   * @return array{styles?: '*'|list<string>|array<string, StyleLimits|null>, style_parts?: array<string, array{label: string, styles: list<string>|array<string, StyleLimits|null>}>}
   */
  public static function toAuthored(array $stored): array {
    $element = static function (mixed $styles, mixed $limits): array {
      $styles = \is_array($styles) ? \array_values($styles) : [];
      $limits = \is_array($limits) ? \array_intersect_key($limits, \array_flip($styles)) : [];
      if ($limits === []) {
        return $styles;
      }
      $authored = [];
      foreach ($styles as $style_id) {
        $authored[$style_id] = $limits[$style_id] ?? NULL;
      }
      return $authored;
    };
    $styles = \is_array($stored['styles'] ?? NULL) ? $stored['styles'] : [];
    $parts = [];
    foreach (\is_array($stored['style_parts'] ?? NULL) ? $stored['style_parts'] : [] as $part => $definition) {
      if (!\is_array($definition)) {
        continue;
      }
      $parts[(string) $part] = [
        'label' => (string) ($definition['label'] ?? ''),
        'styles' => $element($definition['styles'] ?? [], $definition['limits'] ?? []),
      ];
    }
    return [
      ...($styles === [] ? [] : ['styles' => $styles === [ComponentStyles::ALL] ? ComponentStyles::ALL : $element($styles, $stored['style_limits'] ?? [])]),
      ...($parts === [] ? [] : ['style_parts' => $parts]),
    ];
  }

  /**
   * Stored settings without what only changes how the Style tab lists styles.
   *
   * Drops `advanced` from every limit, limits left empty by that, and part
   * labels. What remains decides which values render, so it is a version's
   * identity.
   *
   * @see \Drupal\canvas\ComponentSource\ComponentSourceBase::generateVersionHash()
   */
  public static function withoutDisplaySettings(array $settings): array {
    $strip = static function (mixed $limits): mixed {
      if (!\is_array($limits)) {
        return $limits;
      }
      foreach ($limits as $style_id => $limit) {
        if (\is_array($limit)) {
          unset($limit['advanced']);
          if ($limit === []) {
            unset($limits[$style_id]);
            continue;
          }
          $limits[$style_id] = $limit;
        }
      }
      return $limits;
    };
    if (\array_key_exists('style_limits', $settings)) {
      $settings['style_limits'] = $strip($settings['style_limits']);
      if ($settings['style_limits'] === []) {
        unset($settings['style_limits']);
      }
    }
    if (\is_array($settings['style_parts'] ?? NULL)) {
      foreach ($settings['style_parts'] as $part => $definition) {
        if (!\is_array($definition)) {
          continue;
        }
        unset($definition['label']);
        if (\array_key_exists('limits', $definition)) {
          $definition['limits'] = $strip($definition['limits']);
          if ($definition['limits'] === []) {
            unset($definition['limits']);
          }
        }
        $settings['style_parts'][$part] = $definition;
      }
    }
    return $settings;
  }

  /**
   * A component's limits for one element: the root, or a named part.
   *
   * @return array<string, StyleLimits>
   */
  public static function limits(ComponentInterface $component, ?string $part = NULL): array {
    $settings = $component->getSettings();
    $limits = $part === NULL
      ? ($settings['style_limits'] ?? [])
      : ($settings['style_parts'][$part]['limits'] ?? []);
    return \is_array($limits) ? $limits : [];
  }

  /**
   * The selection keys stored settings accept, before availability.
   *
   * @return array{keys: array<string, string>, all: bool}
   *   Style IDs keyed by selection key, and whether the root accepts every
   *   style ('*').
   */
  private static function declaredKeys(array $settings): array {
    $root = \is_array($settings['styles'] ?? NULL) ? $settings['styles'] : [];
    // As when rendering: `*` listed with other IDs is not every style.
    // @see \Drupal\canvas\Style\ComponentStyles::acceptedSetting()
    $all = $root === [ComponentStyles::ALL];
    $keys = [];
    foreach ($all ? [] : $root as $style_id) {
      $keys[(string) $style_id] = (string) $style_id;
    }
    foreach (\is_array($settings['style_parts'] ?? NULL) ? $settings['style_parts'] : [] as $part => $definition) {
      foreach ((array) ($definition['styles'] ?? []) as $style_id) {
        $keys[$part . ComponentStyles::PART_SEPARATOR . $style_id] = (string) $style_id;
      }
    }
    return ['keys' => $keys, 'all' => $all];
  }

  /**
   * Moves stored values that a new component version moved between elements.
   *
   * A value whose element no longer accepts its style moves to the one new
   * place that accepts the same style, if there is exactly one and it has no
   * value: a hero's `display_size` becomes `heading.display_size` when the
   * new version moves Headline size to its Heading part, and back again.
   * Anything else is left for the editor, as a degraded entry.
   *
   * @param array<string, string> $selection
   *   The stored selection.
   * @param array $from
   *   The stored settings of the instance's version.
   * @param array $to
   *   The stored settings of the version it updates to.
   *
   * @return array<string, string>
   */
  public static function migrateSelection(array $selection, array $from, array $to): array {
    $before = self::declaredKeys($from);
    $after = self::declaredKeys($to);
    $accepted = static fn (array $declared, string $key): bool => isset($declared['keys'][$key])
      || ($declared['all'] && !str_contains($key, ComponentStyles::PART_SEPARATOR));
    foreach ($selection as $key => $value) {
      $key = (string) $key;
      if ($accepted($after, $key) || !$accepted($before, $key)) {
        continue;
      }
      [, $style_id] = ComponentStyles::splitKey($key);
      $targets = \array_keys(\array_filter(
        $after['keys'],
        static fn (string $candidate_style, string $candidate) => $candidate_style === $style_id
          && !isset($selection[$candidate])
          && !$accepted($before, $candidate),
        ARRAY_FILTER_USE_BOTH,
      ));
      if (\count($targets) === 1) {
        unset($selection[$key]);
        $selection[$targets[0]] = $value;
      }
    }
    return $selection;
  }

}
