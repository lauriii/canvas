<?php

namespace Drupal\canvas_ai;

use Drupal\Core\TempStore\PrivateTempStore;
use Drupal\Core\TempStore\PrivateTempStoreFactory;

/**
 * Holds the state Canvas AI keeps for the current user.
 *
 * The page layout the client sends with a request, and whether the request
 * edits a translation, live on this service only for that request: the
 * service is shared per request, so they cannot reach another request, page
 * or browser tab. The agent and conversation state that later requests
 * resume stays in the private tempstore.
 */
class CanvasAiTempStore {

  /**
   * The current request's page layout as JSON, or NULL when it sent none.
   */
  private ?string $currentLayout = NULL;

  /**
   * Whether the current request edits a non-default translation.
   */
  private bool $editsTranslation = FALSE;

  /**
   * The style selections edit_components set during the current request.
   *
   * Keyed by component instance UUID.
   *
   * @var array<string, array>
   */
  private array $editedStyleSelections = [];

  /**
   * Key prefix for the serialized agent state, keyed by job ID.
   *
   * Keeps the client-supplied job IDs in a key space of their own, so they
   * cannot collide with the other keys in this collection.
   */
  private const AGENT_STATE_KEY_PREFIX = 'agent_state_';

  /**
   * Key prefix for the checkpoints a conversation's next turn resumes from.
   *
   * Keyed by the client-supplied conversation ID, in a key space of its own
   * for the same reason as AGENT_STATE_KEY_PREFIX. The entry holds at most
   * two checkpoints, keyed by request ID: the one the last turn resumed from
   * and the one it wrote.
   */
  private const CONVERSATION_STATE_KEY_PREFIX = 'conversation_state_';

  /**
   * The private tempstore object.
   *
   * @var \Drupal\Core\TempStore\PrivateTempStore
   */
  protected PrivateTempStore $tempStore;

  /**
   * Constructs a new CanvasAiTempStore object.
   *
   * @param \Drupal\Core\TempStore\PrivateTempStoreFactory $tempStoreFactory
   *   The tempstore factory.
   */
  public function __construct(
    PrivateTempStoreFactory $tempStoreFactory,
  ) {
    $this->tempStore = $tempStoreFactory->get('canvas_ai');
  }

  /**
   * Sets the page layout the current request sent.
   *
   * This also forgets the style selections an earlier request edited.
   *
   * @param string|null $json
   *   The layout as JSON, or NULL when the request sent no layout.
   *
   * @see \Drupal\canvas_ai\Plugin\AiFunctionCall\GetCurrentLayout
   */
  public function setCurrentLayout(?string $json): void {
    $this->currentLayout = $json;
    $this->editedStyleSelections = [];
  }

  /**
   * Gets the page layout the current request sent.
   *
   * @return string|null
   *   The layout as JSON, or NULL when the request sent no layout.
   */
  public function getCurrentLayout(): ?string {
    return $this->currentLayout;
  }

  /**
   * Sets whether the current request edits a non-default translation.
   *
   * @param bool $edits_translation
   *   TRUE when the entity the request edits is a non-default translation.
   *
   * @see \Drupal\canvas_ai\AiResponseValidator::collectStyleViolations()
   */
  public function setEditsTranslation(bool $edits_translation): void {
    $this->editsTranslation = $edits_translation;
  }

  /**
   * Whether the current request edits a non-default translation.
   */
  public function editsTranslation(): bool {
    return $this->editsTranslation;
  }

  /**
   * Records the style selections edit_components set in the current request.
   *
   * The current layout holds the selections the request started with, so a
   * later edit_components call of the same request builds on these instead.
   *
   * @param array<string, array> $selections
   *   The full selection after the edit, keyed by component instance UUID.
   *
   * @see \Drupal\canvas_ai\Plugin\AiFunctionCall\EditComponents::execute()
   */
  public function addEditedStyleSelections(array $selections): void {
    $this->editedStyleSelections = $selections + $this->editedStyleSelections;
  }

  /**
   * Gets the style selections edit_components set in the current request.
   *
   * @return array<string, array>
   *   The full selection after the last edit, keyed by component instance
   *   UUID. Instances whose styles no edit changed are absent.
   */
  public function getEditedStyleSelections(): array {
    return $this->editedStyleSelections;
  }

  /**
   * Sets the data in the tempstore.
   *
   * @param string $key
   *   The key for storing data.
   * @param string $data
   *   The data to store in the tempstore.
   *
   * @throws \Drupal\Core\TempStore\TempStoreException
   */
  public function setData(string $key, string $data): void {
    $this->tempStore->set($key, $data);
  }

  /**
   * Gets the data from the tempstore.
   *
   * @param string $key
   *   The key to retrieve data for.
   *
   * @return string|null
   *   The data, or NULL if not set.
   */
  public function getData(string $key): ?string {
    return $this->tempStore->get($key);
  }

  /**
   * Removes specific data from the tempstore.
   *
   * @param string $key
   *   The key to remove data for.
   *
   * @throws \Drupal\Core\TempStore\TempStoreException
   */
  public function deleteData(string $key): void {
    $this->tempStore->delete($key);
  }

  /**
   * Gets the agent state a paused chat turn parked.
   *
   * @param string $job_id
   *   The job ID identifying the chat turn.
   *
   * @return array{agent_id: string, state: array}|null
   *   The ID of the agent that parked the state and the state as written by
   *   its ::toArray(), or NULL when the turn is not paused.
   */
  public function getStoredAgentState(string $job_id): ?array {
    $record = $this->tempStore->get(self::AGENT_STATE_KEY_PREFIX . $job_id);
    if (!isset($record['agent_id'], $record['state'])) {
      return NULL;
    }
    return ['agent_id' => $record['agent_id'], 'state' => $record['state']];
  }

  /**
   * Stores the agent state of a paused chat turn.
   *
   * @param string $job_id
   *   The job ID identifying the chat turn.
   * @param string $agent_id
   *   The ID of the agent that parked the state. Only that agent can resume
   *   it: the state carries its chat history.
   * @param array $state
   *   The state, as returned by the agent's ::toArray().
   *
   * @throws \Drupal\Core\TempStore\TempStoreException
   */
  public function setStoredAgentState(string $job_id, string $agent_id, array $state): void {
    $this->tempStore->set(self::AGENT_STATE_KEY_PREFIX . $job_id, [
      'agent_id' => $agent_id,
      'state' => $state,
    ]);
  }

  /**
   * Removes the serialized agent state for a chat turn.
   *
   * @param string $job_id
   *   The job ID identifying the chat turn.
   *
   * @throws \Drupal\Core\TempStore\TempStoreException
   */
  public function deleteStoredAgentState(string $job_id): void {
    $this->tempStore->delete(self::AGENT_STATE_KEY_PREFIX . $job_id);
  }

  /**
   * Gets the checkpoint a conversation's next turn resumes from.
   *
   * @param string $conversation_id
   *   The conversation ID identifying the chat session.
   * @param string $request_id
   *   The request ID of the turn whose checkpoint to resume: the turn the
   *   client last accepted.
   *
   * @return array{agent_id: string, state: array, message_count: int}|null
   *   The ID of the agent that ran that turn, the state as written by its
   *   ::toArray() and the number of client transcript messages the turn was
   *   sent with, or NULL when the conversation holds no checkpoint for it.
   */
  public function getStoredConversationState(string $conversation_id, string $request_id): ?array {
    $record = $this->getConversationCheckpoints($conversation_id)[$request_id] ?? NULL;
    if (!isset($record['agent_id'], $record['state'])) {
      return NULL;
    }
    return [
      'agent_id' => $record['agent_id'],
      'state' => $record['state'],
      'message_count' => $record['message_count'],
    ];
  }

  /**
   * Stores the checkpoint a turn ended with, for the conversation's next turn.
   *
   * The conversation keeps two checkpoints at most: the one this turn resumed
   * from, which stays for as long as the client still names it, and this
   * turn's own. Every other checkpoint is dropped. A turn the user stopped
   * may still end on the server and write its checkpoint here; the client
   * never names that turn, so the checkpoint is never resumed and goes on
   * the next write.
   *
   * @param string $conversation_id
   *   The conversation ID identifying the chat session.
   * @param string $request_id
   *   The request ID of the turn that wrote the state.
   * @param string $agent_id
   *   The ID of the agent that ran the turn. Only that agent resumes the
   *   state: the history describes work the others never did.
   * @param array $state
   *   The state, as returned by the agent's ::toArray().
   * @param int $message_count
   *   The number of client transcript messages the turn was sent with, its own
   *   user message included. The state already holds these, so a turn that
   *   resumes it only adds the transcript messages that came after them.
   * @param string $resumed_request_id
   *   The request ID of the turn this turn resumed from, or an empty string
   *   when it started from the client transcript.
   *
   * @throws \Drupal\Core\TempStore\TempStoreException
   */
  public function setStoredConversationState(string $conversation_id, string $request_id, string $agent_id, array $state, int $message_count, string $resumed_request_id = ''): void {
    $checkpoints = $this->getConversationCheckpoints($conversation_id);
    $stored = [
      $request_id => [
        'agent_id' => $agent_id,
        'state' => $state,
        'message_count' => $message_count,
      ],
    ];
    if ($resumed_request_id !== $request_id && isset($checkpoints[$resumed_request_id])) {
      $stored[$resumed_request_id] = $checkpoints[$resumed_request_id];
    }
    $this->tempStore->set(self::CONVERSATION_STATE_KEY_PREFIX . $conversation_id, $stored);
  }

  /**
   * Removes every checkpoint a conversation holds.
   *
   * @param string $conversation_id
   *   The conversation ID identifying the chat session.
   *
   * @throws \Drupal\Core\TempStore\TempStoreException
   */
  public function deleteStoredConversationState(string $conversation_id): void {
    $this->tempStore->delete(self::CONVERSATION_STATE_KEY_PREFIX . $conversation_id);
  }

  /**
   * Reads the checkpoints a conversation holds, keyed by request ID.
   *
   * @param string $conversation_id
   *   The conversation ID identifying the chat session.
   *
   * @return array<string, array>
   *   The checkpoints, empty when the conversation holds none.
   */
  private function getConversationCheckpoints(string $conversation_id): array {
    $record = $this->tempStore->get(self::CONVERSATION_STATE_KEY_PREFIX . $conversation_id);
    return \is_array($record) ? $record : [];
  }

}
