/**
 * @file
 *
 * Tells the other tabs of this browser that auto-saves changed.
 *
 * A message from this tab is not delivered back to it: the same channel object
 * sends and receives, and a channel does not receive its own messages.
 */

export const AUTO_SAVES_CHANNEL_NAME = 'canvas-auto-saves';

let channel: BroadcastChannel | null = null;

const getChannel = (): BroadcastChannel | null => {
  if (!channel && typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel(AUTO_SAVES_CHANNEL_NAME);
  }
  return channel;
};

export const notifyAutoSavesChanged = (): void => {
  getChannel()?.postMessage('changed');
};

/**
 * Calls the listener when another tab changes auto-saves.
 *
 * @returns
 *   A function that removes the listener.
 */
export const onAutoSavesChangedInOtherTab = (
  listener: () => void,
): (() => void) => {
  const autoSavesChannel = getChannel();
  autoSavesChannel?.addEventListener('message', listener);
  return () => autoSavesChannel?.removeEventListener('message', listener);
};
