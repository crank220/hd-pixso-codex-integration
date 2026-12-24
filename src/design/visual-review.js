import { compareConnectorStyle } from './connector-style.js';
import { planRoutes } from './connector-routing.js';
import { searchLibrary } from '../library/catalog.js';
import { overlayReturns } from './overlay-returns.js';
const annotationKeys = new Set(
  searchLibrary({
    libraryId: 'hd-annotations',
    page: '控件',
    query: '模块交互说明',
  }).families.flatMap((f) =>
    searchLibrary({ libraryId: 'hd-annotations', familyId: f.familyId, limit: 50 }).variants.map(
      (v) => v.key,
    ),
  ),
);
// 使用当前授权范围的完整快照，避免把返回树的展示截断误判为缺失图层。
export function indexLayers(tree) {
  const nodes = new Map();
  function visit(n, hidden) {
    if (n.name?.includes('废稿')) return;
    const invisible = hidden || n.visible === false || n.opacity === 0;
    nodes.set(n.id, { node: n, hidden: invisible });
    n.children?.forEach((child) => visit(child, invisible));
  }
  visit(tree, false);
  return nodes;
}

export function layerPage(tree, { nodeId, offset = 0, limit = 100 }) {
  const root = indexLayers(tree).get(nodeId ?? tree.id)?.node;
  if (!root) throw Error('OUT_OF_SCOPE: unavailable subtree');
  const entries = [...indexLayers(root).values()];
  const rows = entries.slice(offset, offset + limit).map(({ node }) => {
    const { children, ...row } = node;
    return { ...row, childCount: children?.length ?? 0 };
  });
  const end = offset + rows.length;
  return {
    nodeId: root.id,
    offset,
    rows,
    total: entries.length,
    nextOffset: end < entries.length ? end : null,
  };
}

function hasImage(node) {
  if (node.visible === false || node.opacity === 0 || node.name?.includes('废稿')) return false;
  return (
    (Array.isArray(node.fills) &&
      node.fills.some(
        (p) => p.type === 'IMAGE' && p.visible !== false && p.opacity !== 0 && p.imageHash,
      )) ||
    Boolean(node.children?.some(hasImage))
  );
}

function measure(node, property) {
  if (property === 'fill') {
    const paint =
      Array.isArray(node.fills) && node.fills.find((p) => p.visible !== false && p.opacity !== 0);
    if (paint?.type !== 'SOLID' || !paint.color) return undefined;
    return (
      ['r', 'g', 'b'].map((k) => Math.round(255 * paint.color[k])).join(',') +
      '/' +
      Math.round(255 * (paint.opacity ?? 1))
    );
  }
  if (property === 'lineHeight')
    return node.lineHeight?.unit === 'PIXELS' ? node.lineHeight.value : undefined;
  if (property === 'fontStyle') return node.fontName?.style;
  if (property === 'fontFamily') return node.fontName?.family;
  if (property === 'imageMode')
    return Array.isArray(node.fills)
      ? node.fills.find((p) => p.type === 'IMAGE' && p.visible !== false)?.scaleMode
      : undefined;
  const v = node[property];
  return typeof v === 'number' || typeof v === 'string' ? v : undefined;
}

// 来源可跨文件，但数值只允许来自已绑定的、明确版本的节点。
export function reviewDesign(
  tree,
  plan,
  getReference,
  previews,
  initialDraft = false,
  hasReferenceScope = false,
  openings = [],
  getConnectorStyle,
) {
  const targets = indexLayers(tree),
    issues = [],
    comparisons = [];
  // 首稿必须绑定过参考 scope，audit 调用前已知的事实化规则，不走 getReference 求值。
  if (initialDraft && !hasReferenceScope) issues.push({ rule: 'reference-scope-missing' });
  const check = (id, role) => {
    const item = targets.get(id);
    if (!item) throw Error('OUT_OF_SCOPE: ' + id);
    if (item.hidden) issues.push({ rule: 'hidden-evidence', role, nodeId: id });
    return item.node;
  };
  for (const rule of plan.comparisons ?? []) {
    const { role, reference, nodeIds, properties, tolerance = 0.5 } = rule;
    const source = getReference(reference);
    for (const key of properties) {
      const expected = measure(source, key);
      const values = nodeIds.map((nodeId) => ({
        nodeId,
        value: measure(check(nodeId, role), key),
      }));
      comparisons.push({ role, reference, property: key, expected, values });
      for (const { nodeId, value } of values) {
        if (expected === undefined || value === undefined)
          issues.push({ rule: 'unmeasurable', role, nodeId, property: key });
        else if (
          typeof expected === 'number' && typeof value === 'number'
            ? Math.abs(value - expected) > tolerance
            : value !== expected
        )
          issues.push({
            rule: 'baseline-mismatch',
            role,
            nodeId,
            property: key,
            expected,
            actual: value,
          });
      }
    }
  }
  for (const { role, source, nodeId, expected } of plan.textChecks ?? []) {
    const node = check(nodeId, role);
    if (node.type !== 'TEXT' || node.characters !== expected)
      issues.push({
        rule: 'business-text-mismatch',
        role,
        source,
        nodeId,
        expected,
        actual: node.characters,
      });
  }
  for (const id of plan.media ?? []) {
    if (!hasImage(check(id, 'media'))) issues.push({ rule: 'missing-image', nodeId: id });
  }
  const boards = new Set();
  const noteOwners = new Set();
  for (const { sectionId, boards: layouts, maxNoteGap = 200 } of plan.modules ?? []) {
    if (check(sectionId, 'module').type !== 'SECTION')
      issues.push({ rule: 'native-section-required', sectionId });
    for (const { boardId, noteIds } of layouts) {
      const board = check(boardId, 'board');
      if (board.parentId !== sectionId || board.type !== 'FRAME' || boards.has(boardId))
        issues.push({ rule: 'module-board-mismatch', sectionId, boardId });
      boards.add(boardId);
      for (const noteId of noteIds) {
        const note = check(noteId, 'annotation');
        if (
          initialDraft &&
          (note.type !== 'INSTANCE' || !annotationKeys.has(note.mainComponentKey))
        )
          issues.push({ rule: 'annotation-instance-required', boardId, noteId });
        const dx = Math.max(note.x - board.x - board.width, board.x - note.x - note.width);
        const dy = Math.max(note.y - board.y - board.height, board.y - note.y - note.height);
        if (
          note.parentId !== sectionId ||
          noteOwners.has(noteId) ||
          !((dx >= 0 && dx <= maxNoteGap && dy < 0) || (dy >= 0 && dy <= maxNoteGap && dx < 0))
        )
          issues.push({ rule: 'note-not-beside-board', boardId, noteId });
        noteOwners.add(noteId);
      }
    }
  }
  function owningBoard(nodeId) {
    let node = targets.get(nodeId)?.node;
    while (node && !boards.has(node.id)) node = targets.get(node.parentId)?.node;
    return node?.id;
  }
  if (plan.modules?.some((module) => module.boards.length > 1) && !plan.steps?.length)
    issues.push({ rule: 'missing-interaction-steps' });
  const isReturn = overlayReturns([...openings, ...(plan.steps ?? [])], owningBoard);
  // 首稿已有开窗证据时，不能只报关闭动作而漏掉真正的入口。
  for (const opening of openings) {
    const from = owningBoard(opening.from);
    const to = owningBoard(opening.to);
    if (
      from &&
      to &&
      from !== to &&
      !plan.steps?.some((step) => owningBoard(step.from) === from && owningBoard(step.to) === to)
    )
      issues.push({ rule: 'missing-overlay-opening', from, to });
  }
  const usedConnectors = new Set(),
    connectorStyleReports = [];
  // 同组重算可直达的路径。不可见或尺寸不全的端点仍走原有检查。
  const usable = (id) => {
    const item = targets.get(id);
    return item && !item.hidden && item.node.width > 0 && item.node.height > 0;
  };
  const drawn = initialDraft
    ? (plan.steps ?? []).filter(
        (s) =>
          s.connectorId &&
          targets.get(s.connectorId)?.node.type === 'CONNECTOR' &&
          s.from !== s.to &&
          usable(s.from) &&
          usable(s.to) &&
          (!boards.size || owningBoard(s.from) !== owningBoard(s.to)),
      )
    : [];
  const routes = drawn.length ? planRoutes(tree, { steps: drawn }, openings) : [];
  const routeById = new Map(drawn.map((step, i) => [step.connectorId, routes[i]]));
  for (const { action, from, to, connectorId, styleFrom } of plan.steps ?? []) {
    check(from, action);
    check(to, action);
    const detail = { action, from, to, connectorId };
    if (
      boards.size &&
      (!owningBoard(from) ||
        boards.has(from) ||
        !owningBoard(to) ||
        owningBoard(from) === owningBoard(to))
    )
      issues.push({ rule: 'step-control-or-destination-mismatch', ...detail });
    if (isReturn(from, to)) {
      if (connectorId) {
        check(connectorId, action);
        issues.push({ rule: 'redundant-overlay-return', ...detail });
        usedConnectors.add(connectorId);
      }
      continue;
    }
    if (!connectorId) {
      issues.push({ rule: 'missing-step-connector', ...detail });
      continue;
    }
    const node = check(connectorId, action);
    if (node.type !== 'CONNECTOR') {
      issues.push({ rule: 'native-connector-required', ...detail });
      continue;
    }
    if (usedConnectors.has(connectorId)) issues.push({ rule: 'step-connector-reused', ...detail });
    usedConnectors.add(connectorId);
    if (styleFrom && getConnectorStyle) {
      const expected = getConnectorStyle(styleFrom, connectorId);
      const comparison = compareConnectorStyle(node, expected);
      connectorStyleReports.push({ connectorId, expected: expected.values, ...comparison });
      if (comparison.mismatches.length)
        issues.push({ rule: 'connector-style-mismatch', ...detail, fields: comparison.mismatches });
    } else if (initialDraft) issues.push({ rule: 'connector-style-source-required', ...detail });
    const route = routeById.get(connectorId);
    if (route?.status === 'suggested' && route.points.length === 2) {
      const [[, y], [, v]] = route.points;
      const across = y === v ? node.height : node.width;
      if (across > Math.max(2, (node.strokeWeight ?? 1) * 2))
        issues.push({
          rule: 'unnecessary-connector-bend',
          ...detail,
          expected: route.points,
          across,
        });
    }
    // 只核对宿主提供的端点，缺少字段时不推断绑定状态。
    if (
      from === to ||
      (node.connectorStart !== undefined && node.connectorStart?.endpointNodeId !== from) ||
      (node.connectorEnd !== undefined && node.connectorEnd?.endpointNodeId !== to)
    ) {
      issues.push({ rule: 'step-endpoint-mismatch', ...detail });
    }
  }
  // 从原生端点复核，避免遗漏手动画出但未列入 steps 的回线。
  if (openings.length || plan.steps?.some((s) => s.opensOverlay)) {
    for (const { node, hidden } of targets.values()) {
      if (hidden || node.type !== 'CONNECTOR' || usedConnectors.has(node.id)) continue;
      const from = node.connectorStart?.endpointNodeId;
      const to = node.connectorEnd?.endpointNodeId;
      if (isReturn(from, to))
        issues.push({ rule: 'redundant-overlay-return', connectorId: node.id, from, to });
    }
  }
  for (const group of plan.stateGroups ?? []) {
    const { role, parentId, states } = group;
    const parent = check(parentId, role);
    if (parent.type === 'PAGE' || parent.type === 'SECTION')
      issues.push({ rule: 'shared-frame-required', role, parentId });
    const seen = new Set(),
      labels = new Set(),
      siblings = [];
    for (const { name, nodeId } of states) {
      if (labels.has(name)) issues.push({ rule: 'duplicate-label', role, name });
      labels.add(name);
      if (!nodeId) {
        issues.push({ rule: 'missing-state', role, name });
        continue;
      }
      const state = check(nodeId, role);
      if (seen.has(nodeId)) {
        issues.push({ rule: 'duplicate-state', role, nodeId });
        continue;
      }
      seen.add(nodeId);
      if (state.parentId !== parentId) {
        issues.push({ rule: 'different-background', role, nodeId, parentId });
        continue;
      }
      if (siblings.some((n) => Math.abs(n.y - state.y) > 1))
        issues.push({ rule: 'state-top-mismatch', role, nodeId });
      if (
        siblings.some(
          (n) =>
            n.x < state.x + state.width &&
            state.x < n.x + n.width &&
            n.y < state.y + state.height &&
            state.y < n.y + n.height,
        )
      )
        issues.push({ rule: 'state-overlap', role, nodeId });
      siblings.push(state);
    }
  }
  for (const id of plan.representatives) {
    check(id, 'preview');
    if (!previews.has(id)) issues.push({ rule: 'preview-required', nodeId: id });
  }
  return {
    comparisons,
    ...(connectorStyleReports.length && { connectorStyleReports }),
    issues,
    representatives: plan.representatives,
    status: issues.length ? 'needs-correction' : 'requires-visual-review',
  };
}
