// 定义 MCP 图层编辑的输入契约，仅接受声明式操作和明确列出的属性。
import { z } from 'zod';
import { browserProvider, browserProbes } from '../design/browser-route.js';

/** 编辑属性白名单：坐标/尺寸以 px 为单位，opacity 为 0–1，颜色为六位 HEX。 */
export const layerPropsSchema = z
  .object({
    name: z.string().max(20000).optional(),
    text: z.string().max(20000).optional(),
    x: z.number().finite().optional(),
    y: z.number().finite().optional(),
    width: z.number().positive().max(100000).optional(),
    height: z.number().positive().max(100000).optional(),
    visible: z.boolean().optional(),
    opacity: z.number().min(0).max(1).optional(),
    fill: z
      .string()
      .regex(/^#[a-fA-F0-9]{6}$/)
      .nullable()
      .optional(),
    stroke: z
      .string()
      .regex(/^#[a-fA-F0-9]{6}$/)
      .optional(),
    strokeWeight: z.number().min(0).optional(),
    cornerRadius: z.number().min(0).optional(),
    fontSize: z.number().min(1).max(512).optional(),
    fontName: z.object({ family: z.string(), style: z.string() }).strict().optional(),
    textAutoResize: z.enum(['NONE', 'HEIGHT', 'WIDTH_AND_HEIGHT']).optional(),
    textAlignHorizontal: z.enum(['LEFT', 'CENTER', 'RIGHT', 'JUSTIFIED']).optional(),
    layoutMode: z.enum(['NONE', 'HORIZONTAL', 'VERTICAL']).optional(),
    primaryAxisSizingMode: z.enum(['AUTO', 'FIXED']).optional(),
    counterAxisSizingMode: z.enum(['AUTO', 'FIXED']).optional(),
    primaryAxisAlignItems: z.enum(['MIN', 'CENTER', 'MAX', 'SPACE_BETWEEN']).optional(),
    counterAxisAlignItems: z.enum(['MIN', 'CENTER', 'MAX']).optional(),
    layoutGrow: z.union([z.literal(0), z.literal(1)]).optional(),
    layoutAlign: z.enum(['INHERIT', 'STRETCH']).optional(),
    lineHeight: z
      .union([
        z.object({ unit: z.literal('AUTO') }).strict(),
        z
          .object({ unit: z.enum(['PIXELS', 'PERCENT']), value: z.number().positive().max(2000) })
          .strict(),
      ])
      .optional(),
    imageFill: z
      .union([
        z
          .object({ sourceId: z.string().min(1).max(300), scaleMode: z.enum(['FIT', 'FILL']) })
          .strict(),
        z
          .object({
            imageHash: z.string().regex(/^[0-9a-f]{40}$/),
            scaleMode: z.enum(['FIT', 'FILL']),
          })
          .strict(),
        z
          .object({
            placeholder: z.literal('group-writing'),
            scaleMode: z.enum(['FIT', 'FILL']),
          })
          .strict(),
      ])
      .optional()
      .describe(
        '三选一。sourceId 复用目标图片，imageHash 导入本会话参考图，placeholder 选 group-writing 使用插件内置多人书写占位图。',
      ),
    effects: z
      .array(
        z
          .object({
            type: z.enum(['DROP_SHADOW', 'INNER_SHADOW']),
            color: z
              .object({
                r: z.number().min(0).max(1),
                g: z.number().min(0).max(1),
                b: z.number().min(0).max(1),
                a: z.number().min(0).max(1),
              })
              .strict(),
            offset: z.object({ x: z.number(), y: z.number() }).strict(),
            radius: z.number().min(0).max(1000),
            spread: z.number().min(-1000).max(1000).default(0),
            visible: z.boolean().default(true),
            blendMode: z.literal('NORMAL').default('NORMAL'),
          })
          .strict(),
      )
      .max(8)
      .optional(),
    paddingLeft: z.number().min(0).optional(),
    paddingRight: z.number().min(0).optional(),
    paddingTop: z.number().min(0).optional(),
    paddingBottom: z.number().min(0).optional(),
    itemSpacing: z.number().min(0).optional(),
    clipsContent: z.boolean().optional(),
  })
  .strict();
/** 原生节点 ID、范围 token 及批内 $key 引用的长度边界；具体归属由引擎验证。 */
export const nodeIdSchema = z.string().min(1).max(300);
const id = nodeIdSchema;
const role = z.string().trim().min(1).max(100);
export const opensOverlay = z
  .boolean()
  .optional()
  .describe('仅在打开弹窗的正向步骤标 true。确定、取消或关闭后回原画板只写旁注，不画回线。');
export const referenceSchema = z.object({ scopeToken: id, revision: id, nodeId: id }).strict();
const styleSlot = z.enum(['fill', 'stroke', 'text', 'effect', 'grid']);
export const reuseReadSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('discover'),
      nodeId: id,
      offset: z.number().int().nonnegative().default(0),
      limit: z.number().int().min(1).max(100).default(40),
      revision: id.optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('prepare-copy'),
      reference: referenceSchema,
      parentId: id,
      provider: browserProvider,
      probes: browserProbes,
      stepId: role.optional(),
    })
    .strict(),
  z.object({ action: z.literal('verify-copy'), copyId: id }).strict(),
  z
    .object({
      action: z.literal('images'),
      nodeId: id,
      offset: z.number().int().nonnegative().default(0),
      limit: z.number().int().min(1).max(20).default(5),
      revision: id.optional(),
    })
    .strict(),
]);
export const connectorStyleSchema = z
  .object({
    designer: referenceSchema.optional().describe('本次已绑定的同用途设计师连线。'),
    standard: referenceSchema
      .extend({
        fields: z
          .array(
            z.enum([
              'stroke',
              'strokeWeight',
              'opacity',
              'dashPattern',
              'connectorStartStrokeCap',
              'connectorEndStrokeCap',
              'connectorLineType',
            ]),
          )
          .min(1),
      })
      .strict()
      .optional()
      .describe('UI/UX 规范连线。fields 仅列明确规定的属性，逐项优先于设计师示例。'),
  })
  .strict();
const description = z.string().trim().min(1).max(500);
const availability = z.enum(['available', 'unavailable', 'excluded']);
const reuseSchema = z
  .object({
    component: availability.describe('同用途同状态的完整原生实例或变体。'),
    layers: availability.optional().describe('允许并能够复用的普通可编辑图层。'),
    system: availability.optional().describe('通过可用浏览器实测的授权系统对应状态。'),
    evidence: description.describe(
      '记录来源、状态和不可用原因。系统还原含入口和关键实测值，省略敏感数据。',
    ),
  })
  .strict()
  .describe('按组件、图层、系统的顺序核实，首个可用项之后可省略。禁止的来源填 excluded。');
const flowSchema = z
  .object({
    feature: role.describe(
      '从需求的独立业务入口提取功能名，与所属模块同名。弹窗、异常和多选继承触发功能。',
    ),
    from: role.optional().describe('来源步骤 ID。仅模块入口省略。'),
    trigger: description.describe('来源画面上的真实控件和操作，或进入该状态的条件。'),
    result: description.describe('用户看到的结果或可继续的操作。'),
    path: z.enum(['main', 'branch']),
    view: z.enum(['page', 'overlay', 'inline']),
    recovery: description
      .optional()
      .describe('原页刷新、回填、取消或重试的结果及保留内容。恢复原画面只写旁注。'),
  })
  .strict();
export const drawingStepsSchema = z
  .array(
    z
      .object({
        id: role,
        requirement: description,
        flow: flowSchema.optional(),
        reuse: reuseSchema.optional(),
        referenceNodeId: id,
        ruleIds: z.array(role).min(1).max(100),
        draw: description,
        annotation: description,
        prompt: description,
        tool: z.enum(['mcp', 'browser', 'ego', 'both']),
        acceptance: description,
      })
      .strict(),
  )
  .min(1)
  .max(60);

// 浏览器回执只记录实测信息，不能替代权限或节点快照。
const browserPreviewSchema = z
  .object({
    provider: browserProvider,
    fileKey: id,
    pageId: id,
    nodeId: id,
    revision: id,
    shot: description,
    observed: description,
  })
  .strict();
export const checkpointSchema = z
  .object({
    scopeToken: id,
    expectedRevision: id,
    sectionId: id,
    stepId: role,
    nodeId: id,
    reference: referenceSchema,
    provider: z.enum([...browserProvider.options, 'mcp-only']).optional(),
    reuse: reuseSchema.optional().describe('实际可用来源变化时，按原顺序重新登记核实结果。'),
    referenceShot: description,
    standardShot: description,
    resultShot: description,
    browserPreview: browserPreviewSchema
      .optional()
      .describe(
        '浏览器实测结果图。与当前文件、页面、节点、版本、provider 及 resultShot 一致时可替代 MCP 预览。',
      ),
    observed: description,
    outcome: z.enum(['correct', 'accepted']),
  })
  .strict();

export const annotationRulesSchema = z
  .array(
    z
      .object({
        id: role,
        sourceIds: z.array(id).min(1).max(100),
        when: description,
        requirement: description,
        modules: z.array(role).max(20),
        skipReason: description.optional(),
        check: z.enum(['note', 'step', 'state', 'visual', 'native']),
        category: z
          .enum(['交互说明', '内容说明', '状态说明', '需求内容'])
          .optional()
          .describe(
            'native 规则必填，每个需要原生注释的控件单独登记。terms 列出重开时应保留的关键文案。',
          ),
        terms: z.array(role).max(20).optional(),
        guide: z
          .object({
            condition: description.optional().describe('适用条件，例如仅多选时。'),
            trigger: description.describe('控件位置和具体动作，或触发校验的时机。'),
            result: description.describe('用户可见的结果和受影响对象。'),
            exception: description.optional().describe('失败条件及对应反馈。'),
            recovery: description.optional().describe('如何继续、返回或重试，保留哪些数据。'),
          })
          .strict()
          .optional()
          .describe('交互旁注使用，按 PRD 填短句。返回可直接写入标注组件的正文。'),
      })
      .strict(),
  )
  .min(1)
  .max(300);
export const visualReviewSchema = z
  .object({
    browserPreviews: z
      .array(browserPreviewSchema)
      .max(50)
      .optional()
      .describe('本轮代表图的浏览器截图回执，与 MCP 预览分开报告。'),
    nativeAnnotations: z
      .array(
        z
          .object({
            ruleId: role,
            sectionId: id,
            controlId: id,
            revision: id,
            provider: browserProvider,
            category: z.enum(['交互说明', '内容说明', '状态说明', '需求内容']),
            text: description,
            reopenedShot: description,
            refreshedShot: description,
          })
          .strict(),
      )
      .max(300)
      .optional()
      .describe('在 Pixso 重开、刷新后核实文字、分类、控件关联的实际记录。'),
    ruleEvidence: z
      .array(
        z
          .object({
            ruleId: role,
            sectionId: id,
            nodeId: id,
            controlId: id.optional().describe('guide 旁注指向的原画板内真实控件。'),
            observed: description.optional(),
          })
          .strict(),
      )
      .max(1000)
      .optional(),
    representatives: z.array(id).min(1).max(50),
    modules: z
      .array(
        z
          .object({
            sectionId: id,
            boards: z
              .array(z.object({ boardId: id, noteIds: z.array(id).max(50) }).strict())
              .min(1)
              .max(100),
            maxNoteGap: z.number().min(0).max(2000).default(200),
          })
          .strict(),
      )
      .min(1)
      .max(50)
      .optional(),
    steps: z
      .array(
        z
          .object({
            action: role,
            from: id,
            to: id,
            opensOverlay,
            connectorId: id.optional(),
            styleFrom: connectorStyleSchema
              .optional()
              .describe('首稿有连线时逐条提交同用途样线，含浏览器补线。'),
          })
          .strict(),
      )
      .max(100)
      .optional(),
    comparisons: z
      .array(
        z
          .object({
            role,
            reference: referenceSchema,
            nodeIds: z.array(id).min(1).max(50),
            properties: z
              .array(
                z.enum([
                  'width',
                  'height',
                  'fontFamily',
                  'fontStyle',
                  'fontSize',
                  'lineHeight',
                  'cornerRadius',
                  'paddingLeft',
                  'paddingRight',
                  'paddingTop',
                  'paddingBottom',
                  'itemSpacing',
                  'fill',
                  'layoutMode',
                  'imageMode',
                  'strokeWeight',
                ]),
              )
              .min(1)
              .max(16),
            tolerance: z.number().min(0).max(10).default(0.5),
          })
          .strict(),
      )
      .max(50)
      .optional(),
    textChecks: z
      .array(
        z
          .object({
            role,
            source: description.describe('已确认的需求版本及条目，或有效参考节点。'),
            nodeId: id,
            expected: z
              .string()
              .min(1)
              .max(500)
              .describe('需逐字核对的完整文本层，如空表单计数、素材类型提示或风险提示。'),
          })
          .strict(),
      )
      .max(100)
      .optional(),
    media: z.array(id).max(100).optional(),
    stateGroups: z
      .array(
        z
          .object({
            role,
            parentId: id,
            states: z
              .array(z.object({ name: role, nodeId: id.optional() }).strict())
              .min(2)
              .max(20),
          })
          .strict(),
      )
      .max(30)
      .optional(),
  })
  .strict();
const base = {
  key: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/),
  parentId: nodeIdSchema,
  props: layerPropsSchema.default({}),
};
const font = z
  .object({ family: z.string().min(1).max(200), style: z.string().min(1).max(200) })
  .strict();
const substitutions = z
  .array(z.object({ from: font, to: font }).strict())
  .max(32)
  .default([]);
const overrides = z
  .record(z.string().max(300), z.union([z.string().max(20000), z.boolean()]))
  .default({});
/** 严格区分声明式操作；不暴露任意脚本、删除、跨页移动或全局样式写入口。 */
export const patchOperationSchema = z.discriminatedUnion('op', [
  z
    .object({
      op: z.literal('reference-instance'),
      ...base,
      reference: referenceSchema,
      semantic: role
        .optional()
        .describe('传 projectRoot 时提供真实组件语义，用于核对项目封装优先级。'),
      componentProperties: overrides,
      fontSubstitutions: substitutions,
    })
    .strict(),
  z
    .object({
      op: z.literal('reference-style'),
      nodeId: id,
      reference: referenceSchema,
      slot: styleSlot,
    })
    .strict(),
  z
    .object({
      op: z.literal('reference-variable'),
      nodeId: id,
      reference: referenceSchema,
      field: z.literal('visible'),
    })
    .strict(),
  z
    .object({
      op: z.literal('place-in-section'),
      nodeId: id,
      parentId: id,
      x: z.number().finite(),
      y: z.number().finite(),
    })
    .strict(),
  z
    .object({
      op: z.literal('connector'),
      opensOverlay,
      styleFrom: connectorStyleSchema
        .optional()
        .describe('按本次规范与设计师参考提取样式，避免手填历史颜色。'),
      startMagnet: z.enum(['AUTO', 'LEFT', 'RIGHT', 'TOP', 'BOTTOM']).optional(),
      endMagnet: z.enum(['AUTO', 'LEFT', 'RIGHT', 'TOP', 'BOTTOM']).optional(),
      key: base.key,
      parentId: id,
      from: id,
      to: id,
      props: layerPropsSchema
        .pick({ name: true, stroke: true, strokeWeight: true, opacity: true })
        .default({}),
      dashPattern: z.array(z.number().positive().max(1000)).max(16).optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal('template'),
      ...base,
      reference: referenceSchema,
      subtree: z
        .object({
          overrides: z
            .array(
              z
                .object({
                  nodeId: id,
                  props: layerPropsSchema.default({}),
                  cloneId: id.optional().describe('用目标范围已有的图标或实例替换该子树。'),
                })
                .strict(),
            )
            .max(49)
            .default([]),
        })
        .strict()
        .optional()
        .describe('按参考快照的层级及顺序复用可见子层。逐个指定文本和图片内容。'),
    })
    .strict(),
  z
    .object({
      op: z.literal('library-style'),
      nodeId: nodeIdSchema,
      libraryId: nodeIdSchema,
      styleKey: nodeIdSchema,
      slot: styleSlot,
    })
    .strict(),
  z
    .object({
      op: z.literal('library-variable'),
      nodeId: nodeIdSchema,
      libraryId: nodeIdSchema,
      variableKey: nodeIdSchema,
      field: z.literal('visible'),
    })
    .strict(),
  z
    .object({
      op: z.literal('library-instance'),
      ...base,
      familyId: nodeIdSchema,
      libraryId: nodeIdSchema,
      fontSubstitutions: substitutions,
      variants: z.record(z.string().max(200), z.string().max(300)).default({}),
      componentProperties: overrides,
    })
    .strict(),
  z.object({ op: z.literal('update'), nodeId: nodeIdSchema, props: layerPropsSchema }).strict(),
  z
    .object({
      op: z.literal('insert'),
      ...base,
      kind: z.enum(['frame', 'text', 'rectangle', 'section']),
    })
    .strict(),
  z.object({ op: z.literal('clone'), ...base, sourceId: nodeIdSchema }).strict(),
  z
    .object({
      op: z.literal('instance'),
      ...base,
      componentId: nodeIdSchema,
      semantic: z.string().min(1),
    })
    .strict(),
]);
