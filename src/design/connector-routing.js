import { overlayReturns } from './overlay-returns.js';

// 仅在最新快照内规划。坐标相对绑定根，宿主实际折点需在预览中复核。
function geometry(root) {
  const boxes = new Map();
  function visit(n, parent) {
    if (
      n.visible === false ||
      n.opacity === 0 ||
      n.name?.includes('废稿') ||
      n.type === 'CONNECTOR'
    )
      return;
    const x = parent ? parent.x + (n.x ?? 0) : 0,
      y = parent ? parent.y + (n.y ?? 0) : 0;
    const box = {
      id: n.id,
      type: n.type,
      background: (n.type === 'RECTANGLE' || n.type === 'FRAME') && !n.children?.length,
      x,
      y,
      right: x + (n.width ?? 0),
      bottom: y + (n.height ?? 0),
      parent,
      children: [],
    };
    boxes.set(n.id, box);
    if (parent) parent.children.push(box);
    for (const child of n.children ?? []) visit(child, box);
  }
  visit(root);
  return boxes;
}

function ports(b) {
  const x = (b.x + b.right) / 2,
    y = (b.y + b.bottom) / 2;
  return { RIGHT: [b.right, y], LEFT: [b.x, y], BOTTOM: [x, b.bottom], TOP: [x, b.y] };
}

// 优先投影到正对的画板边缘，为圆角和相邻线留出间距。
function directRoute(a, b, side, blocks, reserved, gap) {
  const startMagnet = { LEFT: 'RIGHT', RIGHT: 'LEFT', TOP: 'BOTTOM', BOTTOM: 'TOP' }[side];
  const start = ports(a)[startMagnet];
  const [x, y] = start;
  const [u, v] = ports(b)[side];
  const horizontal = side === 'LEFT' || side === 'RIGHT';
  const inside = horizontal
    ? y >= b.y + gap && y <= b.bottom - gap
    : x >= b.x + gap && x <= b.right - gap;
  const end = horizontal ? [u, y] : [x, v];
  if (!inside || !outward(startMagnet, start, end) || Math.hypot(end[0] - x, end[1] - y) < gap)
    return;
  const line = segment(start, end);
  if (
    blocks.some((block) => intersects(line, block, gap)) ||
    reserved.some((other) => intersects(line, other, gap))
  )
    return;
  // 偏心落点需要画布坐标，不能把它当作原生边中点写入。
  const target =
    end[0] === u && end[1] === v
      ? { endMagnet: side }
      : { endSide: side, placement: 'canvas-point' };
  return {
    startMagnet,
    ...target,
    points: [start, end],
    segments: [line],
    obstacles: [],
    conflicts: [],
  };
}

function outward(side, [x, y], [u, v]) {
  return {
    RIGHT: u > x && v === y,
    LEFT: u < x && v === y,
    BOTTOM: v > y && x === u,
    TOP: v < y && x === u,
  }[side];
}

function segment([x, y], [u, v]) {
  return { x: Math.min(x, u), right: Math.max(x, u), y: Math.min(y, v), bottom: Math.max(y, v) };
}
function intersects(a, b, gap) {
  return a.x < b.right + gap && a.right > b.x - gap && a.y < b.bottom + gap && a.bottom > b.y - gap;
}
function lanes(start, end, boxes, gap, key, opposite) {
  const mid = (start + end) / 2;
  const choices = new Set([mid]);
  for (const b of boxes) {
    choices.add(b[key] - gap);
    choices.add(b[opposite] + gap);
  }
  return [...choices].sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid)).slice(0, 16);
}
// 末段始终垂直于目标边。两端之间有旁注时，先离开入口，再从留白绕回目标中点。
function* detours(a, b, along, across, gap, vertical) {
  const [x, y] = vertical ? [a[1], a[0]] : a;
  const [u, v] = vertical ? [b[1], b[0]] : b;
  const sign = Math.sign(u - x);
  if (Math.abs(u - x) < 2 * gap) return;
  const first = x + sign * gap;
  const last = u - sign * gap;
  const point = (p, q) => (vertical ? [q, p] : [p, q]);
  const inner = along.filter((k) => (k - first) * sign > 0 && (last - k) * sign > 0);
  for (const k of across) {
    if (k === y || k === v) continue;
    for (const [start, end] of [
      [first, last],
      ...inner.map((p) => [p, last]),
      ...inner.map((p) => [first, p]),
    ]) {
      if (start !== end)
        yield [a, point(start, y), point(start, k), point(end, k), point(end, v), b];
    }
  }
}

function* candidates(a, b, xs, ys, gap, startSide, endSide) {
  const [x, y] = a,
    [u, v] = b;
  if (x === u || y === v) yield [a, b];
  else {
    yield [a, [u, y], b];
    yield [a, [x, v], b];
  }
  if (y !== v) for (const k of xs) if (k !== x && k !== u) yield [a, [k, y], [k, v], b];
  if (x !== u) for (const k of ys) if (k !== y && k !== v) yield [a, [x, k], [u, k], b];
  if (
    (startSide === 'RIGHT' && endSide === 'LEFT' && x < u) ||
    (startSide === 'LEFT' && endSide === 'RIGHT' && x > u)
  )
    yield* detours(a, b, xs, ys, gap, false);
  if (
    (startSide === 'BOTTOM' && endSide === 'TOP' && y < v) ||
    (startSide === 'TOP' && endSide === 'BOTTOM' && y > v)
  )
    yield* detours(a, b, ys, xs, gap, true);
}

function boardOf(node) {
  let board = node;
  for (let p = node; p?.parent; p = p.parent) {
    if (p.type === 'FRAME') board = p;
    if (p.parent.type === 'SECTION' || p.parent.type === 'PAGE') break;
  }
  return board;
}

function facingSide(source, target) {
  const horizontal = source.right <= target.x ? 'LEFT' : source.x >= target.right ? 'RIGHT' : null;
  const vertical = source.bottom <= target.y ? 'TOP' : source.y >= target.bottom ? 'BOTTOM' : null;
  return horizontal && vertical ? null : horizontal || vertical;
}

// 与边平行且距离过近的线段会形成贴边长线，端点处正常的垂直进出除外。
function hugsEdge(s, box, gap) {
  if (s.x === s.right) {
    return (
      (s.x <= box.x || s.x >= box.right) &&
      s.y < box.bottom &&
      s.bottom > box.y &&
      Math.min(Math.abs(s.x - box.x), Math.abs(s.x - box.right)) < gap
    );
  }
  return (
    (s.y <= box.y || s.y >= box.bottom) &&
    s.x < box.right &&
    s.right > box.x &&
    Math.min(Math.abs(s.y - box.y), Math.abs(s.y - box.bottom)) < gap
  );
}

// 只展开入口与结果各自的祖先，其他画板、旁注、同层控件整体避让。
function obstacles(a, b) {
  const ancestors = new Set();
  for (const box of [a, b]) for (let p = box.parent; p; p = p.parent) ancestors.add(p);
  if (a === b || ancestors.has(a) || ancestors.has(b)) throw Error('INVALID_ROUTE_ENDPOINT');
  const blocks = [];
  // 只忽略位于入口或结果背后、完整包住它的无内容底板。相邻卡片仍参与避让。
  function behind(child, p, endpoint) {
    if (
      !child.background ||
      child.x > endpoint.x ||
      child.y > endpoint.y ||
      child.right < endpoint.right ||
      child.bottom < endpoint.bottom
    )
      return false;
    let branch = endpoint;
    while (branch && branch.parent !== p) branch = branch.parent;
    return branch && p.children.indexOf(child) < p.children.indexOf(branch);
  }
  for (const p of ancestors)
    for (const child of p.children) {
      if (
        child !== a &&
        child !== b &&
        !ancestors.has(child) &&
        !behind(child, p, a) &&
        !behind(child, p, b) &&
        child.right > child.x &&
        child.bottom > child.y
      )
        blocks.push(child);
    }
  return blocks;
}

// 使用屏幕实测边界，避免将设备像素或取整后的缩放百分比用于拖动。
function browserGuide(boxes, viewport) {
  const anchor = boxes.get(viewport.nodeId);
  if (!anchor || anchor.right <= anchor.x || anchor.bottom <= anchor.y)
    throw Error('ROUTE_ANCHOR_UNAVAILABLE: ' + viewport.nodeId);
  const sx = viewport.width / (anchor.right - anchor.x);
  const sy = viewport.height / (anchor.bottom - anchor.y);
  if (Math.abs(sx - sy) > 0.01 * Math.max(sx, sy))
    throw Error('ROUTE_ANCHOR_MISMATCH: remeasure the full unrotated anchor in CSS pixels');
  const screen = ([x, y]) => [
    Math.round(viewport.x + (x - anchor.x) * sx),
    Math.round(viewport.y + (y - anchor.y) * sy),
  ];
  return (a, b, plan) => {
    const port = (box, point, side) => {
      const center =
        side === 'LEFT' || side === 'RIGHT'
          ? [(box.x + box.right) / 2, point[1]]
          : [point[0], (box.y + box.bottom) / 2];
      const inset = Math.min(
        0.75,
        10 / (Math.hypot((point[0] - center[0]) * sx, (point[1] - center[1]) * sy) || 1),
      );
      return {
        nodeId: box.id,
        hover: screen(point.map((v, i) => v + (center[i] - v) * inset)),
        snap: screen(point),
      };
    };
    const start = port(a, plan.points[0], plan.startMagnet);
    const end = port(b, plan.points.at(-1), plan.endSide ?? plan.endMagnet);
    const small = [a, b].some(
      (box) => Math.min((box.right - box.x) * sx, (box.bottom - box.y) * sy) < 16,
    );
    return {
      status: small ? 'zoom-in' : 'verify-snapping',
      start,
      end,
      bends: plan.points.slice(1, -1).map(screen),
    };
  };
}

export function planRoutes(tree, { steps, clearance = 12, viewport }, openings = []) {
  const boxes = geometry(tree),
    reserved = [];
  const guide = viewport && browserGuide(boxes, viewport);
  const isReturn = overlayReturns([...openings, ...steps], (id) => {
    const box = boxes.get(id);
    return box && boardOf(box).id;
  });
  function endpoint(id) {
    const b = boxes.get(id);
    if (!b || b.x >= b.right || b.y >= b.bottom) throw Error('ROUTE_ENDPOINT_UNAVAILABLE: ' + id);
    return b;
  }
  return steps.map(({ from, to }) => {
    const a = endpoint(from),
      b = endpoint(to);
    if (isReturn(from, to)) return { from, to, status: 'note-only', reason: 'overlay-return' };
    const blocks = obstacles(a, b);
    const source = boardOf(a),
      target = boardOf(b);
    const side = source !== target && target === b ? facingSide(source, target) : null;
    const section =
      source.parent?.type === 'SECTION' && source.parent === target.parent ? source.parent : null;
    const nearby = [source, target, a, b, ...blocks, ...reserved];
    const xs = lanes(
      Math.min(source.right, b.right),
      Math.max(source.x, b.x),
      nearby,
      clearance,
      'x',
      'right',
    );
    const ys = lanes(
      Math.min(source.bottom, b.bottom),
      Math.max(source.y, b.y),
      nearby,
      clearance,
      'y',
      'bottom',
    );
    let best = side && directRoute(a, b, side, blocks, reserved, clearance),
      score = Infinity;
    if (!best)
      for (const [startMagnet, start] of Object.entries(ports(a)))
        for (const [endMagnet, end] of Object.entries(ports(b))) {
          if (side && endMagnet !== side) continue;
          for (const points of candidates(start, end, xs, ys, clearance, startMagnet, endMagnet)) {
            if (!outward(startMagnet, start, points[1]) || !outward(endMagnet, end, points.at(-2)))
              continue;
            const segments = points.slice(1).map((p, i) => segment(points[i], p));
            if (segments.some((s) => intersects(s, a, 0) || intersects(s, b, 0))) continue;
            const blocked = blocks.filter((block) =>
              segments.some((s) => intersects(s, block, clearance)),
            );
            if (
              section &&
              points.some(
                ([x, y]) =>
                  x < section.x || x > section.right || y < section.y || y > section.bottom,
              )
            )
              blocked.push(section);
            if (source !== target) {
              for (const board of [source, target])
                if (segments.some((s) => hugsEdge(s, board, clearance))) blocked.push(board);
            }
            const conflicts = reserved.filter((line) =>
              segments.some((s) => intersects(s, line, clearance)),
            );
            const length = segments.reduce((sum, s) => sum + (s.right - s.x) + (s.bottom - s.y), 0);
            const cost =
              blocked.length * 1e9 +
              conflicts.length * 1e6 +
              length +
              clearance * 4 * (points.length - 2);
            if (cost >= score) continue;
            score = cost;
            best = {
              startMagnet,
              endMagnet,
              points,
              segments,
              obstacles: blocked.map((o) => o.id),
              conflicts: [...new Set(conflicts.map((l) => l.step))],
            };
            if (cost === length && points.length === 2) break;
          }
        }
    if (!best) return { from, to, status: 'adjust-layout', reason: 'no-clear-approach' };
    const { segments, ...plan } = best;
    const status = plan.obstacles.length || plan.conflicts.length ? 'adjust-layout' : 'suggested';
    if (status === 'suggested')
      reserved.push(...segments.map((s) => ({ ...s, step: from + ' → ' + to })));
    const [x, y] = plan.points[0],
      [u, v] = plan.points.at(-1);
    const align =
      plan.points.length === 4 && Math.abs(y - v) > 0 && Math.abs(y - v) < 1
        ? { axis: 'y', delta: y - v }
        : plan.points.length === 4 && Math.abs(x - u) > 0 && Math.abs(x - u) < 1
          ? { axis: 'x', delta: x - u }
          : null;
    return {
      from,
      to,
      status,
      ...plan,
      ...(status === 'adjust-layout' && { reason: 'move-board-or-note' }),
      ...(align ? { alignTarget: align } : {}),
      ...(guide && status === 'suggested' && !align ? { browser: guide(a, b, plan) } : {}),
    };
  });
}
