<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\ComponentSource;

use Drupal\canvas\AutoSave\Workspace\AutoSaveWorkspace;
use Drupal\canvas\ComponentSource\ComponentSourceManager;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Plugin\Canvas\ComponentSource\BlockComponent;
use Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent;
use Drupal\canvas\Plugin\Canvas\ComponentSource\SingleDirectoryComponent;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\workspaces\Event\WorkspaceSwitchEvent;
use Drupal\workspaces\WorkspaceManagerInterface;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\EventDispatcher\EventDispatcherInterface;

/**
 * Component generation runs outside the active workspace, and never re-enters.
 *
 * Core dispatches a WorkspaceSwitchEvent on every switch, so the switches seen
 * while generateComponents() runs tell which workspace it generated in.
 *
 * @see \Drupal\canvas\ComponentSource\ComponentSourceManager::generateComponents()
 */
#[CoversClass(ComponentSourceManager::class)]
#[Group('canvas')]
#[Group('canvas_component_sources')]
final class ComponentSourceManagerWorkspaceTest extends CanvasKernelTestBase {

  private function manager(): ComponentSourceManager {
    $manager = $this->container->get(ComponentSourceManager::class);
    \assert($manager instanceof ComponentSourceManager);
    return $manager;
  }

  private function workspaceManager(): WorkspaceManagerInterface {
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);
    \assert($workspace_manager instanceof WorkspaceManagerInterface);
    return $workspace_manager;
  }

  private function dispatcher(): EventDispatcherInterface {
    $dispatcher = $this->container->get(EventDispatcherInterface::class);
    \assert($dispatcher instanceof EventDispatcherInterface);
    return $dispatcher;
  }

  /**
   * Runs $callable and returns the workspace IDs switched to meanwhile.
   *
   * @return list<string|null>
   *   One entry per switch; NULL is a switch to Live.
   */
  private function switchesDuring(callable $callable): array {
    $switches = [];
    $listener = static function (WorkspaceSwitchEvent $event) use (&$switches): void {
      $workspace = $event->getWorkspace();
      $switches[] = $workspace === NULL ? NULL : (string) $workspace->id();
    };
    $this->dispatcher()->addListener(WorkspaceSwitchEvent::class, $listener);
    try {
      $callable();
    }
    finally {
      $this->dispatcher()->removeListener(WorkspaceSwitchEvent::class, $listener);
    }
    return $switches;
  }

  public function testCodeMirroringSourcesGenerateAgainstLive(): void {
    $manager = $this->manager();

    // Nothing to switch away from.
    self::assertSame([], $this->switchesDuring(static fn () => $manager->generateComponents(BlockComponent::SOURCE_PLUGIN_ID)));

    $this->workspaceManager()->executeInWorkspace(AutoSaveWorkspace::ID, function () use ($manager): void {
      // Block components mirror code: generated against Live, then back.
      self::assertSame([NULL, AutoSaveWorkspace::ID], $this->switchesDuring(static fn () => $manager->generateComponents(BlockComponent::SOURCE_PLUGIN_ID)));
      // Code components are staged config: generated in the active workspace.
      self::assertSame([], $this->switchesDuring(static fn () => $manager->generateComponents(JsComponent::SOURCE_PLUGIN_ID)));
      // A mixed pass makes one round trip for every code-mirroring source.
      self::assertSame([NULL, AutoSaveWorkspace::ID], $this->switchesDuring(static fn () => $manager->generateComponents()));
    });
    self::assertNotNull(Component::load('block.system_branding_block'));
  }

  public function testGenerationDoesNotReenterItself(): void {
    $manager = $this->manager();
    self::assertNull(Component::load('sdc.canvas_test_sdc.props-no-slots'));

    // Mimics the cascade: the switch to Live invalidates cached definitions and
    // BlockManagerDecorator calls back into generation. The counter keeps a
    // broken guard from recursing forever.
    $nested = 0;
    $this->dispatcher()->addListener(WorkspaceSwitchEvent::class, static function (WorkspaceSwitchEvent $event) use ($manager, &$nested): void {
      if ($event->getWorkspace() === NULL && $nested === 0) {
        $nested++;
        $manager->generateComponents(SingleDirectoryComponent::SOURCE_PLUGIN_ID);
      }
    });
    $this->workspaceManager()->executeInWorkspace(AutoSaveWorkspace::ID, static function () use ($manager): void {
      $manager->generateComponents(BlockComponent::SOURCE_PLUGIN_ID);
    });
    self::assertSame(1, $nested);
    // The nested call returned before generating anything.
    self::assertNull(Component::load('sdc.canvas_test_sdc.props-no-slots'));

    // The same call generates once nothing is on the stack.
    $manager->generateComponents(SingleDirectoryComponent::SOURCE_PLUGIN_ID);
    self::assertNotNull(Component::load('sdc.canvas_test_sdc.props-no-slots'));
  }

  public function testGenerationIsNotBlockedAfterAFailedPass(): void {
    $manager = $this->manager();
    self::assertNull(Component::load('sdc.canvas_test_sdc.props-no-slots'));

    // Fails the pass while generation is on the stack.
    $listener = static function (WorkspaceSwitchEvent $event): void {
      if ($event->getWorkspace() === NULL) {
        throw new \RuntimeException('Generation failed.');
      }
    };
    $this->dispatcher()->addListener(WorkspaceSwitchEvent::class, $listener);
    try {
      $this->workspaceManager()->executeInWorkspace(AutoSaveWorkspace::ID, static function () use ($manager): void {
        $manager->generateComponents(BlockComponent::SOURCE_PLUGIN_ID);
      });
      self::fail('The failed pass must throw.');
    }
    catch (\RuntimeException $e) {
      self::assertSame('Generation failed.', $e->getMessage());
    }
    finally {
      $this->dispatcher()->removeListener(WorkspaceSwitchEvent::class, $listener);
    }

    // The failed pass did not leave the reentrancy flag set.
    $manager->generateComponents(SingleDirectoryComponent::SOURCE_PLUGIN_ID);
    self::assertNotNull(Component::load('sdc.canvas_test_sdc.props-no-slots'));
  }

}
