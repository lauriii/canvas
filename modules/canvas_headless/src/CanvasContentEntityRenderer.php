<?php

declare(strict_types=1);

namespace Drupal\canvas_headless;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\ComponentSource\ComponentSourceManager;
use Drupal\canvas\Entity\ComponentTreeConfigEntityBase;
use Drupal\canvas\Entity\ComponentTreeEntityInterface;
use Drupal\canvas\Entity\ContentTemplate;
use Drupal\canvas\Entity\PageVariant;
use Drupal\canvas\Entity\Pattern;
use Drupal\canvas\EntityHandlers\ContentTemplateAwareViewBuilder;
use Drupal\canvas\PageVariantResolver;
use Drupal\canvas\Plugin\DisplayVariant\CanvasPageVariant;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList;
use Drupal\Core\Cache\CacheableMetadata;
use Drupal\Core\Config\ConfigFactoryInterface;
use Drupal\Core\Entity\ContentEntityInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * Builds content only when Canvas owns the entity's full rendered output.
 */
final class CanvasContentEntityRenderer {

  private const string THEME_PAGE_TEMPLATE_COMPONENT_PREFIX = 'theme_page_template.';

  public function __construct(
    private readonly EntityTypeManagerInterface $entityTypeManager,
    private readonly AutoSaveManager $autoSaveManager,
    private readonly PageVariantResolver $pageVariantResolver,
    private readonly ConfigFactoryInterface $configFactory,
    private readonly ComponentSourceManager $componentSourceManager,
    #[Autowire(service: 'logger.channel.canvas')]
    private readonly LoggerInterface $logger,
  ) {}

  /**
   * Resolves and builds the Canvas rendering strategy for an entity.
   *
   * @param bool $is_entity_preview
   *   Whether the route selected an exact preview entity whose render array
   *   must remain uncached when nested inside a page variant.
   *
   * @return array{build: ?array, cacheability: \Drupal\Core\Cache\CacheableMetadata}
   *   The Canvas render array, or NULL when Canvas does not render the entity,
   *   plus dependencies that determined the result.
   */
  public function build(
    ContentEntityInterface $entity,
    string $view_mode,
    bool $is_preview,
    ?string $preview_language = NULL,
    bool $is_entity_preview = FALSE,
  ): array {
    [$build, $template, $cacheability] = $this->buildEntityContent(
      $entity,
      $view_mode,
      $is_preview,
      $preview_language,
    );

    // Page variants provide the chrome for a canonical page. Other view modes
    // render only their content template, matching the coupled preview.
    if ($build === NULL || $view_mode !== 'full') {
      return [
        'build' => $build,
        'cacheability' => $cacheability,
      ];
    }

    $variant = $this->pageVariantResolver->resolve(
      $entity,
      $template,
      $is_preview,
    );
    if ($variant === NULL) {
      return [
        'build' => $build,
        'cacheability' => $cacheability,
      ];
    }
    $cacheability->addCacheableDependency($variant);

    // Theme page templates reproduce Drupal's coupled page.html.twig and are
    // not part of a headless application's component tree. Ignore the complete
    // variant rather than rendering its wrapper as markup. The already built
    // main content still determines whether Canvas manages this route.
    if (!self::isHeadlessCompatiblePageVariant($variant)) {
      return [
        'build' => $build,
        'cacheability' => $cacheability,
      ];
    }

    if ($is_entity_preview) {
      // Like core's NodePreviewController, disable caching on the entity build
      // before page wrapping. The outer page's max-age does not prevent nested
      // entity render cache hits or writes.
      $build['#cache']['max-age'] = 0;
    }

    // Keep the editable content region at the page variant's marker. Without
    // this renderless wire element, SDK renderers can only put the region
    // boundary around the complete tree, including page chrome.
    $main_content = $is_preview
      ? [
        CanvasContentSerializer::PREVIEW_CONTENT_REGION_RENDER_PROPERTY => TRUE,
        'content' => $build,
      ]
      : $build;
    $messages_block_displayed = FALSE;
    $main_content_injected = FALSE;
    // Host prop sources in the variant's tree evaluate against the entity, as
    // in the coupled display variant.
    // @see \Drupal\canvas\Plugin\DisplayVariant\CanvasPageVariant::buildPageVariant()
    $tree = $is_preview ? self::previewComponentTree($variant, $preview_language) : $variant->getComponentTree();
    // The entity's content template fills the variant's exposed slots, if it
    // explicitly selects this variant. Its cacheability is already included. A
    // preview merges in translations, as for the variant.
    if ($template !== NULL) {
      $tree = $variant->getFilledComponentTree($template->getVariantSlotFillsFor($variant, $entity, $is_preview ? $preview_language : NULL), $tree);
    }
    $build = CanvasPageVariant::renderComponentTree(
      $tree,
      $variant,
      $is_preview,
      $messages_block_displayed,
      $main_content,
      (string) $entity->label(),
      $main_content_injected,
      $entity,
    );
    // Like the coupled display variant, never drop the entity content when no
    // "Page content" marker received it. In preview, the appended content
    // keeps its content region wrapper.
    if (!$main_content_injected) {
      $build = CanvasPageVariant::appendMissedMainContent($build, $main_content, $variant, $this->logger);
    }
    return [
      'build' => $build,
      'cacheability' => $cacheability,
    ];
  }

  /**
   * Builds only the entity's Canvas-managed content, without page chrome.
   *
   * @return array{build: ?array, cacheability: \Drupal\Core\Cache\CacheableMetadata}
   *   The Canvas render array, or NULL when Canvas does not render the entity,
   *   plus dependencies that determined the result.
   */
  public function buildEntity(
    ContentEntityInterface $entity,
    string $view_mode,
    bool $is_preview,
  ): array {
    [$build, , $cacheability] = $this->buildEntityContent(
      $entity,
      $view_mode,
      $is_preview,
    );

    return [
      'build' => $build,
      'cacheability' => $cacheability,
    ];
  }

  /**
   * Builds the entity-scoped Canvas renderable before page-level chrome.
   *
   * @return array{?array, ?ContentTemplate, \Drupal\Core\Cache\CacheableMetadata}
   *   The entity render array, resolved content template, and the dependencies
   *   that determined that result.
   */
  private function buildEntityContent(
    ContentEntityInterface $entity,
    string $view_mode,
    bool $is_preview,
    ?string $preview_language = NULL,
  ): array {
    $template = NULL;
    $view_builder = NULL;
    $cacheability = (new CacheableMetadata())
      // A Canvas-owned content build can gain or lose page chrome when the
      // headless-compatible site default changes.
      ->addCacheableDependency($this->configFactory->get('canvas.settings'));
    if ($is_preview) {
      $cacheability->addCacheTags([AutoSaveManager::CACHE_TAG]);
    }
    if ($preview_language !== NULL) {
      $cacheability->addCacheContexts(['languages:language_interface', 'languages:language_content']);
    }

    if ($entity instanceof ComponentTreeEntityInterface) {
      $build = $entity
        ->getComponentTree()
        ->toRenderable($entity, $is_preview);
    }
    else {
      $entity_type = $this->entityTypeManager
        ->getDefinition($entity->getEntityTypeId());
      if ($entity_type->hasHandlerClass('view_builder')) {
        $candidate = $this->entityTypeManager
          ->getViewBuilder($entity->getEntityTypeId());
        if ($candidate instanceof ContentTemplateAwareViewBuilder) {
          $view_builder = $candidate;
        }
      }

      $template = ContentTemplate::loadForEntity($entity, $view_mode);
      $cacheability->addCacheTags(
        $this->entityTypeManager
          ->getDefinition(ContentTemplate::ENTITY_TYPE_ID)
          ->getListCacheTags(),
      );
      if ($is_preview) {
        if ($template !== NULL) {
          $auto_save = $this->autoSaveManager->getAutoSaveEntity($template);
          $cacheability->addCacheableDependency($auto_save);
          if ($auto_save->entity instanceof ContentTemplate) {
            $template = $auto_save->entity;
            $template->setStatus(TRUE);
          }
          elseif (!$template->status()) {
            $template = clone $template;
            $template->setStatus(TRUE);
          }
        }
      }
      if ($template !== NULL) {
        $cacheability->addCacheableDependency($template);
      }
      if ($is_preview && $template !== NULL) {
        if ($preview_language !== NULL) {
          // Auto-saved config lives outside the config override system. Merge
          // translations onto its draft tree, as the coupled preview does.
          $template = clone $template;
          $template->setComponentTree(self::previewComponentTree($template, $preview_language)->getValue());
        }
        $build = $template->build($entity, isPreview: TRUE);
      }
      else {
        $build = $view_builder !== NULL && $template?->status()
          ? $view_builder->build($view_builder->view($entity, $view_mode))
          : NULL;
      }
    }

    return [$build, $template, $cacheability];
  }

  /**
   * Builds the edited page variant itself for a headless editor preview.
   *
   * By default this renders the auto-saved tree directly, including temporarily
   * invalid drafts and the page content marker's editor placeholder. Excluding
   * auto-saves renders saved trees and components without editor placeholders.
   *
   * @return array{build: ?array, cacheability: \Drupal\Core\Cache\CacheableMetadata}
   *   The page variant render array, or NULL for a theme-backed variant, plus
   *   its cacheability.
   */
  public function buildPageVariantPreview(PageVariant $variant, ?string $preview_language = NULL, bool $use_auto_save = TRUE): array {
    $cacheability = (new CacheableMetadata())
      ->addCacheableDependency($variant);
    if ($preview_language !== NULL) {
      $cacheability->addCacheContexts(['languages:language_interface', 'languages:language_content']);
    }
    if ($use_auto_save) {
      $auto_save = $this->autoSaveManager->getAutoSaveEntity($variant);
      $cacheability->addCacheableDependency($auto_save);
      if ($auto_save->entity instanceof PageVariant) {
        $variant = $auto_save->entity;
        $cacheability->addCacheableDependency($variant);
      }
    }

    if (!self::isHeadlessCompatiblePageVariant($variant)) {
      return self::unsupported($cacheability);
    }

    // The edited variant has no route entity: use the same empty stand-in
    // host as the coupled editor preview.
    // @see \Drupal\canvas\Entity\PageVariant::createEmptyTargetEntity()
    return [
      'build' => ($use_auto_save ? self::previewComponentTree($variant, $preview_language) : $variant->getComponentTree())
        ->toRenderable($variant, isPreview: $use_auto_save, hostEntity: $variant->createEmptyTargetEntity()),
      'cacheability' => $cacheability,
    ];
  }

  /**
   * Builds a pattern's component tree on its own for a headless preview.
   *
   * Patterns have no host entity, so their tree renders standalone, as in
   * \Drupal\canvas\Entity\Pattern::normalizeForClientSide(). The pattern
   * editor renders the auto-saved tree. Library previews exclude auto-saves to
   * render the saved tree, which is what inserting the pattern copies. Both
   * render as editor previews, with component instances updated to the active
   * component versions, as the editor and the Library serve them.
   *
   * @return array{build: array, cacheability: \Drupal\Core\Cache\CacheableMetadata}
   *   The pattern render array and its cacheability.
   */
  public function buildPatternPreview(Pattern $pattern, ?string $preview_language = NULL, bool $use_auto_save = TRUE): array {
    $cacheability = (new CacheableMetadata())
      ->addCacheableDependency($pattern);
    if ($preview_language !== NULL) {
      $cacheability->addCacheContexts(['languages:language_interface', 'languages:language_content']);
    }
    if ($use_auto_save) {
      $auto_save = $this->autoSaveManager->getAutoSaveEntity($pattern);
      $cacheability->addCacheableDependency($auto_save);
      if ($auto_save->entity instanceof Pattern) {
        $pattern = $auto_save->entity;
        $cacheability->addCacheableDependency($pattern);
      }
    }

    // Inserting a pattern copies its component instances updated to the active
    // component versions, so render the same inputs. Update only the rendered
    // tree, detached from the pattern: previews must never change the stored
    // pattern or its auto-save, and patterns have no staged translations to
    // reconcile.
    // @see \Drupal\canvas\Controller\ApiConfigControllers::normalize()
    // @see \Drupal\canvas\Entity\StagedLanguageConfigOverride
    $tree = self::previewComponentTree($pattern, $preview_language);
    $tree->setContext(NULL, NULL);
    $this->componentSourceManager->updateComponentInstances($tree);

    return [
      'build' => $tree->toRenderable($pattern, isPreview: TRUE),
      'cacheability' => $cacheability,
    ];
  }

  /**
   * Merges a read-only preview's translation override onto its staged tree.
   *
   * @see \Drupal\canvas\Plugin\DisplayVariant\CanvasPageVariant::getPreviewComponentTree()
   */
  private static function previewComponentTree(ComponentTreeConfigEntityBase $entity, ?string $language): ComponentTreeItemList {
    if ($language !== NULL && \array_key_exists($language, $entity->getTranslationLanguages(include_default: FALSE))) {
      return $entity->getTranslatedComponentTree($language);
    }
    return $entity->getComponentTree();
  }

  /**
   * Whether a page variant can be rendered by a headless application.
   */
  public static function isHeadlessCompatiblePageVariant(PageVariant $variant): bool {
    foreach ($variant->getComponentTree()->getValue() as $component) {
      $component_id = $component['component_id'] ?? NULL;
      if (\is_string($component_id) && \str_starts_with($component_id, self::THEME_PAGE_TEMPLATE_COMPONENT_PREFIX)) {
        return FALSE;
      }
    }
    return TRUE;
  }

  /**
   * Returns an unsupported decision with its cacheability.
   *
   * @return array{build: null, cacheability: \Drupal\Core\Cache\CacheableMetadata}
   *   The unsupported decision.
   */
  private static function unsupported(
    ?CacheableMetadata $cacheability = NULL,
  ): array {
    return [
      'build' => NULL,
      'cacheability' => $cacheability ?? new CacheableMetadata(),
    ];
  }

}
