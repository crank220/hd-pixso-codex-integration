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

test('问答弹窗按按钮高度直达，浏览器悬停点与落点保持同高', () => {
  const board = box('list', 100, 208, 1920, 1080, [box('add', 1744, 248, 128, 40)]);
  const form = box('form', 2820, 208, 1920, 1080);
  const note = box('tip', 2400, 530, 360, 110, [], 'INSTANCE');
  const root = box('qa', 0, 0, 4800, 1600, [board, note, form], 'SECTION');
  const [route] = planRoutes(root, {
    steps: [{ from: 'add', to: 'form', opensOverlay: true }],
    viewport: { nodeId: 'qa', x: 10, y: 20, width: 2400, height: 800 },
  });
  assert.equal(route.status, 'suggested');
  assert.equal(route.placement, 'canvas-point');
  assert.equal(route.endMagnet, undefined);
  assert.deepEqual(route.points, [
    [1972, 476],
    [2820, 476],
  ]);
  assert.deepEqual(route.browser.end.snap, [1420, 258]);
  assert.deepEqual(route.browser.end.hover, [1430, 258]);
  assert.deepEqual(route.browser.bends, []);
});

test('清单分支可垂直进入，卡片和旁注封住通道时要求调整布局', () => {
  const check = box('check', 230, 90, 20, 20);
  const list = box('list', 0, 0, 900, 400, [box('new', 790, 45, 90, 30), check]);
  const edit = box('edit', 1100, 0, 900, 400);
  const bulk = box('bulk', 0, 630, 900, 400);
  const root = box('products', 0, 0, 2200, 1100, [list, edit, bulk], 'SECTION');
  const run = () =>
    planRoutes(root, {
      steps: [
        { from: 'new', to: 'edit' },
        { from: 'check', to: 'bulk' },
      ],
    });
  const [main, branch] = run();
  assert.deepEqual(main.points, [
    [880, 60],
    [1100, 60],
  ]);
  assert.deepEqual(branch.points, [
    [240, 110],
    [240, 630],
  ]);
  list.children.push(box('left', 0, 80, 225, 260), box('right', 255, 80, 635, 260));
  root.children.push(box('note', 0, 435, 900, 120, [], 'INSTANCE'));
  const around = run()[1];
  assert.equal(around.status, 'suggested');
  assert.ok(
    around.points.every(([x, y]) => x >= 0 && x <= root.width && y >= 0 && y <= root.height),
  );
  assert.ok(around.points.some(([x]) => x >= 912));
  root.children.at(-1).width = root.width;
  const blocked = run()[1];
  assert.equal(blocked.status, 'adjust-layout');
  assert.ok(blocked.obstacles.length);
  assert.equal(blocked.browser, undefined);
});

test('同组平行线留足间距，不把贴近主线的路径当作直达', () => {
  const list = box('list', 0, 0, 500, 300, [box('a', 460, 40, 30, 2), box('b', 460, 52, 30, 2)]);
  const right = box('detail', 850, 0, 500, 300);
  const root = box('root', 0, 0, 1500, 500, [list, right], 'SECTION');
  const [a, b] = planRoutes(root, {
    steps: [
      { from: 'a', to: 'detail' },
      { from: 'b', to: 'detail' },
    ],
    clearance: 9,
  });
  assert.deepEqual(a.points, [
    [490, 41],
    [850, 41],
  ]);
  assert.deepEqual(b.points, [
    [490, 53],
    [850, 53],
  ]);
  list.children[1].x = 390;
  const [main, branch] = planRoutes(root, {
    steps: [
      { from: 'a', to: 'detail' },
      { from: 'b', to: 'detail' },
    ],
    clearance: 13,
  });
  assert.equal(main.points.length, 2);
  assert.ok(branch.status === 'adjust-layout' || branch.points.length > 2);
});
