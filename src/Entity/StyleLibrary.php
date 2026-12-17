<?php

declare(strict_types=1);

namespace Drupal\canvas\Entity;

use Drupal\canvas\ClientSideRepresentation;
use Drupal\canvas\EntityHandlers\StyleLibraryAccessControlHandler;
use Drupal\canvas\Style\ComponentStyles;
use Drupal\canvas\Style\StyleUsage;
use Drupal\Core\Cache\RefinableCacheableDependencyInterface;
use Drupal\Core\Config\ConfigFactoryInterface;
use Drupal\Core\Config\Entity\ConfigEntityBase;
use Drupal\Core\Entity\Attribute\ConfigEntityType;
use Drupal\Core\Entity\EntityStorageInterface;
use Drupal\Core\Entity\Query\QueryInterface;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Symfony\Component\Validator\Context\ExecutionContextInterface;

/**
 * A Canvas-managed style library, in core's `*.utilities.yml` format.
 *
 * For sites without a custom theme or module (for example Acquia Source), so
 * design owners can declare styles from the CLI or the brand kit. A CLI push
 * saves, and so publishes, the library. The brand kit saves a draft
 * (auto-save), which editor previews apply and Review changes publishes
 * together with the global CSS that builds its classes.
 *
 * Pushed config is untrusted, unlike theme YAML, so options may only set
 * `class`, `style`, `data-*`, or `aria-*`, and `library` is not allowed.
 *
 * @see \Drupal\canvas\Hook\StyleHooks::styleAlter()
 * @see \Drupal\canvas\Style\ComponentStyles::sourceDefinitions()
 * @see \Drupal\canvas\Controller\ApiAutoSaveController::includeGlobalCssWithStyleLibraries()
 * @see https://www.drupal.org/project/drupal/issues/3517033
 */
#[ConfigEntityType(
  id: self::ENTITY_TYPE_ID,
  label: new TranslatableMarkup('Style library'),
  label_singular: new TranslatableMarkup('style library'),
  label_plural: new TranslatableMarkup('style libraries'),
  label_collection: new TranslatableMarkup('Style libraries'),
  admin_permission: self::ADMIN_PERMISSION,
  handlers: [
    'access' => StyleLibraryAccessControlHandler::class,
  ],
  entity_keys: [
    'id' => 'id',
    'label' => 'label',
  ],
  config_export: [
    'id',
    'label',
    'styles',
  ],
  constraints: [
    'ImmutableProperties' => [
      'properties' => [
        'id',
      ],
    ],
  ],
)]
final class StyleLibrary extends ConfigEntityBase implements CanvasHttpApiEligibleConfigEntityInterface {

  public const string ENTITY_TYPE_ID = 'style_library';
  public const string CONFIG_PREFIX = 'canvas.style_library.';
  public const string ADMIN_PERMISSION = 'administer style libraries';

  /**
   * Attributes an option may set.
   *
   * Not `data-*` attributes that htmx or Drupal's JavaScript act on: core
   * loads htmx, which runs `data-hx-on*` as code and `data-hx-get` as a
   * request.
   */
  public const string ALLOWED_ATTRIBUTE_PATTERN = '/^(class|style|data-(?!(?:hx|drupal|dialog|ajax|once|big-pipe|canvas)(?:-|$))[a-z0-9-]+|aria-[a-z-]+)$/';

  /**
   * What an inline style value may not contain.
   *
   * No loading files, escapes, at-rules, or breaking out of the attribute's
   * declarations.
   */
  public const string UNSAFE_STYLE_VALUE_PATTERN = '/url\(|image(-set)?\(|expression\(|javascript:|[\\\\@<>{}]/i';

  protected string $id;
  protected ?string $label;

  /**
   * Styles keyed by style ID, in core's utilities format.
   *
   * @var array<string, array<string, mixed>>
   */
  protected array $styles = [];

  /**
   * @return array<string, array<string, mixed>>
   */
  public function getStyles(): array {
    return $this->styles;
  }

  /**
   * {@inheritdoc}
   *
   * This corresponds to `StyleLibrary` in openapi.yml.
   */
  public function normalizeForClientSide(): ClientSideRepresentation {
    return ClientSideRepresentation::create(
      values: [
        'id' => $this->id,
        'label' => $this->label,
        'styles' => (object) $this->styles,
      ],
      preview: NULL,
    )->addCacheableDependency($this);
  }

  /**
   * {@inheritdoc}
   */
  public static function createFromClientSide(array $data): static {
    return static::create(self::cleanClientData($data));
  }

  /**
   * {@inheritdoc}
   */
  public function updateFromClientSide(array $data): void {
    $data = self::cleanClientData($data);
    unset($data['id']);
    foreach ($data as $key => $value) {
      $this->set($key, $value);
    }
  }

  /**
   * Normalizes client data: empty JSON objects decode as empty arrays.
   */
  private static function cleanClientData(array $data): array {
    if (\array_key_exists('styles', $data) && !\is_array($data['styles'])) {
      $data['styles'] = [];
    }
    return \array_intersect_key($data, \array_flip(['id', 'label', 'styles']));
  }

  /**
   * {@inheritdoc}
   */
  public static function refineListQuery(QueryInterface &$query, RefinableCacheableDependencyInterface $cacheability): void {
    // Nothing to do.
  }

  /**
   * {@inheritdoc}
   */
  public function preSave(EntityStorageInterface $storage): void {
    parent::preSave($storage);
    // Keep exports deterministic.
    ksort($this->styles);
  }

  /**
   * {@inheritdoc}
   */
  public function postSave(EntityStorageInterface $storage, $update = TRUE): void {
    parent::postSave($storage, $update);
    // Published on save: definitions are rebuilt, and pages that used them
    // are invalidated through the definitions cache tag.
    \Drupal::service(ComponentStyles::class)->clearCachedDefinitions();
  }

  /**
   * {@inheritdoc}
   */
  public static function postDelete(EntityStorageInterface $storage, array $entities): void {
    parent::postDelete($storage, $entities);
    \Drupal::service(ComponentStyles::class)->clearCachedDefinitions();
  }

  /**
   * Every library's styles as raw style definitions, keyed by style ID.
   *
   * Reads raw config, not entities: core calls this while building its
   * definitions (through hook_style_alter()), which must not depend on the
   * entity system.
   *
   * @return array<string, array<string, mixed>>
   *
   * @see \Drupal\canvas\Hook\StyleHooks::styleAlter()
   */
  public static function rawDefinitions(ConfigFactoryInterface $config_factory): array {
    $definitions = [];
    foreach ($config_factory->listAll(self::CONFIG_PREFIX) as $config_name) {
      $library = $config_factory->get($config_name);
      $definitions += self::libraryDefinitions((string) $library->get('id'), $library->get('styles') ?? []);
    }
    return $definitions;
  }

  /**
   * One library's styles as raw style definitions, keyed by style ID.
   *
   * @param string $library_id
   *   The library ID.
   * @param array<mixed> $styles
   *   The library's `styles`.
   *
   * @return array<string, array<string, mixed>>
   */
  public static function libraryDefinitions(string $library_id, array $styles): array {
    $definitions = [];
    foreach ($styles as $style_id => $style) {
      // Config validation rejects these too. PHP keeps all-digit array keys
      // as integers, which break code that expects string style IDs.
      if (!\is_array($style) || !preg_match(ComponentStyles::STYLE_ID_PATTERN, (string) $style_id) || ctype_digit((string) $style_id)) {
        continue;
      }
      // Defensive: config validation already rejects these.
      unset($style['library'], $style['target']);
      $definitions[(string) $style_id] = [
        ...$style,
        'id' => (string) $style_id,
        'provider' => ComponentStyles::LIBRARY_PROVIDER,
        'type' => 'utility',
        // Marks the definition as Canvas-managed, for cache tags, data
        // health, and the editor's provider badge.
        'canvas_library' => $library_id,
      ];
    }
    return $definitions;
  }

  /**
   * Validates style and option IDs, and rejects IDs an extension provides.
   *
   * Config schema validates the shape; this validates what it cannot: keys,
   * and that no style or option content uses is removed.
   *
   * Validates `type: canvas.style_library.*` config.
   */
  public static function validateStyles(mixed $styles, ExecutionContextInterface $context): void {
    if (!\is_array($styles)) {
      return;
    }
    $root = $context->getRoot();
    $library_id = $root?->get('id')?->getValue();
    $extension_styles = [];
    foreach (\Drupal::service(ComponentStyles::class)->sourceDefinitions() as $style_id => $definition) {
      $is_this_library = $definition['canvas_library'] === $library_id;
      $is_other_library = $definition['canvas_library'] !== NULL;
      if (!$is_this_library && !$is_other_library) {
        $extension_styles[$style_id] = $definition['provider'];
      }
      elseif ($is_other_library && !$is_this_library) {
        $extension_styles[$style_id] = 'style library ' . $definition['canvas_library'];
      }
    }
    foreach ($styles as $style_id => $style) {
      $style_id = (string) $style_id;
      if (!preg_match(ComponentStyles::STYLE_ID_PATTERN, $style_id)) {
        $context->buildViolation('"%id" is not a valid style ID. Style IDs contain only lowercase letters, numbers, and underscores.', ['%id' => $style_id])
          ->atPath($style_id)
          ->addViolation();
        continue;
      }
      // PHP keeps all-digit array keys as integers.
      if (ctype_digit($style_id)) {
        $context->buildViolation('"%id" is not a valid style ID. Style IDs need at least one letter or underscore.', ['%id' => $style_id])
          ->atPath($style_id)
          ->addViolation();
        continue;
      }
      if (isset($extension_styles[$style_id])) {
        $context->buildViolation('The style "%id" is already provided by %provider.', [
          '%id' => $style_id,
          '%provider' => $extension_styles[$style_id],
        ])
          ->atPath($style_id)
          ->addViolation();
      }
      foreach ((\is_array($style['options'] ?? NULL) ? $style['options'] : []) as $option_id => $option) {
        if (!preg_match(ComponentStyles::OPTION_ID_PATTERN, (string) $option_id)) {
          $context->buildViolation('"%option" is not a valid option ID for style "%id".', [
            '%option' => $option_id,
            '%id' => $style_id,
          ])
            ->atPath("$style_id.options.$option_id")
            ->addViolation();
        }
        $attribute = (\is_array($option) ? $option['attribute'] ?? NULL : NULL) ?? $style['attribute'] ?? 'class';
        if ($attribute === 'style' && \is_array($option) && \is_string($option['value'] ?? NULL) && preg_match(self::UNSAFE_STYLE_VALUE_PATTERN, $option['value'])) {
          $context->buildViolation('The inline style of option "%option" can only contain declarations: no url(), at-rules, backslashes, braces or angle brackets.', ['%option' => $option_id])
            ->atPath("$style_id.options.$option_id.value")
            ->addViolation();
        }
      }
    }

    // Removing what content stores breaks it: refuse, naming the uses.
    $published = \is_string($library_id) ? \Drupal::config(self::CONFIG_PREFIX . $library_id)->get('styles') ?? [] : [];
    $removed = [];
    foreach ($published as $style_id => $style) {
      $style_id = (string) $style_id;
      $options = \array_map('strval', \array_keys($style['options'] ?? []));
      $removed[$style_id] = isset($styles[$style_id])
        ? \array_diff($options, \array_map('strval', \array_keys($styles[$style_id]['options'] ?? [])))
        // A removed style takes its brand kit colors and custom values too.
        : NULL;
    }
    $removed = \array_filter($removed, static fn (?array $options): bool => $options !== []);
    if ($removed === []) {
      return;
    }
    $usage = \Drupal::service(StyleUsage::class)->counts();
    $times = static fn (int $count): string => $count === 1 ? '1 time' : "$count times";
    foreach ($removed as $style_id => $options) {
      if ($options === NULL) {
        $count = \array_sum($usage[$style_id] ?? []);
        if ($count > 0) {
          $context->buildViolation('The style "%id" is used @times in content or drafts. Remove it there first, or turn its options off in the brand kit.', [
            '%id' => $style_id,
            '@times' => $times($count),
          ])
            ->atPath($style_id)
            ->addViolation();
        }
        continue;
      }
      foreach ($options as $option_id) {
        $count = $usage[$style_id][$option_id] ?? 0;
        if ($count > 0) {
          $context->buildViolation('The option "%option" of style "%id" is used @times in content or drafts. Remove it there first, or turn it off in the brand kit.', [
            '%option' => $option_id,
            '%id' => $style_id,
            '@times' => $times($count),
          ])
            ->atPath("$style_id.options.$option_id")
            ->addViolation();
        }
      }
    }
  }

}
