import {
  baseLayout,
  dock,
  dockBack,
  type DockLayout,
  type DockNode,
  fits,
  focus,
  isBaseLayout,
  leafOf,
  leaves,
  popOut,
  resize,
  resizeWithin,
  visibleCount,
} from './dock-layout';

const ORDER = ['a', 'b', 'c', 'd'];
const RECT = { x: 40, y: 40, width: 600, height: 400 };

const shape = (node: DockNode | null): unknown =>
  !node
    ? null
    : node.kind === 'leaf'
      ? node.tabs
      : { [node.direction]: [shape(node.first), shape(node.second)] };

const rootId = (layout: DockLayout): string => layout.root?.id ?? '';

describe('dock layout', () => {
  it('starts as one leaf holding every window, the chosen one in front', () => {
    const layout = baseLayout(ORDER, 'b');
    expect(shape(layout.root)).toEqual(ORDER);
    expect(leafOf(layout, 'd')?.active).toBe('b');
    expect(visibleCount(layout)).toBe(1);
  });

  it('pops a window out and puts it back in the leaf it came from', () => {
    const out = popOut(baseLayout(ORDER, 'b'), 'b', RECT);
    expect(shape(out.root)).toEqual(['a', 'c', 'd']);
    expect(leafOf(out, 'a')?.active).toBe('a');
    expect(out.floats.b).toMatchObject({ ...RECT, from: 'L0' });
    expect(visibleCount(out)).toBe(2);

    const back = dockBack(out, 'b');
    expect(back.floats.b).toBeUndefined();
    expect(shape(back.root)).toEqual(['a', 'c', 'd', 'b']);
    expect(leafOf(back, 'b')?.active).toBe('b');
  });

  it('splits a leaf on the side a window is dropped on', () => {
    const layout = baseLayout(ORDER);
    const right = dock(layout, 'd', rootId(layout), 'right');
    expect(shape(right.root)).toEqual({
      row: [['a', 'b', 'c'], ['d']],
    });

    const top = dock(right, 'c', leafOf(right, 'd')?.id ?? null, 'top');
    expect(shape(top.root)).toEqual({
      row: [['a', 'b'], { column: [['c'], ['d']] }],
    });
  });

  it('spans the whole workspace when dropped on its edge', () => {
    const layout = baseLayout(ORDER);
    const split = dock(layout, 'd', rootId(layout), 'right');
    const edge = dock(split, 'a', rootId(split), 'bottom');
    expect(shape(edge.root)).toEqual({
      column: [{ row: [['b', 'c'], ['d']] }, ['a']],
    });
  });

  it('inserts a tab where it is dropped and drops a leaf left empty', () => {
    const layout = baseLayout(ORDER);
    const split = dock(layout, 'd', rootId(layout), 'right');
    const target = leafOf(split, 'a')?.id ?? null;
    const moved = dock(split, 'd', target, 'tab', 1);
    expect(shape(moved.root)).toEqual(['a', 'd', 'b', 'c']);
    expect(leaves(moved.root)).toHaveLength(1);
  });

  it('leaves a lone tab dropped on its own bar where it was', () => {
    const layout = baseLayout(ORDER);
    const split = dock(layout, 'd', rootId(layout), 'right');
    const nudged = dock(split, 'd', leafOf(split, 'd')?.id ?? null, 'tab', 0);
    expect(nudged).toEqual(split);
  });

  it('docks into an empty workspace when every window was out', () => {
    let layout = baseLayout(['a', 'b']);
    layout = popOut(layout, 'a', RECT);
    layout = popOut(layout, 'b', RECT);
    expect(layout.root).toBeNull();
    layout = dockBack(layout, 'b');
    expect(shape(layout.root)).toEqual(['b']);
  });

  it('brings a floating window above the others and a tab to the front', () => {
    let layout = popOut(baseLayout(ORDER), 'd', RECT);
    layout = popOut(layout, 'a', RECT);
    const raised = focus(layout, 'd');
    expect(raised.floats.d?.z).toBeGreaterThan(raised.floats.a?.z ?? Infinity);
    expect(leafOf(focus(layout, 'c'), 'c')?.active).toBe('c');
  });

  it('keeps the stacking order of the floats bounded however often they are raised', () => {
    let layout = popOut(baseLayout(ORDER), 'd', RECT);
    layout = popOut(layout, 'a', RECT);
    expect(focus(layout, 'a')).toBe(layout);
    for (let i = 0; i < 50; i++) {
      layout = focus(layout, i % 2 ? 'a' : 'd');
    }
    expect(layout.nextZ).toBe(3);
    expect(layout.floats.d?.z).toBe(1);
    expect(layout.floats.a?.z).toBe(2);
  });

  it('keeps a resized split away from its edges', () => {
    const layout = baseLayout(ORDER);
    const split = dock(layout, 'd', rootId(layout), 'right');
    const id = rootId(split);
    const resized = resize(split, id, 0.99);
    expect(resized.root?.kind === 'split' ? resized.root.ratio : null).toBe(0.9);
  });

  it('stops a split at the least a zone needs, however far it is pushed', () => {
    let layout = baseLayout(ORDER);
    layout = dock(layout, 'b', rootId(layout), 'right');
    layout = dock(layout, 'c', leafOf(layout, 'b')?.id ?? null, 'right');
    const area = { x: 0, y: 0, width: 1500, height: 600 };
    const min = { width: 360, height: 280 };
    const moved = resizeWithin(layout, rootId(layout), 0.9, area, min);
    const ratio = moved.root?.kind === 'split' ? moved.root.ratio : 0;
    expect(fits(moved, area, min)).toBe(true);
    expect(ratio).toBeCloseTo(1 - 720 / 1500, 3);
  });

  it('says when a leaf would be smaller than the least a window needs', () => {
    const layout = baseLayout(ORDER);
    const split = dock(layout, 'd', rootId(layout), 'right');
    const area = { x: 0, y: 0, width: 1000, height: 600 };
    expect(fits(split, area, { width: 360, height: 280 })).toBe(true);
    expect(fits(split, { ...area, width: 700 }, { width: 360, height: 280 })).toBe(false);
  });

  it('knows the base view from any other', () => {
    const layout = baseLayout(ORDER, 'd');
    expect(isBaseLayout(layout, ORDER)).toBe(true);
    expect(isBaseLayout(popOut(layout, 'd', RECT), ORDER)).toBe(false);
    expect(isBaseLayout(dock(layout, 'd', rootId(layout), 'right'), ORDER)).toBe(false);
  });

  it('gives a window docked on an edge the share it is asked for', () => {
    const layout = baseLayout(ORDER);
    const edge = dock(layout, 'd', rootId(layout), 'right', undefined, 0.35);
    expect(edge.root?.kind === 'split' ? edge.root.ratio : null).toBe(0.65);
    const left = dock(layout, 'd', rootId(layout), 'left', undefined, 0.35);
    expect(left.root?.kind === 'split' ? left.root.ratio : null).toBe(0.35);
  });
});
