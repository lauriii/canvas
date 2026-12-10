<?php

namespace Drupal\canvas_ai\Plugin\AiFunctionCall;

use Drupal\ai\Attribute\FunctionCall;
use Drupal\ai\Base\FunctionCallBase;
use Drupal\ai\Service\FunctionCalling\ExecutableFunctionCallInterface;
use Drupal\ai\Service\FunctionCalling\FunctionCallInterface;
use Drupal\ai_agents\PluginInterfaces\AiAgentContextInterface;
use Drupal\canvas_ai\AiResponseValidator;
use Drupal\canvas_ai\CanvasAiPageBuilderHelper;
use Drupal\canvas_ai\CanvasAiPermissions;
use Drupal\canvas_ai\CanvasAiTempStore;
use Drupal\Component\Serialization\Json;
use Drupal\Core\Logger\LoggerChannelFactoryInterface;
use Drupal\Core\Plugin\Context\ContextDefinition;
use Drupal\Core\Session\AccountProxyInterface;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Symfony\Component\DependencyInjection\ContainerInterface;
use Symfony\Component\Yaml\Exception\ParseException;
use Symfony\Component\Yaml\Yaml;

/**
 * Tool that lets the agent update the props and styles of components on a page.
 *
 * Companion to \Drupal\canvas_ai\Plugin\AiFunctionCall\PlaceComponents: place
 * puts a component on the page, edit tweaks the props and styles of one
 * already there, addressed by UUID. The drupal_canvas_page_agent lists it; the
 * frontend applies the returned component_updates, the changed props keyed by
 * UUID, and component_style_updates, the full style selection of each instance
 * whose styles changed, keyed by UUID, on the next hop. component_style_updates
 * is present only when an edit changed styles. Several edits of one instance,
 * in one call or in several calls of one request, combine: each builds on the
 * ones before it.
 *
 * @see \Drupal\canvas_ai\Controller\CanvasBuilder::render()
 * @see \Drupal\canvas_ai\CanvasAiTempStore::getEditedStyleSelections()
 * @see \Drupal\canvas_ai\Plugin\AiFunctionCall\PlaceComponents
 */
#[FunctionCall(
  id: 'canvas_ai:edit_components',
  function_name: 'edit_components',
  name: 'Edit Components',
  description: "Updates the props and styles of one or more components already on the page. Provide a list of edits; each edit targets one component by its 'component_uuid' and carries a 'props' YAML block of 'prop_name: value' pairs, a 'styles' YAML block of 'style_key: option_id' pairs, or both, to set on it. Include only the props and styles being changed. May return validation errors if a UUID is not on the page or a prop or style value is invalid.",
  group: 'modification_tools',
  context_definitions: [
    'component_edits' => new ContextDefinition(
      data_type: 'list',
      label: new TranslatableMarkup("Component edits"),
      description: new TranslatableMarkup("A list of component edits, one entry per component to update."),
      required: TRUE,
      constraints: [
        'ComplexToolItems' => ComponentEdit::class,
      ],
    ),
  ],
)]
final class EditComponents extends FunctionCallBase implements ExecutableFunctionCallInterface, AiAgentContextInterface, BuilderResponseFunctionCallInterface {

  /**
   * The first line of a successful result; the rest is appended to it.
   *
   * A conversation's next turn keeps only this line of the result: the dump
   * of the applied updates that follows it is scoped to the turn the tool
   * ran in.
   *
   * @see \Drupal\canvas_ai\Controller\CanvasBuilder::trimKeptHistory()
   */
  public const SUCCESS_MESSAGE = 'The updates were applied successfully.';

  /**
   * The Canvas page builder helper service.
   *
   * @var \Drupal\canvas_ai\CanvasAiPageBuilderHelper
   */
  protected CanvasAiPageBuilderHelper $pageBuilderHelper;

  /**
   * The Canvas AI tempstore service.
   *
   * @var \Drupal\canvas_ai\CanvasAiTempStore
   */
  protected CanvasAiTempStore $canvasAiTempStore;

  /**
   * The response validator service.
   *
   * @var \Drupal\canvas_ai\AiResponseValidator
   */
  protected AiResponseValidator $responseValidator;

  /**
   * The logger factory.
   *
   * @var \Drupal\Core\Logger\LoggerChannelFactoryInterface
   */
  protected LoggerChannelFactoryInterface $loggerFactory;

  /**
   * The current user.
   *
   * @var \Drupal\Core\Session\AccountProxyInterface
   */
  protected AccountProxyInterface $currentUser;

  /**
   * Load from dependency injection container.
   */
  public static function create(ContainerInterface $container, array $configuration, $plugin_id, $plugin_definition): FunctionCallInterface | static {
    $instance = new static(
      $configuration,
      $plugin_id,
      $plugin_definition,
      $container->get('ai.context_definition_normalizer'),
    );
    $instance->pageBuilderHelper = $container->get('canvas_ai.page_builder_helper');
    $instance->canvasAiTempStore = $container->get(CanvasAiTempStore::class);
    $instance->responseValidator = $container->get('canvas_ai.response_validator');
    $instance->loggerFactory = $container->get(LoggerChannelFactoryInterface::class);
    $instance->currentUser = $container->get(AccountProxyInterface::class);
    return $instance;
  }

  /**
   * {@inheritdoc}
   */
  public function execute(?object $object = NULL): void {
    // Make sure that the user has the right permissions.
    if (!$this->currentUser->hasPermission(CanvasAiPermissions::USE_CANVAS_AI)) {
      throw new \Exception('The current user does not have the right permissions to run this tool.');
    }
    try {
      $current_layout = Json::decode($this->canvasAiTempStore->getCurrentLayout() ?? '');
      $current_layout = \is_array($current_layout) ? $current_layout : [];
      $components_by_uuid = $this->pageBuilderHelper->getComponentsByUuid($current_layout);

      // Validates and applies each edit, accumulating every edit's errors
      // instead of stopping at the first invalid one. An edit builds on the
      // props and styles that earlier edits of this call, and the style
      // selections that earlier calls of this request, gave the instance.
      $component_updates = [];
      $component_style_updates = [];
      $style_selections = $this->canvasAiTempStore->getEditedStyleSelections();
      $all_errors = [];
      foreach ($this->getContextValue('component_edits') as $index => $edit) {
        $uuid = $edit['component_uuid'] ?? NULL;
        $errors = self::validateComponentUuid($uuid, $components_by_uuid);
        $props = self::parseMapping($edit['props'] ?? NULL, 'props', 'prop names to values', 'prop_name: value', $errors);
        if (\is_array($props) && \is_array($props['props'] ?? NULL)) {
          // A `props:` key that holds a mapping repeats the wrapper the edit's
          // `props` value already is.
          $errors[] = 'The props value holds a nested `props:` key; send prop_name: value pairs directly.';
        }
        $styles = self::parseMapping($edit['styles'] ?? NULL, 'styles', 'style keys to option IDs', 'style_key: option_id', $errors);
        if ($props === [] && $styles === []) {
          $errors[] = 'The edit must contain at least one prop or style change.';
        }

        // A value whose shape is wrong is not validated against the
        // component, which would only repeat the error in other words.
        if ($errors === [] && \is_array($props) && \is_array($styles) && \is_string($uuid) && isset($components_by_uuid[$uuid])) {
          $component = $components_by_uuid[$uuid];
          $current_styles = $style_selections[$uuid] ?? $component['styles'];
          // Merges the edit's props over the component's existing props.
          $component_data = ['props' => $props + ($component_updates[$uuid] ?? []) + $component['props']];
          if ($styles !== []) {
            $component_data['styles'] = $styles;
          }
          try {
            $this->responseValidator->validateComponentStructure([[$component['component_id'] => $component_data]], acceptStyles: TRUE, currentStyles: $current_styles);
          }
          catch (\Exception $e) {
            $errors[] = $e->getMessage();
          }
        }

        if ($errors !== []) {
          $all_errors['Edit ' . $index] = $errors;
          continue;
        }
        if ($props !== []) {
          $component_updates[$uuid] = $props + ($component_updates[$uuid] ?? []);
        }
        if ($styles !== []) {
          // The instance's full selection after the edit: the changed styles
          // over its current ones, without the removed ones.
          $component_style_updates[$uuid] = $style_selections[$uuid] = \array_filter($styles + $current_styles, static fn (mixed $value): bool => $value !== NULL);
        }
      }

      if ($all_errors !== []) {
        $message = $this->responseValidator->formatErrors($all_errors);
        $this->loggerFactory->get('canvas_ai')->warning($message);
        $this->setOutput($message);
        return;
      }

      $this->canvasAiTempStore->addEditedStyleSelections($component_style_updates);
      // The frontend applies these updates to the page on the next hop. Each
      // key is present only when an edit changed what it holds.
      $this->setStructuredOutput(\array_filter([
        'component_updates' => $component_updates,
        'component_style_updates' => $component_style_updates,
      ]));
      $output = self::SUCCESS_MESSAGE . "\n";
      if ($component_updates !== []) {
        $output .= Yaml::dump($component_updates);
      }
      if ($component_style_updates !== []) {
        $output .= "The styles of the edited components are now:\n" . Yaml::dump($component_style_updates);
      }
      $this->setOutput($output);
    }
    catch (\Exception $e) {
      $this->loggerFactory->get('canvas_ai')->error($e->getMessage());
      $this->setOutput(\sprintf('Failed to edit components: %s', $e->getMessage()));
    }
  }

  /**
   * Validates the component_uuid of a single edit.
   *
   * @param mixed $uuid
   *   The edit's component_uuid value.
   * @param array $components_by_uuid
   *   The current page's components, keyed by UUID.
   *
   * @return list<string>
   *   The validation errors found, or an empty list if the UUID is valid.
   */
  private static function validateComponentUuid(mixed $uuid, array $components_by_uuid): array {
    if (!\is_string($uuid) || $uuid === '') {
      return ['The component_uuid key is missing in the edit.'];
    }
    if (!isset($components_by_uuid[$uuid])) {
      return [\sprintf('Component %s was not found on the page.', $uuid)];
    }
    return [];
  }

  /**
   * Parses the props or styles YAML block of a single edit.
   *
   * @param mixed $yaml
   *   The edit's value: a YAML string, or NULL when the edit leaves it out.
   * @param string $name
   *   The key of the value in the edit: `props` or `styles`.
   * @param string $contents
   *   What the mapping maps, for example "prop names to values".
   * @param string $pair
   *   One example pair, for example "prop_name: value".
   * @param list<string> $errors
   *   The edit's errors, which errors found here are added to.
   *
   * @return array|null
   *   The mapping, an empty array when the edit leaves the value out, or NULL
   *   when it is not a valid YAML mapping.
   */
  private static function parseMapping(mixed $yaml, string $name, string $contents, string $pair, array &$errors): ?array {
    if ($yaml === NULL || $yaml === '') {
      return [];
    }
    // The schema types the value as a string, but ComplexToolItems does not
    // check a record's fields, so a model that sends the mapping as JSON gets
    // here too; Yaml::parse() would throw a TypeError on it.
    if (!\is_string($yaml)) {
      $errors[] = \sprintf('The %s value must be a string containing a YAML mapping of %s.', $name, $contents);
      return NULL;
    }
    try {
      // Not core's Yaml::decode(): its flags also parse PHP constants and
      // custom tags, which YAML from the model must not use.
      // @phpstan-ignore drupal.symfonyYamlParse
      $parsed = Yaml::parse($yaml);
    }
    catch (ParseException $e) {
      // Replaces the raw YAML parse error with instructions to quote string values.
      $errors[] = \sprintf("The %s value is not valid YAML: %s Rewrite it with every string value quoted — unquoted dash-separated values such as 2233-33-33 are read as invalid dates, and HTML or multi-line text must be quoted too.", $name, $e->getMessage());
      return NULL;
    }
    if (!\is_array($parsed)) {
      $errors[] = \sprintf('The %s value must be a YAML mapping of %s, one "%s" pair per line.', $name, $contents, $pair);
      return NULL;
    }
    return $parsed;
  }

}
