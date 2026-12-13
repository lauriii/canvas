import { describe, expect, it } from 'vitest';

import {
  initialState,
  insertNodes,
  layoutModelReducer,
  NodeType,
} from '@/features/layout/layoutModelSlice';

import placementParity from '../../../../modules/canvas_ai/tests/fixtures/placement-parity.json';
import {
  decodeEntities,
  isMediaId,
  isMediaIdList,
  progressToHtml,
  removeMediaFields,
} from './placementUtils';

import type {
  ComponentNode,
  LayoutModelSliceState,
  RegionNode,
} from '@/features/layout/layoutModelSlice';
import type { CanvasComponent } from '@/types/Component';

const mediaProp = {
  sourceType: 'static:field_item:entity_reference',
  sourceTypeSettings: { storage: { target_type: 'media' } },
};

const hero = {
  id: 'sdc.test.hero',
  propSources: {
    heading: { sourceType: 'static:field_item:string' },
    media: mediaProp,
  },
} as unknown as CanvasComponent;

describe('isMediaId', () => {
  it('accepts numeric IDs only', () => {
    expect(isMediaId(5)).toBe(true);
    expect(isMediaId('5')).toBe(true);
    expect(isMediaId('https://example.com/a.jpg')).toBe(false);
    expect(isMediaId({ src: 'a.jpg', alt: 'a' })).toBe(false);
    expect(isMediaId('')).toBe(false);
    expect(isMediaId(null)).toBe(false);
  });
});

describe('isMediaIdList', () => {
  it('accepts non-empty lists of numeric IDs only', () => {
    expect(isMediaIdList([1, 2, 3])).toBe(true);
    expect(isMediaIdList(['1', 2])).toBe(true);
    expect(isMediaIdList([])).toBe(false);
    expect(isMediaIdList([1, 'https://example.com/a.jpg'])).toBe(false);
    expect(isMediaIdList([{ src: 'a.jpg', alt: 'a' }])).toBe(false);
    expect(isMediaIdList(5)).toBe(false);
  });
});

describe('removeMediaFields', () => {
  it('keeps a media ID and every non-media prop', () => {
    expect(
      removeMediaFields(hero, { fieldValues: { heading: 'Hi', media: 3 } }),
    ).toEqual({ fieldValues: { heading: 'Hi', media: 3 } });
  });

  it('keeps a list of media IDs', () => {
    expect(
      removeMediaFields(hero, { fieldValues: { media: [1, 2, 3] } }),
    ).toEqual({ fieldValues: { media: [1, 2, 3] } });
  });

  it('drops values a media-bound prop cannot store', () => {
    for (const media of [
      { src: 'a.jpg', alt: 'a', width: 1, height: 1 },
      { src: 'a.jpg', alt: 'a' },
      'https://example.com/a.jpg',
      '',
      [],
      [1, { src: 'a.jpg', alt: 'a' }],
    ]) {
      expect(
        removeMediaFields(hero, { fieldValues: { heading: 'Hi', media } }),
      ).toEqual({ fieldValues: { heading: 'Hi' } });
    }
  });

  it('leaves components without prop sources unchanged', () => {
    const block = { id: 'block.test' } as unknown as CanvasComponent;
    const instance = { fieldValues: { anything: { src: 'a.jpg' } } };
    expect(removeMediaFields(block, instance)).toBe(instance);
  });
});

describe('decodeEntities', () => {
  it('decodes named and numeric entities', () => {
    expect(
      decodeEntities('News &amp; events &#8212; &#x2014; &quot;A&quot;'),
    ).toBe('News & events — — "A"');
  });

  it('leaves unknown entities and plain text alone', () => {
    expect(decodeEntities('&unknown; a & b')).toBe('&unknown; a & b');
  });
});

describe('progressToHtml', () => {
  it('escapes the narration once, even when the model wrote entities', () => {
    const html = progressToHtml('News &amp; events\n<b>', 'running');
    expect(html).toBe(
      'News &amp; events<br>&lt;b&gt;<div class="aiProgressStatus"><span class="aiLoader"></span>Thinking</div>',
    );
  });

  it('switches the status row to finished', () => {
    expect(progressToHtml('Done', 'finished')).toContain('aiCompletedIcon');
  });

  it('gives a stopped turn its own status row, not the finished one', () => {
    const html = progressToHtml('Half built', 'stopped');
    expect(html).toBe(
      'Half built<div class="aiProgressStatus"><span class="aiStoppedIcon"></span>Stopped</div>',
    );
    expect(html).not.toContain('aiCompletedIcon');
    expect(html).not.toContain('aiLoader');
  });
});

// A component in the fixture's current_layout, as buildCurrentLayout() sends
// it.
interface LayoutComponent {
  name: string;
  uuid: string;
  slots?: Record<string, { components: LayoutComponent[] }>;
}

// A component in a placement operation, keyed by its component ID.
type OperationComponent = Record<
  string,
  { uuid: string; slots?: Record<string, OperationComponent[]> }
>;

// A list of components: a component without filled slots is its UUID, one
// with filled slots maps its UUID to them.
type Tree = Array<string | Record<string, Record<string, Tree>>>;

interface ParityCase {
  layout: {
    regions: Record<string, { components: LayoutComponent[] }>;
  };
  operations: Array<{ components: OperationComponent[] }>;
  expected: {
    placements: Array<{ uuid: string; nodePath: number[] }>;
    predictedTree: Record<string, Tree>;
  };
}

const parity = placementParity as unknown as {
  slots: Record<string, string[]>;
  cases: Record<string, ParityCase>;
};

const toComponentNode = (component: LayoutComponent): ComponentNode => ({
  nodeType: NodeType.Component,
  uuid: component.uuid,
  type: `${component.name}@0`,
  slots: Object.entries(component.slots ?? {}).map(([id, slot]) => ({
    nodeType: NodeType.Slot,
    id,
    name: id.split('/').pop() as string,
    components: slot.components.map(toComponentNode),
  })),
});

const toRegionNodes = (layout: ParityCase['layout']): RegionNode[] =>
  Object.entries(layout.regions).map(([id, region]) => ({
    nodeType: NodeType.Region,
    id,
    name: id,
    components: region.components.map(toComponentNode),
  }));

const collectComponentIds = (
  components: OperationComponent[],
  ids: Record<string, string> = {},
): Record<string, string> => {
  components.forEach((component) =>
    Object.entries(component).forEach(([id, { uuid, slots }]) => {
      ids[uuid] = id;
      Object.values(slots ?? {}).forEach((children) =>
        collectComponentIds(children, ids),
      );
    }),
  );
  return ids;
};

const toTree = (components: ComponentNode[]): Tree =>
  components.map((component) => {
    const filledSlots = Object.fromEntries(
      component.slots
        .filter((slot) => slot.components.length > 0)
        .map((slot) => [slot.name, toTree(slot.components)]),
    );
    return Object.keys(filledSlots).length > 0
      ? { [component.uuid]: filledSlots }
      : component.uuid;
  });

// \Drupal\canvas_ai\CanvasAiPageBuilderHelper::generateComponentPlacementData()
// predicts the nodePath of each placed component, and the UI inserts each one
// at that nodePath in the returned order. The PHP test asserts the same cases'
// nodePaths and predicted layout, so a drift between the two fails one of
// them instead of placing components in the wrong slot.
// @see \Drupal\Tests\canvas_ai\Kernel\CanvasAiPageBuilderHelperTest::testGenerateComponentPlacementDataMatchesUi()
describe('placement parity with the PHP prediction', () => {
  it.each(Object.entries(parity.cases))(
    '%s',
    (_name, { layout, operations, expected }) => {
      const componentIds = collectComponentIds(
        operations.flatMap(({ components }) => components),
      );
      let state: LayoutModelSliceState = {
        ...initialState,
        layout: toRegionNodes(layout),
      };
      // Insert each component the way _addNewComponentToLayout() does: with
      // an empty slot per slot definition.
      expected.placements.forEach(({ uuid, nodePath }) => {
        const node: ComponentNode = {
          nodeType: NodeType.Component,
          uuid,
          type: `${componentIds[uuid]}@0`,
          slots: (parity.slots[componentIds[uuid]] ?? []).map((name) => ({
            nodeType: NodeType.Slot,
            id: `${uuid}/${name}`,
            name,
            components: [],
          })),
        };
        state = layoutModelReducer(
          state,
          insertNodes({
            to: nodePath,
            layoutModel: {
              layout: [node],
              model: { [uuid]: { resolved: {} } },
            },
            useUUID: uuid,
          }),
        );
      });
      expect(
        Object.fromEntries(
          state.layout.map((region) => [region.id, toTree(region.components)]),
        ),
      ).toEqual(expected.predictedTree);
    },
  );
});
