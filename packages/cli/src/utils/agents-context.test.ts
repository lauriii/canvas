import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getConfig, setConfig } from '../config';
import {
  formatAgentsContextProviders,
  pullAgentsContext,
} from './agents-context';
import { TRANSFORMS_ABOUT } from './agents-context-providers/content-templates';

import type { ApiService } from '../services/api';

describe('pullAgentsContext', () => {
  let tmpDir: string;
  let originalComponentDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agents-context-'));
    originalComponentDir = getConfig().componentDir;
  });

  afterEach(async () => {
    setConfig({ componentDir: originalComponentDir });
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('lists providers without content-templates aliases', () => {
    const command = new Command()
      .name('agents-context')
      .argument('[provider]', 'Context provider to execute')
      .option('--all', 'Execute all default context providers');
    const output = formatAgentsContextProviders(command);

    expect(output).toContain('Available context providers:');
    expect(output).toMatch(
      /content-templates\s+Writes prop source suggestions, the transforms offered for props and entity view modes\./,
    );
    expect(output).toContain(
      'content-entity-reference-expressions (cer-expressions)',
    );
    expect(output).toContain('content-entity-reference-preview (cer-preview)');
    expect(output).toMatch(
      /Prints resolved content-entity-reference prop preview values for one component\.\n\s{10,}Usage: canvas agents-context cer-preview <component-id>/,
    );
    expect(output).not.toContain('aliases: cer-expressions');
    expect(output).not.toContain('aliases: prop-sources, view-modes');
  });

  it('requires a provider or explicit all-provider run', async () => {
    await expect(pullAgentsContext({} as ApiService, tmpDir)).rejects.toThrow(
      'Specify an agents context provider or use --all.',
    );
  });

  it('reports generated context file paths relative to the project root', async () => {
    const titleSource = {
      sourceType: 'entity-field',
      expression: 'ℹ︎␜entity:node:article␝title␞␟value',
    };
    const altSource = {
      sourceType: 'entity-field',
      expression: 'ℹ︎␜entity:node:article␝field_image␞␟alt',
    };
    const linkTemplate = {
      sourceType: 'static:field_item:link',
      value: null,
      expression: 'ℹ︎link␟url',
    };
    const apiService = {
      listComponents: vi.fn(async () => ({ hero: {} })),
      listViewModes: vi.fn(async () => ({
        node: {
          article: {
            default: {
              label: 'Default',
              hasTemplate: false,
            },
          },
        },
      })),
      // The suggestions are in `props`. An adapter suggestion has no source:
      // its input slots refer to the candidates in the rest of the response.
      fetchPropSourceSuggestions: vi.fn(async () => ({
        props: {
          title: [
            { id: 'a', label: 'Title', source: titleSource },
            {
              label: 'Image',
              items: [
                { id: 'b', label: 'Alternative text', source: altSource },
              ],
            },
            {
              id: 'c',
              label: 'Fallback',
              adapter: {
                id: 'fallback',
                inputs: [
                  {
                    name: 'value',
                    required: true,
                    mirrorsOutput: true,
                    schema: { type: 'string' },
                    candidates: 's1',
                    static: null,
                  },
                  {
                    repeat: 2,
                    inputs: [
                      {
                        name: 'default_1',
                        required: false,
                        mirrorsOutput: true,
                        schema: { type: 'string' },
                        candidates: null,
                        static: 't1',
                      },
                    ],
                  },
                ],
              },
            },
          ],
          image: [],
        },
        candidates: {
          a: { label: 'Title', source: titleSource },
          unused: { label: 'Alternative text', source: altSource },
        },
        candidateSets: { s1: ['a'] },
        staticTemplates: { t1: { source: linkTemplate, textProperty: 'uri' } },
        adapters: { fallback: { label: 'Fallback', inputs: {} } },
      })),
    } as unknown as ApiService;
    const messages: string[] = [];

    await pullAgentsContext(apiService, tmpDir, {
      provider: 'content-templates',
      writeMessage: (message) => messages.push(message),
    });

    expect(messages).toEqual([
      'Saved prop source suggestions for content template component props to .agents/drupal-canvas/prop-sources.json.',
      'Saved the transforms offered for content template component props to .agents/drupal-canvas/prop-transforms.json.',
      'Saved content template entity view modes to .agents/drupal-canvas/view-modes.json.',
    ]);
    expect(apiService.fetchPropSourceSuggestions).toHaveBeenCalledWith(
      'node',
      'article',
      'js.hero',
    );
    expect(
      JSON.parse(
        await fs.readFile(
          path.join(tmpDir, '.agents', 'drupal-canvas', 'prop-sources.json'),
          'utf8',
        ),
      ),
    ).toEqual({
      node: {
        article: {
          'js.hero': {
            title: [
              { label: 'Title', source: titleSource },
              { label: 'Alternative text', source: altSource },
            ],
          },
        },
      },
    });
    // The transforms, with the fields and the literal templates that their
    // inputs refer to, and the catalog of the adapters: what an agent needs
    // to write a transform.
    expect(
      JSON.parse(
        await fs.readFile(
          path.join(tmpDir, '.agents', 'drupal-canvas', 'prop-transforms.json'),
          'utf8',
        ),
      ),
    ).toEqual({
      about: TRANSFORMS_ABOUT,
      adapters: { fallback: { label: 'Fallback', inputs: {} } },
      transforms: {
        node: {
          article: {
            'js.hero': {
              props: {
                title: [
                  {
                    label: 'Fallback',
                    adapter: 'fallback',
                    inputs: [
                      {
                        name: 'value',
                        required: true,
                        mirrorsOutput: true,
                        schema: { type: 'string' },
                        fields: ['a'],
                        literal: null,
                      },
                      {
                        repeat: 2,
                        inputs: [
                          {
                            name: 'default_1',
                            required: false,
                            mirrorsOutput: true,
                            schema: { type: 'string' },
                            fields: [],
                            literal: linkTemplate,
                            literalTextProperty: 'uri',
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
              fields: { a: { label: 'Title', source: titleSource } },
            },
          },
        },
      },
    });
    expect(TRANSFORMS_ABOUT.join(' ')).toContain('chain link rule');
    await expect(
      fs.stat(path.join(tmpDir, '.agents', 'drupal-canvas', 'view-modes.json')),
    ).resolves.toBeTruthy();
  });

  it('reads the prop source suggestions of an earlier Drupal Canvas, and fails on an unknown form', async () => {
    const titleSource = {
      sourceType: 'entity-field',
      expression: 'ℹ︎␜entity:node:article␝title␞␟value',
    };
    const apiServiceFor = (response: unknown) =>
      ({
        listComponents: vi.fn(async () => ({ hero: {} })),
        listViewModes: vi.fn(async () => ({
          node: { article: { default: { label: 'Default' } } },
        })),
        fetchPropSourceSuggestions: vi.fn(async () => response),
      }) as unknown as ApiService;
    const propSources = async () =>
      JSON.parse(
        await fs.readFile(
          path.join(tmpDir, '.agents', 'drupal-canvas', 'prop-sources.json'),
          'utf8',
        ),
      );
    const options = { provider: 'content-templates', writeMessage: () => {} };

    // An earlier Drupal Canvas sends the suggestions at the top level. A prop
    // can have the name of a key of the current form.
    await pullAgentsContext(
      apiServiceFor({
        title: [{ id: 'a', label: 'Title', source: titleSource }],
        props: [{ id: 'a', label: 'Title', source: titleSource }],
        image: [],
      }),
      tmpDir,
      options,
    );
    expect(await propSources()).toEqual({
      node: {
        article: {
          'js.hero': {
            title: [{ label: 'Title', source: titleSource }],
            props: [{ label: 'Title', source: titleSource }],
          },
        },
      },
    });

    // The earlier form describes no transforms that this version reads.
    expect(
      JSON.parse(
        await fs.readFile(
          path.join(tmpDir, '.agents', 'drupal-canvas', 'prop-transforms.json'),
          'utf8',
        ),
      ).transforms,
    ).toEqual({});

    // A component without props, in either form.
    for (const response of [[], {}, { props: {}, candidateSets: {} }]) {
      await pullAgentsContext(apiServiceFor(response), tmpDir, options);
      expect(await propSources()).toEqual({});
    }

    // Neither form: the command fails instead of reporting a file without
    // suggestions, and it leaves the file as it was.
    await pullAgentsContext(
      apiServiceFor({
        props: { title: [{ label: 'Title', source: titleSource }] },
      }),
      tmpDir,
      options,
    );
    const written = await propSources();
    expect(written).not.toEqual({});
    for (const response of [
      { suggestions: { title: [] }, candidates: {} },
      { props: { title: 's1' } },
      'Service unavailable',
    ]) {
      await expect(
        pullAgentsContext(apiServiceFor(response), tmpDir, options),
      ).rejects.toThrow(
        'Cannot read the prop source suggestions for js.hero: the response of Drupal Canvas has a form that this version of the CLI does not know.',
      );
      expect(await propSources()).toEqual(written);
    }
  });

  it('outputs resolved CER prop preview context for one component', async () => {
    const componentRoot = path.join(tmpDir, 'components');
    const componentDir = path.join(componentRoot, 'article-card');
    await fs.mkdir(componentDir, { recursive: true });
    await fs.writeFile(
      path.join(componentDir, 'index.tsx'),
      'export default {};',
    );
    await fs.writeFile(
      path.join(componentDir, 'component.yml'),
      [
        'name: Article card',
        'machineName: article-card',
        'props:',
        '  properties:',
        '    article:',
        '      title: Article',
        '      type: object',
        '      $ref: json-schema-definitions://canvas.module/content-entity-reference',
        'dataDependencies:',
        '  entityFields:',
        '    article:',
        '      - ℹ︎␜entity:node:article␝title␞␟value',
        '',
      ].join('\n'),
    );
    setConfig({ componentDir: componentRoot });

    const apiService = {
      fetchPreviewEntitySuggestions: vi.fn(async () => [
        { id: '2', label: 'Article title' },
      ]),
      previewContentEntityReferenceFields: vi.fn(async () => ({
        article: {
          __type: 'article',
          label: 'Article title',
        },
      })),
    } as unknown as ApiService;
    const messages: string[] = [];
    const outputs: unknown[] = [];

    await pullAgentsContext(apiService, tmpDir, {
      provider: 'cer-preview',
      providerArgs: ['js.article-card'],
      writeMessage: (message) => messages.push(message),
      writeOutput: (data) => outputs.push(data),
    });

    expect(messages).toEqual([]);
    expect(outputs).toEqual([
      {
        component: 'article-card',
        props: {
          article: {
            entityTypeId: 'node',
            bundle: 'article',
            entityFields: ['ℹ︎␜entity:node:article␝title␞␟value'],
            entityId: '2',
            entityLabel: 'Article title',
            value: {
              __type: 'article',
              label: 'Article title',
            },
          },
        },
      },
    ]);
    await expect(
      fs.stat(path.join(tmpDir, '.agents', 'drupal-canvas', '.gitignore')),
    ).resolves.toBeTruthy();
    expect('listComponents' in apiService).toBe(false);
    expect(apiService.fetchPreviewEntitySuggestions).toHaveBeenCalledWith(
      'node',
      'article',
    );
    expect(apiService.previewContentEntityReferenceFields).toHaveBeenCalledWith(
      'node',
      '2',
      {
        article: ['ℹ︎␜entity:node:article␝title␞␟value'],
      },
    );
  });

  it('reports CER props whose entity field target cannot be derived', async () => {
    const componentRoot = path.join(tmpDir, 'components');
    const componentDir = path.join(componentRoot, 'article-card');
    await fs.mkdir(componentDir, { recursive: true });
    await fs.writeFile(
      path.join(componentDir, 'index.tsx'),
      'export default {};',
    );
    await fs.writeFile(
      path.join(componentDir, 'component.yml'),
      [
        'name: Article card',
        'machineName: article-card',
        'props:',
        '  properties:',
        '    article:',
        '      title: Article',
        '      type: object',
        '      $ref: json-schema-definitions://canvas.module/content-entity-reference',
        'dataDependencies:',
        '  entityFields:',
        '    article:',
        '      - not-an-entity-field-expression',
        '',
      ].join('\n'),
    );
    setConfig({ componentDir: componentRoot });

    const apiService = {
      fetchPreviewEntitySuggestions: vi.fn(),
      previewContentEntityReferenceFields: vi.fn(),
    } as unknown as ApiService;
    const outputs: unknown[] = [];

    await pullAgentsContext(apiService, tmpDir, {
      provider: 'cer-preview',
      providerArgs: ['article-card'],
      writeMessage: () => {},
      writeOutput: (data) => outputs.push(data),
    });

    expect(outputs).toEqual([
      {
        component: 'article-card',
        props: {
          article: {
            entityFields: ['not-an-entity-field-expression'],
            error:
              'Unable to derive a bundled entity target from dataDependencies.entityFields.',
          },
        },
      },
    ]);
    expect(apiService.fetchPreviewEntitySuggestions).not.toHaveBeenCalled();
    expect(
      apiService.previewContentEntityReferenceFields,
    ).not.toHaveBeenCalled();
  });
});
