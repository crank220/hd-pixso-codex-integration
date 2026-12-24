import { z } from 'zod';
import { layerPropsSchema } from '../mcp/tool-schemas.js';

const nativeFields = ['connectorStartStrokeCap', 'connectorEndStrokeCap', 'connectorLineType'];
const required = ['stroke', 'strokeWeight', 'opacity', 'dashPattern'];
const styleSchema = layerPropsSchema
  .pick({ stroke: true, strokeWeight: true, opacity: true })
  .required()
  .extend({
    dashPattern: z.array(z.number().positive().max(1000)).max(16),
    ...Object.fromEntries(
      nativeFields.map((k) => [
        k,
        z
          .string()
          .regex(/^[A-Z][A-Z0-9_]*$/)
          .max(64)
          .optional(),
      ]),
    ),
  });

// 仅迁移视觉值。跨文件样式 ID、原端点及业务图层身份留在来源文件。
function extract(node) {
  if (node.type !== 'CONNECTOR') throw Error('CONNECTOR_REFERENCE_REQUIRED: ' + node.id);
  const paints = Array.isArray(node.strokes)
    ? node.strokes.filter((p) => p.visible !== false && p.opacity !== 0)
    : [];
  const [paint] = paints;
  const values = {};
  if (paints.length === 1 && paint.type === 'SOLID' && paint.color) {
    values.stroke =
      '#' +
      ['r', 'g', 'b']
        .map((k) =>
          Math.round(paint.color[k] * 255)
            .toString(16)
            .padStart(2, '0'),
        )
        .join('')
        .toUpperCase();
    values.opacity = (node.opacity ?? 1) * (paint.opacity ?? 1);
  }
  for (const key of ['strokeWeight', 'dashPattern', ...nativeFields])
    if (node[key] != null && node[key] !== 'MIXED') values[key] = node[key];
  return values;
}

export function resolveConnectorStyle({ designer, standard }, read) {
  const style = {},
    sources = {};
  function take(ref, kind, fields) {
    const values = extract(read(ref, kind));
    for (const field of fields ?? Object.keys(values)) {
      if (values[field] === undefined) throw Error('STANDARD_STYLE_UNREADABLE: ' + field);
      style[field] = values[field];
      sources[field] = { kind, nodeId: ref.nodeId, revision: ref.revision };
    }
  }
  if (designer) take(designer, 'designer');
  if (standard) take(standard, 'standard', standard.fields);
  const missing = required.filter((k) => style[k] === undefined);
  if (missing.length) throw Error('CONNECTOR_STYLE_INCOMPLETE: ' + missing.join(', '));
  return {
    values: styleSchema.parse(style),
    sources,
    visualCheck: nativeFields.filter((k) => style[k] === undefined),
  };
}

// 与取样共用归一化逻辑，比较实际可见颜色与合成透明度。
export function compareConnectorStyle(node, report) {
  const actual = extract(node);
  const mismatches = [];
  const visualCheck = [...report.visualCheck];
  for (const [key, value] of Object.entries(report.values)) {
    if (actual[key] === undefined && nativeFields.includes(key)) {
      visualCheck.push(key);
    } else if (
      typeof value === 'number'
        ? !(Math.abs(value - actual[key]) < 0.0001)
        : JSON.stringify(value) !== JSON.stringify(actual[key])
    ) {
      mismatches.push(key);
    }
  }
  return { actual, mismatches, visualCheck };
}

export function styledConnector(op, report) {
  const { stroke, strokeWeight, opacity, dashPattern, ...nativeStyle } = report.values;
  const { styleFrom, ...rest } = op;
  return {
    ...rest,
    props: { ...op.props, stroke, strokeWeight, opacity },
    dashPattern,
    nativeStyle,
  };
}
