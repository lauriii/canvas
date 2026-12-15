<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Unit;

use cebe\openapi\Reader;
use Drupal\Component\Serialization\Json;
use Drupal\Tests\canvas\Traits\OpenApiSpecTrait;
use Drupal\Tests\UnitTestCase;
use League\OpenAPIValidation\Schema\SchemaValidator;
use PHPUnit\Framework\AssertionFailedError;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RequiresMethod;

/**
 * Validate the fixtures in the UI against the OpenAPI schema.
 */
#[RequiresMethod(Reader::class, 'readFromYaml')]
#[RequiresMethod(SchemaValidator::class, 'validate')]
#[Group('canvas')]
class UiFixturesValidationTest extends UnitTestCase {

  use OpenApiSpecTrait;

  /**
   * Gets the UI fixture data.
   *
   * @param string $filename
   *   Filename.
   *
   * @return array
   *   Fixture data.
   */
  protected static function getUiFixtureData(string $filename): array {
    $fixturesDirectory = dirname(__FILE__, 4) . '/ui/tests/fixtures';
    $json = file_get_contents(\sprintf('%s/%s', $fixturesDirectory, $filename));
    \assert(\is_string($json));
    return Json::decode($json);
  }

  /**
   * Tests the layout-default.json UI Fixture.
   */
  public function testUiLayoutDefaultFixture(): void {
    $uiFixture = $this->getUiFixtureData('layout-default.json');

    // Assert the main layout structure.
    $this->assertArrayHasKey('layout', $uiFixture);
    $this->assertDataCompliesWithApiSpecification($uiFixture['layout'][0], 'LayoutSlot');

    // Assert the layout components recursively.
    $this->assertLayoutComponents($uiFixture['layout'][0]['components']);

    // Assert the model structure.
    $this->assertArrayHasKey('model', $uiFixture);
    $this->assertDataCompliesWithApiSpecification($uiFixture['model'], 'Model');

    // The fixture holds the `layout`, `model` and `entity_form_fields` that
    // the editor posts to the layout API. The base query adds `autoSaves` and
    // `clientInstanceId` to every mutation.
    // @see ui/src/services/baseQuery.ts
    $layoutPreview = $uiFixture + [
      'autoSaves' => [
        'canvas_page:1:en' => ['autoSaveStartingPoint' => '1-1735689600', 'hash' => NULL],
      ],
      'clientInstanceId' => 'sample-client-instance-id',
    ];
    $this->assertDataCompliesWithApiSpecification($layoutPreview, 'LayoutPreview');

    // LayoutPreview validates the nodes nested inside each region too: an
    // unknown key on a slot of a component in the region is rejected.
    $layoutPreview['layout'][0]['components'][0]['slots'][0]['unknown_key'] = TRUE;
    $message = NULL;
    try {
      $this->assertDataCompliesWithApiSpecification($layoutPreview, 'LayoutPreview');
    }
    catch (AssertionFailedError $e) {
      $message = $e->getMessage();
    }
    $this->assertNotNull($message, 'LayoutPreview accepts an unknown key on a nested slot.');
    $this->assertStringContainsString('layout➡0➡components➡0➡slots➡0', $message);
    $this->assertStringContainsString('unknown_key', $message);
  }

  /**
   * Helper function to traverse the layout components and validate them.
   *
   * @param array $components
   *   Array of layout components.
   */
  protected function assertLayoutComponents(array $components): void {
    foreach ($components as $component) {
      $this->assertDataCompliesWithApiSpecification($component, 'LayoutComponent');
      if (!empty($component['slots'])) {
        $this->assertLayoutSlots($component['slots']);
      }
    }
  }

  /**
   * Helper function to traverse the layout slots and validate them.
   *
   * @param array $slots
   *   Array of layout slots.
   */
  protected function assertLayoutSlots(array $slots): void {
    foreach ($slots as $child) {
      $this->assertDataCompliesWithApiSpecification($child, 'LayoutSlot');
      if (!empty($child['slots'])) {
        $this->assertLayoutComponents($child['slots']);
      }
    }
  }

}
