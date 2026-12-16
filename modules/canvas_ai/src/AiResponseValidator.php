<?php

namespace Drupal\canvas_ai;

use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\ComponentInterface;
use Drupal\canvas\Exception\ConstraintViolationException;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItem;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemListInstantiatorTrait;
use Drupal\canvas\Style\ComponentStyles;
use Drupal\canvas\Style\StyleValues;
use Drupal\canvas\Validation\ConstraintPropertyPathTranslatorTrait;
use Drupal\Component\Uuid\UuidInterface;
use Drupal\Core\Session\AccountInterface;
use Drupal\Core\TypedData\DataDefinition;
use Drupal\Core\Validation\BasicRecursiveValidatorFactory;
use Symfony\Component\Validator\ConstraintViolation;
use Symfony\Component\Validator\ConstraintViolationList;

/**
 * Service for validating AI-generated component structures.
 *
 * @phpstan-import-type StyleDefinitionArray from \Drupal\canvas\Style\ComponentStyles
 */
class AiResponseValidator {

  use ComponentTreeItemListInstantiatorTrait;
  use ConstraintPropertyPathTranslatorTrait;

  /**
   * Constructs a new AiResponseValidator.
   *
   * @param \Drupal\Core\Validation\BasicRecursiveValidatorFactory $validatorFactory
   *   The validator factory.
   * @param \Drupal\Component\Uuid\UuidInterface $uuidService
   *   The UUID service.
   * @param \Drupal\canvas\Style\ComponentStyles $componentStyles
   *   The component styles service.
   * @param \Drupal\Core\Session\AccountInterface $currentUser
   *   The current user.
   * @param \Drupal\canvas_ai\CanvasAiTempStore $tempStore
   *   The Canvas AI tempstore, which knows whether the request edits a
   *   translation.
   */
  public function __construct(
    protected readonly BasicRecursiveValidatorFactory $validatorFactory,
    protected readonly UuidInterface $uuidService,
    protected readonly ComponentStyles $componentStyles,
    protected readonly AccountInterface $currentUser,
    protected readonly CanvasAiTempStore $tempStore,
  ) {
  }

  /**
   * Validates the component structure.
   *
   * @param array $componentGroups
   *   The component groups to validate.
   * @param bool $acceptStyles
   *   Whether each component may carry a `styles` map next to its props and
   *   slots. The styles are refused when they would not be saved or rendered
   *   as given. See ::collectStyleViolations().
   * @param array<string, mixed> $currentStyles
   *   For an edit of one component already on the page, its current styles:
   *   an entry the edit leaves as it is, is not judged again.
   *
   * @throws \Drupal\canvas\Exception\ConstraintViolationException
   *   When validation fails.
   */
  public function validateComponentStructure(array $componentGroups, bool $acceptStyles = FALSE, array $currentStyles = []): void {
    // Create a mapping of components to their original paths.
    $pathMapping = [];
    // Some violations are found outside of ComponentTreeItemList->validate():
    // props that do not exist on their component, and primitive-typed props
    // given a value core's own type validation would reject. Collect them
    // during conversion instead.
    $outOfBandViolations = new ConstraintViolationList();

    // Convert YAML structure to Canvas ComponentTreeItem format.
    $componentTreeData = $this->convertToComponentTreeData($componentGroups, NULL, NULL, 'components', $pathMapping, $outOfBandViolations, $acceptStyles, $currentStyles);

    $componentTreeItemList = $this->createDanglingComponentTreeItemList();
    $componentTreeItemList->setValue($componentTreeData);
    $violations = $componentTreeItemList->validate();

    if ($violations->count() > 0 || $outOfBandViolations->count() > 0) {
      $translatedViolations = $this->translateConstraintPropertyPathsAndRoot(
        $this->buildPathTranslationMap($componentTreeData, $pathMapping),
        $violations,
        ''
      );
      // Out-of-band violations are built with already-translated paths.
      $translatedViolations->addAll($outOfBandViolations);
      throw new ConstraintViolationException(
        $translatedViolations,
        'Component validation errors'
      );
    }
  }

  /**
   * Converts component groups to component tree data.
   *
   * @param array $componentGroups
   *   The component groups to convert.
   * @param string|null $parentUuid
   *   The parent UUID, if any.
   * @param string|null $slotName
   *   The slot name, if any.
   * @param string $pathPrefix
   *   The path prefix for the current level.
   * @param array &$pathMapping
   *   Reference to path mapping array.
   * @param \Symfony\Component\Validator\ConstraintViolationList $outOfBandViolations
   *   Collects violations found outside of field-level validation.
   * @param bool $acceptStyles
   *   Whether components may carry a `styles` map.
   * @param array<string, mixed> $currentStyles
   *   The current styles of the component an edit changes.
   *
   * @return array
   *   The converted component tree data.
   */
  private function convertToComponentTreeData(
    array $componentGroups,
    ?string $parentUuid,
    ?string $slotName,
    string $pathPrefix,
    array &$pathMapping,
    ConstraintViolationList $outOfBandViolations,
    bool $acceptStyles,
    array $currentStyles,
  ): array {
    $componentTreeData = [];
    foreach ($componentGroups as $groupIndex => $componentGroup) {
      if (!\is_array($componentGroup)) {
        $this->addGarbageInputViolation(
          $outOfBandViolations,
          \sprintf('Component entry %s cannot be processed: it does not contain the component details in the expected YAML format.', \json_encode($componentGroup)),
          \sprintf('%s.%s', $pathPrefix, $groupIndex),
          $componentGroup,
        );
        continue;
      }
      foreach ($componentGroup as $componentId => $componentData) {
        $componentUuid = $this->uuidService->generate();

        $componentPath = \sprintf('%s.%d.[%s]', $pathPrefix, $groupIndex, $componentId);
        $pathMapping[$componentUuid] = $componentPath;

        // The printed layout shows each component's `uuid` and `linked` keys,
        // so a copied subtree may carry them. Placement would keep a UUID and
        // duplicate a component already on the page, and does not copy prop
        // links. Props written directly under the component ID would
        // otherwise be dropped, and the component placed with its default
        // values.
        // @see \Drupal\canvas_ai\CanvasAiPageBuilderHelper::printLayoutForAgent()
        // @see \Drupal\canvas_ai\CanvasAiPageBuilderHelper::addUuidToAllComponents()
        $componentKeys = $acceptStyles ? ['props', 'slots', 'styles'] : ['props', 'slots'];
        if (\is_array($componentData)) {
          foreach (\array_diff_key($componentData, \array_flip($componentKeys)) as $key => $value) {
            $this->addGarbageInputViolation(
              $outOfBandViolations,
              match ($key) {
                'uuid' => \sprintf('Component `%s`: `uuid` is read-only in the layout; omit it — placed components get new UUIDs.', $componentId),
                'linked' => \sprintf('Component `%s`: `linked` is read-only in the layout; omit it — placed components do not copy prop links.', $componentId),
                default => \sprintf('Component `%s`: `%s` is not a key a component takes; a component takes only %s — put prop values under `props:`.', $componentId, $key, $acceptStyles ? '`props:`, `slots:` and `styles:`' : '`props:` and `slots:`'),
              },
              \sprintf('%s.%s', $componentPath, $key),
              $value,
            );
          }
        }

        // Create a temp version if the component does not exist to allow
        // validation to proceed. The constraints will flag invalid components
        // later.
        $component = Component::load($componentId);
        $componentVersion = $component ? $component->getActiveVersion() : "temp-version-$componentUuid";
        if ($acceptStyles && $component instanceof Component && \is_array($componentData) && isset($componentData['styles'])) {
          $this->collectStyleViolations($componentId, $component, $componentData['styles'], $componentPath . '.styles', $outOfBandViolations, $currentStyles);
        }
        $inputs = [];
        if ($component instanceof Component && !empty($componentData['props'])) {
          $clientNormalized = $component->normalizeForClientSide()->values;
          $propSources = $clientNormalized['propSources'] ?? NULL;
          $this->collectUnknownPropViolations(
            $componentId,
            $componentData['props'],
            $propSources,
            $componentPath,
            $outOfBandViolations
          );
          if (\is_array($componentData['props'])) {
            $this->collectPrimitiveTypeViolations(
              $componentId,
              $componentData['props'],
              $propSources,
              $componentPath,
              $outOfBandViolations
            );
            $clientModel['source'] = $propSources ?? [];
            $clientModel['resolved'] = $componentData['props'];
            $inputs = $component->getComponentSource()->clientModelToInput($componentUuid, $component, $clientModel, NULL);
          }
        }

        $componentTreeItem = [
          'uuid' => $componentUuid,
          'component_id' => $componentId,
          'component_version' => $componentVersion,
          'inputs' => $inputs,
        ];
        if ($parentUuid !== NULL) {
          $componentTreeItem['parent_uuid'] = $parentUuid;
          $componentTreeItem['slot'] = $slotName;
        }

        $componentTreeData[] = $componentTreeItem;

        // Process slots recursively.
        if (isset($componentData['slots']) && !\is_array($componentData['slots'])) {
          $this->addGarbageInputViolation(
            $outOfBandViolations,
            \sprintf('The `slots` value %s cannot be processed: each slot name must be a key holding its own list of components.', \json_encode($componentData['slots'])),
            \sprintf('%s.slots', $componentPath),
            $componentData['slots'],
          );
        }
        elseif (isset($componentData['slots'])) {
          foreach ($componentData['slots'] as $slot => $slotComponentGroups) {
            // A mapping keyed by component ID (a slot written without `- `
            // list markers) would otherwise be read as a list of groups.
            if (!\is_array($slotComponentGroups) || !\array_is_list($slotComponentGroups)) {
              $this->addGarbageInputViolation(
                $outOfBandViolations,
                \sprintf('The `%s` slot value %s cannot be processed: a slot must hold a YAML list of components.', $slot, \json_encode($slotComponentGroups)),
                \sprintf('%s.slots.%s', $componentPath, $slot),
                $slotComponentGroups,
              );
              continue;
            }
            $slotPath = \sprintf('%s.slots.%s', $componentPath, $slot);
            $componentTreeData = array_merge(
              $componentTreeData,
              $this->convertToComponentTreeData(
                $slotComponentGroups,
                $componentUuid,
                $slot,
                $slotPath,
                $pathMapping,
                $outOfBandViolations,
                $acceptStyles,
                // Only the component an edit targets has current styles.
                [],
              )
            );
          }
        }
      }
    }
    return $componentTreeData;
  }

  /**
   * Collects violations for AI-supplied props a component does not define.
   *
   * @param string $componentId
   *   The component ID.
   * @param mixed $props
   *   The AI-supplied props value.
   * @param array|null $propSources
   *   The component's defined prop sources, or NULL for sources that are not
   *   prop-based (e.g. block components).
   * @param string $componentPath
   *   The component path, used to build the violation property path.
   * @param \Symfony\Component\Validator\ConstraintViolationList $violations
   *   The list to add violations to.
   */
  private function collectUnknownPropViolations(string $componentId, mixed $props, ?array $propSources, string $componentPath, ConstraintViolationList $violations): void {
    // @todo Remove once \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase::clientModelToInput() records dropped props in its own violation list.
    if (!\is_array($props)) {
      $this->addGarbageInputViolation(
        $violations,
        \sprintf('Component `%s`: the props must be a mapping of prop names to values.', $componentId),
        \sprintf('%s.props', $componentPath),
        $props,
      );
      return;
    }
    // Unknown props on block components are NOT validated here. Block inputs are
    // plugin settings, not JSON-Schema props, so blocks expose no propSources to
    // diff against. This matches Canvas core, which does not flag them either:
    // BlockComponent::clientModelToInput() silently drops unknown keys and
    // BlockComponent::validateComponentInput() never checks for them.
    // @todo Validate blocks too once BlockComponent::clientModelToInput() reports its dropped unknown keys via the $violations list it already receives.
    // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\BlockComponent::clientModelToInput()
    if ($propSources === NULL) {
      return;
    }
    // clientModelToInput() only reads resolved values for props the component
    // defines, so props that do not exist are silently dropped and would
    // otherwise pass validation.
    // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase::clientModelToInput()
    foreach (\array_diff_key($props, $propSources) as $propName => $propValue) {
      $message = \sprintf('Component `%s`: the `%s` prop is not defined.', $componentId, $propName);
      if (\in_array($propName, ['class', 'id', 'style'], TRUE) || \str_starts_with((string) $propName, 'data-') || \str_starts_with((string) $propName, 'aria-')) {
        $message .= ' HTML attributes are not props; use only the props get_component_details lists.';
      }
      $this->addGarbageInputViolation(
        $violations,
        $message,
        \sprintf('%s.props.%s', $componentPath, $propName),
        $propValue,
      );
    }
  }

  /**
   * Collects violations for wrongly typed boolean, integer and number props.
   *
   * @todo Remove this workaround once #3592046 makes ComponentTreeItemList::validate() report these violations itself.
   *
   * @param string $componentId
   *   The component ID, used in violation messages.
   * @param array $props
   *   The AI-supplied props.
   * @param array|null $propSources
   *   The component's defined prop sources, or NULL for sources that are not
   *   prop-based (e.g. block components).
   * @param string $componentPath
   *   The component path, used to build the violation property path.
   * @param \Symfony\Component\Validator\ConstraintViolationList $violations
   *   The list to add a violation to when a value fails.
   */
  private function collectPrimitiveTypeViolations(string $componentId, array $props, ?array $propSources, string $componentPath, ConstraintViolationList $violations): void {
    if ($propSources === NULL) {
      return;
    }
    foreach (\array_intersect_key($props, $propSources) as $propName => $propValue) {
      [$dataType, $expectation] = match ($propSources[$propName]['jsonSchema']['type'] ?? NULL) {
        'boolean' => ['boolean', 'expected a boolean (`true` or `false`)'],
        'integer' => ['integer', 'expected an integer'],
        'number' => ['float', 'expected a number'],
        default => [NULL, NULL],
      };
      if ($propValue === NULL || $dataType === NULL) {
        continue;
      }
      // Skip values that pass core's primitive type validation for this data type.
      if ($this->getTypedDataManager()->create(DataDefinition::create($dataType), $propValue)->validate()->count() === 0) {
        continue;
      }
      $this->addGarbageInputViolation(
        $violations,
        \sprintf('Component `%s`: the `%s` prop value %s cannot be stored: %s.', $componentId, $propName, \json_encode($propValue), $expectation),
        \sprintf('%s.props.%s', $componentPath, $propName),
        $propValue,
      );
    }
  }

  /**
   * Collects violations for a component's styles the save or render would drop.
   *
   * Storage stays lenient: the layout API keeps unknown entries, and drops at
   * save time only styles the user may not change. The AI tools refuse what
   * would not reach the page as given, and styles and options the brand kit
   * hides from the AI assistant, with the reason, so the model can correct
   * itself. The styles are judged against the draft brand kit, as
   * get_component_details lists them and the Style tab offers them. A NULL
   * value removes the entry, and an entry equal to the component's current one
   * is not judged again.
   *
   * @param string $componentId
   *   The component ID, used in violation messages.
   * @param \Drupal\canvas\Entity\ComponentInterface $component
   *   The component, at its active version.
   * @param mixed $styles
   *   The AI-supplied styles: a map of selection key to option ID.
   * @param string $path
   *   The violation property path of the styles.
   * @param \Symfony\Component\Validator\ConstraintViolationList $violations
   *   The list to add violations to.
   * @param array<string, mixed> $current
   *   The component's current styles, when an edit changes them.
   *
   * @see \Drupal\canvas\Style\ComponentStyles::degraded()
   * @see \Drupal\canvas\Style\ComponentStyles::restoreUnchangeable()
   * @see docs/adr/0027-component-styles-on-the-core-style-api.md
   */
  private function collectStyleViolations(string $componentId, ComponentInterface $component, mixed $styles, string $path, ConstraintViolationList $violations, array $current): void {
    if ($styles === []) {
      return;
    }
    $refuse = function (string $message, string $at, mixed $value) use ($componentId, $violations): void {
      $this->addGarbageInputViolation($violations, \sprintf('Component `%s`: %s', $componentId, $message), $at, $value);
    };
    $refusal = match (TRUE) {
      !$this->componentStyles->isActive() => 'styles are not available on this site; omit `styles`.',
      !$this->currentUser->hasPermission(ComponentStyles::USE_PERMISSION) => 'you may not set styles; omit `styles`.',
      // Every translation shares one look, so the layout API keeps the
      // styles of a translation as they were.
      $this->tempStore->editsTranslation() => 'styles cannot be changed on a translation, because all translations share them; omit `styles`.',
      default => NULL,
    };
    if ($refusal !== NULL) {
      $refuse($refusal, $path, $styles);
      return;
    }
    $changed = \is_array($styles)
      ? \array_filter($styles, static fn (mixed $value, int|string $key): bool => $value !== NULL && ($current[$key] ?? NULL) !== $value, ARRAY_FILTER_USE_BOTH)
      : $styles;
    $shape_errors = ComponentStyles::validateShape($changed);
    foreach ($shape_errors as ['key' => $key, 'message' => $message]) {
      $refuse($message, $key === NULL ? $path : "$path.$key", $key === NULL ? $styles : $changed[$key]);
    }
    if ($shape_errors !== [] || !\is_array($changed) || $changed === []) {
      return;
    }
    $may_use_custom = $this->currentUser->hasPermission(ComponentStyles::CUSTOM_PERMISSION);
    $this->componentStyles->runInPreview(function () use ($component, $changed, $current, $path, $refuse, $may_use_custom): void {
      $degraded = $this->componentStyles->degraded($changed, $component);
      foreach ($changed as $key => $value) {
        $key = (string) $key;
        $reason = $degraded[$key] ?? NULL;
        // Checked before custom values: a style hidden from the AI assistant
        // is refused as a whole, whatever its value.
        if ($reason === NULL && $this->hiddenFromAi($component, $key, $value, $current[$key] ?? NULL)) {
          $reason = 'hidden_from_ai';
        }
        if ($reason === NULL && !$may_use_custom && \array_filter(ComponentStyles::breakpointValues($value), StyleValues::isCustom(...)) !== []) {
          $reason = 'custom_permission';
        }
        if ($reason !== NULL) {
          $refuse($this->describeStyleRefusal($component, $key, $reason, $value), "$path.$key", $value);
        }
      }
    });
  }

  /**
   * Describes why a style entry is refused, and what the component offers.
   *
   * This is the one place that turns the reason codes of
   * ComponentStyles::degraded() into text for the model.
   *
   * @param \Drupal\canvas\Entity\ComponentInterface $component
   *   The component.
   * @param string $key
   *   The selection key: a style ID, or `part.style_id`.
   * @param string $reason
   *   A reason from ComponentStyles::degraded(), `custom_permission` for a
   *   custom value the user may not set, or `hidden_from_ai` for a style or
   *   option the brand kit hides from the AI assistant.
   * @param mixed $value
   *   The refused value.
   *
   * @return string
   *   The message, without the component prefix.
   */
  private function describeStyleRefusal(ComponentInterface $component, string $key, string $reason, mixed $value): string {
    $offered = $this->componentStyles->offeredFor($component, $key, 'ai');
    $value = \json_encode($value, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    return match ($reason) {
      'fallback', 'not_offered' => $offered === NULL
        ? \sprintf('style `%s` is not offered on this site; omit it.', $key)
        : \sprintf('%s for style `%s` is not offered on this site; offered: %s.', $value, $key, $this->describeOffered($offered)),
      'not_accepted' => \sprintf('this component does not take style `%s`; use only the styles get_component_details lists for it.', $key),
      'not_allowed_here' => \sprintf('this component limits style `%s` to %s; %s is not one of them.', $key, $offered === NULL ? 'no value' : $this->describeOffered($offered), $value),
      'invalid' => \sprintf('the custom value %s for style `%s` is outside what it takes: %s. Write a custom value as `=` followed by a number and its unit, such as `=16px`.', $value, $key, $offered === NULL || $offered['custom'] === NULL ? 'none' : self::describeCustom($offered['custom'])),
      'hidden_from_ai' => $offered === NULL
        ? \sprintf('style `%s` is not available to the AI assistant on this site; omit it.', $key)
        : \sprintf('%s for style `%s` is not available to the AI assistant on this site; offered: %s.', $value, $key, $this->describeOffered($offered)),
      'breakpoint' => \sprintf('style `%s` cannot vary by breakpoint here; give it a single option ID instead of %s.', $key, $value),
      'custom_permission' => \sprintf('you may not set custom values; %s for style `%s` is a custom value. Pick one of: %s.', $value, $key, $offered === NULL ? 'none' : $this->describeOffered(['custom' => NULL] + $offered)),
      default => $offered === NULL
        ? \sprintf('there is no style `%s` on this site; use only the styles get_component_details lists for this component.', $key)
        : \sprintf('style `%s` has no option %s; offered: %s.', $key, $value, $this->describeOffered($offered)),
    };
  }

  /**
   * Whether a style value uses a style or option hidden from the AI assistant.
   *
   * Such values are valid for storage, so ComponentStyles::degraded() does
   * not report them, and an entry the AI leaves unchanged is not judged. Nor
   * is a breakpoint the AI leaves unchanged: it may change one breakpoint of
   * an entry whose other breakpoint an editor set to a hidden option.
   *
   * @param \Drupal\canvas\Entity\ComponentInterface $component
   *   The component.
   * @param string $key
   *   The selection key: a style ID, or `part.style_id`.
   * @param mixed $value
   *   An option ID, a custom value, or a map of breakpoint to either.
   * @param mixed $current
   *   The component's current value for the key, or NULL.
   */
  private function hiddenFromAi(ComponentInterface $component, string $key, mixed $value, mixed $current): bool {
    $offered = $this->componentStyles->offeredFor($component, $key, 'ai');
    if ($offered === NULL) {
      return TRUE;
    }
    $current = ComponentStyles::breakpointValues($current);
    foreach (ComponentStyles::breakpointValues($value) as $breakpoint => $option_id) {
      if (($current[$breakpoint] ?? NULL) !== $option_id && !StyleValues::isCustom($option_id) && !isset($offered['options'][$option_id])) {
        return TRUE;
      }
    }
    return FALSE;
  }

  /**
   * Lists the options a style offers, as get_component_details lists them.
   *
   * @param StyleDefinitionArray $offered
   *   The style, from ComponentStyles::offeredFor().
   *
   * @return string
   *   The option IDs, then whether a custom value is allowed.
   */
  private function describeOffered(array $offered): string {
    $options = [];
    foreach ($offered['options'] as $option_id => $option) {
      if ($option['status'] !== 'deprecated') {
        $options[] = \sprintf('`%s`', $option_id);
      }
    }
    if ($offered['custom'] !== NULL && $this->currentUser->hasPermission(ComponentStyles::CUSTOM_PERMISSION)) {
      $options[] = \sprintf('a custom value (%s)', self::describeCustom($offered['custom']));
    }
    return $options === [] ? 'none' : \implode(', ', $options);
  }

  /**
   * Describes the custom values a style takes, per unit.
   *
   * @param array $custom
   *   The style's normalized `custom` declaration.
   *
   * @return string
   *   For example "px from 0 to 64 in steps of 4".
   *
   * @see \Drupal\canvas\Style\StyleValues::normalizeCustom()
   */
  private static function describeCustom(array $custom): string {
    $ranges = [];
    foreach ($custom['ranges'] as $unit => ['min' => $min, 'max' => $max, 'step' => $step]) {
      $ranges[] = \implode(' ', \array_filter([
        $unit === '' ? 'a number' : $unit,
        $min === NULL ? NULL : 'from ' . $min,
        $max === NULL ? NULL : 'to ' . $max,
        $step === NULL ? NULL : 'in steps of ' . $step,
      ]));
    }
    return \implode('; ', $ranges);
  }

  /**
   * Adds a violation for a prop value that cannot be stored as given.
   *
   * @param \Symfony\Component\Validator\ConstraintViolationList $violations
   *   The list to add the violation to.
   * @param string $message
   *   The violation message.
   * @param string $path
   *   The violation's property path.
   * @param mixed $value
   *   The offending value, for the violation's `getInvalidValue()`.
   */
  private function addGarbageInputViolation(ConstraintViolationList $violations, string $message, string $path, mixed $value): void {
    $violations->add(new ConstraintViolation(
      $message,
      NULL,
      [],
      NULL,
      $path,
      $value,
      code: ComponentTreeItem::VIOLATION_CODE_GARBAGE_INPUT,
    ));
  }

  /**
   * Builds the path translation map.
   *
   * @param array $componentTreeData
   *   The component tree data.
   * @param array $pathMapping
   *   The path mapping array.
   *
   * @return array
   *   The path translation map.
   */
  private function buildPathTranslationMap(array $componentTreeData, array $pathMapping): array {
    $pathMap = [];

    // Map field-level validation paths from ComponentTreeItemList->validate().
    foreach ($componentTreeData as $index => $component) {
      $uuid = $component['uuid'];
      if (isset($pathMapping[$uuid])) {
        $originalPath = $pathMapping[$uuid];

        // Map component field paths from field-level validation.
        // The actual violation paths are just numeric indices.
        $pathMap["{$index}.component_id"] = $originalPath;
        $pathMap["{$index}.uuid"] = $originalPath;
        $pathMap["{$index}.component_version"] = $originalPath;
        $pathMap["{$index}.parent_uuid"] = $originalPath;

        // For slot validation errors, point to the parent component.
        $pathMap["{$index}.slot"] = isset($component['parent_uuid'])
          ? $pathMapping[$component['parent_uuid']] ?? ''
          : $originalPath;

        // Map input validation paths from field-level validation.
        $pathMap["{$index}.inputs.{$uuid}."] = $originalPath . '.props.';
      }
    }

    return $pathMap;
  }

  /**
   * Renders collected tool errors as one markdown list per item.
   *
   * @param array<string, list<string>> $errors
   *   The errors found, keyed by the label of the item they belong to, for
   *   example "Operation 0".
   *
   * @return string
   *   The message reported to the model.
   */
  public function formatErrors(array $errors): string {
    $sections = ['Nothing was applied. Fix every error listed below and call the tool again.'];
    foreach ($errors as $item => $item_errors) {
      $bullets = \array_map(static fn (string $error): string => '- ' . $error, $item_errors);
      $sections[] = \sprintf("## %s\n%s", $item, \implode("\n", $bullets));
    }
    return \implode("\n\n", $sections);
  }

}
