import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fakePixso } from '../fixtures/pixso.js';
import { DesignService } from '../../src/design/design-service.js';
import { reuseReadSchema, patchOperationSchema } from '../../src/mcp/tool-schemas.js';

const sha1 = (bytes) => createHash('sha1').update(bytes).digest('hex');

async function setup() {
  const source = fakePixso(),
    target = fakePixso();
  source.fileKey = 'designer';
  target.fileKey = 'working';
  const board = source.getNodeById('1:2');
  const photoBytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5]);
  const avatarBytes = Uint8Array.from([0xff, 0xd8, 9, 8, 7]);
  const photo = source.createImage(photoBytes);
  const avatar = source.createImage(avatarBytes);
  const add = (props, parent = board) => {
    const n = Object.assign(source.createRectangle(), props);
    parent.appendChild(n);
    return n;
  };
  const fill = (hash) => [{ type: 'IMAGE', imageHash: hash, scaleMode: 'FILL' }];
  add({ name: '封面', width: 800, height: 450, fills: fill(photo.hash) });
  add({ name: '缩略图', width: 158, height: 88, fills: fill(photo.hash) });
  add({ name: '头像', width: 36, height: 36, fills: fill(avatar.hash) });
  add({ name: '隐藏', visible: false, fills: fill(sha1(Uint8Array.from([1]))) });
  add({ name: '废稿', fills: fill(sha1(Uint8Array.from([2]))) });
  let pixso = source;
  const service = new DesignService({
    evaluate: (script) => vm.runInNewContext('(async()=>{' + script + '})()', { pixso }),
  });
  const ref = await service.begin({ kind: 'reference', rootId: board.id });
  const read = (s, input) =>
    service.read({ scopeToken: s.scopeToken, reuse: reuseReadSchema.parse(input) });
  const patch = (s, ...ops) =>
    service.patch({
      scopeToken: s.scopeToken,
      expectedRevision: s.revision,
      operations: ops.map((o) => patchOperationSchema.parse(o)),
    });
  const dest = target.getNodeById('1:2');
  const cover = Object.assign(target.createRectangle(), { name: '示例封面' });
  dest.appendChild(cover);
  const useTarget = () => {
    pixso = target;
    return service.begin({ rootId: dest.id });
  };
  return { source, target, board, photo, avatar, photoBytes, ref, read, patch, cover, useTarget };
}

test('bundled placeholder works without a reference and does not authorize raw hash imports', async () => {
  const pixso = fakePixso();
  const service = new DesignService({
    evaluate: (script) => vm.runInNewContext('(async()=>{' + script + '})()', { pixso }),
  });
  const root = pixso.getNodeById('1:2');
  const cover = pixso.createRectangle();
  root.appendChild(cover);
  const scope = await service.begin({ rootId: root.id });
  const bytes = await readFile(
    new URL('../../assets/placeholders/group-writing.png', import.meta.url),
  );
  const imageHash = sha1(bytes);
  const op = (imageFill) =>
    patchOperationSchema.parse({ op: 'update', nodeId: cover.id, props: { imageFill } });
  const patch = (...operations) =>
    service.patch({ scopeToken: scope.scopeToken, expectedRevision: scope.revision, operations });
  const fill = { placeholder: 'group-writing', scaleMode: 'FILL' };
  assert.throws(() => op({ ...fill, placeholder: '../other.png' }));
  assert.throws(() => op({ ...fill, imageHash }));
  assert.throws(() => op({ ...fill, sourceId: cover.id }));
  await assert.rejects(
    patch(op(fill), op({ imageHash, scaleMode: 'FIT' })),
    /IMAGE_IMPORT_REQUIRED/,
  );
  assert.equal(pixso.getImageByHash(imageHash), null);
  const result = await patch(
    op(fill),
    patchOperationSchema.parse({
      op: 'insert',
      key: 'preview',
      kind: 'rectangle',
      parentId: root.id,
      props: { name: '预览', width: 800, height: 451, imageFill: { ...fill, scaleMode: 'FIT' } },
    }),
  );
  assert.equal(result.verified, true);
  assert.deepEqual({ ...cover.fills[0] }, { type: 'IMAGE', imageHash, scaleMode: 'FILL' });
  assert.deepEqual(
    { ...pixso.getNodeById(result.created.preview).fills[0] },
    { type: 'IMAGE', imageHash, scaleMode: 'FIT' },
  );
  assert.deepEqual(Buffer.from(await pixso.getImageByHash(imageHash).getBytesAsync()), bytes);
});

test('reference images export original bytes by use count and skip hidden or draft layers', async () => {
  const t = await setup();
  const first = await t.read(t.ref, { action: 'images', nodeId: t.board.id, limit: 1 });
  assert.equal(first.reuse.total, 2);
  assert.equal(first.reuse.nextOffset, 1);
  const [top] = first.reuse.rows;
  assert.equal(top.imageHash, t.photo.hash);
  assert.equal(top.uses, 2);
  assert.equal(top.status, 'exported');
  assert.equal(top.format, 'png');
  assert.equal(top.bytes, t.photoBytes.length);
  assert.deepEqual(
    top.samples.map((s) => s.name),
    ['封面', '缩略图'],
  );
  assert.equal(JSON.stringify(first.reuse).includes('"data"'), false);
  const second = await t.read(t.ref, {
    action: 'images',
    nodeId: t.board.id,
    offset: 1,
    revision: first.revision,
  });
  assert.equal(second.reuse.rows[0].imageHash, t.avatar.hash);
  assert.equal(second.reuse.rows[0].format, 'jpg');
  assert.equal(second.reuse.nextOffset, null);
});

test('exported reference image is created in the target file and verified on readback', async () => {
  const t = await setup();
  await t.read(t.ref, { action: 'images', nodeId: t.board.id });
  assert.equal(t.target.getImageByHash(t.photo.hash), null);
  const scope = await t.useTarget();
  const result = await t.patch(scope, {
    op: 'update',
    nodeId: t.cover.id,
    props: { imageFill: { imageHash: t.photo.hash, scaleMode: 'FILL' } },
  });
  assert.equal(result.verified, true);
  assert.equal(t.cover.fills.length, 1);
  assert.deepEqual(
    { ...t.cover.fills[0] },
    { type: 'IMAGE', imageHash: t.photo.hash, scaleMode: 'FILL' },
  );
  const created = await t.target.getImageByHash(t.photo.hash).getBytesAsync();
  assert.equal(sha1(created), t.photo.hash);
});

test('image import rejects unexported, non-reference, stale and mismatched sources before writes', async () => {
  const t = await setup();
  await assert.rejects(
    t.read(t.ref, { action: 'images', nodeId: t.board.id, offset: 1, revision: 'old' }),
    /STALE_REFERENCE/,
  );
  const scope = await t.useTarget();
  const update = (hash) => ({
    op: 'update',
    nodeId: t.cover.id,
    props: { imageFill: { imageHash: hash, scaleMode: 'FIT' } },
  });
  await assert.rejects(t.patch(scope, update(t.photo.hash)), /IMAGE_IMPORT_REQUIRED/);
  assert.throws(() => patchOperationSchema.parse(update('not-a-hash')));
  assert.throws(() =>
    patchOperationSchema.parse({
      ...update(t.photo.hash),
      props: { imageFill: { imageHash: t.photo.hash, sourceId: '1:2', scaleMode: 'FIT' } },
    }),
  );
  await assert.rejects(
    t.read(scope, { action: 'images', nodeId: t.cover.id }),
    /REFERENCE_SCOPE_REQUIRED/,
  );
  assert.deepEqual(t.cover.fills, []);
  assert.equal(t.target.getImageByHash(t.photo.hash), null);
});

test('image export reports unavailable or tampered bytes and cannot import them', async () => {
  const t = await setup();
  const realGet = t.source.getImageByHash;
  t.source.getImageByHash = (hash) =>
    hash === t.avatar.hash
      ? { hash, getBytesAsync: async () => Uint8Array.from([0, 0, 0]) }
      : hash === t.photo.hash
        ? { hash, getBytesAsync: async () => Promise.reject(Error('no access')) }
        : realGet(hash);
  const { reuse } = await t.read(t.ref, { action: 'images', nodeId: t.board.id });
  const status = Object.fromEntries(reuse.rows.map((r) => [r.imageHash, r]));
  assert.equal(status[t.photo.hash].status, 'unavailable');
  assert.match(status[t.photo.hash].detail, /no access/);
  assert.equal(status[t.avatar.hash].status, 'hash-mismatch');
  const scope = await t.useTarget();
  await assert.rejects(
    t.patch(scope, {
      op: 'update',
      nodeId: t.cover.id,
      props: { imageFill: { imageHash: t.avatar.hash, scaleMode: 'FILL' } },
    }),
    /IMAGE_IMPORT_REQUIRED/,
  );
});

test('runtime refuses an image whose created hash differs and rolls the batch back', async () => {
  const t = await setup();
  await t.read(t.ref, { action: 'images', nodeId: t.board.id });
  const scope = await t.useTarget();
  t.target.createImage = () => ({ hash: '0'.repeat(40) });
  await assert.rejects(
    t.patch(scope, {
      op: 'update',
      nodeId: t.cover.id,
      props: { imageFill: { imageHash: t.photo.hash, scaleMode: 'FILL' } },
    }),
    /IMAGE_HASH_MISMATCH/,
  );
  assert.deepEqual(t.cover.fills, []);
});
