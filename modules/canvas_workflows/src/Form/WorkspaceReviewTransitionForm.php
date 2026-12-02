<?php

declare(strict_types=1);

namespace Drupal\canvas_workflows\Form;

use Drupal\canvas_workflows\WorkspaceReview;
use Drupal\canvas_workflows\WorkspaceReviewAccessException;
use Drupal\Core\Cache\CacheableMetadata;
use Drupal\Core\Form\FormBase;
use Drupal\Core\Form\FormStateInterface;
use Drupal\Core\Form\WorkspaceSafeFormInterface;
use Drupal\Core\Security\TrustedCallbackInterface;
use Drupal\Core\Session\AccountInterface;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Drupal\workspaces\WorkspaceInterface;
use Symfony\Component\DependencyInjection\ContainerInterface;

/**
 * Shows a workspace's review state and the transitions the user may execute.
 *
 * Rendered on its own on the workspace page; ::attachTo() adds the same
 * elements to core's publish form.
 *
 * Workspace-safe: it only saves the workspace entity, which is not tracked.
 *
 * @see \Drupal\canvas_workflows\Hook\CanvasWorkflowsHooks::workspaceView()
 * @see \Drupal\canvas_workflows\Hook\CanvasWorkflowsHooks::workspacePublishFormAlter()
 * @see \Drupal\canvas_workflows\WorkspaceReview::transition()
 */
final class WorkspaceReviewTransitionForm extends FormBase implements WorkspaceSafeFormInterface, TrustedCallbackInterface {

  /**
   * The form key of the review elements.
   */
  public const string ELEMENTS_KEY = 'canvas_workflows_review';

  /**
   * The form value holding the review state the form was built in.
   */
  private const string BUILT_STATE_KEY = 'canvas_workflows_review_state';

  public function __construct(
    private WorkspaceReview $workspaceReview,
  ) {}

  /**
   * {@inheritdoc}
   */
  public static function create(ContainerInterface $container): static {
    return new static($container->get(WorkspaceReview::class));
  }

  /**
   * {@inheritdoc}
   */
  public function getFormId(): string {
    return 'canvas_workflows_workspace_review_transition_form';
  }

  /**
   * {@inheritdoc}
   */
  public function buildForm(array $form, FormStateInterface $form_state, ?WorkspaceInterface $workspace = NULL): array {
    \assert($workspace instanceof WorkspaceInterface);
    self::attachTo($form, $workspace, $this->workspaceReview, $this->currentUser());
    return $form;
  }

  /**
   * {@inheritdoc}
   */
  public function submitForm(array &$form, FormStateInterface $form_state): void {
    // Each button has its own submit handler.
    // @see ::submitTransition()
  }

  /**
   * Adds the review state and the transition buttons to a form.
   *
   * The form must have the workspace as its first build argument. Adds
   * nothing for a workspace without a review workflow.
   *
   * @param array<string, mixed> $form
   *   The form to add the elements to, under ::ELEMENTS_KEY.
   * @param \Drupal\workspaces\WorkspaceInterface $workspace
   *   The workspace under review.
   * @param \Drupal\canvas_workflows\WorkspaceReview $review
   *   The workspace review service.
   * @param \Drupal\Core\Session\AccountInterface $account
   *   The account whose permitted transitions become buttons.
   * @param bool $quiet_when_initial
   *   TRUE when a workspace is in its initial not-yet-used state.
   */
  public static function attachTo(array &$form, WorkspaceInterface $workspace, WorkspaceReview $review, AccountInterface $account, bool $quiet_when_initial = FALSE): void {
    if (!WorkspaceReview::requiresReview($workspace)) {
      return;
    }
    $has_changes = $review->hasChanges($workspace);
    if ($quiet_when_initial && !$has_changes && $review->isInitialState($workspace)) {
      return;
    }
    $cacheability = CacheableMetadata::createFromObject($workspace)
      ->addCacheContexts(['user.permissions']);
    $elements = [
      '#type' => 'container',
      '#weight' => -10,
    ];
    $transitions = self::offeredTransitions($workspace, $review, $account, $has_changes);
    // @see ::validateBuiltState()
    $elements[self::BUILT_STATE_KEY] = [
      '#type' => 'hidden',
      // Must be #value to ensure that, on a validation error, the form is
      // built with current values (current workflow state).
      '#value' => self::builtState($workspace, $review, $has_changes, $transitions),
    ];
    $form['#validate'][] = [self::class, 'validateBuiltState'];

    $workflow = $review->getWorkflow($workspace);
    if ($workflow === NULL) {
      $elements['missing'] = [
        '#type' => 'item',
        '#title' => new TranslatableMarkup('Review state'),
        '#markup' => WorkspaceReview::canSetWorkflow($workspace, $account)
          ? new TranslatableMarkup('The review workflow %workflow of this workspace no longer exists. <a href=":url">Choose another review workflow</a> for the workspace.', [
            '%workflow' => (string) WorkspaceReview::getWorkflowId($workspace),
            ':url' => $workspace->toUrl('edit-form')->toString(),
          ])
          : new TranslatableMarkup('The review workflow %workflow of this workspace no longer exists. The workspace needs another review workflow.', [
            '%workflow' => (string) WorkspaceReview::getWorkflowId($workspace),
          ]),
      ];
    }
    else {
      $cacheability->addCacheableDependency($workflow);
      $elements['review_state'] = [
        '#type' => 'item',
        '#title' => new TranslatableMarkup('Review state'),
        'label' => ['#plain_text' => (string) $review->getStatusLabel($workspace)],
      ];
      if (!$has_changes) {
        $elements['no_changes'] = [
          '#type' => 'html_tag',
          '#tag' => 'p',
          '#value' => new TranslatableMarkup('This workspace has no changes to review.'),
        ];
      }
      foreach ($transitions as $transition_id => $transition) {
        $elements['transitions'][$transition_id] = [
          '#type' => 'submit',
          '#value' => $transition->label(),
          '#name' => 'canvas_workflows_transition_' . $transition_id,
          '#submit' => [[self::class, 'submitTransition']],
          '#canvas_workflows_transition' => (string) $transition_id,
        ];
      }
    }
    $cacheability->applyTo($elements);
    $form[self::ELEMENTS_KEY] = $elements;
  }

  /**
   * The transitions that become buttons.
   *
   * @return \Drupal\workflows\TransitionInterface[]
   *   Transitions the account may execute, keyed by transition ID.
   */
  private static function offeredTransitions(WorkspaceInterface $workspace, WorkspaceReview $review, AccountInterface $account, bool $has_changes): array {
    // Nothing to review yet, as in the Canvas editor.
    if (!$has_changes && $review->isInitialState($workspace)) {
      return [];
    }
    // Past the initial state the transitions stay offered without changes,
    // so the workspace can be sent back to its initial state.
    return $review->getAvailableTransitions($workspace, $account);
  }

  /**
   * What decides which buttons a form has.
   *
   * Includes whether the workspace has changes: core's publish button
   * depends on it.
   *
   * @param \Drupal\workspaces\WorkspaceInterface $workspace
   *   The workspace under review.
   * @param \Drupal\canvas_workflows\WorkspaceReview $review
   *   The workspace review service.
   * @param bool $has_changes
   *   Whether the workspace has changes.
   * @param \Drupal\workflows\TransitionInterface[] $transitions
   *   The offered transitions, keyed by transition ID.
   */
  private static function builtState(WorkspaceInterface $workspace, WorkspaceReview $review, bool $has_changes, array $transitions): string {
    return \implode(':', [
      (string) WorkspaceReview::getWorkflowId($workspace),
      (string) $review->getStatus($workspace),
      (int) $has_changes,
      \implode(',', \array_keys($transitions)),
    ]);
  }

  /**
   * Form validation handler: refuses a form built in another state.
   *
   * When the clicked button no longer exists or is disabled, Form API falls
   * back to the form's first button.
   *
   * @param array<string, mixed> $form
   *   The form.
   * @param \Drupal\Core\Form\FormStateInterface $form_state
   *   The form state.
   *
   * @see ::builtState()
   */
  public static function validateBuiltState(array &$form, FormStateInterface $form_state): void {
    $workspace = self::workspaceOf($form_state);
    $current = '';
    if ($workspace !== NULL) {
      $review = \Drupal::service(WorkspaceReview::class);
      \assert($review instanceof WorkspaceReview);
      $has_changes = $review->hasChanges($workspace);
      $current = self::builtState($workspace, $review, $has_changes, self::offeredTransitions($workspace, $review, \Drupal::currentUser(), $has_changes));
    }
    // To ensure the current workflow status is present, this must be derived
    // from user input, not getValue().
    $submitted = (string) ($form_state->getUserInput()[self::BUILT_STATE_KEY] ?? '');
    if ($submitted !== $current) {
      $form_state->setErrorByName(self::BUILT_STATE_KEY, new TranslatableMarkup('The review state of this workspace changed after this page was loaded. Nothing was changed. Check the current review state and try again.'));
    }
  }

  /**
   * Form submission handler of a transition button.
   *
   * @param array<string, mixed> $form
   *   The form.
   * @param \Drupal\Core\Form\FormStateInterface $form_state
   *   The form state.
   */
  public static function submitTransition(array &$form, FormStateInterface $form_state): void {
    // Stay on the form: the links to the publish form carry a destination.
    $form_state->setIgnoreDestination();
    $workspace = self::workspaceOf($form_state);
    $transition_id = $form_state->getTriggeringElement()['#canvas_workflows_transition'] ?? NULL;
    if ($workspace === NULL || !\is_string($transition_id)) {
      return;
    }
    $review = \Drupal::service(WorkspaceReview::class);
    \assert($review instanceof WorkspaceReview);
    try {
      $review->transition($workspace, $transition_id, \Drupal::currentUser());
    }
    catch (\InvalidArgumentException | WorkspaceReviewAccessException $e) {
      \Drupal::messenger()->addError($e->getMessage());
      return;
    }
    \Drupal::messenger()->addStatus(new TranslatableMarkup('The review state of the %workspace workspace is now %state.', [
      '%workspace' => (string) $workspace->label(),
      '%state' => (string) $review->getStatusLabel($workspace),
    ]));
  }

  /**
   * Lazy builder: the render-cached workspace page defers this per-user form.
   *
   * @return array<string, mixed>
   *   The form, or an empty render array when the workspace is gone.
   */
  // @phpstan-ignore shipmonk.deadMethod (#lazy_builder in CanvasWorkflowsHooks::workspaceView())
  public static function lazyBuilder(string $workspace_id): array {
    $workspace = \Drupal::entityTypeManager()->getStorage('workspace')->load($workspace_id);
    if (!$workspace instanceof WorkspaceInterface) {
      return [];
    }
    return \Drupal::formBuilder()->getForm(self::class, $workspace);
  }

  /**
   * {@inheritdoc}
   */
  public static function trustedCallbacks(): array {
    return ['lazyBuilder'];
  }

  /**
   * The workspace a form was built for: its first build argument.
   */
  private static function workspaceOf(FormStateInterface $form_state): ?WorkspaceInterface {
    $workspace = $form_state->getBuildInfo()['args'][0] ?? NULL;
    return $workspace instanceof WorkspaceInterface ? $workspace : NULL;
  }

}
