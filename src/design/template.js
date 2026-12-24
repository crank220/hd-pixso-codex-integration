import { layerPropsSchema } from '../mcp/tool-schemas.js';

// 仅迁移指定图层的版式，实例、内容、坐标和文件内引用不跨文件复制。
export function templateInsert(op, source) {
  const kind = { FRAME: 'frame', RECTANGLE: 'rectangle', TEXT: 'text' }[source.type];
  if (!kind || source.textSegments)
    throw Error('UNSUPPORTED_TEMPLATE: select a plain frame, rectangle or text style');
  if (kind === 'text' && typeof op.props?.text !== 'string') throw Error('TEMPLATE_TEXT_REQUIRED');
  const keys = ['width', 'height', 'cornerRadius', 'strokeWeight', 'clipsContent', 'opacity'];
  if (kind === 'text')
    keys.push('fontName', 'fontSize', 'textAlignHorizontal', 'textAutoResize', 'lineHeight');
  if (kind === 'frame' && ['HORIZONTAL', 'VERTICAL'].includes(source.layoutMode))
    keys.push(
      'layoutMode',
      'primaryAxisSizingMode',
      'counterAxisSizingMode',
      'primaryAxisAlignItems',
      'counterAxisAlignItems',
      'paddingLeft',
      'paddingRight',
      'paddingTop',
      'paddingBottom',
      'itemSpacing',
    );
  const props = Object.fromEntries(
    keys.filter((k) => source[k] !== undefined).map((k) => [k, source[k]]),
  );
  for (const [key, paints] of [
    ['fill', source.fills],
    ['stroke', source.strokes],
  ]) {
    if (op.props?.[key] !== undefined || (key === 'fill' && op.props?.imageFill)) continue;
    if (paints === undefined) continue;
    if (!Array.isArray(paints)) throw Error('UNSUPPORTED_TEMPLATE_PAINT: ' + key);
    const visible = paints.filter((p) => p.visible !== false);
    if (!visible.length) {
      if (key === 'fill') props.fill = null;
      continue;
    }
    const [paint] = visible;
    if (visible.length !== 1 || paint.type !== 'SOLID')
      throw Error('UNSUPPORTED_TEMPLATE_PAINT: ' + key);
    if ((paint.opacity ?? 1) !== 1) {
      // 仅单色、无描边的独立蒙层可安全地将填充透明度合并到节点。
      if (
        kind !== 'rectangle' ||
        key !== 'fill' ||
        source.strokes?.length ||
        source.effects?.length ||
        op.props?.stroke ||
        op.props?.effects ||
        op.props?.opacity !== undefined
      )
        throw Error('UNSUPPORTED_TEMPLATE_PAINT: ' + key);
      props.opacity = (source.opacity ?? 1) * paint.opacity;
    }
    props[key] =
      '#' +
      ['r', 'g', 'b']
        .map((k) =>
          Math.round(paint.color[k] * 255)
            .toString(16)
            .padStart(2, '0'),
        )
        .join('');
  }
  if (source.effects?.length && !op.props?.effects)
    props.effects = source.effects.map(
      ({ type, offset, radius, color, visible, spread, blendMode }) => ({
        type,
        offset,
        radius,
        color,
        visible,
        spread,
        blendMode,
      }),
    );
  return {
    op: 'insert',
    key: op.key,
    parentId: op.parentId,
    kind,
    props: layerPropsSchema.parse({ ...props, ...op.props }),
  };
}

// 复用结构和样式，业务内容须显式指定，不传递源文件内部 ID 或实例身份。
export function expandTemplate(op, source, target) {
  if (!op.subtree) return [templateInsert(op, source)];
  if (source.type !== 'FRAME') throw Error('TEMPLATE_FRAME_REQUIRED: ' + source.id);
  const overrides = new Map();
  for (const item of op.subtree.overrides ?? []) {
    if (overrides.has(item.nodeId)) throw Error('DUPLICATE_TEMPLATE_OVERRIDE: ' + item.nodeId);
    overrides.set(item.nodeId, item);
  }
  const operations = [];
  function visit(node, parentId, parentLayout) {
    if (node.visible === false || node.opacity === 0 || node.name?.includes('废稿')) return;
    if (operations.length === 50) throw Error('TEMPLATE_BATCH_LIMIT: select a smaller frame');
    const key = node === source ? op.key : op.key + '_' + operations.length;
    if (key.length > 64) throw Error('TEMPLATE_KEY_TOO_LONG: ' + op.key);
    const override = overrides.get(node.id);
    if (node !== source) overrides.delete(node.id);
    const props = {};
    if (node !== source) {
      if (['HORIZONTAL', 'VERTICAL'].includes(parentLayout)) {
        for (const field of ['layoutAlign', 'layoutGrow'])
          if (node[field] !== undefined) props[field] = node[field];
      } else {
        props.x = node.x;
        props.y = node.y;
      }
      if (node.type !== 'TEXT' && node.name) props.name = node.name;
    }
    Object.assign(props, node === source ? op.props : override?.props);
    if (node !== source && override?.cloneId) {
      const replacement = target(override.cloneId);
      if (
        !replacement ||
        replacement.hidden ||
        !['INSTANCE', 'FRAME', 'GROUP', 'VECTOR', 'RECTANGLE', 'ELLIPSE'].includes(
          replacement.node.type,
        )
      )
        throw Error('TEMPLATE_REPLACEMENT_REQUIRED: ' + node.id);
      operations.push({
        op: 'clone',
        key,
        parentId,
        sourceId: override.cloneId,
        props: layerPropsSchema.parse(props),
      });
      return;
    }
    if (
      Array.isArray(node.fills) &&
      node.fills.some((p) => p.type === 'IMAGE' && p.visible !== false) &&
      !props.imageFill
    )
      throw Error('TEMPLATE_IMAGE_REQUIRED: ' + node.id);
    try {
      operations.push(templateInsert({ key, parentId, props }, node));
    } catch (error) {
      throw Error(error.message + ' (source ' + node.id + ')');
    }
    for (const child of node.children ?? [])
      visit(child, '$' + key, props.layoutMode ?? node.layoutMode);
  }
  visit(source, op.parentId);
  if (overrides.size) throw Error('UNKNOWN_TEMPLATE_OVERRIDE: ' + [...overrides.keys()].join(', '));
  return operations;
}
