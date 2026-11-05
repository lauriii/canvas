<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\Controller;

use Drupal\canvas\Controller\EntityFormController;
use Drupal\Core\DependencyInjection\ClassResolverInterface;
use Drupal\Core\Entity\Entity\EntityFormDisplay;
use Drupal\Core\Extension\ThemeInstallerInterface;
use Drupal\Core\Field\FieldStorageDefinitionInterface;
use Drupal\field\Entity\FieldConfig;
use Drupal\field\Entity\FieldStorageConfig;
use Drupal\node\Entity\Node;
use Drupal\node\Entity\NodeType;
use Drupal\node\NodeInterface;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\Tests\user\Traits\UserCreationTrait;
use Drupal\workspaces\Entity\Workspace;
use Drupal\workspaces\WorkspaceManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\RequestStack;

/**
 * Tests the entity form the Canvas editor shows next to the preview.
 */
#[RunTestsInSeparateProcesses]
#[Group('canvas')]
final class EntityFormControllerTest extends CanvasKernelTestBase {

  use UserCreationTrait;

  private const string FIELD_NAME = 'field_keywords';

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'field',
    'node',
  ];

  protected function setUp(): void {
    parent::setUp();
    $this->container->get(ThemeInstallerInterface::class)->install(['canvas_stark']);
    $this->installConfig(['node']);
    $this->installEntitySchema('path_alias');
    $this->installEntitySchema('node');
    NodeType::create(['type' => 'article', 'name' => 'Article'])->save();
    $field_storage = FieldStorageConfig::create([
      'type' => 'string',
      'entity_type' => 'node',
      'field_name' => self::FIELD_NAME,
      'cardinality' => FieldStorageDefinitionInterface::CARDINALITY_UNLIMITED,
    ]);
    $field_storage->save();
    FieldConfig::create(['field_storage' => $field_storage, 'bundle' => 'article'])->save();
    EntityFormDisplay::create([
      'targetEntityType' => 'node',
      'bundle' => 'article',
      'mode' => 'default',
      'status' => TRUE,
    ])->setComponent(self::FIELD_NAME, ['type' => 'string_textfield'])->save();
    $this->setUpCurrentUser(permissions: ['view any workspace']);
  }

  /**
   * Tests that an AJAX rebuild inside a workspace builds from Live.
   *
   * Multi-value widgets size their table from the entity's item count. The
   * upcast entity is the staged revision, which already holds the item the
   * client's form shows in its trailing empty row.
   */
  public function testAjaxRebuildInWorkspaceUsesLiveItemCount(): void {
    $node = Node::create([
      'type' => 'article',
      'title' => 'Article',
      self::FIELD_NAME => ['first'],
    ]);
    $node->save();
    $node_id = $node->id();
    \assert($node_id !== NULL);
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();

    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);
    \assert($workspace_manager instanceof WorkspaceManagerInterface);
    $max_delta = $workspace_manager->executeInWorkspace('campaign', function () use ($node_id): int {
      $staged = Node::load($node_id);
      \assert($staged instanceof NodeInterface);
      $staged->set(self::FIELD_NAME, ['first', 'second'])->save();
      // Route upcasting runs inside the workspace.
      $upcast = Node::load($node_id);
      \assert($upcast instanceof NodeInterface);
      self::assertCount(2, $upcast->get(self::FIELD_NAME), 'The upcast entity is the staged revision.');

      $request_stack = $this->container->get(RequestStack::class);
      $request = Request::create('/', 'POST');
      $request->setSession($request_stack->getSession());
      $request_stack->push($request);
      try {
        $controller = $this->container->get(ClassResolverInterface::class)->getInstanceFromDefinition(EntityFormController::class);
        \assert($controller instanceof EntityFormController);
        $form = $controller->form('node', $upcast, 'default');
      }
      finally {
        $request_stack->pop();
      }
      return $form[self::FIELD_NAME]['widget']['#max_delta'];
    });

    // Live holds one item, so the widget shows it plus one empty row.
    self::assertSame(1, $max_delta);
  }

}
