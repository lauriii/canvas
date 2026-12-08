import { describe, expect, it } from 'vitest';

import { NodeType } from '@/features/layout/layoutModelSlice';
import {
  containsNoCodeComponent,
  findNoCodeComponent,
  getPatternsContainingComponent,
} from '@/features/pattern/noCodeComponentId';

import type { ComponentNode } from '@/features/layout/layoutModelSlice';
import type { Pattern, PatternsList } from '@/types/Pattern';

const component = (
  uuid: string,
  type: string,
  children: ComponentNode[] = [],
): ComponentNode => ({
  nodeType: NodeType.Component,
  uuid,
  type,
  slots: [
    {
      nodeType: NodeType.Slot,
      id: `${uuid}/content`,
      name: 'content',
      components: children,
    },
  ],
});

const pattern = (
  id: string,
  layout: ComponentNode[],
  synced = true,
): Pattern => ({
  id,
  name: id,
  synced,
  layoutModel: { layout, model: {} },
  default_markup: '',
  css: '',
  js_header: '',
  js_footer: '',
});

// "outer" contains "middle" in a slot, "middle" contains "inner", and the
// unsynced "section" pattern contains "outer".
const patterns: PatternsList = {
  inner: pattern('inner', [component('i1', 'sdc.heading@1')]),
  middle: pattern('middle', [component('m1', 'no_code.inner@1')]),
  outer: pattern('outer', [
    component('o1', 'sdc.section@1', [component('o2', 'no_code.middle@1')]),
  ]),
  section: pattern('section', [component('s1', 'no_code.outer@1')], false),
  other: pattern('other', [component('x1', 'no_code.unrelated@1')]),
};

describe('containsNoCodeComponent', () => {
  it('finds a no-code component at any depth', () => {
    const layout = patterns.outer.layoutModel.layout;
    expect(containsNoCodeComponent(layout, new Set(['middle']))).toBe(true);
    expect(containsNoCodeComponent(layout, new Set(['inner']))).toBe(false);
    expect(containsNoCodeComponent([], new Set(['middle']))).toBe(false);
  });

  it('names the pattern of the component it finds', () => {
    const layout = patterns.section.layoutModel.layout;
    expect(findNoCodeComponent(layout, new Set(['inner', 'outer']))).toBe(
      'outer',
    );
    expect(findNoCodeComponent(layout, new Set(['inner']))).toBe(null);
  });
});

describe('getPatternsContainingComponent', () => {
  it('returns the pattern and every pattern that contains it', () => {
    expect(getPatternsContainingComponent('inner', patterns)).toEqual(
      new Set(['inner', 'middle', 'outer', 'section']),
    );
    expect(getPatternsContainingComponent('outer', patterns)).toEqual(
      new Set(['outer', 'section']),
    );
    expect(getPatternsContainingComponent('new', {})).toEqual(new Set(['new']));
  });

  it('stops at existing cycles', () => {
    const cycle: PatternsList = {
      a: pattern('a', [component('a1', 'no_code.b@1')]),
      b: pattern('b', [component('b1', 'no_code.a@1')]),
    };
    expect(getPatternsContainingComponent('a', cycle)).toEqual(
      new Set(['a', 'b']),
    );
  });
});
