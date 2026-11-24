<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\Config;

use Drupal\canvas\Entity\StagedConfigUpdate;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;

#[Group('canvas')]
#[Group('canvas_update_path')]
#[RunTestsInSeparateProcesses]
class StagedConfigUpdateValidationTest extends BetterConfigEntityValidationTestBase {

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'canvas',
    'file',
    // On Drupal <11.4, a workspace-aware entity query builds the field map of
    // every entity type, and canvas_page's base fields load media types.
    // @see \Drupal\workspaces\WorkspaceTracker::getIdField()
    // @see \Drupal\canvas\Entity\Page::baseFieldDefinitions()
    'image',
    'media',
    'user',
    'workspaces',
  ];

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();

    $this->entity = StagedConfigUpdate::createFromClientSide([
      'id' => 'test_staged_config_update',
      'label' => 'Test Update',
      'target' => 'system.site',
      'actions' => [
        [
          'name' => 'simpleConfigUpdate',
          'input' => ['key' => 'value'],
        ],
      ],
    ]);
    $this->entity->save();
  }

  /**
   * {@inheritdoc}
   */
  public function testEntityIsValid(): void {
    parent::testEntityIsValid();

    // Also validate config dependencies are computed correctly.
    $this->assertSame([], $this->entity->getDependencies());
  }

  #[DataProvider('validationsProvider')]
  public function testValidations(array $data, array $violations): void {
    $this->installConfig(['system']);

    $sut = StagedConfigUpdate::create($data);
    self::assertInstanceOf(StagedConfigUpdate::class, $sut);

    $actual_violations = $sut->getTypedData()->validate();
    self::assertCount(count($actual_violations), $violations, (string) $actual_violations);
    foreach ($actual_violations as $violation) {
      self::assertContains("{$violation->getPropertyPath()} {$violation->getMessage()}", $violations, (string) $actual_violations);
    }
  }

  public static function validationsProvider(): \Generator {
    yield 'invalid target' => [
      [
        'id' => 'test_staged_config_update',
        'label' => 'Test Update',
        'target' => 'foo.bar',
        'actions' => [
          [
            'name' => 'simpleConfigUpdate',
            'input' => ['key' => 'value'],
          ],
        ],
      ],
      ["target The 'foo.bar' config does not exist."],
    ];

    yield 'invalid action name' => [
      [
        'id' => 'test_staged_config_update',
        'label' => 'Test Update',
        'target' => 'system.site',
        'actions' => [
          [
            'name' => 'manipulateConfig',
            'input' => ['key' => 'value'],
          ],
        ],
      ],
      [
        "actions.0.name The 'manipulateConfig' plugin does not exist.",
      ],
    ];
  }

}
