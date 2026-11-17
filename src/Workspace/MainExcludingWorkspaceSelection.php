<?php

declare(strict_types=1);

namespace Drupal\canvas\Workspace;

use Drupal\canvas\AutoSave\Workspace\AutoSaveWorkspace;
use Drupal\workspaces\Plugin\EntityReferenceSelection\WorkspaceSelection;

/**
 * Makes core's workspace selection leave Main out of every list of options.
 *
 * Core's selection only lists the workspaces of one provider, by default
 * core's own. With a match or a limit it takes its options from an entity
 * query that does not filter by provider. The result then includes Main, which
 * uses the Canvas workspace provider, and core fails when it checks access to
 * it. Sample value generation for a workspace reference field passes a limit.
 *
 * Only Main is left out, and only from the options:
 * - Workspaces of other providers are not affected.
 * - Validation of an existing reference uses the same entity query and must
 *   keep accepting Main: every revision that is tracked in Main references
 *   it.
 *
 * @see \Drupal\workspaces\Plugin\EntityReferenceSelection\WorkspaceSelection::getReferenceableEntities()
 * @see \Drupal\Core\Field\Plugin\Field\FieldType\EntityReferenceItem::generateSampleValue()
 * @see \Drupal\canvas\Workspace\CanvasMainWorkspaceProvider
 * @see \Drupal\canvas\Hook\MainWorkspaceHooks::entityReferenceSelectionAlter()
 * @todo Remove when core's workspace selection filters a matched or limited result by provider; no core issue exists for this yet.
 */
final class MainExcludingWorkspaceSelection extends WorkspaceSelection {

  /**
   * Whether ::buildEntityQuery() builds the query for the options.
   */
  protected bool $buildingOptions = FALSE;

  /**
   * {@inheritdoc}
   */
  public function getReferenceableEntities($match = NULL, $match_operator = 'CONTAINS', $limit = 0) {
    $this->buildingOptions = TRUE;
    try {
      return parent::getReferenceableEntities($match, $match_operator, $limit);
    }
    finally {
      $this->buildingOptions = FALSE;
    }
  }

  /**
   * {@inheritdoc}
   */
  protected function buildEntityQuery($match = NULL, $match_operator = 'CONTAINS') {
    $query = parent::buildEntityQuery($match, $match_operator);
    if ($this->buildingOptions) {
      $query->condition('id', AutoSaveWorkspace::ID, '<>');
    }
    return $query;
  }

}
