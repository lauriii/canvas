<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Adapter;

use Drupal\Core\StringTranslation\TranslatableMarkup;

/**
 * Declares one operator of a condition adapter, for the editor.
 *
 * The editor shows the adapters that test a value as one condition row: a
 * field, an operator and what the field is compared with. An operator is
 * stored as the adapter that declares it, with the literal values of its
 * settings. Nothing is stored that the adapter could not be configured with
 * otherwise.
 *
 * @code
 * 'not_contains' => new ConditionOperator(
 *   label: new TranslatableMarkup('does not contain'),
 *   settings: ['negate' => TRUE, 'position' => 'contains'],
 *   fieldKinds: ['text', 'link', 'list'],
 * ),
 * 'is_on' => new ConditionOperator(
 *   label: new TranslatableMarkup('is on'),
 *   settings: ['negate' => FALSE],
 *   operandValue: 'true',
 *   fieldKinds: ['boolean'],
 *   defaultFor: ['boolean'],
 * ),
 * @endcode
 *
 * @see \Drupal\canvas\Plugin\Adapter\AdapterCondition
 *
 * @internal
 */
final class ConditionOperator {

  /**
   * The kinds of fields, as the editor tells them apart.
   *
   * @see ui/src/components/form/components/drupal/adapters/model/fieldMenu.ts
   */
  public const array FIELD_KINDS = ['text', 'number', 'boolean', 'date', 'link', 'list', 'image', 'other'];

  /**
   * @param \Drupal\Core\StringTranslation\TranslatableMarkup $label
   *   What the author sees: what follows the field, in lowercase ("is set",
   *   "does not contain").
   * @param array<string, scalar> $settings
   *   The literal value of each setting input that the operator stores. A
   *   setting that is not listed, or that has the declared default of its
   *   input, is not stored.
   * @param string|null $operandValue
   *   The literal that the operator stores in the operand input of the
   *   condition (see AdapterCondition::$operand), when the operator decides
   *   it: "is on" is Equals with the text `true`. The editor then does not
   *   ask for it. Such an operator is only offered for a field of the listed
   *   kinds.
   * @param list<string>|null $fieldKinds
   *   The kinds of fields that the operator is offered for (see
   *   ::FIELD_KINDS). NULL for every kind. An empty list: the operator is
   *   only shown for a condition that stores it already.
   * @param list<string> $defaultFor
   *   The kinds of fields for which a new condition starts with this
   *   operator, when the author picks such a field for it (see
   *   ::FIELD_KINDS): "is on" for a checkbox, "is in the past" for a date.
   *   For any other kind a new condition keeps the operator that it starts
   *   with, the first one of the lightest condition ("is set"). The operator
   *   must be offered for each of these kinds.
   */
  public function __construct(
    public readonly TranslatableMarkup $label,
    public readonly array $settings = [],
    public readonly ?string $operandValue = NULL,
    public readonly ?array $fieldKinds = NULL,
    public readonly array $defaultFor = [],
  ) {
    foreach ([...$fieldKinds ?? [], ...$defaultFor] as $kind) {
      if (!\in_array($kind, self::FIELD_KINDS, TRUE)) {
        throw new \LogicException(\sprintf('The condition operator "%s" lists the unknown field kind `%s`.', $label->getUntranslatedString(), $kind));
      }
    }
    foreach ($defaultFor as $kind) {
      if ($fieldKinds !== NULL && !\in_array($kind, $fieldKinds, TRUE)) {
        throw new \LogicException(\sprintf('The condition operator "%s" is the default for the field kind `%s`, which it is not offered for.', $label->getUntranslatedString(), $kind));
      }
    }
  }

}
