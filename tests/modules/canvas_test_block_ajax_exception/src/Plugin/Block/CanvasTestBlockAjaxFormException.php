<?php

declare(strict_types=1);

namespace Drupal\canvas_test_block_ajax_exception\Plugin\Block;

use Drupal\Core\Block\Attribute\Block;
use Drupal\Core\Block\BlockBase;
use Drupal\Core\Form\EnforcedResponseException;
use Drupal\Core\Form\Exception\BrokenPostRequestException;
use Drupal\Core\Form\FormAjaxException;
use Drupal\Core\Form\FormState;
use Drupal\Core\Plugin\ContainerFactoryPluginInterface;
use Drupal\Core\Render\RendererInterface;
use Drupal\Core\Security\TrustedCallbackInterface;
use Drupal\Core\State\StateInterface;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Symfony\Component\DependencyInjection\ContainerInterface;
use Symfony\Component\HttpFoundation\Response;

/**
 * Simulates a form block (e.g. Webform) that throws during an Ajax submission.
 *
 * Mirrors how a form's lazy/pre_render callback throws a FormAjaxException (or
 * EnforcedResponseException) during rendering when an Ajax submission is in
 * progress. Because this happens while rendering the render array (and, when
 * placed in another component's slot, while rendering the parent component's
 * Twig template), Twig wraps the exception in a RuntimeError.
 *
 * The exception thrown is controlled by the
 * `canvas_test_block_ajax_form_exception` state value.
 *
 * @see \Drupal\Core\Form\FormBuilder::buildForm()
 * @see \Drupal\Tests\canvas\Kernel\AjaxFormInComponentSlotTest
 */
#[Block(
  id: self::PLUGIN_ID,
  admin_label: new TranslatableMarkup('Test Block that throws a FormAjaxException during rendering'),
)]
final class CanvasTestBlockAjaxFormException extends BlockBase implements ContainerFactoryPluginInterface, TrustedCallbackInterface {

  public const string PLUGIN_ID = 'canvas_test_block_ajax_form_exception';

  public function __construct(
    array $configuration,
    string $plugin_id,
    array $plugin_definition,
    protected StateInterface $state,
    protected RendererInterface $renderer,
  ) {
    parent::__construct($configuration, $plugin_id, $plugin_definition);
  }

  /**
   * {@inheritdoc}
   */
  public static function create(ContainerInterface $container, array $configuration, $plugin_id, $plugin_definition): static {
    return new static(
      $configuration,
      $plugin_id,
      $plugin_definition,
      $container->get(StateInterface::class),
      $container->get(RendererInterface::class),
    );
  }

  /**
   * {@inheritdoc}
   */
  public function build(): array {
    // The exception is thrown from a #pre_render callback (not from build())
    // so that it happens during rendering, exactly like a form built by a lazy
    // builder or a form element's #pre_render.
    $form = [
      '#pre_render' => [[static::class, 'throwAjaxException']],
    ];

    // In the `build` phase, the form is rendered through a Twig template while
    // the block is built, like a block that prints its form eagerly. Twig wraps
    // the exception before ComponentTreeItemList::renderify() catches it.
    if ($this->state->get(self::PLUGIN_ID . '.phase', 'render') === 'build') {
      $template = [
        '#type' => 'inline_template',
        '#template' => '{{ form }}',
        '#context' => ['form' => $form],
      ];
      return ['#markup' => $this->renderer->renderInIsolation($template)];
    }

    return ['form' => $form];
  }

  /**
   * Throws the control-flow exception core uses for an Ajax form submission.
   */
  public static function throwAjaxException(array $element): array {
    $type = \Drupal::state()->get(self::PLUGIN_ID, 'form_ajax');
    throw match ($type) {
      'enforced_response' => new EnforcedResponseException(new Response('Enforced.')),
      'broken_post_request' => new BrokenPostRequestException(1024),
      default => new FormAjaxException([], new FormState()),
    };
  }

  /**
   * {@inheritdoc}
   */
  public static function trustedCallbacks(): array {
    return ['throwAjaxException'];
  }

}
