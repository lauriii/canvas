<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Validation\Constraint;

use Drupal\Core\StringTranslation\TranslatableMarkup;
use Drupal\Core\Validation\Attribute\Constraint;
use Symfony\Component\Validator\Attribute\HasNamedArguments;
use Symfony\Component\Validator\Constraint as SymfonyConstraint;

/**
 * No-op validation constraint to enable informed data connection suggestions.
 *
 * Note: the default string semantic is "structured", because this requires
 * additional validation constraints to be specified anyway. If the default were
 * "prose", then there inevitably would be a lot of noise (for example: URIs and
 * dates would be surfaced as viable values for text, captions, button labels,
 * et cetera.)
 *
 * Note: this MUST be a validation constraint, not an interface, because:
 * - a field or data type's semantics may be context-dependent
 * - a field or data type's semantics may be overridden using
 *   constraints
 * - therefore it must be defined as a validation constraint too.
 * There is precedent for in Drupal core: the `FullyValidatable` constraint.
 *
 * Field types can declare the semantics of their string properties without
 * depending on Canvas, by setting the `canvas_string_semantics` key in their
 * field type plugin definition. Canvas then adds this constraint to every field
 * of that type.
 *
 * @see ::FIELD_TYPE_DEFINITION_KEY
 * @see \Drupal\canvas\JsonSchemaInterpreter\JsonSchemaType::toDataTypeShapeRequirements()
 * @see docs/shape-matching.md, section 3.1.2.b
 */
#[Constraint(
  id: 'StringSemantics',
  label: new TranslatableMarkup('Whether this string contains prose, (HTML) markup or a structured string.', [], ['context' => 'Validation']),
  type: [
    'string',
  ],
)]
final class StringSemanticsConstraint extends SymfonyConstraint {

  /**
   * Prose: a string of written language targeted intended to be read by humans.
   *
   * Examples:
   * - names
   * - titles
   * - sentences without (HTML) markup.
   */
  const PROSE = 'prose';

  /**
   * Markup: a string of HTML markup intended to be processed by web browsers.
   */
  const MARKUP = 'markup';

  /**
   * Structured data representation in strings: dates, URIs, machine names, etc.
   *
   * For this to be matched against SDC props' schema, additional validation
   * constraints must be present.
   */
  const STRUCTURED = 'structured';

  /**
   * Field type plugin definition key to declare string property semantics.
   *
   * The value maps field property names to one of the PROSE, MARKUP or
   * STRUCTURED constants. Properties that are not listed keep their semantic,
   * which by default is STRUCTURED. Any module can set this key, typically in
   * its hook_field_info_alter() implementation. It has no effect when Canvas is
   * not installed, so it does not require a dependency on Canvas.
   *
   * A StringSemantics constraint that a field property definition already has
   * wins over the declared semantic.
   *
   * @see \Drupal\canvas\Hook\ShapeMatchingHooks::addDeclaredStringSemantics()
   * @see canvas.api.php
   */
  const FIELD_TYPE_DEFINITION_KEY = 'canvas_string_semantics';

  #[HasNamedArguments]
  public function __construct(
    // The semantics of this string: one of the PROSE, MARKUP or STRUCTURED
    // constants.
    public string $semantic = self::STRUCTURED,
    ?array $groups = NULL,
    mixed $payload = NULL,
  ) {
    parent::__construct(groups: $groups, payload: $payload);
  }

}
