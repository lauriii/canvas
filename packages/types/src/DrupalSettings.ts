import type { FormatType } from './FormatType';
import type { PropsValues } from './PropsValues';

export type Language = {
  id: string;
  name: string;
  direction: 'ltr' | 'rtl';
  isDefault: boolean;
};

export interface HeadlessSettings {
  // The active app's canonical base URL and all configured frontend URLs.
  frontendUrl: string;
  frontends: string[];
  // The app's origin, used to address and validate postMessage traffic.
  frontendOrigin: string;
  // The app's draft-mode activation endpoint; an assertion query parameter
  // is appended to form the iframe URL.
  draftUrl: string;
  // Drupal endpoint minting preview assertions (POST, X-CSRF-Token header).
  // Takes either entity_type + entity (activation) or path (renewal).
  assertionUrl: string;
}

export interface PageExtension {
  id: string;
  name: string;
  // The Canvas route that hosts the extension (/canvas/app/{id}).
  url: string;
  // The extension's own entry point, loaded inside the hosting page's iframe.
  extension_url: string;
  icon: string;
}

// A sub-agent the AI chat can route a request to.
export interface AiTool {
  id: string;
  label: string;
  description: string;
}

export interface DrupalSettings {
  canvas: {
    base: string;
    entityType: string;
    entity: string;
    entityTypeKeys: {
      [entityType: string]: {
        id: string;
        label: string;
        [key: string]: string;
      };
    };
    entityTypeLabels: {
      [entityType: string]: { [bundle: string]: string };
    };
    contentTemplateEntityTypes: {
      [entityTypeId: string]: {
        label: string;
        bundleCollectionLabel: string;
        bundleLabel: string | null;
      };
    };
    viewports?: {
      [viewportId: string]: number | string;
    };
    canvasLayoutRequestInProgress?: boolean[];
    layoutUtils: PropsValues;
    /**
     * Internal. The functions of the UI's useComponentSelection() hook, for
     * extensions that predate the extensions API. Set once by the UI; each
     * function acts on the current route and layout. Canvas' own code calls
     * the hook instead.
     *
     * @deprecated Extensions select a component with selectComponent() from
     *   `@drupal-canvas/extensions`. See ADR 0039.
     */
    componentSelectionUtils: PropsValues;
    // Internal. No supported replacement yet. The functions of the UI's
    // useEditorNavigation() hook, set and kept current like
    // componentSelectionUtils.
    navUtils: PropsValues;
    canvasModulePath: string;
    // Drupal URL of the built code editor preview script, including its content hash.
    codeEditorPreviewUrl: string;
    selectedComponent: string;
    devMode: boolean;
    // @todo Remove the use of 'canvas_dev_cd' flag in https://git.drupalcode.org/project/canvas/-/work_items/3591732
    devConflictDetectionMode: boolean;
    contentTranslationEnabled: boolean;
    configTranslationEnabled: boolean;
    languages: Language[];
    dialogCss: string[];
    extensionsAvailable: boolean;
    pageExtensions: PageExtension[];
    // ⚠️ This is highly experimental and *will* be refactored.
    aiExtensionAvailable: boolean;
    // Set by the canvas_dev_ai module's hook_js_settings_alter() to turn on AI chat features still in development; absent otherwise.
    aiDevMode?: boolean;
    // Set by the canvas_ai_legacy module's hook_js_settings_alter() to render the legacy AI chat; absent otherwise.
    aiLegacyMode?: boolean;
    // Tools the AI chat's Tools dropdown can offer. Absent or empty hides the dropdown trigger.
    ai?: {
      tools: AiTool[];
    };
    loginUrl: string;
    siteName: string;
    // The absolute base URL of the Drupal site, without a trailing slash.
    siteUrl: string;
    // ⚠️ This is highly experimental and *will* be refactored.
    personalizationExtensionAvailable: boolean;
    // ⚠️ This is highly experimental and *will* be refactored.
    canvasAiMaxFileSize: number;
    // Present when the user may generate Canvas Headless previews. Also gates
    // access to external components in the component library.
    canAccessHeadlessPreview?: boolean;
    // Present when the user may administer the site-wide frontend list,
    // independent of whether any frontend is configured yet.
    canAdministerHeadlessFrontends?: boolean;
    // Present when the Canvas Headless module embeds a frontend app in the
    // editor frame instead of the Drupal-rendered preview.
    headless?: HeadlessSettings;
  };
  canvasData: {
    v0: {
      langcode: string | null;
      pageTitle: string;
      branding: {
        homeUrl: string;
        siteName: string;
        siteSlogan: string;
      };
      baseUrl: string;
      breadcrumbs: Array<{
        key: string;
        text: string;
        url: string;
      }>;
      mainEntity: null | {
        bundle: string;
        entityTypeId: string;
        uuid: string;
        // The language requested via the URL (the negotiated content language).
        requestedLanguage: string;
        // The language the content actually rendered in. Falls back to the
        // default translation when the requested language has no translation,
        // so it can differ from `requestedLanguage`.
        renderedLanguage: string;
        // Every enabled site language, to support building a language switcher.
        // Includes the default translation and languages the entity is not yet
        // translated into (`translationAvailable: false`); the latter still
        // carry a URL that resolves to the fallback translation. Empty when the
        // entity type does not support translation or the site is monolingual.
        translations: Array<{
          langcode: string;
          // The language name in the current display language (e.g. "German").
          name: string;
          // The language's own native name (e.g. "Deutsch").
          nativeName: string;
          url: string;
          // Whether the entity has a translation in this language that the
          // current user may view.
          translationAvailable: boolean;
          // Whether this is the requested language (the URL/content language),
          // even when its content falls back to the default.
          current: boolean;
        }>;
      };
      jsonapiSettings: null | {
        apiPrefix: string;
      };
      themeAssets: {
        logo: { url: string };
        favicon: { url: string; mimeType: string };
      };
    };
  };
  canvasExtension: object;
  path: {
    baseUrl: string;
  };
  editor: {
    formats: {
      [key: string]: FormatType;
    };
  };
  ajaxPageState: {
    libraries: string;
    theme: string;
    theme_token: string;
  };
  langcode: string;
  transliteration_language_overrides: {
    [key: string]: {
      [key: string]: string;
    };
  };
}
