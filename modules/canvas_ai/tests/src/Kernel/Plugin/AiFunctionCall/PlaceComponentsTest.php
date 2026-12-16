<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas_ai\Kernel\Plugin\AiFunctionCall;

use Drupal\ai\Service\FunctionCalling\ExecutableFunctionCallInterface;
use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\ComponentSource\ComponentSourceManager;
use Drupal\canvas\Entity\BrandKit;
use Drupal\canvas\Entity\Page;
use Drupal\canvas\Style\ComponentStyles;
use Drupal\canvas_ai\CanvasAiPermissions;
use Drupal\canvas_ai\CanvasAiTempStore;
use Drupal\canvas_ai\Plugin\AiFunctionCall\PlaceComponents;
use Drupal\Component\Uuid\Uuid;
use Drupal\Core\Config\ConfigFactoryInterface;
use Drupal\Core\Session\AccountInterface;
use Drupal\Core\Session\AccountProxyInterface;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\Tests\canvas\Traits\CreateTestJsComponentTrait;
use Drupal\Tests\canvas_ai\Traits\FunctionalCallTestTrait;
use Drupal\Tests\canvas_ai\Traits\ImageMediaPropTestTrait;
use Drupal\Tests\user\Traits\UserCreationTrait;
use Drupal\user\Entity\User;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use Symfony\Component\Yaml\Yaml;

/**
 * Tests for the PlaceComponents function call plugin.
 *
 * This test is adapted from
 * \Drupal\Tests\canvas_ai\Kernel\Plugin\AiFunctionCall\SetAIGeneratedComponentStructureTest
 * and will replace it once the set_component_structure tool is deleted.
 *
 * @see \Drupal\Tests\canvas_ai\Kernel\Plugin\AiFunctionCall\SetAIGeneratedComponentStructureTest
 */
#[Group('canvas_ai')]
#[RunTestsInSeparateProcesses]
final class PlaceComponentsTest extends CanvasKernelTestBase {

  use CreateTestJsComponentTrait;
  use FunctionalCallTestTrait;
  use ImageMediaPropTestTrait;
  use UserCreationTrait;

  /**
   * The function call plugin manager.
   *
   * @var \Drupal\Component\Plugin\PluginManagerInterface
   */
  protected $functionCallManager;

  /**
   * A test user with AI permissions.
   *
   * @var \Drupal\Core\Session\AccountInterface
   */
  protected AccountInterface $privilegedUser;

  /**
   * A test user without AI permissions.
   *
   * @var \Drupal\Core\Session\AccountInterface
   */
  protected AccountInterface $unprivilegedUser;

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    ...self::CANVAS_KERNEL_TEST_MINIMAL_MODULES,
    'field',
    'ai',
    'ai_agents',
    'canvas_ai',
  ];

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    $this->installEntitySchema('path_alias');
    $this->installEntitySchema('user');
    $this->installConfig(['canvas']);
    $this->installEntitySchema('file');
    $this->installEntitySchema('path_alias');
    $this->installEntitySchema(Page::ENTITY_TYPE_ID);
    $this->setUpImageMediaType();
    $this->container->get(ComponentSourceManager::class)->generateComponents();

    $this->functionCallManager = $this->container->get('plugin.manager.ai.function_calls');
    $privileged_user = $this->createUser([CanvasAiPermissions::USE_CANVAS_AI]);
    $unprivileged_user = $this->createUser();
    if (!$privileged_user instanceof User || !$unprivileged_user instanceof User) {
      throw new \Exception('Failed to create test users');
    }
    $this->privilegedUser = $privileged_user;
    $this->unprivilegedUser = $unprivileged_user;
    $this->container->get(ConfigFactoryInterface::class)
      ->getEditable('system.theme')
      ->set('default', 'stark')
      ->save();
  }

  /**
   * Tests placing components with proper permissions and valid data.
   */
  #[DataProvider('placementDataProvider')]
  public function testPlaceComponentsWithPermissionsAndValidData(string $layout_type, array $operations, array $expected_output): void {
    $this->container->get(AccountProxyInterface::class)->setAccount($this->privilegedUser);
    // Set the current layout to a valid layout.
    $this->container->get(CanvasAiTempStore::class)->setCurrentLayout($this->getCurrentLayout($layout_type));

    $tool = $this->functionCallManager->createInstance('canvas_ai:place_components');
    $this->assertInstanceOf(PlaceComponents::class, $tool);
    $tool->setContextValue('operations', $operations);
    $tool->execute();

    // Each placed component carries a backend-assigned UUID, so the frontend
    // can apply it and the model can chain reference_uuid across placements.
    // The UUIDs are non-deterministic: assert they are present, valid, and
    // unique, then compare the rest of the payload against the expected
    // nodePaths and field values.
    $structured_output = $tool->getStructuredOutput();
    $assigned_uuids = self::collectOperationUuids($structured_output);
    $this->assertNotEmpty($assigned_uuids);
    $this->assertSame($assigned_uuids, array_values(array_unique($assigned_uuids)));
    foreach ($assigned_uuids as $uuid) {
      $this->assertTrue(Uuid::isValid($uuid), \sprintf('"%s" is a valid UUID.', $uuid));
    }
    self::assertEquals($expected_output, self::stripOperationUuids($structured_output));

    // The readable output must tell the model those same UUIDs and the
    // predicted layout, so it can chain follow-up placements.
    $readable_output = $tool->getReadableOutput();
    self::assertStringStartsWith('Components placed successfully.', $readable_output);
    self::assertStringContainsString('This result is a continuation point, not a stopping point:', $readable_output);
    foreach ($assigned_uuids as $uuid) {
      self::assertStringContainsString($uuid, $readable_output);
    }
  }

  /**
   * Tests placing components without proper permissions.
   */
  public function testPlaceComponentsWithoutPermissions(): void {
    $this->container->get(AccountProxyInterface::class)->setAccount($this->unprivilegedUser);

    $tool = $this->functionCallManager->createInstance('canvas_ai:place_components');
    $this->assertInstanceOf(ExecutableFunctionCallInterface::class, $tool);

    // Expect an exception to be thrown.
    $this->expectException(\Exception::class);
    $this->expectExceptionMessage('The current user does not have the right permissions to run this tool.');

    $tool->setContextValue('operations', []);
    $tool->execute();
  }

  /**
   * Tests that the rendered schema exposes the operations contract.
   */
  public function testOperationsSchema(): void {
    $tool = $this->functionCallManager->createInstance('canvas_ai:place_components');
    $this->assertInstanceOf(PlaceComponents::class, $tool);

    $rendered = $tool->normalize()->renderFunctionArray();
    $this->assertSame(['operations'], $rendered['parameters']['required']);

    $operations_schema = $rendered['parameters']['properties']['operations'];
    $this->assertSame('array', $operations_schema['type']);
    $this->assertSame(1, $operations_schema['minItems']);

    $item_schema = $operations_schema['items'];
    $this->assertSame('object', $item_schema['type']);
    $this->assertSame(['target', 'placement', 'components'], $item_schema['required']);
    $this->assertSame(['above', 'below', 'inside'], $item_schema['properties']['placement']['enum']);
    $this->assertArrayHasKey('target', $item_schema['properties']);
    $this->assertArrayHasKey('reference_uuid', $item_schema['properties']);
    // The components are a JSON list of objects, not YAML text: their keys
    // vary per component, so the objects declare none.
    $components_schema = $item_schema['properties']['components'];
    $this->assertSame('array', $components_schema['type']);
    $this->assertSame(1, $components_schema['minItems']);
    $this->assertSame(['type' => 'object'], $components_schema['items']);
  }

  /**
   * Tests that an empty operations list is rejected by context validation.
   *
   * The empty/absent case is enforced by the context-definition schema
   * (validateContexts), not the tool, so that seam is asserted directly.
   */
  public function testEmptyOperationsListFailsContextValidation(): void {
    $tool = $this->functionCallManager->createInstance('canvas_ai:place_components');
    $this->assertInstanceOf(PlaceComponents::class, $tool);
    $tool->setContextValue('operations', []);
    $this->assertGreaterThan(0, $tool->validateContexts()->count());
  }

  /**
   * Tests that an invalid boolean or integer prop value is rejected.
   *
   * @see \Drupal\canvas_ai\AiResponseValidator::collectPrimitiveTypeViolations()
   */
  public function testInvalidPrimitiveTypeValueReportsError(): void {
    $this->container->get(AccountProxyInterface::class)->setAccount($this->privilegedUser);
    $this->container->get(CanvasAiTempStore::class)->setCurrentLayout($this->getCurrentLayout('multi_region_empty'));

    $result = $this->getComponentToolOutput([
      self::buildOperation(<<<YAML
        - sdc.canvas_test_sdc.shoe_badge:
            props:
              variant: "primary"
              pill: "maybe"
        - sdc.canvas_test_sdc.required-integer:
            props:
              count: "canvas"
        - sdc.canvas_test_sdc.shoe_badge:
            props:
              variant: "primary"
              pill: "false"
        YAML),
    ]);

    $normalized = self::normalizeErrorString($result);
    $this->assertStringStartsWith('Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - Component validation errors:', $normalized);
    // A boolean prop does not accept a string like `"maybe"`.
    $this->assertStringContainsString('components.0.[sdc.canvas_test_sdc.shoe_badge].props.pill: Component `sdc.canvas_test_sdc.shoe_badge`: the `pill` prop value "maybe" cannot be stored: expected a boolean (`true` or `false`).', $normalized);
    // An integer prop does not accept a string like `"canvas"`.
    $this->assertStringContainsString('components.1.[sdc.canvas_test_sdc.required-integer].props.count: Component `sdc.canvas_test_sdc.required-integer`: the `count` prop value "canvas" cannot be stored: expected an integer.', $normalized);
    // A boolean prop does not accept the string `"false"` either.
    $this->assertStringContainsString('components.2.[sdc.canvas_test_sdc.shoe_badge].props.pill: Component `sdc.canvas_test_sdc.shoe_badge`: the `pill` prop value "false" cannot be stored: expected a boolean (`true` or `false`).', $normalized);
  }

  /**
   * Tests placing components with invalid placement parameters.
   */
  #[DataProvider('invalidPlacementDataProvider')]
  public function testPlaceComponentsWithInvalidOperations(string $layout_type, array $operations, string $expected_error): void {
    $this->container->get(AccountProxyInterface::class)->setAccount($this->privilegedUser);
    // Set the current layout to a valid layout.
    $this->container->get(CanvasAiTempStore::class)->setCurrentLayout($this->getCurrentLayout($layout_type));

    $result = $this->getComponentToolOutput($operations);
    $this->assertSame($expected_error, self::normalizeErrorString($result));
  }

  /**
   * Tests the error string the tool reports for invalid placements.
   */
  #[DataProvider('placementValidationErrorProvider')]
  public function testPlacementValidationErrors(string $layout_type, array $operations, string $expected_error): void {
    $this->createTestCodeComponent();
    $this->container->get(AccountProxyInterface::class)->setAccount($this->privilegedUser);
    $this->container->get(CanvasAiTempStore::class)->setCurrentLayout($this->getCurrentLayout($layout_type));

    // A component list entry that is not a mapping of component ID to data
    // must fail instead of being silently skipped.
    $result = $this->getComponentToolOutput([
      self::buildOperation(<<<YAML
        - sdc.canvas_test_sdc.druplicon: {}
        - 'just_a_string'
        YAML),
    ]);
    $this->assertSame('Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - Entry 1 of the components list must be an object keyed by the component ID, with its props and slots under it.', self::normalizeErrorString($result));

    // The same entry three slot levels deep is reported at its full path.
    $result = $this->getComponentToolOutput([
      self::buildOperation(<<<YAML
        - sdc.canvas_test_sdc.two_column:
            props:
              width: 50
            slots:
              column_one:
                - sdc.canvas_test_sdc.two_column:
                    props:
                      width: 50
                    slots:
                      column_two:
                        - 'just_a_string'
        YAML),
    ]);
    $this->assertSame('Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - Component validation errors: components.0.[sdc.canvas_test_sdc.two_column].slots.column_one.0.[sdc.canvas_test_sdc.two_column].slots.column_two.0: Component entry "just_a_string" cannot be processed: it does not contain the component details in the expected format. (code garbage)', self::normalizeErrorString($result));

    // A slot value that is not a list of component groups must fail instead
    // of being silently skipped.
    $result = $this->getComponentToolOutput([
      self::buildOperation(<<<YAML
        - sdc.canvas_test_sdc.two_column:
            props:
              width: 50
            slots:
              column_one: 'not_a_list'
        YAML),
    ]);
    $this->assertSame('Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - Component validation errors: components.0.[sdc.canvas_test_sdc.two_column].slots.column_one: The `column_one` slot value "not_a_list" cannot be processed: a slot must hold a list of components. (code garbage)', self::normalizeErrorString($result));

    // A `slots` value that is not a mapping of slot names to component lists
    // must fail instead of being silently skipped.
    $result = $this->getComponentToolOutput([
      self::buildOperation(<<<YAML
        - sdc.canvas_test_sdc.two_column:
            props:
              width: 50
            slots: 'not_a_mapping'
        YAML),
    ]);
    $this->assertSame('Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - Component validation errors: components.0.[sdc.canvas_test_sdc.two_column].slots: The `slots` value "not_a_mapping" cannot be processed: each slot name must be a key holding its own list of components. (code garbage)', self::normalizeErrorString($result));

    // Code components (JS source) resolve props the same way as SDCs, so a
    // prop the component does not define must fail for them too.
    $this->container->get(AccountProxyInterface::class)->setAccount($this->privilegedUser);
    $this->container->get(CanvasAiTempStore::class)->setCurrentLayout($this->getCurrentLayout($layout_type));

    $tool = $this->functionCallManager->createInstance('canvas_ai:place_components');
    $this->assertInstanceOf(PlaceComponents::class, $tool);
    $tool->setContextValue('operations', $operations);
    $tool->execute();

    $this->assertSame($expected_error, self::normalizeErrorString($tool->getReadableOutput()));
    $this->assertSame([], $tool->getStructuredOutput());
  }

  /**
   * Tests the exact readable output text sent back to the agent.
   */
  public function testPredictedLayoutSentBackToAgent(): void {
    $this->container->get(AccountProxyInterface::class)->setAccount($this->privilegedUser);
    $this->container->get(CanvasAiTempStore::class)->setCurrentLayout($this->getCurrentLayout('multi_region_empty'));

    $tool = $this->functionCallManager->createInstance('canvas_ai:place_components');
    $this->assertInstanceOf(PlaceComponents::class, $tool);
    $tool->setContextValue('operations', [
      self::buildOperation(<<<YAML
        - sdc.canvas_test_sdc.heading:
            props:
              text: "Some text"
              element: "h1"
        YAML),
    ]);
    $tool->execute();

    $assigned_uuids = self::collectOperationUuids($tool->getStructuredOutput());
    $this->assertCount(1, $assigned_uuids);
    $uuid = $assigned_uuids[0];

    $expected = <<<TEXT
      Components placed successfully.
      The placed components with their assigned UUIDs:
      operations:
        -
          target: content
          placement: inside
          reference_uuid: ''
          components:
            -
              sdc.canvas_test_sdc.heading:
                props:
                  text: 'Some text'
                  element: h1
                uuid: $uuid

      The expected page layout after placement (UUID tree):
      header: {  }
      content:
        $uuid: {  }
      footer: {  }

      These UUIDs are valid immediately — use them as reference_uuid for the next section in this same turn. The page layout you were given at the start of this turn does not list them yet and will only do so from your next turn, so for anything placed during this turn this result is authoritative and that layout is not. This is expected, not a sign that the layout is missing or that you should wait.

      This result is a continuation point, not a stopping point: if any section from your approved plan is still unplaced, your next output MUST be the next place_components call — a turn with text and no tool call would freeze the build here. Only once every planned section is on the page do you stop and write the closing confirmation.
      TEXT;

    $this->assertSame($expected, $tool->getReadableOutput());
  }

  /**
   * Tests placement against a reference_uuid outside the target region.
   */
  public function testPlaceComponentsWithUnknownReferenceUuid(): void {
    $this->container->get(AccountProxyInterface::class)->setAccount($this->privilegedUser);
    $this->container->get(CanvasAiTempStore::class)->setCurrentLayout($this->getCurrentLayout('multi_region_non_empty'));

    $result = $this->getComponentToolOutput([
      self::buildOperation(<<<YAML
        - sdc.canvas_test_sdc.heading:
            props:
              text: "Some text"
              element: "h1"
        YAML, placement: 'below', reference_uuid: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'),
    ]);
    $this->assertSame('Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - Component with UUID "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" not found in layout', self::normalizeErrorString($result));

    // A region target must be the region that holds the reference component.
    $result = $this->getComponentToolOutput([
      self::buildOperation(<<<YAML
        - sdc.canvas_test_sdc.heading:
            props:
              text: "Some text"
              element: "h1"
        YAML, target: 'header', placement: 'below', reference_uuid: '72384115-a8ee-44bc-9a13-de1c7a4d9b96'),
    ]);
    $this->assertSame('Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - Component with UUID "72384115-a8ee-44bc-9a13-de1c7a4d9b96" is in the "content" region, not in "header". Set the target to "content" to place components next to it.', self::normalizeErrorString($result));
  }

  /**
   * Tests that reference errors are accumulated with later operation errors.
   */
  public function testPlaceComponentsAccumulatesUnknownReferenceErrors(): void {
    $this->container->get(AccountProxyInterface::class)->setAccount($this->privilegedUser);
    $this->container->get(CanvasAiTempStore::class)->setCurrentLayout($this->getCurrentLayout('multi_region_non_empty'));

    $tool = $this->functionCallManager->createInstance('canvas_ai:place_components');
    $this->assertInstanceOf(PlaceComponents::class, $tool);
    $tool->setContextValue('operations', [
      self::buildOperation('- sdc.canvas_test_sdc.heading: { props: { text: "First", element: "h1" } }', placement: 'below', reference_uuid: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'),
      self::buildOperation('- sdc.canvas_test_sdc.heading: { props: { text: "Second", element: "h1" } }', placement: 'below'),
    ]);
    $tool->execute();

    $this->assertSame('Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - Component with UUID "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" not found in layout ## Operation 1 - The reference_uuid must be provided for above/below placement.', self::normalizeErrorString($tool->getReadableOutput()));
    $this->assertSame([], $tool->getStructuredOutput());
  }

  /**
   * Tests that a subtree of the printed layout places once its UUIDs are gone.
   *
   * The printed layout has the shape place_components accepts, so string,
   * enum, link and media image props and an empty slot place as printed.
   *
   * @see \Drupal\canvas_ai\CanvasAiPageBuilderHelper::printLayoutForAgent()
   */
  public function testPrintedLayoutSubtreeRoundTrip(): void {
    $media = $this->createImageMedia();
    $this->container->get(AccountProxyInterface::class)->setAccount($this->privilegedUser);
    $this->container->get(CanvasAiTempStore::class)->setCurrentLayout($this->getCurrentLayout('multi_region_empty'));

    $printed = $this->container->get('canvas_ai.page_builder_helper')->printLayoutForAgent([
      'regions' => [
        'content' => [
          'nodePathPrefix' => [0],
          'components' => [
            [
              'name' => 'sdc.canvas_test_sdc.two_column',
              'uuid' => '2f957795-e30a-46a0-acfe-868adc0685bf',
              'props' => ['width' => 50],
              'slots' => [
                '2f957795-e30a-46a0-acfe-868adc0685bf/column_one' => ['components' => []],
                '2f957795-e30a-46a0-acfe-868adc0685bf/column_two' => [
                  'components' => [
                    [
                      'name' => 'sdc.canvas_test_sdc.heading',
                      'uuid' => '3b709ed2-99d3-4db2-869d-ca426f69fbb9',
                      'props' => ['text' => 'Hello: 2233-03-03', 'element' => 'h1'],
                    ],
                    [
                      'name' => 'sdc.canvas_test_sdc.my-cta',
                      'uuid' => 'eaa37ee1-7d50-4041-b04c-c80bdbac3412',
                      'props' => ['text' => 'Read more', 'href' => 'https://example.com/a?b=c'],
                    ],
                    [
                      'name' => 'sdc.canvas_test_sdc.image',
                      'uuid' => '6f3224e2-cb61-46e4-a9e4-35b4d18f0a82',
                      'props' => [
                        'image' => [
                          'src' => 'public://image-test.png',
                          'alt' => 'Resolved, not writable',
                          'width' => 40,
                          'height' => 20,
                        ],
                      ],
                      'media_ids' => ['image' => (int) $media->id()],
                    ],
                  ],
                ],
              ],
            ],
          ],
        ],
      ],
    ]);
    // Copy the content region's list as printed, as the agent would, and send
    // it decoded, as the agent's JSON arguments arrive.
    [, $content] = explode("\ncontent:\n", $printed, 2);
    $components_yaml = (string) preg_replace('/^  /m', '', $content);
    $this->assertStringContainsString("image: {$media->id()}\n", $components_yaml);
    $this->assertStringContainsString("column_one: []\n", $components_yaml);

    // Copied as printed, the UUIDs are refused, at every depth.
    $this->assertSame('Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - Component validation errors: components.0.[sdc.canvas_test_sdc.two_column].uuid: Component `sdc.canvas_test_sdc.two_column`: `uuid` is read-only in the layout; omit it — placed components get new UUIDs. (code garbage) components.0.[sdc.canvas_test_sdc.two_column].slots.column_two.0.[sdc.canvas_test_sdc.heading].uuid: Component `sdc.canvas_test_sdc.heading`: `uuid` is read-only in the layout; omit it — placed components get new UUIDs. (code garbage) components.0.[sdc.canvas_test_sdc.two_column].slots.column_two.1.[sdc.canvas_test_sdc.my-cta].uuid: Component `sdc.canvas_test_sdc.my-cta`: `uuid` is read-only in the layout; omit it — placed components get new UUIDs. (code garbage) components.0.[sdc.canvas_test_sdc.two_column].slots.column_two.2.[sdc.canvas_test_sdc.image].uuid: Component `sdc.canvas_test_sdc.image`: `uuid` is read-only in the layout; omit it — placed components get new UUIDs. (code garbage)', self::normalizeErrorString($this->getComponentToolOutput([self::buildOperation($components_yaml)])));

    // With the `uuid` lines dropped, the same text places.
    $components_yaml = (string) preg_replace('/^ *uuid: .*\n/m', '', $components_yaml);
    $this->assertStringNotContainsString('uuid', $components_yaml);
    $result = $this->getComponentToolOutput([self::buildOperation($components_yaml)]);
    $this->assertStringStartsWith('Components placed successfully.', $result);
  }

  /**
   * Tests that placed components carry the styles the save and render keep.
   *
   * @see \Drupal\canvas_ai\AiResponseValidator::collectStyleViolations()
   */
  public function testPlaceComponentsWithStyles(): void {
    $this->enableModules(['canvas_test_styles', 'canvas_style_polyfill']);
    $this->container->get(ComponentSourceManager::class)->generateComponents();
    $this->config('canvas.settings')->set('experimental.styles', TRUE)->save();
    $brand_kit = BrandKit::load(BrandKit::GLOBAL_ID);
    $this->assertInstanceOf(BrandKit::class, $brand_kit);
    $brand_kit->set('styles', [
      'spacing' => ['options' => ['small', 'medium'], 'fallbacks' => ['large' => 'medium']],
    ])->save();
    $this->container->get(CanvasAiTempStore::class)->setCurrentLayout($this->getCurrentLayout('multi_region_empty'));
    $place_as = function (array $permissions, string $styles_yaml): string {
      $user = $this->createUser([CanvasAiPermissions::USE_CANVAS_AI, ...$permissions]);
      $this->assertInstanceOf(User::class, $user);
      $this->container->get(AccountProxyInterface::class)->setAccount($user);
      $result = $this->getComponentToolOutput([
        self::buildOperation(<<<YAML
          - sdc.canvas_test_styles.teaser:
              props:
                heading: 'A teaser'
              styles:
          $styles_yaml
          YAML),
      ]);
      return self::normalizeErrorString($result);
    };
    $all_permissions = [ComponentStyles::USE_PERMISSION, ComponentStyles::CUSTOM_PERMISSION];
    $error = static fn (string $key, string $message): string => \sprintf('Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - Component validation errors: components.0.[sdc.canvas_test_styles.teaser].styles%s: Component `sdc.canvas_test_styles.teaser`: %s (code garbage)', $key === '' ? '' : ".$key", $message);
    $offered = '`small`, `medium`, a custom value (px from 0 to 64 in steps of 4)';

    // Each reason ComponentStyles::degraded() gives is refused, with the
    // options the component offers.
    $cases = [
      'fallback' => ['      spacing: large', $error('spacing', "\"large\" for style `spacing` is not offered on this site; offered: $offered.")],
      'not_accepted' => ['      size: md', $error('size', 'this component does not take style `size`; use only the styles get_component_details lists for it.')],
      'not_allowed_here' => ["      title.spacing: '=8px'", $error('title.spacing', 'this component limits style `title.spacing` to `small`, `medium`; "=8px" is not one of them.')],
      'invalid' => ["      spacing: '=100px'", $error('spacing', 'the custom value "=100px" for style `spacing` is outside what it takes: px from 0 to 64 in steps of 4. Write a custom value as `=` followed by a number and its unit, such as `=16px`.')],
      'breakpoint' => ["      spacing:\n        base: small\n        md: medium", $error('spacing', 'style `spacing` cannot vary by breakpoint here; give it a single option ID instead of {"base":"small","md":"medium"}.')],
      'unavailable option' => ['      spacing: huge', $error('spacing', "style `spacing` has no option \"huge\"; offered: $offered.")],
      'unavailable style' => ['      sparkle: lots', $error('sparkle', 'there is no style `sparkle` on this site; use only the styles get_component_details lists for this component.')],
      'shape' => ['      spacing: [small]', $error('spacing', 'The value of "spacing" must be an option ID, or a map of breakpoint (base, md, xl) to option ID.')],
    ];
    foreach ($cases as $case => [$styles_yaml, $expected]) {
      $this->assertSame($expected, $place_as($all_permissions, $styles_yaml), $case);
    }

    // The published brand kit does not offer `large`, the draft does: the
    // draft brand kit applies, as in the Style tab.
    $draft = clone $brand_kit;
    $draft->set('styles', ['spacing' => ['options' => ['small', 'medium', 'large']]]);
    $this->container->get(AutoSaveManager::class)->saveEntity($draft);
    $this->assertStringStartsWith('Components placed successfully.', $place_as($all_permissions, '      spacing: large'));
    // Styles and options the brand kit hides from the AI assistant are
    // refused, though they are valid for editors.
    $draft->set('styles', ['spacing' => ['ai_hidden' => ['medium']], 'background_color' => ['ai' => FALSE]]);
    $this->container->get(AutoSaveManager::class)->saveEntity($draft);
    $this->assertSame($error('spacing', '"medium" for style `spacing` is not available to the AI assistant on this site; offered: `small`, `large`, a custom value (px from 0 to 64 in steps of 4).'), $place_as($all_permissions, '      spacing: medium'));
    $this->assertSame($error('title.background_color', 'style `title.background_color` is not available to the AI assistant on this site; omit it.'), $place_as($all_permissions, '      title.background_color: primary'));
    $this->assertStringStartsWith('Components placed successfully.', $place_as($all_permissions, "      spacing: '=8px'"));
    // A style hidden from it is refused as a whole, custom values included.
    $draft->set('styles', ['spacing' => ['ai' => FALSE]]);
    $this->container->get(AutoSaveManager::class)->saveEntity($draft);
    $this->assertSame($error('spacing', 'style `spacing` is not available to the AI assistant on this site; omit it.'), $place_as([ComponentStyles::USE_PERMISSION], "      spacing: '=8px'"));
    $this->container->get(AutoSaveManager::class)->delete($draft);

    // Custom values need their own permission, and styles need theirs.
    $this->assertSame($error('spacing', 'you may not set custom values; "=8px" for style `spacing` is a custom value. Pick one of: `small`, `medium`.'), $place_as([ComponentStyles::USE_PERMISSION], "      spacing: '=8px'"));
    $this->assertSame($error('', 'you may not set styles; omit `styles`.'), $place_as([ComponentStyles::CUSTOM_PERMISSION], '      spacing: small'));

    // All translations share one look.
    $this->container->get(CanvasAiTempStore::class)->setEditsTranslation(TRUE);
    $this->assertSame($error('', 'styles cannot be changed on a translation, because all translations share them; omit `styles`.'), $place_as($all_permissions, '      spacing: small'));
    $this->container->get(CanvasAiTempStore::class)->setEditsTranslation(FALSE);

    // Valid styles reach the placed component; a NULL value sets nothing.
    $tool = $this->functionCallManager->createInstance('canvas_ai:place_components');
    $this->assertInstanceOf(PlaceComponents::class, $tool);
    $tool->setContextValue('operations', [
      self::buildOperation(<<<YAML
        - sdc.canvas_test_styles.teaser:
            props:
              heading: 'A teaser'
            styles:
              spacing: '=8px'
              title.spacing: small
              title.background_color: null
        YAML),
    ]);
    $tool->execute();
    $components = $tool->getStructuredOutput()['operations'][0]['components'] ?? [];
    $this->assertCount(1, $components, $tool->getReadableOutput());
    $this->assertSame(['spacing' => '=8px', 'title.spacing' => 'small'], $components[0]['styles']);
  }

  /**
   * Tests placing a media item the current user is not allowed to view.
   *
   * An image prop is populated by a reference to a media item, and Canvas
   * resolves that reference with the current user's access rights: an agent
   * must not be able to put media on the page for a user who may not see it.
   */
  public function testPlaceComponentsWithInaccessibleMedia(): void {
    $media = $this->createImageMedia();
    $components_yaml = <<<YAML
      - sdc.canvas_test_sdc.image:
          props:
            image: {$media->id()}
      YAML;

    // The first account ::setUp() creates is user 1, which bypasses access
    // checks: the very same media item raises no validation error for it.
    $this->assertSame(1, (int) $this->privilegedUser->id());
    $this->container->get(AccountProxyInterface::class)->setAccount($this->privilegedUser);
    $this->container->get(CanvasAiTempStore::class)->setCurrentLayout($this->getCurrentLayout('multi_region_empty'));
    $result = $this->getComponentToolOutput([self::buildOperation($components_yaml)]);
    $this->assertStringStartsWith('Components placed successfully.', $result);

    // User A may use Canvas AI, but may not view the media item.
    $user_a = $this->createUserWithoutMediaAccess();
    $this->assertFalse($media->access('view', $user_a));
    $this->container->get(AccountProxyInterface::class)->setAccount($user_a);
    $this->container->get(CanvasAiTempStore::class)->setCurrentLayout($this->getCurrentLayout('multi_region_empty'));
    $result = $this->getComponentToolOutput([self::buildOperation($components_yaml)]);
    $this->assertSame(\sprintf('Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - %s', self::MEDIA_ACCESS_DENIED_MESSAGE), self::normalizeErrorString($result));
  }

  /**
   * Runs the place_components tool and returns its readable output.
   *
   * @param array $operations
   *   The operations to pass as the tool's 'operations' context value.
   *
   * @return string
   *   The tool's readable output.
   */
  private function getComponentToolOutput(array $operations): string {
    return $this->getToolOutput('canvas_ai:place_components', ['operations' => $operations]);
  }

  /**
   * Builds a single placement operation record.
   *
   * The components are written as YAML for readability, and passed decoded,
   * as the model's JSON arguments arrive.
   *
   * @param string $components_yaml
   *   The YAML list of components to place.
   * @param string $target
   *   The target region or 'parent-uuid/slot_name'.
   * @param string $placement
   *   The placement: 'inside', 'above', or 'below'.
   * @param string $reference_uuid
   *   The reference UUID for 'above'/'below' placement.
   *
   * @return array
   *   A single operation record, matching the place_components schema.
   */
  private static function buildOperation(string $components_yaml, string $target = 'content', string $placement = 'inside', string $reference_uuid = ''): array {
    return [
      'target' => $target,
      'placement' => $placement,
      'reference_uuid' => $reference_uuid,
      'components' => Yaml::parse($components_yaml),
    ];
  }

  /**
   * Collects the assigned UUID of every component in a structured output.
   *
   * @param array $structured_output
   *   The tool's structured output.
   *
   * @return string[]
   *   The assigned UUIDs, in document order.
   */
  private static function collectOperationUuids(array $structured_output): array {
    $uuids = [];
    foreach ($structured_output['operations'] ?? [] as $operation) {
      foreach ($operation['components'] ?? [] as $component) {
        if (isset($component['uuid'])) {
          $uuids[] = $component['uuid'];
        }
      }
    }
    return $uuids;
  }

  /**
   * Removes the assigned UUID from every component in a structured output.
   *
   * @param array $structured_output
   *   The tool's structured output.
   *
   * @return array
   *   The structured output with each component's 'uuid' removed.
   */
  private static function stripOperationUuids(array $structured_output): array {
    foreach ($structured_output['operations'] as &$operation) {
      foreach ($operation['components'] as &$component) {
        unset($component['uuid']);
      }
      unset($component);
    }
    unset($operation);
    return $structured_output;
  }

  /**
   * Data provider for invalid placement test cases.
   *
   * @return array
   *   An array of test cases.
   */
  public static function placementValidationErrorProvider(): array {
    return [
      'nested_component_missing_required_prop' => [
        'layout_type' => 'multi_region_empty',
        'operations' => [
          self::buildOperation(<<<YAML
            - sdc.canvas_test_sdc.two_column:
                props:
                  width: 50
                slots:
                  column_one:
                    - sdc.canvas_test_sdc.my-hero:
                        props:
                          heading: 'My Hero'
                          subheading: 'SubSnub'
                          cta1: 'View it!'
                          cta2: 'Click it!'
            YAML),
        ],
        'expected_error' => 'Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - Component validation errors: components.0.[sdc.canvas_test_sdc.two_column].slots.column_one.0.[sdc.canvas_test_sdc.my-hero].props.cta1href: The property cta1href is required.',
      ],
      'errors_on_two_of_three_top_level_components' => [
        'layout_type' => 'multi_region_empty',
        'operations' => [
          self::buildOperation(<<<YAML
            - sdc.canvas_test_sdc.two_column:
                props:
                  width: 50
                slots:
                  column_one:
                    - sdc.canvas_test_sdc.two_column:
                        props:
                          width: 33
                        slots:
                          column_one:
                            - sdc.canvas_test_sdc.heading:
                                props:
                                  text: 'A heading'
                                  element: 'h2'
                                  nonexistent_prop: 'Bogus'
            - sdc.canvas_test_sdc.props-no-slots:
                props:
                  heading: 'A valid heading'
            - sdc.canvas_test_sdc.heading:
                props:
                  text: 'Section title'
                  element: 'not-a-real-element'
            YAML),
        ],
        'expected_error' => 'Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - Component validation errors: components.2.[sdc.canvas_test_sdc.heading].props.element: Does not have a value in the enumeration ["div","h1","h2","h3","h4","h5","h6"]. The provided value is: "not-a-real-element". components.0.[sdc.canvas_test_sdc.two_column].slots.column_one.0.[sdc.canvas_test_sdc.two_column].slots.column_one.0.[sdc.canvas_test_sdc.heading].props.nonexistent_prop: Component `sdc.canvas_test_sdc.heading`: the `nonexistent_prop` prop is not defined. (code garbage)',
      ],
      'errors_in_the_second_and_third_operations' => [
        'layout_type' => 'multi_region_empty',
        'operations' => [
          self::buildOperation(<<<YAML
            - sdc.canvas_test_sdc.heading:
                props:
                  text: 'A valid heading'
                  element: 'h1'
            YAML),
          self::buildOperation(<<<YAML
            - sdc.canvas_test_sdc.my-hero:
                props:
                  subheading: 'SubSnub'
                  cta1: 'View it!'
                  cta1href: 'https://example.com'
            - sdc.canvas_test_sdc.heading:
                props:
                  text: 'Section title'
                  element: 'not-a-real-element'
            YAML, target: 'header'),
          self::buildOperation(<<<YAML
            - js.test-code-component:
                props:
                  heading: 'A valid heading'
                  nonexistent_prop: 'This prop does not exist'
            YAML, target: 'footer'),
        ],
        'expected_error' => 'Nothing was applied. Fix every error listed below and call the tool again. ## Operation 1 - Component validation errors: components.0.[sdc.canvas_test_sdc.my-hero].props.heading: The property heading is required. components.1.[sdc.canvas_test_sdc.heading].props.element: Does not have a value in the enumeration ["div","h1","h2","h3","h4","h5","h6"]. The provided value is: "not-a-real-element". ## Operation 2 - Component validation errors: components.0.[js.test-code-component].props.nonexistent_prop: Component `js.test-code-component`: the `nonexistent_prop` prop is not defined. (code garbage)',
      ],
      // The model sent the list as YAML text instead of as a JSON list.
      'components_text_and_invalid_placement_in_one_operation' => [
        'layout_type' => 'multi_region_empty',
        'operations' => [
          [
            'target' => 'content',
            'placement' => 'sideways',
            'components' => "- sdc.canvas_test_sdc.heading:\n    props:\n      text: '2233-33-33'",
          ],
        ],
        'expected_error' => 'Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - The placement key is missing or invalid in the operation. - The components value must be a list of components, each an object keyed by its component ID.',
      ],
      'a_different_error_kind_in_each_operation' => [
        'layout_type' => 'multi_region_empty',
        'operations' => [
          [
            'target' => 'content',
            'placement' => 'inside',
            'components' => "- sdc.canvas_test_sdc.heading:\n    props:\n      text: '2233-33-33'",
          ],
          self::buildOperation(<<<YAML
            - sdc.canvas_test_sdc.my-hero:
                props:
                  heading: 'My Hero'
            YAML, target: 'header'),
          self::buildOperation(<<<YAML
            - sdc.canvas_test_sdc.heading:
                props:
                  text: 'Some text'
                  element: 'h2'
            YAML, target: 'footer', placement: 'below'),
        ],
        'expected_error' => 'Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - The components value must be a list of components, each an object keyed by its component ID. ## Operation 1 - Component validation errors: components.0.[sdc.canvas_test_sdc.my-hero].props.cta1href: The property cta1href is required. ## Operation 2 - The reference_uuid must be provided for above/below placement.',
      ],
      'nonexistent_component_ids' => [
        'layout_type' => 'multi_region_empty',
        'operations' => [
          self::buildOperation(<<<YAML
            - invalid.component.id:
                props:
                  title: 'Invalid Component'
            - sdc.canvas_test_sdc.two_column:
                props:
                  width: 50
                slots:
                  column_one:
                    - sdc.canvas_test_sdc.invalid_component:
                        props:
                          heading: 'My Hero'
            YAML),
        ],
        'expected_error' => 'Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - Component validation errors: components.0.[invalid.component.id]: The \'canvas.component.invalid.component.id\' config does not exist. components.1.[sdc.canvas_test_sdc.two_column].slots.column_one.0.[sdc.canvas_test_sdc.invalid_component]: The \'canvas.component.sdc.canvas_test_sdc.invalid_component\' config does not exist.',
      ],
      'component_without_a_props_key' => [
        'layout_type' => 'multi_region_empty',
        'operations' => [
          self::buildOperation('- sdc.canvas_test_sdc.my-hero: {}'),
        ],
        'expected_error' => 'Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - Component validation errors: components.0.[sdc.canvas_test_sdc.my-hero].props.heading: The property heading is required. components.0.[sdc.canvas_test_sdc.my-hero].props.cta1href: The property cta1href is required.',
      ],
      'invalid_slot_name' => [
        'layout_type' => 'multi_region_empty',
        'operations' => [
          self::buildOperation(<<<YAML
            - sdc.canvas_test_sdc.two_column:
                props:
                  width: 50
                slots:
                  not_real_slot:
                    - sdc.canvas_test_sdc.heading:
                        props:
                          text: 'Some text'
                          element: 'h2'
            YAML),
        ],
        'expected_error' => 'Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - Component validation errors: components.0.[sdc.canvas_test_sdc.two_column]: Invalid component subtree. This component subtree contains an invalid slot name for component <em class="placeholder">sdc.canvas_test_sdc.two_column</em>: <em class="placeholder">not_real_slot</em>. Valid slot names are: <em class="placeholder">column_one, column_two</em>.',
      ],
      'props_a_component_does_not_define' => [
        'layout_type' => 'multi_region_empty',
        'operations' => [
          self::buildOperation(<<<YAML
            - sdc.canvas_test_sdc.druplicon:
                props:
                  heading: 'Druplicon defines no props'
            - sdc.canvas_test_sdc.druplicon:
                props: 'heading: Not a mapping'
            - sdc.canvas_test_sdc.props-no-slots:
                props:
                  nonexistent_prop: 'This prop does not exist'
            YAML),
        ],
        'expected_error' => 'Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - Component validation errors: components.2.[sdc.canvas_test_sdc.props-no-slots].props.heading: The property heading is required. components.0.[sdc.canvas_test_sdc.druplicon].props.heading: Component `sdc.canvas_test_sdc.druplicon`: the `heading` prop is not defined. (code garbage) components.1.[sdc.canvas_test_sdc.druplicon].props: Component `sdc.canvas_test_sdc.druplicon`: the props must be a mapping of prop names to values. (code garbage) components.2.[sdc.canvas_test_sdc.props-no-slots].props.nonexistent_prop: Component `sdc.canvas_test_sdc.props-no-slots`: the `nonexistent_prop` prop is not defined. (code garbage)',
      ],
      'props_written_directly_under_the_component_id' => [
        'layout_type' => 'multi_region_empty',
        'operations' => [
          self::buildOperation(<<<YAML
            - sdc.canvas_test_sdc.heading:
                text: 'A heading'
                props:
                  element: 'h2'
            YAML),
        ],
        'expected_error' => 'Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - Component validation errors: components.0.[sdc.canvas_test_sdc.heading].props.text: The property text is required. components.0.[sdc.canvas_test_sdc.heading].text: Component `sdc.canvas_test_sdc.heading`: `text` is not a key a component takes; a component takes only `props:`, `slots:` and `styles:` — put prop values under `props:`. (code garbage)',
      ],
      'linked_copied_from_the_layout' => [
        'layout_type' => 'multi_region_empty',
        'operations' => [
          self::buildOperation(<<<YAML
            - sdc.canvas_test_sdc.heading:
                props:
                  element: 'h2'
                linked:
                  - text
            YAML),
        ],
        'expected_error' => 'Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - Component validation errors: components.0.[sdc.canvas_test_sdc.heading].props.text: The property text is required. components.0.[sdc.canvas_test_sdc.heading].linked: Component `sdc.canvas_test_sdc.heading`: `linked` is read-only in the layout; omit it — placed components do not copy prop links. (code garbage)',
      ],
      'styles_while_styles_are_inactive' => [
        'layout_type' => 'multi_region_empty',
        'operations' => [
          self::buildOperation(<<<YAML
            - sdc.canvas_test_sdc.heading:
                props:
                  text: 'A heading'
                  element: 'h2'
                styles:
                  spacing: small
            YAML),
        ],
        'expected_error' => 'Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - Component validation errors: components.0.[sdc.canvas_test_sdc.heading].styles: Component `sdc.canvas_test_sdc.heading`: styles are not available on this site; omit `styles`. (code garbage)',
      ],
      'html_attributes_as_props' => [
        'layout_type' => 'multi_region_empty',
        'operations' => [
          self::buildOperation(<<<YAML
            - sdc.canvas_test_sdc.heading:
                props:
                  text: 'A heading'
                  element: 'h2'
                  class: 'big'
                  data-variant: 'loud'
                  aria-label: 'Section heading'
                  nonexistent_prop: 'Bogus'
            YAML),
        ],
        'expected_error' => 'Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - Component validation errors: components.0.[sdc.canvas_test_sdc.heading].props.class: Component `sdc.canvas_test_sdc.heading`: the `class` prop is not defined. HTML attributes are not props; use only the props get_component_details lists. (code garbage) components.0.[sdc.canvas_test_sdc.heading].props.data-variant: Component `sdc.canvas_test_sdc.heading`: the `data-variant` prop is not defined. HTML attributes are not props; use only the props get_component_details lists. (code garbage) components.0.[sdc.canvas_test_sdc.heading].props.aria-label: Component `sdc.canvas_test_sdc.heading`: the `aria-label` prop is not defined. HTML attributes are not props; use only the props get_component_details lists. (code garbage) components.0.[sdc.canvas_test_sdc.heading].props.nonexistent_prop: Component `sdc.canvas_test_sdc.heading`: the `nonexistent_prop` prop is not defined. (code garbage)',
      ],
      'slot_written_as_a_mapping' => [
        'layout_type' => 'multi_region_empty',
        'operations' => [
          self::buildOperation(<<<YAML
            - sdc.canvas_test_sdc.two_column:
                props:
                  width: 50
                slots:
                  column_one:
                    sdc.canvas_test_sdc.heading:
                      props:
                        text: 'A heading'
                        element: 'h2'
            YAML),
        ],
        'expected_error' => 'Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - Component validation errors: components.0.[sdc.canvas_test_sdc.two_column].slots.column_one: The `column_one` slot value {"sdc.canvas_test_sdc.heading":{"props":{"text":"A heading","element":"h2"}}} cannot be processed: a slot must hold a list of components. (code garbage)',
      ],
    ];
  }

  /**
   * Data provider for placement test cases.
   *
   * @return array
   *   An array of test cases.
   */
  public static function placementDataProvider(): array {
    return [
      'test_placement_inside_single' => [
        'layout_type' => 'multi_region_empty',
        'operations' => [
          self::buildOperation(<<<YAML
            - sdc.canvas_test_sdc.heading:
                props:
                  text: "Some text"
                  element: "h1"
            YAML),
        ],
        'expected_output' => [
          'operations' => [
            [
              'operation' => 'ADD',
              'components' => [
                [
                  'id' => 'sdc.canvas_test_sdc.heading',
                  'nodePath' => [1, 0],
                  'fieldValues' => [
                    'text' => 'Some text',
                    'element' => 'h1',
                  ],
                ],
              ],
            ],
          ],
        ],
      ],
      'test_placement_inside_multiple' => [
        'layout_type' => 'multi_region_empty',
        'operations' => [
          self::buildOperation(<<<YAML
            - sdc.canvas_test_sdc.heading:
                props:
                  text: "Some text"
                  element: "h1"
            YAML),
          self::buildOperation(<<<YAML
            - sdc.canvas_test_sdc.two_column:
                props:
                  width: 50
                slots:
                  column_one:
                    - sdc.canvas_test_sdc.my-hero:
                        props:
                          heading: 'My Hero'
                          subheading: 'SubSnub'
                          cta1: 'View it!'
                          cta1href: 'https://example.com'
                          cta2: 'Click it!'
            YAML, target: 'footer'),
        ],
        'expected_output' => [
          'operations' => [
            [
              'operation' => 'ADD',
              'components' => [
                [
                  'id' => 'sdc.canvas_test_sdc.heading',
                  'nodePath' => [1, 0],
                  'fieldValues' => [
                    'text' => 'Some text',
                    'element' => 'h1',
                  ],
                ],
                [
                  'id' => 'sdc.canvas_test_sdc.two_column',
                  'nodePath' => [2, 0],
                  'fieldValues' => [
                    'width' => 50,
                  ],
                ],
                [
                  'id' => 'sdc.canvas_test_sdc.my-hero',
                  'nodePath' => [2, 0, 0, 0],
                  'fieldValues' => [
                    'heading' => 'My Hero',
                    'subheading' => 'SubSnub',
                    'cta1' => 'View it!',
                    'cta1href' => 'https://example.com',
                    'cta2' => 'Click it!',
                  ],
                ],
              ],
            ],
          ],
        ],
      ],
      'test_placement_below' => [
        'layout_type' => 'multi_region_non_empty',
        'operations' => [
          self::buildOperation(<<<YAML
            - sdc.canvas_test_sdc.heading:
                props:
                  text: "After existing component"
                  element: "h2"
            YAML, placement: 'below', reference_uuid: '72384115-a8ee-44bc-9a13-de1c7a4d9b96'),
        ],
        'expected_output' => [
          'operations' => [
            [
              'operation' => 'ADD',
              'components' => [
                [
                  'id' => 'sdc.canvas_test_sdc.heading',
                  'nodePath' => [1, 1],
                  'fieldValues' => [
                    'text' => 'After existing component',
                    'element' => 'h2',
                  ],
                ],
              ],
            ],
          ],
        ],
      ],
      'test_placement_complex' => [
        'layout_type' => 'multi_region_non_empty',
        'operations' => [
          self::buildOperation(<<<YAML
            - sdc.canvas_test_sdc.heading:
                props:
                  text: "Above existing component"
                  element: "h2"
            - sdc.canvas_test_sdc.two_column:
                props:
                  width: 25
                slots:
                  column_two:
                    - sdc.canvas_test_sdc.druplicon: {}
                    - sdc.canvas_test_sdc.druplicon: {}
                    - sdc.canvas_test_sdc.druplicon: {}
            YAML, placement: 'above', reference_uuid: '72384115-a8ee-44bc-9a13-de1c7a4d9b96'),
          self::buildOperation(<<<YAML
            - sdc.canvas_test_sdc.heading:
                props:
                  text: "Below existing component"
                  element: "h2"
            YAML, placement: 'below', reference_uuid: '72384115-a8ee-44bc-9a13-de1c7a4d9b96'),
          self::buildOperation(<<<YAML
            - sdc.canvas_test_sdc.heading:
                props:
                  text: "Some text"
                  element: "h1"
            YAML, target: 'header'),
        ],
        'expected_output' => [
          'operations' => [
            [
              'operation' => 'ADD',
              'components' => [
                [
                  'id' => 'sdc.canvas_test_sdc.heading',
                  'nodePath' => [0, 0],
                  'fieldValues' => [
                    'text' => 'Some text',
                    'element' => 'h1',
                  ],
                ],
                [
                  'id' => 'sdc.canvas_test_sdc.heading',
                  'nodePath' => [1, 0],
                  'fieldValues' => [
                    'text' => 'Above existing component',
                    'element' => 'h2',
                  ],
                ],
                [
                  'id' => 'sdc.canvas_test_sdc.two_column',
                  'nodePath' => [1, 1],
                  'fieldValues' => [
                    'width' => 25,
                  ],
                ],
                [
                  'id' => 'sdc.canvas_test_sdc.druplicon',
                  'nodePath' => [1, 1, 1, 0],
                  'fieldValues' => [],
                ],
                [
                  'id' => 'sdc.canvas_test_sdc.druplicon',
                  'nodePath' => [1, 1, 1, 1],
                  'fieldValues' => [],
                ],
                [
                  'id' => 'sdc.canvas_test_sdc.druplicon',
                  'nodePath' => [1, 1, 1, 2],
                  'fieldValues' => [],
                ],
                [
                  'id' => 'sdc.canvas_test_sdc.heading',
                  'nodePath' => [1, 3],
                  'fieldValues' => [
                    'text' => 'Below existing component',
                    'element' => 'h2',
                  ],
                ],
              ],
            ],
          ],
        ],
      ],
      'test_placement_inside_empty_slot' => [
        'layout_type' => 'multi_region_with_slots',
        'operations' => [
          self::buildOperation(<<<YAML
            - sdc.canvas_test_sdc.heading:
                props:
                  text: "In the empty column"
                  element: "h2"
            YAML, target: '2f957795-e30a-46a0-acfe-868adc0685bf/column_one'),
        ],
        'expected_output' => [
          'operations' => [
            [
              'operation' => 'ADD',
              'components' => [
                [
                  'id' => 'sdc.canvas_test_sdc.heading',
                  'nodePath' => [1, 0, 0, 0],
                  'fieldValues' => [
                    'text' => 'In the empty column',
                    'element' => 'h2',
                  ],
                ],
              ],
            ],
          ],
        ],
      ],
    ];
  }

  /**
   * Provides different invalid placement test cases.
   *
   * @return array
   *   An array of test cases.
   */
  public static function invalidPlacementDataProvider(): array {
    return [
      'test_invalid_below_placement' => [
        'layout_type' => 'multi_region_empty',
        'operations' => [
          self::buildOperation(<<<YAML
            - sdc.canvas_test_sdc.heading:
                props:
                  text: "Some text"
                  element: "h1"
            YAML, placement: 'below'),
        ],
        'expected_error' => 'Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - The reference_uuid must be provided for above/below placement.',
      ],
      'test_invalid_inside_placement' => [
        'layout_type' => 'multi_region_non_empty',
        'operations' => [
          self::buildOperation(<<<YAML
            - sdc.canvas_test_sdc.heading:
                props:
                  text: "Some text"
                  element: "h1"
            YAML),
        ],
        'expected_error' => 'Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - The target content has "inside" placement specified, but it contains child components. Select any child component in the target and use "above" or "below" placement instead.',
      ],
      'test_missing_target' => [
        'layout_type' => 'multi_region_empty',
        'operations' => [
          [
            'placement' => 'inside',
            'components' => Yaml::parse(<<<YAML
              - sdc.canvas_test_sdc.heading:
                  props:
                    text: "Some text"
                    element: "h1"
              YAML),
          ],
        ],
        'expected_error' => 'Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - The target key is missing in the operation.',
      ],
      'test_invalid_placement_value' => [
        'layout_type' => 'multi_region_empty',
        'operations' => [
          self::buildOperation(<<<YAML
            - sdc.canvas_test_sdc.heading:
                props:
                  text: "Some text"
                  element: "h1"
            YAML, placement: 'invalid_placement'),
        ],
        'expected_error' => 'Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - The placement key is missing or invalid in the operation.',
      ],
      'test_inside_placement_with_reference_uuid' => [
        'layout_type' => 'multi_region_empty',
        'operations' => [
          self::buildOperation(<<<YAML
            - sdc.canvas_test_sdc.heading:
                props:
                  text: "Some text"
                  element: "h1"
            YAML, reference_uuid: 'some-uuid-123'),
        ],
        'expected_error' => 'Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - The reference_uuid is not required for inside placement.',
      ],
      'test_empty_components' => [
        'layout_type' => 'multi_region_empty',
        'operations' => [
          self::buildOperation('[]'),
        ],
        'expected_error' => 'Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - The operation must contain components.',
      ],
      'test_components_not_a_list' => [
        'layout_type' => 'multi_region_empty',
        'operations' => [
          self::buildOperation('this is not a list'),
        ],
        'expected_error' => 'Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - The components value must be a list of components, each an object keyed by its component ID.',
      ],
      // The model sent one object keyed by component ID instead of a list.
      'test_components_an_object' => [
        'layout_type' => 'multi_region_empty',
        'operations' => [
          [
            'target' => 'content',
            'placement' => 'inside',
            'components' => [
              'sdc.canvas_test_sdc.heading' => ['props' => ['text' => 'Some text', 'element' => 'h1']],
            ],
          ],
        ],
        'expected_error' => 'Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - The components value must be a list of components, each an object keyed by its component ID.',
      ],
      // Bare component IDs are strings, not objects.
      'test_component_list_items_not_mappings' => [
        'layout_type' => 'multi_region_empty',
        'operations' => [
          self::buildOperation("- sdc.canvas_test_sdc.heading\n- sdc.canvas_test_sdc.druplicon: {}\n- sdc.canvas_test_sdc.druplicon"),
        ],
        'expected_error' => 'Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - Entry 0 of the components list must be an object keyed by the component ID, with its props and slots under it. - Entry 2 of the components list must be an object keyed by the component ID, with its props and slots under it.',
      ],
      'test_unknown_target_region' => [
        'layout_type' => 'multi_region_empty',
        'operations' => [
          self::buildOperation(<<<YAML
            - sdc.canvas_test_sdc.heading:
                props:
                  text: "Some text"
                  element: "h1"
            YAML, target: 'sidebar'),
        ],
        'expected_error' => 'Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - Region "sidebar" does not exist. Available regions are: header, content, footer.',
      ],
      'test_unknown_slot_parent' => [
        'layout_type' => 'multi_region_with_slots',
        'operations' => [
          self::buildOperation(<<<YAML
            - sdc.canvas_test_sdc.heading:
                props:
                  text: "Some text"
                  element: "h1"
            YAML, target: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee/column_one'),
        ],
        'expected_error' => 'Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - Invalid slot "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee/column_one". Component with UUID "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" not found in layout',
      ],
      'test_unknown_slot_name' => [
        'layout_type' => 'multi_region_with_slots',
        'operations' => [
          self::buildOperation(<<<YAML
            - sdc.canvas_test_sdc.heading:
                props:
                  text: "Some text"
                  element: "h1"
            YAML, target: '2f957795-e30a-46a0-acfe-868adc0685bf/column_three'),
        ],
        'expected_error' => 'Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - Slot "column_three" does not exist on component "2f957795-e30a-46a0-acfe-868adc0685bf".',
      ],
      // The druplicon is a child of column_two and has no slots of its own.
      'test_child_component_as_slot_parent' => [
        'layout_type' => 'multi_region_with_slots',
        'operations' => [
          self::buildOperation(<<<YAML
            - sdc.canvas_test_sdc.heading:
                props:
                  text: "Some text"
                  element: "h1"
            YAML, target: '4e45ef4c-501c-4612-b02b-1911e88a4592/column_one'),
        ],
        'expected_error' => 'Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - Slot "column_one" does not exist on component "4e45ef4c-501c-4612-b02b-1911e88a4592".',
      ],
      'test_inside_slot_with_children' => [
        'layout_type' => 'multi_region_with_slots',
        'operations' => [
          self::buildOperation(<<<YAML
            - sdc.canvas_test_sdc.heading:
                props:
                  text: "Some text"
                  element: "h1"
            YAML, target: '2f957795-e30a-46a0-acfe-868adc0685bf/column_two'),
        ],
        'expected_error' => 'Nothing was applied. Fix every error listed below and call the tool again. ## Operation 0 - The target 2f957795-e30a-46a0-acfe-868adc0685bf/column_two has "inside" placement specified, but it contains child components. Select any child component in the target and use "above" or "below" placement instead.',
      ],
    ];
  }

  /**
   * Returns a predefined layout based on the type.
   *
   * @param string $type
   *   The type of layout to return.
   *
   * @return string
   *   The JSON-encoded layout.
   */
  private function getCurrentLayout(string $type): string {
    $layouts = [
      'multi_region_empty' => json_encode([
        'regions' => [
          'header' => [
            'nodePathPrefix' => [0],
            'components' => [],
          ],
          'content' => [
            'nodePathPrefix' => [1],
            'components' => [],
          ],
          'footer' => [
            'nodePathPrefix' => [2],
            'components' => [],
          ],
        ],
      ], JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR),
      'multi_region_non_empty' => json_encode([
        'regions' => [
          'header' => [
            'nodePathPrefix' => [0],
            'components' => [],
          ],
          'content' => [
            'nodePathPrefix' => [1],
            'components' => [
              [
                'name' => 'sdc.canvas_test_sdc.heading',
                'uuid' => '72384115-a8ee-44bc-9a13-de1c7a4d9b96',
                'nodePath' => [1, 0],
              ],
            ],
          ],
          'footer' => [
            'nodePathPrefix' => [2],
            'components' => [],
          ],
        ],
      ], JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR),
      // A two_column component whose column_one slot is empty and whose
      // column_two slot holds a druplicon.
      'multi_region_with_slots' => json_encode([
        'regions' => [
          'header' => [
            'nodePathPrefix' => [0],
            'components' => [],
          ],
          'content' => [
            'nodePathPrefix' => [1],
            'components' => [
              [
                'name' => 'sdc.canvas_test_sdc.two_column',
                'uuid' => '2f957795-e30a-46a0-acfe-868adc0685bf',
                'slots' => [
                  '2f957795-e30a-46a0-acfe-868adc0685bf/column_one' => [
                    'components' => [],
                  ],
                  '2f957795-e30a-46a0-acfe-868adc0685bf/column_two' => [
                    'components' => [
                      [
                        'name' => 'sdc.canvas_test_sdc.druplicon',
                        'uuid' => '4e45ef4c-501c-4612-b02b-1911e88a4592',
                      ],
                    ],
                  ],
                ],
              ],
            ],
          ],
          'footer' => [
            'nodePathPrefix' => [2],
            'components' => [],
          ],
        ],
      ], JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR),
    ];
    return $layouts[$type];
  }

}
