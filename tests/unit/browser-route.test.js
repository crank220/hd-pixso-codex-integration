import test from 'node:test';
import assert from 'node:assert/strict';
import { browserRoute, browserRouteSchema } from '../../src/design/browser-route.js';

const ready = { status: 'ready', capabilities: ['page', 'dom-css', 'screenshot'] };
const chrome = 'chrome-devtools';
const builtin = 'codex-browser';
function route(probes, required = ['page'], requested) {
  return browserRoute(browserRouteSchema.parse({ probes, required, requested }));
}

test('probe in order, missing Ego falls through to a connected DevTools session', () => {
  assert.deepEqual(route({}), { action: 'probe', provider: 'ego', skipped: [] });
  const probes = { ego: { status: 'missing' } };
  assert.equal(route(probes).provider, chrome);
  probes[chrome] = ready;
  assert.equal(route(probes).action, 'use');
  assert.equal(route(probes).provider, chrome);
  assert.equal(route({ ...probes, ego: ready }).provider, 'ego');
});

test('fall back by capability, not just installation or connectivity', () => {
  const probes = {
    ego: { status: 'offline' },
    [chrome]: ready,
    [builtin]: { status: 'ready', capabilities: ['page', 'canvas-drag', 'screenshot'] },
  };
  assert.equal(route(probes, ['dom-css', 'screenshot']).provider, chrome);
  const drag = route(probes, ['canvas-drag', 'screenshot']);
  assert.equal(drag.provider, builtin);
  assert.deepEqual(drag.skipped[1].missing, ['canvas-drag']);
  assert.equal(
    route({ ...probes, [builtin]: { status: 'unsupported' } }, ['canvas-drag']).action,
    'mcp-only',
  );
  assert.equal(route({ ego: { status: 'ready' } }).action, 'probe');
});

test('connector recovery skips absent Ego and requires drag and screenshots on the target page', () => {
  const required = ['canvas-drag'];
  const capable = { status: 'ready', capabilities: ['page', 'canvas-drag', 'screenshot'] };
  const probes = { ego: { status: 'missing' } };
  assert.deepEqual(route(probes, required), {
    action: 'probe',
    provider: chrome,
    skipped: [{ provider: 'ego', reason: 'missing' }],
  });
  probes[chrome] = capable;
  assert.equal(route(probes, required).provider, chrome);
  for (const missing of capable.capabilities) {
    probes[chrome] = {
      ...capable,
      capabilities: capable.capabilities.filter((c) => c !== missing),
    };
    const fallback = route({ ...probes, [builtin]: capable }, required);
    assert.equal(fallback.action, 'use');
    assert.equal(fallback.provider, builtin);
    assert.deepEqual(fallback.skipped[1].missing, [missing]);
  }
  const unavailable = route({ ...probes, [builtin]: { status: 'offline' } }, required);
  assert.equal(unavailable.action, 'mcp-only');
  assert.deepEqual(unavailable.unverified, capable.capabilities);
  assert.equal(route({ ...probes, [builtin]: capable }, required, chrome).action, 'mcp-only');
  assert.equal(
    route({ ...probes, [chrome]: { status: 'uncertain-write' } }, required).action,
    'stop',
  );
});

test('explicit provider and MCP-only requests prevent unintended browser switching', () => {
  assert.equal(route({ ego: ready }, ['page'], builtin).provider, builtin);
  assert.equal(
    route({ ego: ready, [chrome]: { status: 'missing' } }, ['page'], chrome).action,
    'mcp-only',
  );
  assert.deepEqual(route({ ego: ready }, ['page'], 'mcp-only'), {
    action: 'mcp-only',
    skipped: [],
    unverified: ['page'],
  });
  assert.throws(() => route({ invalid: ready }));
  assert.throws(() => route({}, []));
});

test('login, authorization, takeover and uncertain writes stop browser failover', () => {
  for (const status of ['auth', 'denied', 'takeover', 'uncertain-write']) {
    const result = route({ ego: { status }, [chrome]: ready });
    assert.deepEqual(result, { action: 'stop', provider: 'ego', reason: status });
  }
});

test('native copy needs tab switching and screenshots on one provider, with Chrome pinning', () => {
  const capable = {
    status: 'ready',
    capabilities: ['page', 'screenshot', 'tab-switch', 'native-copy-paste'],
  };
  const partial = { ...ready, capabilities: [...ready.capabilities, 'native-copy-paste'] };
  const required = ['native-copy-paste'];
  const auto = route({ ego: partial, [chrome]: capable }, required);
  assert.equal(auto.provider, chrome);
  assert.deepEqual(auto.skipped[0].missing, ['tab-switch']);
  assert.equal(route({ ego: capable, [chrome]: capable }, required).provider, 'ego');
  assert.equal(route({ ego: capable, [chrome]: capable }, required, chrome).provider, chrome);
  assert.equal(route({ ego: capable, [chrome]: partial }, required, chrome).action, 'mcp-only');
  assert.equal(
    route({ ego: { status: 'uncertain-write' }, [chrome]: capable }, required).action,
    'stop',
  );
});
