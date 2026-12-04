import { useMemo } from 'react';
import { Provider } from 'react-redux';
import { fn } from 'storybook/test';
import { configureStore } from '@reduxjs/toolkit';

import { ReviewChangesView } from '@/features/review/ReviewChangesView';
import { uiSliceReducer } from '@/features/ui/uiSlice';
import { PageVersionComparisonView } from '@/features/versionComparison/PageVersionComparisonView';

import type React from 'react';
import type { Meta, StoryObj } from '@storybook/react';

const oldPageHtml = `
  <!doctype html>
  <html>
    <head>
      <style>
        body { margin: 0; font-family: Inter, system-ui, sans-serif; color: #070b18; }
        main { padding: 56px 72px; }
        .eyebrow { color: #255ee8; font-weight: 700; margin-bottom: 12px; }
        h1 { margin: 0 0 32px; font-size: 32px; line-height: 1.1; }
        .card { width: 430px; padding: 28px; border-radius: 8px; background: #eef2f7; }
        .icon { width: 34px; height: 34px; border-radius: 10px; background: #2563eb; color: #fff; display: grid; place-items: center; margin-bottom: 18px; }
        h2 { margin: 0 0 12px; font-size: 16px; }
        p { margin: 0; color: #111827; font-size: 14px; line-height: 1.55; }
      </style>
    </head>
    <body>
      <main>
        <div class="eyebrow">Services</div>
        <h1>Our service offerings</h1>
        <section class="card">
          <div class="icon">✓</div>
          <h2>Feature or benefit</h2>
          <p>Help people become familiar with the organization and its offerings.</p>
        </section>
      </main>
    </body>
  </html>
`;

const newPageHtml = `
  <!doctype html>
  <html>
    <head>
      <style>
        body { margin: 0; font-family: Inter, system-ui, sans-serif; color: #070b18; }
        main { padding: 56px 72px; }
        .eyebrow { color: #255ee8; font-weight: 700; margin-bottom: 12px; }
        h1 { margin: 0 0 32px; font-size: 32px; line-height: 1.1; }
        .card { width: 430px; padding: 28px; border-radius: 8px; background: #eef2f7; }
        .icon { width: 34px; height: 34px; border-radius: 10px; background: #2563eb; color: #fff; display: grid; place-items: center; margin-bottom: 18px; }
        h2 { margin: 0 0 12px; font-size: 16px; }
        p { margin: 0; color: #111827; font-size: 14px; line-height: 1.55; }
      </style>
    </head>
    <body>
      <main>
        <div class="eyebrow">Featured services</div>
        <h1>What we offer.</h1>
        <section class="card">
          <div class="icon">✓</div>
          <h2>Feature or benefit</h2>
          <p>Help people become familiar with the organization and its offerings.</p>
        </section>
      </main>
    </body>
  </html>
`;

const oldVersion = {
  html: oldPageHtml,
  updated: 'Updated 8/19/26 at 12:01 PM',
};

const newVersion = {
  html: newPageHtml,
  updated: 'Updated 8/20/26 at 8:10 PM',
  changed: true,
};

const createStoryStore = () =>
  configureStore({
    reducer: {
      ui: uiSliceReducer,
    },
  });

const StoryFrame = ({ children }: { children: React.ReactNode }) => {
  const store = useMemo(() => createStoryStore(), []);

  return (
    <Provider store={store}>
      <div style={{ width: '100%', height: '760px', background: '#fff' }}>
        {children}
      </div>
    </Provider>
  );
};

const onPrevious = fn().mockName('onPrevious');
const onNext = fn().mockName('onNext');
const onDone = fn().mockName('onDone');
const onDiscard = fn().mockName('onDiscard');
const onBack = fn().mockName('onBack');
const onNewEditClick = fn().mockName('onNewEditClick');
const onPublishedPreviewClick = fn().mockName('onPublishedPreviewClick');
const onNewPreviewClick = fn().mockName('onNewPreviewClick');

const ReviewComparison = () => (
  <PageVersionComparisonView
    entityType="canvas_page"
    entityId="1"
    publishedVersion={oldVersion}
    newVersion={newVersion}
    publishedVersionTitle="Published version"
    newVersionTitle="New version"
    onPublishedPreviewClick={onPublishedPreviewClick}
    onNewPreviewClick={onNewPreviewClick}
    onNewEditClick={onNewEditClick}
  />
);

const meta = {
  title: 'Features/Review Changes/Page Comparison',
  component: ReviewChangesView,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'Compares the published and the new version of each changed Page. Publishing covers the whole workspace, so it stays in the publish panel; "Done" returns there.',
      },
    },
  },
  args: {
    label: 'Homepage',
    comparison: <ReviewComparison />,
    onBack,
    reviewIndex: 0,
    reviewTotal: 3,
    isDiscarding: false,
    onDiscard,
    onNext,
    onDone,
  },
  argTypes: {
    comparison: {
      control: false,
      description: 'Page version comparison content.',
    },
  },
  render: (args) => (
    <StoryFrame>
      <ReviewChangesView {...args} />
    </StoryFrame>
  ),
} satisfies Meta<typeof ReviewChangesView>;

export default meta;

type Story = StoryObj<typeof meta>;

export const FirstPage: Story = {};

export const LastPage: Story = {
  args: {
    reviewIndex: 2,
    onPrevious,
    onNext: undefined,
  },
};
