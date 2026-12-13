<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\DisplayVariant;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\Entity\AssetLibrary;
use Drupal\canvas\Entity\BrandKit;
use Drupal\canvas\Entity\ComponentTreeConfigEntityBase;
use Drupal\canvas\Entity\ComponentTreeEntityInterface;
use Drupal\canvas\Entity\ContentTemplate;
use Drupal\canvas\Entity\PageRegion;
use Drupal\canvas\Entity\PageVariant;
use Drupal\canvas\PageVariantResolver;
use Drupal\canvas\Plugin\Canvas\ComponentSource\Marker;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList;
use Drupal\Component\Render\MarkupInterface;
use Drupal\Core\Block\MessagesBlockPluginInterface;
use Drupal\Core\Block\TitleBlockPluginInterface;
use Drupal\Core\Cache\CacheableMetadata;
use Drupal\Core\Config\ConfigFactoryInterface;
use Drupal\Core\Display\Attribute\PageDisplayVariant;
use Drupal\Core\Display\ContextAwareVariantInterface;
use Drupal\Core\Display\PageVariantInterface;
use Drupal\Core\Display\VariantBase;
use Drupal\Core\Entity\FieldableEntityInterface;
use Drupal\Core\Language\LanguageInterface;
use Drupal\Core\Language\LanguageManagerInterface;
use Drupal\Core\Plugin\ContainerFactoryPluginInterface;
use Drupal\Core\Render\Markup;
use Drupal\Core\Security\TrustedCallbackInterface;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\ContainerInterface;

/**
 * Provides a page display variant that renders Canvas page chrome.
 *
 * The page variant's component tree replaces the active theme's
 * `page.html.twig`. Its "Page content" marker is replaced with the result of
 * the matched route's controller. A variant with no "Page content" marker that
 * receives the main content (for example one written to storage without
 * validation) still renders the main content, after the variant's own output,
 * and logs a warning.
 * If the component tree does not contain a messages block, status messages are
 * prepended to the rendered page body.
 * When no page variant resolves, legacy global regions render for backward
 * compatibility until their migration creates a default page variant.
 *
 * @see \Drupal\canvas\EventSubscriber\PageVariantSelectorSubscriber::onSelectPageDisplayVariant()
 * @see ::MAIN_CONTENT_REGION
 * @see ::appendMissedMainContent()
 *
 * All MessagesBlockPluginInterface implementations use the global context; but
 * TitleBlockPluginInterface implementations need to receive the information
 * from this page variant. To achieve that without burdening all intermediary
 * abstraction layers with the need for additional parameters or exception
 * handling, PHP fibers are used.
 *
 * Finally, MainContentBlockPluginInterface implementations are prevented from
 * being made available as Canvas Components.
 *
 * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\BlockComponent::checkRequirements()
 *
 * @see docs/components.md
 * @see \Drupal\Core\Render\Element\Page
 * @see \Drupal\Core\Block\MainContentBlockPluginInterface
 * @see \Drupal\Core\Block\TitleBlockPluginInterface
 * @see \Drupal\Core\Block\MessagesBlockPluginInterface
 *
 * The route's entity, when the route has one, is passed in as the
 * ::ROUTE_ENTITY_CONTEXT context. Host prop sources in the page variant's tree
 * evaluate against it, so `host-entity-url` links to the page being viewed.
 * Its content template, if any, is passed in as the ::CONTENT_TEMPLATE_CONTEXT
 * context: a template that explicitly selects the variant fills the variant's
 * exposed slots.
 *
 * @see \Drupal\Core\Display\ContextAwareVariantInterface
 */
#[PageDisplayVariant(
  id: self::PLUGIN_ID,
  admin_label: new TranslatableMarkup('Page with Drupal Canvas Components')
)]
final class CanvasPageVariant extends VariantBase implements PageVariantInterface, ContextAwareVariantInterface, ContainerFactoryPluginInterface, TrustedCallbackInterface {

  public const string PLUGIN_ID = 'canvas';

  /**
   * Placeholder marking where the #main-content anchor may be inserted.
   *
   * A page variant may already contain an `id="main-content"` element (for
   * example the theme page template component renders the theme's
   * page.html.twig, which core ships with that anchor). Emitting a second one
   * would create a duplicate id, so the anchor is resolved after rendering:
   * ::buildPageVariant() prefixes this placeholder to the main content (which
   * renders at the "Page content" marker) and a #post_render callback replaces
   * it with the anchor only when the rendered page has none, and removes it
   * otherwise.
   *
   * @see ::buildPageVariant()
   * @see ::resolveMainContentAnchor()
   */
  private const string MAIN_CONTENT_ANCHOR_PLACEHOLDER = '<!--canvas-main-content-anchor-->';

  /**
   * The #main-content anchor the theme's "Skip to main content" link targets.
   *
   * @see core/modules/system/templates/html.html.twig
   * @see core/modules/system/templates/page.html.twig
   */
  private const string MAIN_CONTENT_ANCHOR = '<a id="main-content" tabindex="-1"></a>';

  /**
   * The plugin configuration key whose value is the preview value.
   *
   * @var string
   */
  public const string PREVIEW_KEY = 'preview';

  /**
   * The plugin configuration key whose value is the page variant id to render.
   *
   * When omitted, the display variant renders legacy global regions.
   */
  public const string VARIANT_ID_KEY = 'page_variant';

  /**
   * The (machine) name of the only theme region required to exist.
   *
   * @see \Drupal\system\Controller\SystemController::themesPage()
   */
  public const string MAIN_CONTENT_REGION = 'content';

  /**
   * The name of the context that holds the route's entity, if any.
   *
   * @see \Drupal\canvas\EventSubscriber\PageVariantSelectorSubscriber::onSelectPageDisplayVariant()
   */
  public const string ROUTE_ENTITY_CONTEXT = 'entity';

  /**
   * The name of the context that holds the route entity's content template.
   *
   * The full view mode content template of the route's entity, or the content
   * template being previewed. Its fills replace the default content of the
   * page variant's exposed slots.
   *
   * @see \Drupal\canvas\Entity\ContentTemplate::getVariantSlotFillsFor()
   * @see \Drupal\canvas\EventSubscriber\PageVariantSelectorSubscriber::onSelectPageDisplayVariant()
   */
  public const string CONTENT_TEMPLATE_CONTEXT = 'content_template';

  /**
   * The render array representing the main page content.
   *
   * @var array
   */
  protected $mainContent = [];

  /**
   * The page title: a string (plain title) or a render array (formatted title).
   *
   * @var string|array
   */
  protected $title = '';

  /**
   * The contexts passed to this display variant, keyed by context name.
   *
   * @var \Drupal\Component\Plugin\Context\ContextInterface[]
   */
  private array $contexts = [];

  public function __construct(array $configuration, $plugin_id, $plugin_definition, protected AutoSaveManager $autoSaveManager, protected PageVariantResolver $pageVariantResolver, protected ConfigFactoryInterface $configFactory, protected LanguageManagerInterface $languageManager, protected LoggerInterface $logger) {
    parent::__construct($configuration, $plugin_id, $plugin_definition);
  }

  public static function create(ContainerInterface $container, array $configuration, $plugin_id, $plugin_definition) {
    return new static(
      $configuration,
      $plugin_id,
      $plugin_definition,
      $container->get(AutoSaveManager::class),
      $container->get(PageVariantResolver::class),
      $container->get(ConfigFactoryInterface::class),
      $container->get(LanguageManagerInterface::class),
      $container->get('logger.channel.canvas'),
    );
  }

  /**
   * Returns the component tree to render for a preview of this entity.
   *
   * In preview, the entity may be an auto-save draft, which is always base
   * (untranslated) data: drafts are stored outside the config system, so the
   * language's LanguageConfigOverride is never applied to them. When
   * previewing in a language that has a translation override, merge it in, so
   * the preview chrome matches what the front end serves for that language.
   */
  private function getPreviewComponentTree(ComponentTreeConfigEntityBase $entity): ComponentTreeItemList {
    // ::getTranslationLanguages() already excludes the site default language
    // and any language without a stored override, so membership alone decides
    // whether an override applies.
    $langcode = $this->languageManager->getCurrentLanguage()->getId();
    if (\array_key_exists($langcode, $entity->getTranslationLanguages(include_default: FALSE))) {
      return $entity->getTranslatedComponentTree($langcode);
    }
    return $entity->getComponentTree();
  }

  /**
   * Returns the route's entity, passed in as context, if any.
   *
   * Host prop sources in the page variant's tree, such as `host-entity-url`,
   * evaluate against it. In previews, it is the auto-saved draft.
   *
   * @see \Drupal\canvas\EventSubscriber\PageVariantSelectorSubscriber::onSelectPageDisplayVariant()
   */
  private function getRouteEntity(): ?FieldableEntityInterface {
    $context = $this->contexts[self::ROUTE_ENTITY_CONTEXT] ?? NULL;
    $entity = $context?->hasContextValue() ? $context->getContextValue() : NULL;
    return $entity instanceof FieldableEntityInterface ? $entity : NULL;
  }

  /**
   * Returns the route entity's content template, passed in as context, if any.
   */
  private function getContentTemplate(): ?ContentTemplate {
    $context = $this->contexts[self::CONTENT_TEMPLATE_CONTEXT] ?? NULL;
    $template = $context?->hasContextValue() ? $context->getContextValue() : NULL;
    return $template instanceof ContentTemplate ? $template : NULL;
  }

  /**
   * {@inheritdoc}
   */
  public function setMainContent(array $main_content) {
    $this->mainContent = $main_content;
    return $this;
  }

  /**
   * {@inheritdoc}
   */
  public function setTitle($title) {
    $this->title = $title;
    return $this;
  }

  /**
   * {@inheritdoc}
   */
  public function getContexts() {
    return $this->contexts;
  }

  /**
   * {@inheritdoc}
   */
  public function setContexts(array $contexts) {
    $this->contexts = $contexts;
    return $this;
  }

  /**
   * {@inheritdoc}
   */
  public function build() {
    \assert(\is_bool($this->configuration[self::PREVIEW_KEY]) || \is_null($this->configuration[self::PREVIEW_KEY]));
    $is_preview = $this->configuration[self::PREVIEW_KEY] === TRUE;

    $variant_id = $this->configuration[self::VARIANT_ID_KEY] ?? NULL;
    if ($variant_id === NULL) {
      $build = $this->buildLegacyPageRegions($is_preview);
    }
    else {
      \assert(\is_string($variant_id));
      $build = $this->buildPageVariant($variant_id, $is_preview);
    }

    $build['#attached']['library'][] = 'canvas/asset_library.' . AssetLibrary::GLOBAL_ID .
      ($is_preview ? '.draft' : '');
    $build['#attached']['library'][] = 'canvas/brand_kit.' . BrandKit::GLOBAL_ID .
      ($is_preview ? '.draft' : '');
    $cacheability = CacheableMetadata::createFromRenderArray($build)
      ->addCacheableDependency($this)
      // Both rendering paths depend on the site default selection. A change to
      // it must invalidate the cached page.
      // @see \Drupal\canvas\PageVariantResolver
      ->addCacheableDependency($this->configFactory->get('canvas.settings'));
    if ($is_preview) {
      // A preview renders the negotiated language's translation override, so
      // its output varies by interface language. The override itself needs no
      // cache tag of its own: it shares the base config object's tag, already
      // present via the rendered entity's cacheability.
      // @see \Drupal\language\Config\LanguageConfigOverride::save()
      // @see self::getPreviewComponentTree()
      $cacheability->addCacheContexts(['languages:' . LanguageInterface::TYPE_INTERFACE]);
    }
    // Keep what the build already depends on, such as the page variant and
    // the content template that fills it.
    $cacheability->addCacheableDependency(CacheableMetadata::createFromRenderArray($build))
      ->applyTo($build);

    return $build;
  }

  /**
   * Builds a page variant's component tree.
   */
  private function buildPageVariant(string $variant_id, bool $is_preview): array {
    $variant = PageVariant::load($variant_id);
    if (!$variant instanceof PageVariant) {
      throw new \LogicException(\sprintf('The "%s" page variant does not exist.', $variant_id));
    }

    if ($is_preview) {
      $variant = $this->pageVariantResolver->resolvePreviewVariant($variant);
    }

    \assert(!empty($this->mainContent));

    // Track whether a block showing the messages is displayed.
    $messages_block_displayed = FALSE;
    // Track whether a "Page content" marker received the main content.
    $main_content_injected = FALSE;

    // Prefix the main content with the #main-content anchor placeholder, which
    // ::resolveMainContentAnchor() resolves once the whole variant has
    // rendered.
    // @see ::resolveMainContentAnchor()
    // @see \Drupal\canvas_headless\CanvasContentEntityRenderer
    $main_content = [
      'main_content_anchor' => ['#markup' => Markup::create(self::MAIN_CONTENT_ANCHOR_PLACEHOLDER)],
      'main_content' => $this->mainContent,
    ];

    $tree = $is_preview ? $this->getPreviewComponentTree($variant) : $variant->getComponentTree();
    // The route entity's content template fills the variant's exposed slots,
    // if it explicitly selects this variant. Its fills bind fields of the
    // route's entity. A preview merges in translations, as for the variant.
    $template = $this->getContentTemplate();
    if ($template !== NULL) {
      $preview_langcode = $is_preview ? $this->languageManager->getCurrentLanguage()->getId() : NULL;
      $tree = $variant->getFilledComponentTree($template->getVariantSlotFillsFor($variant, $this->getRouteEntity(), $preview_langcode), $tree);
    }
    $content = self::renderComponentTree(
      $tree,
      $variant,
      $is_preview,
      $messages_block_displayed,
      $main_content,
      $this->title,
      $main_content_injected,
      $this->getRouteEntity(),
    );
    if (!$main_content_injected) {
      $content = self::appendMissedMainContent($content, $main_content, $variant, $this->logger);
    }

    // If no block displays status messages, still render them, above the page.
    if (!$messages_block_displayed) {
      $content = [
        'messages' => [
          '#weight' => -1000,
          '#type' => 'status_messages',
          '#include_fallback' => TRUE,
        ],
        'content' => $content,
      ];
    }

    // The variant tree is the whole page body: render it through the bare page
    // template, replacing the theme's page.html.twig.
    // @see \Drupal\canvas\Hook\ModuleHooks::theme()
    $build = [
      '#theme' => 'canvas_page_variant',
      '#content' => $content,
      // Resolve the #main-content anchor placeholder once the whole variant
      // (including any theme page template component) has rendered.
      // @see ::resolveMainContentAnchor()
      '#post_render' => [[self::class, 'resolveMainContentAnchor']],
    ];
    $cacheability = CacheableMetadata::createFromObject($variant);
    if ($template !== NULL) {
      $cacheability->addCacheableDependency($template);
    }
    $cacheability->applyTo($build);

    return $build;
  }

  /**
   * Builds legacy global regions for backward compatibility.
   */
  private function buildLegacyPageRegions(bool $is_preview): array {
    $build = [];

    $regions = PageRegion::loadForActiveTheme();
    if ($regions === []) {
      throw new \LogicException('The active theme has no enabled PageRegion entities.');
    }

    \assert(!empty($this->title));
    \assert(!empty($this->mainContent));

    $messages_block_displayed = FALSE;
    foreach ($regions as $region) {
      if ($is_preview) {
        $autoSaveData = $this->autoSaveManager->getAutoSaveEntity($region);
        if (!$autoSaveData->isEmpty() && $autoSaveData->entity instanceof PageRegion) {
          $violations = $autoSaveData->entity->getTypedData()->validate();
          if (\count($violations) === 0) {
            $region = $autoSaveData->entity;
          }
        }
      }

      $build[$region->get('region')] = self::renderComponentTree(
        $is_preview ? $this->getPreviewComponentTree($region) : $region->getComponentTree(),
        $region,
        $is_preview,
        $messages_block_displayed,
        $this->mainContent,
        $this->title,
      );
    }

    $build[self::MAIN_CONTENT_REGION]['system_main'] = $this->mainContent;
    if (!$messages_block_displayed) {
      $build[self::MAIN_CONTENT_REGION]['messages'] = [
        '#weight' => -1000,
        '#type' => 'status_messages',
        '#include_fallback' => TRUE,
      ];
    }

    return $build;
  }

  /**
   * Renders a component tree with page-level values injected through a fiber.
   *
   * The preview flag is passed to the component tree so component sources can
   * render their auto-saved drafts. Title and messages blocks receive their
   * page-level data. The "Page content" marker is replaced with the given main
   * content, exactly as passed: callers that need the #main-content anchor
   * prefix it themselves before calling, so other callers (for example the
   * headless content API) are unaffected.
   *
   * @param \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList $component_tree
   *   The component tree to render.
   * @param \Drupal\canvas\Entity\ComponentTreeEntityInterface $entity
   *   The entity that owns the component tree.
   * @param bool $is_preview
   *   Whether to render auto-saved drafts.
   * @param bool $messages_block_displayed
   *   Set to TRUE when the tree contains a messages block.
   * @param array $main_content
   *   The render array that replaces the "Page content" marker.
   * @param mixed $title
   *   The page title for title blocks.
   * @param bool $main_content_injected
   *   Set to TRUE when a "Page content" marker received the main content, and
   *   to FALSE otherwise. When it is FALSE, callers that must render the main
   *   content call ::appendMissedMainContent().
   * @param \Drupal\Core\Entity\FieldableEntityInterface|null $host_entity
   *   The entity of the route the page variant renders for, if any. Host prop
   *   sources such as `host-entity-url` evaluate against it. Without one (for
   *   example on /user/login), they resolve to nothing.
   *
   * @return array
   *   The render array of the component tree.
   *
   * @see ::buildPageVariant()
   * @see ::appendMissedMainContent()
   * @see \Drupal\Core\Display\PageVariantInterface
   * @see \Drupal\canvas\ComponentSource\ComponentSourceInterface::renderComponent()
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent::renderComponent()
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\Marker::renderComponent()
   * @see \Drupal\canvas\Entity\PageVariant::isVariantTree()
   */
  public static function renderComponentTree(ComponentTreeItemList $component_tree, ComponentTreeEntityInterface $entity, bool $is_preview, bool &$messages_block_displayed, array $main_content, mixed $title, bool &$main_content_injected = FALSE, ?FieldableEntityInterface $host_entity = NULL): array {
    $main_content_injected = FALSE;
    $fiber = new \Fiber(fn() => $component_tree->toRenderable($entity, $is_preview, hostEntity: $host_entity));
    $component_instance = $fiber->start();
    while ($fiber->isSuspended()) {
      $component_instance = match (TRUE) {
        // Page-level information.
        $component_instance instanceof TitleBlockPluginInterface => (function () use ($component_instance, $fiber, $title) {
          $component_instance->setTitle($title);
          return $fiber->resume();
        })(),
        $component_instance instanceof MessagesBlockPluginInterface => (function () use ($fiber, &$messages_block_displayed) {
          $messages_block_displayed = TRUE;
          return $fiber->resume();
        })(),
        // The "Page content" marker: inject the route's main content in place.
        // Only that marker suspends the fiber: the empty slot marker never
        // does.
        // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\Marker::renderComponent()
        $component_instance instanceof Marker => (function () use ($fiber, $main_content, &$main_content_injected) {
          $main_content_injected = TRUE;
          return $fiber->resume($main_content);
        })(),
        // If the fiber was suspended in some other context (e.g. while loading
        // entities) resume it to continue component tree rendering.
        default => $fiber->resume(),
      };
    }
    \assert($fiber->isTerminated());
    return $fiber->getReturn();
  }

  /**
   * Appends main content that no "Page content" marker received.
   *
   * Every page variant must contain exactly one "Page content" marker, but
   * config written to storage without validation, or a marker whose component
   * is missing, can break that. Rendering the variant without the main content
   * would silently drop each page's content, so it renders after the variant's
   * own output instead, and a warning names the variant to fix.
   *
   * A marker in a slot that its parent component never prints still received
   * the main content, so this fallback does not cover it.
   *
   * @param array $build
   *   The rendered variant component tree.
   * @param array $main_content
   *   The main content that the "Page content" marker would have received.
   * @param \Drupal\canvas\Entity\PageVariant $variant
   *   The rendered page variant.
   * @param \Psr\Log\LoggerInterface $logger
   *   The logger that receives the warning.
   *
   * @return array
   *   The rendered variant followed by the main content.
   *
   * @see ::renderComponentTree()
   * @see \Drupal\canvas_headless\CanvasContentEntityRenderer::build()
   * @see docs/page-variants.md
   */
  public static function appendMissedMainContent(array $build, array $main_content, PageVariant $variant, LoggerInterface $logger): array {
    $logger->warning('The %variant page variant has no "Page content" marker that received the main content, so the main content was rendered after the page variant. Add the marker to the page variant.', [
      '%variant' => $variant->id(),
    ]);
    // A rendered component tree is keyed by its root UUID, so this key cannot
    // collide with it.
    // @see \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList::toRenderable()
    $build['canvas_missed_main_content'] = ['#weight' => 1000] + $main_content;
    return $build;
  }

  /**
   * Resolves the #main-content anchor placeholder in the rendered variant.
   *
   * The theme's html.html.twig renders a "Skip to main content" link targeting
   * `#main-content`. A variant may contain the anchor (for example, the theme
   * page template component renders the theme's page.html.twig), so emitting
   * one unconditionally would create a duplicate id. The placeholder sits where
   * the route's main content is injected; here it becomes the anchor only when
   * the rendered page has none, and is removed otherwise.
   *
   * @param string|\Drupal\Component\Render\MarkupInterface $children
   *   The rendered children of the page variant.
   * @param array $element
   *   The render array being rendered.
   *
   * @return string|\Drupal\Component\Render\MarkupInterface
   *   The rendered children with the placeholder resolved.
   *
   * @see core/modules/system/templates/html.html.twig
   * @see core/modules/system/templates/page.html.twig
   */
  public static function resolveMainContentAnchor(string|MarkupInterface $children, array $element): string|MarkupInterface {
    $html = (string) $children;
    if (!\str_contains($html, self::MAIN_CONTENT_ANCHOR_PLACEHOLDER)) {
      return $children;
    }
    // Only the absence of an existing id="main-content" warrants an anchor. The
    // attribute name is matched case-insensitively (HTML attribute names are),
    // but the id value is matched case-sensitively and bounded: fragment
    // navigation to the skip link's `#main-content` is case-sensitive and must
    // not match `Main-Content`, and `main-content-foo` is a different id.
    // @see core/modules/system/templates/html.html.twig
    $has_anchor = \preg_match('/(?<![-\w])(?i:id)\s*=\s*(?:"main-content"|\'main-content\'|main-content(?![\w-]))/', $html) === 1;
    $replacement = $has_anchor ? '' : self::MAIN_CONTENT_ANCHOR;
    return Markup::create(\str_replace(self::MAIN_CONTENT_ANCHOR_PLACEHOLDER, $replacement, $html));
  }

  /**
   * {@inheritdoc}
   */
  public static function trustedCallbacks(): array {
    return ['resolveMainContentAnchor'];
  }

}
