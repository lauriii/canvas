<?php

declare(strict_types=1);

namespace Drupal\canvas\Controller;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\AutoSave\Workspace\AutoSaveWorkspace;
use Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave;
use Drupal\canvas\CanvasUriDefinitions;
use Drupal\canvas\Config\ThemeSettingsDiscovery;
use Drupal\canvas\ContentTemplateRepository;
use Drupal\canvas\Entity\BrandKit;
use Drupal\canvas\Entity\ComponentTreeEntityInterface;
use Drupal\canvas\Entity\ContentTemplate;
use Drupal\canvas\Entity\Folder;
use Drupal\canvas\Entity\JavaScriptComponent;
use Drupal\canvas\Entity\PageVariant;
use Drupal\canvas\Entity\Pattern;
use Drupal\canvas\Extension\CanvasExtensionPluginManager;
use Drupal\canvas\Extension\CanvasExtensionTypeEnum;
use Drupal\canvas\GlobalImports;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItem;
use Drupal\canvas\Resource\CanvasResourceLink;
use Drupal\canvas\Resource\CanvasResourceLinkCollection;
use Drupal\Component\Utility\Html;
use Drupal\Core\Access\AccessResult;
use Drupal\Core\Asset\LibraryDiscoveryInterface;
use Drupal\Core\Cache\CacheableMetadata;
use Drupal\Core\Config\ConfigFactoryInterface;
use Drupal\Core\Entity\EntityFieldManagerInterface;
use Drupal\Core\Entity\EntityInterface;
use Drupal\Core\Entity\EntityTypeBundleInfoInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Extension\ModuleHandlerInterface;
use Drupal\Core\Field\WidgetPluginManager;
use Drupal\Core\Language\LanguageInterface;
use Drupal\Core\Language\LanguageManagerInterface;
use Drupal\Core\Render\HtmlResponse;
use Drupal\Core\Render\RendererInterface;
use Drupal\Core\Routing\UrlGeneratorInterface;
use Drupal\Core\Session\AccountInterface;
use Drupal\Core\Template\Attribute;
use Drupal\Core\Theme\ThemeInitializationInterface;
use Drupal\Core\Theme\ThemeManagerInterface;
use Drupal\Core\Url;
use Drupal\workspaces\WorkspaceManagerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

final class CanvasController {

  public function __construct(
    protected ThemeManagerInterface $themeManager,
    protected readonly ConfigFactoryInterface $configFactory,
    #[Autowire(service: 'plugin.manager.field.widget')]
    protected readonly WidgetPluginManager $fieldWidgetPluginManager,
    private readonly ModuleHandlerInterface $moduleHandler,
    private readonly LibraryDiscoveryInterface $libraryDiscovery,
    private readonly RendererInterface $renderer,
    private readonly ThemeInitializationInterface $themeInitialization,
    private readonly AccountInterface $currentUser,
    private readonly EntityTypeManagerInterface $entityTypeManager,
    private readonly EntityFieldManagerInterface $entityFieldManager,
    private readonly EntityTypeBundleInfoInterface $entityTypeBundleInfo,
    private readonly UrlGeneratorInterface $urlGenerator,
    private readonly CanvasExtensionPluginManager $extensionPluginManager,
    private readonly ThemeSettingsDiscovery $themeSettingsDiscovery,
    private readonly GlobalImports $globalImports,
    private readonly ContentTemplateRepository $contentTemplateRepository,
    private readonly LanguageManagerInterface $languageManager,
    private readonly WorkspaceAutoSave $workspaceAutoSave,
    // NULL while a 1.x site has not yet run canvas_update_11201().
    #[Autowire(service: 'workspaces.manager')]
    private readonly ?WorkspaceManagerInterface $workspaceManager,
  ) {}

  private const HTML = <<<HTML
<!doctype html>
<html {{ html_attributes }}>
<head>
  <head-placeholder token="HEAD-HERE-PLEASE">
  <meta charset="UTF-8">
  <meta name="viewport"
        content="width=device-width, user-scalable=no, initial-scale=1.0, maximum-scale=1.0, minimum-scale=1.0">
  <css-placeholder token="CSS-HERE-PLEASE">
  <js-placeholder token="JS-HERE-PLEASE">
  <title>Drupal Canvas</title>
  <style>
    .canvas-loading {
      font-family: sans-serif;
      opacity: 0.5;
      display: flex;
      justify-content: center;
      align-items: center;
      inset: 0;
      position: fixed;
      animation: pulseLoading 2s infinite;
    }

    @keyframes pulseLoading {
      0%, 100% {
          opacity: 1;
      }
      50% {
          opacity: 0.5;
      }
    }
  </style>
</head>
<body {{ body_attributes }}>
  <div id="canvas" class="canvas-container"><div class="canvas-loading">Loading Drupal Canvas…</div></div>
</body>
</html>
HTML;

  public function __invoke(?string $entity_type, ?EntityInterface $entity) : HtmlResponse {
    // @phpstan-ignore-next-line function.alreadyNarrowedType
    \assert($this->validateTransformAssetLibraries());
    // Editing happens in a workspace. When the session holds none, Main is
    // negotiated for this request and for every Canvas API request, and never
    // stored in the session: leaving the editor from Main lands in Live.
    // @see \Drupal\canvas\Workspace\CanvasMainWorkspaceNegotiator
    $canvas_module_path = $this->moduleHandler->getModule('canvas')->getPath();
    $dev_mode = $this->moduleHandler->moduleExists('canvas_dev_mode');
    // @todo Remove the use of 'canvas_dev_cd' flag in https://git.drupalcode.org/project/canvas/-/work_items/3591732
    $dev_conflict_detection = $this->moduleHandler->moduleExists('canvas_dev_cd');
    $content_translation_enabled = $this->moduleHandler->moduleExists('content_translation');
    $config_translation_enabled = $this->moduleHandler->moduleExists('config_translation');
    // ⚠️ This is highly experimental and *will* be refactored.
    $ai_extension_available = $this->moduleHandler->moduleExists('canvas_ai');
    // ⚠️ This is highly experimental and *will* be refactored.
    $personalization_extension_available = $this->moduleHandler->moduleExists('canvas_personalization');
    $workflows_extension_available = $this->moduleHandler->moduleExists('canvas_workflows');
    $system_site_config = $this->configFactory->get('system.site');
    $entity_types_with_keys = [];
    $entity_type_labels = [];
    $content_template_entity_types = [];
    $all_definitions = $this->entityTypeManager->getDefinitions();
    foreach ($all_definitions as $entity_type_id => $entity_type_definition) {
      $is_template_supported = ContentTemplateRepository::isSupportedEntityType($entity_type_definition);
      if ($is_template_supported) {
        $has_bundle_support = $entity_type_definition->hasKey('bundle');
        $content_template_entity_types[$entity_type_id] = [
          'label' => (string) $entity_type_definition->getLabel(),
          'bundleCollectionLabel' => $this->contentTemplateRepository->getBundleCollectionLabel($entity_type_id),
          'bundleLabel' => $has_bundle_support ? $entity_type_definition->getBundleLabel() : NULL,
        ];
      }
      if ($is_template_supported || $entity_type_definition->entityClassImplements(ComponentTreeEntityInterface::class)) {
        $bundles = $this->entityTypeBundleInfo->getBundleInfo($entity_type_id);
        $entity_types_with_keys[$entity_type_id] = $entity_type_definition->getKeys();
        $entity_type_labels[$entity_type_id] = \array_map(fn($bundle) => $bundle['label'], $bundles);
      }
    }
    $extensions = $this->extensionPluginManager->getDefinitions();

    // Build the page-extensions list: any extension that declares type=page
    // in its .canvas_extension.yml is automatically promoted to a full-page
    // Canvas app. Extensions self-promote; no allowlist in core is required.
    $page_extensions = [];
    foreach ($extensions as $ext) {
      /** @var \Drupal\canvas\Extension\CanvasExtensionInterface $ext */
      if ($ext->getType() === CanvasExtensionTypeEnum::Page) {
        // Hide page extensions the current user cannot access. The same
        // permissions are enforced on the canvas.boot.app route.
        // @see \Drupal\canvas\Access\ExtensionPageAccessCheck
        $missing_permissions = \array_filter($ext->getPermissions(), fn (string $permission): bool => !$this->currentUser->hasPermission($permission));
        if ($missing_permissions !== []) {
          continue;
        }
        $page_extensions[] = [
          'id' => $ext->id(),
          'name' => (string) $ext->label(),
          'url' => Url::fromRoute('canvas.boot.app', ['extension_id' => $ext->id()])->toString(),
          'extension_url' => $ext->getUrl(),
          'icon' => $ext->getIcon(),
        ];
      }
    }

    // Get theme-level Canvas settings from the default theme.
    $theme_config = $this->configFactory->get('system.theme');
    $default_theme_name = $theme_config->get('default');
    $theme_settings = $this->themeSettingsDiscovery->getSettings($default_theme_name);

    $all_content_entity_create_links = $this->getAllContentEntityCreateLinks();
    // From the "content entity create" link collection, construct a nested
    // representation that makes things simple for the Canvas UI: entity type
    // IDs as top-level keys, bundles as second level keys, labels as values.
    $content_entity_create_operations = [];
    foreach ($all_content_entity_create_links->getIterator() as $entity_type_id_and_bundle => $create_link) {
      [$entity_type_id, $bundle] = explode(':', $entity_type_id_and_bundle);
      \assert($create_link instanceof CanvasResourceLink);
      $content_entity_create_operations[$entity_type_id][$bundle] = $create_link->getTargetAttributes()['label'];
    }

    // STATE_CONFIGURABLE excludes locked system placeholders (und/zxx) and
    // returns only languages visible at /admin/config/regional/language —
    // the only languages with URL prefixes a user can preview content in.
    // @see \Drupal\language\ConfigurableLanguageManager::isMultilingual()
    $languages_data = [];
    foreach ($this->languageManager->getLanguages(LanguageInterface::STATE_CONFIGURABLE) as $language) {
      $languages_data[] = [
        'id' => $language->getId(),
        'name' => $language->getName(),
        'direction' => $language->getDirection(),
        'isDefault' => $language->isDefault(),
      ];
    }
    $languages_cacheability = (new CacheableMetadata())->setCacheTags(['config:configurable_language_list']);

    // The absolute base URL of this Drupal site, without a trailing slash. The
    // UI passes it to commands that need to reach the site from elsewhere,
    // such as the headless frontend scaffolding command.
    $site_url = rtrim(Url::fromRoute('<front>')->setAbsolute()->toString(), '/');
    $site_url_cacheability = (new CacheableMetadata())->setCacheContexts(['url.site']);

    // Publishing needs the Canvas permission for the route and publish access
    // to the staging workspace; hide the button when either is missing. For
    // Main the Canvas permission is that access; a named workspace needs
    // core's.
    // @see \Drupal\canvas\Controller\ApiAutoSaveController::post()
    // @see \Drupal\canvas\Workspace\CanvasMainWorkspaceProvider::checkAccess()
    $publish_access = AccessResult::allowedIfHasPermission($this->currentUser, AutoSaveManager::PUBLISH_PERMISSION);
    if ($publish_access->isAllowed()) {
      $staging_workspace = $this->entityTypeManager->getStorage('workspace')->load($this->workspaceAutoSave->getStagingWorkspaceId());
      $publish_access = $staging_workspace === NULL
        ? AccessResult::forbidden('The staging workspace does not exist.')
        : $publish_access->andIf($staging_workspace->access('publish', $this->currentUser, TRUE));
    }

    return (new HtmlResponse($this->buildHtml()))
      ->addCacheableDependency($extensions)
      ->addCacheableDependency($system_site_config)
      ->addCacheableDependency($all_content_entity_create_links)
      ->addCacheableDependency($languages_cacheability)
      ->addCacheableDependency($site_url_cacheability)
      ->addCacheableDependency(CacheableMetadata::createFromObject($publish_access))
      ->setAttachments([
        'library' => [
          'canvas/canvas-ui',
          'canvas/extensions',
          ...$this->getTransformAssetLibraries(),
        // `drupalSettings.canvasData.v0` must be unconditionally present: in
        // case the user starts creating/editing code components.
        // This is also how draft/auto-save code components ensure all
        // "canvas data" is always available.
        // @see \Drupal\canvas\Hook\LibraryHooks::libraryInfoBuild()
          'canvas/canvasData.v0',
        ],
        'drupalSettings' => [
          'canvas' => [
            'base' => $entity_type !== NULL && $entity !== NULL
              ? Url::fromRoute('canvas.boot.entity', [
                'entity_type' => $entity_type,
                'entity' => $entity->id(),
              ])->getInternalPath()
              : Url::fromRoute('canvas.boot.empty')->getInternalPath(),
            'entityTypeKeys' => $entity_types_with_keys,
            'entityTypeLabels' => $entity_type_labels,
            'contentTemplateEntityTypes' => $content_template_entity_types,
            'devMode' => $dev_mode,
            // @todo Remove the use of 'canvas_dev_cd' flag in https://git.drupalcode.org/project/canvas/-/work_items/3591732
            'devConflictDetectionMode' => $dev_conflict_detection,
            'contentTranslationEnabled' => $content_translation_enabled,
            'configTranslationEnabled' => $config_translation_enabled,
            'languages' => $languages_data,
            'extensionsAvailable' => count($extensions) > 0,
            'pageExtensions' => $page_extensions,
            'aiExtensionAvailable' => $ai_extension_available,
            'personalizationExtensionAvailable' => $personalization_extension_available,
            'workflowsExtensionAvailable' => $workflows_extension_available,
            'canvasModulePath' => $canvas_module_path,
            'permissions' => [
              'pageVariants' => $this->currentUser->hasPermission(PageVariant::ADMIN_PERMISSION),
              'patterns' => $this->currentUser->hasPermission(Pattern::ADMIN_PERMISSION),
              'brandKit' => $this->currentUser->hasPermission(BrandKit::ADMIN_PERMISSION),
              'codeComponents' => $this->currentUser->hasPermission(JavaScriptComponent::ADMIN_PERMISSION),
              'contentTemplates' => $this->currentUser->hasPermission(ContentTemplate::ADMIN_PERMISSION),
              'publishChanges' => $publish_access->isAllowed(),
              'folders' => $this->currentUser->hasPermission(Folder::ADMIN_PERMISSION),
              'configureLanguages' => $this->currentUser->hasPermission('administer languages'),
            ],
            'contentEntityCreateOperations' => $content_entity_create_operations,
            'homepagePath' => $system_site_config->get('page.front'),
            'siteName' => $system_site_config->get('name'),
            'siteUrl' => $site_url,
            'loginUrl' => $this->urlGenerator->generateFromRoute('user.login'),
            'viewports' => $theme_settings['viewports'] ?? [],
            'workspaces' => $this->buildWorkspaceSettings(),
          ],
          // Override actual `canvasData` with dummy data for code component
          // editor development purposes.
          'canvasData' => [
            'v0' => [
              'pageTitle' => 'This is a page title for testing purposes',
              'breadcrumbs' => [
                0 => [
                  'key' => '<front>',
                  'text' => 'Home',
                  'url' => \base_path(),
                ],
                1 => [
                  'key' => 'user.page',
                  'text' => 'My account',
                  'url' => \base_path() . 'user',
                ],
              ],
              // Set to NULL since there is no associated entity when a code
              // component is open in the code editor.
              // (Nor when e.g. on the /user/login route.)
              'mainEntity' => NULL,
            ],
          ],
        ],
        // Note: the tokens here are under our control, and this accepts no user
        // input. Hence these hardcoded tokens are fine.
        'html_response_attachment_placeholders' => [
          'head' => '<head-placeholder token="HEAD-HERE-PLEASE">',
          'styles' => '<css-placeholder token="CSS-HERE-PLEASE">',
          'scripts' => '<js-placeholder token="JS-HERE-PLEASE">',
        ],
        'import_maps' => $this->globalImports->getImportMap(),
      ]);
  }

  /**
   * Sets the <html> and <body> attributes on the static HTML.
   *
   * Replaces:
   * - `{{ html_attributes }}`
   * - `{{ body_attributes }}`
   *
   * Does not replace (handled by HtmlResponseAttachmentsProcessor):
   * - `<css-placeholder token="CSS-HERE-PLEASE">`
   * - `<js-placeholder token="JS-HERE-PLEASE">`
   *
   * @see \Drupal\Core\Render\HtmlResponseAttachmentsProcessor
   */
  private function buildHtml(): string {
    $theme_config = $this->configFactory->get('system.theme');
    $admin = (string) $theme_config->get('admin');
    $admin_theme_name = $admin !== '' ? $admin : $theme_config->get('default');
    $active_admin_theme = $this->themeInitialization->getActiveThemeByName($admin_theme_name);
    $actual_active_theme = $this->themeManager->getActiveTheme();
    $this->themeManager->setActiveTheme($active_admin_theme);
    // Create a temporary rendered html element so we can extract the attributes
    // and add them to this response. This ensures things like langcode and text
    // direction are added to the html tag as expected.
    // @see template_preprocess_html()
    // @see hook_preprocess_html()
    $html_stub = [
      '#theme' => 'html',
      'page' => [],
    ];
    $other_html = Html::load((string) $this->renderer->render($html_stub));

    // Get item 1 so it is the <html> and <body> tags rendered by Drupal, vs
    // the ones the DOMDocument returned by HTML::load() wraps everything in.
    $html_element = $other_html->getElementsByTagName('html')->item(1);
    $body_element = $other_html->getElementsByTagName('body')->item(1);

    $html_attributes = new Attribute();
    $body_attributes = new Attribute();

    if ($html_element) {
      foreach (($html_element->attributes ?? []) as $attribute) {
        $html_attributes->setAttribute($attribute->name, $attribute->value);
      }
    }
    if ($body_element) {
      foreach (($body_element->attributes ?? []) as $attribute) {
        $body_attributes->setAttribute($attribute->name, $attribute->value);
      }
    }
    $this->themeManager->setActiveTheme($actual_active_theme);
    // TRICKY: don't use core/modules/system/templates/html.html.twig nor that
    // of a theme, because those include the skip link, which assumes the
    // presence of #main-content, which does not exist in the Canvas UI.
    $build = [
      '#type' => 'inline_template',
      '#template' => self::HTML,
      '#context' => [
        'body_attributes' => $body_attributes,
        'html_attributes' => $html_attributes,
      ],
    ];
    return (string) $this->renderer->renderInIsolation($build);
  }

  /**
   * Finds all asset libraries whose name starts with `canvas.transform.`.
   *
   * @return string[]
   *   A list of asset libraries.
   *
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase
   */
  private function getTransformAssetLibraries(): array {
    $libraries = [];
    foreach (\array_keys($this->moduleHandler->getModuleList()) as $module) {
      $module_transforms = \array_filter(\array_keys($this->libraryDiscovery->getLibrariesByExtension($module)), static fn (string $library_name) => \str_starts_with($library_name, 'canvas.transform.'));
      $libraries = [
        ...$libraries,
        ...\array_map(fn ($lib_name) => "$module/$lib_name", $module_transforms),
      ];
    }
    return $libraries;
  }

  /**
   * The workspace context for the editor boot payload.
   *
   * Provides the active workspace and the workspace this session stages into.
   * It carries no per-entity data such as the cross-workspace lock: every
   * editor URL boots through the entity-less route, so the layout response is
   * the source for that.
   *
   * @return array<string, mixed>
   *
   * @see \Drupal\canvas\PathProcessor\CanvasPathProcessor
   * @see \Drupal\canvas\Controller\ApiLayoutController::get()
   * @see https://git.drupalcode.org/project/canvas/-/work_items/3567161
   */
  private function buildWorkspaceSettings(): array {
    $settings = [
      'activeWorkspace' => NULL,
      // Where this session's writes stage: the active workspace, or Main. The
      // client names it on publish so a session another tab switched can't
      // publish something else.
      'stagingWorkspaceId' => $this->workspaceAutoSave->getStagingWorkspaceId(),
    ];
    $active = $this->workspaceManager?->getActiveWorkspace();
    if ($active !== NULL) {
      $settings['activeWorkspace'] = [
        'id' => (string) $active->id(),
        'label' => (string) $active->label(),
        'isDefault' => $active->id() === AutoSaveWorkspace::ID,
      ];
    }
    return $settings;
  }

  /**
   * Ensures developers are informed when using missing client-side transforms.
   */
  private function validateTransformAssetLibraries(): true {
    // Find all used client-side transforms.
    $transforms = [];
    foreach ($this->fieldWidgetPluginManager->getDefinitions() as $definition) {
      if (!isset($definition['canvas']['transforms']) || !\is_array($definition['canvas']['transforms'])) {
        continue;
      }
      $transforms = [...$transforms, ...\array_keys($definition['canvas']['transforms'])];
    }
    $transforms = array_unique($transforms);

    // Detect used client-side transforms without a corresponding asset library.
    $encountered_transform_asset_libraries = \array_map(
      fn (string $asset_library): string => substr($asset_library, strpos($asset_library, '/') + strlen('/canvas.transform.')),
      $this->getTransformAssetLibraries(),
    );
    $missing = array_diff($transforms, $encountered_transform_asset_libraries);
    if (!empty($missing)) {
      throw new \LogicException(\sprintf("Client-side transforms '%s' encountered without corresponding asset libraries.", implode("', '", $missing)));
    }

    return TRUE;
  }

  /**
   * Returns the content entity create links, respecting access control.
   *
   * @return \Drupal\canvas\Resource\CanvasResourceLinkCollection
   *   Returns a link collection with links keyed by `entity type ID:bundle`.
   */
  private function getAllContentEntityCreateLinks(): CanvasResourceLinkCollection {
    $links = new CanvasResourceLinkCollection([]);
    $field_map = $this->entityFieldManager->getFieldMapByFieldType(ComponentTreeItem::PLUGIN_ID);
    $links->addCacheTags([
      // Invalidate whenever field definitions are modified.
      'entity_field_info',
      // Invalidate whenever the set of bundles changes.
      'entity_bundles',
      // Invalidate whenever the set of entity types changes.
      'entity_types',
    ]);
    foreach ($field_map as $entity_type_id => $detail) {
      $bundleInfo = $this->entityTypeBundleInfo->getBundleInfo($entity_type_id);
      $field_names = \array_keys($detail);
      // This assumes one component tree field per bundle/entity.
      // If this assumption is willing to change, will need to be updated in
      // https://www.drupal.org/i/3526189.
      foreach ($field_names as $field_name) {
        $bundles = $detail[$field_name]['bundles'];
        foreach ($bundles as $bundle) {
          $access = $this->entityTypeManager->getAccessControlHandler($entity_type_id)->createAccess($bundle, return_as_object: TRUE);
          \assert($access instanceof AccessResult);
          if ($access->isAllowed()) {
            $links = $links->withLink(
              "$entity_type_id:$bundle",
              new CanvasResourceLink(
                $access,
                Url::fromRoute('canvas.api.content.create', [
                  // @todo Add bundle support in https://www.drupal.org/i/3513566
                  'entity_type' => $entity_type_id,
                ]),
                CanvasUriDefinitions::LINK_REL_CREATE,
                ['label' => (string) $bundleInfo[$bundle]['label']],
              )
            );
          }
          else {
            $links->addCacheableDependency($access);
          }
        }
      }
    }
    return $links;
  }

}
