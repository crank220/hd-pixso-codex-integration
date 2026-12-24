import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DraftStore, reviewPlan } from '../../src/design/annotation-plan.js';
import { browserRoute, browserRouteSchema } from '../../src/design/browser-route.js';
import { reviewDesign } from '../../src/design/visual-review.js';
import { fakePixso } from '../fixtures/pixso.js';
import { DesignService } from '../../src/design/design-service.js';
import {
  checkpointSchema,
  annotationRulesSchema,
  drawingStepsSchema,
  patchOperationSchema,
  visualReviewSchema,
} from '../../src/mcp/tool-schemas.js';

function setup() {
  const pixso = fakePixso();
  const upstream = {
    async evaluate(script) {
      return vm.runInNewContext(`(async()=>{${script}})()`, { pixso });
    },
    async screenshot() {
      return { content: [{ type: 'image', mimeType: 'image/png', data: 'synthetic' }] };
    },
  };
  const service = new DesignService(upstream);
  const frame = (props, parent = pixso.currentPage) => {
    const f = Object.assign(pixso.createFrame(), props);
    parent.appendChild(f);
    return f;
  };
  const apply = (s, ...ops) =>
    service.patch({
      scopeToken: s.scopeToken,
      expectedRevision: s.revision,
      stepId: 'card',
      operations: ops.map((o) => patchOperationSchema.parse(o)),
    });
  return { pixso, service, frame, apply, upstream };
}
const reference = (s, nodeId) => ({ scopeToken: s.scopeToken, revision: s.revision, nodeId });
const paint = { type: 'IMAGE', scaleMode: 'FILL', imageHash: 'sample' };

test('connector samples combine explicit standard fields with same-purpose designer styles', async () => {
  const { pixso, service, frame, apply } = setup();
  const sample = (color, strokeWeight, dashPattern) =>
    frame({
      type: 'CONNECTOR',
      strokeWeight,
      dashPattern,
      strokes: [{ type: 'SOLID', color, opacity: 0.75 }],
      opacity: 0.8,
    });
  const line = sample({ r: 0, g: 0.4, b: 0.2 }, 1, [6, 3]);
  line.connectorStartStrokeCap = 'NONE';
  line.connectorEndStrokeCap = 'ARROW_LINES';
  line.connectorLineType = 'ELBOWED';
  const designer = reference(await service.begin({ kind: 'reference', rootId: line.id }), line.id);
  pixso.root.name = 'UI/UX设计标注系统';
  pixso.fileKey = 'standard';
  const standardLine = sample({ r: 1, g: 0, b: 0 }, 3, []);
  const standard = {
    ...reference(
      await service.begin({ kind: 'reference', rootId: standardLine.id }),
      standardLine.id,
    ),
    fields: ['strokeWeight'],
  };
  pixso.root.name = 'destination';
  pixso.fileKey = 'dest';
  const end = frame({});
  const dest = await service.begin({});
  const styleFrom = { designer, standard };
  const preview = async (connectorStyle) =>
    (await service.read({ scopeToken: dest.scopeToken, connectorStyle })).connectorStyle;
  const resolved = await preview(styleFrom);
  assert.equal(resolved.values.stroke, '#006633');
  assert.equal(resolved.sources.stroke.kind, 'designer');
  assert.equal(resolved.sources.strokeWeight.kind, 'standard');
  assert.deepEqual(resolved.values.dashPattern, [6, 3]);
  assert.deepEqual(resolved.visualCheck, []);
  const enforced = await preview({
    designer,
    standard: { ...standard, fields: ['stroke', 'dashPattern'] },
  });
  assert.equal(enforced.values.stroke, '#FF0000');
  assert.equal(enforced.values.strokeWeight, 1);
  assert.deepEqual(enforced.values.dashPattern, []);
  await assert.rejects(
    preview({ standard: { ...standard, fields: ['connectorEndStrokeCap'] }, designer }),
    /STANDARD_STYLE_UNREADABLE/,
  );
  await assert.rejects(
    preview({ designer: { ...designer, revision: 'older' } }),
    /STALE_REFERENCE/,
  );
  await assert.rejects(
    preview({ designer: reference(dest, line.id) }),
    /CONNECTOR_REFERENCE_SCOPE_REQUIRED/,
  );
  pixso.createConnector = () =>
    Object.assign(pixso.createRectangle(), {
      type: 'CONNECTOR',
      connectorStart: null,
      connectorEnd: null,
      connectorLineType: 'STRAIGHT',
      connectorStartStrokeCap: 'NONE',
      connectorEndStrokeCap: 'NONE',
    });
  const result = await apply(dest, {
    op: 'connector',
    key: 'wire',
    parentId: '1:1',
    from: '1:3',
    to: end.id,
    styleFrom,
    props: { stroke: '#ABCDEF' },
    dashPattern: [],
  });
  assert.equal(result.verified, true);
  const wire = pixso.getNodeById(result.created.wire);
  assert.equal(wire.strokeWeight, 3);
  assert.ok(Math.abs(wire.opacity - 0.6) < 1e-6);
  assert.equal(wire.strokes[0].color.g, 0.4);
  assert.deepEqual(Array.from(wire.dashPattern), [6, 3]);
  assert.equal(wire.connectorEndStrokeCap, 'ARROW_LINES');
  assert.equal(wire.connectorLineType, 'ELBOWED');
  assert.equal(wire.connectorEnd.endpointNodeId, end.id);

  const inspect = async () => {
    await service.read({ scopeToken: dest.scopeToken });
    await service.preview({ scopeToken: dest.scopeToken, nodeId: '1:2' });
    const visualReview = visualReviewSchema.parse({
      representatives: ['1:2'],
      steps: [{ action: '查看', from: '1:3', to: end.id, connectorId: wire.id, styleFrom }],
    });
    return (await service.audit({ scopeToken: dest.scopeToken, visualReview })).visualReview;
  };
  assert.deepEqual((await inspect()).issues, []);
  wire.dashPattern = [];
  wire.opacity = 0.34;
  const mismatch = await inspect();
  assert.equal(mismatch.issues[0].rule, 'connector-style-mismatch');
  assert.deepEqual(mismatch.issues[0].fields.sort(), ['dashPattern', 'opacity']);
  assert.deepEqual(mismatch.connectorStyleReports[0].expected.dashPattern, [6, 3]);
});

test('connector style reads flag unavailable arrows and reject missing or hidden samples', async () => {
  const { service, frame } = setup();
  const root = frame({});
  const line = frame(
    {
      type: 'CONNECTOR',
      dashPattern: [],
      strokes: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }],
    },
    root,
  );
  const hidden = frame({ type: 'CONNECTOR', visible: false }, root);
  const ref = await service.begin({ kind: 'reference', rootId: root.id });
  const s = await service.begin({});
  const read = (node) =>
    service.read({
      scopeToken: s.scopeToken,
      connectorStyle: { designer: reference(ref, node.id) },
    });
  const { connectorStyle } = await read(line);
  assert.ok(connectorStyle.visualCheck.includes('connectorEndStrokeCap'));
  assert.equal(connectorStyle.values.stroke, '#000000');
  await assert.rejects(read(hidden), /REFERENCE_UNAVAILABLE/);
  await assert.rejects(read(root), /CONNECTOR_REFERENCE_REQUIRED/);
});

test('route planning avoids notes, accounts for nested controls, and applies checked port choices', async () => {
  const { service, frame, pixso, apply } = setup();
  pixso.createConnector = () =>
    Object.assign(pixso.createRectangle(), {
      type: 'CONNECTOR',
      connectorStart: null,
      connectorEnd: null,
    });
  const section = frame({ x: 1100, y: 700, width: 900, height: 500 });
  const board = frame({ x: 40, y: 100, width: 200, height: 200 }, section);
  frame({ type: 'RECTANGLE', width: 200, height: 200 }, board);
  const control = frame({ x: 160, y: 80, width: 40, height: 40 }, board);
  const note = frame({ x: 300, y: 110, width: 120, height: 180 }, section);
  const target = frame({ x: 500, y: 100, width: 200, height: 200 }, section);
  const step = { from: control.id, to: target.id };
  const { scopeToken } = await service.begin({ rootId: section.id });
  const read = () => service.read({ scopeToken, routing: { steps: [step] } });
  const snapshot = await read();
  const [route] = snapshot.routePlan;
  assert.equal(route.status, 'suggested');
  assert.ok(route.points.some(([x, y]) => y <= 98 || y >= 302));
  assert.deepEqual(route.obstacles, []);
  const result = await apply(snapshot, {
    op: 'connector',
    key: 'wire',
    parentId: section.id,
    ...step,
    startMagnet: route.startMagnet,
    endMagnet: route.endMagnet,
  });
  const connector = pixso.getNodeById(result.created.wire);
  assert.equal(connector.connectorStart.magnet, route.startMagnet);
  assert.equal(connector.connectorEnd.magnet, route.endMagnet);
  note.visible = false;
  assert.deepEqual((await read()).routePlan[0].points, [
    [240, 200],
    [500, 200],
  ]);
  await assert.rejects(
    service.read({ scopeToken, routing: { steps: [{ ...step, to: note.id }] } }),
    /ROUTE_ENDPOINT_UNAVAILABLE/,
  );
  note.visible = true;
  Object.assign(note, { x: 190, y: 170, width: 80, height: 65 });
  const [blocked] = (await read()).routePlan;
  assert.equal(blocked.status, 'adjust-layout');
  assert.ok(blocked.obstacles.includes(note.id));
});

test('guide requires a usable recovery and checks complete wording on the correct control board', async () => {
  const { service, ref } = await setupInitialDraft();
  service.drafts = new DraftStore(null);
  const s = await service.begin({ initialDraft: true });
  const module = { name: '产品清单', entry: '列表', fields: ['状态'], drawingSteps: steps(ref.id) };
  const guide = {
    trigger: '点击产品开关',
    result: '显示启用确认框',
    exception: '启用失败时',
    recovery: '保留原状态，可重新启用',
  };
  const args = {
    scopeToken: s.scopeToken,
    modules: [module],
    rules: annotationRulesSchema.parse([
      { ...noteRule(['ref-a', 'ref-b', 'ref-c']), terms: undefined, guide },
    ]),
  };
  await assert.rejects(
    service.outline({
      ...args,
      rules: [{ ...args.rules[0], guide: { ...guide, recovery: undefined } }],
    }),
    /INVALID_NOTE_GUIDE/,
  );
  const result = await service.outline(args);
  const body = result.annotationPlan.rules[0].body;
  assert.equal(body, '点击产品开关，显示启用确认框。\n启用失败时，保留原状态，可重新启用。');
  assert.match(result.executionMarkdown, /旁注正文 · 点击产品开关/);
  const plan = service.drafts.read(s.scope);
  plan.modules[0].sectionId = 's';
  const text = { id: 't', type: 'TEXT', characters: body };
  const tree = {
    id: plan.rootId,
    children: [
      {
        name: '产品清单',
        id: 's',
        children: [
          { id: 'a', type: 'FRAME', children: [{ id: 'toggle', parentId: 'a' }] },
          { id: 'b', type: 'FRAME', children: [{ id: 'wrong', parentId: 'b' }] },
          { id: 'note', children: [text] },
        ],
      },
    ],
  };
  const check = (controlId) =>
    reviewPlan(
      plan,
      tree,
      {
        representatives: ['s'],
        modules: [
          {
            sectionId: 's',
            boards: [
              { boardId: 'a', noteIds: ['note'] },
              { boardId: 'b', noteIds: [] },
            ],
          },
        ],
        ruleEvidence: [{ ruleId: 'product', sectionId: 's', nodeId: 'note', controlId }],
      },
      false,
    )
      .issues.filter((i) => i.rule !== 'step-review-required')
      .map((i) => i.rule);
  assert.deepEqual(check('toggle'), []);
  assert.deepEqual(check('wrong'), ['note-control-mismatch']);
  text.characters = '点击产品开关，显示启用确认框。';
  assert.deepEqual(check('toggle'), ['note-guidance-mismatch']);
});

test('a step uses one native connector with directional endpoints; audit detects missing, split and reversed paths', async () => {
  const { pixso, service, frame, apply } = setup();
  pixso.createConnector = () =>
    Object.assign(pixso.createRectangle(), {
      type: 'CONNECTOR',
      connectorStart: null,
      connectorEnd: null,
    });
  const result = frame({ name: 'Result' });
  const scope = await service.begin({});
  const op = {
    op: 'connector',
    key: 'next',
    parentId: '1:1',
    from: '1:3',
    to: result.id,
    dashPattern: [4, 4],
    props: { stroke: '#236BF6', strokeWeight: 2 },
  };
  await assert.rejects(apply(scope, { ...op, to: '2:2' }), /OUT_OF_SCOPE/);
  const updated = await apply(scope, op);
  const connectorId = updated.created.next;
  assert.equal(pixso.getNodeById(connectorId).type, 'CONNECTOR');
  const step = { action: 'Open result', from: op.from, to: op.to, connectorId };
  const audit = async (steps) => {
    const res = await service.audit({
      scopeToken: scope.scopeToken,
      visualReview: { representatives: ['1:2'], steps },
    });
    return res.visualReview;
  };
  const check = await audit([
    step,
    { ...step, from: op.to, to: op.from },
    { ...step, connectorId: undefined },
    { ...step, connectorId: '1:2' },
  ]);
  assert.deepEqual(
    check.issues.filter((i) => i.rule !== 'preview-required').map((i) => i.rule),
    [
      'step-connector-reused',
      'step-endpoint-mismatch',
      'missing-step-connector',
      'native-connector-required',
    ],
  );
  delete pixso.getNodeById(connectorId).connectorEnd;
  await service.read({ scopeToken: scope.scopeToken });
  const input = visualReviewSchema.parse({ representatives: ['1:2'], steps: [step] });
  const partial = await audit(input.steps);
  assert.deepEqual(
    partial.issues.filter((i) => i.rule !== 'preview-required'),
    [],
  );
  const reversed = { ...step, from: step.to, to: step.from };
  assert.ok((await audit([reversed])).issues.some((i) => i.rule === 'step-endpoint-mismatch'));
});
test('missing connector API directs the caller to browser routing before any write', async () => {
  const { pixso, service, apply } = setup();
  pixso.createConnector = undefined;
  const scope = await service.begin({});
  await assert.rejects(
    apply(scope, { op: 'connector', key: 'next', parentId: '1:1', from: '1:2', to: '1:3' }),
    /NATIVE_CONNECTOR_UNAVAILABLE.*pixso_browser_route/,
  );
  assert.equal((await service.read({ scopeToken: scope.scopeToken })).revision, scope.revision);
});

test('unsupported native binding rolls back without leaving loose or segmented lines', async () => {
  const { pixso, service, apply } = setup();
  pixso.createConnector = () => Object.assign(pixso.createRectangle(), { type: 'CONNECTOR' });
  const scope = await service.begin({});
  const failed = await apply(scope, {
    op: 'connector',
    key: 'next',
    parentId: '1:1',
    from: '1:2',
    to: '1:3',
  });
  assert.match(failed.failure, /NATIVE_BINDING_UNAVAILABLE/);
  assert.equal(failed.recovery.action, 'read-and-attach-in-editor');
  const request = browserRouteSchema.parse(failed.recovery.browserRoute);
  assert.deepEqual(request.required, ['page', 'canvas-drag', 'screenshot']);
  assert.equal(browserRoute(request).provider, 'ego');
  request.probes.ego = { status: 'missing' };
  assert.equal(browserRoute(request).provider, 'chrome-devtools');
  await assert.rejects(
    apply(scope, { op: 'update', nodeId: '1:3', props: { x: 52 } }),
    /READ_AFTER_ROLLBACK/,
  );
  const refreshed = await service.read({ scopeToken: scope.scopeToken });
  assert.equal(refreshed.revision, scope.revision);
  assert.equal(
    (await apply(refreshed, { op: 'update', nodeId: '1:3', props: { x: 52 } })).verified,
    true,
  );
  assert.equal(failed.rollback.verified, true);
  assert.equal(
    pixso.currentPage.children.some((n) => n.type === 'CONNECTOR'),
    false,
  );
});

test('unreadable SVG spacing is isolated, versioned and never overwritten', async () => {
  const { pixso, service, apply } = setup();
  const text = pixso.createText();
  pixso.currentPage.appendChild(text);
  Object.defineProperty(text, 'letterSpacing', {
    configurable: true,
    get() {
      throw Error('in get_letterSpacing');
    },
  });
  const scope = await service.begin({});
  const { scopeToken } = scope;
  const paged = await service.read({ scopeToken, page: { limit: 1 } });
  assert.equal(paged.revision, scope.revision);
  assert.equal(paged.snapshotWarnings.items[0].nodeId, text.id);
  assert.ok(
    (await service.audit({ scopeToken })).problems.some(
      (p) => p.rule === 'unreadable-property' && p.nodeId === text.id,
    ),
  );
  await assert.rejects(
    apply(scope, { op: 'update', nodeId: text.id, props: { text: 'unsupported' } }),
    /UNREADABLE_TEXT_STYLE/,
  );
  const sibling = await apply(scope, { op: 'update', nodeId: '1:3', props: { x: 52 } });
  assert.equal(sibling.verified, true);
  delete text.letterSpacing;
  const fresh = await service.read({ scopeToken });
  assert.notEqual(fresh.revision, sibling.revision);
  assert.equal(fresh.snapshotWarnings, undefined);
  Object.defineProperty(text, 'characters', {
    get() {
      throw Error('critical field');
    },
  });
  await assert.rejects(service.read({ scopeToken }), /critical field/);
});

test('paged reads retain full revision, traverse beyond 500 and reject stale continuations', async () => {
  const { pixso, service, frame } = setup();
  const parent = pixso.getNodeById('1:2');
  for (let i = 0; i < 550; i++) frame({ name: 'row' + i }, parent);
  const s = await service.begin({ rootId: parent.id });
  assert.equal(s.shown, 500);
  assert.equal(s.truncated, true);
  const read = (page) => service.read({ scopeToken: s.scopeToken, page });
  const a = await read({ nodeId: parent.id, limit: 20 });
  assert.equal(a.page.nextOffset, 20);
  assert.equal(a.page.total, 552);
  const b = await read({ offset: 500, revision: s.revision });
  assert.equal(b.page.rows.at(-1).name, 'row549');
  assert.equal(b.page.nextOffset, null);
  await assert.rejects(read({ nodeId: '2:2' }), /OUT_OF_SCOPE/);
  parent.children.at(-1).name = 'manual';
  await assert.rejects(read({ offset: 20, revision: s.revision }), /STALE_REVISION/);
});
test('digital human Web: compare row density, dialog variants, media and screenshot receipts', async () => {
  const { service, frame } = setup();
  const ref = frame({ width: 512, height: 48, cornerRadius: 8 });
  const source = await service.begin({ rootId: ref.id });
  const board = frame({ width: 1920, height: 1080 });
  const row = frame({ height: 72 }, board);
  const thumb = frame({ width: 72, height: 36 }, row);
  const first = frame({ width: 776, height: 370, y: 100, cornerRadius: 8 }, board);
  const second = frame({ width: 512, height: 416, x: 600, y: 100, cornerRadius: 8 }, board);
  const third = frame({ width: 512, height: 436, x: 1200, y: 100, cornerRadius: 8 }, board);
  const { scopeToken } = await service.begin({ rootId: board.id });
  const visualReview = visualReviewSchema.parse({
    representatives: [board.id],
    media: [thumb.id],
    comparisons: [
      {
        role: 'row',
        reference: reference(source, ref.id),
        properties: ['height'],
        nodeIds: [row.id],
      },
      {
        role: 'dialog',
        reference: reference(source, ref.id),
        properties: ['width', 'cornerRadius'],
        nodeIds: [first.id, second.id, third.id],
      },
    ],
    stateGroups: [
      {
        role: 'new',
        parentId: board.id,
        states: [
          { name: 'empty', nodeId: first.id },
          { name: 'filled', nodeId: second.id },
          { name: 'error' },
        ],
      },
    ],
  });
  const audit = (deliveryReview = false) =>
    service.audit({ scopeToken, visualReview, deliveryReview });
  const bad = await audit();
  assert.deepEqual(
    bad.visualReview.issues.map((i) => i.rule),
    [
      'baseline-mismatch',
      'baseline-mismatch',
      'missing-image',
      'state-overlap',
      'missing-state',
      'preview-required',
    ],
  );
  assert.deepEqual(
    bad.visualReview.issues.slice(0, 2).map((i) => [i.actual, i.expected]),
    [
      [72, 48],
      [776, 512],
    ],
  );
  await assert.rejects(audit(true), /DELIVERY_BLOCKED/);
  visualReview.stateGroups[0].states[2].nodeId = third.id;
  first.width = 512;
  row.height = 48;
  thumb.fills = [paint];
  await assert.rejects(audit(), /STALE_REVISION/);
  await service.read({ scopeToken });
  await service.preview({ scopeToken });
  const fixed = await audit();
  assert.deepEqual(fixed.visualReview.issues, []);
  assert.equal(fixed.visualReview.status, 'requires-visual-review');
  second.y += 5;
  await service.read({ scopeToken });
  assert.ok((await audit()).visualReview.issues.some((i) => i.rule === 'preview-required'));
  ref.width = 480;
  await service.read({ scopeToken: source.scopeToken });
  await assert.rejects(audit(), /STALE_REFERENCE/);
});

test('only real image responses on a stable revision qualify for review', async () => {
  const { service, upstream, pixso } = setup();
  const { scopeToken } = await service.begin({});
  const visualReview = { representatives: ['1:1'] };
  upstream.screenshot = async () => ({ content: [{ type: 'text', text: 'ok' }] });
  await service.preview({ scopeToken });
  assert.equal(
    (await service.audit({ scopeToken, visualReview })).visualReview.issues[0].rule,
    'preview-required',
  );
  upstream.screenshot = async () => {
    pixso.currentPage.name = 'changed';
    return { content: [{ type: 'image', data: 'x' }] };
  };
  await assert.rejects(service.preview({ scopeToken }), /STALE_REVISION/);
});

test('cross-file template transfers editable layout without copying children, text, or instance identity', async () => {
  const { service, frame, pixso, apply } = setup();
  const ref = frame({
    width: 512,
    height: 370,
    layoutMode: 'VERTICAL',
    primaryAxisSizingMode: 'AUTO',
    paddingLeft: 24,
    cornerRadius: 8,
  });
  frame({ name: 'private' }, ref);
  const source = await service.begin({ rootId: ref.id });
  pixso.fileKey = 'destination';
  const dest = await service.begin({ rootId: '1:2' });
  const op = {
    op: 'template',
    key: 'dialog',
    parentId: '1:2',
    reference: reference(source, ref.id),
    props: { name: 'Dialog' },
  };
  await assert.rejects(
    apply(dest, { ...op, reference: reference(source, '1:3') }),
    /REFERENCE_UNAVAILABLE/,
  );
  const result = await apply(dest, op);
  assert.equal(result.verified, true);
  const node = pixso.getNodeById(result.created.dialog);
  assert.equal(node.width, 512);
  assert.equal(node.paddingLeft, 24);
  assert.equal(node.primaryAxisSizingMode, 'AUTO');
  assert.equal(node.children.length, 0);
  assert.equal(node.name, 'Dialog');
  assert.equal(ref.children.length, 1);
});
test('nested product template reuses layout and local assets without leaking the old content', async () => {
  const { service, frame, pixso, apply } = setup();
  const card = frame({ layoutMode: 'VERTICAL', paddingLeft: 24, itemSpacing: 12, width: 316 });
  const picture = frame(
    { width: 268, height: 193, fills: [{ ...paint, imageHash: 'old-file' }] },
    card,
  );
  const bar = frame({ layoutAlign: 'STRETCH', height: 32 }, card);
  const label = Object.assign(pixso.createText(), {
    x: 12,
    y: 6,
    characters: 'old label',
    fontSize: 16,
    lineHeight: { unit: 'PIXELS', value: 22 },
  });
  bar.appendChild(label);
  const icon = frame({ type: 'INSTANCE', x: 249, y: 6 }, bar);
  frame({ name: '废稿', type: 'VECTOR' }, card);
  frame({ visible: false, type: 'VECTOR' }, bar);
  const source = await service.begin({ kind: 'reference', rootId: card.id });
  pixso.fileKey = 'destination';
  const destRoot = pixso.getNodeById('1:2');
  const photo = frame({ fills: [paint] }, destRoot);
  const local = frame({ name: '本地图标', type: 'VECTOR' }, destRoot);
  const dest = await service.begin({ rootId: destRoot.id });
  const items = [
    { nodeId: picture.id, props: { imageFill: { sourceId: photo.id, scaleMode: 'FIT' } } },
    { nodeId: label.id, props: { text: '会议一体机' } },
    { nodeId: icon.id, cloneId: local.id },
  ];
  const make = (overrides) => ({
    op: 'template',
    key: 'card',
    parentId: destRoot.id,
    props: { name: '产品卡片', x: 32 },
    reference: reference(source, card.id),
    subtree: { overrides },
  });
  await assert.rejects(apply(dest, make([])), /TEMPLATE_IMAGE_REQUIRED/);
  await assert.rejects(apply(dest, make(items.slice(0, 1))), /TEMPLATE_TEXT_REQUIRED/);
  await assert.rejects(apply(dest, make(items.slice(0, 2))), /UNSUPPORTED_TEMPLATE/);
  await assert.rejects(
    apply(dest, make([...items, { nodeId: 'missing' }])),
    /UNKNOWN_TEMPLATE_OVERRIDE/,
  );
  await assert.rejects(apply(dest, make([...items, items[0]])), /DUPLICATE_TEMPLATE_OVERRIDE/);
  await assert.rejects(
    apply(dest, make(items.map((i) => (i.cloneId ? { ...i, cloneId: card.id } : i)))),
    /TEMPLATE_REPLACEMENT_REQUIRED/,
  );
  const failed = await apply(
    dest,
    make(
      items.map((i) => (i.nodeId === label.id ? { ...i, props: { ...i.props, width: 666 } } : i)),
    ),
  );
  assert.equal(failed.rollback.verified, true);
  const fresh = await service.begin({ rootId: destRoot.id });
  const result = await apply(fresh, make(items));
  const copy = pixso.getNodeById(result.created.card);
  assert.equal(copy.children.length, 2);
  assert.equal(copy.itemSpacing, 12);
  assert.equal(copy.children[0].fills[0].imageHash, 'sample');
  assert.equal(copy.children[0].fills[0].scaleMode, 'FIT');
  assert.equal(copy.children[1].layoutAlign, 'STRETCH');
  const [title, graphic] = copy.children[1].children;
  assert.equal(title.characters, '会议一体机');
  assert.equal(title.x, 12);
  assert.equal(title.lineHeight.value, 22);
  assert.equal(graphic.type, 'VECTOR');
  assert.equal(graphic.x, 249);
  assert.equal(label.characters, 'old label');
  assert.equal(picture.fills[0].imageHash, 'old-file');
});

test('new product dialog retains overlay opacity, shadow, spacing and control order over a cloned list', async () => {
  const { service, frame, apply, pixso } = setup();
  const ref = frame({ width: 1920, height: 990 });
  const tint = { type: 'SOLID', opacity: 0.4, color: { r: 0, g: 0, b: 0 } };
  const mask = Object.assign(pixso.createRectangle(), { width: 1920, height: 990, fills: [tint] });
  ref.appendChild(mask);
  const dialog = frame(
    {
      x: 660,
      y: 115,
      width: 600,
      height: 760,
      layoutMode: 'VERTICAL',
      paddingTop: 24,
      itemSpacing: 20,
      cornerRadius: 8,
      effects: [
        {
          type: 'DROP_SHADOW',
          color: { r: 0, g: 0, b: 0, a: 0.12 },
          radius: 16,
          offset: { x: 0, y: 4 },
        },
      ],
    },
    ref,
  );
  const title = pixso.createText();
  dialog.appendChild(title);
  frame({ height: 40, layoutAlign: 'STRETCH' }, dialog);
  const footer = frame({ layoutMode: 'HORIZONTAL', itemSpacing: 16 }, dialog);
  const cancel = pixso.createText(),
    submit = pixso.createText();
  footer.appendChild(cancel);
  footer.appendChild(submit);
  const source = await service.begin({ kind: 'reference', rootId: ref.id });
  pixso.fileKey = 'dest';
  const list = frame({ width: 1920, height: 990 });
  const dest = await service.begin({});
  const copy = await apply(
    dest,
    { op: 'clone', key: 'page', parentId: '1:1', sourceId: list.id },
    {
      op: 'template',
      key: 'overlay',
      parentId: '$page',
      props: { x: 0, y: 0, fill: null },
      reference: reference(source, ref.id),
      subtree: {
        overrides: [title, cancel, submit].map((n, i) => ({
          nodeId: n.id,
          props: { text: ['新建产品', '取消', '确定'][i] },
        })),
      },
    },
  );
  const [shade, panel] = pixso.getNodeById(copy.created.overlay).children;
  assert.equal(shade.opacity, 0.4);
  assert.equal(panel.x, 660);
  assert.equal(panel.effects[0].radius, 16);
  assert.equal(panel.paddingTop, 24);
  assert.equal(panel.children[0].characters, '新建产品');
  assert.deepEqual(
    panel.children[2].children.map((n) => n.characters),
    ['取消', '确定'],
  );
  assert.equal(list.children.length, 0);
});

test('expanded templates obey reference, revision and aggregate operation limits', async () => {
  const { service, frame, apply, pixso } = setup();
  const ref = frame({});
  for (let i = 0; i < 49; i++) frame({}, ref);
  const source = await service.begin({ kind: 'reference', rootId: ref.id });
  pixso.fileKey = 'dest';
  const dest = await service.begin({ rootId: '1:2' });
  const op = {
    op: 'template',
    key: 'dialog',
    parentId: '1:2',
    reference: reference(source, ref.id),
    subtree: {},
  };
  await assert.rejects(
    apply(dest, { ...op, reference: reference(dest, '1:2') }),
    /TEMPLATE_REFERENCE_REQUIRED/,
  );
  await assert.rejects(
    apply(dest, { ...op, reference: { ...op.reference, revision: 'old' } }),
    /STALE_REFERENCE/,
  );
  await assert.rejects(
    apply(dest, op, { op: 'insert', kind: 'frame', key: 'extra', parentId: '1:2' }),
    /TEMPLATE_BATCH_LIMIT/,
  );
  assert.equal(pixso.getNodeById('1:2').children.length, 1);
  assert.equal(Object.keys((await apply(dest, op)).created).length, 50);
});

test('scoped image paint, line height, shadow and layout survive readback and rollback', async () => {
  const { service, frame, pixso, apply } = setup();
  const src = frame({ fills: [paint] });
  const dest = await service.begin({});
  const text = {
    op: 'update',
    nodeId: '1:3',
    props: { lineHeight: { unit: 'PIXELS', value: 20 } },
  };
  const image = {
    op: 'update',
    nodeId: '1:2',
    props: {
      imageFill: { sourceId: src.id, scaleMode: 'FIT' },
      effects: [
        {
          type: 'DROP_SHADOW',
          color: { r: 0, g: 0, b: 0, a: 0.08 },
          radius: 8,
          offset: { x: 0, y: 4 },
        },
      ],
      layoutMode: 'VERTICAL',
      primaryAxisAlignItems: 'CENTER',
    },
  };
  await assert.rejects(
    apply(dest, { ...image, props: { imageFill: { sourceId: '2:2', scaleMode: 'FIT' } } }),
    /OUT_OF_SCOPE/,
  );
  await assert.rejects(apply(dest, { ...text, nodeId: '1:2' }), /TEXT_REQUIRED/);
  const failure = await apply(dest, text, image, {
    op: 'insert',
    kind: 'frame',
    key: 'bad',
    parentId: '1:1',
    props: { width: 666 },
  });
  assert.equal(failure.rollback.verified, true);
  const s = await service.begin({});
  const result = await apply(s, text, image);
  assert.equal(result.verified, true);
  const target = pixso.getNodeById('1:2');
  assert.equal(target.fills[0].scaleMode, 'FIT');
  assert.equal(target.effects[0].radius, 8);
  assert.equal(target.primaryAxisAlignItems, 'CENTER');
  assert.equal(pixso.getNodeById('1:3').lineHeight.value, 20);
  assert.equal(src.fills[0].scaleMode, 'FILL');
});

test('modal returns are notes, while opening and continuing to a different page need connectors', async () => {
  const { service, frame, apply } = setup();
  const section = frame({ type: 'SECTION' });
  const list = frame({ x: 0, width: 300 }, section);
  const create = frame({ x: 230, width: 60 }, list);
  const form = frame({ x: 600, width: 300 }, section);
  const confirm = frame({ name: '确定' }, frame({}, form));
  const detail = frame({ x: 1200, width: 300 }, section);
  const forward = { from: create.id, to: form.id, opensOverlay: true };
  const back = { from: confirm.id, to: list.id };
  const next = { from: confirm.id, to: detail.id };
  const line = frame(
    {
      type: 'CONNECTOR',
      connectorStart: { endpointNodeId: create.id },
      connectorEnd: { endpointNodeId: form.id },
    },
    section,
  );
  const scope = await service.begin({});
  const { scopeToken } = scope;
  const { routePlan } = await service.read({
    scopeToken,
    routing: { steps: [back, forward, next] },
  });
  assert.equal(routePlan[0].status, 'note-only');
  assert.equal(routePlan[0].points, undefined);
  assert.ok(routePlan[1].points);
  assert.ok(routePlan[2].points);
  const op = (key, step) => ({ op: 'connector', key, parentId: section.id, ...step });
  await assert.rejects(
    apply(scope, op('open', forward), op('back', back)),
    /REDUNDANT_OVERLAY_RETURN/,
  );
  await assert.rejects(
    apply(
      scope,
      { op: 'insert', key: 'picker', kind: 'frame', parentId: section.id, props: {} },
      { op: 'insert', key: 'ok', kind: 'frame', parentId: '$picker', props: {} },
      op('choose', { from: confirm.id, to: '$picker', opensOverlay: true }),
      op('fill', { from: '$ok', to: form.id }),
    ),
    /REDUNDANT_OVERLAY_RETURN/,
  );
  const open = { ...forward, action: '新建', connectorId: line.id };
  const audit = async (steps, textChecks) => {
    await service.read({ scopeToken });
    await service.preview({ scopeToken, nodeId: section.id });
    const visualReview = visualReviewSchema.parse({
      representatives: [section.id],
      steps,
      textChecks,
      modules: [
        {
          sectionId: section.id,
          boards: [list, form, detail].map(({ id }) => ({ boardId: id, noteIds: [] })),
        },
      ],
    });
    return (await service.audit({ scopeToken, visualReview, interactionFlow: true })).visualReview
      .issues;
  };
  assert.deepEqual(await audit([open, { ...back, action: '确定' }]), []);
  assert.deepEqual(
    (await audit([open, { ...next, action: '确定' }])).map((i) => i.rule),
    ['missing-step-connector'],
  );
  const extra = frame(
    {
      type: 'CONNECTOR',
      connectorStart: { endpointNodeId: confirm.id },
      connectorEnd: { endpointNodeId: list.id },
    },
    section,
  );
  for (const steps of [[open], [open, { ...back, action: '取消', connectorId: extra.id }]]) {
    const issues = await audit(steps);
    assert.deepEqual(
      issues.map((i) => i.rule),
      ['redundant-overlay-return'],
    );
    assert.equal(issues[0].connectorId, extra.id);
  }
  extra.visible = false;
  const count = frame({ type: 'TEXT', characters: '0/128' }, form);
  const expected = {
    role: '关键词计数',
    source: '测试需求第 2 条',
    nodeId: count.id,
    expected: '0/20',
  };
  assert.deepEqual(
    (await audit([open], [expected])).map((i) => i.rule),
    ['business-text-mismatch'],
  );
  count.characters = '0/20';
  assert.deepEqual(await audit([open], [expected]), []);
});

test('module review catches an overlaid board, a distant note and a whole-screen trigger', async () => {
  const { service, frame, pixso } = setup();
  const section = frame({ type: 'SECTION' });
  const board = frame({ width: 400, height: 300 }, section);
  const dest = frame({ x: 900 });
  const note = frame({ x: 800, y: 0 }, section);
  const layout = {
    sectionId: section.id,
    boards: [
      { boardId: board.id, noteIds: [note.id] },
      { boardId: dest.id, noteIds: [] },
    ],
  };
  const { scopeToken } = await service.begin({});
  await assert.rejects(
    service.audit({ scopeToken, deliveryReview: true, interactionFlow: true }),
    /INTERACTION_REVIEW_REQUIRED/,
  );
  const review = async (from) =>
    (
      await service.audit({
        scopeToken,
        visualReview: {
          representatives: [section.id],
          modules: [layout],
          steps: [{ action: '新建产品', from, to: dest.id }],
        },
      })
    ).visualReview.issues.map((i) => i.rule);
  const issues = await review(board.id);
  for (const rule of [
    'module-board-mismatch',
    'note-not-beside-board',
    'step-control-or-destination-mismatch',
    'missing-step-connector',
  ])
    assert.ok(issues.includes(rule));
  section.appendChild(dest);
  note.x = 420;
  const button = frame({ name: '新建产品' }, board);
  await service.read({ scopeToken });
  assert.deepEqual(await review(button.id), ['missing-step-connector', 'preview-required']);
});
test('placing an existing board in a native section preserves identity and rolls back its sibling position', async () => {
  const { service, frame, pixso, apply } = setup();
  pixso.createSection = () => Object.assign(pixso.createFrame(), { type: 'SECTION' });
  const page = pixso.currentPage;
  page.insertChild = function (index, n) {
    this.appendChild(n);
    this.children.pop();
    this.children.splice(index, 0, n);
  };
  const board = frame({ x: 17, y: 23 });
  const index = page.children.indexOf(board);
  const s = await service.begin({});
  const create = {
    op: 'insert',
    kind: 'section',
    key: 'section',
    parentId: page.id,
    props: { name: '产品清单' },
  };
  const place = { op: 'place-in-section', nodeId: board.id, parentId: '$section', x: 80, y: 90 };
  const failed = await apply(s, create, place, {
    op: 'insert',
    kind: 'frame',
    key: 'bad',
    parentId: page.id,
    props: { width: 666 },
  });
  assert.equal(failed.rollback.verified, true);
  assert.equal(page.children[index], board);
  assert.equal(board.x, 17);
  const good = await apply(await service.begin({}), create, place);
  assert.equal(board.parent.id, good.created.section);
  assert.equal(board.y, 90);
});

function steps(referenceNodeId, ruleId = 'product') {
  return drawingStepsSchema.parse([
    {
      id: 'card',
      requirement: 'PRD 启用开关',
      referenceNodeId,
      ruleIds: [ruleId],
      draw: '卡片右下',
      annotation: '关联开关',
      prompt: '切换失败',
      tool: 'both',
      acceptance: '不遮挡',
    },
  ]);
}
function checkpoint(scope, sectionId, nodeId, ref, extra = {}) {
  return checkpointSchema.parse({
    scopeToken: scope.scopeToken,
    expectedRevision: scope.revision,
    sectionId,
    stepId: 'card',
    nodeId,
    reference: ref,
    referenceShot: 'ref.png',
    standardShot: 'standard.png',
    resultShot: 'result.png',
    observed: '开关反馈与规范一致',
    outcome: 'accepted',
    ...extra,
  });
}
function noteRule(sourceIds, modules = ['产品清单']) {
  return {
    id: 'product',
    check: 'note',
    when: '卡片',
    requirement: '开关默认关闭，切换反馈',
    sourceIds,
    modules,
    terms: ['默认关闭', '反馈'],
  };
}
test('initial drafts require every standard topic, section and linked note before expanding', async (t) => {
  const { service, pixso, apply, frame, upstream } = setup();
  const dir = mkdtempSync(join(tmpdir(), 'draft-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  service.drafts = new DraftStore(dir);
  pixso.createSection = () => Object.assign(pixso.createFrame(), { type: 'SECTION' });
  const standard = 'UI/UX设计标注系统';
  pixso.root.name = standard;
  const pages = ['关于系统', '使用说明', '控件'].map((name) => {
    const page = pixso.currentPage.clone();
    page.name = name;
    pixso.root.appendChild(page);
    return page;
  });
  // 首稿必须绑过参考 scope；用一个 VERTICAL 容器模拟参考文件版式。
  const refFrame = frame({ width: 800, layoutMode: 'VERTICAL' });
  const bound = await service.begin({ rootId: refFrame.id, kind: 'reference' });
  const s = await service.begin({ initialDraft: true });
  const modules = ['产品清单', '问答素材库', '知识库'].map((name) => ({
    name,
    entry: '侧栏入口',
    drawingSteps: steps(refFrame.id),
    fields: ['字段1'],
  }));
  const outline = (rules) => service.outline({ scopeToken: s.scopeToken, modules, rules });
  const section = {
    op: 'insert',
    kind: 'section',
    key: 'product',
    parentId: pixso.currentPage.id,
    props: { name: '产品清单「hd-design」' },
  };
  await assert.rejects(apply(s, section), /DRAFT_STANDARDS_REQUIRED/);
  for (const page of pages) await service.reference({ documentName: standard, nodeId: page.id });
  await assert.rejects(outline([noteRule([pages[0].id])]), /UNCOVERED_STANDARD_TOPICS/);
  const rules = [
    noteRule(
      pages.map((page) => page.id),
      modules.map((m) => m.name),
    ),
  ];
  await outline(rules);
  await assert.rejects(
    apply(s, { ...section, props: { name: '知识库 / 问答素材库 / 产品清单' } }),
    /IA_DRIFT/,
  );
  let updated = await apply(s, section);
  const sectionId = updated.created.product;
  await assert.rejects(apply(updated, section), /DRAFT_REPRESENTATIVE_REQUIRED/);
  const prod = pixso.getNodeById(sectionId);
  const board = frame({ width: 100, height: 100 }, prod);
  const note = frame({ x: 130, y: 0, width: 100, height: 80 }, prod);
  const review = async () => {
    updated = await service.read({ scopeToken: s.scopeToken });
    await service.preview({ scopeToken: s.scopeToken, nodeId: sectionId });
    return service.audit({
      scopeToken: s.scopeToken,
      visualReview: {
        representatives: [sectionId],
        ruleEvidence: [{ sectionId, nodeId: note.id, ruleId: 'product' }],
        modules: [{ sectionId, boards: [{ boardId: board.id, noteIds: [note.id] }] }],
      },
    });
  };
  assert.ok(
    (await review()).visualReview.issues.some((i) => i.rule === 'annotation-instance-required'),
  );
  await assert.rejects(apply(updated, section), /DRAFT_REPRESENTATIVE_REQUIRED/);
  const family = service.library({
    libraryId: 'hd-annotations',
    page: '控件',
    query: '模块交互说明',
  }).families[0];
  note.type = 'INSTANCE';
  note.mainComponent = {
    key: service.library({ libraryId: 'hd-annotations', familyId: family.familyId }).variants[0]
      .key,
  };
  const body = pixso.createText();
  note.appendChild(body);
  body.characters = '默认关闭';
  assert.ok(
    (await review()).visualReview.issues.some((i) => i.rule === 'annotation-evidence-required'),
  );
  const other = new DesignService(upstream, new DraftStore(dir));
  const rebound = await other.begin({ rootId: board.id });
  assert.equal(rebound.annotationPlan.current, '产品清单');
  await assert.rejects(
    other.patch({
      scopeToken: rebound.scopeToken,
      expectedRevision: rebound.revision,
      operations: [section],
    }),
    /DRAFT_STANDARDS_REQUIRED/,
  );
  await assert.rejects(apply(await service.begin({}), section), /DRAFT_REPRESENTATIVE_REQUIRED/);
  body.characters += '，切换后反馈';
  assert.ok((await review()).visualReview.issues.some((i) => i.rule === 'step-review-required'));
  await service.checkpoint(
    checkpoint(updated, sectionId, sectionId, reference(bound, refFrame.id)),
  );
  assert.deepEqual((await review()).visualReview.issues, []);
  assert.equal((await other.begin({})).annotationPlan.current, '问答素材库');
  await assert.rejects(apply(updated, section), /IA_DRIFT/);
  await assert.rejects(
    service.audit({ scopeToken: s.scopeToken, deliveryReview: true }),
    /DRAFT_REPRESENTATIVE_REQUIRED/,
  );
  const next = await apply(updated, { ...section, props: { name: '问答素材库' } });
  assert.ok(next.verified);
  await assert.rejects(
    apply(next, { op: 'update', nodeId: board.id, props: { width: 110 } }),
    /DRAFT_MODULE_SCOPE/,
  );
  body.characters = '手动修改';
  assert.equal(
    (await service.read({ scopeToken: s.scopeToken })).annotationPlan.current,
    '产品清单',
  );
  pages[1].children[0].children[0].characters = '规范变动';
  await service.reference({ documentName: standard, nodeId: pages[1].id });
  await assert.rejects(apply(await service.begin({}), section), /DRAFT_STANDARDS_CHANGED/);
});

// 首稿硬约束：跨文件参考必须绑定、IA 必须登记、section 名需命中模块、新建 frame 必须声明 AutoLayout。
async function setupInitialDraft() {
  const ctx = setup();
  const { service, frame, pixso } = ctx;
  pixso.createSection = () => Object.assign(pixso.createFrame(), { type: 'SECTION' });
  // 跳过 DRAFT_STANDARDS_REQUIRED：合成规范读取回执，不涉及真实读取。
  service.references.set('UI/UX设计标注系统', {
    documentName: 'UI/UX设计标注系统',
    pages: {
      关于系统: { nodeId: 'ref-a', sources: ['ref-a'], topics: [{ id: 'ref-a' }] },
      使用说明: { nodeId: 'ref-b', sources: ['ref-b'], topics: [{ id: 'ref-b' }] },
      控件: { nodeId: 'ref-c', sources: ['ref-c'], topics: [{ id: 'ref-c' }] },
    },
  });
  // 参考 scope 用另一个 fileKey 模拟真实的跨文件场景。
  const ref = frame({ width: 800, layoutMode: 'VERTICAL' });
  const refScope = await service.begin({ rootId: ref.id, kind: 'reference' });
  pixso.fileKey = 'destination';
  return { ...ctx, ref, refScope };
}

test('reuse checks prefer matching components and layers before system UI and design', async () => {
  const { service, ref } = await setupInitialDraft();
  service.drafts = new DraftStore(null);
  const { scopeToken } = await service.begin({ initialDraft: true });
  const outline = (reuse) =>
    service.outline({
      scopeToken,
      modules: [
        {
          name: '产品清单',
          entry: '列表',
          fields: ['图片'],
          drawingSteps: drawingStepsSchema.parse([
            { ...steps(ref.id)[0], reuse: { evidence: '已核对素材详情及可用权限', ...reuse } },
          ]),
        },
      ],
      rules: [noteRule(['ref-a', 'ref-b', 'ref-c'])],
    });
  const candidates = { component: 'available', layers: 'available', system: 'available' };
  assert.equal((await outline(candidates)).annotationPlan.reuseMethod, 'component');
  candidates.component = 'unavailable';
  assert.equal((await outline(candidates)).annotationPlan.reuseMethod, 'layers');
  candidates.layers = 'unavailable';
  assert.equal((await outline(candidates)).annotationPlan.reuseMethod, 'system');
  await assert.rejects(outline({ ...candidates, system: undefined }), /REUSE_CHECK_REQUIRED/);
  await assert.rejects(outline({ ...candidates, layers: undefined }), /REUSE_CHECK_REQUIRED/);
  assert.equal(
    (await outline({ ...candidates, system: 'excluded' })).annotationPlan.reuseMethod,
    'design',
  );
});

test('failed layer copy can switch to measured UI without replacing the section or its Pixso baseline', async () => {
  const { service, ref, refScope, apply, pixso, frame } = await setupInitialDraft();
  service.drafts = new DraftStore(null);
  const scope = await service.begin({ initialDraft: true });
  const { scopeToken } = scope;
  const drawingSteps = steps(ref.id);
  drawingSteps[0].reuse = {
    component: 'unavailable',
    layers: 'available',
    evidence: '目标为普通组合',
  };
  await service.outline({
    scopeToken,
    modules: [{ name: '产品清单', entry: '列表', fields: ['图片'], drawingSteps }],
    rules: [noteRule(['ref-a', 'ref-b', 'ref-c'])],
  });
  const { created } = await apply(scope, {
    op: 'insert',
    kind: 'section',
    parentId: '1:1',
    key: 'sec',
    props: { name: '产品清单「hd-design」' },
  });
  const board = frame({ width: 1920 }, pixso.getNodeById(created.sec));
  const fresh = await service.read({ scopeToken });
  await service.preview({ scopeToken, nodeId: board.id });
  const proof = checkpoint(fresh, created.sec, board.id, reference(refScope, ref.id), {
    reuse: {
      component: 'unavailable',
      layers: 'unavailable',
      system: 'available',
      evidence: '组合不可复制。我的空间 → 素材详情，宽 1208px',
    },
    referenceShot: 'system-state',
    provider: 'chrome-devtools',
    observed: '核对属性栏宽度和预览区',
  });
  await assert.rejects(
    service.checkpoint({ ...proof, reference: { ...proof.reference, nodeId: 'missing' } }),
    /REFERENCE_UNAVAILABLE/,
  );
  const result = await service.checkpoint(proof);
  assert.match(result.executionMarkdown, /实际系统 UI 还原.*我的空间/);
  assert.match(result.executionMarkdown, /核验工具 chrome-devtools/);
  assert.equal(result.annotationPlan.modules[0].sectionId, created.sec);
  assert.equal(result.annotationPlan.currentStep, null);
});

test('initialDraft patch blocks when no reference scope has been bound', async () => {
  const ctx = setup();
  const { service, apply, pixso } = ctx;
  pixso.createSection = () => Object.assign(pixso.createFrame(), { type: 'SECTION' });
  service.references.set('UI/UX设计标注系统', {
    pages: {
      关于系统: { sources: ['ref-a'], topics: [] },
      使用说明: { sources: ['ref-b'], topics: [] },
      控件: { sources: ['ref-c'], topics: [] },
    },
  });
  const draft = await service.begin({ initialDraft: true });
  await service.outline({
    scopeToken: draft.scopeToken,
    rules: [noteRule(['ref-a', 'ref-b', 'ref-c'])],
    modules: [
      { name: '产品清单', entry: '侧栏入口', fields: ['字段1'], drawingSteps: steps('1:2') },
    ],
  });
  await assert.rejects(
    apply(draft, {
      op: 'insert',
      kind: 'section',
      key: 'sec',
      parentId: '1:1',
      props: { name: '产品清单「hd-design」' },
    }),
    /CROSS_FILE_REFERENCE_UNBOUND/,
  );
});

test('initialDraft patch blocks when pixso_outline has not registered modules', async () => {
  const { service, apply } = await setupInitialDraft();
  const draft = await service.begin({ initialDraft: true });
  await assert.rejects(
    apply(draft, {
      op: 'insert',
      kind: 'section',
      key: 'sec',
      parentId: '1:1',
      props: { name: '产品清单「hd-design」' },
    }),
    /IA_OUTLINE_REQUIRED/,
  );
});

test('initialDraft patch blocks when section name does not match any registered module', async () => {
  const { service, apply } = await setupInitialDraft();
  const draft = await service.begin({ initialDraft: true });
  await service.outline({
    scopeToken: draft.scopeToken,
    rules: [noteRule(['ref-a', 'ref-b', 'ref-c'])],
    modules: [
      { name: '产品清单', entry: '侧栏入口', fields: ['字段1'], drawingSteps: steps('1:2') },
    ],
  });
  await assert.rejects(
    apply(draft, {
      op: 'insert',
      kind: 'section',
      key: 'sec',
      parentId: '1:1',
      props: { name: '问答素材库「hd-design」' },
    }),
    /IA_DRIFT/,
  );
});

test('initialDraft patch blocks when a new frame omits HORIZONTAL or VERTICAL layoutMode', async () => {
  const { service, apply } = await setupInitialDraft();
  const draft = await service.begin({ initialDraft: true });
  await service.outline({
    scopeToken: draft.scopeToken,
    rules: [noteRule(['ref-a', 'ref-b', 'ref-c'])],
    modules: [
      { name: '产品清单', entry: '侧栏入口', fields: ['字段1'], drawingSteps: steps('1:2') },
    ],
  });
  const section = {
    op: 'insert',
    kind: 'section',
    key: 'sec',
    parentId: '1:1',
    props: { name: '产品清单「hd-design」' },
  };
  const loose = {
    op: 'insert',
    kind: 'frame',
    key: 'body',
    parentId: '$sec',
    props: { width: 1200, height: 800 },
  };
  await assert.rejects(apply(draft, section, loose), /AUTOLAYOUT_REQUIRED/);
  const laidOut = { ...loose, props: { ...loose.props, layoutMode: 'VERTICAL' } };
  const ok = await apply(draft, section, laidOut);
  assert.equal(ok.verified, true);
});

test('non-initialDraft patch still accepts absolute-positioned frames', async () => {
  const { service, apply } = setup();
  const scope = await service.begin({});
  const ok = await apply(scope, {
    op: 'insert',
    kind: 'frame',
    key: 'legacy',
    parentId: '1:1',
    props: { width: 400, height: 300 },
  });
  assert.equal(ok.verified, true);
});
test('browser evidence is scoped to the current version and standards resume only for the bound task', async () => {
  const { service, ref, refScope, apply, upstream, pixso } = await setupInitialDraft();
  const receipt = service.references.get('UI/UX设计标注系统');
  receipt.fileKey = 'standard';
  for (const page of Object.values(receipt.pages)) page.fingerprint = page.nodeId;
  const scope = await service.begin({ initialDraft: true });
  const args = {
    scopeToken: scope.scopeToken,
    modules: [{ name: '产品清单', entry: '管理', fields: ['名称'], drawingSteps: steps(ref.id) }],
    rules: [noteRule(['ref-a', 'ref-b', 'ref-c'])],
  };
  await assert.rejects(
    service.outline(args, { requireNativePlan: true }),
    /NATIVE_ANNOTATION_PLAN_REQUIRED/,
  );
  args.modules[0].nativeSkipReason = '仅涉及模块级说明';
  await service.outline(args, { requireNativePlan: true });
  const ins = await apply(scope, {
    op: 'insert',
    key: 'sec',
    parentId: '1:1',
    kind: 'section',
    props: { name: '产品清单' },
  });
  const nodeId = ins.created.sec;
  const current = await service.read({ scopeToken: scope.scopeToken });
  const provider = 'ego';
  const report = {
    fileKey: 'destination',
    pageId: scope.scope.pageId,
    nodeId,
    provider,
    revision: current.revision,
    shot: 'result.png',
    observed: '检查首屏',
  };
  const proof = checkpoint(current, nodeId, nodeId, reference(refScope, ref.id), {
    provider,
    browserPreview: report,
  });
  for (const bad of [
    { fileKey: 'other' },
    { pageId: 'other' },
    { revision: 'other' },
    { provider: 'chrome-devtools' },
    { shot: 'different' },
  ])
    await assert.rejects(
      service.checkpoint({ ...proof, browserPreview: { ...report, ...bad } }),
      /BROWSER_PREVIEW_MISMATCH/,
    );
  const done = await service.checkpoint(proof);
  assert.equal(done.annotationPlan.currentStep, null);
  const next = service.reconnect(upstream);
  await assert.rejects(next.read({ scopeToken: scope.scopeToken }), /SCOPE_EXPIRED/);
  const bound = await next.begin({});
  const edit = {
    scopeToken: bound.scopeToken,
    expectedRevision: bound.revision,
    operations: [{ op: 'update', nodeId, props: { width: 777 } }],
  };
  await assert.rejects(next.patch(edit), /CROSS_FILE_REFERENCE_UNBOUND/);
  await next.begin({ kind: 'reference', rootId: ref.id });
  assert.ok((await next.patch(edit)).verified);
  assert.equal(next.session(bound.scopeToken).browserPreviews.size, 0);
  pixso.fileKey = 'different-target';
  const other = await next.begin({});
  assert.equal(next.standards(next.session(other.scopeToken)), undefined);
});

test('native control annotations block delivery until the right control is checked again after refresh', async () => {
  const { service, apply, ref, refScope, pixso, frame } = await setupInitialDraft();
  const scope = await service.begin({ initialDraft: true });
  const names = ['问答', '产品'];
  const rule = noteRule(['ref-a', 'ref-b', 'ref-c'], names);
  const native = {
    ...rule,
    check: 'native',
    id: 'toggle',
    category: '交互说明',
    terms: ['确认启用'],
  };
  const modules = names.map((name) => ({
    name,
    entry: '管理',
    fields: ['状态'],
    drawingSteps: steps(ref.id).map((s) => ({ ...s, ruleIds: [rule.id, native.id] })),
  }));
  const { scopeToken } = scope;
  await service.outline(
    { scopeToken, modules, rules: annotationRulesSchema.parse([rule, native]) },
    { requireNativePlan: true },
  );
  const libraryId = 'hd-annotations';
  const familyId = service.library({ libraryId, query: '模块交互说明' }).families[0].familyId;
  const key = service.library({ libraryId, familyId }).variants[0].key;
  const evidence = {
    representatives: [],
    modules: [],
    ruleEvidence: [],
    nativeAnnotations: [],
    browserPreviews: [],
  };
  let current = scope;
  for (const name of names) {
    const sectionId = (
      await apply(current, {
        op: 'insert',
        key: 's',
        parentId: '1:1',
        kind: 'section',
        props: { name, width: 800, height: 300 },
      })
    ).created.s;
    const section = pixso.getNodeById(sectionId);
    const board = frame({ width: 150, height: 100 }, section);
    const control = frame({ width: 40 }, board);
    const note = frame({ type: 'INSTANCE', mainComponent: { key }, x: 170 }, section);
    note.appendChild(Object.assign(pixso.createText(), { characters: rule.terms.join(' ') }));
    current = await service.read({ scopeToken });
    const revision = current.revision;
    const report = {
      sectionId,
      controlId: control.id,
      ruleId: native.id,
      provider: 'ego',
      revision,
      category: native.category,
      text: '确认启用',
      reopenedShot: 'reopened' + name,
      refreshedShot: 'refreshed' + name,
    };
    const visualReview = {
      representatives: [sectionId],
      modules: [{ sectionId, boards: [{ boardId: board.id, noteIds: [note.id] }] }],
      ruleEvidence: [{ sectionId, nodeId: note.id, ruleId: rule.id }],
      browserPreviews: [
        {
          provider: 'ego',
          revision,
          nodeId: sectionId,
          pageId: scope.scope.pageId,
          fileKey: 'destination',
          shot: 'screen' + name,
          observed: '看过模块',
        },
      ],
    };
    await service.preview({ scopeToken, nodeId: board.id });
    await service.checkpoint(checkpoint(current, sectionId, board.id, reference(refScope, ref.id)));
    if (name === names[0]) {
      const first = await service.audit({
        scopeToken,
        visualReview,
        deferReason: '刷新后未显示注释，需复测',
      });
      assert.equal(first.annotationPlan.current, names[1]);
      assert.equal(
        first.annotationPlan.modules[0].deferred.issues[0].rule,
        'native-annotation-required',
      );
      assert.equal((await service.begin({})).annotationPlan.current, names[1]);
    } else {
      const next = await service.audit({
        scopeToken,
        visualReview: { ...visualReview, nativeAnnotations: [report] },
      });
      assert.equal(next.annotationPlan.current, names[0]);
    }
    evidence.nativeAnnotations.push(report);
    for (const field of Object.keys(visualReview)) evidence[field].push(...visualReview[field]);
  }
  const submit = () =>
    service.audit({
      scopeToken,
      deliveryReview: true,
      visualReview: visualReviewSchema.parse(evidence),
    });
  await assert.rejects(submit(), /BROWSER_PREVIEW_MISMATCH/);
  evidence.browserPreviews[0].revision = current.revision;
  await assert.rejects(submit(), /native-annotation-required/);
  evidence.nativeAnnotations[0].revision = current.revision;
  const proof = evidence.nativeAnnotations[0];
  for (const bad of [
    { category: '状态说明' },
    { text: '无关' },
    { controlId: evidence.nativeAnnotations[1].controlId },
    { refreshedShot: proof.reopenedShot },
  ]) {
    evidence.nativeAnnotations[0] = { ...proof, ...bad };
    await assert.rejects(submit(), /native-annotation-required/);
  }
  evidence.nativeAnnotations[0] = proof;
  const final = await submit();
  assert.equal(final.annotationPlan.current, null);
  assert.equal(final.visualReview.browserPreviewReports.length, 2);
  assert.equal(final.visualReview.nativeAnnotationReports.length, 2);
});

test('首稿实际连线沿画板向下折时，审计指出可直达的落点', () => {
  const tree = {
    id: 'section',
    type: 'SECTION',
    width: 4800,
    height: 1400,
    children: [
      {
        id: 'list',
        type: 'FRAME',
        x: 100,
        y: 208,
        width: 1920,
        height: 1080,
        children: [{ id: 'add', type: 'FRAME', x: 1744, y: 248, width: 128, height: 40 }],
      },
      { id: 'form', type: 'FRAME', x: 2820, y: 208, width: 1920, height: 1080 },
      {
        id: 'line',
        type: 'CONNECTOR',
        x: 1972,
        y: 476,
        width: 848,
        height: 272,
        strokeWeight: 2,
        dashPattern: [6, 3],
      },
    ],
  };
  const review = () =>
    reviewDesign(
      tree,
      {
        representatives: ['section'],
        steps: [
          { action: '新建问答', from: 'add', to: 'form', connectorId: 'line', styleFrom: {} },
        ],
      },
      undefined,
      new Set(['section']),
      true,
      true,
      [],
      () => ({ values: { dashPattern: [6, 3] }, visualCheck: [] }),
    );
  const result = review();
  assert.equal(result.issues[0].rule, 'unnecessary-connector-bend');
  assert.deepEqual(result.issues[0].expected, [
    [1972, 476],
    [2820, 476],
  ]);
  tree.children[2].height = 0;
  assert.deepEqual(review().issues, []);
});

test('a missing line stays pending across modules but unreadable endpoints allow delivery', async () => {
  const { service, apply, pixso, ref, refScope, frame } = await setupInitialDraft();
  const sample = {
    type: 'CONNECTOR',
    strokes: [{ type: 'SOLID', color: { r: 0, g: 0.3, b: 1 } }],
    strokeWeight: 2,
    dashPattern: [6, 3],
  };
  const referenceLine = frame(sample);
  const styleFrom = {
    designer: reference(
      await service.begin({ kind: 'reference', rootId: referenceLine.id }),
      referenceLine.id,
    ),
  };
  const scope = await service.begin({ initialDraft: true });
  const names = ['问答', '产品'];
  const rule = noteRule(['ref-a', 'ref-b', 'ref-c'], names);
  await service.outline({
    scopeToken: scope.scopeToken,
    modules: names.map((name) => ({
      name,
      entry: '管理',
      fields: ['名称'],
      drawingSteps: steps(ref.id, rule.id),
    })),
    rules: [rule],
  });
  const libraryId = 'hd-annotations';
  const familyId = service.library({ libraryId, query: '模块交互说明' }).families[0].familyId;
  const key = service.library({ libraryId, familyId }).variants[0].key;
  const evidence = { representatives: [], modules: [], ruleEvidence: [], steps: [] };
  let current = scope;
  for (const name of names) {
    const result = await apply(current, {
      op: 'insert',
      key: 's',
      parentId: '1:1',
      kind: 'section',
      props: { name, width: 800, height: 300 },
    });
    const sectionId = result.created.s;
    const section = pixso.getNodeById(sectionId);
    const board = frame({ width: 150, height: 100 }, section);
    const note = frame({ type: 'INSTANCE', mainComponent: { key }, x: 170 }, section);
    note.appendChild(Object.assign(pixso.createText(), { characters: rule.terms.join(' ') }));
    const layout = { sectionId, boards: [{ boardId: board.id, noteIds: [note.id] }] };
    const proof = { sectionId, nodeId: note.id, ruleId: rule.id };
    const visualReview = { representatives: [sectionId], modules: [layout], ruleEvidence: [proof] };
    if (name === names[0]) {
      const control = frame({ width: 60 }, board);
      const form = frame({ x: 450 }, section);
      const line = frame({ ...sample, height: 0, width: 390 }, section);
      layout.boards.push({ boardId: form.id, noteIds: [] });
      visualReview.steps = [
        {
          action: '新建',
          from: control.id,
          to: form.id,
          connectorId: line.id,
          styleFrom,
          opensOverlay: true,
        },
      ];
      evidence.steps = visualReview.steps;
    }
    const { scopeToken } = current;
    current = await service.read({ scopeToken });
    await service.preview({ scopeToken, nodeId: sectionId });
    await service.checkpoint(
      checkpoint(current, sectionId, sectionId, reference(refScope, ref.id)),
    );
    if (visualReview.steps) {
      visualReview.steps = visualReview.steps.map((step) => ({ ...step, connectorId: undefined }));
    }
    const audit = await service.audit({ scopeToken, visualReview });
    assert.deepEqual(
      audit.visualReview.issues.map((issue) => issue.rule),
      name === names[0] ? ['missing-step-connector'] : [],
    );
    assert.equal(audit.annotationPlan.modules[0].reviewed, false);
    assert.equal(audit.annotationPlan.modules[0].pendingConnectors[0].from, evidence.steps[0].from);
    current = await service.begin({ initialDraft: true });
    assert.equal(current.annotationPlan.current, name === names[0] ? names[1] : names[0]);
    evidence.modules.push(layout);
    evidence.representatives.push(sectionId);
    evidence.ruleEvidence.push(proof);
  }
  const { scopeToken } = current;
  for (const nodeId of evidence.representatives) await service.preview({ scopeToken, nodeId });
  const finish = (steps) =>
    service.audit({ scopeToken, deliveryReview: true, visualReview: { ...evidence, steps } });
  await assert.rejects(finish([]), /pending-connector-required/);
  const missingStyle = { ...evidence.steps[0] };
  delete missingStyle.styleFrom;
  await assert.rejects(finish([missingStyle]), /connector-style-source-required/);
  const complete = await finish(evidence.steps);

  assert.deepEqual(complete.visualReview.issues, []);
  assert.equal(complete.annotationPlan.current, null);
  assert.equal(complete.annotationPlan.modules[0].pendingConnectors, undefined);
});

test('three independent modules can finish together only with all their evidence and fresh previews', async () => {
  const { service, apply, pixso, ref, refScope } = await setupInitialDraft();
  const scope = await service.begin({ initialDraft: true });
  const names = ['知识库', '问答素材库', '产品清单'];
  const rules = names.map((name, i) => ({
    ...noteRule(['ref-a', 'ref-b', 'ref-c'], [name]),
    id: name,
    terms: [['下载', '关键词', '反馈'][i]],
  }));
  await service.outline({
    scopeToken: scope.scopeToken,
    modules: names.map((name) => ({
      name,
      fields: ['标题'],
      entry: '管理',
      drawingSteps: steps(ref.id, name),
    })),
    rules,
  });
  const visualReview = { representatives: [], modules: [], ruleEvidence: [] };
  const audit = (visualReview, deliveryReview = false) =>
    service.audit({ scopeToken: scope.scopeToken, visualReview, deliveryReview });
  const libraryId = 'hd-annotations';
  const familyId = service.library({ libraryId, query: '模块交互说明' }).families[0].familyId;
  const key = service.library({ libraryId, familyId }).variants[0].key;
  let current = scope;
  for (const rule of rules) {
    const inserted = await apply(
      current,
      {
        op: 'insert',
        key: 'sec',
        kind: 'section',
        parentId: '1:1',
        props: { name: rule.id, width: 500, height: 300 },
      },
      {
        op: 'insert',
        key: 'board',
        kind: 'frame',
        parentId: '$sec',
        props: { name: rule.id, width: 150, height: 100, layoutMode: 'VERTICAL' },
      },
    );
    const { sec: sectionId, board: boardId } = inserted.created;
    const note = Object.assign(pixso.createFrame(), {
      type: 'INSTANCE',
      mainComponent: { key },
      x: 170,
    });
    pixso.getNodeById(sectionId).appendChild(note);
    note.appendChild(Object.assign(pixso.createText(), { characters: rule.terms[0] }));
    current = await service.read({ scopeToken: scope.scopeToken });
    await service.preview({ scopeToken: scope.scopeToken, nodeId: sectionId });
    await service.checkpoint(
      checkpoint(current, sectionId, sectionId, reference(refScope, ref.id)),
    );
    const module = { sectionId, boards: [{ boardId, noteIds: [note.id] }] };
    const proof = { sectionId, nodeId: note.id, ruleId: rule.id };
    const result = await audit({
      representatives: [sectionId],
      modules: [module],
      ruleEvidence: [proof],
    });
    assert.deepEqual(result.visualReview.issues, []);
    visualReview.representatives.push(sectionId);
    visualReview.modules.push(module);
    visualReview.ruleEvidence.push(proof);
  }
  await assert.rejects(audit(visualReview, true), /preview-required/);
  for (const nodeId of visualReview.representatives)
    await service.preview({ scopeToken: scope.scopeToken, nodeId });
  await assert.rejects(
    audit({ ...visualReview, ruleEvidence: visualReview.ruleEvidence.slice(1) }, true),
    /annotation-evidence-required/,
  );
  assert.equal((await audit(visualReview, true)).annotationPlan.current, null);
  assert.equal((await service.begin({ rootId: ref.id })).annotationPlan, undefined);
});

test('flow branches retain the real source after checkpoints and reopening a draft', async () => {
  const { service, apply, ref, refScope, pixso, frame } = await setupInitialDraft();
  service.drafts = new DraftStore(null);
  const s = await service.begin({ initialDraft: true });
  const { scopeToken } = s;
  const scene = (id, from, trigger, result, path = 'main', view = 'page', recovery) => ({
    ...steps(ref.id)[0],
    id,
    requirement: result,
    flow: { feature: '产品清单', from, trigger, result, path, view, recovery },
  });
  const product = {
    name: '产品清单',
    goal: '查看产品素材',
    entry: '侧栏',
    fields: ['名称'],
    drawingSteps: drawingStepsSchema.parse([
      scene('card', undefined, '打开产品清单', '产品卡片'),
      scene('detail', 'card', '点击蒙版', '素材详情', 'main', 'overlay', '关闭后回到列表'),
      scene('select', 'card', '点击选择框', '多选排序', 'branch'),
    ]),
  };
  const qa = {
    name: '问答素材库',
    goal: '新建并预览问答',
    entry: '侧栏',
    fields: ['问题'],
    drawingSteps: drawingStepsSchema.parse(
      [
        scene('list', undefined, '打开素材库', '问答列表'),
        scene('form', 'list', '点击新建', '新建问答', 'main', 'overlay'),
        scene('media', 'form', '选择素材', '已选素材', 'main', 'inline'),
        scene('preview', 'media', '点击预览', '预览内容', 'main', 'overlay'),
        scene('error', 'form', '问题重复', '字段冲突', 'branch', 'inline', '保留输入，修改后重试'),
      ].map((step) => ({ ...step, flow: { ...step.flow, feature: '问答素材库' } })),
    ),
  };
  const outline = (drawingSteps) =>
    service.outline({
      scopeToken,
      modules: [{ ...product, drawingSteps }, qa],
      rules: [noteRule(['ref-a', 'ref-b', 'ref-c'], [product.name, qa.name])],
    });
  const [card, detail, select] = product.drawingSteps;
  await assert.rejects(
    outline([card, { ...detail, flow: { ...detail.flow, feature: qa.name } }]),
    /DRAFT_FEATURE_MISMATCH.*问答素材库/,
  );
  await assert.rejects(outline([card, { ...detail, flow: undefined }]), /STEP_FLOW_REQUIRED/);
  await assert.rejects(
    outline([card, detail, { ...select, flow: { ...select.flow, from: 'form' } }]),
    /FLOW_SOURCE_REQUIRED/,
  );
  await assert.rejects(outline([card, select, detail]), /FLOW_MAIN_SEQUENCE/);
  const initial = await outline(product.drawingSteps);
  assert.match(
    initial.executionMarkdown,
    /首稿分区清单[\s\S]*产品清单「hd-design」[\s\S]*问答素材库「hd-design」/,
  );
  assert.match(
    initial.executionMarkdown,
    /新建问答（form） → 问题重复 → 字段冲突（error，就地展示）/,
  );
  assert.match(initial.executionMarkdown, /保留输入，修改后重试/);
  const sectionId = (
    await apply(s, {
      op: 'insert',
      key: 'sec',
      kind: 'section',
      parentId: '1:1',
      props: { name: '产品清单「hd-design」' },
    })
  ).created.sec;
  const complete = async (stepId) => {
    const board = frame({ width: 200 }, pixso.getNodeById(sectionId));
    const fresh = await service.read({ scopeToken });
    await service.preview({ scopeToken, nodeId: board.id });
    const done = await service.checkpoint(
      checkpoint(fresh, sectionId, board.id, reference(refScope, ref.id), { stepId }),
    );
    return { board, done };
  };
  const { board } = await complete('card');
  const { done, board: overlay } = await complete('detail');
  assert.match(done.executionMarkdown, /只写旁注，不画回线/);
  assert.match(done.executionMarkdown, /就近展示局部变化/);
  const back = { from: overlay.id, to: board.id };
  const reread = await service.read({ scopeToken, routing: { steps: [back] } });
  assert.equal(reread.routePlan[0].status, 'note-only');
  const layout = {
    sectionId,
    boards: [board, overlay].map(({ id }) => ({ boardId: id, noteIds: [] })),
  };
  const review = reviewDesign(
    reread.tree,
    { modules: [layout], representatives: [sectionId] },
    undefined,
    new Set([sectionId]),
    false,
    false,
    [{ from: board.id, to: overlay.id, opensOverlay: true }],
  );
  assert.ok(review.issues.some((i) => i.rule === 'missing-overlay-opening'));
  await assert.rejects(
    service.patch({
      scopeToken,
      stepId: 'select',
      expectedRevision: reread.revision,
      operations: [{ op: 'connector', parentId: sectionId, key: 'close', ...back }],
    }),
    /REDUNDANT_OVERLAY_RETURN/,
  );
  assert.match(done.executionMarkdown, /产品卡片（card） → 点击选择框 → 多选排序/);
  assert.equal(done.annotationPlan.currentStep.id, 'select');
  assert.deepEqual((await service.begin({})).annotationPlan.flowSource, {
    id: 'card',
    result: '产品卡片',
    nodeId: board.id,
  });
});

test('separate main and branch boards each require their own directed link, inline feedback needs none', () => {
  const module = {
    name: '产品',
    sectionId: 's',
    drawingSteps: [
      { id: 'list', proof: { nodeId: 'a' } },
      { id: 'open', flow: { from: 'list', view: 'overlay' }, proof: { nodeId: 'b' } },
      { id: 'error', flow: { from: 'open', view: 'inline' }, proof: { nodeId: 'b' } },
      { id: 'detail', flow: { from: 'list', view: 'page' }, proof: { nodeId: 'c' } },
    ],
  };
  const children = ['a', 'b', 'c'].map((id) => ({
    id,
    type: 'FRAME',
    children: [{ id: id + '1', parentId: id }],
  }));
  const tree = { id: 'root', children: [{ id: 's', name: '产品', children }] };
  const check = (steps) =>
    reviewPlan(
      { rootId: 'root', modules: [module], rules: [] },
      tree,
      {
        representatives: ['s'],
        modules: [
          { sectionId: 's', boards: children.map((b) => ({ boardId: b.id, noteIds: ['note'] })) },
        ],
        steps,
      },
      false,
    )
      .issues.filter((i) => i.rule === 'flow-connector-required')
      .map((i) => i.stepId);
  const open = { from: 'a1', to: 'b', opensOverlay: true };
  assert.deepEqual(check([open]), ['detail']);
  assert.deepEqual(check([open, { from: 'a1', to: 'c' }]), []);
  assert.deepEqual(
    check([
      { from: 'b1', to: 'a' },
      { from: 'a1', to: 'c' },
    ]),
    ['open'],
  );
});

test('Ego step sequence uses live previews, retains corrections, and reopens edited targets', async () => {
  const { service, apply, ref, refScope, pixso, frame } = await setupInitialDraft();
  const s = await service.begin({ initialDraft: true });
  const scopeToken = s.scopeToken;
  const drawingSteps = steps(ref.id);
  drawingSteps.push({ ...drawingSteps[0], id: 'note' });
  const args = {
    scopeToken,
    modules: [{ name: '产品清单', entry: '侧栏', fields: ['开关'], drawingSteps }],
    rules: [noteRule(['ref-a', 'ref-b', 'ref-c'])],
  };
  await assert.rejects(
    service.outline({
      ...args,
      modules: [{ ...args.modules[0], drawingSteps: steps(ref.id, 'unknown') }],
    }),
    /STEP_RULE_MISMATCH/,
  );
  const plan = await service.outline(args);
  assert.match(plan.executionMarkdown, /切换失败/);
  const op = {
    op: 'insert',
    key: 'sec',
    kind: 'section',
    parentId: '1:1',
    props: { name: '产品清单「hd-design」' },
  };
  await assert.rejects(
    service.patch({ scopeToken, expectedRevision: s.revision, operations: [op], stepId: 'note' }),
    /DRAFT_STEP_REQUIRED/,
  );
  const sectionId = (await apply(s, op)).created.sec;
  const board = frame({ width: 100 }, pixso.getNodeById(sectionId));
  const fresh = await service.read({ scopeToken });
  const proof = checkpoint(fresh, sectionId, board.id, reference(refScope, ref.id));
  await assert.rejects(service.checkpoint(proof), /STEP_PREVIEW_REQUIRED/);
  await service.preview({ scopeToken, nodeId: board.id });
  await assert.rejects(service.checkpoint({ ...proof, stepId: 'note' }), /DRAFT_STEP_REQUIRED/);
  await assert.rejects(
    service.checkpoint({ ...proof, standardShot: proof.resultShot }),
    /STEP_SCREENSHOTS_REQUIRED/,
  );
  const retry = await service.checkpoint({ ...proof, outcome: 'correct', observed: '遮挡' });
  assert.equal(retry.annotationPlan.currentStep.id, 'card');
  board.width = 125;
  await assert.rejects(service.checkpoint(proof), /STALE/);
  const revised = await service.read({ scopeToken });
  await service.preview({ scopeToken, nodeId: board.id });
  const done = await service.checkpoint({
    ...proof,
    expectedRevision: revised.revision,
    resultShot: 'after.png',
  });
  assert.match(done.executionMarkdown, /遮挡/);
  assert.equal(done.annotationPlan.currentStep.id, 'note');
  assert.equal((await service.begin({})).annotationPlan.currentStep.id, 'note');
  board.width = 128;
  assert.equal((await service.read({ scopeToken })).annotationPlan.currentStep.id, 'card');
});
