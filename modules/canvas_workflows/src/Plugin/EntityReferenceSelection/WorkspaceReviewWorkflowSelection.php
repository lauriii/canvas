<?php

declare(strict_types=1);

namespace Drupal\canvas_workflows\Plugin\EntityReferenceSelection;

use Drupal\canvas_workflows\Plugin\WorkflowType\WorkspaceReviewWorkflowType;
use Drupal\Core\Entity\Attribute\EntityReferenceSelection;
use Drupal\Core\Entity\Plugin\EntityReferenceSelection\DefaultSelection;
use Drupal\Core\StringTranslation\TranslatableMarkup;

/**
 * Limits a workflow reference to workflows of the workspace review type.
 *
 * Used by the `canvas_review_workflow` workspace base field, for both its
 * select widget and its validation.
 *
 * @see \Drupal\canvas_workflows\Hook\CanvasWorkflowsHooks::entityBaseFieldInfo()
 */
#[EntityReferenceSelection(
  id: self::PLUGIN_ID,
  label: new TranslatableMarkup('Canvas workspace review workflow selection'),
  group: self::PLUGIN_ID,
  weight: 0,
  entity_types: ['workflow'],
)]
final class WorkspaceReviewWorkflowSelection extends DefaultSelection {

  public const string PLUGIN_ID = 'canvas_workspace_review_workflow';

  /**
   * {@inheritdoc}
   */
  protected function buildEntityQuery($match = NULL, $match_operator = 'CONTAINS') {
    return parent::buildEntityQuery($match, $match_operator)
      ->condition('type', WorkspaceReviewWorkflowType::PLUGIN_ID);
  }

}
