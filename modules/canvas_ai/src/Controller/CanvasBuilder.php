<?php

declare(strict_types=1);

namespace Drupal\canvas_ai\Controller;

use Drupal\ai\AiProviderPluginManager;
use Drupal\ai\OperationType\Chat\ChatInput;
use Drupal\ai\OperationType\Chat\ChatMessage;
use Drupal\ai\OperationType\Chat\StreamedChatMessageIteratorInterface;
use Drupal\ai\OperationType\GenericType\ImageFile;
use Drupal\ai\Plugin\AiShortTermMemory\AiShortTermMemoryInterface;
use Drupal\ai\Utility\ChatHistorySlicer;
use Drupal\ai\Utility\TokenizerInterface;
use Drupal\ai_agents\Enum\AiAgentStatusItemTypes;
use Drupal\ai_agents\PluginBase\AiAgentEntityWrapper;
use Drupal\ai_agents\PluginInterfaces\AiAgentInterface;
use Drupal\ai_agents\Service\AgentStatus\Interfaces\AiAgentStatusPollerServiceInterface;
use Drupal\ai_agents\Service\AgentStatus\UpdateItems\TextGenerated;
use Drupal\ai_agents\Service\AgentStatus\UpdateItems\ToolSelected;
use Drupal\canvas\Controller\ApiLayoutController;
use Drupal\canvas\Entity\Component;
use Drupal\canvas_ai\CanvasAiChatHelper;
use Drupal\canvas_ai\CanvasAiPageBuilderHelper;
use Drupal\canvas_ai\CanvasAiTempStore;
use Drupal\canvas_ai\Plugin\AiFunctionCall\BuilderResponseFunctionCallInterface;
use Drupal\canvas_ai\Plugin\AiFunctionCall\EditComponents;
use Drupal\canvas_ai\Plugin\AiFunctionCall\PlaceComponents;
use Drupal\canvas_ai\Utility\ToolProgressHelper;
use Drupal\Component\Plugin\PluginManagerInterface;
use Drupal\Component\Serialization\Json;
use Drupal\Component\Utility\Environment;
use Drupal\Core\Access\CsrfTokenGenerator;
use Drupal\Core\Controller\ControllerBase;
use Drupal\Core\Entity\EntityRepositoryInterface;
use Drupal\Core\Entity\FieldableEntityInterface;
use Drupal\Core\File\FileExists;
use Drupal\file\Upload\FileUploadHandlerInterface;
use Drupal\file\Upload\FormUploadedFile;
use Symfony\Component\DependencyInjection\ContainerInterface;
use Symfony\Component\HttpFoundation\File\UploadedFile;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;

/**
 * Renders the Drupal Canvas AI calls and provides their CSRF token.
 *
 * A turn is one user message, run as several requests under one request_id:
 * the agent pauses after each tool decision and the client re-POSTs until
 * it reports finished. A conversation is several turns under one
 * conversation_id: when the site opts in on the Agents & Tools form, the
 * agent's own history, tool calls and results included, is kept as a
 * checkpoint when a turn ends, with each placement result cut to its success
 * sentence. The client names the turn it last accepted, and the next turn
 * resumes that checkpoint, followed by the transcript messages that came
 * after that turn, such as those of a turn the user stopped. Otherwise every
 * turn is seeded from the client transcript, which carries text only.
 * Once the kept history holds more tokens than the site's budget, the turn
 * that crosses it compacts the history: the agent_memory_summarizer short-term
 * memory plugin summarizes it, or, failing that, its oldest messages are
 * dropped.
 *
 * The state that changes from turn to turn reaches the agent in the user
 * message that opens the turn, inside its <context> block, and not in the
 * system prompt: the selection, the page title and description, and, for the
 * page agent, the current layout. The system prompt then stays the same on
 * every hop of every turn, so providers can cache it. The kept history drops
 * the layout of every earlier turn, since the next turn's message carries the
 * layout as it is then.
 *
 * @see \Drupal\canvas_ai\CanvasAiPageBuilderHelper::formatMessageWithContext()
 *
 * @internal
 */
final class CanvasBuilder extends ControllerBase {

  /**
   * Asserted alongside every non-canvas_page context.
   */
  private const NOT_PLACEABLE = ' Components cannot be placed or edited here, because this is not a Canvas page.';

  /**
   * The agent that reads the current layout from the context block.
   *
   * Other agents read it through the get_current_layout tool, if at all.
   *
   * @see \Drupal\canvas_ai\Plugin\AiFunctionCall\GetCurrentLayout
   */
  private const PAGE_AGENT_ID = 'drupal_canvas_page_agent';

  /**
   * Opens the current layout block at the end of a user message's context.
   *
   * @see \Drupal\canvas_ai\Controller\CanvasBuilder::getCurrentLayoutContext()
   * @see \Drupal\canvas_ai\Controller\CanvasBuilder::removeCurrentLayout()
   */
  private const CURRENT_LAYOUT_START = "\n\n<current_layout>\n";

  /**
   * Closes the current layout block at the end of a user message's context.
   *
   * @see \Drupal\canvas_ai\Controller\CanvasBuilder::getCurrentLayoutContext()
   * @see \Drupal\canvas_ai\Controller\CanvasBuilder::removeCurrentLayout()
   */
  private const CURRENT_LAYOUT_END = "\n</current_layout>";

  /**
   * The prompt keys the client must send on every request.
   */
  private const REQUIRED_PROMPT_KEYS = [
    'request_id',
    'messages',
    'derived_proptypes',
    'selected_component_required_props',
  ];

  /**
   * The conversation IDs a request may send.
   */
  private const CONVERSATION_ID_PATTERN = '/^[A-Za-z0-9_-]{1,64}\z/';

  /**
   * Prefixes the conversation ID in the tag every provider call carries.
   */
  private const CONVERSATION_TAG_PREFIX = 'canvas_ai_conversation_';

  /**
   * The short-term memory plugin that summarizes an over-budget kept history.
   *
   * @see \Drupal\canvas_ai\Controller\CanvasBuilder::compactKeptHistory()
   */
  private const HISTORY_SUMMARIZER = 'agent_memory_summarizer';

  /**
   * Constructs a new CanvasBuilder object.
   */
  public function __construct(
    protected AiProviderPluginManager $providerService,
    protected PluginManagerInterface $agentManager,
    protected CsrfTokenGenerator $csrfTokenGenerator,
    protected CanvasAiPageBuilderHelper $canvasAiPageBuilderHelper,
    protected CanvasAiTempStore $canvasAiTempStore,
    protected FileUploadHandlerInterface $fileUploadHandler,
    protected AiAgentStatusPollerServiceInterface $poller,
    protected CanvasAiChatHelper $canvasAiChatHelper,
    protected TokenizerInterface $tokenizer,
    protected PluginManagerInterface $shortTermMemoryManager,
    protected EntityRepositoryInterface $entityRepository,
  ) {}

  /**
   * {@inheritdoc}
   */
  public static function create(ContainerInterface $container) {
    return new static(
      $container->get('ai.provider'),
      $container->get('plugin.manager.ai_agents'),
      $container->get(CsrfTokenGenerator::class),
      $container->get('canvas_ai.page_builder_helper'),
      $container->get(CanvasAiTempStore::class),
      $container->get(FileUploadHandlerInterface::class),
      $container->get('ai_agents.agent_status_poller'),
      $container->get('canvas_ai.chat_helper'),
      $container->get('ai.tokenizer'),
      $container->get('plugin.manager.ai.short_term_memory'),
      $container->get(EntityRepositoryInterface::class),
    );
  }

  /**
   * Function to get the x-csrf-token.
   *
   * @return \Symfony\Component\HttpFoundation\Response
   *   The response object.
   */
  public function getCsrfToken(Request $request): Response {
    return new Response($this->csrfTokenGenerator->get('canvas_ai.canvas_builder'));
  }

  /**
   * Renders the Drupal Canvas AI calls.
   *
   * @param \Symfony\Component\HttpFoundation\Request $request
   *   The current request.
   */
  public function render(Request $request): JsonResponse {
    $token = $request->headers->get('X-CSRF-Token') ?? '';
    if (!$this->csrfTokenGenerator->validate($token, 'canvas_ai.canvas_builder')) {
      throw new AccessDeniedHttpException('Invalid CSRF token');
    }

    try {
      $prompt = self::normalizePrompt($request);
      $image_files = $this->extractImageFiles($request->files->all());
    }
    catch (BadRequestHttpException $e) {
      return new JsonResponse([
        'status' => FALSE,
        'message' => $e->getMessage(),
        'should_continue' => FALSE,
        'progress' => '',
      ], Response::HTTP_BAD_REQUEST);
    }
    $job_id = $prompt['request_id'];
    // Hand this request's layout to the agents' tools. It is set on every
    // request, NULL when none was sent, so a request from the code editor or
    // a node never sees the layout of an earlier request.
    // @see \Drupal\canvas_ai\Plugin\AiFunctionCall\GetCurrentLayout
    // Both request branches carry the layout; multipart requests send it as a
    // JSON string, which normalizePrompt() decodes before this point.
    $this->canvasAiTempStore->setCurrentLayout(empty($prompt['current_layout']) ? NULL : Json::encode($prompt['current_layout']));
    $this->canvasAiTempStore->setEditsTranslation($this->editsNonDefaultTranslation($prompt));
    // The state a previous hop of this turn parked, if any.
    $stored = $this->canvasAiTempStore->getStoredAgentState($job_id);

    try {
      $agent_to_call = $this->resolveAgentId($prompt);
    }
    catch (\RuntimeException $e) {
      return $this->buildErrorResponse($e->getMessage(), $job_id);
    }
    // The Tool is fixed for the turn: resuming the state in another agent
    // would hand it a chat history it did not write. Clearing the Tool
    // mid-turn resolves the main agent, so it is caught here too.
    if ($stored !== NULL && $stored['agent_id'] !== $agent_to_call) {
      $this->canvasAiTempStore->deleteStoredAgentState($job_id);
      return $this->buildErrorResponse('The selected tool cannot change during a turn.', $job_id);
    }
    $agent = $this->agentManager->createInstance($agent_to_call);
    \assert($agent instanceof AiAgentEntityWrapper);
    $this->prepareAgent($agent, $prompt, $image_files, $stored === NULL ? NULL : $stored['state'], $agent_to_call);
    // Tag every provider call with the conversation, so AI logs can add up
    // the requests of one chat session. Set after ::prepareAgent(), because
    // its ::fromArray() restores the tags of the state it resumes, which a
    // checkpoint stored without them would clear. Agents called as tools
    // inherit the tags.
    $conversation_id = self::getConversationId($prompt);
    if ($conversation_id !== '') {
      $agent->setProviderTags([self::CONVERSATION_TAG_PREFIX . $conversation_id]);
    }

    $default = $this->providerService->getDefaultProviderForOperationType('chat');
    if (!\is_array($default) || empty($default['provider_id']) || empty($default['model_id'])) {
      return $this->buildErrorResponse('No default provider found.', $job_id);
    }
    $provider = $this->providerService->createInstance($default['provider_id'], [
      'http_client_options' => [
        'timeout' => $this->config('canvas_ai.settings')->get('http_client_options.timeout'),
      ],
    ]);

    // The provider, token contexts and progress tracking are not part of the
    // serialized agent state, so they are re-applied on every hop.
    $agent->setProgressThreadId($job_id);
    $agent->setDetailedProgressTracking([
      AiAgentStatusItemTypes::Started,
      AiAgentStatusItemTypes::TextGenerated,
      AiAgentStatusItemTypes::ToolSelected,
    ]);
    $agent->setAiProvider($provider);
    $agent->setModelName($default['model_id']);
    $agent->setAiConfiguration([]);
    $agent->setCreateDirectly(TRUE);
    $agent->setTokenContexts($this->buildTokenContexts($prompt));
    // Stop the agent after a single tool decision, so each request returns
    // quickly and the frontend drives the next hop.
    $agent->setLooped(FALSE);

    try {
      $solvability = $agent->determineSolvability();
    }
    catch (\Exception $e) {
      // Drop any half-serialized state so the next turn starts clean.
      $this->forgetTurn($prompt);
      return $this->buildErrorResponse($e->getMessage(), $job_id);
    }

    // Persist the agent while it still has work to do, so the next hop resumes
    // it. should_continue tells the frontend whether to send that next hop.
    $should_continue = !$agent->isFinished();
    if ($should_continue) {
      $this->canvasAiTempStore->setStoredAgentState($job_id, $agent_to_call, $agent->toArray());
    }
    elseif ($solvability === AiAgentInterface::JOB_NOT_SOLVABLE) {
      // The agent gave up: it ran out of loops or the provider failed. What
      // it did in this turn is not a state the conversation should resume
      // from, so the next turn seeds from the client transcript again.
      $this->forgetTurn($prompt);
    }
    else {
      $this->canvasAiTempStore->deleteStoredAgentState($job_id);
      $this->storeConversationState($prompt, $agent_to_call, $agent);
    }

    if ($solvability === AiAgentInterface::JOB_SOLVABLE) {
      return $this->buildSolvableResponse($agent, $job_id, $should_continue);
    }
    [$status, $message] = match ($solvability) {
      AiAgentInterface::JOB_SHOULD_ANSWER_QUESTION => [FALSE, $agent->answerQuestion()],
      AiAgentInterface::JOB_INFORMS => [TRUE, $agent->inform()],
      AiAgentInterface::JOB_NOT_SOLVABLE => [FALSE, self::getNotSolvableMessage($agent)],
      default => [FALSE, 'Something went wrong'],
    };
    return new JsonResponse([
      'status' => $status,
      'message' => $message,
      'should_continue' => $should_continue,
      'progress' => $this->getAiProgress($job_id),
    ]);
  }

  /**
   * Decodes the request into the prompt array the agent is configured from.
   *
   * @param \Symfony\Component\HttpFoundation\Request $request
   *   The current request.
   *
   * @return array
   *   The prompt, with every required key present.
   *
   * @throws \Symfony\Component\HttpKernel\Exception\BadRequestHttpException
   *   When the body cannot be decoded, a required key is missing, or the
   *   conversation ID is malformed.
   */
  private static function normalizePrompt(Request $request): array {
    if ($request->getContentTypeFormat() === 'json') {
      $prompt = Json::decode($request->getContent());
      if (!\is_array($prompt)) {
        throw new BadRequestHttpException('The request body is not valid JSON.');
      }
      self::assertRequiredPromptKeys($prompt);
      return $prompt;
    }

    $prompt = self::collectNumberedMessages($request->request->all());
    self::assertRequiredPromptKeys($prompt);
    // Multipart form values arrive as JSON strings, where the JSON request
    // branch sends the decoded structures.
    $prompt['derived_proptypes'] = Json::decode($prompt['derived_proptypes']);
    $prompt['selected_component_required_props'] = Json::decode($prompt['selected_component_required_props']);
    // Absent while the user is not editing a page, and NULL once decoded when
    // the page carries no layout yet.
    if (\array_key_exists('current_layout', $prompt)) {
      $prompt['current_layout'] = Json::decode($prompt['current_layout']);
    }
    return $prompt;
  }

  /**
   * Assembles the chat messages a multipart request sends as separate values.
   *
   * @param array $prompt
   *   The raw form values, carrying one 'message<number>' key per message.
   *
   * @return array
   *   The prompt, with the numbered keys replaced by an ordered 'messages'.
   *
   * @throws \Symfony\Component\HttpKernel\Exception\BadRequestHttpException
   *   When a message is not valid JSON.
   */
  private static function collectNumberedMessages(array $prompt): array {
    $messages = [];
    foreach ($prompt as $key => $value) {
      if (preg_match('/^message(\d+)$/', (string) $key, $matches) !== 1) {
        continue;
      }
      $decoded = Json::decode($value);
      if (!\is_array($decoded)) {
        throw new BadRequestHttpException(\sprintf('The "%s" value is not valid JSON.', $key));
      }
      $messages[(int) $matches[1]] = $decoded;
      unset($prompt[$key]);
    }
    ksort($messages);
    $prompt['messages'] = array_values($messages);
    return $prompt;
  }

  /**
   * Asserts that the client sent every key the agent configuration reads.
   *
   * The optional conversation ID is checked as well: it forms a private
   * tempstore key, whose column holds 128 characters with the owner prefix,
   * and a provider tag.
   *
   * @param array $prompt
   *   The decoded prompt.
   *
   * @throws \Symfony\Component\HttpKernel\Exception\BadRequestHttpException
   *   When a required key is missing or carries no usable value, or the
   *   conversation ID is malformed.
   *
   * @see \Drupal\canvas_ai\CanvasAiTempStore::setStoredConversationState()
   */
  private static function assertRequiredPromptKeys(array $prompt): void {
    foreach (self::REQUIRED_PROMPT_KEYS as $key) {
      if (!isset($prompt[$key])) {
        throw new BadRequestHttpException(\sprintf('The request is missing the required "%s" value.', $key));
      }
    }
    if ($prompt['request_id'] === '') {
      throw new BadRequestHttpException('The "request_id" value is empty.');
    }
    if ($prompt['messages'] === []) {
      throw new BadRequestHttpException('The "messages" value is empty.');
    }
    $conversation_id = $prompt['conversation_id'] ?? '';
    if ($conversation_id !== '' && (!\is_string($conversation_id) || preg_match(self::CONVERSATION_ID_PATTERN, $conversation_id) !== 1)) {
      throw new BadRequestHttpException('The "conversation_id" value must be 1 to 64 letters, digits, underscores or hyphens.');
    }
  }

  /**
   * Reads the uploaded images into the objects the chat input carries.
   *
   * @param array $files
   *   The uploaded files.
   *
   * @return \Drupal\ai\OperationType\GenericType\ImageFile[]
   *   The images.
   *
   * @throws \Symfony\Component\HttpKernel\Exception\BadRequestHttpException
   *   When an upload is not an accepted image.
   */
  private function extractImageFiles(array $files): array {
    $image_files = [];
    foreach ($files as $file) {
      if (!$file instanceof UploadedFile) {
        continue;
      }
      // Validate and store the upload through the core file upload pipeline.
      // Once validated, we discard it, but we want to centralize validation.
      $upload_result = $this->fileUploadHandler->handleFileUpload(
        new FormUploadedFile($file),
        validators: [
          'FileNameLength' => [],
          'FileExtension' => ['extensions' => 'png jpg jpeg'],
          'FileSizeLimit' => ['fileLimit' => Environment::getUploadMaxSize()],
          'FileIsImage' => [],
        ],
        destination: 'temporary://',
        fileExists: FileExists::Rename,
      );
      if ($upload_result->hasViolations()) {
        throw new BadRequestHttpException('Only image files are allowed (jpeg, png, jpg).');
      }
      $uploaded_file = $upload_result->getFile();
      $mime_type = (string) $uploaded_file->getMimeType();
      $filename = (string) $uploaded_file->getFilename();
      $binary = file_get_contents((string) $uploaded_file->getFileUri());

      // Delete the managed file immediately, we only care about the contents.
      $uploaded_file->delete();

      if ($binary === FALSE) {
        throw new \RuntimeException(\sprintf('Unable to read the uploaded file "%s".', $filename));
      }

      $image_files[] = new ImageFile($binary, $mime_type, $filename);
    }
    return $image_files;
  }

  /**
   * Resolves the ID of the agent to run, from the request's Tool or settings.
   *
   * @param array $prompt
   *   The decoded prompt.
   *
   * @return string
   *   The agent ID, which the plugin manager has a definition for.
   *
   * @throws \RuntimeException
   *   Carrying the message shown to the user.
   *
   * @see \Drupal\canvas_ai\Form\CanvasAiAgentSelectionForm
   */
  private function resolveAgentId(array $prompt): string {
    $settings = $this->config('canvas_ai.settings');
    // Only one Tool is active at a time, and the chat sends its agent ID as
    // `selected_tool` on every request of a turn; the key is absent while no
    // Tool is active.
    $selected_tool = $prompt['selected_tool'] ?? '';
    if ($selected_tool !== '') {
      if (!\in_array($selected_tool, $settings->get('tools') ?? [], TRUE)) {
        throw new \RuntimeException('This tool is not allowed.');
      }
      $agent_to_call = $selected_tool;
    }
    else {
      $agent_to_call = $settings->get('main_agent') ?? '';
      if ($agent_to_call === '') {
        throw new \RuntimeException('Unable to resolve the agent to run.');
      }
    }

    // Check that the configured AI agent exists.
    if (!$this->agentManager->hasDefinition($agent_to_call)) {
      throw new \RuntimeException('The agent to run does not exist.');
    }
    return $agent_to_call;
  }

  /**
   * Prepares the agent for a hop.
   *
   * Resumes the paused turn, resumes the conversation for a new turn, or seeds
   * a new conversation.
   *
   * @param \Drupal\ai_agents\PluginBase\AiAgentEntityWrapper $agent
   *   The agent to prepare.
   * @param array $prompt
   *   The decoded prompt.
   * @param \Drupal\ai\OperationType\GenericType\ImageFile[] $image_files
   *   The images the user attached to the message.
   * @param array|null $state
   *   The state a previous hop of this turn parked, as written by the agent's
   *   ::toArray(), or NULL for a new turn.
   * @param string $agent_id
   *   The ID of the agent running this hop.
   */
  private function prepareAgent(AiAgentEntityWrapper $agent, array $prompt, array $image_files, ?array $state, string $agent_id): void {
    if ($state !== NULL) {
      // ::fromArray() restores the chat history, which already holds the user
      // message, so seeding the chat input again would duplicate it.
      $agent->fromArray($state);
      return;
    }

    $messages = $prompt['messages'];
    $task_message = array_pop($messages);
    $context = self::getAgentExtraContext($prompt) . $this->getCurrentLayoutContext($prompt, $agent_id);
    $message_xml = $this->canvasAiPageBuilderHelper->formatMessageWithContext($context, $task_message['text']);
    $agent->setChatInput(new ChatInput([
      new ChatMessage($task_message['role'], $message_xml, $image_files),
    ]));

    // The conversation's earlier turns left the agent's own history, every
    // tool call and tool result included. Resume from it rather than from
    // the client transcript, which carries text only. The client names the
    // turn it last accepted, and only that turn's checkpoint is resumed: a
    // turn the user stopped may still have ended on the server and stored
    // one, but the client never names it. Only the agent that wrote the
    // history resumes it: to any other agent it describes work it never did.
    // Selecting a different Tool between turns is allowed, so that case
    // seeds from the transcript instead of failing the turn.
    // @see \Drupal\canvas_ai\Controller\CanvasBuilder::render()
    if ($this->keepsToolCallsInHistory()) {
      $conversation = $this->canvasAiTempStore->getStoredConversationState(
        self::getConversationId($prompt),
        self::getLastSuccessfulRequestId($prompt),
      );
      if ($conversation !== NULL && $conversation['agent_id'] === $agent_id) {
        // The loop counter is serialized with the state and drives three
        // things in the agent: the chat input is appended to the history on
        // loop 1 only, the progress thread is started at loop 0 only, and
        // max_loops is compared against it. Start this turn from 0 so the new
        // message is read, its narration is recorded, and the ceiling bounds
        // this turn.
        // @see \Drupal\ai_agents\PluginBase\AiAgentEntityWrapper::determineSolvability()
        // @see \Drupal\ai_agents\EventSubscriber\AgentStatusSubscriber
        $resumed = $conversation['state'];
        $resumed['looped'] = 0;
        $agent->fromArray($resumed);
        // The checkpoint ends with the resumed turn. The transcript also holds
        // the turns the client did not accept since, such as one the user
        // stopped. Their messages are added, so the agent reads them before
        // the new message, as it does when seeded from the transcript.
        $later_messages = self::getMessagesAfterTurn($messages, $conversation['message_count']);
        if ($later_messages !== []) {
          $agent->setChatHistory([
            ...$agent->getChatHistory(),
            ...$this->canvasAiChatHelper->toChatMessages($later_messages),
          ]);
        }
        return;
      }
    }
    $agent->setChatHistory($this->canvasAiChatHelper->getFilteredChatHistory($messages));
  }

  /**
   * Keeps the agent's history as the checkpoint the next turn resumes from.
   *
   * Called when a turn ended with the agent finished. Nothing is kept unless
   * the site opted in. A state still carrying a tool call the agent parked but
   * never ran cannot reach here: parking one leaves the agent unfinished, and
   * an unfinished turn stores its own state for the next hop instead. The
   * placement results in the kept history are cut to their success sentence,
   * as the rest of their text only serves the turn that already ended, and
   * the user messages lose their current layout, which the next turn's
   * message carries as it is then. The checkpoint this turn resumed from
   * stays beside the new one: should the client not accept this turn, the
   * next one still names that checkpoint.
   * The checkpoint also records how many transcript messages the turn was
   * sent with, so the turn that resumes it can tell which came after. A history
   * over the site's token budget is compacted first.
   *
   * @param array $prompt
   *   The decoded prompt.
   * @param string $agent_id
   *   The ID of the agent that ran the turn. Stored with the state, so a later
   *   turn running another agent does not resume this agent's history.
   * @param \Drupal\ai_agents\PluginBase\AiAgentEntityWrapper $agent
   *   The agent that ran the turn.
   *
   * @see \Drupal\ai_agents\PluginBase\AiAgentEntityWrapper::determineSolvability()
   * @see \Drupal\canvas_ai\Controller\CanvasBuilder::compactKeptHistory()
   */
  private function storeConversationState(array $prompt, string $agent_id, AiAgentEntityWrapper $agent): void {
    $conversation_id = self::getConversationId($prompt);
    if ($conversation_id === '') {
      return;
    }
    if (!$this->keepsToolCallsInHistory()) {
      // Drop what an earlier turn may have kept while the setting was on, so
      // turning it off means nothing is resumed from then on.
      $this->canvasAiTempStore->deleteStoredConversationState($conversation_id);
      return;
    }
    $state = self::trimKeptHistory($agent->toArray());
    $budget = (int) $this->config('canvas_ai.settings')->get('history_token_budget');
    if ($budget > 0) {
      $state = $this->compactKeptHistory($state, $agent, $budget, $prompt);
    }
    $this->canvasAiTempStore->setStoredConversationState(
      $conversation_id,
      $prompt['request_id'],
      $agent_id,
      $state,
      \count($prompt['messages']),
      self::getLastSuccessfulRequestId($prompt),
    );
  }

  /**
   * Compacts the kept history once it holds more tokens than the budget.
   *
   * The agent_memory_summarizer short-term memory plugin replaces the older
   * messages with a summary, keeping the first message and the latest tool
   * loops. It runs on the provider set for chat with structured response,
   * which costs one extra request. The compacted history must fit in half the
   * budget, so the next turns have room to grow before this runs again. A
   * summarized history that does not fit keeps its first message, the summary
   * and the latest turns that fit. Without that provider, when summarizing
   * fails, or when the first message and the summary alone do not fit, the
   * history keeps its first message and its latest turns that fit instead.
   * Only a first message larger than half the budget is kept past it.
   *
   * Tokens are counted as the kept history stores them, with the ai module's
   * tokenizer for the default chat model. That is an estimate of what the
   * provider bills. Any failure keeps the history whole: the turn already
   * ended, and its response must not fail over the checkpoint.
   *
   * @param array $state
   *   The agent state as it is kept, trimmed by ::trimKeptHistory().
   * @param \Drupal\ai_agents\PluginBase\AiAgentEntityWrapper $agent
   *   The agent that ran the turn.
   * @param int $budget
   *   The number of tokens the kept history may hold.
   * @param array $prompt
   *   The decoded prompt.
   *
   * @return array
   *   The state to keep: as given when it is within the budget or compacting
   *   failed, otherwise with the compacted history.
   *
   * @see \Drupal\ai\Plugin\AiShortTermMemory\AgentMemorySummarizer
   * @see \Drupal\ai\Utility\ChatHistorySlicer
   */
  private function compactKeptHistory(array $state, AiAgentEntityWrapper $agent, int $budget, array $prompt): array {
    $history = $agent->getChatHistory();
    try {
      if (!$this->exceedsBudget($history, $budget)) {
        return $state;
      }
      $limit = intdiv($budget, 2);
      $summarized = $this->summarizeHistory($history, $agent, $prompt);
      $compacted = $summarized === NULL ? NULL : $this->sliceHistory($summarized, $limit);
      if ($compacted === NULL || $this->exceedsBudget($compacted, $limit)) {
        $compacted = $this->sliceHistory($history, $limit);
      }
      $agent->setChatHistory($compacted);
      $compacted_state = self::trimKeptHistory($agent->toArray());
    }
    catch (\Throwable $e) {
      $this->getLogger('canvas_ai')->warning('The kept chat history of conversation @id could not be compacted, so it was kept whole: @message', [
        '@id' => self::getConversationId($prompt),
        '@message' => $e->getMessage(),
      ]);
      return $state;
    }
    finally {
      // The turn's response is built from the agent after this.
      $agent->setChatHistory($history);
    }
    // Both refer to the tool calls by their position in the history, which
    // compacting changed. The kept tool loops carry their results as messages.
    unset($compacted_state['tool_results'], $compacted_state['agent_results']);
    return $compacted_state;
  }

  /**
   * Whether a chat history, as it is kept, holds more tokens than the budget.
   *
   * @param \Drupal\ai\OperationType\Chat\ChatMessage[] $history
   *   The chat history.
   * @param int $budget
   *   The number of tokens the history may hold.
   *
   * @return bool
   *   TRUE when the history holds more tokens than the budget.
   */
  private function exceedsBudget(array $history, int $budget): bool {
    $texts = \array_map(self::getKeptText(...), $history);
    // A token holds at least one byte, so a history with no more bytes than
    // the budget is within it, without loading the tokenizer's vocabulary.
    if (array_sum(\array_map('strlen', $texts)) <= $budget) {
      return FALSE;
    }
    return array_sum(\array_map($this->countTokens(...), $texts)) > $budget;
  }

  /**
   * Keeps the first message, any summary, and the latest turns that fit.
   *
   * @param \Drupal\ai\OperationType\Chat\ChatMessage[] $history
   *   The chat history.
   * @param int $limit
   *   The number of tokens the sliced history may hold.
   *
   * @return \Drupal\ai\OperationType\Chat\ChatMessage[]
   *   The first message, when it stands on its own, and the summary of the
   *   agent_memory_summarizer plugin that follows it, if any, followed by the
   *   latest turns that fit. A kept turn starts at its user message, so every
   *   kept answer and tool loop keeps the request it answers. No tool call is
   *   split from its results.
   */
  private function sliceHistory(array $history, int $limit): array {
    $history = array_values($history);
    $first = [];
    if ($history !== [] && ChatHistorySlicer::isStandalone($history[0])) {
      $first[] = array_shift($history);
    }
    // The summary stands for the turns before the kept tail.
    // @see \Drupal\ai\Plugin\AiShortTermMemory\AgentMemorySummarizer::doProcess()
    if ($history !== [] && $history[0]->getRole() === 'assistant' && str_starts_with($history[0]->getText(), '<SummaryOfConversation>')) {
      $first[] = array_shift($history);
    }
    foreach ($first as $message) {
      $limit -= $this->countTokens(self::getKeptText($message));
    }
    // Leave out the tool calls and results that cannot be sent to a provider.
    $rest = ChatHistorySlicer::sliceLastToolLoops($history, \count($history));
    // The kept tail starts right after the first message and the summary, or
    // at a user message.
    $start = \count($rest);
    for ($i = $start - 1; $i >= 0; $i--) {
      $limit -= $this->countTokens(self::getKeptText($rest[$i]));
      if ($limit < 0) {
        break;
      }
      if ($i === 0 || $rest[$i]->getRole() === 'user') {
        $start = $i;
      }
    }
    return [...$first, ...\array_slice($rest, $start)];
  }

  /**
   * Summarizes a chat history with the agent_memory_summarizer plugin.
   *
   * @param \Drupal\ai\OperationType\Chat\ChatMessage[] $history
   *   The chat history.
   * @param \Drupal\ai_agents\PluginBase\AiAgentEntityWrapper $agent
   *   The agent that ran the turn, whose system prompt and tools tell the
   *   summarizer what the history is about.
   * @param array $prompt
   *   The decoded prompt.
   *
   * @return \Drupal\ai\OperationType\Chat\ChatMessage[]|null
   *   The first message, the summary and the latest tool loops, or the
   *   history as given when the summarizer found nothing to summarize. NULL
   *   when no provider is set for chat with structured response, or
   *   summarizing failed.
   */
  private function summarizeHistory(array $history, AiAgentEntityWrapper $agent, array $prompt): ?array {
    $provider = $this->providerService->getDefaultProviderForOperationType('chat_with_structured_response');
    if (!\is_array($provider) || empty($provider['provider_id']) || empty($provider['model_id'])) {
      return NULL;
    }
    try {
      $memory = $this->shortTermMemoryManager->createInstance(self::HISTORY_SUMMARIZER);
      \assert($memory instanceof AiShortTermMemoryInterface);
      $system_prompt = (string) $agent->getSystemPrompt();
      $tools = array_values($agent->getFunctions()['normalized'] ?? []);
      $memory->process(self::getConversationId($prompt), 'canvas_ai', $history, $system_prompt, $tools, $history, $system_prompt, $tools, $prompt['request_id']);
      return $memory->getChatHistory();
    }
    catch (\Throwable $e) {
      $this->getLogger('canvas_ai')->warning('Summarizing the kept chat history of conversation @id failed, so its oldest messages were dropped instead: @message', [
        '@id' => self::getConversationId($prompt),
        '@message' => $e->getMessage(),
      ]);
      return NULL;
    }
  }

  /**
   * Counts the tokens of a text with the default chat model's tokenizer.
   *
   * @param string $text
   *   The text.
   *
   * @return int
   *   The number of tokens. The tokenizer falls back to the cl100k_base
   *   encoding for a model it does not know.
   */
  private function countTokens(string $text): int {
    $default = $this->providerService->getDefaultProviderForOperationType('chat');
    // Without a model, the tokenizer has no encoding and throws.
    $this->tokenizer->setModel(\is_array($default) ? (string) ($default['model_id'] ?? '') : '');
    return $this->tokenizer->countTokens($text);
  }

  /**
   * Returns the text a chat message is kept with, its tool calls included.
   *
   * @param \Drupal\ai\OperationType\Chat\ChatMessage $message
   *   The chat message.
   *
   * @return string
   *   The message's text as ::trimKeptHistory() keeps it, followed by its tool
   *   calls as JSON. Images are left out.
   */
  private static function getKeptText(ChatMessage $message): string {
    $kept = self::trimKeptHistory(['chat_history' => [$message->toArray()]])['chat_history'][0];
    return $kept['text'] . (empty($kept['tools']) ? '' : Json::encode($kept['tools']));
  }

  /**
   * Returns the transcript messages that came after a resumed turn.
   *
   * The checkpoint covers the first $message_count messages: the transcript
   * the resumed turn was sent with. The messages after those, up to the next
   * user message, are that turn's own narration and answer, which the
   * checkpoint holds as well. Everything from that user message on is not in
   * the checkpoint.
   *
   * @param array $messages
   *   The client transcript, without the new turn's user message.
   * @param int $message_count
   *   The number of transcript messages the resumed turn was sent with.
   *
   * @return array
   *   The messages from the first user message after the resumed turn's
   *   replies, or an empty array when there is none.
   */
  private static function getMessagesAfterTurn(array $messages, int $message_count): array {
    $after = \array_slice($messages, $message_count);
    foreach ($after as $index => $message) {
      if (($message['role'] ?? '') === 'user') {
        return \array_slice($after, $index);
      }
    }
    return [];
  }

  /**
   * Trims what only served the turn that ended from the kept history.
   *
   * The place_components and edit_components tools succeed with a verbose
   * message whose details — assigned UUIDs, predicted layout, applied
   * updates — only serve the turn the tool ran in, so the state a later
   * turn resumes keeps the success sentence alone. Failure results are
   * kept whole. The current layout block is removed from every user message:
   * the next turn's message carries the layout as it is then, so a resumed
   * history holds one layout, not one per turn.
   *
   * @param array $state
   *   The agent state, as written by its ::toArray().
   *
   * @return array
   *   The state, with each trimmed tool message carrying the sentence only
   *   and each user message without its current layout.
   */
  private static function trimKeptHistory(array $state): array {
    foreach ($state['chat_history'] ?? [] as $index => $message) {
      if ($message['role'] === 'user' && \is_string($message['text'] ?? NULL)) {
        $state['chat_history'][$index]['text'] = self::removeCurrentLayout($message['text']);
        continue;
      }
      if ($message['role'] !== 'tool') {
        continue;
      }
      foreach ([PlaceComponents::SUCCESS_MESSAGE, EditComponents::SUCCESS_MESSAGE] as $success_message) {
        if (\str_starts_with($message['text'], $success_message)) {
          $state['chat_history'][$index]['text'] = $success_message;
          break;
        }
      }
    }
    return $state;
  }

  /**
   * Drops the state of a turn that did not end cleanly.
   *
   * Both the turn's own state and the conversation's are removed: the next
   * turn seeds the agent from the client transcript, as the first turn of a
   * conversation does, rather than from a history that stops before the
   * failed turn.
   *
   * @param array $prompt
   *   The decoded prompt.
   */
  private function forgetTurn(array $prompt): void {
    $this->canvasAiTempStore->deleteStoredAgentState($prompt['request_id']);
    $conversation_id = self::getConversationId($prompt);
    if ($conversation_id !== '') {
      $this->canvasAiTempStore->deleteStoredConversationState($conversation_id);
    }
  }

  /**
   * Reads the conversation ID a request carries.
   *
   * The chat sends the same value with every turn of one chat session
   * and a new one when the chat is cleared. A request without one runs its
   * turn on its own: nothing is resumed and nothing is kept. Every provider
   * call of a request with one is tagged with CONVERSATION_TAG_PREFIX and the
   * ID.
   *
   * @param array $prompt
   *   The decoded prompt.
   *
   * @return string
   *   The conversation ID, or an empty string when the request sent none.
   */
  private static function getConversationId(array $prompt): string {
    $conversation_id = $prompt['conversation_id'] ?? '';
    return \is_string($conversation_id) ? $conversation_id : '';
  }

  /**
   * Reads the request ID of the turn the client last accepted.
   *
   * The chat sends it with every hop of a turn: the last turn whose
   * final hop landed, whose operations it applied, and which the user did not
   * stop. That turn's checkpoint is the one the new turn resumes. Only the
   * client knows whether a turn was accepted — a turn the user stopped may
   * still have ended on the server — so it is the client that names the
   * checkpoint, and a turn it never names is never resumed.
   *
   * @param array $prompt
   *   The decoded prompt.
   *
   * @return string
   *   The request ID, or an empty string when the client accepted no turn of
   *   this conversation yet, or sent none.
   */
  private static function getLastSuccessfulRequestId(array $prompt): string {
    $request_id = $prompt['last_successful_request_id'] ?? '';
    return \is_string($request_id) ? $request_id : '';
  }

  /**
   * Whether finished turns keep their agent state for the conversation.
   *
   * Off by default: the kept tool calls and results are sent to the model on
   * every later turn, so the site opts in on the Agents & Tools form.
   *
   * @see \Drupal\canvas_ai\Form\CanvasAiAgentSelectionForm
   */
  private function keepsToolCallsInHistory(): bool {
    return (bool) $this->config('canvas_ai.settings')->get('keep_tool_calls_in_history');
  }

  /**
   * Explains why the agent gave up on the turn.
   *
   * The agent returns JOB_NOT_SOLVABLE when it ran out of loops or when the
   * provider call failed. The first case shows the max-loops message, the
   * second the error the provider reported. Anything else in the chat history
   * is the narration of an earlier hop.
   *
   * @param \Drupal\ai_agents\PluginBase\AiAgentEntityWrapper $agent
   *   The agent that gave up.
   *
   * @return string
   *   The configured max-loops message, the provider error, or a generic
   *   failure message.
   *
   * @see \Drupal\ai_agents\PluginBase\AiAgentEntityWrapper::getMaxLoopsMessage()
   * @see \Drupal\ai_agents\PluginBase\AiAgentEntityWrapper::getLastError()
   */
  private static function getNotSolvableMessage(AiAgentEntityWrapper $agent): string {
    $entity = $agent->getAiAgentEntity();
    if ($agent->toArray()['looped'] > (int) $entity->get('max_loops')) {
      $message = (string) $entity->get('max_loops_message');
      return $message !== '' ? $message : 'I was unable to fully answer your question within the allowed number of processing steps. Please try rephrasing or narrowing your question.';
    }
    // getLastError() only exists since ai_agents 1.3.5.
    // @phpstan-ignore-next-line function.alreadyNarrowedType
    if (method_exists($agent, 'getLastError')) {
      $error = (string) $agent->getLastError();
      if ($error !== '') {
        return $error;
      }
    }
    return 'The request could not be completed. Please try again.';
  }

  /**
   * Provides extra context about the canvas UI to the active agent.
   *
   * Like generateVerboseContextForOrchestrator(), except it omits that method's
   * instructions forcing the model to generate a title and description, it
   * names the required props of the open code component, and outside a
   * canvas_page it adds that components cannot be placed or edited.
   *
   * @param array $prompt
   *   The decoded prompt.
   *
   * @return string
   *   The context string; the caller wraps it into the user message.
   *
   * @see \Drupal\canvas_ai\CanvasAiPageBuilderHelper::generateVerboseContextForOrchestrator()
   * @see \Drupal\canvas_ai\CanvasAiPageBuilderHelper::formatMessageWithContext()
   */
  private static function getAgentExtraContext(array $prompt): string {
    if (!empty($prompt['selected_component'])) {
      return CanvasAiPageBuilderHelper::describeOpenCodeComponent($prompt['selected_component'], Json::encode($prompt['selected_component_required_props'])) . self::NOT_PLACEABLE;
    }

    $entity_type = $prompt['entity_type'] ?? '';
    if ($entity_type === 'node') {
      return 'The user is currently working on a \'node\' entity.' . self::NOT_PLACEABLE;
    }

    if ($entity_type !== 'canvas_page') {
      return 'User has not created any entities.' . self::NOT_PLACEABLE;
    }

    $has_active_component = !empty($prompt['active_component_uuid'])
      && $prompt['active_component_uuid'] !== 'None';

    $base_message = 'The user is currently working on a canvas_page entity. ';
    $base_message .= $has_active_component
      ? 'User has selected a component in the page with uuid ' . $prompt['active_component_uuid'] . '. '
      : 'User has not selected any particular component from the page. ';

    $has_title = !empty($prompt['page_title']) && $prompt['page_title'] !== 'Untitled page';
    $base_message .= $has_title
      ? 'Page title: ' . $prompt['page_title'] . '. '
      : 'Page title is empty. ';
    $base_message .= !empty($prompt['page_description'])
      ? 'Page description: ' . $prompt['page_description']
      : 'Page description is empty.';

    return $base_message;
  }

  /**
   * Prints the current layout for the context block of a page agent's turn.
   *
   * Only the page agent on a Canvas page gets it. The layout is the one the
   * turn's first request sent, in the shape place_components accepts; tool
   * results tell the agent what changed during the turn.
   *
   * @param array $prompt
   *   The decoded prompt.
   * @param string $agent_id
   *   The ID of the agent running the turn.
   *
   * @return string
   *   The <current_layout> block, after a blank line, to append to the
   *   context, or an empty string.
   *
   * @see \Drupal\canvas_ai\CanvasAiPageBuilderHelper::printLayoutForAgent()
   */
  private function getCurrentLayoutContext(array $prompt, string $agent_id): string {
    if ($agent_id !== self::PAGE_AGENT_ID
      || !empty($prompt['selected_component'])
      || ($prompt['entity_type'] ?? '') !== 'canvas_page') {
      return '';
    }
    $layout = \is_array($prompt['current_layout'] ?? NULL) ? $prompt['current_layout'] : [];
    return self::CURRENT_LAYOUT_START . rtrim($this->canvasAiPageBuilderHelper->printLayoutForAgent($layout)) . self::CURRENT_LAYOUT_END;
  }

  /**
   * Removes the current layout block from a user message's context.
   *
   * The printed layout escapes line breaks inside values, so it holds neither
   * a blank line nor a closing tag that starts a line. The block therefore
   * ends at the first closing tag followed by the context's own, and starts at
   * the last opening tag before that. The page description precedes the block
   * and the user message follows the context, so an opening tag in the
   * description, or any tag in the user message, is left in place.
   *
   * @param string $text
   *   The text of a user message.
   *
   * @return string
   *   The text without the current layout block, or unchanged if it has none.
   *
   * @see \Drupal\canvas_ai\Controller\CanvasBuilder::getCurrentLayoutContext()
   */
  private static function removeCurrentLayout(string $text): string {
    $end = strpos($text, self::CURRENT_LAYOUT_END . "\n</context>");
    if ($end === FALSE) {
      return $text;
    }
    $start = strrpos(substr($text, 0, $end), self::CURRENT_LAYOUT_START);
    if ($start === FALSE) {
      return $text;
    }
    return substr($text, 0, $start) . substr($text, $end + strlen(self::CURRENT_LAYOUT_END));
  }

  /**
   * Whether the request edits a non-default translation of its entity.
   *
   * The client does not send a language. The layout API loads the entity it
   * saves in the negotiated content language, through its route's entity
   * parameter, so the entity is loaded the same way here. The AI tools then
   * refuse styles that the save would not keep.
   *
   * @param array $prompt
   *   The decoded prompt.
   *
   * @return bool
   *   TRUE when the entity named by `entity_type` and `entity_id` loads as a
   *   non-default translation.
   *
   * @see \Drupal\canvas_ai\AiResponseValidator::collectStyleViolations()
   */
  private function editsNonDefaultTranslation(array $prompt): bool {
    $entity_type_id = $prompt['entity_type'] ?? NULL;
    $entity_id = $prompt['entity_id'] ?? NULL;
    if (!\is_string($entity_type_id) || !\is_scalar($entity_id) || !$this->entityTypeManager()->hasDefinition($entity_type_id)) {
      return FALSE;
    }
    $entity = $this->entityRepository->getCanonical($entity_type_id, (string) $entity_id);
    return $entity instanceof FieldableEntityInterface && ApiLayoutController::isNonDefaultTranslation($entity);
  }

  /**
   * Builds the values the agent's system prompt tokens are replaced with.
   *
   * @param array $prompt
   *   The decoded prompt.
   *
   * @return array
   *   The token contexts.
   *
   * @see \Drupal\canvas_ai\Hook\CanvasAiHooks::canvas_ai_tokens()
   */
  private function buildTokenContexts(array $prompt): array {
    $selected_component = $prompt['selected_component'] ?? NULL;
    // The open code component and its required props reach the component
    // agent in the context block of the user message, so they are not passed.
    // @see ::getAgentExtraContext()
    $component_agent_dynamic_state = $this->canvasAiPageBuilderHelper->generateComponentAgentDynamicPromptSection([
      'json_api_module_status' => $this->moduleHandler()->moduleExists('jsonapi') ? 'enabled' : 'disabled',
      'menu_fetch_source' => $this->getMenuFetchSource(),
    ]);
    return [
      'entity_type' => $prompt['entity_type'] ?? NULL,
      'entity_id' => $prompt['entity_id'] ?? NULL,
      'selected_component' => $selected_component,
      'derived_proptypes' => Json::encode($prompt['derived_proptypes']),
      'page_title' => $prompt['page_title'] ?? NULL,
      'page_description' => $prompt['page_description'] ?? NULL,
      'active_component_uuid' => $prompt['active_component_uuid'] ?? 'None',
      'component_agent_dynamic_state' => $component_agent_dynamic_state,
      // JSON-encode so the libraries render as readable data in the system
      // prompt token rather than the string "Array".
      'custom_libraries' => Json::encode($this->canvasAiPageBuilderHelper->getSupportedLibraries()),
    ];
  }

  /**
   * Builds the response for a turn the agent is able to solve.
   *
   * @param \Drupal\ai_agents\PluginBase\AiAgentEntityWrapper $agent
   *   The agent that ran this hop.
   * @param string $job_id
   *   The job ID identifying the chat turn.
   * @param bool $should_continue
   *   Whether the turn continues after this hop.
   */
  private function buildSolvableResponse(AiAgentEntityWrapper $agent, string $job_id, bool $should_continue): JsonResponse {
    $response = [
      'status' => TRUE,
      'should_continue' => $should_continue,
    ];
    foreach ($agent->getToolResults(TRUE) as $tool) {
      if ($tool instanceof BuilderResponseFunctionCallInterface) {
        $structured_output = $tool->getStructuredOutput();
        // Combine canvas_page_data across every tool call in this hop.
        if (isset($response['canvas_page_data'], $structured_output['canvas_page_data'])) {
          $structured_output['canvas_page_data'] += $response['canvas_page_data'];
        }
        // Combine the edit_components updates per instance: a later call's
        // props add to an earlier call's, and its style selection, which
        // builds on the earlier one, replaces it.
        // @see \Drupal\canvas_ai\CanvasAiTempStore::getEditedStyleSelections()
        foreach ($structured_output['component_updates'] ?? [] as $uuid => $props) {
          $structured_output['component_updates'][$uuid] = $props + ($response['component_updates'][$uuid] ?? []);
        }
        foreach (['component_updates', 'component_style_updates'] as $key) {
          if (isset($response[$key], $structured_output[$key])) {
            $structured_output[$key] += $response[$key];
          }
        }
        $response = array_merge($response, $structured_output);
      }
    }
    // Only the final hop carries a message: the agent's answer to the user.
    if ($should_continue) {
      $response['progress'] = $this->getAiProgress($job_id);
    }
    else {
      // ai_agents 1.3.5 widened solve() to also return a streaming iterator,
      // see https://www.drupal.org/project/ai_agents/issues/3538174. This
      // controller never calls ::setStreaming(), and its response is JSON, so
      // a stream here would mean the agent was configured elsewhere: fail
      // loudly rather than serialize an iterator into the response.
      $message = $agent->solve();
      if ($message instanceof StreamedChatMessageIteratorInterface) {
        throw new \LogicException('Canvas AI agents does not support streaming.');
      }
      $response['message'] = $message;
      $response['progress'] = $this->getAiProgressWithoutAnswer($job_id, $message);
    }
    return new JsonResponse($this->canvasAiPageBuilderHelper->processCanvasPageFields($response));
  }

  /**
   * Builds the response for a turn that could not be run.
   *
   * @param string $message
   *   The message shown to the user.
   * @param string $job_id
   *   The job ID identifying the chat turn.
   */
  private function buildErrorResponse(string $message, string $job_id): JsonResponse {
    return new JsonResponse([
      'status' => FALSE,
      'message' => $message,
      'should_continue' => FALSE,
      'progress' => $this->getAiProgress($job_id),
    ]);
  }

  /**
   * Function to get the source for menu fetching.
   *
   * @return string
   *   The menu fetch source.
   */
  private function getMenuFetchSource(): string {
    if ($this->moduleHandler()->moduleExists('jsonapi_menu_items')) {
      $menuFetchSource = 'jsonapi_menu_items';
    }
    elseif ($this->config('system.feature_flags')->get('linkset_endpoint') === TRUE) {
      $menuFetchSource = 'linkset';
    }
    elseif ($this->currentUser()->hasPermission('administer site configuration')) {
      $menuFetchSource = 'linkset_not_configured';
    }
    else {
      $menuFetchSource = 'menu_fetching_functionality_not_available';
    }
    return $menuFetchSource;
  }

  /**
   * Returns the narration for the given request, without its final answer.
   *
   * @param string $request_id
   *   The request ID.
   * @param string $final_message
   *   The answer returned separately as `message`. The poller tracks every
   *   piece of text the agent generates, the answer included, so it is
   *   stripped here to keep the chat from showing it twice.
   *
   * @return string
   *   The generated status text.
   */
  private function getAiProgressWithoutAnswer(string $request_id, string $final_message): string {
    $progress = $this->getAiProgress($request_id);
    $position = strrpos($progress, $final_message);
    if ($final_message === '' || $position === FALSE) {
      return $progress;
    }
    return rtrim(substr($progress, 0, $position));
  }

  /**
   * Returns the progress narration for the given request.
   *
   * Each model response adds the text it generated. A response that calls
   * tools without generating text adds a fallback line per tool call instead,
   * so the user still sees what the agent is doing. A fallback line that
   * repeats the fallback line before it adds a count to that line instead,
   * for example "Adding Section and Heading (2)".
   *
   * @param string $request_id
   *   The request ID.
   *
   * @return string
   *   The progress lines, separated by blank lines.
   *
   * @see \Drupal\ai_agents\EventSubscriber\AgentStatusSubscriber::onAgentRespondedExecution()
   */
  private function getAiProgress(string $request_id): string {
    $items = $this->poller->getLatestStatusUpdates($request_id)->getItems();
    // The items of one response share its time and agent runner ID.
    $narrated_responses = [];
    foreach ($items as $item) {
      if ($item instanceof TextGenerated && \trim($item->getGeneratedText()) !== '') {
        $narrated_responses[] = [$item->getTime(), $item->getAgentRunnerId()];
      }
    }
    $lines = [];
    $repeated_line = NULL;
    $repeats = 0;
    foreach ($items as $item) {
      if ($item instanceof TextGenerated && \trim($item->getGeneratedText()) !== '') {
        $lines[] = $item->getGeneratedText();
        $repeated_line = NULL;
      }
      elseif ($item instanceof ToolSelected && !\in_array([$item->getTime(), $item->getAgentRunnerId()], $narrated_responses, TRUE)) {
        $line = $this->getToolFallbackLine($item);
        if ($line === NULL) {
          continue;
        }
        if ($line === $repeated_line) {
          // Replace the previous line with the same line and its repeat count.
          $repeats++;
          $lines[\array_key_last($lines)] = \sprintf('%s (%d)', $line, $repeats);
          continue;
        }
        $lines[] = $line;
        $repeated_line = $line;
        $repeats = 1;
      }
    }
    return \implode("\n\n", $lines);
  }

  /**
   * Describes a tool call the agent made without narrating it.
   *
   * @param \Drupal\ai_agents\Service\AgentStatus\UpdateItems\ToolSelected $item
   *   The tool call.
   *
   * @return string|null
   *   The progress line, or NULL when the components a place_components or
   *   edit_components call names cannot be read.
   *
   * @see \Drupal\canvas_ai\Plugin\AiFunctionCall\PlaceComponents
   * @see \Drupal\canvas_ai\Plugin\AiFunctionCall\EditComponents
   * @see \Drupal\canvas_ai\Plugin\AiFunctionCall\GetComponentDetails
   */
  private function getToolFallbackLine(ToolSelected $item): ?string {
    $arguments = Json::decode($item->getToolInput());
    $arguments = \is_array($arguments) ? $arguments : [];
    $feedback_message = $item->getToolFeedbackMessage();
    return match ($item->getToolName()) {
      'place_components' => $this->getPlaceComponentsLine($arguments),
      'edit_components' => $this->getEditComponentsLine($arguments),
      'get_component_details' => 'Checking available components',
      default => $feedback_message !== '' ? $feedback_message : 'Using tool: ' . $item->getToolName(),
    };
  }

  /**
   * Describes a place_components call by the components it places.
   *
   * The names are the labels of the placed components.
   *
   * @param array $arguments
   *   The decoded tool call arguments.
   *
   * @return string|null
   *   The progress line, or NULL when a components value does not parse, names
   *   no component, or names a component that does not exist.
   */
  private function getPlaceComponentsLine(array $arguments): ?string {
    $component_ids = ToolProgressHelper::componentIdsFromOperations($arguments['operations'] ?? NULL);
    if (!$component_ids) {
      return NULL;
    }
    [$component_ids, $has_more] = ToolProgressHelper::firstTwoDistinct($component_ids);
    $components = $this->entityTypeManager()->getStorage(Component::ENTITY_TYPE_ID)->loadMultiple($component_ids);
    if (\count($components) !== \count($component_ids)) {
      return NULL;
    }
    $labels = \array_map(static fn (string $component_id): string => (string) $components[$component_id]->label(), $component_ids);
    return ToolProgressHelper::format('Adding', $labels, $has_more);
  }

  /**
   * Describes an edit_components call by the labels of the components it edits.
   *
   * UUIDs that are not on the page are skipped.
   *
   * @param array $arguments
   *   The decoded tool call arguments.
   *
   * @return string|null
   *   The progress line, or NULL when no edited component is on the page.
   */
  private function getEditComponentsLine(array $arguments): ?string {
    $edits = $arguments['component_edits'] ?? NULL;
    if (!\is_array($edits)) {
      return NULL;
    }
    $layout = Json::decode($this->canvasAiTempStore->getCurrentLayout() ?? '');
    $components_by_uuid = $this->canvasAiPageBuilderHelper->getComponentsByUuid(\is_array($layout) ? $layout : []);
    $component_ids = [];
    foreach ($edits as $edit) {
      $uuid = \is_array($edit) ? ($edit['component_uuid'] ?? NULL) : NULL;
      if (\is_string($uuid) && isset($components_by_uuid[$uuid])) {
        $component_ids[] = $components_by_uuid[$uuid]['component_id'];
      }
    }
    $components = $this->entityTypeManager()->getStorage(Component::ENTITY_TYPE_ID)->loadMultiple(\array_unique($component_ids));
    $labels = [];
    foreach ($component_ids as $component_id) {
      if (isset($components[$component_id])) {
        $labels[] = (string) $components[$component_id]->label();
      }
    }
    [$labels, $has_more] = ToolProgressHelper::firstTwoDistinct($labels);
    return $labels === [] ? NULL : ToolProgressHelper::format('Editing', $labels, $has_more);
  }

}
