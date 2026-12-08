import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import AiPanel from '@/components/aiExtension/AiPanel';

vi.mock('@/components/aiExtension/AiWizard', () => ({
  default: () => <div>AI wizard</div>,
}));

vi.mock('@/components/aiExtension/AiWizardLegacy', () => ({
  default: () => <div>AI wizard legacy</div>,
}));

// Hoisted because store modules read the settings when they are imported.
const getCanvasSettingsMock = vi.hoisted(() =>
  vi.fn<() => Record<string, unknown>>(() => ({ devMode: true })),
);

vi.mock('@/utils/drupal-globals', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/drupal-globals')>()),
  getDrupal: () => ({}),
  getBaseUrl: () => '/',
  getCanvasSettings: () => getCanvasSettingsMock(),
  getCanvasPermissions: () => ({}),
  getCanvasModuleBaseUrl: () => '/modules/contrib/canvas',
  getDrupalSettings: () => ({}),
  setCanvasDrupalSetting: () => undefined,
}));

describe('AiPanel', () => {
  it.each([
    [{}, 'AI wizard', 'AI wizard legacy'],
    [{ devMode: true }, 'AI wizard', 'AI wizard legacy'],
    [{ devMode: true, aiLegacyMode: true }, 'AI wizard legacy', 'AI wizard'],
    [
      { devMode: true, aiDevMode: true, aiLegacyMode: true },
      'AI wizard legacy',
      'AI wizard',
    ],
  ])(
    'renders the AI chat that matches aiLegacyMode (%o)',
    (settings, expected, unexpected) => {
      getCanvasSettingsMock.mockReturnValue(settings);
      const store = makeStore({
        primaryPanel: {
          activePanel: '',
          isHidden: false,
          aiPanelOpen: true,
          manageLibraryTab: null,
        },
      });

      render(
        <AppWrapper store={store} location="/" path="/">
          <AiPanel />
        </AppWrapper>,
      );

      expect(screen.getByText(expected)).toBeInTheDocument();
      expect(screen.queryByText(unexpected)).not.toBeInTheDocument();
    },
  );
});
