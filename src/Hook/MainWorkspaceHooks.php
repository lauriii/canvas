<?php

declare(strict_types=1);

namespace Drupal\canvas\Hook;

use Drupal\canvas\AutoSave\Workspace\AutoSaveWorkspace;
use Drupal\canvas\Workspace\MainExcludingWorkspaceSelection;
use Drupal\Core\Form\FormStateInterface;
use Drupal\Core\Hook\Attribute\Hook;
use Drupal\Core\Hook\Order\OrderAfter;
use Drupal\Core\Render\Element;
use Drupal\workspaces\Plugin\EntityReferenceSelection\WorkspaceSelection;
use Drupal\workspaces\WorkspaceManagerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * Keeps the Main workspace inside the Canvas editor.
 *
 * @see \Drupal\canvas\Workspace\CanvasMainWorkspaceProvider
 * @see \Drupal\canvas\Workspace\CanvasMainWorkspaceNegotiator
 */
final class MainWorkspaceHooks {

  public function __construct(
    // NULL while a 1.x site has not yet run canvas_update_11201().
    #[Autowire(service: 'workspaces.manager')]
    private readonly ?WorkspaceManagerInterface $workspaceManager,
  ) {}

  /**
   * Implements hook_form_alter().
   *
   * Core makes a form that is built in a workspace carry that workspace: a
   * hidden `active_workspace_id` value, and `workspace` and `token` query
   * parameters on every AJAX URL. A later request for that form then switches
   * into the workspace, whatever its path is.
   *
   * Main needs neither: the path of an editor request negotiates it. A form
   * built in the editor also sends requests to paths outside the editor, for
   * example the media library. Those requests run in Live, and core would
   * refuse to switch them into Main with an exception.
   *
   * @see \Drupal\workspaces\Hook\FormOperations::formAlter()
   * @see \Drupal\workspaces\WorkspaceManager::doSwitchWorkspace()
   * @see \Drupal\canvas\Workspace\CanvasMainWorkspaceNegotiator::isEditorRequest()
   */
  #[Hook('form_alter', order: new OrderAfter(['workspaces']))]
  public function formAlter(array &$form, FormStateInterface $form_state, string $form_id): void {
    if ($this->workspaceManager?->getActiveWorkspace()?->id() !== AutoSaveWorkspace::ID) {
      return;
    }
    if (($form['active_workspace_id']['#value'] ?? NULL) === AutoSaveWorkspace::ID) {
      unset($form['active_workspace_id']);
    }
    self::removeMainFromAjaxUrls($form);
  }

  /**
   * Removes core's Main workspace query parameters from every AJAX URL.
   *
   * @param array $element
   *   A form or one of its elements.
   *
   * @see \Drupal\workspaces\Hook\FormOperations::setAjaxWorkspace()
   */
  private static function removeMainFromAjaxUrls(array &$element): void {
    foreach (Element::children($element) as $key) {
      if (\is_array($element[$key])) {
        self::removeMainFromAjaxUrls($element[$key]);
      }
    }
    if (($element['#ajax']['options']['query']['workspace'] ?? NULL) !== AutoSaveWorkspace::ID) {
      return;
    }
    unset(
      $element['#ajax']['options']['query']['workspace'],
      $element['#ajax']['options']['query']['token'],
      $element['#ajax']['options']['query']['persist'],
    );
  }

  /**
   * Implements hook_entity_reference_selection_alter().
   *
   * Replaces core's class only: a module that replaced it decides for itself
   * how its selection handles Main.
   *
   * @see \Drupal\canvas\Workspace\MainExcludingWorkspaceSelection
   */
  #[Hook('entity_reference_selection_alter')]
  public static function entityReferenceSelectionAlter(array &$definitions): void {
    if (($definitions['default:workspace']['class'] ?? NULL) === WorkspaceSelection::class) {
      $definitions['default:workspace']['class'] = MainExcludingWorkspaceSelection::class;
    }
  }

}
