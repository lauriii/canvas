<?php

declare(strict_types=1);

namespace Drupal\canvas\DesignToken;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\Entity\BrandKit;
use Drupal\canvas\Entity\Color;
use Drupal\canvas\Entity\StagedConfigUpdate;
use Drupal\canvas\Plugin\ConfigAction\DesignTokenValue;
use Drupal\Component\Plugin\PluginManagerInterface;
use Drupal\Core\Cache\Cache;
use Drupal\Core\Cache\CacheTagsChecksumInterface;
use Drupal\Core\Cache\RefinableCacheableDependencyInterface;
use Drupal\Core\Config\ConfigCrudEvent;
use Drupal\Core\Config\ConfigEvents;
use Drupal\Core\Config\ConfigFactoryInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Extension\ModuleExtensionList;
use Drupal\Core\Extension\ModuleHandlerInterface;
use Drupal\Core\Extension\ModuleUninstallValidatorInterface;
use Drupal\Core\Extension\ThemeHandlerInterface;
use Drupal\Core\Lock\LockBackendInterface;
use Drupal\Core\State\StateInterface;
use Drupal\Core\StringTranslation\StringTranslationTrait;
use Drupal\Core\Theme\DesignToken\DesignToken as DesignTokenDefinition;
use Drupal\Core\Theme\DesignToken\Group;
use Drupal\Core\Theme\Entity\DesignToken;
use Drupal\Core\Utility\Error;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\EventDispatcher\EventSubscriberInterface;

/**
 * The only Canvas class that calls core's design token API.
 *
 * Core's design token classes are `@internal` and experimental. Keeping every
 * call in this one class isolates Canvas from changes to them.
 *
 * Theme tokens are the definitions of the default theme, its base themes and
 * enabled modules, of the types Canvas can edit. Site builders override their
 * `:root` value; overrides are core `design_token` config entities.
 *
 * The feature is opt-in: it is active only when core has the API, a `color`
 * value plugin exists (core's or Canvas's polyfill), and the
 * `canvas.settings:experimental_design_tokens` setting is on.
 *
 * Also:
 * - invalidates caches and regenerates the brand kit stylesheet when the
 *   setting changes (config save event), and
 * - blocks uninstalling Canvas while `color` tokens depend on the polyfill.
 *
 * @internal
 */
final class BrandKitTokens implements EventSubscriberInterface, ModuleUninstallValidatorInterface {

  use StringTranslationTrait;

  public const string SETTING = 'experimental_design_tokens';

  /**
   * Invalidated whenever the setting changes.
   */
  public const string MODE_CACHE_TAG = 'canvas_design_tokens_mode';

  public const string STAGED_ID_PREFIX = 'canvas_design_token__';

  public const string CONFIG_ACTION = 'canvasDesignTokenValue';

  /**
   * The token types Canvas lists: every type core can serialize, plus color.
   */
  public const array TYPES = ['color', 'fontFamily', 'fontWeight', 'dimension', 'number', 'typography'];

  /**
   * The `core.design_token.*:path` pattern.
   */
  private const string STORABLE_PATH = '/^[a-z0-9_\s\-\.]+$/';

  private const string ROOT = ':root';

  /**
   * Values site builders added in the brand kit, declared by Canvas.
   */
  public const string SITE_CONFIG = 'canvas.site_design_tokens';

  /**
   * Token paths in the raw `tokens.yml` trees of the last discovery.
   */
  private const string RAW_PATHS_STATE = 'canvas.design_token_raw_paths';

  /**
   * The types site builders can add. Colors are site colors.
   */
  public const array SITE_TYPES = ['fontFamily', 'fontWeight', 'dimension', 'number', 'typography'];

  /**
   * A site-defined path: a group and a name, lowercase, dot-separated.
   */
  private const string SITE_PATH = '/^[a-z][a-z0-9_-]*(\.[a-z0-9][a-z0-9_-]*)+$/';

  /**
   * @var array<string, \Drupal\Core\Theme\DesignToken\DesignToken>|null
   */
  private ?array $listed = NULL;

  /**
   * @var array<string, \Drupal\Core\Theme\Entity\DesignToken>|null
   */
  private ?array $byPath = NULL;

  /**
   * Drafts, with the auto-save checksum they were read at.
   *
   * @var array{checksum: string, values: array<string, array{value: mixed, base: mixed}>}|null
   */
  private ?array $staged = NULL;

  public function __construct(
    private readonly EntityTypeManagerInterface $entityTypeManager,
    private readonly ConfigFactoryInterface $configFactory,
    private readonly ThemeHandlerInterface $themeHandler,
    private readonly ModuleHandlerInterface $moduleHandler,
    private readonly ModuleExtensionList $moduleExtensionList,
    private readonly AutoSaveManager $autoSaveManager,
    private readonly StateInterface $state,
    #[Autowire(service: 'lock')]
    private readonly LockBackendInterface $lock,
    #[Autowire(service: 'cache_tags.invalidator.checksum')]
    private readonly CacheTagsChecksumInterface $checksum,
    #[Autowire(service: 'logger.channel.canvas')]
    private readonly LoggerInterface $logger,
    // Core's design token plugin managers exist only on core 11.5 or later.
    private readonly ?PluginManagerInterface $designTokenManager = NULL,
    private readonly ?PluginManagerInterface $designTokenValueManager = NULL,
  ) {}

  /**
   * Core's value plugin manager, or NULL on core versions without the API.
   */
  private function valueManager(): ?PluginManagerInterface {
    return $this->designTokenValueManager;
  }

  /**
   * Whether core has the design token API and a `color` value type.
   */
  public function isAvailable(): bool {
    return $this->entityTypeManager->hasDefinition('design_token')
      && ($this->valueManager()?->hasDefinition('color') ?? FALSE);
  }

  /**
   * Whether the site opted in, and the API is available.
   */
  public function isEnabled(): bool {
    return $this->isAvailable() && (bool) $this->configFactory->get('canvas.settings')->get(self::SETTING);
  }

  /**
   * Turns the feature on or off. Deletes nothing.
   */
  public function setEnabled(bool $enabled): void {
    $this->configFactory->getEditable('canvas.settings')->set(self::SETTING, $enabled)->save();
  }

  /**
   * Resets the per-request caches. Called by the `design_token` hooks.
   */
  public function resetIndex(): void {
    $this->listed = NULL;
    $this->byPath = NULL;
    $this->staged = NULL;
  }

  /**
   * The entity ID for a token path. Depends on the path alone.
   *
   * The path is lowercased, `.` becomes `__` and anything else outside
   * `[a-z0-9_]` becomes `_`. When that loses information, a hash of the path
   * is appended.
   */
  public static function entityId(string $path): string {
    $id = (string) \preg_replace('/[^a-z0-9_]/', '_', \strtr(\strtolower($path), ['.' => '__']));
    // `core.design_token.` + ID must fit ConfigEntityStorage::MAX_ID_LENGTH.
    $max = 166 - \strlen('core.design_token.');
    if (\preg_match('/[^a-z0-9.]/', $path) || \str_contains($path, '__') || \strlen($id) > $max) {
      $id = \substr($id, 0, $max - 9) . '_' . \substr(\hash('sha256', $path), 0, 8);
    }
    return $id;
  }

  /**
   * The ID of the staged config update holding a token's draft.
   *
   * Fixed length, so the auto-save key always fits `key_value.name`.
   */
  public static function stagedUpdateId(string $path): string {
    return self::STAGED_ID_PREFIX . \substr(\hash('sha256', $path), 0, 16);
  }

  /**
   * The CSS variable for a path, by core's rule.
   *
   * @see \Drupal\Core\Theme\Entity\DesignToken::getCssVariableName()
   */
  public static function cssVariable(string $path): string {
    return '--' . \strtr($path, ['_' => '-', ' ' => '-', '.' => '-']);
  }

  private static function lastSegment(string $path): string {
    $segments = \explode('.', $path);
    return $segments[\count($segments) - 1];
  }

  public static function isStorablePath(string $path): bool {
    return (bool) \preg_match(self::STORABLE_PATH, $path);
  }

  /**
   * Display name for a path segment: short or numbered ones stay verbatim.
   */
  public static function displayName(string $segment): string {
    if (\strlen($segment) <= 3 || \preg_match('/\d/', $segment)) {
      return $segment;
    }
    $words = \strtolower((string) \preg_replace(['/([a-z])([A-Z])/', '/[-_\s]+/'], ['$1 $2', ' '], $segment));
    return \ucfirst(\trim($words));
  }

  /**
   * The listed definitions, keyed by path, in display order.
   *
   * @return array<string, \Drupal\Core\Theme\DesignToken\DesignToken>
   */
  private function listedDefinitions(): array {
    if ($this->listed !== NULL) {
      return $this->listed;
    }
    $this->listed = [];
    if (!$this->isAvailable()) {
      return $this->listed;
    }
    $providers = $this->providerOrder();
    $by_provider = \array_fill_keys(\array_keys($providers), []);
    foreach ($this->allDefinitions() as $definition) {
      if (isset($by_provider[$definition->getProvider()]) && \in_array($definition->getType(), self::TYPES, TRUE)) {
        $by_provider[$definition->getProvider()][$definition->getPath()] = $definition;
      }
    }
    foreach ($by_provider as $definitions) {
      $this->listed += $definitions;
    }
    return $this->listed;
  }

  /**
   * @return array<string, \Drupal\Core\Theme\DesignToken\DesignToken>
   */
  private function allDefinitions(): array {
    return \array_filter($this->designTokenManager?->getDefinitions() ?? [], static fn ($d): bool => $d instanceof DesignTokenDefinition);
  }

  /**
   * Listed providers: the default theme, its base themes, then modules.
   *
   * @return array<string, array{type: 'theme'|'module'|'site', name: string, label: string}>
   */
  private function providerOrder(): array {
    $providers = [];
    $default = (string) $this->configFactory->get('system.theme')->get('default');
    $themes = $this->themeHandler->listInfo();
    // The default theme, then its base themes, nearest first.
    for ($theme = $default; \is_string($theme) && isset($themes[$theme]); $theme = $themes[$theme]->info['base theme'] ?? NULL) {
      $providers[$theme] = ['type' => 'theme', 'name' => $theme, 'label' => $this->themeHandler->getName($theme)];
    }
    $modules = \array_map('strval', \array_keys($this->moduleHandler->getModuleList()));
    \sort($modules);
    // Values added in the brand kit are declared by Canvas.
    $providers['canvas'] ??= ['type' => 'site', 'name' => 'canvas', 'label' => (string) $this->t('Site')];
    foreach ($modules as $module) {
      $providers[$module] ??= [
        'type' => 'module',
        'name' => $module,
        'label' => $this->moduleExtensionList->getName($module),
      ];
    }
    return $providers;
  }

  /**
   * Every `design_token` entity, keyed by path.
   *
   * Entities are emitted in ID order, so when two share a path the last one
   * by ID wins in CSS, and here.
   *
   * @return array<string, \Drupal\Core\Theme\Entity\DesignToken>
   */
  private function entitiesByPath(): array {
    if ($this->byPath === NULL) {
      $this->byPath = [];
      foreach ($this->loadEntities() as $entity) {
        $this->byPath[$entity->get('path')] = $entity;
      }
    }
    return $this->byPath;
  }

  /**
   * @return array<string, \Drupal\Core\Theme\Entity\DesignToken>
   */
  private function loadEntities(): array {
    if (!$this->isAvailable()) {
      return [];
    }
    $entities = $this->entityTypeManager->getStorage('design_token')->loadMultiple();
    \ksort($entities);
    /** @var array<string, \Drupal\Core\Theme\Entity\DesignToken> $entities */
    return $entities;
  }

  public function findByPath(string $path): ?DesignToken {
    return $this->entitiesByPath()[$path] ?? NULL;
  }

  private static function isManaged(DesignToken $entity): bool {
    return (bool) $entity->getThirdPartySetting('canvas', 'managed', FALSE);
  }

  /**
   * @return array<string, mixed>
   */
  private static function scopes(DesignToken $entity): array {
    return $entity->get('scopes') ?? [];
  }

  /**
   * The published `:root` value of a token, in stored form, or NULL.
   */
  public function publishedValue(string $path): mixed {
    $entity = $this->findByPath($path);
    if ($entity === NULL) {
      return NULL;
    }
    $definition = $this->listedDefinitions()[$path] ?? NULL;
    if ($definition !== NULL && $definition->getType() !== $entity->get('type')) {
      return NULL;
    }
    $value = self::scopes($entity)[self::ROOT] ?? NULL;
    return $value === NULL ? NULL : TokenValue::normalize($entity->get('type'), $value);
  }

  /**
   * Whether an unlisted token may be reset: only Canvas's own override.
   *
   * Overrides left behind after a theme switch, or after the theme stopped
   * declaring the path, can only be reset. No other value can be written.
   */
  public function isResettableUnlisted(string $path, string $type): bool {
    $entity = $this->findByPath($path);
    return $this->listedType($path) === NULL
      && $entity !== NULL
      && self::isManaged($entity)
      && $entity->get('type') === $type
      && \array_key_exists(self::ROOT, self::scopes($entity));
  }

  /**
   * The type of a listed token, or NULL when the path is not listed.
   */
  public function listedType(string $path): ?string {
    return ($this->listedDefinitions()[$path] ?? NULL)?->getType();
  }

  /**
   * Theme tokens for the brand kit client representation.
   *
   * Listed definitions first, in display order, then "Other values": entities
   * whose path matches no listed definition.
   *
   * @return list<array<string, mixed>>
   *   `BrandKitThemeToken` items; see openapi.yml.
   */
  public function themeTokens(): array {
    if (!$this->isAvailable()) {
      return [];
    }
    $enabled = $this->isEnabled();
    $providers = $this->providerOrder();
    $entities = $this->entitiesByPath();
    $drafts = $this->stagedValues();
    $site = $this->siteDeclarations();
    $tokens = [];

    foreach ($this->listedDefinitions() as $path => $definition) {
      if ($this->isAbandoned($path)) {
        continue;
      }
      $type = (string) $definition->getType();
      $entity = $entities[$path] ?? NULL;
      $declared = TokenValue::normalize($type, $definition->value->toDtcg());
      $published = $enabled ? $this->publishedValue($path) : NULL;
      $segments = \explode('.', $path);
      \array_pop($segments);
      // A site-defined value has no default: its value is the site's own.
      $site_defined = isset($site[$path]);
      $tokens[] = self::token($path, $type, $published ?? $declared, $site_defined ? NULL : $declared, !$site_defined && $published !== NULL, $drafts[$path] ?? NULL) + [
        'siteDefined' => $site_defined,
        // Added in the brand kit, and not published yet.
        'isNew' => $site_defined && $entity === NULL,
        'name' => self::displayName($definition->name),
        'description' => $definition->description ? (string) $definition->description : NULL,
        'provider' => $providers[$definition->getProvider()],
        'groupPath' => $segments,
        'editable' => self::isStorablePath($path),
        'resettable' => !$site_defined && $published !== NULL && $entity !== NULL && (self::isManaged($entity) || \count(self::scopes($entity)) > 1),
        'reason' => self::isStorablePath($path) ? NULL : (string) $this->t("The theme's name for this value can't be saved yet."),
      ];
    }

    $all = $this->allDefinitions();
    $all_paths = \array_map(static fn (DesignTokenDefinition $d): string => $d->getPath(), $all);
    foreach ($entities as $path => $entity) {
      if (isset($this->listedDefinitions()[$path])) {
        continue;
      }
      $type = (string) $entity->get('type');
      $root = self::scopes($entity)[self::ROOT] ?? NULL;
      $value = $root === NULL ? NULL : TokenValue::normalize($type, $root);
      $reason = match (TRUE) {
        \in_array($path, $all_paths, TRUE) => $this->t('From a theme that is not the default'),
        !self::isManaged($entity) => $this->t('Set by another module'),
        default => $this->t('No longer defined by the theme'),
      };
      // Overrides of "Other values" take effect only while the feature is on.
      $tokens[] = self::token($path, $type, $value, NULL, $enabled && $value !== NULL, $drafts[$path] ?? NULL) + [
        'siteDefined' => FALSE,
        'isNew' => FALSE,
        'name' => self::displayName(self::lastSegment($path)),
        'description' => NULL,
        'provider' => NULL,
        'groupPath' => [],
        'editable' => FALSE,
        'resettable' => $enabled && $this->isResettableUnlisted($path, $type),
        'reason' => (string) $reason,
      ];
    }
    return $tokens;
  }

  /**
   * @param array{value: mixed}|null $draft
   *
   * @return array<string, mixed>
   */
  private static function token(string $path, string $type, mixed $value, mixed $declared, bool $overridden, ?array $draft): array {
    $token = [
      'path' => $path,
      'reference' => '{' . $path . '}',
      'cssVariable' => self::cssVariable($path),
      'type' => $type,
      'value' => $value,
      'declaredValue' => $declared,
      'overridden' => $overridden,
      'draft' => $draft === NULL ? NULL : ['value' => $draft['value']],
    ];
    if ($type === 'color') {
      $token['displayFormat'] = NULL;
    }
    return $token;
  }

  /**
   * The groups that contain listed tokens, ancestors included, in order.
   *
   * @return list<array{provider: string, path: list<string>, name: string, description: string|null}>
   */
  public function themeTokenGroups(): array {
    $groups = [];
    foreach ($this->listedDefinitions() as $definition) {
      $chain = [];
      for ($group = $definition->parent; $group instanceof Group; $group = $group->parent) {
        \array_unshift($chain, $group);
      }
      foreach ($chain as $group) {
        $key = $definition->getProvider() . ':' . $group->getPath();
        $groups[$key] ??= [
          'provider' => $definition->getProvider(),
          'path' => \explode('.', $group->getPath()),
          'name' => self::displayName($group->name),
          'description' => $group->description ? (string) $group->description : NULL,
        ];
      }
    }
    return \array_values($groups);
  }

  /**
   * Counts for the enable confirmation, or NULL unless off and available.
   *
   * @return array{otherModuleValues: int, collidingSiteColors: int}|null
   */
  public function enableImpact(): ?array {
    if (!$this->isAvailable() || $this->isEnabled()) {
      return NULL;
    }
    $other = \array_filter($this->loadEntities(), static fn (DesignToken $e): bool => !self::isManaged($e));
    return [
      'otherModuleValues' => \count($other),
      'collidingSiteColors' => \count($this->collidingSiteColors()),
    ];
  }

  /**
   * Site colors whose CSS variable equals a listed token's variable.
   *
   * @return array<string, string>
   *   Token paths, keyed by site color UUID.
   */
  public function collidingSiteColors(): array {
    $variables = [];
    foreach (\array_keys($this->listedDefinitions()) as $path) {
      $variables[self::cssVariable($path)] = $path;
    }
    $colliding = [];
    foreach ($this->entityTypeManager->getStorage(Color::ENTITY_TYPE_ID)->loadMultiple() as $color) {
      \assert($color instanceof Color);
      if (isset($variables[$color->getCssVariable()])) {
        $colliding[(string) $color->id()] = $variables[$color->getCssVariable()];
      }
    }
    return $colliding;
  }

  /**
   * Adds the cacheability every theme token listing or resolution depends on.
   */
  public static function addCacheability(RefinableCacheableDependencyInterface $cacheability): void {
    $cacheability->addCacheTags([
      self::MODE_CACHE_TAG,
      'design_token',
      'config:design_token_list',
      'config:core.extension',
      'config:system.theme',
      'config:' . self::SITE_CONFIG,
    ]);
  }

  /**
   * Pending drafts, keyed by path. Empty while the feature is off.
   *
   * @return array<string, array{value: mixed, base: mixed}>
   */
  public function stagedValues(): array {
    return $this->isEnabled() ? $this->allStagedValues() : [];
  }

  /**
   * Pending drafts, keyed by path, also while the feature is off.
   *
   * @return array<string, array{value: mixed, base: mixed}>
   */
  private function allStagedValues(): array {
    // Every auto-save write invalidates this tag: its checksum says when the
    // list must be scanned again, so a form with many design value widgets
    // scans it once.
    $checksum = (string) $this->checksum->getCurrentChecksum([AutoSaveManager::CACHE_TAG]);
    if ($this->staged !== NULL && $this->staged['checksum'] === $checksum) {
      return $this->staged['values'];
    }
    $prefix = StagedConfigUpdate::ENTITY_TYPE_ID . ':' . self::STAGED_ID_PREFIX;
    $values = [];
    // ponytail: scans the auto-save list; add a prefix query if it grows large.
    foreach ($this->autoSaveManager->getAllAutoSaveList(with_entities: FALSE, with_conflicts: FALSE) as $key => $entry) {
      if (!\str_starts_with((string) $key, $prefix)) {
        continue;
      }
      foreach ($entry['data']['actions'] ?? [] as $action) {
        if (($action['name'] ?? NULL) === self::CONFIG_ACTION && isset($action['input']['path'])) {
          $values[$action['input']['path']] = [
            'value' => $action['input']['value'] ?? NULL,
            'base' => $action['input']['base'] ?? NULL,
          ];
        }
      }
    }
    $this->staged = ['checksum' => $checksum, 'values' => $values];
    return $values;
  }

  /**
   * The label of a token's draft: "Design values: Provider / Group / Name".
   */
  public function draftLabel(string $path): string {
    $definition = $this->listedDefinitions()[$path] ?? NULL;
    $parts = [];
    if ($definition !== NULL) {
      $parts[] = $this->providerOrder()[$definition->getProvider()]['label'] ?? $definition->getProvider();
      for ($group = $definition->parent; $group instanceof Group; $group = $group->parent) {
        \array_splice($parts, 1, 0, [self::displayName($group->name)]);
      }
    }
    $parts[] = self::tokenName($path);
    return 'Design values: ' . \implode(' / ', $parts);
  }

  /**
   * Validates a `:root` value for a token, including core's config schema.
   *
   * @return array{0: mixed, 1: array<string, string>}
   *   The normalized value and errors, as TokenValue::validate() returns them.
   */
  public function validateRootValue(string $path, string $type, mixed $value): array {
    [$normalized, $errors] = TokenValue::validate($type, $value);
    if ($errors !== [] || !$this->isAvailable()) {
      return [$normalized, $errors];
    }
    $existing = $this->findByPath($path);
    $scopes = ($existing ? self::scopes($existing) : []);
    $scopes[self::ROOT] = $normalized;
    $unsaved = $this->entityTypeManager->getStorage('design_token')->create([
      'id' => $existing?->id() ?? self::entityId($path),
      'path' => $path,
      'type' => $type,
      'scopes' => $scopes,
    ]);
    foreach ($unsaved->getTypedData()->validate() as $violation) {
      $property = (string) \preg_replace('/^scopes\.:root\.?/', '', $violation->getPropertyPath());
      $errors[$property] = (string) $violation->getMessage();
    }
    return [$normalized, $errors];
  }

  /**
   * Sets the `:root` value of a token, creating a managed entity if needed.
   *
   * Other scopes are preserved. Callers must have checked access.
   *
   * @throws \InvalidArgumentException
   *   When the value is invalid, or the path has no known type.
   */
  public function setRootValue(string $path, mixed $value, ?string $type = NULL): void {
    $entity = $this->findByPath($path);
    $type = $this->listedType($path) ?? $entity?->get('type') ?? $type;
    if ($type === NULL || !self::isStorablePath($path)) {
      throw new \InvalidArgumentException(\sprintf('The design token "%s" cannot be set.', $path));
    }
    if ($entity !== NULL && $entity->get('type') !== $type) {
      // `type` is immutable. Only an entity Canvas owns outright may be
      // replaced; its old value is dropped.
      if (!self::isManaged($entity) || \array_keys(self::scopes($entity)) !== [self::ROOT]) {
        throw new \InvalidArgumentException(\sprintf('The design token "%s" has another type.', $path));
      }
      $entity->delete();
      $entity = NULL;
    }
    [$normalized, $errors] = $this->validateRootValue($path, $type, $value);
    if ($errors !== []) {
      throw new \InvalidArgumentException(\sprintf('Invalid value for "%s": %s', $path, \implode(' ', $errors)));
    }
    if ($entity === NULL) {
      $entity = $this->entityTypeManager->getStorage('design_token')->create([
        'id' => self::entityId($path),
        'path' => $path,
        'type' => $type,
        'scopes' => [],
      ]);
      \assert($entity instanceof DesignToken);
      $entity->setThirdPartySetting('canvas', 'managed', TRUE);
    }
    $scopes = self::scopes($entity);
    $scopes[self::ROOT] = $normalized;
    $entity->set('scopes', $scopes)->save();
    $this->resetIndex();
  }

  /**
   * Removes the `:root` value of a token.
   *
   * A Canvas-managed entity with no other scope is deleted. Any other entity
   * keeps its other scopes, and is never deleted.
   */
  public function resetRootValue(string $path): void {
    $entity = $this->findByPath($path);
    if ($entity === NULL || !\array_key_exists(self::ROOT, self::scopes($entity))) {
      return;
    }
    $scopes = self::scopes($entity);
    unset($scopes[self::ROOT]);
    if ($scopes === [] && self::isManaged($entity)) {
      $entity->delete();
      $this->resetIndex();
      return;
    }
    // Core's LazyPluginCollection::removeInstanceId() keeps the removed
    // scope's configuration, which preSave() writes back. Saving while
    // syncing skips both the collection and that write-back.
    // @todo Remove once core fixes LazyPluginCollection::removeInstanceId().
    $entity->setSyncing(TRUE);
    try {
      $entity->set('scopes', $scopes)->save();
    }
    finally {
      $entity->setSyncing(FALSE);
      $this->entityTypeManager->getStorage('design_token')->resetCache([(string) $entity->id()]);
      $this->resetIndex();
    }
  }

  /**
   * Values added in the brand kit: type and value at creation, by path.
   *
   * A path a theme or module declares too is theirs: their declaration wins,
   * and a published site value becomes an override of it.
   *
   * @return array<string, array{type: string, value: mixed}>
   */
  public function siteDeclarations(): array {
    $declared_elsewhere = $this->state->get(self::RAW_PATHS_STATE, []);
    $declarations = [];
    foreach ($this->configFactory->get(self::SITE_CONFIG)->get('tokens') ?? [] as $item) {
      if (!isset($declared_elsewhere[$item['path']])) {
        $declarations[$item['path']] = ['type' => $item['type'], 'value' => $item['value']];
      }
    }
    return $declarations;
  }

  /**
   * Token paths in raw `tokens.yml` trees, with their provider.
   *
   * Core drops a token it cannot read (an alias, a missing or unknown
   * `$type`, a malformed value) without a message. Comparing these paths with
   * core's definitions finds them.
   *
   * @param array<string, array<string, mixed>> $definitions
   *   Raw definitions, keyed by top-level key, as the alter hook gets them.
   *
   * @return array<string, string>
   *   Providers, keyed by path.
   */
  public static function rawTokenPaths(array $definitions): array {
    $paths = [];
    $walk = static function (array $node, string $path, string $provider) use (&$walk, &$paths): void {
      if (\array_key_exists('$value', $node)) {
        $paths[$path] = $provider;
        return;
      }
      foreach ($node as $key => $child) {
        if (\is_array($child) && !\str_starts_with((string) $key, '$')) {
          $walk($child, "$path.$key", $provider);
        }
      }
    };
    foreach ($definitions as $root => $tree) {
      $provider = (string) ($tree['provider'] ?? '');
      unset($tree['id'], $tree['provider']);
      $walk($tree, (string) $root, $provider);
    }
    return $paths;
  }

  /**
   * Records the raw token paths of a discovery, for ::unusableTokens().
   *
   * @param array<string, array<string, mixed>> $definitions
   *   Raw definitions, as hook_design_token_info_alter() gets them.
   */
  public function recordRawTokenPaths(array $definitions): void {
    $raw = self::rawTokenPaths($definitions);
    if ($this->state->get(self::RAW_PATHS_STATE) !== $raw) {
      $this->state->set(self::RAW_PATHS_STATE, $raw);
    }
  }

  /**
   * Declared values the brand kit cannot use, with why, for theme authors.
   *
   * @return array<string, string>
   *   Reasons, keyed by path.
   */
  public function unusableTokens(): array {
    $providers = $this->providerOrder();
    // Discovery first: it records the raw paths.
    $known = \array_map(static fn (DesignTokenDefinition $d): string => $d->getPath(), $this->allDefinitions());
    $raw_paths = $this->state->get(self::RAW_PATHS_STATE, []);
    $site = $this->siteDeclarations();
    $problems = [];
    foreach ($raw_paths as $path => $provider) {
      if (isset($providers[$provider]) && !isset($site[$path]) && !\in_array($path, $known, TRUE)) {
        $problems[$path] = (string) $this->t('Core could not read it: check its $type and $value. Aliases are not supported yet.');
      }
    }
    foreach ($this->listedDefinitions() as $path => $definition) {
      if (isset($site[$path])) {
        continue;
      }
      [, $errors] = TokenValue::validate((string) $definition->getType(), $definition->value->toDtcg());
      if ($errors !== []) {
        $problems[$path] = (string) $this->t('It cannot be changed in Canvas. @error', ['@error' => \reset($errors)]);
      }
      elseif (!self::isStorablePath($path)) {
        $problems[$path] = (string) $this->t('It cannot be changed in Canvas. Use a lowercase path.');
      }
    }
    \ksort($problems);
    return $problems;
  }

  /**
   * Declares site-defined values, for hook_design_token_info_alter().
   *
   * Core discovers `tokens.yml` trees by their top-level key. A value goes
   * into the tree with its first segment, so `spacing.xl` joins the theme's
   * spacing scale; a new key is a Canvas tree. A path a theme or module
   * declares itself is left alone: theirs wins, and the site's value becomes
   * an override of it. A tree from a provider that is not listed, such as a
   * theme that is not the default, is left alone too.
   *
   * @param array<string, array<string, mixed>> $definitions
   *   Raw definitions, keyed by top-level key.
   */
  public function declareSiteTokens(array &$definitions): void {
    $listed = $this->providerOrder();
    foreach ($this->siteDeclarations() as $path => ['type' => $type, 'value' => $value]) {
      $segments = \explode('.', $path);
      $root = \array_shift($segments);
      $tree = $definitions[$root] ?? ['id' => $root, 'provider' => 'canvas'];
      if (!isset($listed[$tree['provider'] ?? ''])) {
        continue;
      }
      $definitions[$root] = self::withToken($tree, $segments, ['$type' => $type, '$value' => $value]);
    }
  }

  /**
   * A DTCG tree with a token added at a path, unless something is there.
   *
   * @param array<string, mixed> $tree
   * @param list<string> $segments
   * @param array<string, mixed> $token
   *
   * @return array<string, mixed>
   */
  private static function withToken(array $tree, array $segments, array $token): array {
    if (isset($tree['$value'])) {
      // A token where a group is needed.
      return $tree;
    }
    $segment = \array_shift($segments);
    \assert(\is_string($segment));
    if ($segments === []) {
      $tree[$segment] ??= $token;
      return $tree;
    }
    $child = $tree[$segment] ?? [];
    if (\is_array($child)) {
      $tree[$segment] = self::withToken($child, $segments, $token);
    }
    return $tree;
  }

  /**
   * Adds a site-defined value, as a draft. Callers must have checked access.
   *
   * The path is declared at once, so it can be listed, edited and picked, but
   * its value is a draft: nothing is published until Review changes does. A
   * declaration whose draft is discarded before it was ever published is
   * abandoned: it is hidden, and its name can be added again.
   *
   * @return array<string, string>
   *   Errors keyed by field (`path`, `type`, `value` or its sub-path), or
   *   none when the value was added.
   */
  public function addSiteToken(string $path, string $type, mixed $value): array {
    if (!$this->isEnabled()) {
      return ['' => (string) $this->t('Turn on design values first.')];
    }
    if (!\in_array($type, self::SITE_TYPES, TRUE)) {
      return ['type' => (string) $this->t('This type of value cannot be added.')];
    }
    $path_error = $this->sitePathError($path);
    if ($path_error !== NULL) {
      return ['path' => $path_error];
    }
    [$normalized, $errors] = $this->validateRootValue($path, $type, $value);
    if ($errors !== []) {
      return \array_combine(\array_map(static fn (string $at): string => $at === '' ? 'value' : "value.$at", \array_keys($errors)), $errors);
    }
    try {
      return $this->changeSiteDeclarations(function () use ($path, $type, $normalized): array {
        // Checked again: another request may have added it meanwhile.
        $path_error = $this->sitePathError($path);
        if ($path_error !== NULL) {
          return ['path' => $path_error];
        }
        $config = $this->configFactory->getEditable(self::SITE_CONFIG);
        $kept = $this->keptSiteDeclarations();
        $config->set('tokens', [...$kept, ['path' => $path, 'type' => $type, 'value' => $normalized]])->save();
        if ($this->listedType($path) !== $type) {
          // Declared under a tree Canvas cannot add to: undo.
          $config->set('tokens', $kept)->save();
          return ['path' => (string) $this->t('Values cannot be added to this group. Choose another group.')];
        }
        $this->stage($path, $type, $normalized);
        return [];
      });
    }
    catch (\RuntimeException) {
      return ['' => (string) $this->t('Design values are being changed elsewhere. Try again.')];
    }
  }

  /**
   * Runs a read-modify-write of the site's declarations, one at a time.
   *
   * @param callable(): T $change
   *   The change.
   *
   * @return T
   *   What the change returns.
   *
   * @template T
   *
   * @throws \RuntimeException
   *   When another request holds the lock for too long.
   */
  private function changeSiteDeclarations(callable $change): mixed {
    $name = self::SITE_CONFIG;
    if (!$this->lock->acquire($name) && ($this->lock->wait($name) || !$this->lock->acquire($name))) {
      throw new \RuntimeException('Another request is changing the site design values.');
    }
    try {
      // Read what the request holding the lock before saved.
      $this->configFactory->reset($name);
      $this->resetIndex();
      return $change();
    }
    finally {
      $this->lock->release($name);
    }
  }

  /**
   * The site's declarations, without abandoned ones.
   *
   * @return list<array{path: string, type: string, value: mixed}>
   */
  private function keptSiteDeclarations(): array {
    $tokens = $this->configFactory->get(self::SITE_CONFIG)->get('tokens') ?? [];
    return \array_values(\array_filter($tokens, fn (array $item): bool => !$this->isAbandoned($item['path'])));
  }

  /**
   * Whether a site-defined value's draft was discarded before publishing.
   */
  private function isAbandoned(string $path): bool {
    return isset($this->siteDeclarations()[$path])
      && $this->findByPath($path) === NULL
      && !\array_key_exists($path, $this->allStagedValues());
  }

  /**
   * The staged config update data of a draft for a token's `:root` value.
   *
   * The server owns a draft's ID, target, label and `base`. `base` is the
   * token's published value when the draft was created. It is kept on later
   * saves, so a debounced save after a CLI push never adopts the pushed
   * value. Only discarding the draft resets it.
   *
   * @param array<string, mixed> $input
   *   The action input: `path`, `type` and `value`.
   * @param array<string, mixed> $data
   *   Other staged config update data from the client.
   *
   * @return array<string, mixed>
   */
  public function draftData(array $input, array $data = []): array {
    $path = $input['path'];
    $id = self::stagedUpdateId($path);
    unset($input['base']);
    $existing = $this->autoSaveManager->getAutoSaveEntity(StagedConfigUpdate::create(['id' => $id]))->entity;
    $input['base'] = $existing instanceof StagedConfigUpdate
      ? ($existing->getActions()[0]['input']['base'] ?? NULL)
      : $this->publishedValue($path);
    // Store the normalized value, so `1` and `1.0` compare as equal.
    if ($input['value'] !== NULL && \is_string($input['type'] ?? NULL)) {
      [$normalized, $errors] = TokenValue::validate($input['type'], $input['value']);
      if ($errors === []) {
        $input['value'] = $normalized;
      }
    }
    return [
      'id' => $id,
      'label' => $this->draftLabel($path),
      'target' => DesignTokenValue::TARGET,
      'actions' => [
        ['name' => self::CONFIG_ACTION, 'input' => $input],
      ],
    ] + $data;
  }

  /**
   * Saves a draft of a token's `:root` value; `NULL` resets or deletes it.
   */
  private function stage(string $path, string $type, mixed $value): void {
    $data = $this->draftData(['path' => $path, 'type' => $type, 'value' => $value]);
    $this->autoSaveManager->saveEntity(StagedConfigUpdate::createFromClientSide($data));
  }

  /**
   * Why a path cannot be added, or NULL.
   */
  private function sitePathError(string $path): ?string {
    if (!\preg_match(self::SITE_PATH, $path) || \array_intersect(\explode('.', $path), ['id', 'provider']) !== []) {
      return (string) $this->t('Use a group and a name, such as spacing.xl, in lowercase letters, digits, - and _.');
    }
    $taken = \array_merge(
      \array_map(static fn (DesignTokenDefinition $d): string => $d->getPath(), $this->allDefinitions()),
      \array_keys($this->entitiesByPath()),
      \array_keys($this->siteDeclarations()),
    );
    $taken = \array_filter($taken, fn (string $existing): bool => !$this->isAbandoned($existing));
    $variable = self::cssVariable($path);
    foreach ($taken as $existing) {
      if ($existing === $path || \str_starts_with($existing, "$path.") || \str_starts_with($path, "$existing.") || self::cssVariable($existing) === $variable) {
        return (string) $this->t('This name is taken.');
      }
    }
    // `-` and `_` both become `-`, so different paths can share a variable.
    foreach ($this->entityTypeManager->getStorage(Color::ENTITY_TYPE_ID)->loadMultiple() as $color) {
      \assert($color instanceof Color);
      if ($color->getCssVariable() === $variable) {
        return (string) $this->t('A site color already uses @variable.', ['@variable' => $variable]);
      }
    }
    return NULL;
  }

  /**
   * Deletes a site-defined value, as a draft.
   *
   * A value that was never published is dropped at once, with its draft:
   * nothing uses it on the live site. Otherwise the deletion is a draft, which
   * Review changes publishes like any other.
   *
   * @return bool
   *   FALSE when the path is not a site-defined value.
   */
  public function deleteSiteToken(string $path): bool {
    $declaration = $this->siteDeclarations()[$path] ?? NULL;
    if ($declaration === NULL || $this->isAbandoned($path)) {
      return FALSE;
    }
    if ($this->findByPath($path) !== NULL) {
      $this->stage($path, $declaration['type'], NULL);
      return TRUE;
    }
    $this->autoSaveManager->delete(StagedConfigUpdate::create(['id' => self::stagedUpdateId($path)]));
    $this->removeSiteToken($path);
    return TRUE;
  }

  /**
   * Removes a site-defined value, its declaration and its CSS variable.
   *
   * Publishing a deletion draft runs this.
   */
  public function removeSiteToken(string $path): void {
    $this->resetRootValue($path);
    $this->changeSiteDeclarations(function () use ($path): void {
      $kept = \array_filter($this->keptSiteDeclarations(), static fn (array $item): bool => $item['path'] !== $path);
      $this->configFactory->getEditable(self::SITE_CONFIG)->set('tokens', \array_values($kept))->save();
    });
  }

  /**
   * CSS for every `design_token` entity, while on.
   *
   * Declared values are the theme's to set in its own CSS. Emitting them here
   * would go stale when the theme or its `tokens.yml` changes, and would beat
   * a theme that sets them in a cascade layer.
   *
   * Each entity is serialized by core, on its own: one that cannot be (a
   * missing type plugin, an invalid value another tool saved) is skipped and
   * logged.
   *
   * @param bool $with_drafts
   *   Whether to apply staged values, for the draft brand kit stylesheet.
   */
  public function css(bool $with_drafts = FALSE): string {
    if (!$this->isEnabled()) {
      return '';
    }
    $entities = $this->loadEntities();
    if ($with_drafts) {
      $storage = $this->entityTypeManager->getStorage('design_token');
      foreach ($this->stagedValues() as $path => $draft) {
        $existing = $this->findByPath($path);
        $type = $this->listedType($path) ?? $existing?->get('type');
        if ($type === NULL) {
          continue;
        }
        $scopes = $existing && $existing->get('type') === $type ? self::scopes($existing) : [];
        unset($scopes[self::ROOT]);
        if ($draft['value'] !== NULL) {
          $scopes[self::ROOT] = $draft['value'];
        }
        $id = $existing?->id() ?? self::entityId($path);
        // An unsaved copy: never mutate the loaded entity.
        $entities[$id] = $storage->create(['id' => $id, 'path' => $path, 'type' => $type, 'scopes' => $scopes]);
      }
      \ksort($entities);
    }
    $css = '';
    foreach ($entities as $entity) {
      if (!$entity instanceof DesignToken) {
        continue;
      }
      try {
        $css .= DesignToken::toCss([$entity]);
      }
      catch (\Throwable $e) {
        Error::logException($this->logger, $e, 'Skipped design token %id in the brand kit stylesheet: %message', ['%id' => $entity->id()]);
      }
    }
    return $css;
  }

  /**
   * Resolves a `{path}` color reference to its effective DTCG color value.
   *
   * While the feature is off, this is the declared value.
   *
   * @return array{colorSpace: string, components: list<float>, alpha: float|null, hex: string|null}|null
   */
  public function resolveColor(string $path, RefinableCacheableDependencyInterface $cacheability): ?array {
    $cacheability->addCacheTags([self::MODE_CACHE_TAG, 'design_token', 'config:core.extension', 'config:system.theme']);
    if (!$this->isAvailable()) {
      return NULL;
    }
    $entity = $this->findByPath($path);
    if ($entity !== NULL) {
      $cacheability->addCacheableDependency($entity);
    }
    else {
      $cacheability->addCacheTags(['config:design_token_list']);
    }
    $value = $this->isEnabled() ? $this->publishedValue($path) : NULL;
    if ($value === NULL && $this->listedType($path) === 'color') {
      $value = TokenValue::normalize('color', $this->listedDefinitions()[$path]->value->toDtcg());
    }
    return ColorValue::parse($value);
  }

  /**
   * Design values of a type that props can pick, while the feature is on.
   *
   * @return array<string, string>
   *   Labels with the value the preview shows, such as
   *   "Spacing / md · 1.5rem", keyed by `{path}`.
   */
  public function designValueOptions(string $type): array {
    if (!$this->isEnabled()) {
      return [];
    }
    $options = [];
    $drafts = $this->stagedValues();
    $site = $this->siteDeclarations();
    foreach ($this->listedDefinitions() as $path => $definition) {
      if ($definition->getType() !== $type || !self::isStorablePath($path) || $this->isAbandoned($path)) {
        continue;
      }
      // A site-defined value with a NULL draft is being deleted.
      if (isset($site[$path]) && \array_key_exists($path, $drafts) && $drafts[$path]['value'] === NULL) {
        continue;
      }
      $label = \implode(' / ', \array_map(self::displayName(...), \explode('.', $path)));
      // The value the preview shows: a draft, else the published value. A
      // staged reset is the declared value.
      $declared = TokenValue::normalize($type, $definition->value->toDtcg());
      $value = \array_key_exists($path, $drafts)
        ? ($drafts[$path]['value'] === NULL ? $declared : TokenValue::normalize($type, $drafts[$path]['value']))
        : ($this->publishedValue($path) ?? $declared);
      $summary = TokenValue::summary($type, $value);
      $options['{' . $path . '}'] = $summary === NULL ? $label : "$label · $summary";
    }
    return $options;
  }

  /**
   * The display name of a listed or stored token, for resolved color props.
   */
  public static function tokenName(string $path): string {
    return self::displayName(self::lastSegment($path));
  }

  /**
   * {@inheritdoc}
   */
  public static function getSubscribedEvents(): array {
    return [
      ConfigEvents::SAVE => 'onConfigSave',
      ConfigEvents::DELETE => 'onConfigDelete',
    ];
  }

  /**
   * Deleting the site's declarations (config import, uninstall) drops them.
   */
  public function onConfigDelete(ConfigCrudEvent $event): void {
    if ($event->getConfig()->getName() === self::SITE_CONFIG) {
      $this->onSiteDeclarationsChange();
    }
  }

  /**
   * Site-defined declarations are design token definitions.
   */
  private function onSiteDeclarationsChange(): void {
    if ($this->designTokenManager !== NULL && \method_exists($this->designTokenManager, 'clearCachedDefinitions')) {
      $this->designTokenManager->clearCachedDefinitions();
    }
    $this->resetIndex();
  }

  /**
   * Turning the feature on or off changes CSS order and resolved values.
   *
   * Covers every path that changes the setting: the routes, drush and config
   * import.
   */
  public function onConfigSave(ConfigCrudEvent $event): void {
    if ($event->getConfig()->getName() === self::SITE_CONFIG) {
      $this->onSiteDeclarationsChange();
      return;
    }
    if ($event->getConfig()->getName() !== 'canvas.settings' || !$event->isChanged(self::SETTING)) {
      return;
    }
    $this->resetIndex();
    // `library_info` also clears the CSS asset cache, which hook_css_alter()
    // results live in.
    Cache::invalidateTags([self::MODE_CACHE_TAG, 'library_info']);
    BrandKit::regenerateAssets();
  }

  /**
   * {@inheritdoc}
   */
  public function validate($module): array {
    $manager = $this->valueManager();
    if ($module !== 'canvas' || !$this->entityTypeManager->hasDefinition('design_token') || $manager === NULL) {
      return [];
    }
    $definition = $manager->getDefinition('color', FALSE);
    if (($definition['class'] ?? NULL) !== ColorValue::class) {
      return [];
    }
    $ids = $this->entityTypeManager->getStorage('design_token')->getQuery()->accessCheck(FALSE)->condition('type', 'color')->execute();
    if ($ids === []) {
      return [];
    }
    return [(string) $this->t('Design tokens of type color depend on Canvas: @ids. Delete them first.', ['@ids' => \implode(', ', $ids)])];
  }

}
