<?php

declare(strict_types=1);

namespace Drupal\canvas_ai\Plugin\AiFunctionCall;

use Drupal\Core\Plugin\Context\ContextDefinition;

/**
 * A tool argument that the model sends as a JSON object of its choosing.
 *
 * The AI module's context definition normalizer types a `map` argument as a
 * string in the tool schema, so the model would send the object as text. An
 * argument defined with this class is typed as an object with no declared
 * properties instead, which lets the model send any keys: a component's prop
 * names, for example, vary per component. Use it only for a field of a
 * ComplexToolItems item: some providers fail on an object without properties
 * at the top level of a tool, but reduce an item to its type.
 *
 * @see \Drupal\ai\Utility\ContextDefinitionNormalizer::normalize()
 * @see \Drupal\canvas_ai\Hook\CanvasAiHooks::aiToolsPropertyAlter()
 * @see \Drupal\canvas_ai\Plugin\AiFunctionCall\ComponentEdit
 */
final class ObjectContextDefinition extends ContextDefinition {

}
