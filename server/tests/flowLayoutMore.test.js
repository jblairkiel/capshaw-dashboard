// More of the flowchart layout the How It Works PDF shares with the page
// (server/lib/flowLayout.js): rows by longest path, loops drawn as loops,
// edges to steps that are not drawn left out, row ordering that keeps edges
// from crossing, and the state each step is drawn in.
const {
  layoutFlow, nodeState, NODE_W, NODE_H, H_GAP, V_GAP, PAD, BACK_EDGE_LANE,
} = require('../lib/flowLayout');

const node = (id, kind = 'step') => ({ id, kind, label: id.toUpperCase() });
const byId = result => Object.fromEntries(result.nodes.map(n => [n.id, n]));

describe('layoutFlow', () => {
  test('nothing to draw is an empty chart, whatever it was given', () => {
    const empty = { width: 0, height: 0, nodes: [], edges: [] };
    expect(layoutFlow(undefined)).toEqual(empty);
    expect(layoutFlow(null)).toEqual(empty);
    expect(layoutFlow({})).toEqual(empty);
    expect(layoutFlow({ nodes: [], edges: [{ from: 'a', to: 'b' }] })).toEqual(empty);
  });

  test('one step is one box, padded, with room for loops on the right', () => {
    const out = layoutFlow({ nodes: [node('a')] });
    expect(out.nodes).toEqual([{ ...node('a'), layer: 0, x: PAD, y: PAD, w: NODE_W, h: NODE_H }]);
    expect(out.width).toBe(NODE_W + PAD * 2 + BACK_EDGE_LANE);
    expect(out.height).toBe(NODE_H + PAD * 2);
    expect(out.edges).toEqual([]);
  });

  test('a step sits below every step that leads to it, not just the first found', () => {
    // a → b → c, and a → c directly: c belongs two rows down, under b.
    const out = byId(layoutFlow({
      start: 'a',
      nodes: [node('a'), node('c'), node('b')],
      edges: [{ from: 'a', to: 'c' }, { from: 'b', to: 'c' }, { from: 'a', to: 'b' }],
    }));
    expect([out.a.layer, out.b.layer, out.c.layer]).toEqual([0, 1, 2]);
    expect(out.c.y).toBe(PAD + 2 * (NODE_H + V_GAP));
  });

  test('a loop back to an earlier step is drawn as a loop and does not move the rows', () => {
    const out = layoutFlow({
      start: 'ask',
      nodes: [node('ask'), node('check'), node('done', 'outcome')],
      edges: [{ from: 'ask', to: 'check' }, { from: 'check', to: 'ask', label: 'try again' }, { from: 'check', to: 'done' }],
    });
    const nodes = byId(out);
    expect([nodes.ask.layer, nodes.check.layer, nodes.done.layer]).toEqual([0, 1, 2]);

    const loop = out.edges.find(e => e.from === 'check' && e.to === 'ask');
    expect(loop).toMatchObject({ back: true, lateral: false, label: 'try again' });
    // Down into the gap below its row, out to the lane on the right, up, and in.
    const lane = out.width - BACK_EDGE_LANE / 2;
    const { check, ask } = nodes;
    expect(loop.path).toBe(
      `M ${check.x + check.w - 14} ${check.y + check.h} L ${check.x + check.w - 14} ${check.y + check.h + V_GAP / 2} ` +
      `L ${lane} ${check.y + check.h + V_GAP / 2} L ${lane} ${ask.y + ask.h / 2} L ${ask.x + ask.w} ${ask.y + ask.h / 2}`,
    );

    const forward = out.edges.find(e => e.from === 'ask' && e.to === 'check');
    expect(forward).toMatchObject({ back: false, lateral: false });
    const mid = ask.y + ask.h + (check.y - ask.y - ask.h) / 2;
    expect(forward.path).toBe(`M ${ask.x + NODE_W / 2} ${ask.y + NODE_H} C ${ask.x + NODE_W / 2} ${mid}, ${check.x + NODE_W / 2} ${mid}, ${check.x + NODE_W / 2} ${check.y}`);
  });

  test('a step that loops to itself is a loop', () => {
    const out = layoutFlow({ nodes: [node('wait')], edges: [{ from: 'wait', to: 'wait' }] });
    expect(out.edges[0]).toMatchObject({ back: true });
  });

  test('a start that is not a step falls back to the first step', () => {
    const graph = {
      nodes: [node('a'), node('b')],
      edges: [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }],
    };
    const fromA = layoutFlow({ ...graph, start: 'nowhere' });
    expect(fromA.edges.find(e => e.back)).toMatchObject({ from: 'b', to: 'a' });
    // Starting at b instead turns the other edge into the loop.
    const fromB = layoutFlow({ ...graph, start: 'b' });
    expect(fromB.edges.find(e => e.back)).toMatchObject({ from: 'a', to: 'b' });
  });

  test('a step nothing reaches from the start is still drawn', () => {
    const out = byId(layoutFlow({ start: 'a', nodes: [node('a'), node('b'), node('orphan')], edges: [{ from: 'a', to: 'b' }] }));
    expect(out.orphan.layer).toBe(0);
    expect(Object.keys(out)).toHaveLength(3);
  });

  test('an edge to or from a step that is not drawn is left out', () => {
    const out = layoutFlow({
      nodes: [node('a'), node('b')],
      edges: [{ from: 'a', to: 'ghost' }, { from: 'ghost', to: 'b' }, { from: 'a', to: 'b' }],
    });
    expect(out.edges.map(e => `${e.from}>${e.to}`)).toEqual(['a>b']);
  });

  test('each row is centred on the widest', () => {
    const out = byId(layoutFlow({
      start: 'a',
      nodes: [node('a'), node('b'), node('c')],
      edges: [{ from: 'a', to: 'b' }, { from: 'a', to: 'c' }],
    }));
    const contentW = 2 * NODE_W + H_GAP;
    expect(out.a.x).toBe(PAD + (contentW - NODE_W) / 2);
    expect(out.b.x).toBe(PAD);
    expect(out.c.x).toBe(PAD + NODE_W + H_GAP);
  });

  test('steps in a row are ordered under what points at them, so edges do not cross', () => {
    // Declared crossed: left parent → right child and right parent → left child.
    const out = byId(layoutFlow({
      nodes: [node('left'), node('right'), node('underRight'), node('underLeft')],
      edges: [{ from: 'left', to: 'underLeft' }, { from: 'right', to: 'underRight' }],
    }));
    expect(out.left.x).toBeLessThan(out.right.x);
    expect(out.underLeft.x).toBeLessThan(out.underRight.x);
  });

  test('the same graph always lays out the same way', () => {
    const graph = {
      start: 'a',
      nodes: ['a', 'b', 'c', 'd', 'e'].map(id => node(id)),
      edges: [{ from: 'a', to: 'b' }, { from: 'a', to: 'c' }, { from: 'b', to: 'd' }, { from: 'c', to: 'd' }, { from: 'd', to: 'a' }, { from: 'd', to: 'e' }],
    };
    expect(layoutFlow(graph)).toEqual(layoutFlow(structuredClone(graph)));
  });
});

describe('nodeState', () => {
  test('the step an instance is on is current; steps it has been through are done', () => {
    expect(nodeState(node('b'), { currentStepId: 'b', visited: ['a'] })).toBe('current');
    expect(nodeState(node('a'), { currentStepId: 'b', visited: ['a'] })).toBe('done');
    expect(nodeState(node('c'), { currentStepId: 'b', visited: ['a'] })).toBe('idle');
    expect(nodeState(node('c'), {})).toBe('idle');
  });

  test('an outcome is reached only once the instance has completed with it', () => {
    const outcome = node('reached', 'outcome');
    expect(nodeState(outcome, { status: 'completed', outcome: 'reached' })).toBe('reached');
    expect(nodeState(outcome, { status: 'completed', outcome: 'no-contact' })).toBe('idle');
    expect(nodeState(outcome, { status: 'active', outcome: 'reached' })).toBe('idle');
    // Even if somebody lists it as visited or current, an outcome is never "done".
    expect(nodeState(outcome, { currentStepId: 'reached', visited: ['reached'] })).toBe('idle');
  });
});
