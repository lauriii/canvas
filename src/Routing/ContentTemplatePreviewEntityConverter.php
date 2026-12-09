<?php

declare(strict_types=1);

namespace Drupal\canvas\Routing;

use Drupal\canvas\Entity\ContentTemplate;
use Drupal\canvas\SampleEntityGenerator;
use Drupal\Core\Entity\EntityRepositoryInterface;
use Drupal\Core\ParamConverter\ParamConverterInterface;
use Drupal\Core\ParamConverter\ParamNotConvertedException;
use Symfony\Component\Routing\Route;

/**
 * Provides upcasting for a preview entity in ContentTemplate layout API routes.
 *
 * The reserved value `sample` upcasts to an unsaved sample entity of the
 * template's bundle, so a template can be previewed before its bundle has any
 * content.
 *
 * @see \Drupal\canvas\SampleEntityGenerator
 */
final class ContentTemplatePreviewEntityConverter implements ParamConverterInterface {

  public const CANVAS_TEMPLATE_PREVIEW_ENTITY_PARAMETER_TYPE = 'canvas_content_template_preview_entity';

  public function __construct(
    private readonly EntityRepositoryInterface $entityRepository,
    private readonly SampleEntityGenerator $sampleEntityGenerator,
  ) {}

  /**
   * {@inheritdoc}
   */
  public function convert($value, $definition, $name, array $defaults) {
    // The ContentTemplate {entity} parameter must have already been upcast.
    \assert(\array_key_exists('entity', $defaults));
    $content_template = $defaults['entity'];
    \assert($content_template instanceof ContentTemplate);

    if ($value === SampleEntityGenerator::PREVIEW_ENTITY_ID) {
      return $this->sampleEntityGenerator->get($content_template->getTargetEntityTypeId(), $content_template->getTargetBundle());
    }

    // Use the ContentTemplate's target entity type to load the requested
    // preview entity; load the entity revision that would typically be
    // displayed on its canonical route.
    $preview_entity = $this->entityRepository->getCanonical($content_template->getTargetEntityTypeId(), $value);

    if ($preview_entity === NULL) {
      throw new ParamNotConvertedException(\sprintf('The "%s" parameter was not converted because a `%s` content entity with ID %d does not exist.', $name, $content_template->getTargetEntityTypeId(), $value));
    }
    if ($preview_entity->bundle() !== $content_template->getTargetBundle()) {
      throw new ParamNotConvertedException(\sprintf('The "%s" parameter was not converted because the `%s` content entity with ID %d is of the bundle `%s`, should be `%s`.', $name, $content_template->getTargetEntityTypeId(), $value, $preview_entity->bundle(), $content_template->getTargetBundle()));
    }
    return $preview_entity;
  }

  /**
   * {@inheritdoc}
   */
  public function applies($definition, $name, Route $route) {
    return !empty($definition['type']) && $definition['type'] == self::CANVAS_TEMPLATE_PREVIEW_ENTITY_PARAMETER_TYPE;
  }

}
