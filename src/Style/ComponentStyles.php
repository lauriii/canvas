<?php

declare(strict_types=1);

namespace Drupal\canvas\Style;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\Entity\BrandKit;
use Drupal\canvas\Entity\Color;
use Drupal\canvas\Entity\ComponentInterface;
use Drupal\canvas\Entity\Folder;
use Drupal\canvas\Entity\StyleLibrary;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList;
use Drupal\canvas\Utility\ColorResolver;
use Drupal\Component\Discovery\YamlDiscovery;
use Drupal\Core\Cache\Cache;
use Drupal\Core\Cache\CacheBackendInterface;
use Drupal\Core\Config\ConfigFactoryInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Extension\ModuleExtensionList;
use Drupal\Core\Extension\ModuleHandlerInterface;
use Drupal\Core\Extension\ThemeHandlerInterface;
use Drupal\Core\Session\AccountInterface;

/**
 * The only Canvas class that talks to the core Style API.
 *
 * A style selection is a map of style ID to option ID. Selections are stored
 * leniently (see ::validateShape()) and filtered before anything renders, so
 * other themes' styles, page-level targets, and stale entries never reach
 * markup.
 *
 * The site's brand kit narrows, relabels and redescribes core's definitions:
 * each site offers its own options, and options it does not offer fall back at
 * render. Every consumer reads the result through ::definitions().
 *
 * @see https://www.drupal.org/project/drupal/issues/3517033
 * @see docs/adr/0027-component-styles-on-the-core-style-api.md
 * @see docs/adr/0031-per-site-style-options-live-in-the-brand-kit.md
 *
 * @phpstan-type StyleSelection array<string, string|array<string, string>>
 * @phpstan-type StyleOptionArray array{id: string, label: string, originalLabel: string, description: string, value: string, attribute: string, status: string, icon: ?string, kind: 'option'|'token', swatch: ?string, dark?: bool, cssVariable: ?string, folder: ?string}
 * @phpstan-type StyleDefinitionArray array{id: string, label: string, originalLabel: string, description: string, category: string, weight: int, status: string, provider: string, providerLabel: string, providerType: string, library: string, options: array<string, StyleOptionArray>, fallbacks: array<string, string>, notOffered: array<string, string>, tokens: ?array{type: string, folders: list<string>, value: string, onDark: string, property: string}, custom: ?\Drupal\canvas\Style\StyleValues::CustomSpec, responsive: ?string}
 * @phpstan-type StyleLimits array{folders?: list<string>, colors?: list<string>, options?: list<string>, custom?: bool, advanced?: bool}
 * @phpstan-type BrandKitStyleEntry array{label?: string, options?: list<string>, labels?: array<string, string>, description?: string, descriptions?: array<string, string>, fallbacks?: array<string, string>, custom?: bool, ai?: bool, ai_hidden?: list<string>}
 * @phpstan-type ResolvedStyles array{className: ?string, style: ?array<string, string>, libraries: list<string>, attributes: list<array{attribute: string, value: string}>, parts?: array<string, array{className: ?string, style: ?array<string, string>, libraries: list<string>, attributes: list<array{attribute: string, value: string}>}>}
 * @phpstan-type StylePart array{label: string, styles: list<string>, limits: array<string, StyleLimits>}
 */
final class ComponentStyles {

  /**
   * Core's style ID rule.
   *
   * @see \Drupal\Core\Theme\Style\StylePluginManager::processDefinition()
   */
  public const string STYLE_ID_PATTERN = '/^[a-z0-9_]+$/';

  /**
   * Core's option ID rule.
   *
   * @see core/assets/schemas/v1/style.schema.json
   */
  public const string OPTION_ID_PATTERN = '/^(?!0$)[a-zA-Z0-9_ -]+$/';

  /**
   * The value of a Component's `styles` setting that accepts every style.
   */
  public const string ALL = '*';

  /**
   * Separates a named part from the style ID in a selection key.
   *
   * `heading.text_size` is Text size on the component's Heading part.
   *
   * @see docs/adr/0033-style-parts.md
   */
  public const string PART_SEPARATOR = '.';

  /**
   * A named part's ID. It becomes a Twig variable: `{part}_attributes`.
   */
  public const string PART_ID_PATTERN = '/^[a-z][a-z0-9_]*$/';

  /**
   * Allows changing the styles of component instances.
   */
  public const string USE_PERMISSION = 'use component styles';

  /**
   * Cache ID of the `{provider}.canvas.styles.yml` declarations.
   */
  private const string EXTENSIONS_CACHE_ID = 'canvas_style_extensions';

  /**
   * Allows custom values for styles that accept them.
   *
   * @see \Drupal\canvas\Style\StyleValues::isCustom()
   */
  public const string CUSTOM_PERMISSION = 'use custom style values';

  /**
   * The provider of Canvas-managed style libraries.
   */
  public const string LIBRARY_PROVIDER = 'canvas';

  /**
   * The style definition files core discovers: utilities and themes.
   *
   * @see \Drupal\Core\Theme\Style\Enum\Type::discoveryName()
   */
  private const array DISCOVERY_NAMES = ['utilities', 'themes'];

  /**
   * The brand kit holds which options this site offers.
   */
  public const string BRAND_KIT_CACHE_TAG = 'config:canvas.brand_kit.' . BrandKit::GLOBAL_ID;

  /**
   * Attributes a code component can receive through `className` and `style`.
   */
  private const array CODE_COMPONENT_ATTRIBUTES = ['class', 'style'];

  /**
   * The selection key for the value at every width.
   */
  public const string BASE = 'base';

  /**
   * Breakpoints a responsive style's value can differ at, smallest first.
   *
   * Values cascade up from `base`, mobile first, as in Tailwind. Each one is
   * what an editor viewport previews: Tablet (1024px wide by default) shows
   * `md`, Desktop and wider show `xl`.
   *
   * The IDs are stored and published data, and each `minWidth` must match
   * Tailwind's `md` and `xl`: see the 2026-12-09 amendment to ADR 0034.
   *
   * @see docs/adr/0034-responsive-style-values.md
   */
  public const array BREAKPOINTS = [
    'md' => ['label' => 'Tablet', 'minWidth' => 768],
    'xl' => ['label' => 'Desktop', 'minWidth' => 1280],
  ];

  /**
   * How a style library's classes vary by breakpoint: Tailwind's prefixes.
   */
  public const string LIBRARY_RESPONSIVE_CLASS = '{breakpoint}:{value}';

  /**
   * Available definitions before the brand kit, built once per request.
   *
   * @var array<string, StyleDefinitionArray>|null
   */
  private ?array $available = NULL;

  /**
   * Canvas extension declarations, built once per request.
   *
   * @var array<string, array{tokens?: mixed, custom?: mixed, responsive?: mixed}>|null
   */
  private ?array $extensions = NULL;

  /**
   * Source definitions, read once per request.
   *
   * @var array<string, \Drupal\canvas\Style\StyleSourceInterface::SourceDefinition>|null
   */
  private ?array $sourceDefinitions = NULL;

  /**
   * Source definitions with draft style libraries, for previews.
   *
   * @var array<string, \Drupal\canvas\Style\StyleSourceInterface::SourceDefinition>|null
   */
  private ?array $previewSourceDefinitions = NULL;

  /**
   * Definitions after the brand kit, built once per request and mode.
   *
   * @var array<string, StyleDefinitionArray>|null
   */
  private ?array $effective = NULL;

  /**
   * Styles the brand kit does not offer at all: style ID to label.
   *
   * @var array<string, string>
   */
  private array $hidden = [];

  /**
   * Whether to read the draft brand kit, as editor previews do.
   */
  private bool $preview = FALSE;

  public function __construct(
    private readonly ConfigFactoryInterface $configFactory,
    private readonly ThemeHandlerInterface $themeHandler,
    private readonly ModuleExtensionList $moduleList,
    private readonly ModuleHandlerInterface $moduleHandler,
    private readonly EntityTypeManagerInterface $entityTypeManager,
    private readonly AutoSaveManager $autoSaveManager,
    private readonly CacheBackendInterface $discoveryCache,
    // TRICKY: the core Style API is not committed yet. With it, Canvas uses
    // CoreStyleSource; without it, the canvas_style_polyfill module provides
    // a source; with neither, there is none and styles are inactive.
    // @see \Drupal\canvas\CanvasServiceProvider::alter()
    private readonly ?StyleSourceInterface $source = NULL,
  ) {}

  /**
   * Whether styles are active: a source exists and the flag is on.
   */
  public function isActive(): bool {
    return $this->source !== NULL
      && (bool) $this->configFactory->get('canvas.settings')->get('experimental.styles');
  }

  /**
   * Whether core provides the Style API, regardless of the experimental flag.
   */
  public function coreHasStyleApi(): bool {
    return $this->source?->isCore() ?? FALSE;
  }

  /**
   * Whether any source provides definitions: core or the polyfill.
   */
  public function hasStyleSource(): bool {
    return $this->source !== NULL;
  }

  /**
   * Definitions as the source provides them, before Canvas filters them.
   *
   * @return array<string, \Drupal\canvas\Style\StyleSourceInterface::SourceDefinition>
   */
  public function sourceDefinitions(): array {
    $definitions = $this->sourceDefinitions ??= $this->source?->definitions() ?? [];
    return $this->preview && $this->source !== NULL
      ? $this->previewSourceDefinitions ??= $this->withDraftLibraries($definitions, $this->source)
      : $definitions;
  }

  /**
   * Replaces published style libraries with their drafts, as previews show.
   *
   * A library draft is unpublished like any other: editors can use its styles
   * in drafts, and content renders them once both are published. As on
   * publish, an extension's style wins over a library's with the same ID.
   *
   * @param array<string, \Drupal\canvas\Style\StyleSourceInterface::SourceDefinition> $definitions
   *   The published definitions.
   * @param \Drupal\canvas\Style\StyleSourceInterface $source
   *   The source, to normalize draft definitions.
   *
   * @return array<string, \Drupal\canvas\Style\StyleSourceInterface::SourceDefinition>
   */
  private function withDraftLibraries(array $definitions, StyleSourceInterface $source): array {
    foreach ($this->entityTypeManager->getStorage(StyleLibrary::ENTITY_TYPE_ID)->loadMultiple() as $library) {
      $draft = $this->autoSaveManager->getAutoSaveEntity($library)->entity;
      if (!$draft instanceof StyleLibrary) {
        continue;
      }
      $id = (string) $library->id();
      $definitions = \array_filter($definitions, static fn (array $definition): bool => $definition['canvas_library'] !== $id);
      foreach (StyleLibrary::libraryDefinitions($id, $draft->getStyles()) as $style_id => $definition) {
        $definitions[$style_id] ??= $source->normalizeLibraryDefinition($definition);
      }
    }
    return $definitions;
  }

  /**
   * Lists available styles, normalized for Canvas.
   *
   * A style is available when it is enabled and its provider is a module, the
   * default theme or one of its base themes, or a Canvas-managed library. Only
   * options targeting `any` that are not `obsolete` are kept.
   *
   * This is before the brand kit applies; use ::definitions() everywhere else.
   *
   * @return array<string, StyleDefinitionArray>
   *   Keyed by style ID, sorted in the order classes are joined: weight, then
   *   style ID.
   */
  public function availableDefinitions(): array {
    if ($this->available !== NULL) {
      return $this->available;
    }
    if (!$this->isActive() || $this->source === NULL) {
      return $this->available = [];
    }
    $themes = $this->defaultThemeWithBaseThemes();
    $available = [];
    foreach ($this->sourceDefinitions() as $id => $definition) {
      $provider = $definition['provider'];
      $provider_type = match (TRUE) {
        $provider === self::LIBRARY_PROVIDER && $definition['canvas_library'] !== NULL => 'site',
        \in_array($provider, $themes, TRUE) => 'theme',
        $this->themeHandler->themeExists($provider) => NULL,
        default => 'module',
      };
      if ($provider_type === NULL || !$definition['enabled']) {
        continue;
      }
      $options = [];
      foreach ($definition['options'] as $option_id => $option) {
        if ($option['target'] !== 'any' || $option['status'] === 'obsolete') {
          continue;
        }
        $options[(string) $option_id] = [
          'id' => (string) $option_id,
          'label' => $option['label'],
          'originalLabel' => $option['label'],
          'description' => $option['description'],
          'value' => $option['value'],
          'attribute' => $option['attribute'],
          'status' => $option['status'],
          'icon' => $option['icon'],
          'kind' => 'option',
          'swatch' => NULL,
          'cssVariable' => NULL,
          'folder' => NULL,
        ];
      }
      // Canvas extensions: from a style library, or a theme's or module's
      // `{provider}.canvas.styles.yml`.
      // @see docs/adr/0032-style-options-can-come-from-design-tokens.md
      $extension = $this->extensionDeclarations()[(string) $id] ?? [];
      $tokens = self::normalizeTokens($definition['tokens'] ?? $extension['tokens'] ?? NULL);
      $custom = StyleValues::normalizeCustom($definition['custom'] ?? $extension['custom'] ?? NULL);
      $responsive = self::normalizeResponsive($definition['responsive'] ?? $extension['responsive'] ?? NULL, $provider_type === 'site');
      if ($tokens !== NULL) {
        $options += $this->tokenOptions($tokens);
      }
      if ($options === [] && $custom === NULL) {
        continue;
      }
      $available[(string) $id] = [
        'id' => (string) $id,
        'label' => $definition['label'],
        'originalLabel' => $definition['label'],
        'description' => $definition['description'],
        'category' => $definition['category'],
        'weight' => $definition['weight'],
        'status' => $definition['status'],
        'provider' => $provider,
        'providerLabel' => $this->providerLabel($provider, $provider_type, $definition['canvas_library']),
        'providerType' => $provider_type,
        'library' => $definition['library'],
        'options' => $options,
        'fallbacks' => [],
        'notOffered' => [],
        'tokens' => $tokens,
        'custom' => $custom,
        'responsive' => $responsive,
      ];
    }
    \uasort($available, static fn (array $a, array $b): int => [$a['weight'], $a['id']] <=> [$b['weight'], $b['id']]);
    return $this->available = $available;
  }

  /**
   * The human-readable name of a style's provider.
   *
   * @param string $provider
   *   The extension machine name.
   * @param string $provider_type
   *   One of 'site', 'theme', or 'module'.
   * @param mixed $library_id
   *   The style library ID, for site styles.
   */
  private function providerLabel(string $provider, string $provider_type, mixed $library_id): string {
    return match ($provider_type) {
      'site' => (string) ($this->configFactory->get(StyleLibrary::CONFIG_PREFIX . $library_id)->get('label') ?: $library_id),
      'theme' => $this->themeHandler->getName($provider),
      default => $this->moduleList->exists($provider) ? $this->moduleList->getName($provider) : $provider,
    };
  }

  /**
   * Lists the styles this site offers, after the brand kit.
   *
   * The brand kit drops options the site does not offer (recorded in
   * `notOffered`), applies label overrides (`originalLabel` keeps core's) and
   * description overrides (fixed options only), and keeps only fallbacks that
   * point at an offered option. A style left with no options is not offered at
   * all; see ::hiddenStyles().
   *
   * @return array<string, StyleDefinitionArray>
   *   Keyed by style ID, in join order.
   */
  public function definitions(): array {
    if ($this->effective !== NULL) {
      return $this->effective;
    }
    $brand_styles = $this->brandKitStyles();
    $effective = [];
    $this->hidden = [];
    foreach ($this->availableDefinitions() as $id => $definition) {
      $entry = $brand_styles[$id] ?? NULL;
      if (\is_array($entry)) {
        if (isset($entry['label']) && $entry['label'] !== '') {
          $definition['label'] = $entry['label'];
        }
        if (isset($entry['options'])) {
          foreach ($definition['options'] as $option_id => $option) {
            // Brand kit colors are curated in the brand kit itself: `options`
            // narrows fixed options only.
            if ($option['kind'] === 'token') {
              continue;
            }
            if (!\in_array((string) $option_id, $entry['options'], TRUE)) {
              // The site's own name for it, if it had one.
              $definition['notOffered'][(string) $option_id] = (string) ($entry['labels'][$option_id] ?? '') ?: $option['originalLabel'];
              unset($definition['options'][$option_id]);
            }
          }
        }
        foreach ($entry['labels'] ?? [] as $option_id => $label) {
          if (isset($definition['options'][$option_id]) && $label !== '') {
            $definition['options'][$option_id]['label'] = $label;
          }
        }
        // Usage guidance for this site. A brand kit color's description is
        // set on the color itself.
        if (isset($entry['description']) && $entry['description'] !== '') {
          $definition['description'] = $entry['description'];
        }
        foreach ($entry['descriptions'] ?? [] as $option_id => $description) {
          if (($definition['options'][$option_id]['kind'] ?? NULL) === 'option' && $description !== '') {
            $definition['options'][$option_id]['description'] = $description;
          }
        }
        foreach ($entry['fallbacks'] ?? [] as $from => $to) {
          if (isset($definition['options'][$to]) && !isset($definition['options'][$from])) {
            $definition['fallbacks'][(string) $from] = $to;
          }
        }
        // A site can turn off custom values for a style.
        if (($entry['custom'] ?? TRUE) === FALSE) {
          $definition['custom'] = NULL;
        }
      }
      if ($definition['options'] === [] && $definition['custom'] === NULL) {
        $this->hidden[$id] = $definition['label'];
        continue;
      }
      $effective[$id] = $definition;
    }
    return $this->effective = $effective;
  }

  /**
   * Styles the brand kit does not offer at all, with their labels.
   *
   * @return array<string, string>
   */
  public function hiddenStyles(): array {
    $this->definitions();
    return $this->hidden;
  }

  /**
   * The brand kit's `styles`: the draft in preview mode, else the published.
   *
   * @return array<string, BrandKitStyleEntry>
   */
  public function brandKitStyles(): array {
    $brand_kit = $this->entityTypeManager->getStorage(BrandKit::ENTITY_TYPE_ID)->load(BrandKit::GLOBAL_ID);
    if (!$brand_kit instanceof BrandKit) {
      return [];
    }
    if ($this->preview) {
      $draft = $this->autoSaveManager->getAutoSaveEntity($brand_kit)->entity;
      if ($draft instanceof BrandKit) {
        $brand_kit = $draft;
      }
    }
    return $brand_kit->getStyleOptions();
  }

  /**
   * Runs a callback with the draft brand kit and style libraries applied.
   *
   * @param callable(): T $callback
   *   The work to run with the draft brand kit.
   *
   * @return T
   *   What the callback returns.
   *
   * @template T
   */
  public function runInPreview(callable $callback): mixed {
    $previous = $this->preview;
    $this->preview = TRUE;
    // Draft libraries change what is available, not only what is offered.
    $this->available = $this->effective = $this->previewSourceDefinitions = NULL;
    try {
      return $callback();
    }
    finally {
      $this->preview = $previous;
      $this->available = $this->effective = $this->previewSourceDefinitions = NULL;
    }
  }

  /**
   * Whether the draft brand kit applies.
   */
  public function isPreview(): bool {
    return $this->preview;
  }

  /**
   * Resets the static cache, for example after a style library is saved.
   */
  public function reset(): void {
    $this->sourceDefinitions = $this->previewSourceDefinitions = NULL;
    $this->available = NULL;
    $this->effective = NULL;
    $this->extensions = NULL;
  }

  /**
   * The raw `styles` setting: '*' or a list of style IDs.
   *
   * @return '*'|list<string>
   */
  public static function acceptedSetting(ComponentInterface $component): string|array {
    $settings = $component->getSettings();
    if (\array_key_exists('styles', $settings) && \is_array($settings['styles'])) {
      return $settings['styles'] === [self::ALL] ? self::ALL : \array_values($settings['styles']);
    }
    return self::defaultSetting();
  }

  /**
   * The `styles` setting a Component gets when it does not declare one.
   *
   * Every component opts in: a component that does not list styles shows no
   * Style tab, so editors only see styles its author chose.
   *
   * @return list<string>
   */
  public static function defaultSetting(): array {
    return [];
  }

  /**
   * Lists the available styles the loaded version of a Component accepts.
   *
   * Acceptance is the component's own declaration, before the brand kit: the
   * site's offered options apply on top, in ::filter() and the Style tab, so
   * a brand kit draft that offers a style again shows it right away.
   *
   * @return list<string>
   *   Style IDs, in join order.
   */
  public function forComponent(ComponentInterface $component): array {
    $setting = self::acceptedSetting($component);
    $is_code_component = $component->get('source') === 'js';
    $accepted = [];
    foreach ($this->availableDefinitions() as $id => $definition) {
      if ($setting === self::ALL) {
        // For code components, `*` only covers styles they can receive as
        // `className` and `style`. Others need code, so they must be listed.
        if ($is_code_component && !self::onlySetsClassOrStyle($definition)) {
          continue;
        }
        $accepted[] = $id;
      }
      elseif (\in_array($id, $setting, TRUE)) {
        $accepted[] = $id;
      }
    }
    return $accepted;
  }

  /**
   * The named parts a Component declares, in declaration order.
   *
   * Each part lists the available styles it accepts.
   *
   * A part is an element inside the component, such as its heading, that
   * takes styles of its own. The same style can be accepted by the root and
   * by several parts, each with its own value.
   *
   * @return array<string, StylePart>
   *   Keyed by part ID.
   */
  public function partsFor(ComponentInterface $component): array {
    $declared = $component->getSettings()['style_parts'] ?? [];
    if (!\is_array($declared)) {
      return [];
    }
    $available = $this->availableDefinitions();
    $parts = [];
    foreach ($declared as $part => $definition) {
      $part = (string) $part;
      if (!\is_array($definition) || !preg_match(self::PART_ID_PATTERN, $part)) {
        continue;
      }
      $parts[$part] = [
        'label' => (string) ($definition['label'] ?? $part),
        'styles' => \array_values(\array_filter(
          (array) ($definition['styles'] ?? []),
          static fn (mixed $id): bool => \is_string($id) && isset($available[$id]),
        )),
        // Each part narrows its styles on its own.
        'limits' => StyleDeclaration::limits($component, $part),
      ];
    }
    return $parts;
  }

  /**
   * Every selection key a Component accepts.
   *
   * Root style IDs come first, then each part's `part.style_id` keys.
   *
   * @return array<string, string>
   *   Style IDs, keyed by selection key.
   */
  public function acceptedKeys(ComponentInterface $component): array {
    $root = $this->forComponent($component);
    $keys = $root === [] ? [] : \array_combine($root, $root);
    foreach ($this->partsFor($component) as $part => ['styles' => $styles]) {
      foreach ($styles as $style_id) {
        $keys[$part . self::PART_SEPARATOR . $style_id] = $style_id;
      }
    }
    return $keys;
  }

  /**
   * Splits a selection key into its part (NULL for the root) and style ID.
   *
   * @return array{0: ?string, 1: string}
   */
  public static function splitKey(string $key): array {
    $position = strpos($key, self::PART_SEPARATOR);
    return $position === FALSE
      ? [NULL, $key]
      : [substr($key, 0, $position), substr($key, $position + 1)];
  }

  /**
   * Whether every option of a normalized definition sets `class` or `style`.
   */
  public static function onlySetsClassOrStyle(array $definition): bool {
    foreach ($definition['options'] as $option) {
      if (!\in_array($option['attribute'], self::CODE_COMPONENT_ATTRIBUTES, TRUE)) {
        return FALSE;
      }
    }
    return TRUE;
  }

  /**
   * Collects the stored selection of each instance in a component tree.
   *
   * @return array<string, array<string, mixed>>
   *   Selections keyed by component instance UUID.
   *
   * @see ::restoreUnchangeable()
   */
  public static function selectionsByUuid(ComponentTreeItemList $list): array {
    $selections = [];
    foreach ($list->componentTreeItemsIterator() as $item) {
      $selections[$item->getUuid()] = $item->getStyles();
    }
    return $selections;
  }

  /**
   * Which styles a user may change.
   *
   * Styles are shared by all translations, so in a non-default translation no
   * style may change. ::restoreUnchangeable() enforces the result, and the
   * layout API advertises it to the editor.
   *
   * @param \Drupal\Core\Session\AccountInterface $account
   *   The user.
   * @param bool $is_translation
   *   Whether the change is to a non-default translation.
   *
   * @return array{use: bool, custom: bool}
   *   `use`: whether the user may change styles at all. `custom`: whether the
   *   user may add or change custom values, which only matters when `use` is
   *   TRUE.
   *
   * @see \Drupal\canvas\Editor\LayoutCapabilities::compute()
   */
  public static function styleAccess(AccountInterface $account, bool $is_translation): array {
    return [
      'use' => !$is_translation && $account->hasPermission(self::USE_PERMISSION),
      'custom' => $account->hasPermission(self::CUSTOM_PERMISSION),
    ];
  }

  /**
   * Restores the styles a user may not change after a client-side update.
   *
   * Without the "use component styles" permission, or in a non-default
   * translation (styles are shared by all translations), every instance keeps
   * its previous styles, and a new instance gets none. Without the "use custom
   * style values" permission, a custom value can only stay as it was.
   *
   * @param \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList $list
   *   The updated component tree.
   * @param array<string, array<string, mixed>> $previous
   *   The selections before the update, from ::selectionsByUuid().
   * @param \Drupal\Core\Session\AccountInterface $account
   *   The user who made the update.
   * @param bool $is_translation
   *   Whether the update is to a non-default translation.
   *
   * @return array<string, array{styles: array<string, mixed>, reason: 'translation'|'permission'|'new_instance'|'custom_permission'}>
   *   The instances whose styles were restored, keyed by instance UUID: the
   *   styles they now have, and why. The reason is `translation` in a
   *   non-default translation; without "use component styles", it is
   *   `new_instance` for an instance that did not exist before (a pattern
   *   insert or a duplicate) and `permission` otherwise; without "use custom
   *   style values", it is `custom_permission`.
   */
  public static function restoreUnchangeable(ComponentTreeItemList $list, array $previous, AccountInterface $account, bool $is_translation): array {
    ['use' => $may_style, 'custom' => $may_use_custom] = self::styleAccess($account, $is_translation);
    $restored = [];
    if ($may_style && $may_use_custom) {
      return $restored;
    }
    foreach ($list->componentTreeItemsIterator() as $item) {
      $uuid = $item->getUuid();
      $submitted = $item->getStyles();
      $old = $previous[$uuid] ?? [];
      // A new instance has no previous styles, so without the permission it
      // loses them all: reported as `new_instance`.
      $allowed = $may_style ? $submitted : $old;
      if (!$may_use_custom) {
        foreach ($allowed as $key => $value) {
          $uses_custom = \array_filter(self::breakpointValues($value), StyleValues::isCustom(...)) !== [];
          if ($uses_custom && ($old[$key] ?? NULL) !== $value) {
            if (\array_key_exists($key, $old)) {
              $allowed[$key] = $old[$key];
            }
            else {
              unset($allowed[$key]);
            }
          }
        }
      }
      if ($allowed !== $submitted) {
        $item->setStyles($allowed);
        $restored[$uuid] = [
          'styles' => $allowed,
          'reason' => match (TRUE) {
            $is_translation => 'translation',
            $may_style => 'custom_permission',
            \array_key_exists($uuid, $previous) => 'permission',
            default => 'new_instance',
          },
        ];
      }
    }
    return $restored;
  }

  /**
   * Lists the entries a write adds or changes that would not render.
   *
   * Each instance is judged against its component's active version, as it
   * renders, and the draft brand kit, as the Style tab offers. Only the
   * breakpoint values that changed are judged, so a degraded value the write
   * keeps is not reported. An entry is not judged when the instance stored
   * the same value for the same style under another key that the write
   * removes: a component version moved it between the root and a part. A
   * fallback renders, so it is not reported.
   *
   * @param \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList $list
   *   The updated component tree.
   * @param array<string, array<string, mixed>> $previous
   *   The selections before the update, from ::selectionsByUuid().
   *
   * @return array<string, array<string, string>>
   *   Reasons from ::degraded(), any but `fallback`, keyed by instance UUID
   *   and selection key.
   *
   * @see docs/adr/0027-component-styles-on-the-core-style-api.md
   */
  public function degradedChanges(ComponentTreeItemList $list, array $previous): array {
    if (!$this->isActive()) {
      return [];
    }
    return $this->runInPreview(function () use ($list, $previous): array {
      $degraded = [];
      foreach ($list->componentTreeItemsIterator() as $item) {
        $component = $item->getComponent();
        $uuid = $item->getUuid();
        $old = $previous[$uuid] ?? [];
        $changed = [];
        $styles = $item->getStyles();
        foreach ($styles as $key => $value) {
          $key = (string) $key;
          if (!self::isMovedValue($key, $value, $old, $styles)) {
            $changed_value = self::changedValue($value, $old[$key] ?? NULL);
            if ($changed_value !== NULL) {
              $changed[$key] = $changed_value;
            }
          }
        }
        if ($changed === [] || $component === NULL) {
          continue;
        }
        // The Component entity is shared for the rest of the request: load
        // the version it had before.
        $loaded = $component->getLoadedVersion();
        try {
          $reasons = \array_diff($this->degraded($changed, $component->loadVersion($component->getActiveVersion())), ['fallback']);
        }
        finally {
          $component->loadVersion($loaded);
        }
        if ($reasons !== []) {
          $degraded[$uuid] = $reasons;
        }
      }
      return $degraded;
    });
  }

  /**
   * Restores the entries a write adds or changes that would not render.
   *
   * Each entry ::degradedChanges() reports gets its previous value back, or
   * is removed when it is new. Runs after ::restoreUnchangeable(), whose
   * restored entries are unchanged and so not judged.
   *
   * @param \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList $list
   *   The updated component tree.
   * @param array<string, array<string, mixed>> $previous
   *   The selections before the update, from ::selectionsByUuid().
   * @param array<string, array{styles: array<string, mixed>, reason: string}> $restored
   *   The styles ::restoreUnchangeable() restored.
   *
   * @return array<string, array{styles: array<string, mixed>, reason: string}>
   *   $restored, plus each instance restored here with the reason
   *   `unavailable_choice`. An instance already in $restored keeps its reason
   *   and gets its final styles.
   */
  public function restoreUnavailableChoices(ComponentTreeItemList $list, array $previous, array $restored): array {
    foreach ($this->degradedChanges($list, $previous) as $uuid => $reasons) {
      $item = $list->getComponentTreeItemByUuid($uuid);
      \assert($item !== NULL);
      $styles = $item->getStyles();
      foreach (\array_keys($reasons) as $key) {
        if (\array_key_exists($key, $previous[$uuid] ?? [])) {
          $styles[$key] = $previous[$uuid][$key];
        }
        else {
          unset($styles[$key]);
        }
      }
      $item->setStyles($styles);
      $restored[$uuid] = [
        'styles' => $styles,
        'reason' => $restored[$uuid]['reason'] ?? 'unavailable_choice',
      ];
    }
    return $restored;
  }

  /**
   * Whether the value moved here from another key of the same style.
   *
   * The instance stored the same value for the same style under another key,
   * and the update removes that key, as a version upgrade does.
   *
   * @param array<string, mixed> $old
   *   The instance's selection before the update.
   * @param array<string, mixed> $new
   *   The instance's selection after the update.
   *
   * @see \Drupal\canvas\Style\StyleDeclaration::migrateSelection()
   */
  private static function isMovedValue(string $key, mixed $value, array $old, array $new): bool {
    if (\array_key_exists($key, $old)) {
      return FALSE;
    }
    [, $style_id] = self::splitKey($key);
    foreach ($old as $old_key => $old_value) {
      if (!\array_key_exists($old_key, $new) && self::splitKey((string) $old_key)[1] === $style_id && $old_value === $value) {
        return TRUE;
      }
    }
    return FALSE;
  }

  /**
   * The part of a stored value that differs from its previous value.
   *
   * @return mixed
   *   NULL when nothing changed. Otherwise the changed breakpoint values, as
   *   an option ID when only `base` changed. A value with an invalid shape is
   *   returned whole.
   */
  private static function changedValue(mixed $value, mixed $old): mixed {
    if ($value === $old) {
      return NULL;
    }
    $values = \is_string($value) ? [self::BASE => $value] : $value;
    if (!\is_array($values)) {
      return $value;
    }
    $old_values = \is_string($old) ? [self::BASE => $old] : (\is_array($old) ? $old : []);
    $changed = \array_filter(
      $values,
      static fn (mixed $option_id, int|string $breakpoint): bool => !\array_key_exists($breakpoint, $old_values) || $old_values[$breakpoint] !== $option_id,
      ARRAY_FILTER_USE_BOTH,
    );
    return match (TRUE) {
      $changed === [] => NULL,
      \array_keys($changed) === [self::BASE] => $changed[self::BASE],
      default => $changed,
    };
  }

  /**
   * Builds the `stylesRestored` key of a response from restored styles.
   *
   * @param array<string, array{styles: array<string, mixed>, reason: string}> $restored
   *   The styles restored, from ::restoreUnchangeable().
   *
   * @return array{stylesRestored?: array<string, array{styles: object, reason: string}>}
   *   Empty when nothing was restored. Each selection is an object, so an
   *   empty one encodes as `{}` rather than `[]`.
   */
  public static function restoredForClient(array $restored): array {
    if ($restored === []) {
      return [];
    }
    return [
      'stylesRestored' => \array_map(
        static fn (array $entry): array => ['styles' => (object) $entry['styles'], 'reason' => $entry['reason']],
        $restored,
      ),
    ];
  }

  /**
   * Validates the shape of a stored selection.
   *
   * Only shape errors are rejected: unavailable or unaccepted entries are
   * preserved, skipped at render, and reported. A list is read as a map whose
   * style IDs are 0 to n-1: JSON `{"0": …}` decodes to one.
   *
   * @return list<array{key: ?string, message: string}>
   *   Errors. Empty when the shape is valid.
   */
  public static function validateShape(mixed $styles): array {
    if ($styles === NULL || $styles === []) {
      return [];
    }
    if (!\is_array($styles)) {
      return [['key' => NULL, 'message' => 'Styles must be a map of style ID to option ID.']];
    }
    $errors = [];
    foreach ($styles as $style_id => $option_id) {
      $style_id = (string) $style_id;
      [$part, $bare_id] = self::splitKey($style_id);
      if (!preg_match(self::STYLE_ID_PATTERN, $bare_id) || ($part !== NULL && !preg_match(self::PART_ID_PATTERN, $part))) {
        $errors[] = [
          'key' => $style_id,
          'message' => \sprintf('"%s" is not a valid style ID. Style IDs contain only lowercase letters, numbers, and underscores, optionally after a part ID and a dot.', $style_id),
        ];
        continue;
      }
      if (\is_array($option_id)) {
        $breakpoints = [self::BASE, ...\array_keys(self::BREAKPOINTS)];
        $valid = $option_id !== []
          && !array_is_list($option_id)
          && \array_diff(\array_map('strval', \array_keys($option_id)), $breakpoints) === []
          && \array_filter($option_id, static fn (mixed $value): bool => !\is_string($value) || !StyleValues::hasValidShape($value)) === [];
        if (!$valid) {
          $errors[] = [
            'key' => $style_id,
            'message' => \sprintf('The value of "%s" must be an option ID, or a map of breakpoint (%s) to option ID.', $style_id, implode(', ', $breakpoints)),
          ];
        }
        continue;
      }
      if (!\is_string($option_id) || !StyleValues::hasValidShape($option_id)) {
        $errors[] = [
          'key' => $style_id,
          'message' => \sprintf('The option for "%s" is not a valid option ID.', $style_id),
        ];
      }
    }
    return $errors;
  }

  /**
   * Keeps the entries that are available and accepted by the loaded version.
   *
   * @param array<string, mixed> $selection
   *   A stored selection.
   *
   * @return StyleSelection
   *   The filtered selection, in join order.
   */
  public function filter(array $selection, ComponentInterface $component): array {
    if ($selection === [] || !$this->isActive()) {
      return [];
    }
    $definitions = $this->definitions();
    $filtered = [];
    // Root styles and part styles alike; each element has its own limits.
    foreach ($this->acceptedKeys($component) as $key => $style_id) {
      $definition = $definitions[$style_id] ?? NULL;
      if ($definition === NULL) {
        continue;
      }
      $limit = self::limitFor($component, $key);
      $values = [];
      foreach (self::breakpointValues($selection[$key] ?? NULL) as $breakpoint => $option_id) {
        // A style that can't vary by breakpoint renders its base value only.
        if ($breakpoint !== self::BASE && $definition['responsive'] === NULL) {
          continue;
        }
        $renders = self::rendersAs($definition, $limit, $option_id);
        if ($renders !== NULL) {
          $values[$breakpoint] = $renders;
        }
      }
      if ($values !== []) {
        $filtered[$key] = \array_keys($values) === [self::BASE] ? $values[self::BASE] : $values;
      }
    }
    return $filtered;
  }

  /**
   * The option ID a stored value renders as, or NULL when it does not render.
   */
  private static function rendersAs(array $definition, ?array $limit, string $option_id): ?string {
    if (StyleValues::isCustom($option_id)) {
      return self::customAllowed($definition, $limit) && StyleValues::parseCustom($option_id, $definition['custom']) !== NULL ? $option_id : NULL;
    }
    if (isset($definition['options'][$option_id])) {
      return self::allowedHere($definition['options'][$option_id], $limit) ? $option_id : NULL;
    }
    // One fallback step: the stored value stays, the site's option renders.
    $fallback = $definition['fallbacks'][$option_id] ?? NULL;
    return $fallback !== NULL && self::allowedHere($definition['options'][$fallback], $limit) ? $fallback : NULL;
  }

  /**
   * A stored value as option IDs keyed by breakpoint, `base` first.
   *
   * A string applies at every width, so it is the `base` value.
   *
   * @return array<string, string>
   *   Empty when the value has no valid shape.
   */
  public static function breakpointValues(mixed $value): array {
    if (\is_string($value)) {
      return [self::BASE => $value];
    }
    if (!\is_array($value)) {
      return [];
    }
    $values = [];
    foreach ([self::BASE, ...\array_keys(self::BREAKPOINTS)] as $breakpoint) {
      if (isset($value[$breakpoint]) && \is_string($value[$breakpoint])) {
        $values[$breakpoint] = $value[$breakpoint];
      }
    }
    return $values;
  }

  /**
   * Normalizes a `responsive` declaration to its class pattern, or NULL.
   *
   * Style libraries are built with Tailwind, so their styles vary by
   * breakpoint unless they set `responsive: false`. Themes and modules
   * declare a class pattern: `responsive: { class: '{breakpoint}:{value}' }`.
   */
  private static function normalizeResponsive(mixed $responsive, bool $library): ?string {
    if ($library) {
      return $responsive === FALSE ? NULL : self::LIBRARY_RESPONSIVE_CLASS;
    }
    $class = \is_array($responsive) ? ($responsive['class'] ?? NULL) : NULL;
    return \is_string($class) && str_contains($class, '{breakpoint}') && str_contains($class, '{value}') ? $class : NULL;
  }

  /**
   * Lists stored entries that do not render as stored, with the reason.
   *
   * - `fallback`: not offered on this site; its fallback renders instead.
   *   Reported for a responsive value only when no other breakpoint's value
   *   degrades for another reason.
   * - `not_offered`: the brand kit does not offer it, and there is no
   *   fallback.
   * - `unavailable`: no installed extension provides it.
   * - `not_accepted`: this version of the component does not accept it.
   *
   * - `not_allowed_here`: this component limits the style to other choices.
   * - `invalid`: a custom value outside the style's units or range.
   * - `breakpoint`: a value is set for a breakpoint the style does not vary
   *   by: the style is not responsive, the option is not a class, or Canvas
   *   has no such breakpoint. The other values still render.
   *
   * @return array<string, 'fallback'|'not_offered'|'unavailable'|'not_accepted'|'not_allowed_here'|'invalid'|'breakpoint'>
   *   Keyed by selection key: a style ID, or `part.style_id`.
   */
  public function degraded(array $selection, ComponentInterface $component): array {
    if ($selection === [] || !$this->isActive()) {
      return [];
    }
    $definitions = $this->definitions();
    $hidden = $this->hiddenStyles();
    $accepted = $this->acceptedKeys($component);
    $degraded = [];
    foreach ($selection as $key => $value) {
      $key = (string) $key;
      [, $style_id] = self::splitKey($key);
      $definition = $definitions[$style_id] ?? NULL;
      $values = self::breakpointValues($value);
      if ($values === []) {
        $degraded[$key] = 'unavailable';
      }
      elseif ($definition === NULL) {
        $degraded[$key] = isset($hidden[$style_id]) ? 'not_offered' : 'unavailable';
      }
      elseif (!isset($accepted[$key])) {
        $degraded[$key] = 'not_accepted';
      }
      elseif (self::hasDeadBreakpoint($definition, $value)) {
        $degraded[$key] = 'breakpoint';
      }
      else {
        // Each breakpoint's value can degrade; the first that does is
        // reported. A fallback renders, so a later value that does not
        // render is reported instead.
        foreach ($values as $option_id) {
          $reason = self::degradedValue($definition, self::limitFor($component, $key), $option_id);
          if ($reason !== NULL && ($reason !== 'fallback' || !isset($degraded[$key]))) {
            $degraded[$key] = $reason;
            if ($reason !== 'fallback') {
              break;
            }
          }
        }
      }
    }
    return $degraded;
  }

  /**
   * Whether a stored value is set for a breakpoint that ::filter() skips.
   *
   * @see docs/adr/0034-responsive-style-values.md
   */
  private static function hasDeadBreakpoint(array $definition, mixed $value): bool {
    if (!\is_array($value)) {
      return FALSE;
    }
    $known = [self::BASE, ...\array_keys(self::BREAKPOINTS)];
    if (\array_diff(\array_map('strval', \array_keys($value)), $known) !== []) {
      return TRUE;
    }
    $values = self::breakpointValues($value);
    unset($values[self::BASE]);
    foreach ($values as $option_id) {
      if ($definition['responsive'] === NULL) {
        return TRUE;
      }
      // Only classes vary by breakpoint: an inline style or another attribute
      // renders at `base` only. See ::resolveWithDefinitions().
      $resolved = self::resolveValue($definition, $option_id);
      if ($resolved !== NULL && $resolved[0] !== 'class') {
        return TRUE;
      }
    }
    return FALSE;
  }

  /**
   * Why one stored option ID does not render as stored, or NULL if it does.
   */
  private static function degradedValue(array $definition, ?array $limit, string $option_id): ?string {
    if (StyleValues::isCustom($option_id)) {
      return match (TRUE) {
        !self::customAllowed($definition, $limit) => $definition['custom'] === NULL ? 'not_offered' : 'not_allowed_here',
        StyleValues::parseCustom($option_id, $definition['custom']) === NULL => 'invalid',
        default => NULL,
      };
    }
    if (isset($definition['options'][$option_id])) {
      return self::allowedHere($definition['options'][$option_id], $limit) ? NULL : 'not_allowed_here';
    }
    return match (TRUE) {
      isset($definition['fallbacks'][$option_id]) => 'fallback',
      isset($definition['notOffered'][$option_id]) => 'not_offered',
      default => 'unavailable',
    };
  }

  /**
   * Resolves a filtered selection to the values a code component receives.
   *
   * @param StyleSelection $filtered
   *   A selection returned by ::filter().
   *
   * @return ResolvedStyles
   *   `className` joins class values in style weight order, then style ID
   *   order. `style` is parsed into an object with custom properties kept.
   *   Both are NULL when empty. `attributes` lists each option's attribute
   *   and value in the same order, for render arrays.
   *
   * @see packages/drupal-canvas/src/styles.tsx
   */
  public function resolve(array $filtered): array {
    $definitions = $this->definitions();
    $root = [];
    $parts = [];
    foreach ($filtered as $key => $option_id) {
      [$part, $style_id] = self::splitKey((string) $key);
      if ($part === NULL) {
        $root[$style_id] = $option_id;
      }
      else {
        $parts[$part][$style_id] = $option_id;
      }
    }
    // Each part resolves on its own: SDC templates print `{part}_attributes`,
    // and code components receive them in `styleParts`.
    $resolved = self::resolveWithDefinitions($root, $definitions);
    $resolved['parts'] = \array_map(
      static fn (array $selection): array => self::resolveWithDefinitions($selection, $definitions),
      $parts,
    );
    return $resolved;
  }

  /**
   * Resolves a selection against given normalized definitions.
   *
   * @return ResolvedStyles
   */
  public static function resolveWithDefinitions(array $selection, array $definitions): array {
    $classes = [];
    $style = [];
    $style_parts = [];
    $libraries = [];
    $attributes = [];
    foreach ($definitions as $style_id => $definition) {
      $values = self::breakpointValues($selection[$style_id] ?? NULL);
      if ($values === []) {
        continue;
      }
      foreach ($values as $breakpoint => $selected) {
        $resolved = self::resolveValue($definition, $selected);
        if ($resolved === NULL) {
          continue;
        }
        [$attribute, $value, $declarations] = $resolved;
        if ($breakpoint !== self::BASE) {
          // Only classes vary by breakpoint: an inline style or another
          // attribute has no media query.
          $pattern = $definition['responsive'] ?? NULL;
          if ($pattern === NULL || $attribute !== 'class') {
            continue;
          }
          [$value, $declarations] = self::atBreakpoint($pattern, $breakpoint, $value, $declarations);
        }
        if ($definition['library'] !== '') {
          $libraries[] = $definition['library'];
        }
        // An empty value is logic-only: read through useStyleOptions(), no
        // markup.
        if ($attribute !== NULL && $value !== '') {
          $attributes[] = ['attribute' => $attribute, 'value' => $value];
          if ($attribute === 'class') {
            $classes[] = $value;
          }
        }
        foreach ($declarations as $property => $declaration) {
          if (!isset($style[$property])) {
            $style[$property] = $declaration;
            $style_parts[] = $property . ': ' . $declaration;
          }
        }
      }
    }
    if ($style_parts !== []) {
      $attributes[] = ['attribute' => 'style', 'value' => implode('; ', $style_parts)];
    }
    // React expects camelCase for standard properties, and keeps custom
    // properties as they are.
    $style = self::parseInlineStyle(implode('; ', $style_parts));
    $class_name = trim(implode(' ', $classes));
    return [
      'className' => $class_name === '' ? NULL : $class_name,
      'style' => $style === [] ? NULL : $style,
      'libraries' => \array_values(\array_unique($libraries)),
      'attributes' => $attributes,
    ];
  }

  /**
   * Resolves one option ID of a style to what it adds.
   *
   * @return array{0: ?string, 1: string, 2: array<string, string>}|null
   *   The attribute (NULL for inline declarations only), its value, and
   *   inline declarations. NULL when the option ID does not resolve.
   */
  private static function resolveValue(array $definition, string $selected): ?array {
    if (StyleValues::isCustom($selected)) {
      $parsed = isset($definition['custom']) ? StyleValues::parseCustom($selected, $definition['custom']) : NULL;
      if ($parsed === NULL) {
        return NULL;
      }
      return ['class', $definition['custom']['value'], [$definition['custom']['property'] => $parsed['css']]];
    }
    $option = $definition['options'][$selected] ?? NULL;
    if ($option === NULL) {
      return NULL;
    }
    if (($option['kind'] ?? 'option') === 'token' && isset($definition['tokens'])) {
      $value = $definition['tokens']['value'];
      // A dark color brings the library's classes for readable text.
      if (!empty($option['dark']) && $definition['tokens']['onDark'] !== '') {
        $value .= ' ' . $definition['tokens']['onDark'];
      }
      // Built from the brand kit color, never from the stored reference.
      // The color's value is the fallback where brand kit CSS is absent.
      $declaration = \sprintf('var(%s, %s)', $option['cssVariable'], $option['swatch']);
      return ['class', $value, [$definition['tokens']['property'] => $declaration]];
    }
    if ($option['attribute'] === 'style') {
      return [NULL, '', self::parseDeclarations($option['value'])];
    }
    return [$option['attribute'], trim($option['value']), []];
  }

  /**
   * Moves a resolved class value and its custom properties to a breakpoint.
   *
   * Each class goes through the style's pattern (`md:p-4` in Tailwind), and
   * each custom property gets the breakpoint as a suffix, so the base value
   * and the breakpoint's value can both be set inline:
   * `md:p-(--space-md)` with `--space-md: 2rem`.
   *
   * @param array<string, string> $declarations
   *
   * @return array{0: string, 1: array<string, string>}
   */
  public static function atBreakpoint(string $pattern, string $breakpoint, string $value, array $declarations): array {
    $moved = [];
    foreach ($declarations as $property => $declaration) {
      if (str_starts_with($property, '--')) {
        $value = (string) preg_replace('/(?<![\w-])' . preg_quote($property, '/') . '(?![\w-])/', $property . '-' . $breakpoint, $value);
        $property .= '-' . $breakpoint;
      }
      $moved[$property] = $declaration;
    }
    $classes = preg_split('/\s+/', trim($value), -1, PREG_SPLIT_NO_EMPTY) ?: [];
    $at = static fn (string $class): string => strtr($pattern, ['{breakpoint}' => $breakpoint, '{value}' => $class]);
    $value = implode(' ', \array_map($at, $classes));
    return [$value, $moved];
  }

  /**
   * Parses an inline style declaration list into a property map.
   *
   * Ponytail: splits on `;` and the first `:`, so a `;` inside `url()` or a
   * string breaks the declaration. Use a CSS parser if such values appear.
   *
   * @return array<string, string>
   */
  public static function parseInlineStyle(string $value): array {
    $parsed = [];
    foreach (self::parseDeclarations($value) as $property => $declaration) {
      // React expects camelCase for standard properties and keeps custom
      // properties as-is.
      if (!str_starts_with($property, '--')) {
        $property = lcfirst(str_replace(' ', '', ucwords(str_replace('-', ' ', strtolower($property)))));
      }
      $parsed[$property] = $declaration;
    }
    return $parsed;
  }

  /**
   * The custom properties a fixed option reads without a fallback.
   *
   * For `attribute: style`, the `var(--name)` references in its declaration
   * values. For classes, Tailwind's `(--name)` and `(type:--name)` shorthands
   * and `var(--name)` inside arbitrary values. A reference with a fallback,
   * such as `var(--name, 1rem)`, is skipped: it renders without the property.
   * Names may hold escaped characters, such as `--spacing-1\.5`; a reference
   * with any other character in its name is skipped. Other attributes read
   * none. drupal-canvas' `customPropertiesRead()` mirrors it.
   *
   * @param StyleOptionArray $option
   *
   * @return list<string>
   *
   * @see packages/drupal-canvas/src/styles.tsx
   */
  public static function customPropertiesRead(array $option): array {
    $text = match ($option['attribute']) {
      'style' => implode(';', self::parseDeclarations($option['value'])),
      'class' => $option['value'],
      default => '',
    };
    preg_match_all('/\((?:[a-z-]+:)?\s*+(--(?:[A-Za-z0-9_-]|\\\\.)++)\s*+\)/', $text, $matches);
    return \array_values(\array_unique($matches[1]));
  }

  /**
   * The custom properties fixed options read that nothing defines.
   *
   * Defined are `--name:` declarations in the CSS, the given properties (such
   * as brand kit color variables), properties any option sets inline or as a
   * Tailwind arbitrary property (`[--gap:2rem]`), since the option setting
   * one may be selected alongside the one reading it, and each style's token
   * and custom properties with their breakpoint forms. Names may hold escaped
   * characters, such as `--spacing-1\.5`. Best effort: CSS outside `$css`,
   * such as a theme's, is not seen. drupal-canvas'
   * `undefinedCustomProperties()` mirrors it, for the brand kit.
   *
   * @param array<string, StyleDefinitionArray> $definitions
   * @param string $css
   *   The compiled global CSS.
   * @param list<string> $defined
   *   Other defined properties, such as brand kit color variables.
   *
   * @return array<string, array<string, list<string>>>
   *   The undefined properties, keyed by style ID, then option ID. Styles and
   *   options reading none are omitted.
   *
   * @see packages/drupal-canvas/src/styles.tsx
   */
  public static function undefinedCustomProperties(array $definitions, string $css, array $defined): array {
    $defined = \array_fill_keys($defined, TRUE);
    preg_match_all('/(?<![\w-])(--(?:[A-Za-z0-9_-]|\\\\.)+)\s*:/', $css, $matches);
    $defined += \array_fill_keys($matches[1], TRUE);
    foreach ($definitions as $definition) {
      foreach ($definition['options'] as $option) {
        if ($option['attribute'] === 'style') {
          $defined += \array_fill_keys(\array_keys(self::parseDeclarations($option['value'])), TRUE);
        }
        elseif ($option['attribute'] === 'class') {
          preg_match_all('/\[(--(?:[A-Za-z0-9_-]|\\\\.)+):/', $option['value'], $matches);
          $defined += \array_fill_keys($matches[1], TRUE);
        }
      }
      foreach ([$definition['tokens']['property'] ?? NULL, $definition['custom']['property'] ?? NULL] as $property) {
        if ($property !== NULL) {
          $defined[$property] = TRUE;
          // @see ::atBreakpoint()
          foreach (\array_keys(self::BREAKPOINTS) as $breakpoint) {
            $defined["$property-$breakpoint"] = TRUE;
          }
        }
      }
    }
    $undefined = [];
    foreach ($definitions as $style_id => $definition) {
      foreach ($definition['options'] as $option_id => $option) {
        if ($option['kind'] !== 'option') {
          continue;
        }
        $missing = \array_values(\array_filter(self::customPropertiesRead($option), static fn (string $property): bool => !isset($defined[$property])));
        if ($missing !== []) {
          $undefined[$style_id][$option_id] = $missing;
        }
      }
    }
    return $undefined;
  }

  /**
   * Parses an inline style declaration list, keeping CSS property names.
   *
   * @return array<string, string>
   */
  private static function parseDeclarations(string $value): array {
    $parsed = [];
    foreach (explode(';', $value) as $declaration) {
      $parts = explode(':', $declaration, 2);
      if (\count($parts) !== 2 || trim($parts[0]) === '' || trim($parts[1]) === '') {
        continue;
      }
      $parsed[strtolower(trim($parts[0]))] = trim($parts[1]);
    }
    return $parsed;
  }

  /**
   * Cache tags for output of an instance with stored styles.
   *
   * @return list<string>
   */
  public function cacheTags(array $filtered): array {
    // Part keys (`part.style_id`) use the same library as the style.
    $used = \array_flip(\array_map(static fn (string|int $key): string => self::splitKey((string) $key)[1], \array_keys($filtered)));
    // Brand kit colors and their folders only matter to token-backed styles:
    // without one, editing a color must not invalidate this output.
    $available = $this->availableDefinitions();
    $uses_tokens = \array_filter(\array_keys($used), static fn (string $style_id): bool => ($available[$style_id]['tokens'] ?? NULL) !== NULL) !== [];
    // Whether stored styles render depends on the experimental setting, the
    // installed extensions, and the default theme, even when none render now.
    $color_tags = ['config:color_list', 'config:folder_list'];
    $tags = [
      ...\array_diff($this->definitionsCacheability()['tags'], $uses_tokens ? [] : $color_tags),
      'config:canvas.settings',
      'config:core.extension',
      'config:system.theme',
      self::BRAND_KIT_CACHE_TAG,
    ];
    if ($this->preview) {
      $tags[] = AutoSaveManager::CACHE_TAG;
    }
    foreach ($this->sourceDefinitions() as $style_id => $definition) {
      if (isset($used[$style_id]) && $definition['canvas_library'] !== NULL) {
        $tags[] = 'config:' . StyleLibrary::CONFIG_PREFIX . $definition['canvas_library'];
      }
    }
    return \array_values(\array_unique($tags));
  }

  /**
   * Cache tags and contexts for the list of available definitions.
   *
   * @return array{tags: list<string>, contexts: list<string>}
   */
  public function definitionsCacheability(): array {
    return [
      'tags' => [
        $this->source?->cacheTag() ?? 'style_plugin',
        'config:core.extension',
        'config:system.theme',
        'config:canvas.settings',
        // A new library can provide a stored style that did not render.
        'config:' . StyleLibrary::ENTITY_TYPE_ID . '_list',
        self::BRAND_KIT_CACHE_TAG,
        // Brand kit colors are options of token-backed styles.
        'config:color_list',
        'config:folder_list',
      ],
      'contexts' => ['languages:language_interface'],
    ];
  }

  /**
   * Clears cached definitions, for example after a library is saved.
   */
  public function clearCachedDefinitions(): void {
    $this->source?->clearCachedDefinitions();
    $this->discoveryCache->delete(self::EXTENSIONS_CACHE_ID);
    $this->reset();
  }

  /**
   * Canvas extensions to core styles, from `{provider}.canvas.styles.yml`.
   *
   * Core's style schema rejects unknown keys, so themes and modules declare
   * `tokens` and `custom` here, keyed by style ID. Later providers win, as in
   * core. Style libraries declare them on the style itself.
   *
   * @return array<string, array{tokens?: mixed, custom?: mixed, responsive?: mixed}>
   */
  public function extensionDeclarations(): array {
    if ($this->extensions !== NULL) {
      return $this->extensions;
    }
    if ($cached = $this->discoveryCache->get(self::EXTENSIONS_CACHE_ID)) {
      return $this->extensions = $cached->data;
    }
    $directories = $this->moduleHandler->getModuleDirectories() + $this->themeHandler->getThemeDirectories();
    $declarations = [];
    foreach ((new YamlDiscovery('canvas.styles', $directories))->findAll() as $styles) {
      foreach ((array) $styles as $style_id => $declaration) {
        if (\is_array($declaration)) {
          $keys = ['tokens' => TRUE, 'custom' => TRUE, 'responsive' => TRUE];
          $declarations[(string) $style_id] = \array_intersect_key($declaration, $keys);
        }
      }
    }
    // Installing or uninstalling an extension changes which files exist.
    $this->discoveryCache->set(self::EXTENSIONS_CACHE_ID, $declarations, Cache::PERMANENT, ['config:core.extension']);
    return $this->extensions = $declarations;
  }

  /**
   * Normalizes a `tokens` declaration, or NULL when it is unusable.
   *
   * @return array{type: string, folders: list<string>, value: string, onDark: string, property: string}|null
   */
  private static function normalizeTokens(mixed $tokens): ?array {
    if (!\is_array($tokens) || ($tokens['type'] ?? 'color') !== 'color') {
      return NULL;
    }
    $value = trim((string) ($tokens['value'] ?? ''));
    $property = (string) ($tokens['property'] ?? '');
    if ($value === '' || !preg_match(StyleValues::CUSTOM_PROPERTY_PATTERN, $property)) {
      return NULL;
    }
    return [
      'type' => 'color',
      'folders' => \array_values(\array_map('strval', (array) ($tokens['folders'] ?? []))),
      'value' => $value,
      'onDark' => trim((string) ($tokens['on_dark'] ?? '')),
      'property' => $property,
    ];
  }

  /**
   * One option per brand kit color the token source allows.
   *
   * @param array{type: string, folders: list<string>, value: string, onDark: string, property: string} $tokens
   *
   * @return array<string, StyleOptionArray>
   */
  private function tokenOptions(array $tokens): array {
    $folders = $this->colorFolders();
    $options = [];
    foreach ($this->entityTypeManager->getStorage(Color::ENTITY_TYPE_ID)->loadMultiple() as $color) {
      \assert($color instanceof Color);
      $folder = $folders[$color->id()] ?? NULL;
      if ($tokens['folders'] !== [] && !self::inFolders($folder, $tokens['folders'])) {
        continue;
      }
      // The variable name reaches markup, so it is checked again.
      if (!preg_match(Color::CSS_VARIABLE_PATTERN, $color->getCssVariable())) {
        continue;
      }
      $reference = Color::REFERENCE_PREFIX . $color->id();
      $options[$reference] = [
        'id' => $reference,
        'label' => $color->getName(),
        'originalLabel' => $color->getName(),
        'description' => $color->getDescription() ?? '',
        'value' => '',
        'attribute' => 'class',
        'status' => 'stable',
        'icon' => NULL,
        'kind' => 'token',
        'swatch' => ColorResolver::computeCssColorValue($color->getValue()),
        'dark' => self::isDark($color->getValue()),
        'cssVariable' => $color->getCssVariable(),
        'folder' => $folder,
      ];
    }
    return $options;
  }

  /**
   * Whether white text contrasts more than black text on a color.
   *
   * Uses WCAG relative luminance. Transparency is ignored.
   *
   * @param array{colorSpace: string, components: list<float>, alpha: float|null, hex: string|null} $value
   */
  public static function isDark(array $value): bool {
    [$a, $b, $c] = $value['components'] + [0.0, 0.0, 0.0];
    $rgb = [$a, $b, $c];
    if ($value['colorSpace'] === 'hsl') {
      $s = $b / 100;
      $l = $c / 100;
      $k = static fn (int $n): float => fmod($n + $a / 30, 12);
      $m = $s * min($l, 1 - $l);
      $rgb = \array_map(static fn (int $n): float => $l - $m * max(-1, min($k($n) - 3, 9 - $k($n), 1)), [0, 8, 4]);
    }
    $linear = \array_map(static fn (float $v): float => $v <= 0.04045 ? $v / 12.92 : (($v + 0.055) / 1.055) ** 2.4, $rgb);
    $luminance = 0.2126 * $linear[0] + 0.7152 * $linear[1] + 0.0722 * $linear[2];
    // Contrast with white beats contrast with black below about 0.18.
    return 1.05 / ($luminance + 0.05) > ($luminance + 0.05) / 0.05;
  }

  /**
   * Color folder names, keyed by color ID.
   *
   * @return array<string, string>
   */
  private function colorFolders(): array {
    $names = [];
    foreach ($this->entityTypeManager->getStorage(Folder::ENTITY_TYPE_ID)->loadByProperties(['configEntityTypeId' => Color::ENTITY_TYPE_ID]) as $folder) {
      \assert($folder instanceof Folder);
      foreach ($folder->get('items') as $item) {
        $names[(string) $item] = (string) $folder->get('name');
      }
    }
    return $names;
  }

  /**
   * Whether a folder name is in a list of names, case-insensitively.
   *
   * @param list<string> $names
   */
  private static function inFolders(?string $folder, array $names): bool {
    return $folder !== NULL && \in_array(mb_strtolower($folder), \array_map('mb_strtolower', $names), TRUE);
  }

  /**
   * The style definition a component may use for one selection key.
   *
   * This is the ::definitions() entry for the key's style, narrowed by the
   * component's limit for that key, as the Style tab narrows it: `options`
   * keeps only the options allowed here, `fallbacks` only those that point at
   * one of them, and `custom` is NULL when custom values are not allowed here.
   * It does not check permissions.
   *
   * For the `ai` audience, the brand kit's `ai: false` also drops the style,
   * and its `ai_hidden` drops those options. They stay valid for storage and
   * rendering: ::degraded() does not report them.
   *
   * It reads ::definitions(), so it follows the caller's brand kit mode: the
   * published brand kit, or the draft inside ::runInPreview().
   *
   * @param \Drupal\canvas\Entity\ComponentInterface $component
   *   The component, at the version whose settings apply.
   * @param string $key
   *   A selection key: a style ID, or `part.style_id`.
   * @param 'editor'|'ai' $audience
   *   Who picks: an editor in the Style tab, or the AI assistant.
   *
   * @return StyleDefinitionArray|null
   *   NULL when styles are inactive, the component does not accept the key,
   *   the brand kit does not offer the style (to this audience), or the
   *   component's limit leaves no option and no custom value.
   *
   * @internal
   *   For the AI assistant's tools until a second consumer exists.
   */
  public function offeredFor(ComponentInterface $component, string $key, string $audience = 'editor'): ?array {
    if (!$this->isActive()) {
      return NULL;
    }
    $style_id = $this->acceptedKeys($component)[$key] ?? NULL;
    $definition = $style_id === NULL ? NULL : ($this->definitions()[$style_id] ?? NULL);
    if ($definition === NULL) {
      return NULL;
    }
    if ($audience === 'ai') {
      $entry = $this->brandKitStyles()[$style_id] ?? [];
      if (($entry['ai'] ?? TRUE) === FALSE) {
        return NULL;
      }
      $definition['options'] = \array_diff_key($definition['options'], \array_flip($entry['ai_hidden'] ?? []));
    }
    $limit = self::limitFor($component, $key);
    $definition['options'] = \array_filter($definition['options'], static fn (array $option): bool => self::allowedHere($option, $limit));
    $definition['fallbacks'] = \array_filter($definition['fallbacks'], static fn (string $to): bool => isset($definition['options'][$to]));
    if (!self::customAllowed($definition, $limit)) {
      $definition['custom'] = NULL;
    }
    return $definition['options'] === [] && $definition['custom'] === NULL ? NULL : $definition;
  }

  /**
   * A component's per-style limits, from its `style_limits` setting.
   *
   * @return array<string, StyleLimits>
   */
  public static function limitsFor(ComponentInterface $component): array {
    return StyleDeclaration::limits($component);
  }

  /**
   * The limit for a selection key: the root's, or its part's.
   *
   * @return StyleLimits|null
   */
  public static function limitFor(ComponentInterface $component, string $key): ?array {
    [$part, $style_id] = self::splitKey($key);
    return StyleDeclaration::limits($component, $part)[$style_id] ?? NULL;
  }

  /**
   * Whether a component's limit for a style allows an option.
   *
   * A limit narrows only what it names: `options` for fixed options,
   * `folders` and `colors` (by name) for brand kit colors.
   *
   * @param StyleOptionArray $option
   * @param StyleLimits|null $limit
   */
  private static function allowedHere(array $option, ?array $limit): bool {
    if ($limit === NULL) {
      return TRUE;
    }
    if ($option['kind'] === 'token') {
      $folders = $limit['folders'] ?? NULL;
      $colors = $limit['colors'] ?? NULL;
      if ($folders === NULL && $colors === NULL) {
        return TRUE;
      }
      return self::inFolders($option['folder'], $folders ?? [])
        || \in_array(mb_strtolower($option['label']), \array_map('mb_strtolower', $colors ?? []), TRUE);
    }
    return !isset($limit['options']) || \in_array($option['id'], $limit['options'], TRUE);
  }

  /**
   * Whether custom values are allowed for a style on a component.
   *
   * @param StyleDefinitionArray $definition
   * @param StyleLimits|null $limit
   */
  private static function customAllowed(array $definition, ?array $limit): bool {
    return $definition['custom'] !== NULL && ($limit['custom'] ?? TRUE) !== FALSE;
  }

  /**
   * Lists style IDs that more than one extension defines.
   *
   * Core keeps one definition per ID and silently replaces earlier ones
   * (modules first, then themes), so the losing definition never reaches
   * Canvas. Data health reports these.
   *
   * @return array<string, array{providers: list<string>, kept: string}>
   *   Keyed by style ID.
   */
  public function duplicateDefinitions(): array {
    if ($this->source === NULL) {
      return [];
    }
    $directories = $this->moduleHandler->getModuleDirectories() + $this->themeHandler->getThemeDirectories();
    $providers = [];
    foreach (self::DISCOVERY_NAMES as $name) {
      // The raw per-provider files, before they are flattened by ID.
      foreach ((new YamlDiscovery($name, $directories))->findAll() as $provider => $definitions) {
        foreach (\array_keys((array) $definitions) as $id) {
          $providers[(string) $id][] = (string) $provider;
        }
      }
    }
    $kept = $this->sourceDefinitions();
    $duplicates = [];
    foreach ($providers as $id => $list) {
      $list = \array_values(\array_unique($list));
      if (\count($list) > 1) {
        $duplicates[$id] = [
          'providers' => $list,
          'kept' => isset($kept[$id]) ? $kept[$id]['provider'] : (string) \end($list),
        ];
      }
    }
    return $duplicates;
  }

  /**
   * @return list<string>
   */
  private function defaultThemeWithBaseThemes(): array {
    $default = (string) $this->configFactory->get('system.theme')->get('default');
    $themes = $this->themeHandler->listInfo();
    if (!isset($themes[$default])) {
      return [];
    }
    // @phpstan-ignore property.notFound
    $base_themes = (array) ($themes[$default]->base_themes ?? []);
    return [...\array_map('strval', \array_keys($base_themes)), $default];
  }

}
