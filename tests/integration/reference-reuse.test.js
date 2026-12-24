import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { fakePixso } from '../fixtures/pixso.js';
import { DesignService } from '../../src/design/design-service.js';
import { reuseReadSchema, patchOperationSchema } from '../../src/mcp/tool-schemas.js';
const probes = {
  ego: { status: 'ready', capabilities: ['page', 'screenshot', 'tab-switch', 'native-copy-paste'] },
};
probes['chrome-devtools'] = probes.ego;

async function setup() {
  const source = fakePixso(),
    target = fakePixso();
  source.fileKey = 'designer';
  target.fileKey = 'working';
  const origin = source.getNodeById('1:2'),
    dest = target.getNodeById('1:2');
  const master = source.getNodeById('2:3');
  Object.assign(master, {
    name: 'Toolbar/Action',
    key: 'unlisted-button',
    variantProperties: { Size: 'Small' },
    componentProperties: { Title: { type: 'TEXT', value: 'Action' } },
  });
  const instance = master.createInstance();
  origin.appendChild(instance);
  const style = { id: 'paint-a', key: 'unlisted-paint', name: 'Brand', type: 'PAINT', paints: [] };
  const visible = {
    id: 'var-a',
    key: 'unlisted-visible',
    name: 'Visible',
    resolvedType: 'BOOLEAN',
  };
  origin.fillStyleId = style.id;
  origin.boundVariables = { visible: [{ id: visible.id }] };
  source.getStyleById = (id) => (id === style.id ? style : null);
  source.variables = { getVariableById: (id) => (id === visible.id ? visible : null) };
  const imported = target.getNodeById('2:3');
  Object.assign(imported, {
    key: master.key,
    name: master.name,
    variantProperties: master.variantProperties,
    componentProperties: master.componentProperties,
  });
  const create = imported.createInstance.bind(imported);
  Object.defineProperty(imported, 'createInstance', {
    value: () => {
      const n = create();
      n.setProperties = (props) => {
        for (const [k, v] of Object.entries(props)) n.componentProperties[k].value = v;
      };
      return n;
    },
  });
  const calls = [];
  target.importComponentByKeyAsync = async (key) => {
    calls.push(key);
    return imported;
  };
  const paint = { ...style, id: 'paint-b' };
  const variable = { ...visible, id: 'var-b' };
  dest.fillStyleId = '';
  dest.boundVariables = {};
  dest.setBoundVariable = (field, v) => {
    if (v) dest.boundVariables[field] = { id: v.id };
    else delete dest.boundVariables[field];
  };
  target.importStyleByKeyAsync = async (key) => {
    calls.push(key);
    return paint;
  };
  target.getStyleById = (id) => (id === paint.id ? paint : null);
  target.variables = {
    getVariableById: (id) => (id === variable.id ? variable : null),
    importVariableByKeyAsync: async (key) => {
      calls.push(key);
      return variable;
    },
  };
  let pixso = source;
  const service = new DesignService({
    evaluate: (script) => vm.runInNewContext('(async()=>{' + script + '})()', { pixso }),
  });
  const ref = await service.begin({ kind: 'reference', rootId: origin.id });
  const reference = (n = origin) => ({
    scopeToken: ref.scopeToken,
    revision: ref.revision,
    nodeId: n.id,
  });
  const read = (s, input) =>
    service.read({ scopeToken: s.scopeToken, reuse: reuseReadSchema.parse(input) });
  const patch = (s, ...ops) =>
    service.patch({
      scopeToken: s.scopeToken,
      expectedRevision: s.revision,
      operations: ops.map((o) => patchOperationSchema.parse(o)),
    });
  const useTarget = async () => {
    pixso = target;
    return service.begin({ rootId: dest.id });
  };
  const button = {
    op: 'reference-instance',
    key: 'button',
    parentId: dest.id,
    reference: reference(instance),
    componentProperties: { Title: '确认' },
  };
  const fill = { op: 'reference-style', nodeId: dest.id, slot: 'fill', reference: reference() };
  const bind = {
    op: 'reference-variable',
    nodeId: dest.id,
    field: 'visible',
    reference: reference(),
  };
  return {
    origin,
    dest,
    source,
    target,
    service,
    ref,
    reference,
    read,
    patch,
    useTarget,
    button,
    fill,
    bind,
    calls,
    imported,
    paint,
    variable,
  };
}

test('discover paged resources and import unlisted component, paint and visibility by native key', async () => {
  const t = await setup();
  const first = await t.read(t.ref, { action: 'discover', nodeId: t.origin.id, limit: 2 });
  assert.equal(first.reuse.total, 3);
  assert.equal(first.reuse.nextOffset, 2);
  assert.deepEqual(
    first.reuse.rows.map((r) => r.resource.key),
    ['unlisted-paint', 'unlisted-visible'],
  );
  const second = await t.read(t.ref, {
    action: 'discover',
    nodeId: t.origin.id,
    offset: 2,
    revision: first.revision,
  });
  assert.equal(second.reuse.rows[0].resource.key, 'unlisted-button');
  const scope = await t.useTarget();
  const result = await t.patch(scope, t.button, t.fill, t.bind);
  assert.equal(result.verified, true);
  assert.deepEqual(t.calls.sort(), ['unlisted-button', 'unlisted-paint', 'unlisted-visible']);
  assert.equal(result.libraryInstances.button.method, 'import-by-key');
  assert.equal(result.libraryInstances.button.componentProperties.Title.value, '确认');
  assert.equal(t.dest.fillStyleId, t.paint.id);
  assert.equal(t.dest.boundVariables.visible.id, t.variable.id);
  assert.equal(t.origin.fillStyleId, 'paint-a');
  assert.equal(t.origin.children[1].componentProperties.Title.value, 'Action');
});

test('reference imports reject stale, hidden, injected, unbound and unavailable dependencies before writes', async () => {
  const t = await setup();
  await assert.rejects(
    t.service.begin({ kind: 'reference', initialDraft: true }),
    /REFERENCE_READ_ONLY/,
  );
  await assert.rejects(t.patch(t.ref, t.fill), /REFERENCE_READ_ONLY/);
  assert.throws(() => patchOperationSchema.parse({ ...t.fill, styleKey: 'manual' }));
  t.origin.children[1].visible = false;
  delete t.source.getStyleById;
  const fresh = await t.read(t.ref, { action: 'discover', nodeId: t.origin.id });
  assert.equal(fresh.reuse.rows.length, 2);
  assert.equal(fresh.reuse.rows[0].status, 'unavailable');
  const scope = await t.useTarget();
  await assert.rejects(t.patch(scope, t.button), /STALE_REFERENCE/);
  const updated = { ...t.button.reference, revision: fresh.revision };
  await assert.rejects(
    t.patch(scope, { ...t.button, reference: updated }),
    /REFERENCE_UNAVAILABLE/,
  );
  await assert.rejects(
    t.patch(scope, { ...t.fill, reference: { ...t.reference(), revision: fresh.revision } }),
    /REFERENCE_RESOURCE_UNAVAILABLE/,
  );
  await assert.rejects(
    t.patch(scope, { ...t.button, reference: { ...updated, scopeToken: scope.scopeToken } }),
    /REFERENCE_SCOPE_REQUIRED/,
  );
  assert.deepEqual(t.calls, []);
});

test('native import rejects unavailable version or permission and validates overrides and target scope', async () => {
  const t = await setup(),
    scope = await t.useTarget();
  await assert.rejects(
    t.patch(scope, { ...t.button, componentProperties: { Title: true } }),
    /LIBRARY_PROPERTY_UNSUPPORTED/,
  );
  await assert.rejects(t.patch(scope, t.fill, { ...t.button, parentId: '2:2' }), /OUT_OF_SCOPE/);
  assert.deepEqual(t.calls, []);
  t.imported.variantProperties = { Size: 'Large' };
  await assert.rejects(t.patch(scope, t.button), /LIBRARY_VARIANT_CHANGED/);
  t.target.importComponentByKeyAsync = async () => {
    throw Error('permission denied');
  };
  await assert.rejects(t.patch(scope, t.button), /LIBRARY_IMPORT_FAILED.*permission denied/);
  assert.equal(t.dest.children.length, 1);
});

for (const provider of ['ego', 'chrome-devtools']) {
  test(
    provider +
      ' native copy verifies actual additions, nested identity and file-local style remapping',
    async () => {
      const t = await setup(),
        scope = await t.useTarget();
      const prepare = {
        action: 'prepare-copy',
        reference: t.reference(),
        parentId: t.dest.id,
        provider,
        probes,
      };
      await assert.rejects(
        t.read(scope, { ...prepare, probes: { ego: { status: 'denied' } } }),
        /COPY_BROWSER_NOT_READY/,
      );
      const { reuse } = await t.read(scope, prepare);
      assert.equal(reuse.actions.at(-1).page, 'target');
      assert.match(reuse.sourceUrl, /designer\?item-id=1%3A2/);
      assert.match(reuse.targetUrl, /working\?item-id=1%3A2/);
      assert.equal(reuse.actions[0].method, provider === 'ego' ? 'keyboard.press' : 'select_page');
      const verify = async () =>
        (await t.read(scope, { action: 'verify-copy', copyId: reuse.copyId })).reuse;
      assert.equal((await verify()).status, 'no-new-child');
      await assert.rejects(t.read(scope, prepare), /COPY_PENDING/);
      const pasted = t.target.createFrame();
      pasted.fillStyleId = t.paint.id;
      pasted.boundVariables = { visible: { id: t.variable.id } };
      t.dest.appendChild(pasted);
      const text = t.target.createText();
      text.characters = '模版';
      pasted.appendChild(text);
      const nested = t.imported.createInstance();
      pasted.appendChild(nested);
      const result = await verify();
      assert.equal(result.status, 'structure-matched');
      assert.equal(result.checked, 3);
      assert.equal(result.visualReviewRequired, true);
      assert.equal(result.retryPaste, false);
      t.dest.children[0].characters = 'concurrent edit';
      assert.equal((await verify()).otherChanges, true);
      t.dest.children[0].characters = '模版';
      nested.mainComponent = { key: 'detached' };
      pasted.fillStyleId = '';
      const bad = await verify();
      assert.equal(bad.status, 'needs-review');
      assert.deepEqual(
        bad.issues.map((i) => i.property),
        ['fillStyleId', 'mainComponentKey'],
      );
      t.dest.appendChild(t.target.createFrame());
      assert.equal((await verify()).status, 'ambiguous');
    },
  );
}

test('copy tickets reject a wrong parent, a different scope or a protected master', async () => {
  const t = await setup(),
    scope = await t.useTarget();
  const prepare = {
    action: 'prepare-copy',
    reference: t.reference(),
    parentId: '2:2',
    provider: 'ego',
    probes,
  };
  await assert.rejects(t.read(scope, prepare), /COPY_PARENT_REQUIRED/);
  const child = t.target.createFrame();
  t.imported.appendChild(child);
  const protectedScope = await t.service.begin({ rootId: child.id, pageName: 'Protected' });
  await assert.rejects(
    t.read(protectedScope, { ...prepare, parentId: child.id }),
    /COPY_PARENT_READ_ONLY/,
  );
  const { reuse } = await t.read(scope, { ...prepare, parentId: t.dest.id });
  await assert.rejects(
    t.read(protectedScope, { action: 'verify-copy', copyId: reuse.copyId }),
    /COPY_SESSION_UNAVAILABLE/,
  );
});

test('cross-file style references support all five slots and stale pages cannot be merged', async () => {
  const t = await setup();
  const styles = new Map();
  for (const [slot, type] of Object.entries({
    fill: 'PAINT',
    stroke: 'PAINT',
    effect: 'EFFECT',
    grid: 'GRID',
    text: 'TEXT',
  })) {
    const id = 'style-' + slot;
    styles.set(id, { id, name: slot, key: 'key-' + slot, type });
    (slot === 'text' ? t.origin.children[0] : t.origin)[slot + 'StyleId'] = id;
  }
  t.source.getStyleById = (id) => styles.get(id);
  const fresh = await t.read(t.ref, { action: 'discover', nodeId: t.origin.id });
  assert.deepEqual(
    fresh.reuse.rows
      .filter((row) => row.op === 'reference-style')
      .map((row) => row.resource.key)
      .sort(),
    ['key-effect', 'key-fill', 'key-grid', 'key-stroke', 'key-text'],
  );
  styles.get('style-text').key = 'new-text-key';
  await assert.rejects(
    t.read(t.ref, { action: 'discover', nodeId: t.origin.id, offset: 2, revision: fresh.revision }),
    /STALE_REFERENCE/,
  );
});
