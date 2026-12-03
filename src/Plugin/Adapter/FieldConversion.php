<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Adapter;

use Drupal\Core\StringTranslation\TranslatableMarkup;

/**
 * Declares that the field menu of a prop offers fields through an adapter.
 *
 * The menu next to a prop lists the fields that can populate the prop. A
 * field that does not fit the prop as it is can be listed with a conversion:
 * the adapter that declares it, with the field in its primary input. Picking
 * the field stores that adapter, or opens the transform panel with the field
 * bound when the adapter needs more from the author. A field is listed with
 * the first conversion, by weight, that applies to it.
 *
 * @code
 * fieldConversion: new FieldConversion(
 *   forProp: FieldConversion::PROP_TEXT,
 *   literals: ['format' => 'medium'],
 *   opensPanel: TRUE,
 *   appliesAtOnceFor: ['number'],
 *   weight: -50,
 * ),
 * @endcode
 *
 * @see \Drupal\canvas\Plugin\Adapter\Adapter::__construct()
 * @see ui/src/components/form/components/drupal/adapters/model/fieldMenu.ts
 *
 * @internal
 */
final class FieldConversion {

  /**
   * Any prop that the adapter is offered for.
   */
  public const string PROP_ANY = 'any';

  /**
   * A prop of plain text: no list of allowed values and no format.
   */
  public const string PROP_TEXT = 'text';

  /**
   * A boolean prop.
   */
  public const string PROP_BOOLEAN = 'boolean';

  /**
   * A prop with a list of allowed values.
   */
  public const string PROP_LIST = 'list';

  /**
   * Every field that the primary input offers.
   */
  public const string FIELDS_ANY = 'any';

  /**
   * The fields that can be empty.
   */
  public const string FIELDS_OPTIONAL = 'optional';

  /**
   * The list fields: the fields with options.
   */
  public const string FIELDS_LIST = 'list';

  /**
   * The fields with values to pick from: a list field or a checkbox.
   */
  public const string FIELDS_CHOICES = 'choices';

  /**
   * @param string $forProp
   *   Which props the conversion applies to: one of the ::PROP_* constants.
   * @param string $fields
   *   Which of the fields that the primary input offers it is listed for:
   *   one of the ::FIELDS_* constants.
   * @param bool $prefersKeys
   *   A list field is offered by the labels of its options and by its stored
   *   keys. The conversion lists it once: by its keys when this is set, else
   *   by its labels. A comparison with a key keeps working when an option
   *   label is edited.
   * @param array<string, scalar> $literals
   *   The literal values of other inputs that the conversion sets.
   * @param bool $opensPanel
   *   Whether the conversion needs more from the author (the `default` of
   *   Fallback, the cases of a Mapping): the transform panel then opens with
   *   the field bound. Otherwise the conversion is stored at once.
   * @param list<string> $appliesAtOnceFor
   *   The kinds of fields (see ConditionOperator::FIELD_KINDS) for which a
   *   conversion that opens the panel is stored at once: a timestamp always
   *   has a time of day, so its date conversion needs no format to be
   *   picked.
   * @param \Drupal\Core\StringTranslation\TranslatableMarkup|null $hint
   *   What the menu and the badge say the conversion does, when it is not
   *   the label of the adapter.
   * @param int $weight
   *   The order in which the conversions are tried.
   */
  public function __construct(
    public readonly string $forProp = self::PROP_ANY,
    public readonly string $fields = self::FIELDS_ANY,
    public readonly bool $prefersKeys = FALSE,
    public readonly array $literals = [],
    public readonly bool $opensPanel = FALSE,
    public readonly array $appliesAtOnceFor = [],
    public readonly ?TranslatableMarkup $hint = NULL,
    public readonly int $weight = 0,
  ) {
    if (!\in_array($forProp, [self::PROP_ANY, self::PROP_TEXT, self::PROP_BOOLEAN, self::PROP_LIST], TRUE)) {
      throw new \LogicException(\sprintf('A field conversion cannot apply to the props `%s`.', $forProp));
    }
    if (!\in_array($fields, [self::FIELDS_ANY, self::FIELDS_OPTIONAL, self::FIELDS_LIST, self::FIELDS_CHOICES], TRUE)) {
      throw new \LogicException(\sprintf('A field conversion cannot list the fields `%s`.', $fields));
    }
    if (\array_diff($appliesAtOnceFor, ConditionOperator::FIELD_KINDS) !== []) {
      throw new \LogicException('A field conversion lists an unknown field kind.');
    }
  }

}
