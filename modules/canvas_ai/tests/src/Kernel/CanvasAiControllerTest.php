<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas_ai\Kernel;

use Drupal\ai\OperationType\Chat\ChatInput;
use Drupal\ai\OperationType\Chat\ChatMessage;
use Drupal\ai\OperationType\Chat\Tools\ToolsFunctionOutput;
use Drupal\ai\Plugin\AiShortTermMemory\AiShortTermMemoryInterface;
use Drupal\ai\Service\FunctionCalling\ExecutableFunctionCallInterface;
use Drupal\ai\Utility\TokenizerInterface;
use Drupal\ai_agents\Entity\AiAgent;
use Drupal\ai_agents\PluginBase\AiAgentEntityWrapper;
use Drupal\ai_agents\PluginInterfaces\AiAgentInterface;
use Drupal\ai_agents\PluginManager\AiAgentManager;
use Drupal\ai_agents\Service\AgentStatus\AiAgentStatusUpdate;
use Drupal\ai_agents\Service\AgentStatus\Interfaces\AiAgentStatusPollerServiceInterface;
use Drupal\ai_agents\Service\AgentStatus\UpdateItems\TextGenerated;
use Drupal\ai_agents\Service\AgentStatus\UpdateItems\ToolSelected;
use Drupal\canvas_ai\CanvasAiPermissions;
use Drupal\canvas_ai\CanvasAiTempStore;
use Drupal\canvas_ai\Controller\CanvasBuilder;
use Drupal\Component\Plugin\PluginManagerInterface;
use Drupal\Component\Serialization\Json;
use Drupal\Core\Asset\AttachedAssets;
use Drupal\Core\DependencyInjection\ContainerBuilder;
use Drupal\Core\Extension\ModuleHandlerInterface;
use Drupal\Core\Extension\ModuleInstallerInterface;
use Drupal\entity_test\Entity\EntityTestMul;
use Drupal\language\Entity\ConfigurableLanguage;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\Tests\canvas\Kernel\Traits\RequestTrait;
use Drupal\Tests\canvas\Traits\GenerateComponentConfigTrait;
use Drupal\Tests\canvas_ai\Kernel\Traits\CanvasAiHopTrait;
use Drupal\Tests\user\Traits\UserCreationTrait;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;
use Symfony\Component\Yaml\Yaml;

/**
 * Tests the canvas_ai AI controller's access, settings and error paths.
 *
 * @see \Drupal\Tests\canvas_ai\Kernel\Agents\CanvasComponentAgentEndToEndTest
 */
#[Group('canvas_ai')]
#[CoversClass(CanvasBuilder::class)]
#[RunTestsInSeparateProcesses]
final class CanvasAiControllerTest extends CanvasKernelTestBase {

  use CanvasAiHopTrait;
  use GenerateComponentConfigTrait;
  use RequestTrait;
  use UserCreationTrait;

  /**
   * The UUIDs of the components on the page the fallback progress test edits.
   */
  private const HERO_UUID = '00000000-0000-4000-8000-000000000001';

  private const CARD_UUID = '00000000-0000-4000-8000-000000000003';

  private const UNKNOWN_COMPONENT_UUID = '00000000-0000-4000-8000-000000000005';

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'canvas_ai',
    'ai',
    'ai_agents',
    'ai_test',
    'key',
  ];

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    $this->installConfig(['canvas_ai', 'ai', 'ai_agents', 'ai_test']);
    $this->container->get(ModuleHandlerInterface::class)->loadInclude('canvas_ai', 'install');
    canvas_ai_install(FALSE);
    $this->installEntitySchema('user');
    // Uninstalling any module fires user_module_uninstall(), which deletes from
    // the users_data table. Kernel tests do not create it unless asked.
    $this->installSchema('user', ['users_data']);
    $this->installEntitySchema('path_alias');
    $this->setUpCurrentUser(permissions: [CanvasAiPermissions::USE_CANVAS_AI]);
    // The echoai provider reads the ai_mock_provider_result table before the
    // file fixtures.
    $this->installEntitySchema('ai_mock_provider_result');
    // The controller instantiates the default chat provider before running the
    // agent, so every hop needs one even when the agent is mocked.
    $this->config('ai.settings')
      ->set('default_providers.chat', ['provider_id' => 'echoai', 'model_id' => 'gpt-test'])
      ->save();
  }

  /**
   * Tests that the `aiLegacyMode` and `aiDevMode` flags follow install state.
   */
  public function testAiModeFlagsFollowInstallState(): void {
    $settings = $this->alterJsSettings()['canvas'];
    $this->assertArrayNotHasKey('aiLegacyMode', $settings);
    $this->assertArrayNotHasKey('aiDevMode', $settings);

    $this->container->get(ModuleInstallerInterface::class)->install(['canvas_ai_legacy']);
    $this->refreshContainer();
    $settings = $this->alterJsSettings()['canvas'];
    $this->assertTrue($settings['aiLegacyMode']);
    $this->assertArrayNotHasKey('aiDevMode', $settings);

    $this->container->get(ModuleInstallerInterface::class)->install(['canvas_dev_ai']);
    $this->refreshContainer();
    $settings = $this->alterJsSettings()['canvas'];
    $this->assertTrue($settings['aiLegacyMode']);
    $this->assertTrue($settings['aiDevMode']);

    $this->container->get(ModuleInstallerInterface::class)->uninstall(['canvas_dev_ai', 'canvas_ai_legacy']);
    $this->refreshContainer();
    $settings = $this->alterJsSettings()['canvas'];
    $this->assertArrayNotHasKey('aiLegacyMode', $settings);
    $this->assertArrayNotHasKey('aiDevMode', $settings);
  }

  /**
   * Tests that the controller rejects a request with an invalid CSRF token.
   */
  public function testControllerRejectsInvalidCsrfToken(): void {
    $request = Request::create('/admin/api/canvas/ai', 'POST');
    $request->headers->set('X-CSRF-Token', 'invalid-token');

    $this->expectException(AccessDeniedHttpException::class);
    $this->expectExceptionMessage('Invalid CSRF token');
    $this->request($request);
  }

  /**
   * A malformed conversation_id is refused before any agent runs.
   *
   * The ID forms a private tempstore key and a provider tag, so it is limited
   * to 64 letters, digits, underscores and hyphens.
   *
   * @see \Drupal\canvas_ai\Controller\CanvasBuilder::assertRequiredPromptKeys()
   */
  #[DataProvider('providerMalformedConversationId')]
  public function testMalformedConversationIdIsRefused(mixed $conversation_id): void {
    $this->setUpAiHops();
    $agent_manager = $this->createMock(AiAgentManager::class);
    $agent_manager->expects(self::never())->method('createInstance');
    $this->container->set('plugin.manager.ai_agents', $agent_manager);

    $response = $this->request($this->hopRequest([
      'messages' => [['role' => 'user', 'text' => 'Add a hero']],
      'conversation_id' => $conversation_id,
    ]));

    self::assertSame(400, $response->getStatusCode());
    $content = $response->getContent();
    self::assertIsString($content);
    self::assertSame([
      'status' => FALSE,
      'message' => 'The "conversation_id" value must be 1 to 64 letters, digits, underscores or hyphens.',
      'should_continue' => FALSE,
      'progress' => '',
    ], Json::decode($content));
  }

  /**
   * Data provider for testMalformedConversationIdIsRefused().
   */
  public static function providerMalformedConversationId(): array {
    return [
      'a character outside the allowed set' => ['conv/1'],
      '65 characters' => [str_repeat('a', 65)],
      'a trailing newline' => ["conv_1\n"],
      'not a string' => [5],
    ];
  }

  /**
   * A determineSolvability() failure clears the stored agent state.
   *
   * Both the turn's state and the conversation's checkpoints go: the next turn
   * seeds the agent from the client transcript rather than from a history
   * that stops before the failed turn.
   *
   * @see \Drupal\canvas_ai\Controller\CanvasBuilder::render()
   */
  public function testDetermineSolvabilityFailureClearsStoredAgentState(): void {
    $this->setUpAiHops();

    // Seed the state a previous hop would have parked, so deletion is
    // observable. The controller resumes it through the agent's fromArray().
    // It is parked under the main agent, which the tool-less hop below
    // resolves; any other agent would be rejected before the agent runs.
    $temp_store = $this->container->get(CanvasAiTempStore::class);
    $temp_store->setStoredAgentState('test-request', 'canvas_agent', ['looped' => FALSE]);
    self::assertNotNull($temp_store->getStoredAgentState('test-request'));
    $temp_store->setStoredConversationState('test-conversation', 'turn-1', 'canvas_agent', ['looped' => 1], 1);

    $agent = $this->createMock(AiAgentEntityWrapper::class);
    $agent->method('determineSolvability')
      ->willThrowException(new \Exception('The provider exploded.'));
    // The turn selects no Tool, so the shipped main agent is the one invoked.
    $agent_manager = $this->createMock(AiAgentManager::class);
    $agent_manager->method('hasDefinition')
      ->with('canvas_agent')
      ->willReturn(TRUE);
    $agent_manager->method('createInstance')
      ->with('canvas_agent')
      ->willReturn($agent);
    $this->container->set('plugin.manager.ai_agents', $agent_manager);

    $response = $this->hop([
      'messages' => [['role' => 'user', 'text' => 'Make a red button']],
    ]);

    // The turn failed, the frontend must not send another hop, and the
    // half-serialized state is gone so the next turn starts clean.
    self::assertSame([
      'status' => FALSE,
      'message' => 'The provider exploded.',
      'should_continue' => FALSE,
      'progress' => '',
    ], $response);
    self::assertNull($temp_store->getStoredAgentState('test-request'));
    self::assertNull($temp_store->getStoredConversationState('test-conversation', 'turn-1'));
  }

  /**
   * A not-solvable response gives the expected error and forgets the turn.
   *
   * Outside max-loop exhaustion, the error is the one the provider reported,
   * or a generic message when there is none. The conversation's checkpoints
   * go with the turn: what the agent did before giving up is not a history
   * the next turn should resume from.
   *
   * @see \Drupal\canvas_ai\Controller\CanvasBuilder::getNotSolvableMessage()
   * @see \Drupal\Tests\canvas_ai\Kernel\Agents\DrupalCanvasPageAgentEndToEndTest::testMaxLoopsOutcomeIsReported()
   * @see \Drupal\Tests\canvas_ai\Kernel\Agents\CanvasComponentAgentEndToEndTest::testMaxLoopsWithoutAConfiguredMessageUsesTheDefault()
   */
  #[DataProvider('providerNotSolvableResponse')]
  public function testNotSolvableResponseGivesExpectedError(?string $last_error, string $expected_message): void {
    $this->setUpAiHops();

    $temp_store = $this->container->get(CanvasAiTempStore::class);
    $temp_store->setStoredConversationState('test-conversation', 'turn-1', 'canvas_agent', ['looped' => 1], 1);

    // The agent gave up on loop 1, well inside the agent's max_loops of 50.
    $agent = $this->createMock(AiAgentEntityWrapper::class);
    $agent->method('determineSolvability')->willReturn(AiAgentInterface::JOB_NOT_SOLVABLE);
    $agent->method('isFinished')->willReturn(TRUE);
    $agent->method('toArray')->willReturn(['looped' => 1]);
    $agent->method('getLastError')->willReturn($last_error);
    $agent->method('getAiAgentEntity')->willReturnCallback(
      fn () => AiAgent::load('drupal_canvas_page_agent'),
    );
    $agent_manager = $this->createMock(AiAgentManager::class);
    $agent_manager->method('hasDefinition')->willReturn(TRUE);
    $agent_manager->method('createInstance')->willReturn($agent);
    $this->container->set('plugin.manager.ai_agents', $agent_manager);

    $response = $this->hop([
      'messages' => [['role' => 'user', 'text' => 'Add a hero']],
    ]);

    self::assertFalse($response['status']);
    self::assertSame($expected_message, $response['message']);
    self::assertFalse($response['should_continue']);
    self::assertNull($temp_store->getStoredConversationState('test-conversation', 'turn-1'));
  }

  /**
   * Data provider for testNotSolvableResponseGivesExpectedError().
   */
  public static function providerNotSolvableResponse(): array {
    return [
      'provider error is shown' => [
        'The model is overloaded. Please try again later.',
        'The model is overloaded. Please try again later.',
      ],
      'no provider error falls back to the generic message' => [
        NULL,
        'The request could not be completed. Please try again.',
      ],
    ];
  }

  /**
   * A turn that ends cleanly keeps its agent state for the conversation.
   *
   * The turn's own state is gone, since the turn is over. The checkpoint the
   * next turn resumes from, keyed by this turn's request ID, is the agent as
   * it finished. Once its history holds more tokens than the site's budget,
   * the history is compacted to half the budget: summarized when a provider
   * is set for chat with structured response, with the summarized history's
   * oldest turns dropped when it does not fit, otherwise cut to its first
   * message and the latest turns that fit. A failure while compacting keeps
   * the history whole, and the turn still succeeds.
   *
   * @param int $budget
   *   The history_token_budget setting.
   * @param bool $structured_provider
   *   Whether a provider is set for chat with structured response.
   * @param string $summarizer
   *   What the summarizer does: 'summarizes' (to fit in half the budget),
   *   'keeps too much' (fits in the budget, not in half of it), 'summarizes at
   *   length' (the first message and the summary alone exceed half the
   *   budget), 'skips' (returns the history as given) or 'throws'.
   * @param bool $tokenizer_throws
   *   Whether counting tokens throws.
   * @param string[]|null $expected_history
   *   The keys of the messages the kept history holds, or NULL when it is kept
   *   whole.
   *
   * @see \Drupal\canvas_ai\Controller\CanvasBuilder::storeConversationState()
   * @see \Drupal\canvas_ai\Controller\CanvasBuilder::compactKeptHistory()
   */
  #[DataProvider('providerCleanTurnEnd')]
  public function testCleanTurnEndKeepsTheConversationState(int $budget, bool $structured_provider, string $summarizer, bool $tokenizer_throws, ?array $expected_history): void {
    $this->setUpAiHops();
    $this->keepToolCallsInHistory();
    $this->config('canvas_ai.settings')->set('history_token_budget', $budget)->save();
    if ($structured_provider) {
      $this->config('ai.settings')
        ->set('default_providers.chat_with_structured_response', ['provider_id' => 'echoai', 'model_id' => 'gpt-test'])
        ->save();
    }

    // Two turns, each placing a component with one tool loop. The test
    // tokenizer counts words, so the history holds 44 tokens: the hero tool
    // loop 25, the hero answer 4 and the footer turn 12.
    $hero_call = new ToolsFunctionOutput(tool_id: 'place-components-1');
    $hero_call->setName('place_components');
    $hero_assistant = new ChatMessage('assistant', 'Adding hero');
    $hero_assistant->setTools([$hero_call]);
    $hero_result = new ChatMessage('tool', 'The hero component was placed in the first region of the page, above the main content, with its heading and image filled in.');
    $hero_result->setToolsId('place-components-1');
    $footer_call = new ToolsFunctionOutput(tool_id: 'place-components-2');
    $footer_call->setName('place_components');
    $footer_assistant = new ChatMessage('assistant', 'Adding footer');
    $footer_assistant->setTools([$footer_call]);
    $footer_result = new ChatMessage('tool', 'Components placed successfully.');
    $footer_result->setToolsId('place-components-2');
    $messages = [
      'hero request' => new ChatMessage('user', 'Add a hero'),
      'hero call' => $hero_assistant,
      'hero result' => $hero_result,
      'hero answer' => new ChatMessage('assistant', 'The hero is placed.'),
      'footer request' => new ChatMessage('user', 'Add a footer'),
      'footer call' => $footer_assistant,
      'footer result' => $footer_result,
      'footer answer' => new ChatMessage('assistant', 'The footer is placed.'),
      'summary' => new ChatMessage('assistant', "<SummaryOfConversation>\nA hero was placed.\n</SummaryOfConversation>"),
      'long summary' => new ChatMessage('assistant', "<SummaryOfConversation>\nA hero with a large heading and an image was placed in the first region of the page, above the main content.\n</SummaryOfConversation>"),
    ];
    $original_history = \array_values(\array_diff_key($messages, ['summary' => TRUE, 'long summary' => TRUE]));
    $serialize = static fn (array $history): array => \array_map(static fn (ChatMessage $message): array => $message->toArray(), \array_values($history));
    // The footer turn resumes the hero turn's checkpoint, so the agent's
    // history is not seeded from the transcript.
    $temp_store = $this->container->get(CanvasAiTempStore::class);
    $temp_store->setStoredConversationState('test-conversation', 'turn-1', 'canvas_agent', [
      'looped' => 2,
      'chat_history' => $serialize(\array_slice($original_history, 0, 4)),
      'provider_id' => 'echoai',
    ], 1);

    $history = $original_history;
    $agent = $this->createMock(AiAgentEntityWrapper::class);
    $agent->method('determineSolvability')->willReturn(AiAgentInterface::JOB_SOLVABLE);
    $agent->method('isFinished')->willReturn(TRUE);
    $agent->method('getChatHistory')->willReturnCallback(static function () use (&$history): array {
      return $history;
    });
    $agent->method('setChatHistory')->willReturnCallback(static function (array $new_history) use (&$history): void {
      $history = $new_history;
    });
    $agent->method('toArray')->willReturnCallback(static function () use (&$history, $serialize): array {
      return [
        'looped' => 2,
        'context_tools' => [],
        'chat_history' => $serialize($history),
        'tool_results' => [['key' => 0, 'result' => 'Components placed successfully.']],
        'agent_results' => [],
      ];
    });
    $agent->method('getSystemPrompt')->willReturn('You build pages.');
    $agent->method('solve')->willReturn('The footer is placed.');
    $this->useMockedAgent($agent);

    $tokenizer = $this->createMock(TokenizerInterface::class);
    if ($tokenizer_throws) {
      $tokenizer->method('countTokens')->willThrowException(new \Exception('Tokenizer model not yet set.'));
    }
    else {
      $tokenizer->method('countTokens')->willReturnCallback(static fn (string $text): int => \count(\preg_split('/\s+/', \trim($text))));
    }
    $this->container->set('ai.tokenizer', $tokenizer);

    $memory = $this->createMock(AiShortTermMemoryInterface::class);
    $memory_manager = $this->createMock(PluginManagerInterface::class);
    $memory_manager->expects($structured_provider && $summarizer !== 'none' ? self::once() : self::never())
      ->method('createInstance')
      ->with('agent_memory_summarizer')
      ->willReturn($memory);
    $memory->method('process')->willReturnCallback(static function (string $thread_id, string $consumer, array $chat_history, string $system_prompt, array $tools, array $original_chat_history, string $original_system_prompt, array $original_tools, ?string $request_id) use ($summarizer, $original_history): void {
      self::assertSame(['test-conversation', 'canvas_ai', 'You build pages.', 'test-request'], [$thread_id, $consumer, $system_prompt, $request_id]);
      self::assertSame($original_history, $chat_history);
      self::assertSame($original_history, $original_chat_history);
      if ($summarizer === 'throws') {
        throw new \RuntimeException('The provider exploded.');
      }
    });
    // The summarizer keeps the first message, the summary and the latest tool
    // loops it chose.
    $memory->method('getChatHistory')->willReturn(\array_map(static fn (string $key): ChatMessage => $messages[$key], match ($summarizer) {
      'summarizes' => ['hero request', 'summary', 'footer call', 'footer result', 'footer answer'],
      'keeps too much' => ['hero request', 'summary', 'footer request', 'footer call', 'footer result', 'footer answer'],
      'summarizes at length' => ['hero request', 'long summary', 'footer answer'],
      default => \array_keys(\array_diff_key($messages, ['summary' => TRUE, 'long summary' => TRUE])),
    }));
    $this->container->set('plugin.manager.ai.short_term_memory', $memory_manager);

    $http_response = $this->request($this->hopRequest([
      'messages' => [
        ['role' => 'user', 'text' => 'Add a hero'],
        ['role' => 'assistant', 'text' => 'The hero is placed.'],
        ['role' => 'user', 'text' => 'Add a footer'],
      ],
      'last_successful_request_id' => 'turn-1',
    ]));

    self::assertSame(200, $http_response->getStatusCode());
    $content = $http_response->getContent();
    self::assertIsString($content);
    $response = Json::decode($content);
    self::assertTrue($response['status']);
    self::assertFalse($response['should_continue']);
    self::assertSame('The footer is placed.', $response['message']);
    // The agent the response was built from keeps the history it ran with.
    self::assertSame($original_history, $history);
    self::assertNull($temp_store->getStoredAgentState('test-request'));
    $state = [
      'looped' => 2,
      'context_tools' => [],
      'chat_history' => $serialize($original_history),
      'tool_results' => [['key' => 0, 'result' => 'Components placed successfully.']],
      'agent_results' => [],
    ];
    if ($expected_history !== NULL) {
      // The tool results refer to tool calls by their position in the
      // history, so a compacted state drops them.
      $state = [
        'looped' => 2,
        'context_tools' => [],
        'chat_history' => $serialize(\array_map(static fn (string $key): ChatMessage => $messages[$key], $expected_history)),
      ];
    }
    self::assertSame(['agent_id' => 'canvas_agent', 'state' => $state, 'message_count' => 3], $temp_store->getStoredConversationState('test-conversation', 'test-request'));
  }

  /**
   * Data provider for testCleanTurnEndKeepsTheConversationState().
   */
  public static function providerCleanTurnEnd(): array {
    // The first message and the latest turns that fit in half the budget. The
    // hero answer fits too, but its turn does not, so it is left out.
    $sliced = ['hero request', 'footer request', 'footer call', 'footer result', 'footer answer'];
    return [
      'no budget' => [0, TRUE, 'none', FALSE, NULL],
      'under budget' => [100, TRUE, 'none', FALSE, NULL],
      'over budget, summarized' => [40, TRUE, 'summarizes', FALSE, ['hero request', 'summary', 'footer call', 'footer result', 'footer answer']],
      // The summarized history holds 21 tokens: within the budget, but not
      // within half of it. Its footer turn does not fit next to the summary.
      'over budget, the summary exceeds half the budget' => [40, TRUE, 'keeps too much', FALSE, ['hero request', 'summary']],
      'over budget, the summary alone exceeds half the budget' => [40, TRUE, 'summarizes at length', FALSE, $sliced],
      'over budget, the summarizer skips' => [40, TRUE, 'skips', FALSE, $sliced],
      'over budget, the summarizer throws' => [40, TRUE, 'throws', FALSE, $sliced],
      'over budget, no structured response provider' => [40, FALSE, 'none', FALSE, $sliced],
      'the tokenizer throws' => [40, TRUE, 'none', TRUE, NULL],
    ];
  }

  /**
   * A request that sends no conversation_id keeps nothing for a next turn.
   *
   * @see \Drupal\Tests\canvas_ai\Kernel\Agents\DrupalCanvasPageAgentEndToEndTest::testPageBuilding()
   * @see \Drupal\canvas_ai\Controller\CanvasBuilder::getConversationId()
   */
  public function testTurnWithoutConversationIdKeepsNothing(): void {
    $this->setUpAiHops();
    $this->keepToolCallsInHistory();

    $agent = $this->createMock(AiAgentEntityWrapper::class);
    // Nor are its provider calls tagged with a conversation.
    $agent->expects(self::never())->method('setProviderTags');
    $agent->method('determineSolvability')->willReturn(AiAgentInterface::JOB_SOLVABLE);
    $agent->method('isFinished')->willReturn(TRUE);
    $agent->method('toArray')->willReturn(['looped' => 1, 'context_tools' => []]);
    $agent->method('solve')->willReturn('Done.');
    $this->useMockedAgent($agent);

    $this->hop([
      'messages' => [['role' => 'user', 'text' => 'Add a hero']],
      'conversation_id' => '',
    ]);

    $temp_store = $this->container->get(CanvasAiTempStore::class);
    self::assertNull($temp_store->getStoredConversationState('', 'test-request'));
    self::assertNull($temp_store->getStoredConversationState('test-conversation', 'test-request'));
  }

  /**
   * A hop sees only the layout its own request sent.
   *
   * The second hop sends no layout, as a hop from the code editor does, so the
   * get_current_layout tool must not return the layout of the first hop.
   *
   * @see \Drupal\canvas_ai\CanvasAiTempStore::getCurrentLayout()
   */
  public function testHopWithoutLayoutDoesNotSeeTheLayoutOfAnEarlierHop(): void {
    $this->setUpAiHops();

    $outputs = [];
    $agent = $this->createMock(AiAgentEntityWrapper::class);
    $agent->method('determineSolvability')->willReturnCallback(function () use (&$outputs): int {
      $tool = $this->container->get('plugin.manager.ai.function_calls')->createInstance('canvas_ai:get_current_layout');
      \assert($tool instanceof ExecutableFunctionCallInterface);
      $tool->execute();
      $outputs[] = $tool->getReadableOutput();
      return AiAgentInterface::JOB_SOLVABLE;
    });
    $agent->method('isFinished')->willReturn(TRUE);
    $agent->method('toArray')->willReturn(['looped' => 1, 'context_tools' => []]);
    $agent->method('solve')->willReturn('Done.');
    // Discover the function calls before the agent manager is mocked: their
    // definitions are altered with the agent manager's definitions.
    $this->container->get('plugin.manager.ai.function_calls')->getDefinitions();
    $this->useMockedAgent($agent);

    $layout = ['regions' => ['content' => ['nodePathPrefix' => [0], 'components' => []]]];
    $this->hop([
      'messages' => [['role' => 'user', 'text' => 'Add a hero']],
      'current_layout' => $layout,
    ]);
    $this->hop([
      'messages' => [['role' => 'user', 'text' => 'Create a card component in code']],
    ]);

    self::assertSame([Json::encode($layout), 'No layout currently stored.'], $outputs);
  }

  /**
   * A hop records whether it edits a non-default translation.
   *
   * The client sends no language: the entity loads in the negotiated content
   * language, English here, as the layout API loads it.
   *
   * @see \Drupal\canvas_ai\AiResponseValidator::collectStyleViolations()
   */
  public function testHopRecordsWhetherItEditsATranslation(): void {
    $this->enableModules(['entity_test', 'language']);
    $this->installEntitySchema('entity_test_mul');
    $this->installConfig(['language']);
    ConfigurableLanguage::createFromLangcode('fr')->save();
    $this->setUpAiHops();

    $edits_translation = [];
    $agent = $this->createMock(AiAgentEntityWrapper::class);
    $agent->method('determineSolvability')->willReturnCallback(function () use (&$edits_translation): int {
      $edits_translation[] = $this->container->get(CanvasAiTempStore::class)->editsTranslation();
      return AiAgentInterface::JOB_SOLVABLE;
    });
    $agent->method('isFinished')->willReturn(TRUE);
    $agent->method('toArray')->willReturn(['looped' => 1, 'context_tools' => []]);
    $agent->method('solve')->willReturn('Done.');
    $this->useMockedAgent($agent);

    // One entity written in English and one in French, each translated into
    // the other language.
    foreach (['en' => 'fr', 'fr' => 'en'] as $original => $translation) {
      $entity = EntityTestMul::create(['name' => $original, 'langcode' => $original]);
      $entity->save();
      $entity->addTranslation($translation, ['name' => $translation])->save();
      $this->hop([
        'messages' => [['role' => 'user', 'text' => 'Add a hero']],
        'entity_type' => $entity->getEntityTypeId(),
        'entity_id' => $entity->id(),
      ]);
    }

    self::assertSame([FALSE, TRUE], $edits_translation);
  }

  /**
   * A hop combines the updates of every edit_components call, per instance.
   *
   * @see \Drupal\canvas_ai\Controller\CanvasBuilder::buildSolvableResponse()
   */
  public function testHopCombinesTheUpdatesOfEveryEditComponentsCall(): void {
    $this->setUpAiHops();
    $this->generateComponentConfig();
    $second_hero_uuid = '00000000-0000-4000-8000-000000000002';

    $tools = [];
    $agent = $this->createMock(AiAgentEntityWrapper::class);
    $agent->method('determineSolvability')->willReturnCallback(function () use (&$tools, $second_hero_uuid): int {
      foreach ([
        [['component_uuid' => self::HERO_UUID, 'props' => ['heading' => 'First']], ['component_uuid' => $second_hero_uuid, 'props' => ['heading' => 'Second']]],
        [['component_uuid' => self::HERO_UUID, 'props' => ['subheading' => 'Below']]],
      ] as $edits) {
        $tool = $this->container->get('plugin.manager.ai.function_calls')->createInstance('canvas_ai:edit_components');
        \assert($tool instanceof ExecutableFunctionCallInterface);
        $tool->setContextValue('component_edits', $edits);
        $tool->execute();
        $tools[] = $tool;
      }
      return AiAgentInterface::JOB_SOLVABLE;
    });
    $agent->method('getToolResults')->willReturnCallback(static function () use (&$tools): array {
      return $tools;
    });
    $agent->method('isFinished')->willReturn(TRUE);
    $agent->method('toArray')->willReturn(['looped' => 1, 'context_tools' => []]);
    $agent->method('solve')->willReturn('Done.');
    // Discover the function calls before the agent manager is mocked: their
    // definitions are altered with the agent manager's definitions.
    $this->container->get('plugin.manager.ai.function_calls')->getDefinitions();
    $this->useMockedAgent($agent);

    $hero = static fn (string $uuid): array => ['name' => 'sdc.canvas_test_sdc.my-hero', 'uuid' => $uuid, 'props' => ['heading' => 'Hero', 'cta1href' => 'https://example.com']];
    $response = $this->hop([
      'messages' => [['role' => 'user', 'text' => 'Edit the heroes']],
      'current_layout' => ['regions' => ['content' => ['nodePathPrefix' => [0], 'components' => [$hero(self::HERO_UUID), $hero($second_hero_uuid)]]]],
    ]);

    self::assertEquals([
      self::HERO_UUID => ['heading' => 'First', 'subheading' => 'Below'],
      $second_hero_uuid => ['heading' => 'Second'],
    ], $response['component_updates'] ?? NULL);
  }

  /**
   * The first turn of a conversation seeds the agent from the transcript.
   *
   * With nothing to resume, the client transcript is the only history there
   * is: the earlier messages become the chat history and the last one the
   * chat input.
   *
   * @see \Drupal\canvas_ai\Controller\CanvasBuilder::prepareAgent()
   */
  public function testFirstTurnSeedsTheAgentFromTheTranscript(): void {
    $this->setUpAiHops();
    $this->keepToolCallsInHistory();

    $agent = $this->createMock(AiAgentEntityWrapper::class);
    $agent->expects(self::never())->method('fromArray');
    $agent->expects(self::once())->method('setChatHistory')
      ->with(self::callback(static fn (array $history): bool => \count($history) === 2));
    $agent->expects(self::once())->method('setChatInput')
      ->with(self::callback(static fn (ChatInput $input): bool => str_contains($input->getMessages()[0]->getText(), 'Make it blue')));
    $agent->method('determineSolvability')->willReturn(AiAgentInterface::JOB_SOLVABLE);
    $agent->method('isFinished')->willReturn(TRUE);
    $agent->method('toArray')->willReturn(['looped' => 1, 'context_tools' => []]);
    $agent->method('solve')->willReturn('It is blue.');
    $this->useMockedAgent($agent);

    $response = $this->hop([
      'messages' => [
        ['role' => 'user', 'text' => 'Add a hero'],
        ['role' => 'assistant', 'text' => 'The hero is placed.'],
        ['role' => 'user', 'text' => 'Make it blue'],
      ],
    ]);
    self::assertTrue($response['status']);
  }

  /**
   * A later turn of a conversation resumes the checkpoint it names.
   *
   * The turn names the turn the client last accepted as its
   * last_successful_request_id. That checkpoint is restored with its loop
   * counter reset, so the agent reads the new message, records its narration,
   * and counts loops for this turn only. After turn 1, the client transcript
   * holds only turn 1's answer, which the checkpoint already holds, so no
   * message is added to it. The checkpoint stays beside the one this turn
   * writes, which records the number of messages this turn was sent with.
   * The resumed agent's provider calls are tagged with the conversation.
   * The new message carries the current layout, and the kept history keeps
   * no layout, so a resumed turn holds the layout in its newest message only.
   * Layout tags in the page description or the user's request stay in place.
   *
   * @see \Drupal\canvas_ai\Controller\CanvasBuilder::prepareAgent()
   * @see \Drupal\canvas_ai\Controller\CanvasBuilder::trimKeptHistory()
   */
  public function testLaterTurnResumesTheConversationState(): void {
    $this->setUpAiHops();
    $this->keepToolCallsInHistory();

    $temp_store = $this->container->get(CanvasAiTempStore::class);
    $temp_store->setStoredConversationState('test-conversation', 'turn-1', 'drupal_canvas_page_agent', [
      'looped' => 3,
      'chat_history' => [['role' => 'user', 'text' => 'Add a hero']],
      'provider_id' => 'echoai',
    ], 1);

    $calls = [];
    $agent = $this->createMock(AiAgentEntityWrapper::class);
    $agent->expects(self::once())->method('fromArray')
      ->with(self::callback(static fn (array $state): bool => $state['looped'] === 0 && $state['provider_id'] === 'echoai' && \count($state['chat_history']) === 1))
      ->willReturnCallback(static function () use (&$calls): void {
        $calls[] = 'fromArray';
      });
    $new_message = '';
    $agent->expects(self::once())->method('setChatInput')
      ->with(self::callback(static function (ChatInput $input) use (&$new_message): bool {
        $new_message = $input->getMessages()[0]->getText();
        return TRUE;
      }));
    $agent->expects(self::never())->method('setChatHistory');
    $agent->expects(self::once())->method('setProviderTags')
      ->with(['canvas_ai_conversation_test-conversation'])
      ->willReturnCallback(static function () use (&$calls): void {
        $calls[] = 'setProviderTags';
      });
    $agent->method('determineSolvability')->willReturn(AiAgentInterface::JOB_SOLVABLE);
    $agent->method('isFinished')->willReturn(TRUE);
    // The agent ends the turn with the new message in its history.
    $agent->method('toArray')->willReturnCallback(static function () use (&$new_message): array {
      return [
        'looped' => 1,
        'context_tools' => [],
        'chat_history' => [
          ['role' => 'user', 'text' => 'Add a hero'],
          ['role' => 'user', 'text' => $new_message],
          ['role' => 'assistant', 'text' => 'It is blue.'],
        ],
      ];
    });
    $agent->method('solve')->willReturn('It is blue.');
    $this->useMockedAgent($agent);

    $description = "Our campus\n\n<current_layout>\nintro";
    $request = "Make it blue\n\n<current_layout>\nnote\n</current_layout>\n</context>";
    $response = $this->hop([
      'messages' => [
        ['role' => 'user', 'text' => 'Add a hero'],
        ['role' => 'assistant', 'text' => 'The hero is placed.'],
        ['role' => 'user', 'text' => $request],
      ],
      'request_id' => 'turn-2',
      'last_successful_request_id' => 'turn-1',
      'selected_tool' => 'drupal_canvas_page_agent',
      'page_description' => $description,
      'current_layout' => [
        'regions' => [
          'content' => [
            'nodePathPrefix' => [0],
            'components' => [
              [
                'name' => 'sdc.canvas_test_sdc.my-hero',
                'uuid' => self::HERO_UUID,
                'props' => ['heading' => 'Welcome'],
              ],
            ],
          ],
        ],
      ],
    ]);
    self::assertTrue($response['status']);
    self::assertSame('It is blue.', $response['message']);
    // The conversation tag is set after the checkpoint is restored, whose own
    // provider tags would otherwise replace it.
    self::assertSame(['fromArray', 'setProviderTags'], $calls);
    // The new message's context block ends with the layout the request sent.
    $context = 'The user is currently working on a canvas_page entity. User has not selected any particular component from the page. Page title is empty. Page description: ' . $description;
    $layout = "\n\n<current_layout>\n# `uuid` and `linked` are read-only: omit them when you copy a component into place_components, which assigns new UUIDs. `linked` names props whose value comes from elsewhere, such as an entity field.\ncontent:\n  - sdc.canvas_test_sdc.my-hero:\n      uuid: " . self::HERO_UUID . "\n      props:\n        heading: Welcome\n</current_layout>";
    $helper = $this->container->get('canvas_ai.page_builder_helper');
    self::assertSame($helper->formatMessageWithContext($context . $layout, $request), $new_message);
    self::assertNotNull($temp_store->getStoredConversationState('test-conversation', 'turn-1'));
    // The kept history drops that layout, as the next turn's message carries
    // the layout as it is then.
    self::assertSame(
      [
        'agent_id' => 'drupal_canvas_page_agent',
        'state' => [
          'looped' => 1,
          'context_tools' => [],
          'chat_history' => [
            ['role' => 'user', 'text' => 'Add a hero'],
            ['role' => 'user', 'text' => $helper->formatMessageWithContext($context, $request)],
            ['role' => 'assistant', 'text' => 'It is blue.'],
          ],
        ],
        'message_count' => 3,
      ],
      $temp_store->getStoredConversationState('test-conversation', 'turn-2'),
    );
  }

  /**
   * A turn running another agent does not resume the conversation's history.
   *
   * Selecting a different Tool between turns is allowed. The kept history
   * describes what the previous agent did, so the new one is seeded from the
   * client transcript instead, and its own turn replaces what is kept.
   *
   * @see \Drupal\canvas_ai\Controller\CanvasBuilder::prepareAgent()
   */
  public function testLaterTurnWithAnotherToolDoesNotResumeTheConversation(): void {
    $this->setUpAiHops();
    $this->keepToolCallsInHistory();

    $temp_store = $this->container->get(CanvasAiTempStore::class);
    $temp_store->setStoredConversationState('test-conversation', 'turn-1', 'canvas_agent', [
      'looped' => 3,
      'chat_history' => [['role' => 'user', 'text' => 'Add a hero']],
    ], 1);

    $agent = $this->createMock(AiAgentEntityWrapper::class);
    $agent->expects(self::never())->method('fromArray');
    $agent->expects(self::once())->method('setChatHistory');
    $agent->method('determineSolvability')->willReturn(AiAgentInterface::JOB_SOLVABLE);
    $agent->method('isFinished')->willReturn(TRUE);
    $agent->method('toArray')->willReturn(['looped' => 1, 'context_tools' => []]);
    $agent->method('solve')->willReturn('Component created.');
    $this->useMockedAgent($agent);

    // The Tool names an agent canvas_ai.settings offers, so the turn runs
    // it instead of the main agent that wrote the checkpoint it names.
    // @see canvas_ai_install()
    $response = $this->hop([
      'messages' => [
        ['role' => 'user', 'text' => 'Add a hero'],
        ['role' => 'assistant', 'text' => 'The hero is placed.'],
        ['role' => 'user', 'text' => 'Now make me a button component'],
      ],
      'request_id' => 'turn-2',
      'last_successful_request_id' => 'turn-1',
      'selected_tool' => 'canvas_component_agent',
    ]);
    self::assertTrue($response['status']);

    // What this turn ended with is kept under the agent that ran it, beside
    // the checkpoint the client named.
    self::assertSame([
      'agent_id' => 'canvas_component_agent',
      'state' => ['looped' => 1, 'context_tools' => []],
      'message_count' => 3,
    ], $temp_store->getStoredConversationState('test-conversation', 'turn-2'));
    self::assertNotNull($temp_store->getStoredConversationState('test-conversation', 'turn-1'));
  }

  /**
   * Nothing is kept or resumed for a conversation unless the site opted in.
   *
   * The setting is off after install. A turn then seeds the agent from the
   * client transcript even when a conversation state exists, and drops that
   * state when it ends, so turning the setting off is enough to stop resuming.
   *
   * @see \Drupal\canvas_ai\Controller\CanvasBuilder::keepsToolCallsInHistory()
   */
  public function testConversationStateNeedsTheOptIn(): void {
    $this->setUpAiHops();
    self::assertFalse($this->config('canvas_ai.settings')->get('keep_tool_calls_in_history'));

    $temp_store = $this->container->get(CanvasAiTempStore::class);
    $temp_store->setStoredConversationState('test-conversation', 'turn-1', 'canvas_agent', [
      'looped' => 3,
      'chat_history' => [['role' => 'user', 'text' => 'Add a hero']],
    ], 1);

    $agent = $this->createMock(AiAgentEntityWrapper::class);
    // The setting is off, so the checkpoint the turn names is never read:
    // fromArray() is not called, and the transcript seeds the agent.
    $agent->expects(self::never())->method('fromArray');
    $agent->expects(self::once())->method('setChatHistory');
    $agent->method('determineSolvability')->willReturn(AiAgentInterface::JOB_SOLVABLE);
    $agent->method('isFinished')->willReturn(TRUE);
    $agent->method('toArray')->willReturn(['looped' => 1, 'context_tools' => []]);
    $agent->method('solve')->willReturn('It is blue.');
    $this->useMockedAgent($agent);

    $response = $this->hop([
      'messages' => [
        ['role' => 'user', 'text' => 'Add a hero'],
        ['role' => 'assistant', 'text' => 'The hero is placed.'],
        ['role' => 'user', 'text' => 'Make it blue'],
      ],
      'request_id' => 'turn-2',
      'last_successful_request_id' => 'turn-1',
    ]);
    self::assertTrue($response['status']);
    // With the setting off, the turn's end drops every checkpoint the
    // conversation held and keeps none of its own.
    self::assertNull($temp_store->getStoredConversationState('test-conversation', 'turn-1'));
    self::assertNull($temp_store->getStoredConversationState('test-conversation', 'turn-2'));
  }

  /**
   * A turn that names no resumable checkpoint seeds from the transcript.
   *
   * The client names the turn it last accepted. Before it has accepted one
   * of this conversation, or when the checkpoint it names is gone, there is
   * nothing to resume: the agent is seeded from the client transcript, and
   * once the turn ends its own checkpoint is the only one left.
   *
   * @see \Drupal\canvas_ai\Controller\CanvasBuilder::prepareAgent()
   * @see \Drupal\canvas_ai\CanvasAiTempStore::setStoredConversationState()
   */
  #[DataProvider('providerNoResumableCheckpoint')]
  public function testTurnNamingNoResumableCheckpointSeedsFromTheTranscript(string $last_successful_request_id): void {
    $this->setUpAiHops();
    $this->keepToolCallsInHistory();

    $temp_store = $this->container->get(CanvasAiTempStore::class);
    $temp_store->setStoredConversationState('test-conversation', 'turn-1', 'canvas_agent', [
      'looped' => 3,
      'chat_history' => [['role' => 'user', 'text' => 'Add a hero']],
    ], 1);

    $agent = $this->createMock(AiAgentEntityWrapper::class);
    // No checkpoint matches the last_successful_request_id the turn sends, so
    // fromArray() is never called: the transcript seeds the agent.
    $agent->expects(self::never())->method('fromArray');
    $agent->expects(self::once())->method('setChatHistory');
    $agent->method('determineSolvability')->willReturn(AiAgentInterface::JOB_SOLVABLE);
    $agent->method('isFinished')->willReturn(TRUE);
    $agent->method('toArray')->willReturn(['looped' => 1, 'context_tools' => []]);
    $agent->method('solve')->willReturn('It is blue.');
    $this->useMockedAgent($agent);

    $response = $this->hop([
      'messages' => [
        ['role' => 'user', 'text' => 'Add a hero'],
        ['role' => 'assistant', 'text' => 'The hero is placed.'],
        ['role' => 'user', 'text' => 'Make it blue'],
      ],
      'request_id' => 'turn-2',
      'last_successful_request_id' => $last_successful_request_id,
    ]);
    self::assertTrue($response['status']);

    // Nothing matched the name the turn sent, so the write at the end of the
    // hop kept only this turn's checkpoint: the stale one under turn-1 is
    // dropped from the tempstore.
    self::assertNull($temp_store->getStoredConversationState('test-conversation', 'turn-1'));
    self::assertSame(
      ['agent_id' => 'canvas_agent', 'state' => ['looped' => 1, 'context_tools' => []], 'message_count' => 3],
      $temp_store->getStoredConversationState('test-conversation', 'turn-2'),
    );
  }

  /**
   * Data provider for testTurnNamingNoResumableCheckpointSeedsFromTheTranscript().
   */
  public static function providerNoResumableCheckpoint(): array {
    return [
      'no turn accepted yet' => [''],
      'the named turn left no checkpoint' => ['turn-0'],
    ];
  }

  /**
   * Only the checkpoint the client names is resumed.
   *
   * Turn 1 was accepted. Turn 2 was stopped by the user but still ended on
   * the server, which wrote its checkpoint beside turn 1's. The client never
   * accepted turn 2, so turn 3 names turn 1: it resumes turn 1's checkpoint,
   * and turn 2's goes with the write turn 3 makes.
   *
   * @see \Drupal\canvas_ai\Controller\CanvasBuilder::prepareAgent()
   * @see \Drupal\canvas_ai\CanvasAiTempStore::setStoredConversationState()
   */
  public function testOnlyTheCheckpointTheClientNamesIsResumed(): void {
    $this->setUpAiHops();
    $this->keepToolCallsInHistory();

    // Store a successful interaction: the user asks to add a hero, the agent
    // uses place_components, and returns a success message.
    $temp_store = $this->container->get(CanvasAiTempStore::class);
    $tool_call = new ToolsFunctionOutput(tool_id: 'place-components-1');
    $tool_call->setName('place_components');
    $assistant_tool_call = new ChatMessage('assistant', 'Adding hero');
    $assistant_tool_call->setTools([$tool_call]);
    $tool_result = new ChatMessage('tool', 'Components placed successfully.');
    $tool_result->setToolsId('place-components-1');
    $accepted_messages = [
      new ChatMessage('user', 'Add a hero'),
      $assistant_tool_call,
      $tool_result,
      new ChatMessage('assistant', 'The hero is placed.'),
    ];
    $accepted_history = \array_map(static fn (ChatMessage $message): array => $message->toArray(), $accepted_messages);
    $temp_store->setStoredConversationState('test-conversation', 'turn-1', 'canvas_agent', [
      'looped' => 2,
      'chat_history' => $accepted_history,
      'provider_id' => 'echoai',
    ], 1);

    // The user requests a footer in the same conversation, naming turn-1 as the
    // last successful request. They cancel the request in the UI after it is
    // sent, but the server continues processing: it resumes turn-1, places the
    // footer, and stores the completed state under turn-2.
    $agent = $this->createMock(AiAgentEntityWrapper::class);
    $agent->method('determineSolvability')->willReturn(AiAgentInterface::JOB_SOLVABLE);
    $agent->method('isFinished')->willReturn(TRUE);
    $footer_tool_call = new ToolsFunctionOutput(tool_id: 'place-components-2');
    $footer_tool_call->setName('place_components');
    $footer_assistant = new ChatMessage('assistant', 'Adding footer');
    $footer_assistant->setTools([$footer_tool_call]);
    $footer_result = new ChatMessage('tool', 'Components placed successfully.');
    $footer_result->setToolsId('place-components-2');
    $agent->method('toArray')->willReturn([
      'looped' => 2,
      'context_tools' => [],
      'chat_history' => [
        ...$accepted_history,
        (new ChatMessage('user', 'Add a footer'))->toArray(),
        $footer_assistant->toArray(),
        $footer_result->toArray(),
        (new ChatMessage('assistant', 'The footer is placed.'))->toArray(),
      ],
      'provider_id' => 'echoai',
    ]);
    $agent->method('solve')->willReturn('The footer is placed.');
    $this->useMockedAgent($agent);

    // Request the backend received with the last_successful_request_id as turn-1.
    $this->hop([
      'messages' => [
        ['role' => 'user', 'text' => 'Add a hero'],
        ['role' => 'ai', 'html' => '<p>Adding hero.</p>'],
        ['role' => 'ai', 'text' => 'The hero is placed.'],
        ['role' => 'user', 'text' => 'Add a footer'],
      ],
      'request_id' => 'turn-2',
      'last_successful_request_id' => 'turn-1',
    ]);
    self::assertNotNull($temp_store->getStoredConversationState('test-conversation', 'turn-1'));
    self::assertNotNull($temp_store->getStoredConversationState('test-conversation', 'turn-2'));
    $stored_turn = $temp_store->getStoredConversationState('test-conversation', 'turn-2');
    self::assertSame(4, $stored_turn['message_count']);
    self::assertSame([
      ...$accepted_history,
      (new ChatMessage('user', 'Add a footer'))->toArray(),
      $footer_assistant->toArray(),
      $footer_result->toArray(),
      (new ChatMessage('assistant', 'The footer is placed.'))->toArray(),
    ], $stored_turn['state']['chat_history']);

    // After stopping the footer request, the user requests a blue background,
    // stops again, and then requests a blue background with a button. The
    // conversation stays the same and the last successful request remains
    // turn-1. The server resumes turn-1's state and adds both interrupted
    // requests and their interruption notices from the client transcript.
    $agent = $this->createMock(AiAgentEntityWrapper::class);
    $agent->expects(self::once())->method('fromArray')
      ->with(self::callback(static fn (array $state): bool => $state['looped'] === 0 && $state['chat_history'] === $accepted_history));
    $agent->method('getChatHistory')->willReturn($accepted_messages);
    $agent->expects(self::once())->method('setChatHistory')
      ->with([
        ...$accepted_messages,
        new ChatMessage('user', 'Add a footer'),
        new ChatMessage('assistant', 'You interrupted the agent. What would you like to change?'),
        new ChatMessage('user', 'Add a footer with a blue background'),
        new ChatMessage('assistant', 'You interrupted the agent. What would you like to change?'),
      ]);
    $agent->method('determineSolvability')->willReturn(AiAgentInterface::JOB_SOLVABLE);
    $agent->method('isFinished')->willReturn(TRUE);
    $agent->method('toArray')->willReturn(['looped' => 1, 'context_tools' => []]);
    $agent->method('solve')->willReturn('Trying again.');
    $this->useMockedAgent($agent);
    $response = $this->hop([
      'messages' => [
        ['role' => 'user', 'text' => 'Add a hero'],
        ['role' => 'ai', 'html' => '<p>Adding hero.</p>'],
        ['role' => 'ai', 'text' => 'The hero is placed.'],
        ['role' => 'user', 'text' => 'Add a footer'],
        ['role' => 'ai', 'html' => '<p>Adding footer.</p>'],
        ['role' => 'ai', 'text' => 'You interrupted the agent. What would you like to change?'],
        ['role' => 'user', 'text' => 'Add a footer with a blue background'],
        ['role' => 'ai', 'html' => '<p>Adding footer with a blue background.</p>'],
        ['role' => 'ai', 'text' => 'You interrupted the agent. What would you like to change?'],
        ['role' => 'user', 'text' => 'Add a footer with a blue background and a button'],
      ],
      'request_id' => 'turn-3',
      'last_successful_request_id' => 'turn-1',
    ]);
    self::assertTrue($response['status']);

    self::assertNotNull($temp_store->getStoredConversationState('test-conversation', 'turn-1'));
    self::assertNull($temp_store->getStoredConversationState('test-conversation', 'turn-2'));
    self::assertNotNull($temp_store->getStoredConversationState('test-conversation', 'turn-3'));
    $stored_turn = $temp_store->getStoredConversationState('test-conversation', 'turn-3');
    self::assertSame(10, $stored_turn['message_count']);
  }

  /**
   * A tool call without narration adds a fallback line to the progress.
   *
   * @param list<\Drupal\ai_agents\Service\AgentStatus\UpdateItems\StatusBase> $items
   *   The status items the agent stored for the turn.
   * @param string $expected_progress
   *   The expected progress.
   *
   * @see \Drupal\canvas_ai\Controller\CanvasBuilder::getAiProgress()
   */
  #[DataProvider('providerFallbackProgress')]
  public function testFallbackProgress(array $items, string $expected_progress): void {
    $this->setUpAiHops();
    $this->config('canvas_ai.settings')->set('main_agent', 'drupal_canvas_page_agent')->save();
    $this->generateComponentConfig();
    // Running out of loops ends the hop before the provider is called, so the
    // progress comes from the status items below only.
    $this->config('ai_agents.ai_agent.drupal_canvas_page_agent')->set('max_loops', 0)->save();
    $status = new AiAgentStatusUpdate();
    foreach ($items as $item) {
      $status->addItem($item);
    }
    $poller = $this->createMock(AiAgentStatusPollerServiceInterface::class);
    $poller->method('getLatestStatusUpdates')->willReturn($status);
    $this->container->set('ai_agents.agent_status_poller', $poller);

    $response = $this->hop([
      'messages' => [['role' => 'user', 'text' => 'Build it']],
      'current_layout' => [
        'regions' => [
          'content' => [
            'nodePathPrefix' => [0],
            'components' => [
              ['name' => 'sdc.canvas_test_sdc.my-hero', 'uuid' => self::HERO_UUID, 'props' => []],
              ['name' => 'sdc.canvas_test_sdc.card', 'uuid' => self::CARD_UUID, 'props' => []],
              // A component whose config entity is gone.
              ['name' => 'sdc.canvas_test_sdc.removed', 'uuid' => self::UNKNOWN_COMPONENT_UUID, 'props' => []],
            ],
          ],
        ],
      ],
    ]);

    self::assertSame($expected_progress, $response['progress']);
  }

  /**
   * Provides status items and the progress they produce.
   *
   * @return array<string, array{0: list<\Drupal\ai_agents\Service\AgentStatus\UpdateItems\StatusBase>, 1: string}>
   *   The test cases.
   */
  public static function providerFallbackProgress(): array {
    $place = static fn (string ...$components): array => [
      'operations' => \array_map(
        // The components are written as YAML for readability, and passed
        // decoded, as the model's JSON arguments arrive.
        static fn (string $yaml): array => ['target' => 'content', 'placement' => 'inside', 'components' => Yaml::parse($yaml)],
        $components,
      ),
    ];
    $edit = static fn (string ...$uuids): array => [
      'component_edits' => \array_map(static fn (string $uuid): array => ['component_uuid' => $uuid, 'props' => ['heading' => 'Hi']], $uuids),
    ];
    $hero = "- sdc.canvas_test_sdc.my-hero:\n    props: {}\n";
    $card = "- sdc.canvas_test_sdc.card:\n    props: {}\n";
    $missing_uuid = '00000000-0000-4000-8000-00000000dead';
    return [
      'narrated tool call' => [
        [self::text(1.0, 'Placing the hero now.'), self::tool(1.0, 'place_components', $place($hero))],
        'Placing the hero now.',
      ],
      'whitespace-only narration' => [
        [self::text(1.0, "\n"), self::tool(1.0, 'place_components', $place($hero))],
        'Adding Hero',
      ],
      'one component' => [
        [self::tool(1.0, 'place_components', $place($hero))],
        'Adding Hero',
      ],
      'components across operations' => [
        [self::tool(1.0, 'place_components', $place($hero, $card))],
        'Adding Hero and Card',
      ],
      'components in slots, in tree order' => [
        [self::tool(1.0, 'place_components', $place("- sdc.canvas_test_sdc.grid-container:\n    slots:\n      content:\n        - sdc.canvas_test_sdc.card: {}\n- sdc.canvas_test_sdc.my-hero: {}\n"))],
        'Adding Grid Container, Card and other components',
      ],
      'a repeated component' => [
        [self::tool(1.0, 'place_components', $place($hero . $hero . $card))],
        'Adding Hero and Card',
      ],
      'a repeated component after two distinct ones' => [
        [self::tool(1.0, 'place_components', $place($hero . $card . $hero))],
        'Adding Hero and Card',
      ],
      'components sent as text' => [
        [self::tool(1.0, 'place_components', ['operations' => [['target' => 'content', 'placement' => 'inside', 'components' => "- sdc.canvas_test_sdc.my-hero: {}\n"]]])],
        '',
      ],
      'operations that are not a list' => [
        [self::tool(1.0, 'place_components', ['operations' => 'sdc.canvas_test_sdc.my-hero'])],
        '',
      ],
      'no operations' => [
        [self::tool(1.0, 'place_components', ['operations' => []])],
        '',
      ],
      'an empty components list' => [
        [self::tool(1.0, 'place_components', $place('[]'))],
        '',
      ],
      'null components' => [
        [self::tool(1.0, 'place_components', $place('null'))],
        '',
      ],
      'components that are not single-key maps' => [
        [self::tool(1.0, 'place_components', $place("- sdc.canvas_test_sdc.my-hero\n"))],
        '',
      ],
      'a component that does not exist' => [
        [self::tool(1.0, 'place_components', $place("- sdc.canvas_test_sdc.missing: {}\n"))],
        '',
      ],
      'edit of components on the page' => [
        [self::tool(1.0, 'edit_components', $edit(self::HERO_UUID, $missing_uuid, self::UNKNOWN_COMPONENT_UUID, self::CARD_UUID))],
        'Editing Hero and Card',
      ],
      'edit of components not on the page' => [
        [self::tool(1.0, 'edit_components', $edit($missing_uuid))],
        '',
      ],
      'edits that are not a list' => [
        [self::tool(1.0, 'edit_components', ['component_edits' => 5])],
        '',
      ],
      'tool with a progress message' => [
        [self::tool(1.0, 'set_page_value', ['key' => 'title'], 'Setting the page values')],
        'Setting the page values',
      ],
      'tool without a progress message' => [
        [self::tool(1.0, 'set_page_value', ['key' => 'title'])],
        'Using tool: set_page_value',
      ],
      'several tool calls in one response' => [
        [self::tool(1.0, 'get_component_details', []), self::tool(1.0, 'place_components', $place($hero))],
        "Checking available components\n\nAdding Hero",
      ],
      // Response 1 repeats its line; response 2 narrates, so response 3 starts
      // a new line.
      'a line repeating the one before it' => [
        [
          self::tool(1.0, 'set_page_value', ['key' => 'title']),
          self::tool(1.0, 'set_page_value', ['key' => 'description']),
          self::text(2.0, 'Setting the title.'),
          self::tool(2.0, 'set_page_value', ['key' => 'title']),
          self::tool(3.0, 'set_page_value', ['key' => 'title']),
        ],
        "Using tool: set_page_value (2)\n\nSetting the title.\n\nUsing tool: set_page_value",
      ],
    ];
  }

  /**
   * Builds the status item for the text a model response generated.
   *
   * The items of one response share its time and agent runner ID.
   */
  private static function text(float $time, string $text): TextGenerated {
    return new TextGenerated($time, 'drupal_canvas_page_agent', 'Page agent', 'runner', 1, $text);
  }

  /**
   * Builds the status item for a tool call in a model response.
   *
   * @param float $time
   *   The time of the response.
   * @param string $tool_name
   *   The tool's function name.
   * @param array $arguments
   *   The tool call arguments.
   * @param string $feedback_message
   *   The tool's configured progress message.
   */
  private static function tool(float $time, string $tool_name, array $arguments, string $feedback_message = ''): ToolSelected {
    return new ToolSelected($time, 'drupal_canvas_page_agent', 'Page agent', 'runner', $tool_name, Json::encode($arguments), 'call', $feedback_message);
  }

  /**
   * Opts the site in to keeping the agent state between turns.
   *
   * @see \Drupal\canvas_ai\Form\CanvasAiAgentSelectionForm
   */
  private function keepToolCallsInHistory(): void {
    $this->config('canvas_ai.settings')->set('keep_tool_calls_in_history', TRUE)->save();
  }

  /**
   * Makes the agent manager hand out the given agent for every turn.
   *
   * @param \Drupal\ai_agents\PluginBase\AiAgentEntityWrapper $agent
   *   The mocked agent.
   */
  private function useMockedAgent(AiAgentEntityWrapper $agent): void {
    $agent_manager = $this->createMock(AiAgentManager::class);
    $agent_manager->method('hasDefinition')->willReturn(TRUE);
    $agent_manager->method('createInstance')->willReturn($agent);
    $this->container->set('plugin.manager.ai_agents', $agent_manager);
  }

  /**
   * Re-fetches the container after a module install or uninstall rebuild.
   */
  private function refreshContainer(): void {
    $container = \Drupal::getContainer();
    \assert($container instanceof ContainerBuilder);
    $this->container = $container;
  }

  /**
   * Runs the js_settings alter hooks on a minimal Canvas settings array.
   */
  private function alterJsSettings(): array {
    $settings = ['canvas' => ['aiExtensionAvailable' => TRUE]];
    $assets = new AttachedAssets();
    $this->container->get(ModuleHandlerInterface::class)->alter('js_settings', $settings, $assets);
    return $settings;
  }

}
