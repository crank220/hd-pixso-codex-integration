import test from 'node:test';
import assert from 'node:assert/strict';
import { planRoutes } from '../../src/design/connector-routing.js';

function box(id, x, y, width, height, children = [], type = 'FRAME') {
  return { id, x, y, width, height, children, type };
}

test('browser guide maps nested targets to CSS pixels and catches unsafe zoom or calibration', () => {
  const root = box(
    'page',
    0,
    0,
    0,
    0,
    [
      box(
        'section',
        200,
        400,
        1200,
        600,
        [
          box('list', 0, 0, 500, 400, [box('add', 360, 180, 100, 40)]),
          box('form', 700, 0, 500, 400),
        ],
        'SECTION',
      ),
    ],
    'PAGE',
  );
  const run = (width, height, nodeId = 'section') =>
    planRoutes(root, {
      steps: [{ from: 'add', to: 'form' }],
      viewport: { nodeId, x: 100, y: 20, width, height },
    })[0];
  const guide = run(600, 300).browser;
  assert.deepEqual(guide.start, { nodeId: 'add', hover: [320, 120], snap: [330, 120] });
  assert.deepEqual(guide.end.snap, [450, 120]);
  assert.equal(guide.status, 'verify-snapping');
  assert.equal(run(180, 90).browser.status, 'zoom-in');
  assert.throws(() => run(600, 400), /ANCHOR_MISMATCH/);
  assert.throws(() => run(600, 300, 'outside'), /ANCHOR_UNAVAILABLE/);
});

test('side notes do not divert a horizontal flow to the roof of the result board', () => {
  const board = box('list', 0, 0, 1920, 1080, [box('create', 1790, 180, 100, 40)]);
  const form = box('form', 2780, 0, 1920, 1080);
  const note = box('note', 1980, 80, 432, 720, [], 'INSTANCE');
  const section = box('qa', 1000, 400, 5400, 3000, [board, note, form], 'SECTION');
  const [route] = planRoutes(section, { steps: [{ from: 'create', to: 'form' }], clearance: 24 });
  assert.equal(route.status, 'suggested');
  assert.equal(route.endMagnet, 'LEFT');
  assert.deepEqual(route.points.at(-1), [2780, 540]);
  assert.ok(route.points.at(-2)[0] <= 2756);
  assert.ok(route.points.some(([x, y]) => x >= 1920 && (y <= 56 || y >= 824)));
});

test('vertical branch enters at the top centre with clearance around the title', () => {
  const list = box('list', 0, 0, 1920, 1080, [box('preview', 380, 920, 80, 40)]);
  const title = box('title', 0, 1450, 1150, 52, [], 'TEXT');
  const detail = box('detail', 0, 1550, 1920, 1080);
  const section = box('products', 0, 0, 2800, 3100, [list, title, detail], 'SECTION');
  const [route] = planRoutes(section, {
    steps: [{ from: 'preview', to: 'detail' }],
    clearance: 16,
  });
  assert.equal(route.status, 'suggested');
  assert.equal(route.endMagnet, 'TOP');
  assert.deepEqual(route.points.at(-1), [960, 1550]);
  assert.ok(route.points.some(([x, y]) => x >= 1166 && y >= 1518 && y <= 1534));
});

test('return paths respect reversed direction and section offsets', () => {
  const root = {
    id: 'page',
    type: 'PAGE',
    children: [
      box('qa', 100, 100, 2300, 1400, [box('list', 100, 100, 1920, 1080)], 'SECTION'),
      box(
        'products',
        2860,
        100,
        2300,
        1400,
        [box('detail', 100, 100, 1920, 1080, [box('back', 0, 520, 60, 40)])],
        'SECTION',
      ),
    ],
  };
  const [route] = planRoutes(root, { steps: [{ from: 'back', to: 'list' }] });
  assert.equal(route.status, 'suggested');
  assert.equal(route.endMagnet, 'RIGHT');
  assert.deepEqual(route.points, [
    [2960, 740],
    [2120, 740],
  ]);
});

test('insufficient approach space requires layout adjustment instead of an edge-hugging path', () => {
  const panel = box(
    'panel',
    0,
    0,
    500,
    300,
    [box('a', 0, 0, 200, 200), box('b', 207, 32, 200, 200)],
    'SECTION',
  );
  const [route] = planRoutes(panel, { steps: [{ from: 'a', to: 'b' }], clearance: 12 });
  assert.equal(route.status, 'adjust-layout');
});
