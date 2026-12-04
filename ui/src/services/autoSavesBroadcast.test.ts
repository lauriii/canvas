import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AUTO_SAVES_CHANNEL_NAME,
  notifyAutoSavesChanged,
  onAutoSavesChangedInOtherTab,
} from '@/services/autoSavesBroadcast';

const flushMessages = () => new Promise((resolve) => setTimeout(resolve, 20));

describe('autoSavesBroadcast', () => {
  // Stands in for another tab of the browser.
  const otherTab = new BroadcastChannel(AUTO_SAVES_CHANNEL_NAME);
  afterEach(() => {
    otherTab.onmessage = null;
  });

  it('tells other tabs that auto-saves changed', async () => {
    const received = vi.fn();
    otherTab.onmessage = received;
    notifyAutoSavesChanged();
    await flushMessages();
    expect(received).toHaveBeenCalledTimes(1);
  });

  it('calls listeners for changes in other tabs only', async () => {
    const listener = vi.fn();
    const removeListener = onAutoSavesChangedInOtherTab(listener);

    notifyAutoSavesChanged();
    await flushMessages();
    expect(listener).not.toHaveBeenCalled();

    otherTab.postMessage('changed');
    await flushMessages();
    expect(listener).toHaveBeenCalledTimes(1);

    removeListener();
    otherTab.postMessage('changed');
    await flushMessages();
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
