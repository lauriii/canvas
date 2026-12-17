import { Provider } from 'react-redux';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

import { makeStore } from '@/app/store';
import { initialState as configurationInitialState } from '@/features/configuration/configurationSlice';
import {
  useIconPacksForResolution,
  useOfferedIconPacks,
} from '@/services/icons';

const pack = (id: string, offered: boolean) => ({
  id,
  label: id,
  description: '',
  iconCount: 0,
  icons: [],
  offered,
});

// The listing includes every installed pack; the allow-list leaves
// `disallowed` out.
const stubFetch = () => {
  const fetchMock = vi.fn(async () =>
    Response.json({
      packs: {
        allowed: pack('allowed', true),
        disallowed: pack('disallowed', false),
      },
    }),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

const renderBothHooks = () => {
  // Requests need an absolute URL outside a browser.
  const store = makeStore({
    configuration: { ...configurationInitialState, baseUrl: 'http://test/' },
  });
  return renderHook(
    () => ({
      resolution: useIconPacksForResolution(),
      offered: useOfferedIconPacks(),
    }),
    {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    },
  );
};

const packIds = (packs: { id: string }[] | undefined) =>
  packs?.map((pack) => pack.id);

describe('icon pack hooks', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('resolves against every installed pack, and offers only the allowed ones', async () => {
    const fetchMock = stubFetch();
    const { result } = renderBothHooks();
    await waitFor(() =>
      expect(packIds(result.current.resolution)).toEqual([
        'allowed',
        'disallowed',
      ]),
    );
    expect(packIds(result.current.offered)).toEqual(['allowed']);
    // Both hooks share one cached request.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
