// 只认明确的弹窗来源。按钮文案、画板左右顺序都不能判断是否只是关闭弹窗。
export function overlayReturns(steps, boardOf) {
  const sources = new Map();
  for (const { from, to, opensOverlay } of steps) {
    if (!opensOverlay) continue;
    const source = boardOf(from);
    const overlay = boardOf(to);
    if (!source || !overlay || source === overlay) continue;
    if (!sources.has(overlay)) sources.set(overlay, new Set());
    sources.get(overlay).add(source);
  }
  return (from, to) => sources.get(boardOf(from))?.has(boardOf(to)) ?? false;
}

// 核对节点可以是弹窗内的控件，调用方按当前快照还原所属画板。
export function draftOpenings(draft) {
  const openings = [];
  for (const { drawingSteps = [] } of draft?.modules ?? []) {
    const accepted = new Map();
    for (const { id, flow, proof } of drawingSteps) {
      if (proof?.outcome !== 'accepted') continue;
      const from = accepted.get(flow?.from);
      if (from && flow.view === 'overlay')
        openings.push({ from, to: proof.nodeId, opensOverlay: true });
      accepted.set(id, proof.nodeId);
    }
  }
  return openings;
}

// 本批新建的画板和按钮可通过 $key 引用，尚无 Pixso 节点 ID。
export function checkOverlayConnectors(nodes, operations, openings) {
  const pending = new Map(operations.filter((op) => op.key).map((op) => ['$' + op.key, op]));
  function boardOf(id) {
    const seen = new Set();
    let board;
    while (id && !seen.has(id)) {
      seen.add(id);
      const node = nodes.get(id)?.node ?? pending.get(id);
      const type = node?.type ?? node?.kind?.toUpperCase();
      if (!node || type === 'SECTION' || type === 'PAGE') break;
      if (type === 'FRAME') board = id;
      id = node.parentId;
    }
    return board;
  }
  const connectors = operations.filter((op) => op.op === 'connector');
  const isReturn = overlayReturns([...openings, ...connectors], boardOf);
  for (const { from, to } of connectors) {
    if (isReturn(from, to))
      throw Error(
        'REDUNDANT_OVERLAY_RETURN: ' + from + ' → ' + to + ' 回到原画板只写旁注，请移除回线操作',
      );
  }
}
