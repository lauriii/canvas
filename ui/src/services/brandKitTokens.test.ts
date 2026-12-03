import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureStore } from '@reduxjs/toolkit';

import { BRAND_KIT_ID } from '@/features/brandKit/constants';
import { brandKitApi } from '@/services/brandKit';

import type { BrandKit, BrandKitThemeToken } from '@/types/CodeComponent';

const token: BrandKitThemeToken = {
  path: 'spacing.md',
  reference: '{spacing.md}',
  cssVariable: '--spacing-md',
  name: 'md',
  description: null,
  provider: { type: 'theme', name: 'olivero', label: 'Olivero' },
  groupPath: ['spacing'],
  editable: true,
  overridden: false,
  resettable: false,
  reason: null,
  type: 'dimension',
  value: { value: 16, unit: 'px' },
  declaredValue: { value: 16, unit: 'px' },
  siteDefined: false,
  isNew: false,
  draft: null,
};

/** Settles the held stage requests, oldest first. */
let pending: ((ok: boolean) => void)[] = [];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

beforeEach(() => {
  pending = [];
  vi.stubGlobal(
    'fetch',
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      if (request.url.includes('session/token')) {
        return new Response('csrf', { status: 200 });
      }
      if (request.method === 'GET') {
        return json({
          id: BRAND_KIT_ID,
          label: 'Global',
          fonts: null,
          colors: [],
          themeTokens: [token],
        } as unknown as BrandKit);
      }
      const body = await request.json();
      const value = body.data.actions[0].input.value;
      // Each stage is held, so a test decides the order replies arrive in.
      return new Promise<Response>((resolve) => {
        pending.push((ok) =>
          resolve(
            ok ? json({ draft: { value } }) : json({ errors: ['No'] }, 422),
          ),
        );
      });
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const setup = async () => {
  const store = configureStore({
    reducer: {
      [brandKitApi.reducerPath]: brandKitApi.reducer,
      configuration: () => ({ baseUrl: 'http://localhost/' }),
      publishReview: () => ({ autoSavesHash: {} }),
    },
    middleware: (getDefaultMiddleware) =>
      getDefaultMiddleware().concat(brandKitApi.middleware),
  });
  await store.dispatch(
    brandKitApi.endpoints.getBrandKit.initiate(BRAND_KIT_ID),
  );
  await flush();
  const draft = () =>
    brandKitApi.endpoints.getBrandKit.select(BRAND_KIT_ID)(store.getState())
      .data?.themeTokens?.[0].draft;
  const stage = (px: number) =>
    store.dispatch(
      brandKitApi.endpoints.stageThemeToken.initiate({
        token,
        value: { value: px, unit: 'px' },
      }),
    );
  return { draft, stage };
};

describe('stageThemeToken', () => {
  it('never lets an older reply replace a newer edit', async () => {
    const { draft, stage } = await setup();
    stage(20);
    await flush();
    stage(24);
    await flush();
    expect(draft()).toEqual({ value: { value: 24, unit: 'px' } });
    // The newer reply first, then the older one.
    pending[1](true);
    await flush();
    pending[0](true);
    await flush();
    expect(draft()).toEqual({ value: { value: 24, unit: 'px' } });
  });

  it('undoes a failed edit only while it is the latest', async () => {
    const { draft, stage } = await setup();
    stage(20);
    await flush();
    pending[0](false);
    await flush();
    expect(draft()).toBeNull();
  });
});
