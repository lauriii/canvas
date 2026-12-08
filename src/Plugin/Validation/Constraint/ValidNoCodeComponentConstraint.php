<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Validation\Constraint;

use Drupal\canvas\Entity\Pattern;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Drupal\Core\Validation\Attribute\Constraint;
use Symfony\Component\Validator\Constraint as SymfonyConstraint;

/**
 * Validates the no-code component parts of a pattern.
 *
 * @see \Drupal\canvas\Plugin\Validation\Constraint\ValidNoCodeComponentConstraintValidator
 * @see docs/adr/0031-no-code-components-are-synced-patterns.md
 */
#[Constraint(
  id: 'ValidNoCodeComponent',
  label: new TranslatableMarkup('Validates a no-code component', [], ['context' => 'Validation']),
)]
final class ValidNoCodeComponentConstraint extends SymfonyConstraint {

  public string $unsyncedMessage = 'A pattern cannot have props or slots. Convert it to a component to add them.';

  public string $linkOutsideComponentMessage = '"@input" in @component is linked to a prop of another component, so it has no value here. Remove @component and add it again.';

  public string $unsyncComponentMessage = 'A component cannot be turned back into a pattern.';

  public string $unknownPropMessage = '"@input" in @component is linked to a prop that no longer exists. Link it to another prop or unlink it.';

  public string $unknownRequiredPropMessage = '"@prop" is marked as required, but it is not a prop of this component.';

  public string $shapeMismatchMessage = '"@input" in @component cannot be linked to "@prop", because they have different types. Link it to another prop or unlink it.';

  public string $optionsMismatchMessage = '"@input" in @component cannot be linked to "@prop", because they have different options. Give "@prop" the same options, or link another prop.';

  public string $optionalPropMessage = '"@input" in @component is required, so it can only be linked to a required prop. Make "@prop" required, or link another prop.';

  /**
   * The pattern a prop name must match.
   *
   * Prop names are keys in JSON, where a name such as "123" turns into a
   * number. The props UI derives camelCase names, which always match.
   *
   * @see getPropNameErrors() in ui/src/features/code-editor/utils/utils.ts
   */
  public const string PROP_NAME_PATTERN = '/^[a-zA-Z][a-zA-Z0-9_]*$/';

  public string $propNameMessage = 'Rename "@prop". Prop names start with a letter and use only the letters a to z, numbers, and underscores.';

  public string $propSlotNameMessage = 'The prop "@prop" and the slot "@slot" have the same name. Remove one of them, and add it again with another name.';

  public string $propShapeChangeMessage = 'The type of "@prop" cannot change after the component is published. Add a prop with another name instead.';

  public string $retiredPropNameMessage = 'Rename "@prop". A removed prop of this component used this name, and published pages still have its values.';

  public string $retiredSlotNameMessage = 'Rename the "@slot" slot. A removed slot of this component used this name, and published pages still have its content.';

  public string $requiredExampleMessage = '"@prop" is required, so it needs an example value.';

  public string $invalidExampleMessage = 'The example value of "@prop" is not valid.';

  public string $propRequirementsMessage = 'The props of this component are not valid: @message';

  public string $unknownComponentMessage = 'The "@slot" slot belongs to a component that was removed. Remove the slot.';

  public string $unknownSlotMessage = 'The "@slot" slot uses a slot that @component does not have. Remove the slot.';

  public string $layoutSlotMessage = 'Grid slots cannot be component slots. Remove the "@slot" slot.';

  public string $nonEmptySlotMessage = 'Remove the content from the "@slot" slot. Pages fill component slots.';

  public string $sharedSlotMessage = 'The "@slot" slot uses the same slot as the "@other" slot. Remove one of them.';

  public string $selfMessage = 'A component cannot contain itself.';

  public string $indirectSelfMessage = 'A component cannot contain itself. "@component" contains this component.';

  /**
   * Gets the message for an input that cannot be linked to a prop.
   *
   * @param array<string, mixed> $input_shape
   *   The standardized shape of the input.
   * @param bool $input_required
   *   Whether the input is required.
   * @param array<string, mixed> $prop_shape
   *   The standardized shape of the prop.
   * @param bool $prop_required
   *   Whether the prop is required.
   *
   * @return string|null
   *   The message, with the `@input`, `@component`, and `@prop` placeholders,
   *   or NULL if the input can be linked to the prop.
   *
   * @see \Drupal\canvas\Entity\Pattern::canLinkInputToProp()
   */
  public function getLinkMessage(array $input_shape, bool $input_required, array $prop_shape, bool $prop_required): ?string {
    return match (TRUE) {
      Pattern::canLinkInputToProp($input_shape, $input_required, $prop_shape, $prop_required) => NULL,
      // If the shapes match, a required input is linked to an optional prop.
      Pattern::canLinkInputToProp($input_shape, FALSE, $prop_shape, FALSE) => $this->optionalPropMessage,
      Pattern::hasOtherOptions($input_shape, $prop_shape) => $this->optionsMismatchMessage,
      default => $this->shapeMismatchMessage,
    };
  }

}
