<?php

declare(strict_types=1);

namespace Drupal\canvas\Entity;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\AutoSaveEntity;
use Drupal\canvas\CanvasUriDefinitions;
use Drupal\canvas\ClientSideRepresentation;
use Drupal\canvas\ComponentDoesNotMeetRequirementsException;
use Drupal\canvas\ComponentMetadataRequirementsChecker;
use Drupal\canvas\ComponentSource\ComponentSourceManager;
use Drupal\canvas\EntityHandlers\JavascriptComponentStorage;
use Drupal\canvas\EntityHandlers\VisibleWhenDisabledCanvasConfigEntityAccessControlHandler;
use Drupal\canvas\Exception\ConstraintViolationException;
use Drupal\canvas\JsonSchemaInterpreter\JsonSchemaObjectRef;
use Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent;
use Drupal\canvas\PropExpressions\StructuredData\Coalescer;
use Drupal\canvas\PropExpressions\StructuredData\EntityFieldBasedPropExpressionInterface;
use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\canvas\PropExpressions\StructuredData\StructuredDataPropExpression;
use Drupal\canvas\PropExpressions\StructuredData\StructuredDataPropExpressionInterface;
use Drupal\canvas\PropShape\PropShape;
use Drupal\canvas\Resource\CanvasResourceLink;
use Drupal\canvas\Resource\CanvasResourceLinkCollection;
use Drupal\canvas\Style\ComponentStyles;
use Drupal\canvas\Style\StyleDeclaration;
use Drupal\canvas\TypedData\BetterEntityDataDefinition;
use Drupal\Component\Assertion\Inspector;
use Drupal\Component\Gettext\PoItem;
use Drupal\Component\Plugin\Exception\PluginNotFoundException;
use Drupal\Core\Access\AccessResult;
use Drupal\Core\Cache\Cache;
use Drupal\Core\Cache\RefinableCacheableDependencyInterface;
use Drupal\Core\Config\Entity\ConfigEntityBase;
use Drupal\Core\Config\Entity\ConfigEntityTypeInterface;
use Drupal\Core\Entity\Attribute\ConfigEntityType;
use Drupal\Core\Entity\EntityStorageInterface;
use Drupal\Core\Entity\Query\QueryInterface;
use Drupal\Core\Entity\TypedData\EntityDataDefinitionInterface;
use Drupal\Core\File\FileUrlGeneratorInterface;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Drupal\Core\Theme\Component\ComponentMetadata;
use Drupal\Core\Url;
use Symfony\Component\Validator\ConstraintViolation;
use Symfony\Component\Validator\Context\ExecutionContextInterface;

/**
 * @phpstan-import-type JsonSchema from \Drupal\canvas\JsonSchemaInterpreter\JsonSchemaType
 */
#[ConfigEntityType(
  id: self::ENTITY_TYPE_ID,
  label: new TranslatableMarkup('Code component'),
  label_singular: new TranslatableMarkup('code component'),
  label_plural: new TranslatableMarkup('code components'),
  label_collection: new TranslatableMarkup('Code components'),
  admin_permission: self::ADMIN_PERMISSION,
  handlers: [
    'storage' => JavascriptComponentStorage::class,
    'access' => VisibleWhenDisabledCanvasConfigEntityAccessControlHandler::class,
  ],
  entity_keys: [
    'id' => 'machineName',
    'label' => 'name',
    'status' => 'status',
  ],
  config_export: [
    'machineName',
    'name',
    'type',
    'props',
    'required',
    'slots',
    'js',
    'css',
    'translatableStrings',
    'dataDependencies',
    'styles',
    'style_limits',
    'style_parts',
  ],
  constraints: [
    'JsComponentHasValidAndSupportedSdcMetadata' => NULL,
    'JsComponentAssetsMatchType' => NULL,
  ],
)]
final class JavaScriptComponent extends ConfigEntityBase implements CanvasAssetInterface, FolderItemInterface {

  use CanvasAssetLibraryTrait;
  use ConfigUpdaterAwareEntityTrait;

  public const string ENTITY_TYPE_ID = 'js_component';
  public const string ADMIN_PERMISSION = 'administer code components';
  private const string ASSETS_DIRECTORY = 'assets://astro-island/';

  /**
   * The component machine name.
   */
  protected string $machineName;

  /**
   * The human-readable label of the component.
   */
  protected ?string $name;

  /**
   * The Code Component implementation type.
   */
  protected ?string $type = NULL;

  /**
   * The props of the component.
   */
  protected ?array $props = [];

  /**
   * The required props of the component.
   *
   * @var string[]
   */
  protected ?array $required = [];

  /**
   * The slots of the component.
   */
  protected ?array $slots = [];

  /**
   * The strings the JavaScript translates, or NULL when they are unknown.
   *
   * The code editor and the Canvas CLI find them in the source code; for
   * external code components, the external application's build does. Drupal
   * never parses JavaScript.
   *
   * @var list<array{source: string, plural?: string, context?: string}>|null
   *
   * @see ::getTranslatableStrings()
   */
  protected ?array $translatableStrings = NULL;

  /**
   * Data dependencies.
   */
  protected ?array $dataDependencies;

  /**
   * The core Style API styles this component accepts.
   *
   * A list of style IDs, `['*']` for every style it can receive as
   * `className` and `style`, or NULL (the default) for none. The component
   * applies `className` and `style` on its root.
   *
   * @var list<string>|null
   *
   * @see \Drupal\canvas\Style\ComponentStyles::forComponent()
   */
  protected ?array $styles = NULL;

  /**
   * Narrows which choices accepted styles offer, keyed by style ID.
   *
   * @var array<string, array<string, mixed>>|null
   *
   * @see \Drupal\canvas\Style\StyleDeclaration
   */
  protected ?array $style_limits = NULL;

  /**
   * Named parts: elements inside the component with styles of their own.
   *
   * Each part's choices arrive in the `styleParts` prop, keyed by part.
   *
   * @var array<string, array{label: string, styles: list<string>, limits?: array<string, array<string, mixed>>}>|null
   *
   * @see \Drupal\canvas\Style\StyleDeclaration
   */
  protected ?array $style_parts = NULL;

  /**
   * Prop names reserved for components that accept styles.
   */
  public const array RESERVED_STYLE_PROP_NAMES = ['className', 'style', 'styleParts'];

  /**
   * Documents how to rename a prop that collides with a reserved name.
   */
  public const string RESERVED_STYLE_PROP_GUIDE = 'https://project.pages.drupalcode.org/canvas/code-components/styles#rename-a-reserved-prop';

  /**
   * Shared instance of the ComponentSource plugin manager, for previews.
   *
   * @see ::buildPreview()
   */
  protected static ComponentSourceManager $componentSourceManagerForPreviews;

  /**
   * Shared instance of the AutoSaveManager, for previews.
   *
   * @see ::buildPreview()
   */
  protected static AutoSaveManager $autoSaveManagerForPreviews;

  /**
   * {@inheritdoc}
   */
  public function id(): string {
    return $this->machineName;
  }

  /**
   * {@inheritdoc}
   */
  public function toArray(): array {
    $data = parent::toArray();
    if ($this->type === NULL || $this->type === 'react') {
      unset($data['type']);
    }
    if ($this->js === NULL) {
      unset($data['js']);
    }
    if ($this->css === NULL) {
      unset($data['css']);
    }
    if ($this->translatableStrings === NULL) {
      unset($data['translatableStrings']);
    }
    // Keep exports unchanged for components that accept no styles.
    if (empty($this->styles)) {
      unset($data['styles']);
    }
    if (empty($this->style_limits)) {
      unset($data['style_limits']);
    }
    if (empty($this->style_parts)) {
      unset($data['style_parts']);
    }
    return $data;
  }

  private function getEntityOperations(): CanvasResourceLinkCollection {
    $links = new CanvasResourceLinkCollection([]);
    // Link relation type => route name.
    $possible_operations = [
      CanvasUriDefinitions::LINK_REL_DELETE => ['route_name' => 'canvas.api.config.delete', 'op' => 'delete'],
      // @todo Add a URL template using the CanvasUriDefinitions::LINK_REL_USAGE_DETAILS link relation type
    ];
    foreach ($possible_operations as $link_rel => ['route_name' => $route_name, 'op' => $entity_operation]) {
      $access = $this->access(operation: $entity_operation, return_as_object: TRUE);
      \assert($access instanceof AccessResult);
      if ($access->isAllowed()) {
        $route_params = [
          'canvas_config_entity_type_id' => self::ENTITY_TYPE_ID,
          'canvas_config_entity' => $this->id(),
        ];
        $links = $links->withLink(
          $link_rel,
          new CanvasResourceLink($access, Url::fromRoute($route_name, $route_params), $link_rel)
        );
      }
      else {
        $links->addCacheableDependency($access);
      }
    }
    return $links;
  }

  /**
   * An authored style map as a JSON object, even with keys 0 to n-1.
   *
   * A map whose all-digit style IDs are exactly 0 to n-1 is a PHP list. Lists
   * from ::toAuthored() hold only style IDs; a map holds at least one limit.
   */
  private static function authoredJson(mixed $styles): mixed {
    return \is_array($styles) && \array_is_list($styles) && \array_filter($styles, static fn (mixed $item): bool => !\is_string($item)) !== []
      ? (object) $styles
      : $styles;
  }

  /**
   * {@inheritdoc}
   *
   * This corresponds to `CodeComponent` in openapi.yml.
   *
   * @see docs/adr/0005-Keep-the-front-end-simple.md
   */
  public function normalizeForClientSide(): ClientSideRepresentation {
    // TRICKY: config entity properties may allow NULL, but only valid, saved
    // config entities are ever normalized: those that have passed validation
    // against config schema.
    $linkCollection = $this->getEntityOperations();
    // The authored shape, as writes accept it: `*`, a list, or a map of style
    // ID to limit (or NULL), for the root and each part.
    $authored = StyleDeclaration::toAuthored([
      'styles' => $this->styles,
      'style_limits' => $this->style_limits,
      'style_parts' => $this->style_parts,
    ]);
    $values = [
      'machineName' => $this->id(),
      'name' => (string) $this->label(),
      'status' => $this->status(),
      ...($this->isExternal() ? ['type' => 'external'] : []),
      // Provide props with projected `x-allowed-entity-type-id` and
      // `x-allowed-bundle` (for `content-entity-reference` props).
      'props' => $this->toSdcDefinition()['props']['properties'] ?? $this->props,
      'required' => $this->required,
      'slots' => $this->slots,
      'styles' => self::authoredJson($authored['styles'] ?? []),
      ...(isset($authored['style_parts']) ? ['styleParts' => \array_map(static fn (array $part): array => \array_replace($part, ['styles' => self::authoredJson($part['styles'])]), $authored['style_parts'])] : []),
    ];
    if (!$this->isExternal()) {
      \assert(\is_array($this->js));
      \assert(\is_array($this->css));
      $values += [
        'sourceCodeJs' => $this->js['original'] ?? '',
        'sourceCodeCss' => $this->css['original'] ?? '',
        'compiledJs' => $this->js['compiled'] ?? '',
        'compiledCss' => $this->css['compiled'] ?? '',
        // NULL when unknown.
        'translatableStrings' => $this->translatableStrings,
      ];
    }
    $values += [
      // The UI should not need to have any knowledge/understanding of "field
      // prop expressions" per ADR #5. To the UI, these should simply be
      // opaque strings that are associated with some checkbox that can be
      // picked by a Code Component Developer.
      // @see ::updateFromClientSide()
      'dataDependencies' => self::expandEntityFields($this->dataDependencies ?? []),
      // @see https://jsonapi.org/format/#document-links
      'links' => $linkCollection->asArray(),
    ];
    return ClientSideRepresentation::create(
      values: $values,
      preview: $this->isExternal() ? NULL : $this->buildPreview(),
    )->addCacheableDependency($this)
      ->addCacheableDependency($linkCollection);
  }

  /**
   * The accepted styles as stored in Component settings.
   *
   * @return list<string>
   */
  public function getStyles(): array {
    return $this->styles ?? [];
  }

  /**
   * The per-style limits as stored in Component settings.
   *
   * @return array<string, array<string, mixed>>
   */
  public function getStyleLimits(): array {
    return $this->style_limits ?? [];
  }

  /**
   * The named parts as stored in Component settings.
   *
   * @return array<string, array{label: string, styles: list<string>, limits?: array<string, array<string, mixed>>}>
   */
  public function getStyleParts(): array {
    return $this->style_parts ?? [];
  }

  /**
   * Validates the styles the root accepts.
   *
   * Rejects `*` listed with style IDs, and reserved prop names on components
   * whose root accepts styles. Validates `type: canvas.js_component.*` config.
   */
  public static function validateStyles(mixed $styles, ExecutionContextInterface $context): void {
    if (empty($styles)) {
      return;
    }
    if (\is_array($styles) && \count($styles) > 1 && \in_array(ComponentStyles::ALL, $styles, TRUE)) {
      $context->buildViolation('`*` accepts every style a code component can receive as `className` and `style`: list it alone, or list style IDs.')->addViolation();
    }
    self::validateReservedProps($context);
  }

  /**
   * Rejects reserved prop names when only named parts accept styles.
   *
   * Validates `type: canvas.js_component.*` config.
   */
  public static function validateStyleParts(mixed $parts, ExecutionContextInterface $context): void {
    // ::validateStyles() covers components whose root accepts styles.
    // An unset `styles` is not a property of the config entity adapter.
    $root = $context->getRoot()?->getValue();
    $styles = $root instanceof self ? $root->get('styles') : (\is_array($root) ? ($root['styles'] ?? NULL) : NULL);
    if (!empty($styles)) {
      return;
    }
    foreach (\is_array($parts) ? $parts : [] as $part) {
      if (\is_array($part) && !empty($part['styles'])) {
        self::validateReservedProps($context);
        return;
      }
    }
  }

  /**
   * Rejects props named like the props Canvas passes styles in.
   */
  private static function validateReservedProps(ExecutionContextInterface $context): void {
    $props = $context->getRoot()?->get('props')?->getValue() ?? [];
    foreach (self::RESERVED_STYLE_PROP_NAMES as $reserved) {
      if (\is_array($props) && \array_key_exists($reserved, $props)) {
        $context->buildViolation('The prop "%prop" is reserved for components that accept styles: Canvas passes the selected styles as `%prop`. Rename the prop. See %guide.', [
          '%prop' => $reserved,
          '%guide' => self::RESERVED_STYLE_PROP_GUIDE,
        ])->addViolation();
      }
    }
  }

  /**
   * Renders a preview of a (saved) code component, regardless of `status`.
   *
   * Reuses the render infrastructure of the JsComponent ComponentSource plugin.
   *
   * @return array
   *   A render array.
   *
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent::renderComponent()
   */
  private function buildPreview(): array {
    // TRICKY: config entity properties may allow NULL, but only valid, saved
    // config entities are ever normalized: those that have passed validation
    // against config schema.
    \assert(\is_array($this->props));
    \assert(\is_array($this->slots));
    \assert(\is_string($this->uuid));

    // If there's an auto-saved version of this code component, load that
    // instead to generate the preview. JsComponent::renderComponent() *already*
    // does this for the auto-saved JS + CSS; this ensures the auto-saved props
    // and slots are used, too.
    self::$autoSaveManagerForPreviews ??= \Drupal::service(AutoSaveManager::class);
    $autoSavedIfAny = self::$autoSaveManagerForPreviews->getAutoSaveEntity($this)->entity;
    \assert($autoSavedIfAny === NULL || $autoSavedIfAny instanceof JavaScriptComponent);

    $existing_component = Component::load(JsComponent::componentIdFromJavascriptComponentId($this->id()));
    $existing_required_prop_definitions = [];
    if ($existing_component) {
      \assert($existing_component instanceof Component);
      $published_settings = $existing_component->getSettings(Component::ACTIVE_VERSION);
      \assert(\array_key_exists('prop_field_definitions', $published_settings));
      $existing_required_prop_definitions = $published_settings['prop_field_definitions'] ?? [];
      $existing_required_prop_definitions = \array_filter($existing_required_prop_definitions, fn(array $prop_field_definition) => $prop_field_definition['required'] === TRUE);
    }

    // Instantiate a minimally viable JsComponent source plugin instance subset.
    // This only needs required props if this component has ever been exposed.
    self::$componentSourceManagerForPreviews ??= \Drupal::service(ComponentSourceManager::class);
    $js_component_source = self::$componentSourceManagerForPreviews->createInstance(JsComponent::SOURCE_PLUGIN_ID, [
      'local_source_id' => $this->id(),
      // 💡This code is instantiating the JS ComponentSource plugin to be able
      // to call its `::renderComponent()` method, to provide an accurate
      // preview of the code component, even if it might never have been exposed
      // (and hence has no `Component` config entity). As rendering triggers
      // validation, if it exists already we need to ensure the required props
      // are present.
      // IOW: the sole purpose here is to render a preview of a code component,
      // so not specifying the field definitions to generate StaticPropSources
      // is fine, unless it was exposed before, where we need to know the
      // required props as validation will happen on preview.
      'prop_field_definitions' => $existing_required_prop_definitions,
    ]);
    \assert($js_component_source instanceof JsComponent);

    // Retrieve all props' example values, prefer auto-saved ones.
    $example_inputs = array_filter(\array_map(
      // Note that an example is optional!
      // @see `type: canvas.json_schema.prop.*`
      fn (array $prop_definition) : null|bool|int|float|string|\Stringable|array => $prop_definition['examples'][0] ?? NULL,
      $autoSavedIfAny->props ?? $this->props,
    ));
    $inputs = [
      JsComponent::EXPLICIT_INPUT_NAME => \array_map(
        fn (bool|int|float|string|\Stringable|array $v) => new EvaluationResult($v),
        $example_inputs,
      ),
    ];
    // If the component was published already, rendering the preview triggers
    // validation of its props. If there were required props that we just
    // deleted, we need to ensure those are present in the inputs to avoid a
    // validation error.
    if ($existing_component) {
      $existing_required_inputs = $existing_component->getComponentSource()
        ->getDefaultExplicitInput(only_required: TRUE);
      foreach ($existing_required_inputs as $prop_name => $prop_source) {
        if (!isset($inputs[JsComponent::EXPLICIT_INPUT_NAME][$prop_name])) {
          \assert(\array_key_exists('value', $prop_source));
          $inputs[JsComponent::EXPLICIT_INPUT_NAME][$prop_name] = new EvaluationResult($prop_source['value']);
        }
      }
    }

    // TRICKY: unlike \Drupal\canvas\Entity\Component::normalizeForClientSide(),
    // this is not getting wrapped in a render-safe container, because the only
    // failure modes for code components at the server-side rendering stage are:
    // 1. the code component's config entity does not exist. But this is a
    //    method on that config entity type, so that cannot happen.
    // 2. the code props' example values may violate the JSON schema for props:
    //    core's `ComponentValidator` would then trigger an exception … except
    //    that JsComponent::renderComponent() does not perform validation.
    // So, no render-safe container is necessary here: the only crash that can
    // happen is on the client side, a validation error because of a missing
    // required prop now removed as described above, or if there's a logic bug.
    $build = $js_component_source->renderComponent(
      inputs: $inputs,
      slot_definitions: $autoSavedIfAny->slots ?? $this->slots,
      componentUuid: $this->uuid,
      isPreview: TRUE,
    );
    return $build;
  }

  /**
   * {@inheritdoc}
   *
   * This corresponds to `CodeComponent` in openapi.yml.
   *
   * @see docs/adr/0005-Keep-the-front-end-simple.md
   */
  public static function createFromClientSide(array $data): static {
    $entity = static::create(['machineName' => $data['machineName']]);
    $entity->updateFromClientSide($data);
    return $entity;
  }

  /**
   * {@inheritdoc}
   *
   * This corresponds to `CodeComponent` in openapi.yml.
   *
   * @see docs/adr/0005-Keep-the-front-end-simple.md
   */
  public function updateFromClientSide(array $data): void {
    // Coalesce loose FieldPropExpression entries sharing the same host+field
    // into one FieldObjectPropsExpression — server is the source of truth for
    // the "one entry per host entity field" invariant.
    // This ensures the client side does not need to incorporate an
    // understanding of these expressions: it can just pass the leaf nodes the
    // Code Component Developer picks in the UI, this coalesces them as needed.
    // @see \Drupal\canvas\Plugin\Validation\Constraint\EntityFieldExpressionsSameFieldMustBeCoalescedConstraint
    if (isset($data['dataDependencies']) && \is_array($data['dataDependencies'])) {
      $data['dataDependencies'] = self::coalesceEntityFields($data['dataDependencies']);
    }
    foreach (array_intersect_key($data, array_flip([
      'machineName',
      'name',
      'status',
      'type',
      'required',
      'props',
      'slots',
      'dataDependencies',
    ])) as $key => $value) {
      $this->set($key, $value);
    }
    // Same shape as SDC metadata, and as reads return it: each part's styles
    // are a list, or a map of style ID to limit.
    if (\array_key_exists('styleParts', $data)) {
      $parts = StyleDeclaration::fromAuthored(['style_parts' => $data['styleParts']])['style_parts'] ?? [];
      $this->set('style_parts', $parts === [] ? NULL : $parts);
    }
    // Root styles too: `*`, a list, or a map of style ID to limit.
    if (\array_key_exists('styles', $data)) {
      $stored = StyleDeclaration::fromAuthored(['styles' => $data['styles']]);
      $this->set('styles', $stored['styles'] ?? NULL);
      $this->set('style_limits', $stored['style_limits'] ?? NULL);
    }
    // Enforce minItems
    if (\is_array($this->props)) {
      $required_prop_names = $this->required ?? [];
      foreach (\array_keys($this->props) as $prop_name) {
        if (\in_array($prop_name, $required_prop_names, TRUE) && $this->props[$prop_name]['type'] === 'array') {
          // Only required array props can have `minItems` set to 1. Other
          // values are unsupported.
          // @see \Drupal\canvas\ComponentMetadataRequirementsChecker::check()
          $this->props[$prop_name]['minItems'] = 1;
        }
        else {
          unset($this->props[$prop_name]['minItems']);
        }
      }
    }

    $code_fields = [
      'sourceCodeJs',
      'compiledJs',
      'sourceCodeCss',
      'compiledCss',
    ];
    if ($this->isExternal()) {
      $violation_list = new EntityConstraintViolationList($this);
      foreach ($code_fields as $code_field) {
        if (\array_key_exists($code_field, $data)) {
          $violation_list->add(new ConstraintViolation(
            'External code components cannot contain JavaScript or CSS.',
            'External code components cannot contain JavaScript or CSS.',
            [],
            NULL,
            $code_field,
            $data[$code_field],
          ));
        }
      }
      if (!empty($data['importedJsComponents'])) {
        $violation_list->add(new ConstraintViolation(
          'External code components cannot import other code components.',
          'External code components cannot import other code components.',
          [],
          NULL,
          'importedJsComponents',
          $data['importedJsComponents'],
        ));
      }
      if (isset($data['translatableStrings']) && !self::isListOfStringMaps($data['translatableStrings'])) {
        // Config validation cannot report other shapes.
        $violation_list->add(new ConstraintViolation(
          "The 'translatableStrings' field must be a list of objects with string values.",
          "The 'translatableStrings' field must be a list of objects with string values.",
          [],
          NULL,
          'translatableStrings',
          $data['translatableStrings'],
        ));
      }
      if ($violation_list->count() > 0) {
        throw new ConstraintViolationException($violation_list);
      }
      // The strings of the external application's implementation. Without
      // them, the stored strings are kept.
      if (\array_key_exists('translatableStrings', $data)) {
        $this->set('translatableStrings', isset($data['translatableStrings']) ? self::normalizeTranslatableStrings($data['translatableStrings']) : NULL);
      }
      return;
    }

    if (\array_key_exists('sourceCodeCss', $data) || \array_key_exists('compiledCss', $data)) {
      $this->set('css', [
        'original' => $data['sourceCodeCss'] ?? '',
        'compiled' => $data['compiledCss'] ?? '',
      ]);
    }

    $violation_list = new EntityConstraintViolationList($this);
    $has_js = \array_key_exists('sourceCodeJs', $data) || \array_key_exists('compiledJs', $data);
    if (!$has_js && isset($data['translatableStrings'])) {
      // The strings describe the source code sent with them.
      $violation_list->add(new ConstraintViolation(
        "The 'translatableStrings' field is only allowed together with 'sourceCodeJs'.",
        "The 'translatableStrings' field is only allowed together with 'sourceCodeJs'.",
        [],
        NULL,
        'translatableStrings',
        $data['translatableStrings'],
      ));
      throw new ConstraintViolationException($violation_list);
    }
    if (isset($data['translatableStrings']) && !self::isListOfStringMaps($data['translatableStrings'])) {
      // Config validation cannot report other shapes.
      $violation_list->add(new ConstraintViolation(
        "The 'translatableStrings' field must be a list of objects with string values.",
        "The 'translatableStrings' field must be a list of objects with string values.",
        [],
        NULL,
        'translatableStrings',
        $data['translatableStrings'],
      ));
      throw new ConstraintViolationException($violation_list);
    }
    if ($has_js) {
      if (!\array_key_exists('importedJsComponents', $data)) {
        $violation_list->add(new ConstraintViolation(
          "The 'importedJsComponents' field is required when 'sourceCodeJs' or 'compiledJs' is provided",
          "The 'importedJsComponents' field is required when 'sourceCodeJs' or 'compiledJs' is provided",
          [],
          NULL,
          "importedJsComponents",
          NULL
        ));
        throw new ConstraintViolationException($violation_list);
      }
      foreach ($data['importedJsComponents'] as $key => $js_component_name) {
        // Test that the importedJsComponents are valid names.
        if (!preg_match('/^[a-z0-9_-]+$/', $js_component_name)) {
          $violation_list->add(new ConstraintViolation(
            "The 'importedJsComponents' contains an invalid component name.",
            "The 'importedJsComponents' contains an invalid component name.",
            [],
            NULL,
            "importedJsComponents",
            NULL
          ));
        }
      }
      if ($violation_list->count() > 0) {
        throw new ConstraintViolationException($violation_list);
      }
      // The client calculates imported JavaScript components dependencies. This
      // value is never returned to the client as it will always recalculate it
      // based off sourceCodeJs.
      $this->addJavaScriptComponentsDependencies($data['importedJsComponents']);
      $this->set('js', [
        'original' => $data['sourceCodeJs'] ?? '',
        'compiled' => $data['compiledJs'] ?? '',
      ]);
      // Never keep the strings of the previous source code: without strings,
      // the strings of this source code are unknown, so they are not
      // translated until they are sent.
      $this->set('translatableStrings', isset($data['translatableStrings']) ? self::normalizeTranslatableStrings($data['translatableStrings']) : NULL);
    }
  }

  /**
   * Whether a value is a list of string-keyed arrays of strings.
   *
   * @internal
   *   Shared with the synchronization of external code components.
   */
  public static function isListOfStringMaps(mixed $value): bool {
    if (!\is_array($value) || !\array_is_list($value)) {
      return FALSE;
    }
    foreach ($value as $item) {
      if (!\is_array($item) || !Inspector::assertAllStrings(\array_keys($item)) || !Inspector::assertAllStrings($item)) {
        return FALSE;
      }
    }
    return TRUE;
  }

  /**
   * Deduplicates and sorts translatable strings by context, source and plural.
   *
   * The code editor, the Canvas CLI and the Headless SDK send them in the same
   * order, comparing by code point like strcmp() on UTF-8. Strings with unknown
   * keys are returned unchanged, for config validation to report.
   *
   * @param list<array<string, string>> $strings
   *   The translatable strings.
   *
   * @return list<array<string, string>>
   *   The normalized translatable strings.
   *
   * @see packages/translatable-strings/src/extract.ts
   *
   * @internal
   *   Shared with the synchronization of external code components.
   */
  public static function normalizeTranslatableStrings(array $strings): array {
    $unique = [];
    foreach ($strings as $string) {
      if (\array_diff_key($string, \array_flip(['source', 'plural', 'context'])) !== []) {
        return $strings;
      }
      // The config schema's key order.
      $string = \array_merge(\array_intersect_key(['source' => '', 'plural' => '', 'context' => ''], $string), $string);
      // An explicit empty context is invalid: keep it apart from no context,
      // for config validation to report.
      $unique[\serialize([$string['context'] ?? NULL, $string['source'] ?? '', $string['plural'] ?? NULL])] = $string;
    }
    \usort($unique, static function (array $a, array $b): int {
      foreach (['context', 'source'] as $key) {
        $order = \strcmp($a[$key] ?? '', $b[$key] ?? '');
        if ($order !== 0) {
          return $order;
        }
      }
      // Without a plural form first.
      if (isset($a['plural'], $b['plural'])) {
        return \strcmp($a['plural'], $b['plural']);
      }
      return isset($a['plural']) <=> isset($b['plural']);
    });
    return $unique;
  }

  /**
   * Parses list of expression strings and coalesces same-field entries.
   *
   * @param list<string> $expression_strings
   *
   * @return list<\Drupal\canvas\PropExpressions\StructuredData\StructuredDataPropExpressionInterface>
   *
   * @see \Drupal\canvas\PropExpressions\StructuredData\Coalescer::coalesce()
   * @see \Drupal\canvas\Plugin\Validation\Constraint\EntityFieldExpressionsSameFieldMustBeCoalescedConstraint
   * @internal
   */
  public static function parseAndCoalesceEntityFieldExpressions(array $expression_strings): array {
    $expressions = [];
    foreach ($expression_strings as $expression_string) {
      try {
        $expressions[] = StructuredDataPropExpression::fromString($expression_string);
      }
      catch (\Throwable $e) {
        throw new \InvalidArgumentException(\sprintf("'%s' is not a valid prop expression.", $expression_string), previous: $e);
      }
    }
    $entity_field_expressions = [];
    foreach ($expressions as $expression) {
      if (!$expression instanceof EntityFieldBasedPropExpressionInterface) {
        return $expressions;
      }
      $entity_field_expressions[] = $expression;
    }
    return Coalescer::coalesce($entity_field_expressions);
  }

  /**
   * Coalesces same-field entries in `dataDependencies.entityFields` into one.
   *
   * Groups entries by `(host data type, fieldName, delta)` and merges them into
   * a single `FieldObjectPropsExpression`. Single-leaf groups are stored as the
   * lone `FieldPropExpression`.
   *
   * @param array<string, mixed> $dataDependencies
   *
   * @return array<string, mixed>
   */
  private static function coalesceEntityFields(array $dataDependencies): array {
    if (!isset($dataDependencies['entityFields']) || !\is_array($dataDependencies['entityFields'])) {
      return $dataDependencies;
    }
    foreach ($dataDependencies['entityFields'] as $prop_name => $expression_strings) {
      if (!\is_array($expression_strings)) {
        continue;
      }
      if (!\array_is_list($expression_strings) || !Inspector::assertAllStrings($expression_strings)) {
        continue;
      }
      try {
        $expressions = self::parseAndCoalesceEntityFieldExpressions($expression_strings);
      }
      catch (\Throwable) {
        // Leave invalid expressions unchanged for config validation: the
        // ValidStructuredDataPropExpression constraint catches invalid strings
        // on save. The config schema restricts each entry to an
        // entity-field-based expression.
        // @see canvas.schema.yml (canvas.js_component.*: dataDependencies.entityFields)
        continue;
      }
      $dataDependencies['entityFields'][$prop_name] = \array_map(
        static fn (StructuredDataPropExpressionInterface $expression): string => (string) $expression,
        $expressions,
      );
    }
    return $dataDependencies;
  }

  /**
   * Inverse of coalesceEntityFields(): expand coalesced entries to leaves.
   *
   * The wire format the client sees is always per-property entries: one
   * `FieldPropExpression` per simple field property, one
   * `ReferenceFieldPropExpression` (with a `FieldPropExpression` final target)
   * per reference-chain pick.
   * The symmetry with `coalesceEntityFields()` keeps the client out of
   * expression-string parsing.
   *
   * @param array<string, mixed> $dataDependencies
   *
   * @return array<string, mixed>
   *
   * @see \Drupal\canvas\PropExpressions\StructuredData\Coalescer::expand()
   */
  private static function expandEntityFields(array $dataDependencies): array {
    if (!isset($dataDependencies['entityFields']) || !\is_array($dataDependencies['entityFields'])) {
      return $dataDependencies;
    }
    foreach ($dataDependencies['entityFields'] as $prop_name => $expression_strings) {
      if (!\is_array($expression_strings)) {
        continue;
      }
      \assert(\array_is_list($expression_strings));
      \assert(Inspector::assertAllStrings($expression_strings));
      $expressions = \array_map(StructuredDataPropExpression::fromString(...), $expression_strings);
      \assert(Inspector::assertAllObjects($expressions, EntityFieldBasedPropExpressionInterface::class));
      $dataDependencies['entityFields'][$prop_name] = \array_map(
        static fn (EntityFieldBasedPropExpressionInterface $expression): string => (string) $expression,
        Coalescer::expand($expressions),
      );
    }
    return $dataDependencies;
  }

  /**
   * {@inheritdoc}
   */
  public static function refineListQuery(QueryInterface &$query, RefinableCacheableDependencyInterface $cacheability): void {
    // Nothing to do.
  }

  /**
   * Code components are not Twig-defined but still aim to match SDC closely.
   *
   * TRICKY: while `props` and `slots` are already individually validated
   * against the JSON schema, the overall structure must also be valid in a way
   * that the SDC's JSON schema does not actually validate: crucial parts are
   * validated only in PHP!
   *
   * @return array{machineName: string, extension_type: string, id: string, provider: string, name: string, props: array, slots?: array, library: array, path: string, template: string}
   *
   * @see core/assets/schemas/v1/metadata-full.schema.json
   * @see \Drupal\Core\Theme\Component\ComponentValidator::validateDefinition()
   * @see \Drupal\Tests\Core\Theme\Component\ComponentValidatorTest::loadComponentDefinitionFromFs()
   * @see ::calculateDependencies()
   */
  public function toSdcDefinition(): array {
    $definition = [
      'machineName' => (string) $this->id(),
      'extension_type' => 'module',
      'id' => 'canvas:' . $this->id(),
      'provider' => 'canvas',
      'name' => (string) $this->label(),
      'props' => [
        'type' => 'object',
        'properties' => $this->props ?? [],
      ],
      // No equivalents exist nor can be generated; specify hard-coded values
      // that allow this to be considered a valid SDC definition.
      'library' => [],
      'path' => '',
      // This needs to be non empty.
      'template' => 'phony',
    ];
    // Slots are optional. Setting the `slots` key to an empty array is invalid.
    // @see \Drupal\canvas\Plugin\Validation\Constraint\JsComponentHasValidAndSupportedSdcMetadataConstraintValidator
    if ($this->slots) {
      foreach ($this->slots as $slot_name => $slot) {
        // Force empty slots to be an object; ComponentValidator casts non-
        // empty arrays to objects, but empty arrays trigger a false positive
        // validation error: "Array value found, but an object is required".
        // @todo When Canvas requires Drupal core >= 11.2.9: remove this, https://www.drupal.org/i/3524163
        if ($slot === []) {
          $slot = new \stdClass();
        }
        $definition['slots'][$slot_name] = $slot;
      }
    }
    // Required properties are optional. Setting the `props.required` key to an
    // empty array is invalid.
    // @see \Drupal\canvas\Plugin\Validation\Constraint\JsComponentHasValidAndSupportedSdcMetadataConstraintValidator
    if ($this->required) {
      $definition['props']['required'] = $this->required;
    }
    // The projected SDC definition carries the concrete target entity type
    // (and bundle, where applicable) for every content-entity-reference prop.
    // The code component developer-facing prop definition deliberately does
    // NOT contain these keys; they are injected here from the single source
    // of truth: `dataDependencies.entityFields`. The mutation is local to the
    // returned array — `$this->props` is never touched, so the stored config
    // entity remains unchanged and repeated calls are idempotent.
    // @see ::getContentEntityReferenceProps()
    // @see ::getReferencedTargetEntityDefinition()
    foreach (\array_keys($this->getContentEntityReferenceProps()) as $prop_name) {
      // Skip projection for content-entity-reference props whose `entityFields`
      // entry is empty, unparseable, or targets a non-existent entity type.
      $target = $this->getReferencedTargetEntityDefinition($prop_name);
      if (!$target instanceof BetterEntityDataDefinition) {
        continue;
      }
      $allowed_target = ['x-allowed-entity-type-id' => $target->getEntityTypeId()];
      if ($target->getEntityType()->hasKey('bundle')) {
        $bundles = $target->getBundles();
        \assert(\is_array($bundles));
        // When the expression targets `entity:node:article`, $bundles is
        // guaranteed to be `['article']` — invariantly a single bundle, per the
        // EntityFieldExpressionsSameTarget constraint.
        $allowed_target['x-allowed-bundle'] = reset($bundles);
      }
      // Each item in a list of references is one reference. Thus, the keys go
      // into `items` for a list, and into the prop itself otherwise.
      // ::getContentEntityReferenceProps() never returns a prop that already
      // has these keys, so the `+=` operator adds all of them.
      if ($this->isContentEntityReferenceObjectListProp($prop_name)) {
        $definition['props']['properties'][$prop_name]['items'] += $allowed_target;
      }
      else {
        $definition['props']['properties'][$prop_name] += $allowed_target;
      }
    }
    return $definition;
  }

  /**
   * Resolves a content-entity-reference prop's target entity data definition.
   *
   * @param string $prop_name
   *   A prop returned by ::getContentEntityReferenceProps().
   *
   * @return \Drupal\Core\Entity\TypedData\EntityDataDefinitionInterface|null
   *
   * @see ::getEntityFieldExpressions()
   */
  private function getReferencedTargetEntityDefinition(string $prop_name): ?EntityDataDefinitionInterface {
    $expressions = $this->getEntityFieldExpressions($prop_name);
    if (count($expressions) === 0) {
      return NULL;
    }
    try {
      // All expressions must point to the same target entity type + bundle.
      // @see \Drupal\canvas\Plugin\Validation\Constraint\EntityFieldExpressionsSameTargetConstraintValidator
      $expression = StructuredDataPropExpression::fromString($expressions[0]);
    }
    catch (\Throwable) {
      return NULL;
    }
    if (!$expression instanceof EntityFieldBasedPropExpressionInterface) {
      return NULL;
    }
    $target = $expression->getHostEntityDataDefinition();
    if ($target instanceof BetterEntityDataDefinition) {
      try {
        // Probe entity-type resolution eagerly — `BetterEntityDataDefinition`
        // lazily loads the entity type, so the exception only fires when a
        // caller inspects the definition.
        $target->getEntityType();
      }
      catch (PluginNotFoundException) {
        return NULL;
      }
    }
    return $target;
  }

  /**
   * Checks this code component meets Canvas's metadata requirements.
   *
   * Combines the shape/schema requirements that apply to all component sources,
   * via `ComponentMetadataRequirementsChecker::check()` and JS-specific
   * contracts (e.g. relative URLs cannot be resolved).
   *
   * @throws \Drupal\canvas\ComponentDoesNotMeetRequirementsException
   *   When this component does not meet requirements.
   */
  public function checkRequirements(): void {
    $definition = $this->toSdcDefinition();
    $metadata = new ComponentMetadata($definition, '', TRUE);
    $messages = [];
    try {
      ComponentMetadataRequirementsChecker::check(
        $definition['id'],
        $metadata,
        $definition['props']['required'] ?? [],
      );
    }
    catch (ComponentDoesNotMeetRequirementsException $e) {
      $messages = $e->getMessages();
    }

    // Per-prop checks specific to code components.
    foreach ($metadata->schema['properties'] ?? [] as $prop_name => $prop) {
      // Code component metadata is persisted as a Drupal config entity, so
      // `meta:enum` keys cannot contain dots.
      // @see \Drupal\Core\Config\ConfigBase::validateKeys()
      array_push($messages, ...self::checkPropMetaEnumKeys($prop_name, $prop));

      // Image src in any example must satisfy JsComponent's runtime URL
      // contract, which does not resolve relative paths.
      foreach (self::imagesInExamples($prop) as $src) {
        try {
          JsComponent::validateExampleUrl($src);
        }
        catch (\InvalidArgumentException) {
          $messages[] = \sprintf('Image prop "%s" example src "%s" must be a fully-qualified URL with both scheme and host. Use a placeholder URL such as https://placehold.co/600x400.', $prop_name, $src);
        }
      }
    }

    if (!empty($messages)) {
      throw new ComponentDoesNotMeetRequirementsException($messages);
    }
  }

  /**
   * Validates `meta:enum` keys for a prop against config storage constraints.
   *
   * @param string $prop_name
   *   Prop name (for error messages).
   * @param array<string, mixed> $prop
   *   The prop's JSON Schema.
   *
   * @return list<string>
   *   Error messages, or an empty list if no issues found.
   */
  private static function checkPropMetaEnumKeys(string $prop_name, array $prop): array {
    $enum_container = \in_array('array', (array) ($prop['type'] ?? []), TRUE)
      ? $prop['items'] ?? []
      : $prop;
    if (!isset($enum_container['enum'], $enum_container['meta:enum'])) {
      return [];
    }
    $messages = [];
    foreach (\array_keys($enum_container['meta:enum']) as $meta_key) {
      if (\str_contains((string) $meta_key, '.')) {
        $messages[] = \sprintf('The "meta:enum" keys for the "%s" prop enum cannot contain a dot. Offending key: "%s"', $prop_name, $meta_key);
      }
    }
    $expected_keys = \array_map(
      static fn($value): string => \str_replace('.', '_', (string) $value),
      $enum_container['enum'],
    );
    $missing_keys = \array_diff($expected_keys, \array_keys($enum_container['meta:enum']));
    if (!empty($missing_keys)) {
      $messages[] = \sprintf('The values for the "%s" prop enum must be defined in "meta:enum". Missing keys: "%s"', $prop_name, \implode(', ', $missing_keys));
    }
    return $messages;
  }

  /**
   * Yields image src values for each `examples` entry matching $schema.
   *
   * @param array<string, mixed> $schema
   *   The (sub-)schema (still containing `$ref` references).
   *
   * @return \Generator<int, string>
   */
  private static function imagesInExamples(array $schema): \Generator {
    $is_image = ($schema['$ref'] ?? NULL) === 'json-schema-definitions://canvas.module/image';
    foreach ($schema['examples'] ?? [] as $value) {
      if (!\is_array($value)) {
        continue;
      }
      if ($is_image) {
        if (isset($value['src']) && \is_string($value['src'])) {
          yield $value['src'];
        }
      }
      elseif (isset($schema['items']) && \is_array($schema['items'])) {
        yield from self::imagesInExamples($schema['items'] + ['examples' => $value]);
      }
    }
  }

  /**
   * Sets value for props.
   *
   * @param array<string, JsonSchema> $props
   *   Value for Props.
   */
  public function setProps(array $props): self {
    $this->props = $props;
    // If a required prop was removed, we need to remove it from the list of
    // required props.
    if (!\is_null($this->required)) {
      $this->required = \array_intersect(\array_keys($props), $this->required);
    }
    return $this;
  }

  /**
   * Gets required props.
   *
   * @return array
   *   Required props.
   */
  public function getRequiredProps(): array {
    return $this->required ?? [];
  }

  /**
   * Gets the Code Component implementation type.
   */
  public function getComponentType(): string {
    return $this->type ?? 'react';
  }

  /**
   * Whether this component is implemented by an external application.
   */
  public function isExternal(): bool {
    return $this->getComponentType() === 'external';
  }

  /**
   * Whether this external component retains a fallback implementation.
   */
  public function hasFallbackImplementation(): bool {
    return $this->isExternal() && $this->js !== NULL && $this->css !== NULL;
  }

  /**
   * Gets component props.
   *
   * @return array|null
   *   Component props.
   */
  public function getProps(): ?array {
    return $this->props;
  }

  /**
   * Gets the subset of this code component's props that reference entities.
   *
   * This includes both forms of content-entity-reference props: a single
   * reference (`type: object`) and a list of references (`type: array`).
   *
   * @return array<string, array>
   *   Keys are prop names; values are the full prop definitions.
   *
   * @see ::getEntityFieldExpressions()
   * @see ::isContentEntityReferenceObjectListProp()
   */
  public function getContentEntityReferenceProps(): array {
    // Compare by normalized shape, not raw prop definition: key order,
    // title/description, and other shape-irrelevant metadata must not affect
    // the match. Props with extra schema keys (e.g. `x-allowed-entity-type-id`)
    // are deliberately excluded: those props fail validation and downstream
    // code must not act on them.
    // @see \Drupal\canvas\JsonSchemaInterpreter\JsonSchemaObjectRef::isContentEntityReference()
    // for the lenient `$ref`-only check used by validation code paths.
    $entity_reference_prop_shape = PropShape::normalizePropSchema(JsonSchemaObjectRef::ContentEntityReference->asPropShapeArray());
    return array_filter(
      $this->getProps() ?? [],
      function (array $prop_def) use ($entity_reference_prop_shape): bool {
        $normalized = PropShape::normalizePropSchema($prop_def);
        if (JsonSchemaObjectRef::isContentEntityReferenceObjectList($prop_def)) {
          // For a list of references, compare the `items` schema the same way.
          // Next to `items`, only the keys that set the cardinality can occur.
          // Validation still rejects `minItems`, because content-entity-
          // reference props must be optional.
          // @see \Drupal\canvas\ComponentMetadataRequirementsChecker::check()
          $other_keys = \array_diff(\array_keys($normalized), ['type', 'items', 'maxItems', 'minItems']);
          return empty($other_keys)
            && PropShape::normalizePropSchema($normalized['items']) === $entity_reference_prop_shape;
        }
        return $normalized === $entity_reference_prop_shape;
      },
    );
  }

  /**
   * Whether a content-entity-reference prop is a list of references.
   *
   * @param string $content_entity_reference_prop_name
   *   A prop returned by ::getContentEntityReferenceProps().
   *
   * @return bool
   *   TRUE for a list of references (`type: array`). FALSE for a single
   *   reference (`type: object`), and for any other prop.
   *
   * @see \Drupal\canvas\JsonSchemaInterpreter\JsonSchemaObjectRef::isContentEntityReferenceObjectList()
   */
  public function isContentEntityReferenceObjectListProp(string $content_entity_reference_prop_name): bool {
    $prop_def = $this->getContentEntityReferenceProps()[$content_entity_reference_prop_name] ?? NULL;
    return \is_array($prop_def) && JsonSchemaObjectRef::isContentEntityReferenceObjectList($prop_def);
  }

  /**
   * Returns the entity-field expressions for a content-entity-reference prop.
   *
   * @param string $content_entity_reference_prop_name
   *   A prop returned by ::getContentEntityReferenceProps().
   *
   * @return list<string>
   *   The list of entity-field expression strings declared under
   *   `dataDependencies.entityFields.<prop>`. Empty if none are declared.
   *
   * @see ::getContentEntityReferenceProps()
   */
  public function getEntityFieldExpressions(string $content_entity_reference_prop_name): array {
    return \array_values($this->dataDependencies['entityFields'][$content_entity_reference_prop_name] ?? []);
  }

  /**
   * {@inheritdoc}
   */
  public function preSave(EntityStorageInterface $storage): void {
    parent::preSave($storage);
    static::getConfigUpdater()->updateJavaScriptComponent($this);
  }

  /**
   * {@inheritdoc}
   */
  public function postSave(EntityStorageInterface $storage, $update = TRUE): void {
    parent::postSave($storage, $update);
    // The files generated in CanvasAssetStorage::doSave() have a
    // content-dependent hash in their name. This has 2 consequences:
    // 1. Cached responses that referred to an older version, continue to work.
    // 2. New responses must use the newly generated files, which requires the
    //    asset library to point to those new files. Hence the library info must
    //    be recalculated.
    // @see \Drupal\canvas\Hook\LibraryHooks::libraryInfoBuild()
    Cache::invalidateTags(['library_info']);
  }

  /**
   * {@inheritdoc}
   */
  public function calculateDependencies(): static {
    parent::calculateDependencies();

    // Every entity field expression declared under
    // `dataDependencies.entityFields` references field/bundle/module config
    // that must be tracked by Drupal's config dependency manager, so that
    // cascading deletes, config export/import order and cache invalidation
    // work correctly.
    foreach ($this->dataDependencies['entityFields'] ?? [] as $expressions) {
      foreach ($expressions as $expression_string) {
        $expression = StructuredDataPropExpression::fromString($expression_string);
        $this->addDependencies($expression->calculateDependencies());
      }
    }

    return $this;
  }

  /**
   * Add the imported Javascript components as enforced dependencies.
   *
   * Enforced dependencies are not reset during dependency calculation.
   *
   * @param array<string> $imported_js_components
   *   The names of the JavaScript components to add as dependencies.
   *
   * @throws \Drupal\canvas\Exception\ConstraintViolationException
   *   Thrown if any of the JavaScript components do not exist.
   *
   * @see \Drupal\Core\Config\Entity\ConfigEntityBase::calculateDependencies
   */
  protected function addJavaScriptComponentsDependencies(array $imported_js_components): void {
    $violation_list = new EntityConstraintViolationList($this);
    foreach ($imported_js_components as $key => $js_component_name) {
      $js_component = JavaScriptComponent::load($js_component_name);
      if (!$js_component) {
        $violation_list->add(new ConstraintViolation(
          "The JavaScript component with the machine name '$js_component_name' does not exist.",
          "The JavaScript component with the machine name '$js_component_name' does not exist.",
          [],
          NULL,
          "importedJsComponents.$key",
          $js_component_name
        ));
      }
    }
    if ($violation_list->count() > 0) {
      throw new ConstraintViolationException($violation_list);
    }
    $imported_js_component_dependency_names = array_values(\array_map(
      fn(string $component_name) => $this->getConfigPrefix() . ".$component_name",
      $imported_js_components
    ));
    $this->dependencies['enforced']['config'] ??= [];
    // Remove all the current JavaScript component enforced dependencies.
    $this->dependencies['enforced']['config'] = array_filter(
      $this->dependencies['enforced']['config'],
      fn(string $dependency) => !str_starts_with($dependency, $this->getConfigPrefix())
    );
    $this->dependencies['enforced']['config'] = array_unique(array_merge(
      $this->dependencies['enforced']['config'],
      $imported_js_component_dependency_names
    ));
    if (empty($this->dependencies['enforced']['config'])) {
      unset($this->dependencies['enforced']['config']);
    }
    if (empty($this->dependencies['enforced'])) {
      unset($this->dependencies['enforced']);
    }
  }

  protected function getConfigPrefix(): string {
    $entity_type = $this->getEntityType();
    \assert($entity_type instanceof ConfigEntityTypeInterface);
    return $entity_type->getConfigPrefix();
  }

  public function getComponentUrl(FileUrlGeneratorInterface $generator, bool $isPreview): string {
    if (!$isPreview) {
      return $generator->generateString($this->getJsPath());
    }
    return Url::fromRoute('canvas.api.config.auto-save.get.js', [
      'canvas_config_entity_type_id' => self::ENTITY_TYPE_ID,
      'canvas_config_entity' => $this->id(),
    ])->toString();
  }

  /**
   * {@inheritdoc}
   */
  public function getAssetLibrary(bool $isPreview): string {
    // Inside the Canvas UI, always load the draft even if there isn't one. Let
    // the controller logic automatically serve the non-draft assets when a
    // draft disappears. This is necessary to allow for asset library
    // dependencies, and avoids race conditions.
    // @see \Drupal\canvas\Hook\LibraryHooks::libraryInfoBuild()
    // @see \Drupal\canvas\Controller\ApiConfigAutoSaveControllers::getCss()
    // @see \Drupal\canvas\Controller\ApiConfigAutoSaveControllers::getJs()
    return 'canvas/astro_island.' . $this->id() . ($isPreview ? '.draft' : '');
  }

  private static function shouldLoadAssetFromAutoSave(AutoSaveEntity $autoSave, bool $isPreview) : bool {
    return $isPreview && !$autoSave->isEmpty();
  }

  public function getComponentDependencies(AutoSaveEntity $autoSave, bool $isPreview): array {
    $instance = $this;
    if (self::shouldLoadAssetFromAutoSave($autoSave, $isPreview)) {
      \assert($autoSave->entity instanceof self);
      $instance = $autoSave->entity;
    }

    $js_dependencies = \array_filter(
      $instance->getDependencies()['config'] ?? [],
      static fn(string $dependency) => \str_starts_with($dependency, $instance->getConfigPrefix())
    );
    $js_component_ids = \array_map(fn($dependency) => mb_substr($dependency, mb_strlen($this->getConfigPrefix()) + 1), $js_dependencies);
    return self::loadMultiple($js_component_ids);
  }

  /**
   * The strings the component source translates with `useTranslation()`.
   *
   * @return list<array{source: string, context: string}>|null
   *   The strings, each with its context (`''` when none), or NULL when they
   *   are unknown. Plural strings join their singular and plural forms with
   *   PoItem::DELIMITER, as Locale stores them.
   *
   * @see ::$translatableStrings
   */
  public function getTranslatableStrings(): ?array {
    if ($this->translatableStrings === NULL) {
      return NULL;
    }
    return \array_map(
      static fn (array $string): array => [
        'source' => $string['source'] . (isset($string['plural']) ? PoItem::DELIMITER . $string['plural'] : ''),
        'context' => $string['context'] ?? '',
      ],
      $this->translatableStrings,
    );
  }

  public function getCacheTags() {
    $cache_tags = parent::getCacheTags();
    if ($dependencies = $this->getDependencies()) {
      $cache_tags = array_merge($cache_tags, \array_map(fn($dependency) => "config:$dependency", $dependencies['config'] ?? []));
    }
    return \array_values($cache_tags);
  }

  /**
   * {@inheritdoc}
   *
   * @see \Drupal\canvas\Hook\ComponentSourceHooks::jsSettingsAlter()
   */
  public function getAssetLibraryDependencies(): array {
    return \array_map(static fn (string $dependency): string => \sprintf('canvas/canvasData.%s', $dependency), $this->dataDependencies['drupalSettings'] ?? []);
  }

}
