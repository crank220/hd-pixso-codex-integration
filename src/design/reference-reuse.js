import { randomUUID } from 'node:crypto';
import { indexLayers } from './visual-review.js';
import { checkBatch } from './annotation-plan.js';
import { browserRoute } from './browser-route.js';
import { parseLayerLink } from '../pixso/connection.js';

export function discoverResources(root, { offset = 0, limit = 40 }) {
  const rows = [];
  for (const { node, hidden } of indexLayers(root).values()) {
    if (hidden) continue;
    const add = (op, resource, slot) => {
      const available =
        !!resource?.key &&
        !!resource.id &&
        (op !== 'reference-variable' || resource.resolvedType === 'BOOLEAN');
      rows.push({
        nodeId: node.id,
        op,
        slot,
        resource,
        status: available ? 'resolved' : 'unavailable',
      });
    };
    if (node.type === 'INSTANCE' || node.type === 'COMPONENT')
      add('reference-instance', node.componentSource);
    for (const [slot, asset] of Object.entries(node.styleSources ?? {}))
      add('reference-style', asset, slot);
    if (node.visibilitySource !== undefined)
      add('reference-variable', node.visibilitySource, 'visible');
  }
  return {
    rows: rows.slice(offset, offset + limit),
    total: rows.length,
    nextOffset: offset + limit < rows.length ? offset + limit : null,
  };
}

// 只从服务端持有的参考快照选取资源，外部请求不能直接提供待导入的 key 或主组件 ID。
export function referenceOperation(op, node, sourceFileKey) {
  const { reference, ...input } = op;
  const resource =
    op.op === 'reference-instance'
      ? node.componentSource
      : op.op === 'reference-style'
        ? node.styleSources?.[op.slot]
        : node.visibilitySource;
  if (!sourceFileKey || !resource?.key || !resource.id || !resource.name)
    throw Error('REFERENCE_RESOURCE_UNAVAILABLE: ' + reference.nodeId);
  const asset = {
    ...resource,
    sourceFileKey,
    sourceNodeId: resource.id,
    libraryId: 'reference:' + sourceFileKey,
  };
  if (op.op === 'reference-style') return { ...input, op: 'library-style', asset };
  if (op.op === 'reference-variable') return { ...input, op: 'library-variable', asset };
  const properties = op.componentProperties ?? {};
  const definitions = [];
  for (const [key, value] of Object.entries(properties)) {
    const type = node.componentProperties?.[key]?.type;
    if (
      !Object.hasOwn(node.componentProperties ?? {}, key) ||
      !(
        (type === 'TEXT' && typeof value === 'string') ||
        (type === 'BOOLEAN' && typeof value === 'boolean')
      )
    )
      throw Error('LIBRARY_PROPERTY_UNSUPPORTED: ' + key);
    definitions.push([key, { type }]);
  }
  return {
    ...input,
    op: 'library-instance',
    asset: {
      ...asset,
      componentProperties: properties,
      propertyDefinitions: Object.fromEntries(definitions),
    },
  };
}

function layers(root) {
  const ids = new Set();
  function visit(node) {
    ids.add(node.id);
    node.children?.forEach(visit);
  }
  visit(root);
  return ids;
}

export function prepareCopy(target, source, input, draft, sourceFileKey) {
  const { parentId, provider, reference, stepId } = input;
  const route = browserRoute({
    required: ['native-copy-paste'],
    requested: provider,
    probes: input.probes,
  });
  if (route.action !== 'use') throw Error('COPY_BROWSER_NOT_READY: ' + JSON.stringify(route));
  const nodes = indexLayers(target.tree);
  if (target.protectedParent) throw Error('COPY_PARENT_READ_ONLY');
  if (target.copy && !target.copy.checked && Date.now() - target.copy.started <= 30 * 60 * 1000)
    throw Error('COPY_PENDING: verify-copy ' + target.copy.copyId + ' before another paste');
  const parent = nodes.get(parentId);
  if (!parent || parent.hidden || !['FRAME', 'GROUP', 'SECTION'].includes(parent.node.type))
    throw Error('COPY_PARENT_REQUIRED');
  for (let n = parent.node; n; n = nodes.get(n.parentId)?.node)
    if (['COMPONENT', 'COMPONENT_SET', 'INSTANCE'].includes(n.type))
      throw Error('COPY_PARENT_READ_ONLY');
  if (!['FRAME', 'GROUP', 'INSTANCE'].includes(source.type)) throw Error('COPY_CONTAINER_REQUIRED');
  const sourceLayers = indexLayers(source);
  if (sourceLayers.size !== layers(source).size) throw Error('COPY_CONTAINS_DISCARDED_LAYERS');
  if (
    [...sourceLayers.values()].some(({ node }) =>
      ['COMPONENT', 'COMPONENT_SET'].includes(node.type),
    )
  )
    throw Error('COPY_CONTAINS_COMPONENT_DEFINITION: import an instance instead');
  if (target.initialDraft && !draft) throw Error('IA_OUTLINE_REQUIRED');
  if (draft) checkBatch(draft, target, [{ op: 'insert', kind: 'frame', parentId }], stepId);
  const copyId = randomUUID();
  const link = (key, id) =>
    /^[a-zA-Z0-9_-]+$/.test(key) && /^\d+:\d+$/.test(id)
      ? parseLayerLink('https://pixso.cn/app/design/' + key + '?item-id=' + id).url
      : undefined;
  const sourceUrl = link(sourceFileKey, source.id);
  const targetUrl = link(JSON.parse(target.scope.documentIdentity)[0], parentId);
  target.copy = { copyId, provider, reference, parentId, tree: target.tree, started: Date.now() };
  const modifier = provider === 'ego' ? 'ControlOrMeta' : 'Control';
  return {
    copyId,
    provider,
    parentId,
    sourceId: source.id,
    sourceUrl,
    targetUrl,
    status: 'awaiting-native-copy',
    actions:
      provider === 'ego'
        ? [
            { page: 'source', method: 'keyboard.press', key: 'ControlOrMeta+c' },
            { page: 'target', method: 'keyboard.press', key: 'ControlOrMeta+v' },
          ]
        : provider === 'chrome-devtools'
          ? [
              { page: 'source', method: 'select_page' },
              { page: 'source', method: 'press_key', key: 'Control+C' },
              { page: 'target', method: 'select_page' },
              { page: 'target', method: 'press_key', key: 'Control+V' },
            ]
          : undefined,
    instructions: [
      '先核实两端文件、选择、复制权限和目标容器。在同一浏览器内操作，禁止读取或重建剪贴板内容。',
      provider === 'ego'
        ? '在同一任务空间的两个页面使用 page.keyboard.press。'
        : '选定源标签和目标标签，分别使用浏览器原生快捷键。macOS 使用 Meta。',
      '源图层 ' +
        modifier +
        '+C，切到目标容器 ' +
        modifier +
        '+V，仅粘贴一次。出现权限提示或结果不明时停止写入。',
      '读回目标，使用 verify-copy 核对。未同步时仅重读，勿重放粘贴。',
    ],
  };
}

// 忽略文件内 ID 及根节点的新位置，逐层检查相对几何、业务内容和共享引用。
function compareCopy(source, copy) {
  const issues = [];
  let checked = 0;
  function visit(a, b, root = false) {
    checked++;
    const flag = (property) => issues.push({ sourceId: a.id, nodeId: b.id, property });
    for (const key of [
      'type',
      'width',
      'height',
      'layoutMode',
      'primaryAxisSizingMode',
      'counterAxisSizingMode',
      'primaryAxisAlignItems',
      'counterAxisAlignItems',
      'clipsContent',
      'textAlignHorizontal',
      'textAutoResize',
      'itemSpacing',
      'paddingLeft',
      'paddingRight',
      'paddingTop',
      'paddingBottom',
      'characters',
      'fontSize',
      'visible',
      'opacity',
      'cornerRadius',
      'strokeWeight',
      ...(root ? [] : ['x', 'y', 'layoutAlign', 'layoutGrow']),
    ])
      if (a[key] !== b[key]) flag(key);
    if (a.unreadableFields || b.unreadableFields) flag('unreadableFields');
    for (const key of [
      'fontName',
      'letterSpacing',
      'textSegments',
      'lineHeight',
      'componentProperties',
      'variantProperties',
      'effects',
      'strokes',
    ])
      if (JSON.stringify(a[key]) !== JSON.stringify(b[key])) flag(key);
    if (a.type === 'INSTANCE' && (!a.mainComponentKey || a.mainComponentKey !== b.mainComponentKey))
      flag('mainComponentKey');
    for (const slot of ['fill', 'stroke', 'text', 'effect', 'grid']) {
      const key = slot + 'StyleId';
      if (
        (a[key] || b[key]) &&
        (!a.styleSources?.[slot]?.key || a.styleSources[slot].key !== b.styleSources?.[slot]?.key)
      )
        flag(key);
    }
    if (
      (a.visibilitySource !== undefined || b.visibilitySource !== undefined) &&
      (!a.visibilitySource?.key || a.visibilitySource.key !== b.visibilitySource?.key)
    )
      flag('visibleVariable');
    if (JSON.stringify(a.fills) !== JSON.stringify(b.fills)) flag('fills');
    if ((a.children?.length ?? 0) !== (b.children?.length ?? 0)) flag('childCount');
    for (const [i, child] of (a.children ?? []).entries())
      if (b.children?.[i]) visit(child, b.children[i]);
  }
  visit(source, copy, true);
  return { checked, issueCount: issues.length, issues: issues.slice(0, 30) };
}

export function verifyCopy(ticket, current, source) {
  const { tree, parentId, provider, copyId } = ticket;
  const parent = indexLayers(current.tree).get(parentId);
  const result = { copyId, provider, parentId, retryPaste: false };
  if (!parent || parent.hidden || current.protectedParent)
    return { ...result, status: 'parent-unavailable' };
  const prior = layers(tree);
  const created = (parent.node.children ?? []).filter((n) => !prior.has(n.id));
  if (!created.length) return { ...result, status: 'no-new-child' };
  if (created.length !== 1) return { ...result, status: 'ambiguous', count: created.length };
  const [node] = created;
  if (node.visible === false || node.opacity === 0 || node.name?.includes('废稿'))
    return { ...result, nodeId: node.id, status: 'needs-review' };
  const report = compareCopy(source, node);
  // 除这棵新增子树外，原有内容的变化可能来自协作者或自动布局，交由操作者确认。
  const unchanged =
    JSON.stringify(current.tree, (key, value) =>
      value === parent.node
        ? { ...value, children: value.children.filter((c) => c !== node) }
        : value,
    ) === JSON.stringify(tree);
  const collision = [...layers(node)].some((id) => prior.has(id));
  ticket.checked = !report.issueCount && unchanged && !collision;
  return {
    ...result,
    nodeId: node.id,
    ...report,
    otherChanges: !unchanged,
    status: ticket.checked ? 'structure-matched' : 'needs-review',
    visualReviewRequired: true,
  };
}
